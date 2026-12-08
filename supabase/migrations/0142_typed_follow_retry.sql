-- live-path change: a new trigger control_shows_typed_follow_beat (after an output's once-a-minute stamp on control_shows) retries the typed follow; production_typed_fits, production_typed_bounded and control_typed_follow_values replaced with the same signatures and grants; new functions control_typed_follow_beat, production_typed_float, production_typed_number_length and production_typed_json_length
--
-- THE TYPED FOLLOW RETRIES, AND ITS VALUE CHECK TAKES WHAT THE PAGE TAKES (#3278, items 1 and 2).
--
-- Once a page hands a typed OGraf graphic to the server (0139), no page sends for it, so a value
-- the server skips or refuses stays off air until the next tree write or command.
--
-- 1. A SKIPPED WRITE IS RETRIED. control_typed_follow_write gives up on its 250 ms head wait, on the
--    log's 50-rows-per-5-s cap, and on any error it catches. It needs no "due" mark to be retried:
--    every call builds the envelope from the tree as it is now and compares it with the typed row
--    on air (its own follow rows included), so a call that owes nothing writes nothing, and the
--    next call after a skip writes exactly what was skipped. What it lacked is a next call when
--    nothing else moves: the last value of a burst that ended on the cap (a final score) waited
--    for the next tree write or command, which may never come.
--
--    The retry here is the output's heartbeat. Every open output stamps
--    control_shows.output_seen_at once a minute (control_output_checkin, 0140; control_output_seen,
--    0029, for an older output), so while anything is on air a skipped value lands within about a
--    minute. A renderer's report already retries sooner (0139's commands trigger), but a burst that
--    ends on the cap is usually reported inside the same 5 s, so it is the beat that lands it.
--    A production with nothing listed pays one index lookup per beat, as a tree write does.
--
--    The beat takes the command head with NOWAIT before following, and that NOWAIT is what makes
--    it safe: the check-in holds the production's row while it runs, and a send takes the two the
--    other way round (0071: the head, then the row for its live_cue write), so a beat that waited
--    on the head could deadlock with a Take. A Take holding the head at that moment retries the
--    follow itself (its statement runs the commands trigger), so skipping loses nothing.
--
--    Not retried, as before: a value its node refuses (the same value is refused again until the
--    tree moves), and a graphic whose output read the command without taking typed data (until
--    the next command). Neither is a skip.
--
-- 2. THE SERVER TAKES WHAT THE PAGE TAKES (src/model/ografTyped.ts, read and not changed here).
--    a. Numbers are JavaScript numbers on the page: a value is the nearest float, 1e400 is
--       Infinity (no number), 1e-400 is 0. 0139 compared exact decimals, so it refused
--       0.30000000000000004 as a multiple of 0.1 and 1.0000000000000001 as a whole number, and took
--       1e400. Every number test here (type, enum, bounds, multipleOf) runs on that float
--       (production_typed_float), and multipleOf keeps the page's binary-rounding tolerance:
--       |q - round(q)| <= 4 * 2^-52 * max(1, |q|), q = value / step.
--    b. The 64 KiB limit is the page's TYPED_MAX_SEND_BYTES, which counts the UTF-8 bytes of
--       JSON.stringify of the five members {v, kind, standard, schema, values}. 0139 counted
--       jsonb's text, which puts a space after every ':' and ',' and writes numbers as stored, so
--       it refused envelopes the page sends (9000 list items carry about 9 KB of spaces).
--       production_typed_json_length counts the page's way: compact separators, the same string
--       escapes, numbers as JavaScript writes them. jsonb's text is never shorter, so an envelope
--       whose text fits needs no count. The reader's bounds now come first, with a walk that stops
--       past 10000 values (production_typed_bounded), so the count never walks more than that.
--
-- Not here: item 3 of #3278 (a graphic re-imported with a new schema while on air) needs the page
-- to carry the schema in the mark, and waits for that page change.
--
-- Revert: drop the trigger control_shows_typed_follow_beat and the four new functions, and put back
-- 0139's production_typed_fits, production_typed_bounded and control_typed_follow_values.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. A JSON number as the page reads it ──────────────────────────────────────────────────────
-- The nearest float8, as JSON.parse rounds it: from 2^1024 - 2^970 (halfway from the largest float
-- to 2^1024) it is +-Infinity, at or below 2^-1075 (half the smallest denormal) it is 0. Both
-- literals below are those two numbers exactly (scripts/typed-follow-retry-migration.test.mjs). Postgres raises on both where
-- JSON.parse does not, so they are settled before the cast, and this never raises.
create or replace function public.production_typed_float(p_value jsonb)
returns double precision language sql immutable set search_path = '' as $$
  select case
           when abs(n) >= 179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880177904174497792
             then case when n < 0 then '-Infinity'::double precision else 'Infinity'::double precision end
           when abs(n) <= 0.0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000024703282292062327208828439643411068618252990130716238221279284125033775363510437593264991818081799618989828234772285886546332835517796989819938739800539093906315035659515570226392290858392449105184435931802849936536152500319370457678249219365623669863658480757001585769269903706311928279558551332927834338409351978015531246597263579574622766465272827220056374006485499977096599470454020828166226237857393450736339007967761930577506740176324673600968951340535537458516661134223766678604162159680461914467291840300530057530849048765391711386591646239524912623653881879636239373280423891018672348497668235089863388587925628302755995657524455507255189313690836254779186948667994968324049705821028513185451396213837722826145437693412532098591327667236328125
             then 0::double precision
           else n::double precision
         end
    from (select (p_value #>> '{}')::numeric as n) x
   where jsonb_typeof(p_value) = 'number';
$$;
revoke execute on function public.production_typed_float(jsonb) from public, anon, authenticated;
grant execute on function public.production_typed_float(jsonb) to service_role;

-- ── 2. One value against one declared node: the twin of `validateTyped` ─────────────────────────
-- 0139's, with every number test on the page's float (above). Strings, lists and objects as 0139.
-- extra_float_digits above 0: a float's text is its shortest exact digits, which the quotient
-- below is built from (a float8 cast to numeric keeps only 15 digits).
create or replace function public.production_typed_fits(p_node jsonb, p_value jsonb, p_depth integer default 0)
returns boolean language plpgsql immutable set search_path = '' set extra_float_digits = 1 as $$
declare
  v_type text := p_node->>'type';
  v_num double precision;
  v_bound double precision;
  v_q double precision;
  v_exact numeric;
  v_len integer;
  v_prop jsonb;
  v_key text;
begin
  if p_value is null or p_depth > 16 or jsonb_typeof(p_node) is distinct from 'object' then return false; end if;
  v_num := public.production_typed_float(p_value);
  case v_type
    when 'string' then if jsonb_typeof(p_value) <> 'string' then return false; end if;
    -- `isFiniteNumber`, and `Number.isInteger` for a whole number.
    when 'number' then
      if jsonb_typeof(p_value) <> 'number' or v_num in ('Infinity', '-Infinity') then return false; end if;
    when 'integer' then
      if jsonb_typeof(p_value) <> 'number' or v_num in ('Infinity', '-Infinity') or v_num <> trunc(v_num) then return false; end if;
    when 'boolean' then if jsonb_typeof(p_value) <> 'boolean' then return false; end if;
    when 'object' then if jsonb_typeof(p_value) <> 'object' then return false; end if;
    when 'array' then if jsonb_typeof(p_value) <> 'array' then return false; end if;
    -- Below the field, a node this reader does not carry keeps any value, as `walkValue` does; the
    -- field itself never is one (`typedTargetValue` refuses it).
    when 'unsupported' then return p_depth > 0;
    else return false;
  end case;
  if p_node ? 'enum' then
    -- A Set's `has`: a number equals a number as floats; anything else as JSON.
    if jsonb_typeof(p_node->'enum') <> 'array'
       or not exists (select 1 from jsonb_array_elements(p_node->'enum') e
                       where case when jsonb_typeof(p_value) = 'number'
                                  then jsonb_typeof(e.value) = 'number' and public.production_typed_float(e.value) = v_num
                                  else e.value = p_value end) then
      return false;
    end if;
  end if;
  if jsonb_typeof(p_value) = 'number' then
    -- A bound that is not a number is not declared (the page's manifest read keeps numbers only).
    if jsonb_typeof(p_node->'minimum') = 'number' and v_num < public.production_typed_float(p_node->'minimum') then return false; end if;
    if jsonb_typeof(p_node->'maximum') = 'number' and v_num > public.production_typed_float(p_node->'maximum') then return false; end if;
    if jsonb_typeof(p_node->'exclusiveMinimum') = 'number' and v_num <= public.production_typed_float(p_node->'exclusiveMinimum') then return false; end if;
    if jsonb_typeof(p_node->'exclusiveMaximum') = 'number' and v_num >= public.production_typed_float(p_node->'exclusiveMaximum') then return false; end if;
    v_bound := public.production_typed_float(p_node->'multipleOf');
    if v_bound is not null and v_bound > 0 and v_bound <> 'Infinity' then
      -- The page's `multipleOf`. A quotient that rounds past the largest float is Infinity there
      -- and never fits (a finite one that large is whole and fits); one that would underflow is 0
      -- there and always fits. Both are settled on the exact quotient first, so the float
      -- division neither overflows nor underflows (Postgres raises on both). Each float goes to
      -- numeric through its shortest text, which reads back as the same float: a direct cast
      -- rounds to 15 digits and would put Number.MAX_VALUE past the overflow point.
      v_exact := v_num::text::numeric / v_bound::text::numeric;
      if public.production_typed_float(to_jsonb(v_exact)) in ('Infinity', '-Infinity') then return false; end if;
      if abs(v_exact) >= 1e-300 then
        v_q := v_num / v_bound;
        if abs(v_q - round(v_q)) > 4 * 2.220446049250313e-16 * greatest(1, abs(v_q)) then return false; end if;
      end if;
    end if;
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

-- ── 3. The page's size measure ─────────────────────────────────────────────────────────────────
-- How many characters JavaScript writes for a number (Number#toString, as JSON.stringify writes
-- it): the shortest digits that read back as the same float (Postgres' float8 text with
-- extra_float_digits above 0 is exactly those digits), placed by JavaScript's rule: whole up to
-- 21 digits, a decimal point down to 1e-6, an exponent with its sign beyond. A non-finite number
-- is written null, and -0 is written 0.
create or replace function public.production_typed_number_length(p_value double precision)
returns integer language plpgsql immutable set search_path = '' set extra_float_digits = 1 as $$
declare
  v_text text;
  v_parts text[];
  v_digits text;
  v_n integer;
  v_k integer;
begin
  if p_value is null or p_value in ('Infinity', '-Infinity', 'NaN') then return 4; end if;
  if p_value = 0 then return 1; end if;
  v_text := abs(p_value)::text;
  v_parts := regexp_match(v_text, '^([0-9])(?:\.([0-9]+))?e([+-][0-9]+)$');
  if v_parts is not null then
    v_digits := v_parts[1] || coalesce(v_parts[2], '');
    v_n := v_parts[3]::integer + 1;
  else
    v_parts := regexp_match(v_text, '^([0-9]+)(?:\.([0-9]+))?$');
    if v_parts[1] <> '0' then
      v_digits := v_parts[1] || coalesce(v_parts[2], '');
      v_n := length(v_parts[1]);
    else
      v_digits := ltrim(v_parts[2], '0');
      v_n := length(v_digits) - length(v_parts[2]);
    end if;
  end if;
  v_digits := rtrim(v_digits, '0');
  v_k := length(v_digits);
  return (case when p_value < 0 then 1 else 0 end)
    + case
        when v_k <= v_n and v_n <= 21 then v_n
        when 0 < v_n and v_n <= 21 then v_k + 1
        when -6 < v_n and v_n <= 0 then 2 - v_n + v_k
        else v_k + (case when v_k > 1 then 1 else 0 end) + 2 + length(abs(v_n - 1)::text)
      end;
end $$;
revoke execute on function public.production_typed_number_length(double precision) from public, anon, authenticated;
grant execute on function public.production_typed_number_length(double precision) to service_role;

-- The UTF-8 bytes of JSON.stringify of a value read by JSON.parse: compact ':' and ',', strings
-- and keys escaped as jsonb escapes them (the same short forms and \u00xx as JavaScript), numbers
-- as above, or with p_exact false as jsonb writes them (a cheap count never below the page's).
-- Walks every node, so it is called only on a value within the reader's bounds.
create or replace function public.production_typed_json_length(p_value jsonb, p_exact boolean)
returns bigint language sql immutable set search_path = '' as $$
  with recursive walk(v) as (
    select p_value
    union all
    select c.value
      from walk w
      cross join lateral (
        select e.value from jsonb_each(case when jsonb_typeof(w.v) = 'object' then w.v end) e
        union all
        select a.value from jsonb_array_elements(case when jsonb_typeof(w.v) = 'array' then w.v end) a
      ) c
  )
  select coalesce(sum(case jsonb_typeof(walk.v)
           when 'object' then 2 + (select coalesce(sum(octet_length(to_jsonb(k.key)::text) + 2), 0) - least(count(*), 1)
                                     from jsonb_object_keys(walk.v) k(key))
           when 'array' then 2 + greatest(jsonb_array_length(walk.v) - 1, 0)
           when 'number' then case when p_exact then public.production_typed_number_length(public.production_typed_float(walk.v))
                                   else octet_length(walk.v::text) end
           else octet_length(walk.v::text)
         end), 0)::bigint
    from walk;
$$;
revoke execute on function public.production_typed_json_length(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.production_typed_json_length(jsonb, boolean) to service_role;

-- The reader's bounds (`readJson`): 0139's, with a walk that stops once it has seen 10001 values,
-- so a long list costs no more than the bound. 0139 ran it only on text under 64 KiB.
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
  select count(*) <= 10000 and not coalesce(bool_or(jsonb_typeof(seen.v) in ('object', 'array') and seen.d >= 16), false)
    from (select walk.v, walk.d from walk limit 10001) seen;
$$;
revoke execute on function public.production_typed_bounded(jsonb) from public, anon, authenticated;
grant execute on function public.production_typed_bounded(jsonb) to service_role;

-- ── 4. The envelope a follow sends, or null: 0139's, with the page's size measure ──────────────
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
  v_page jsonb;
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
  -- The reader's bounds first: its walk stops past 10000 values, so what follows walks no more.
  if not public.production_typed_bounded(v_values) then return null; end if;
  -- The page's TYPED_MAX_SEND_BYTES over the five members it sends. jsonb's text is never shorter
  -- than that count, so text that fits needs no count. Past it, the separators are counted first
  -- with numbers as jsonb writes them (never shorter than JavaScript's), and each number is
  -- written JavaScript's way only when that is still over.
  if octet_length(v_env::text) > 65536 then
    v_page := jsonb_build_object('v', v_env->'v', 'kind', v_env->'kind', 'standard', v_env->'standard',
                                 'schema', v_env->'schema', 'values', v_values);
    if public.production_typed_json_length(v_page, false) > 65536
       and public.production_typed_json_length(v_page, true) > 65536 then
      return null;
    end if;
  end if;
  return v_env;
end $$;
revoke execute on function public.control_typed_follow_values(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.control_typed_follow_values(jsonb, jsonb, jsonb) to service_role;

-- ── 5. The retry: an output's beat follows again ───────────────────────────────────────────────
create or replace function public.control_typed_follow_beat()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.production_typed_follows f where f.show_id = new.id) then
    return null;
  end if;
  begin
    -- Never wait: a command holding the head retries the follow itself.
    perform 1 from public.control_heads h where h.show_id = new.id for update nowait;
  exception when others then
    return null;
  end;
  perform public.control_typed_follow_write(new.id, null);
  return null;
end $$;
revoke execute on function public.control_typed_follow_beat() from public, anon, authenticated;

-- ── 6. Prove it, or refuse to apply: CALL every body ───────────────────────────────────────────
-- 0139's triggers exist now, so the throwaway production's tree writes and commands run them for
-- real. The beat's trigger is created in the tail, where no check may run, so it runs here on a
-- temporary table of this session (0139's shape). Every row is undone by the passing raise.
create temporary table typed_follow_beat_check (id uuid, output_seen_at timestamptz);
create trigger typed_follow_beat_check after update of output_seen_at on pg_temp.typed_follow_beat_check
  for each row when (new.output_seen_at is not null)
  execute function public.control_typed_follow_beat();

do $$
declare
  v_owner uuid;
  v_show uuid := gen_random_uuid();
  v_take jsonb := '{"t":"update","data":{},"typed":{"v":1,"kind":"values","standard":"c","schema":"s","values":{"f0":"Anna","f1":1}},"follow":{"v":1,"nodes":{"f1":{"type":"integer","minimum":0}}}}';
  v_big jsonb := '{"t":"update","data":{},"typed":{"v":1,"kind":"values","standard":"c","schema":"s","values":{}},"follow":{"v":1,"nodes":{"a":{"type":"array","items":{"type":"integer"}},"b":{"type":"string"}}}}';
  v_tree jsonb;
  v_got jsonb;
  v_i integer;
begin
  -- (a) Numbers as the page reads them: these fit.
  if not (public.production_typed_fits('{"type":"number","multipleOf":0.1}', '0.30000000000000004')
          and public.production_typed_fits('{"type":"number","multipleOf":0.1}', '0.3')
          and public.production_typed_fits('{"type":"number","multipleOf":0.01}', '1.1')
          and public.production_typed_fits('{"type":"number","multipleOf":0.1}', '1e-17')
          and public.production_typed_fits('{"type":"number","multipleOf":3}', '1e300')
          and public.production_typed_fits('{"type":"integer"}', '1.0000000000000001')
          and public.production_typed_fits('{"type":"number","maximum":0.3}', '0.30000000000000001')
          and public.production_typed_fits('{"type":"number","enum":[0.3]}', '0.30000000000000001')
          and public.production_typed_fits('{"type":"number","minimum":0}', '1e-400')
          and public.production_typed_fits('{"type":"number","maximum":0}', '2e-324')
          and public.production_typed_fits('{"type":"number","exclusiveMinimum":0}', '3e-324')
          and public.production_typed_fits('{"type":"number"}', '1.7976931348623158e308')
          and public.production_typed_fits('{"type":"number","multipleOf":1}', '1.5e308')
          and public.production_typed_fits('{"type":"number","multipleOf":2}', '1.7976931348623157e308')
          and public.production_typed_fits('{"type":"number","multipleOf":1}', '1.7976931348623157e308')
          and public.production_typed_fits('{"type":"number","multipleOf":1e-300}', '1e-10')) then
    raise exception '0142 self-check failed: a number the page takes was refused';
  end if;
  -- These do not.
  if public.production_typed_fits('{"type":"number","multipleOf":0.1}', '0.31')
     or public.production_typed_fits('{"type":"number","multipleOf":1}', '2.5')
     or public.production_typed_fits('{"type":"number","multipleOf":1e-10}', '1e300')
     or public.production_typed_fits('{"type":"number","multipleOf":0.25}', '1.7976931348623157e308')
     or public.production_typed_fits('{"type":"number"}', '1e400')
     or public.production_typed_fits('{"type":"number"}', '1.7976931348623159e308')
     or public.production_typed_fits('{"type":"number","exclusiveMinimum":0}', '2e-324')
     or public.production_typed_fits('{"type":"integer"}', '-1e400')
     or public.production_typed_fits('{"type":"integer"}', '2.5')
     or public.production_typed_fits('{"type":"number","exclusiveMaximum":0.3}', '0.30000000000000001')
     or public.production_typed_fits('{"type":"number","enum":[0.3]}', '0.31') then
    raise exception '0142 self-check failed: a number the page refuses was taken';
  end if;

  -- (b) The page's size measure, against JSON.stringify of JSON.parse of each.
  if public.production_typed_json_length('[1.50, 1e21, 1e-7, 0.000001, 123456789012345678901234567890, -0.5, 100, 5e-324, 1e15, 1e-5, 123e18, -0.0, 1e400, 1e-400]', true) <> 120
     or public.production_typed_json_length('{"a\u0001\n": "x\"\\\t\u001f/é€😀", "": [], "e": {}, "t": [true, false, null]}', true) <> 74
     or public.production_typed_json_length('{"k": {"a": [1, {"b": "c"}], "d": 2.25}}', true) <> 34 then
    raise exception '0142 self-check failed: the size measure is not the page''s';
  end if;

  -- (c) The grants: none of the new functions is a client's.
  if has_function_privilege('anon', 'public.production_typed_float(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.production_typed_json_length(jsonb, boolean)', 'execute')
     or has_function_privilege('anon', 'public.production_typed_number_length(double precision)', 'execute')
     or has_function_privilege('authenticated', 'public.control_typed_follow_beat()', 'execute')
     or has_function_privilege('anon', 'public.production_typed_fits(jsonb,jsonb,integer)', 'execute') then
    raise exception '0142 self-check failed: the grants are not as declared';
  end if;

  -- (d) and (e) need a throwaway production. (e) A burst that ends on the cap: its last value lands
  --     on the next beat.
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0142 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, data, bindings)
      values (v_show, v_owner, '0142 self-check', '{"m":{"s":1}}'::jsonb, '{"Hair":{"f1":"m.s"}}'::jsonb);
    insert into public.control_heads (show_id) values (v_show);
    -- (d) An envelope the page sends at exactly 64 KiB is written; one byte more is not. (Here, after
    --     the throwaway production's insert: the live-path gate lets a file call a control_ function
    --     only once it has inserted rows of its own.)
    v_tree := jsonb_build_object('a', (select jsonb_agg(0) from generate_series(1, 9000)), 'b', repeat('x', 47461));
    if public.control_typed_follow_values(v_big, v_tree, '{"a":"a","b":"b"}') is null then
      raise exception '0142 self-check failed: an envelope of 65536 bytes by the page''s measure was refused';
    end if;
    v_tree := jsonb_build_object('a', (select jsonb_agg(0) from generate_series(1, 9000)), 'b', repeat('x', 47462));
    if public.control_typed_follow_values(v_big, v_tree, '{"a":"a","b":"b"}') is not null then
      raise exception '0142 self-check failed: an envelope of 65537 bytes by the page''s measure was taken';
    end if;
    -- Numbers jsonb writes long and the page short: over 1 MB of jsonb text, about 22 KB sent.
    v_tree := jsonb_build_object('a', (select jsonb_agg(1e300) from generate_series(1, 3600)), 'b', 'x');
    if public.control_typed_follow_values(v_big, v_tree, '{"a":"a","b":"b"}') is null then
      raise exception '0142 self-check failed: an envelope the page sends was refused for its numbers'' digits';
    end if;
    insert into pg_temp.typed_follow_beat_check values (v_show, null);
    -- The marked Take: 0139's commands trigger lists its graphic.
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Hair', v_take);
    -- Fifty more commands fill the log's cap for the next 5 s.
    for v_i in 1..50 loop
      insert into public.control_events (show_id, graphic, msg) values (v_show, 'Other', '{"t":"update","data":{}}');
    end loop;
    -- The final value: the tree moves while the cap is full, so 0139 writes nothing.
    update public.control_shows s set data = '{"m":{"s":6}}'::jsonb where s.id = v_show;
    if exists (select 1 from public.control_events e where e.show_id = v_show and e.msg->>'src' = 'follow') then
      raise exception '0142 self-check failed: a follow wrote past the cap';
    end if;
    -- The cap's 5 s pass, and the output beats: the final value is written.
    update public.control_events e set created_at = now() - interval '10 seconds' where e.show_id = v_show;
    update pg_temp.typed_follow_beat_check c set output_seen_at = now() where c.id = v_show;
    select e.msg into v_got from public.control_events e
     where e.show_id = v_show and e.msg->>'src' = 'follow' order by e.id desc limit 1;
    if v_got->'typed'->'values' is distinct from '{"f0":"Anna","f1":6}'::jsonb then
      raise exception '0142 self-check failed: the beat did not land the final value (%)', v_got;
    end if;
    -- A beat with nothing owed writes nothing.
    update pg_temp.typed_follow_beat_check c set output_seen_at = now() + interval '1 minute' where c.id = v_show;
    if (select count(*) from public.control_events e where e.show_id = v_show and e.msg->>'src' = 'follow') <> 1 then
      raise exception '0142 self-check failed: a beat with nothing owed wrote';
    end if;
    raise exception '0142 self-check passed';
  exception when others then
    if sqlerrm <> '0142 self-check passed' then raise; end if;
  end;
end $$;

-- ── 7. The tail: the beat's trigger, one statement on control_shows ────────────────────────────
set lock_timeout = '40ms';
set statement_timeout = '55ms';
create trigger control_shows_typed_follow_beat
  after update of output_seen_at on public.control_shows
  for each row when (new.output_seen_at is not null)
  execute function public.control_typed_follow_beat();
-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
