/**
 * "Try something new": one new recipe idea per plan, from RecipeTin Eats.
 * Pure logic only (what the family likes → search terms, which night it goes
 * on, which search result to offer) so it can be tested; fetching lives in
 * recipe-ideas.ts.
 */
import { decodeHtml } from "./recipe-import";
import { dayOfWeek, type PlannerDay, type PlannerMeal } from "./planner";

export interface RecipeIdea {
  title: string;
  url: string;
  image_url: string | null;
  /** RecipeTin Eats files it as quick/easy or a weeknight dinner. */
  quick: boolean;
}

// ---------- what the family likes ----------

export interface TasteProfile {
  cuisines: { name: string; score: number }[];
  proteins: { name: string; score: number }[];
}

/** Library labels too vague to search on. */
const VAGUE_CUISINES = new Set(["western", "fusion", "other", "kiwi", "nz", "international"]);

type TasteMeal = Pick<PlannerMeal, "course" | "cuisine" | "protein" | "avg_rating" | "latest_make_again" | "days_since">;

/** How much a meal says about the family's taste: liked, cooked, kept. */
export function mealWeight(m: TasteMeal): number {
  let w = 1;
  if (m.avg_rating !== null) w += 2 * m.avg_rating; // -1..1
  if (m.latest_make_again === "yes") w += 0.5;
  if (m.latest_make_again === "no") w -= 1.5;
  if (m.days_since !== null) w += 0.3; // actually gets cooked
  return w;
}

/** Score cuisines and proteins across the library's mains, best first. */
export function tasteProfile(meals: TasteMeal[]): TasteProfile {
  const cuisines = new Map<string, number>();
  const proteins = new Map<string, number>();
  for (const m of meals) {
    if (m.course !== "main") continue;
    const w = mealWeight(m);
    const c = m.cuisine?.trim().toLowerCase();
    if (c && !VAGUE_CUISINES.has(c)) cuisines.set(c, (cuisines.get(c) ?? 0) + w);
    const p = m.protein?.trim().toLowerCase();
    if (p && p !== "mixed") proteins.set(p, (proteins.get(p) ?? 0) + w);
  }
  const sorted = (map: Map<string, number>) =>
    [...map].filter(([, s]) => s > 0).map(([name, score]) => ({ name, score })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { cuisines: sorted(cuisines), proteins: sorted(proteins) };
}

/**
 * Search terms, best first, rotated by [seed] so "Another idea" tries
 * something different: top cuisine × protein pairs, then single cuisines.
 */
export function searchTerms(profile: TasteProfile, seed = 0, limit = 6): string[] {
  const cs = profile.cuisines.slice(0, 5);
  const ps = profile.proteins.slice(0, 4);
  const pairs = cs
    .flatMap((c) => ps.map((p) => ({ term: p.name === "vegetarian" ? `vegetarian ${c.name}` : `${c.name} ${p.name}`, score: c.score * p.score })))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.term);
  const terms: string[] = [];
  for (let i = 0; i < Math.max(pairs.length, cs.length); i++) {
    if (pairs[i]) terms.push(pairs[i]);
    if (i % 2 === 1 && cs[(i - 1) / 2]) terms.push(cs[(i - 1) / 2].name);
  }
  for (const p of ps) terms.push(p.name === "vegetarian" ? "vegetarian dinner" : `${p.name} dinner`);
  const unique = [...new Set(terms)];
  if (!unique.length) return ["easy dinner"];
  const start = seed % unique.length;
  return [...unique.slice(start), ...unique.slice(0, start)].slice(0, limit);
}

// ---------- which night ----------

export type PlacementDay = Pick<PlannerDay, "date" | "slot_type" | "cook_member_id" | "is_busy_night" | "meal_id">;

/**
 * The night for the plan's new idea: a weekend first (Sat, Sun, then Fri),
 * else the least busy weeknight. Only the main cook's nights from today on,
 * never takeaway / leftovers / out nights or another cook's night. Nights
 * without a meal win; a planned night is used only when nothing is free.
 */
