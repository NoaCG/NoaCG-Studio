set lock_timeout = '2s';
set statement_timeout = '30s';

-- THE ACCOUNT SETTING "ALLOW NOACG TO USE MY DATA TO IMPROVE NOACG" (#3436, AC-1 of
-- docs/work-specs/consent-and-review/spec.md).
--
-- WHY. Reviewers may see what agents make for a user, with the user's brief, only when that user
-- allowed it (owner decision O1). The setting belongs to the account, not to a browser, because an
-- agent saves through the CLI and never through the browser that holds analytics consent.
--
-- public.improvement_consent   the RECORD of consent: one row per change, never rewritten.
--   seq                        the order of changes (two changes in one instant still have one newest)
--   user_id                    the account (on delete cascade: the record leaves with the account)
--   allowed                    true when the account turned the setting on, false when it turned it off
--   changed_at                 when, by the server's clock
-- The setting's value is the account's newest row (highest seq); an account with no row has it off
-- (D1). D1 says "one row per account": the value is that, and the rows before it are the record of
-- consent D1 also asks for, so they are kept rather than overwritten.
--
-- WHO WRITES. The account itself, one new row per change, through the anon key with its session.
-- The column grant admits `allowed` only, so `user_id` is always the caller (the default) and
-- `changed_at` always the server's time: a client can neither name another account nor date a
-- change. No client may update or delete a row. There is no suspended-account restriction:
-- turning it off must always work, and nothing is collected for anyone until AC-2.
-- WHO READS. The account its own rows. The service key (the save path in AC-2, the review in a
-- trusted session) asks `improvement_consent_on(user)`.
--
-- NOT LIVE PATH. A new table and a new function; no existing table is locked or rewritten.
-- Revert: drop the function and the table (no other object refers to them yet).

create table if not exists public.improvement_consent (
  id         uuid primary key default gen_random_uuid(),
  seq        bigint generated always as identity,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  allowed    boolean not null,
  changed_at timestamptz not null default now()
);

create index if not exists improvement_consent_user_newest
  on public.improvement_consent (user_id, seq desc);

alter table public.improvement_consent enable row level security;

create policy improvement_consent_select_own on public.improvement_consent for select to authenticated
  using (user_id = (select auth.uid()));

create policy improvement_consent_insert_own on public.improvement_consent for insert to authenticated
  with check (user_id = (select auth.uid()));

-- The setting's value for an account: its newest change, off with none. For the service key only;
-- a browser reads its own rows instead.
create or replace function public.improvement_consent_on(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select c.allowed from public.improvement_consent c
    where c.user_id = p_user
    order by c.seq desc
    limit 1
  ), false);
$$;

revoke all on function public.improvement_consent_on(uuid) from public, anon, authenticated;
grant execute on function public.improvement_consent_on(uuid) to service_role;

revoke all on table public.improvement_consent from public, anon, authenticated;
grant select on table public.improvement_consent to authenticated;
grant insert (allowed) on table public.improvement_consent to authenticated;
-- The server reads and records; it never rewrites a change either. A hosted project's default
-- privileges hand service_role everything on a new table, so that is taken back here.
revoke all on table public.improvement_consent from service_role;
grant select, insert on table public.improvement_consent to service_role;

-- SELF-CHECK. Shape, then behaviour against a real account that has no record: the setting reads
-- off by default, follows the newest change even within one instant, and keeps every change with its
-- time. The probe's rows are rolled back.
do $$
declare
  v_user uuid;
  v_rows int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.improvement_consent'::regclass) then
    raise exception '0157 self-check failed: row level security is off';
  end if;
  if has_table_privilege('anon', 'public.improvement_consent', 'select')
     or has_table_privilege('anon', 'public.improvement_consent', 'insert') then
    raise exception '0157 self-check failed: anon can read or write the record';
  end if;
  if has_table_privilege('authenticated', 'public.improvement_consent', 'update')
     or has_table_privilege('authenticated', 'public.improvement_consent', 'delete') then
    raise exception '0157 self-check failed: a client can rewrite the record';
  end if;
  if has_column_privilege('authenticated', 'public.improvement_consent', 'changed_at', 'insert')
     or has_column_privilege('authenticated', 'public.improvement_consent', 'user_id', 'insert') then
    raise exception '0157 self-check failed: a client can date a change or name the account';
  end if;
  if has_table_privilege('service_role', 'public.improvement_consent', 'update')
     or has_table_privilege('service_role', 'public.improvement_consent', 'delete')
     or has_table_privilege('service_role', 'public.improvement_consent', 'truncate') then
    raise exception '0157 self-check failed: the server can rewrite the record';
  end if;
  if has_function_privilege('authenticated', 'public.improvement_consent_on(uuid)', 'execute')
     or has_function_privilege('anon', 'public.improvement_consent_on(uuid)', 'execute') then
    raise exception '0157 self-check failed: a client can ask about another account';
  end if;

  select u.id into v_user from auth.users u
  where not exists (select 1 from public.improvement_consent c where c.user_id = u.id)
  limit 1;
  if v_user is null then
    raise notice '0157 self-check skipped its behaviour half: no account without a record';
    return;
  end if;

  -- The probe runs in a sub-block that always ends by raising, so its rows are rolled back and
  -- the account never holds a change it did not make, even for an instant past this block.
  begin
    if public.improvement_consent_on(v_user) then
      raise exception '0157 self-check failed: the setting is on for an account that never turned it on';
    end if;
    insert into public.improvement_consent (user_id, allowed) values (v_user, true);
    if not public.improvement_consent_on(v_user) then
      raise exception '0157 self-check failed: turning it on did not take';
    end if;
    insert into public.improvement_consent (user_id, allowed) values (v_user, false);
    if public.improvement_consent_on(v_user) then
      raise exception '0157 self-check failed: turning it off did not take';
    end if;
    select count(*) into v_rows from public.improvement_consent c
    where c.user_id = v_user and c.changed_at is not null;
    if v_rows <> 2 then
      raise exception '0157 self-check failed: % changes recorded, expected 2', v_rows;
    end if;
    raise exception using errcode = 'P0001', message = '0157 probe done';
  exception when raise_exception then
    if sqlerrm <> '0157 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, so the CLI's ledger insert and, on a local stack, the seed step that
-- follows the newest migration run under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '1s';
