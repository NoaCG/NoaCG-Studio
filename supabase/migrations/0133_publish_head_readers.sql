-- live-path: nine control_* readers of the published payload replaced with their signatures and grants unchanged, and three new control_* helpers behind them
--
-- READERS COMPOSE FROM THE HEAD (#2670, fix plan step 2).
--
-- Every publish rewrites the whole `output`, and that WAL is what a Take waits behind. Step 3 stops
-- writing it; first every reader of the whole payload must stop depending on it. Each reader here
-- now answers from `published_head` and the parts it names (0120) while the head is the
-- publication's and `partial_writes` is on, and from `output` otherwise. "The head is the publication's" is 0120's own test:
-- its `ver` is the row's `published_ver` (0118, and since 0132 also set by a head-only write).
--
--   control_head_current          new: that test, in one place, with two more conditions: every
--                                 part the head names is stored (else every reader answers `output`,
--                                 so they never disagree on what is published) and the
--                                 partial_writes switch is on (0120's kill switch for the head).
--   control_published_graphics    new: the inline `graphics` a head names, as control_compose_graphics
--                                 (0120) builds them for the publish, without its caller check
--                                 (only the definer readers below call it); null when a reference
--                                 names no stored part.
--   control_published_output      new: the whole payload composed from a current head, or null (the
--                                 caller then reads `output`; `coalesce` never opens `output` when
--                                 the head answers).
--   control_show_by_slug, control_output_by_slug (old pages and outputs, the hostedReceiver boot),
--   control_show_resolve, control_output_resolve (proto 2): their `output` composed.
--   control_output_ograf_show, control_output_ograf_file (the OGraf package route): the stamp, the
--                                 revision and the file's bytes from the head's parts.
--   control_output_audio_manifest: the stamp and the sound list from the head.
--   control_data_resolve:         the cues from the head.
--   control_output_head (0120):   its head by the same test, so it is served exactly when the
--                                 readers above compose from it.
--
-- control_output_seen, named in the plan, only stamps output_seen_at and never read the payload, so
-- it is unchanged.
--
-- Nothing visible changes while `control_publish_parts` still writes `output` (until step 3): the
-- head it writes composes to exactly the `output` it writes (0120 step 4 builds one from the
-- other). A whole publish names `output` and moves `published_ver` away from the head, so the
-- readers read `output` again.
--
-- Backwards compatible with every open page and output: no signature, column, grant or policy
-- changes; each answer has the shape it had. Revert: create the nine readers again as 0071, 0131,
-- 0105, 0076, 0047 and 0120 define them, then drop the three helpers.

set lock_timeout = '2s';
set statement_timeout = '30s';

-- Whether the readers answer from this row's head: the head is the publication (0120: its stamp
-- is the row's), every part it names is stored, and the partial_writes switch is on (as
-- control_output_head, 0120, so turning it off stops every reader serving a head at once).
create or replace function public.control_head_current(p_show uuid, p_head jsonb, p_ver jsonb)
returns boolean
language sql security definer set search_path = '' stable as $$
  select coalesce(p_head->'ver' is not null and p_head->'ver' = p_ver, false)
     and public.partial_writes_on()
     and not exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof(p_head->'graphics') = 'array' then p_head->'graphics' else '[]'::jsonb end) r
        where not exists (select 1 from public.control_parts p where p.show_id = p_show and p.digest = r->>'p'));
$$;
revoke all on function public.control_head_current(uuid, jsonb, jsonb) from public, anon, authenticated;

-- The inline graphics a head's references name, in order; null when one names no stored part.
create or replace function public.control_published_graphics(p_show uuid, p_refs jsonb)
returns jsonb
language plpgsql security definer set search_path = '' stable as $$
declare
  v_refs jsonb := case when jsonb_typeof(p_refs) = 'array' then p_refs else '[]'::jsonb end;
  v_out  jsonb;
begin
  if exists (select 1 from jsonb_array_elements(v_refs) r
              where not exists (select 1 from public.control_parts p where p.show_id = p_show and p.digest = r->>'p')) then
    return null;
  end if;
  select coalesce(jsonb_agg(public.control_part_inline(p.body) order by i), '[]'::jsonb) into v_out
    from jsonb_array_elements(v_refs) with ordinality t(r, i)
    join public.control_parts p on p.show_id = p_show and p.digest = r->>'p';
  return v_out;
