-- live-path add: the production page calls the page's side of agent operation (0182); its grants restated as they were, nothing else changes
--
-- THE PAGE'S AGENT FUNCTIONS JOIN THE LIVE SURFACE (docs/work-specs/agent-operation/spec.md).
--
-- 0182 created them before any page called them, so it applied with its landing, off the live path.
-- The production page is a live client, so from the change after it they are on the derived live
-- surface (scripts/live-surface.mjs), and a later migration on them must wait for a quiet window like
-- any other live name. An applied file is never edited, so this file says so (liveJoins in
-- scripts/db-push.mjs, the shape 0153 used).
--
-- It restates 0182's grants and revokes, word for word, and changes nothing a client sees. Revert: nothing to undo.

set lock_timeout = '100ms';
set statement_timeout = '10s';

grant execute on function public.agent_pass_look(uuid) to authenticated;
grant execute on function public.agent_pass_allow(uuid, text) to authenticated;
grant execute on function public.agent_pass_end(uuid, text) to authenticated;
grant execute on function public.agent_pass_beat(uuid, text, integer, jsonb, jsonb) to authenticated;
grant execute on function public.agent_pass_record(uuid, uuid, integer) to authenticated;

-- What those functions call themselves, closed to every role as 0182 left them.
revoke all on function public.agent_production_open_to(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_fault(public.agent_passes) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_close(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.agent_presses_settle(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_held(uuid, uuid) from public, anon, authenticated, service_role;

-- The tail: one statement and the ledger insert, 80 ms at most.
set lock_timeout = '40ms';
set statement_timeout = '50ms';
grant select, insert, update, delete on table public.agent_passes, public.agent_presses to service_role;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
