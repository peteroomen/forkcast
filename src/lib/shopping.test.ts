import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLists, normName, pantryCovers, type PantryEntry, type ShopIngredient, type ShopSlot } from "./shopping";

const slot = (id: string, date: string, meal_id: string | null, over: Partial<ShopSlot> = {}): ShopSlot => ({
  id, date, slot_type: "cook", meal_id, variation_id: null, leftovers_of_slot_id: null, ...over,
});
const ing = (meal_id: string, name: string, quantity: number | null, unit: string | null, section: string, over: Partial<ShopIngredient> = {}): ShopIngredient => ({
  meal_id, variation_id: null, name, quantity, unit, section, optional: false, ...over,
});

const meals = [
  { id: "bol", name: "Bolognese", servings: 4 },
  { id: "taco", name: "Tacos", servings: 5 },
  { id: "salad", name: "Tabbouleh", servings: 5 },
  { id: "mr", name: "Mince & Rice", servings: 4 },
  { id: "empty", name: "Baked Potatoes", servings: 4 },
];
const ingredients: ShopIngredient[] = [
  ing("bol", "beef mince", 500, "g", "meat_seafood"),
  ing("bol", "onion", 1, null, "produce"),
  ing("bol", "garlic cloves", 2, null, "produce"),
  ing("bol", "olive oil", 2, "tbsp", "pantry"),
  ing("taco", "beef mince", 500, "g", "meat_seafood"),
  ing("taco", "lettuce", 1, null, "produce"),
  ing("taco", "sour cream", null, null, "dairy_eggs"),
  ing("salad", "parsley", 2, "bunch", "produce"),
  ing("salad", "bulgur wheat", 1, "cup", "pantry"),
  ing("mr", "beef mince", 500, "g", "meat_seafood"),
  ing("mr", "dried apricots", 0.5, "cup", "pantry", { variation_id: "moroccan" }),
  ing("mr", "black beans", 1, "tin", "pantry", { variation_id: "mexican" }),
];
const pantry: PantryEntry[] = [
  { name: "Olive oil", tier: "always", section: "pantry", regular_quantity: null },
  { name: "Garlic", tier: "usually", section: "produce", regular_quantity: null },
  { name: "Milk", tier: "regular", section: "dairy_eggs", regular_quantity: "3L" },
];
const base = { meals, ingredients, pantry, servings: 5, startDate: "2026-11-28", lengthDays: 14, from: "2026-11-28" };

test("names and pantry matching", () => {
  assert.equal(normName("Tomatoes, diced"), "tomato diced");
  assert.ok(pantryCovers("Garlic", "garlic cloves"));
  assert.ok(pantryCovers("Rice", "white rice"));
  assert.ok(!pantryCovers("Rice", "rice noodles extra") === false); // words subset still matches
  assert.ok(!pantryCovers("Chicken stock", "chicken thighs"));
});

test("merges, scales to the household and skips always-have items", () => {
  const r = buildLists({ ...base, slots: [slot("a", "2026-11-28", "bol"), slot("b", "2026-11-29", "taco")] });
  const mince = r.items.find((i) => i.name === "Beef mince")!;
  // Bolognese 500g for 4 → 625g for 5, plus tacos 500g (already for 5).
  assert.equal(mince.quantity, "1.13kg");
  assert.deepEqual(mince.meal_ids.sort(), ["bol", "taco"]);
  assert.ok(!r.items.some((i) => i.name.toLowerCase() === "olive oil"));
  assert.deepEqual(r.assumed, ["Olive oil"]);
  assert.equal(r.items.find((i) => i.name === "Sour cream")!.quantity, null);
});

test("usually-have items are flagged for a have/need check under the pantry name", () => {
  const r = buildLists({ ...base, slots: [slot("a", "2026-11-28", "bol")] });
  const garlic = r.items.find((i) => i.name === "Garlic")!;
  assert.equal(garlic.needs_check, true);
});

test("regulars always go on the main list", () => {
  const r = buildLists({ ...base, slots: [] });
  assert.deepEqual(r.items.map((i) => [i.name, i.quantity, i.source]), [["Milk", "3L", "regular"]]);
});

test("leftovers nights double the source meal", () => {
  const r = buildLists({
    ...base,
    slots: [slot("a", "2026-11-28", "taco"), slot("b", "2026-11-29", null, { slot_type: "leftovers", leftovers_of_slot_id: "a" })],
  });
  assert.equal(r.items.find((i) => i.name === "Beef mince")!.quantity, "1kg");
  assert.equal(r.items.find((i) => i.name === "Lettuce")!.quantity, "2");
});

