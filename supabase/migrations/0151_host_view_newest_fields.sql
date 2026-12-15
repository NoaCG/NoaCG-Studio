-- HOST PAGE: EACH FIELD AT ITS NEWEST VALUE (docs/work-specs/host-page/spec.md, phase 1; #2300).
--
-- host_view_by_slug (0150) read a graphic's Take and then the newest 100 updates after its play,
-- merged key by key. A message corrected once and then followed by more than 100 updates of other
-- fields (a feed moving a score on the same graphic) fell back to its pre-correction text on the
-- host page while the output showed the correction. Now each field the host reads is resolved on
-- its own: the newest update after the play that names it, else the Take's value, from one pass
-- over the graphic's newest 1000 updates after its play (one walk back over
-- control_events_show_seq_idx, 0074, per graphic on air).
--
-- Same name, signature, grants and answer shape as 0150; only the body changes. No running
-- client calls it except the host page, and the function is not on the live surface (only the
-- join page reads it), so it applies with the landing. Nothing here locks a table a client uses.
-- Revert: re-create 0150's body.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.host_view_by_slug(p_presenter_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_show   uuid;
  v_title  text;
  v_host   jsonb;
  v_heads  jsonb;
  v_items  jsonb := '[]'::jsonb;
  v_g      jsonb;
  v_data   jsonb;
  v_at     timestamptz;
  v_last   bigint;
  v_play   bigint;
  v_take   bigint;
  v_after  jsonb;
  v_fields jsonb;
  v_answer text;
begin
  select s.id, s.title, s.audience_state->'host' into v_show, v_title, v_host
    from public.control_shows s
   where s.presenter_slug = p_presenter_slug and p_presenter_slug is not null;
  if v_show is null then
    return null;
  end if;
  if jsonb_typeof(v_host) <> 'object' then
    v_host := '{}'::jsonb;
  end if;
  select h.graphics into v_heads from public.control_heads h where h.show_id = v_show;
  if jsonb_typeof(v_host->'graphics') = 'array' and jsonb_typeof(v_heads) = 'object' then
    for v_g in select x.value from jsonb_array_elements(v_host->'graphics') x loop
      continue when v_heads->(v_g->>'g')->>'on' is distinct from 'true';
      -- The Take that put it on air: its newest play (or snap), and the full update sent just
      -- before it. What is on air is that update with every later update over it (a Selected
      -- answer, a ± step, a feed row), each field at its newest. An earlier cue's keys never leak
      -- in, and a long run of partial updates never pushes the Take or a field's change out.
      -- Ordered by `seq`, the commit order (0071): a row's id is taken at insert, so a feed row
      -- committed after a Take can carry a lower id. Every scan walks control_events_show_seq_idx
      -- (0074) back from the head and stops at its first match or its limit.
      v_play := null;
      v_take := null;
      select e.seq, e.created_at into v_play, v_at
        from public.control_events e
       where e.show_id = v_show and e.seq is not null and e.graphic = v_g->>'g' and e.msg->>'t' in ('play', 'snap')
       order by e.seq desc limit 1;
      -- On air with its Take pruned from the log (7 to 14 days on air): nothing to read it from.
      continue when v_play is null;
      select e.seq into v_take
        from public.control_events e
       where e.show_id = v_show and e.seq is not null and e.seq < v_play
         and e.graphic = v_g->>'g' and e.msg->>'t' = 'update'
       order by e.seq desc limit 1;
      -- Each field the host reads, at its newest value: from one pass over this graphic's updates
      -- after the play (the newest 1000), the newest that names it, else the Take's own. A field
      -- changed once keeps its change however many updates of other fields follow, up to that
      -- bound; the pass walks control_events_show_seq_idx back from the head once per graphic.
      select coalesce(jsonb_agg(jsonb_build_object('s', r.seq, 'd', r.msg->'data') order by r.seq desc), '[]'::jsonb)
        into v_after
        from (select e.seq, e.msg from public.control_events e
               where e.show_id = v_show and e.seq > v_play and e.graphic = v_g->>'g'
                 and e.msg->>'t' = 'update' and jsonb_typeof(e.msg->'data') = 'object'
               order by e.seq desc limit 1000) r;
      select coalesce(jsonb_object_agg(k.key, coalesce(
               (select u.value->'d'->k.key from jsonb_array_elements(v_after) with ordinality u(value, ord)
                 where u.value->'d' ? k.key order by u.ord limit 1),
               (select e.msg->'data'->k.key from public.control_events e
                 where e.show_id = v_show and e.seq = v_take and jsonb_typeof(e.msg->'data') = 'object'))), '{}'::jsonb)
        into v_data
        from (select distinct x.key
                from (select f.value->>'f' as key from jsonb_array_elements(coalesce(v_g->'fields', '[]'::jsonb)) f
                      union all select v_g->>'answer') x
               where x.key is not null) k;
      v_last := coalesce((v_after->0->>'s')::bigint, v_play);
      select coalesce(jsonb_agg(jsonb_build_object('label', f.value->>'label', 'value', v_data->>(f.value->>'f'))
                                order by f.ord), '[]'::jsonb)
        into v_fields
        from jsonb_array_elements(coalesce(v_g->'fields', '[]'::jsonb)) with ordinality f(value, ord)
       where jsonb_typeof(v_data->(f.value->>'f')) = 'string' and btrim(v_data->>(f.value->>'f')) <> '';
      v_answer := case when jsonb_typeof(v_g->'answer') = 'string' then nullif(btrim(coalesce(v_data->>(v_g->>'answer'), '')), '') end;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'g', v_g->>'g',
        'kind', v_g->>'kind',
        'fields', v_fields,
        'answer', v_answer,
        'at', floor(extract(epoch from v_at) * 1000)::bigint,
        'n', v_last));
    end loop;
  end if;
  return jsonb_build_object(
    'name', coalesce(v_title, ''),
    -- Whether the Host tab has set this page up: an empty page then says so rather than looking
    -- like a quiet show.
    'setup', coalesce(jsonb_typeof(v_host->'graphics'), '') = 'array',
    'note', coalesce(v_host->>'note', ''),
    'noteAt', case when jsonb_typeof(v_host->'noteAt') = 'number' then v_host->'noteAt' else 'null'::jsonb end,
    'items', coalesce((select jsonb_agg(i.value - 'n' order by (i.value->>'n')::bigint desc, i.ord)
                         from jsonb_array_elements(v_items) with ordinality i(value, ord)), '[]'::jsonb));
