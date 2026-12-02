import "server-only";
import type { requireHousehold } from "./data";
import type { DictEntry } from "./normalise";

type Db = Awaited<ReturnType<typeof requireHousehold>>["supabase"];

/** The household's ingredient dictionary. */
export async function getDictionary(supabase: Db, householdId: string): Promise<DictEntry[]> {
  const { data } = await supabase
    .from("ingredients")
    .select("id, name, section, buy_as, aliases, shelf_life_days, shop")
    .eq("household_id", householdId);
  return (data ?? []) as DictEntry[];
}
