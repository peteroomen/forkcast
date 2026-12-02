import { test } from "node:test";
import assert from "node:assert/strict";
import { freezerItems, methodSteps, tonightMode } from "./tonight";

test("mode follows the clock", () => {
  const at = (h: number, m = 0) => tonightMode(h * 60 + m, "16:00:00", "21:00");
  assert.equal(at(7, 30), "day");
  assert.equal(at(15, 59), "day");
  assert.equal(at(16), "cook");
  assert.equal(at(20, 59), "cook");
  assert.equal(at(21), "night");
  assert.equal(at(23, 30), "night");
  assert.equal(at(0, 5), "day", "after midnight it's a new day");
});

test("freezer list: meat and fish for this version only", () => {
  const ings = [
    { name: "beef mince", section: "meat_seafood", variation_id: null },
    { name: "chicken thighs (boneless), diced", section: "meat_seafood", variation_id: "v2" },
    { name: "Beef mince", section: "meat_seafood", variation_id: null },
    { name: "onion", section: "produce", variation_id: null },
  ];
  assert.deepEqual(freezerItems(ings, null), ["beef mince"]);
  assert.deepEqual(freezerItems(ings, "v2"), ["beef mince", "chicken thighs"]);
});

test("method steps", () => {
  assert.deepEqual(methodSteps("1. Brown the mince.\n2) Add sauce\n\nStep 3: Simmer 20 min"), ["Brown the mince.", "Add sauce", "Simmer 20 min"]);
  assert.deepEqual(methodSteps("Brown the mince. Add the sauce. Simmer for 20 min. Serve."), ["Brown the mince.", "Add the sauce.", "Simmer for 20 min.", "Serve."]);
  assert.deepEqual(methodSteps("Heat it up. Eat."), ["Heat it up. Eat."]);
  assert.deepEqual(methodSteps(null), []);
});
