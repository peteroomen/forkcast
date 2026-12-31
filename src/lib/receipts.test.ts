import test from "node:test";
import assert from "node:assert/strict";
import { buildIndex, type DictEntry } from "./normalise";
import { planPutAway, receiptLines, settleList, type ListLine, type ReceiptItem } from "./receipts";

const day = "2030-01-10";
const entry = (id: string, name: string, section: string, aliases: string[] = []): DictEntry => ({ id, name, section, buy_as: "pack", aliases });
const index = buildIndex([
  entry("mince", "Beef mince", "meat_seafood"), entry("tom", "Tinned tomatoes", "pantry", ["whole peeled tomatoes"]),
  entry("carrot", "Carrots", "produce"), entry("choc", "Chocolate", "pantry"),
]);
let n = 0;
const item = (name: string, extra: Partial<ReceiptItem> = {}): ReceiptItem => ({
  id: String(++n), raw_text: name.toUpperCase(), name, quantity: 1, size_amount: null, size_unit: null, kind: "food", unsure: false, ...extra,
});
const line = (id: string, extra: Partial<ListLine> = {}): ListLine => ({
  id, name: "Carrots", ingredient_id: "carrot", need_amount: null, need_unit: null, have_amount: null, list_kind: "main", shop_on: null, ...extra,
});
const lots = (...items: ReceiptItem[]) => receiptLines(items, index, day).map((l) => l.lot);

test("receipt lines become lots with a total, packs and a check date", () => {
  const [tins, carrots, tape] = receiptLines(
    [item("whole peeled tomatoes", { quantity: 2, size_amount: 400, size_unit: "g" }), item("carrots", { size_amount: 753, size_unit: "g" }), item("sticky tape", { kind: "household" }), item("special", { kind: "discount" })],
    index, day,
  );
  assert.deepEqual([tins.lot.name, tins.lot.amount, tins.lot.packs, tins.lot.check_on], ["Tinned tomatoes", 800, 2, null]);
  assert.equal(carrots.lot.check_on, "2030-01-20");
  assert.equal(tape.lot.section, "household");
  assert.equal(tape.known, false);
});

test("a snack that only contains an ingredient's name isn't that ingredient", () => {
  const [biscuits] = receiptLines([item("chocolate chip biscuits")], index, day);
  assert.equal(biscuits.lot.ingredient_id, null);
  assert.equal(biscuits.known, false);
});

test("enough bought ticks the line; too little says how much there is", () => {
  const need = (need_amount: number, have_amount: number | null = null) => [line("m", { name: "Beef mince", ingredient_id: "mince", need_amount, need_unit: "g", have_amount })];
  const bought = lots(item("beef mince", { size_amount: 500, size_unit: "g" }));
  assert.deepEqual(settleList(bought, need(500), day), { tick: ["m"], partly: [] });
  assert.deepEqual(settleList(bought, need(1200), day), { tick: [], partly: [{ id: "m", have_amount: 500 }] });
  assert.deepEqual(settleList(bought, need(1200, 300), day), { tick: [], partly: [{ id: "m", have_amount: 800 }] });
  assert.deepEqual(settleList(bought, need(1200, 700), day), { tick: ["m"], partly: [] });
});

test("a line ticks when the amounts can't be compared", () => {
  const bought = lots(item("carrots", { size_amount: 753, size_unit: "g" }));
  assert.deepEqual(settleList(bought, [line("c", { need_amount: 4, need_unit: "count" })], day).tick, ["c"]);
});

test("next week's top-up isn't ticked by this week's shop", () => {
  const bought = lots(item("carrots"));
  const topUp = line("later", { list_kind: "top_up", shop_on: "2030-01-16" });
  assert.deepEqual(settleList(bought, [topUp, line("now")], day).tick, ["now"]);
  assert.deepEqual(settleList(bought, [topUp], day).tick, []);
  assert.deepEqual(settleList(bought, [topUp], "2030-01-15").tick, ["later"]);
});

test("putting away keeps the chosen lines, settles the list and says what's missing", () => {
  const lines = receiptLines([item("beef mince", { size_amount: 600, size_unit: "g" }), item("cookies")], index, day);
  const mince = { ...line("m", { name: "Beef mince", ingredient_id: "mince", need_amount: 1000, need_unit: "g" }), meal_ids: ["chilli"] };
  const plan = planPutAway(lines, new Set([lines[0].item.id]), [mince, { ...line("c"), meal_ids: [] }], day);
  assert.deepEqual(plan.lots.map((l) => [l.name, l.receipt_item_id]), [["Beef mince", lines[0].item.id]]);
  assert.deepEqual([plan.tick, plan.partly], [[], [{ id: "m", have_amount: 600 }]]);
  assert.deepEqual(plan.stillNeeded.map((i) => i.id), ["m"]);
});

test("hand-added things match by name", () => {
  const bought = lots(item("dishwasher tablets", { kind: "household" }));
  assert.deepEqual(settleList(bought, [line("d", { name: "Dishwasher tablets", ingredient_id: null, list_kind: "adhoc" })], day).tick, ["d"]);
  assert.deepEqual(settleList(bought, [line("x")], day).tick, []);
  const carrots = lots(item("carrots"));
  const typed = line("typed", { ingredient_id: null });
  assert.deepEqual(settleList(carrots, [typed], day).tick, ["typed"], "not linked, but the same name");
  assert.deepEqual(settleList(carrots, [typed, line("linked")], day).tick, ["typed"], "one purchase settles one line");
});
