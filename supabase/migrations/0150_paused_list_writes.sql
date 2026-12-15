-- live-path change: control_data_apply's body replaced, signature and grants unchanged (only its paused branch for a write that airs differs); new internal helpers production_data_list_writes, production_data_leaf_writes, production_data_holds and production_data_without_lists, which no client can call
--
-- A WRITE ON A LIST DURING A DATA PAUSE KEEPS THE PAUSED FEED'S VALUES (#3648).
--
-- While Another system is paused, a write that airs (an operator press, the owner's Data view, the
-- browser Sheet reader, the server tick 'sheet') also joins the feed's held tree, `data_pending`,
-- so the last value wins at Resume (0100). It joined as a merge patch, and a merge patch cannot
-- name one element of a list: every door that writes inside a list (the hosted page's presses,
-- 0125 and 0137; the owner's Data view, 0100 and 0149) sends the whole list, read from `data`,
-- which is the tree ON AIR. So an edit of `drivers.0.gap` put air's `drivers` over the list the
-- feed held, a `drivers.2.gap = +1.5` waiting there was undone, and Resume aired the old figure.
--
-- The fix sits in control_data_apply, the one place every door passes, rather than in each door:
-- every door already hands it "the list on air with the leaves it changed", so the leaves it
-- changed are exactly where that list differs from `data`. In the paused branch for a write that
-- airs, `data_pending` now takes:
--
--   - the patch without its lists, merged as before (a value outside a list still wins at Resume
--     even when it repeats what air shows, as 0100 says);
--   - for a list the write keeps the length of, only the leaves where it differs from `data`, each
--     set at its path (production_data_set_path, 0125), and only where the held tree still holds
--     that path as `data` does (production_data_holds, 0149's walk): a list the feed removed,
--     shrank past the element or retyped while paused stays the feed's, never padded or forced;
--   - a list the write grows or shrinks (0137's add and remove, a whole-list replacement), whole,
--     as before: which held element an index means is not knowable then. #3662 follows that up.
--
-- A held `/update` is superseded by the fields those same writes name: the patch without its lists,
-- each moved leaf and each whole list. So an edit of `drivers.0.gap` no longer drops a held value
-- for a field bound to `drivers.2.gap`. Inside a list, a leaf that repeats what air shows names
-- nothing, so it does not win over the feed's held value for that leaf at Resume (outside a list it
-- still does). The doors drop such a leaf before here anyway (0088), so nothing changes for them.
--
-- What does not change: the signature, the grants, the answer, the update rows, the command budget,
-- the API's own paused branch, Resume, and every unpaused write (the body is 0100's word for word
-- outside the paused branch for a write that airs; scripts/paused-list-writes-migration.test.mjs
-- holds that).
--
-- Revert: restore 0100's control_data_apply (copy it from 0100 section 3), then drop
-- production_data_list_writes, production_data_leaf_writes, production_data_holds and
-- production_data_without_lists.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. Helpers ────────────────────────────────────────────────────────────────────────────────
-- The leaves where p_after differs from p_before, under p_at. An element whose keys changed, or a
-- list inside it that changed length, or a value whose type changed, is one write of its whole value.
create or replace function public.production_data_leaf_writes(p_before jsonb, p_after jsonb, p_at text[])
returns table (w_at text[], w_value jsonb) language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  i int;
begin
  if p_after is not distinct from p_before then return; end if;
  if jsonb_typeof(p_after) = 'array' and jsonb_typeof(p_before) = 'array'
     and jsonb_array_length(p_after) = jsonb_array_length(p_before) then
    for i in 0 .. jsonb_array_length(p_after) - 1 loop
      return query select l.w_at, l.w_value
        from public.production_data_leaf_writes(p_before->i, p_after->i, p_at || i::text) l;
    end loop;
    return;
  end if;
  if jsonb_typeof(p_after) = 'object' and jsonb_typeof(p_before) = 'object'
     and p_after ?& array(select jsonb_object_keys(p_before)) and p_before ?& array(select jsonb_object_keys(p_after)) then
    for v_key in select k from jsonb_object_keys(p_after) k loop
      return query select l.w_at, l.w_value
        from public.production_data_leaf_writes(p_before->v_key, p_after->v_key, p_at || v_key) l;
    end loop;
    return;
  end if;
  return query select p_at, p_after;
end $$;
revoke execute on function public.production_data_leaf_writes(jsonb, jsonb, text[]) from public, anon, authenticated;

-- Every list a merge patch carries, as writes against the tree it is merged onto: a list that keeps
-- its length as its moved leaves (w_whole false), any other list whole (w_whole true).
create or replace function public.production_data_list_writes(p_before jsonb, p_patch jsonb, p_at text[] default '{}')
returns table (w_at text[], w_value jsonb, w_whole boolean) language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  v_val jsonb;
  v_was jsonb;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' then return; end if;
  for v_key, v_val in select e.key, e.value from jsonb_each(p_patch) e loop
    v_was := case when jsonb_typeof(p_before) = 'object' then p_before->v_key end;
    if jsonb_typeof(v_val) = 'object' then
      return query select l.w_at, l.w_value, l.w_whole
        from public.production_data_list_writes(v_was, v_val, p_at || v_key) l;
    elsif jsonb_typeof(v_val) = 'array' then
      if jsonb_typeof(v_was) = 'array' and jsonb_array_length(v_was) = jsonb_array_length(v_val) then
        return query select l.w_at, l.w_value, false
          from public.production_data_leaf_writes(v_was, v_val, p_at || v_key) l;
      else
        return query select p_at || v_key, v_val, true;
      end if;
    end if;
  end loop;
end $$;
revoke execute on function public.production_data_list_writes(jsonb, jsonb, text[]) from public, anon, authenticated;

-- Whether p_tree holds p_at as the tree the write was made on did: a list where a segment indexes,
-- holding that element, and an object where it names a key, which only the leaf's own key may lack
-- (0149's walk, word for word).
create or replace function public.production_data_holds(p_tree jsonb, p_at text[])
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_node jsonb;
  v_held boolean := true;
  i int;
begin
  for i in 1 .. cardinality(p_at) loop
    v_node := p_tree #> p_at[1:i - 1];
    if jsonb_typeof(v_node) = 'array' then
      v_held := p_at[i] ~ '^[0-9]{1,4}$' and p_at[i]::int < least(jsonb_array_length(v_node), 1001);
    else
      v_held := jsonb_typeof(v_node) = 'object' and (i = cardinality(p_at) or v_node ? p_at[i]);
    end if;
    exit when not v_held;
  end loop;
  return v_held;
end $$;
revoke execute on function public.production_data_holds(jsonb, text[]) from public, anon, authenticated;

-- A merge patch without its lists, and without an object a list was all it held.
create or replace function public.production_data_without_lists(p_patch jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, e.kept), '{}'::jsonb)
  from (
    select x.key, x.value as was,
           case when jsonb_typeof(x.value) = 'object' and x.value <> '{}'::jsonb
                then public.production_data_without_lists(x.value) else x.value end as kept
    from jsonb_each(p_patch) x
    where jsonb_typeof(x.value) <> 'array'
  ) e
  where not (jsonb_typeof(e.was) = 'object' and e.was <> '{}'::jsonb and e.kept = '{}'::jsonb);
$$;
revoke execute on function public.production_data_without_lists(jsonb) from public, anon, authenticated;

-- ── 2. The apply: 0100's body, the paused branch for a write that airs taking lists by leaf ────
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

  -- PAUSED, THE API: into the API's own tree, nothing on air (0100). A held /update for a field
  -- this patch moves is superseded by it.
  if v_paused and p_src = 'api' then
    v_pending_tree := coalesce(v_pending_tree, v_before, '{}'::jsonb);
    v_after := public.jsonb_merge_patch(v_pending_tree, p_patch);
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
    -- last value wins at Resume, and supersedes any held /update for the fields it names (a press
    -- of the value air already shows still comes after the API's). A list joins by the leaves the
    -- write moved, where the API's tree still holds them, so the API's other values stay (0150).
    v_pending_tree := coalesce(v_pending_tree, v_before, '{}'::jsonb);
    v_next_pending := public.jsonb_merge_patch(v_pending_tree, public.production_data_without_lists(p_patch));
    v_held := public.production_data_held_without(v_held,
      public.production_data_addressed(public.production_data_without_lists(p_patch), v_bindings));
    for v_list in select l.w_at, l.w_value, l.w_whole
                    from public.production_data_list_writes(v_before, p_patch) l loop
      if v_list.w_whole then
        v_next_pending := public.jsonb_merge_patch(v_next_pending, public.production_data_nested(v_list.w_at, v_list.w_value));
      elsif public.production_data_holds(v_next_pending, v_list.w_at) then
        v_next_pending := public.production_data_set_path(v_next_pending, v_list.w_at, v_list.w_value);
      end if;
      v_held := public.production_data_held_without(v_held,
        public.production_data_addressed(public.production_data_nested(v_list.w_at, v_list.w_value), v_bindings));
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

-- ── 3. Prove it, or refuse to apply ───────────────────────────────────────────────────────────
-- Privileges, then CALLED through both doors on a throwaway production, in a block that is always
-- rolled back (0137's shape), so nothing it writes stays. The case is #3648's own: the feed is
-- paused and moves drivers.2.gap to +1.5, then an edit of drivers.0.gap airs; Resume must air +1.5.
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_ans   jsonb;
  v_row   record;
  v_fn    text;
begin
  foreach v_fn in array array['production_data_leaf_writes(jsonb,jsonb,text[])', 'production_data_list_writes(jsonb,jsonb,text[])',
                              'production_data_holds(jsonb,text[])', 'production_data_without_lists(jsonb)'] loop
    if has_function_privilege('anon', 'public.' || v_fn, 'execute')
       or has_function_privilege('authenticated', 'public.' || v_fn, 'execute') then
      raise exception '0150 self-check failed: a client can reach %', v_fn;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.control_data_apply(uuid,jsonb,text)', 'execute')
     or has_function_privilege('authenticated', 'public.control_data_apply(uuid,jsonb,text)', 'execute')
     or not has_function_privilege('service_role', 'public.control_data_apply(uuid,jsonb,text)', 'execute') then
    raise exception '0150 self-check failed: control_data_apply lost or gained a grant';
  end if;

  select u.id into v_owner from auth.users u where not public.feature_denied_for(u.id, 'control.hosted') limit 1;
  if v_owner is null then
    raise notice '0150 self-check skipped the call: no account on this instance may use hosted control';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, output, data, bindings)
      values (v_show, v_owner, '0150 self-check', '{"v":1,"graphics":[{"key":"Grid"}],"cues":[]}'::jsonb,
              '{"drivers":[{"name":"Ada","gap":"+0.1"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.0"}],"title":"A"}'::jsonb,
              '{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap","f2":"drivers.2.gap","f9":"title"}}'::jsonb)
      returning slug into v_slug;

    -- (a) The hosted page's press. Pause, the feed's figure, the press, Resume.
    perform public.control_data_pause_by_slug(v_slug, true);
    perform public.control_data_apply(v_show,
      '{"drivers":[{"name":"Ada","gap":"+0.1"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.5"}]}'::jsonb, 'api');
    set local role anon;
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'drivers.0.gap', 'text', '+0.2')));
    execute format('set local role %I', v_role);
    if v_ans #> '{data,drivers}' is distinct from
         '[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.0"}]'::jsonb then
      raise exception '0150 self-check failed: the press did not air as before (%)', v_ans->'data';
    end if;
    v_ans := public.control_data_pause_by_slug(v_slug, false);
    if (select s.data->'drivers' from public.control_shows s where s.id = v_show) is distinct from
         '[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.5"}]'::jsonb
       or v_ans #> '{writes,0,applied}' is distinct from '{"f2":"+1.5"}'::jsonb then
      raise exception '0150 self-check failed: a press during a pause undid the feed''s figure (%)', v_ans;
    end if;

    -- (b) The owner's Data view, the same way, with a held /update for a field under the list.
    perform public.control_data_pause_by_slug(v_slug, true);
    perform public.control_data_apply(v_show,
      '{"drivers":[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.9"},{"name":"Cy","gap":"+1.5"}]}'::jsonb, 'api');
    update public.control_shows s set data_held = '{"Grid":{"f2":"+2.0"}}'::jsonb where s.id = v_show;
    perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.control_data_owner_set(v_show, '{}'::jsonb, '[{"path":"drivers.0.gap","value":"+0.3"}]'::jsonb);
    execute format('set local role %I', v_role);
    v_ans := public.control_data_pause_by_slug(v_slug, false);
    if (select s.data->'drivers' from public.control_shows s where s.id = v_show) is distinct from
         '[{"name":"Ada","gap":"+0.3"},{"name":"Ben","gap":"+0.9"},{"name":"Cy","gap":"+1.5"}]'::jsonb
       or v_ans #> '{writes,0,applied}' is distinct from '{"f1":"+0.9","f2":"+2.0"}'::jsonb then
      raise exception '0150 self-check failed: an owner edit during a pause undid the feed''s values (%)', v_ans;
    end if;

    -- (c) A list the feed removed while paused stays removed; a value outside a list that repeats
    -- air still wins at Resume (0100); unpaused, a write airs and is stored as before.
    perform public.control_data_pause_by_slug(v_slug, true);
    perform public.control_data_apply(v_show, '{"drivers":null,"title":"C"}'::jsonb, 'api');
    perform public.control_data_apply(v_show,
      '{"drivers":[{"name":"Ada","gap":"+0.4"},{"name":"Ben","gap":"+0.9"},{"name":"Cy","gap":"+1.5"}],"title":"A"}'::jsonb, 'operator');
    perform public.control_data_pause_by_slug(v_slug, false);
    if (select s.data from public.control_shows s where s.id = v_show) is distinct from '{"title":"A"}'::jsonb then
      raise exception '0150 self-check failed: a list the feed removed came back, or a repeated value lost (%)',
        (select s.data from public.control_shows s where s.id = v_show);
    end if;
    v_ans := public.control_data_apply(v_show, '{"drivers":[{"gap":"+7"}]}'::jsonb, 'operator');
    if v_ans->'data' is distinct from '{"title":"A","drivers":[{"gap":"+7"}]}'::jsonb
       or (select s.data_pending from public.control_shows s where s.id = v_show) is not null
       or jsonb_array_length(v_ans->'writes') <> 1 then
      raise exception '0150 self-check failed: an unpaused write changed (%)', v_ans;
    end if;

    raise exception '0150 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0150 self-check skipped the call: hosted control is switched off for the account it used';
    elsif sqlerrm <> '0150 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
