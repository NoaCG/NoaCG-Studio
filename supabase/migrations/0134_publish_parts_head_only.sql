-- live-path: control_publish_parts stops writing output (and an unchanged panel), and readers trust a current head whatever partial_writes says; signatures and grants unchanged, one new control_* helper
--
-- A PUBLISH IN PARTS WRITES THE HEAD ONLY (#2670, fix plan step 3; #2533).
--
-- Each automatic publish rewrote the whole `output`, every image inline, and a Take's commit waits
-- behind that WAL: 295 KB for a one-word edit at 6 graphics, 2.9 MB at 60. Since 0132 a head-only
-- write stamps and guards a publication, and since 0133 every reader composes the payload from a
-- current head. So:
--
--   control_publish_parts (8 arguments, 0129)
--                       writes published_head and published_units, not `output`. It no longer
--                       composes anything: it checks that every part the head names is stored
--                       (control_parts_stored, below) and answers missing_parts otherwise, as the
--                       composition did. `panel` and the other columns are written only when their
--                       value changes; an unchanged one keeps its stored value, so no TOASTed
--                       column is written again. Each column stays in the SET, so every trigger
--                       fires on exactly the statements it fired on before. The 7-argument call
--                       (0129) calls this one and is unchanged.
--   control_parts_stored new: whether every reference names a stored part of this production, for
--                       a caller who may publish it (the invoker publish cannot read control_parts).
--   control_head_current (0133)
--                       no longer reads the partial_writes switch. THE SWITCH, FROM HERE: it says
--                       how new saves and publishes are written (in parts or whole), not which copy
--                       readers serve. The stamp decides that: since 0132 `published_ver` is set by
--                       whichever of `output` (a whole publish) and `published_head` (a publish in
--                       parts) was written last, so a reader serves the head while its `ver` is
--                       `published_ver` and `output` otherwise. Turning the switch off therefore
--                       never serves a stale `output`: the head stays served until the next publish,
--                       which is whole and moves the stamp to `output`. Read as before, as 0133's
--                       kill switch, it would serve the `output` of the last whole publish, which
--                       this file stops updating.
--   control_show_resolve, control_output_resolve (0133) are unchanged. They `select *` the row into a
--                       control_shows rowtype, which could have opened `output` on every call. It does
--                       not: measured against the same bodies reading named columns, and against one
--                       that never selects `output`, each call reads the same buffers (2,693 at 60
--                       graphics, 275 at 6, with a 5.4 MB and a 545 KB `output`). PL/pgSQL keeps the
--                       stored value's TOAST pointer until the value is used.
--
-- `output` keeps the last whole publication. It is read only when the head is not current (a whole
-- publish wrote last) or a part the head names is missing, which the publish refuses to write.
--
-- Backwards compatible with every open page and output: no signature, column, grant or policy
-- changes; each function answers as it did. Nothing changes while partial_writes stays off: no
-- publish in parts runs. With it on, a page built before #3014 (step 2) still reads keys of
-- `output` before a publish, so it may build on an older publication; its write is filtered on the
-- stored stamp and answers `moved` when that stamp moved. Such pages are gone once the step 2 build
-- has been out for a day. A page built since then and before this reads `output` with the switch
-- off, which is current until the switch is turned off after publishes in parts.
-- Revert: create control_publish_parts again as 0129 defines it and control_head_current as 0133
-- defines it, then drop control_parts_stored. A whole publish after the revert brings `output`
-- current again.

set lock_timeout = '2s';
set statement_timeout = '30s';

-- Whether every reference names a stored part of this production.
create or replace function public.control_parts_stored(p_show uuid, p_refs jsonb)
returns boolean
language plpgsql security definer set search_path = '' stable as $$
begin
  if not public.control_may_publish(p_show) then
    raise exception 'This account cannot publish this production' using errcode = '42501';
  end if;
  return not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_refs) = 'array' then p_refs else '[]'::jsonb end) r
     where not exists (select 1 from public.control_parts p where p.show_id = p_show and p.digest = r->>'p'));
end $$;
revoke all on function public.control_parts_stored(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.control_parts_stored(uuid, jsonb) to authenticated;

-- 0133's test without the switch: the head is the publication and every part it names is stored.
create or replace function public.control_head_current(p_show uuid, p_head jsonb, p_ver jsonb)
returns boolean
language sql security definer set search_path = '' stable as $$
  select coalesce(p_head->'ver' is not null and p_head->'ver' = p_ver, false)
     and not exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof(p_head->'graphics') = 'array' then p_head->'graphics' else '[]'::jsonb end) r
        where not exists (select 1 from public.control_parts p where p.show_id = p_show and p.digest = r->>'p'));
$$;
revoke all on function public.control_head_current(uuid, jsonb, jsonb) from public, anon, authenticated;

