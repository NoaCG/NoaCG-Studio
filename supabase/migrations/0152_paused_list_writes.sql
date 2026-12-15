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
--   - a list a binding names as one field, at its path or above it (a ticker's `headlines`), whole,
--     as before: mixing its elements would air a value nobody sent;
--   - a list the write grows or shrinks (0137's add and remove, a whole-list replacement), whole,
--     as before: which held element an index means is not knowable then. #3662 follows that up.
--
-- A held `/update` is superseded by the fields those same writes name: the patch without its lists,
-- and every field at, under or above each moved leaf or whole list. So an edit of `drivers.0.gap`
-- no longer drops a held value for a field bound to `drivers.2.gap`.
--
-- Known limit: inside a list, a press of the value air already shows moves no leaf, so the feed's
-- held value for that leaf, or a held `/update` for it, still airs at Resume. Outside a list such a
-- press still wins, as 0100 says. control_data_apply cannot tell that write from the list around
-- it; the doors would have to pass the paths they wrote (#3663).
--
-- Pause's conformance table (scripts/data-pause-conformance.mjs), with list cases added for this
-- file, runs against the new body in the self-check below, as 0100's ran against its own.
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
-- The leaves where p_after differs from p_before, under p_at. A value a binding names as one field
-- (p_bound, dotted paths), an element whose keys changed, a list inside it that changed length, or a
-- value whose type changed, is one write of its whole value.
create or replace function public.production_data_leaf_writes(p_before jsonb, p_after jsonb, p_at text[], p_bound text[])
returns table (w_at text[], w_value jsonb) language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  i int;
begin
  if p_after is not distinct from p_before then return; end if;
  if array_to_string(p_at, '.') = any (p_bound) then
    return query select p_at, p_after;
    return;
  end if;
  if jsonb_typeof(p_after) = 'array' and jsonb_typeof(p_before) = 'array'
     and jsonb_array_length(p_after) = jsonb_array_length(p_before) then
    for i in 0 .. jsonb_array_length(p_after) - 1 loop
      return query select l.w_at, l.w_value
        from public.production_data_leaf_writes(p_before->i, p_after->i, p_at || i::text, p_bound) l;
    end loop;
    return;
  end if;
  if jsonb_typeof(p_after) = 'object' and jsonb_typeof(p_before) = 'object'
     and p_after ?& array(select jsonb_object_keys(p_before)) and p_before ?& array(select jsonb_object_keys(p_after)) then
    for v_key in select k.k from jsonb_object_keys(p_after) k(k) loop
      return query select l.w_at, l.w_value
        from public.production_data_leaf_writes(p_before->v_key, p_after->v_key, p_at || v_key, p_bound) l;
    end loop;
    return;
  end if;
  return query select p_at, p_after;
end $$;
revoke execute on function public.production_data_leaf_writes(jsonb, jsonb, text[], text[]) from public, anon, authenticated;

-- Every list a merge patch carries, as writes against the tree it is merged onto: a list that keeps
-- its length as its moved leaves (w_whole false); a list a binding names as one field, at its path or
-- above it, or a list that grew or shrank, whole (w_whole true).
create or replace function public.production_data_list_writes(p_before jsonb, p_patch jsonb, p_bound text[], p_at text[] default '{}')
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
        from public.production_data_list_writes(v_was, v_val, p_bound, p_at || v_key) l;
    elsif jsonb_typeof(v_val) = 'array' then
      if jsonb_typeof(v_was) = 'array' and jsonb_array_length(v_was) = jsonb_array_length(v_val)
         and not exists (select 1 from unnest(p_bound) b
                          where b = array_to_string(p_at || v_key, '.')
                             or starts_with(array_to_string(p_at || v_key, '.'), b || '.')) then
        return query select l.w_at, l.w_value, false
          from public.production_data_leaf_writes(v_was, v_val, p_at || v_key, p_bound) l;
      else
        return query select p_at || v_key, v_val, true;
      end if;
    end if;
  end loop;
end $$;
revoke execute on function public.production_data_list_writes(jsonb, jsonb, text[], text[]) from public, anon, authenticated;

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
    -- last value wins at Resume, and supersedes any held /update for the fields it names (outside
    -- a list, a press of the value air already shows still comes after the API's). A list joins by
    -- the leaves the write moved, where the API's tree still holds them, so the API's other values
    -- stay (0152).
    v_pending_tree := coalesce(v_pending_tree, v_before, '{}'::jsonb);
    v_next_pending := public.jsonb_merge_patch(v_pending_tree, public.production_data_without_lists(p_patch));
    v_held := public.production_data_held_without(v_held,
      public.production_data_addressed(public.production_data_without_lists(p_patch), v_bindings));
    v_bound := array(
      select f.value
      from jsonb_each(case when jsonb_typeof(v_bindings) = 'object' then v_bindings else '{}'::jsonb end) g
      cross join lateral jsonb_each_text(case when jsonb_typeof(g.value) = 'object' then g.value else '{}'::jsonb end) f);
    for v_list in select l.w_at, l.w_value, l.w_whole
                    from public.production_data_list_writes(v_before, p_patch, v_bound) l loop
      if v_list.w_whole then
        v_next_pending := public.jsonb_merge_patch(v_next_pending, public.production_data_nested(v_list.w_at, v_list.w_value));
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

-- ── 3. Prove it, or refuse to apply ───────────────────────────────────────────────────────────
-- Privileges, then CALLED, in a block that is always rolled back, so nothing it writes stays, with a
-- throwaway account of its own (0100's shape), so it runs on a fresh instance too:
--   (a) Pause's conformance table, scripts/data-pause-conformance.mjs embedded as written there
--       (scripts/data-pause.test.mjs fails the build when the two differ), on the new body, with
--       0100's runner: every case on its own throwaway production;
--   (b) #3648's own case through both doors: the feed is paused and moves drivers.2.gap to +1.5,
--       then the hosted page's press, and later the owner's Data view, edits drivers.0.gap; Resume
--       must air +1.5, and keep a held /update for drivers.2.gap.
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
    {"name":"a press that takes a key out of a list row supersedes a held /update for it","bindings":{"Grid":{"f0":"drivers.0.pit"}},"data":{"drivers":[{"gap":1,"pit":"OUT"}]},"steps":[{"op":"pause"},{"op":"update","graphic":"Grid","data":{"f0":"IN"}},{"op":"press","patch":{"drivers":[{"gap":1}]}},{"op":"resume"}],"rows":[],"data_after":{"drivers":[{"gap":1}]}}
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
begin
  foreach v_fn in array array['production_data_leaf_writes(jsonb,jsonb,text[],text[])', 'production_data_list_writes(jsonb,jsonb,text[],text[])',
                              'production_data_holds(jsonb,text[])', 'production_data_without_lists(jsonb)'] loop
    if has_function_privilege('anon', 'public.' || v_fn, 'execute')
       or has_function_privilege('authenticated', 'public.' || v_fn, 'execute') then
      raise exception '0152 self-check failed: a client can reach %', v_fn;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.control_data_apply(uuid,jsonb,text)', 'execute')
     or has_function_privilege('authenticated', 'public.control_data_apply(uuid,jsonb,text)', 'execute')
     or not has_function_privilege('service_role', 'public.control_data_apply(uuid,jsonb,text)', 'execute') then
    raise exception '0152 self-check failed: control_data_apply lost or gained a grant';
  end if;

  begin
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_user, '00000000-0000-0000-0000-000000000000',
              'authenticated', 'authenticated', '0152-self-check@noacg.invalid');
    exception when others then
      raise notice '0152 self-check: no throwaway account could be made (%), skipping the behavioural half', sqlerrm;
      return;
    end;
    if public.feature_denied_for(v_user, 'control.hosted') then
      raise notice '0152 self-check: hosted control is switched off on this instance, skipping the behavioural half';
      raise exception '0152 self-check passed';
    end if;

    -- (a) The conformance table, 0100's runner.
    for v_case in select c.value from jsonb_array_elements(v_cases) c loop
      v_n := v_n + 1;
      v_show := gen_random_uuid();
      insert into public.control_shows (id, owner_id, title, data, bindings)
        values (v_show, v_user, '0152 self-check ' || v_n, v_case->'data', v_case->'bindings')
        returning slug, data_key into v_slug, v_key;
      v_paused := false;
      for v_step in select s.value from jsonb_array_elements(v_case->'steps') s loop
        case v_step->>'op'
          when 'patch' then
            v_ans := public.control_data_patch(v_key, v_step->'patch');
            if v_paused and ((v_ans->>'paused')::boolean is not true or jsonb_array_length(v_ans->'writes') <> 0) then
              raise exception '0152 self-check failed: %: a paused patch did not say so or wrote (%)', v_case->>'name', v_ans;
            end if;
          when 'update' then
            v_event := public.control_data_send(v_key, v_step->>'graphic', v_step->'data');
            if v_paused is distinct from (v_event is null) then
              raise exception '0152 self-check failed: %: an /update answered % while paused=%', v_case->>'name', v_event, v_paused;
            end if;
          when 'press' then perform public.control_data_apply(v_show, v_step->'patch', 'operator');
          when 'owner' then
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            perform public.control_data_owner_patch(v_show, v_step->'patch');
            perform set_config('request.jwt.claims', '', true);
          when 'data' then
            select s.data into v_got from public.control_shows s where s.id = v_show;
            if v_got is distinct from (v_step->'expect') then
              raise exception '0152 self-check failed: % - operators read %, expected %', v_case->>'name', v_got, v_step->'expect';
            end if;
          when 'sheet' then perform public.control_data_apply(v_show, v_step->'patch', 'sheet');
          when 'pause' then
            v_ans := public.control_data_pause_by_slug(v_slug, true);
            v_paused := true;
          when 'resume' then
            v_ans := public.control_data_pause_by_slug(v_slug, false);
            v_paused := false;
          else raise exception '0152 self-check: unknown step %', v_step;
        end case;
      end loop;
      select coalesce(jsonb_agg(jsonb_build_object('graphic', e.graphic, 'src', e.msg->>'src', 'data', e.msg->'data') order by e.id), '[]'::jsonb)
        into v_rows
        from public.control_events e
        where e.show_id = v_show and e.msg->>'t' = 'update';
      if v_rows is distinct from (v_case->'rows') then
        raise exception '0152 self-check failed: % - rows %, expected %', v_case->>'name', v_rows, v_case->'rows';
      end if;
      select s.data into v_got from public.control_shows s where s.id = v_show;
      if v_got is distinct from (v_case->'data_after') then
        raise exception '0152 self-check failed: % - data %, expected %', v_case->>'name', v_got, v_case->'data_after';
      end if;
      if (select s.data_paused or s.data_pending is not null or s.data_held is not null
                 or (s.data_received_at is null) = exists (
                      select 1 from jsonb_array_elements(v_case->'steps') x where x.value->>'op' in ('patch', 'update'))
            from public.control_shows s where s.id = v_show) is distinct from false then
        raise exception '0152 self-check failed: % - the row was not left unpaused, empty and with an honest receipt', v_case->>'name';
      end if;
    end loop;

    -- (b) The doors. The hosted page's press first.
    v_show := gen_random_uuid();
    insert into public.control_shows (id, owner_id, title, output, data, bindings)
      values (v_show, v_user, '0152 self-check doors', '{"v":1,"graphics":[{"key":"Grid"}],"cues":[]}'::jsonb,
              '{"drivers":[{"name":"Ada","gap":"+0.1"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.0"}],"title":"A"}'::jsonb,
              '{"Grid":{"f0":"drivers.0.gap","f1":"drivers.1.gap","f2":"drivers.2.gap","f9":"title"}}'::jsonb)
      returning slug, data_key into v_slug, v_key;
    perform public.control_data_pause_by_slug(v_slug, true);
    perform public.control_data_patch(v_key,
      '{"drivers":[{"name":"Ada","gap":"+0.1"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.5"}]}'::jsonb);
    set local role anon;
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'drivers.0.gap', 'text', '+0.2')));
    execute format('set local role %I', v_role);
    if v_ans #> '{data,drivers}' is distinct from
         '[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.0"}]'::jsonb then
      raise exception '0152 self-check failed: the press did not air as before (%)', v_ans->'data';
    end if;
    v_ans := public.control_data_pause_by_slug(v_slug, false);
    if (select s.data->'drivers' from public.control_shows s where s.id = v_show) is distinct from
         '[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.5"}]'::jsonb
       or v_ans #> '{writes,0,applied}' is distinct from '{"f2":"+1.5"}'::jsonb then
      raise exception '0152 self-check failed: a press during a pause undid the feed''s figure (%)', v_ans;
    end if;

    -- Then the owner's Data view, with a held /update for a field under the list.
    perform public.control_data_pause_by_slug(v_slug, true);
    perform public.control_data_patch(v_key,
      '{"drivers":[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.9"},{"name":"Cy","gap":"+1.5"}]}'::jsonb);
    perform public.control_data_send(v_key, 'Grid', '{"f2":"+2.0"}'::jsonb);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.control_data_owner_set(v_show, '{}'::jsonb, '[{"path":"drivers.0.gap","value":"+0.3"}]'::jsonb);
    execute format('set local role %I', v_role);
    v_ans := public.control_data_pause_by_slug(v_slug, false);
    if (select s.data->'drivers' from public.control_shows s where s.id = v_show) is distinct from
         '[{"name":"Ada","gap":"+0.3"},{"name":"Ben","gap":"+0.9"},{"name":"Cy","gap":"+1.5"}]'::jsonb
       or v_ans #> '{writes,0,applied}' is distinct from '{"f1":"+0.9","f2":"+2.0"}'::jsonb then
      raise exception '0152 self-check failed: an owner edit during a pause undid the feed''s values (%)', v_ans;
    end if;

    raise exception '0152 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm <> '0152 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
