import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { asUser } from "../src/lib/mcp/db";
import { apply, remember, reviewPlan } from "../src/lib/mcp/save";
import { reviewFeedback } from "../src/lib/mcp/feedback";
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
        const first = { date: today, meal_id: meal.id, notes: "More herbs", ratings: [{ member_id: a.id, rating: 1 }] };
        const feedback = await reviewFeedback(tx, home, first);
        await apply(tx, home, await remember(tx, home, feedback));
        const next = await reviewFeedback(tx, home, { date: today, meal_id: meal.id, ratings: [{ member_id: b.id, rating: 0 }] });
        await apply(tx, home, await remember(tx, home, next));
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
