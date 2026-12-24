-- live-path change: the production page calls the page's side of agent operation (0182); its grants restated as they were, no access changes
--
-- THE PAGE'S AGENT FUNCTIONS JOIN THE LIVE SURFACE (docs/work-specs/agent-operation/spec.md).
--
-- 0182 created them before any page called them, so it applied with its landing, off the live path.
-- The production page is a live client, so from the change after it they are on the derived live
-- surface (scripts/live-surface.mjs), and a later migration on them must wait for a quiet window like
-- any other live name. An applied file is never edited, so this file says so (liveJoins in
-- scripts/db-push.mjs, the shape 0153 used).
--
-- It restates 0182's grants, word for word. The functions 0182 closed are named by granting them to
-- their owner, which holds that right already: restating their revokes would read as a withdrawal,
-- which an unattended push refuses. Any grant beyond 0182's own makes the file a change by its kind,
-- though no caller gains or loses anything. It changes nothing a client sees. Revert: nothing to undo.
--
-- It takes the place of 0183, which held those revokes, was refused and was never applied.

set lock_timeout = '100ms';
set statement_timeout = '10s';

grant execute on function public.agent_pass_look(uuid) to authenticated;
grant execute on function public.agent_pass_allow(uuid, text) to authenticated;
grant execute on function public.agent_pass_end(uuid, text) to authenticated;
grant execute on function public.agent_pass_beat(uuid, text, integer, jsonb, jsonb) to authenticated;
grant execute on function public.agent_pass_record(uuid, uuid, integer) to authenticated;

-- What those functions call themselves, closed to every role but their owner, as 0182 left them.
grant execute on function public.agent_production_open_to(uuid, uuid) to postgres;
grant execute on function public.agent_pass_fault(public.agent_passes) to postgres;
grant execute on function public.agent_pass_close(uuid, text) to postgres;
grant execute on function public.agent_presses_settle(uuid) to postgres;
grant execute on function public.agent_pass_held(uuid, uuid) to postgres;

-- The tail: one statement and the ledger insert, 80 ms at most.
set lock_timeout = '40ms';
set statement_timeout = '50ms';
grant select, insert, update, delete on table public.agent_passes, public.agent_presses to service_role;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
