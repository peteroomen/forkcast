-- What's in the house: one row per lot (each purchase or note), used oldest first.
-- `pantry_items` still says how to treat a thing ("always have salt"); this says how much there is.
create table forkcast.stock_items (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references forkcast.households(id) on delete cascade,
  ingredient_id uuid references forkcast.ingredients(id) on delete set null,
  name          text not null check (length(name) between 1 and 120),
  section       text not null default 'other',
  -- Total in the lot, when it was measured or counted. Null means "some".
  amount        numeric check (amount > 0),
  unit          text check (unit in ('g', 'ml', 'count')),
  -- Tins, packets or bags, for recipes that ask for "1 tin".
  packs         numeric check (packs > 0),
  -- Past this day it may have gone off or been eaten, so the app asks instead of assuming.
  check_on      date,
  added_on      date not null,
  created_at    timestamptz not null default now(),
  check ((amount is null) = (unit is null))
);
create index on forkcast.stock_items (household_id, added_on);

alter table forkcast.stock_items enable row level security;
create policy "household access" on forkcast.stock_items for all to authenticated
  using (household_id in (select forkcast.my_household_ids()))
  with check (household_id in (select forkcast.my_household_ids()));
grant all on forkcast.stock_items to authenticated, service_role;

notify pgrst, 'reload schema';
