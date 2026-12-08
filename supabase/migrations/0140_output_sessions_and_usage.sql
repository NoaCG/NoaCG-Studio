-- live-path add: a new table control_output_sessions and a new function control_output_checkin(text, uuid, jsonb), granted to anon and authenticated as control_output_seen is; a new table usage_daily and its nightly counts
--
-- WHO IS REALLY CONNECTED, AND USAGE HISTORY THAT OUTLIVES THE LOG.
--
-- WHY.
-- - control_shows.output_seen_at is one timestamp per production. Two open outputs hide each other,
--   nothing says how long an output stayed connected, and nothing says which program runs it: an
--   output parked in OBS for days with a graphic on looks the same as a show on air.
-- - control_events is pruned after 14 days (noacg-prune-control-events, 03:11 UTC), so nothing says
--   how much a production was used a month ago, and productions cannot be ranked or compared.
--
-- OUTPUT SESSIONS.
--   control_output_sessions      one row per connection of an output page. The page makes its own
--                                session id; a page silent for more than 10 minutes and then back
--                                starts a new row under the same id, so a row is one unbroken
--                                connection and a machine that slept does not count as connected.
--     session_id, show_id, started_at, last_seen_at
--     program                    obs, vmix, casparcg, browser or unknown, as the page read its host
--     program_version, client_build
--     obs_streaming, obs_recording, source_active   what OBS answered, null when it did not
--     page_visible               whether the page counted as visible to its host
--
--   control_output_checkin(p_output_slug, p_session, p_info) -> jsonb
--     The once-a-minute check-in, grown: it stamps control_shows.output_seen_at exactly as
--     control_output_seen does, and writes this page's session row: the row it was seen on in the
--     last 10 minutes, or else a new one. An unknown slug answers null
--     and writes nothing; anything else answers {"ok": true}. p_info is an object and every key
--     is optional (program, version, build, streaming, recording, active, visible): a value of the
--     wrong shape is stored as unknown or null, never refused, so a check-in cannot fail on what a
--     host said. A production takes at most 100 new rows a day; past that the stamp is still
--     written and the session is not. It answers jsonb so a later version can tell a page
--     something (how often to check in) without a new name.
--
--   control_output_seen stays exactly as it is: open outputs run page code that calls it, and the
--   page falls back to it on a server without this file.
--
--   control_output_sessions_prune() deletes sessions not seen for 30 days, nightly at 03:53 UTC.
--
-- USAGE HISTORY. public.usage_daily holds, per UTC day and production, what its log said that day:
--
--   takes, outs, updates   rows of t = play, stop, update
--   actions                rows of t = event or snap (a graphic's own buttons)
--   output_reports         rows of t = live (an output saying what it ran)
--   confirmed_takes        takes an output report answered within 30 s: a report of the same graphic
--                          that has run the take, read as ranFor() in src/control/runReport.ts reads
--                          it (the cursor state.run.p, or the position before the graphic's hold in
--                          state.run.h starts); a report from an output without a cursor counts as it is
--   confirm_ms_median      the median time from such a take to its report, in ms
--   senders                distinct sending pages (snd.i) among those commands
--   connected_minutes      minutes outputs were connected, by program, from the sessions above
--   owner_id, team_id, title   as the production had them when the day was counted
--
--   No foreign key on either table. A usage row stays when its production or its owner is deleted:
--   that is the point. A foreign key from the sessions would lock control_shows to create; a
--   deleted production's session rows leave with the 30-day prune. A production deleted before a
--   night's count loses that last day: its log is deleted with it, and its owner and title are gone.
--
--   usage_daily_rollup(day) counts one day's log and usage_daily_connected(day) its connected
--   minutes. They run each night at 02:40 and 02:45 UTC for the three days before, ahead of the
--   prune, so a night the job missed is counted the next night. A day's counts and its minutes are
--   only ever written over by a total at least as large, so a run after a prune took part of a day
--   cannot shrink it. This file also counts every day the log still holds, the oldest of which the
--   prune has already cut short.
--
-- ONE FILE, AND A LIVE-PATH ONE. The usage count reads control_events and control_shows, so on a
-- project where earlier live-path files are held it would wait behind them as an ordinary file and
-- raise the alarm kept for an app that needs its migration. Nothing needs this one: the output page
-- falls back to control_output_seen and nothing reads usage_daily yet. So it waits for the quiet
-- window with the sessions it counts.
--
-- Nothing here locks a table a client uses: new tables, new functions, their grants, reads of the
-- log, and a self-check on a throwaway production in a block that is always rolled back (0136's
-- shape). Revert: unschedule the three jobs, drop the four functions, drop the two tables.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The sessions ──────────────────────────────────────────────────────────────────────────
create table if not exists public.control_output_sessions (
  session_id      uuid        not null,
  show_id         uuid        not null,
  started_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  program         text        not null default 'unknown',
  program_version text,
  obs_streaming   boolean,
  obs_recording   boolean,
  source_active   boolean,
  page_visible    boolean,
  client_build    text,
  primary key (session_id, started_at)
);
create index if not exists control_output_sessions_show_idx on public.control_output_sessions (show_id);

comment on table public.control_output_sessions is
  'One row per unbroken connection of an output page: when it was first and last seen, the program '
  'rendering it and what OBS said. A page silent for over 10 minutes starts a new row under the '
  'same session_id. Written by control_output_checkin. Deleted 30 days after last seen by '
  'noacg-prune-output-sessions.';

-- Deny-all to clients: only the check-in writes it, and the service role reads it. Row level
-- security with no policy here; the revoke and the grant are the tail (section 10).
alter table public.control_output_sessions enable row level security;

-- ── 2. The check-in ──────────────────────────────────────────────────────────────────────────
create or replace function public.control_output_checkin(p_output_slug text, p_session uuid, p_info jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show      uuid;
  v_info      jsonb := case when jsonb_typeof(p_info) = 'object' then p_info else '{}'::jsonb end;
  v_program   text := case when v_info->>'program' in ('obs', 'vmix', 'casparcg', 'browser') then v_info->>'program' else 'unknown' end;
  v_version   text := case when coalesce(v_info->>'version', '') ~ '^[0-9A-Za-z .+_-]{1,32}$' then v_info->>'version' end;
  v_build     text := case when coalesce(v_info->>'build', '') ~ '^[0-9A-Za-z._-]{1,40}$' then v_info->>'build' end;
  v_streaming boolean := case when jsonb_typeof(v_info->'streaming') = 'boolean' then (v_info->>'streaming')::boolean end;
  v_recording boolean := case when jsonb_typeof(v_info->'recording') = 'boolean' then (v_info->>'recording')::boolean end;
  v_active    boolean := case when jsonb_typeof(v_info->'active') = 'boolean' then (v_info->>'active')::boolean end;
  v_visible   boolean := case when jsonb_typeof(v_info->'visible') = 'boolean' then (v_info->>'visible')::boolean end;
begin
  -- The stamp, as control_output_seen writes it.
  update public.control_shows s set output_seen_at = now()
   where s.output_slug = p_output_slug and p_output_slug is not null
  returning s.id into v_show;
  if v_show is null then return null; end if;
  if p_session is null then return jsonb_build_object('ok', true); end if;

  update public.control_output_sessions o
     set last_seen_at = now(), program = v_program, program_version = v_version, client_build = v_build,
         obs_streaming = v_streaming, obs_recording = v_recording, source_active = v_active, page_visible = v_visible
   where o.session_id = p_session and o.show_id = v_show
     -- Only a row still being seen: a page back from a silence starts a new one, so the silence
     -- (a machine asleep, a restored tab) is never counted as connected.
     and o.last_seen_at > now() - interval '10 minutes';
  if not found then
    -- A new connection. Bounded per production, so a held output slug cannot fill the table.
    if (select count(*) from public.control_output_sessions o
         where o.show_id = v_show and o.started_at > now() - interval '1 day') < 100 then
      insert into public.control_output_sessions
        (session_id, show_id, program, program_version, client_build, obs_streaming, obs_recording, source_active, page_visible)
      values (p_session, v_show, v_program, v_version, v_build, v_streaming, v_recording, v_active, v_visible)
      on conflict do nothing;
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.control_output_checkin(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.control_output_checkin(text, uuid, jsonb) to anon, authenticated;

-- ── 3. Old sessions leave ────────────────────────────────────────────────────────────────────
create or replace function public.control_output_sessions_prune()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_rows integer;
begin
  delete from public.control_output_sessions o where o.last_seen_at < now() - interval '30 days';
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;
revoke all on function public.control_output_sessions_prune() from public, anon, authenticated;
grant execute on function public.control_output_sessions_prune() to service_role;

-- ── 4. The usage table ───────────────────────────────────────────────────────────────────────
create table if not exists public.usage_daily (
  day               date        not null,
  show_id           uuid        not null,
  owner_id          uuid,
  team_id           uuid,
  title             text,
  takes             integer     not null default 0,
  outs              integer     not null default 0,
  updates           integer     not null default 0,
  actions           integer     not null default 0,
  output_reports    integer     not null default 0,
  confirmed_takes   integer     not null default 0,
  confirm_ms_median integer,
  senders           integer     not null default 0,
  connected_minutes jsonb       not null default '{}'::jsonb,
  updated_at        timestamptz not null default now(),
  primary key (day, show_id)
);
create index if not exists usage_daily_owner_idx on public.usage_daily (owner_id, day);

comment on table public.usage_daily is
  'Per UTC day and production: commands, output reports, confirmed takes and connected minutes. '
  'Written nightly by noacg-usage-daily before control_events is pruned. Kept; never pruned.';

-- Deny-all to clients: read by the service role and the owner''s own SQL only.
alter table public.usage_daily enable row level security;
revoke all on table public.usage_daily from public, anon, authenticated;
grant select, insert, update, delete on table public.usage_daily to service_role;

-- ── 5. One day's log, counted ────────────────────────────────────────────────────────────────
create or replace function public.usage_daily_rollup(p_day date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_from timestamptz := p_day::timestamp at time zone 'UTC';
  v_to   timestamptz := (p_day + 1)::timestamp at time zone 'UTC';
  v_rows integer;
begin
  if p_day is null then return 0; end if;
  with ev as (
    select e.id, e.show_id, e.graphic, e.msg->>'t' as t, e.seq, e.created_at, e.msg #>> '{snd,i}' as sender
      from public.control_events e
     where e.created_at >= v_from and e.created_at < v_to
       and e.msg->>'t' in ('play', 'stop', 'update', 'event', 'snap', 'live')
  ),
  confirm as (
    select p.show_id,
      (select extract(epoch from (l.created_at - p.created_at)) * 1000
         from public.control_events l
        where l.show_id = p.show_id and l.graphic = p.graphic and l.id > p.id
          and l.created_at <= p.created_at + interval '30 seconds'
          and l.msg->>'t' = 'live'
          -- ranFor() of src/control/runReport.ts: a graphic the output holds has run up to the
          -- position before its hold starts, any other graphic up to the cursor. A CASE, so the
          -- casts run only on a report that carries a cursor.
          and case
                when p.seq is null then true
                when coalesce(l.msg #>> '{state,run,p}', '') !~ '^[0-9]{1,18}$' then true
                else coalesce(
                       case when jsonb_typeof(l.msg #> array['state', 'run', 'h', p.graphic, '0']) = 'number'
                            then (l.msg #>> array['state', 'run', 'h', p.graphic, '0'])::numeric - 1 end,
                       (l.msg #>> '{state,run,p}')::numeric) >= p.seq
              end
        order by l.id
        limit 1) as ms
      from ev p
     where p.t = 'play'
  ),
  confirmed as (
    select c.show_id, count(c.ms)::integer as n,
           round(percentile_cont(0.5) within group (order by c.ms))::integer as median_ms
      from confirm c
     group by c.show_id
  ),
  counted as (
    select ev.show_id,
      (count(*) filter (where ev.t = 'play'))::integer            as takes,
      (count(*) filter (where ev.t = 'stop'))::integer            as outs,
      (count(*) filter (where ev.t = 'update'))::integer          as updates,
      (count(*) filter (where ev.t in ('event', 'snap')))::integer as actions,
      (count(*) filter (where ev.t = 'live'))::integer            as output_reports,
      (count(distinct ev.sender))::integer                        as senders
      from ev
     group by ev.show_id
  )
  insert into public.usage_daily as u
    (day, show_id, owner_id, team_id, title, takes, outs, updates, actions, output_reports,
     confirmed_takes, confirm_ms_median, senders, updated_at)
  select p_day, c.show_id, s.owner_id, s.team_id, left(s.title, 200),
         c.takes, c.outs, c.updates, c.actions, c.output_reports,
         coalesce(f.n, 0), f.median_ms, c.senders, now()
    from counted c
    join public.control_shows s on s.id = c.show_id
    left join confirmed f on f.show_id = c.show_id
  on conflict (day, show_id) do update
     set owner_id = excluded.owner_id, team_id = excluded.team_id, title = excluded.title,
         takes = excluded.takes, outs = excluded.outs, updates = excluded.updates,
         actions = excluded.actions, output_reports = excluded.output_reports,
         confirmed_takes = excluded.confirmed_takes, confirm_ms_median = excluded.confirm_ms_median,
         senders = excluded.senders, updated_at = now()
   -- Never a smaller count over a larger one: the prune may have taken part of the day since.
   where excluded.takes + excluded.outs + excluded.updates + excluded.actions + excluded.output_reports
      >= u.takes + u.outs + u.updates + u.actions + u.output_reports;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

revoke all on function public.usage_daily_rollup(date) from public, anon, authenticated;
grant execute on function public.usage_daily_rollup(date) to service_role;

-- ── 6. Connected minutes, per day and program ────────────────────────────────────────────────
-- A session counts for the part of [started_at, last_seen_at] inside the UTC day. A production
-- with no command that day gets a row of zero counts and its minutes.
create or replace function public.usage_daily_connected(p_day date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_from timestamptz := p_day::timestamp at time zone 'UTC';
  v_to   timestamptz := (p_day + 1)::timestamp at time zone 'UTC';
  v_rows integer;
begin
  if p_day is null then return 0; end if;
  with spans as (
    select o.show_id, o.program,
           sum(extract(epoch from (least(o.last_seen_at, v_to) - greatest(o.started_at, v_from)))) / 60.0 as minutes
      from public.control_output_sessions o
     where o.started_at < v_to and o.last_seen_at > v_from
     group by o.show_id, o.program
  ),
  per_show as (
    select sp.show_id, jsonb_object_agg(sp.program, round(sp.minutes)::integer) as minutes
      from spans sp
     group by sp.show_id
  )
  insert into public.usage_daily as u (day, show_id, owner_id, team_id, title, connected_minutes, updated_at)
  select p_day, ps.show_id, s.owner_id, s.team_id, left(s.title, 200), ps.minutes, now()
    from per_show ps
    join public.control_shows s on s.id = ps.show_id
  on conflict (day, show_id) do update set connected_minutes = excluded.connected_minutes, updated_at = now()
   -- Never fewer minutes over more: the 30-day prune may have taken some of the day's sessions.
   where (select coalesce(sum(n.value::integer), 0) from jsonb_each_text(excluded.connected_minutes) n)
      >= (select coalesce(sum(o.value::integer), 0) from jsonb_each_text(u.connected_minutes) o);
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;
revoke all on function public.usage_daily_connected(date) from public, anon, authenticated;
grant execute on function public.usage_daily_connected(date) to service_role;

-- ── 7. Prove the sessions, or refuse to apply ────────────────────────────────────────────────
-- Privileges, then CALLED (supabase/AGENTS.md) on a throwaway production in a block that is
-- always rolled back, so nothing it writes stays.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text := 'selfcheck-0140-' || replace(gen_random_uuid()::text, '-', '');
  v_a     uuid := gen_random_uuid();
  v_b     uuid := gen_random_uuid();
  v_c     uuid := gen_random_uuid();
  v_d     uuid := gen_random_uuid();
  v_e     uuid := gen_random_uuid();
  v_yday  date := (now() at time zone 'UTC')::date - 1;
  v_row   public.control_output_sessions;
  v_seen  timestamptz;
  v_usage jsonb;
begin
  if exists (select 1 from information_schema.routine_privileges
              where routine_schema = 'public' and grantee = 'PUBLIC'
                and routine_name in ('control_output_checkin', 'control_output_sessions_prune',
                                     'usage_daily_rollup', 'usage_daily_connected')) then
    raise exception '0140 self-check failed: PUBLIC can call a function of this file';
  end if;
  if not has_function_privilege('anon', 'public.control_output_checkin(text,uuid,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_output_checkin(text,uuid,jsonb)', 'execute') then
    raise exception '0140 self-check failed: anon or authenticated cannot call control_output_checkin';
  end if;
  if exists (select 1 from unnest(array['anon', 'authenticated']) r(role),
                    unnest(array['public.control_output_sessions_prune()', 'public.usage_daily_rollup(date)',
                                 'public.usage_daily_connected(date)']) f(fn)
              where has_function_privilege(r.role, f.fn, 'execute')) then
    raise exception '0140 self-check failed: a client role can call the prune or a usage count';
  end if;
  -- Absence, not only presence (supabase/AGENTS.md): no client role holds anything on usage_daily.
  if exists (select 1 from information_schema.role_table_grants g
              where g.table_schema = 'public' and g.table_name = 'usage_daily'
                and g.grantee in ('anon', 'authenticated', 'PUBLIC')) then
    raise exception '0140 self-check failed: usage_daily is reachable by a client role';
  end if;
  if not has_function_privilege('anon', 'public.control_output_seen(text)', 'execute') then
    raise exception '0140 self-check failed: control_output_seen is no longer callable';
  end if;

  -- Closed to clients by row level security with no policy. (The sessions table's revoke is the
  -- tail, where no check may run, so this is the absence that can be asserted for it.)
  if exists (select 1 from pg_catalog.pg_class c
              where c.oid in ('public.control_output_sessions'::regclass, 'public.usage_daily'::regclass)
                and not c.relrowsecurity)
     or exists (select 1 from pg_catalog.pg_policies p
                 where p.schemaname = 'public' and p.tablename in ('control_output_sessions', 'usage_daily')) then
    raise exception '0140 self-check failed: a table of this file is open to clients (row level security off, or a policy)';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0140 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, output_slug) values (v_show, v_owner, '0140 self-check', v_slug);

    -- An unknown slug: null, and nothing written.
    if public.control_output_checkin(v_slug || '-gone', v_a, '{}'::jsonb) is not null
       or exists (select 1 from public.control_output_sessions o where o.session_id = v_a) then
      raise exception '0140 self-check failed: an unknown slug was answered or written';
    end if;

    -- A first check-in from OBS: the stamp and a session row.
    if public.control_output_checkin(v_slug, v_a,
         '{"program":"obs","version":"31.1.3","build":"abc1234","streaming":true,"recording":false,"active":true,"visible":true}'::jsonb)
       is distinct from '{"ok": true}'::jsonb then
      raise exception '0140 self-check failed: the first check-in was not answered ok';
    end if;
    select s.output_seen_at into v_seen from public.control_shows s where s.id = v_show;
    select o.* into v_row from public.control_output_sessions o where o.session_id = v_a;
    if v_seen is null or v_row.show_id is distinct from v_show or v_row.program <> 'obs'
       or v_row.program_version <> '31.1.3' or v_row.client_build <> 'abc1234'
       or v_row.obs_streaming is not true or v_row.obs_recording is not false
       or v_row.source_active is not true or v_row.page_visible is not true then
      raise exception '0140 self-check failed: the first check-in stored %', to_jsonb(v_row);
    end if;

    -- The same session again, the stream stopped: one row still, the flag flipped.
    perform public.control_output_checkin(v_slug, v_a, '{"program":"obs","version":"31.1.3","streaming":false}'::jsonb);
    select o.* into v_row from public.control_output_sessions o where o.session_id = v_a;
    if (select count(*) from public.control_output_sessions o where o.show_id = v_show) <> 1
       or v_row.obs_streaming is not false or v_row.obs_recording is not null then
      raise exception '0140 self-check failed: the second check-in stored %', to_jsonb(v_row);
    end if;

    -- A second page, in a browser tab, sending nonsense: its own row, stored as unknown and null.
    perform public.control_output_checkin(v_slug, v_b, '{"program":"netscape","version":{"x":1},"streaming":"yes","visible":false}'::jsonb);
    select o.* into v_row from public.control_output_sessions o where o.session_id = v_b;
    if (select count(*) from public.control_output_sessions o where o.show_id = v_show) <> 2
       or v_row.program <> 'unknown' or v_row.program_version is not null
       or v_row.obs_streaming is not null or v_row.page_visible is not false then
      raise exception '0140 self-check failed: a malformed check-in stored %', to_jsonb(v_row);
    end if;

    -- No session id and no info: the stamp only, as an old page's call.
    if public.control_output_checkin(v_slug, null, null) is distinct from '{"ok": true}'::jsonb
       or (select count(*) from public.control_output_sessions o where o.show_id = v_show) <> 2 then
      raise exception '0140 self-check failed: a check-in without a session wrote one';
    end if;

    -- The old heartbeat still stamps.
    update public.control_shows s set output_seen_at = null where s.id = v_show;
    perform public.control_output_seen(v_slug);
    if (select s.output_seen_at from public.control_shows s where s.id = v_show) is null then
      raise exception '0140 self-check failed: control_output_seen did not stamp';
    end if;

    -- Connected minutes: a session connected 90 minutes yesterday, by OBS. Its row is this file's
    -- own plain insert, as is the next one: a self-check changes only rows it inserted itself.
    insert into public.control_output_sessions (session_id, show_id, program, started_at, last_seen_at)
    values (v_c, v_show, 'obs',
            v_yday::timestamp at time zone 'UTC' + interval '10 hours',
            v_yday::timestamp at time zone 'UTC' + interval '11 hours 30 minutes');
    perform public.usage_daily_connected(v_yday);
    select u.connected_minutes into v_usage from public.usage_daily u
     where u.show_id = v_show and u.day = v_yday;
    if v_usage is distinct from '{"obs": 90}'::jsonb then
      raise exception '0140 self-check failed: connected minutes read %', v_usage;
    end if;

    -- The prune takes a session last seen 31 days ago and leaves the others.
    insert into public.control_output_sessions (session_id, show_id, program, started_at, last_seen_at)
    values (v_d, v_show, 'browser', now() - interval '32 days', now() - interval '31 days');
    perform public.control_output_sessions_prune();
    if exists (select 1 from public.control_output_sessions o where o.session_id = v_d)
       or (select count(*) from public.control_output_sessions o where o.show_id = v_show) <> 3 then
      raise exception '0140 self-check failed: the prune took the wrong sessions';
    end if;

    -- A smaller count of minutes never replaces a larger one: with that session gone, yesterday stays.
    delete from public.control_output_sessions o where o.session_id = v_c;
    insert into public.control_output_sessions (session_id, show_id, program, started_at, last_seen_at)
    values (v_c, v_show, 'obs',
            v_yday::timestamp at time zone 'UTC' + interval '10 hours',
            v_yday::timestamp at time zone 'UTC' + interval '10 hours 20 minutes');
    perform public.usage_daily_connected(v_yday);
    if (select u.connected_minutes from public.usage_daily u
         where u.show_id = v_show and u.day = v_yday) is distinct from '{"obs": 90}'::jsonb then
      raise exception '0140 self-check failed: fewer connected minutes replaced more';
    end if;

    -- A page back after an hour of silence: a new row under the same session id, the old one as it was.
    insert into public.control_output_sessions (session_id, show_id, program, started_at, last_seen_at)
    values (v_e, v_show, 'obs', now() - interval '2 hours', now() - interval '1 hour');
    perform public.control_output_checkin(v_slug, v_e, '{"program":"obs"}'::jsonb);
    if (select count(*) from public.control_output_sessions o where o.session_id = v_e) <> 2
       or (select min(o.last_seen_at) from public.control_output_sessions o where o.session_id = v_e) <> now() - interval '1 hour'
       or (select max(o.started_at) from public.control_output_sessions o where o.session_id = v_e) <> now() then
      raise exception '0140 self-check failed: a page back from a silence did not start a new row';
    end if;

    -- Confirmed takes. Take 10 is answered 1 s later by a report that holds the graphic from 15:
    -- it ran, so it counts. Take 17 is not answered by a report still holding from 15, and is by
    -- the next one 2.5 s after it. Take 30 of another graphic gets a cursor of 25: never confirmed.
    -- Every row carries its seq: the numbering trigger restamps created_at on a row without one.
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Bug',  '{"t":"play"}', 10, v_yday::timestamp at time zone 'UTC' + interval '12 hours');
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Bug',  '{"t":"live","state":{"run":{"o":"o","p":15,"h":{"Bug":[15,"late"]},"e":"e"}}}', 16, v_yday::timestamp at time zone 'UTC' + interval '12 hours 1 second');
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Bug',  '{"t":"play"}', 17, v_yday::timestamp at time zone 'UTC' + interval '12 hours 2 seconds');
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Bug',  '{"t":"live","state":{"run":{"o":"o","p":17,"h":{"Bug":[15,"late"]},"e":"e"}}}', 18, v_yday::timestamp at time zone 'UTC' + interval '12 hours 3 seconds');
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Bug',  '{"t":"live","state":{"run":{"o":"o","p":17,"h":{},"e":"e"}}}', 19, v_yday::timestamp at time zone 'UTC' + interval '12 hours 4.5 seconds');
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Card', '{"t":"play"}', 30, v_yday::timestamp at time zone 'UTC' + interval '12 hours 1 minute');
    insert into public.control_events (show_id, graphic, msg, seq, created_at) values
      (v_show, 'Card', '{"t":"live","state":{"run":{"o":"o","p":25,"h":{},"e":"e"}}}', 31, v_yday::timestamp at time zone 'UTC' + interval '12 hours 1 minute 1 second');
    perform public.usage_daily_rollup(v_yday);
    select to_jsonb(u) into v_usage from public.usage_daily u where u.show_id = v_show and u.day = v_yday;
    if (v_usage->>'takes')::integer <> 3 or (v_usage->>'output_reports')::integer <> 4
       or (v_usage->>'confirmed_takes')::integer <> 2 or (v_usage->>'confirm_ms_median')::integer <> 1750
       or v_usage->'connected_minutes' is distinct from '{"obs": 90}'::jsonb then
      raise exception '0140 self-check failed: the day counted as %', v_usage;
    end if;

    raise exception '0140 self-check passed';
  exception when others then
    if sqlerrm <> '0140 self-check passed' then raise; end if;
  end;
end $$;

-- ── 8. The days the log still holds, and the proof ───────────────────────────────────────────
-- The self-check CALLS the function (supabase/AGENTS.md): the backfill is the call, and each day's
-- takes are then counted again straight from the log. `>=` and not `=`: the prune can only take
-- rows away between the two reads.
do $$
declare
  v_first date;
  v_day   date;
  v_last  date := (now() at time zone 'UTC')::date - 1;
  v_sum   bigint;
  v_log   bigint;
begin
  select min(e.created_at at time zone 'UTC')::date into v_first from public.control_events e;
  if v_first is null then
    -- An empty log: prove the function runs, and writes nothing.
    if public.usage_daily_rollup(date '2000-01-01') <> 0 then
      raise exception '0140 self-check: a day with no log rows wrote usage';
    end if;
    return;
  end if;
  v_day := v_first;
  while v_day <= v_last loop
    perform public.usage_daily_rollup(v_day);
    v_day := v_day + 1;
  end loop;
  select coalesce(sum(u.takes), 0) into v_sum from public.usage_daily u where u.day between v_first and v_last;
  select count(*) into v_log
    from public.control_events e
    join public.control_shows s on s.id = e.show_id
   where e.msg->>'t' = 'play'
     and e.created_at >= (v_first::timestamp at time zone 'UTC')
     and e.created_at <  ((v_last + 1)::timestamp at time zone 'UTC');
  if v_sum < v_log then
    raise exception '0140 self-check: usage_daily counts % takes, the log holds %', v_sum, v_log;
  end if;
  if exists (select 1 from public.usage_daily u where u.confirmed_takes > u.takes) then
    raise exception '0140 self-check: more confirmed takes than takes';
  end if;
end $$;

-- ── 9. The nightly jobs ──────────────────────────────────────────────────────────────────────
select cron.schedule(
  'noacg-usage-daily',
  '40 2 * * *',
  $$select public.usage_daily_rollup(((now() at time zone 'UTC')::date - n)) from generate_series(1, 3) n$$
);
select cron.schedule('noacg-prune-output-sessions', '53 3 * * *', $$select public.control_output_sessions_prune()$$);
select cron.schedule(
  'noacg-usage-daily-connected',
  '45 2 * * *',
  $$select public.usage_daily_connected(((now() at time zone 'UTC')::date - n)) from generate_series(1, 3) n$$
);

-- ── 10. The tail ─────────────────────────────────────────────────────────────────────────────
-- The gate counts a revoke or a grant on a control_* table as a lock on it, this file's own new
-- one included. Two statements of 80 ms and the ledger insert's 30 ms: 190 ms at most, and no
-- client can be waiting on a table that does not exist for it yet.
set lock_timeout = '40ms';
set statement_timeout = '80ms';
revoke all on table public.control_output_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.control_output_sessions to service_role;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
