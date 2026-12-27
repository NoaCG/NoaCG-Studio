-- live-path change: the bodies of the agent pass functions replaced, signatures and grants unchanged; four new functions for passes on air, which nothing calls yet
--
-- AN AGENT MAY PLAY A PUBLISHED PRODUCTION (docs/work-specs/agent-operation/spec.md, phase B).
--
-- WHAT. A pass is for a rehearsal or for one publication (R15). `agent_passes.publication` (0200) is that
-- publication's `control_shows.created_at`, or null for a rehearsal, fixed at the ask. Unpublishing
-- removes that row, so a pass ends once the production was unpublished, published again since or not.
--
-- For air there are functions of their own (R16):
--   agent_air_ask, agent_air_press     for the server route, as agent_pass_ask and _press are
--   agent_air_look, agent_air_allow    for the signed-in page, as agent_pass_look and _allow are
-- Each pair shares one body, agent_*_as, which no client can call. The functions of 0182 keep meaning a
-- rehearsal: a page or a server from before this file cannot see, allow, ask for or press a pass for air.
-- agent_pass_read and agent_pass_record also say `air`. On air another page never takes over (R22).
--
-- WHO IS TOUCHED. Nothing calls the new functions before the change after this one. `control_shows` is read by
-- its primary key, as before, and nothing a published show runs is changed. A pass open while this
-- applies is a rehearsal's and goes on.
--
-- Revert: the bodies of 0182; the new functions can stay.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.agent_pass_fault(p public.agent_passes)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when p.publication is distinct from (select s.created_at from public.control_shows s where s.id = p.production_id)
      then case when p.publication is null then 'published' else 'unpublished' end
    when p.key_id is null then 'key'
    when not public.agent_production_open_to(p.production_id, p.user_id) then 'access'
    when p.allowed_at is null then case when p.asked_at < now() - interval '10 minutes' then 'lapsed' end
    when not public.agent_production_open_to(p.production_id, p.allowed_by) then 'access'
    when greatest(p.allowed_at, p.last_press_at) < now() - interval '24 hours' then 'idle'
    when p.page_seen_at < now() - interval '15 minutes' then 'page-gone'
  end;
$$;

-- ── The agent's side ─────────────────────────────────────────────────────────────────────────────

