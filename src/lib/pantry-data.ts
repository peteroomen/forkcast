import "server-only";
import { requireHousehold } from "./data";
import type { PantryItem } from "./list-data";

export interface ReviewGroup {
  key: string;
  names: string[];
  meals: string[];
  guess: { id: string; name: string; section: string } | null;
}

export interface PantryData {
  items: PantryItem[];
  groups: ReviewGroup[];
  dictionary: { id: string; name: string; section: string }[];
}

/** Pantry tiers plus ingredients waiting to be checked, for the Pantry page and sheet. */
export async function getPantryData(): Promise<PantryData> {
  const { supabase, household } = await requireHousehold();
  const [pantryRes, rowsRes, dictRes] = await Promise.all([
    supabase.from("pantry_items").select("id, name, tier, section, regular_quantity").eq("household_id", household.id).order("name"),
    supabase
      .from("meal_ingredients")
      .select("name, ingredient_id, match_status, meals(name, archived, kind)")
      .eq("household_id", household.id)
      .or("ingredient_id.is.null,match_status.eq.review"),
    supabase.from("ingredients").select("id, name, section").eq("household_id", household.id).order("name"),
  ]);
  const dictionary = dictRes.data ?? [];
  const byId = new Map(dictionary.map((d) => [d.id, d]));

  // Group by the name as written, so fixing one fixes every meal that uses it.
  const groups = new Map<string, ReviewGroup>();
  for (const r of rowsRes.data ?? []) {
    const meal = r.meals as unknown as { name: string; archived: boolean; kind: string } | null;
    if (meal?.archived) continue;
    // A ready-made meal's product ("Costco lasagne") doesn't need a dictionary entry.
    if (meal?.kind === "ready" && !r.ingredient_id) continue;
    const key = r.name.toLowerCase();
    const g: ReviewGroup = groups.get(key) ?? { key, names: [], meals: [], guess: null };
    if (!g.names.includes(r.name)) g.names.push(r.name);
    if (meal && !g.meals.includes(meal.name)) g.meals.push(meal.name);
    if (r.ingredient_id && !g.guess) g.guess = byId.get(r.ingredient_id) ?? null;
    groups.set(key, g);
  }
  return {
    items: (pantryRes.data ?? []) as PantryItem[],
    groups: [...groups.values()].sort((a, b) => a.key.localeCompare(b.key)),
    dictionary,
  };
}
