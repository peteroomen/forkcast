import { z } from "zod";
import { localDate } from "../notifications";
import { planDates } from "../planner";
import type { Household } from "../types";
import type { DictEntry } from "../normalise";
import type { PantryEntry } from "../shopping";
import { InputError, library, members, slots, type Tx } from "./db";
import { stockItem, suggest } from "./freezer";
import { asPlanStock, stock as savedStock } from "./stock";

const date = z.string().date();
const id = z.string().uuid();
export const planInput = z.object({
  start: date.describe("Exact plan start. A free range previews a new draft."),
  length: z.union([z.literal(7),z.literal(14)]).optional(),
  stock: z.array(stockItem).max(100).optional().describe("Leave out to use the saved stock (get_stock). Give a list to use that instead; [] plans as if the house were empty."),
  target: z.number().int().nonnegative().optional(),
  fill: z.array(date).max(14).default([]).describe("Only empty cook dates to suggest dinners for"),
  edits: z.array(z.object({
    date, meal_id: id.nullable().optional(), variation_id: id.nullable().optional(),
    cook_member_id: id.nullable().optional(), is_busy_night: z.boolean().optional(),
    slot_type: z.enum(["cook","out","takeaway","leftovers"]).optional(),
    leftovers_from: date.optional(), note: z.string().max(300).nullable().optional(),
  }).strict()).max(14).default([]).describe("Only explicitly requested changes. Use leftovers_from for linked nights."),
});

export type PlanInput = z.infer<typeof planInput>;

export async function preview(sql: Tx, home: Household, input: PlanInput) {
  const { start, fill, edits } = input;
  const today = localDate(new Date(), home.timezone);
  const stock = input.stock ?? asPlanStock(await savedStock(sql, home), today);
  const [plan] = await sql`select id, length_days, status from plans where household_id=${home.id} and start_date=${start}`;
  const length = plan?.length_days ?? input.length ?? home.cycle_length_days;
  const dates = planDates(start, length);
  if (plan?.status === "done" || (input.length && input.length !== length)) throw new InputError("Check plan status and length.");
  if (!plan) {
    const overlap = await sql`select id from plans where household_id=${home.id}
      and start_date <= ${dates.at(-1)!} and start_date + length_days > ${start}`;
    if (overlap.length || start < today) throw new InputError("Choose a free future range or use the existing plan start.");
  }
  const people = await members(sql, home);
  const primaryCookId = people.find(m => m.is_cook)?.id ?? null;
  const before = plan ? await slots(sql, home, plan.id) : dates.map(date => ({
    id: date, plan_id: "", date, slot_type: "cook" as const, meal_id: null, variation_id: null,
    cook_member_id: primaryCookId, leftovers_of_slot_id: null, is_busy_night: false, note: null,
  }));
  const { meals, ingredients } = await library(sql, home, before.flatMap(s => s.meal_id ? [s.meal_id] : []));
  const working = before.map(s => ({ ...s }));
  const changes = [...fill, ...edits.map(e => e.date)];
  if (new Set(fill).size !== fill.length || new Set(edits.map(e => e.date)).size !== edits.length ||
    changes.some(d => d < today || !working.some(s => s.date === d))) throw new InputError("Use unique current or upcoming dates within the plan.");
  for (const { leftovers_from, ...edit } of edits) {
    const slot = working.find(s => s.date === edit.date)!;
    if (edit.meal_id !== undefined && edit.meal_id !== slot.meal_id) slot.variation_id = null;
    Object.assign(slot, edit);
    if (slot.slot_type !== "cook") slot.meal_id = slot.variation_id = null;
    if (slot.slot_type !== "leftovers") slot.leftovers_of_slot_id = null;
    else if (leftovers_from) slot.leftovers_of_slot_id = working.find(s => s.date === leftovers_from)?.id ?? null;
    const meal = meals.find(m => m.id === slot.meal_id);
    const original = before.find(s => s.id === slot.id)!;
    if ((meal?.archived && (original.meal_id !== meal.id || original.variation_id !== slot.variation_id)) ||
      (slot.meal_id && !meal) || (slot.variation_id && !meal?.variations.some(v => v.id === slot.variation_id)) ||
      (slot.cook_member_id && !people.some(m => m.id === slot.cook_member_id))) throw new InputError("Check meal, variation and cook IDs.");
  }
  for (const slot of working) {
    if (fill.includes(slot.date) && (slot.slot_type !== "cook" || slot.meal_id)) throw new InputError("Fill only open cook nights.");
    if (slot.slot_type !== "leftovers") continue;
    const source = working.find(s => s.id === slot.leftovers_of_slot_id);
    const relinked = edits.some(e => e.date === slot.date && (e.leftovers_from || e.slot_type === "leftovers"));
    const cleared = source && before.some(s => s.id === source.id && s.meal_id && s.slot_type === "cook") && !source.meal_id;
    if ((relinked || cleared) && (!source || source.date >= slot.date || source.slot_type !== "cook" ||
      (!source.meal_id && !fill.includes(source.date)))) throw new InputError("Link leftovers to an earlier dinner.");
  }
  const dictionary = await sql<DictEntry[]>`select id,name,section,buy_as,aliases,shop from ingredients where household_id=${home.id}`;
  const pantry = await sql<PantryEntry[]>`select name,tier,section,regular_quantity from pantry_items where household_id=${home.id}`;
  const memberNames = Object.fromEntries(people.map(m => [m.id,m.name]));
  const result = suggest({ meals, ingredients, dictionary, pantry, servings: home.default_servings,
    startDate: start, lengthDays: length, from: today }, { today, primaryCookId, memberNames }, working, fill, stock);
  // Unused saved stock isn't a naming problem, so there's nothing to clarify.
  const tidy = <T extends { unmatched: unknown[] }>(shopping: T) => input.stock ? shopping : { ...shopping, unmatched: [] };
  return { start, length, plan_id: plan?.id ?? null, stock_used: input.stock ? "given" as const : "saved" as const,
    before: [...before], baseline: tidy(result.baseline),
    options: result.options.map(({ slots, shopping }) => ({
      slots, shopping: tidy(shopping), extraPurchases: shopping.purchases - result.baseline.purchases,
      unfilled: fill.filter(d => !slots.find(s => s.date === d)?.meal_id),
      withinTarget: input.target === undefined || fill.some(d => !slots.find(s => s.date === d)?.meal_id) || shopping.check.length || shopping.missing.length ? null : shopping.purchases <= input.target,
      dinners: slots.map(s => {
        const meal = meals.find(m => m.id === s.meal_id);
        return { date: s.date, name: meal?.name, variation: meal?.variations.find(v => v.id === s.variation_id)?.name,
          prep: meal?.prep_note, hoursAhead: meal?.prep_lead_hours };
      }),
    })) };
}
