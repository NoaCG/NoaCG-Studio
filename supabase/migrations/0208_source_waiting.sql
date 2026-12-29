-- live-path add: control_source_waiting tells which graphics wait for a broken cell, control_source_let_go shows their new values
--
-- A PAGE THAT READS NO SHEET LEARNS THAT A GRAPHIC WAITS (#5086, docs/work-specs/type-on-graphic/spec.md
-- Part 6, rules 13 to 16). A reader that keeps a graphic's old values whole, because a cell is broken,
-- says so in the source's status (`waiting`: the graphics with their cells, and the writes held back).
-- That status was answered only to a reader, by the lease. The phone page never reads a source.
--
-- control_source_waiting(slug) answers {source id: [the graphics that wait]} and writes nothing: no
-- lease, no row, no turn of the server's own reads moved. Left out are a source that is no longer
-- connected, and a wait whose values are all in the production's data already.
--
-- control_source_let_go(slug, source, graphics) is the operator's "Show the new values" in one step. Under
-- the source's row lock it compares the graphics the operator was shown with those that wait now, writes
-- what waits through the operator's door (control_data_patch_by_slug, with all its guards), and notes it as
-- a reader would (control/sheetSource.ts `letThrough`): the values as written, and the lost names that
-- were let through. The turn is given up, so a read that was under way, worked out from what was
-- before, writes nothing. It answers
--   {"ok": true, "data": the tree}
--   {"ok": false, "changed": true}   other graphics or cells wait now: nothing written
--   {"ok": false, "gone": true}      nothing waits any more: nothing written
--
-- WHO MAY is what 0097 says of the lease: whoever has the control slug, which can already read this
-- status by the lease and write these paths by the operator's door.
--
-- LOCK ORDER: the source's row, then the show, as control_source_settle. A wait for either is bounded.
--
-- Additive: two new functions. Revert: drop them, and the phone page says nothing.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- What the operator is shown of a wait. The names behind it (`lost`) are the readers' own business.
create or replace function public.source_waiting_shown(p_waiting jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(g.value - 'lost' order by g.ordinality), '[]'::jsonb)
    from jsonb_array_elements(case jsonb_typeof(p_waiting->'graphics') when 'array' then p_waiting->'graphics' else '[]'::jsonb end)
         with ordinality g;
$$;
revoke execute on function public.source_waiting_shown(jsonb) from public, anon, authenticated;
grant execute on function public.source_waiting_shown(jsonb) to service_role;

