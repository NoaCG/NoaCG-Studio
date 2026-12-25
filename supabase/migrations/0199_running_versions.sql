-- WHICH VERSIONS ARE STILL OPEN, FOR ANYONE TO READ (#756; docs/work-specs/live-safe-migrations/spec.md
-- L5, the floor read).
--
-- WHY. Code an older open page still calls may go only when no such page is left. db:push proves that
-- for a migration, over its own connection (scripts/cleanup-proof.mjs). A pull request that removes a
-- file or an /api route is judged in CI, which holds no key to this database.
--
-- WHAT IS PUBLIC. One row, rewritten once a day:
--   builds    commit ids run in the last 14 days by an output or operator page, or stamped on a
--             command by the page that sent it
--   bridges   NoaCG Bridge versions reached in that time
--   panels    Companion module versions seen in that time
--   complete  whether the record behind the lists is whole: 14 days old, and with a report for every
--             production that was sent commands. False means the lists may miss something.
--   as_of     when it was written. A reader holds on a row older than it expects.
-- Which commit is the oldest needs the repository, so the reader works that out.
--
-- WHAT IS NOT. No production, user or role, and no count or time of use directly. A page says itself which build it
-- runs, so only what has the shape of a commit id or a release number is copied; any other text reads
-- 'unknown', which counts as the oldest there is. A list too long to be real is cut and marked
-- 'unknown' too, so nobody can grow the row.
--
-- WHAT CAN BE INFERRED. A page runs the build the site served when it was opened, and when each commit
-- went live is public. So a listed commit says that somebody opened a page in about that time, the
-- day it leaves the list says when one was last used, and the list's length is roughly the least
-- number of pages opened. It does not say who, or which production.
--
-- A LISTED VERSION IS A CLAIM. Anyone holding a production's slug can report any commit id. A reader
-- may hold a removal on one. It must never fetch or run one that is not a commit of main.
--
-- WHY A ROW AND NOT A FUNCTION. Reading it costs one row whoever asks and however often; the work of
-- putting it together never runs on a visitor's request.
--
-- 'complete' asks what healthProblems in scripts/cleanup-proof.mjs asks, with its 14 days and its 30
-- minutes of slack: change them together.
--
-- Not a live-path file: nothing a page, output or Bridge calls is created, altered or locked here. The
-- refresh only reads the live tables, on the server's schedule.
--
-- Revert: unschedule noacg-running-versions, drop the function, drop the table.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create table if not exists public.running_versions (
  only_row boolean     primary key default true check (only_row),
  as_of    timestamptz not null,
  builds   text[]      not null,
  bridges  text[]      not null,
  panels   text[]      not null,
  complete boolean     not null
);
comment on table public.running_versions is
  'One public row: the commit ids and release numbers of NoaCG seen running in the last 14 days, '
  'and whether that record is whole. Rewritten daily by running_versions_refresh. Names no '
  'production or user.';

alter table public.running_versions enable row level security;
revoke all on table public.running_versions from public, anon, authenticated;
grant select on table public.running_versions to anon, authenticated, service_role;
drop policy if exists "running_versions_read" on public.running_versions;
create policy "running_versions_read" on public.running_versions for select to anon, authenticated using (true);

create or replace function public.running_versions_refresh()
returns void language sql security definer set search_path = '' as $$
  with clients as materialized (
    select r.show_id, r.role, r.build, r.last_seen_at from public.control_running_clients(interval '14 days') r
  ), sends as materialized (
    select e.show_id, e.msg ? 'snd' as stamped,
           -- Checked before the grouping: a stamp is any text of any length a slug holder sends, and
           -- sorting megabytes of it would write them to the database's disk.
           case when e.msg->'snd'->>'b' ~ '^[0-9a-f]{7,40}$' then e.msg->'snd'->>'b' else 'unknown' end as build,
           max(e.created_at) as at
      from public.control_events e
     where e.created_at > now() - interval '14 days'
       and not (e.msg ? 'src') and coalesce(e.msg->>'t', '') <> 'live'
     group by 1, 2, 3
  ), seen as (
    select case when c.role in ('bridge', 'panel') then c.role else 'web' end as kind, c.build from clients c
    union all
    select 'web', s.build from sends s where s.stamped
  ), named as (
    select distinct s.kind,
           case when s.build ~ (case when s.kind = 'web' then '^[0-9a-f]{7,40}$'
                                     else '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-preview)?$' end)
                then s.build else 'unknown' end as version
      from seen s
  ), kept as (
    -- 1,000 commits is several times what two weeks of landings give.
    select distinct n.kind, case when n.place <= (case when n.kind = 'web' then 1000 else 100 end) then n.version else 'unknown' end as version
      from (select d.kind, d.version, row_number() over (partition by d.kind order by d.version) as place from named d) n
  ), silent as (
    select s.show_id
      from (select x.show_id, max(x.at) as sent, max(x.at) filter (where x.stamped) as paged from sends x group by x.show_id) s
      left join (select y.show_id, max(y.last_seen_at) as anyone,
                        max(y.last_seen_at) filter (where y.role in ('production', 'multiview', 'page')) as pages
                   from clients y group by y.show_id) c on c.show_id = s.show_id
     where s.paged > coalesce(c.pages, '-infinity') + interval '30 minutes'
        or s.sent > coalesce(c.anyone, '-infinity') + interval '30 minutes'
  ), oldest as (
    select min(c.first_seen_at) as at from public.control_clients c
  )
  insert into public.running_versions as v (only_row, as_of, builds, bridges, panels, complete)
  select true, now(),
         coalesce((select array_agg(k.version order by k.version) from kept k where k.kind = 'web'), '{}'),
         coalesce((select array_agg(k.version order by k.version) from kept k where k.kind = 'bridge'), '{}'),
         coalesce((select array_agg(k.version order by k.version) from kept k where k.kind = 'panel'), '{}'),
         not exists (select 1 from silent)
           and case when o.at is null then not exists (select 1 from clients) and not exists (select 1 from sends)
                    else o.at <= now() - interval '14 days' end
    from oldest o
  on conflict (only_row) do update
     set as_of = excluded.as_of, builds = excluded.builds, bridges = excluded.bridges,
         panels = excluded.panels, complete = excluded.complete
