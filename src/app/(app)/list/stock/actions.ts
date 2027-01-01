"use server";

import { revalidatePath } from "next/cache";
import { requireHousehold } from "@/lib/data";
import { getDictionary } from "@/lib/dictionary";
import { buildIndex } from "@/lib/normalise";
import { addDays, localDate } from "@/lib/notifications";
import { lotFromText, retypedLot, type StockLot } from "@/lib/stock";
import { LOT_COLUMNS } from "@/lib/stock-data";

type Result = { ok: true } | { ok: false; error: string };
const FAILED = "Couldn't save. Try again.";

function refresh() {
  revalidatePath("/list", "layout");
  revalidatePath("/plan");
}

/** One thing per line: "1.4 kg beef mince". */
export async function addStock(text: string): Promise<Result> {
  const { supabase, household } = await requireHousehold();
  const today = localDate(new Date(), household.timezone);
  const index = buildIndex(await getDictionary(supabase, household.id));
  const lots = text.split("\n").slice(0, 200).flatMap((line) => lotFromText(line, index, today) ?? []);
  if (!lots.length) return { ok: false, error: "Type something you have" };
  const { error } = await supabase.from("stock_items").insert(lots.map((l) => ({ ...l, household_id: household.id })));
  refresh();
  return error ? { ok: false, error: FAILED } : { ok: true };
}

export async function editStock(id: string, text: string): Promise<Result> {
  const { supabase, household } = await requireHousehold();
  const { data: was, error: readError } = await supabase.from("stock_items").select(LOT_COLUMNS).eq("id", id).maybeSingle();
  if (readError) return { ok: false, error: FAILED };
  if (!was) return { ok: false, error: "That's already gone" };
  const lot = retypedLot(was as StockLot, text, buildIndex(await getDictionary(supabase, household.id)));
  if (!lot) return { ok: false, error: "Type what you have" };
  const { error } = await supabase.from("stock_items").update(lot).eq("id", id);
  refresh();
  return error ? { ok: false, error: FAILED } : { ok: true };
}

export async function removeStock(id: string): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { error } = await supabase.from("stock_items").delete().eq("id", id);
  refresh();
  return error ? { ok: false, error: FAILED } : { ok: true };
}

/** "Still good": ask again in a week. */
export async function stillGood(id: string): Promise<Result> {
  const { supabase, household } = await requireHousehold();
  const { error } = await supabase.from("stock_items").update({ check_on: addDays(localDate(new Date(), household.timezone), 7) }).eq("id", id);
  refresh();
  return error ? { ok: false, error: FAILED } : { ok: true };
}
