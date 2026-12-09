"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireHousehold } from "@/lib/data";
import { DEFAULT_AISLE_ORDER, aisleOrderToSave } from "@/lib/sections";

const AisleOrder = z.array(z.enum(DEFAULT_AISLE_ORDER as [string, ...string[]])).max(DEFAULT_AISLE_ORDER.length * 2);

/** Save the household's aisle order. The default order (or null) is stored as null. */
export async function saveAisleOrder(order: string[] | null): Promise<{ ok: true; order: string[] | null } | { ok: false; error: string }> {
  const parsed = AisleOrder.nullable().safeParse(order);
  if (!parsed.success) return { ok: false, error: "That aisle order didn't make sense" };
  const toSave = parsed.data ? aisleOrderToSave(parsed.data) : null;
  const { supabase, household } = await requireHousehold();
  const { error } = await supabase.from("households").update({ aisle_order: toSave }).eq("id", household.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/list");
  revalidatePath("/settings");
  return { ok: true, order: toSave };
}
