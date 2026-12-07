-- live-path change: control_data_adjust_by_slug's body replaced, signature and grants unchanged; two new internal helpers no client can call
--
-- A BOUND LIST PRESS IS THE LIST OPERATION, LANDED ONCE (#2631, the follow-up to #2617 and 0125).
--
-- 0125 made an `adjust` and a declared `set` relative operations with a press id. An event's `add`
-- or `remove` on a bound list (a bingo board's called numbers, a puzzle's revealed letters) still
-- went as one absolute write the page computed from its own tree, in one attempt. Here the page
-- sends the operation itself:
--
--   {id, path, add: 'B7'}      the line goes on the end of the list, unless the list holds it
--   {id, path, remove: 'B7'}   the LAST line equal to it comes off; a line not held leaves the list
--
-- folded under the row lock in press order with the other presses, as `addedValue` and
-- `removedValue` (src/control/listValue.ts) fold them on the page: the list read as its lines
-- (production_data_format, 0048), each trimmed, blanks dropped; the result in the type the leaf
-- had (production_data_set_text, 0125), and a list where there was none. A press that changes
-- nothing (an add of a line held, a remove of one not held) lands, its id recorded, and writes
-- nothing. A leaf that is not a list of plain values (an object, a list of objects) refuses the
-- press, and so does a list press with no place in the tree, each as "not a list: <path>". When a
-- press carries both an operation and a `text`, the operation is what is applied.
--
-- The answer gains `lists: true`, which is how the page knows this function from 0125's. 0125
-- refuses a list press (sent with `by` and `text` null) alone as "not a press", in an answer with no
-- `lists`; the page then writes that press as before #2631, and goes back to the operation once an
-- answer says `lists`.
--
-- What does not change: the signature, the rest of the answer, the grants, the press ids and their 24 hours,
-- the batch and rate limits, the door every write goes through (control_data_patch_by_slug), and
-- what every 0125 press does.
--
-- Revert: restore 0125's control_data_adjust_by_slug (copy it from 0125 section 3), then drop
-- production_data_pressed and production_data_listed.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The list operation, as the page has it ─────────────────────────────────────────────────
-- The leaf after adding (p_add) or removing p_line. Answers the leaf itself, or JSON null for a
-- missing one, when its lines do not change; SQL null when the leaf is not a list of plain values.
create or replace function public.production_data_listed(p_old jsonb, p_line text, p_add boolean)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_trim  constant text := '^\s+|\s+$';
  v_line  text := regexp_replace(coalesce(p_line, ''), v_trim, '', 'g');
  v_text  text;
  v_lines text[] := '{}';
  v_out   text[];
  i       int;
begin
  if p_old is not null and jsonb_typeof(p_old) <> 'null' then
    v_text := public.production_data_format(p_old);
    if v_text is null and not (jsonb_typeof(p_old) = 'array' and jsonb_array_length(p_old) = 0) then
      return null;
    end if;
    select coalesce(array_agg(t.l order by t.o), '{}') into v_lines
      from (select regexp_replace(u.l, v_trim, '', 'g') as l, u.o
              from unnest(string_to_array(coalesce(v_text, ''), E'\n')) with ordinality u(l, o)) t
     where t.l <> '';
  end if;
  v_out := v_lines;
  if v_line <> '' and p_add and not (v_line = any (v_lines)) then
    v_out := v_lines || v_line;
  elsif v_line <> '' and not p_add then
    for i in reverse coalesce(array_length(v_lines, 1), 0) .. 1 loop
      if v_lines[i] = v_line then
        v_out := v_lines[1:i - 1] || v_lines[i + 1:];
        exit;
      end if;
    end loop;
  end if;
  if v_out = v_lines then return coalesce(p_old, 'null'::jsonb); end if;
  -- A new list takes the lines as the page's retypeLeaf does: a line holding a newline is two.
  if p_old is null or jsonb_typeof(p_old) = 'null' then
    return to_jsonb(string_to_array(array_to_string(v_out, E'\n'), E'\n'));
  end if;
  return public.production_data_set_text(p_old, array_to_string(v_out, E'\n'));
end $$;
revoke execute on function public.production_data_listed(jsonb, text, boolean) from public, anon, authenticated;

-- One press's new value for the leaf it is on: the list operation first, then 0125's two. SQL null
-- refuses the press. A press of no known kind answers null too; the caller has refused it already.
create or replace function public.production_data_pressed(p_old jsonb, p_press jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_press->'add') = 'string' then
    return public.production_data_listed(p_old, p_press->>'add', true);
  end if;
  if jsonb_typeof(p_press->'remove') = 'string' then
    return public.production_data_listed(p_old, p_press->>'remove', false);
  end if;
  if jsonb_typeof(p_press->'by') = 'number' then
    return public.production_data_adjusted(p_old, (p_press->>'by')::numeric);
  end if;
  if jsonb_typeof(p_press->'text') = 'string' then
    return public.production_data_set_text(p_old, p_press->>'text');
  end if;
  return null;
end $$;
revoke execute on function public.production_data_pressed(jsonb, jsonb) from public, anon, authenticated;

-- ── 2. The presses ────────────────────────────────────────────────────────────────────────────
-- 0125's function, with a press now also {id, path, add: string} or {id, path, remove: string},
-- every press's value read through production_data_pressed, and a list press that changes nothing
-- landed without a patch unit. Every other line is 0125's.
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
  select s.id, s.owner_id, coalesce(s.data, '{}'::jsonb) into v_show, v_owner, v_tree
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

-- ── 3. Prove it, or refuse to apply ───────────────────────────────────────────────────────────
-- Privileges, then CALLED as a signed-out page would, on a throwaway production, in a block that
-- is always rolled back (0136's shape), so nothing it writes stays.
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_a     text := '00000000-0137-4000-8000-000000000001';
  v_b     text := '00000000-0137-4000-8000-000000000002';
  v_ans   jsonb;
begin
  if not has_function_privilege('anon', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_data_adjust_by_slug(text,jsonb)', 'execute') then
    raise exception '0137 self-check failed: a page cannot reach control_data_adjust_by_slug';
  end if;
  if has_function_privilege('anon', 'public.production_data_listed(jsonb,text,boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.production_data_listed(jsonb,text,boolean)', 'execute')
     or has_function_privilege('anon', 'public.production_data_pressed(jsonb,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.production_data_pressed(jsonb,jsonb)', 'execute') then
    raise exception '0137 self-check failed: a client can reach an internal function';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0137 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, output, data, bindings)
      values (v_show, v_owner, '0137 self-check', '{"v":1,"graphics":[{"key":"Board"}],"cues":[]}'::jsonb,
              '{"called":["B1"],"rep":["A","B","A","C"],"nums":[7],"score":1,"note":{"a":1}}'::jsonb,
              '{"Board":{"f1":"called","f2":"nums","f3":"score","f4":"fresh","f5":"note","f6":"rep"}}'::jsonb)
      returning slug into v_slug;
    set local role anon;

    -- An add, a duplicate add, an add of a line held: one line each, folded in order.
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', v_a, 'path', 'called', 'add', 'G5'),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'called', 'add', ' G5 '),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'called', 'add', 'B1')));
    if v_ans->'data'->'called' <> '["B1","G5"]'::jsonb or jsonb_array_length(v_ans->'landed') <> 3
       or v_ans->'refused' <> '[]'::jsonb or v_ans->'lists' <> 'true'::jsonb then
      raise exception '0137 self-check failed: an add (%)', v_ans;
    end if;
    -- The same id again: landed, applied once (a resend never adds twice, even after a remove).
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'called', 'remove', 'G5'),
      jsonb_build_object('id', v_a, 'path', 'called', 'add', 'G5')));
    if v_ans->'data'->'called' <> '["B1"]'::jsonb or jsonb_array_length(v_ans->'landed') <> 2 then
      raise exception '0137 self-check failed: a resend counted twice (%)', v_ans;
    end if;
    -- A remove takes the LAST equal line only; a line not held leaves the list; an operation wins
    -- over a text riding beside it.
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', v_b, 'path', 'rep', 'remove', 'A', 'text', 'X'),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'rep', 'remove', 'Z')));
    if v_ans->'data'->'rep' <> '["A","B","C"]'::jsonb or jsonb_array_length(v_ans->'landed') <> 2 then
      raise exception '0137 self-check failed: a remove of a repeated line (%)', v_ans;
    end if;
    -- A list of numbers keeps numbers; a missing leaf starts a list; a 0125 press is unchanged.
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'nums', 'add', '9'),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'fresh', 'add', 'K1'),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'score', 'by', 2)));
    if v_ans->'data'->'nums' <> '[7,9]'::jsonb or v_ans->'data'->'fresh' <> '["K1"]'::jsonb
       or v_ans->'data'->'score' <> '3'::jsonb or jsonb_array_length(v_ans->'landed') <> 3 then
      raise exception '0137 self-check failed: types (%)', v_ans;
    end if;
    -- A leaf that is not a list refuses its own press only.
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'note', 'add', 'x'),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'nums.5000', 'add', 'x'),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'called', 'add', 'D')));
    if v_ans->'data'->'note' <> '{"a":1}'::jsonb or v_ans->'data'->'called' <> '["B1","D"]'::jsonb
       or jsonb_array_length(v_ans->'refused') <> 2 or v_ans->'refused'->0->>'reason' <> 'not a list: note'
       or v_ans->'refused'->1->>'reason' <> 'not a list: nums.5000' then
      raise exception '0137 self-check failed: a leaf that is not a list (%)', v_ans;
    end if;

    execute format('set local role %I', v_role);
    raise exception '0137 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0137 self-check skipped the call: hosted control is switched off for the account it used';
    elsif sqlerrm <> '0137 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
