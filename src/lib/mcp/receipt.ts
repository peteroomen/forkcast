import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Household } from "../types";
import { addDays, localDate } from "../notifications";
import { buildIndex, type DictEntry } from "../normalise";
import { planPutAway, receiptLines, type OpenItem, type ReceiptItem } from "../receipts";
import { formatAmount } from "../shopping";
import { lotLabel } from "../stock";
import { InputError, type Tx } from "./db";

export const receiptInput = z.object({
  receipt_id: z.string().uuid(),
  keep: z.array(z.string().uuid()).max(300).optional().describe("Item IDs to add to what's in the house. Leave out for the usual ones: food that meals use."),
  skip: z.boolean().default(false).describe("Not a food shop: change nothing and stop offering it"),
});

/** Receipts belong to Tide, in the same database. Its own household rules decide what this person sees. */
async function requireTide(sql: Tx) {
  const [{ ready }] = await sql`select to_regclass('public.receipts') is not null ready`;
  if (!ready) throw new InputError("Receipts aren't set up yet.");
}

/** Read receipts from the last fortnight that haven't been put away. */
export async function waitingReceipts(sql: Tx, home: Household) {
  await requireTide(sql);
  const since = addDays(localDate(new Date(), home.timezone), -14);
  return sql`select r.id receipt_id, r.store, r.purchased_on::text, r.total_cents,
      (select count(*)::int from public.receipt_items i where i.receipt_id=r.id and i.kind='food') food_lines
    from public.receipts r where r.status='ready' and r.review_reason is distinct from 'duplicate' and r.created_at >= ${since}
      and not exists (select 1 from receipt_imports d where d.receipt_id=r.id) order by r.created_at desc limit 20`;
}

export async function reviewReceipt(sql: Tx, home: Household, input: z.infer<typeof receiptInput>) {
  await requireTide(sql);
  const id = input.receipt_id;
  const [receipt] = await sql`select store, review_reason, coalesce(purchased_on, (created_at at time zone ${home.timezone})::date)::text bought_on
    from public.receipts where id=${id} and status='ready'`;
  if (!receipt) throw new InputError("Receipt not found.");
  if (receipt.review_reason === "duplicate" && !input.skip)
    throw new InputError("This looks like a receipt that was already scanned, so putting it away could count the shopping twice. Ask the person to check it in Tide first. If it is a second scan, preview it with skip.");
  if ((await sql`select 1 from receipt_imports where receipt_id=${id}`).length) throw new InputError("This one has already been put away.");
  if (input.skip) return { kind: "receipt" as const, input, store: receipt.store as string | null, lots: [], tick: [], partly: [], left_out: [], hard_to_read: [], still_needed: [] };

  const items = await sql<ReceiptItem[]>`select id, raw_text, name, quantity::float, size_amount::float, size_unit, kind, unsure
    from public.receipt_items where receipt_id=${id} order by position`;
  const dictionary = await sql<DictEntry[]>`select id,name,section,buy_as,aliases,shelf_life_days,shop from ingredients where household_id=${home.id} order by name`;
  const lines = receiptLines([...items], buildIndex([...dictionary]), receipt.bought_on);
  const keep = new Set(input.keep ?? lines.filter(l => l.known).map(l => l.item.id));
  if ([...keep].some(k => !lines.some(l => l.item.id === k))) throw new InputError("Some of those items aren't on this receipt.");

  const open = await sql<OpenItem[]>`select i.id, i.name, i.ingredient_id, i.need_amount::float, i.need_unit, i.have_amount::float, i.meal_ids,
      l.kind list_kind, l.shop_on::text
    from shopping_items i join shopping_lists l on l.id=i.list_id
    where l.household_id=${home.id} and l.status='open' and not i.checked and not i.have order by l.created_at, i.sort_order, i.id`;
  const plan = planPutAway(lines, keep, [...open], receipt.bought_on);
  const listed = (itemId: string) => open.find(i => i.id === itemId)!;
  return {
    kind: "receipt" as const, input, store: receipt.store as string | null,
    lots: plan.lots.map(l => ({ ...l, have: lotLabel(l) })),
    tick: plan.tick.map(i => ({ id: i, name: listed(i).name })),
    // Bought some, but not enough: what the list wants, what there is now and what's left to buy.
    partly: plan.partly.map(({ id, have_amount }) => {
      const { name, need_amount, need_unit } = listed(id);
      const remaining = Math.max(0, need_amount! - have_amount);
      return { id, name, have_amount, need_amount, unit: need_unit, remaining,
        summary: `${formatAmount(have_amount, need_unit)} of ${formatAmount(need_amount!, need_unit)}, ${formatAmount(remaining, need_unit)} still to buy` };
    }),
    // So the person can say "keep the cheese too".
    left_out: lines.filter(l => !keep.has(l.item.id)).map(l => ({ id: l.item.id, name: l.lot.name, printed: l.item.raw_text, kind: l.item.kind })),
    hard_to_read: lines.filter(l => l.item.unsure).map(l => l.item.raw_text),
    still_needed: plan.stillNeeded.map(i => i.name),
  };
}

export type ReceiptReview = Awaited<ReturnType<typeof reviewReceipt>>;

export async function saveReceipt(sql: Tx, home: Household, review: ReceiptReview) {
  const current = await reviewReceipt(sql, home, review.input);
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(current)), review)) throw new InputError("The shopping list or receipt changed. Preview again.");
  const lots = review.lots.map(({ have: _have, ...lot }) => lot);
  const partly = review.partly.map(({ id, have_amount }) => ({ id, have_amount }));
  const [{ saved }] = await sql`select put_receipt_away(${home.id}, ${review.input.receipt_id}, ${JSON.stringify(lots)}::text::jsonb,
    ${review.tick.map(t => t.id)}::uuid[], ${JSON.stringify(partly)}::text::jsonb, ${review.input.skip}) saved`;
  if (!saved) throw new InputError("This one has already been put away.");
  return { added: lots.length, ticked: review.tick.length, still_needed: review.still_needed };
}