-- ONE PUBLISH IN PARTS (0120, 0129), the head only. Every argument and every answer as 0129's.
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

  -- 4. Every part the head names is stored (held above), so every reader can compose it.
  if not public.control_parts_stored(p_id, v_refs) then
    return jsonb_build_object('missing_parts', true);
  end if;

  -- 5. Write: the only statement that locks the row. Not `output`: readers compose the head (0133).
  -- A column whose value is unchanged is set to itself, so its stored (TOASTed) value is kept
  -- rather than written again.
  update public.control_shows s
     set panel = case when v_panel is distinct from s.panel then v_panel else s.panel end,
         published_head = v_head,
         published_units = jsonb_build_object('f', 1, 'n', v_ver->'n', 'head', v_hmap, 'panel', v_pmap),
         title = case when v_cols ? 'title' then v_cols->>'title' else s.title end,
         bindings = case when v_cols ? 'bindings' and v_cols->'bindings' is distinct from s.bindings then v_cols->'bindings' else s.bindings end,
         sources = case when v_cols ? 'sources' and v_cols->'sources' is distinct from s.sources then v_cols->'sources' else s.sources end,
         collections = case when v_cols ? 'collections' and v_cols->'collections' is distinct from s.collections then v_cols->'collections' else s.collections end,
         profile = case when v_cols ? 'profile' and v_cols->'profile' is distinct from s.profile then v_cols->'profile' else s.profile end,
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

-- Self-check: CALL it (supabase/AGENTS.md). Always: grants as before, the helper callable only by a
-- signed-in page. Where an account may publish, on a
-- throwaway production undone by a sentinel the block catches: a publish in parts leaves `output`
-- as the last whole publication wrote it while every reader answers the head; with partial_writes
-- off every reader still answers that head; a whole publish after it is answered from `output`; a
-- head naming a part that is not stored answers missing_parts and writes nothing. Every reader
-- here includes the OGraf package route's two, so this check stands in for 0133's, whose own
-- publish-in-parts assertion (output written whole) no longer holds after this file.
do $$
declare
  v_owner uuid;
  v_user  uuid;
  v_show  uuid := '00000000-0134-4000-8000-000000000001';
  v_oslug text := 'selfcheck-0134-' || replace(gen_random_uuid()::text, '-', '');
  v_slug  text;
  v_key   text;
  v_got   jsonb;
  v_out   jsonb;
  v_name  text;
  v_head  jsonb := jsonb_build_object('whole', jsonb_build_object('v', 1, 'cues', '[{"id":"c","label":"one"}]'::jsonb,
                     'graphics', '[{"key":"A","p":"pA","g":"gA"}]'::jsonb),
                     'units', '{"f":1,"m":{"v":"d1","cues":{"by":"id","order":["c"],"d":{"c":"dc"}},"graphics":{"by":"key","order":["A"],"d":{"A":"dA"}}}}'::jsonb);
  v_rev   text := repeat('ab', 32);
  v_parts jsonb := jsonb_build_array(jsonb_build_object('d', 'pA', 'assets', '[]'::jsonb, 'body', jsonb_build_object('key', 'A', 'html', '<p>A</p>',
                     'ograf', jsonb_build_object('revision', repeat('ab', 32)), 'assets', '[{"path":"a.txt","data":"data:text/plain;base64,QQ=="}]'::jsonb)));
