set lock_timeout = '2s';
set statement_timeout = '30s';

-- STORED FILES NOTHING USES ARE DELETED AFTER 30 DAYS (#4047).
--
-- WHY. A file in `user-assets` stays when the graphic that used it is deleted or its picture replaced,
-- and still counts toward the account's 50 MB and the team's 200 MB, so deleting graphics freed nothing.
--
-- public.unused_files          every file no record names, and since when each nightly check has said so
-- public.unused_files_check    one row: when the last nightly check ran, the snapshot it read, and
--                              how many files it found in use
-- public.stored_file_names()   every stored file name in any table, or only in rows written since a
--                              snapshot
-- public.unused_files_scan()   the nightly check, by pg_cron. It deletes no file
-- public.unused_files_due()    names unused for 30 days, checked again against rows written since the
--                              nightly check, and stored more than 30 days ago. The nightly server
--                              job (api/render/cleanup.ts) deletes them through the Storage API,
--                              which is the only way to remove the bytes
--
-- DOUBT COUNTS AS USE, because a deleted file cannot be brought back:
--   * every table in `public` is searched, whole rows as text, so a table added later counts without
--     a change here: library records, team productions, what a production has on air, waiting
--     packages, graphics shared for review, and deleted records until their row goes;
--   * sounds are never listed: a browser that holds a sound's stored name does not send it again;
--   * a file whose own name the search could not find is never listed either;
--   * a table that cannot be read fails the check, and a check older than 6 hours deletes nothing;
--   * no earlier check, or one more than 2 days old, starts every count again;
--   * a check that finds less than half the used files of the check before it fails, since that means
--     names are written in a way it does not read. After a real drop: delete the row of
--     unused_files_check.
-- A file name must therefore never be written to a table in a form the pattern does not match, nor to
-- one outside `public`.
--
-- WHO CALLS. The nightly jobs only: the scan as its owner, unused_files_due with the service key.
--
-- NOT LIVE PATH. New tables and functions. The scan only reads, once a night, and takes no lock that a
-- show waits for. Revert: unschedule the job, then drop the three functions and two tables.

create table public.unused_files (
  name  text primary key,
  since timestamptz not null default now()
);
create table public.unused_files_check (
  one        boolean primary key default true check (one),
  checked_at timestamptz not null,
  snapshot   xid8 not null,
  in_use     integer not null
);
alter table public.unused_files enable row level security;
alter table public.unused_files_check enable row level security;
revoke all on table public.unused_files, public.unused_files_check from public, anon, authenticated, service_role;

-- A row's xmin is compared by age, so rows older than the snapshot are passed over without reading
-- their stored text, which is where the size is.
create function public.stored_file_names(p_since xid8 default null)
returns table (file_name text) language plpgsql stable security definer set search_path = '' as $$
declare
  v_table regclass;
begin
  for v_table in
    select c.oid::regclass from pg_catalog.pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
      and c.oid <> 'public.unused_files'::regclass
  loop
    return query execute format(
      $q$select distinct rtrim(replace(m[1], '\', ''), '.') from
           (select t::text as body from %s t where $1 is null or age(t.xmin) <= age($1::xid)) r
         cross join lateral regexp_matches(r.body,
           '((?:team\\*/)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?:\\*/[A-Za-z0-9._-]+)+)', 'g') m$q$,
      v_table) using p_since;
  end loop;
end;
$$;

create function public.unused_files_scan()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_snapshot xid8 := pg_snapshot_xmin(pg_current_snapshot());
  v_last public.unused_files_check;
  v_unused text[];
  v_in_use integer;
begin
  select * into v_last from public.unused_files_check;

  with named as materialized (select distinct n.file_name from public.stored_file_names() n),
  stored as (
    select o.name, n.file_name is not null as used
    from storage.objects o left join named n on n.file_name = o.name
    where o.bucket_id = 'user-assets' and o.name !~ '/audio-[^/]*$' and o.name !~ '\.$'
      and o.name ~ '^(?:team/)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?:/[A-Za-z0-9._-]+)+$'
  )
  select coalesce(array_agg(s.name) filter (where not s.used), '{}'), count(*) filter (where s.used)
    into v_unused, v_in_use from stored s;

  if v_last.in_use >= 20 and v_in_use < v_last.in_use / 2 then
    raise exception 'only % stored files are in use, % at the last check: not trusted', v_in_use, v_last.in_use;
  end if;

  delete from public.unused_files f where f.name <> all (v_unused);
  if v_last.checked_at is null or v_last.checked_at < now() - interval '2 days' then
    update public.unused_files f set since = now() where true;
  end if;
  insert into public.unused_files (name) select unnest(v_unused) on conflict (name) do nothing;
  insert into public.unused_files_check as c (checked_at, snapshot, in_use) values (now(), v_snapshot, v_in_use)
    on conflict (one) do update set checked_at = excluded.checked_at, snapshot = excluded.snapshot, in_use = excluded.in_use;
  return cardinality(v_unused);
end;
$$;

create function public.unused_files_due(p_limit integer)
returns setof text language plpgsql security definer set search_path = '' as $$
declare
  v_snapshot xid8;
  v_due text[];
begin
  select c.snapshot into v_snapshot from public.unused_files_check c where c.checked_at > now() - interval '6 hours';
  if v_snapshot is null then
    return;
  end if;
  select array_agg(d.name) into v_due from (
    select f.name from public.unused_files f
    join storage.objects o on o.bucket_id = 'user-assets' and o.name = f.name
    where f.since <= now() - interval '30 days'
      -- A file sent again keeps its name: its count is as old as the file is now.
      and greatest(o.created_at, o.updated_at) <= now() - interval '30 days'
    order by f.since, f.name limit p_limit) d;
  if v_due is null then
    return;
  end if;
  return query select u.name from unnest(v_due) u(name)
    where u.name not in (select n.file_name from public.stored_file_names(v_snapshot) n);
end;
$$;

revoke all on function public.stored_file_names(xid8) from public, anon, authenticated, service_role;
revoke all on function public.unused_files_scan() from public, anon, authenticated, service_role;
revoke all on function public.unused_files_due(integer) from public, anon, authenticated;
grant execute on function public.unused_files_due(integer) to service_role;

-- 03:05, before the server job at 03:30.
select cron.schedule('noacg-unused-files-scan', '5 3 * * *', $$select public.unused_files_scan()$$);

-- SELF-CHECK. Shape, then behaviour, in a sub-block that always ends by raising so nothing it writes
-- stays. The whole scan reads every row, so on a large database only the short re-check runs here.
do $$
declare
  v_folder text := gen_random_uuid()::text;
begin
  if has_function_privilege('authenticated', 'public.unused_files_due(integer)', 'execute')
     or has_function_privilege('anon', 'public.unused_files_due(integer)', 'execute')
     or has_function_privilege('service_role', 'public.unused_files_scan()', 'execute')
     or has_function_privilege('service_role', 'public.stored_file_names(xid8)', 'execute')
     or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r(role),
                  unnest(array['public.unused_files', 'public.unused_files_check']) t(name)
                where has_table_privilege(r.role, t.name, 'select, insert, update, delete, truncate, references, trigger')) then
    raise exception '0181 self-check failed: the wrong role can call or read';
  end if;
  if not exists (select 1 from cron.job j where j.jobname = 'noacg-unused-files-scan' and j.active) then
    raise exception '0181 self-check failed: the nightly job is not scheduled';
  end if;

  begin
    insert into storage.objects (bucket_id, name, created_at, updated_at)
      select 'user-assets', v_folder || '/' || n, now() - interval '40 days', now() - interval '40 days'
      from unnest(array['old', 'recent', 'again', 'a b']) n;
    insert into storage.objects (bucket_id, name) values ('user-assets', v_folder || '/sent-again');
    insert into public.unused_files (name, since) values
      (v_folder || '/old', now() - interval '31 days'), (v_folder || '/recent', now() - interval '29 days'),
      (v_folder || '/again', now() - interval '31 days'), (v_folder || '/sent-again', now() - interval '31 days');
    if exists (select 1 from public.unused_files_due(10)) then
      raise exception '0181 self-check failed: a file was due without a check that night';
    end if;
    insert into public.unused_files_check (checked_at, snapshot, in_use)
      values (now(), pg_snapshot_xmin(pg_current_snapshot()), 0);
    insert into public.system_settings (key, value) values ('0181 probe', to_jsonb('spx-storage:' || v_folder || '/again'));
    if (select array_agg(d) from public.unused_files_due(10) d) is distinct from array[v_folder || '/old'] then
      raise exception '0181 self-check failed: the due files are not exactly the one unused for 30 days';
    end if;
    if pg_database_size(current_database()) < 100 * 1024 * 1024 then
      perform public.unused_files_scan();
      if (select array_agg(f.name order by f.name) from public.unused_files f where f.name like v_folder || '%')
         is distinct from array[v_folder || '/old', v_folder || '/recent', v_folder || '/sent-again'] then
        raise exception '0181 self-check failed: the scan did not keep exactly the unused files';
      end if;
    end if;
    raise exception using errcode = 'P0001', message = '0181 probe done';
  exception when raise_exception then
    if sqlerrm <> '0181 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, so the CLI's ledger insert and, on a local stack, the seed step that
-- follows the newest migration run under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '1s';
