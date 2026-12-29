set lock_timeout = '2s';
set statement_timeout = '30s';

-- HOW OFTEN EACH RELEASED VERSION WAS DOWNLOADED, DAY BY DAY.
--
-- WHY. GitHub counts the downloads of each file of a release, but keeps only the total of today, and the
-- count goes with the file when a version is withdrawn. npm keeps the count of each version of the command
-- line tool for seven days only. NoaCG Creator can be used without an account, so this is the only sign of
-- whether a version is picked up.
--
-- Written every hour by api/_lib/renderRoutes/downloads.ts. Public totals only, nothing about a person.
-- `period` says what a number covers:
--   total  everything so far. GitHub, one row per file and calendar day in Helsinki, as last read that day.
--   week   the last seven days. npm, one row per version (tag cli-v...) and day in Helsinki, as last read.
--   day    that one day in UTC. npm, all versions together (tag cli).
--
-- NOT LIVE PATH. One new table that no page reads. Kept, never pruned: about seventy short rows a day.
-- Revert: drop the table, and take the hourly job out of vercel.json.

create table public.release_downloads (
  day          date        not null,
  tag          text        not null,
  file         text        not null,
  downloads    integer     not null check (downloads >= 0),
  period       text        not null check (period in ('total', 'week', 'day')),
  published_at timestamptz,
  read_at      timestamptz not null default now(),
  primary key (day, tag, file)
);

comment on table public.release_downloads is
  'Downloads of each released version, as GitHub and npm count them, kept per day.';

alter table public.release_downloads enable row level security;
revoke all on table public.release_downloads from public, anon, authenticated, service_role;
-- An upsert reads the row it meets, so it needs all three.
grant select, insert, update on table public.release_downloads to service_role;

do $$
begin
  if has_table_privilege('anon', 'public.release_downloads', 'select, insert, update, delete')
     or has_table_privilege('authenticated', 'public.release_downloads', 'select, insert, update, delete') then
    raise exception 'release_downloads must not be open to clients';
  end if;
end;
$$;
