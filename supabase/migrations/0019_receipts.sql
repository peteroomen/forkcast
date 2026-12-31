-- What Forkcast has done with each receipt. The receipts themselves belong to Tide
-- (public.receipts, same Supabase project), so there is deliberately no foreign key.
create table forkcast.receipt_imports (
  receipt_id   uuid primary key,
  household_id uuid not null references forkcast.households(id) on delete cascade,
  skipped      boolean not null default false,
  created_at   timestamptz not null default now()
);
alter table forkcast.receipt_imports enable row level security;
create policy "household access" on forkcast.receipt_imports for all to authenticated
  using (household_id in (select forkcast.my_household_ids()))
  with check (household_id in (select forkcast.my_household_ids()));
grant all on forkcast.receipt_imports to authenticated, service_role;

-- Which receipt line a lot came from: adding the same line twice does nothing.
alter table forkcast.stock_items add column receipt_item_id uuid;
create unique index stock_items_receipt_item on forkcast.stock_items (household_id, receipt_item_id);

notify pgrst, 'reload schema';
