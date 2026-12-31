/** What one cooked dinner takes out of stock. Pure, so it can be tested. */
import type { DictEntry } from "./normalise";
import { buildLists, type ShopIngredient, type ShopMeal } from "./shopping";
import { consume, stockKey, type StockChange, type StockLot } from "./stock";

export interface Dinner {
  date: string;
  variation_id: string | null;
  meal: ShopMeal;
  ingredients: ShopIngredient[];
  dictionary: DictEntry[];
  servings: number;
  /** Leftovers nights cooked for at the same time. */
  extraBatches: number;
}

/** A change as `take_dinner_from_stock` takes it: what's left, and what the lot held before. */
export interface SavedChange {
  id: string;
  gone: boolean;
  amount: number | null;
  packs: number | null;
  was_amount: number | null;
  was_packs: number | null;
}

export function savedChanges(changes: StockChange[], lots: StockLot[]): SavedChange[] {
  return changes.map(({ id, left }) => {
    const was = lots.find((l) => l.id === id)!;
    return { id, gone: left === null, amount: left?.amount ?? null, packs: left?.packs ?? null, was_amount: was.amount, was_packs: was.packs };
  });
}

export function dinnerChanges(dinner: Dinner, lots: StockLot[]): StockChange[] {
  const { date, meal, variation_id } = dinner;
  const cook = { id: "cook", date, slot_type: "cook" as const, meal_id: meal.id, variation_id, leftovers_of_slot_id: null };
  const leftovers = Array.from({ length: dinner.extraBatches }, (_, i) => ({
    ...cook, id: `left-${i}`, slot_type: "leftovers" as const, meal_id: null, variation_id: null, leftovers_of_slot_id: "cook",
  }));
  // The shopping list already knows how to scale a meal and match its ingredients.
  const { items } = buildLists({
    slots: [cook, ...leftovers], meals: [meal], ingredients: dinner.ingredients.filter((i) => !i.optional), pantry: [],
    dictionary: dinner.dictionary, servings: dinner.servings, startDate: date, lengthDays: 7, from: date,
  });
  // Bought after the dinner, so not in it.
  const before = lots.filter((l) => l.added_on <= date);
  return consume(before, items.map((i) => ({ key: stockKey(i), amount: i.need_amount, unit: i.need_unit })));
}
