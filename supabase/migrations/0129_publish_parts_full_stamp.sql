-- live-path: an eight-argument control_publish_parts that also names the stored stamp's time; the seven-argument one calls it and answers as before
--
-- A PUBLISH IN PARTS LANDS ONLY ON THE PUBLICATION IT NAMES (issue #2557).
--
-- 0120's control_publish_parts lands over the stored stamp whose number `n` the page names. An
-- unpublish deletes the row, and the next publish (a teammate's) inserts it again with `n`
-- restarting at 1. A page still holding its own stamp from before the unpublish (`n` = 1, its own
-- time) names the same number, so its parts landed on the teammate's new publication: an output
-- could show parts built on a publication that no longer exists.
--
-- A stamp's identity is its number and its time (`ver.at`, the publisher's ISO text; jsonb keeps a
-- string value exactly as written, and it is compared as text). The new function takes the time as
-- `p_named_at` and answers `moved`, writing nothing, unless the stored stamp has both: at the read
-- and again in the UPDATE's filter. Null names the number only, as before (a stamp with no time;
-- none has been written since stamps exist). The body is otherwise 0120's.
--
-- The seven-argument function (pages built before this) becomes a call of the new one with no time,
-- so it answers exactly as before: no signature changes. PostgREST resolves seven named arguments to
-- it and eight to the new one (neither has a default, so no call is ambiguous). Until this file is
-- applied, a new page's eight-argument call answers PGRST202 and that publish goes whole, filtered on
-- the number and the time.
--
-- Additive: one new function, one body replaced with the same signature and answers, grants as
-- 0120's. Revert: restore 0120's seven-argument body, then drop the eight-argument function.

set lock_timeout = '2s';
set statement_timeout = '30s';

-- ONE PUBLISH IN PARTS (0120), over the stored stamp named by its number and its time.
--   p_named_n   the stored stamp's n (null: no stamp)
--   p_named_at  the stored stamp's at (null: the number only)
-- Every other argument and every answer as 0120's.
create or replace function public.control_publish_parts(
  p_id uuid, p_named_n bigint, p_named_at text, p_ver jsonb, p_head jsonb, p_panel jsonb, p_parts jsonb, p_columns jsonb)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_row      record;
  v_missing  text[];
  v_valid    boolean;
  v_head     jsonb;
  v_hmap     jsonb;
  v_panel    jsonb;
  v_pmap     jsonb;
  v_ver      jsonb;
  v_refs     jsonb;
  v_graphics jsonb;
  v_output   jsonb;
  v_n        int;
  v_cols     jsonb := coalesce(p_columns, '{}'::jsonb);
