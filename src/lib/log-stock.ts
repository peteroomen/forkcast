import "server-only";
import type { requireHousehold } from "./data";
import { dinnerChanges, savedChanges } from "./dinner-stock";
import { LOT_COLUMNS } from "./stock-data";
import type { DictEntry } from "./normalise";
import type { StockLot } from "./stock";
import type { Household } from "./types";

type Db = Awaited<ReturnType<typeof requireHousehold>>["supabase"];

/** The rows, or an error: a failed read must not look like "no ingredients". */
function must<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Take a logged dinner out of stock, once. The log is already saved and is what
 * matters, so a failure here is only recorded. Nothing is half taken, and
 * saving the dinner again tries again.
 */
export async function takeDinnerFromStock(supabase: Db, household: Household, logId: string): Promise<void> {
  try {
    const log = must(await supabase.from("meal_log").select("date, meal_id, variation_id, stock_used").eq("id", logId).maybeSingle());
    if (!log?.meal_id || log.stock_used) return;
    const lots = must(await supabase.from("stock_items").select(LOT_COLUMNS).eq("household_id", household.id)) as StockLot[];
    if (!lots.length) return;
    const [meal, ingredients, slot, dictionary] = await Promise.all([
      supabase.from("meals").select("id, name, servings, kind").eq("id", log.meal_id).single().then(must),
      supabase.from("meal_ingredients").select("meal_id, variation_id, name, quantity, unit, section, optional, ingredient_id").eq("meal_id", log.meal_id).then(must),
      supabase.from("plan_slots").select("id").eq("household_id", household.id).eq("date", log.date).eq("meal_id", log.meal_id).limit(1).maybeSingle().then(must),
      supabase.from("ingredients").select("id, name, section, buy_as, aliases, shelf_life_days, shop").eq("household_id", household.id).then(must),
    ]);
    if (!meal || !ingredients || !dictionary) return;
    const leftovers = slot ? must(await supabase.from("plan_slots").select("id").eq("leftovers_of_slot_id", slot.id)) : [];
    const changes = dinnerChanges(
      {
        date: log.date, variation_id: log.variation_id, meal, dictionary: dictionary as DictEntry[], servings: household.default_servings, extraBatches: leftovers?.length ?? 0,
        ingredients: ingredients.map((i) => ({ ...i, quantity: i.quantity === null ? null : Number(i.quantity) })),
      },
      lots,
    );
    must(await supabase.rpc("take_dinner_from_stock", { p_log: logId, p_changes: savedChanges(changes, lots) }));
  } catch (e) {
    console.error("takeDinnerFromStock:", e instanceof Error ? e.message : e);
  }
}
