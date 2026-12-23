set lock_timeout = '2s';
set statement_timeout = '30s';

-- WHAT BECAME OF A REVIEWED GRAPHIC, AND THE REVIEWER'S DOOR (#3436, AC-4 of
-- docs/work-specs/consent-and-review/spec.md).
--
-- WHY. A review item (0158) holds what the user asked for and which library graphics came of it. A
-- reviewer also has to know what happened next: kept, edited, installed, aired (O2, D5). Most of that
-- can be read at any time. Two facts cannot: a Take is a `control_events` row, pruned after 14 days
-- (0039) and gone at once when its production is deleted or unpublished, and a deleted graphic's
-- record goes some weeks after the delete. So an hourly job writes both down on the item.
--
-- agent_review_items.outcomes   { <library graphic id>: { "firstAiredAt": ..., "removedAt": ... } },
--   each fact only once it is known. It is part of the item, so it leaves with it: when the account
--   turns the setting off (0158) and after 12 months (0174).
--     firstAiredAt   the first Take, after the item was kept, of a copy of the graphic in one of the
--                    account's productions or its teams'. A copy names its library graphic
--                    (`graphicId`), and the log knows a copy by its name only. So two readings can be
--                    wrong: a show aired and deleted within the hour is not seen, and a copy that
--                    took over the name of another graphic aired since then counts as aired. Airing
--                    outside NoaCG is not seen at all.
--     removedAt      when it was deleted from the library. Restoring it takes this away.
--
-- public.agent_review_stamp(item)          writes those facts for one item, or for all of them (null).
-- public.agent_review_item(reviewer, item) how the review command reads an item: the brief, and per
--   graphic its library record and the facts above. It refuses anyone who is not in `admin_users`
--   (0017), and writes every read to `admin_audit_log` (D8): who and which item, never its content.
--   It answers the owner's id, which the command needs to fetch the graphic's own stored files and
--   no one else's, and never shows: a reviewer judges the graphic, not the person.
--
-- WHO CALLS. The service key in a trusted operator session (O6) reads; the hourly job stamps. No
-- client role holds anything.
--
-- NOT LIVE PATH. A column on 0158's table, two functions and a job. The functions only read the
-- library, the productions and the command log; nothing of theirs is locked against a write.
-- Revert: unschedule the job, drop both functions and the column.

alter table public.agent_review_items
  add column if not exists outcomes jsonb not null default '{}'::jsonb;

create or replace function public.agent_review_stamp(p_item uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_stamped integer;
begin
  with graphic as (
    select distinct i.id as item_id, i.user_id, i.created_at, g.document_id,
           i.outcomes -> g.document_id::text as known
      from public.agent_review_items i
      cross join lateral unnest(i.document_ids) as g(document_id)
     where p_item is null or i.id = p_item
  ),
  production as (
    select d.user_id, d.id, d.body -> 'graphics' as pool
      from public.documents d
     where d.kind = 'show' and d.user_id in (select graphic.user_id from graphic where graphic.known ->> 'firstAiredAt' is null)
    union all
    select m.user_id, t.id, t.doc -> 'graphics'
      from public.team_members m
      join public.team_productions t on t.team_id = m.team_id
     where m.user_id in (select graphic.user_id from graphic where graphic.known ->> 'firstAiredAt' is null)
  ),
  copy as (
    select production.user_id, production.id as show_id, c.value ->> 'name' as name, c.value ->> 'graphicId' as document_id
      from production
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(production.pool) = 'array' then production.pool else '[]'::jsonb end) as c(value)
     where c.value ->> 'graphicId' is not null
  ),
  aired as (
    select graphic.item_id, graphic.document_id, min(e.created_at) as at
      from graphic
      join copy on copy.user_id = graphic.user_id and copy.document_id = graphic.document_id::text
      join public.control_events e on e.show_id = copy.show_id and e.graphic = copy.name
     where graphic.known ->> 'firstAiredAt' is null
       and e.msg ->> 't' = 'play' and e.created_at >= graphic.created_at
     group by graphic.item_id, graphic.document_id
  ),
  outcome as (
    select graphic.item_id,
           jsonb_object_agg(graphic.document_id::text, jsonb_strip_nulls(jsonb_build_object(
             'firstAiredAt', coalesce(graphic.known -> 'firstAiredAt', to_jsonb(aired.at)),
             'removedAt', case
               when d.id is null then coalesce(graphic.known -> 'removedAt', to_jsonb(now()))
               when d.deleted then to_jsonb(d.updated_at)
             end))) as outcomes
      from graphic
      left join aired on aired.item_id = graphic.item_id and aired.document_id = graphic.document_id
      left join public.documents d on d.id = graphic.document_id and d.user_id = graphic.user_id
     group by graphic.item_id
  )
  update public.agent_review_items i
     set outcomes = outcome.outcomes
    from outcome
   where i.id = outcome.item_id and i.outcomes is distinct from outcome.outcomes;
  get diagnostics v_stamped = row_count;
  return v_stamped;
