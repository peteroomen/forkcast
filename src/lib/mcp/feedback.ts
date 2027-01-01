import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Household } from "../types";
import { localDate } from "../notifications";
import { InputError, members, type Tx } from "./db";
import { takeDinner } from "./stock";

const id = z.string().uuid();
export const feedbackInput = z.object({
  date: z.string().date(), meal_id: id,
  variation_id: id.optional(), cook_member_id: id.optional(),
  notes: z.string().trim().min(1).max(2000).optional().describe("Full replacement note. Preserve existing details unless asked to remove them."),
  make_again: z.enum(["yes","maybe","no"]).optional(),
  ratings: z.array(z.object({ member_id: id, rating: z.number().int().min(-1).max(1) })).max(30).default([]),
});

type Feedback = z.infer<typeof feedbackInput>;

export async function reviewFeedback(sql: Tx, home: Household, input: Feedback) {
  if (input.date > localDate(new Date(), home.timezone)) throw new InputError("Only log dinners already eaten.");
  if (!input.notes && !input.make_again && !input.ratings.length) throw new InputError("Give a note, rating or make-again preference.");
  const [meal] = await sql`select name from meals where household_id=${home.id} and id=${input.meal_id} and not archived`;
  if (!meal) throw new InputError("Choose a saved meal.");
  const [entry] = await sql`select id,meal_id,variation_id,cook_member_id,notes,make_again,slot_type
    from meal_log where household_id=${home.id} and date=${input.date}`;
  const defaults: Partial<Pick<Feedback, "variation_id" | "cook_member_id">> = {};
  if (!entry && (!input.variation_id || !input.cook_member_id)) {
    const planned = await sql`select variation_id, cook_member_id from plan_slots
      where household_id=${home.id} and date=${input.date} and meal_id=${input.meal_id} and slot_type='cook' limit 2`;
    if (planned.length === 1) {
      const { variation_id, cook_member_id } = planned[0];
      if (!input.variation_id && variation_id) defaults.variation_id = variation_id;
      if (!input.cook_member_id && cook_member_id) defaults.cook_member_id = cook_member_id;
    }
  }
  const effective = { ...defaults, ...input };
  if (effective.variation_id) {
    const [variation] = await sql`select id from meal_variations where meal_id=${input.meal_id}
      and household_id=${home.id} and id=${effective.variation_id} and not archived`;
    if (!variation) throw new InputError("Check the variation.");
  }
  const people = await members(sql, home);
  if ((effective.cook_member_id && !people.some(m => m.id === effective.cook_member_id)) ||
      input.ratings.some(r => !people.some(m => m.id === r.member_id && m.gives_feedback)) ||
      new Set(input.ratings.map(r => r.member_id)).size !== input.ratings.length) throw new InputError("Check the cook and raters.");
  if (entry && (entry.meal_id !== input.meal_id || entry.slot_type !== "cook" ||
    (input.variation_id && entry.variation_id && input.variation_id !== entry.variation_id))) {
    throw new InputError("A different dinner is logged. Correct it in Forkcast first.");
  }
  const ratings = entry ? await sql`select member_id,rating from meal_feedback where log_id=${entry.id} order by member_id` : [];
  return { kind: "feedback" as const, name: meal.name, defaults, before: entry ? { ...entry, id: entry.id, ratings: [...ratings] } : null, input };
}

export type FeedbackReview = Awaited<ReturnType<typeof reviewFeedback>>;

export async function saveFeedback(sql: Tx, home: Household, review: FeedbackReview) {
  const { input, before } = review;
  await sql`select id from meal_log where household_id=${home.id} and date=${input.date} for update`;
  if (before) await sql`select member_id from meal_feedback where log_id=${before.id} for update`;
  if (!isDeepStrictEqual(await reviewFeedback(sql, home, input), review)) throw new InputError("Feedback changed. Preview again.");
  const { ratings, ...entry } = { ...review.defaults, ...input };
  const [log] = before
    ? await sql`update meal_log set ${sql(entry)} where id=${before.id} and household_id=${home.id} returning id`
    : await sql`insert into meal_log ${sql({ ...entry, household_id: home.id })} returning id`;
  for (const { member_id, rating } of ratings) {
    await sql`insert into meal_feedback (household_id, log_id, member_id, rating)
      values (${home.id}, ${log.id}, ${member_id}, ${rating})
      on conflict (log_id,member_id) do update set rating=excluded.rating`;
  }
  await takeDinner(sql, home, log.id);
  return { log_id: log.id, date: input.date, meal_id: input.meal_id };
}