begin
  foreach v_name in array array['control_publish_parts(uuid, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb)',
                                'control_publish_parts(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb)',
                                'control_parts_stored(uuid, jsonb)'] loop
    if has_function_privilege('anon', 'public.' || v_name, 'EXECUTE') or not has_function_privilege('authenticated', 'public.' || v_name, 'EXECUTE') then
      raise exception '0134: EXECUTE on % is wrong for a client role', v_name;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.control_head_current(uuid, jsonb, jsonb)', 'EXECUTE') then
    raise exception '0134: a client can call control_head_current';
  end if;
  for v_user in select u.id from auth.users u order by u.created_at limit 50 loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    if not public.is_suspended() and not public.feature_denied('control.hosted') then
      v_owner := v_user;
      exit;
    end if;
  end loop;
  if v_owner is null then
    perform set_config('request.jwt.claims', '', true);
    raise notice '0134 self-check skipped the behaviour half: no account here may publish';
    return;
  end if;
  begin
    -- No revision in the stamps, so the 0118 guard takes every write with auto_publish off.
    insert into public.system_settings (key, value) values ('auto_publish', '{"on": false}')
    on conflict (key) do update set value = excluded.value;
    insert into public.system_settings (key, value) values ('partial_writes', '{"on": true}')
    on conflict (key) do update set value = excluded.value;
    -- The last whole publication.
    v_out := '{"v":1,"cues":[{"id":"c","label":"whole"}],"graphics":[],"ver":{"n":1,"h":"w1","at":"t1"}}';
    insert into public.control_shows (id, owner_id, title, output, output_slug, panel)
    values (v_show, v_owner, '0134 self-check', v_out, v_oslug, '[{"key":"A"}]')
    returning slug, data_key into v_slug, v_key;

    -- A publish in parts (whole head), then one edit (a cue's label) with no panel change.
    v_got := public.control_publish_parts(v_show, 1, 't1', '{"n":2,"h":"p2","at":"t2"}', v_head, '{"whole":[{"key":"A"}],"units":{"f":1,"m":{}}}', v_parts, '{}');
    if v_got->>'landed' is distinct from 'true' then raise exception '0134: the publish in parts did not land (%)', v_got; end if;
    v_got := public.control_publish_parts(v_show, 2, 't2', '{"n":3,"h":"p3","at":"t3"}',
      '{"ops":[{"m":"cues","by":"id","put":[{"v":{"id":"c","label":"two"},"d":"dc2"}],"del":[],"len":1}]}', null, '[]', '{"bindings":{}}');
    if v_got->>'landed' is distinct from 'true' then raise exception '0134: the edit in parts did not land (%)', v_got; end if;
    if (select s.output from public.control_shows s where s.id = v_show) is distinct from v_out then
      raise exception '0134: a publish in parts wrote output';
    end if;
    if (select s.panel from public.control_shows s where s.id = v_show) is distinct from '[{"key":"A"}]'::jsonb
       or (select s.published_ver->>'n' from public.control_shows s where s.id = v_show) <> '3' then
      raise exception '0134: the publish in parts did not keep the panel and stamp the head';
    end if;
    -- Every reader answers the head, with the switch on and off.
    foreach v_name in array array['on', 'off'] loop
      update public.system_settings set value = jsonb_build_object('on', v_name = 'on') where key = 'partial_writes';
      v_got := public.control_output_resolve(v_oslug)->'output';
      if v_got->'cues' is distinct from '[{"id":"c","label":"two"}]'::jsonb or v_got->'graphics'->0->>'html' is distinct from '<p>A</p>'
         or public.control_show_resolve(v_slug)->'output' is distinct from v_got
         or (select b.output from public.control_output_by_slug(v_oslug) b) is distinct from v_got
         or (select b.output from public.control_show_by_slug(v_slug) b) is distinct from v_got
         or (select d.cues from public.control_data_resolve(v_key) d) is distinct from v_got->'cues'
         or public.control_output_audio_manifest(v_oslug, 'p3') is null
         or public.control_output_head(v_oslug)->'head'->'ver'->>'h' is distinct from 'p3'
         or public.control_output_ograf_show(v_oslug, 'p3', v_rev) is distinct from v_show
         or public.control_output_ograf_show(v_oslug, 'w1', v_rev) is not null
         or public.control_output_ograf_file(v_show, v_oslug, v_rev, 'a.txt') is distinct from 'data:text/plain;base64,QQ==' then
        raise exception '0134: with partial_writes % a reader did not answer the head: %', v_name, v_got;
      end if;
    end loop;

    -- A whole publish (it names output) is answered from output.
    v_out := '{"v":1,"cues":[{"id":"c","label":"three"}],"graphics":[],"ver":{"n":4,"h":"w4","at":"t4"}}';
    update public.control_shows set output = v_out where id = v_show;
    if public.control_output_resolve(v_oslug)->'output' is distinct from v_out
       or public.control_show_resolve(v_slug)->'output' is distinct from v_out
       or public.control_output_head(v_oslug)->>'head' is not null then
      raise exception '0134: after a whole publish a reader answered the head';
    end if;

    -- A head naming a part that is not stored: missing_parts, nothing written.
    update public.system_settings set value = '{"on": true}' where key = 'partial_writes';
    v_got := public.control_publish_parts(v_show, 4, 't4', '{"n":5,"h":"p5","at":"t5"}',
      jsonb_build_object('whole', jsonb_build_object('v', 1, 'graphics', '[{"key":"B","p":"p-gone","g":"gB"}]'::jsonb), 'units', '{"f":1,"m":{}}'::jsonb),
      '{"whole":[],"units":{"f":1,"m":{}}}', '[]', '{}');
    if v_got->>'missing_parts' is distinct from 'true'
       or (select s.published_ver->>'n' from public.control_shows s where s.id = v_show) <> '4' then
      raise exception '0134: a head naming a missing part answered %', v_got;
    end if;

    raise exception 'self-check-done';
  exception when raise_exception then
    if sqlerrm <> 'self-check-done' then raise; end if;
  end;
  perform set_config('request.jwt.claims', '', true);
end $$;
