import { test } from "node:test";
import assert from "node:assert/strict";
import {
  claimedMessage, claimedRecipients, claimNudgeMessage, claimNudgeTargets, nightLabel, nightsLeft, nudgeWindowOpen,
  type NudgeMember, type NudgePlan, type NudgeSlot,
} from "./nudges";

const members: NudgeMember[] = [
  { id: "peter", name: "Peter", user_id: "u-peter", is_cook: true },
  { id: "megan", name: "Megan", user_id: "u-megan", is_cook: true },
  { id: "jamie", name: "Jamie", user_id: "u-jamie", is_cook: true },
  { id: "river", name: "River", user_id: "u-river", is_cook: false },
  { id: "elodie", name: "Elodie", user_id: null, is_cook: false },
];
const plan: NudgePlan = { id: "p1", start_date: "2026-12-12", length_days: 14, created_by: "u-peter" };
const slots = (cooks: Record<string, string>): NudgeSlot[] =>
  Array.from({ length: 14 }, (_, i) => {
    const date = `2026-12-${String(12 + i).padStart(2, "0")}`;
    return { plan_id: "p1", date, slot_type: "cook", cook_member_id: cooks[date] ?? "peter" };
  });
const ids = (ms: NudgeMember[]) => ms.map((m) => m.id);

test("nudge goes to cooks with a login, not the main cook or the plan's maker", () => {
  assert.deepEqual(ids(claimNudgeTargets(plan, slots({}), members, "peter", "2026-12-08")), ["megan", "jamie"]);
});

test("no nudge for a cook without a login", () => {
  const noJamie = members.map((m) => (m.id === "jamie" ? { ...m, user_id: null } : m));
  assert.deepEqual(ids(claimNudgeTargets(plan, slots({}), noJamie, "peter", "2026-12-08")), ["megan"]);
});

test("whoever made the plan isn't nudged about it", () => {
  assert.deepEqual(ids(claimNudgeTargets({ ...plan, created_by: "u-megan" }, slots({}), members, "peter", "2026-12-08")), ["jamie"]);
});

test("someone who already has a night coming up isn't nudged", () => {
  const s = slots({ "2026-12-15": "megan" });
  assert.deepEqual(ids(claimNudgeTargets(plan, s, members, "peter", "2026-12-08")), ["jamie"]);
  // ...but a night already behind them doesn't count.
  assert.deepEqual(ids(claimNudgeTargets(plan, s, members, "peter", "2026-12-16")), ["megan", "jamie"]);
});

test("no nudge when the plan is nearly over", () => {
  assert.equal(nightsLeft(plan, "2026-12-08"), 14);
  assert.equal(nightsLeft(plan, "2026-12-24"), 2);
  assert.equal(nightsLeft(plan, "2026-12-25"), 1);
  assert.deepEqual(claimNudgeTargets(plan, slots({}), members, "peter", "2026-12-25"), []);
  assert.deepEqual(claimNudgeTargets(plan, slots({}), members, "peter", "2026-12-30"), []);
});

test("nudge wording follows the plan length and opens the claim sheet", () => {
  assert.equal(claimNudgeMessage(plan).title, "Want a night this fortnight?");
  assert.equal(claimNudgeMessage({ id: "p2", length_days: 7 }).title, "Want a night this week?");
  const n = claimNudgeMessage(plan);
  assert.equal(n.url, "/plan?claim=1");
  assert.equal(n.ref, "p1");
  assert.equal(n.kind, "claim");
});

test("nudges wait for waking hours", () => {
  assert.equal(nudgeWindowOpen(3 * 60, "07:30", "19:30"), false);
  assert.equal(nudgeWindowOpen(7 * 60 + 30, "07:30", "19:30"), true);
  assert.equal(nudgeWindowOpen(21 * 60 + 29, "07:30:00", "19:30:00"), true);
  assert.equal(nudgeWindowOpen(21 * 60 + 30, "07:30", "19:30"), false);
});

test("night labels", () => {
  assert.equal(nightLabel("2026-12-08", "2026-12-08"), "tonight");
  assert.equal(nightLabel("2026-12-09", "2026-12-08"), "tomorrow");
  assert.equal(nightLabel("2026-12-10", "2026-12-08"), "Thursday");
  assert.equal(nightLabel("2026-12-17", "2026-12-08"), "Thursday 17 Dec");
});

test("claimed message", () => {
  const n = claimedMessage("Megan", "Butter chicken", "2026-12-10", "2026-12-08");
  assert.equal(n.title, "Megan's cooking Thursday: Butter chicken");
  assert.equal(n.url, "/plan");
  assert.equal(n.kind, "claimed");
});

test("claimed goes to everyone with a device except the claimer and anyone who opted out", () => {
  const subs = [{ user_id: "u-peter" }, { user_id: "u-peter" }, { user_id: "u-megan" }, { user_id: "u-river" }];
  assert.deepEqual(claimedRecipients(subs, [], "u-megan"), ["u-peter", "u-river"]);
  assert.deepEqual(claimedRecipients(subs, [{ user_id: "u-river", claims: false }, { user_id: "u-peter", claims: true }], "u-megan"), ["u-peter"]);
  assert.deepEqual(claimedRecipients([], [], "u-megan"), []);
});
