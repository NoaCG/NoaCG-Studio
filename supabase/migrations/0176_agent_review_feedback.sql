set lock_timeout = '2s';
set statement_timeout = '30s';

-- WHAT REVIEWERS THINK OF AN AGENT-MADE GRAPHIC (#3436, AC-5 of
-- docs/work-specs/consent-and-review/spec.md).
--
-- WHY. Reviewers judge the look and the use of what agents made (O3), and that becomes recipe and
-- skill changes. A verdict that names the change it led to is how the loop is followed (D7).
--
-- public.agent_review_feedback   one per time a reviewer judged an item
--   item_id       the review item, on delete cascade: a note is about the user's graphic, so it goes
--                 when the account turns the setting off (0158) and after 12 months (0174)
--   reviewer_id   who judged; null once that account is gone
--   look          good, fixable or poor: the look
--   use           the same three: layout, how the graphics combine, what the operator had to do
--   note          up to 2000 characters. It may describe the user's graphic, so it stays here
--   answered_by   the public change this led to: a pull request, issue or commit of this repository.
--                 Never the note's text (D7)
--
-- public.agent_review_list(reviewer, type, before, limit)          items, newest first; no brief
-- public.agent_review_judge(reviewer, item, look, use, note)       record a judgement
-- public.agent_review_answer(reviewer, feedback, url)              link it to the change
-- 0175's agent_review_item now also answers the item's feedback. Every one of them refuses anyone
-- who is not in `admin_users`, and logs what it read or changed in `admin_audit_log` (D8), without
-- any content.
--
-- WHO CALLS. The service key in a trusted operator session (O6). No client role holds anything.
--
-- NOT LIVE PATH. A new table and functions; no page calls them.
-- Revert: drop the functions and the table, and restore agent_review_item from 0175.

create table if not exists public.agent_review_feedback (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.agent_review_items (id) on delete cascade,
  reviewer_id uuid references auth.users (id) on delete set null,
  look        text not null check (look in ('good', 'fixable', 'poor')),
  use         text not null check (use in ('good', 'fixable', 'poor')),
  note        text not null default '' check (char_length(note) <= 2000),
  answered_by text check (answered_by ~ '^https://github\.com/NoaCG/NoaCG-Studio/(pull|issues|commit)/[0-9a-f]+$'),
  created_at  timestamptz not null default now()
);
create index if not exists agent_review_feedback_item on public.agent_review_feedback (item_id, created_at);
create index if not exists agent_review_feedback_reviewer on public.agent_review_feedback (reviewer_id);
create index if not exists agent_review_items_newest on public.agent_review_items (created_at desc, id desc);

alter table public.agent_review_feedback enable row level security;
-- Reached through the functions only, by the service key included.
revoke all on table public.agent_review_feedback from public, anon, authenticated, service_role;

-- The reviewer's role, or a refusal. Every function below starts with it.
create or replace function public.agent_review_role(p_reviewer uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text;
begin
  select a.role into v_role from public.admin_users a where a.user_id = p_reviewer;
  if v_role is null then
    raise exception 'not a listed reviewer' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

create or replace function public.agent_review_list(
  p_reviewer uuid, p_type text default null, p_before timestamptz default null, p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'createdAt', x.created_at, 'types', x.types, 'outcomes', x.outcomes,
           'feedback', (select count(*) from public.agent_review_feedback f where f.item_id = x.id),
           'unanswered', (select count(*) from public.agent_review_feedback f where f.item_id = x.id and f.answered_by is null))
         order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_items
    from (
      select i.id, i.created_at, i.outcomes, t.types
        from public.agent_review_items i
        cross join lateral (
          select coalesce(jsonb_agg(case when d.id is null then 'deleted' else coalesce(d.body ->> 'type', 'untyped') end order by g.place), '[]'::jsonb) as types
            from unnest(i.document_ids) with ordinality as g(document_id, place)
            left join public.documents d on d.id = g.document_id and d.user_id = i.user_id and not d.deleted
        ) t
       where (p_type is null or t.types ? p_type) and (p_before is null or i.created_at < p_before)
       order by i.created_at desc, i.id desc
       limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x;
  insert into public.admin_audit_log (actor_id, actor_role, action, target_type, summary)
  values (p_reviewer, v_role, 'review.list', 'review_item', 'listed review items');
  return v_items;
end;
$$;

create or replace function public.agent_review_judge(p_reviewer uuid, p_item uuid, p_look text, p_use text, p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_id uuid;
begin
  insert into public.agent_review_feedback (item_id, reviewer_id, look, use, note)
  select i.id, p_reviewer, p_look, p_use, btrim(coalesce(p_note, ''))
    from public.agent_review_items i where i.id = p_item
  returning id into v_id;
  if v_id is not null then
    insert into public.admin_audit_log (actor_id, actor_role, action, target_type, target_id, summary)
    values (p_reviewer, v_role, 'review.judge', 'review_item', p_item::text, 'judged a review item');
  end if;
  return v_id;
end;
$$;

create or replace function public.agent_review_answer(p_reviewer uuid, p_feedback uuid, p_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
begin
  update public.agent_review_feedback f set answered_by = p_url where f.id = p_feedback;
  if not found then
    return false;
  end if;
  insert into public.admin_audit_log (actor_id, actor_role, action, target_type, target_id, summary)
  values (p_reviewer, v_role, 'review.answer', 'review_feedback', p_feedback::text, 'linked feedback to a change');
  return true;
end;
$$;

-- 0175's body, with the shared refusal and the feedback on the item.
create or replace function public.agent_review_item(p_reviewer uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_item jsonb;
begin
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
                 on r.kind = 'graphic' and r.resource_id = g.document_id and r.user_id = i.user_id),
           'feedback', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'id', f.id, 'createdAt', f.created_at, 'look', f.look, 'use', f.use, 'note', f.note,
                      'answeredBy', f.answered_by) order by f.created_at), '[]'::jsonb)
               from public.agent_review_feedback f where f.item_id = i.id))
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

