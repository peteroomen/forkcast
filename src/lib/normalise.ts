/**
 * Ingredient normalising: turn whatever a recipe calls something ("2 inches
 * carrot", "thinly sliced pork belly", "1 red pepper, diced") into an entry in
 * the household's ingredient dictionary. Pure, so it can be tested.
 */
import { nzName } from "./ingredients";
import type { BuyAs } from "./ingredient-seed";

export interface DictEntry {
  id: string;
  name: string;
  section: string;
  buy_as: BuyAs;
  aliases: string[];
  shelf_life_days?: number | null;
  /** Where it's usually bought (Supermarket when not set). */
  shop?: string;
}

/** "auto": confident enough to link without asking. "review": a guess to confirm. */
export type Confidence = "auto" | "review";

export interface Match {
  entry: DictEntry | null;
  confidence: Confidence | null;
  /** The name after cleaning, used to group unmatched items for review. */
  cleaned: string;
}

/** Lower-case, punctuation-free, simple singulars: the comparison key. */
export function normName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("oes") ? w.slice(0, -2) : w.length > 3 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .join(" ");
}

// Words that describe preparation or size, not what to buy.
const DESCRIPTORS = new Set(
  "fresh freshly finely roughly thinly thickly coarsely chopped sliced diced minced grated crushed peeled deseeded seeded trimmed halved quartered cubed julienned shredded torn softened melted room temperature cold warm hot large small medium extra good quality organic free range free-range store bought store-bought homemade optional about approx approximately plus more to taste for serving garnish ripe firm"
    .split(" "),
);
// Leading words that are really a measure ("2 inches carrot", "3 servings noodles").
const MEASURE_WORDS = new Set(
  "inch inches cm head heads serving servings serve serves slice slices stem stems stalk stalks piece pieces sprig sprigs knob knobs pinch pinches handful handfuls bunch bunches can cans tin tins jar jars packet packets pkt pkts bag bags sheet sheets cup cups tbsp tsp g kg ml l x of each".split(" "),
);

function stripLeadingMeasures(words: string[]): string[] {
  let i = 0;
  while (i < words.length - 1 && (MEASURE_WORDS.has(words[i]) || /^\d/.test(words[i]))) i++;
  return words.slice(i);
}

/** The name with brackets, prep words and leading measures removed. */
export function cleanName(raw: string): string {
  const base = nzName(raw)
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s*,.*$/, "")
    .replace(/[^a-z0-9\s'/-]/g, " ");
  const words = stripLeadingMeasures(base.split(/\s+/).filter(Boolean));
  const kept = words.filter((w) => !DESCRIPTORS.has(w));
  return (kept.length ? kept : words).join(" ").trim();
}

export interface Index {
  byKey: Map<string, DictEntry>;
  keys: { key: string; words: string[]; entry: DictEntry }[];
}

export function buildIndex(entries: DictEntry[]): Index {
  const byKey = new Map<string, DictEntry>();
  const keys: Index["keys"] = [];
  for (const entry of entries) {
    for (const name of [entry.name, ...entry.aliases]) {
      const key = normName(name);
      if (!key || byKey.has(key)) continue;
      byKey.set(key, entry);
      keys.push({ key, words: key.split(" "), entry });
    }
  }
  // Longest first, so "sour cream" beats "cream" and "red onion" beats "onion".
  keys.sort((a, b) => b.words.length - a.words.length || b.key.length - a.key.length);
  return { byKey, keys };
}

/** Is [needle] a run of consecutive words in [hay]? Returns where it ends, or -1. */
function findRun(hay: string[], needle: string[]): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i + needle.length;
  }
  return -1;
}

/** Candidate phrasings to try, most literal first. */
function candidates(raw: string): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    const t = s.trim();
    if (t && !out.includes(t)) out.push(t);
  };
  const full = nzName(raw).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s*,.*$/, "").trim();
  push(full);
  const cleaned = cleanName(raw);
  push(cleaned);
  // "gruyere or colby cheese" → "gruyere cheese", "gruyere", "colby cheese"
  for (const joiner of [" or ", "/", " and "]) {
    if (!cleaned.includes(joiner)) continue;
    const parts = cleaned.split(joiner).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const last = parts[parts.length - 1].split(" ");
    if (parts[0].split(" ").length === 1 && last.length > 1) push(`${parts[0]} ${last.slice(1).join(" ")}`);
    parts.forEach(push);
  }
  return out;
}

/**
 * Find the dictionary entry for an ingredient. [quantity]/[unit] help with
 * ambiguous names: "1 red pepper" is a capsicum, "pepper" next to salt isn't.
 */
export function matchIngredient(raw: string, index: Index, quantity: number | null = null, unit: string | null = null): Match {
  const cleaned = cleanName(raw);
  let entry: DictEntry | null = null;
  let confidence: Confidence | null = null;

  for (const c of candidates(raw)) {
    const hit = index.byKey.get(normName(c));
    if (hit) {
      entry = hit;
      confidence = "auto";
      break;
    }
  }

  if (!entry) {
    // Longest dictionary name found inside the phrase: "dried wide rice stick
    // noodles" → rice noodles; "dill sprigs and extra smoked salmon" → dill.
    const words = normName(cleaned).split(" ");
    for (const k of index.keys) {
      const end = findRun(words, k.words);
      if (end === -1) continue;
      entry = k.entry;
      // Confident when the match is the tail of the phrase (the noun) and covers
      // at least half of it; otherwise it's a guess for review.
      confidence = end === words.length && k.words.length * 2 >= words.length ? "auto" : "review";
      break;
    }
  }

  // "pepper": black pepper by default, capsicum when it's clearly a vegetable.
  if (entry && /black pepper/i.test(entry.name)) {
    const lower = raw.toLowerCase();
    const veg = /\b(red|green|yellow|orange|bell)\s+peppers?\b/.test(lower) || (quantity !== null && !unit && !/black|ground|cracked|white|salt/.test(lower));
    if (veg) {
      const capsicum = index.byKey.get("capsicum");
      if (capsicum) entry = capsicum;
    }
  }

  return { entry, confidence, cleaned };
}

/**
 * Only a dictionary entry with exactly this name (or alias). For ready-made
 * meals, where "Costco lasagne" is a product, not lasagne sheets.
 */
export function matchExact(raw: string, index: Index): Match {
  const full = nzName(raw).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s*,.*$/, "").trim();
  const entry = index.byKey.get(normName(full)) ?? null;
  return { entry, confidence: entry ? "auto" : null, cleaned: cleanName(raw) };
}