-- The writes of a wait that the published row can take, as control_source_settle tells them (0097): a path it
-- binds, whose value may be replaced, with objects above it. A field that was disconnected, or connected
-- seconds ago, never holds the rest back.
create or replace function public.source_waiting_writes(p_waiting jsonb, p_bindings jsonb, p_data jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(w.key, w.value), '{}'::jsonb)
    from jsonb_each(case jsonb_typeof(p_waiting->'writes') when 'object' then p_waiting->'writes' else '{}'::jsonb end) w
    cross join lateral (select string_to_array(w.key, '.') as seg) k
   where exists (select 1 from jsonb_each(coalesce(p_bindings, '{}'::jsonb)) g
                   cross join lateral jsonb_each_text(case when jsonb_typeof(g.value) = 'object' then g.value else '{}'::jsonb end) f
                  where f.value = w.key)
     and public.production_data_may_replace(coalesce(p_data, '{}'::jsonb) #> k.seg, w.value)
     and not exists (select 1 from generate_series(1, array_length(k.seg, 1) - 1) i
                      where coalesce(jsonb_typeof(p_data #> k.seg[1:i]), 'null') not in ('object', 'null'));
$$;
revoke execute on function public.source_waiting_writes(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.source_waiting_writes(jsonb, jsonb, jsonb) to service_role;

create or replace function public.control_source_waiting(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_show uuid;
  v_sources jsonb;
  v_bindings jsonb;
  v_data jsonb;
begin
  select s.id, s.sources, s.bindings, s.data into v_show, v_sources, v_bindings, v_data
    from public.control_shows s where s.slug = p_slug and p_slug is not null;
  if v_show is null then raise exception 'unknown control slug'; end if;
  return (
    select coalesce(jsonb_object_agg(r.source_id, public.source_waiting_shown(r.status->'waiting')), '{}'::jsonb)
      from public.control_source_reads r
     where r.show_id = v_show
       and r.status ? 'waiting'
       and exists (select 1 from jsonb_array_elements(case jsonb_typeof(v_sources) when 'array' then v_sources else '[]'::jsonb end) e
                    where e.value->>'id' = r.source_id)
       and exists (select 1 from jsonb_each_text(public.source_waiting_writes(r.status->'waiting', v_bindings, v_data)) w
                    where (v_data #>> string_to_array(w.key, '.')) is distinct from w.value));
end $$;
revoke execute on function public.control_source_waiting(text) from public;
grant execute on function public.control_source_waiting(text) to anon, authenticated, service_role;

create or replace function public.control_source_let_go(p_slug text, p_source text, p_graphics jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
  v_read public.control_source_reads%rowtype;
  v_waiting jsonb;
  v_shown jsonb;
  v_writes jsonb;
  v_path text;
  v_value jsonb;
  v_one jsonb;
  v_seg text[];
  v_i int;
  v_patch jsonb := '{}'::jsonb;
  v_notes jsonb;
  v_result jsonb;
begin
  perform set_config('lock_timeout', '2s', true);
  select s.id into v_show
    from public.control_shows s
    cross join lateral jsonb_array_elements(case jsonb_typeof(s.sources) when 'array' then s.sources else '[]'::jsonb end) e
   where s.slug = p_slug and p_slug is not null and e.value->>'id' = p_source;
  if v_show is null then
    if not exists (select 1 from public.control_shows s where s.slug = p_slug and p_slug is not null) then
      raise exception 'unknown control slug';
    end if;
    return jsonb_build_object('ok', false, 'gone', true);
  end if;
  select * into v_read from public.control_source_reads r
    where r.show_id = v_show and r.source_id = p_source for update;
  v_waiting := v_read.status->'waiting';
  -- The production's lock before its values are judged, as settle: they are the ones the write lands on.
  select public.source_waiting_writes(v_waiting, s.bindings, s.data) into v_writes
    from public.control_shows s where s.id = v_show for no key update;
  if v_waiting is null or coalesce(v_writes, '{}'::jsonb) = '{}'::jsonb then
    return jsonb_build_object('ok', false, 'gone', true);
  end if;
  v_shown := public.source_waiting_shown(v_waiting);
  if v_shown is distinct from p_graphics then
    return jsonb_build_object('ok', false, 'changed', true);
  end if;

  for v_path, v_value in select w.key, w.value from jsonb_each(v_writes) w loop
    v_seg := string_to_array(v_path, '.');
    v_one := v_value;
    for v_i in reverse coalesce(array_length(v_seg, 1), 0) .. 1 loop
      v_one := jsonb_build_object(v_seg[v_i], v_one);
    end loop;
    v_patch := public.jsonb_merge_patch(v_patch, v_one);
  end loop;
  v_result := public.control_data_patch_by_slug(p_slug, v_patch);

  -- `shownKey` and `namesNote` of control/wholeGraphic.ts.
  select coalesce(jsonb_object_agg('#shown:' || (g.value->>'graphic'),
                                   array_to_string(array(select jsonb_array_elements_text(g.value->'lost'->'names')), E'\n')), '{}'::jsonb)
    into v_notes
    from jsonb_array_elements(v_waiting->'graphics') g where jsonb_typeof(g.value->'lost') = 'object';
  -- A reader puts the sentences of the wait first among the problems, one for each graphic.
  update public.control_source_reads r
     set snapshot = v_read.snapshot || v_writes || v_notes,
         status = case when jsonb_typeof(v_read.status->'problems') = 'array'
                       then jsonb_set(v_read.status - 'waiting', '{problems}',
                              (select coalesce(jsonb_agg(p.value order by p.ordinality), '[]'::jsonb)
                                 from jsonb_array_elements(v_read.status->'problems') with ordinality p
                                where p.ordinality > jsonb_array_length(v_shown)))
                       else v_read.status - 'waiting' end,
         claim = null, lease_until = now(), updated_at = now()
   where r.show_id = v_show and r.source_id = p_source;
  return jsonb_build_object('ok', true, 'data', v_result->'data');
end $$;
revoke execute on function public.control_source_let_go(text, text, jsonb) from public;
grant execute on function public.control_source_let_go(text, text, jsonb) to anon, authenticated, service_role;

-- ── Self-check, always rolled back ─────────────────────────────────────────────────────────────
do $$
declare
  v_user uuid := gen_random_uuid();
  v_show uuid := '00000000-0208-4000-8000-000000000208';
  v_slug text;
  v_shown jsonb := '[{"graphic":"Card","cells":["B4 (#N/A)"]}]'::jsonb;
  v_status jsonb := '{"state":"ok","problems":["Card keeps its old values until B4 (#N/A) is fixed","Row 9 is empty"],
    "waiting":{"graphics":[{"graphic":"Card","cells":["B4 (#N/A)"],"lost":{"names":["sheet.s1.values.Role"],"by":["sheet.s1.values.Name"]}}],
               "writes":{"sheet.s1.values.Name":"Bo","sheet.s1.values.Score":"9"},"by":["sheet.s1.values.Name"]}}'::jsonb;
  v_got jsonb;
  v_row public.control_source_reads%rowtype;
begin
  if not has_function_privilege('anon', 'public.control_source_waiting(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_source_let_go(text,text,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.source_waiting_shown(jsonb)', 'execute') then
    raise exception '0208 self-check failed: grants';
  end if;
  begin
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '0208-self-check@noacg.invalid');
    exception when others then
      raise notice '0208 self-check: no throwaway account could be made (%), skipping the behavioural half', sqlerrm;
      return;
    end;
    insert into public.control_shows (id, owner_id, title, data, bindings, sources)
      values (v_show, v_user, '0208 self-check', '{"sheet":{"s1":{"values":{"Name":"Ann","Score":"1","Role":"Chief"}}}}'::jsonb,
              '{"Card":{"f0":"sheet.s1.values.Name","f1":"sheet.s1.values.Score","f2":"sheet.s1.values.Role"}}'::jsonb,
              '[{"id":"s1","kind":"sheet","label":"Card","config":{"sheetId":"x","gid":null,"shape":"values"}}]'::jsonb)
      returning slug into v_slug;

    -- A reader holds the turn and a graphic waits.
    insert into public.control_source_reads (show_id, source_id, owner, claim, lease_until, snapshot, status)
      values (v_show, 's1', 'tab-a', 'tab-a:x', now() + interval '15 seconds',
              '{"sheet.s1.values.Name":"Ann","sheet.s1.values.Score":"1","sheet.s1.values.Role":"Chief"}'::jsonb, v_status);
    if public.feature_denied_for(v_user, 'control.hosted') then
      raise notice '0208 self-check: hosted control is switched off on this instance, skipping the behavioural half';
      raise exception '0208 self-check passed';
    end if;
    v_got := public.control_source_waiting(v_slug);
    if v_got <> jsonb_build_object('s1', v_shown) then raise exception '0208 self-check failed: told % of a wait', v_got; end if;
    -- A source that was disconnected.
    insert into public.control_source_reads (show_id, source_id, status) values (v_show, 's2', v_status);
    if public.control_source_waiting(v_slug) <> v_got then raise exception '0208 self-check failed: a disconnected source is told'; end if;
    if (public.control_source_let_go(v_slug, 's2', v_shown)->>'gone')::boolean is not true then raise exception '0208 self-check failed: a disconnected source was written'; end if;

    -- Another sentence than the one that is true now writes nothing.
    v_got := public.control_source_let_go(v_slug, 's1', '[{"graphic":"Card","cells":["B5 (#N/A)"]}]'::jsonb);
    if (v_got->>'changed')::boolean is not true
       or (select s.data #>> '{sheet,s1,values,Name}' from public.control_shows s where s.id = v_show) <> 'Ann' then
      raise exception '0208 self-check failed: another sentence was let go (%)', v_got;
    end if;

    -- The press: all of it on screen and noted, and the turn given up.
    v_got := public.control_source_let_go(v_slug, 's1', v_shown);
    select * into v_row from public.control_source_reads r where r.show_id = v_show and r.source_id = 's1';
    if (v_got->>'ok')::boolean is not true or v_got#>'{data,sheet,s1,values}' <> '{"Name":"Bo","Score":"9","Role":"Chief"}'::jsonb then
      raise exception '0208 self-check failed: the press came to %', v_got;
    end if;
    if v_row.snapshot <> '{"sheet.s1.values.Name":"Bo","sheet.s1.values.Score":"9","sheet.s1.values.Role":"Chief","#shown:Card":"sheet.s1.values.Role"}'::jsonb
       or v_row.status <> '{"state":"ok","problems":["Row 9 is empty"]}'::jsonb then
      raise exception '0208 self-check failed: noted % and %', v_row.snapshot, v_row.status;
    end if;
    if public.control_source_waiting(v_slug) <> '{}'::jsonb then raise exception '0208 self-check failed: it still waits'; end if;
    if (public.control_source_let_go(v_slug, 's1', v_shown)->>'gone')::boolean is not true then raise exception '0208 self-check failed: a second press wrote'; end if;
    -- The read that was under way writes nothing, and the next reader gets the turn.
    if (public.control_source_commit(v_slug, 's1', 'tab-a:x', '{}'::jsonb, '{"snapshot":{},"status":{}}'::jsonb)->>'moved')::boolean is not true then
      raise exception '0208 self-check failed: a read from before the press was kept';
    end if;
    if (public.control_source_lease(v_slug, 's1', 'tick', null, 15000)->>'ok')::boolean is not true then raise exception '0208 self-check failed: the turn is not free'; end if;

    -- A wait that is on screen already, by another page's press, is over; with one value still to come it is not.
    update public.control_source_reads r set status = v_status where r.show_id = v_show and r.source_id = 's1';
    if public.control_source_waiting(v_slug) <> '{}'::jsonb then raise exception '0208 self-check failed: a wait that is over is told'; end if;
    update public.control_source_reads r set status = jsonb_set(v_status, '{waiting,writes,sheet.s1.values.Score}', '"10"')
     where r.show_id = v_show and r.source_id = 's1';
    if public.control_source_waiting(v_slug) <> jsonb_build_object('s1', v_shown) then raise exception '0208 self-check failed: a value still to come is not told'; end if;
    -- A field that the row does not bind holds nothing back: the rest is told, written and noted.
    update public.control_source_reads r set status = jsonb_set(v_status, '{waiting,writes,sheet.s1.values.Score}', '"11"')
     where r.show_id = v_show and r.source_id = 's1';
    update public.control_shows s set bindings = '{"Card":{"f0":"sheet.s1.values.Name"}}'::jsonb where s.id = v_show;
    if public.control_source_waiting(v_slug) <> '{}'::jsonb then raise exception '0208 self-check failed: a field no longer connected is told'; end if;
    update public.control_source_reads r set status = jsonb_set(r.status, '{waiting,writes,sheet.s1.values.Name}', '"Cy"')
     where r.show_id = v_show and r.source_id = 's1';
    if public.control_source_waiting(v_slug) <> jsonb_build_object('s1', v_shown) then raise exception '0208 self-check failed: what is still connected is not told'; end if;
    v_got := public.control_source_let_go(v_slug, 's1', v_shown);
    if v_got#>'{data,sheet,s1,values}' is distinct from '{"Name":"Cy","Score":"9","Role":"Chief"}'::jsonb
       or (select r.snapshot->>'sheet.s1.values.Score' from public.control_source_reads r where r.show_id = v_show and r.source_id = 's1') <> '9' then
      raise exception '0208 self-check failed: with a field no longer connected the press came to %', v_got;
    end if;
    raise exception '0208 self-check passed';
  exception when others then
    if sqlerrm <> '0208 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
