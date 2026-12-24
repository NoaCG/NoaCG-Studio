set lock_timeout = '2s';
set statement_timeout = '30s';

-- ONE GRAPHIC, SHARED WITH NOACG ON PURPOSE (#3436, AC-6 of docs/work-specs/consent-and-review/spec.md).
--
-- WHY. A user can show NoaCG a graphic whatever the account setting says (O4). A share is its own
-- consent, for that graphic only, and is withdrawn for that graphic only (D4).
--
-- A share is a review item, so the review command lists, shows and judges it like any other, and it
-- goes after 12 months (0174), with its feedback (0176):
--   agent_review_items.shared   the graphic's record as it was when shared; null on every other item
--   operation_id                the graphic's id, so 0158's unique key allows one share a graphic
--   document_ids                empty: the item does not follow the user's own graphic, so 0175 records
--                               nothing of what became of it, which only the account setting allows
--   brief                       the user's note, or a line that says there is none
-- The record names its images by their place in the user's own storage, as the library's does.
--
-- public.review_share(graphic, version, note)   copy the caller's own graphic; answers when it was
--                                       shared, or null when the cloud does not hold that graphic at
--                                       that version (its `updatedAt`), so an edit the page has not
--                                       managed to save is never shared as an older one. A graphic
--                                       already shared is left as it is. At most 50 an account (54000)
-- public.review_share_state(graphic)   when the caller shared it, or null
-- public.review_unshare(graphic)       delete the copy and everything written about it
-- public.review_shares_prune()         delete the shares of graphics their owner has deleted, hourly
--
-- The account setting no longer decides about a shared item: 0158's triggers let one in while the
-- setting is off, and leave it when the setting is turned off. 0176's list and item answer it. 0177's
-- monthly draw is of agent-made graphics, so it leaves shared ones out.
--
-- WHO CALLS. A signed-in account, for its own graphics; the hourly job. Reviewers as before.
--
-- NOT LIVE PATH. A column on 0158's table and functions; `documents` is read, never locked or changed.
-- Revert: unschedule the job, drop the four functions, delete the shared items, restore the two
-- trigger functions from 0158, the two readers from 0176 and the draw from 0177, then drop the column.

alter table public.agent_review_items add column if not exists shared jsonb;

create or replace function public.agent_review_items_consented()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.shared is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('agent_review_items:' || new.user_id::text, 0));
  if not public.improvement_consent_on(new.user_id) then
    return null;
  end if;
  return new;
end;
$$;

create or replace function public.improvement_consent_withdrawn()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.allowed then
    perform pg_advisory_xact_lock(hashtextextended('agent_review_items:' || new.user_id::text, 0));
    delete from public.agent_review_items i where i.user_id = new.user_id and i.shared is null;
  end if;
  return null;
end;
$$;

create or replace function public.review_share(p_graphic uuid, p_version text, p_note text default '')
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_note text := btrim(coalesce(p_note, ''));
  v_at timestamptz;
begin
  if v_user is null or public.is_suspended() then
    raise exception 'sign in to share a graphic' using errcode = '42501';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'the note is longer than 500 characters' using errcode = '22001';
  end if;
  -- Two shares at once must not both count 49.
  perform pg_advisory_xact_lock(hashtextextended('agent_review_items:' || v_user::text, 0));
  v_at := public.review_share_state(p_graphic);
  if v_at is not null then
    return v_at;
  end if;
  if (select count(*) from public.agent_review_items i where i.user_id = v_user and i.shared is not null) >= 50 then
    raise exception 'too many shared graphics' using errcode = '54000';
  end if;
  insert into public.agent_review_items (user_id, operation_id, document_ids, brief, shared)
  select v_user, d.id, '{}', coalesce(nullif(v_note, ''), '(shared without a note)'), d.body
    from public.documents d
   where d.id = p_graphic and d.user_id = v_user and d.kind = 'graphic' and not d.deleted
     and d.body ->> 'updatedAt' = p_version
  returning created_at into v_at;
  return v_at;
end;
$$;

