import "server-only";
import type { requireHousehold } from "./data";
import { getDictionary } from "./dictionary";
import { dinnerChanges } from "./dinner-stock";
import { getStock } from "./stock-data";
import type { Household } from "./types";

type Db = Awaited<ReturnType<typeof requireHousehold>>["supabase"];

/** Take a logged dinner out of stock, once. Best effort: the log is what matters. */
export async function takeDinnerFromStock(supabase: Db, household: Household, logId: string): Promise<void> {
  try {
    const lots = await getStock(supabase, household.id);
    if (!lots.length) return;
    // Claim it first, so two phones logging the same dinner can't take it twice.
    const { data: log } = await supabase
      .from("meal_log").update({ stock_used: true }).eq("id", logId).eq("stock_used", false).not("meal_id", "is", null)
      .select("date, meal_id, variation_id").maybeSingle();
    if (!log) return;
    const [meal, ingredients, dictionary, slot] = await Promise.all([
      supabase.from("meals").select("id, name, servings, kind").eq("id", log.meal_id).single(),
      supabase.from("meal_ingredients").select("meal_id, variation_id, name, quantity, unit, section, optional, ingredient_id").eq("meal_id", log.meal_id),
      getDictionary(supabase, household.id),
      supabase.from("plan_slots").select("id").eq("household_id", household.id).eq("date", log.date).eq("meal_id", log.meal_id).limit(1).maybeSingle(),
    ]);
    if (!meal.data) return;
    const { count } = slot.data
      ? await supabase.from("plan_slots").select("id", { count: "exact", head: true }).eq("leftovers_of_slot_id", slot.data.id)
      : { count: 0 };
    const changes = dinnerChanges(
      {
        date: log.date, variation_id: log.variation_id, meal: meal.data, dictionary, servings: household.default_servings, extraBatches: count ?? 0,
        ingredients: (ingredients.data ?? []).map((i) => ({ ...i, quantity: i.quantity === null ? null : Number(i.quantity) })),
      },
      lots,
    );
    const results = await Promise.all(
      changes.map((c) => (c.left ? supabase.from("stock_items").update(c.left).eq("id", c.id) : supabase.from("stock_items").delete().eq("id", c.id))),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) throw new Error(failed.error.message);
  } catch (e) {
    console.error("takeDinnerFromStock:", e instanceof Error ? e.message : e);
  }
}