end $$;
revoke all on function public.host_view_by_slug(text) from public, anon, authenticated;
grant execute on function public.host_view_by_slug(text) to anon, authenticated;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- CALLED on a throwaway production in a block that is always rolled back (0150's shape): a
-- message corrected once, then 120 updates of its other field, still reads its correction.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_pv    text;
  v_ans   jsonb;
begin
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.host_view_by_slug(text)'::regprocedure) then
    raise exception '0151 self-check failed: host_view_by_slug is not security definer';
  end if;
  if not has_function_privilege('anon', 'public.host_view_by_slug(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.host_view_by_slug(text)', 'execute') then
    raise exception '0151 self-check failed: anon or authenticated cannot call host_view_by_slug';
  end if;
  if exists (select 1 from information_schema.routine_privileges
              where routine_schema = 'public' and routine_name = 'host_view_by_slug' and grantee = 'PUBLIC') then
    raise exception '0151 self-check failed: PUBLIC can call host_view_by_slug';
  end if;
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0151 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, '0151 self-check');
    select s.slug, s.presenter_slug into v_slug, v_pv from public.control_shows s where s.id = v_show;
    perform public.host_set(v_slug, jsonb_build_object('graphics', jsonb_build_array(
      jsonb_build_object('g', 'Message', 'kind', 'message', 'answer', null, 'fields', jsonb_build_array(
        jsonb_build_object('f', 'f0', 'label', 'Name'),
        jsonb_build_object('f', 'f1', 'label', 'Message'))))));
    insert into public.control_events (show_id, graphic, msg) values
      (v_show, 'Message', '{"t":"update","data":{"f0":"Mia","f1":"Who scores frist?"}}'),
      (v_show, 'Message', '{"t":"play"}'),
      (v_show, 'Message', '{"t":"update","data":{"f1":"Who scores first?"}}');
    insert into public.control_events (show_id, graphic, msg)
      select v_show, 'Message', jsonb_build_object('t', 'update', 'data', jsonb_build_object('f0', 'Mia ' || n))
        from generate_series(1, 120) n;
    v_ans := public.host_view_by_slug(v_pv);
    if v_ans->'items'->0->'fields' is distinct from '[{"label":"Name","value":"Mia 120"},{"label":"Message","value":"Who scores first?"}]'::jsonb then
      raise exception '0151 self-check failed: the host read answered %', v_ans;
    end if;
    raise exception '0151 self-check passed';
  exception when others then
    if sqlerrm <> '0151 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
