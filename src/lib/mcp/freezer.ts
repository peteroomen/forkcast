import { z } from "zod";
import { buildIndex, matchExact, normName } from "../normalise";
import { prepareLists, type buildLists, type BuiltLists } from "../shopping";
import { rankMeals, type PlannerContext } from "../planner";
import type { PlanSlot } from "../plan-data";
import type { library } from "./db";

export const stockItem = z.object({
  name: z.string().trim().min(1).max(100),
  amount: z.number().positive().max(1e6).optional(),
  unit: z.string().max(20).default("count").describe("g, kg, ml, l, count or exact recipe unit"),
});

type Stock = z.infer<typeof stockItem>[];
type Shopping = Parameters<typeof buildLists>[0];

export function allocate(list: BuiltLists, stock: Stock, index = buildIndex([])) {
  const available = new Map<string, number>();
  const matched = new Set<string>();
  const names = new Set<string>();
  for (const { name, amount, unit } of stock) {
    const key = matchExact(name, index).entry?.id ?? normName(name);
    names.add(key);
    if (!amount) continue;
    const base = unit === "kg" ? "g" : unit === "l" ? "ml" : unit;
    const id = key + ":" + base;
    available.set(id, (available.get(id) ?? 0) + amount * (base === unit ? 1 : 1000));
  }
  const used = [];
  const buy = [];
  const check = [];
  for (const item of list.items) {
    if (item.source === "regular" || item.note === "optional") continue;
    const { name, need_amount, need_unit, list: shop } = item;
    const key = item.ingredient_id ?? normName(name);
    matched.add(key);
    const id = key + ":" + need_unit;
    const have = available.get(id) ?? 0;
    const taken = Math.min(have, need_amount ?? 0);
    if (taken) {
      used.push({ name, amount: taken, unit: need_unit });
      available.set(id, have - taken);
    }
    if (need_amount && taken === need_amount) continue;
    const gap = { name, shop, remaining: need_amount ? need_amount - taken : null, unit: need_unit };
    if (item.needs_check || (names.has(key) && (!available.has(id) || !need_amount))) check.push(gap);
    else buy.push(gap);
  }
  const unmatched = stock.filter(s => !matched.has(matchExact(s.name, index).entry?.id ?? normName(s.name)));
  return { used, buy, check, unmatched, missing: list.missing, assumed: list.assumed,
    purchases: new Set(buy.map(b => b.name)).size };
}

type Data = Omit<Shopping, "slots" | "meals"> & Awaited<ReturnType<typeof library>>;

export function suggest(data: Data, context: PlannerContext, initial: PlanSlot[], dates: string[], stock: Stock) {
  const dictionaryIndex = buildIndex(data.dictionary ?? []);
  const eligible = data.meals.filter(m => !m.archived);
  const lists = prepareLists({ ...data, dictionaryIndex });
  function evaluate(slots: PlanSlot[], score: number) {
    const list = lists(slots);
    const shopping = allocate(list, stock, dictionaryIndex);
    return { slots, score, shopping };
  }
  function compare(a: ReturnType<typeof evaluate>, b: ReturnType<typeof evaluate>) {
    return a.shopping.missing.length - b.shopping.missing.length ||
      a.shopping.purchases - b.shopping.purchases ||
      a.shopping.check.length - b.shopping.check.length ||
      b.shopping.used.length - a.shopping.used.length ||
      b.score - a.score;
  }
  const baseline = evaluate(initial, 0);
  let options = [baseline];
  for (const date of dates) {
    const i = initial.findIndex(s => s.date === date);
    const shortlist = new Set(rankMeals(initial, i, eligible, context).filter(r => !r.tooRecent).flatMap(r => {
      const meal = data.meals.find(m => m.id === r.meal_id)!;
      if (initial[i].is_busy_night && meal.effort !== "quick") return [];
      const ids = meal.variations.length ? meal.variations.map(v => v.id) : [null];
      return ids.map(variation_id => evaluate([{ ...initial[i], meal_id: meal.id, variation_id }], r.score));
    }).sort(compare).slice(0, 12 + dates.length).map(c => c.slots[0].meal_id));
    const candidates = options.flatMap(({ slots, score }) => {
      const ranked = rankMeals(slots, i, eligible, context).filter(r => !r.tooRecent && shortlist.has(r.meal_id));
      return ranked.flatMap(r => {
        const meal = data.meals.find(m => m.id === r.meal_id)!;
        if (slots[i].is_busy_night && meal.effort !== "quick") return [];
        const variations = meal.variations.length ? meal.variations.map(v => v.id) : [null];
        return variations.map(variation_id => {
          const next = slots.slice();
          next[i] = { ...slots[i], meal_id: meal.id, variation_id };
          return evaluate(next, score + r.score);
        });
      });
    });
    if (!candidates.length) continue;
    options = candidates.sort(compare).slice(0, 4);
  }
  return { baseline: baseline.shopping, options: options.slice(0, 2) };
}