begin
  -- A production no longer published (or not this caller's to see) is gone, as the whole path
  -- answers it, before anything is stored.
  if not exists (select 1 from public.control_shows s where s.id = p_id) then
    return jsonb_build_object('gone', true);
  end if;
  -- 1. Parts (and below, once the head is known, the stored ones it names are held).
  v_missing := public.control_parts_put(p_id, p_parts);
  if v_missing = array['part_conflict'] then
    return jsonb_build_object('part_conflict', true);
  end if;
  if cardinality(v_missing) > 0 then
    return jsonb_build_object('missing_assets', to_jsonb(v_missing));
  end if;

  -- 2. Head and panel, read without a lock.
  select s.published_ver, s.published_head, s.published_units, s.panel, s.audience_state->'brand' as brand into v_row
    from public.control_shows s where s.id = p_id;
  if not found then return jsonb_build_object('gone', true); end if;
  if (v_row.published_ver->>'n') is distinct from p_named_n::text
     or (p_named_at is not null and (v_row.published_ver->>'at') is distinct from p_named_at) then
    return jsonb_build_object('moved', true, 'n', v_row.published_ver->'n');
  end if;
  -- The head and maps describe the publication only when the head's whole stamp is the row's.
  v_valid := p_named_n is not null
         and v_row.published_units->>'f' = '1'
         and v_row.published_units->>'n' = p_named_n::text
         and v_row.published_head->'ver' = v_row.published_ver;
  begin
    if p_head ? 'whole' then
      v_head := p_head->'whole';
      v_hmap := p_head->'units';
    elsif v_valid then
      v_head := public.unit_patch_apply(v_row.published_head - 'ver', p_head->'ops');
      v_hmap := public.unit_map_apply(v_row.published_units->'head', p_head->'ops', v_head);
    else
      return jsonb_build_object('replaced', true);
    end if;
    if p_panel is null then
      if not v_valid then return jsonb_build_object('replaced', true); end if;
      v_panel := v_row.panel;
      v_pmap := v_row.published_units->'panel';
    elsif p_panel ? 'whole' then
      v_panel := p_panel->'whole';
      v_pmap := p_panel->'units';
    elsif v_valid then
      v_panel := public.unit_patch_apply(jsonb_build_object('panel', coalesce(v_row.panel, '[]'::jsonb)), p_panel->'ops')->'panel';
      v_pmap := public.unit_map_apply(v_row.published_units->'panel', p_panel->'ops', jsonb_build_object('panel', v_panel));
    else
      return jsonb_build_object('replaced', true);
    end if;
  exception when raise_exception then
    if sqlerrm like 'unit patch refused%' then return jsonb_build_object('replaced', true, 'why', sqlerrm); end if;
    raise;
  end;
  if jsonb_typeof(v_head) is distinct from 'object' then return jsonb_build_object('replaced', true); end if;

  -- 3. References, held against the prune, and the stamp's per-graphic members built from them.
  v_refs := coalesce(v_head->'graphics', '[]'::jsonb);
  perform public.control_parts_put(p_id, '[]'::jsonb, array(select r->>'p' from jsonb_array_elements(v_refs) r));
  v_ver := p_ver || jsonb_build_object(
    'g', coalesce((select jsonb_object_agg(r->>'key', r->'g') from jsonb_array_elements(v_refs) r), '{}'::jsonb))
    -- `t` always, `{}` when no reference carries one, as the page's stamp writes it.
    || jsonb_build_object('t', coalesce((select jsonb_object_agg(r->>'key', r->'t') from jsonb_array_elements(v_refs) r where r ? 't'), '{}'::jsonb));
  v_head := v_head || jsonb_build_object('ver', v_ver);

  -- 4. Compose output.
  if v_valid and not (p_head ? 'whole') and v_refs = coalesce(v_row.published_head->'graphics', '[]'::jsonb) then
    select (v_head - 'graphics') || jsonb_build_object('graphics', s.output->'graphics') into v_output
      from public.control_shows s where s.id = p_id;
  else
    v_graphics := public.control_compose_graphics(p_id, v_refs);
    if v_graphics is null then
      return jsonb_build_object('missing_parts', true);
    end if;
    v_output := (v_head - 'graphics') || jsonb_build_object('graphics', v_graphics);
  end if;

  -- 5. Write: the only statement that locks the row.
  update public.control_shows s
     set output = v_output,
         panel = v_panel,
         published_head = v_head,
         published_units = jsonb_build_object('f', 1, 'n', v_ver->'n', 'head', v_hmap, 'panel', v_pmap),
         title = case when v_cols ? 'title' then v_cols->>'title' else s.title end,
         bindings = case when v_cols ? 'bindings' then v_cols->'bindings' else s.bindings end,
         sources = case when v_cols ? 'sources' then v_cols->'sources' else s.sources end,
         collections = case when v_cols ? 'collections' then v_cols->'collections' else s.collections end,
         profile = case when v_cols ? 'profile' then v_cols->'profile' else s.profile end,
         team_id = case when v_cols ? 'team_id' then (v_cols->>'team_id')::uuid else s.team_id end
   where s.id = p_id
     and (s.published_ver->>'n') is not distinct from p_named_n::text
     and (p_named_at is null or (s.published_ver->>'at') is not distinct from p_named_at);
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('moved', true);
  end if;

  -- 6. Mark which parts the landed head names (the daily job deletes).
  perform public.control_parts_settle(p_id);
  -- What phones read as the join page's brand, so the page compares it with its own after the
  -- publish (as today's publish reads it) without asking again.
  -- And what a press's publish reads back today (the slugs, whether phones have a page) and the
  -- revision published, so the page asks nothing more once it lands (G4 section 11).
  return (select jsonb_build_object('landed', true, 'n', v_ver->'n', 'brand', v_row.brand,
            'published_rev', s.published_rev,
            'slug', s.slug, 'output_slug', s.output_slug, 'join_slug', s.join_slug,
            'presenter_slug', s.presenter_slug, 'audience', s.audience_state is not null)
            from public.control_shows s where s.id = p_id);
end $$;
revoke all on function public.control_publish_parts(uuid, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.control_publish_parts(uuid, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- The seven-argument publish of pages built before this: the number only, as 0120 answered.
create or replace function public.control_publish_parts(
  p_id uuid, p_named_n bigint, p_ver jsonb, p_head jsonb, p_panel jsonb, p_parts jsonb, p_columns jsonb)
returns jsonb
language sql security invoker set search_path = '' as $$
  select public.control_publish_parts(p_id, p_named_n, null::text, p_ver, p_head, p_panel, p_parts, p_columns);
$$;
revoke all on function public.control_publish_parts(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.control_publish_parts(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- Self-check: privileges always; on a throwaway production when an account may publish (0120's
-- pattern), an unpublish and a republish restarting at the same number: the stale stamp's publish
-- answers moved and writes nothing, the current one lands, and the seven-argument call still lands
-- on the number alone. Undone by a sentinel the block catches.
do $$
declare
  v_owner uuid;
  v_user  uuid;
  v_show  uuid := '00000000-0129-4000-8000-000000000001';
  v_got   jsonb;
  v_whole jsonb := '{"whole":{"v":1,"graphics":[]},"units":{"f":1,"m":{}}}';
  v_panel jsonb := '{"whole":[],"units":{"f":1,"m":{}}}';
begin
  if has_function_privilege('anon', 'public.control_publish_parts(uuid, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.control_publish_parts(uuid, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.control_publish_parts(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.control_publish_parts(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE') then
    raise exception '0129: EXECUTE on control_publish_parts is wrong for a client role';
  end if;

  for v_user in select u.id from auth.users u order by u.created_at limit 50 loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    if not public.is_suspended() and not public.feature_denied('control.hosted') then
      v_owner := v_user;
      exit;
    end if;
  end loop;
  if v_owner is null then
    raise notice '0129 self-check skipped: no account here may publish';
    return;
  end if;
  begin
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    -- This page's publish, unpublished, then a teammate's republish starting at 1 again.
    insert into public.control_shows (id, owner_id, title, output) values (v_show, v_owner, '0129 self-check', '{"v":1,"ver":{"n":1,"h":"h1","at":"2026-12-06T10:00:00.000Z"}}');
    delete from public.control_shows where id = v_show;
    insert into public.control_shows (id, owner_id, title, output) values (v_show, v_owner, '0129 self-check', '{"v":1,"ver":{"n":1,"h":"h1","at":"2026-12-06T11:00:00.000Z"}}');
    -- The stale stamp names the same number: moved, nothing written.
    v_got := public.control_publish_parts(v_show, 1, '2026-12-06T10:00:00.000Z', '{"n":2,"h":"h2","at":"2026-12-06T12:00:00.000Z"}', v_whole, v_panel, '[]', '{}');
    if v_got->>'moved' is distinct from 'true'
       or (select s.published_ver->>'at' from public.control_shows s where s.id = v_show) <> '2026-12-06T11:00:00.000Z' then
      raise exception '0129: a publish over a stale stamp of the same number answered %', v_got;
    end if;
    -- The current stamp lands.
    v_got := public.control_publish_parts(v_show, 1, '2026-12-06T11:00:00.000Z', '{"n":2,"h":"h2","at":"2026-12-06T12:00:00.000Z"}', v_whole, v_panel, '[]', '{}');
    if v_got->>'landed' is distinct from 'true'
       or (select s.published_ver->>'at' from public.control_shows s where s.id = v_show) <> '2026-12-06T12:00:00.000Z' then
      raise exception '0129: a publish over the current stamp answered %', v_got;
    end if;
    -- An older page names the number only, as before.
    v_got := public.control_publish_parts(v_show, 2, '{"n":3,"h":"h2","at":"2026-12-06T13:00:00.000Z"}', v_whole, v_panel, '[]', '{}');
    if v_got->>'landed' is distinct from 'true' or (select s.published_ver->>'n' from public.control_shows s where s.id = v_show) <> '3' then
      raise exception '0129: the seven-argument publish answered %', v_got;
    end if;
    raise exception 'self-check-done';
  exception when raise_exception then
    if sqlerrm <> 'self-check-done' then raise; end if;
  end;
end $$;
