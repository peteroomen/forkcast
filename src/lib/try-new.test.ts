import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planDates, type PlannerMeal } from "./planner";
import { effortFor, normaliseUrl, parseWpPosts, pickIdea, placeSuggestion, searchTerms, tasteProfile, type PlacementDay, type RecipeIdea } from "./try-new";

const meal = (over: Partial<PlannerMeal>): PlannerMeal => ({
  id: "x", name: "x", course: "main", effort: "medium", total_minutes: 40, weeknight_ok: true, fresh_heavy: false,
  batch_friendly: false, protein: null, cuisine: null, target_interval_days: 21, cook_ids: [], days_since: null,
  avg_rating: null, latest_make_again: null, ...over,
});

test("taste profile: liked cuisines and proteins come first, dropped ones sink", () => {
  const p = tasteProfile([
    meal({ cuisine: "Thai", protein: "chicken", avg_rating: 1, latest_make_again: "yes", days_since: 10 }),
    meal({ cuisine: "Thai", protein: "beef", avg_rating: 0.5 }),
    meal({ cuisine: "Mexican", protein: "beef" }),
    meal({ cuisine: "French", protein: "lamb", avg_rating: -1, latest_make_again: "no" }),
    meal({ cuisine: "Western", protein: "mixed" }),
    meal({ cuisine: "Italian", course: "dessert" }),
  ]);
  assert.deepEqual(p.cuisines.map((c) => c.name), ["thai", "mexican"]); // french negative, western vague, dessert ignored
  assert.equal(p.proteins[0].name, "chicken");
  assert.ok(!p.proteins.some((x) => x.name === "lamb" || x.name === "mixed"));
});

test("search terms pair the top cuisine and protein, and rotate with the seed", () => {
  const profile = tasteProfile([
    meal({ cuisine: "Thai", protein: "chicken", avg_rating: 1 }),
    meal({ cuisine: "Mexican", protein: "beef" }),
    meal({ cuisine: "Indian", protein: "vegetarian" }),
  ]);
  const t0 = searchTerms(profile, 0);
  assert.equal(t0[0], "thai chicken");
  assert.ok(t0.includes("thai"));
  assert.ok(searchTerms(profile, 0, 50).includes("vegetarian indian"));
  const t1 = searchTerms(profile, 1);
  assert.notEqual(t1[0], t0[0]);
  assert.equal(new Set(t0).size, t0.length);
  assert.deepEqual(searchTerms({ cuisines: [], proteins: [] }), ["easy dinner"]);
});

const P = "peter", M = "megan";
// 2026-12-07 is a Monday.
const fortnight = (over: Partial<PlacementDay>[] = []): PlacementDay[] =>
  planDates("2026-12-07", 14).map((date, i) => ({ date, slot_type: "cook", cook_member_id: P, is_busy_night: false, meal_id: null, ...over[i] }));

test("placement: first Saturday on a fresh plan", () => {
  assert.equal(fortnight()[placeSuggestion(fortnight(), P, "2026-12-07")!].date, "2026-12-12");
});

test("placement: skips takeaway, other cooks, past nights; falls back to Sun then Fri", () => {
  const over: Partial<PlacementDay>[] = [];
  over[5] = { slot_type: "takeaway" }; // Sat 12
  over[6] = { cook_member_id: M }; // Sun 13
  over[12] = { slot_type: "out" }; // Sat 19
  const days = fortnight(over);
  assert.equal(days[placeSuggestion(days, P, "2026-12-07")!].date, "2026-12-20"); // Sun 20
  over[13] = { slot_type: "leftovers" };
  assert.equal(fortnight(over)[placeSuggestion(fortnight(over), P, "2026-12-07")!].date, "2026-12-11"); // Fri 11
  // Once the first weekend has passed, the next one.
  assert.equal(fortnight()[placeSuggestion(fortnight(), P, "2026-12-14")!].date, "2026-12-19");
});

test("placement: no weekend free → least busy weeknight; free nights beat planned ones", () => {
  const week = planDates("2026-12-07", 7).map((date, i) => ({
    date, slot_type: (i >= 4 ? "takeaway" : "cook") as PlacementDay["slot_type"], cook_member_id: P, is_busy_night: i === 0 || i === 2, meal_id: null as string | null,
  }));
  // Mon & Wed busy: Tue is between two busy nights, Thu next to one.
  assert.equal(placeSuggestion(week, P, "2026-12-07"), 3);
  week[3].meal_id = "m";
  assert.equal(placeSuggestion(week, P, "2026-12-07"), 1);
  const full = fortnight().map((d) => ({ ...d, meal_id: "m" }));
  assert.equal(full[placeSuggestion(full, P, "2026-12-07")!].date, "2026-12-12");
  assert.equal(placeSuggestion(week.map((d) => ({ ...d, slot_type: "out" as const })), P, "2026-12-07"), null);
});

const fixture = JSON.parse(readFileSync(join(__dirname, "__fixtures__", "rte-search.json"), "utf8"));

test("parses RecipeTin Eats search results and drops non-dinners", () => {
  const ideas = parseWpPosts(fixture);
  const titles = ideas.map((i) => i.title);
  assert.ok(titles.includes("Coconut Chicken Curry – quick and easy"));
  assert.ok(titles.includes("Shrimp Po’ Boys (prawns)"));
  assert.ok(!titles.some((t) => /cookbook|Black Friday|Chilli Crisp/i.test(t)));
  const curry = ideas.find((i) => i.title.startsWith("Coconut"))!;
  assert.equal(curry.quick, true);
  assert.match(curry.image_url ?? "", /^https:\/\/www\.recipetineats\.com\//);
  assert.deepEqual(parseWpPosts({ code: "rest_error" }), []);
});

test("picks a quick idea on a weeknight and skips the library, dismissed and seen", () => {
  const ideas: RecipeIdea[] = [
    { title: "Slow roast", url: "https://www.recipetineats.com/slow-roast/", image_url: null, quick: false },
    { title: "Stir fry", url: "https://www.recipetineats.com/stir-fry/", image_url: null, quick: true },
    { title: "Curry", url: "https://www.recipetineats.com/curry/", image_url: null, quick: true },
  ];
  assert.equal(pickIdea(ideas, { exclude: [], weekend: false })!.title, "Stir fry");
  assert.equal(pickIdea(ideas, { exclude: ["http://recipetineats.com/stir-fry"], weekend: false })!.title, "Curry");
  assert.equal(pickIdea(ideas, { exclude: [], weekend: true })!.title, "Slow roast");
  assert.equal(pickIdea(ideas, { exclude: ideas.map((i) => i.url), weekend: true }), null);
  // The site's search is loose: a title matching the search words wins.
  assert.equal(pickIdea(ideas, { exclude: [], weekend: false, query: "thai curry" })!.title, "Curry");
});

test("url normalising and effort", () => {
  assert.equal(normaliseUrl("https://www.RecipeTinEats.com/Beef-Ragu/?utm=x"), normaliseUrl("http://recipetineats.com/beef-ragu"));
  assert.equal(effortFor(25), "quick");
  assert.equal(effortFor(60), "medium");
  assert.equal(effortFor(180), "project");
  assert.equal(effortFor(null), "medium");
});
