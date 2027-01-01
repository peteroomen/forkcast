/**
 * What's in the house, and how far it goes towards what a plan needs. Pure, so
 * it can be tested. Stock is always a bit wrong (nobody logs every snack), so
 * anything unmeasured or past its check date is "check", never "we have it".
 */
import { parseIngredient } from "./ingredients";
import { addDays } from "./notifications";
import { matchIngredient, normName, type DictEntry, type Index } from "./normalise";
import { guessSection } from "./sections";
import { formatAmount, tidyName } from "./shopping";

export type StockUnit = "g" | "ml" | "count";

export interface NewLot {
  ingredient_id: string | null;
  name: string;
  section: string;
  /** Total in the lot; null is "some". */
  amount: number | null;
  unit: StockUnit | null;
  /** Tins, packets or bags. */
  packs: number | null;
  check_on: string | null;
  added_on: string;
}
export interface StockLot extends NewLot {
  id: string;
}

/** Units a recipe uses for "one of the packs it comes in". */
const PACK_UNITS = new Set(["tin", "pkt", "jar", "bag"]);
const SIZE_WORDS = new Set(["large", "medium", "small"]);

/** Days before fresh things need checking, when the dictionary doesn't say. Meat is usually frozen. */
const SHELF_DAYS: Record<string, number> = { produce: 10, bakery: 5, deli: 5, dairy_eggs: 14 };

export function checkDate(entry: DictEntry | null, section: string, today: string): string | null {
  const days = section === "frozen" ? null : entry?.shelf_life_days ?? SHELF_DAYS[section] ?? null;
  return days ? addDays(today, days) : null;
}

/** The same thing in stock, on a list or in a recipe. */
export function stockKey(x: { ingredient_id: string | null; name: string }): string {
  return x.ingredient_id ?? normName(x.name);
}

/**
 * Words that make a product a different thing: tinned tomatoes aren't fresh
 * ones, and coffee beans aren't beans. Recipe matching can shrug these off;
 * stock can't, or a plan counts on something that isn't there.
 */
const CHANGES_IT = new Set("tinned canned frozen dried instant coffee jelly chocolate oat almond soy rice peanut coconut".split(" "));

/** A name's dictionary entry (only when sure) and how it's filed. */
export function identify(name: string, index: Index) {
  // "diced tomatoes with garlic and oregano" is about the tomatoes.
  const m = matchIngredient(name.replace(/\s+(with|in)\s.*$/i, ""), index);
  const known = m.entry ? new Set([m.entry.name, ...m.entry.aliases].flatMap((n) => normName(n).split(" "))) : null;
  const differs = normName(name.replace(/\s+(with|in)\s.*$/i, "")).split(" ").some((w) => CHANGES_IT.has(w) && !known?.has(w));
  const entry = m.confidence === "auto" && !differs ? m.entry : null;
  return { entry, name: entry?.name ?? tidyName(name), section: entry?.section ?? guessSection(name) };
}

/** "1.4 kg beef mince", "2 tins tomatoes", "6 eggs" or just "rice". */
export function lotFromText(text: string, index: Index, today: string): NewLot | null {
  const p = parseIngredient(text);
  if (!p.name.trim()) return null;
  // "2 tins tomatoes" is tinned tomatoes.
  const { entry, name, section } = identify(p.unit === "tin" && !/^tinned\b/i.test(p.name) ? `tinned ${p.name}` : p.name, index);
  const q = p.quantity;
  let amount: number | null = null;
  let unit: StockUnit | null = null;
  let packs: number | null = null;
  if (q !== null) {
    if (p.unit === "g" || p.unit === "ml") [amount, unit] = [q, p.unit];
    else if (p.unit === "kg") [amount, unit] = [q * 1000, "g"];
    else if (p.unit === "l") [amount, unit] = [q * 1000, "ml"];
    else if (p.unit === null || SIZE_WORDS.has(p.unit)) [amount, unit] = [q, "count"];
    else if (PACK_UNITS.has(p.unit)) packs = q;
  }
  return { ingredient_id: entry?.id ?? null, name: name.slice(0, 120), section, amount, unit, packs, check_on: checkDate(entry, section, today), added_on: today };
}

/**
 * A lot retyped by hand. It keeps its age. The same thing also keeps its check
 * date (and any "still good"); a different thing gets one from when it was added.
 */
export function retypedLot(was: NewLot, text: string, index: Index): NewLot | null {
  const lot = lotFromText(text, index, was.added_on);
  if (!lot) return null;
  const same = stockKey(was) === stockKey(lot);
  // Half the weight is half the tins. Two tins of tomatoes say nothing about rice.
  const packs = lot.packs ?? (same && was.packs && was.amount && lot.amount && was.unit === lot.unit ? (was.packs * lot.amount) / was.amount : null);
  return { ...lot, packs, check_on: same ? was.check_on : lot.check_on };
}

/** How much of [unit] a lot holds, or null when they can't be compared ("753g onions" for "2 onions"). */
function measure(lot: NewLot, unit: string | null): number | null {
  if (unit === "g" || unit === "ml" || unit === "count") return lot.unit === unit ? lot.amount : null;
  return unit && PACK_UNITS.has(unit) ? lot.packs : null;
}

const isStale = (lot: NewLot, today: string) => lot.check_on !== null && lot.check_on < today;

export interface Coverage {
  /** full: enough. part: `have` of it. check: there's some, but how much or how good isn't known. */
  state: "none" | "part" | "check" | "full";
  have: number | null;
}

