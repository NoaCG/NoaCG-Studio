-- live-path change: production_data_moved's body replaced; signature, grants and every caller unchanged
--
-- A SHARED NUMBER WRITTEN WITH TWO DECIMALS KEEPS TWO AFTER A PRESS (#5383, #5378).
--
-- 0180 took the zeros at the end off every answer, so "12.50" and 1 made "13.5". Here a value stored
-- as text with exactly two decimals and no exponent keeps two, unless the answer has more, as the
-- page's own sum does (`adjustedValue`, src/control/adjustedValue.ts).
--
-- What does not change: the figure itself, every other figure (half points: "2.5" and 0.5 make "3"),
-- a value stored as a number, which is trimmed as before, the type of the stored value, the lowest
-- figure, what refuses a press, and the grants. Nothing stored is rewritten.
--
-- A page shows the answer and predicts nothing, so pages from before this file need nothing. A typed
-- graphic that limits the length of a text may refuse "10.50" where "10.5" fitted.
--
-- Revert: restore 0180's production_data_moved.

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
    -- Written with exactly two decimals and no exponent: two are kept, unless the answer has more.
    if length(coalesce(v_read[2], v_read[3])) = 2 and v_read[4] is null and scale(v_to) < 2 then
      v_to := round(v_to, 2);
    end if;
    return to_jsonb(v_to::text);
  end if;
  return to_jsonb(v_to);
end $$;
revoke execute on function public.production_data_moved(jsonb, numeric, numeric) from public, anon, authenticated;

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
     or has_function_privilege('authenticated', 'public.production_data_moved(jsonb,numeric,numeric)', 'execute') then
    raise exception '0211 self-check failed: a client can reach an internal function';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0211 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title, output, data, bindings)
      values (v_show, v_owner, '0211 self-check', '{"v":1,"graphics":[{"key":"Board"}],"cues":[]}'::jsonb,
              '{"home":"12.50","away":"2.5","low":"0.50"}'::jsonb,
              '{"Board":{"f1":"home","f2":"away","f3":"low"}}'::jsonb)
      returning slug into v_slug;

    for v_case in select * from (values
      ('"12.50"'::jsonb, '{"by": 1}'::jsonb,            '"13.50"'::jsonb),
      ('"13.00"',       '{"by": -1}',                   '"12.00"'),
      ('"12.75"',       '{"by": 0.25}',                 '"13.00"'),
      ('"2.50"',        '{"by": 0.5}',                  '"3.00"'),
      ('"22.30"',       '{"by": 1}',                    '"23.30"'),
      ('"0.50"',        '{"by": -0.5}',                 '"0.00"'),
      ('"-0.50"',       '{"by": 1}',                    '"0.50"'),
      ('"7,50"',        '{"by": 1}',                    '"8.50"'),
      ('"12.50 EUR"',   '{"by": 1}',                    '"13.50"'),
      ('"12.50"',       '{"by": 0.125}',                '"12.625"'),
      ('"0.50"',        '{"by": -1, "min": 0}',         '"0.00"'),
      ('"0.50"',        '{"by": -1, "min": 0.125}',     '"0.125"'),
      ('"12.50"',       '{"by": -5, "min": 10}',        '"10.00"'),
      ('"2.5"',         '{"by": 0.5}',                  '"3"'),
      ('"2.5"',         '{"by": 1}',                    '"3.5"'),
      ('"3.0"',         '{"by": 1}',                    '"4"'),
      ('"1.250"',       '{"by": 1}',                    '"2.25"'),
      ('"1.50e1"',      '{"by": 1}',                    '"16"'),
      ('"12.5"',        '{"by": 0.25}',                 '"12.75"'),
      ('"4"',           '{"by": 1}',                    '"5"'),
      ('"1,250"',       '{"by": 1}',                    '"2"'),
      ('"LOVE"',        '{"by": 1}',                    '"1"'),
      ('""',            '{"by": 1}',                    '"1"'),
      ('12.50',         '{"by": 1}',                    '13.5'),
      ('12.75',         '{"by": 0.25}',                 '13'),
      ('2.5',           '{"by": 0.5}',                  '3'),
      ('4',             '{"by": 1}',                    '5'),
      ('null',          '{"by": 1}',                    '1'),
      (null,            '{"by": -1}',                   '-1'),
      ('true',          '{"by": 1}',                    null)
    ) t(old, press, want) loop
      v_got := public.production_data_pressed(v_case.old, v_case.press);
      -- Text beside text: as jsonb, 13.5 and 13.50 are the same number.
      if v_got::text is distinct from v_case.want::text then
        raise exception '0211 self-check failed: % pressed with % gave %, not %', v_case.old, v_case.press, v_got, v_case.want;
      end if;
    end loop;

    -- The same through the door a page calls, two presses on one path folded in order.
    set local role anon;
    v_ans := public.control_data_adjust_by_slug(v_slug, jsonb_build_array(
      jsonb_build_object('id', gen_random_uuid(), 'path', 'home', 'by', 1),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'away', 'by', 0.5),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'low', 'by', -1, 'min', 0),
      jsonb_build_object('id', gen_random_uuid(), 'path', 'low', 'by', -1, 'min', 0)));
    if v_ans->'data' <> '{"home":"13.50","away":"3","low":"0.00"}'::jsonb or jsonb_array_length(v_ans->'landed') <> 4 then
      raise exception '0211 self-check failed: presses through the door (%)', v_ans;
    end if;

    execute format('set local role %I', v_role);
    raise exception '0211 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0211 self-check skipped the call: hosted control is switched off for the account it used';
    elsif sqlerrm <> '0211 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
