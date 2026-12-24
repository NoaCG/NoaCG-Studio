set lock_timeout = '2s';
set statement_timeout = '30s';

-- AN AGENT PLAYS A REHEARSAL (docs/work-specs/agent-operation/spec.md, phase A).
--
-- WHAT. An agent key asks to operate one production; a signed-in person who may edit it allows that on
-- the open production page; the agent's presses then reach that page one at a time. Only productions
-- that are not published: a `control_shows` row refuses at every step (R5).
--
--   agent_passes    one ask, and the pass it became: production, key, who asked and allowed, the page
--                   that answers, what that page last showed, when and why it ended
--   agent_presses   one press: verb, target, times, outcome. Its arguments go when it is settled
--
-- THE AGENT'S FUNCTIONS, for the server route only (api/_lib/me/operate.ts), which has checked the key:
--   agent_pass_ask, agent_pass_press, agent_pass_read, agent_pass_stop
-- THE PAGE'S FUNCTIONS, for a signed-in account, each of which checks that it holds the production:
--   agent_pass_look     is anybody asking (one indexed read when nobody is)
--   agent_pass_allow    the only thing that turns an ask into a pass; nothing the agent calls does
--   agent_pass_end      Stop, Don't allow, Publish
--   agent_pass_beat     keep the page's place, bring its state and the last result, take the next press
--   agent_pass_record   the presses of the last 30 days
--
-- ENDED IS FOR GOOD (R3). Every call reads why a pass should end (`agent_pass_fault`) before it does
-- anything else, and the first that finds a reason writes it. The pass row is locked first in every
-- function, so Stop and a hand-over cannot cross: a press is handed out before the Stop or not at all.
--
-- NOT LIVE PATH. Two new tables that no page calls yet; the page comes in a later landing, whose own
-- file (0183) puts these names on the live surface. `control_shows` is read by its primary key and
-- never locked, and nothing a published show runs reads what is here. The foreign keys and the trigger
-- lock `agent_keys` and `auth.users` for an instant.
-- Revert: unschedule the job, drop the trigger and the functions, drop the two tables.

create table if not exists public.agent_passes (
  id            uuid primary key default gen_random_uuid(),
  -- A production's id on either plane (documents or team_productions), as control_shows.id is.
  production_id uuid not null,
  user_id       uuid not null references auth.users (id) on delete cascade,
  key_id        uuid references public.agent_keys (id) on delete set null,
  agent         text not null default '',
  asked_at      timestamptz not null default now(),
  allowed_at    timestamptz,
  allowed_by    uuid references auth.users (id) on delete set null,
  last_press_at timestamptz,
  page_id       text,
  page_seen_at  timestamptz,
  state         jsonb,
  state_at      timestamptz,
  ended_at      timestamptz,
  end_reason    text
);
create unique index if not exists agent_passes_open_production on public.agent_passes (production_id) where ended_at is null;
create unique index if not exists agent_passes_open_key on public.agent_passes (key_id) where ended_at is null;
create index if not exists agent_passes_production on public.agent_passes (production_id, asked_at desc);
create index if not exists agent_passes_key on public.agent_passes (key_id, asked_at desc);
create index if not exists agent_passes_user on public.agent_passes (user_id);
create index if not exists agent_passes_allowed_by on public.agent_passes (allowed_by);

create table if not exists public.agent_presses (
  pass_id      uuid not null references public.agent_passes (id) on delete cascade,
  n            integer not null,
  verb         text not null,
  -- The cue id or the graphic's name, and what the page calls it once it has judged the press.
  target       text not null default '',
  label        text not null default '',
  press        jsonb,
  sent_at      timestamptz not null default now(),
  started_at   timestamptz,
  confirmed_at timestamptz,
  finished_at  timestamptz,
  outcome      text,
  note         text not null default '',
  primary key (pass_id, n)
);

-- Every beat asks for what is unfinished, and every press for the last 10 seconds, however long the pass.
create index if not exists agent_presses_unfinished on public.agent_presses (pass_id) where finished_at is null;
create index if not exists agent_presses_sent on public.agent_presses (pass_id, sent_at);