export function placeSuggestion(days: PlacementDay[], primaryCookId: string | null, today: string): number | null {
  const rank = (d: PlacementDay, i: number): number | null => {
    if (d.date < today || d.slot_type !== "cook" || d.is_busy_night) return null;
    if (d.cook_member_id && d.cook_member_id !== primaryCookId) return null;
    const dow = dayOfWeek(d.date);
    let r = dow === 6 ? 0 : dow === 0 ? 1 : dow === 5 ? 2 : 10;
    if (r === 10) {
      // Least busy: a weeknight next to busy nights is a worse place to experiment.
      r += (days[i - 1]?.is_busy_night ? 1 : 0) + (days[i + 1]?.is_busy_night ? 1 : 0);
    }
    if (d.meal_id) r += 100;
    return r;
  };
  let best: number | null = null;
  let bestRank = Infinity;
  days.forEach((d, i) => {
    const r = rank(d, i);
    if (r !== null && r < bestRank) {
      best = i;
      bestRank = r;
    }
  });
  return best;
}

export function isWeekendNight(date: string): boolean {
  return [5, 6, 0].includes(dayOfWeek(date));
}

// ---------- reading and choosing results ----------

/** Same recipe whatever the scheme, www, query string or trailing slash. */
export function normaliseUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    return `${u.hostname.replace(/^www\./, "").toLowerCase()}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, "");
  }
}

const NOT_DINNER = /cookbook|collection|dessert|cake|cookie|baking|cocktail|drink|breakfast|brunch|dip-recipe|sauce|dressing|side|snack|finger-food|dog-treat|bread|cupcake|muffin|cheesecake|candy|starter|biscuit|slice|pastr|jam|condiment|how-to|tips/;
const DINNER = /main|dinner|curry|stir-fr|pasta|noodle|one-pot|one-pan|slow-cook|casserole|burger|soup|rice|chicken|beef|pork|lamb|fish|seafood|prawn|mince|vegetarian|taco|burrito|fajita/;
const QUICK = /quick|easy|dinner-tonight|weeknight|15-minute|30-minute|stir-fr|one-pan|one-pot/;

interface WpPost {
  link?: unknown;
  title?: { rendered?: unknown };
  class_list?: unknown;
  yoast_head_json?: { og_image?: { url?: unknown }[] };
}

/** WordPress REST posts → dinner ideas (drops cookbook reviews, cakes, sauces, sides and so on). */
export function parseWpPosts(json: unknown): RecipeIdea[] {
  if (!Array.isArray(json)) return [];
  const out: RecipeIdea[] = [];
  for (const p of json as WpPost[]) {
    if (typeof p?.link !== "string" || typeof p.title?.rendered !== "string") continue;
    const cats = (Array.isArray(p.class_list) ? p.class_list : [])
      .filter((c): c is string => typeof c === "string" && c.startsWith("category-"))
      .map((c) => c.slice("category-".length));
    if (!cats.length) continue;
    // Needs a dinner-ish category (a protein, curry, pasta...); a sauce or
    // side filed under a cuisine alone doesn't count.
    if (!cats.some((c) => DINNER.test(c) && !NOT_DINNER.test(c))) continue;
    const image = p.yoast_head_json?.og_image?.[0]?.url;
    out.push({
      title: decodeHtml(p.title.rendered),
      url: p.link,
      image_url: typeof image === "string" ? image : null,
      quick: cats.some((c) => QUICK.test(c)),
    });
  }
  return out;
}

/** Same deterministic jitter idea as the planner. */
function jitter(key: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/**
 * The idea to offer: not already in the library, not dismissed, not shown
 * before in this plan. Titles that match the search words win (the site's
 * search is loose: "thai chicken" also finds Mongolian beef); on a weeknight
 * quick ones win; search order matters a bit; the seed varies ties.
 */
export function pickIdea(ideas: RecipeIdea[], opts: { exclude: Iterable<string>; weekend: boolean; seed?: number; query?: string }): RecipeIdea | null {
  const words = (opts.query ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 2 && w !== "dinner");
  const skip = new Set([...opts.exclude].map(normaliseUrl));
  let best: RecipeIdea | null = null;
  let bestScore = -Infinity;
  ideas.forEach((idea, i) => {
    if (skip.has(normaliseUrl(idea.url))) return;
    let score = -0.15 * i + jitter(idea.url, opts.seed ?? 0) * 0.6;
    if (!opts.weekend) score += idea.quick ? 1 : -0.5;
    const title = idea.title.toLowerCase();
    score += 0.8 * words.filter((w) => title.includes(w.replace(/s$/, ""))).length;
    if (score > bestScore) {
      best = idea;
      bestScore = score;
    }
  });
  return best;
}

/** Effort for the imported meal, from its total time. */
export function effortFor(totalMinutes: number | null): "quick" | "medium" | "project" {
  if (totalMinutes === null) return "medium";
  if (totalMinutes <= 30) return "quick";
  if (totalMinutes <= 75) return "medium";
  return "project";
}
