/** Turns a scanned receipt (read by Tide) into stock and ticks. Pure, so it can be tested. */
import { addDays } from "./notifications";
import { normName, type Index } from "./normalise";
import { checkDate, coverage, identify, stockKey, type NewLot, type StockUnit } from "./stock";

export interface ReceiptItem {
  id: string;
  raw_text: string;
  name: string;
  quantity: number;
  /** Size of one: 813 g of apples, 6 rolls. */
  size_amount: number | null;
  size_unit: StockUnit | null;
  kind: "food" | "household" | "other" | "discount";
  unsure: boolean;
}

export interface ReceiptLine {
  item: ReceiptItem;
  lot: NewLot;
  /** In the ingredient dictionary, so meals use it. Snacks usually aren't, and start unticked. */
  known: boolean;
}

export function receiptLines(items: ReceiptItem[], index: Index, boughtOn: string): ReceiptLine[] {
  return items
    .filter((i) => i.kind !== "discount")
    .map((item) => {
      const { entry, name, section } = identify(item.name, index);
      const sized = item.size_amount !== null && item.size_unit !== null;
      const lot: NewLot = {
        ingredient_id: entry?.id ?? null,
        name: name.slice(0, 120),
        section: item.kind === "household" && !entry ? "household" : section,
        amount: sized ? item.quantity * item.size_amount! : item.quantity,
        unit: sized ? item.size_unit : "count",
        packs: item.quantity,
        check_on: checkDate(entry, section, boughtOn),
        added_on: boughtOn,
      };
      return { item, lot, known: entry !== null && item.kind === "food" };
    });
}

export interface ListLine {
  id: string;
  name: string;
  ingredient_id: string | null;
  need_amount: number | null;
  need_unit: string | null;
  have_amount: number | null;
  list_kind: "main" | "top_up" | "adhoc";
  shop_on: string | null;
}

export interface ListUpdate {
  /** Enough was bought (or there's no way to tell): in the trolley. */
  tick: string[];
  /** Not enough was bought: how much there is now. */
  partly: { id: string; have_amount: number }[];
}

const KIND_ORDER = { main: 0, adhoc: 1, top_up: 2 };

/**
 * Which things still on the list this shop bought. Each thing settles one line,
 * the soonest: carrots for tonight don't tick next week's top-up carrots.
 */
export function settleList(bought: NewLot[], list: ListLine[], boughtOn: string): ListUpdate {
  const byThing = new Map<string, NewLot[]>();
  for (const lot of bought) byThing.set(stockKey(lot), [...(byThing.get(stockKey(lot)) ?? []), lot]);
  // A line typed by hand may not be linked to the dictionary, so it matches by name.
  const named = new Map(bought.map((lot) => [normName(lot.name), stockKey(lot)]));
  const open = list
    .filter((l) => l.list_kind !== "top_up" || !l.shop_on || l.shop_on <= addDays(boughtOn, 2))
    .sort((a, b) => KIND_ORDER[a.list_kind] - KIND_ORDER[b.list_kind]);

  const out: ListUpdate = { tick: [], partly: [] };
  const settled = new Set<string>();
  for (const line of open) {
    const key = line.ingredient_id && byThing.has(line.ingredient_id) ? line.ingredient_id : named.get(normName(line.name));
    if (!key || settled.has(key)) continue;
    settled.add(key);
    const need = line.need_amount === null ? null : line.need_amount - (line.have_amount ?? 0);
    const got = coverage(byThing.get(key)!, need, line.need_unit, boughtOn);
    if (got.state === "part" && got.have) out.partly.push({ id: line.id, have_amount: (line.have_amount ?? 0) + got.have });
    else out.tick.push(line.id);
  }
  return out;
}

/** An unticked line on an open list, with the meals that need it. */
export interface OpenItem extends ListLine {
  meal_ids: string[];
}

/** Everything putting a receipt away will change, worked out before anything is saved. */
export function planPutAway(lines: ReceiptLine[], chosen: Set<string>, open: OpenItem[], boughtOn: string) {
  const { tick, partly } = settleList(lines.map((l) => l.lot), open, boughtOn);
  return {
    lots: lines.filter((l) => chosen.has(l.item.id)).map((l) => ({ ...l.lot, receipt_item_id: l.item.id })),
    tick,
    partly,
    /** Still to buy on the main list, for planned meals. */
    stillNeeded: open.filter((i) => i.list_kind === "main" && i.meal_ids.length > 0 && !tick.includes(i.id)),
  };
}
