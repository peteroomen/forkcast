"use server";

import { revalidatePath } from "next/cache";
import { requireHousehold } from "@/lib/data";
import { localDate } from "@/lib/notifications";
import { getReceiptReview, tideUrl } from "@/lib/receipt-data";
import { planPutAway, type OpenItem } from "@/lib/receipts";

type Failed = { ok: false; error: string };

/** Forward photos to Tide, which reads them, with this person's own session. */
export async function scanReceipt(form: FormData): Promise<{ ok: true; id: string } | Failed> {
  const { supabase } = await requireHousehold();
  const url = tideUrl();
  const { data: { session } } = await supabase.auth.getSession();
  if (!url || !session) return { ok: false, error: "Receipts aren't set up yet." };
  const body = new FormData();
  for (const photo of form.getAll("photos")) body.append("photos", photo);
  try {
    const res = await fetch(`${url}/api/receipts/scan`, {
      method: "POST", body, headers: { Authorization: `Bearer ${session.access_token}` }, redirect: "error", signal: AbortSignal.timeout(110_000),
    });
    const out = (await res.json()) as { id?: unknown; status?: unknown; error?: unknown };
    if (!res.ok) return { ok: false, error: typeof out.error === "string" ? out.error : "Couldn't read the receipt. Try again." };
    if (out.status !== "ready" || typeof out.id !== "string") return { ok: false, error: "Couldn't read that one. Try clearer photos." };
    revalidatePath("/list");
    return { ok: true, id: out.id };
  } catch (e) {
    console.error("scanReceipt:", e instanceof Error ? e.message : e);
    return { ok: false, error: "Couldn't reach Tide. Try again in a minute." };
  }
}

export interface PutAway {
  ok: true;
  added: number;
  ticked: number;
  /** Still to buy on the main list, for planned meals. */
  missing: { name: string; meals: string[] }[];
}

/** Put a receipt away: chosen lines into stock, and everything bought off the list. Saved all at once, and only once. */
export async function putAway(id: string, chosen: string[]): Promise<PutAway | Failed> {
  const failed: Failed = { ok: false, error: "Couldn't save, so nothing has changed. Try again." };
  const { supabase, household } = await requireHousehold();
  const review = await getReceiptReview(id);
  if (!review) return { ok: false, error: "Receipt not found" };
  if (review.duplicate) return { ok: false, error: "This looks like a receipt you already scanned. Check it in Tide first." };
  const { data: open, error: listError } = await supabase
    .from("shopping_lists")
    .select("kind, shop_on, shopping_items(id, name, ingredient_id, need_amount, need_unit, have_amount, checked, have, meal_ids)")
    .eq("household_id", household.id)
    .eq("status", "open");
  if (listError) return failed;
  const items: OpenItem[] = (open ?? []).flatMap((l) => l.shopping_items.filter((i) => !i.checked && !i.have).map((i) => ({ ...i, list_kind: l.kind, shop_on: l.shop_on })));

  const plan = planPutAway(review.lines, new Set(chosen), items, review.receipt.purchased_on ?? localDate(new Date(), household.timezone));
  const { data: saved, error } = await supabase.rpc("put_receipt_away", {
    p_household: household.id, p_receipt: id, p_lots: plan.lots, p_tick: plan.tick, p_partly: plan.partly,
  });
  if (error) return failed;
  revalidatePath("/list", "layout");
  revalidatePath("/plan");
  if (!saved) return { ok: false, error: "This one has already been put away." };

  const mealIds = [...new Set(plan.stillNeeded.flatMap((i) => i.meal_ids))];
  const { data: meals } = mealIds.length ? await supabase.from("meals").select("id, name").in("id", mealIds) : { data: [] };
  const mealName = new Map((meals ?? []).map((m) => [m.id, m.name as string]));
  return {
    ok: true, added: plan.lots.length, ticked: plan.tick.length,
    missing: plan.stillNeeded.map((i) => ({ name: i.name, meals: i.meal_ids.flatMap((m) => mealName.get(m) ?? []) })),
  };
}

/** Not a food shop: don't show it again. */
export async function skipReceipt(id: string): Promise<{ ok: true } | Failed> {
  const { supabase, household } = await requireHousehold();
  const { error } = await supabase.rpc("put_receipt_away", { p_household: household.id, p_receipt: id, p_lots: [], p_tick: [], p_partly: [], p_skipped: true });
  revalidatePath("/list");
  return error ? { ok: false, error: "Couldn't save. Try again." } : { ok: true };
}
