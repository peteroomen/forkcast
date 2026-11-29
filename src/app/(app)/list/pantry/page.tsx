import { requireHousehold } from "@/lib/data";
import type { PantryItem } from "@/lib/list-data";
import { PantryEditor } from "./PantryEditor";
import { IngredientReview, type ReviewGroup } from "./IngredientReview";

export const metadata = { title: "Pantry · Forkcast" };

export default async function PantryPage() {
  const { supabase, household } = await requireHousehold();
  const [pantryRes, rowsRes, dictRes] = await Promise.all([
    supabase.from("pantry_items").select("id, name, tier, section, regular_quantity").eq("household_id", household.id).order("name"),
    supabase
      .from("meal_ingredients")
      .select("name, ingredient_id, match_status, meals(name, archived)")
      .eq("household_id", household.id)
      .or("ingredient_id.is.null,match_status.eq.review"),
    supabase.from("ingredients").select("id, name, section").eq("household_id", household.id).order("name"),
  ]);
  const pantry = (pantryRes.data ?? []) as PantryItem[];
  const dict = dictRes.data ?? [];
  const byId = new Map(dict.map((d) => [d.id, d]));

  // Group by the name as written, so fixing one fixes every meal that uses it.
  const groups = new Map<string, ReviewGroup>();
  for (const r of rowsRes.data ?? []) {
    const meal = r.meals as unknown as { name: string; archived: boolean } | null;
    if (meal?.archived) continue;
    const key = r.name.toLowerCase();
    const g: ReviewGroup = groups.get(key) ?? { key, names: [], meals: [], guess: null };
    if (!g.names.includes(r.name)) g.names.push(r.name);
    if (meal && !g.meals.includes(meal.name)) g.meals.push(meal.name);
    if (r.ingredient_id && !g.guess) g.guess = byId.get(r.ingredient_id) ?? null;
    groups.set(key, g);
  }

  return (
    <PantryEditor
      items={pantry}
      review={<IngredientReview groups={[...groups.values()].sort((a, b) => a.key.localeCompare(b.key))} dictionary={dict} />}
    />
  );
}
