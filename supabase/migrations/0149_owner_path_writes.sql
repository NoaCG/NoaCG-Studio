-- live-path add: a new function control_data_owner_set (the owner's edit with its list leaves addressed by path); no table, trigger or existing function changes
--
-- AN OWNER'S EDIT WRITES ONLY THE LIST LEAVES IT CHANGED (#885).
--
-- A merge patch cannot address one element of a list, so the owner's Data view sent an edit of
-- `drivers.0.gap` as the whole `drivers` list, copied from the page's tree. A page holding an old
-- copy then wrote its old `drivers.2.gap` back over the figure a feed had just put there, and onto
-- the graphic bound to it, with no error: control_data_owner_patch (0100) merges whatever it is
-- sent. This function lets the page send what it changed inside a list as `{path, value}` writes
-- beside the merge patch for the rest, and sets each one on the STORED tree under the row lock:
--
--   control_data_owner_set(p_show, p_patch, p_writes)
--     the owner check of control_data_owner_patch, word for word; the row locked FOR NO KEY UPDATE
--     (the lock control_data_apply takes next, 0071's order), so the stored list cannot move
--     between the read and the write; p_patch merged onto the stored tree, then each write set at
--     its path (production_data_set_path, 0125); then ONE merge patch, p_patch plus the whole list
--     each write sits in taken from that folded tree, through control_data_apply as 'operator',
--     exactly the call control_data_owner_patch makes, so the update rows, the command budget and
--     the pause rules are unchanged.
--
-- The list a write sits in is read under the lock, so every other element is the stored one: a
-- feed's figure stays. At most 200 writes per call; a malformed one refuses the whole call (22023),
-- so a page sees it. A write whose element the stored list no longer holds (a feed shrank or removed
-- the list, or changed an element's type), or with no list above it (the merge patch says those), is
-- skipped and the rest of the edit lands: the page's view of that element is gone, and padding or
-- forcing it would undo the feed. `value: null` sets JSON null; it deletes nothing. A write goes by
-- index, as a binding reads (`drivers.0.gap` is whoever is first), so a feed that re-sorts a list
-- of the same length moves which row an index names for both alike.
--
-- Known limit, unchanged by this file: while Another system is paused, control_data_apply merges an
-- operator write into the held API tree too, and a whole list from `data` there replaces the list
-- the paused feed holds. 0125's presses do the same (#3648).
--
-- The hosted page's presses already go this way (0125, 0137: a press is folded onto the stored tree
-- under the lock and passes 0088's guard), so this is the owner's half. Additive: a new function
-- name no running page calls. It lands before the page that calls it (the old-schema leg, L4 of
-- docs/work-specs/live-safe-migrations/spec.md): that page sends its list edits here, and falls
-- back to control_data_owner_patch, untouched, on a database that does not hold this file yet
-- (PGRST202). Pages on older builds keep control_data_owner_patch.
-- Revert: drop function control_data_owner_set(uuid, jsonb, jsonb).

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The door ───────────────────────────────────────────────────────────────────────────────
create or replace function public.control_data_owner_set(p_show uuid, p_patch jsonb, p_writes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_tree jsonb;
  v_write jsonb;
  v_path text;
  v_at text[];
  v_unit text[];
  v_units text[] := '{}';
  v_unit_text text;
  v_patch jsonb;
  v_node jsonb;
  v_held boolean;
  i int;
begin
  if (select public.is_suspended())
     or not exists (
       select 1 from public.control_shows s
       where s.id = p_show
         and case when s.team_id is null then (select auth.uid()) = s.owner_id
                  else public.is_team_member(s.team_id) end) then
    raise exception 'not your production' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or p_writes is null or jsonb_typeof(p_writes) <> 'array' or jsonb_array_length(p_writes) > 200 then
    raise exception 'not a data patch' using errcode = '22023';
  end if;

  select coalesce(s.data, '{}'::jsonb) into v_tree
    from public.control_shows s where s.id = p_show
    for no key update;
  v_tree := public.jsonb_merge_patch(v_tree, p_patch);

  for v_write in select value from jsonb_array_elements(p_writes) loop
    v_path := v_write->>'path';
    if jsonb_typeof(v_write) <> 'object' or not (v_write ? 'value')
       or jsonb_typeof(v_write->'path') is distinct from 'string' or v_path !~ '^[^.]+(\.[^.]+)*$' then
      raise exception 'not a path write' using errcode = '22023';
    end if;
    v_at := string_to_array(v_path, '.');
    -- The stored tree must still hold the path as the page saw it: a list where a segment indexes,
    -- holding that element (and no further than index 1000, where production_data_set_path stops),
    -- and an object where it names a key, which only the leaf's own key may still lack. A feed that
    -- shrank the list, removed it or changed what an element is has moved on, so the write is
    -- skipped, never padded or forced over it (0088's "ignored, not refused"), and so is a write
    -- the stored tree has no list above (the merge patch says those).
    v_held := true;
    for i in 1 .. cardinality(v_at) loop
      v_node := v_tree #> v_at[1:i - 1];
      if jsonb_typeof(v_node) = 'array' then
        v_held := v_at[i] ~ '^[0-9]{1,4}$' and v_at[i]::int < least(jsonb_array_length(v_node), 1001);
      else
        v_held := jsonb_typeof(v_node) = 'object' and (i = cardinality(v_at) or v_node ? v_at[i]);
      end if;
      exit when not v_held;
    end loop;
    v_unit := public.production_data_patch_unit(v_tree, v_at);
    continue when not v_held or cardinality(v_unit) >= cardinality(v_at);
    v_tree := public.production_data_set_path(v_tree, v_at, v_write->'value');
    v_unit_text := array_to_string(v_unit, '.');
    if not v_unit_text = any (v_units) then v_units := v_units || v_unit_text; end if;
  end loop;

  v_patch := p_patch;
  foreach v_unit_text in array v_units loop
    v_unit := string_to_array(v_unit_text, '.');
    v_patch := public.jsonb_merge_patch(v_patch, public.production_data_nested(v_unit, v_tree #> v_unit));
  end loop;
  return public.control_data_apply(p_show, v_patch, 'operator');
end $$;
revoke execute on function public.control_data_owner_set(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.control_data_owner_set(uuid, jsonb, jsonb) to authenticated, service_role;

-- ── 2. Prove it, or refuse to apply ───────────────────────────────────────────────────────────
-- Privileges, then CALLED as the signed-in owner, on a throwaway production, in a block that is
-- always rolled back (0137's shape), so nothing it writes stays. The case is #885's own: a feed
-- moves drivers.2.gap to +1.5, then a page still holding +1.0 edits drivers.0.gap.
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_ans   jsonb;
  v_refused text;
begin
  if has_function_privilege('anon', 'public.control_data_owner_set(uuid,jsonb,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_data_owner_set(uuid,jsonb,jsonb)', 'execute') then
    raise exception '0149 self-check failed: control_data_owner_set has the wrong grants';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0149 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, output, data, bindings)
      values (v_show, v_owner, '0149 self-check', '{"v":1,"graphics":[{"key":"Grid"}],"cues":[]}'::jsonb,
              '{"drivers":[{"name":"Ada","gap":"+0.1"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.0"}],"title":"A"}'::jsonb,
              '{"Grid":{"f0":"drivers.0.gap","f2":"drivers.2.gap","f9":"title"}}'::jsonb);
    -- The feed.
    perform public.control_data_apply(v_show,
      '{"drivers":[{"name":"Ada","gap":"+0.1"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.5"}]}'::jsonb, 'api');

    perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    -- The stale page's edit, addressed: drivers.0.gap moves, the feed's drivers.2.gap stays, and a
    -- plain key in the same edit lands through the merge patch.
    v_ans := public.control_data_owner_set(v_show, '{"title":"B"}'::jsonb,
      '[{"path":"drivers.0.gap","value":"+0.2"}]'::jsonb);
    if v_ans #> '{data,drivers}' is distinct from
         '[{"name":"Ada","gap":"+0.2"},{"name":"Ben","gap":"+0.5"},{"name":"Cy","gap":"+1.5"}]'::jsonb
       or v_ans #>> '{data,title}' is distinct from 'B' then
      raise exception '0149 self-check failed: an addressed edit did not keep the feed''s figure (%)', v_ans->'data';
    end if;
    execute format('set local role %I', v_role);
    if not exists (select 1 from public.control_events e
                    where e.show_id = v_show and e.graphic = 'Grid' and e.msg #>> '{data,f0}' = '+0.2'
                      and e.msg #>> '{data,f9}' = 'B' and not (e.msg->'data' ? 'f2')) then
      raise exception '0149 self-check failed: the edit''s update row is not the moved fields alone';
    end if;
    set local role authenticated;
    -- A write with no list above it is skipped, the rest of the edit lands; a malformed one
    -- refuses the call.
    v_ans := public.control_data_owner_set(v_show, '{"title":"C"}'::jsonb, '[{"path":"title","value":"X"}]'::jsonb);
    if v_ans #>> '{data,title}' is distinct from 'C' then
      raise exception '0149 self-check failed: a write outside a list was taken (%)', v_ans->'data';
    end if;
    v_refused := null;
    begin
      perform public.control_data_owner_set(v_show, '{}'::jsonb, '[{"value":1}]'::jsonb);
    exception when sqlstate '22023' then v_refused := sqlerrm;
    end;
    if v_refused is distinct from 'not a path write' then
      raise exception '0149 self-check failed: a write with no path was taken (%)', coalesce(v_refused, 'accepted');
    end if;
    -- A write past the stored end (a feed shrank the list) is skipped: nothing padded.
    v_ans := public.control_data_owner_set(v_show, '{}'::jsonb, '[{"path":"drivers.7.gap","value":"x"}]'::jsonb);
    if jsonb_array_length(v_ans #> '{data,drivers}') <> 3 then
      raise exception '0149 self-check failed: a write past the list end padded it (%)', v_ans->'data';
    end if;
    -- Someone else's production is refused as control_data_owner_patch refuses it.
    perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
    v_refused := null;
    begin
      perform public.control_data_owner_set(v_show, '{}'::jsonb, '[{"path":"drivers.0.gap","value":"x"}]'::jsonb);
    exception when sqlstate '42501' then v_refused := sqlerrm;
    end;
    if v_refused is distinct from 'not your production' then
      raise exception '0149 self-check failed: another account wrote the production (%)', coalesce(v_refused, 'accepted');
    end if;

    execute format('set local role %I', v_role);
    raise exception '0149 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0149 self-check skipped the call: hosted control is switched off for the account it used';
    elsif sqlerrm <> '0149 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
