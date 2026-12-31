create schema if not exists forkcast_private;
grant usage on schema forkcast_private to authenticated;

create table forkcast_private.previews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  household_id uuid not null references forkcast.households on delete cascade,
  expires_at timestamptz not null default now() + interval '15 minutes',
  proposal jsonb not null,
  result jsonb
);
create index on forkcast_private.previews (user_id, expires_at);
alter table forkcast_private.previews enable row level security;
create policy own_previews on forkcast_private.previews to authenticated
  using (user_id = auth.uid() and household_id in (select forkcast.my_household_ids()))
  with check (user_id = auth.uid() and household_id in (select forkcast.my_household_ids()));
grant select, insert, delete, update(result) on forkcast_private.previews to authenticated;
