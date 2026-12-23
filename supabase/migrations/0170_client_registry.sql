-- live-path change: control_output_seen also notes that a page of unknown build is running, signature and grants unchanged; new names: control_client_seen(text, text, jsonb), control_client_note, control_running_clients, control_clients_prune
--
-- WHICH BUILDS ARE STILL RUNNING (#756; docs/work-specs/live-safe-migrations/spec.md L5, AC-6).
--
-- WHY. A function or a column may be removed only when nothing running still uses it, and a page
-- stays open for days. Two kinds of client already leave a durable trace: an output page
-- (control_output_sessions.client_build, 0140) and a Companion panel (panel_keys.module_version,
-- 0128). The production page, the multiview page and NoaCG Bridge leave none, and neither does an
-- output page from before 0140.
--
-- WHAT IS NEW, over the table control_clients (0169).
--   control_client_seen(p_slug, p_client, p_info) -> jsonb
--                       an operator page's report, by the control slug it already holds. p_info is
--                       an object, every key optional: role, build, protocol, and bridges (the
--                       versions of the Bridges it reached; a row each, past 4 as unknown). A value of the
--                       wrong shape is stored as unknown, never refused. An unknown slug answers
--                       null and writes nothing; anything else answers {"ok": true}.
--   control_running_clients(p_within interval)
--                       every client seen within that time, from all three places, for the service
--                       role only. An unknown build reads 'unknown' and counts as the oldest.
--   control_clients_prune()   deletes rows not seen for 30 days, nightly at 03:58 UTC.
--
-- WHAT CHANGES. control_output_seen stamps output_seen_at exactly as before and then notes one row
-- per production, role output, client 'legacy', build 'unknown'. The stamp comes first and the note
-- is in a block of its own: a note that fails is dropped and the stamp stays. A page from 0140 on
-- calls it too, while its own check-in fails; it then reads as unknown, which can only hold a
-- cleanup, never let one through.
--
-- NOTHING IS LOST QUIETLY. A production takes at most 100 new rows a day, so a held slug cannot fill
-- the table; past that, a report is kept on one row with client 'over-cap' and build 'unknown'. A
-- missing report must never read as "nobody is running this".
--
-- No existing table, policy, topic or grant changes, and nothing is removed.
--
-- Rollback: a later migration restores 0029's control_output_seen; the rest can stay.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. One client noted ──────────────────────────────────────────────────────────────────────
-- Internal: the two functions below call it as their owner, and no client role may. It gives up on
-- a lock early, as a lock timeout: a statement timeout is not caught by `when others` and would take
-- the heartbeat in section 3 down with it.
create or replace function public.control_client_note(p_show uuid, p_role text, p_client text, p_build text, p_protocol smallint)
returns void language plpgsql security definer set search_path = '' set lock_timeout = '250ms' as $$
declare
  v_client text := p_client;
  v_build  text := p_build;
  v_last   timestamptz;
begin
  select c.last_seen_at into v_last from public.control_clients c
   where c.show_id = p_show and c.role = p_role and c.client_id = p_client and c.build = p_build;
  -- Written at most every 50 seconds per client: the fastest reporter beats once a minute.
  if v_last > now() - interval '50 seconds' then return; end if;
  if v_last is null and (select count(*) from public.control_clients c
       where c.show_id = p_show and c.first_seen_at > now() - interval '1 day') >= 100 then
    v_client := 'over-cap';
    v_build := 'unknown';
    -- One row for them all, written no more often than any other.
    if exists (select 1 from public.control_clients c where c.show_id = p_show and c.role = p_role
                 and c.client_id = v_client and c.build = v_build and c.last_seen_at > now() - interval '50 seconds') then
      return;
    end if;
  end if;
  insert into public.control_clients as c (show_id, role, client_id, build, protocol)
  values (p_show, p_role, v_client, v_build, p_protocol)
  on conflict (show_id, role, client_id, build) do update
     set last_seen_at = now(), protocol = excluded.protocol;
end $$;
revoke all on function public.control_client_note(uuid, text, text, text, smallint) from public, anon, authenticated;

-- ── 2. An operator page's report ─────────────────────────────────────────────────────────────
create or replace function public.control_client_seen(p_slug text, p_client text, p_info jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show     uuid;
  v_info     jsonb := case when jsonb_typeof(p_info) = 'object' then p_info else '{}'::jsonb end;
  v_client   text := case when coalesce(p_client, '') ~ '^[a-z0-9]{8,32}$' then p_client else 'unnamed' end;
  v_role     text := case when v_info->>'role' in ('production', 'multiview') then v_info->>'role' else 'page' end;
  v_build    text := case when coalesce(v_info->>'build', '') ~ '^[0-9A-Za-z._-]{1,40}$' then v_info->>'build' else 'unknown' end;
  v_protocol smallint := case when coalesce(v_info->>'protocol', '') ~ '^[0-9]{1,4}$' then (v_info->>'protocol')::smallint end;
  v_bridges  jsonb := case when jsonb_typeof(v_info->'bridges') = 'array' then v_info->'bridges' else '[]'::jsonb end;
  v_version  text;
begin
  select s.id into v_show from public.control_shows s where s.slug = p_slug;
  if v_show is null then return null; end if;
  perform public.control_client_note(v_show, v_role, v_client, v_build, v_protocol);
  -- A page reaches a handful of Bridges: a list no page would send is not read, only noted.
  if jsonb_array_length(v_bridges) > 32 then v_bridges := '["unknown"]'::jsonb; end if;
  for v_version in
    -- At most 4 versions; the ones past them share one row, as unknown.
    select distinct case when d.n <= 4 then d.version else 'unknown' end
      from (select c.version, row_number() over (order by c.version) as n
              from (select distinct case when coalesce(b.v, '') ~ '^[0-9A-Za-z.+_-]{1,32}$' then b.v else 'unknown' end as version
                      from jsonb_array_elements_text(v_bridges) b(v)) c) d
  loop
    perform public.control_client_note(v_show, 'bridge', v_client, v_version, null);
  end loop;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.control_client_seen(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.control_client_seen(text, text, jsonb) to anon, authenticated;

-- ── 3. The old heartbeat, noted ──────────────────────────────────────────────────────────────
create or replace function public.control_output_seen(p_output_slug text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
begin
  update public.control_shows s set output_seen_at = now()
   where s.output_slug = p_output_slug and p_output_slug is not null
  returning s.id into v_show;
  if v_show is null then return; end if;
  begin
    perform public.control_client_note(v_show, 'output', 'legacy', 'unknown', null);
  exception when others then
    null; -- the heartbeat above is what the operator reads; a note is never worth it
  end;
end $$;

-- ── 4. Everything running, and the prune ─────────────────────────────────────────────────────
create or replace function public.control_running_clients(p_within interval)
returns table (show_id uuid, role text, client_id text, build text, protocol smallint, first_seen_at timestamptz, last_seen_at timestamptz)
language sql security definer set search_path = '' stable as $$
  select c.show_id, c.role, c.client_id, c.build, c.protocol, c.first_seen_at, c.last_seen_at
    from public.control_clients c
   where c.last_seen_at > now() - p_within
  union all
  -- A connection's row carries the build it last ran.
  select o.show_id, 'output', o.session_id::text, coalesce(o.client_build, 'unknown'), null::smallint,
         min(o.started_at), max(o.last_seen_at)
    from public.control_output_sessions o
   where o.last_seen_at > now() - p_within
   group by o.show_id, o.session_id, coalesce(o.client_build, 'unknown')
  union all
  -- 0140 writes no row while a production has had 100 new connections in the last day, and an output
  -- it turned away asks again at every beat. So from the 100th until the first of them is a day
  -- old, an output nobody recorded may have been running.
  select d.show_id, 'output', 'over-cap', 'unknown', null::smallint, min(d.started_at), max(least(d.first_at + interval '1 day', now()))
    from (select o.show_id, o.started_at,
                 lag(o.started_at, 99) over (partition by o.show_id order by o.started_at) as first_at
            from public.control_output_sessions o) d
   where d.first_at + interval '1 day' > greatest(d.started_at, now() - p_within)
   group by d.show_id
  union all
  -- A module from 0128 on reports its version every 15 s. A key used since its last report, with
  -- the next one overdue, may be held by an older module, whatever version it once reported. A
  -- module closed right after a press reads the same until it reports again: that can only hold a
  -- cleanup, where the other guess could let one through.
  select k.show_id, 'panel', k.id::text,
         case when k.last_used_at > k.last_seen_at and k.last_seen_at < now() - interval '1 minute' then 'unknown'
              else coalesce(k.module_version, 'unknown') end,
         null::smallint, k.created_at, greatest(k.last_seen_at, k.last_used_at)
    from public.panel_keys k
   where greatest(k.last_seen_at, k.last_used_at) > now() - p_within
$$;
revoke all on function public.control_running_clients(interval) from public, anon, authenticated;
grant execute on function public.control_running_clients(interval) to service_role;

create or replace function public.control_clients_prune()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_rows integer;
begin
  delete from public.control_clients c where c.last_seen_at < now() - interval '30 days';
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;
revoke all on function public.control_clients_prune() from public, anon, authenticated;
grant execute on function public.control_clients_prune() to service_role;

select cron.schedule('noacg-prune-control-clients', '58 3 * * *', $$select public.control_clients_prune()$$);

-- ── 5. Prove it, or refuse to apply ──────────────────────────────────────────────────────────
-- Privileges, then CALLED (supabase/AGENTS.md) on a throwaway production in a block that is always
-- rolled back, so nothing it writes stays.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_past  uuid := gen_random_uuid();
  v_slug  text := 'selfcheck-0170-' || replace(gen_random_uuid()::text, '-', '');
  v_got   text;
begin
  if exists (select 1 from unnest(array['anon', 'authenticated']) r(role),
                    unnest(array['public.control_client_note(uuid,text,text,text,smallint)',
                                 'public.control_running_clients(interval)', 'public.control_clients_prune()']) f(fn)
              where has_function_privilege(r.role, f.fn, 'execute')) then
    raise exception '0170 self-check failed: a client role can call an internal function';
  end if;
  if exists (select 1 from unnest(array['anon', 'authenticated']) r(role),
                    unnest(array['public.control_client_seen(text,text,jsonb)', 'public.control_output_seen(text)']) f(fn)
              where not has_function_privilege(r.role, f.fn, 'execute')) then
    raise exception '0170 self-check failed: a client role cannot report';
  end if;
  if exists (select 1 from information_schema.role_table_grants g
              where g.table_schema = 'public' and g.table_name = 'control_clients'
                and g.grantee in ('anon', 'authenticated', 'PUBLIC'))
     or not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'public.control_clients'::regclass)
     or exists (select 1 from pg_catalog.pg_policies p where p.schemaname = 'public' and p.tablename = 'control_clients') then
    raise exception '0170 self-check failed: control_clients is open to clients';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0170 self-check skipped the calls: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, slug, output_slug)
    values (v_show, v_owner, '0170 self-check', v_slug, v_slug || '-out');

    if public.control_client_seen(v_slug || '-gone', 'aaaaaaaa1111', '{}') is not null then
      raise exception '0170 self-check failed: an unknown slug was answered';
    end if;

    -- One page on two builds (the second report is a duplicated tab's), with two Bridges heard.
    perform public.control_client_seen(v_slug, 'aaaaaaaa1111', '{"role":"production","build":"abc1234","protocol":1,"bridges":["0.14.0","0.15.0","0.15.0"]}');
    perform public.control_client_seen(v_slug, 'aaaaaaaa1111', '{"role":"production","build":"def5678","protocol":2}');
    -- Repeats take no slot, and versions past the fourth are kept as unknown.
    perform public.control_client_seen(v_slug, 'cccccccc3333', '{"role":"multiview","build":"abc1234","bridges":["1","1","1","1","1","2","3","4","5"]}');
    -- Nonsense is kept as unknown, never refused.
    if public.control_client_seen(v_slug, '<b>', '{"role":7,"build":{"x":1},"protocol":"x"}') is distinct from '{"ok": true}'::jsonb
       or public.control_client_seen(v_slug, null, null) is distinct from '{"ok": true}'::jsonb then
      raise exception '0170 self-check failed: a malformed report was refused';
    end if;
    -- A page from before 0140.
    perform public.control_output_seen(v_slug || '-out');
    if (select s.output_seen_at from public.control_shows s where s.id = v_show) is distinct from now() then
      raise exception '0170 self-check failed: control_output_seen did not stamp';
    end if;
    -- An output page and a panel, from where they are already kept.
    perform public.control_output_checkin(v_slug || '-out', gen_random_uuid(), '{"program":"obs","build":"0dd0dd0"}');
    insert into public.panel_keys (show_id, label, key_hash, last_used_at, last_seen_at, module_version) values
      (v_show, 'new', extensions.digest(v_slug || 'a', 'sha256'), now(), now(), '0.4.1'),
      (v_show, 'back on an old module', extensions.digest(v_slug || 'b', 'sha256'), now() - interval '1 hour' + interval '5 seconds', now() - interval '1 hour', '0.4.1'),
      (v_show, 'never used', extensions.digest(v_slug || 'c', 'sha256'), null, null, null);
    select string_agg(concat_ws(' ', r.role, r.build, r.protocol), ', ' order by r.role, r.build, r.client_id) into v_got
      from public.control_running_clients(interval '14 days') r where r.show_id = v_show;
    if v_got is distinct from 'bridge 0.14.0, bridge 0.15.0, bridge 1, bridge 2, bridge 3, bridge 4, bridge unknown, '
                              'multiview abc1234, output 0dd0dd0, output unknown, page unknown, panel 0.4.1, panel unknown, production abc1234 1, production def5678 2' then
      raise exception '0170 self-check failed: running reads %', v_got;
    end if;

    -- A list of Bridges too long to read is noted as unknown.
    perform public.control_client_seen(v_slug, 'dddddddd4444',
      jsonb_build_object('bridges', (select jsonb_agg('0.15.0'::text) from generate_series(1, 32)) || '["0.14.0"]'));
    if (select string_agg(c.build, ', ') from public.control_clients c
         where c.show_id = v_show and c.role = 'bridge' and c.client_id = 'dddddddd4444') is distinct from 'unknown' then
      raise exception '0170 self-check failed: a list of Bridges too long to read left no trace';
    end if;

    -- Past the daily cap a new client is still on record, as unknown.
    insert into public.control_clients (show_id, role, client_id, build)
    select v_show, 'page', 'filler' || n, 'abc1234' from generate_series(1, 100) n;
    perform public.control_client_seen(v_slug, 'bbbbbbbb2222', '{"role":"multiview","build":"abc1234"}');
    if not exists (select 1 from public.control_clients c where c.show_id = v_show and c.role = 'multiview'
                      and c.client_id = 'over-cap' and c.build = 'unknown') then
      raise exception '0170 self-check failed: a report past the cap left no trace';
    end if;
    insert into public.control_clients (show_id, role, client_id, build, last_seen_at)
    values (v_show, 'production', 'over-cap', 'unknown', now() - interval '40 seconds');
    perform public.control_client_seen(v_slug, 'bbbbbbbb2222', '{"role":"production"}');
    if (select c.last_seen_at from public.control_clients c where c.show_id = v_show and c.role = 'production'
           and c.client_id = 'over-cap') = now() then
      raise exception '0170 self-check failed: past the cap every report is a write';
    end if;

    -- So is an output past 0140's own cap, though the recorded ones were closed an hour ago: asked
    -- for the last ten minutes, it is all there is of them. A production whose hundred opened three
    -- days ago reads so for the day after that, and no longer.
    insert into public.control_output_sessions (session_id, show_id, client_build, started_at, last_seen_at)
    select gen_random_uuid(), d.show_id, 'abc1234', now() - d.ago, now() - d.ago + interval '1 minute'
      from generate_series(1, 100) n, (values (v_show, interval '1 hour'), (v_past, interval '3 days')) d(show_id, ago);
    select string_agg(r.build || ' ' || (r.last_seen_at = now()), ', ') into v_got
      from public.control_running_clients(interval '10 minutes') r
     where r.show_id = v_show and r.role = 'output' and r.client_id = 'over-cap';
    if v_got is distinct from 'unknown true' then
      raise exception '0170 self-check failed: an output past the cap reads %', v_got;
    end if;
    if exists (select 1 from public.control_running_clients(interval '1 day') r where r.show_id = v_past)
       or not exists (select 1 from public.control_running_clients(interval '3 days') r
                       where r.show_id = v_past and r.role = 'output' and r.client_id = 'over-cap') then
      raise exception '0170 self-check failed: the output cap is not read over its own day';
    end if;

    -- The prune takes a row last seen 31 days ago and no other.
    insert into public.control_clients (show_id, role, client_id, build, last_seen_at)
    values (v_show, 'page', 'pruned', 'abc1234', now() - interval '31 days');
    perform public.control_clients_prune();
    if exists (select 1 from public.control_clients c where c.show_id = v_show and c.client_id = 'pruned')
       or not exists (select 1 from public.control_clients c where c.show_id = v_show and c.client_id = 'filler1') then
      raise exception '0170 self-check failed: the prune took the wrong rows';
    end if;
    raise exception '0170 self-check passed';
  exception when others then
    if sqlerrm <> '0170 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert carries this whole file (supabase/AGENTS.md).
set statement_timeout = '1000ms';
