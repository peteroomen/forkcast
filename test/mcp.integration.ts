import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { asUser } from "../src/lib/mcp/db";
import { apply, remember, reviewPlan } from "../src/lib/mcp/save";
import { reviewFeedback } from "../src/lib/mcp/feedback";
import { reviewStock, stock, stockInput } from "../src/lib/mcp/stock";
import { mealInput, reviewMeal } from "../src/lib/mcp/meal";
import { receiptInput, reviewReceipt, waitingReceipts } from "../src/lib/mcp/receipt";
import { addDays, localDate } from "../src/lib/notifications";

test("MCP round trip against a disposable migrated database", async () => {
  const db = postgres({ max: 1, prepare: false });
  const rollback = new Error("rollback");
  try {
    await assert.rejects(db.begin(async sql => {
      const [user, other] = await sql`insert into auth.users (id,email) values (gen_random_uuid(),'a@example.test'),(gen_random_uuid(),'b@example.test') returning id`;
      const [house] = await sql`insert into forkcast.households (name) values ('Test') returning id`;
      const h = house.id;
      await sql`insert into forkcast.household_users (household_id,user_id) values (${h},${user.id}),(${h},${other.id})`;
      const [a,b] = await sql`insert into forkcast.members (household_id,name) values (${h},'A'),(${h},'B') returning id`;
      const [meal] = await sql`insert into forkcast.meals (household_id,name) values (${h},'Pie') returning id`;
      await sql`insert into forkcast.meal_ingredients (household_id,meal_id,name,quantity,unit)
        values (${h},${meal.id},'Mince',600,'g')`;
      // Tide's tables, cut down to what Forkcast reads, unless its real migrations have been applied.
      const [{ tide }] = await sql`select to_regclass('public.receipts') is not null tide`;
      if (!tide) {
        await sql`create table public.receipts (id uuid primary key, status text, store text, purchased_on date,
          total_cents int, review_reason text, created_at timestamptz default now())`;
        await sql`create table public.receipt_items (id uuid primary key default gen_random_uuid(), receipt_id uuid, position smallint,
          raw_text text, name text, quantity numeric, size_amount numeric, size_unit text, amount_cents int, kind text, unsure boolean)`;
        await sql`grant select on public.receipts, public.receipt_items to authenticated`;
      }
      const receipt = "44444444-4444-4444-8444-444444444444";
      if (tide) {
        await sql`select set_config('request.jwt.claim.sub', ${user.id}, true)`;
        const [t] = await sql`insert into public.households (name) values ('Tide') returning id`;
        await sql`insert into public.household_members (household_id,user_id) values (${t.id},${user.id})`;
        await sql`update public.profiles set household_id=${t.id} where id=${user.id}`;
        await sql`insert into public.receipts (id,household_id,photo_count,status,store,purchased_on,total_cents)
          values (${receipt},${t.id},0,'ready','Test Market',current_date,900)`;
      } else await sql`insert into public.receipts (id,status,store,purchased_on,total_cents) values (${receipt},'ready','Test Market',current_date,900)`;
      await sql`insert into public.receipt_items (receipt_id,position,raw_text,name,quantity,size_amount,size_unit,amount_cents,kind,unsure) values
        (${receipt},1,'MINCE 500G','mince',1,500,'g',700,'food',false),(${receipt},2,'SOAP','soap',1,null,null,200,'household',false)`;
      await sql`insert into forkcast.ingredients (household_id,name,section,buy_as) values (${h},'Mince','meat_seafood','weight')`;
      const [list] = await sql`insert into forkcast.shopping_lists (household_id,kind,status) values (${h},'main','open') returning id`;
      await sql`insert into forkcast.shopping_items (household_id,list_id,name,section,source,need_amount,need_unit,meal_ids) values
        (${h},${list.id},'Mince','meat_seafood','meal',800,'g',${[meal.id]}),(${h},${list.id},'Soap','household','manual',null,null,'{}')`;
      await asUser(sql, user.id, async (tx, home) => {
        assert.equal((await waitingReceipts(tx, home)).length, 1);
        const away = await reviewReceipt(tx, home, receiptInput.parse({ receipt_id: receipt }));
        assert.deepEqual(away.lots.map(l => [l.name, l.have]), [["Mince", "500g"]]);
        assert.deepEqual([away.tick.map(t => t.name), away.partly.map(p => p.have_amount), away.still_needed], [["Soap"], [500], ["Mince"]]);
        assert.deepEqual({ ...away.partly[0], id: "" }, { id: "", name: "Mince", have_amount: 500, need_amount: 800, unit: "g", remaining: 300, summary: "500g of 800g, 300g still to buy" });
        assert.deepEqual(away.left_out.map(l => l.name), ["Soap"]);
        await assert.rejects(reviewReceipt(tx, home, receiptInput.parse({ receipt_id: receipt, keep: [user.id] })), /aren't on this receipt/);
        const awayId = await remember(tx, home, away);
        const lateId = await remember(tx, home, away);
        // A second scan has its own IDs, so only Tide's flag gives it away: before the preview, or after.
        const flag = async (reason: string | null) => {
          await tx`reset role`;
          await tx`update public.receipts set review_reason=${reason} where id=${receipt}`;
          await tx`set local role authenticated`;
        };
        await flag("duplicate");
        await assert.rejects(reviewReceipt(tx, home, receiptInput.parse({ receipt_id: receipt })), /already scanned/);
        await assert.rejects(apply(tx, home, awayId), /already scanned/);
        assert.equal((await reviewReceipt(tx, home, receiptInput.parse({ receipt_id: receipt, skip: true }))).lots.length, 0);
        await flag(null);
        const putBy = await apply(tx, home, awayId);
        assert.deepEqual(putBy, { added: 1, ticked: 1, still_needed: ["Mince"] });
        assert.deepEqual(await apply(tx, home, awayId), putBy);
        await assert.rejects(apply(tx, home, lateId), /already been put away/);
        assert.deepEqual([(await stock(tx, home)).length, (await waitingReceipts(tx, home)).length], [1, 0]);
        const [mincemeat] = await tx`select checked, have_amount::float from shopping_items where name='Mince'`;
        assert.deepEqual(mincemeat, { checked: false, have_amount: 500 });
        // Leave the house and list as the rest of this test expects.
        await tx`delete from stock_items`;
        await tx`delete from shopping_lists where id=${list.id}`;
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
