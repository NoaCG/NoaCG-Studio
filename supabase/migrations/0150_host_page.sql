-- live-path add: new functions host_set and host_view_by_slug; no table, trigger or existing function changes
--
-- THE HOST PAGE, SERVER HALF (docs/work-specs/host-page/spec.md, phase 1; issue #2300).
--
-- The presenter link (`/join?pv=<presenter slug>`) becomes the host page: the note the operator
-- sends from the Host tab, and the messages and quiz items taken to air, the quiz ones with their
-- correct answer. The host state lives in the production's audience_state, under `host`, beside
-- the presenter pointers it replaces. Two new functions, and nothing a running client calls
-- changes, so this file applies with the landing rather than waiting for a quiet window:
--
--   host_set(p_slug, p_patch) -> jsonb   the Host tab's write, by the CONTROL slug:
--     graphics  the graphics whose taken text reaches the host, written by the Host tab from the
--               production record (the client derives them; no quiz table reaches the server):
--               [{ g, kind, fields: [{ f, label }], answer }]
--                 g       the graphic's control key, its name (control_events.graphic and
--                         control_heads.graphics use it)
--                 kind    'message' or 'quiz'
--                 fields  the field ids whose values the host reads, with the label to show
--                 answer  the quiz's Correct answer field id, or null
--     note      the note to the host, trimmed to 200 characters; `noteAt` is stamped here
--     A patch merges key by key into the stored host object (sending a note keeps the graphics);
--     an empty patch is the read and writes nothing. A graphic listed twice is refused. It answers the stored host object. It does not move the
--     audience `rev`, so no phone re-renders for it, and it does not ask the audience feature
--     switch: a note to the host is not audience participation.
--
--   host_view_by_slug(p_presenter_slug) -> jsonb
--     null                          no production has this presenter slug (the page says the one
--                                   generic sentence, as for every refusal)
--     { name, setup, note, noteAt, items }
--                                   setup: the Host tab has written the graphics list
--                                   items: each listed graphic that is on air now
--                                   (control_heads.graphics-><g>->>'on', which every writer keeps:
--                                   a play or snap sets it, a stop or an All out clears it),
--                                   newest first: { g, kind, fields: [{ label, value }], answer, at }
--     Only the listed fields' values leave the server, empty ones dropped; `answer` is the value of
--     the answer field (a quiz board holds the letter). The values are those of the Take on air:
--     the full update sent just before the graphic's newest play, with later partial updates over
--     it, in `seq` (commit) order. Newest first means by the graphic's newest play or later update.
--     A graphic on air whose play row the log has pruned (7 to 14 days on air) is left out.
--
-- WHO MAY READ WHAT. The quiz answer reaches a client only through host_view_by_slug, keyed by the
-- presenter slug, which is private (Setup > Links > Presenter) and never on the public join page.
-- audience_join_by_slug (0127) is not touched: it builds its state field by field and never reads
-- `host`, and the self-check below proves its answer carries neither the key nor the answer text.
-- Both functions are SECURITY DEFINER because no client reads or writes control_events,
-- control_heads or audience_state itself; the read returns no show id, no other slug and no device.
--
-- audience_presenter_by_slug (0035) and the presenter pointers stay: open presenter tabs and
-- Interaction tabs of the build before this one still use them. A later cleanup migration drops
-- them once no client does.
--
-- Nothing here locks a table a client uses: two new functions, their grants and a self-check
-- whose inserts take row locks on its own throwaway production, always rolled back. Revert: drop
-- both functions.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.host_set(p_slug text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_key   text;
  v_state jsonb;
  v_host  jsonb;
  v_g     jsonb;
  v_f     jsonb;
begin
  -- The control slug is the capability, as for every operator write. No audience feature check:
  -- a note to the host is not audience participation, and the kill switch must not silence it.
  select s.id into v_show from public.control_shows s where s.slug = p_slug and p_slug is not null;
  if v_show is null then
    raise exception 'unknown control page';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then
    raise exception 'not a host patch';
  end if;
  if p_patch = '{}'::jsonb then
    select coalesce(s.audience_state->'host', '{}'::jsonb) into v_state from public.control_shows s where s.id = v_show;
    return v_state;
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key not in ('graphics', 'note') then
      raise exception 'not a host patch';
    end if;
  end loop;
  v_host := p_patch;
  -- The host part. Every value the host read later uses as a key or prints is checked here, so a
  -- malformed entry is refused at the write rather than breaking the presenter's tablet mid-show.
  if v_host ? 'note' then
    if jsonb_typeof(v_host->'note') <> 'string' then
      raise exception 'not a host patch';
    end if;
    v_host := v_host || jsonb_build_object(
      'note', btrim(left(v_host->>'note', 200)),
      'noteAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  if v_host ? 'graphics' then
    if jsonb_typeof(v_host->'graphics') <> 'array' or jsonb_array_length(v_host->'graphics') > 64
       or (select count(distinct x.value->>'g') from jsonb_array_elements(v_host->'graphics') x)
          <> jsonb_array_length(v_host->'graphics') then
      raise exception 'not a host patch';
    end if;
    for v_g in select x.value from jsonb_array_elements(v_host->'graphics') x loop
      if jsonb_typeof(v_g) <> 'object'
         or exists (select 1 from jsonb_object_keys(v_g) k where k not in ('g', 'kind', 'fields', 'answer'))
         or coalesce(jsonb_typeof(v_g->'g'), '') <> 'string' or length(v_g->>'g') not between 1 and 200
         or coalesce(v_g->>'kind', '') not in ('message', 'quiz')
         or coalesce(jsonb_typeof(v_g->'fields'), '') <> 'array' or jsonb_array_length(v_g->'fields') > 8
         or jsonb_typeof(coalesce(v_g->'answer', 'null'::jsonb)) not in ('null', 'string')
         or length(coalesce(v_g->>'answer', '')) > 200 then
        raise exception 'not a host patch';
      end if;
      for v_f in select y.value from jsonb_array_elements(v_g->'fields') y loop
        if jsonb_typeof(v_f) <> 'object'
           or exists (select 1 from jsonb_object_keys(v_f) k where k not in ('f', 'label'))
           or coalesce(jsonb_typeof(v_f->'f'), '') <> 'string' or length(v_f->>'f') not between 1 and 200
           or coalesce(jsonb_typeof(v_f->'label'), '') <> 'string' or length(v_f->>'label') > 60 then
          raise exception 'not a host patch';
        end if;
      end loop;
    end loop;
  end if;
  update public.control_shows s
    set audience_state = s.audience_state || jsonb_build_object('host',
          case when jsonb_typeof(s.audience_state->'host') = 'object' then s.audience_state->'host'
               else '{}'::jsonb end || v_host)
    where s.id = v_show
    returning s.audience_state->'host' into v_state;
  return v_state;
end $$;
revoke all on function public.host_set(text, jsonb) from public, anon, authenticated;
grant execute on function public.host_set(text, jsonb) to anon, authenticated;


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
      -- answer, a ± step, a feed row), the newest 100 of them, each key newest first. An earlier
      -- cue's keys never leak in, and a long run of partial updates never pushes the Take out.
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
      select coalesce(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb), max(kv.seq)
        into v_data, v_last
        from (select d.key, d.value, r.seq, row_number() over (partition by d.key order by r.seq desc) as n
                from (select e.seq, e.msg from public.control_events e
                       where e.show_id = v_show and e.seq = v_take
                      union all
                      (select e.seq, e.msg from public.control_events e
                        where e.show_id = v_show and e.seq > v_play
                          and e.graphic = v_g->>'g' and e.msg->>'t' = 'update'
                        order by e.seq desc limit 100)) r
                cross join lateral jsonb_each(case when jsonb_typeof(r.msg->'data') = 'object'
                                                   then r.msg->'data' else '{}'::jsonb end) d) kv
       where kv.n = 1;
      v_last := greatest(v_play, coalesce(v_last, 0));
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
-- Privileges, then CALLED (supabase/AGENTS.md: a self-check proves shape, never behaviour) on a
-- throwaway production, in a block that is always rolled back (0136's shape).
do $$
declare
  v_owner   uuid;
  v_show    uuid := gen_random_uuid();
  v_slug    text;
  v_pv      text;
  v_join    text;
  v_ans     jsonb;
  v_row     text;
  v_refused boolean;
begin
  if exists (select 1 from information_schema.routine_privileges
              where routine_schema = 'public' and routine_name = 'host_view_by_slug' and grantee = 'PUBLIC') then
    raise exception '0150 self-check failed: PUBLIC can call host_view_by_slug';
  end if;
  if not has_function_privilege('anon', 'public.host_view_by_slug(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.host_view_by_slug(text)', 'execute')
     or not has_function_privilege('anon', 'public.host_set(text,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.host_set(text,jsonb)', 'execute') then
    raise exception '0150 self-check failed: anon or authenticated cannot call the host functions';
  end if;
  if exists (select 1 from information_schema.routine_privileges
              where routine_schema = 'public' and routine_name = 'host_set' and grantee = 'PUBLIC') then
    raise exception '0150 self-check failed: PUBLIC can call host_set';
  end if;
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.host_view_by_slug(text)'::regprocedure) then
    raise exception '0150 self-check failed: host_view_by_slug is not security definer';
  end if;
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.host_set(text,jsonb)'::regprocedure) then
    raise exception '0150 self-check failed: host_set is not security definer';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0150 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, '0150 self-check');
    select s.slug, s.presenter_slug, s.join_slug into v_slug, v_pv, v_join from public.control_shows s where s.id = v_show;

    -- Before the Host tab writes its list, the page is not set up.
    if (public.host_view_by_slug(v_pv)->>'setup')::boolean is distinct from false then
      raise exception '0150 self-check failed: a production with no host list read as set up';
    end if;

    -- A note, then the graphics: the second write keeps the first.
    perform public.host_set(v_slug, jsonb_build_object('note', '  Wrap up in two minutes  '));
    perform public.host_set(v_slug, jsonb_build_object('graphics', jsonb_build_array(
      jsonb_build_object('g', 'Quiz', 'kind', 'quiz', 'answer', 'f5', 'fields', jsonb_build_array(
        jsonb_build_object('f', 'f0', 'label', 'Question'),
        jsonb_build_object('f', 'f1', 'label', 'Answer A'),
        jsonb_build_object('f', 'f2', 'label', 'Answer B'),
        jsonb_build_object('f', 'f3', 'label', 'Answer C'))),
      jsonb_build_object('g', 'Message', 'kind', 'message', 'answer', null, 'fields', jsonb_build_array(
        jsonb_build_object('f', 'f0', 'label', 'Name'),
        jsonb_build_object('f', 'f1', 'label', 'Message'))))));

    -- On air: the quiz and the message; the scorebug is on air too but not listed.
    insert into public.control_events (show_id, graphic, msg) values
      (v_show, 'Quiz', '{"t":"update","data":{"f0":"An earlier question","f1":"Old A","f2":"Old B","f3":"Old C","f5":"C"}}'),
      (v_show, 'Quiz', '{"t":"play"}'),
      (v_show, 'Quiz', '{"t":"update","data":{"f0":"Capital of Finland?","f1":"Turku","f2":"Helsinki","f5":"B"}}'),
      (v_show, 'Quiz', '{"t":"play"}'),
      (v_show, 'Scorebug', '{"t":"update","data":{"f0":"Secret 3-2"}}'),
      (v_show, 'Scorebug', '{"t":"play"}'),
      (v_show, 'Message', '{"t":"update","data":{"f0":"Mia","f1":"Old question"}}'),
      (v_show, 'Message', '{"t":"play"}'),
      (v_show, 'Message', '{"t":"update","data":{"f1":"Who scores first?"}}');

    v_ans := public.host_view_by_slug(v_pv);
    if v_ans->>'note' is distinct from 'Wrap up in two minutes'
       or (v_ans->>'setup')::boolean is distinct from true
       or jsonb_typeof(v_ans->'noteAt') <> 'number'
       or jsonb_array_length(v_ans->'items') <> 2
       or v_ans->'items'->0->>'g' is distinct from 'Message'
       or v_ans->'items'->0->'fields' is distinct from '[{"label":"Name","value":"Mia"},{"label":"Message","value":"Who scores first?"}]'::jsonb
       or v_ans->'items'->1->>'answer' is distinct from 'B'
       or v_ans->'items'->1->'fields'->2->>'value' is distinct from 'Helsinki'
       or jsonb_array_length(v_ans->'items'->1->'fields') <> 3
       or v_ans::text like '%Old %' or v_ans::text like '%earlier question%'
       or v_ans::text like '%Secret%' then
      raise exception '0150 self-check failed: the host read answered %', v_ans;
    end if;

    -- Out takes it off the host page.
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Quiz', '{"t":"stop"}');
    v_ans := public.host_view_by_slug(v_pv);
    if jsonb_array_length(v_ans->'items') <> 1 or v_ans->'items'->0->>'g' is distinct from 'Message' then
      raise exception '0150 self-check failed: a quiz taken out still reached the host: %', v_ans;
    end if;

    -- The public join read: no host key, no note, no answer, whatever is on air.
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Quiz', '{"t":"play"}');
    select row_to_json(j)::text into v_row from public.audience_join_by_slug(v_join, 'self-check-device') j;
    if v_row is null or v_row like '%"host"%' or v_row like '%Wrap up%' or v_row like '%Helsinki%' or v_row like '%"f5"%' then
      raise exception '0150 self-check failed: the join read carries host data: %', v_row;
    end if;

    -- A wrong slug and no slug: null, as for a production that is not there.
    if public.host_view_by_slug(v_pv || '-gone') is not null or public.host_view_by_slug(null) is not null then
      raise exception '0150 self-check failed: an unknown presenter slug did not answer null';
    end if;

    -- A note past 200 characters is cut to 200; a malformed host patch is refused.
    perform public.host_set(v_slug, jsonb_build_object('note', repeat('x', 250)));
    if length(public.host_view_by_slug(v_pv)->>'note') <> 200 then
      raise exception '0150 self-check failed: a long note was not cut to 200 characters';
    end if;
    v_refused := false;
    begin
      perform public.host_set(v_slug, '{"graphics":[{"g":"Quiz","kind":"lower third","fields":[]}]}'::jsonb);
    exception when raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception '0150 self-check failed: a host graphic of an unknown kind was accepted';
    end if;
    v_refused := false;
    begin
      perform public.host_set(v_slug, '{"graphics":[{"g":"Quiz","kind":"quiz","fields":[{"f":"f0"}]}]}'::jsonb);
    exception when raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception '0150 self-check failed: a host field with no label was accepted';
    end if;
    v_refused := false;
    begin
      perform public.host_set(v_slug, '{"graphics":[{"g":"Quiz","kind":"quiz","fields":[]},{"g":"Quiz","kind":"message","fields":[]}]}'::jsonb);
    exception when raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception '0150 self-check failed: a graphic listed twice was accepted';
    end if;
    -- The empty patch reads: it answers the stored host and leaves it as it was.
    if public.host_set(v_slug, '{}'::jsonb)->'graphics'->0->>'g' is distinct from 'Quiz' then
      raise exception '0150 self-check failed: the empty host patch did not read the stored host';
    end if;

    raise exception '0150 self-check passed';
  exception when others then
    if sqlerrm <> '0150 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
