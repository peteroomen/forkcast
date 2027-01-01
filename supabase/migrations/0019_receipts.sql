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

-- Put a receipt away: stock, list and "done" are saved together or not at all, and only once,
-- however many times or from however many phones it is tried. Returns false if it was already done.
-- Runs as the caller, so row level security applies to every table.
create function forkcast.put_receipt_away(
  p_household uuid, p_receipt uuid, p_lots jsonb, p_tick uuid[], p_partly jsonb, p_skipped boolean default false
) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  insert into forkcast.receipt_imports (receipt_id, household_id, skipped)
  values (p_receipt, p_household, p_skipped) on conflict (receipt_id) do nothing;
  if not found then return false; end if;

  insert into forkcast.stock_items (household_id, receipt_item_id, ingredient_id, name, section, amount, unit, packs, check_on, added_on)
  select p_household, l.receipt_item_id, l.ingredient_id, l.name, l.section, l.amount, l.unit, l.packs, l.check_on, l.added_on
  from jsonb_to_recordset(p_lots) as l(receipt_item_id uuid, ingredient_id uuid, name text, section text,
    amount numeric, unit text, packs numeric, check_on date, added_on date);

  update forkcast.shopping_items set checked = true, checked_at = now(), needs_check = false
  where household_id = p_household and id = any (p_tick);
  update forkcast.shopping_items i set have_amount = p.have_amount, needs_check = false
  from jsonb_to_recordset(p_partly) as p(id uuid, have_amount numeric)
  where i.household_id = p_household and i.id = p.id;
  return true;
end $$;
revoke all on function forkcast.put_receipt_away(uuid, uuid, jsonb, uuid[], jsonb, boolean) from public, anon;
grant execute on function forkcast.put_receipt_away(uuid, uuid, jsonb, uuid[], jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
