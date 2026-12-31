import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Household } from "../types";
import { dinnerChanges } from "../dinner-stock";
import { localDate } from "../notifications";
import { buildIndex, type DictEntry } from "../normalise";
import type { ShopIngredient, ShopMeal } from "../shopping";
import { lotFromText, lotLabel, type StockLot } from "../stock";
import { InputError, type Tx } from "./db";
import type { stockItem } from "./freezer";

export const stockInput = z.object({
  add: z.array(z.string().trim().min(1).max(200)).max(200).default([]).describe('One thing each, amount first: "1.4 kg beef mince", "2 tins tomatoes". Leave the amount out if unknown.'),
  remove: z.array(z.string().uuid()).max(200).default([]).describe("Lot IDs from get_stock that are used up or wrong"),
});

export async function stock(sql: Tx, home: Household) {
  return sql<StockLot[]>`select id, ingredient_id, name, section, amount::float, unit, packs::float, check_on::text, added_on::text
    from stock_items where household_id=${home.id} order by name, added_on, id`;
}

const dictionaryOf = (sql: Tx, home: Household) => sql<DictEntry[]>`select id,name,section,buy_as,aliases,shelf_life_days,shop
  from ingredients where household_id=${home.id} order by name`;

export function readStock(lots: StockLot[], today: string) {
  return lots.map(l => ({ id: l.id, name: l.name, have: lotLabel(l), section: l.section, added_on: l.added_on,
    ...(l.check_on && l.check_on < today ? { may_be_gone: true } : {}) }));
}

/** Saved stock as preview_plan's stock. Doubtful lots go in without an amount, so they become checks. */
export function asPlanStock(lots: StockLot[], today: string): z.infer<typeof stockItem>[] {
  return lots.flatMap(({ name, amount, unit, packs, check_on }) => {
    if ((check_on && check_on < today) || (amount === null && packs === null)) return [{ name, unit: "count" }];
    return [
      ...(amount !== null ? [{ name, amount, unit: unit! }] : []),
      ...(packs !== null ? ["tin","pkt","jar","bag"].map(u => ({ name, amount: packs, unit: u })) : []),
    ];
  });
}

export async function reviewStock(sql: Tx, home: Household, input: z.infer<typeof stockInput>) {
  if (!input.add.length && !input.remove.length) throw new InputError("Give something to add or remove.");
  const today = localDate(new Date(), home.timezone);
  const index = buildIndex([...await dictionaryOf(sql, home)]);
  const add = input.add.map(text => {
    const lot = lotFromText(text, index, today);
    if (!lot) throw new InputError("Check the things to add.");
    return { ...lot, have: lotLabel(lot) };
  });
  const lots = await stock(sql, home);
  const remove = input.remove.map(id => {
    const lot = lots.find(l => l.id === id);
    if (!lot) throw new InputError("Stock changed. Read it again.");
    return { id, name: lot.name, have: lotLabel(lot) };
  });
  return { kind: "stock" as const, input, add, remove };
}

export type StockReview = Awaited<ReturnType<typeof reviewStock>>;

export async function saveStock(sql: Tx, home: Household, review: StockReview) {
  const current = await reviewStock(sql, home, review.input);
  if (!isDeepStrictEqual(current, review)) throw new InputError("Stock changed. Preview again.");
  if (review.add.length) await sql`insert into stock_items ${sql(review.add.map(({ have: _have, ...lot }) => ({ ...lot, household_id: home.id })))}`;
  if (review.remove.length) await sql`delete from stock_items where household_id=${home.id} and id = any(${review.remove.map(r => r.id)}::uuid[])`;
  return { added: review.add.length, removed: review.remove.length };
}

/** The connector's side of "We had this": take the dinner out of stock, once. */
export async function takeDinner(sql: Tx, home: Household, logId: string) {
  const lots = await stock(sql, home);
  if (!lots.length) return;
  const [log] = await sql`update meal_log set stock_used=true where id=${logId} and not stock_used and meal_id is not null
    returning date::text, meal_id, variation_id`;
  if (!log) return;
  const [meal] = await sql<ShopMeal[]>`select id, name, servings, kind from meals where id=${log.meal_id}`;
  const ingredients = await sql<ShopIngredient[]>`select meal_id, variation_id, name, quantity::float, unit, section, optional, ingredient_id
    from meal_ingredients where meal_id=${log.meal_id}`;
  const [{ extra }] = await sql`select count(*)::int extra from plan_slots l join plan_slots s on s.id=l.leftovers_of_slot_id
    where s.household_id=${home.id} and s.date=${log.date} and s.meal_id=${log.meal_id}`;
  const changes = dinnerChanges({ date: log.date, variation_id: log.variation_id, meal, ingredients: [...ingredients],
    dictionary: [...await dictionaryOf(sql, home)], servings: home.default_servings, extraBatches: extra }, [...lots]);
  for (const { id, left } of changes) {
    if (left) await sql`update stock_items set amount=${left.amount}, packs=${left.packs} where id=${id}`;
    else await sql`delete from stock_items where id=${id}`;
  }
}
