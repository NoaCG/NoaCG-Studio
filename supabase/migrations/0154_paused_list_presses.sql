-- live-path change: control_data_adjust_by_slug's body replaced, signature and grants unchanged (only a list press while Another system is paused differs)
--
-- A LIST PRESS DURING A DATA PAUSE KEEPS THE LINES THE PAUSED FEED ADDED (#3662).
--
-- While Another system is paused, an operator write airs and also joins the feed's held tree,
-- `data_pending`, so the last value wins at Resume (0100). 0152 made a list write join it leaf by
-- leaf, so the feed's other values stay, but only for a list the write keeps the length of. A bound
-- list press (0137's add and remove: a bingo board's called numbers) changes the length, so the door
-- laid the list air now shows on the held tree whole. Say the paused feed added B7 to `called`. An
-- operator who added G5 during the pause replaced the feed's list, and Resume aired it without B7.
--
-- The fix sits in control_data_adjust_by_slug, the one door that still knows the operation: after
-- the door has written, for each list it wrote because an add or a remove moved it, the held tree
-- takes the batch's adds and removes on that list, folded in press order onto the list it holds (production_data_pressed, 0137, as the
-- page folds them). So the feed's B7 stays, G5 joins it, and Resume airs both. A remove takes the
-- line off the feed's list; a line the feed already removed leaves its list as it is; a list the
-- feed took out starts again with the operator's line, and a remove leaves it out. A value the feed
-- sends after the press is final, as before. A held `/update` for the list is superseded by the
-- press, as 0152 does.
--
-- This departs from 0152's rule that a list a binding names as one field joins the held tree
-- whole ("mixing its elements would air a value nobody sent"). An add or a remove is not a mixture:
-- it is the operator's own operation, applied to the feed's own list, so every line aired was sent
-- by one of them. A `text` press on such a list still joins whole.
--
-- The fold reads the feed's list as 0137 reads air's: lines trimmed, blanks dropped, the result in
-- the type the list had. So a list the feed sent with a blank line or a line holding a newline
-- airs tidied the way air's own list is after a press.
--
-- Where the operation cannot be placed safely, the door's whole list stays, as 0152 left it:
--   - another press in the batch is on a path inside the list (which held element an index means
--     is not knowable);
--   - the list is an element of another list on air (`rounds.0.called`);
--   - the held tree has no place for it (the feed retyped a branch above it to a value, or removed
--     it: then, as with 0152, the door's write brings that branch back), or the feed holds the
--     field as a number, true or false, or an object, or the list holds something that is not a
--     plain value.
-- An owner edit in the Data view that adds or deletes a row still replaces the feed's list: it
-- carries no operation, only the list it ends with, and there is no safe element mapping (#3662).
--
-- Known limit, as 0152's: a list press that changes nothing on air (an add of a line air already
-- shows) writes nothing, so it does not join the held tree (#3663). In a batch where another add
-- or remove on the same list does write, it joins with the rest: the batch's operations are
-- replayed in order, as the page made them.
--
-- Pause's conformance table (scripts/data-pause-conformance.mjs), with list press cases added for
-- this file and a 'list' step that presses through this function as a signed-out page does, runs
-- against the new body in the self-check below, as 0152's ran against its own.
--
-- What does not change: the signature, the grants, the answer, every unpaused press, every press
-- that is not an add or a remove, control_data_apply and Resume (the body is 0137's word for word
-- outside the lines this file adds; scripts/paused-list-presses-migration.test.mjs holds that).
--
-- Revert: restore 0137's control_data_adjust_by_slug (copy it from 0137 section 2).

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The presses: 0137's function, a list press while paused folded onto the held list ──────
-- 0125's function, with a press now also {id, path, add: string} or {id, path, remove: string},
-- every press's value read through production_data_pressed, and a list press that changes nothing
-- landed without a patch unit (0137); while Another system is paused, each list an add or a remove
-- moved joins the held tree as those operations (0154, step 5b).
create or replace function public.control_data_adjust_by_slug(p_slug text, p_presses jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
  v_owner uuid;
  v_tree jsonb;
  v_count int;
  v_recent int;
  v_press jsonb;
  v_id text;
  v_path text;
  v_at text[];
  v_new jsonb;
  v_landed jsonb := '[]'::jsonb;
  v_refused jsonb := '[]'::jsonb;
  v_applied jsonb := '[]'::jsonb;          -- [{id, path, press}] folded, not yet written
  v_stored jsonb;                          -- the tree as stored, which every fold starts from
  v_gone jsonb;
  v_seen text[] := '{}';
  v_units text[] := '{}';                  -- each patch unit once, as its dotted text
  v_unit text;
  v_patch jsonb;
  v_result jsonb;
  v_named text;
  v_tries int := 0;
  v_list boolean;                          -- an add or a remove
  v_placed jsonb;                          -- the tree with this press in it
  v_paused boolean;                        -- Another system is paused (0154)
  v_pending jsonb;                         -- its held tree, as this call found it
  v_next jsonb;                            -- its held tree, as the door left it
  v_lists text[];                          -- each list the door wrote for an add or a remove
  v_fold jsonb;                            -- the held tree the operations fold onto
  v_p text;
begin
  if p_presses is null or jsonb_typeof(p_presses) <> 'array' then
    raise exception 'not a press batch' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_presses);
  if v_count < 1 or v_count > 50 then
    raise exception 'not a press batch' using errcode = '22023';
  end if;

  -- 1. The row's lock first, waiting at most 4 s (an attempt the page gave up on leaves the queue
  --    soon), then hosted control, before anything is read.
  perform set_config('lock_timeout', '4000', true);
  select s.id, s.owner_id, coalesce(s.data, '{}'::jsonb), s.data_paused, s.data_pending
    into v_show, v_owner, v_tree, v_paused, v_pending
    from public.control_shows s where s.slug = p_slug and p_slug is not null
    for no key update;
  if v_show is null then raise exception 'unknown control slug'; end if;
  if public.feature_denied_for(v_owner, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;
  select count(*) into v_recent from public.control_data_presses p
   where p.show_id = v_show and p.created_at > now() - interval '5 seconds';
  if v_recent + v_count > 100 then
    raise exception 'too many presses, slow down' using errcode = 'check_violation';
  end if;

  -- 2 and 3. Each press in order: refused on its own when malformed, landed when already held,
  --    else folded onto the tree.
  v_stored := v_tree;
  for v_press in select value from jsonb_array_elements(p_presses) loop
    v_id := v_press->>'id';
    v_path := v_press->>'path';
    if jsonb_typeof(v_press) <> 'object' or coalesce(v_id, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_refused := v_refused || jsonb_build_object('id', v_id, 'reason', 'not a press');
      continue;
    end if;
    if v_id = any (v_seen) or exists (select 1 from public.control_data_presses p where p.show_id = v_show and p.press_id = v_id::uuid) then
      v_landed := v_landed || to_jsonb(v_id);
      continue;
    end if;
    v_seen := v_seen || v_id;
    v_list := coalesce(jsonb_typeof(v_press->'add'), '') = 'string' or coalesce(jsonb_typeof(v_press->'remove'), '') = 'string';
    if jsonb_typeof(v_press->'path') <> 'string' or v_path !~ '^[^.]+(\.[^.]+)*$'
       or not (v_list or jsonb_typeof(v_press->'by') = 'number' or jsonb_typeof(v_press->'text') = 'string') then
      -- A list press is never refused as "not a press": the page reads that as 0125's answer.
      v_refused := v_refused || jsonb_build_object('id', v_id, 'reason',
        case when v_list then 'not a list: ' || coalesce(v_path, '') else 'not a press' end);
      continue;
    end if;
    v_at := string_to_array(v_path, '.');
    v_new := public.production_data_pressed(v_tree #> v_at, v_press);
    if v_new is null then
      v_refused := v_refused || jsonb_build_object('id', v_id, 'reason',
        case when v_list then 'not a list: ' else 'not a number: ' end || v_path);
      continue;
    end if;
    -- A list press that changes nothing lands and writes nothing.
    if v_list and v_new is not distinct from coalesce(v_tree #> v_at, 'null'::jsonb) then
      v_applied := v_applied || jsonb_build_object('id', v_id, 'path', v_path, 'press', v_press);
      continue;
    end if;
    -- A press with no place in the tree (a list index past 1000) is refused on its own.
    v_placed := public.production_data_set_path(v_tree, v_at, v_new);
    if v_placed #> v_at is distinct from v_new then
      v_refused := v_refused || jsonb_build_object('id', v_id, 'reason',
        case when v_list then 'not a list: ' || v_path else 'not a press' end);
      continue;
    end if;
    v_tree := v_placed;
    v_applied := v_applied || jsonb_build_object('id', v_id, 'path', v_path, 'press', v_press);
  end loop;

  -- 4 and 5. ONE absolute merge patch through the operator door, each unit once. A path the door
  --    refuses (not a bound path, not a field value) refuses the presses on it, above it or below
  --    it, and only those: the others are folded again from the stored tree and written. Any other
  --    error ends the call.
  loop
    v_tree := v_stored;
    v_units := '{}';
    for v_press in select x.value->'press' from jsonb_array_elements(v_applied) x loop
      v_at := string_to_array(v_press->>'path', '.');
      v_new := public.production_data_pressed(v_tree #> v_at, v_press);
      continue when (coalesce(jsonb_typeof(v_press->'add'), '') = 'string' or coalesce(jsonb_typeof(v_press->'remove'), '') = 'string')
                    and v_new is not distinct from coalesce(v_tree #> v_at, 'null'::jsonb);
      v_tree := public.production_data_set_path(v_tree, v_at, v_new);
      v_unit := array_to_string(public.production_data_patch_unit(v_tree, v_at), '.');
      if not v_unit = any (v_units) then v_units := v_units || v_unit; end if;
    end loop;
    exit when cardinality(v_units) = 0;
    v_tries := v_tries + 1;
    v_patch := '{}'::jsonb;
    foreach v_unit in array v_units loop
      v_patch := public.jsonb_merge_patch(v_patch,
        public.production_data_nested(string_to_array(v_unit, '.'), v_tree #> string_to_array(v_unit, '.')));
    end loop;
    begin
      v_result := public.control_data_patch_by_slug(p_slug, v_patch);
      exit;
    exception when sqlstate '42501' then
      v_named := substring(sqlerrm from '^not a (?:bound path|field value): (.+)$');
      if v_named is null or v_tries > 50 then raise; end if;
      select coalesce(jsonb_agg(x.value), '[]'::jsonb) into v_gone
        from jsonb_array_elements(v_applied) x
       where x.value->>'path' = v_named or starts_with(x.value->>'path', v_named || '.')
             or starts_with(v_named, (x.value->>'path') || '.');
      -- The door named a path no press is on (a branch above a whole list): the presses under the
      -- unit it belongs to go, as nothing narrower can be told apart.
      if jsonb_array_length(v_gone) = 0 then
        select coalesce(jsonb_agg(x.value), '[]'::jsonb) into v_gone
          from jsonb_array_elements(v_applied) x, unnest(v_units) u
         where (v_named = u or starts_with(v_named, u || '.') or starts_with(u, v_named || '.'))
           and (x.value->>'path' = u or starts_with(x.value->>'path', u || '.'));
      end if;
      if jsonb_array_length(v_gone) = 0 then raise; end if;
      select v_refused || coalesce(jsonb_agg(jsonb_build_object('id', g.value->>'id', 'reason', sqlerrm)), '[]'::jsonb)
        into v_refused from jsonb_array_elements(v_gone) g;
      select coalesce(jsonb_agg(x.value), '[]'::jsonb) into v_applied
        from jsonb_array_elements(v_applied) x
       where not (x.value in (select g.value from jsonb_array_elements(v_gone) g));
    end;
  end loop;

  -- A press the door's answer does not hold (a leaf inside a list that nothing binds, which the
  -- door leaves alone) did not land: refused, never recorded.
  if v_result is not null then
    select coalesce(jsonb_agg(a.value), '[]'::jsonb) into v_refused
      from (select value from jsonb_array_elements(v_refused)
            union all
            select jsonb_build_object('id', x.value->>'id', 'reason', 'not a bound path: ' || (x.value->>'path'))
              from jsonb_array_elements(v_applied) x
             where (v_result->'data') #> string_to_array(x.value->>'path', '.')
                   is distinct from v_tree #> string_to_array(x.value->>'path', '.')) a;
    select coalesce(jsonb_agg(x.value), '[]'::jsonb) into v_applied
      from jsonb_array_elements(v_applied) x
     where (v_result->'data') #> string_to_array(x.value->>'path', '.')
           is not distinct from v_tree #> string_to_array(x.value->>'path', '.');
  end if;

  -- 5b. Another system paused (0154, #3662): the door laid the list air now shows on the held tree
  --    whole, as 0152 does for a list that changed length. For each list the door wrote because an
  --    add or a remove moved it, the held tree takes the operations instead, folded in press order onto the list it
  --    holds, so the lines the paused feed added stay and Resume airs both. Only where every press
  --    on or under that list is an add or a remove at it, no list on air holds it as an element, and
  --    the held tree has a place for it; anywhere else the door's whole list stays, as before.
  if v_paused and v_result is not null then
    select coalesce(array_agg(distinct x.value->>'path'), '{}') into v_lists
      from jsonb_array_elements(v_applied) x
     where (coalesce(jsonb_typeof(x.value #> '{press,add}'), '') = 'string'
            or coalesce(jsonb_typeof(x.value #> '{press,remove}'), '') = 'string')
       and x.value->>'path' = any (v_units);
    select s.data_pending into v_next from public.control_shows s where s.id = v_show;
    v_fold := coalesce(v_pending, v_stored);
    foreach v_p in array v_lists loop
      v_at := string_to_array(v_p, '.');
      continue when exists (
        select 1 from jsonb_array_elements(v_applied) x
         where (x.value->>'path' = v_p or starts_with(x.value->>'path', v_p || '.'))
           and not (x.value->>'path' = v_p
                    and (coalesce(jsonb_typeof(x.value #> '{press,add}'), '') = 'string'
                         or coalesce(jsonb_typeof(x.value #> '{press,remove}'), '') = 'string')));
      continue when public.production_data_patch_unit(v_stored, v_at) is distinct from v_at
                 or not public.production_data_holds(v_fold, v_at)
                 or coalesce(jsonb_typeof(v_fold #> v_at), 'null') not in ('array', 'string', 'null');
      v_new := v_fold #> v_at;
      for v_press in select x.value->'press' from jsonb_array_elements(v_applied) x where x.value->>'path' = v_p loop
        v_new := public.production_data_pressed(v_new, v_press);
        exit when v_new is null;
      end loop;
      continue when v_new is null;
      -- A remove from a list the feed took out leaves it out.
      if v_fold #> v_at is null and v_new = 'null'::jsonb then
        v_next := v_next #- v_at;
      else
        v_next := public.production_data_set_path(v_next, v_at, v_new);
      end if;
    end loop;
    update public.control_shows s set data_pending = v_next
     where s.id = v_show and s.data_pending is distinct from v_next;
  end if;

  -- 6. The ids, the prune, the answer.
  insert into public.control_data_presses (show_id, press_id)
    select v_show, (x.value->>'id')::uuid from jsonb_array_elements(v_applied) x
    on conflict do nothing;
  delete from public.control_data_presses p
   where p.show_id = v_show and p.created_at < now() - interval '24 hours';
  select v_landed || coalesce(jsonb_agg(x.value->'id'), '[]'::jsonb) into v_landed from jsonb_array_elements(v_applied) x;
  if v_result is null then
    select jsonb_build_object('data', coalesce(s.data, '{}'::jsonb), 'writes', '[]'::jsonb) into v_result
      from public.control_shows s where s.id = v_show;
  end if;
  return jsonb_build_object('data', v_result->'data', 'writes', coalesce(v_result->'writes', '[]'::jsonb),
    'landed', v_landed, 'refused', v_refused, 'lists', true);
end $$;
revoke execute on function public.control_data_adjust_by_slug(text, jsonb) from public;
grant execute on function public.control_data_adjust_by_slug(text, jsonb) to anon, authenticated, service_role;

-- ── 2. Prove it, or refuse to apply ───────────────────────────────────────────────────────────
-- Privileges, then CALLED, in a block that is always rolled back, so nothing it writes stays, with a
-- throwaway account of its own (0152's shape), so it runs on a fresh instance too: Pause's
-- conformance table, scripts/data-pause-conformance.mjs embedded as written there
-- (scripts/data-pause.test.mjs fails the build when the two differ), with 0152's runner and a
-- 'list' step that presses as a signed-out hosted page: every case on its own throwaway production.
-- The first list case is #3662's: the feed adds B7 while paused, the operator adds G5, Resume airs
-- both.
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
    {"name":"a list the API turned into a number while paused takes a list press whole, as before","bindings":{"Board":{"f0":"called"}},"data":{"called":["B1"]},"steps":[{"op":"pause"},{"op":"patch","patch":{"called":7}},{"op":"list","path":"called","add":"G5"},{"op":"resume"}],"rows":[{"graphic":"Board","src":"operator","data":{"f0":"B1\nG5"}}],"data_after":{"called":["B1","G5"]}}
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
  foreach v_fn in array array['production_data_pressed(jsonb,jsonb)', 'production_data_holds(jsonb,text[])',
                              'production_data_patch_unit(jsonb,text[])', 'production_data_set_path(jsonb,text[],jsonb)'] loop
    if has_function_privilege('anon', 'public.' || v_fn, 'execute')
       or has_function_privilege('authenticated', 'public.' || v_fn, 'execute') then
      raise exception '0154 self-check failed: a client can reach %', v_fn;
    end if;
  end loop;
  if not has_function_privilege('anon', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute') then
    raise exception '0154 self-check failed: control_data_adjust_by_slug lost a grant';
  end if;

  begin
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_user, '00000000-0000-0000-0000-000000000000',
              'authenticated', 'authenticated', '0154-self-check@noacg.invalid');
    exception when others then
      raise notice '0154 self-check: no throwaway account could be made (%), skipping the behavioural half', sqlerrm;
      return;
    end;

    -- (a) The conformance table, 0100's runner.
    for v_case in select c.value from jsonb_array_elements(v_cases) c loop
      v_n := v_n + 1;
      v_show := gen_random_uuid();
      insert into public.control_shows (id, owner_id, title, data, bindings)
        values (v_show, v_user, '0154 self-check ' || v_n, v_case->'data', v_case->'bindings')
        returning slug, data_key into v_slug, v_key;
      -- Asked once a throwaway production exists, so the file calls nothing on clients' rows.
      if v_n = 1 and public.feature_denied_for(v_user, 'control.hosted') then
        raise notice '0154 self-check: hosted control is switched off on this instance, skipping the behavioural half';
        raise exception '0154 self-check passed';
      end if;
      v_paused := false;
      for v_step in select s.value from jsonb_array_elements(v_case->'steps') s loop
        case v_step->>'op'
          when 'patch' then
            v_ans := public.control_data_patch(v_key, v_step->'patch');
            if v_paused and ((v_ans->>'paused')::boolean is not true or jsonb_array_length(v_ans->'writes') <> 0) then
              raise exception '0154 self-check failed: %: a paused patch did not say so or wrote (%)', v_case->>'name', v_ans;
            end if;
          when 'update' then
            v_event := public.control_data_send(v_key, v_step->>'graphic', v_step->'data');
            if v_paused is distinct from (v_event is null) then
              raise exception '0154 self-check failed: %: an /update answered % while paused=%', v_case->>'name', v_event, v_paused;
            end if;
          when 'press' then perform public.control_data_apply(v_show, v_step->'patch', 'operator');
          when 'owner' then
            perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            perform public.control_data_owner_patch(v_show, v_step->'patch');
            perform set_config('request.jwt.claims', '', true);
          when 'data' then
            select s.data into v_got from public.control_shows s where s.id = v_show;
            if v_got is distinct from (v_step->'expect') then
              raise exception '0154 self-check failed: % - operators read %, expected %', v_case->>'name', v_got, v_step->'expect';
            end if;
          when 'list' then
            set local role anon;
            select jsonb_agg(p.value || jsonb_build_object('id', gen_random_uuid()) order by p.ordinality)
              into v_got
              from jsonb_array_elements(coalesce(v_step->'presses', jsonb_build_array(v_step - 'op'))) with ordinality p;
            v_ans := public.control_data_adjust_by_slug(v_slug, v_got);
            execute format('set local role %I', v_role);
            if jsonb_array_length(v_ans->'landed') <> jsonb_array_length(v_got) then
              raise exception '0154 self-check failed: %: the list press did not land (%)', v_case->>'name', v_ans;
            end if;
          when 'sheet' then perform public.control_data_apply(v_show, v_step->'patch', 'sheet');
          when 'pause' then
            v_ans := public.control_data_pause_by_slug(v_slug, true);
            v_paused := true;
          when 'resume' then
            v_ans := public.control_data_pause_by_slug(v_slug, false);
            v_paused := false;
          else raise exception '0154 self-check: unknown step %', v_step;
        end case;
      end loop;
      select coalesce(jsonb_agg(jsonb_build_object('graphic', e.graphic, 'src', e.msg->>'src', 'data', e.msg->'data') order by e.id), '[]'::jsonb)
        into v_rows
        from public.control_events e
        where e.show_id = v_show and e.msg->>'t' = 'update';
      if v_rows is distinct from (v_case->'rows') then
        raise exception '0154 self-check failed: % - rows %, expected %', v_case->>'name', v_rows, v_case->'rows';
      end if;
      select s.data into v_got from public.control_shows s where s.id = v_show;
      if v_got is distinct from (v_case->'data_after') then
        raise exception '0154 self-check failed: % - data %, expected %', v_case->>'name', v_got, v_case->'data_after';
      end if;
      if (select s.data_paused or s.data_pending is not null or s.data_held is not null
                 or (s.data_received_at is null) = exists (
                      select 1 from jsonb_array_elements(v_case->'steps') x where x.value->>'op' in ('patch', 'update'))
            from public.control_shows s where s.id = v_show) is distinct from false then
        raise exception '0154 self-check failed: % - the row was not left unpaused, empty and with an honest receipt', v_case->>'name';
      end if;
    end loop;


    raise exception '0154 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm <> '0154 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
