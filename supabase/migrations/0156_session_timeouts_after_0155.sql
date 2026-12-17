-- SESSION TIMEOUTS BACK TO ORDINARY AFTER 0155 (#3435).
--
-- 0155 is a live-path file, so its last setting is a 30 ms statement_timeout: the budget of its
-- tail, under which the CLI writes its ledger row. A `set` lasts for the session, and on a local
-- stack `supabase start` runs the seed step in the same session right after the last migration.
-- With 0155 last, creating the CLI's seed table inherited 30 ms and was cancelled under load
-- (configured suite, run 49526500811: "failed to create seed table ... statement timeout
-- (57014)"). The same applied while 0138 to 0143 and 0148 were last; they passed by timing.
--
-- This file changes nothing in the schema. It only leaves the session's timeouts at the ordinary
-- values (as 0150 to 0154 end), so the steps that follow the last migration run under them.
-- Revert: delete nothing; a later migration that ends at ordinary values makes this one moot.

set lock_timeout = '2s';
set statement_timeout = '1s';
