import test from "node:test";
import assert from "node:assert/strict";
import { allocate } from "./mcp/freezer";
import { buildLists } from "./shopping";

function dinners(amounts: (number | null)[], section = "meat") {
  const slots = amounts.map((_, i) => ({
    id: String(i), date: i ? "2030-01-09" : "2030-01-01", slot_type: "cook" as const,
    meal_id: String(i), variation_id: null, leftovers_of_slot_id: null,
  }));
  return buildLists({
    slots, pantry: [], startDate: slots[0].date, lengthDays: 14, from: slots[0].date, servings: 4,
    meals: slots.map(s => ({ id: s.id, name: s.id, servings: 4 })),
    ingredients: slots.map((s,i) => ({ meal_id: s.id, name: "Mince", section, variation_id: null,
      quantity: amounts[i], unit: "g", optional: false })),
  });
}

test("one kilo can only be allocated once across two dinners", () => {
  const result = allocate(dinners([600,600]), [{ name: "mince", amount: 1, unit: "kg" }]);
  assert.equal(result.buy[0].remaining, 200);
  assert.equal(result.purchases, 1);
  assert.equal(result.used.reduce((n,item) => n + item.amount, 0), 1000);
});

test("unknown stock or incompatible packs need a check", () => {
  for (const amount of [undefined, 2]) {
    const result = allocate(dinners([600]), [{ name: "mince", amount, unit: "pack" }]);
    assert.equal(result.check.length, 1);
    assert.equal(result.used.length, 0);
  }
});

test("a repeated ingredient counts once even across shops", () => {
  const list = dinners([600,600], "produce");
  assert.equal(list.items.length, 2);
  assert.equal(allocate(list, []).purchases, 1);
  assert.equal(allocate(list, [{ name: "Mince", unit: "g", amount: 700 }]).buy[0].remaining, 500);
});

test("unmatched stock is returned for clarification", () => {
  const frozen = { name: "Frozen mince", amount: 1, unit: "kg" };
  assert.deepEqual(allocate(dinners([600]), [frozen]).unmatched, [frozen]);
  assert.deepEqual(allocate(dinners([600]), [{ ...frozen, name: "Mince" }]).unmatched, []);
});