create or replace function public.agent_ask_as(p_user uuid, p_key uuid, p_production uuid, p_air boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
  v_other public.agent_passes;
  v_publication timestamptz := (select s.created_at from public.control_shows s where s.id = p_production);
begin
  if not public.agent_production_open_to(p_production, p_user) then
    return jsonb_build_object('refused', 'access');
  end if;
  if p_air <> (v_publication is not null) then
    return jsonb_build_object('refused', case when p_air then 'unpublished' else 'published' end);
  end if;
  -- One ask at a time for a production and for a key, so the two unique indexes never raise.
  perform pg_advisory_xact_lock(hashtextextended('agent_pass_ask', 0));
  v := public.agent_pass_held(p_production, null);
  if v.id is not null then
    if v.key_id = p_key then return jsonb_build_object('status', case when v.allowed_at is null then 'asked' else 'allowed' end); end if;
    return jsonb_build_object('refused', 'taken', 'by', v.agent);
  end if;
  select * into v_other from public.agent_passes a where a.key_id = p_key and a.ended_at is null;
  if v_other.id is not null then
    v_other := public.agent_pass_held(v_other.production_id, p_key);
    if v_other.id is not null then
      return jsonb_build_object('refused', 'elsewhere', 'production', v_other.production_id);
    end if;
  end if;
  if (select count(*) from public.agent_passes a where a.key_id = p_key and a.asked_at > now() - interval '10 minutes') >= 5 then
    return jsonb_build_object('refused', 'slow-down');
  end if;
  insert into public.agent_passes (production_id, user_id, key_id, agent, publication)
    values (p_production, p_user, p_key, coalesce((select left(k.name, 80) from public.agent_keys k where k.id = p_key), ''), v_publication);
  return jsonb_build_object('status', 'asked');
end;
$$;

create or replace function public.agent_pass_ask(p_user uuid, p_key uuid, p_production uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select public.agent_ask_as(p_user, p_key, p_production, false);
$$;
create or replace function public.agent_air_ask(p_user uuid, p_key uuid, p_production uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select public.agent_ask_as(p_user, p_key, p_production, true);
$$;

create or replace function public.agent_press_as(p_key uuid, p_production uuid, p_verb text, p_target text, p_press jsonb, p_air boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
  v_n integer;
begin
  if coalesce(p_verb, '') not in ('take', 'retake', 'update', 'next', 'out', 'action', 'all-out')
     or length(coalesce(p_target, '')) > 200 or pg_column_size(p_press) > 16384 then
    return jsonb_build_object('refused', 'bad-press');
  end if;
  v := public.agent_pass_held(p_production, p_key);
  if v.id is null then return jsonb_build_object('refused', 'no-pass'); end if;
  if p_air <> (v.publication is not null) then return jsonb_build_object('refused', case when p_air then 'unpublished' else 'published' end); end if;
  if v.allowed_at is null then return jsonb_build_object('refused', 'asked'); end if;
  if v.page_seen_at < now() - interval '15 seconds' then return jsonb_build_object('refused', 'no-page'); end if;
  perform public.agent_presses_settle(v.id);
  if exists (select 1 from public.agent_presses r where r.pass_id = v.id and r.finished_at is null) then
    return jsonb_build_object('refused', 'busy');
  end if;
  -- Taking something off never waits for the pace.
  if p_verb not in ('out', 'all-out')
     and (select count(*) from public.agent_presses r where r.pass_id = v.id and r.sent_at > now() - interval '10 seconds') >= 5 then
    return jsonb_build_object('refused', 'slow-down');
  end if;
  select coalesce(max(r.n), 0) + 1 into v_n from public.agent_presses r where r.pass_id = v.id;
  insert into public.agent_presses (pass_id, n, verb, target, press) values (v.id, v_n, p_verb, coalesce(p_target, ''), p_press);
  update public.agent_passes a set last_press_at = now() where a.id = v.id;
  return jsonb_build_object('n', v_n);
end;
$$;

create or replace function public.agent_pass_press(p_key uuid, p_production uuid, p_verb text, p_target text, p_press jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select public.agent_press_as(p_key, p_production, p_verb, p_target, p_press, false);
$$;
create or replace function public.agent_air_press(p_key uuid, p_production uuid, p_verb text, p_target text, p_press jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select public.agent_press_as(p_key, p_production, p_verb, p_target, p_press, true);
$$;

create or replace function public.agent_pass_read(p_key uuid, p_production uuid, p_n integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  perform public.agent_pass_held(p_production, p_key);
  select * into v from public.agent_passes a
   where a.production_id = p_production and a.key_id = p_key order by a.asked_at desc limit 1;
  if v.id is null then return jsonb_build_object('status', 'none'); end if;
  if p_n is not null then perform public.agent_presses_settle(v.id); end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'status', case when v.ended_at is not null then 'ended' when v.allowed_at is null then 'asked' else 'allowed' end,
    'reason', v.end_reason,
    'air', case when v.publication is not null then true end,
    'page', case when v.allowed_at is not null and v.ended_at is null then v.page_seen_at >= now() - interval '15 seconds' end))
    || case when p_n is null and v.state is not null then jsonb_build_object('state', v.state, 'stateAt', v.state_at) else '{}'::jsonb end
    || case when p_n is null then '{}'::jsonb else jsonb_build_object('press', (
         select jsonb_build_object('n', r.n, 'outcome', r.outcome, 'note', r.note, 'label', r.label)
           from public.agent_presses r where r.pass_id = v.id and r.n = p_n)) end;
end;
$$;

-- ── The page's side ──────────────────────────────────────────────────────────────────────────────

-- `_as` decides and the two that a page calls word the answer.

-- The open ask or pass this person may see here, of the kind asked for.
create or replace function public.agent_look_as(p_production uuid, p_air boolean)
returns public.agent_passes language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  -- Nobody asking is the ordinary answer, and costs one read of the partial index.
  if not exists (select 1 from public.agent_passes a where a.production_id = p_production and a.ended_at is null) then return null; end if;
  if not public.agent_production_open_to(p_production, (select auth.uid())) then return null; end if;
  v := public.agent_pass_held(p_production, null);
  if v.id is null or p_air <> (v.publication is not null) then return null; end if;
  return v;
end;
$$;

create or replace function public.agent_pass_look(p_production uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select case when v.id is not null then
    jsonb_build_object('id', v.id, 'agent', v.agent, 'mine', v.user_id = (select auth.uid()), 'allowed', v.allowed_at is not null,
      'page', v.page_id, 'answered', coalesce(v.page_seen_at >= now() - interval '15 seconds', false)) end
    from public.agent_look_as(p_production, false) v;
$$;
create or replace function public.agent_air_look(p_production uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select case when v.id is not null then
    jsonb_build_object('id', v.id, 'agent', v.agent, 'mine', v.user_id = (select auth.uid()), 'allowed', v.allowed_at is not null,
      'page', v.page_id, 'answered', coalesce(v.page_seen_at >= now() - interval '15 seconds', false)) end
    from public.agent_look_as(p_production, true) v;
$$;

-- Null when it is allowed, else the refusal.
create or replace function public.agent_allow_as(p_pass uuid, p_page text, p_air boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  if coalesce(p_page, '') !~ '^[a-z0-9]{16}$' then raise exception 'not a page' using errcode = '22023'; end if;
  if public.is_suspended() then return 'gone'; end if;
  select * into v from public.agent_passes a where a.id = p_pass;
  if v.id is null or not public.agent_production_open_to(v.production_id, (select auth.uid())) then
    return 'gone';
  end if;
  v := public.agent_pass_held(v.production_id, null);
  -- The ask that was shown, never one that took its place.
  if v.id is distinct from p_pass or p_air <> (v.publication is not null) then return 'gone'; end if;
  if v.allowed_at is null then
    update public.agent_passes a set allowed_at = now(), allowed_by = (select auth.uid()), page_id = p_page, page_seen_at = now()
     where a.id = p_pass;
  end if;
  return null;
end;
$$;

create or replace function public.agent_pass_allow(p_pass uuid, p_page text)
returns jsonb language sql security definer set search_path = '' as $$
  select case when r is null then jsonb_build_object('allowed', true) else jsonb_build_object('refused', r) end
    from public.agent_allow_as(p_pass, p_page, false) r;
$$;
create or replace function public.agent_air_allow(p_pass uuid, p_page text)
returns jsonb language sql security definer set search_path = '' as $$
  select case when r is null then jsonb_build_object('allowed', true) else jsonb_build_object('refused', r) end
    from public.agent_allow_as(p_pass, p_page, true) r;
$$;

create or replace function public.agent_pass_beat(p_pass uuid, p_page text, p_had integer, p_state jsonb, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
  v_fault text;
  v_press public.agent_presses;
begin
  if coalesce(p_page, '') !~ '^[a-z0-9]{16}$' or pg_column_size(p_state) > 262144 then
    raise exception 'not a page' using errcode = '22023';
  end if;
  if public.is_suspended() then return jsonb_build_object('ended', 'access'); end if;
  select * into v from public.agent_passes a where a.id = p_pass for update;
  if v.id is null or not public.agent_production_open_to(v.production_id, (select auth.uid())) then
    return jsonb_build_object('ended', 'access');
  end if;
  -- What came of the last press is heard even after the end: it was handed out before it.
  if p_result is not null and v.page_id = p_page then
    update public.agent_presses r set finished_at = now(), confirmed_at = coalesce(r.confirmed_at, now()), press = null,
           outcome = p_result->>'outcome', note = left(coalesce(p_result->>'note', ''), 300), label = left(coalesce(p_result->>'label', ''), 200)
     where r.pass_id = p_pass and r.n = (p_result->>'n')::integer and r.started_at is not null
       and (r.finished_at is null or r.outcome = 'unknown')
       and p_result->>'outcome' in ('ran', 'refused', 'failed', 'unknown');
  end if;
  if v.ended_at is not null then return jsonb_build_object('ended', v.end_reason); end if;
  v_fault := coalesce(public.agent_pass_fault(v), case when v.allowed_at is null then 'lapsed' end);
  if v_fault is not null then
    perform public.agent_pass_close(p_pass, v_fault);
    return jsonb_build_object('ended', v_fault);
  end if;
  -- On air only the page Allow was pressed on answers (R22); in a rehearsal another takes over.
  if v.page_id is distinct from p_page and (v.publication is not null or v.page_seen_at >= now() - interval '15 seconds') then
    return jsonb_build_object('elsewhere', true);
  end if;
  if v.page_id is distinct from p_page or v.page_seen_at < now() - interval '5 seconds' or p_state is not null then
    update public.agent_passes a set page_id = p_page, page_seen_at = now(),
           state = coalesce(p_state, a.state), state_at = case when p_state is null then a.state_at else now() end
     where a.id = p_pass;
  end if;
  update public.agent_presses r set confirmed_at = now()
   where r.pass_id = p_pass and r.n <= coalesce(p_had, 0) and r.started_at is not null and r.confirmed_at is null and r.finished_at is null;
  perform public.agent_presses_settle(p_pass);
  update public.agent_presses r set started_at = now()
   where r.pass_id = p_pass and r.started_at is null and r.finished_at is null
  returning * into v_press;
  if v_press.n is null then return '{}'::jsonb; end if;
  return jsonb_build_object('press', coalesce(v_press.press, '{}'::jsonb) || jsonb_build_object('n', v_press.n, 'verb', v_press.verb, 'target', v_press.target));
end;
$$;

create or replace function public.agent_pass_record(p_production uuid, p_after uuid default null, p_press integer default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.agent_production_open_to(p_production, (select auth.uid())) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'agent', a.agent, 'air', a.publication is not null, 'askedAt', a.asked_at, 'allowedAt', a.allowed_at,
             'allowedBy', case when a.allowed_by = (select auth.uid()) then 'you' else (
               select m.display_name from public.team_productions t join public.team_members m on m.team_id = t.team_id
                where t.id = p_production and m.user_id = a.allowed_by) end,
             'endedAt', a.ended_at, 'reason', a.end_reason,
             'presses', coalesce((select jsonb_agg(jsonb_build_object('n', r.n, 'verb', r.verb, 'target', r.target, 'label', r.label,
                 'at', r.sent_at, 'outcome', r.outcome, 'note', r.note) order by r.n desc)
               from (select * from public.agent_presses x where x.pass_id = a.id and (p_press is null or x.n < p_press)
                      order by x.n desc limit 500) r), '[]'::jsonb))
           order by a.asked_at desc, a.id desc)
      from (select * from public.agent_passes y where y.production_id = p_production and y.asked_at > now() - interval '31 days'
               and case
                 when p_after is null then true
                 when p_press is not null then y.id = p_after
                 else (y.asked_at, y.id) < (select z.asked_at, z.id from public.agent_passes z where z.id = p_after and z.production_id = p_production)
               end
             order by y.asked_at desc, y.id desc limit 20) a), '[]'::jsonb);
end;
$$;

revoke all on function public.agent_ask_as(uuid, uuid, uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.agent_press_as(uuid, uuid, text, text, jsonb, boolean) from public, anon, authenticated, service_role;
revoke all on function public.agent_look_as(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.agent_allow_as(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.agent_air_ask(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.agent_air_press(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.agent_air_look(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_air_allow(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.agent_air_ask(uuid, uuid, uuid) to service_role;
grant execute on function public.agent_air_press(uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.agent_air_look(uuid) to authenticated;
grant execute on function public.agent_air_allow(uuid, text) to authenticated;

-- Self-check: who may call what. The behaviour is e2e/configured/agent-passes.spec.ts.
do $$
begin
  if has_function_privilege('authenticated', 'public.agent_air_ask(uuid, uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_air_press(uuid, uuid, text, text, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_ask_as(uuid, uuid, uuid, boolean)', 'execute')
     or has_function_privilege('service_role', 'public.agent_ask_as(uuid, uuid, uuid, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_press_as(uuid, uuid, text, text, jsonb, boolean)', 'execute')
     or has_function_privilege('service_role', 'public.agent_press_as(uuid, uuid, text, text, jsonb, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_look_as(uuid, boolean)', 'execute')
     or has_function_privilege('service_role', 'public.agent_look_as(uuid, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_allow_as(uuid, text, boolean)', 'execute')
     or has_function_privilege('service_role', 'public.agent_allow_as(uuid, text, boolean)', 'execute')
     or has_function_privilege('service_role', 'public.agent_air_allow(uuid, text)', 'execute')
     or has_function_privilege('anon', 'public.agent_air_allow(uuid, text)', 'execute')
     or has_function_privilege('anon', 'public.agent_air_look(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.agent_air_allow(uuid, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.agent_pass_look(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.agent_air_press(uuid, uuid, text, text, jsonb)', 'execute') then
    raise exception '0201 self-check failed: the wrong role can ask, press, allow or look';
  end if;
end $$;
