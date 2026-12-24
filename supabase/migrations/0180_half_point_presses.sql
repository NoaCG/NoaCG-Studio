-- live-path change: production_data_pressed's body replaced, signature and grants unchanged; one new internal helper no client can call
--
-- A PRESS ON A SHARED NUMBER KEEPS ITS DECIMALS, AND STOPS AT ITS LOWEST FIGURE (#4151, #4083).
--
-- 0125's production_data_adjusted read the leading WHOLE number of the stored value, so a +1 on a
-- score of 2.5 stored 3. Here a press moves the figure as the page does (`adjustedValue`,
-- src/control/adjustedValue.ts): decimals kept, a comma before one or two digits read as a decimal
-- comma and answered with a point, no trailing zeros. A press may carry `min`,
-- {id, path, by: -1, min: 0}: a lowering press stops there, and a figure already below it is held.
-- A press with no `min`, or one that is not a number, has no lower limit, as before.
--
-- What does not change: whole numbers, the type of the stored value, what refuses a press, the
-- press ids, the limits, the door every write goes through and the grants.
--
-- control_data_adjust_by_slug calls production_data_pressed by name, so its body stays. 0125's
-- production_data_adjusted is left in place and no longer called.
--
-- Revert: restore 0137's production_data_pressed (section 1), then drop production_data_moved.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.production_data_moved(p_old jsonb, p_by numeric, p_min numeric)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_read text[];
  v_whole text;
  v_from numeric := 0;
  v_to numeric;
begin
  if p_old is not null and jsonb_typeof(p_old) not in ('number', 'string', 'null') then
    return null;
  end if;
  v_read := regexp_match(coalesce(p_old #>> '{}', ''),
    '^\s*([+-]?[0-9]*)(?:\.([0-9]+)|,([0-9]{1,2})(?![0-9]))?(?:[eE]([+-]?[0-9]{1,2}))?');
  v_whole := coalesce(v_read[1], '');
  if concat(v_whole, v_read[2], v_read[3]) ~ '[0-9]' then
    v_from := (case when v_whole ~ '[0-9]' then v_whole else v_whole || '0' end
      || '.' || coalesce(v_read[2], v_read[3], '0') || 'e' || coalesce(v_read[4], '0'))::numeric;
  end if;
  v_to := v_from + p_by;
  if p_by < 0 and v_to < p_min then
    v_to := least(v_from, p_min);
  end if;
  v_to := trim_scale(v_to);
  if jsonb_typeof(p_old) = 'string' then
    return to_jsonb(v_to::text);
  end if;
  return to_jsonb(v_to);
end $$;
revoke execute on function public.production_data_moved(jsonb, numeric, numeric) from public, anon, authenticated;

-- 0137's, but for the `by` line.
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
    return public.production_data_moved(p_old, (p_press->>'by')::numeric,
      case when jsonb_typeof(p_press->'min') = 'number' then (p_press->>'min')::numeric end);
  end if;
  if jsonb_typeof(p_press->'text') = 'string' then
    return public.production_data_set_text(p_old, p_press->>'text');
  end if;
  return null;
end $$;
revoke execute on function public.production_data_pressed(jsonb, jsonb) from public, anon, authenticated;

-- ── Self-check, on a throwaway production that is rolled back ─────────────────────────────────
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_case  record;
  v_got   jsonb;
  v_ans   jsonb;
begin
  if has_function_privilege('anon', 'public.production_data_moved(jsonb,numeric,numeric)', 'execute')
     or has_function_privilege('authenticated', 'public.production_data_moved(jsonb,numeric,numeric)', 'execute')
     or has_function_privilege('anon', 'public.production_data_pressed(jsonb,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.production_data_pressed(jsonb,jsonb)', 'execute') then
    raise exception '0180 self-check failed: a client can reach an internal function';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0180 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, output, data, bindings)
      values (v_show, v_owner, '0180 self-check', '{"v":1,"graphics":[{"key":"Board"}],"cues":[]}'::jsonb,
              '{"home":2.5,"away":"7,5","low":1}'::jsonb,
              '{"Board":{"f1":"home","f2":"away","f3":"low"}}'::jsonb)
      returning slug into v_slug;

    for v_case in select * from (values
      ('2.5'::jsonb,    '{"by": 1}'::jsonb,             '3.5'::jsonb),
      ('"2.5"',         '{"by": 1}',                    '"3.5"'),
      ('"7,5"',         '{"by": -1}',                   '"6.5"'),
      ('0.1',           '{"by": 0.2}',                  '0.3'),
      ('2.5',           '{"by": 0.5}',                  '3'),
      ('"-.5"',         '{"by": 1}',                    '"0.5"'),
      ('4',             '{"by": 1}',                    '5'),
      ('"4"',           '{"by": 1, "min": null}',       '"5"'),
      ('"1,250"',       '{"by": 1}',                    '"2"'),
      ('"LOVE"',        '{"by": 1}',                    '"1"'),
      ('null',          '{"by": 1}',                    '1'),
      (null,            '{"by": -1}',                   '-1'),
      ('0',             '{"by": -1}',                   '-1'),
      ('0',             '{"by": -1, "min": 0}',         '0'),
      ('"0.5"',         '{"by": -1, "min": 0}',         '"0"'),
      ('-3',            '{"by": -1, "min": 0}',         '-3'),
      ('-3',            '{"by": 1, "min": 0}',          '-2'),
      ('true',          '{"by": 1}',                    null),
      ('["B1"]',        '{"add": "B2"}',                '["B1", "B2"]'),
      ('3',             '{"text": "0"}',                '0')
    ) t(old, press, want) loop
      v_got := public.production_data_pressed(v_case.old, v_case.press);
      if v_got is distinct from v_case.want then
        raise exception '0180 self-check failed: % pressed with % gave %, not %', v_case.old, v_case.press, v_got, v_case.want;
      end if;
    end loop;

    -- The same through the door a page calls, two presses on one path folded in order.
    set local role anon;
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'home', 'by', 1),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'away', 'by', -1),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'low', 'by', -1, 'min', 0),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'low', 'by', -1, 'min', 0)));
    if v_ans->'data' <> '{"home":3.5,"away":"6.5","low":0}'::jsonb or jsonb_array_length(v_ans->'landed') <> 4 then
      raise exception '0180 self-check failed: presses through the door (%)', v_ans;
    end if;

    execute format('set local role %I', v_role);
    raise exception '0180 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0180 self-check skipped the call: hosted control is switched off for the account it used';
    elsif sqlerrm <> '0180 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
