-- live-path change: control_data_apply and control_data_pause_by_slug preserve paused feed deletions in the held tree; private marker storage and authenticated restore RPCs
--
-- An operator edit under a branch the feed deletes while paused still airs immediately. It
-- cannot implicitly recreate the branch in the held tree. A restore at the exact branch path
-- copies the latest on-air branch into the held tree, under the usual production row lock.
--
-- This is additive: existing RPC signatures, grants, receipts, and command budgets remain.
-- Pause already in progress is protected by comparing the live and held trees; restore choices
-- come from feed deletions recorded after this migration. The existing direct list press at
-- a deleted field's own path keeps its semantics.
--
-- Revert in a later migration by restoring the 0152 apply and 0100 Pause bodies, then removing
-- the two restore RPCs, their internal helpers and the private marker table.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create table public.control_data_paused_deletions (
  show_id uuid primary key,
  branches jsonb not null
);
alter table public.control_data_paused_deletions enable row level security;

-- The keys of this private map are JSON arrays of path segments (dotted keys stay literal).
-- Every token identifies one feed deletion of an existing object or list, including a branch
-- that only existed in the paused feed. Keep a marker while its parent still exists and the
-- exact path remains absent. A new deletion of a parent subsumes all markers within it.
create function public.production_data_record_deletions(
  p_branches jsonb, p_air jsonb, p_before jsonb, p_after jsonb, p_patch jsonb
) returns jsonb language sql volatile set search_path = '' as $$
  with recursive paths(at, patch) as (
    select '{}'::text[], p_patch
    union all
    select w.at || e.key, e.value from paths w
      cross join lateral jsonb_each(case when jsonb_typeof(w.patch) = 'object' then w.patch else '{}'::jsonb end) e
  ),
  prior as (
    select e.key, e.value as token, array(select jsonb_array_elements_text(e.key::jsonb)) as at
      from jsonb_each(p_branches) e
  ),
  removed as (
    select k.key, coalesce(case when p_before #> w.at is null then p_branches->k.key end,
                           to_jsonb(gen_random_uuid())) as token
      from paths w
      cross join lateral (select to_jsonb(w.at)::text as key) k
      where w.patch = 'null'::jsonb and (
        jsonb_typeof(p_before #> w.at) in ('object', 'array')
        or jsonb_typeof(p_air #> w.at) in ('object', 'array')
        or p_branches ? k.key)
  )
  select coalesce(jsonb_object_agg(b.key, b.token), '{}'::jsonb)
    from (
      select key, token from removed
      union all
      select p.key, p.token from prior p
        where p_after #> p.at is null
          and not exists (select 1 from removed r where r.key = p.key)
          and not exists (
            select 1 from generate_series(1, cardinality(p.at) - 1) i
              where jsonb_typeof(p_after #> p.at[1:i]) is distinct from 'object')
    ) b;
$$;
revoke all on function public.production_data_record_deletions(jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- Filter the copy of the operator patch used for the held tree only. An absent branch with an
-- on-air object/list also covers a Pause already in progress when this migration applies.
-- A scalar or a whole list at its own path remains that path's own write. An object merge below
-- a deleted path cannot recreate it, even when the path had not previously been on air.
create function public.production_data_paused_patch(
  p_patch jsonb, p_pending jsonb, p_air jsonb, p_deleted jsonb, p_at text[] default '{}'
) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_key text;
  v_value jsonb;
  v_child jsonb;
begin
  for v_key, v_value in select e.key, e.value from jsonb_each(p_patch) e loop
    if jsonb_typeof(v_value) = 'object' then
      continue when jsonb_typeof(p_pending) = 'object' and p_pending->v_key is null and (
        p_deleted ? (to_jsonb(p_at || v_key)::text)
        or jsonb_typeof(p_air->v_key) in ('object', 'array'));
      v_child := public.production_data_paused_patch(
        v_value, p_pending->v_key, p_air->v_key, p_deleted, p_at || v_key);
      continue when v_value <> '{}'::jsonb and v_child = '{}'::jsonb;
      v_value := v_child;
    end if;
    v_result := v_result || jsonb_build_object(v_key, v_value);
  end loop;
  return v_result;
end $$;
revoke all on function public.production_data_paused_patch(jsonb, jsonb, jsonb, jsonb, text[])
  from public, anon, authenticated, service_role;

create or replace function public.control_data_apply(p_show uuid, p_patch jsonb, p_src text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_bindings jsonb;
  v_paused boolean;
  v_pending_tree jsonb;
  v_next_pending jsonb;
  v_deleted jsonb;
  v_next_deleted jsonb;
  v_pending_patch jsonb;
  v_scalar_patch jsonb;
  v_held jsonb;
  v_received timestamptz;
  v_recent int;
  v_ingest int;
  v_graphic text;
  v_changes jsonb;
  v_changed jsonb;
  v_id bigint;
  v_writes jsonb := '[]'::jsonb;
  v_pending int;
  v_list record;
  v_bound text[];
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'not a data patch';
  end if;
  -- 'sheet' is the server tick (0097): its rows ride the ordinary 50-per-5-s cap, never the feed's
  -- ingest budget, like the operator's.
  if p_src is null or p_src not in ('api', 'operator', 'sheet') then
    raise exception 'unknown data source';
  end if;
  -- NO KEY UPDATE serialises two feeds (or a feed and an operator) racing on the same production
  -- exactly as FOR UPDATE did, and lets a Take's KEY SHARE through (0071).
  select s.owner_id, s.data, s.bindings, s.data_paused, s.data_pending, s.data_held, s.data_received_at
    into v_owner_id, v_before, v_bindings, v_paused, v_pending_tree, v_held, v_received
    from public.control_shows s
    where s.id = p_show
    for no key update;
  if v_owner_id is null then raise exception 'unknown production'; end if;
  if public.feature_denied_for(v_owner_id, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;

  if v_paused then
    select coalesce((
      select d.branches from public.control_data_paused_deletions d where d.show_id = p_show
    ), '{}'::jsonb) into v_deleted;
  end if;

  -- PAUSED, THE API: into the API's own tree, nothing on air (0100). A held /update for a field
  -- this patch moves is superseded by it.
  if v_paused and p_src = 'api' then
    v_pending_tree := coalesce(v_pending_tree, v_before, '{}'::jsonb);
    v_after := public.jsonb_merge_patch(v_pending_tree, p_patch);
    if v_deleted <> '{}'::jsonb or jsonb_path_exists(p_patch, 'strict $.** ? (@ == null)') then
      v_next_deleted := public.production_data_record_deletions(v_deleted, v_before, v_pending_tree, v_after, p_patch);
      if v_next_deleted is distinct from v_deleted then
        if v_next_deleted = '{}'::jsonb then
          delete from public.control_data_paused_deletions d where d.show_id = p_show;
        else
          insert into public.control_data_paused_deletions (show_id, branches)
            values (p_show, v_next_deleted)
            on conflict (show_id) do update set branches = excluded.branches;
        end if;
      end if;
    end if;
    update public.control_shows s
       set data_pending = v_after,
           data_held = public.production_data_held_without(v_held, public.production_data_addressed(p_patch, v_bindings)),
           data_received_at = now()
     where s.id = p_show;
    return jsonb_build_object('data', v_after, 'writes', '[]'::jsonb, 'paused', true);
  end if;

  v_after := public.jsonb_merge_patch(coalesce(v_before, '{}'::jsonb), p_patch);
  v_changes := public.production_data_changes(v_after, v_before, v_bindings);
  select count(*) into v_pending from jsonb_object_keys(v_changes);

  if v_pending > 0 then
    select count(*), count(*) filter (where e.msg->>'src' = 'api')
      into v_recent, v_ingest
      from public.control_events e
      where e.show_id = p_show and e.created_at > now() - interval '5 seconds';
    if v_recent + v_pending > 50 then
      raise exception 'too many commands — slow down' using errcode = 'check_violation';
    end if;
    if p_src = 'api' and v_ingest + v_pending > 25 then
      raise exception 'data budget spent — the operator keeps priority' using errcode = 'check_violation';
    end if;
  end if;

  if v_paused then
    -- An operator write while the API is paused: it airs as usual, joins the API's tree so the
    -- last value wins at Resume, and supersedes any held /update for the fields it names (outside
    -- a list, a press of the value air already shows still comes after the API's). A list joins by
    -- the leaves the write moved, where the API's tree still holds them, so the API's other values
    -- stay (0152).
    v_pending_tree := coalesce(v_pending_tree, v_before, '{}'::jsonb);
    v_pending_patch := public.production_data_paused_patch(p_patch, v_pending_tree, v_before, v_deleted);
    v_scalar_patch := public.production_data_without_lists(p_patch);
    v_next_pending := public.jsonb_merge_patch(v_pending_tree,
      case when v_pending_patch = p_patch then v_scalar_patch
           else public.production_data_without_lists(v_pending_patch) end);
    v_held := public.production_data_held_without(v_held,
      public.production_data_addressed(v_scalar_patch, v_bindings));
    v_bound := array(
      select f.value
      from jsonb_each(case when jsonb_typeof(v_bindings) = 'object' then v_bindings else '{}'::jsonb end) g
      cross join lateral jsonb_each_text(case when jsonb_typeof(g.value) = 'object' then g.value else '{}'::jsonb end) f);
    for v_list in select l.w_at, l.w_value, l.w_whole
                    from public.production_data_list_writes(v_before, p_patch, v_bound) l loop
      if v_list.w_whole then
        if v_pending_patch #> v_list.w_at is not null then
          v_next_pending := public.jsonb_merge_patch(v_next_pending,
            public.production_data_nested(v_list.w_at, v_list.w_value));
        end if;
      elsif public.production_data_holds(v_next_pending, v_list.w_at) then
        v_next_pending := public.production_data_set_path(v_next_pending, v_list.w_at, v_list.w_value);
      end if;
      v_held := public.production_data_held_without(v_held,
        public.production_data_addressed(public.production_data_nested(v_list.w_at, 'null'::jsonb), v_bindings));
    end loop;
    update public.control_shows s
       set data = v_after,
           data_pending = v_next_pending,
           data_held = v_held
     where s.id = p_show;
  elsif v_after is distinct from v_before
        or (p_src = 'api' and (v_received is null or v_received < now() - interval '1 second')) then
    update public.control_shows s
       set data = v_after,
           data_received_at = case when p_src = 'api' then now() else s.data_received_at end
     where s.id = p_show;
  end if;

  for v_graphic, v_changed in select key, value from jsonb_each(v_changes) loop
    insert into public.control_events (show_id, graphic, msg)
      values (p_show, v_graphic, jsonb_build_object('t', 'update', 'data', v_changed, 'src', p_src))
      returning public.control_events.id into v_id;
    v_writes := v_writes || jsonb_build_object('graphic', v_graphic, 'event', v_id, 'applied', v_changed);
  end loop;

  return jsonb_build_object('data', v_after, 'writes', v_writes);
end $$;
revoke execute on function public.control_data_apply(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.control_data_apply(uuid, jsonb, text) to service_role;
create or replace function public.control_data_pause_by_slug(p_slug text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
  v_owner uuid;
  v_data jsonb;
  v_bindings jsonb;
  v_paused boolean;
  v_pending_tree jsonb;
  v_held jsonb;
  v_changes jsonb;
  v_graphic text;
  v_changed jsonb;
  v_id bigint;
  v_writes jsonb := '[]'::jsonb;
begin
  if p_paused is null then raise exception 'not a pause'; end if;
  select s.id, s.owner_id, coalesce(s.data, '{}'::jsonb), s.bindings, s.data_paused,
         s.data_pending, coalesce(s.data_held, '{}'::jsonb)
    into v_show, v_owner, v_data, v_bindings, v_paused, v_pending_tree, v_held
    from public.control_shows s where s.slug = p_slug and p_slug is not null
    for no key update;
  if v_show is null then raise exception 'unknown control slug'; end if;
  if public.feature_denied_for(v_owner, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;

  if p_paused then
    if not v_paused then
      delete from public.control_data_paused_deletions d where d.show_id = v_show;
      update public.control_shows s
         set data_paused = true, data_pending = v_data, data_held = '{}'::jsonb
       where s.id = v_show;
    end if;
    return jsonb_build_object('paused', true, 'writes', '[]'::jsonb);
  end if;
  if not v_paused then
    return jsonb_build_object('paused', false, 'writes', '[]'::jsonb);
  end if;

  -- What changed while paused, per graphic, with the held /update values laid over it.
  v_pending_tree := coalesce(v_pending_tree, v_data);
  v_changes := public.production_data_changes(v_pending_tree, v_data, v_bindings);
  select coalesce(jsonb_object_agg(k.graphic, coalesce(v_changes->k.graphic, '{}'::jsonb) || coalesce(v_held->k.graphic, '{}'::jsonb)), '{}'::jsonb)
    into v_changes
    from (select jsonb_object_keys(v_changes) as graphic
          union select jsonb_object_keys(v_held)) k;

  update public.control_shows s
     set data = v_pending_tree, data_paused = false, data_pending = null, data_held = null
   where s.id = v_show;
  delete from public.control_data_paused_deletions d where d.show_id = v_show;

  for v_graphic, v_changed in select key, value from jsonb_each(v_changes) loop
    insert into public.control_events (show_id, graphic, msg)
      values (v_show, v_graphic, jsonb_build_object('t', 'update', 'data', v_changed, 'src', 'api'))
      returning public.control_events.id into v_id;
    v_writes := v_writes || jsonb_build_object('graphic', v_graphic, 'event', v_id, 'applied', v_changed);
  end loop;
  return jsonb_build_object('paused', false, 'writes', v_writes);
end $$;
revoke execute on function public.control_data_pause_by_slug(text, boolean) from public, anon, authenticated;
grant execute on function public.control_data_pause_by_slug(text, boolean) to anon, authenticated, service_role;
-- A merge-patch path consists of object keys, even when a key looks like an array index.
create function public.production_data_restorable_branch(p_air jsonb, p_pending jsonb, p_path text[])
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_air #> p_path) in ('object', 'array'), false)
     and jsonb_typeof(p_pending) = 'object'
     and p_pending #> p_path is null
     and not exists (
       select 1 from generate_series(1, cardinality(p_path) - 1) i
         where jsonb_typeof(p_pending #> p_path[1:i]) is distinct from 'object');
$$;
revoke all on function public.production_data_restorable_branch(jsonb, jsonb, text[])
  from public, anon, authenticated, service_role;

-- The Data tab sees only restorable paths and opaque deletion tokens, never the held tree.
create function public.control_data_restore_choices(p_show uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('path', c.key::jsonb, 'token', c.value) order by c.key), '[]'::jsonb)
    from public.control_shows s
    join public.control_data_paused_deletions d on d.show_id = s.id
    cross join lateral jsonb_each(d.branches) c
    where s.id = p_show and s.data_paused and public.control_may_publish(s.id)
      and public.production_data_restorable_branch(s.data, s.data_pending,
        array(select jsonb_array_elements_text(c.key::jsonb)));
$$;
revoke all on function public.control_data_restore_choices(uuid) from public, anon, authenticated, service_role;
grant execute on function public.control_data_restore_choices(uuid) to authenticated;

-- Restore exactly the branch the operator chose, using the latest on-air value under the same
-- row lock as a feed merge or Resume. A stale token, a missing branch or an ended Pause cannot
-- change anything. This writes neither the on-air tree nor the command log.
create function public.control_data_restore_branch(p_show uuid, p_path text[], p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_air jsonb;
  v_pending jsonb;
  v_held jsonb;
  v_bindings jsonb;
  v_paused boolean;
  v_deleted jsonb;
  v_key text;
  v_addressed jsonb;
begin
  if p_path is null or cardinality(p_path) = 0 or p_token is null or public.control_may_publish(p_show) is not true then
    return false;
  end if;
  select s.data, s.data_pending, s.data_held, s.bindings, s.data_paused
    into v_air, v_pending, v_held, v_bindings, v_paused
    from public.control_shows s where s.id = p_show
    for no key update;
  if not found or v_paused is not true or public.control_may_publish(p_show) is not true
     or public.production_data_restorable_branch(v_air, v_pending, p_path) is not true then
    return false;
  end if;
  v_key := to_jsonb(p_path)::text;
  select d.branches into v_deleted from public.control_data_paused_deletions d where d.show_id = p_show;
  if v_deleted->>v_key is distinct from p_token::text then
    return false;
  end if;

  -- This exact branch replacement supersedes a held /update for bindings it overlaps. Compare
  -- their path segments so a literal dotted key does not consume an unrelated held field.
  select coalesce(jsonb_object_agg(a.graphic, a.fields), '{}'::jsonb) into v_addressed
    from (
      select g.key as graphic, jsonb_object_agg(f.key, true) as fields
        from jsonb_each(coalesce(v_bindings, '{}'::jsonb)) g
        cross join lateral jsonb_each_text(case when jsonb_typeof(g.value) = 'object' then g.value else '{}'::jsonb end) f
        cross join lateral (select string_to_array(f.value, '.') as at) b
        cross join lateral (select least(cardinality(p_path), cardinality(b.at)) as n) prefix
        where prefix.n > 0 and p_path[1:prefix.n] = b.at[1:prefix.n]
        group by g.key
    ) a;
  update public.control_shows s
    set data_pending = jsonb_set(v_pending, p_path, v_air #> p_path, true),
        data_held = public.production_data_held_without(v_held, v_addressed)
    where s.id = p_show;
  v_deleted := v_deleted - v_key;
  if v_deleted = '{}'::jsonb then
    delete from public.control_data_paused_deletions d where d.show_id = p_show;
  else
    update public.control_data_paused_deletions d set branches = v_deleted where d.show_id = p_show;
  end if;
  return true;
end $$;
revoke all on function public.control_data_restore_branch(uuid, text[], uuid) from public, anon, authenticated, service_role;
grant execute on function public.control_data_restore_branch(uuid, text[], uuid) to authenticated;

-- Run the Pause conformance table on throwaway productions and roll the fixtures back.
do $$
declare
  v_cases jsonb := $pause$[
    {"name":"a paused patch keeps the tree and writes no row; Resume sends the final value once","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"patch","patch":{"api":{"bug":{"score":3}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"3"}}],"data_after":{"api":{"bug":{"score":3}}}},
    {"name":"an operator press airs at once while paused and is not sent again by Resume","bindings":{"Bug":{"f0":"api.bug.score","f1":"show.title"}},"data":{"api":{"bug":{"score":1}},"show":{"title":"A"}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"press","patch":{"show":{"title":"B"}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"operator","data":{"f1":"B"}},{"graphic":"Bug","src":"api","data":{"f0":"2"}}],"data_after":{"api":{"bug":{"score":2}},"show":{"title":"B"}}},
    {"name":"a press on a path the API holds wins and Resume sends nothing for it","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"press","patch":{"api":{"bug":{"score":5}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"operator","data":{"f0":"5"}}],"data_after":{"api":{"bug":{"score":5}}}},
    {"name":"a press of the value the API holds still airs, because air is the paused tree","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":3}}}},{"op":"sheet","patch":{"api":{"bug":{"score":3}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"sheet","data":{"f0":"3"}}],"data_after":{"api":{"bug":{"score":3}}}},
    {"name":"a null while paused deletes the path and Resume sends nothing for it, as an unpaused null","bindings":{"Bug":{"f0":"api.bug.score","f1":"api.bug.name"}},"data":{"api":{"bug":{"score":1,"name":"A"}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2,"name":"B"}}}},{"op":"patch","patch":{"api":{"bug":{"score":null}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f1":"B"}}],"data_after":{"api":{"bug":{"name":"B"}}}},
    {"name":"a value sent after a null while paused is the final value","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":null}}}},{"op":"patch","patch":{"api":{"bug":{"score":4}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"4"}}],"data_after":{"api":{"bug":{"score":4}}}},
    {"name":"Resume after an unchanged value sends nothing","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"patch","patch":{"api":{"bug":{"score":1}}}},{"op":"resume"}],"rows":[],"data_after":{"api":{"bug":{"score":1}}}},
    {"name":"an /update while paused is held newest per field and sent after the diff, one row per graphic","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"update","graphic":"Card","data":{"f0":"a","f1":"b"}},{"op":"update","graphic":"Card","data":{"f0":"c"}},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"2"}},{"graphic":"Card","src":"api","data":{"f0":"c","f1":"b"}}],"data_after":{"api":{"bug":{"score":2}}}},
    {"name":"a held /update to a bound field is laid over the diff in the same row","bindings":{"Bug":{"f0":"api.bug.score","f1":"api.bug.name"}},"data":{"api":{"bug":{"score":1,"name":"A"}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2,"name":"B"}}}},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"9","f1":"B"}}],"data_after":{"api":{"bug":{"score":2,"name":"B"}}}},
    {"name":"pausing twice holds once, and a second Resume sends nothing more","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"resume"},{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"pause"},{"op":"resume"},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"2"}}],"data_after":{"api":{"bug":{"score":2}}}},
    {"name":"unpaused, a patch and an /update air at once as before","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"update","graphic":"Card","data":{"f0":"x"}}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"2"}},{"graphic":"Card","src":"api","data":{"f0":"x"}}],"data_after":{"api":{"bug":{"score":2}}}},
    {"name":"while paused, operators read the on-air tree; Resume makes the API's tree the tree","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"data","expect":{"api":{"bug":{"score":1}}}},{"op":"resume"},{"op":"data","expect":{"api":{"bug":{"score":2}}}}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"2"}}],"data_after":{"api":{"bug":{"score":2}}}},
    {"name":"a press after a held /update supersedes it","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"press","patch":{"api":{"bug":{"score":5}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"operator","data":{"f0":"5"}}],"data_after":{"api":{"bug":{"score":5}}}},
    {"name":"a /patch after a held /update moves the field, so the patch's value is final","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"api","data":{"f0":"2"}}],"data_after":{"api":{"bug":{"score":2}}}},
    {"name":"a value the API sends after a press is the final value","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"press","patch":{"api":{"bug":{"score":5}}}},{"op":"patch","patch":{"api":{"bug":{"score":3}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"operator","data":{"f0":"5"}},{"graphic":"Bug","src":"api","data":{"f0":"3"}}],"data_after":{"api":{"bug":{"score":3}}}},
    {"name":"the owner's Data view airs while paused and is not a receipt","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"owner","patch":{"api":{"bug":{"score":4}}}},{"op":"resume"}],"rows":[{"graphic":"Bug","src":"operator","data":{"f0":"4"}}],"data_after":{"api":{"bug":{"score":4}}}},
    {"name":"a press of the value air already shows, after a held /update, still wins","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"api":{"bug":{"score":2}}}},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"press","patch":{"api":{"bug":{"score":1}}}},{"op":"resume"}],"rows":[],"data_after":{"api":{"bug":{"score":1}}}},
    {"name":"a null after a held /update deletes the path, so the held value is dropped and the field keeps what it showed","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"patch","patch":{"api":{"bug":{"score":null}}}},{"op":"resume"}],"rows":[],"data_after":{"api":{"bug":{}}}},
    {"name":"a later /patch that repeats the tree's value still supersedes a held /update","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"patch","patch":{"api":{"bug":{"score":1}}}},{"op":"resume"}],"rows":[],"data_after":{"api":{"bug":{"score":1}}}},
    {"name":"a null that deletes a whole branch supersedes a held /update for a field under it","bindings":{"Bug":{"f0":"api.bug.score"}},"data":{"api":{"bug":{"score":1}}},"steps":[{"op":"pause"},{"op":"update","graphic":"Bug","data":{"f0":"9"}},{"op":"patch","patch":{"api":{"bug":null}}},{"op":"resume"}],"rows":[],"data_after":{"api":{}}},
    {"name":"a press on one list row while paused keeps the API's value in another row","bindings":{"Grid":{"f0":"drivers.0.gap","f2":"drivers.2.gap"}},"data":{"drivers":[{"gap":1},{"gap":2},{"gap":3}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"drivers":[{"gap":1},{"gap":2},{"gap":9}]}},{"op":"press","patch":{"drivers":[{"gap":5},{"gap":2},{"gap":3}]}},{"op":"resume"}],"rows":[{"graphic":"Grid","src":"operator","data":{"f0":"5"}},{"graphic":"Grid","src":"api","data":{"f2":"9"}}],"data_after":{"drivers":[{"gap":5},{"gap":2},{"gap":9}]}},
    {"name":"the owner's edit of one list row while paused keeps a held /update for another row","bindings":{"Grid":{"f0":"drivers.0.gap","f2":"drivers.2.gap"}},"data":{"drivers":[{"gap":1},{"gap":2},{"gap":3}]},"steps":[{"op":"pause"},{"op":"update","graphic":"Grid","data":{"f2":"x"}},{"op":"owner","patch":{"drivers":[{"gap":5},{"gap":2},{"gap":3}]}},{"op":"resume"}],"rows":[{"graphic":"Grid","src":"operator","data":{"f0":"5"}},{"graphic":"Grid","src":"api","data":{"f2":"x"}}],"data_after":{"drivers":[{"gap":5},{"gap":2},{"gap":3}]}},
    {"name":"a list the API removed while paused stays removed after a press on one of its rows","bindings":{"Grid":{"f0":"drivers.0.gap","f2":"drivers.2.gap"}},"data":{"drivers":[{"gap":1},{"gap":2},{"gap":3}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"drivers":null}},{"op":"sheet","patch":{"drivers":[{"gap":5},{"gap":2},{"gap":3}]}},{"op":"resume"}],"rows":[{"graphic":"Grid","src":"sheet","data":{"f0":"5"}}],"data_after":{}},
    {"name":"a list bound as one field is written whole while paused, never mixed with the API's","bindings":{"Tick":{"f0":"lines"}},"data":{"lines":["a","b","c"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"lines":["x","y","z"]}},{"op":"press","patch":{"lines":["a","B","c"]}},{"op":"resume"}],"rows":[{"graphic":"Tick","src":"operator","data":{"f0":"a\nB\nc"}}],"data_after":{"lines":["a","B","c"]}},
    {"name":"a press that takes a key out of a list row supersedes a held /update for it","bindings":{"Grid":{"f0":"drivers.0.pit"}},"data":{"drivers":[{"gap":1,"pit":"OUT"}]},"steps":[{"op":"pause"},{"op":"update","graphic":"Grid","data":{"f0":"IN"}},{"op":"press","patch":{"drivers":[{"gap":1}]}},{"op":"resume"}],"rows":[],"data_after":{"drivers":[{"gap":1}]}},
    {"name":"a list add while paused keeps the lines the API added, and Resume airs both","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":["B1","B7"]}},{"op":"list","path":"called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}},{"graphic":"Board","src":"api","data":{"f0":"B1\nB7\nG5"}}],"data_after":{"called":["B1","B7","G5"]}},
    {"name":"a list remove while paused takes the line off the API's list and keeps the lines it added","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1","N3"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":["B1","N3","B7"]}},{"op":"list","path":"called","remove":"N3"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1"}},{"graphic":"Board","src":"api","data":{"f0":"B1\nB7"}}],"data_after":{"called":["B1","B7"]}},
    {"name":"a list remove while paused of a line the API already removed leaves the API's list","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1","N3"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":["B1"]}},{"op":"list","path":"called","remove":"N3"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1"}}],"data_after":{"called":["B1"]}},
    {"name":"a list the API sends after a list press while paused is the final list","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"list","path":"called","add":"G5"},{"op":"patch","patch":{"called":["B1","B7"]}},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}},{"graphic":"Board","src":"api","data":{"f0":"B1\nB7"}}],"data_after":{"called":["B1","B7"]}},
    {"name":"a list press after a held /update for the list supersedes it","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"update","graphic":"Board","data":{"f0":"X"}},{"op":"list","path":"called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}}],"data_after":{"called":["B1","G5"]}},
    {"name":"a list add while paused on a list the API removed starts the API's list again","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":null}},{"op":"list","path":"called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}},{"graphic":"Board","src":"api","data":{"f0":"G5"}}],"data_after":{"called":["G5"]}},
    {"name":"a list held as lines of text takes a list add while paused the same way","bindings":{"Board":{"f0":"called"}},"data":{"called":"B1"},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":"B1\nB7"}},{"op":"list","path":"called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}},{"graphic":"Board","src":"api","data":{"f0":"B1\nB7\nG5"}}],"data_after":{"called":"B1\nB7\nG5"}},
    {"name":"an add and a remove of one line in one batch while paused leave the API's list as it held it","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":["B1","B7"]}},{"op":"list","presses":[{"path":"called","add":"G5"},{"path":"called","remove":"G5"}]},{"op":"resume"}],"rows":[{"graphic":"Board","src":"api","data":{"f0":"B1\nB7"}}],"data_after":{"called":["B1","B7"]}},
    {"name":"a list inside a list row takes a list press while paused whole, over the API's list, as before","bindings":{"Board":{"f0":"rounds.0.called"}},"data":{"rounds":[{"called":["B1"]}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"rounds":[{"called":["B1","B7"]}]}},{"op":"list","path":"rounds.0.called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}}],"data_after":{"rounds":[{"called":["B1","G5"]}]}},
    {"name":"a list the API turned into a number while paused takes a list press whole, as before","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":7}},{"op":"list","path":"called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}}],"data_after":{"called":["B1","G5"]}},
    {"name":"a hosted press of the on-air list leaf wins over held values for that leaf","bindings":{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap"}},"data":{"drivers":[{"gap":1},{"gap":2}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"drivers":[{"gap":3},{"gap":4}]}},{"op":"update","graphic":"Grid","data":{"f0":"9","f1":"8"}},{"op":"leaf","path":"drivers.0.gap","text":"1"},{"op":"resume"}],"rows":[{"graphic":"Grid","src":"api","data":{"f1":"8"}}],"data_after":{"drivers":[{"gap":1},{"gap":4}]}},
    {"name":"an owner path write of the on-air list leaf wins over held values for that leaf","bindings":{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap"}},"data":{"drivers":[{"gap":1},{"gap":2}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"drivers":[{"gap":3},{"gap":4}]}},{"op":"update","graphic":"Grid","data":{"f0":"9"}},{"op":"owner-leaf","writes":[{"path":"drivers.0.gap","value":1}]},{"op":"resume"}],"rows":[{"graphic":"Grid","src":"api","data":{"f1":"4"}}],"data_after":{"drivers":[{"gap":1},{"gap":4}]}},
    {"name":"a later feed write wins over a same-leaf press even when its ID is retried","bindings":{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap"}},"data":{"drivers":[{"gap":1},{"gap":2}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"drivers":[{"gap":3},{"gap":4}]}},{"op":"leaf","id":"088fd8ac-245d-468e-852d-e2c154ba289d","path":"drivers.0.gap","text":"1"},{"op":"patch","patch":{"drivers":[{"gap":5},{"gap":4}]}},{"op":"leaf","id":"088fd8ac-245d-468e-852d-e2c154ba289d","path":"drivers.0.gap","text":"1"},{"op":"resume"}],"rows":[{"graphic":"Grid","src":"api","data":{"f0":"5","f1":"4"}}],"data_after":{"drivers":[{"gap":5},{"gap":4}]}},
    {"name":"a same-leaf press never restores a list the paused feed removed","bindings":{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap"}},"data":{"drivers":[{"gap":1},{"gap":2}]},"steps":[{"op":"pause"},{"op":"patch","patch":{"drivers":null}},{"op":"leaf","path":"drivers.0.gap","text":"1"},{"op":"resume"}],"rows":[],"data_after":{}},
    {"name":"an unpaused repeat on an indexed leaf still emits no row","bindings":{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap"}},"data":{"drivers":[{"gap":1},{"gap":2}]},"steps":[{"op":"leaf","path":"drivers.0.gap","text":"1"}],"rows":[],"data_after":{"drivers":[{"gap":1},{"gap":2}]}},
    {"name":"a hosted press under a branch the paused feed deleted stays live only until Resume","bindings":{"Board":{"f0":"board.called","f1":"clock"}},"data":{"board":{"called":"B1"},"clock":12},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":null,"clock":15}},{"op":"leaf","path":"board.called","text":"Called"},{"op":"data","expect":{"board":{"called":"Called"},"clock":12}},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}},{"graphic":"Board","src":"api","data":{"f1":"15"}}],"data_after":{"clock":15}},
    {"name":"a list press under a branch the paused feed deleted does not recreate the branch","bindings":{"Board":{"f0":"show.board.called"}},"data":{"show":{"board":{"called":["B1"]},"title":"The final"}},"steps":[{"op":"pause"},{"op":"patch","patch":{"show":{"board":null}}},{"op":"list","path":"show.board.called","add":"G5"},{"op":"data","expect":{"show":{"board":{"called":["B1","G5"]},"title":"The final"}}},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}}],"data_after":{"show":{"title":"The final"}}},
    {"name":"a paused operator can add a branch the feed did not delete","bindings":{"Board":{"f0":"board.called"}},"data":{},"steps":[{"op":"pause"},{"op":"leaf","path":"board.called","text":"Called"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}}],"data_after":{"board":{"called":"Called"}}},
    {"name":"a feed that restores its deleted branch lets a later operator edit join it","bindings":{"Board":{"f0":"board.called"}},"data":{"board":{"called":"B1"}},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":null}},{"op":"patch","patch":{"board":{"called":"G5","title":"The final"}}},{"op":"leaf","path":"board.called","text":"Called"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}}],"data_after":{"board":{"called":"Called","title":"The final"}}},
    {"name":"a branch the feed created and deleted entirely during Pause stays deleted","bindings":{"Board":{"f0":"board.called"}},"data":{},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":{"called":"B1"}}},{"op":"patch","patch":{"board":null}},{"op":"leaf","path":"board.called","text":"Called"},{"op":"data","expect":{"board":{"called":"Called"}}},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}}],"data_after":{}},
    {"name":"an explicit restore brings back the on-air branch and leaves held sibling fields alone","bindings":{"Board":{"f0":"board.called","f1":"clock"}},"data":{"board":{"called":"B1"},"clock":12},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":null,"clock":15}},{"op":"leaf","path":"board.called","text":"Called"},{"op":"update","graphic":"Board","data":{"f0":"Held name","f1":"Held clock"}},{"op":"restore","path":["board"]},{"op":"data","expect":{"board":{"called":"Called"},"clock":12}},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}},{"graphic":"Board","src":"api","data":{"f1":"Held clock"}}],"data_after":{"board":{"called":"Called"},"clock":15}},
    {"name":"a repeated restore token cannot undo a second deletion","bindings":{"Board":{"f0":"board.called"}},"data":{"board":{"called":"B1"}},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":null}},{"op":"leaf","path":"board.called","text":"Called"},{"op":"restore","path":["board"]},{"op":"patch","patch":{"board":null}},{"op":"restore-stale","path":["board"]},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}}],"data_after":{}},
    {"name":"restoring a literal dotted key does not consume a held update for a nested binding","bindings":{"Board":{"f0":"board.calls.title"}},"data":{"board.calls":{"title":"Literal"},"board":{"calls":{"title":"Nested"}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"board.calls":null}},{"op":"update","graphic":"Board","data":{"f0":"Held nested title"}},{"op":"restore","path":["board.calls"]},{"op":"resume"}],"rows":[{"graphic":"Board","src":"api","data":{"f0":"Held nested title"}}],"data_after":{"board.calls":{"title":"Literal"},"board":{"calls":{"title":"Nested"}}}},
    {"name":"restoring a nested branch preserves held data elsewhere in the parent object","bindings":{"Board":{"f0":"show.board.called","f1":"show.clock"}},"data":{"show":{"board":{"called":"B1"},"clock":12}},"steps":[{"op":"pause"},{"op":"patch","patch":{"show":{"board":null,"clock":15}}},{"op":"leaf","path":"show.board.called","text":"Called"},{"op":"restore","path":["show","board"]},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}},{"graphic":"Board","src":"api","data":{"f1":"15"}}],"data_after":{"show":{"board":{"called":"Called"},"clock":15}}},
    {"name":"the paused feed deleting a parent subsumes its earlier descendant deletion","bindings":{"Board":{"f0":"show.board.called","f1":"show.clock"}},"data":{"show":{"board":{"called":"B1"},"clock":12}},"steps":[{"op":"pause"},{"op":"patch","patch":{"show":{"board":null}}},{"op":"patch","patch":{"show":null}},{"op":"restore","path":["show"],"choices":[["show"]]},{"op":"resume"}],"rows":[],"data_after":{"show":{"board":{"called":"B1"},"clock":12}}},
    {"name":"an empty operator merge object is not an explicit branch restore","bindings":{"Board":{"f0":"board.called"}},"data":{"board":{"called":"B1"}},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":null}},{"op":"press","patch":{"board":{}}},{"op":"data","expect":{"board":{"called":"B1"}}},{"op":"resume"}],"rows":[],"data_after":{}},
    {"name":"a feed value at the deleted path ends the deletion and takes later merges as before","bindings":{"Board":{"f0":"board.match.called"}},"data":{"board":{"match":{"called":"B1"}}},"steps":[{"op":"pause"},{"op":"patch","patch":{"board":null}},{"op":"patch","patch":{"board":4}},{"op":"leaf","path":"board.match.called","text":"Called"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"Called"}}],"data_after":{"board":{"match":{"called":"Called"}}}}
  ]$pause$::jsonb;
  v_role  text := current_role;
  v_user  uuid := gen_random_uuid();
  v_case  jsonb;
  v_step  jsonb;
  v_show  uuid;
  v_slug  text;
  v_key   text;
  v_paused boolean;
  v_ans   jsonb;
  v_event bigint;
  v_rows  jsonb;
  v_got   jsonb;
  v_n     int := 0;
  v_fn    text;
  v_restore_path text[];
  v_restore_token uuid;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.control_data_paused_deletions'::regclass) then
    raise exception '0164 self-check failed: the deletion state has no row level security';
  end if;
  foreach v_fn in array array['control_data_restore_choices(uuid)', 'control_data_restore_branch(uuid,text[],uuid)'] loop
    if has_function_privilege('anon', 'public.' || v_fn, 'execute')
       or not has_function_privilege('authenticated', 'public.' || v_fn, 'execute') then
      raise exception '0164 self-check failed: % has the wrong grants', v_fn;
    end if;
  end loop;
  foreach v_fn in array array['production_data_pressed(jsonb,jsonb)', 'production_data_holds(jsonb,text[])',
                              'production_data_patch_unit(jsonb,text[])', 'production_data_set_path(jsonb,text[],jsonb)',
                              'production_data_hold_repeated_leaves(uuid,jsonb,jsonb,text[],boolean)',
                              'production_data_record_deletions(jsonb,jsonb,jsonb,jsonb,jsonb)',
                              'production_data_paused_patch(jsonb,jsonb,jsonb,jsonb,text[])',
                              'production_data_restorable_branch(jsonb,jsonb,text[])'] loop
    if has_function_privilege('anon', 'public.' || v_fn, 'execute')
       or has_function_privilege('authenticated', 'public.' || v_fn, 'execute') then
      raise exception '0164 self-check failed: a client can reach %', v_fn;
    end if;
  end loop;
  if not has_function_privilege('anon', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute') then
    raise exception '0164 self-check failed: control_data_adjust_by_slug lost a grant';
  end if;
  if has_function_privilege('anon', 'public.control_data_owner_set(uuid,jsonb,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_data_owner_set(uuid,jsonb,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.control_data_owner_set(uuid,jsonb,jsonb)', 'execute') then
    raise exception '0164 self-check failed: control_data_owner_set has the wrong grants';
  end if;

  begin
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_user, '00000000-0000-0000-0000-000000000000',
              'authenticated', 'authenticated', '0164-self-check@noacg.invalid');
    exception when others then
      raise notice '0164 self-check: no throwaway account could be made (%), skipping the behavioural half', sqlerrm;
      return;
    end;

    -- (a) The conformance table, 0100's runner.
    for v_case in select c.value from jsonb_array_elements(v_cases) c loop
      v_n := v_n + 1;
      v_show := gen_random_uuid();
      insert into public.control_shows (id, owner_id, title, data, bindings)
        values (v_show, v_user, '0164 self-check ' || v_n, v_case->'data', v_case->'bindings')
        returning slug, data_key into v_slug, v_key;
      -- Asked once a throwaway production exists, so the file calls nothing on clients' rows.
      if v_n = 1 and public.feature_denied_for(v_user, 'control.hosted') then
        raise notice '0164 self-check: hosted control is switched off on this instance, skipping the behavioural half';
        raise exception '0164 self-check passed';
      end if;
      v_paused := false;
      v_restore_token := null;
      for v_step in select s.value from jsonb_array_elements(v_case->'steps') s loop
        case v_step->>'op'
          when 'patch' then
            v_ans := public.control_data_patch(v_key, v_step->'patch');
            if v_paused and ((v_ans->>'paused')::boolean is not true or jsonb_array_length(v_ans->'writes') <> 0) then
              raise exception '0164 self-check failed: %: a paused patch did not say so or wrote (%)', v_case->>'name', v_ans;
            end if;
          when 'update' then
            v_event := public.control_data_send(v_key, v_step->>'graphic', v_step->'data');
            if v_paused is distinct from (v_event is null) then
              raise exception '0164 self-check failed: %: an /update answered % while paused=%', v_case->>'name', v_event, v_paused;
            end if;
          when 'press' then perform public.control_data_apply(v_show, v_step->'patch', 'operator');
          when 'owner' then
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            perform public.control_data_owner_patch(v_show, v_step->'patch');
            perform set_config('request.jwt.claims', '', true);
          when 'data' then
            select s.data into v_got from public.control_shows s where s.id = v_show;
            if v_got is distinct from (v_step->'expect') then
              raise exception '0164 self-check failed: % - operators read %, expected %', v_case->>'name', v_got, v_step->'expect';
            end if;
          when 'list' then
            set local role anon;
            select jsonb_agg(p.value || jsonb_build_object('id', gen_random_uuid()) order by p.ordinality)
              into v_got
              from jsonb_array_elements(coalesce(v_step->'presses', jsonb_build_array(v_step - 'op'))) with ordinality p;
            v_ans := public.control_data_adjust_by_slug(v_slug, v_got);
            execute format('set local role %I', v_role);
            if jsonb_array_length(v_ans->'landed') <> jsonb_array_length(v_got) then
              raise exception '0164 self-check failed: %: the list press did not land (%)', v_case->>'name', v_ans;
            end if;
          when 'leaf' then
            set local role anon;
            v_got := jsonb_build_array(jsonb_build_object('id', gen_random_uuid()) || (v_step - 'op'));
            v_ans := public.control_data_adjust_by_slug(v_slug, v_got);
            execute format('set local role %I', v_role);
            if jsonb_array_length(v_ans->'landed') <> 1 then
              raise exception '0164 self-check failed: %: the leaf press did not land (%)', v_case->>'name', v_ans;
            end if;
          when 'owner-leaf' then
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            set local role authenticated;
            perform public.control_data_owner_set(v_show, '{}'::jsonb, v_step->'writes');
            execute format('set local role %I', v_role);
            perform set_config('request.jwt.claims', '', true);
          when 'sheet' then perform public.control_data_apply(v_show, v_step->'patch', 'sheet');
          when 'pause' then
            v_ans := public.control_data_pause_by_slug(v_slug, true);
            v_paused := true;
          when 'restore' then
            v_restore_path := array(select jsonb_array_elements_text(v_step->'path'));
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            set local role authenticated;
            v_ans := public.control_data_restore_choices(v_show);
            select (c.value->>'token')::uuid into v_restore_token
              from jsonb_array_elements(v_ans) c where c.value->'path' = v_step->'path';
            if v_restore_token is null or (v_step ? 'choices' and
              (select jsonb_agg(c.value->'path' order by c.ordinality) from jsonb_array_elements(v_ans) with ordinality c)
              is distinct from v_step->'choices') then
              raise exception '0164 self-check failed: % - restore choices %', v_case->>'name', v_ans;
            end if;
            perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
            if public.control_data_restore_choices(v_show) <> '[]'::jsonb
               or public.control_data_restore_branch(v_show, v_restore_path, v_restore_token) then
              raise exception '0164 self-check failed: a different account could see or restore the branch';
            end if;
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            if not public.control_data_restore_branch(v_show, v_restore_path, v_restore_token) then
              raise exception '0164 self-check failed: % - the owner could not restore the branch', v_case->>'name';
            end if;
            execute format('set local role %I', v_role);
            perform set_config('request.jwt.claims', '', true);
          when 'restore-stale' then
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            set local role authenticated;
            if v_restore_token is null or public.control_data_restore_branch(v_show,
                  array(select jsonb_array_elements_text(v_step->'path')), v_restore_token) then
              raise exception '0164 self-check failed: % - a stale token restored the branch', v_case->>'name';
            end if;
            execute format('set local role %I', v_role);
            perform set_config('request.jwt.claims', '', true);
          when 'resume' then
            v_ans := public.control_data_pause_by_slug(v_slug, false);
            v_paused := false;
          else raise exception '0164 self-check: unknown step %', v_step;
        end case;
      end loop;
      select coalesce(jsonb_agg(jsonb_build_object('graphic', e.graphic, 'src', e.msg->>'src', 'data', e.msg->'data') order by e.id), '[]'::jsonb)
        into v_rows
        from public.control_events e
        where e.show_id = v_show and e.msg->>'t' = 'update';
      if v_rows is distinct from (v_case->'rows') then
        raise exception '0164 self-check failed: % - rows %, expected %', v_case->>'name', v_rows, v_case->'rows';
      end if;
      select s.data into v_got from public.control_shows s where s.id = v_show;
      if v_got is distinct from (v_case->'data_after') then
        raise exception '0164 self-check failed: % - data %, expected %', v_case->>'name', v_got, v_case->'data_after';
      end if;
      if exists (select 1 from public.control_data_paused_deletions d where d.show_id = v_show)
         or (select s.data_paused or s.data_pending is not null or s.data_held is not null
                 or (s.data_received_at is null) = exists (
                      select 1 from jsonb_array_elements(v_case->'steps') x where x.value->>'op' in ('patch', 'update'))
            from public.control_shows s where s.id = v_show) is distinct from false then
        raise exception '0164 self-check failed: % - the row was not left unpaused, empty and with an honest receipt', v_case->>'name';
      end if;
    end loop;

    raise exception '0164 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm <> '0164 self-check passed' then raise; end if;
  end;
end $$;

-- Attaching the foreign key locks control_shows against writers. Do it only after the
-- conformance fixtures have rolled back. The empty child table needs no validation scan.
set lock_timeout = '40ms';
set statement_timeout = '55ms';
revoke all on table public.control_data_paused_deletions from public, anon, authenticated, service_role;
alter table public.control_data_paused_deletions add constraint control_data_paused_deletions_show_fk
  foreign key (show_id) references public.control_shows(id) on delete cascade not valid;
-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