/** How far [lots] (all of one thing) go towards a need. A null amount means "some of it". */
export function coverage(lots: NewLot[], amount: number | null, unit: string | null, today: string): Coverage {
  if (!lots.length) return { state: "none", have: null };
  const good = lots.filter((l) => !isStale(l, today));
  if (amount === null) return { state: good.length ? "full" : "check", have: null };
  const measured = good.map((l) => measure(l, unit));
  const have = measured.reduce<number>((sum, m) => sum + (m ?? 0), 0);
  if (have >= amount) return { state: "full", have };
  if (good.length < lots.length || measured.includes(null)) return { state: "check", have: have || null };
  return { state: "part", have };
}

export interface Need {
  key: string;
  amount: number | null;
  unit: string | null;
}
export interface StockChange {
  id: string;
  /** What's left, or null when the lot is finished. */
  left: { amount: number | null; packs: number | null } | null;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Take what a dinner used out of stock, oldest first. Only measured lots
 * change: "2 onions" can't be taken from "753g onions", so that stays until its
 * check date.
 */
export function consume(lots: StockLot[], needs: Need[]): StockChange[] {
  const live = lots
    .slice()
    .sort((a, b) => a.added_on.localeCompare(b.added_on) || a.id.localeCompare(b.id))
    .map((l) => ({ ...l, touched: false, gone: false }));
  for (const need of needs) {
    let want = need.amount ?? 0;
    for (const lot of live) {
      if (want <= 0) break;
      if (lot.gone || stockKey(lot) !== need.key) continue;
      const have = measure(lot, need.unit);
      if (!have) continue;
      const taken = Math.min(have, want);
      want -= taken;
      lot.touched = true;
      const share = (have - taken) / have;
      // Under 2% left is a rounding crumb, not dinner.
      if (share < 0.02) lot.gone = true;
      lot.amount = lot.amount === null ? null : round(lot.amount * share);
      // A sliver of a pack stops being worth counting; the weight still is.
      lot.packs = lot.packs === null ? null : round(lot.packs * share) || null;
      if (lot.amount === 0 || (lot.amount === null && lot.packs === null)) lot.gone = true;
    }
  }
  return live.filter((l) => l.touched).map((l) => ({ id: l.id, left: l.gone ? null : { amount: l.amount, packs: l.packs } }));
}

/** "1.4kg", "2 packs · 800g", "6" or "some". */
export function lotLabel(lot: NewLot): string {
  const amount = lot.amount === null ? null : formatAmount(lot.amount, lot.unit);
  const packs = lot.packs !== null && (lot.packs !== 1 || !amount) && lot.unit !== "count" ? `${round(lot.packs)} ${lot.packs === 1 ? "pack" : "packs"}` : null;
  return [packs, amount].filter(Boolean).join(" · ") || "some";
}

export function byThing<T extends NewLot>(lots: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const lot of lots) out.set(stockKey(lot), [...(out.get(stockKey(lot)) ?? []), lot]);
  return out;
}

export interface FromStock {
  /** Enough in the house: leave it off the list. */
  have: boolean;
  have_amount: number | null;
  /** There's some, but how much or how good isn't known: ask. */
  needs_check: boolean;
}

/**
 * What stock says about each line of a new list, in the order given. The same
 * mince can't cover two lines. Things added to every shop are always listed.
 */
export function listFromStock(
  items: { ingredient_id: string | null; name: string; need_amount: number | null; need_unit: string | null; source: string }[],
  lots: StockLot[],
  today: string,
): (FromStock | null)[] {
  let left = lots.slice();
  return items.map((item) => {
    if (item.source === "regular") return null;
    const key = stockKey(item);
    const got = coverage(left.filter((l) => stockKey(l) === key), item.need_amount, item.need_unit, today);
    if (got.state === "none") return null;
    if (got.state === "check") return { have: false, have_amount: null, needs_check: true };
    const used = item.need_amount === null ? null : Math.min(item.need_amount, got.have ?? 0);
    if (used) {
      // Only what counted as cover: an overdue lot must not be "used" in place of a fresh one.
      const changes = new Map(consume(left.filter((l) => !isStale(l, today)), [{ key, amount: used, unit: item.need_unit }]).map((c) => [c.id, c.left]));
      left = left.flatMap((l) => (!changes.has(l.id) ? [l] : changes.get(l.id) ? [{ ...l, ...changes.get(l.id)! }] : []));
    }
    return { have: got.state === "full", have_amount: used, needs_check: false };
  });
}

/**
 * How much of a meal is already in the house, 0 to 1. Meat counts for more: it's
 * what a dinner is chosen around. Things always in the pantry don't count.
 */
export function mealStockShares(
  ingredients: { meal_id: string; variation_id: string | null; name: string; section: string; optional: boolean; ingredient_id?: string | null }[],
  lots: StockLot[],
  always: Set<string>,
  today: string,
): Record<string, number> {
  const inHouse = new Set(lots.filter((l) => !isStale(l, today)).map(stockKey));
  const totals = new Map<string, { have: number; all: number }>();
  if (inHouse.size)
    for (const i of ingredients) {
      const key = stockKey({ ingredient_id: i.ingredient_id ?? null, name: i.name });
      if (i.optional || always.has(key)) continue;
      const weight = i.section === "meat_seafood" ? 3 : 1;
      const t = totals.get(i.meal_id) ?? { have: 0, all: 0 };
      totals.set(i.meal_id, { have: t.have + (inHouse.has(key) ? weight : 0), all: t.all + weight });
    }
  return Object.fromEntries([...totals].map(([id, t]) => [id, t.have / t.all]));
}
