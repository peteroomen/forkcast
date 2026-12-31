"use server";

import { revalidatePath } from "next/cache";
import { requireHousehold } from "@/lib/data";
import { localDate } from "@/lib/notifications";
import { getReceiptReview, tideUrl } from "@/lib/receipt-data";
import { settleList, type ListLine } from "@/lib/receipts";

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

/**
 * Put a receipt away: chosen lines into stock, and everything bought off the
 * list. Each step can be repeated safely, and the receipt is only marked done
 * at the end, so a failure part-way can just be tried again.
 */
export async function putAway(id: string, chosen: string[]): Promise<PutAway | Failed> {
  const failed: Failed = { ok: false, error: "Couldn't save. Nothing is counted twice, so try again." };
  const { supabase, household } = await requireHousehold();
  const review = await getReceiptReview(id);
  if (!review) return { ok: false, error: "Receipt not found" };
  const wanted = new Set(chosen);
  const lots = review.lines
    .filter((l) => wanted.has(l.item.id))
    .map((l) => ({ ...l.lot, household_id: household.id, receipt_item_id: l.item.id }));

  if (!review.done && lots.length) {
    const { error } = await supabase.from("stock_items").upsert(lots, { onConflict: "household_id,receipt_item_id", ignoreDuplicates: true });
    if (error) return failed;
  }

  const { data: open, error: listError } = await supabase
    .from("shopping_lists")
    .select("kind, shop_on, shopping_items(id, name, ingredient_id, need_amount, need_unit, have_amount, checked, have, meal_ids)")
    .eq("household_id", household.id)
    .eq("status", "open");
  if (listError) return failed;
  const items = (open ?? []).flatMap((l) => l.shopping_items.filter((i) => !i.checked && !i.have).map((i) => ({ ...i, list_kind: l.kind, shop_on: l.shop_on })));
  let settled = { tick: [] as string[], partly: [] as { id: string; have_amount: number }[] };
  if (!review.done) {
    const boughtOn = review.receipt.purchased_on ?? localDate(new Date(), household.timezone);
    settled = settleList(review.lines.map((l) => l.lot), items as ListLine[], boughtOn);
    const results = await Promise.all([
      settled.tick.length
        ? supabase.from("shopping_items").update({ checked: true, checked_at: new Date().toISOString(), needs_check: false }).in("id", settled.tick)
        : { error: null },
      ...settled.partly.map((p) => supabase.from("shopping_items").update({ have_amount: p.have_amount, needs_check: false }).eq("id", p.id)),
    ]);
    if (results.some((r) => r.error)) return failed;
    const { error } = await supabase.from("receipt_imports").upsert({ receipt_id: id, household_id: household.id }, { onConflict: "receipt_id", ignoreDuplicates: true });
    if (error) return failed;
  }

  const left = items.filter((i) => i.list_kind === "main" && !settled.tick.includes(i.id) && i.meal_ids.length);
  const mealIds = [...new Set(left.flatMap((i) => i.meal_ids as string[]))];
  const { data: meals } = mealIds.length ? await supabase.from("meals").select("id, name").in("id", mealIds) : { data: [] };
  const mealName = new Map((meals ?? []).map((m) => [m.id, m.name as string]));
  revalidatePath("/list", "layout");
  revalidatePath("/plan");
  return {
    ok: true, added: lots.length, ticked: settled.tick.length,
    missing: left.map((i) => ({ name: i.name, meals: (i.meal_ids as string[]).flatMap((m) => mealName.get(m) ?? []) })),
  };
}

/** Not a food shop: don't show it again. */
export async function skipReceipt(id: string): Promise<{ ok: true } | Failed> {
  const { supabase, household } = await requireHousehold();
  const { error } = await supabase.from("receipt_imports").upsert({ receipt_id: id, household_id: household.id, skipped: true }, { onConflict: "receipt_id", ignoreDuplicates: true });
  revalidatePath("/list");
  return error ? { ok: false, error: "Couldn't save. Try again." } : { ok: true };
}
