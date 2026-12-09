import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AISLE_ORDER, aisleOrderToSave, aisleSequence, sectionOrder, sectionRank } from "./sections";

test("no saved order gives the default walk-the-store order", () => {
  assert.deepEqual(aisleSequence(null), DEFAULT_AISLE_ORDER);
  assert.deepEqual(aisleSequence(undefined), DEFAULT_AISLE_ORDER);
  assert.deepEqual(aisleSequence([]), DEFAULT_AISLE_ORDER);
  assert.equal(sectionOrder(null).get("produce"), 0);
  assert.equal(sectionOrder(null).get("other"), DEFAULT_AISLE_ORDER.length - 1);
});

test("saved order comes first, missing sections are appended in default order", () => {
  const seq = aisleSequence(["meat_seafood", "frozen"]);
  assert.deepEqual(seq.slice(0, 3), ["meat_seafood", "frozen", "produce"]);
  assert.equal(seq.length, DEFAULT_AISLE_ORDER.length);
  assert.deepEqual([...seq].sort(), [...DEFAULT_AISLE_ORDER].sort());
  const order = sectionOrder(["meat_seafood", "frozen"]);
  assert.equal(order.get("meat_seafood"), 0);
  assert.equal(order.get("frozen"), 1);
  assert.equal(order.get("produce"), 2);
  assert.equal(order.get("bakery"), 3);
});

test("unknown ids and repeats are ignored", () => {
  const seq = aisleSequence(["gone_section", "drinks", "drinks", "produce"]);
  assert.deepEqual(seq.slice(0, 3), ["drinks", "produce", "bakery"]);
  assert.equal(seq.length, DEFAULT_AISLE_ORDER.length);
  assert.equal(sectionOrder(["gone_section"]).has("gone_section"), false);
});

test("sectionRank puts unknown sections last", () => {
  const order = sectionOrder(["meat_seafood"]);
  const sorted = ["mystery", "produce", "meat_seafood"].sort((a, b) => sectionRank(order, a) - sectionRank(order, b));
  assert.deepEqual(sorted, ["meat_seafood", "produce", "mystery"]);
});

test("aisleOrderToSave stores null for the default order", () => {
  assert.equal(aisleOrderToSave(DEFAULT_AISLE_ORDER), null);
  assert.equal(aisleOrderToSave([]), null);
  assert.equal(aisleOrderToSave(["produce"]), null);
  const moved = aisleOrderToSave(["meat_seafood"]);
  assert.equal(moved?.[0], "meat_seafood");
  assert.equal(moved?.length, DEFAULT_AISLE_ORDER.length);
});
