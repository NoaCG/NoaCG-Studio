-- live-path add: a column production_source_snapshots.recipe_marks, empty for every source
--
-- WHICH RECIPE WROTE EACH VALUE OF A CONNECTOR, the schema (#1679). What fills and reads it, and
-- why, is the next file, 0187. This one is small and alone because it locks a table the data route
-- writes, so it must end on a short timeout (supabase/AGENTS.md).
--
-- A constant default, so no row is rewritten. No function reads the column before 0187, and the
-- table stays closed to clients (0101): a table's grants cover its later columns.
--
-- Revert: restore 0104's control_source_report_by_key, then drop the column in a later migration.

-- The tail: one statement of 50 ms and the ledger insert's 30 ms.
set lock_timeout = '40ms';
set statement_timeout = '50ms';
alter table public.production_source_snapshots add column if not exists recipe_marks jsonb not null default '{}'::jsonb;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
