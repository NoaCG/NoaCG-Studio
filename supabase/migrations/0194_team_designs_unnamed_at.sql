-- live-path add: a nullable column team_production_designs.unnamed_at, empty for every design
--
-- SINCE WHEN NO RECORD NAMES A TEAM DESIGN, the schema (#2648). What fills and reads it, and why, is
-- the next file, 0195. This one is small and alone because it locks a table team saves read, so it
-- must end on a short timeout (supabase/AGENTS.md).
--
-- No default, so no row is rewritten; no function reads it before 0195, and the table stays closed
-- to clients (0126).
--
-- Revert: restore 0126's team_designs_put, then drop the column in a later migration.

-- The tail: one statement of 50 ms and the ledger insert's 30 ms.
set lock_timeout = '40ms';
set statement_timeout = '50ms';
alter table public.team_production_designs add column if not exists unnamed_at timestamptz;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
