-- HOST PAGE: THE VOTE BEFORE IT AIRS (docs/work-specs/host-page/spec.md, phase 2, AC-4; #3659).
--
-- host_view_by_slug (0150, 0151) gains one key, `round`: the production's open question, else the
-- one asked last, so a host sees a vote's counts before the operator takes the result to air.
--   null when there is nothing to show: nothing was asked, the last question is closed and holds no
--   votes (cleared results included) or closed over 12 hours ago (last week's show), or audience
--   participation is switched off for the owner (the rule every audience read keeps); else
--   { question, options, counts, total, open, onAir, at }
--     options   the choices, empty for an Open or a Word question
--     counts    votes per option, phones and chat together, counted on read as audience_tally does
--     open      still taking votes
--     onAir     viewers can read these counts: a graphic on air carries this vote AND shows its
--               figures. A vote board taken while voting runs shows the options alone until Show
--               result (templates/types/livePoll.ts), and a host told "on air" then would read out
--               counts nobody has seen.
--                 carries: the question as one value and each option as a "Label | count" line
--                 (control/resultStaging.ts tallyValues) or, on a quiz answer board, as a value of
--                 its own (quizBoardValues); or counts sent for this round, at the revision
--                 it is at now, since its Take (`msg.vote`, control/voteMark.ts), so a question
--                 shortened on the cue is known once its counts move, and a board left up with the
--                 counts of before a clear or an edit is not
--                 shows: a vote board past its first step, sent `result` or `call`, or with its
--                 Live figures on; a quiz answer board sent `audience`
--               Where neither can be told, it reads as not on air: the host then holds back
--               counts viewers have, never the other way round.
--     at        when it last changed state (closed, else opened), in the clock of the items' `at`
-- The correct option is not here because it is not on the server: a quiz goes live without it
-- (docs/work-specs/audience-question-types/spec.md D3). A taken quiz board still carries its
-- answer to the host through `items`.
--
-- Same name, signature and grants as 0151; the rest of the body is unchanged, and an open page
-- ignores the key. Only the join page calls it, so it is not on the live surface and applies with
-- the landing. host_round is internal: no client role may call it. Nothing here locks a table a
-- client uses. Revert: re-create 0151's body and drop host_round.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.host_round(p_show uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_round  public.audience_rounds%rowtype;
  v_owner  uuid;
  v_counts jsonb;
  v_total  int;
  v_on_air boolean := false;
  v_heads  jsonb;
  v_floor  bigint;
  v_name   text;
  v_play   bigint;
  v_take   bigint;
  v_data   jsonb;
  v_marked boolean;
  v_events text[];
begin
  select s.owner_id into v_owner from public.control_shows s where s.id = p_show;
  if public.feature_denied_for(v_owner, 'audience') then
    return null;
  end if;
  select r.* into v_round from public.audience_rounds r
   where r.show_id = p_show
   order by (r.closed_at is null) desc, r.opened_at desc limit 1;
  if v_round.id is null then
    return null;
  end if;
  select coalesce(jsonb_agg(coalesce(c.n, 0) order by i.i), '[]'::jsonb), coalesce(sum(c.n), 0)::int
    into v_counts, v_total
    from generate_series(0, jsonb_array_length(v_round.options) - 1) i(i)
    left join (select v.option_index, count(*) as n from public.audience_votes v
                where v.round_id = v_round.id group by v.option_index) c on c.option_index = i.i;
  if v_round.closed_at is not null and (v_total = 0 or v_round.closed_at < now() - interval '12 hours') then
    return null;
  end if;
  select h.graphics, h.seq - 20000 into v_heads, v_floor from public.control_heads h where h.show_id = p_show;
  if jsonb_array_length(v_round.options) > 0 and jsonb_typeof(v_heads) = 'object' then
    for v_name in select h.key from jsonb_each(v_heads) h where h.value->>'on' = 'true' loop
      -- What this graphic shows now, as host_view_by_slug reads an item: the full update sent just
      -- before its newest play, with the later updates over it (the newest 200), last write wins.
      -- Unlike a listed message or quiz, any graphic may be asked here, a station bug up for days
      -- beside a busy feed included, so the walk back stops at the production's newest 20000 rows.
      v_play := null;
      v_take := null;
      select e.seq into v_play from public.control_events e
       where e.show_id = p_show and e.seq > v_floor and e.graphic = v_name and e.msg->>'t' in ('play', 'snap')
       order by e.seq desc limit 1;
      continue when v_play is null;
      select e.seq into v_take from public.control_events e
       where e.show_id = p_show and e.seq > v_floor and e.seq < v_play and e.graphic = v_name and e.msg->>'t' = 'update'
       order by e.seq desc limit 1;
      select coalesce(jsonb_object_agg(d.key, d.value order by r.seq), '{}'::jsonb),
             coalesce(bool_or(r.seq > v_play and r.msg->'vote'->>'round' = v_round.id || '@' || v_round.revision), false)
        into v_data, v_marked
        from (select e.seq, e.msg from public.control_events e where e.show_id = p_show and e.seq = v_take
              union all
              (select e.seq, e.msg from public.control_events e
                where e.show_id = p_show and e.seq > v_play and e.graphic = v_name and e.msg->>'t' = 'update'
                order by e.seq desc limit 200)) r
        cross join lateral jsonb_each(case when jsonb_typeof(r.msg->'data') = 'object' then r.msg->'data' else '{}'::jsonb end) d;
      select coalesce(array_agg(distinct e.msg->>'event'), '{}') into v_events from public.control_events e
       where e.show_id = p_show and e.seq > v_play and e.graphic = v_name and e.msg->>'t' = 'event';
      with v as (select btrim(d.value) as value from jsonb_each_text(v_data) d where d.value is not null),
           o as (select x.label from jsonb_array_elements_text(v_round.options) x(label)),
           l as (select regexp_replace(btrim(x.line), '\s*\|\s*\d+$', '') as label
                   from v cross join lateral regexp_split_to_table(v.value, '\n') x(line)
                  where x.line ~ '\|\s*\d+\s*$'),
           asked as (select exists (select 1 from v where v.value = v_round.question) as yes)
      select (v_marked or (asked.yes and not exists (select 1 from o where o.label not in (select l.label from l))))
               and (coalesce((v_heads->v_name->>'step')::numeric, 0) > 0 or v_events && array['result', 'call']
                    or exists (select 1 from v where v.value = 'live'))
             or (asked.yes and 'audience' = any(v_events)
                 and not exists (select 1 from o where o.label not in (select v.value from v)))
        into v_on_air from asked;
      exit when v_on_air;
    end loop;
  end if;
  return jsonb_build_object(
    'question', v_round.question,
    'options', v_round.options,
    'counts', v_counts,
    'total', v_total,
    'open', v_round.closed_at is null,
    'onAir', v_on_air,
    'at', floor(extract(epoch from coalesce(v_round.closed_at, v_round.opened_at)) * 1000)::bigint);
end $$;
revoke all on function public.host_round(uuid) from public, anon, authenticated;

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
                         from jsonb_array_elements(v_items) with ordinality i(value, ord)), '[]'::jsonb),
    'round', public.host_round(v_show));
