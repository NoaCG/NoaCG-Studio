-- PACK REQUESTS: a signed-in user asks NoaCG for graphics, and a good result is published in
-- Community packs (docs/work-specs/pack-requests/spec.md).
--
--   * pack_requests          one row per request: the four answers, its state and its dates.
--   * pack_request_settings  one row: the switch, OFF until a NoaCG admin turns it on, and the trial's count.
--
-- Clients are granted nothing on either table. Every read and write is one of the functions below,
-- so the limits live in one place: one open request per account, two sent in seven days, ten
-- waiting in all, and a number of started requests the trial ends at.
--
-- NOT LIVE PATH. Two new tables, their functions and one nightly job. No output, production or
-- control page reads them. Revert: unschedule the job, drop the functions, then the two tables.
set lock_timeout = '2s';
set statement_timeout = '30s';

create table if not exists public.pack_request_settings (
  singleton     boolean primary key default true check (singleton),
  -- Off: nobody but a moderator is offered the form.
  is_open       boolean not null default false,
  -- The trial: requests started for people outside NoaCG, and how many it ends at.
  started       integer not null default 0 check (started >= 0),
  start_limit   integer not null default 10 check (start_limit >= 0)
);
insert into public.pack_request_settings (singleton) values (true) on conflict (singleton) do nothing;

create table if not exists public.pack_requests (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  state         text not null default 'waiting' check (state in ('waiting', 'started', 'declined', 'ready', 'cancelled')),
  -- The four answers. A cancelled request keeps none of them: only its date stays, for a week,
  -- so that sending and cancelling cannot get around the weekly limit.
  show_about    text check (char_length(show_about) between 1 and 400),
  kinds         text[] check (cardinality(kinds) between 1 and 3),
  content       text check (char_length(content) between 1 and 800),
  look          text check (char_length(look) between 1 and 400),
  reason        text check (reason in ('too_big', 'own_brand', 'unclear', 'no_good_result', 'other')),
  -- The published pack, by lineage: an update of the pack is a new row with the same lineage.
  pack_lineage  uuid,
  sent_at       timestamptz not null default now(),
  started_at    timestamptz,
  answered_at   timestamptz,
  constraint pack_requests_content check (
    case when state = 'cancelled' then num_nulls(show_about, kinds, content, look) = 4
         else num_nulls(show_about, kinds, content, look) = 0 end),
  constraint pack_requests_answer check (
    (state = 'declined') = (reason is not null) and (state = 'ready') = (pack_lineage is not null)
    and (state in ('declined', 'ready')) = (answered_at is not null))
);
create unique index if not exists pack_requests_one_open on public.pack_requests (user_id) where state in ('waiting', 'started');
create index if not exists pack_requests_user_idx on public.pack_requests (user_id, sent_at desc);

alter table public.pack_request_settings enable row level security;
alter table public.pack_requests enable row level security;
revoke all on table public.pack_request_settings, public.pack_requests from public, anon, authenticated;
grant all on table public.pack_request_settings, public.pack_requests to service_role;

-- A NoaCG admin whose account is not suspended: these doors show who asked. Internal.
create or replace function public.pack_request_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_moderator() and not public.is_suspended();
$$;
revoke all on function public.pack_request_admin() from public, anon, authenticated;

-- Why this account may not send now, or null when it may: closed, open (one is already open), week,
-- full. Internal: the two functions below ask it, so the row and the send agree.
create or replace function public.pack_request_refusal(p_user uuid, p_moderator boolean)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_set public.pack_request_settings%rowtype;
  v_waiting integer;
begin
  select * into v_set from public.pack_request_settings;
  if not p_moderator and (v_set.is_open is not true or v_set.started >= v_set.start_limit
                          or (p_user is not null and public.feature_denied('community.publish'))) then
    return 'closed';
  end if;
  if exists (select 1 from public.pack_requests r where r.user_id = p_user and r.state in ('waiting', 'started')) then
    return 'open';
  end if;
  if p_moderator then return null; end if;
  if (select count(*) from public.pack_requests r where r.user_id = p_user and r.sent_at > now() - interval '7 days') >= 2 then
    return 'week';
  end if;
  select count(*) into v_waiting from public.pack_requests r
   where r.state = 'waiting' and not exists (select 1 from public.moderators m where m.user_id = r.user_id);
  -- A request waiting is one the trial still has room to start.
  if v_waiting >= 10 or v_waiting + v_set.started >= v_set.start_limit then
    return 'full';
  end if;
  return null;
