-- live-path add: the production page's Host tab calls host_set (0150); its grant restated as it was, nothing else changes
--
-- HOST_SET JOINS THE LIVE SURFACE (#2300).
--
-- 0150 created host_set before any page called it, so it applied with its landing, off the live
-- path. The Host tab is part of the production page, a live client, so from the change after it
-- host_set is on the derived live surface (scripts/live-surface.mjs) and a later migration on it
-- must wait for a quiet window like any other live name. An applied file is never edited, so this
-- file says so instead (liveJoins in scripts/db-push.mjs, the shape 0148 used for usernames).
--
-- It restates 0150's grant, word for word, and changes nothing a client sees. Revert: nothing to
-- undo.

set lock_timeout = '100ms';
set statement_timeout = '10s';

grant execute on function public.host_set(text, jsonb) to anon, authenticated;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
