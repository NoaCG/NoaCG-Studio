set lock_timeout = '2s';
set statement_timeout = '30s';

-- WHAT AN AGENT WAS ASKED, KEPT ONLY WITH THE ACCOUNT'S CONSENT (#3436, AC-2 of
-- docs/work-specs/consent-and-review/spec.md).
--
-- WHY. Reviewers improve the agent skill by seeing what agents make for real users and what was
-- asked (owner decisions O1 to O3). The brief is the user's request as the agent received it,
-- shortened. It is kept only while the account's "Allow NoaCG to use my data to improve NoaCG" is
-- on (0157), and never for anything saved before the account turned it on (D2).
--
-- public.agent_review_items   one per agent delivery that carried a brief while the setting was on
--   user_id                   the account (on delete cascade)
--   operation_id              the delivery's operation (its receipts in agent_deliveries), unique per
--                             account as operations are claimed (0093): a resent request never
--                             makes a second item
--   document_ids              the library records the delivery saved, in order. No foreign key:
--                             documents is a live-path table, and the item outlives nothing anyway
--                             (a deleted graphic is what AC-4 reads as "not kept")
--   brief                     1 to 2000 characters
--   created_at                when it was kept
--
-- THE DATABASE DROPS WHAT IT MAY NOT KEEP. A trigger turns an insert for an account whose setting
-- is off into nothing (no row, no error), so an old CLI, a wrong skill or a server bug cannot store
-- a brief from an account that did not allow it. The save path inserts after its delivery commits
-- and reads "nothing came back" as "not kept".
-- TURNING IT OFF REMOVES THE ITEMS AT ONCE. A trigger on 0157's record deletes the account's items
-- when it records an "off" (D4 asks for within a day; at once is within it). Their graphics stay.
-- Both triggers take the same per-account transaction lock first, so an item written while the
-- account turns the setting off either sees the "off" and is dropped, or commits before the delete
-- runs and is deleted by it; it can never slip between the two.
--
-- WHO READS AND WRITES. The service key only: the save door writes, the review (a command in a
-- trusted operator session, O6) reads. No client role holds anything, and RLS is on with no policy.
--
-- NOT LIVE PATH. A new table, its triggers and functions, and a trigger on 0157's table, which no
-- live page touches. No existing live table is locked or rewritten.
-- Revert: drop the trigger on improvement_consent, both functions and the table.

create table if not exists public.agent_review_items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  operation_id uuid not null,
  document_ids uuid[] not null,
  brief        text not null constraint agent_review_items_brief_length check (char_length(brief) between 1 and 2000),
  created_at   timestamptz not null default now(),
  constraint agent_review_items_operation unique (user_id, operation_id)
);

create index if not exists agent_review_items_user on public.agent_review_items (user_id, created_at desc);

alter table public.agent_review_items enable row level security;

-- An insert for an account whose setting is off is dropped.
create or replace function public.agent_review_items_consented()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('agent_review_items:' || new.user_id::text, 0));
  if not public.improvement_consent_on(new.user_id) then
    return null;
  end if;
  return new;
end;
$$;

create trigger agent_review_items_consented
  before insert on public.agent_review_items
  for each row execute function public.agent_review_items_consented();

-- Recording "off" removes the account's items.
create or replace function public.improvement_consent_withdrawn()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.allowed then
    perform pg_advisory_xact_lock(hashtextextended('agent_review_items:' || new.user_id::text, 0));
    delete from public.agent_review_items i where i.user_id = new.user_id;
  end if;
  return null;
end;
$$;

create trigger improvement_consent_withdrawn
  after insert on public.improvement_consent
  for each row execute function public.improvement_consent_withdrawn();

revoke all on function public.agent_review_items_consented() from public, anon, authenticated;
revoke all on function public.improvement_consent_withdrawn() from public, anon, authenticated;

revoke all on table public.agent_review_items from public, anon, authenticated, service_role;
grant select, insert, delete on table public.agent_review_items to service_role;

-- SELF-CHECK. Shape, then behaviour against a real account, in a sub-block that always ends by
-- raising so every row it writes (consent changes included) is rolled back: with the setting off
-- an item is dropped; with it on it is kept; recording "off" removes it.
do $$
declare
  v_user uuid;
  v_op uuid := gen_random_uuid();
  v_rows int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.agent_review_items'::regclass) then
    raise exception '0158 self-check failed: row level security is off';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'agent_review_items') then
    raise exception '0158 self-check failed: a client policy exists on the review items';
  end if;
  if has_table_privilege('anon', 'public.agent_review_items', 'select')
     or has_table_privilege('authenticated', 'public.agent_review_items', 'select')
     or has_table_privilege('authenticated', 'public.agent_review_items', 'insert') then
    raise exception '0158 self-check failed: a client can read or write the review items';
  end if;

  select u.id into v_user from auth.users u limit 1;
  if v_user is null then
    raise notice '0158 self-check skipped its behaviour half: no account';
    return;
  end if;

  begin
    insert into public.improvement_consent (user_id, allowed) values (v_user, false);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief)
      values (v_user, v_op, array[gen_random_uuid()], 'a lower third for a school match');
    select count(*) into v_rows from public.agent_review_items i where i.operation_id = v_op;
    if v_rows <> 0 then
      raise exception '0158 self-check failed: a brief was kept with the setting off';
    end if;

    insert into public.improvement_consent (user_id, allowed) values (v_user, true);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief)
      values (v_user, v_op, array[gen_random_uuid()], 'a lower third for a school match');
    select count(*) into v_rows from public.agent_review_items i where i.operation_id = v_op;
    if v_rows <> 1 then
      raise exception '0158 self-check failed: a brief was not kept with the setting on';
    end if;

    insert into public.improvement_consent (user_id, allowed) values (v_user, false);
    select count(*) into v_rows from public.agent_review_items i where i.user_id = v_user;
    if v_rows <> 0 then
      raise exception '0158 self-check failed: turning the setting off left % items', v_rows;
    end if;
    raise exception using errcode = 'P0001', message = '0158 probe done';
  exception when raise_exception then
    if sqlerrm <> '0158 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, so the CLI's ledger insert and, on a local stack, the seed step that
-- follows the newest migration run under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '1s';
