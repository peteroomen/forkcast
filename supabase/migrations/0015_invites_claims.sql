-- Invites (give a person in the household their own login) and claiming nights.

-- Single-use invite links. The token is the secret in /join/<token>.
create table forkcast.household_invites (
  id           uuid primary key default gen_random_uuid(),
  token        text not null unique,
  household_id uuid not null references forkcast.households(id) on delete cascade,
  member_id    uuid not null references forkcast.members(id) on delete cascade,
  created_by   uuid references auth.users(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '14 days',
  used_at      timestamptz,
  used_by      uuid references auth.users(id) on delete set null
);
create index on forkcast.household_invites (member_id);

alter table forkcast.household_invites enable row level security;
create policy "household access" on forkcast.household_invites for all to authenticated
  using (household_id in (select forkcast.my_household_ids()))
  with check (household_id in (select forkcast.my_household_ids()));
grant all on forkcast.household_invites to authenticated, service_role;

-- What an invite is for, so /join can say "Join <household> as <name>" (and
-- explain a used or expired link) once signed in. Only someone holding the
-- token can ask, and the user isn't in the household yet, so RLS can't answer.
create or replace function forkcast.invite_preview(p_token text)
returns table (household_name text, member_name text, status text)
language sql stable security definer set search_path = ''
as $$
  select h.name, m.name,
    case
      when i.used_at is not null or m.user_id is not null then 'used'
      when i.expires_at < now() then 'expired'
      else 'ok'
    end
  from forkcast.household_invites i
  join forkcast.households h on h.id = i.household_id
  join forkcast.members m on m.id = i.member_id
  where i.token = p_token
$$;
revoke all on function forkcast.invite_preview(text) from public;
grant execute on function forkcast.invite_preview(text) to authenticated, service_role;

-- Accept an invite as the signed-in user: join the household as a member and
-- become that person. Runs as definer because the user isn't in the household
-- yet (household_users has no insert policy). Returns 'ok' or a reason.
create or replace function forkcast.accept_household_invite(p_token text)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  inv forkcast.household_invites%rowtype;
  mem forkcast.members%rowtype;
begin
  if uid is null then return 'signed_out'; end if;
  select * into inv from forkcast.household_invites where token = p_token for update;
  if not found then return 'not_found'; end if;
  if inv.used_at is not null then
    return case when inv.used_by = uid then 'ok' else 'used' end;
  end if;
  if inv.expires_at < now() then return 'expired'; end if;
  select * into mem from forkcast.members where id = inv.member_id for update;
  if mem.user_id is not null then return case when mem.user_id = uid then 'ok' else 'used' end; end if;
  -- One household per login (the app shows the first one it finds).
  if exists (select 1 from forkcast.household_users where user_id = uid) then return 'has_household'; end if;

  insert into forkcast.household_users (household_id, user_id, role) values (inv.household_id, uid, 'member');
  update forkcast.members set user_id = uid where id = mem.id;
  update forkcast.household_invites set used_at = now(), used_by = uid where id = inv.id;
  -- Any other open invites for this person are spent too.
  update forkcast.household_invites set used_at = now(), used_by = uid
    where member_id = mem.id and used_at is null;
  return 'ok';
end;
$$;
revoke all on function forkcast.accept_household_invite(text) from public;
grant execute on function forkcast.accept_household_invite(text) to authenticated, service_role;

-- Who made a plan, so the "claim a night" nudge skips them.
alter table forkcast.plans
  add column if not exists created_by uuid references auth.users(id) on delete set null default auth.uid();

-- Claim nudges and "X's cooking Thursday" heads-ups.
alter table forkcast.notification_prefs
  add column if not exists claims boolean not null default true;

notify pgrst, 'reload schema';
