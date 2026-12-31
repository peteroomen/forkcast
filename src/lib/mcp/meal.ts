import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Household } from "../types";
import { ingredientRows } from "../ingredient-rows";
import { parseIngredient } from "../ingredients";
import { buildIndex, type DictEntry } from "../normalise";
import { guessSection } from "../sections";
import { InputError, members, type Tx } from "./db";

const text = (max: number) => z.string().trim().min(1).max(max).optional();
export const mealInput = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["head","recipe"]).default("head").describe("recipe: follows a source or written method"),
  course: z.enum(["main","side","dessert"]).default("main"),
  effort: z.enum(["quick","medium","project"]).default("medium"),
  servings: z.number().int().min(1).max(30).optional(),
  total_minutes: z.number().int().positive().max(2000).optional(),
  protein: z.enum(["beef","chicken","pork","lamb","fish","seafood","vegetarian","mixed"]).optional(),
  cuisine: text(40),
  notes: text(2000), method: text(10000), prep_note: text(300),
  source_url: z.string().url().max(2000).regex(/^https?:\/\//i, "Use an http or https link").optional(),
  prep_lead_hours: z.number().int().min(0).max(168).optional().describe("How far ahead prep_note must start. 12 or more reminds the evening before"),
  weeknight_ok: z.boolean().optional().describe("Defaults to false for projects or over 60 minutes"),
  batch_friendly: z.boolean().default(false).describe("Makes good leftovers"),
  fresh_heavy: z.boolean().default(false).describe("Needs fresh produce, so plan it early"),
  cook_member_ids: z.array(z.string().uuid()).max(30).default([]),
  ingredients: z.array(z.object({
    text: z.string().trim().min(1).max(200), optional: z.boolean().default(false),
  })).max(60).default([]),
});

type NewMeal = z.infer<typeof mealInput>;

export async function reviewMeal(sql: Tx, home: Household, input: NewMeal) {
  const [existing] = await sql`select name from meals where household_id=${home.id}
    and lower(name)=lower(${input.name}) and not archived limit 1`;
  if (existing) throw new InputError("A meal with that name is already saved. Edit it in Forkcast.");
  const people = await members(sql, home);
  if (new Set(input.cook_member_ids).size !== input.cook_member_ids.length ||
    input.cook_member_ids.some(id => !people.some(m => m.id === id && m.is_cook))) throw new InputError("Check the cooks.");
  const dictionary = await sql<DictEntry[]>`select id,name,section,buy_as,aliases,shop from ingredients
    where household_id=${home.id} order by name`;
  const lines = input.ingredients.map(i => ({ ...i, section: guessSection(parseIngredient(i.text).name) }));
  const ingredients = ingredientRows(lines, { household_id: home.id, meal_id: "", variation_id: null }, buildIndex(dictionary))
    .map(({ household_id, meal_id, ...row }) => row);
  const weeknight_ok = input.weeknight_ok ?? (input.effort !== "project" && (input.total_minutes ?? 0) <= 60);
  return { kind: "meal" as const, input: { ...input, weeknight_ok }, ingredients };
}

export type MealReview = Awaited<ReturnType<typeof reviewMeal>>;

export async function saveNewMeal(sql: Tx, home: Household, review: MealReview) {
  const current = await reviewMeal(sql, home, review.input);
  if (!isDeepStrictEqual(current, review)) throw new InputError("Library changed. Preview again.");
  const { cook_member_ids, ingredients: _lines, ...fields } = review.input;
  const [meal] = await sql`insert into meals ${sql({ ...fields, household_id: home.id })} returning id`;
  await sql`update meals set created_by=auth.uid() where id=${meal.id}`;
  if (cook_member_ids.length) {
    await sql`insert into meal_cooks ${sql(cook_member_ids.map(member_id => ({ household_id: home.id, meal_id: meal.id, member_id })))}`;
  }
  if (review.ingredients.length) {
    await sql`insert into meal_ingredients ${sql(review.ingredients.map(row => ({ ...row, household_id: home.id, meal_id: meal.id })))}`;
  }
  return { meal_id: meal.id as string, name: fields.name };
}
