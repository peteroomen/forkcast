-- Ingredient dictionary: one row per real thing you buy, with the names recipes
-- use for it. Meal ingredients and shopping items link to it so the list can
-- group, name, file and quantify things properly.
create table forkcast.ingredients (
  id              uuid primary key default gen_random_uuid(),
  household_id    uuid not null references forkcast.households(id) on delete cascade,
  name            text not null,
  section         text not null default 'other',
  -- weight | volume | count | pack | bottle: decides what amount the list shows
  buy_as          text not null default 'pack' check (buy_as in ('weight', 'volume', 'count', 'pack', 'bottle')),
  aliases         text[] not null default '{}',
  shelf_life_days smallint,
  created_at      timestamptz not null default now()
);
create unique index on forkcast.ingredients (household_id, lower(name));

alter table forkcast.ingredients enable row level security;
create policy "household access" on forkcast.ingredients for all to authenticated
  using (household_id in (select forkcast.my_household_ids()))
  with check (household_id in (select forkcast.my_household_ids()));
grant all on forkcast.ingredients to authenticated, service_role;

alter table forkcast.meal_ingredients
  add column if not exists ingredient_id uuid references forkcast.ingredients(id) on delete set null,
  -- auto: matched confidently; review: a guess to confirm; confirmed: a person chose it
  add column if not exists match_status text check (match_status in ('auto', 'review', 'confirmed'));
create index if not exists meal_ingredients_ingredient on forkcast.meal_ingredients (ingredient_id);

alter table forkcast.shopping_items
  add column if not exists ingredient_id uuid references forkcast.ingredients(id) on delete set null,
  -- What the plan needs, in a single unit (g, ml, or a count/tin/pack), when known.
  add column if not exists need_amount numeric,
  add column if not exists need_unit text,
  -- "We have some": how much (in need_unit), or just a flag when there's no amount.
  add column if not exists have_amount numeric,
  add column if not exists have_some boolean not null default false;

notify pgrst, 'reload schema';
