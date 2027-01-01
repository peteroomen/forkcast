import "server-only";
import { requireHousehold } from "./data";
import { getDictionary } from "./dictionary";
import { addDays, localDate } from "./notifications";
import { buildIndex } from "./normalise";
import { receiptLines, type ReceiptItem, type ReceiptLine } from "./receipts";

export interface ReceiptHead {
  id: string;
  store: string | null;
  purchased_on: string | null;
  total_cents: number | null;
  created_at: string;
}

/** Where Tide lives, or null when receipts aren't set up. */
export function tideUrl(): string | null {
  const url = process.env.TIDE_URL?.replace(/\/$/, "");
  return url && /^https:\/\//.test(url) ? url : null;
}

const HEAD = "id, store, purchased_on, total_cents, created_at";

/** Read receipts from the last fortnight that haven't been put away yet. */
export async function getReceiptInbox(): Promise<ReceiptHead[]> {
  if (!tideUrl()) return [];
  const { supabase, household } = await requireHousehold();
  const since = addDays(localDate(new Date(), household.timezone), -14);
  const [receipts, done] = await Promise.all([
    supabase.schema("public").from("receipts").select(`${HEAD}, review_reason`).eq("status", "ready").gte("created_at", since).order("created_at", { ascending: false }).limit(20),
    supabase.from("receipt_imports").select("receipt_id").eq("household_id", household.id).gte("created_at", since),
  ]);
  if (receipts.error || done.error) {
    // The shopping list still works without receipts.
    console.error("getReceiptInbox:", receipts.error?.message ?? done.error?.message);
    return [];
  }
  const seen = new Set(done.data.map((d) => d.receipt_id));
  return receipts.data.filter((r) => !seen.has(r.id) && r.review_reason !== "duplicate");
}

export interface ReceiptReview {
  receipt: ReceiptHead & { status: string };
  /** Tide thinks it was scanned before, so putting it away could count the shopping twice. */
  duplicate: boolean;
  /** Where to say it's a different shop. */
  tideLink: string | null;
  lines: ReceiptLine[];
  done: boolean;
}

export async function getReceiptReview(id: string): Promise<ReceiptReview | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { supabase, household } = await requireHousehold();
  const tide = supabase.schema("public");
  const [receipt, items, done, dictionary] = await Promise.all([
    tide.from("receipts").select(`${HEAD}, status, review_reason`).eq("id", id).maybeSingle(),
    tide.from("receipt_items").select("id, raw_text, name, quantity, size_amount, size_unit, kind, unsure").eq("receipt_id", id).order("position"),
    supabase.from("receipt_imports").select("receipt_id").eq("receipt_id", id).maybeSingle(),
    getDictionary(supabase, household.id),
  ]);
  if (receipt.error || items.error) throw new Error("Couldn't load the receipt");
  if (!receipt.data) return null;
  const boughtOn = receipt.data.purchased_on ?? localDate(new Date(receipt.data.created_at), household.timezone);
  const url = tideUrl();
  return {
    receipt: receipt.data,
    duplicate: receipt.data.review_reason === "duplicate",
    tideLink: url && `${url}/receipts/${id}`,
    lines: receiptLines(items.data as ReceiptItem[], buildIndex(dictionary), boughtOn),
    done: done.data !== null,
  };
}
