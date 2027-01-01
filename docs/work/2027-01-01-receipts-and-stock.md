# Receipts and stock

Scan a receipt after a shop. It ticks off the shopping list and fills in what's in the house, and
the next plan and list use it.

Tide (`peteroomen/budget-app`) owns receipts: the photos, the reading and the bank matching. Both
apps share one Supabase project and the same logins, so Forkcast reads `public.receipts` and
`public.receipt_items` with the user's own session. See ADR 012 in that repo.

## Slices (stacked PRs)

1. **Stock** (`0018_stock.sql`): what's in the house, added by hand.
2. **Receipts** (`0019_receipts.sql`): scan, then review into stock and the list. Needs the Tide
   receipts stack deployed, and `TIDE_URL` set here.
3. **Planning from stock:** list building, suggestions, "We had this", and the connector.

4. **Receipts in chat:** the connector puts a receipt saved in Tide away. Tide's connector saves it (its
   ADR 013).

## Rules

- Stock is roughly right at best. Anything unmeasured or past its check date is a question, never
  "we have it".
- Lots are used oldest first. Only amounts in comparable units change.
- Putting a receipt away saves everything or nothing, once (`put_receipt_away`).
- This repo is public. Never commit a real receipt as test data.
