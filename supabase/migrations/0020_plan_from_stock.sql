-- Lists built from stock, and dinners that use it up.
alter table forkcast.shopping_items
  -- "Have it" worked out from stock, not answered by a person: worked out again on every rebuild.
  add column if not exists from_stock boolean not null default false;
alter table forkcast.meal_log
  -- This dinner's ingredients have been taken out of stock, so editing the log doesn't take them twice.
  add column if not exists stock_used boolean not null default false;

notify pgrst, 'reload schema';
