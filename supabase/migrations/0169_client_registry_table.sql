-- live-path add: a new table control_clients, closed to clients
--
-- WHICH BUILDS ARE STILL RUNNING, the table (#756; docs/work-specs/live-safe-migrations/spec.md L5).
-- What writes and reads it, and why, is the next file, 0170. It is a file of its own because the
-- gate counts the revoke and the grant below as locks on a live table, so this file must end on a
-- short timeout, and a file that does must be small (supabase/AGENTS.md).
--
-- One row per client AND build: role (production, multiview, page, bridge or output), client id,
-- build (a Bridge's version), protocol, first and last seen. The build is part of the key, so a
-- newer page under the same id (a duplicated tab copies it) never hides an older one.
--
-- No foreign key to control_shows: it would lock that table to create. A deleted production's rows
-- leave with 0170's prune. Rollback: drop the table.

set lock_timeout = '100ms';
set statement_timeout = '10s';


create table if not exists public.control_clients (
  show_id       uuid        not null,
  role          text        not null,
  client_id     text        not null,
  build         text        not null,
  protocol      smallint,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (show_id, role, client_id, build)
);

comment on table public.control_clients is
  'One row per operator page, Bridge or old output page and the build it runs, with when it was '
  'first and last seen. Written by control_client_seen and control_output_seen, read through '
  'control_running_clients, deleted 30 days after last seen by noacg-prune-control-clients.';

-- Deny-all to clients: row level security with no policy here, the revoke below.
alter table public.control_clients enable row level security;

-- The tail, as 0140's. Two statements of 80 ms and the ledger insert's 30 ms: 190 ms at most.
set lock_timeout = '40ms';
set statement_timeout = '80ms';
revoke all on table public.control_clients from public, anon, authenticated;
grant select, insert, update, delete on table public.control_clients to service_role;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
