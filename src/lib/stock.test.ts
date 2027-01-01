import test from "node:test";
import assert from "node:assert/strict";
import { buildIndex, type DictEntry } from "./normalise";
import { coverage, identify, lotFromText, lotLabel, retypedLot, consume, type StockLot } from "./stock";

const today = "2030-01-10";
const entry = (id: string, name: string, section: string, extra: Partial<DictEntry> = {}): DictEntry => ({ id, name, section, buy_as: "pack", aliases: [], ...extra });
const index = buildIndex([
  entry("mince", "Beef mince", "meat_seafood"),
  entry("tom", "Tinned tomatoes", "pantry"),
  entry("onion", "Onion", "produce", { aliases: ["brown onions"] }),
  entry("milk", "Milk", "dairy_eggs", { shelf_life_days: 7 }),
]);
let n = 0;
const lot = (extra: Partial<StockLot> = {}): StockLot => ({
  id: String(++n), ingredient_id: "mince", name: "Beef mince", section: "meat_seafood", amount: 500, unit: "g", packs: null, check_on: null, added_on: "2030-01-01", ...extra,
});

test("a typed line becomes a lot, in base units and linked when sure", () => {
  const pick = (t: string) => {
    const { ingredient_id, amount, unit, packs, check_on } = lotFromText(t, index, today)!;
    return { ingredient_id, amount, unit, packs, check_on };
  };
  assert.deepEqual(pick("1.4 kg beef mince"), { ingredient_id: "mince", amount: 1400, unit: "g", packs: null, check_on: null });
  assert.deepEqual(pick("2 tins tinned tomatoes"), { ingredient_id: "tom", amount: null, unit: null, packs: 2, check_on: null });
  assert.equal(pick("2 tins tomatoes").ingredient_id, "tom");
  assert.deepEqual(pick("3 brown onions"), { ingredient_id: "onion", amount: 3, unit: "count", packs: null, check_on: "2030-01-20" });
  assert.deepEqual(pick("milk"), { ingredient_id: "milk", amount: null, unit: null, packs: null, check_on: "2030-01-17" });
  assert.equal(lotFromText("dragonfruit", index, today)!.ingredient_id, null);
  assert.equal(lotFromText("  ", index, today), null);
});

test("a different product isn't mistaken for the ingredient", () => {
  const shelf = buildIndex([
    entry("beans", "Mixed beans", "pantry", { aliases: ["beans"] }), entry("tom", "Tomatoes", "produce", { aliases: ["diced tomatoes"] }),
    entry("tins", "Tinned tomatoes", "pantry", { aliases: ["tinned diced tomatoes"] }), entry("oreg", "Dried oregano", "pantry", { aliases: ["oregano"] }), entry("milk", "Milk", "dairy_eggs"),
  ]);
  const id = (name: string) => identify(name, shelf).entry?.id ?? null;
  assert.equal(id("coffee beans"), null);
  assert.equal(id("oat milk"), null);
  assert.equal(id("tinned diced tomatoes with garlic and oregano"), "tins");
  assert.equal(id("diced tomatoes with garlic and oregano"), "tom");
  assert.equal(id("green beans"), "beans", "still a guess the review screen shows");
});

test("stock covers a need only in units that compare", () => {
  const lots = [lot(), lot({ amount: 400 })];
  assert.deepEqual(coverage(lots, 900, "g", today), { state: "full", have: 900 });
  assert.deepEqual(coverage(lots, 1000, "g", today), { state: "part", have: 900 });
  assert.equal(coverage(lots, 2, "count", today).state, "check");
  assert.equal(coverage([lot({ amount: 800, packs: 2 })], 2, "tin", today).state, "full");
  assert.equal(coverage([], 1, "g", today).state, "none");
});

test("unmeasured or old stock is a question, never an assumption", () => {
  const old = lot({ check_on: "2030-01-09" });
  assert.equal(coverage([old], 100, "g", today).state, "check");
  assert.equal(coverage([old], null, null, today).state, "check");
  assert.equal(coverage([lot({ amount: null, unit: null })], 100, "g", today).state, "check");
  assert.equal(coverage([lot({ amount: null, unit: null })], null, null, today).state, "full");
  assert.equal(coverage([lot({ check_on: today })], 100, "g", today).state, "full", "good through its check day");
});

test("a dinner uses the oldest first and finishes lots", () => {
  const newer = lot({ added_on: "2030-01-05" });
  const older = lot({ amount: 300 });
  assert.deepEqual(consume([newer, older], [{ key: "mince", amount: 500, unit: "g" }]), [
    { id: older.id, left: null },
    { id: newer.id, left: { amount: 300, packs: null } },
  ]);
});

test("packs and weight run down together, and two needs share one lot", () => {
  const tins = lot({ ingredient_id: "tom", name: "Tinned tomatoes", amount: 1200, packs: 3 });
  assert.deepEqual(consume([tins], [{ key: "tom", amount: 1, unit: "tin" }, { key: "tom", amount: 400, unit: "g" }]), [
    { id: tins.id, left: { amount: 400, packs: 1 } },
  ]);
});

test("rounding never leaves a zero, which the database refuses", () => {
  const bag = lot({ amount: 100, packs: 0.1 });
  assert.deepEqual(consume([bag], [{ key: "mince", amount: 97, unit: "g" }]), [{ id: bag.id, left: { amount: 3, packs: null } }]);
  const pinch = lot({ amount: 0.01 });
  assert.deepEqual(consume([pinch], [{ key: "mince", amount: 0.009, unit: "g" }]), [{ id: pinch.id, left: null }]);
});

test("what can't be measured is left alone", () => {
  assert.deepEqual(consume([lot({ ingredient_id: "onion", amount: 753 })], [{ key: "onion", amount: 2, unit: "count" }]), []);
  assert.deepEqual(consume([lot()], [{ key: "mince", amount: null, unit: null }]), []);
  assert.deepEqual(consume([lot()], [{ key: "other", amount: 5, unit: "g" }]), []);
});

test("correcting an amount doesn't make old food fresh", () => {
  const onions = lot({ ingredient_id: "onion", name: "Onion", amount: 6, unit: "count", check_on: "2030-01-11" });
  assert.deepEqual(retypedLot(onions, "5 onion", index), { ...lotFromText("5 onion", index, "2030-01-01"), check_on: "2030-01-11" });
  assert.equal(retypedLot({ ...onions, check_on: "2030-01-25" }, "5 onion", index)!.check_on, "2030-01-25", "still good, as they said");
  const milk = retypedLot(onions, "2 l milk", index)!;
  assert.deepEqual([milk.check_on, milk.added_on], ["2030-01-08", "2030-01-01"], "a different thing, as old as it was");
  assert.equal(retypedLot(lot({ amount: 800, packs: 2 }), "400 g beef mince", index)!.packs, 1);
  const tins = lot({ ingredient_id: "tom", name: "Tinned tomatoes", amount: 800, packs: 2 });
  const rice = retypedLot(tins, "800 g rice", index)!;
  assert.deepEqual([rice.amount, rice.packs], [800, null], "the tomatoes' tins don't become bags of rice");
  assert.equal(coverage([rice], 2, "bag", today).state, "check");
});

test("labels read naturally", () => {
  assert.equal(lotLabel(lot({ amount: 1400 })), "1.4kg");
  assert.equal(lotLabel(lot({ amount: 800, packs: 2 })), "2 packs · 800g");
  assert.equal(lotLabel(lot({ amount: 6, unit: "count", packs: 1 })), "6");
  assert.equal(lotLabel(lot({ amount: null, unit: null })), "some");
});