test("fresh food for week two goes on the top-up list", () => {
  const r = buildLists({ ...base, slots: [slot("a", "2026-11-29", "salad"), slot("b", "2026-12-06", "taco")] });
  const lettuce = r.items.find((i) => i.name === "Lettuce")!;
  assert.equal(lettuce.list, "top_up");
  assert.equal(r.items.find((i) => i.name === "Parsley")!.list, "main");
  assert.equal(r.items.find((i) => i.name === "Beef mince")!.list, "main"); // meat keeps in the freezer
  assert.equal(r.topUpOn, "2026-12-04");
});

test("variations add their own ingredients; meals without ingredients are reported", () => {
  const r = buildLists({ ...base, slots: [slot("a", "2026-11-28", "mr", { variation_id: "mexican" }), slot("b", "2026-11-30", "empty")] });
  assert.ok(r.items.some((i) => i.name === "Black beans"));
  assert.ok(!r.items.some((i) => i.name === "Dried apricots"));
  assert.deepEqual(r.missing, [{ meal_id: "empty", name: "Baked Potatoes" }]);
});

test("past nights aren't shopped for; sorted in store order", () => {
  const r = buildLists({ ...base, from: "2026-11-29", slots: [slot("a", "2026-11-28", "bol"), slot("b", "2026-11-29", "salad")] });
  assert.ok(!r.items.some((i) => i.name === "Beef mince"));
  const sections = r.items.map((i) => i.section);
  assert.equal(sections[0], "produce");
});

test("list names read naturally", async () => {
  const { tidyName } = await import("./shopping");
  assert.equal(tidyName("Bone in Chicken"), "Bone in chicken");
  assert.equal(tidyName("Corriander"), "Coriander");
  assert.equal(tidyName("tinned tomatos"), "Tinned tomatoes");
  assert.equal(tidyName("LKK honey soy sauce packet"), "LKK honey soy sauce packet");
  assert.equal(tidyName("2 scallions".replace("2 ", "")), "Spring onions");
});

test("usually-have items are asked once, on the main shop", () => {
  const r = buildLists({ ...base, slots: [slot("a", "2026-11-28", "bol"), slot("b", "2026-12-06", "bol")] });
  const garlic = r.items.filter((i) => i.name === "Garlic");
  assert.equal(garlic.length, 1);
  assert.equal(garlic[0].list, "main");
});

import { SEED_INGREDIENTS } from "./ingredient-seed";

test("with the dictionary, today's real list comes out clean", () => {
  const dictionary = SEED_INGREDIENTS.map((s, i) => ({ id: `d${i}`, name: s.name, section: s.section, buy_as: s.buy, aliases: s.aliases ?? [] }));
  const meals = [
    { id: "yaki", name: "Yakisoba", servings: 3 },
    { id: "pork", name: "Red Cooked Pork", servings: 4 },
    { id: "jamie", name: "Butter Chicken Drumsticks", servings: 4 },
    { id: "pad", name: "Pad See Ew", servings: 2 },
  ];
  const ing = (meal_id: string, name: string, quantity: number | null, unit: string | null, section = "other") =>
    ({ meal_id, variation_id: null, name, quantity, unit, section, optional: false });
  const ingredients = [
    ing("yaki", "yakisoba noodles", 3, null),          // was "servings yakisoba noodles"
    ing("yaki", "inches carrot", 4, null),             // was "Inches carrot (7)"
    ing("yaki", "head green cabbage", 0.25, "small"),  // was "Head green cabbage 0.4 small"
    ing("yaki", "thinly sliced pork belly", 340, "g"),
    ing("yaki", "oyster sauce", 4, "tsp"),             // was "6⅔ tsp"
    ing("yaki", "spring onions/spring onions", 2, null),
    ing("yaki", "water", 2, "tbsp"),
    ing("pork", "pork belly", 600, "g"),
    ing("pork", "light soy sauce", 2, "tbsp"),
    ing("pork", "ginger", 5, "slice"),
    ing("jamie", "Corriander", null, null, "pantry"),   // typo + wrong section
    ing("jamie", "Tumeric", null, null),
    ing("jamie", "Tinned tomatos", null, null),
    ing("jamie", "carrot", 1, null),
    ing("pad", "chicken stock", 0.5, "cup"),
  ];
  const slots = meals.map((m, i) => ({ id: `s${i}`, date: `2026-11-2${8 + i}`.replace("2026-11-210", "2026-11-30").replace("2026-11-211", "2026-12-01"), slot_type: "cook" as const, meal_id: m.id, variation_id: null, leftovers_of_slot_id: null }));
  const r = buildLists({ slots, meals, ingredients, pantry: [], dictionary, servings: 5, startDate: "2026-11-28", lengthDays: 14, from: "2026-11-28" });
  const byName = Object.fromEntries(r.items.map((i) => [i.name, i]));

  assert.ok(byName["Yakisoba noodles"], "yakisoba noodles named properly");
  assert.equal(byName["Yakisoba noodles"].section, "international");
  assert.ok(byName["Carrots"] && !byName["Inches carrot"], "carrots merged");
  assert.equal(byName["Carrots"].meal_ids.length, 2);
  assert.equal(byName["Cabbage"].quantity, "1", "a whole cabbage, not 0.4");
  assert.equal(byName["Oyster sauce"].quantity, null, "bottles have no amount");
  assert.equal(byName["Soy sauce"].quantity, null);
  assert.equal(byName["Ginger"].quantity, null, "5 slices isn't something you buy");
  assert.equal(byName["Spring onions"].name, "Spring onions");
  assert.equal(byName["Coriander"].section, "produce", "section comes from the dictionary");
  assert.ok(byName["Turmeric"] && byName["Tinned tomatoes"]);
  assert.ok(!byName["Water"], "water is never on the list");
  assert.equal(byName["Sliced pork belly"].quantity, "565g");
  assert.equal(byName["Pork belly"].quantity, "750g");
  assert.equal(byName["Chicken stock"].quantity, "315ml", "stock in ml, scaled from 2 serves to 5");
  assert.equal(byName["Pork belly"].need_amount, 750);
  assert.equal(byName["Pork belly"].need_unit, "g");
});