end $$;
revoke all on function public.control_published_graphics(uuid, jsonb) from public, anon, authenticated;

-- The whole published payload composed from a current head and its parts; null when the head is
-- not current or a part is missing (the caller then reads `output`).
create or replace function public.control_published_output(p_show uuid, p_head jsonb, p_ver jsonb)
returns jsonb
language plpgsql security definer set search_path = '' stable as $$
declare
  v_graphics jsonb;
begin
  if not public.control_head_current(p_show, p_head, p_ver) then return null; end if;
  v_graphics := public.control_published_graphics(p_show, p_head->'graphics');
  if v_graphics is null then return null; end if;
  return (p_head - 'graphics') || jsonb_build_object('graphics', v_graphics);
end $$;
revoke all on function public.control_published_output(uuid, jsonb, jsonb) from public, anon, authenticated;

-- 0120's head read, by the same test as every reader here (it also needs every part stored), so an
-- output reading the head and one reading the payload are never served two publications.
create or replace function public.control_output_head(p_output_slug text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_s    record;
  v_h    public.control_heads%rowtype;
  v_live jsonb;
begin
  select s.id, s.title, s.live, s.published_ver, s.published_head into v_s
    from public.control_shows s where s.output_slug = p_output_slug and p_output_slug is not null;
  if v_s.id is null then return null; end if;
  select * into v_h from public.control_heads h where h.show_id = v_s.id;
  v_live := public.control_live_merged(v_s.live, v_h.live);
  return jsonb_build_object(
    'proto', 2,
    'id', v_s.id, 'title', v_s.title,
    'head', case when public.control_head_current(v_s.id, v_s.published_head, v_s.published_ver) then v_s.published_head end,
    'live', public.control_live_seq(v_s.id, v_live, coalesce(v_h.seq, 0)),
    'last_event_id', coalesce((select max(e.id) from public.control_events e where e.show_id = v_s.id), 0),
    'epoch', v_h.epoch, 'seq', coalesce(v_h.seq, 0), 'graphics', coalesce(v_h.graphics, '{}'::jsonb),
    'legacy', public.control_head_legacy(v_s.id, v_live));
end $$;

-- 0071's, with the payload composed.
create or replace function public.control_show_by_slug(p_slug text)
returns table (id uuid, title text, panel jsonb, staged jsonb, live jsonb, last_event_id bigint,
               output jsonb, output_seen_at timestamptz, live_cue jsonb, profile jsonb)
language sql security definer set search_path = '' stable as $$
  select s.id, s.title, s.panel, s.staged, public.control_live_merged(s.live, h.live),
         coalesce((select max(e.id) from public.control_events e where e.show_id = s.id), 0),
         coalesce(public.control_published_output(s.id, s.published_head, s.published_ver), s.output),
         s.output_seen_at, public.control_live_cue_view(s.live_cue, h.graphics), s.profile
  from public.control_shows s
  left join public.control_heads h on h.show_id = s.id
  where s.slug = p_slug;
$$;

-- 0071's, with the payload composed.
create or replace function public.control_output_by_slug(p_output_slug text)
returns table (id uuid, title text, output jsonb, live jsonb, last_event_id bigint)
language sql security definer set search_path = '' stable as $$
  select s.id, s.title,
         coalesce(public.control_published_output(s.id, s.published_head, s.published_ver), s.output),
         public.control_live_merged(s.live, h.live),
         coalesce((select max(e.id) from public.control_events e where e.show_id = s.id), 0)
  from public.control_shows s
  left join public.control_heads h on h.show_id = s.id
  where s.output_slug = p_output_slug and p_output_slug is not null;
$$;

-- 0131's, with the payload composed.
create or replace function public.control_show_resolve(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.control_shows%rowtype;
  v_h public.control_heads%rowtype;
begin
  select * into v_s from public.control_shows s where s.slug = p_slug and p_slug is not null;
  if v_s.id is null then return null; end if;
  select * into v_h from public.control_heads h where h.show_id = v_s.id;
  return jsonb_build_object(
    'proto', 2,
    'id', v_s.id, 'title', v_s.title, 'panel', v_s.panel, 'staged', v_s.staged,
    'live', public.control_live_merged(v_s.live, v_h.live),
    'last_event_id', coalesce((select max(e.id) from public.control_events e where e.show_id = v_s.id), 0),
    'output', coalesce(public.control_published_output(v_s.id, v_s.published_head, v_s.published_ver), v_s.output),
    'output_seen_at', v_s.output_seen_at,
    'live_cue', public.control_live_cue_view(v_s.live_cue, v_h.graphics),
    'profile', v_s.profile,
    'epoch', v_h.epoch, 'seq', coalesce(v_h.seq, 0), 'graphics', coalesce(v_h.graphics, '{}'::jsonb),
    'all_out_once', true);
end $$;

-- 0071's, with the payload composed.
create or replace function public.control_output_resolve(p_output_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.control_shows%rowtype;
  v_h public.control_heads%rowtype;
  v_live jsonb;
begin
  select * into v_s from public.control_shows s where s.output_slug = p_output_slug and p_output_slug is not null;
  if v_s.id is null then return null; end if;
  select * into v_h from public.control_heads h where h.show_id = v_s.id;
  v_live := public.control_live_merged(v_s.live, v_h.live);
  return jsonb_build_object(
    'proto', 2,
    'id', v_s.id, 'title', v_s.title,
    'output', coalesce(public.control_published_output(v_s.id, v_s.published_head, v_s.published_ver), v_s.output),
    'live', public.control_live_seq(v_s.id, v_live, coalesce(v_h.seq, 0)),
    'last_event_id', coalesce((select max(e.id) from public.control_events e where e.show_id = v_s.id), 0),
    'epoch', v_h.epoch, 'seq', coalesce(v_h.seq, 0), 'graphics', coalesce(v_h.graphics, '{}'::jsonb),
    'legacy', public.control_head_legacy(v_s.id, v_live));
end $$;

-- 0105's: the production whose current publication has this stamp and a graphic of this package
-- revision. From a current head, the stamp is the head's and the graphics are its parts.
create or replace function public.control_output_ograf_show(p_output_slug text, p_version text, p_revision text)
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id
    from public.control_shows s
   where s.output_slug = p_output_slug and p_output_slug is not null
     and not public.feature_denied_for(s.owner_id, 'control.hosted')
     and p_revision ~ '^[0-9a-f]{64}$'
     and case when public.control_head_current(s.id, s.published_head, s.published_ver)
              then s.published_head->'ver'->>'h' = p_version
                   and exists (
                     select 1 from jsonb_array_elements(case when jsonb_typeof(s.published_head->'graphics') = 'array' then s.published_head->'graphics' else '[]'::jsonb end) r
                       join public.control_parts p on p.show_id = s.id and p.digest = r->>'p'
                      where p.body->'ograf'->>'revision' = p_revision)
              else s.output->'ver'->>'h' = p_version
                   and exists (
                     select 1 from jsonb_array_elements(case when jsonb_typeof(s.output->'graphics') = 'array' then s.output->'graphics' else '[]'::jsonb end) g
                      where g->'ograf'->>'revision' = p_revision)
         end;
$$;

-- 0105's: one file of that package revision. From a current head, the part's asset names its image
-- by content name (0120), read from control_assets; a file the head does not hold is none.
create or replace function public.control_output_ograf_file(p_show uuid, p_output_slug text, p_revision text, p_path text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_s   record;
  v_txt text;
begin
  select s.id, s.output_slug, s.owner_id, s.published_head, s.published_ver into v_s
    from public.control_shows s
   where s.id = p_show and s.output_slug = p_output_slug and p_output_slug is not null
     and not public.feature_denied_for(s.owner_id, 'control.hosted');
  if v_s.id is null then return null; end if;
  if public.control_head_current(v_s.id, v_s.published_head, v_s.published_ver) then
    select case when jsonb_typeof(a->'h') = 'string'
                  then (select x.data from public.control_assets x where x.hash = a->>'h')
                  else a->>'data' end
        from jsonb_array_elements(case when jsonb_typeof(v_s.published_head->'graphics') = 'array' then v_s.published_head->'graphics' else '[]'::jsonb end) r
        join public.control_parts p on p.show_id = v_s.id and p.digest = r->>'p',
             jsonb_array_elements(case when jsonb_typeof(p.body->'assets') = 'array' then p.body->'assets' else '[]'::jsonb end) a
       where p.body->'ograf'->>'revision' = p_revision
         and a->>'path' = p_path
       limit 1
        into v_txt;
    -- The head's answer, none included: a package the head no longer names is unpublished, even
    -- while `output` still holds it, as control_output_ograf_show already answers.
    return v_txt;
  end if;
  return (
    select a->>'data'
      from public.control_shows s,
           jsonb_array_elements(case when jsonb_typeof(s.output->'graphics') = 'array' then s.output->'graphics' else '[]'::jsonb end) g,
           jsonb_array_elements(case when jsonb_typeof(g->'assets') = 'array' then g->'assets' else '[]'::jsonb end) a
     where s.id = v_s.id
       and g->'ograf'->>'revision' = p_revision
       and a->>'path' = p_path
     limit 1);
end $$;

-- 0076's, from the head while it is current.
create or replace function public.control_output_audio_manifest(p_output_slug text,p_version text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('owner', coalesce(s.audio_owner_id, s.owner_id),
                            'assets', case when public.control_head_current(s.id, s.published_head, s.published_ver)
                                           then s.published_head->'soundAssets' else s.output->'soundAssets' end)
  from public.control_shows s
  where s.output_slug = p_output_slug
    and case when public.control_head_current(s.id, s.published_head, s.published_ver)
             then s.published_head->'ver'->>'h' else s.output->'ver'->>'h' end = p_version;
$$;

-- 0047's, from the head while it is current.
create or replace function public.control_data_resolve(p_key text)
returns table (id uuid, panel jsonb, cues jsonb)
language sql security definer set search_path = '' stable as $$
  select s.id, s.panel,
         coalesce(case when public.control_head_current(s.id, s.published_head, s.published_ver)
                       then s.published_head->'cues' else s.output->'cues' end, '[]'::jsonb)
  from public.control_shows s
  where s.data_key = p_key and p_key is not null;
$$;

-- Self-check: CALL every reader (supabase/AGENTS.md). Always: grants unchanged, no client can call a
-- helper. Where an account may use hosted control, on a throwaway row undone by a sentinel the block
-- catches: a row whose `output` is stale while its head is current answers the head's content from
-- every reader, and `output` once partial_writes is off; a whole publish after it (naming `output`)
-- answers `output` again; a real publish in
-- parts composes back to exactly the `output` it wrote; a head naming a missing part sends every
-- reader to `output`.
do $$
declare
  v_owner uuid;
  v_show  uuid := '00000000-0133-4000-8000-000000000001';
  v_show2 uuid := '00000000-0133-4000-8000-000000000002';
  v_slug  text;
  v_oslug text := 'selfcheck-0133-' || replace(gen_random_uuid()::text, '-', '');
  v_key   text;
  v_rev   text := repeat('ab', 32);
  v_old   text := repeat('cd', 32);
  v_img   text := 'data:image/png;base64,QkJCQg==';
  v_hash  text;
  v_head  jsonb;
  v_out   jsonb;
  v_stale jsonb;
  v_got   jsonb;
  v_txt   text;
  v_id    uuid;
  v_name  text;
begin
  foreach v_name in array array['control_show_by_slug(text)', 'control_output_by_slug(text)', 'control_show_resolve(text)', 'control_output_resolve(text)', 'control_output_head(text)'] loop
    if not has_function_privilege('anon', 'public.' || v_name, 'EXECUTE') or not has_function_privilege('authenticated', 'public.' || v_name, 'EXECUTE') then
      raise exception '0133: a page can no longer call %', v_name;
    end if;
  end loop;
  foreach v_name in array array['control_output_ograf_show(text, text, text)', 'control_output_ograf_file(uuid, text, text, text)',
                                'control_output_audio_manifest(text, text)', 'control_data_resolve(text)',
                                'control_head_current(uuid, jsonb, jsonb)', 'control_published_graphics(uuid, jsonb)', 'control_published_output(uuid, jsonb, jsonb)'] loop
    if has_function_privilege('anon', 'public.' || v_name, 'EXECUTE') or has_function_privilege('authenticated', 'public.' || v_name, 'EXECUTE') then
      raise exception '0133: a client can call %', v_name;
    end if;
  end loop;
  foreach v_name in array array['control_output_ograf_show(text, text, text)', 'control_output_ograf_file(uuid, text, text, text)',
                                'control_output_audio_manifest(text, text)', 'control_data_resolve(text)'] loop
    if not has_function_privilege('service_role', 'public.' || v_name, 'EXECUTE') then
      raise exception '0133: the server can no longer call %', v_name;
    end if;
  end loop;

  select u.id into v_owner from auth.users u where not public.feature_denied_for(u.id, 'control.hosted') order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0133 self-check skipped the behaviour half: no account on this instance may use hosted control';
    return;
  end if;
  begin
    -- No revision in either stamp, and the switch off, so the 0118 guard takes both writes.
    insert into public.system_settings (key, value) values ('auto_publish', '{"on": false}')
    on conflict (key) do update set value = excluded.value;
    insert into public.system_settings (key, value) values ('partial_writes', '{"on": true}')
    on conflict (key) do update set value = excluded.value;
    -- Stale: what was published before (old cues, old package, no sounds).
    v_out := jsonb_build_object('v', 1, 'cues', '[{"id":"old"}]'::jsonb,
               'graphics', jsonb_build_array(jsonb_build_object('key', 'G', 'ograf', jsonb_build_object('revision', v_old),
                             'assets', jsonb_build_array(jsonb_build_object('path', 'a.png', 'data', 'data:image/png;base64,QUFBQQ==')))),
               'ver', '{"n":1,"h":"old"}'::jsonb);
    insert into public.control_shows (id, owner_id, title, output, output_slug)
    values (v_show, v_owner, '0133 self-check', v_out, v_oslug)
    returning slug, data_key into v_slug, v_key;
    v_stale := v_out;

    -- Current: a head naming one stored part whose image is stored once, written alone.
    insert into public.control_assets (hash, data, bytes) values (repeat('e', 64), v_img, octet_length(v_img))
    on conflict (hash) do nothing;
    v_hash := repeat('e', 64);
    insert into public.control_parts (show_id, digest, body, assets)
    values (v_show, 'd-new', jsonb_build_object('key', 'G', 'ograf', jsonb_build_object('revision', v_rev),
              'assets', jsonb_build_array(jsonb_build_object('path', 'a.png', 'h', v_hash))), array[v_hash]);
    v_head := jsonb_build_object('v', 2, 'cues', '[{"id":"new"}]'::jsonb, 'soundAssets', '[{"hash":"s1"}]'::jsonb,
                'graphics', '[{"key":"G","p":"d-new","g":"gG"}]'::jsonb, 'ver', '{"n":2,"h":"new"}'::jsonb);
    update public.control_shows set published_head = v_head where id = v_show;
    if not public.control_head_current(v_show, (select s.published_head from public.control_shows s where s.id = v_show),
                                       (select s.published_ver from public.control_shows s where s.id = v_show))
       or (select s.output->'ver'->>'h' from public.control_shows s where s.id = v_show) <> 'old' then
      raise exception '0133: the throwaway row is not stale with a current head';
    end if;

    -- What every whole reader must answer: the head with its part inline.
    v_out := (v_head - 'graphics') || jsonb_build_object('graphics', jsonb_build_array(jsonb_build_object('key', 'G',
               'ograf', jsonb_build_object('revision', v_rev), 'assets', jsonb_build_array(jsonb_build_object('path', 'a.png', 'data', v_img)))));
    select b.output into v_got from public.control_show_by_slug(v_slug) b;
    if v_got is distinct from v_out then raise exception '0133: control_show_by_slug answered %', v_got; end if;
    select b.output into v_got from public.control_output_by_slug(v_oslug) b;
    if v_got is distinct from v_out then raise exception '0133: control_output_by_slug answered %', v_got; end if;
    v_got := public.control_show_resolve(v_slug)->'output';
    if v_got is distinct from v_out then raise exception '0133: control_show_resolve answered %', v_got; end if;
    v_got := public.control_output_resolve(v_oslug)->'output';
    if v_got is distinct from v_out then raise exception '0133: control_output_resolve answered %', v_got; end if;
    select d.cues into v_got from public.control_data_resolve(v_key) d;
    if v_got is distinct from '[{"id":"new"}]'::jsonb then raise exception '0133: control_data_resolve answered %', v_got; end if;
    v_got := public.control_output_audio_manifest(v_oslug, 'new');
    if v_got->'assets' is distinct from '[{"hash":"s1"}]'::jsonb or public.control_output_audio_manifest(v_oslug, 'old') is not null then
      raise exception '0133: control_output_audio_manifest answered %', v_got;
    end if;
    v_id := public.control_output_ograf_show(v_oslug, 'new', v_rev);
    if v_id is distinct from v_show or public.control_output_ograf_show(v_oslug, 'old', v_old) is not null
       or public.control_output_ograf_show(v_oslug, 'new', v_old) is not null then
      raise exception '0133: control_output_ograf_show did not answer from the head';
    end if;
    if public.control_output_head(v_oslug)->'head' is distinct from v_head then
      raise exception '0133: control_output_head did not answer the current head';
    end if;
    v_txt := public.control_output_ograf_file(v_show, v_oslug, v_rev, 'a.png');
    if v_txt is distinct from v_img or public.control_output_ograf_file(v_show, v_oslug, v_rev, 'b.png') is not null
       or public.control_output_ograf_file(v_show, v_oslug, v_old, 'a.png') is not null then
      raise exception '0133: control_output_ograf_file answered %', v_txt;
    end if;

    -- The partial_writes switch off: no reader serves the head (0120's kill switch).
    update public.system_settings set value = '{"on": false}' where key = 'partial_writes';
    if public.control_output_resolve(v_oslug)->'output' is distinct from v_stale
       or (select b.output from public.control_output_by_slug(v_oslug) b) is distinct from v_stale
       or (select b.output from public.control_show_by_slug(v_slug) b) is distinct from v_stale
       or public.control_show_resolve(v_slug)->'output' is distinct from v_stale
       or public.control_output_ograf_file(v_show, v_oslug, v_old, 'a.png') is distinct from 'data:image/png;base64,QUFBQQ=='
       or public.control_output_head(v_oslug)->>'head' is not null
       or (select d.cues from public.control_data_resolve(v_key) d) is distinct from '[{"id":"old"}]'::jsonb
       or public.control_output_audio_manifest(v_oslug, 'old') is null
       or public.control_output_ograf_show(v_oslug, 'old', v_old) is distinct from v_show then
      raise exception '0133: with partial_writes off a reader still answered the head';
    end if;
    update public.system_settings set value = '{"on": true}' where key = 'partial_writes';

    -- A whole publish (it names output) moves the stamp off the head: every reader answers output.
    v_out := jsonb_build_object('v', 1, 'cues', '[{"id":"whole"}]'::jsonb,
               'graphics', jsonb_build_array(jsonb_build_object('key', 'G', 'ograf', jsonb_build_object('revision', v_old),
                             'assets', jsonb_build_array(jsonb_build_object('path', 'a.png', 'data', 'data:image/png;base64,QUFBQQ==')))),
               'ver', '{"n":3,"h":"whole"}'::jsonb);
    update public.control_shows set output = v_out where id = v_show;
    select b.output into v_got from public.control_output_by_slug(v_oslug) b;
    if v_got is distinct from v_out or public.control_output_resolve(v_oslug)->'output' is distinct from v_out
       or public.control_show_resolve(v_slug)->'output' is distinct from v_out
       or (select b.output from public.control_show_by_slug(v_slug) b) is distinct from v_out then
      raise exception '0133: after a whole publish a reader answered the stale head';
    end if;
    if (select d.cues from public.control_data_resolve(v_key) d) is distinct from '[{"id":"whole"}]'::jsonb
       or public.control_output_audio_manifest(v_oslug, 'whole') is null
       or public.control_output_ograf_show(v_oslug, 'whole', v_old) is distinct from v_show
       or public.control_output_ograf_file(v_show, v_oslug, v_old, 'a.png') is distinct from 'data:image/png;base64,QUFBQQ==' then
      raise exception '0133: after a whole publish a payload reader answered the stale head';
    end if;

    -- Nothing visible changes while publishes write both: a real publish in parts (0120) composes
    -- back to exactly the `output` it wrote.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    if not public.is_suspended() then
      insert into public.control_shows (id, owner_id, title, output, output_slug)
      values (v_show2, v_owner, '0133 self-check parts', '{"v":1,"ver":{"n":1,"h":"p1"}}', v_oslug || '-p');
      v_hash := public.control_asset_put(v_show2, v_img);
      v_got := public.control_publish_parts(v_show2, 1, '{"n":2,"h":"p2","at":"t"}',
        jsonb_build_object('whole', jsonb_build_object('v', 1, 'cues', '[{"id":"c","label":"one"}]'::jsonb, 'scenes', '[]'::jsonb,
                                                      'graphics', jsonb_build_array(jsonb_build_object('key', 'A', 'p', 'pA', 'g', 'gA'))),
                           'units', '{"f":1,"m":{"v":"d1","cues":{"by":"id","order":["c"],"d":{"c":"dc"}},"graphics":{"by":"key","order":["A"],"d":{"A":"dA"}}}}'::jsonb),
        '{"whole":[],"units":{"f":1,"m":{}}}',
        jsonb_build_array(jsonb_build_object('d', 'pA', 'body', jsonb_build_object('key', 'A', 'html', '<p></p>', 'ograf', jsonb_build_object('revision', v_rev),
                                                                                  'assets', jsonb_build_array(jsonb_build_object('path', 'a.png', 'h', v_hash))),
                                             'assets', jsonb_build_array(v_hash))),
        '{}');
      if v_got->>'landed' is distinct from 'true' then raise exception '0133: the publish in parts did not land (%)', v_got; end if;
      select s.output into v_out from public.control_shows s where s.id = v_show2;
      if public.control_published_output(v_show2, (select s.published_head from public.control_shows s where s.id = v_show2),
                                         (select s.published_ver from public.control_shows s where s.id = v_show2)) is distinct from v_out
         or public.control_output_resolve(v_oslug || '-p')->'output' is distinct from v_out then
        raise exception '0133: a publish in parts composed % but wrote %', public.control_output_resolve(v_oslug || '-p')->'output', v_out;
      end if;
      if public.control_output_ograf_file(v_show2, v_oslug || '-p', v_rev, 'a.png') is distinct from v_img then
        raise exception '0133: a file of a publish in parts did not read back';
      end if;
    else
      raise notice '0133 publish in parts check skipped: the account is suspended';
    end if;
    perform set_config('request.jwt.claims', '', true);
    select s.output into v_out from public.control_shows s where s.id = v_show;

    -- A head naming a part that is not stored composes nothing: the readers answer output.
    update public.control_shows set published_head = jsonb_build_object('v', 2, 'graphics', '[{"key":"G","p":"d-gone"}]'::jsonb, 'ver', '{"n":4,"h":"gone"}'::jsonb)
     where id = v_show;
    if public.control_output_resolve(v_oslug)->'output' is distinct from v_out
       or (select b.output from public.control_show_by_slug(v_slug) b) is distinct from v_out
       or (select d.cues from public.control_data_resolve(v_key) d) is distinct from '[{"id":"whole"}]'::jsonb
       or public.control_output_audio_manifest(v_oslug, 'whole') is null
       or public.control_output_ograf_show(v_oslug, 'whole', v_old) is distinct from v_show
       or public.control_output_ograf_file(v_show, v_oslug, v_old, 'a.png') is distinct from 'data:image/png;base64,QUFBQQ=='
       or public.control_output_head(v_oslug)->>'head' is not null then
      raise exception '0133: a head naming a missing part did not send every reader to output';
    end if;

    raise exception 'self-check-done';
  exception when raise_exception then
    if sqlerrm <> 'self-check-done' then raise; end if;
  end;
end $$;
