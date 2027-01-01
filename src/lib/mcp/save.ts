import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import type { Household } from "../types";
import type { PlanSlot } from "../plan-data";
import { InputError, slots, type Tx } from "./db";
import { preview, type PlanInput } from "./preview";
import { saveFeedback, type FeedbackReview } from "./feedback";
import { saveNewMeal, type MealReview } from "./meal";
import { saveStock, type StockReview } from "./stock";
import { saveReceipt, type ReceiptReview } from "./receipt";

type PlanReview = {
  kind: "plan";
  start: string;
  length: 7 | 14;
  plan_id: string | null;
  before: PlanSlot[];
  after: PlanSlot[];
};

type Review = PlanReview | FeedbackReview | MealReview | StockReview | ReceiptReview;

export async function remember(sql: Tx, home: Household, proposal: Review) {
  await sql`delete from forkcast_private.previews where expires_at <= now()`;
  const [row] = await sql`insert into forkcast_private.previews (household_id, proposal)
    values (${home.id}, ${JSON.stringify(proposal)}::text::jsonb) returning id`;
  return row.id as string;
}

export async function reviewPlan(sql: Tx, home: Household, input: PlanInput, writable: boolean) {
  const result = await preview(sql, home, input);
  const { start, length, plan_id, before } = result;
  const options = await Promise.all(result.options.map(async option => {
    const proposal: PlanReview = { kind: "plan", start, length, plan_id, before, after: option.slots };
    const preview_id = writable && !option.unfilled.length && (!plan_id || !isDeepStrictEqual(before, option.slots))
      ? await remember(sql, home, proposal) : undefined;
    return { ...option, preview_id };
  }));
  return { ...result, options };
}

async function savePlan(sql: Tx, home: Household, review: PlanReview) {
  const { start, length, before, after } = review;
  let plan = review.plan_id;
  if (plan) {
    await sql`select id from plans where id=${plan} and household_id=${home.id} for update`;
    await sql`select id from plan_slots where plan_id=${plan} and household_id=${home.id} order by id for update`;
  }
  const changed = after.filter((s,i) => !isDeepStrictEqual(s, before[i]));
  const edits = changed.map(({ id, plan_id, leftovers_of_slot_id, ...edit }) => ({
    ...edit, leftovers_from: after.find(s => s.id === leftovers_of_slot_id)?.date,
  }));
  const current = await preview(sql, home, { start, length, edits, fill: [], stock: [] });
  if (current.plan_id !== plan || !isDeepStrictEqual(current.before, before) ||
    !isDeepStrictEqual(current.options[0].slots, after)) throw new InputError("Plan changed. Preview again.");
  if (!plan) {
    const [row] = await sql`insert into plans (household_id,start_date,length_days)
      values (${home.id},${start},${length}) returning id`;
    plan = row.id as string;
    const ids = new Map(after.map(s => [s.id, randomUUID()]));
    const rows = after.map(s => ({
      ...s, household_id: home.id, plan_id: row.id, id: ids.get(s.id)!,
      leftovers_of_slot_id: s.leftovers_of_slot_id ? ids.get(s.leftovers_of_slot_id)! : null,
    }));
    await sql`insert into plan_slots ${sql(rows)}`;
  } else {
    for (const { id, plan_id, date, ...patch } of changed) {
      const updated = await sql`update plan_slots set ${sql(patch)}
        where id=${id} and plan_id=${plan} and household_id=${home.id}`;
      if (updated.count !== 1) throw new InputError("Night unavailable. Preview again.");
    }
  }
  return { plan_id: plan, slots: [...await slots(sql, home, plan)] };
}

export async function apply(sql: Tx, home: Household, id: string) {
  await sql`select pg_advisory_xact_lock(hashtextextended(${home.id},0))`;
  const [row] = await sql`select proposal,result from forkcast_private.previews where household_id=${home.id}
    and id=${id} and expires_at > now() for update`;
  if (!row) throw new InputError("Preview unavailable or expired. Preview again.");
  if (row.result) return row.result;
  const review: Review = row.proposal;
  const result = review.kind === "plan" ? await savePlan(sql, home, review)
    : review.kind === "meal" ? await saveNewMeal(sql, home, review)
    : review.kind === "stock" ? await saveStock(sql, home, review)
    : review.kind === "receipt" ? await saveReceipt(sql, home, review)
    : await saveFeedback(sql, home, review);
  await sql`update forkcast_private.previews set result=${JSON.stringify(result)}::text::jsonb where id=${id}`;
  return result;
}
