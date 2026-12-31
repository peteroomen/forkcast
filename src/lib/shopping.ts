/**
 * Turns a plan into shopping lists. Pure, so it can be tested.
 *
 * - Scales each meal to the household and doubles it for linked leftovers nights.
 * - "Always have" pantry items are skipped; "usually have" ones are flagged to check;
 *   "regular" items (milk, bread) are added to every main shop.
 * - On a fortnight plan, fresh things for week-two meals go on a mid-fortnight top-up.
 */
import { formatQuantity, formatUnit, nzName, scaleQuantity } from "./ingredients";
import { sectionOrder, sectionRank } from "./sections";
import { addDays } from "./notifications";
import { buildIndex, matchExact, matchIngredient, normName, type DictEntry } from "./normalise";

export { normName };

export interface ShopSlot {
  id: string;
  date: string;
  slot_type: "cook" | "leftovers" | "takeaway" | "out";
  meal_id: string | null;
  variation_id: string | null;
  leftovers_of_slot_id: string | null;
}
export interface ShopMeal { id: string; name: string; servings: number | null; kind?: string }
export interface ShopIngredient {
  meal_id: string;
  variation_id: string | null;
  name: string;
  quantity: number | null;
  unit: string | null;
  section: string;
  optional: boolean;
  /** Linked dictionary entry, when known. Otherwise matched on the fly. */
  ingredient_id?: string | null;
}
export interface PantryEntry { name: string; tier: "always" | "usually" | "regular"; section: string; regular_quantity: string | null }

export type ListKind = "main" | "top_up";

export interface BuiltItem {
  list: ListKind;
  name: string;
  quantity: string | null;
  section: string;
  source: "meal" | "regular";
  meal_ids: string[];
  needs_check: boolean;
  note: string | null;
  ingredient_id: string | null;
  /** The amount needed in one unit (g, ml, or a count/tin/pack), when there is one. */
  need_amount: number | null;
  need_unit: string | null;
  /** Which shop it's bought at. */
  shop: string;
}

export interface BuiltLists {
  items: BuiltItem[];
  /** Always-have pantry items the plan uses (not listed). */
  assumed: string[];
  /** Planned meals with no ingredients written down. */
  missing: { meal_id: string; name: string }[];
  /** Suggested day for the top-up shop (fortnight plans only). */
  topUpOn: string | null;
}

/** Sections that don't keep for two weeks. */
const PERISHABLE = new Set(["produce", "bakery", "deli"]);

/**
 * How a name reads on the list: NZ terms and spelling fixed, sentence case
 * ("Bone in Chicken" → "Bone in chicken"), but acronyms like LKK kept.
 */