revoke all on function public.agent_review_role(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_review_list(uuid, text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.agent_review_judge(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.agent_review_answer(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.agent_review_list(uuid, text, timestamptz, integer) to service_role;
grant execute on function public.agent_review_judge(uuid, uuid, text, text, text) to service_role;
grant execute on function public.agent_review_answer(uuid, uuid, text) to service_role;

-- SELF-CHECK. Grants, then each function CALLED on a real account, in a sub-block that always ends
-- by raising so nothing it writes stays: someone not listed is refused by every one of them; a
-- judgement is recorded, read back, linked and counted; turning the setting off takes it.
do $$
declare
  v_user uuid;
  v_nobody uuid := gen_random_uuid();
  v_item uuid;
  v_feedback uuid;
  v_read jsonb;
  v_call text;
begin
  foreach v_call in array array['agent_review_role(uuid)', 'agent_review_item(uuid, uuid)',
    'agent_review_list(uuid, text, timestamptz, integer)', 'agent_review_judge(uuid, uuid, text, text, text)',
    'agent_review_answer(uuid, uuid, text)'] loop
    if has_function_privilege('anon', 'public.' || v_call, 'execute')
       or has_function_privilege('authenticated', 'public.' || v_call, 'execute') then
      raise exception '0176 self-check failed: a client can call %', v_call;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.agent_review_feedback', 'select')
     or has_table_privilege('authenticated', 'public.agent_review_feedback', 'select')
     or has_table_privilege('service_role', 'public.agent_review_feedback', 'select')
     or not (select relrowsecurity from pg_class where oid = 'public.agent_review_feedback'::regclass) then
    raise exception '0176 self-check failed: feedback can be read past the reviewer check';
  end if;

  select u.id into v_user from auth.users u limit 1;
  if v_user is null then
    raise notice '0176 self-check skipped its behaviour half: no account';
    return;
  end if;

  begin
    insert into public.improvement_consent (user_id, allowed) values (v_user, true);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief)
      values (v_user, gen_random_uuid(), array[gen_random_uuid()], 'a lower third for a school match')
      returning id into v_item;

    foreach v_call in array array[
      format('select public.agent_review_item(%L, %L)', v_nobody, v_item),
      format('select public.agent_review_list(%L)', v_nobody),
      format('select public.agent_review_judge(%L, %L, ''good'', ''good'')', v_nobody, v_item),
      format('select public.agent_review_answer(%L, %L, null)', v_nobody, v_item)] loop
      begin
        execute v_call;
        raise exception '0176 self-check failed: someone who is not a reviewer ran %', v_call;
      exception when insufficient_privilege then null;
      end;
    end loop;

    if not exists (select 1 from public.admin_users a where a.user_id = v_user) then
      insert into public.admin_users (user_id, role) values (v_user, 'support');
    end if;
    v_feedback := public.agent_review_judge(v_user, v_item, 'good', 'poor', ' the clock is hard to reach ');
    if not public.agent_review_answer(v_user, v_feedback, 'https://github.com/NoaCG/NoaCG-Studio/pull/1') then
      raise exception '0176 self-check failed: feedback could not be linked to a change';
    end if;
    v_read := public.agent_review_item(v_user, v_item) #> '{feedback,0}';
    if v_read ->> 'look' is distinct from 'good' or v_read ->> 'use' is distinct from 'poor'
       or v_read ->> 'note' is distinct from 'the clock is hard to reach'
       or v_read ->> 'answeredBy' is distinct from 'https://github.com/NoaCG/NoaCG-Studio/pull/1' then
      raise exception '0176 self-check failed: feedback reads back as %', v_read;
    end if;
    select x.value into v_read from jsonb_array_elements(public.agent_review_list(v_user, null, null, 200)) as x(value)
     where x.value ->> 'id' = v_item::text;
    if v_read ->> 'feedback' is distinct from '1' or v_read ->> 'unanswered' is distinct from '0' or v_read ? 'brief' then
      raise exception '0176 self-check failed: the list shows %', v_read;
    end if;

    insert into public.improvement_consent (user_id, allowed) values (v_user, false);
    if exists (select 1 from public.agent_review_feedback f where f.id = v_feedback) then
      raise exception '0176 self-check failed: turning the setting off left feedback';
    end if;
    raise exception using errcode = 'P0001', message = '0176 probe done';
  exception when raise_exception then
    if sqlerrm <> '0176 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, with room for the ledger row of a file this size (supabase/AGENTS.md,
-- "A large file leaves the ledger insert room").
set lock_timeout = '2s';
set statement_timeout = '1s';