alter table public.agent_passes enable row level security;
alter table public.agent_presses enable row level security;
revoke all on table public.agent_passes, public.agent_presses from public, anon, authenticated;
grant select, insert, update, delete on table public.agent_passes, public.agent_presses to service_role;

-- ── Who holds a production, by explicit account ──────────────────────────────────────────────────
-- A team's row wins over a personal record of the same id, as the app reads it. The account is named
-- rather than read from the session, because the key's account and the person who allowed it are
-- checked from calls neither of them makes.
create or replace function public.agent_production_open_to(p_production uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null
    and not public.feature_denied_for(p_user, 'sync.cloud')
    and case
      when exists (select 1 from public.team_productions t where t.id = p_production) then exists (
        select 1 from public.team_productions t
          join public.team_members m on m.team_id = t.team_id and m.user_id = p_user
         where t.id = p_production)
      else exists (
        select 1 from public.documents d
         where d.id = p_production and d.user_id = p_user and d.kind = 'show' and not d.deleted)
    end;
$$;

-- Why an open pass must end now, or null (R3).
create or replace function public.agent_pass_fault(p public.agent_passes)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.control_shows s where s.id = p.production_id) then 'published'
    when p.key_id is null then 'key'
    when not public.agent_production_open_to(p.production_id, p.user_id) then 'access'
    when p.allowed_at is null then case when p.asked_at < now() - interval '10 minutes' then 'lapsed' end
    when not public.agent_production_open_to(p.production_id, p.allowed_by) then 'access'
    when greatest(p.allowed_at, p.last_press_at) < now() - interval '24 hours' then 'idle'
    when p.page_seen_at < now() - interval '15 minutes' then 'page-gone'
  end;
$$;

create or replace function public.agent_pass_close(p_pass uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_passes a set ended_at = now(), end_reason = p_reason, state = null, state_at = null
   where a.id = p_pass and a.ended_at is null;
  -- What the presses carried goes now. One nobody was handed never runs. One the page has may still
  -- finish, and says so.
  update public.agent_presses r set press = null where r.pass_id = p_pass and r.press is not null;
  update public.agent_presses r set finished_at = now(), outcome = 'refused', note = 'it ended before this ran'
   where r.pass_id = p_pass and r.started_at is null and r.finished_at is null;
end;
$$;

-- A key revoked, on any road, ends its pass in the same transaction. The page's functions never read
-- `agent_keys`: the route checks the key on every call it makes.
create or replace function public.agent_key_revoked()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_pass uuid;
begin
  for v_pass in select a.id from public.agent_passes a where a.key_id = new.id and a.ended_at is null for update loop
    perform public.agent_pass_close(v_pass, 'key');
  end loop;
  return null;
end;
$$;
drop trigger if exists agent_key_revoked on public.agent_keys;
create trigger agent_key_revoked after update of revoked_at on public.agent_keys
  for each row when (new.revoked_at is not null and old.revoked_at is null) execute function public.agent_key_revoked();

-- Presses that nobody will answer any more (R4, R9).
create or replace function public.agent_presses_settle(p_pass uuid)
returns void language sql security definer set search_path = '' as $$
  update public.agent_presses r set finished_at = now(), press = null,
         outcome = case when r.started_at is null then 'refused' else 'unknown' end,
         note = case when r.started_at is null then 'the page did not take it in time' else 'the page did not say what came of it' end
   where r.pass_id = p_pass and r.finished_at is null
     and case
       when r.started_at is null then r.sent_at < now() - interval '10 seconds'
       when r.confirmed_at is null then r.started_at < now() - interval '10 seconds'
       else r.started_at < now() - interval '30 seconds'
     end;
$$;

-- A key's or a production's open pass, locked, once anything that must end it has; null when none.
create or replace function public.agent_pass_held(p_production uuid, p_key uuid)
returns public.agent_passes language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
  v_fault text;
begin
  select * into v from public.agent_passes a
   where a.production_id = p_production and a.ended_at is null and (p_key is null or a.key_id = p_key) for update;
  if v.id is null then return null; end if;
  v_fault := public.agent_pass_fault(v);
  if v_fault is null then return v; end if;
  perform public.agent_pass_close(v.id, v_fault);
  return null;
end;
$$;

-- ── The agent's side ─────────────────────────────────────────────────────────────────────────────

create or replace function public.agent_pass_ask(p_user uuid, p_key uuid, p_production uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
  v_other public.agent_passes;
begin
  if not public.agent_production_open_to(p_production, p_user) then
    return jsonb_build_object('refused', 'access');
  end if;
  if exists (select 1 from public.control_shows s where s.id = p_production) then
    return jsonb_build_object('refused', 'published');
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
  insert into public.agent_passes (production_id, user_id, key_id, agent)
    values (p_production, p_user, p_key, coalesce((select left(k.name, 80) from public.agent_keys k where k.id = p_key), ''));
  return jsonb_build_object('status', 'asked');
end;
$$;

create or replace function public.agent_pass_press(p_key uuid, p_production uuid, p_verb text, p_target text, p_press jsonb)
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

-- How this key stands with this production: its newest ask, what the page shows, and one press.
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
    'page', case when v.allowed_at is not null and v.ended_at is null then v.page_seen_at >= now() - interval '15 seconds' end))
    || case when p_n is null and v.state is not null then jsonb_build_object('state', v.state, 'stateAt', v.state_at) else '{}'::jsonb end
    || case when p_n is null then '{}'::jsonb else jsonb_build_object('press', (
         select jsonb_build_object('n', r.n, 'outcome', r.outcome, 'note', r.note, 'label', r.label)
           from public.agent_presses r where r.pass_id = v.id and r.n = p_n)) end;
