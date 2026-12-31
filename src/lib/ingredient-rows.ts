import { parseIngredient } from "./ingredients";
import { matchExact, matchIngredient, type Index } from "./normalise";

export type IngredientLine = { text: string; section: string; optional: boolean };

/**
 * Rows for meal_ingredients. With the household dictionary, each one is linked
 * to its entry and filed in the entry's section.
 */
export function ingredientRows(
  list: IngredientLine[],
  base: { household_id: string; meal_id: string; variation_id: string | null },
  index?: Index,
  /** Ready-made meals: link only on an exact name, never a guess. */
  exact = false,
) {
  return list
    .map((i) => ({ ...i, text: i.text.trim() }))
    .filter((i) => i.text)
    .map((i, idx) => {
      const p = parseIngredient(i.text);
      const m = !index ? null : exact ? matchExact(p.name || i.text, index) : matchIngredient(p.name || i.text, index, p.quantity, p.unit);
      return {
        ...base,
        name: p.name || i.text,
        quantity: p.quantity,
        unit: p.unit,
        note: p.note,
        section: m?.entry && m.confidence === "auto" ? m.entry.section : i.section,
        optional: i.optional,
        sort_order: idx,
        ingredient_id: m?.entry?.id ?? null,
        match_status: m?.entry ? m.confidence : null,
      };
    });
}