test("have some: shows what's left", async () => {
  const { remainingLabel } = await import("./shopping");
  const base = { quantity: "750g", need_amount: 750, need_unit: "g", have_amount: null, have_some: false };
  assert.equal(remainingLabel(base), "750g");
  assert.equal(remainingLabel({ ...base, have_amount: 500 }), "250g more");
  assert.equal(remainingLabel({ ...base, have_amount: 800 }), null);
  assert.equal(remainingLabel({ ...base, quantity: "9", need_amount: 9, need_unit: "count", have_amount: 4 }), "5 more");
  assert.equal(remainingLabel({ ...base, quantity: null, need_amount: null, need_unit: null, have_some: true }), "have some");
  assert.equal(remainingLabel({ ...base, quantity: "2 tins", need_amount: 2, need_unit: "tin", have_amount: 1 }), "1 tin more");
});

test("items go to the shop their dictionary entry says", () => {
  const dictionary = [
    { id: "d-mince", name: "Beef mince", section: "meat_seafood", buy_as: "weight" as const, aliases: ["ground beef"], shop: "butcher" },
    { id: "d-lettuce", name: "Lettuce", section: "produce", buy_as: "count" as const, aliases: [], shop: "supermarket" },
    { id: "d-milk", name: "Milk", section: "dairy_eggs", buy_as: "volume" as const, aliases: [], shop: "costco" },
  ];
  const built = buildLists({ ...base, dictionary, lengthDays: 7, slots: [slot("a", "2026-11-28", "taco")] });
  const by = (n: string) => built.items.find((i) => i.name === n);
  assert.equal(by("Beef mince")?.shop, "butcher");
  assert.equal(by("Lettuce")?.shop, "supermarket");
  assert.equal(by("Milk")?.shop, "costco", "regular pantry items follow their entry too");
  assert.equal(by("Sour cream")?.shop, "supermarket", "unknown things default to the supermarket");
});

test("ready-made products aren't guessed into ingredients", () => {
  const dictionary = [{ id: "d-sheets", name: "Lasagne sheets", section: "pantry", buy_as: "pack" as const, aliases: ["lasagne"], shop: "supermarket" }];
  const built = buildLists({
    ...base, dictionary, lengthDays: 7, pantry: [],
    meals: [{ id: "lz", name: "Costco lasagne", servings: 5, kind: "ready" }],
    ingredients: [ing("lz", "Costco lasagne", null, null, "frozen")],
    slots: [slot("a", "2026-11-28", "lz")],
  });
  assert.deepEqual(built.items.map((i) => [i.name, i.section, i.ingredient_id]), [["Costco lasagne", "frozen", null]]);
});

test("items follow the household's aisle order", () => {
  const slots = [slot("a", "2026-11-28", "bol"), slot("b", "2026-11-29", "taco")];
  const sections = (r: ReturnType<typeof buildLists>) => [...new Set(r.items.map((i) => i.section))];
  assert.deepEqual(sections(buildLists({ ...base, slots })), ["produce", "meat_seafood", "dairy_eggs"]);
  assert.deepEqual(sections(buildLists({ ...base, slots, aisleOrder: ["meat_seafood", "dairy_eggs"] })), ["meat_seafood", "dairy_eggs", "produce"]);
});
