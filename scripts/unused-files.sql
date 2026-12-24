-- Read-only list of the files in `user-assets` that no record names (#4047). It deletes nothing.
-- Run with psql "$NOACG_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/unused-files.sql, or
-- through the connected Supabase execute_sql tool.
--
-- EVERY table in `public` is searched, whole rows as text, so a table added later counts without a
-- change here: library records, team productions, what a production has on air, waiting packages,
-- graphics shared for review. A reference this misses would call a used file unused, so doubt
-- counts as use:
--   * a file is used when its full name appears anywhere in any row, with or without escaped slashes;
--   * a sound is also used when only its hash appears, because a published graphic keeps no name;
--   * a table that cannot be read, or a role that row security hides rows from, fails the query.
--
-- `why` for a listed file:
--   nothing names it       no row holds the name
--   deleted record only    only a deleted record still names it (its row goes 90 days after the delete)
--   account or team gone   nothing names it, and the folder's account or team no longer exists
-- `new` marks a file stored in the last 7 days: its save may still be on the way.
--
-- No email, account id or team id leaves the database: folders are numbered by size.
with reader as materialized (
  select case when r.rolsuper or r.rolbypassrls then true
    else (r.rolname || ' does not see every row, so used files would be listed as unused')::boolean end as sees_all
  from pg_catalog.pg_roles r where r.rolname = current_user
), tables as materialized (
  select c.oid, format('%I.%I', n.nspname, c.relname) as name,
    exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attname = 'deleted'
      and a.atttypid = 'boolean'::regtype and not a.attisdropped) as has_deleted
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join reader
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition and reader.sees_all
), found as materialized (
  -- query_to_xml runs one query per table, which plain SQL cannot otherwise do without a function.
  select x.ref, x.deleted
  from tables t
  cross join lateral xmltable('/table/row' passing query_to_xml(format(
    $q$select distinct rtrim(replace(m[1], '\', ''), '.') as ref, %s as deleted from %s t
       cross join lateral regexp_matches(t::text,
         '((?:team\\*/)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?:\\*/[A-Za-z0-9._-]+)+|[0-9a-f]{64})', 'g') m$q$,
    case when t.has_deleted then 'coalesce(t.deleted, false)' else 'false' end, t.name), false, false, '')
    columns ref text path 'ref', deleted boolean path 'deleted') x
), refs as materialized (
  select ref, bool_and(deleted) as only_deleted from found group by ref
), stored as (
  select o.name, split_part(o.name, '/', 1) = 'team' as is_team,
    case when split_part(o.name, '/', 1) = 'team' then split_part(o.name, '/', 2) else split_part(o.name, '/', 1) end as folder,
    regexp_replace(o.name, '^.*/', '') as file,
    coalesce((o.metadata->>'size')::bigint, 0) as bytes,
    coalesce(o.metadata->>'mimetype', '') as type, o.created_at
  from storage.objects o where o.bucket_id = 'user-assets'
), judged as materialized (
  -- Two equality joins, each at most one row a file, so the time grows with the files and not with
  -- files times references.
  select s.*, exists (select 1 from auth.users u where u.id::text = s.folder and not s.is_team)
      or exists (select 1 from public.teams t where t.id::text = s.folder and s.is_team) as has_owner,
    case when n.ref is null then h.only_deleted
      else n.only_deleted and coalesce(h.only_deleted, true) end as only_deleted
  from stored s
  left join refs n on n.ref = s.name
  left join refs h on h.ref = case when s.file like 'audio-%' then substr(s.file, 7) end
), listed as (
  select j.*, case when only_deleted is false then null when only_deleted then 'deleted record only'
      when has_owner then 'nothing names it' else 'account or team gone' end as why,
    created_at > now() - interval '7 days' as new
  from judged j
), folders as (
  select folder, is_team, row_number() over (order by coalesce(sum(bytes) filter (where why is not null), 0) desc, folder) as number,
    count(*) as files, sum(bytes) as bytes,
    count(*) filter (where why is not null) as unused_files,
    coalesce(sum(bytes) filter (where why is not null), 0) as unused_bytes
  from listed group by folder, is_team
)
select jsonb_pretty(jsonb_build_object(
  'generated_at', now(),
  'tables_searched', (select count(*) from tables),
  'stored', (select jsonb_build_object('files', count(*), 'bytes', coalesce(sum(bytes), 0)) from listed),
  'unused', (select jsonb_build_object('files', count(*), 'bytes', coalesce(sum(bytes), 0)) from listed where why is not null),
  'by_reason', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from (
    select why, new, count(*) as files, sum(bytes) as bytes from listed where why is not null group by 1, 2 order by 4 desc) r),
  'folders', (select coalesce(jsonb_agg(to_jsonb(f) order by number), '[]'::jsonb) from (
    select number, case when is_team then 'team' else 'account' end as kind, files, bytes, unused_files, unused_bytes
    from folders where unused_files > 0) f),
  'files', (select coalesce(jsonb_agg(to_jsonb(l) order by folder_number, bytes desc, file), '[]'::jsonb) from (
    select f.number as folder_number, l.file, l.type, l.bytes, l.created_at::date as stored_on, l.why, l.new
    from listed l join folders f using (folder, is_team) where l.why is not null) l)
)) as unused_files;
