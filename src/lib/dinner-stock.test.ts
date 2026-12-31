import test from "node:test";
import assert from "node:assert/strict";
import { dinnerChanges } from "./dinner-stock";
import type { DictEntry } from "./normalise";
import { listFromStock, mealStockShares, type StockLot } from "./stock";

const date = "2030-01-10";
const dictionary: DictEntry[] = [
  { id: "mince", name: "Beef mince", section: "meat_seafood", buy_as: "weight", aliases: [] },
  { id: "tom", name: "Tinned tomatoes", section: "pantry", buy_as: "pack", aliases: [] },
];
const lot = (id: string, extra: Partial<StockLot> = {}): StockLot => ({
  id, ingredient_id: "mince", name: "Beef mince", section: "meat_seafood", amount: 1000, unit: "g", packs: null, check_on: null, added_on: "2030-01-01", ...extra,
});
const ingredient = (name: string, quantity: number | null, unit: string | null, extra = {}) => ({
  meal_id: "chilli", variation_id: null as string | null, name, quantity, unit, section: "other", optional: false, ingredient_id: null, ...extra,
});
const dinner = (extra = {}) => ({
  date, variation_id: null, meal: { id: "chilli", name: "Chilli", servings: 4 }, dictionary, servings: 4, extraBatches: 0,
  ingredients: [ingredient("beef mince", 400, "g"), ingredient("tinned tomatoes", 1, "tin")], ...extra,
});
const tins = lot("t", { ingredient_id: "tom", name: "Tinned tomatoes", amount: 800, packs: 2 });

test("a dinner takes its ingredients out of stock, scaled for the household", () => {
  assert.deepEqual(dinnerChanges(dinner(), [lot("m"), tins]), [
    { id: "m", left: { amount: 600, packs: null } },
    { id: "t", left: { amount: 400, packs: 1 } },
  ]);
  assert.deepEqual(dinnerChanges(dinner({ servings: 8 }), [lot("m")])[0].left, { amount: 200, packs: null });
  assert.deepEqual(dinnerChanges(dinner({ extraBatches: 1 }), [lot("m")])[0].left, { amount: 200, packs: null });
});

test("other variations, optional things and later shops aren't touched", () => {
  assert.deepEqual(dinnerChanges(dinner({ ingredients: [ingredient("beef mince", 400, "g", { variation_id: "mild" })], variation_id: "hot" }), [lot("m")]), []);
  assert.deepEqual(dinnerChanges(dinner({ ingredients: [ingredient("beef mince", 400, "g", { optional: true })] }), [lot("m")]), []);
  assert.deepEqual(dinnerChanges(dinner(), [lot("m", { added_on: "2030-01-11" })]), []);
});

const need = (need_amount: number | null, extra = {}) => ({ ingredient_id: "mince", name: "Beef mince", need_amount, need_unit: "g", source: "meal", ...extra });

test("the same mince can't cover two lists", () => {
  assert.deepEqual(listFromStock([need(700), need(700)], [lot("m")], date), [
    { have: true, have_amount: 700, needs_check: false },
    { have: false, have_amount: 300, needs_check: false },
  ]);
  assert.deepEqual(listFromStock([need(1000), need(1)], [lot("m")], date)[1], null);
});

test("an overdue lot isn't used up in place of the fresh one", () => {
  const lots = [lot("old", { amount: 500, check_on: "2030-01-05" }), lot("new", { amount: 500, added_on: "2030-01-08" })];
  assert.deepEqual(listFromStock([need(500), need(500)], lots, date), [
    { have: true, have_amount: 500, needs_check: false },
    { have: false, have_amount: null, needs_check: true },
  ]);
});

test("doubtful stock asks, and every-shop things stay listed", () => {
  assert.equal(listFromStock([need(100)], [lot("m", { check_on: "2030-01-01" })], date)[0]?.needs_check, true);
  assert.equal(listFromStock([need(100, { source: "regular" })], [lot("m")], date)[0], null);
  assert.equal(listFromStock([need(null)], [lot("m")], date)[0]?.have, true);
});

test("a meal's share in stock leans on its meat and ignores the always-haves", () => {
  const rows = [
    ingredient("Beef mince", 1, null, { ingredient_id: "mince", section: "meat_seafood" }),
    ingredient("Tinned tomatoes", 1, null, { ingredient_id: "tom" }),
    ingredient("Salt", null, null),
  ];
  const share = (lots: StockLot[]) => mealStockShares(rows, lots, new Set(["salt"]), date).chilli;
  assert.equal(share([lot("m")]), 0.75);
  assert.equal(share([tins]), 0.25);
  assert.equal(share([lot("m", { check_on: "2030-01-01" })]), undefined);
});