create or replace function public.review_share_state(p_graphic uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select i.created_at from public.agent_review_items i
   where i.user_id = (select auth.uid()) and i.operation_id = p_graphic and i.shared is not null;
$$;

create or replace function public.review_unshare(p_graphic uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.agent_review_items i
   where i.user_id = (select auth.uid()) and i.operation_id = p_graphic and i.shared is not null;
$$;

create or replace function public.review_shares_prune()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_deleted integer;
begin
  delete from public.agent_review_items i
   where i.shared is not null and not exists (
     select 1 from public.documents d where d.id = i.operation_id and d.user_id = i.user_id and not d.deleted);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- 0176's two readers, with a shared item answered from its copy.
create or replace function public.agent_review_list(
  p_reviewer uuid, p_type text default null, p_before timestamptz default null, p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'createdAt', x.created_at, 'types', x.types, 'shared', x.shared, 'outcomes', x.outcomes,
           'feedback', (select count(*) from public.agent_review_feedback f where f.item_id = x.id),
           'unanswered', (select count(*) from public.agent_review_feedback f where f.item_id = x.id and f.answered_by is null))
         order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_items
    from (
      select i.id, i.created_at, i.outcomes, i.shared is not null as shared, t.types
        from public.agent_review_items i
        cross join lateral (
          select case when i.shared is not null then jsonb_build_array(coalesce(i.shared ->> 'type', 'untyped')) else coalesce(jsonb_agg(case when d.id is null then 'deleted' else coalesce(d.body ->> 'type', 'untyped') end order by g.place), '[]'::jsonb) end as types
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

create or replace function public.agent_review_item(p_reviewer uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_item jsonb;
begin
  perform public.agent_review_stamp(p_item);
  select jsonb_build_object(
           'id', i.id, 'owner', i.user_id, 'createdAt', i.created_at, 'brief', i.brief,
           'shared', i.shared is not null,
           'graphics', case when i.shared is not null then jsonb_build_array(jsonb_build_object(
             'id', i.operation_id, 'name', i.shared ->> 'name', 'record', i.shared)) else (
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
                 on r.kind = 'graphic' and r.resource_id = g.document_id and r.user_id = i.user_id) end,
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

-- 0177's draw, without the shared items.
create or replace function public.agent_review_sample(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := date_trunc('month', p_now at time zone 'UTC') at time zone 'UTC';
  v_since timestamptz := (date_trunc('month', p_now at time zone 'UTC') - interval '1 month') at time zone 'UTC';
  v_marked integer;
begin
  -- Two runs at once must not each draw 20.
  perform pg_advisory_xact_lock(hashtextextended('agent_review_sample', 0));
  if exists (select 1 from public.agent_review_items i
              where i.created_at >= v_since and i.created_at < v_until and i.sampled_at is not null) then
    return 0;
  end if;
  with typed as (
    select i.id, (
        select d.body ->> 'type' from unnest(i.document_ids) with ordinality as g(document_id, place)
          join public.documents d on d.id = g.document_id and d.user_id = i.user_id and not d.deleted
         order by g.place limit 1) as type
      from public.agent_review_items i
     where i.created_at >= v_since and i.created_at < v_until and i.shared is null
  ), turns as (
    select t.id, t.type, row_number() over (partition by t.type order by random()) as turn from typed t
  ), drawn as (
    select t.id from turns t order by (t.type is null), t.turn, random() limit 20
  )
  update public.agent_review_items i set sampled_at = p_now from drawn where i.id = drawn.id;
  get diagnostics v_marked = row_count;
  return v_marked;
end;
$$;

revoke all on function public.review_share(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.review_share_state(uuid) from public, anon, authenticated, service_role;
revoke all on function public.review_unshare(uuid) from public, anon, authenticated, service_role;
revoke all on function public.review_shares_prune() from public, anon, authenticated, service_role;
grant execute on function public.review_share(uuid, text, text) to authenticated;
grant execute on function public.review_share_state(uuid) to authenticated;
grant execute on function public.review_unshare(uuid) to authenticated;

select cron.schedule('noacg-prune-graphic-shares', '25 * * * *', $$select public.review_shares_prune()$$);

-- SELF-CHECK. Grants and the job, then a real graphic's share as its owner, in a sub-block that always
-- ends by raising so nothing it writes stays: kept with the setting off and after it is turned off,
-- one a graphic, seen by nobody else, gone when it is withdrawn.
do $$
declare
  v_user uuid;
  v_graphic uuid;
  v_version text;
  v_at timestamptz;
begin
  if has_function_privilege('anon', 'public.review_share(uuid, text, text)', 'execute')
     or has_function_privilege('anon', 'public.review_share_state(uuid)', 'execute')
     or has_function_privilege('anon', 'public.review_unshare(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.review_shares_prune()', 'execute')
     or not has_function_privilege('authenticated', 'public.review_share(uuid, text, text)', 'execute') then
    raise exception '0178 self-check failed: the wrong role can share or prune';
  end if;
  if not exists (select 1 from cron.job j where j.jobname = 'noacg-prune-graphic-shares' and j.active) then
    raise exception '0178 self-check failed: the hourly job is not scheduled';
  end if;

  select d.user_id, d.id, d.body ->> 'updatedAt' into v_user, v_graphic, v_version from public.documents d
   where d.kind = 'graphic' and not d.deleted and d.body ->> 'updatedAt' is not null
     and not exists (select 1 from public.user_accounts a where a.user_id = d.user_id and a.state = 'suspended') limit 1;
  if v_user is null then
    raise notice '0178 self-check skipped its behaviour half: no graphic';
    return;
  end if;

  begin
    insert into public.improvement_consent (user_id, allowed) values (v_user, false);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    if public.review_share(v_graphic, 'another version', '') is not null then
      raise exception '0178 self-check failed: a version the cloud does not hold was shared';
    end if;
    v_at := public.review_share(v_graphic, v_version, 'a strap for a match');
    if v_at is null or public.review_share_state(v_graphic) is distinct from v_at
       or public.review_share(v_graphic, v_version, 'again') is distinct from v_at then
      raise exception '0178 self-check failed: a share was not kept once, with the setting off';
    end if;
    insert into public.improvement_consent (user_id, allowed) values (v_user, true), (v_user, false);
    perform public.review_shares_prune();
    if public.review_share_state(v_graphic) is null then
      raise exception '0178 self-check failed: the account setting or the prune took a share';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
    perform public.review_unshare(v_graphic);
    if public.review_share_state(v_graphic) is not null or public.review_share(v_graphic, v_version, '') is not null then
      raise exception '0178 self-check failed: someone else saw or shared the graphic';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    if public.review_share_state(v_graphic) is distinct from v_at then
      raise exception '0178 self-check failed: someone else withdrew the share';
    end if;
    perform public.review_unshare(v_graphic);
    if public.review_share_state(v_graphic) is not null then
      raise exception '0178 self-check failed: withdrawing left the share';
    end if;
    raise exception using errcode = 'P0001', message = '0178 probe done';
  exception when raise_exception then
    if sqlerrm <> '0178 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, with room for the ledger row of a file this size (supabase/AGENTS.md,
-- "A large file leaves the ledger insert room").
set lock_timeout = '2s';
set statement_timeout = '1s';
