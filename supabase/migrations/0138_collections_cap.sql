-- live-path change: a new trigger on control_shows refuses a collections write over 256 KiB; no column, signature, grant or policy changes
--
-- THE PUBLISHED COLLECTIONS GET A SIZE CAP (#1737).
--
-- `control_shows.collections` (0102) is the production's collection recipes, written by the
-- owner's page beside `bindings` and `sources`, and read on every source report
-- (control_source_context_by_key). The source route bounds what it writes from it (a list of at
-- most 64, a path of at most 8 keys, the 64 KiB row), but nothing bounded the value itself, so a
-- page could store any size there and every report would read it.
--
-- Here a write of `collections` over 262144 bytes (256 KiB) of its jsonb text is refused with
-- SQLSTATE 23514 and the message "collections over 262144 bytes". 256 KiB is one report's payload
-- (0101): the recipes a report evaluates never cost more than the payload it evaluates. A large real
-- package (64 recipes of 12 fields with date formats) is about 175 KB, a typical one (10 recipes of
-- 8 fields) about 9 KB. The page leaves such a value out of its writes and says so
-- (src/control/publishedCollections.ts, MAX_COLLECTIONS_BYTES), measured the same way.
--
-- A trigger, not a CHECK: a CHECK is evaluated on every update of the row, so a row already over the
-- cap would refuse its Takes, audience writes and every publish. The trigger measures only an insert
-- and an update that changes `collections` (a publish names the column every time, 0134, so an
-- unchanged value passes unmeasured). Existing rows are not checked: a row already over the cap
-- keeps working, Takes and publishes included, until its collections change, and then must fit.
-- No hosted row holds recipes yet (the largest stored value is 2 bytes).
--
-- Revert: drop trigger control_shows_collections_cap on public.control_shows, then drop function
-- public.control_collections_cap().

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The refusal ────────────────────────────────────────────────────────────────────────────
create or replace function public.control_collections_cap()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Every publish names the column (0134 keeps it in the SET): only a changed value is measured.
  if tg_op = 'UPDATE' and new.collections is not distinct from old.collections then return new; end if;
  if new.collections is not null and octet_length(new.collections::text) > 262144 then
    raise exception 'collections over 262144 bytes' using errcode = '23514',
      hint = 'The production''s collection recipes are held to 256 KiB (#1737).';
  end if;
  return new;
end $$;
revoke all on function public.control_collections_cap() from public, anon, authenticated;

-- ── 2. Self-check: CALL it (supabase/AGENTS.md), on a throwaway table of this session ─────────
-- The real trigger is created in the tail, where no check may run, so the function is exercised
-- through the same trigger on a temporary table (gone when the session ends): a value of exactly
-- 262144 bytes and null pass, one byte more is refused by insert and by update, and a row already
-- over the cap keeps taking writes that leave its collections as they are.
create temporary table collections_cap_check (id int, other int, collections jsonb);
-- A row already over the cap, written before the trigger exists, as a row stored before this file.
insert into pg_temp.collections_cap_check values (9, 0, jsonb_build_array(jsonb_build_object('pad', repeat('x', 262133))));
create trigger collections_cap_check before insert or update of collections on pg_temp.collections_cap_check
  for each row execute function public.control_collections_cap();

do $$
declare
  v_wrap  constant integer := octet_length('[{"pad": ""}]'::jsonb::text);
  v_edge  jsonb := jsonb_build_array(jsonb_build_object('pad', repeat('x', 262144 - v_wrap)));
  v_over  jsonb := jsonb_build_array(jsonb_build_object('pad', repeat('x', 262144 - v_wrap + 1)));
  v_failed boolean;
begin
  if octet_length(v_edge::text) <> 262144 then
    raise exception '0138 self-check failed: the edge value is % bytes', octet_length(v_edge::text);
  end if;
  insert into pg_temp.collections_cap_check values (1, 0, v_edge), (2, 0, null), (3, 0, '[]');

  v_failed := false;
  begin
    insert into pg_temp.collections_cap_check values (4, 0, v_over);
  exception when check_violation then
    if sqlerrm <> 'collections over 262144 bytes' then raise; end if;
    v_failed := true;
  end;
  if not v_failed then raise exception '0138 self-check failed: an insert over the cap passed'; end if;

  v_failed := false;
  begin
    update pg_temp.collections_cap_check set collections = v_over where id = 3;
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception '0138 self-check failed: an update over the cap passed'; end if;

  -- The row already over the cap: a write that leaves collections as they are passes, whether or
  -- not it names the column (a publish names it every time); a changed value over the cap is refused.
  update pg_temp.collections_cap_check set other = 1 where id = 9;
  update pg_temp.collections_cap_check set other = 2, collections = collections where id = 9;
  v_failed := false;
  begin
    update pg_temp.collections_cap_check set collections = collections || '[1]' where id = 9;
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception '0138 self-check failed: a changed value over the cap passed'; end if;
  -- And one shrunk under it is accepted.
  update pg_temp.collections_cap_check set collections = '[]' where id = 9;
end $$;

-- ── 3. The trigger (the tail: one statement on a live table) ──────────────────────────────────
set lock_timeout = '50ms';
set statement_timeout = '80ms';
create trigger control_shows_collections_cap
  before insert or update of collections on public.control_shows
  for each row execute function public.control_collections_cap();
set statement_timeout = '30ms';