end;
$$;
revoke all on function public.pack_request_refusal(uuid, boolean) from public, anon, authenticated;

-- What the wizard's first page shows: { refusal, request }. `request` is the caller's open request,
-- or their latest answer for 14 days.
create or replace function public.pack_request_state()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'refusal', public.pack_request_refusal((select auth.uid()), public.pack_request_admin()),
    'request', (
      select jsonb_build_object('id', r.id, 'state', r.state, 'reason', r.reason, 'pack', (
               select p.name from public.community_packs p where p.lineage = r.pack_lineage and p.state = 'live' limit 1))
      from public.pack_requests r
      where r.user_id = (select auth.uid()) and r.state <> 'cancelled'
        and (r.answered_at is null or r.answered_at > now() - interval '14 days')
      order by r.sent_at desc limit 1));
$$;
revoke all on function public.pack_request_state() from public;
grant execute on function public.pack_request_state() to anon, authenticated;

create or replace function public.pack_request_send(p_show text, p_kinds text[], p_content text, p_look text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_show text := btrim(coalesce(p_show, ''));
  v_content text := btrim(coalesce(p_content, ''));
  v_look text := btrim(coalesce(p_look, ''));
  v_kinds text[] := array(select distinct k from unnest(p_kinds) k order by k);
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to request graphics.';
  end if;
  -- A suspended account, or one that may not publish, admin or not.
  if public.feature_denied('community.publish') then
    raise exception 'Requests are closed right now.';
  end if;
  if char_length(v_show) not between 1 and 400 or char_length(v_content) not between 1 and 800
     or char_length(v_look) not between 1 and 400 then
    raise exception 'Answer all four questions, each in a few sentences.';
  end if;
  if cardinality(v_kinds) not between 1 and 3 or not v_kinds <@ array['lower-third', 'scoreboard', 'timer',
       'starting-screen', 'results-table', 'quiz', 'ticker', 'something-else'] then
    raise exception 'Pick one to three graphics.';
  end if;
  if concat_ws(' ', v_show, v_content, v_look) ~* '(https?://|www\.)' then
    raise exception 'Leave out links. Describe it in words.';
  end if;
  -- One send at a time, so two sent together cannot both take the last place.
  perform 1 from public.pack_request_settings for update;
  case public.pack_request_refusal(v_uid, public.pack_request_admin())
    when 'closed' then raise exception 'Requests are closed right now.';
    when 'open' then raise exception 'You already have an open request.';
    when 'week' then raise exception 'You have sent two requests this week. Try again in a few days.';
    when 'full' then raise exception 'The list is full right now. Try again in a few days.';
    else null;
  end case;
  insert into public.pack_requests (user_id, show_about, kinds, content, look)
  values (v_uid, v_show, v_kinds, v_content, v_look)
  returning pack_requests.id into v_id;
  return v_id;
end;
$$;
revoke all on function public.pack_request_send(text, text[], text, text) from public, anon;
grant execute on function public.pack_request_send(text, text[], text, text) to authenticated;

-- The requester takes a waiting request back: its answers are deleted at once.
create or replace function public.pack_request_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.pack_requests r
     set state = 'cancelled', show_about = null, kinds = null, content = null, look = null
   where r.id = p_id and r.user_id = (select auth.uid()) and r.state = 'waiting';
  if not found then
    raise exception 'We have already started on this request.';
  end if;
end;
$$;
revoke all on function public.pack_request_cancel(uuid) from public, anon;
grant execute on function public.pack_request_cancel(uuid) to authenticated;

-- The admin's list: { open, started, limit, requests }, waiting first, then started, then what was
-- answered in the last week, with the address the answer is emailed to. Null for anyone else.
create or replace function public.pack_request_list()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('open', s.is_open, 'started', s.started, 'limit', s.start_limit, 'requests', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'state', r.state, 'show', r.show_about, 'kinds', r.kinds, 'content', r.content, 'look', r.look,
             'reason', r.reason, 'email', u.email, 'sent_at', r.sent_at, 'started_at', r.started_at, 'answered_at', r.answered_at,
             'pack', (select p.name from public.community_packs p where p.lineage = r.pack_lineage and p.state = 'live' limit 1))
           order by array_position(array['waiting', 'started'], r.state), r.sent_at)
    from public.pack_requests r join auth.users u on u.id = r.user_id
    where r.state in ('waiting', 'started') or r.answered_at > now() - interval '7 days'), '[]'::jsonb))
  from public.pack_request_settings s
  where public.pack_request_admin();