end;
$$;

create or replace function public.agent_pass_stop(p_key uuid, p_production uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  v := public.agent_pass_held(p_production, p_key);
  if v.id is null then return jsonb_build_object('stopped', false); end if;
  perform public.agent_pass_close(v.id, 'agent');
  return jsonb_build_object('stopped', true);
end;
$$;

-- ── The page's side ──────────────────────────────────────────────────────────────────────────────

create or replace function public.agent_pass_look(p_production uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  -- Nobody asking is the ordinary answer, and costs one read of the partial index.
  if not exists (select 1 from public.agent_passes a where a.production_id = p_production and a.ended_at is null) then return null; end if;
  if not public.agent_production_open_to(p_production, (select auth.uid())) then return null; end if;
  v := public.agent_pass_held(p_production, null);
  if v.id is null then return null; end if;
  return jsonb_build_object('id', v.id, 'agent', v.agent, 'mine', v.user_id = (select auth.uid()), 'allowed', v.allowed_at is not null,
    'page', v.page_id, 'answered', coalesce(v.page_seen_at >= now() - interval '15 seconds', false));
end;
$$;

create or replace function public.agent_pass_allow(p_pass uuid, p_page text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  if coalesce(p_page, '') !~ '^[a-z0-9]{16}$' then raise exception 'not a page' using errcode = '22023'; end if;
  if public.is_suspended() then return jsonb_build_object('refused', 'gone'); end if;
  select * into v from public.agent_passes a where a.id = p_pass;
  if v.id is null or not public.agent_production_open_to(v.production_id, (select auth.uid())) then
    return jsonb_build_object('refused', 'gone');
  end if;
  v := public.agent_pass_held(v.production_id, null);
  -- The ask that was shown, never one that took its place.
  if v.id is distinct from p_pass then return jsonb_build_object('refused', 'gone'); end if;
  if v.allowed_at is null then
    update public.agent_passes a set allowed_at = now(), allowed_by = (select auth.uid()), page_id = p_page, page_seen_at = now()
     where a.id = p_pass;
  end if;
  return jsonb_build_object('allowed', true);
end;
$$;

create or replace function public.agent_pass_end(p_pass uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.agent_passes;
begin
  if coalesce(p_reason, '') not in ('stopped', 'refused', 'published') then raise exception 'not a reason' using errcode = '22023'; end if;
  select * into v from public.agent_passes a where a.id = p_pass for update;
  if v.id is null or not public.agent_production_open_to(v.production_id, (select auth.uid())) then
    return jsonb_build_object('refused', 'gone');
  end if;
  perform public.agent_pass_close(p_pass, p_reason);
  return jsonb_build_object('ended', true);
end;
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
  if v.page_id is distinct from p_page and v.page_seen_at >= now() - interval '15 seconds' then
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

-- Newest first, a page at a time: 20 asks with the newest 500 presses of each. `p_after` answers the
-- asks before that one; with `p_press`, that one alone and its presses before that number.
create or replace function public.agent_pass_record(p_production uuid, p_after uuid default null, p_press integer default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.agent_production_open_to(p_production, (select auth.uid())) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'agent', a.agent, 'askedAt', a.asked_at, 'allowedAt', a.allowed_at,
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

-- Daily: end what nobody looks at any more, and forget what ended a month ago.
create or replace function public.agent_passes_prune()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_fault text;
begin
  for v_id, v_fault in
    select a.id, public.agent_pass_fault(a) from public.agent_passes a where a.ended_at is null for update skip locked
  loop
    if v_fault is not null then perform public.agent_pass_close(v_id, v_fault); end if;
  end loop;
  -- A press whose page went away is settled here when nobody read it.
  perform public.agent_presses_settle(q.pass_id)
     from (select distinct r.pass_id from public.agent_presses r where r.finished_at is null) q;
  delete from public.agent_passes a where a.ended_at < now() - interval '30 days';
  -- A pass still open keeps 30 days too, and its newest press, which the next one's number comes from.
  delete from public.agent_presses r where r.sent_at < now() - interval '30 days' and r.finished_at is not null
     and exists (select 1 from public.agent_presses later where later.pass_id = r.pass_id and later.n > r.n);
end;
$$;

revoke all on function public.agent_production_open_to(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_fault(public.agent_passes) from public, anon, authenticated, service_role;
revoke all on function public.agent_key_revoked() from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_close(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.agent_presses_settle(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_held(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_passes_prune() from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_ask(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.agent_pass_press(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.agent_pass_read(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.agent_pass_stop(uuid, uuid) from public, anon, authenticated;
revoke all on function public.agent_pass_look(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_allow(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_end(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_beat(uuid, text, integer, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.agent_pass_record(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.agent_pass_ask(uuid, uuid, uuid) to service_role;
grant execute on function public.agent_pass_press(uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.agent_pass_read(uuid, uuid, integer) to service_role;
grant execute on function public.agent_pass_stop(uuid, uuid) to service_role;
grant execute on function public.agent_pass_look(uuid) to authenticated;
grant execute on function public.agent_pass_allow(uuid, text) to authenticated;
grant execute on function public.agent_pass_end(uuid, text) to authenticated;
grant execute on function public.agent_pass_beat(uuid, text, integer, jsonb, jsonb) to authenticated;
grant execute on function public.agent_pass_record(uuid, uuid, integer) to authenticated;

select cron.schedule('noacg-prune-agent-passes', '40 3 * * *', $$select public.agent_passes_prune()$$);

-- SELF-CHECK: who may call what. What the functions do is played through in
-- e2e/configured/agent-passes.spec.ts, on a database of its own: a throwaway production here would be
-- rows in `documents` and `control_shows`, which a running show uses.
do $$
begin
  if has_function_privilege('authenticated', 'public.agent_pass_ask(uuid, uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_pass_press(uuid, uuid, text, text, jsonb)', 'execute')
     or has_function_privilege('service_role', 'public.agent_pass_allow(uuid, text)', 'execute')
     or has_function_privilege('anon', 'public.agent_pass_look(uuid)', 'execute')
     or has_function_privilege('anon', 'public.agent_pass_allow(uuid, text)', 'execute')
     or has_table_privilege('authenticated', 'public.agent_passes', 'select')
     or has_table_privilege('authenticated', 'public.agent_presses', 'select') then
    raise exception '0182 self-check failed: the wrong role can ask, press, allow or read';
  end if;
end $$;

-- Ordinary timeouts last, with room for the ledger row of a file this size (supabase/AGENTS.md,
-- "A large file leaves the ledger insert room").
set lock_timeout = '2s';
set statement_timeout = '1s';
