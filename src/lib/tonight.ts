/**
 * The Tonight card: what it shows depends on the time of day. Pure, so it can be tested.
 *
 * - day   (before cooking starts): tonight's meal, who's cooking, any prep.
 * - cook  (cooking time until the evening ends): the full card, with cook mode.
 * - night (after the evening ends): tomorrow, and what to take out of the freezer.
 */
import { timeToMinutes } from "./notifications";

export type TonightMode = "day" | "cook" | "night";

export function tonightMode(nowMinutes: number, cookFrom: string, eveningEnds: string): TonightMode {
  const start = timeToMinutes(cookFrom);
  const end = timeToMinutes(eveningEnds);
  if (nowMinutes >= end) return "night";
  if (nowMinutes >= start) return "cook";
  return "day";
}

/** Meat and fish for this version of a meal: what might need taking out of the freezer. */
export function freezerItems(
  ingredients: { name: string; section: string; variation_id: string | null }[],
  variationId: string | null,
): string[] {
  const names = ingredients
    .filter((i) => i.section === "meat_seafood" && (i.variation_id === null || i.variation_id === variationId))
    .map((i) => i.name.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s*,.*$/, "").trim())
    .filter(Boolean);
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

/**
 * A method as steps to follow: one per line, with "1." or "Step 2:" numbering
 * removed. A single long paragraph is split into sentences.
 */
export function methodSteps(method: string | null): string[] {
  if (!method?.trim()) return [];
  const lines = method
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(step\s*)?\d+\s*[.):-]?\s*/i, "").replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);
  if (lines.length > 1) return lines;
  const sentences = lines[0].split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean);
  return sentences.length > 2 ? sentences : lines;
}
