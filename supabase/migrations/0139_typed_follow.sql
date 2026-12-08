-- live-path change: a new trigger on control_shows writes a typed update row when the tree moves a typed graphic's bound value; new functions control_typed_follow_write, control_typed_follow_ready and production_typed_fits; no column, signature, grant or policy of an existing object changes
--
-- THE SERVER FOLLOWS A TYPED OGRAF GRAPHIC ON AIR (#3085, the second option in #1760).
--
-- A native graphic follows the production tree by itself: every writer of the tree (0100's
-- control_data_apply for the API, an operator press, the tick and a source report, and Resume)
-- writes each bound field's new text as an update row. A graphic airing typed data takes none of
-- that text (model/ografTyped.ts `typedOutputGate`), so until now the production page whose own
-- command aired it sent the typed update itself (src/control/typedFollow.ts). A closed page left
-- air on the last value until someone pressed Take or Update.
--
-- Here the database writes that typed update, so any page or none can be open:
--
-- - WHICH GRAPHICS. Only a graphic whose last typed values command carries `follow` (v1): the page
--   puts it there when it took or updated the cue on a published production and this migration
--   answered its boot probe (control_typed_follow_ready). `follow.nodes` holds, per bound field, the
--   field's declared schema node as the page read it from the graphic's manifest. A command
--   without `follow` (an older page, a page booted before this applied) is followed by its page as
--   before, never here; one with it is followed here, never by a page. So exactly one writer per
--   command, read off the log by both sides.
-- - WHAT IS ON AIR. The graphic's newest row that changes typed air, by the page's own rule
--   (src/control/airState.ts `typedAfter`): a typed update airs its envelope, a stop or an
--   operator's native update ends it, a data road's native update (`src`) leaves it.
-- - THE CAPABILITY. The page checked at that command that every output it saw reads typed data.
--   Here, a renderer report written after that command that does not carry the typed state says an
--   output did not read it (an older output, or one that refused it): nothing is written.
-- - THE VALUES. The envelope on air with each field in `follow.nodes` that is bound now replaced by
--   the value at its path in the NEW tree, when that path holds something; a value its node refuses
--   writes nothing for that graphic (the page refuses the whole send the same way); unchanged
--   values write nothing; a typed member over 64 KiB writes nothing.
-- - NEVER AN OLDER TREE. The trigger runs inside the writer's own update of the row, which holds the
--   row lock, and reads NEW.data: the tree as it is committed.
-- - NATIVE UNCHANGED. No native function is replaced. The trigger adds its rows only within the
--   log's 50-per-5-s cap after the writer's own native rows, carries `src: 'follow'` (a data road's
--   row: the quiet window and the API's ingest budget do not count it), and catches any error of
--   its own, so a native write never fails or changes because of it.
--
-- Revert: drop trigger control_shows_typed_follow on public.control_shows, then the three functions.
-- Pages that probed true then send `follow` to a database that ignores it: nobody follows until
-- they reload (the probe then answers false and the page follows again).

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. One value against one declared node: the twin of `validateTyped` (model/ografTyped.ts) ──
-- Answers whether `p_value` fits `p_node` (a TypedNode as the page serialises it in `follow`).
-- An unknown or `unsupported` type never fits: the page's adapter refuses it too
-- (`typedTargetValue`). One difference: `multipleOf` is exact here (numeric), where the page
-- tolerates binary rounding; a value a few units in the last place off is refused here.
create or replace function public.production_typed_fits(p_node jsonb, p_value jsonb, p_depth integer default 0)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_type text := p_node->>'type';
  v_num numeric;
  v_len integer;
  v_prop jsonb;
  v_key text;
begin
  if p_value is null or p_depth > 16 or jsonb_typeof(p_node) is distinct from 'object' then return false; end if;
  case v_type
    when 'string' then if jsonb_typeof(p_value) <> 'string' then return false; end if;
    when 'number' then if jsonb_typeof(p_value) <> 'number' then return false; end if;
    when 'integer' then
      if jsonb_typeof(p_value) <> 'number' then return false; end if;
      if (p_value #>> '{}')::numeric <> trunc((p_value #>> '{}')::numeric) then return false; end if;
    when 'boolean' then if jsonb_typeof(p_value) <> 'boolean' then return false; end if;
    when 'object' then if jsonb_typeof(p_value) <> 'object' then return false; end if;
    when 'array' then if jsonb_typeof(p_value) <> 'array' then return false; end if;
    else return false;
  end case;
  if p_node ? 'enum' then
    if jsonb_typeof(p_node->'enum') <> 'array'
       or not exists (select 1 from jsonb_array_elements(p_node->'enum') e where e.value = p_value) then
      return false;
    end if;
  end if;
  if jsonb_typeof(p_value) = 'number' then
    v_num := (p_value #>> '{}')::numeric;
    if jsonb_typeof(p_node->'minimum') = 'number' and v_num < (p_node->>'minimum')::numeric then return false; end if;
    if jsonb_typeof(p_node->'maximum') = 'number' and v_num > (p_node->>'maximum')::numeric then return false; end if;
    if jsonb_typeof(p_node->'exclusiveMinimum') = 'number' and v_num <= (p_node->>'exclusiveMinimum')::numeric then return false; end if;
    if jsonb_typeof(p_node->'exclusiveMaximum') = 'number' and v_num >= (p_node->>'exclusiveMaximum')::numeric then return false; end if;
    if jsonb_typeof(p_node->'multipleOf') = 'number' and (p_node->>'multipleOf')::numeric > 0
       and mod(v_num, (p_node->>'multipleOf')::numeric) <> 0 then return false; end if;
  end if;
  if jsonb_typeof(p_value) = 'string' then
    -- Code points, as the page counts them.
    v_len := char_length(p_value #>> '{}');
    if jsonb_typeof(p_node->'minLength') = 'number' and v_len < (p_node->>'minLength')::numeric then return false; end if;
    if jsonb_typeof(p_node->'maxLength') = 'number' and v_len > (p_node->>'maxLength')::numeric then return false; end if;
    if p_node->>'colour' = 'rrggbb' and (p_value #>> '{}') !~ '^#[0-9a-f]{6}$' then return false; end if;
    if p_node->>'colour' = 'rrggbbaa' and (p_value #>> '{}') !~ '^#[0-9a-f]{8}$' then return false; end if;
    if p_node ? 'colour' and p_node->>'colour' not in ('rrggbb', 'rrggbbaa') then return false; end if;
  end if;
  if jsonb_typeof(p_value) = 'array' then
    if jsonb_typeof(p_node->'minItems') = 'number' and jsonb_array_length(p_value) < (p_node->>'minItems')::numeric then return false; end if;
    if jsonb_typeof(p_node->'maxItems') = 'number' and jsonb_array_length(p_value) > (p_node->>'maxItems')::numeric then return false; end if;
    if p_node ? 'items' and exists (
      select 1 from jsonb_array_elements(p_value) e
      where not public.production_typed_fits(p_node->'items', e.value, p_depth + 1)) then
      return false;
    end if;
  end if;
  if jsonb_typeof(p_value) = 'object' and jsonb_typeof(p_node->'properties') = 'array' then
    if p_node->'closed' = 'true'::jsonb then
      for v_key in select jsonb_object_keys(p_value) loop
        if not exists (select 1 from jsonb_array_elements(p_node->'properties') p where p.value->>'key' = v_key) then
          return false;
        end if;
      end loop;
    end if;
    for v_prop in select p.value from jsonb_array_elements(p_node->'properties') p loop
      if not (p_value ? (v_prop->>'key')) then
        if v_prop->'required' = 'true'::jsonb then return false; end if;
      elsif not public.production_typed_fits(v_prop->'node', p_value->(v_prop->>'key'), p_depth + 1) then
        return false;
      end if;
    end loop;
  end if;
  return true;
end $$;
revoke execute on function public.production_typed_fits(jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.production_typed_fits(jsonb, jsonb, integer) to service_role;