$$;
revoke all on function public.running_versions_refresh() from public, anon, authenticated;
grant execute on function public.running_versions_refresh() to service_role;

select cron.schedule('noacg-running-versions', '8 4 * * *', $$select public.running_versions_refresh()$$);

-- Prove it, or refuse to apply: privileges, then the calls, on a throwaway production in a block that
-- is always rolled back. It reads the real record too, so a list somebody filled past its cap passes,
-- and it gets more time than the statements above: it locks nothing a page waits for.
set statement_timeout = '60s';
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_mute  uuid := gen_random_uuid();
  v_slug  text := 'selfcheck-0199-' || replace(gen_random_uuid()::text, '-', '');
  v_row   public.running_versions;
begin
  if exists (select 1 from unnest(array['anon', 'authenticated']) r(role)
              where has_function_privilege(r.role, 'public.running_versions_refresh()', 'execute')
                 or not has_table_privilege(r.role, 'public.running_versions', 'select')
                 or has_table_privilege(r.role, 'public.running_versions', 'insert, update, delete, truncate, references, trigger')) then
    raise exception '0199 self-check failed: a client role can do more than read running_versions, or cannot read it';
  end if;
  if (select string_agg(a.attname, ' ' order by a.attnum) from pg_catalog.pg_attribute a
       where a.attrelid = 'public.running_versions'::regclass and a.attnum > 0 and not a.attisdropped)
     is distinct from 'only_row as_of builds bridges panels complete' then
    raise exception '0199 self-check failed: running_versions has a column this file did not judge';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0199 self-check skipped the calls: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, slug, output_slug)
    values (v_show, v_owner, '0199 self-check', v_slug, v_slug || '-out');
    insert into public.control_clients (show_id, role, client_id, build, first_seen_at) values
      (v_show, 'production', 'aaaaaaaa1111', '0199abc', now() - interval '20 days'),
      (v_show, 'page', 'bbbbbbbb2222', 'not.a-commit', now()),
      (v_show, 'bridge', 'aaaaaaaa1111', '9999.0.1', now()),
      (v_show, 'bridge', 'bbbbbbbb2222', '9999.0.1-of-someone', now());
    perform public.running_versions_refresh();
    select * into v_row from public.running_versions;
    if v_row.as_of is distinct from now() or not (v_row.builds @> array['0199abc', 'unknown'] or cardinality(v_row.builds) > 1000) or not (v_row.bridges @> array['9999.0.1', 'unknown'] or cardinality(v_row.bridges) > 100)
       or concat_ws(' ', v_row.builds::text, v_row.bridges::text, v_row.panels::text) ~ 'not\.a|someone|selfcheck' then
      raise exception '0199 self-check failed: the row reads %', to_jsonb(v_row);
    end if;
    -- A production that is sent commands while nothing of it reports.
    insert into public.control_shows (id, owner_id, title, slug, output_slug)
    values (v_mute, v_owner, '0199 self-check, silent', v_slug || '-mute', v_slug || '-mute-out');
    insert into public.control_events (show_id, graphic, msg) values (v_mute, 'g', '{"t":"play","snd":{"b":"0199def"}}');
    perform public.running_versions_refresh();
    select * into v_row from public.running_versions;
    if v_row.complete or not (v_row.builds @> array['0199def'] or cardinality(v_row.builds) > 1000) then
      raise exception '0199 self-check failed: with a silent production the row reads %', to_jsonb(v_row);
    end if;
    raise exception using errcode = 'P0199', message = 'rolled back';
  exception when sqlstate 'P0199' then null;
  end;
end $$;

select public.running_versions_refresh();

-- The CLI's ledger insert carries this whole file (supabase/AGENTS.md).
set statement_timeout = '1000ms';
