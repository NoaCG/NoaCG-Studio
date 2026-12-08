-- live-path change: two new triggers (control_shows after a tree write, control_events after a command) write a typed update row for a typed graphic the page handed to the server; a new table production_typed_follows and new functions control_typed_follow_write, control_typed_follow_values, control_typed_follow_ready, production_typed_fits and production_typed_bounded; no existing function, column, grant or policy changes
--
-- THE SERVER FOLLOWS A TYPED OGRAF GRAPHIC ON AIR (#3085, the second option in #1760).
--
-- A native graphic follows the production tree by itself: every writer of the tree (0100's
-- control_data_apply for the API, an operator press, the tick and a source report, and Resume)
-- writes each bound field's new text as an update row. A graphic airing typed data takes none of
-- that text (model/ografTyped.ts `typedOutputGate`), so until now the production page whose own
-- command aired it sent the typed update itself (src/control/typedFollow.ts), and a closed page
-- left air on the last value until someone pressed Take or Update.
--
-- Here the database writes that typed update, so any page or none can be open.
--
-- WHO FOLLOWS. Only a graphic whose last typed values command carries `follow` (v1). The page puts
-- it there on a Take or an Update of a published production once this migration answered its probe
-- (control_typed_follow_ready). `follow.nodes` holds, per bound field, the field's declared schema
-- node as the page read it from the graphic's manifest. A command without `follow` (an older page,
-- a page that probed before this applied) is followed by its page as before and never here; one
-- with it is followed here and by no page. Both sides read that off the log, so each command has
-- exactly one writer.
--
-- WHAT IS ON AIR. The graphic's newest row that changes typed air, by the page's rule
-- (src/control/airState.ts `typedAfter`): a typed update airs its envelope, a stop or an operator's
-- native update ends it, a data road's native update (`src`) leaves it. That row is read under the
-- command head's lock (control_heads, FOR UPDATE, the lock every command takes to be numbered), so
-- a Take, an Update or an Out committed meanwhile is always seen: a follow row never lands on top
-- of a newer command.
--
-- WHEN. After every write of the tree (`control_shows.data`), and once after a marked command
-- lands, so a Take the page made from a tree a moment old is put right at once. A graphic the
-- server follows is listed in production_typed_follows (a hint kept beside the log, never the truth:
-- the log is read every time). A production with none listed costs one index lookup per tree write.
--
-- THE VALUES. The envelope on air with each field of `follow.nodes` that is bound now taking the
-- value at its path in the tree as it is (NEW.data, under the writer's row lock: never an older
-- tree), when that path holds something. A value its node refuses writes nothing for that graphic,
-- as the page refuses the whole send; unchanged values, or a typed member over 64 KiB, write
-- nothing, and so do values past the reader's bounds (10000 values, 16 levels), as the page's
-- `typedForSend` refuses them. The refusal still shows on an open page (typedFollow.ts).
--
-- THE CAPABILITY. The page checked at the command that every output it saw reads typed data. Here,
-- a renderer report that has read past that command (its `seq`) without the typed state says an
-- output did not take it (an older output, or one that refused it): nothing is written.
--
-- NATIVE UNCHANGED. No native function is replaced. A follow row carries `src: 'follow'` (a data
-- road's row: the quiet window and the API's ingest budget do not count it) and is written only
-- within the log's 50-per-5-s cap left after the writer's own native rows. Every error of its own
-- is caught, its lock wait is 250 ms (as the frame's), and a write that does not reach a listed
-- graphic does nothing but the lookup.
--
-- Revert: drop the triggers control_shows_typed_follow and control_events_typed_follow, then the
-- table and the five functions. Pages that probed true then send `follow` to a database that
-- ignores it: such a graphic is followed by nobody until a page reloads (its probe then answers
-- false and the page follows again).

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. One value against one declared node: the twin of `validateTyped` (model/ografTyped.ts) ──
-- Answers whether `p_value` fits `p_node` (a TypedNode as the page serialises it in `follow`).
-- A field whose own node is `unsupported`, or of a type this does not know, never fits (the page's
-- adapter refuses it too, `typedTargetValue`); an `unsupported` node below it takes any value. One difference: `multipleOf` is exact here (numeric), where the page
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
    -- Below the field, a node this reader does not carry keeps any value, as `walkValue` does; the
    -- field itself never is one (`typedTargetValue` refuses it).
    when 'unsupported' then return p_depth > 0;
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

-- Whether a value keeps to the reader's bounds (`readJson` in model/ografTyped.ts, which the
-- output reads an envelope through): at most 10000 values, and no object or list 16 levels below
-- the top. Each fitting field alone can be within them while the values together are not.
create or replace function public.production_typed_bounded(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  with recursive walk(v, d) as (
    select p_value, 0
    union all
    select c.value, w.d + 1
      from walk w
      cross join lateral (
        select e.value from jsonb_each(case when jsonb_typeof(w.v) = 'object' then w.v end) e
        union all
        select a.value from jsonb_array_elements(case when jsonb_typeof(w.v) = 'array' then w.v end) a
      ) c
     where w.d < 16
  )
  select count(*) <= 10000 and not coalesce(bool_or(jsonb_typeof(walk.v) in ('object', 'array') and walk.d >= 16), false)
    from walk;
$$;
revoke execute on function public.production_typed_bounded(jsonb) from public, anon, authenticated;
grant execute on function public.production_typed_bounded(jsonb) to service_role;

-- ── 2. The envelope a follow sends, or null ────────────────────────────────────────────────────
-- The twin of the page's `typedForSend` over the envelope on air (control/typedSend.ts): `p_msg` is
-- the row that aired it, `p_bound` the graphic's bindings now (field -> path). Null: not a marked
-- values envelope, a bound value its node refuses, nothing changed, over 64 KiB, or past the
-- reader's bounds.
create or replace function public.control_typed_follow_values(p_msg jsonb, p_tree jsonb, p_bound jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_env jsonb := p_msg->'typed';
  v_nodes jsonb := p_msg->'follow'->'nodes';
  v_values jsonb;
  v_field text;
  v_node jsonb;
  v_path text;
  v_value jsonb;
begin
  if p_msg->>'t' is distinct from 'update' or jsonb_typeof(v_env) is distinct from 'object'
     or v_env->'v' is distinct from '1'::jsonb or v_env->>'kind' is distinct from 'values'
     or jsonb_typeof(v_env->'values') is distinct from 'object'
     or p_msg->'follow'->'v' is distinct from '1'::jsonb or jsonb_typeof(v_nodes) is distinct from 'object' then
    return null;
  end if;
  v_values := v_env->'values';
  for v_field, v_node in select n.key, n.value from jsonb_each(v_nodes) n loop
    v_path := case when jsonb_typeof(p_bound) = 'object' and jsonb_typeof(p_bound->v_field) = 'string' then p_bound->>v_field end;
    if v_path is null or v_path = '' then continue; end if;
    -- A path that holds nothing yet writes nothing: the value on air stays (0048's rule).
    v_value := p_tree #> string_to_array(v_path, '.');
    if v_value is null then continue; end if;
    if not public.production_typed_fits(v_node, v_value) then return null; end if;
    v_values := jsonb_set(v_values, array[v_field], v_value, true);
  end loop;
  if v_values = v_env->'values' then return null; end if;
  v_env := jsonb_set(v_env, '{values}', v_values);
  -- The page's TYPED_MAX_SEND_BYTES, measured on jsonb's text (a little longer than the page's),
  -- which also bounds the walk below; then the reader's own bounds.
  if octet_length(v_env::text) > 65536 then return null; end if;
  if not public.production_typed_bounded(v_values) then return null; end if;
  return v_env;
end $$;
revoke execute on function public.control_typed_follow_values(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.control_typed_follow_values(jsonb, jsonb, jsonb) to service_role;

-- ── 3. The graphics the server follows, per production ─────────────────────────────────────────
-- A hint beside the log: the newest marked row known per graphic. Every follow reads the log from
-- there and drops the graphic once a stop, an operator's native update or an unmarked typed
-- update ended it. Only this file's functions touch it. Its key to control_shows is added in the
-- tail (section 7), since it locks control_shows.
create table if not exists public.production_typed_follows (
  show_id uuid not null,
  graphic text not null,
  event_id bigint not null,
  primary key (show_id, graphic)
);
alter table public.production_typed_follows enable row level security;
revoke all on table public.production_typed_follows from public, anon, authenticated;
grant all on table public.production_typed_follows to service_role;

-- ── 4. The follow ──────────────────────────────────────────────────────────────────────────────
-- Writes the typed rows the production's listed graphics owe, and answers how many. `p_before` is
-- the tree before the calling tree write, whose native rows come after this and first in the cap
-- (0100's diff, the count that writer checked); null after a statement of commands. Never raises:
-- a failure writes nothing of its own and leaves the caller's write as it was.
create or replace function public.control_typed_follow_write(p_show uuid, p_before jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_lock text := current_setting('lock_timeout');
  v_tree jsonb;
  v_bindings jsonb;
  v_live jsonb;
  v_follow record;
  v_base record;
  v_report jsonb;
  v_env jsonb;
  v_recent integer;
  v_written integer := 0;
  v_id bigint;
  v_seq bigint;
  v_msg jsonb;
begin
  if not exists (select 1 from public.production_typed_follows f where f.show_id = p_show) then
    return 0;
  end if;
  begin
    -- The head first, as every command takes it: whatever committed before is in the log below.
    perform set_config('lock_timeout', '250ms', true);
    select h.live into v_live from public.control_heads h where h.show_id = p_show for update;
    if not found then
      perform set_config('lock_timeout', v_lock, true);
      return 0;
    end if;
    select s.data, s.bindings into v_tree, v_bindings from public.control_shows s where s.id = p_show;
    for v_follow in
      select f.graphic, f.event_id from public.production_typed_follows f
       where f.show_id = p_show
       order by f.graphic
    loop
      select e.id, e.seq, e.msg into v_base
        from public.control_events e
       where e.show_id = p_show and e.id >= v_follow.event_id and e.graphic = v_follow.graphic
         and (e.msg->>'t' = 'stop' or (e.msg->>'t' = 'update' and (e.msg ? 'typed' or not e.msg ? 'src')))
       order by e.id desc
       limit 1;
      if v_base.id is null or v_base.msg->>'t' is distinct from 'update'
         or v_base.msg->'follow'->'v' is distinct from '1'::jsonb or v_base.msg->'typed'->>'kind' is distinct from 'values' then
        -- Ended, or handed back to a page: nothing to follow until the next marked command.
        delete from public.production_typed_follows f where f.show_id = p_show and f.graphic = v_follow.graphic;
        continue;
      end if;
      if v_base.id <> v_follow.event_id then
        update public.production_typed_follows f set event_id = v_base.id
         where f.show_id = p_show and f.graphic = v_follow.graphic;
      end if;
      -- An output that read past this command and does not say it airs typed data did not take it.
      v_report := v_live->v_follow.graphic;
      if jsonb_typeof(v_report->'seq') = 'number' and v_base.seq is not null
         and (v_report->>'seq')::bigint >= v_base.seq and not coalesce(v_report->'state' ? 'typed', false) then
        continue;
      end if;
      v_env := public.control_typed_follow_values(v_base.msg, v_tree, v_bindings->v_follow.graphic);
      if v_env is null then continue; end if;
      if v_recent is null then
        -- The cap as a send counts it (0130): the last 51 command rows, renderer reports aside,
        -- and the calling tree write's native rows still to come.
        select count(*) into v_recent
          from (select e.created_at from public.control_events e
                 where e.show_id = p_show and e.msg->>'t' is distinct from 'live'
                 order by e.id desc limit 51) t
         where t.created_at > now() - interval '5 seconds';
        if p_before is not null then
          v_recent := v_recent + (select count(*)::integer from jsonb_object_keys(public.production_data_changes(v_tree, p_before, v_bindings)));
        end if;
      end if;
      if v_recent + 1 > 50 then exit; end if;
      v_msg := jsonb_build_object('t', 'update', 'data', '{}'::jsonb, 'typed', v_env, 'follow', v_base.msg->'follow', 'src', 'follow');
      -- Numbered from the head this already holds, as control_events_seq numbers a row, so the
      -- insert takes no lock after the head's (a Take holds the head, never the show row).
      update public.control_heads h
         set seq = h.seq + 1,
             graphics = public.control_head_effect(h.graphics, v_follow.graphic, v_msg, 'legacy', 0),
             updated_at = now()
       where h.show_id = p_show
       returning h.seq into v_seq;
      insert into public.control_events (show_id, graphic, msg, seq, created_at)
        values (p_show, v_follow.graphic, v_msg, v_seq, clock_timestamp())
        returning public.control_events.id into v_id;
      update public.production_typed_follows f set event_id = v_id
       where f.show_id = p_show and f.graphic = v_follow.graphic;
      v_recent := v_recent + 1;
      v_written := v_written + 1;
    end loop;
    perform set_config('lock_timeout', v_lock, true);
    return v_written;
  exception when others then
    -- The subtransaction's writes and its lock_timeout are undone with it.
    return 0;
  end;
end $$;
revoke execute on function public.control_typed_follow_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.control_typed_follow_write(uuid, jsonb) to service_role;

-- After a write of the tree or of the bindings: the listed graphics follow it, after the writer's
-- own native rows in the cap (0100's diff, the count the writer checked).
create or replace function public.control_typed_follow_tree()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.control_typed_follow_write(new.id, old.data);
  return null;
end $$;
revoke execute on function public.control_typed_follow_tree() from public, anon, authenticated;

-- After a statement of commands or reports: each marked typed update from a page lists its graphic,
-- then every listed graphic of those productions is followed again from the tree as it is. That
-- puts right at once a Take made from a tree a moment old, and retries a follow a tree write
-- skipped (its lock wait, the cap). A statement of follow rows alone asks nothing. Runs after
-- control_events_frame (trigger names sort), so a command's frame goes out before a follow row of it.
create or replace function public.control_typed_follow_commands()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
  v_show uuid;
begin
  for v_row in
    select f.show_id, f.graphic, max(f.id) as id from fresh f
     where f.msg->>'t' = 'update' and f.msg ? 'follow' and f.msg ? 'typed' and not f.msg ? 'src'
     group by f.show_id, f.graphic
  loop
    begin
      insert into public.production_typed_follows as t (show_id, graphic, event_id)
        values (v_row.show_id, v_row.graphic, v_row.id)
        on conflict (show_id, graphic) do update set event_id = greatest(t.event_id, excluded.event_id);
    exception when others then
      null; -- the command is written; a page's next marked command lists it again
    end;
  end loop;
  for v_show in select distinct f.show_id from fresh f where f.msg->>'src' is distinct from 'follow' loop
    perform public.control_typed_follow_write(v_show, null);
  end loop;
  return null;
end $$;
revoke execute on function public.control_typed_follow_commands() from public, anon, authenticated;

-- ── 5. The page's probe ────────────────────────────────────────────────────────────────────────
-- 1: this database follows marked typed commands. A page that cannot call it (this file not
-- applied) marks nothing and follows its own commands as before.
create or replace function public.control_typed_follow_ready()
returns integer language sql immutable set search_path = '' as $$ select 1 $$;
revoke execute on function public.control_typed_follow_ready() from public;
grant execute on function public.control_typed_follow_ready() to anon, authenticated, service_role;

-- ── 6. Prove it, or refuse to apply: CALL every body ───────────────────────────────────────────
-- The real triggers are created in the tail, where no check may run, so their functions run here
-- through the same triggers on two temporary tables of this session (0138's shape), over a
-- throwaway production in the real tables. Every row is undone by the passing raise.
create temporary table typed_follow_check_shows (id uuid, data jsonb, bindings jsonb);
create trigger typed_follow_check_tree after update of data, bindings on pg_temp.typed_follow_check_shows
  for each row when (old.data is distinct from new.data or old.bindings is distinct from new.bindings)
  execute function public.control_typed_follow_tree();
create temporary table typed_follow_check_events (id bigint, show_id uuid, graphic text, msg jsonb);
create trigger typed_follow_check_commands after insert on pg_temp.typed_follow_check_events
  referencing new table as fresh for each statement execute function public.control_typed_follow_commands();

do $$
declare
  v_owner uuid;
  v_show uuid := gen_random_uuid();
  v_take jsonb := '{"t":"update","data":{},"typed":{"v":1,"kind":"values","standard":"c","schema":"s","values":{"f0":"Anna","f1":1}},"follow":{"v":1,"nodes":{"f1":{"type":"integer","minimum":0}}}}';
  v_lists jsonb := '{"t":"update","data":{},"typed":{"v":1,"kind":"values","standard":"c","schema":"s","values":{}},"follow":{"v":1,"nodes":{"a":{"type":"array","items":{"type":"unsupported"}},"b":{"type":"array","items":{"type":"integer"}}}}}';
  v_id bigint;
  v_n integer;
  v_got jsonb;
begin
  -- (a) The value check, the page's validateTyped one node at a time.
  if not (public.production_typed_fits('{"type":"integer","minimum":0,"maximum":9}', '3')
          and public.production_typed_fits('{"type":"number","multipleOf":0.1}', '0.3')
          and public.production_typed_fits('{"type":"string","maxLength":3}', '"äöü"')
          and public.production_typed_fits('{"type":"string","enum":["a","b"]}', '"b"')
          and public.production_typed_fits('{"type":"string","colour":"rrggbb"}', '"#00ff7f"')
          and public.production_typed_fits('{"type":"array","maxItems":2,"items":{"type":"number"}}', '[1,2]')
          and public.production_typed_fits('{"type":"object","closed":true,"properties":[{"key":"a","required":true,"node":{"type":"boolean"}}]}', '{"a":true}')
          and public.production_typed_fits('{"type":"integer"}', '2.0')
          and public.production_typed_fits('{"type":"object","properties":[{"key":"a","required":false,"node":{"type":"unsupported"}}]}', '{"a":{"any":[1]}}')) then
    raise exception '0139 self-check failed: a value that fits its node was refused';
  end if;
  if public.production_typed_fits('{"type":"integer"}', '"3"')
     or public.production_typed_fits('{"type":"integer"}', '2.5')
     or public.production_typed_fits('{"type":"integer","minimum":0}', '-1')
     or public.production_typed_fits('{"type":"number","exclusiveMaximum":1}', '1')
     or public.production_typed_fits('{"type":"string","maxLength":2}', '"äöü"')
     or public.production_typed_fits('{"type":"string","enum":["a"]}', '"b"')
     or public.production_typed_fits('{"type":"string","colour":"rrggbb"}', '"#00FF7F"')
     or public.production_typed_fits('{"type":"array","items":{"type":"number"}}', '[1,"2"]')
     or public.production_typed_fits('{"type":"array","minItems":2}', '[1]')
     or public.production_typed_fits('{"type":"object","properties":[{"key":"a","required":true,"node":{"type":"boolean"}}]}', '{}')
     or public.production_typed_fits('{"type":"object","closed":true,"properties":[]}', '{"x":1}')
     or public.production_typed_fits('{"type":"object","properties":[{"key":"a","required":false,"node":{"type":"boolean"}}]}', '{"a":null}')
     or public.production_typed_fits('{"type":"unsupported"}', '1')
     or public.production_typed_fits('{"type":"object","properties":[{"key":"a","required":true,"node":{"type":"unsupported"}}]}', '{}')
     or public.production_typed_fits('{"type":"string"}', 'null') then
    raise exception '0139 self-check failed: a value that does not fit its node was taken';
  end if;

  -- (b) The envelope: a bound value over the one on air; a missing path keeps it; unchanged,
  --     unmarked, refused and unbound write nothing.
  v_got := public.control_typed_follow_values(v_take, '{"m":{"s":4}}', '{"f1":"m.s"}');
  if v_got is distinct from '{"v":1,"kind":"values","standard":"c","schema":"s","values":{"f0":"Anna","f1":4}}'::jsonb then
    raise exception '0139 self-check failed: the follow envelope was %', v_got;
  end if;
  if public.control_typed_follow_values(v_take, '{"m":{}}', '{"f1":"m.s"}') is not null
     or public.control_typed_follow_values(v_take, '{"m":{"s":1}}', '{"f1":"m.s"}') is not null
     or public.control_typed_follow_values(v_take - 'follow', '{"m":{"s":4}}', '{"f1":"m.s"}') is not null
     or public.control_typed_follow_values(v_take, '{"m":{"s":-4}}', '{"f1":"m.s"}') is not null
     or public.control_typed_follow_values(v_take, '{"m":{"s":4}}', '{}') is not null then
    raise exception '0139 self-check failed: a follow that owes nothing wrote';
  end if;
  -- Bound values that each fit but break the reader's bounds together (`readJson`: 10000 values,
  -- 16 levels) write nothing, as the page's `typedForSend` refuses them; at the bound they go.
  if public.control_typed_follow_values(v_lists,
       jsonb_build_object('a', (select jsonb_agg(0) from generate_series(1, 5000)), 'b', (select jsonb_agg(0) from generate_series(1, 5000))),
       '{"a":"a","b":"b"}') is not null
     or public.control_typed_follow_values(v_lists,
       jsonb_build_object('a', '[[[[[[[[[[[[[[[[0]]]]]]]]]]]]]]]]'::jsonb), '{"a":"a"}') is not null then
    raise exception '0139 self-check failed: a follow past the reader''s bounds wrote';
  end if;
  if public.control_typed_follow_values(v_lists,
       jsonb_build_object('a', (select jsonb_agg(0) from generate_series(1, 4998)), 'b', (select jsonb_agg(0) from generate_series(1, 4998))),
       '{"a":"a","b":"b"}') is null
     or public.control_typed_follow_values(v_lists,
       jsonb_build_object('a', '[[[[[[[[[[[[[[[0]]]]]]]]]]]]]]]'::jsonb), '{"a":"a"}') is null then
    raise exception '0139 self-check failed: a follow at the reader''s bounds was refused';
  end if;

  -- (c) The grants: the probe is a client's, everything else is not.
  if not has_function_privilege('anon', 'public.control_typed_follow_ready()', 'execute')
     or has_function_privilege('anon', 'public.control_typed_follow_write(uuid,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.control_typed_follow_write(uuid,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.production_typed_fits(jsonb,jsonb,integer)', 'execute')
     or has_table_privilege('anon', 'public.production_typed_follows', 'select')
     or has_table_privilege('authenticated', 'public.production_typed_follows', 'select') then
    raise exception '0139 self-check failed: the grants are not as declared';
  end if;

  -- (d) The follow on a throwaway production, through the triggers' own functions: a marked Take
  --     listed, a bound move followed with the newest value, an output that did not read it,
  --     a retry after a report, and an Out.
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0139 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, data, bindings)
      values (v_show, v_owner, '0139 self-check', '{"m":{"s":1}}'::jsonb, '{"Hair":{"f1":"m.s"}}'::jsonb);
    insert into public.control_heads (show_id) values (v_show);
    insert into pg_temp.typed_follow_check_shows values (v_show, '{"m":{"s":1}}'::jsonb, '{"Hair":{"f1":"m.s"}}'::jsonb);
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Hair', v_take) returning id into v_id;
    -- The command lists its graphic; the tree already holds what it aired, so nothing is written.
    insert into pg_temp.typed_follow_check_events values (v_id, v_show, 'Hair', v_take);
    if not exists (select 1 from public.production_typed_follows f where f.show_id = v_show and f.graphic = 'Hair' and f.event_id = v_id)
       or (select count(*) from public.control_events e where e.show_id = v_show) <> 1 then
      raise exception '0139 self-check failed: a marked command was not listed, or wrote with nothing moved';
    end if;
    -- The tree moves: one typed row, with the newest value, numbered, marked as a data road's.
    update public.control_shows s set data = '{"m":{"s":6}}'::jsonb where s.id = v_show;
    update pg_temp.typed_follow_check_shows c set data = '{"m":{"s":6}}'::jsonb where c.id = v_show;
    select e.msg into v_got from public.control_events e where e.show_id = v_show and e.seq = 2;
    if (select count(*) from public.control_events e where e.show_id = v_show) <> 2
       or v_got->'typed'->'values' is distinct from '{"f0":"Anna","f1":6}'::jsonb
       or v_got->>'src' is distinct from 'follow' or v_got->'follow' is distinct from v_take->'follow' then
      raise exception '0139 self-check failed: the follow row was %', v_got;
    end if;
    -- An output that read past it and does not air typed data: nothing.
    update public.control_heads h set live = jsonb_build_object('Hair', jsonb_build_object('seq', h.seq, 'state', '{}'::jsonb))
     where h.show_id = v_show;
    update public.control_shows s set data = '{"m":{"s":7}}'::jsonb where s.id = v_show;
    update pg_temp.typed_follow_check_shows c set data = '{"m":{"s":7}}'::jsonb where c.id = v_show;
    if (select count(*) from public.control_events e where e.show_id = v_show) <> 2 then
      raise exception '0139 self-check failed: a follow wrote to an output that does not read typed data';
    end if;
    -- It reports that it airs typed data: the report's statement retries the follow.
    update public.control_heads h set live = jsonb_build_object('Hair', jsonb_build_object('seq', h.seq, 'state', '{"typed":{}}'::jsonb))
     where h.show_id = v_show;
    insert into pg_temp.typed_follow_check_events values (0, v_show, 'Hair', '{"t":"live"}');
    select e.msg into v_got from public.control_events e where e.show_id = v_show order by e.id desc limit 1;
    if v_got->'typed'->'values' is distinct from '{"f0":"Anna","f1":7}'::jsonb then
      raise exception '0139 self-check failed: a report did not retry the follow (%)', v_got;
    end if;
    -- An Out ends it: nothing more, and the graphic leaves the list.
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Hair', '{"t":"stop"}');
    update public.control_shows s set data = '{"m":{"s":8}}'::jsonb where s.id = v_show;
    update pg_temp.typed_follow_check_shows c set data = '{"m":{"s":8}}'::jsonb where c.id = v_show;
    if (select count(*) from public.control_events e where e.show_id = v_show and e.msg->>'src' = 'follow') <> 2
       or exists (select 1 from public.production_typed_follows f where f.show_id = v_show) then
      raise exception '0139 self-check failed: a follow wrote after an Out';
    end if;
    raise exception '0139 self-check passed';
  exception when others then
    if sqlerrm <> '0139 self-check passed' then raise; end if;
  end;
end $$;

-- ── 7. The tail: the table's key and the two triggers, one statement on each live table ───────
set lock_timeout = '40ms';
set statement_timeout = '55ms';
alter table public.production_typed_follows
  add constraint production_typed_follows_show_id_fkey foreign key (show_id)
  references public.control_shows (id) on delete cascade not valid;
create trigger control_shows_typed_follow
  after update of data, bindings on public.control_shows
  for each row when (old.data is distinct from new.data or old.bindings is distinct from new.bindings)
  execute function public.control_typed_follow_tree();
create trigger control_events_typed_follow
  after insert on public.control_events
  referencing new table as fresh
  for each statement execute function public.control_typed_follow_commands();
-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
