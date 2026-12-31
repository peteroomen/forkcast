import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { asUser } from "../src/lib/mcp/db";
import { apply, remember, reviewPlan } from "../src/lib/mcp/save";
import { reviewFeedback } from "../src/lib/mcp/feedback";
import { reviewStock, stock, stockInput } from "../src/lib/mcp/stock";
import { mealInput, reviewMeal } from "../src/lib/mcp/meal";
import { addDays, localDate } from "../src/lib/notifications";

test("MCP round trip against a disposable migrated database", async () => {
  const db = postgres({ max: 1, prepare: false });
  const rollback = new Error("rollback");
  try {
    await assert.rejects(db.begin(async sql => {
      const [user, other] = await sql`insert into auth.users (id) values (gen_random_uuid()),(gen_random_uuid()) returning id`;
      const [house] = await sql`insert into forkcast.households (name) values ('Test') returning id`;
      const h = house.id;
      await sql`insert into forkcast.household_users (household_id,user_id) values (${h},${user.id}),(${h},${other.id})`;
      const [a,b] = await sql`insert into forkcast.members (household_id,name) values (${h},'A'),(${h},'B') returning id`;
      const [meal] = await sql`insert into forkcast.meals (household_id,name) values (${h},'Pie') returning id`;
      await sql`insert into forkcast.meal_ingredients (household_id,meal_id,name,quantity,unit)
        values (${h},${meal.id},'Mince',600,'g')`;
      await asUser(sql, user.id, async (tx, home) => {
        const [cook] = await tx`insert into members (household_id,name,is_cook) values (${h},'Cook',true) returning id`;
        const rice = mealInput.parse({ name: "Cajun Sausage Rice", cook_member_ids: [],
          ingredients: [{ text: "500 g sausages" }, { text: "1 lemon", optional: true }] });
        const proposal = await reviewMeal(tx, home, rice);
        const mealPreview = await remember(tx, home, proposal);
        const stalePreview = await remember(tx, home, proposal);
        const added = await apply(tx, home, mealPreview);
        assert.deepEqual(await apply(tx, home, mealPreview), added);
        const rows = await tx`select name, quantity::float, unit, optional from meal_ingredients
          where meal_id=${added.meal_id} order by sort_order`;
        assert.deepEqual([...rows], [
          { name: "sausages", quantity: 500, unit: "g", optional: false },
          { name: "lemon", quantity: 1, unit: null, optional: true },
        ]);
        await assert.rejects(apply(tx, home, stalePreview), /already saved/);
        const stew = mealInput.parse({ name: "Test Stew", kind: "recipe", effort: "medium", servings: 6, total_minutes: 180,
          protein: "pork", cuisine: "Mexican", notes: "Mild", method: "Simmer", prep_note: "Marinate", prep_lead_hours: 12,
          source_url: "https://example.com/stew", batch_friendly: true, fresh_heavy: true, cook_member_ids: [cook.id] });
        const { meal_id } = await apply(tx, home, await remember(tx, home, await reviewMeal(tx, home, stew)));
        const [full] = await tx`select kind, effort, servings, total_minutes, protein, cuisine, notes, method, prep_note,
          prep_lead_hours, source_url, batch_friendly, fresh_heavy, weeknight_ok, created_by from meals where id=${meal_id}`;
        const { name: _name, course: _course, ingredients: _none, cook_member_ids, ...expected } = stew;
        assert.deepEqual({ ...full }, { ...expected, weeknight_ok: false, created_by: user.id });
        assert.deepEqual((await tx`select member_id from meal_cooks where meal_id=${meal_id}`).map(c => c.member_id), cook_member_ids);
        const weeknight = async (extra: object) =>
          (await reviewMeal(tx, home, mealInput.parse({ name: "New", ...extra }))).input.weeknight_ok;
        assert.equal(await weeknight({}), true);
        assert.equal(await weeknight({ total_minutes: 60 }), true);
        assert.equal(await weeknight({ effort: "project" }), false);
        assert.equal(await weeknight({ total_minutes: 180, weeknight_ok: true }), true);
        await tx`delete from meals where id=${meal_id}`;
        await tx`delete from members where id=${cook.id}`;
        // Keep the new meal out of the dinner suggestions checked below.
        await tx`update meals set archived=true where id=${added.meal_id}`;
        const today = localDate(new Date(), home.timezone);
        const start = addDays(today,1);
        const input = { start, length: 7 as const, stock: [{ name: "Mince", amount: 1, unit: "kg" }], fill: [start],
          edits: [{ date: addDays(start,1), slot_type: "leftovers" as const, leftovers_from: start }] };
        const { options } = await reviewPlan(tx, home, input, true);
        assert.equal(options[0].shopping.buy[0].remaining, 200);
        const id = options[0].preview_id!;
        await asUser(tx, other.id, async () => { await assert.rejects(apply(tx, home, id), /unavailable/); });
        await tx`select set_config('request.jwt.claim.sub', ${user.id}, true)`;
        const saved = await apply(tx, home, id);
        assert.equal(saved.slots.length, 7);
        assert.equal(saved.slots[1].leftovers_of_slot_id, saved.slots[0].id);
        assert.deepEqual(await apply(tx, home, id), saved);
        // Saved stock is used when none is given, and an empty list means an empty house.
        const addMince = await reviewStock(tx, home, stockInput.parse({ add: ["1 kg mince"] }));
        const addId = await remember(tx, home, addMince);
        assert.deepEqual(await apply(tx, home, addId), { added: 1, removed: 0 });
        await apply(tx, home, addId);
        assert.equal((await stock(tx, home)).length, 1);
        const remaining = async (extra: object) =>
          (await reviewPlan(tx, home, { start, fill: [], edits: [], ...extra }, false)).baseline.buy[0].remaining;
        assert.equal(await remaining({}), 200);
        assert.equal(await remaining({ stock: [] }), 1200);
        const edit = { ...input, fill: [], edits: [{ date: start, note: "Early" }] };
        const change = await reviewPlan(tx, home, edit, true);
        const stale = await reviewPlan(tx, home, edit, true);
        assert.equal((await apply(tx, home, change.options[0].preview_id!)).slots[0].note, "Early");
        await assert.rejects(apply(tx, home, stale.options[0].preview_id!), /changed/);
        const expired = await reviewPlan(tx, home, { ...edit, edits: [{ date: start, note: "Late" }] }, true);
        const expiredId = expired.options[0].preview_id!;
        await tx`reset role`;
        await tx`update forkcast_private.previews set expires_at=now() where id=${expiredId}`;
        await tx`set local role authenticated`;
        await assert.rejects(apply(tx, home, expiredId), /expired/);
        const two = await reviewPlan(tx, home, { ...input, fill: [], edits: [
          { date: start, note: "First" }, { date: addDays(start,2), note: "Second" },
        ] }, true);
        await tx`reset role`;
        await tx`alter table forkcast.plan_slots add constraint test_failure check (note is distinct from 'Second') not valid`;
        await tx`set local role authenticated`;
        await assert.rejects(tx.savepoint(sp => apply(sp, home, two.options[0].preview_id!)), /test_failure/);
        assert.equal((await tx`select note from plan_slots where id=${saved.slots[0].id}`)[0].note, "Early");
        await tx`update meals set archived=true where id=${meal.id}`;
        const archived = await reviewPlan(tx, home, { ...edit, edits: [] }, false);
        assert.equal(archived.options[0].shopping.buy[0].remaining, 200);
        assert.equal(archived.options[0].dinners[0].name, "Pie");
        await tx`update meals set archived=false where id=${meal.id}`;
        await tx`update plan_slots set meal_id=null where id=${saved.slots[0].id}`;
        const unrelated = await reviewPlan(tx, home, { ...edit, edits: [{ date: addDays(start,3), note: "Ok" }] }, true);
        assert.ok(unrelated.options[0].preview_id);
        const [variant] = await tx`insert into meal_variations (meal_id, household_id, name)
          values (${meal.id}, ${h}, 'Pepper') returning id`;
        const [plan] = await tx`insert into plans (household_id,start_date,length_days)
          values (${h},${addDays(today,-6)},7) returning id`;
        await tx`insert into plan_slots (household_id,plan_id,date,meal_id,variation_id,cook_member_id)
          values (${h},${plan.id},${today},${meal.id},${variant.id},${a.id})`;
        const first = { date: today, meal_id: meal.id, notes: "More herbs", ratings: [{ member_id: a.id, rating: 1 }] };
        const feedback = await reviewFeedback(tx, home, first);
        assert.deepEqual(feedback.defaults, { variation_id: variant.id, cook_member_id: a.id });
        // A failure part-way leaves the dinner untaken and the stock whole, so it can be tried again.
        await tx`insert into meal_log (household_id,date,meal_id) values (${h},${addDays(today, -40)},${meal.id})`;
        const [old] = await tx`select id from meal_log where date=${addDays(today, -40)}`;
        const [lot] = await stock(tx, home);
        const taking = { id: lot.id, gone: false, amount: 1, packs: null, was_amount: lot.amount, was_packs: null };
        const take = (changes: object[]) => tx`select take_dinner_from_stock(${old.id}, ${JSON.stringify(changes)}::text::jsonb) taken`;
        await assert.rejects(tx.savepoint(() => take([taking, { ...taking, was_amount: 7 }])), /Stock changed/);
        assert.equal((await stock(tx, home))[0].amount, lot.amount);
        assert.equal((await tx`select stock_used from meal_log where id=${old.id}`)[0].stock_used, false);
        assert.equal((await take([{ ...taking, amount: lot.amount }]))[0].taken, true);
        assert.equal((await take([{ ...taking, amount: 1 }]))[0].taken, false);
        assert.equal((await stock(tx, home))[0].amount, lot.amount);
        await tx`delete from meal_log where id=${old.id}`;
        await apply(tx, home, await remember(tx, home, feedback));
        const recent = await reviewPlan(tx, home, { ...input, edits: [] }, false);
        assert.deepEqual(recent.options[0].unfilled, [start]);
        const [logged] = await tx`select variation_id, cook_member_id from meal_log where date=${today}`;
        assert.deepEqual(logged, feedback.defaults);
        const [mince] = await stock(tx, home);
        assert.equal(mince.amount, 400);
        const next = await reviewFeedback(tx, home, { date: today, meal_id: meal.id, ratings: [{ member_id: b.id, rating: 0 }] });
        await apply(tx, home, await remember(tx, home, next));
        assert.equal((await stock(tx, home))[0].amount, 400);
        const gone = await reviewStock(tx, home, stockInput.parse({ remove: [mince.id] }));
        await apply(tx, home, await remember(tx, home, gone));
        assert.equal((await stock(tx, home)).length, 0);
        const final = await reviewFeedback(tx, home, first);
        assert.equal(final.before?.ratings.length, 2);
        assert.equal((await tx`select notes from meal_log where id=${final.before!.id}`)[0].notes, first.notes);
      });
      throw rollback;
    }), e => { if (e !== rollback) throw e; return true; });
  } finally {
    await db.end();
  }
});
