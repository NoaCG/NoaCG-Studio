set lock_timeout = '2s';
set statement_timeout = '30s';

-- HOW OFTEN EACH RELEASED VERSION WAS DOWNLOADED, DAY BY DAY.
--
-- WHY. GitHub counts the downloads of each file of a release, but keeps only the total of today, and the
-- count goes with the file when a version is withdrawn. NoaCG Creator can be used without an account, so
-- this is the only sign of whether a version is picked up.
--
-- One row per file and calendar day in Helsinki: GitHub's total as last read that day. Written every hour
-- by api/_lib/renderRoutes/downloads.ts. Public totals only, nothing about a person.
--
-- NOT LIVE PATH. One new table that no page reads. Kept, never pruned: about thirty short rows a day.
-- Revert: drop the table, and take the hourly job out of vercel.json.

create table public.release_downloads (
  day          date        not null,
  tag          text        not null,
  file         text        not null,
  downloads    integer     not null check (downloads >= 0),
  published_at timestamptz,
  read_at      timestamptz not null default now(),
  primary key (day, tag, file)
);

comment on table public.release_downloads is
  'GitHub''s download total of each released program, as last read on each Helsinki day.';

alter table public.release_downloads enable row level security;
revoke all on table public.release_downloads from public, anon, authenticated, service_role;
-- An upsert reads the row it meets, so it needs all three.
grant select, insert, update on table public.release_downloads to service_role;
