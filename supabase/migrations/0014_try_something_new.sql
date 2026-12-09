-- "Try something new": one new recipe idea per plan (from RecipeTin Eats), on
-- one night. Accepting imports it as a meal; dismissing remembers the link so
-- it isn't offered again.
create table forkcast.plan_suggestions (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references forkcast.households(id) on delete cascade,
  plan_id      uuid not null references forkcast.plans(id) on delete cascade,
  slot_id      uuid not null references forkcast.plan_slots(id) on delete cascade,
  title        text not null,
  url          text not null,
  image_url    text,
  -- the search it came from, e.g. "thai chicken"
  query        text,
  status       text not null default 'suggested' check (status in ('suggested', 'accepted', 'dismissed')),
  -- the library meal it became, once accepted
  meal_id      uuid references forkcast.meals(id) on delete set null,
  -- links already offered for this plan ("Another idea" doesn't repeat them)
  seen_urls    text[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index plan_suggestions_plan on forkcast.plan_suggestions (plan_id);

-- Ideas the household said no to: never offered again.
create table forkcast.recipe_idea_dismissals (
  household_id uuid not null references forkcast.households(id) on delete cascade,
  url          text not null,
  title        text,
  created_at   timestamptz not null default now(),
  primary key (household_id, url)
);

-- Recent RecipeTin Eats search results, so repeat suggestions don't hit the site.
create table forkcast.recipe_idea_cache (
  household_id uuid not null references forkcast.households(id) on delete cascade,
  query        text not null,
  results      jsonb not null default '[]',
  fetched_at   timestamptz not null default now(),
  primary key (household_id, query)
);

do $$
declare t text;
begin
  foreach t in array array['plan_suggestions', 'recipe_idea_dismissals', 'recipe_idea_cache'] loop
    execute format('alter table forkcast.%I enable row level security', t);
    execute format($p$create policy "household access" on forkcast.%I for all to authenticated
      using (household_id in (select forkcast.my_household_ids()))
      with check (household_id in (select forkcast.my_household_ids()))$p$, t);
    execute format('grant all on forkcast.%I to authenticated, service_role', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