$$;
revoke all on function public.pack_request_list() from public, anon;
grant execute on function public.pack_request_list() to authenticated;

-- The switch.
create or replace function public.pack_request_open(p_open boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.pack_request_admin() then
    raise exception 'Only a NoaCG admin can open or close requests.';
  end if;
  update public.pack_request_settings set is_open = coalesce(p_open, false) where singleton;
end;
$$;
revoke all on function public.pack_request_open(boolean) from public, anon;
grant execute on function public.pack_request_open(boolean) to authenticated;

-- An admin moves a request on: started; declined, with one of the reasons; or ready, with the live
-- pack that answers it.
create or replace function public.pack_request_decide(p_id uuid, p_state text, p_reason text default null, p_pack uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_row public.pack_requests%rowtype;
  v_lineage uuid;
begin
  if not public.pack_request_admin() then
    raise exception 'Only a NoaCG admin can decide on a request.';
  end if;
  -- The settings row first, as in the send: the two lock in one order.
  perform 1 from public.pack_request_settings for update;
  select * into v_row from public.pack_requests r where r.id = p_id for update;
  if not found or v_row.state not in ('waiting', 'started') or (p_state = 'started') <> (v_row.state = 'waiting') and p_state <> 'declined' then
    raise exception 'That request has changed. Open the list again.';
  end if;
  if p_state = 'started' then
    -- A request of an admin's own is a rehearsal and is not counted.
    if not exists (select 1 from public.moderators m where m.user_id = v_row.user_id) then
      update public.pack_request_settings s set started = s.started + 1 where s.singleton and s.started < s.start_limit;
      if not found then
        raise exception 'The trial has started as many requests as it may.';
      end if;
    end if;
    update public.pack_requests r set state = 'started', started_at = now() where r.id = p_id;
  elsif p_state = 'declined' then
    if p_reason is null then
      raise exception 'Pick a reason.';
    end if;
    update public.pack_requests r set state = 'declined', reason = p_reason, answered_at = now() where r.id = p_id;
  elsif p_state = 'ready' then
    select p.lineage into v_lineage from public.community_packs p where p.id = p_pack and p.state = 'live';
    if not found then
      raise exception 'Pick a pack that is on the shelf.';
    end if;
    update public.pack_requests r set state = 'ready', pack_lineage = v_lineage, answered_at = now() where r.id = p_id;
  else
    raise exception 'Unknown decision.';
  end if;
end;
$$;
revoke all on function public.pack_request_decide(uuid, text, text, uuid) from public, anon;
grant execute on function public.pack_request_decide(uuid, text, text, uuid) to authenticated;

-- Nightly: a request goes 90 days after its answer, or 90 days after it was sent when it never got
-- one; what is left of a cancelled one goes after the week its date counts for.
create or replace function public.pack_requests_prune()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_deleted integer;
begin
  delete from public.pack_requests r
   where coalesce(r.answered_at, r.sent_at) < now() - interval '90 days'
      or (r.state = 'cancelled' and r.sent_at < now() - interval '7 days');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.pack_requests_prune() from public, anon, authenticated, service_role;
select cron.schedule('noacg-prune-pack-requests', '43 3 * * *', $$select public.pack_requests_prune()$$);

-- SELF-CHECK, shape: closed to clients, off, and the job is there.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['public.pack_requests', 'public.pack_request_settings'] loop
    if has_table_privilege('anon', v_table, 'select, insert, update, delete')
       or has_table_privilege('authenticated', v_table, 'select, insert, update, delete') then
      raise exception '0196 self-check failed: % is open to a client role', v_table;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.pack_request_send(text, text[], text, text)', 'execute')
     or has_function_privilege('anon', 'public.pack_request_list()', 'execute')
     or has_function_privilege('authenticated', 'public.pack_request_refusal(uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'public.pack_request_admin()', 'execute')
     or has_function_privilege('authenticated', 'public.pack_requests_prune()', 'execute') then
    raise exception '0196 self-check failed: a function is open to a role that must not call it';
  end if;
  if not has_function_privilege('anon', 'public.pack_request_state()', 'execute') then
    raise exception '0196 self-check failed: the state is not readable signed out';
  end if;
  if (select s.is_open from public.pack_request_settings s) is not false then
    raise exception '0196 self-check failed: requests are not off';
  end if;
  if not exists (select 1 from cron.job j where j.jobname = 'noacg-prune-pack-requests' and j.active) then
    raise exception '0196 self-check failed: the nightly job is not scheduled';
  end if;
end;
$$;

-- SELF-CHECK, behaviour: the doors called as a real account, inside a block that always ends by
-- raising, so every row, the switch and the caller's claims are as they were.
do $$
declare
  v_user uuid;
  v_id uuid;
  v_pack uuid;
  v_n integer := 0;
  c_kinds constant text[] := array['quiz', 'timer'];
begin
  select u.id into v_user from auth.users u
   where not exists (select 1 from public.moderators m where m.user_id = u.id)
     and not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
     and (select count(*) from public.community_packs c where c.author_id = u.id and c.state = 'in_review') <= 8
   limit 1;
  if v_user is null then
    raise notice '0196 behaviour self-check skipped: no account on this instance';
    return;
  end if;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    -- An account whose switch is off is refused by design, so it can prove nothing here.
    if public.feature_denied('community.publish') then
      raise notice '0196 behaviour self-check skipped: the account may not publish';
      raise exception '0196 probe done';
    end if;

    begin
      perform public.pack_request_send('A show', c_kinds, 'Names', 'Blue');
    exception when raise_exception then v_n := v_n + 1;
    end;
    if v_n <> 1 then raise exception '0196 self-check failed: a request was taken while they are off'; end if;

    update public.pack_request_settings set is_open = true;
    v_id := public.pack_request_send('A show', c_kinds, 'Names', 'Blue');
    if public.pack_request_state() #>> '{request,state}' is distinct from 'waiting'
       or public.pack_request_state() ->> 'refusal' is distinct from 'open' then
      raise exception '0196 self-check failed: a sent request does not wait, or a second is offered';
    end if;
    if public.pack_request_list() is not null then
      raise exception '0196 self-check failed: an ordinary account reads the list';
    end if;
    perform public.pack_request_cancel(v_id);
    if exists (select 1 from public.pack_requests r where r.id = v_id and num_nonnulls(r.show_about, r.kinds, r.content, r.look) > 0) then
      raise exception '0196 self-check failed: a cancelled request kept an answer';
    end if;
    v_id := public.pack_request_send('A show', c_kinds, 'Names', 'Blue');

    -- The same account made an admin for the moment.
    insert into public.moderators (user_id, note) values (v_user, '0196 self-check');
    if jsonb_array_length(public.pack_request_list() -> 'requests') < 1 then
      raise exception '0196 self-check failed: an admin does not see the request';
    end if;
    perform public.pack_request_decide(v_id, 'started');
    v_pack := public.community_pack_submit('Self-check', 'Self-check pack', 'Self-check',
      '{"format":"noacg-pack","version":1,"name":"x","graphics":[{"name":"A"}]}'::jsonb);
    perform public.community_pack_decide(v_pack, 'live', null);
    perform public.pack_request_decide(v_id, 'ready', null, v_pack);
    if public.pack_request_state() #>> '{request,pack}' is distinct from 'Self-check' then
      raise exception '0196 self-check failed: a ready request does not name its pack';
    end if;

    delete from public.moderators m where m.user_id = v_user;
    if public.pack_request_state() ->> 'refusal' is distinct from 'week' then
      raise exception '0196 self-check failed: a third request in a week is offered';
    end if;

    update public.pack_requests r set answered_at = now() - interval '91 days' where r.id = v_id;
    perform public.pack_requests_prune();
    if exists (select 1 from public.pack_requests r where r.id = v_id) then
      raise exception '0196 self-check failed: an answer past 90 days was kept';
    end if;
    raise exception '0196 probe done';
  exception when raise_exception then
    if sqlerrm <> '0196 probe done' then raise; end if;
  end;
end;
$$;

-- Ordinary timeouts last, so the CLI's ledger insert runs under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '30s';
