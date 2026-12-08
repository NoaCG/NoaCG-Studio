-- live-path add: a new table usernames, read by the team member list the production page shows
set lock_timeout = '100ms';
set statement_timeout = '30s';

-- A USERNAME EACH ACCOUNT CHOOSES (#798).
--
-- WHY. Nothing public should show a real name or email unless the user wants it. Until now a
-- person was shown by the name they typed per surface (a team's display name, a pack's "Shown
-- as"), and those fields were prefilled from the email's local part. A username gives every
-- surface one name the person chose, read first wherever a person is shown.
--
-- public.usernames      one row per account that chose a name; no row means none chosen.
--   user_id             the account (on delete cascade: the name leaves with the account)
--   username            3 to 20 letters, digits or _ (the check below). Case is kept as typed.
--   updated_at          set_updated_at on every change
--
-- UNIQUE IGNORING CASE: usernames_lower_key on lower(username), so "Ana" and "ana" are one name.
--
-- WHO READS. The account itself, and anyone who shares a team with it (the member list shows the
-- username first, src/backend/teams.ts). Nobody else, and never anon. The team test runs under the
-- reader's own RLS on team_members, which shows exactly the rows of the reader's teams.
-- WHO WRITES. Only the account, its own row (insert, update, delete), and not while suspended.
--
-- A pack keeps the maker name it was approved under: community_packs.author_name is stored per
-- pack and nothing here rewrites it.
--
-- LIVE PATH. The production page reads the member list ("edited by"), so this table is on the live
-- surface. The file only adds: a new table with its index, policies and trigger. No existing table
-- is locked or rewritten. The grants go last, under short timeouts, as the live-path gate asks.

create table if not exists public.usernames (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  username   text not null constraint usernames_shape check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  updated_at timestamptz not null default now()
);

create unique index if not exists usernames_lower_key on public.usernames (lower(username));

alter table public.usernames enable row level security;

create policy usernames_select_self_or_teammate on public.usernames for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.team_members mine
      join public.team_members theirs on theirs.team_id = mine.team_id
      where mine.user_id = (select auth.uid()) and theirs.user_id = usernames.user_id
    )
  );

create policy usernames_insert_own on public.usernames for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy usernames_update_own on public.usernames for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy usernames_delete_own on public.usernames for delete to authenticated
  using (user_id = (select auth.uid()));

-- A suspended account cannot choose or change a name (the idiom of 0088).
create policy usernames_insert_not_suspended on public.usernames
  as restrictive for insert to authenticated
  with check (not (select public.is_suspended()));

create policy usernames_update_not_suspended on public.usernames
  as restrictive for update to authenticated
  using (not (select public.is_suspended()))
  with check (not (select public.is_suspended()));

create trigger usernames_set_updated_at
  before update on public.usernames
  for each row execute function public.set_updated_at();

-- SELF-CHECK. Shape, then behaviour: a throwaway name is written for a real account, a second
-- spelling of it is refused as a duplicate, a bad name is refused by the check, and the row is
-- deleted again.
do $$
declare
  v_user uuid;
  v_name text := 'selfcheck_0141';
begin
  if not (select relrowsecurity from pg_class where oid = 'public.usernames'::regclass) then
    raise exception '0141 self-check failed: row level security is off';
  end if;
  if to_regclass('public.usernames_lower_key') is null then
    raise exception '0141 self-check failed: the case-insensitive unique index is missing';
  end if;

  select u.id into v_user from auth.users u
  where not exists (select 1 from public.usernames n where n.user_id = u.id)
  limit 1;
  if v_user is null then
    raise notice '0141 self-check skipped its behaviour half: no account without a username';
    return;
  end if;
  if exists (select 1 from public.usernames n where lower(n.username) = v_name) then
    raise notice '0141 self-check skipped its behaviour half: the throwaway name is in use';
    return;
  end if;

  insert into public.usernames (user_id, username) values (v_user, v_name);
  -- The probe's account does not exist: the unique index refuses the row before the foreign key
  -- is checked at the end of the statement, so reaching the foreign key means the index let it by.
  begin
    insert into public.usernames (user_id, username) values (gen_random_uuid(), upper(v_name));
    raise exception '0141 self-check failed: a second spelling of a name was accepted';
  exception
    when unique_violation then null;
    when foreign_key_violation then
      raise exception '0141 self-check failed: a second spelling of a name was accepted';
  end;
  begin
    update public.usernames set username = 'no spaces' where user_id = v_user;
    raise exception '0141 self-check failed: a name outside the alphabet was accepted';
  exception when check_violation then
    null;
  end;
  delete from public.usernames where user_id = v_user;
end $$;

-- The grants, last: the live-path gate counts them as locking, so they run under a short budget.
set lock_timeout = '50ms';
set statement_timeout = '55ms';
revoke all on table public.usernames from public, anon, authenticated;
grant select, insert, update, delete on table public.usernames to authenticated;
grant select, insert, update, delete on table public.usernames to service_role;
set statement_timeout = '20ms';
