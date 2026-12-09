-- An invite only ever links a person from the household that made it.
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
  select * into mem from forkcast.members where id = inv.member_id and household_id = inv.household_id for update;
  if not found then return 'not_found'; end if;
  if mem.user_id is not null then return case when mem.user_id = uid then 'ok' else 'used' end; end if;
  if exists (select 1 from forkcast.household_users where user_id = uid) then return 'has_household'; end if;

  insert into forkcast.household_users (household_id, user_id, role) values (inv.household_id, uid, 'member');
  update forkcast.members set user_id = uid where id = mem.id;
  update forkcast.household_invites set used_at = now(), used_by = uid where id = inv.id;
  update forkcast.household_invites set used_at = now(), used_by = uid
    where member_id = mem.id and used_at is null;
  return 'ok';
end;
$$;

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
  join forkcast.members m on m.id = i.member_id and m.household_id = i.household_id
  where i.token = p_token
$$;

-- And the table itself refuses a mismatched pair.
create or replace function forkcast.invite_member_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from forkcast.members where id = new.member_id and household_id = new.household_id) then
    raise exception 'That person isn''t in this household';
  end if;
  return new;
end;
$$;
drop trigger if exists invite_member_check on forkcast.household_invites;
create trigger invite_member_check before insert or update on forkcast.household_invites
  for each row execute function forkcast.invite_member_check();

notify pgrst, 'reload schema';
