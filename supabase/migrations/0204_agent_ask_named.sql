set lock_timeout = '2s';
set statement_timeout = '30s';

-- AN ASK SAYS WHICH AGENT MADE IT (#4557; docs/work-specs/agent-operation/spec.md R25).
--
-- `agent_passes.agent` is the name of the sign-in, which every agent on a computer shares. This function
-- asks exactly as agent_pass_ask and agent_air_ask do, through the same agent_ask_as, and then puts the
-- agent's own name before the sign-in's on the ask it just made: "Codex (signed in as noacg CLI on PC)".
-- The name is only shown. Nothing decides from it, and only the server's route calls this, with a name from
-- its own list.
--
-- An ask that was open already keeps its name, so what a person read at Allow is what the bar and the record say:
-- only a row made in this very transaction is written, and `asked_at` is its time.
--
-- NOT LIVE PATH. One new function that no page calls. Nothing that exists is replaced.
-- Revert: drop the function; the route then asks without a name.

create or replace function public.agent_ask_named(p_user uuid, p_key uuid, p_production uuid, p_air boolean, p_agent text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_answer jsonb := public.agent_ask_as(p_user, p_key, p_production, p_air);
begin
  if v_answer->>'status' = 'asked' and coalesce(p_agent, '') <> '' then
    update public.agent_passes a
       set agent = left(p_agent, 40) || case when a.agent = '' then '' else ' (signed in as ' || a.agent || ')' end
     where a.production_id = p_production and a.key_id = p_key and a.ended_at is null and a.asked_at = now();
  end if;
  return v_answer;
end;
$$;

revoke all on function public.agent_ask_named(uuid, uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.agent_ask_named(uuid, uuid, uuid, boolean, text) to service_role;

-- Self-check: who may call it, and that it runs. The behaviour is e2e/configured/agent-passes.spec.ts.
do $$
begin
  if has_function_privilege('anon', 'public.agent_ask_named(uuid, uuid, uuid, boolean, text)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_ask_named(uuid, uuid, uuid, boolean, text)', 'execute')
     or not has_function_privilege('service_role', 'public.agent_ask_named(uuid, uuid, uuid, boolean, text)', 'execute') then
    raise exception '0204 self-check failed: the wrong role can ask';
  end if;
  if public.agent_ask_named(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), false, 'Codex') <> '{"refused": "access"}'::jsonb then
    raise exception '0204 self-check failed: an ask by nobody was not refused';
  end if;
end $$;
