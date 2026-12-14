-- live-path add: the production page reads public.usernames (user_id, username) for Setup's "edited by"
--
-- USERNAMES JOIN THE LIVE SURFACE (#3283).
--
-- WHY. 0141 created public.usernames off the live path: only Home read it. The production page now
-- names a teammate in Setup's "edited by" by the username they chose, as Home does, so the table is
-- read by a live page and joins the live surface (scripts/live-surface.json). 0141 stays as it
-- shipped; this file is where the table is declared live (scripts/db-push.mjs, "a table that joins
-- the live surface later").
--
-- WHAT. Nothing new: the one statement restates 0141's read grant to authenticated, so the
-- declaration names the table it adds. No row, column, policy or grant changes, and a page on an
-- older build is unaffected. A page on this build reads no names on a server without 0141 and keeps
-- the join names (readUsernames in src/backend/username.ts, asked every two minutes by
-- src/backend/usernameWatch.ts).
--
-- LOCKS. The grant takes a short lock on the table, under the 0141 timeouts.

set lock_timeout = '50ms';
set statement_timeout = '55ms';

grant select on table public.usernames to authenticated;