export function tidyName(name: string): string {
  const fixed = nzName(name.trim());
  const words = fixed.split(/\s+/).map((w, i) => (i > 0 && /^[A-Z][a-z]/.test(w) ? w.toLowerCase() : w));
  const out = words.join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Does pantry item [pantry] cover ingredient [ingredient]? ("garlic" covers "garlic cloves"). */
export function pantryCovers(pantry: string, ingredient: string): boolean {
  const p = normName(pantry);
  const i = normName(ingredient);
  if (!p) return false;
  if (p === i) return true;
  const iWords = new Set(i.split(" "));
  return p.split(" ").every((w) => iWords.has(w));
}

type Family = "mass" | "volume" | string;
const SIZE_WORDS = new Set(["large", "medium", "small"]);
const SPOONS_ML: Record<string, number> = { cup: 250, tbsp: 15, tsp: 5 };
const PACK_UNITS = new Set(["tin", "pkt", "jar", "bag", "sheet", "bunch", "head"]);

function toBase(q: number, unit: string | null, buy: DictEntry["buy_as"] | null): { family: Family; value: number } {
  switch (unit) {
    case "g": return { family: "mass", value: q };
    case "kg": return { family: "mass", value: q * 1000 };
    case "ml": return { family: "volume", value: q };
    case "l": return { family: "volume", value: q * 1000 };
  }
  if (unit && SIZE_WORDS.has(unit)) return { family: "count", value: q };
  if (buy === "volume" && unit && SPOONS_ML[unit]) return { family: "volume", value: q * SPOONS_ML[unit] };
  return { family: unit ?? "count", value: q };
}

/**
 * Which amounts are worth showing, given how the thing is bought. "6⅔ tsp oyster
 * sauce" is just "Oyster sauce"; "3 cloves garlic" is just "Garlic"; "500g mince"
 * stays 500g. Unknown items keep everything.
 */
function keepsFamily(buy: DictEntry["buy_as"] | null, family: Family): boolean {
  switch (buy) {
    case null: return true;
    case "bottle": return false;
    case "volume": return family === "volume" || family === "count";
    case "weight": return family === "mass" || family === "count";
    case "count": return family === "count";
    case "pack": return family === "count" || family === "mass" || PACK_UNITS.has(family);
  }
}

function formatFamily(family: Family, value: number): string {
  if (family === "mass") return value >= 1000 ? `${formatQuantity(value / 1000, "kg")}kg` : `${formatQuantity(value, "g")}g`;
  if (family === "volume") return value >= 1000 ? `${formatQuantity(value / 1000, "l")}l` : `${formatQuantity(value, "ml")}ml`;
  if (family === "count") return formatQuantity(Math.max(1, Math.ceil(value - 0.05)), null);
  const unit = formatUnit(family, value);
  return `${formatQuantity(value, family)} ${unit}`;
}

interface ShoppingInput {
  meals: ShopMeal[];
  ingredients: ShopIngredient[];
  pantry: PantryEntry[];
  /** The household's ingredient dictionary. Without it, names are only tidied. */
  dictionary?: DictEntry[];
  dictionaryIndex?: ReturnType<typeof buildIndex>;
  /** The household's aisle order (section ids); null/omitted is the default order. */
  aisleOrder?: string[] | null;
  servings: number;
  startDate: string;
  lengthDays: number;
  /** Only nights from this date on are shopped for. */
  from: string;
}

export function buildLists(input: ShoppingInput & { slots: ShopSlot[] }): BuiltLists {
  return prepareLists(input)(input.slots);
}

export function prepareLists(input: ShoppingInput) {
  const { meals, ingredients, pantry, servings, startDate, lengthDays, from } = input;
  const dictionary = input.dictionary ?? [];
  const index = input.dictionaryIndex ?? buildIndex(dictionary);
  const dictById = new Map(dictionary.map((d) => [d.id, d]));
  const mealById = new Map(meals.map((m) => [m.id, m]));
  const resolve = (name: string, quantity: number | null = null, unit: string | null = null, id?: string | null, exact = false) =>
    (id ? dictById.get(id) : undefined) ??
    (!dictionary.length ? null : exact ? matchExact(name, index).entry : matchIngredient(name, index, quantity, unit).entry);
  // Pantry items resolved to dictionary entries, so "Onion" covers "brown onion".
  const pantryResolved = pantry.map((p) => ({ ...p, entry: resolve(p.name) }));
  const findCover = (entry: DictEntry | null, name: string) =>
    pantryResolved.find((p) => (entry && p.entry?.id === entry.id) || pantryCovers(p.name, name));
  const fortnight = lengthDays >= 14;
  const topUpFrom = addDays(startDate, 7);

  const byMeal = new Map<string, ShopIngredient[]>();
  for (const ing of ingredients) {
    if (!byMeal.has(ing.meal_id)) byMeal.set(ing.meal_id, []);
    byMeal.get(ing.meal_id)!.push(ing);
  }
  const resolveIngredient = (ing: ShopIngredient) => {
    const entry = resolve(ing.name, ing.quantity, ing.unit, ing.ingredient_id, mealById.get(ing.meal_id)?.kind === "ready");
    const name = entry?.name ?? tidyName(ing.name);
    return { entry, name, cover: findCover(entry, name) };
  };
  const resolved = new Map<ShopIngredient, ReturnType<typeof resolveIngredient>>();
  return buildPrepared;

  function buildPrepared(slots: ShopSlot[]): BuiltLists {
    type Acc = {
      list: ListKind; name: string; section: string; meal_ids: Set<string>;
      buy: DictEntry["buy_as"] | null; ingredient_id: string | null; shop: string;
      amounts: Map<Family, number>; unknown: boolean; optional: boolean; needs_check: boolean;
    };
    const acc = new Map<string, Acc>();
    const assumed = new Set<string>();
    const missing = new Map<string, string>();

    for (const slot of slots) {
      if (slot.slot_type !== "cook" || !slot.meal_id || slot.date < from) continue;
      const meal = mealById.get(slot.meal_id);
      if (!meal) continue;
      const mine = (byMeal.get(meal.id) ?? []).filter(i => i.variation_id === null || i.variation_id === slot.variation_id);
      if (!mine.length) {
        missing.set(meal.id, meal.name);
        continue;
      }
      const batches = 1 + slots.filter((s) => s.slot_type === "leftovers" && s.leftovers_of_slot_id === slot.id).length;

      for (const ing of mine) {
        if (!resolved.has(ing)) resolved.set(ing, resolveIngredient(ing));
        const { entry, name, cover } = resolved.get(ing)!;
        if (entry?.name === "Water") continue;
        const section = entry?.section ?? ing.section;
        if (cover?.tier === "always") {
          assumed.add(cover.name);
          continue;
        }
        // Things you usually have are checked once, on the main shop.
        const list: ListKind =
          fortnight && slot.date >= topUpFrom && PERISHABLE.has(section) && cover?.tier !== "usually" ? "top_up" : "main";
        const key = `${list}|${entry?.id ?? normName(cover?.tier === "usually" ? cover.name : name)}`;
        let a = acc.get(key);
        if (!a) {
          const display = entry ? entry.name : cover?.tier === "usually" ? cover.name : name;
          a = {
            list, name: tidyName(display), section: entry?.section ?? cover?.section ?? section, buy: entry?.buy_as ?? null,
            ingredient_id: entry?.id ?? null, shop: entry?.shop ?? "supermarket",
            meal_ids: new Set(), amounts: new Map(), unknown: false, optional: true, needs_check: cover?.tier === "usually",
          };
          acc.set(key, a);
        }
        a.meal_ids.add(meal.id);
        if (!ing.optional) a.optional = false;
        if (ing.quantity === null) {
          a.unknown = true;
        } else {
          const scaled = (scaleQuantity(ing.quantity, meal.servings, servings, ing.unit) ?? ing.quantity) * batches;
          const { family, value } = toBase(scaled, ing.unit, a.buy);
          if (keepsFamily(a.buy, family)) a.amounts.set(family, (a.amounts.get(family) ?? 0) + value);
        }
      }
    }

    const items: BuiltItem[] = [...acc.values()].map((a) => {
      const entries = [...a.amounts.entries()];
      const parts = entries.map(([f, v]) => formatFamily(f, v));
      const single = entries.length === 1 && !a.unknown ? entries[0] : null;
      return {
        ingredient_id: a.ingredient_id,
        shop: a.shop,
        need_amount: single ? (single[0] === "count" ? Math.max(1, Math.ceil(single[1] - 0.05)) : Math.round(single[1] * 100) / 100) : null,
        need_unit: single ? (single[0] === "mass" ? "g" : single[0] === "volume" ? "ml" : single[0]) : null,
        list: a.list,
        name: a.name,
        quantity: parts.length ? parts.join(" + ") : null,
        section: a.section,
        source: "meal",
        meal_ids: [...a.meal_ids],
        needs_check: a.needs_check,
        note: a.optional ? "optional" : null,
      };
    });

    for (const p of pantryResolved.filter((x) => x.tier === "regular")) {
      if (items.some((i) => i.list === "main" && ((p.entry && i.ingredient_id === p.entry.id) || normName(i.name) === normName(p.name)))) continue;
      items.push({
        list: "main", name: p.entry?.name ?? p.name, quantity: p.regular_quantity, section: p.entry?.section ?? p.section, source: "regular",
        meal_ids: [], needs_check: false, note: null, ingredient_id: p.entry?.id ?? null, need_amount: null, need_unit: null,
        shop: p.entry?.shop ?? "supermarket",
      });
    }

    const order = sectionOrder(input.aisleOrder);
    items.sort((x, y) => sectionRank(order, x.section) - sectionRank(order, y.section) || x.name.localeCompare(y.name));

    return {
      items,
      assumed: [...assumed].sort(),
      missing: [...missing.entries()].map(([meal_id, name]) => ({ meal_id, name })),
      topUpOn: fortnight && items.some((i) => i.list === "top_up") ? addDays(startDate, 6) : null,
    };
  }
}

/** Format an amount in a list item's unit: g → "750g"/"1.2kg", ml, counts, or "2 tins". */
export function formatAmount(value: number, unit: string | null): string {
  if (unit === "g") return formatFamily("mass", value);
  if (unit === "ml") return formatFamily("volume", value);
  if (!unit || unit === "count") return formatFamily("count", value);
  return formatFamily(unit, value);
}

/** What's left to buy after "we have some": the remaining amount, or a note. */
export function remainingLabel(item: { quantity: string | null; need_amount: number | null; need_unit: string | null; have_amount: number | null; have_some: boolean }): string | null {
  if (item.have_amount !== null && item.need_amount !== null) {
    const left = Number(item.need_amount) - Number(item.have_amount);
    return left > 0 ? `${formatAmount(left, item.need_unit)} more` : null;
  }
  if (item.have_some) return item.quantity ? `${item.quantity}, have some` : "have some";
  return item.quantity;
}
