set lock_timeout = '2s';
set statement_timeout = '30s';

-- REVIEW ITEMS ARE DELETED AFTER 12 MONTHS (#3436, AC-3 of docs/work-specs/consent-and-review/spec.md).
--
-- WHY. The Privacy Policy says that requests and review records of agent-made graphics are deleted
-- after 12 months (D6). 0158 already deletes an account's items the moment it turns the setting off
-- (D4); nothing deleted an old one from an account that leaves it on.
--
-- public.agent_review_items_prune()   deletes every item older than 12 months, with its brief, and
--                                     answers how many. Run nightly by pg_cron. A later table
--                                     that refers to an item must do so on delete cascade.
--
-- WHO CALLS. The nightly job only, as its owner. No client role and not the service key.
--
-- NOT LIVE PATH. One new function and one job over 0158's table, which no live page touches.
-- Revert: unschedule the job, then drop the function.

create or replace function public.agent_review_items_prune()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_deleted integer;
begin
  delete from public.agent_review_items i where i.created_at < now() - interval '12 months';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.agent_review_items_prune() from public, anon, authenticated, service_role;

select cron.schedule('noacg-prune-agent-review-items', '37 3 * * *', $$select public.agent_review_items_prune()$$);

-- SELF-CHECK. Shape, then behaviour against a real account, in a sub-block that always ends by
-- raising so every row it writes or deletes is as it was: an item past 12 months goes and one within
-- them stays; turning the setting off removes that one too; the graphic both items name stays in
-- the library.
do $$
declare
  v_user uuid;
  v_old uuid := gen_random_uuid();
  v_recent uuid := gen_random_uuid();
  v_left uuid[];
  v_graphic uuid;
begin
  if has_function_privilege('anon', 'public.agent_review_items_prune()', 'execute')
     or has_function_privilege('authenticated', 'public.agent_review_items_prune()', 'execute')
     or has_function_privilege('service_role', 'public.agent_review_items_prune()', 'execute') then
    raise exception '0174 self-check failed: someone other than the nightly job can prune';
  end if;
  if not exists (select 1 from cron.job j where j.jobname = 'noacg-prune-agent-review-items' and j.active) then
    raise exception '0174 self-check failed: the nightly job is not scheduled';
  end if;

  -- An account with something in its library when there is one, so the items name a real record.
  select d.user_id, d.id into v_user, v_graphic from public.documents d limit 1;
  if v_user is null then
    select u.id into v_user from auth.users u limit 1;
  end if;
  if v_user is null then
    raise notice '0174 self-check skipped its behaviour half: no account';
    return;
  end if;

  begin
    insert into public.improvement_consent (user_id, allowed) values (v_user, true);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief, created_at) values
      (v_user, v_old, array[coalesce(v_graphic, gen_random_uuid())], 'a lower third for a school match', now() - interval '12 months 1 day'),
      (v_user, v_recent, array[coalesce(v_graphic, gen_random_uuid())], 'a scoreboard for a school match', now() - interval '12 months' + interval '1 day');

    perform public.agent_review_items_prune();
    select array_agg(i.operation_id) into v_left from public.agent_review_items i
    where i.operation_id in (v_old, v_recent);
    if v_left is distinct from array[v_recent] then
      raise exception '0174 self-check failed: the prune did not remove exactly the item past 12 months';
    end if;

    insert into public.improvement_consent (user_id, allowed) values (v_user, false);
    if exists (select 1 from public.agent_review_items i where i.user_id = v_user) then
      raise exception '0174 self-check failed: turning the setting off left an item';
    end if;
    if v_graphic is not null and not exists (select 1 from public.documents d where d.id = v_graphic) then
      raise exception '0174 self-check failed: the graphic an item named left the library';
    end if;
    raise exception using errcode = 'P0001', message = '0174 probe done';
  exception when raise_exception then
    if sqlerrm <> '0174 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, so the CLI's ledger insert and, on a local stack, the seed step that
-- follows the newest migration run under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '1s';
