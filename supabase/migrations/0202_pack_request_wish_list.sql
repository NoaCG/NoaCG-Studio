-- PACK REQUESTS BECOME A WISH LIST (docs/work-specs/pack-requests/spec.md): the list takes up to
-- 100 waiting requests, and no longer ends after a number of started ones. One open request per
-- account and two sent in seven days stay as they are (0196).
--
-- pack_request_settings.started and .start_limit are no longer read or counted. They stay, with
-- pack_request_list() still returning them, because a page opened before this lands shows them.
--
-- NOT LIVE PATH. Two function bodies change; signatures, grants and tables do not. No output,
-- production or control page reads them. Revert: run the two bodies from 0196 again; its
-- ten waiting and ten started then count again, from the `started` this file stopped counting.
set lock_timeout = '2s';
set statement_timeout = '30s';

create or replace function public.pack_request_refusal(p_user uuid, p_moderator boolean)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not p_moderator and ((select s.is_open from public.pack_request_settings s) is not true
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
  if (select count(*) from public.pack_requests r
       where r.state = 'waiting' and not exists (select 1 from public.moderators m where m.user_id = r.user_id)) >= 100 then
    return 'full';
  end if;
  return null;
end;
$$;
revoke all on function public.pack_request_refusal(uuid, boolean) from public, anon, authenticated;

create or replace function public.pack_request_decide(p_id uuid, p_state text, p_reason text default null, p_pack uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_row public.pack_requests%rowtype;
  v_lineage uuid;
begin
  if not public.pack_request_admin() then
    raise exception 'Only a NoaCG admin can decide on a request.';
  end if;
  select * into v_row from public.pack_requests r where r.id = p_id for update;
  if not found or v_row.state not in ('waiting', 'started') or (p_state = 'started') <> (v_row.state = 'waiting') and p_state <> 'declined' then
    raise exception 'That request has changed. Open the list again.';
  end if;
  if p_state = 'started' then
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

-- SELF-CHECK. Each probe runs inside a block that always ends by raising, so the switch, the counts,
-- every row and the caller's claims are as they were.
do $$
begin
  if has_function_privilege('authenticated', 'public.pack_request_refusal(uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'public.pack_request_decide(uuid, text, text, uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.pack_request_decide(uuid, text, text, uuid)', 'execute') then
    raise exception '0202 self-check failed: a function is open to the wrong role';
  end if;
  begin
    update public.pack_request_settings set is_open = true, started = start_limit;
    if public.pack_request_refusal(null, false) = 'closed' then
      raise exception '0202 self-check failed: the list still ends after a number of started requests';
    end if;
    update public.pack_request_settings set is_open = false;
    if public.pack_request_refusal(null, false) is distinct from 'closed' then
      raise exception '0202 self-check failed: the switch does not close the list';
    end if;
    raise exception '0202 probe done';
  exception when raise_exception then
    if sqlerrm <> '0202 probe done' then raise; end if;
  end;
end;
$$;

-- A request taken through its steps as an admin, with the old limit reached.
do $$
declare
  v_user uuid;
  v_id uuid;
begin
  select u.id into v_user from auth.users u
   where not exists (select 1 from public.moderators m where m.user_id = u.id)
     and not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
     and not exists (select 1 from public.pack_requests r where r.user_id = u.id and r.state in ('waiting', 'started'))
   limit 1;
  if v_user is null then
    raise notice '0202 decide self-check skipped: no account on this instance';
    return;
  end if;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    update public.pack_request_settings set started = start_limit;
    insert into public.pack_requests (user_id, show_about, kinds, content, look)
    values (v_user, 'A show', array['something-else'], 'Names', 'Blue') returning id into v_id;
    begin
      perform public.pack_request_decide(v_id, 'started');
      raise exception '0202 self-check failed: an ordinary account decided';
    exception when raise_exception then
      if sqlerrm not like 'Only a NoaCG admin%' then raise; end if;
    end;
    insert into public.moderators (user_id, note) values (v_user, '0202 self-check');
    perform public.pack_request_decide(v_id, 'started');
    perform public.pack_request_decide(v_id, 'declined', 'other');
    if not exists (select 1 from public.pack_requests r
                    where r.id = v_id and r.state = 'declined' and r.started_at is not null and r.answered_at is not null) then
      raise exception '0202 self-check failed: a request did not go from waiting through started to declined';
    end if;
    raise exception '0202 probe done';
  exception when raise_exception then
    if sqlerrm <> '0202 probe done' then raise; end if;
  end;
end;
$$;

-- Ordinary timeouts last, so the CLI's ledger insert runs under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '30s';
