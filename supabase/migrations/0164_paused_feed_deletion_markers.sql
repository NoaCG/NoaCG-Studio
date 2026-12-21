-- live-path add: a private table control_data_paused_deletions keyed to control_shows (on delete cascade)
--
-- One row per production whose paused feed deleted a branch. 0165's functions write and read it;
-- no client and no API role may.
--
-- The foreign key locks control_shows against writers until this file commits, and the commit waits
-- for the CLI's ledger insert, which carries the whole file's text over the network. So the lock is
-- taken here, in a file small enough to arrive in one send, and 0165's function bodies and
-- self-check come after it without a lock on any live table.
--
-- Revert in a later migration by dropping the table, after 0165's functions are gone.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create table public.control_data_paused_deletions (
  show_id uuid primary key,
  branches jsonb not null
);
alter table public.control_data_paused_deletions enable row level security;

-- The empty table needs no validation scan.
set lock_timeout = '40ms';
set statement_timeout = '55ms';
revoke all on table public.control_data_paused_deletions from public, anon, authenticated, service_role;
alter table public.control_data_paused_deletions add constraint control_data_paused_deletions_show_fk
  foreign key (show_id) references public.control_shows(id) on delete cascade not valid;
-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