end $$;
revoke all on function public.host_view_by_slug(text) from public, anon, authenticated;
grant execute on function public.host_view_by_slug(text) to anon, authenticated;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- CALLED on a throwaway production in a block that is always rolled back (0150's shape). The host
-- list is written with the row rather than through host_set, so this file never waits for a
-- migration that changes that function.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_vote  uuid := gen_random_uuid();
  v_pv    text;
  v_join  text;
  v_ans   jsonb;
  v_row   text;
begin
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.host_view_by_slug(text)'::regprocedure) then
    raise exception '0167 self-check failed: host_view_by_slug is not security definer';
  end if;
  if not has_function_privilege('anon', 'public.host_view_by_slug(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.host_view_by_slug(text)', 'execute') then
    raise exception '0167 self-check failed: anon or authenticated cannot call host_view_by_slug';
  end if;
  if has_function_privilege('anon', 'public.host_round(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.host_round(uuid)', 'execute')
     or exists (select 1 from information_schema.routine_privileges
                 where routine_schema = 'public' and routine_name in ('host_view_by_slug', 'host_round') and grantee = 'PUBLIC') then
    raise exception '0167 self-check failed: a role that must not can call a host function';
  end if;
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0167 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, audience_state) values (v_show, v_owner, '0167 self-check',
      '{"host":{"graphics":[{"g":"Strap","kind":"chosen","answer":null,"fields":[{"f":"f0","label":"Name"}]}]}}'::jsonb);
    select s.presenter_slug, s.join_slug into v_pv, v_join from public.control_shows s where s.id = v_show;
    if public.feature_denied_for(v_owner, 'audience') then
      raise notice '0167 self-check skipped the round: this account may not use the audience feature';
      raise exception '0167 self-check passed';
    end if;
    if jsonb_typeof(public.host_view_by_slug(v_pv)->'round') <> 'null' then
      raise exception '0167 self-check failed: a production that asked nothing answered a round';
    end if;

    insert into public.audience_rounds (id, show_id, kind, question, options, question_id)
      values (v_vote, v_show, 'poll', 'Home or Away?', '["Home","Away"]', 'q-0167');
    insert into public.audience_votes (round_id, device_token, option_index) values
      (v_vote, 'device-0167-a', 1), (v_vote, 'device-0167-b', 1), (v_vote, 'device-0167-c', 0);
    -- On air: a chosen strap, and a Join card, whose question names both options.
    insert into public.control_events (show_id, graphic, msg) values
      (v_show, 'Strap', '{"t":"update","data":{"f0":"Mia Virtanen"}}'),
      (v_show, 'Strap', '{"t":"play"}'),
      (v_show, 'Join', '{"t":"update","data":{"f0":"Home or Away?"}}'),
      (v_show, 'Join', '{"t":"play"}');
    v_ans := public.host_view_by_slug(v_pv);
    if (v_ans->'round') - 'at' is distinct from
         '{"question":"Home or Away?","options":["Home","Away"],"counts":[1,2],"total":3,"open":true,"onAir":false}'::jsonb
       or jsonb_typeof(v_ans->'round'->'at') <> 'number'
       or v_ans->'items'->0->>'kind' is distinct from 'chosen'
       or v_ans->'items'->0->'fields' is distinct from '[{"label":"Name","value":"Mia Virtanen"}]'::jsonb then
      raise exception '0167 self-check failed: the host read answered %', v_ans;
    end if;

    -- The board taken: its options are on air, its figures are not, until Show result. Its counts
    -- moving on keep it so; Out ends it.
    insert into public.control_events (show_id, graphic, msg) values
      (v_show, 'Vote', '{"t":"update","data":{"f0":"Home or Away?","f1":"Home | 1\nAway | 2"}}'),
      (v_show, 'Vote', '{"t":"play"}');
    if (public.host_view_by_slug(v_pv)->'round'->>'onAir')::boolean is distinct from false then
      raise exception '0167 self-check failed: a board still hiding its figures read as on air';
    end if;
    insert into public.control_events (show_id, graphic, msg) values
      (v_show, 'Vote', '{"t":"event","event":"result"}'),
      (v_show, 'Vote', '{"t":"update","data":{"f1":"Home | 5\nAway | 9"}}');
    if (public.host_view_by_slug(v_pv)->'round'->>'onAir')::boolean is distinct from true then
      raise exception '0167 self-check failed: a shown result still read as not on air';
    end if;
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Vote', '{"t":"stop"}');
    if (public.host_view_by_slug(v_pv)->'round'->>'onAir')::boolean is distinct from false then
      raise exception '0167 self-check failed: a result taken out still read as on air';
    end if;
    -- A shortened question, known by the counts sent for the round; Continue shows the figures.
    insert into public.control_events (show_id, graphic, msg) values
      (v_show, 'Vote', '{"t":"update","data":{"f0":"Who?","f1":"Home | 1\nAway | 2"}}'),
      (v_show, 'Vote', '{"t":"play"}'),
      (v_show, 'Vote', jsonb_build_object('t', 'update', 'data', '{"f1":"Home | 5\nAway | 9"}'::jsonb,
        'vote', jsonb_build_object('round', v_vote || '@1', 'total', 14))),
      (v_show, 'Vote', '{"t":"next"}');
    if (public.host_view_by_slug(v_pv)->'round'->>'onAir')::boolean is distinct from true then
      raise exception '0167 self-check failed: a shown result with a shortened question read as not on air';
    end if;
    -- Cleared or edited since (the revision moves on), the same board shows the old counts.
    update public.audience_rounds r set revision = r.revision + 1 where r.id = v_vote;
    if (public.host_view_by_slug(v_pv)->'round'->>'onAir')::boolean is distinct from false then
      raise exception '0167 self-check failed: counts from before a clear read as on air';
    end if;

    -- The public join read carries no count and no host data.
    select row_to_json(j)::text into v_row from public.audience_join_by_slug(v_join, 'self-check-device') j;
    if v_row is null or v_row like '%"counts"%' or v_row like '%"total"%' or v_row like '%"host"%' then
      raise exception '0167 self-check failed: the join read carries counts or host data: %', v_row;
    end if;
    raise exception '0167 self-check passed';
  exception when others then
    if sqlerrm <> '0167 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
