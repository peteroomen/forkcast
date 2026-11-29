import { test } from "node:test";
import assert from "node:assert/strict";
import { SEED_INGREDIENTS } from "./ingredient-seed";
import { buildIndex, cleanName, matchIngredient, type DictEntry } from "./normalise";
import { parseIngredient } from "./ingredients";

const dict: DictEntry[] = SEED_INGREDIENTS.map((s, i) => ({ id: `i${i}`, name: s.name, section: s.section, buy_as: s.buy, aliases: s.aliases ?? [] }));
const index = buildIndex(dict);

/** Parse a recipe line the way the app does, then match it. */
const m = (line: string) => {
  const p = parseIngredient(line);
  return matchIngredient(p.name, index, p.quantity, p.unit);
};
const name = (line: string) => m(line).entry?.name ?? null;

test("seed has no duplicate names or aliases across entries", () => {
  const seen = new Map<string, string>();
  for (const e of dict) {
    for (const n of [e.name, ...e.aliases]) {
      const key = n.toLowerCase();
      assert.ok(!seen.has(key) || seen.get(key) === e.name, `"${n}" is in both ${seen.get(key)} and ${e.name}`);
      seen.set(key, e.name);
    }
  }
});

test("today's list problems resolve", () => {
  assert.equal(name("7 inches carrot"), "Carrots");
  assert.equal(name("¼ small head green cabbage, 1/2 lb, 227 g"), "Cabbage");
  assert.equal(name("3 servings yakisoba noodles, pre-steamed"), "Yakisoba noodles");
  assert.equal(name("4 tsp oyster sauce"), "Oyster sauce");
  assert.equal(name("Corriander"), "Coriander");
  assert.equal(name("Tumeric"), "Turmeric");
  assert.equal(name("Tinned tomatos"), "Tinned tomatoes");
  assert.equal(name("340g thinly sliced pork belly, see Notes below"), "Sliced pork belly");
  assert.equal(name("600g pork belly, about 1.3lb"), "Pork belly");
  assert.equal(name("3 shiitake mushrooms"), "Shiitake mushrooms");
  assert.equal(name("pickled red ginger"), "Pickled ginger");
  assert.equal(name("Bone in Chicken"), "Bone-in chicken thighs");
  assert.equal(name("Costco Meal"), "Ready-made meal");
});

test("same thing, many names", () => {
  for (const line of ["2 garlic cloves, minced", "3 cloves garlic", "1 tsp minced garlic", "garlic"]) assert.equal(name(line), "Garlic", line);
  for (const line of ["2 tbsp canola oil", "neutral oil", "2 tbsp peanut or canola oil", "vegetable oil"]) assert.equal(name(line), "Cooking oil", line);
  for (const line of ["1 brown onion", "1 large onion, diced", "½ yellow onion"]) assert.equal(name(line), "Onion", line);
  assert.equal(name("2 green onions/scallions"), "Spring onions");
});

test("different things stay different", () => {
  assert.equal(name("500g chicken breast"), "Chicken breast");
  assert.equal(name("4 chicken thighs, bone-in, skin on"), "Chicken thighs");
  assert.equal(name("1 red onion"), "Red onion");
  assert.equal(name("sour cream"), "Sour cream");
  assert.equal(name("300ml cream"), "Cream");
  assert.equal(name("1 tsp ground ginger"), "Ground ginger");
  assert.equal(name("2 slices ginger"), "Ginger");
  assert.equal(name("dark soy sauce"), "Dark soy sauce");
  assert.equal(name("2 tbsp light soy sauce"), "Soy sauce");
});

test("pepper: capsicum when it's a vegetable, black pepper otherwise", () => {
  assert.equal(name("1 red pepper, diced"), "Capsicum");
  assert.equal(name("2 peppers"), "Capsicum");
  assert.equal(name("1 red bell pepper"), "Capsicum");
  assert.equal(name("½ tsp black pepper"), "Black pepper");
  assert.equal(name("pepper"), "Black pepper");
  assert.equal(name("salt and pepper"), "Salt");
});

test("US recipe names come out in NZ terms", () => {
  assert.equal(name("1 lb ground beef"), "Beef mince");
  assert.equal(name("1 zucchini"), "Courgettes");
  assert.equal(name("2 tbsp cornstarch"), "Cornflour");
  assert.equal(name("1 cup heavy cream"), "Cream");
  assert.equal(name("1 sweet potato"), "Kumara");
  assert.equal(name("½ cup cilantro leaves"), "Coriander");
});

test("unknown things are left for review, guesses are flagged", () => {
  assert.equal(m("1 tbsp gochugaru").entry, null);
  const guess = m("dill sprigs and extra smoked salmon");
  assert.ok(guess.entry);
  assert.equal(cleanName("2 tbsp finely chopped fresh basil"), "basil");
});
