-- Lists built from stock, and dinners that use it up.
alter table forkcast.shopping_items
  -- "Have it" worked out from stock, not answered by a person: worked out again on every rebuild.
  add column if not exists from_stock boolean not null default false;
alter table forkcast.meal_log
  -- This dinner's ingredients have been taken out of stock, so editing the log doesn't take them twice.
  add column if not exists stock_used boolean not null default false;

-- Take a dinner out of stock: the claim and every change together, or none of them, so a failure
-- can be tried again and a success can't be repeated. Returns false if it was already taken.
-- Each change says what the lot held when it was worked out. If that has moved, nothing is saved.
-- Runs as the caller, so row level security applies.
create function forkcast.take_dinner_from_stock(p_log uuid, p_changes jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare c record; v_count integer;
begin
  update forkcast.meal_log set stock_used = true where id = p_log and not stock_used and meal_id is not null;
  if not found then return false; end if;
  for c in select * from jsonb_to_recordset(p_changes) as x(id uuid, gone boolean, amount numeric, packs numeric, was_amount numeric, was_packs numeric)
  loop
    if c.gone then
      delete from forkcast.stock_items s where s.id = c.id
        and s.amount is not distinct from c.was_amount and s.packs is not distinct from c.was_packs;
    else
      update forkcast.stock_items s set amount = c.amount, packs = c.packs where s.id = c.id
        and s.amount is not distinct from c.was_amount and s.packs is not distinct from c.was_packs;
    end if;
    get diagnostics v_count = row_count;
    if v_count <> 1 then raise exception 'Stock changed'; end if;
  end loop;
  return true;
end $$;
revoke all on function forkcast.take_dinner_from_stock(uuid, jsonb) from public, anon;
grant execute on function forkcast.take_dinner_from_stock(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
