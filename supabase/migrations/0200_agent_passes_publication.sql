-- live-path add: a nullable column on agent_passes, which nothing reads or writes before 0201
--
-- WHICH PUBLICATION A PASS IS FOR (docs/work-specs/agent-operation/spec.md R15): the published production's
-- `control_shows.created_at`, or null for a rehearsal, which every pass so far is. 0201 fills and reads it. A file
-- of its own, so the table is locked for the one statement alone.
-- Revert: drop the column.

set lock_timeout = '40ms';
set statement_timeout = '50ms';
alter table public.agent_passes add column if not exists publication timestamptz;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