end;
$$;

create or replace function public.agent_review_item(p_reviewer uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
  v_item jsonb;
begin
  select a.role into v_role from public.admin_users a where a.user_id = p_reviewer;
  if v_role is null then
    raise exception 'not a listed reviewer' using errcode = '42501';
  end if;

  perform public.agent_review_stamp(p_item);
  select jsonb_build_object(
           'id', i.id, 'owner', i.user_id, 'createdAt', i.created_at, 'brief', i.brief,
           'graphics', (
             select jsonb_agg(jsonb_build_object(
                      'id', g.document_id,
                      'name', d.name,
                      'record', case when d.deleted then null else d.body end,
                      'outcome', i.outcomes -> g.document_id::text,
                      'delivery', case when r.id is not null then jsonb_build_object(
                        'state', r.state, 'productionId', r.production_id, 'at', r.updated_at) end)
                    order by g.place)
               from unnest(i.document_ids) with ordinality as g(document_id, place)
               left join public.documents d on d.id = g.document_id and d.user_id = i.user_id
               left join public.agent_deliveries r
                 on r.kind = 'graphic' and r.resource_id = g.document_id and r.user_id = i.user_id))
    into v_item
    from public.agent_review_items i
   where i.id = p_item;
  if v_item is null then
    return null;
  end if;

  insert into public.admin_audit_log (actor_id, actor_role, action, target_type, target_id, summary)
  values (p_reviewer, v_role, 'review.read', 'review_item', p_item::text, 'read a review item');
  return v_item;
end;
$$;

revoke all on function public.agent_review_stamp(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_review_item(uuid, uuid) from public, anon, authenticated;
grant execute on function public.agent_review_item(uuid, uuid) to service_role;

-- Hourly, because a production deleted after its show takes its Takes with it.
select cron.schedule('noacg-stamp-agent-review-items', '50 * * * *', $$select public.agent_review_stamp()$$);

-- SELF-CHECK. Grants, then both functions CALLED on a real account, in a sub-block that always ends
-- by raising so nothing it writes stays. What needs a production and a Take is not here, because
-- those tables are the live path's: e2e/configured/account.spec.ts walks it.
do $$
declare
  v_user uuid;
  v_role text;
  v_item uuid;
  v_gone uuid := gen_random_uuid();
  v_first jsonb;
  v_read jsonb;
begin
  if has_function_privilege('anon', 'public.agent_review_item(uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_review_item(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.agent_review_stamp(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_review_stamp(uuid)', 'execute')
     or has_function_privilege('service_role', 'public.agent_review_stamp(uuid)', 'execute') then
    raise exception '0175 self-check failed: a role that may not can call a review function';
  end if;

  select u.id into v_user from auth.users u limit 1;
  if v_user is null then
    raise notice '0175 self-check skipped its behaviour half: no account';
    return;
  end if;

  begin
    insert into public.improvement_consent (user_id, allowed) values (v_user, true);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief)
      values (v_user, gen_random_uuid(), array[v_gone], 'a lower third for a school match')
      returning id into v_item;

    perform public.agent_review_stamp(v_item);
    select i.outcomes into v_first from public.agent_review_items i where i.id = v_item;
    if v_first -> v_gone::text ->> 'removedAt' is null or v_first -> v_gone::text ? 'firstAiredAt' then
      raise exception '0175 self-check failed: a graphic that is not in the library reads %', v_first;
    end if;

    begin
      perform public.agent_review_item(gen_random_uuid(), v_item);
      raise exception '0175 self-check failed: someone who is not a reviewer read an item';
    exception when insufficient_privilege then null;
    end;

    select a.role into v_role from public.admin_users a where a.user_id = v_user;
    if v_role is null then
      insert into public.admin_users (user_id, role) values (v_user, 'support');
    end if;
    v_read := public.agent_review_item(v_user, v_item);
    if v_read ->> 'brief' is distinct from 'a lower third for a school match'
       or v_read #>> '{graphics,0,id}' is distinct from v_gone::text
       or v_read #> '{graphics,0,outcome}' is distinct from v_first -> v_gone::text then
      raise exception '0175 self-check failed: a reviewer reads %', v_read;
    end if;
    if not exists (select 1 from public.admin_audit_log l
                    where l.action = 'review.read' and l.target_id = v_item::text and l.actor_id = v_user) then
      raise exception '0175 self-check failed: a read was not logged';
    end if;
    raise exception using errcode = 'P0001', message = '0175 probe done';
  exception when raise_exception then
    if sqlerrm <> '0175 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, so the CLI's ledger insert and, on a local stack, the seed step that
-- follows the newest migration run under them (#3688).
set lock_timeout = '2s';
set statement_timeout = '1s';
