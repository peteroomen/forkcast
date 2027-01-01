import "server-only";
import { requireHousehold } from "./data";
import { localDate } from "./notifications";
import type { StockLot } from "./stock";

type Db = Awaited<ReturnType<typeof requireHousehold>>["supabase"];

export const LOT_COLUMNS = "id, ingredient_id, name, section, amount, unit, packs, check_on, added_on";

export async function getStock(supabase: Db, householdId: string): Promise<StockLot[]> {
  const { data, error } = await supabase.from("stock_items").select(LOT_COLUMNS).eq("household_id", householdId).order("name").order("added_on");
  if (error) console.error("getStock:", error.message);
  return (data ?? []) as StockLot[];
}

export async function getStockPage(): Promise<{ today: string; lots: StockLot[] }> {
  const { supabase, household } = await requireHousehold();
  return { today: localDate(new Date(), household.timezone), lots: await getStock(supabase, household.id) };
}
