-- live-path change: control_send_seq and control_head_effect take one more command, `step`; signatures and grants unchanged
--
-- STEP CONTROLS FOR AN IMPORTED OGRAF GRAPHIC (issue #1775). The production page sends Back, Go to
-- step and skip animation as one command row, {"t":"step","step":{"goto":2}} or
-- {"t":"step","step":{"delta":-1,"skipAnimation":true}}. The server admits a fixed list of commands,
-- so until this file is applied such a send is refused whole and nothing of it is written.
--
--   control_send_seq     0130's body with `step` in the admitted list, every other line as 0130 has it.
--   control_head_effect  0071's body: a step counts in the graphic's revision, as every operator
--                        command does (a page sends a press until it lands only because no copy of
--                        one can write twice, and that rests on the revision moving), and moves the
--                        head's step count. It never puts a graphic on or off.
--
-- Additive: a page or an output built before this sends no step, and reads past a row of one. A page
-- sends one only while every output it sees says it takes steps. Revert: restore the two bodies.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- 0071's body, `step` added.
create or replace function public.control_head_effect(
  p_graphics jsonb, p_graphic text, p_msg jsonb, p_by text, p_press bigint)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_t text := p_msg->>'t';
  v_all jsonb := case when jsonb_typeof(p_graphics) = 'object' then p_graphics else '{}'::jsonb end;
  v_cur jsonb;
  v_rev boolean;
begin
  if coalesce(p_graphic, '') = '' or v_t is null then
    return v_all;
  end if;
  v_rev := v_t in ('update', 'play', 'stop', 'next', 'step', 'event', 'snap') and not (p_msg ? 'src');
  if not v_rev and v_t not in ('cue', 'play', 'stop', 'next', 'step', 'snap') then
    return v_all;
  end if;
  v_cur := case when jsonb_typeof(v_all->p_graphic) = 'object' then v_all->p_graphic else '{}'::jsonb end;
  if v_t = 'cue' then
    v_cur := v_cur || jsonb_build_object('cue', coalesce(p_msg->'cue', 'null'::jsonb));
  elsif v_t in ('play', 'snap') then
    v_cur := v_cur || '{"on": true, "step": 0}'::jsonb;
  elsif v_t = 'stop' then
    v_cur := v_cur || '{"on": false}'::jsonb;
  elsif v_t = 'next' then
    v_cur := v_cur || jsonb_build_object('step',
      case when jsonb_typeof(v_cur->'step') = 'number' then (v_cur->>'step')::numeric else 0 end + 1);
  elsif v_t = 'step' then
    -- A Goto names its step; a relative step moves from the one counted, never below the first.
    v_cur := v_cur || jsonb_build_object('step', case
      when jsonb_typeof(p_msg->'step'->'goto') = 'number' then greatest(0, (p_msg->'step'->>'goto')::numeric)
      else greatest(0, case when jsonb_typeof(v_cur->'step') = 'number' then (v_cur->>'step')::numeric else 0 end
        + case when jsonb_typeof(p_msg->'step'->'delta') = 'number' then (p_msg->'step'->>'delta')::numeric else 0 end)
      end);
  end if;
  if v_rev then
    v_cur := v_cur || jsonb_build_object(
      'rev', case when jsonb_typeof(v_cur->'rev') = 'number' then (v_cur->>'rev')::numeric else 0 end + 1,
      'by', p_by,
      'press', p_press);
  end if;
  return v_all || jsonb_build_object(p_graphic, v_cur);
end $$;

-- 0130's body, `step` admitted.
create or replace function public.control_send_seq(p_slug text, p_items jsonb, p_sender jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
  v_owner uuid;
  v_count int;
  v_item jsonb;
  v_sender uuid;
  v_press bigint;
  v_epoch uuid;
  v_all_out boolean;
  v_held boolean;
  v_base jsonb;
  v_key text;
  v_head public.control_heads%rowtype;
  v_touched text[];
  v_g text;
  v_cur jsonb;
  v_mine boolean;
  v_cur_press numeric;
  v_stale text[] := '{}';
  v_wall bigint;
  v_panic jsonb;
  v_skip text[] := '{}';
  v_items jsonb;
  v_n int;
  v_recent int;
  v_graphics jsonb;
  v_recent_keys jsonb;
  v_from bigint;
  v_fast jsonb;
  v_tree jsonb;
  v_bindings jsonb;
begin
  -- 1. Who, and what: 0057's checks, word for word, then the sender.
  select s.id, s.owner_id into v_show, v_owner from public.control_shows s where s.slug = p_slug;
  if v_show is null then raise exception 'unknown control page'; end if;
  if public.feature_denied_for(v_owner, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'not a command batch';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 1 or v_count > 8 then
    raise exception 'not a command batch';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_item->'msg'->>'t', '') not in ('update', 'play', 'stop', 'next', 'step', 'event', 'snap', 'cue')
       or coalesce(v_item->>'graphic', '') = '' then
      raise exception 'not a control command';
    end if;
  end loop;
  if p_sender is null or jsonb_typeof(p_sender) <> 'object'
     or coalesce(p_sender->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or jsonb_typeof(p_sender->'press') is distinct from 'number' then
    raise exception 'not a sender' using errcode = '22023';
  end if;
  v_sender := (p_sender->>'id')::uuid;
  v_press := (p_sender->>'press')::bigint;
  v_epoch := case when jsonb_typeof(p_sender->'epoch') = 'string' then (p_sender->>'epoch')::uuid end;
  v_all_out := coalesce(p_sender->'all_out' = 'true'::jsonb, false);
  v_held := coalesce(p_sender->'held' = 'true'::jsonb, false);
  v_base := case when jsonb_typeof(p_sender->'base') = 'object' then p_sender->'base' else '{}'::jsonb end;
  v_key := v_sender::text || ':' || v_press::text;
  select array_agg(distinct x.value->>'graphic') into v_touched from jsonb_array_elements(p_items) x;
  -- Each lock wait below is bounded at 1 s, which answers 55P03, and the page sends again: the
  -- send is idempotent, so that is safe. 1 s is below the page's 1.5 s attempt (failedSends.ts
  -- ATTEMPT_TIMEOUT_MS) less a round trip, so one stalled lock answers before the page gives up.
  -- The bound is per lock, not per call: a press that waits for the show row AND the head can take
  -- about 2 s, outlive its attempt and commit late. That is safe too: a resend of it is answered
  -- as a duplicate, and a later press of the same page already on the head skips it (step 6).
  perform set_config('lock_timeout', '1000', true);

  -- 2. The lock order: the production's row at KEY SHARE (a publish's or a report's NO KEY UPDATE
  --    passes it), then the head. The row can be gone since the lookup above (an unpublish).
  perform 1 from public.control_shows s where s.id = v_show for key share;
  if not found then raise exception 'unknown control page'; end if;
  insert into public.control_heads (show_id) values (v_show) on conflict (show_id) do nothing;
  select * into v_head from public.control_heads h where h.show_id = v_show for update;
  -- HOLDING THE HEAD, nothing may wait long: every other send and report of this production is
  -- queued behind it. What remains takes only this transaction's own rows and realtime.messages
  -- (the per-row log- broadcast, the seq- frame, the cmd- frame), each through realtime.send,
  -- which swallows a lock timeout into a warning: under a stall on realtime.messages each of them
  -- gives up after 250 ms and the head is free, and the press commits without that frame (its
  -- followers find the rows on the next frame or the 30 s poll, design K3).
  perform set_config('lock_timeout', '250ms', true);

  -- The sender's panic mark: the press of its newest All out that landed (step 5).
  select max((p->>'p')::bigint) into v_wall
    from jsonb_array_elements(v_head.panic) p where p->>'s' = v_sender::text;

  -- 3. A press already applied is answered as applied, and applied once. An All out whose press is
  --    its sender's panic mark landed (0130): the mark remembers it after `recent` forgot it.
  if v_head.recent ? v_key or (v_all_out and v_wall = v_press) or (
       select bool_and(coalesce(v_head.graphics->t.name->>'by' = v_sender::text
                                and v_head.graphics->t.name->>'press' = v_press::text, false))
         from unnest(v_touched) as t(name)) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'epoch', v_head.epoch, 'all_out_once', true,
      'head', jsonb_build_object('seq', v_head.seq, 'graphics', public.control_head_pick(v_head.graphics, v_touched)));
  end if;

  -- 4. A page following another epoch (the production was unpublished and published again) knows
  --    nothing current: it re-learns from this answer. Not an All out, which is never refused,
  --    except a copy sent after one that may have landed (`held`, 0130): this head cannot
  --    know whether an earlier copy landed on the one before.
  if v_epoch is not null and v_epoch <> v_head.epoch and (not v_all_out or v_held) then
    return jsonb_build_object('ok', false, 'refused', 'stale', 'why', 'epoch', 'epoch', v_head.epoch, 'all_out_once', true,
      'stale', to_jsonb(v_touched), 'graphics', public.control_head_pick(v_head.graphics, v_touched));
  end if;

  -- 5. Nothing a page pressed before its own All out airs after it. Every All out a sender lands
  --    leaves its press in the head (`panic`); a later-arriving press of that sender numbered below
  --    it is refused whole as superseded, whatever it touches: a Take queued behind another send
  --    must not put a graphic back on air after the panic control (review 2 ordering:F2). An All
  --    out too (0130): the later one stands over it.
  if v_wall is not null and v_press < v_wall then
    return jsonb_build_object('ok', false, 'refused', 'superseded', 'epoch', v_head.epoch, 'all_out_once', true,
      'stale', '[]'::jsonb, 'graphics', public.control_head_pick(v_head.graphics, v_touched));
  end if;

  -- 6. Per touched graphic. One this page has pressed again since (its own LATER press stands) is
  --    left as that press left it and named in `skipped`; the batch's other graphics still apply,
  --    so an Out of nine graphics loses none of them to a re-Take of one (review 3 client:F1).
  --    Otherwise it applies when nothing changed since this page last looked, or when every change
  --    since was this page's own earlier press. A change another screen made that this page had
  --    not seen refuses the whole batch as stale; All out is never refused.
  foreach v_g in array v_touched loop
    v_cur := case when jsonb_typeof(v_head.graphics->v_g) = 'object' then v_head.graphics->v_g else '{}'::jsonb end;
    v_mine := coalesce(v_cur->>'by' = v_sender::text, false);
    v_cur_press := case when jsonb_typeof(v_cur->'press') = 'number' then (v_cur->>'press')::numeric else 0 end;
    if v_mine and v_cur_press > v_press then
      v_skip := v_skip || v_g;
    elsif not v_all_out and not (
        (case when jsonb_typeof(v_base->v_g) = 'number' then (v_base->>v_g)::numeric else 0 end)
          = (case when jsonb_typeof(v_cur->'rev') = 'number' then (v_cur->>'rev')::numeric else 0 end)
        or (v_mine and v_cur_press < v_press)) then
      v_stale := v_stale || v_g;
    end if;
  end loop;
  if cardinality(v_stale) > 0 then
    return jsonb_build_object('ok', false, 'refused', 'stale', 'epoch', v_head.epoch, 'all_out_once', true,
      'stale', to_jsonb(v_stale),
      'graphics', public.control_head_pick(v_head.graphics, v_touched));
  end if;

  -- An All out raises its sender's panic mark, the newest 16 senders kept.
  v_panic := v_head.panic;
  if v_all_out then
    select coalesce(jsonb_agg(p order by o), '[]'::jsonb) into v_panic
      from jsonb_array_elements(v_head.panic) with ordinality x(p, o) where p->>'s' <> v_sender::text;
    v_panic := v_panic || jsonb_build_array(jsonb_build_object('s', v_sender::text, 'p', greatest(v_press, coalesce(v_wall, v_press))));
    while jsonb_array_length(v_panic) > 16 loop
      v_panic := v_panic - 0;
    end loop;
  end if;

  select coalesce(jsonb_agg(x.value order by x.ord), '[]'::jsonb) into v_items
    from jsonb_array_elements(p_items) with ordinality as x(value, ord)
   where not ((x.value->>'graphic') = any (v_skip));
  v_n := jsonb_array_length(v_items);
  if v_n = 0 then
    if v_all_out then
      update public.control_heads h set panic = v_panic, updated_at = now() where h.show_id = v_show;
    end if;
    return jsonb_build_object('ok', true, 'epoch', v_head.epoch, 'all_out_once', true, 'skipped', to_jsonb(v_skip),
      'head', jsonb_build_object('seq', v_head.seq, 'graphics', public.control_head_pick(v_head.graphics, v_touched)));
  end if;

  -- 7b. (0125, R5a) Air ends on the stored tree's bound figures. Read, as its own statement after
  --     the head lock, only when an `update` item carries data; an item whose bound figure differs
  --     is followed by a correcting update (control_bound_item). A data write changes `data` before
  --     its own update rows take the head, so the row that lands last carries the newest figure.
  if exists (select 1 from jsonb_array_elements(v_items) x
              where x.value->'msg'->>'t' = 'update' and jsonb_typeof(x.value->'msg'->'data') = 'object'
                and x.value->'msg'->'data' <> '{}'::jsonb) then
    select s.data, s.bindings into v_tree, v_bindings from public.control_shows s where s.id = v_show;
    if jsonb_typeof(v_bindings) = 'object' and v_bindings <> '{}'::jsonb and jsonb_typeof(v_tree) = 'object' then
      select jsonb_agg(e.value order by x.ord, e.ord)
        into v_items
        from jsonb_array_elements(v_items) with ordinality as x(value, ord)
        cross join lateral jsonb_array_elements(public.control_bound_item(x.value, v_tree, v_bindings->(x.value->>'graphic')))
             with ordinality as e(value, ord);
      v_n := jsonb_array_length(v_items);
    end if;
  end if;

  -- 7. The burst cap, 0057's rule over at most the last 51 COMMAND rows (the (show_id, id) index),
  --    so it costs the same on a production with a long log. A renderer's report (`live`) is not
  --    an operator's command: counted, a burst of reports (every renderer re-banking after a
  --    republish) refused the operator's Takes (review 3 client:F2).
  select count(*) into v_recent
    from (select e.created_at from public.control_events e
           where e.show_id = v_show and e.msg->>'t' is distinct from 'live'
           order by e.id desc limit 51) t
   where t.created_at > now() - interval '5 seconds';
  if v_recent + v_n > 50 then
    raise exception 'too many commands — slow down' using errcode = 'check_violation';
  end if;

  -- 8. The numbers and the summary, in one write of the head.
  v_graphics := v_head.graphics;
  for v_item in select x.value from jsonb_array_elements(v_items) with ordinality as x(value, ord) order by x.ord loop
    v_graphics := public.control_head_effect(v_graphics, v_item->>'graphic', v_item->'msg', v_sender::text, v_press);
  end loop;
  v_recent_keys := v_head.recent || to_jsonb(v_key);
  if jsonb_array_length(v_recent_keys) > 64 then
    v_recent_keys := v_recent_keys - 0;
  end if;
  v_from := v_head.seq + 1;
  update public.control_heads h
     set seq = v_head.seq + v_n, graphics = v_graphics, recent = v_recent_keys, panic = v_panic, updated_at = now()
   where h.show_id = v_show;

  -- 9. The rows, numbered, in ONE statement: one frame on seq-<show id>.
  insert into public.control_events (show_id, graphic, msg, seq, created_at)
    select v_show, x.value->>'graphic', x.value->'msg', v_from + x.ord - 1, clock_timestamp()
      from jsonb_array_elements(v_items) with ordinality as x(value, ord)
     order by x.ord;

  -- 10. The fast frame on cmd-<show id>, exactly as 0057 sends it, for old followers.
  select jsonb_agg(jsonb_build_object('graphic', x.value->>'graphic', 'msg', x.value->'msg') order by x.ord)
    into v_fast
    from jsonb_array_elements(v_items) with ordinality as x(value, ord)
   where x.value->'fast' = 'true'::jsonb;
  if v_fast is not null then
    perform realtime.send(jsonb_build_object('items', v_fast), 'cmd', 'cmd-' || v_show::text, true);
  end if;

  -- 11. What this press made of the touched graphics.
  return jsonb_build_object('ok', true, 'epoch', v_head.epoch, 'all_out_once', true, 'seq_from', v_from, 'seq_to', v_from + v_n - 1,
    'skipped', to_jsonb(v_skip),
    'head', jsonb_build_object('seq', v_from + v_n - 1, 'graphics', public.control_head_pick(v_graphics, v_touched)));
end $$;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- CALLS the send as a signed-out page would, on a throwaway production.
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_s     text := '00000000-0166-4000-8000-00000000000a';
  v_ans   jsonb;
  v_head  jsonb;
  v_press int := 1;
  v_case  jsonb;
begin
  if not has_function_privilege('anon', 'public.control_send_seq(text,jsonb,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_send_seq(text,jsonb,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.control_head_effect(jsonb,text,jsonb,text,bigint)', 'execute') then
    raise exception '0166 self-check failed: the grants moved';
  end if;
  select u.id into v_owner from auth.users u
   where not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
   order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0166 self-check skipped the live half: no account that may save on this instance';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, output)
      values (v_show, v_owner, '0166 self-check', '{"v":1,"graphics":[{"key":"G"}],"cues":[]}'::jsonb)
      returning slug into v_slug;
    set local role anon;
    v_ans := public.control_send_seq(v_slug, '[{"graphic":"G","msg":{"t":"play"}}]'::jsonb,
      jsonb_build_object('id', v_s, 'press', v_press, 'base', '{}'::jsonb));
    -- Each step lands, moves the revision by one and counts where it goes, never below the first.
    for v_case in select value from jsonb_array_elements('[
        {"step":{"goto":2},"at":2},
        {"step":{"delta":-1,"skipAnimation":true},"at":1},
        {"step":{"delta":-5},"at":0},
        {"step":{"delta":1},"at":1}]'::jsonb) loop
      v_press := v_press + 1;
      v_ans := public.control_send_seq(v_slug,
        jsonb_build_array(jsonb_build_object('graphic', 'G', 'msg', jsonb_build_object('t', 'step', 'step', v_case->'step'))),
        jsonb_build_object('id', v_s, 'press', v_press, 'epoch', v_ans->>'epoch', 'base', jsonb_build_object('G', v_press - 1)));
      v_head := v_ans->'head'->'graphics'->'G';
      if v_ans->>'ok' is distinct from 'true' or v_head->>'rev' is distinct from v_press::text
         or v_head->>'step' is distinct from v_case->>'at' or v_head->>'on' is distinct from 'true' then
        raise exception '0166 self-check failed: step % answered %', v_case, v_ans;
      end if;
    end loop;
    -- A late copy of the last one writes nothing.
    v_ans := public.control_send_seq(v_slug, '[{"graphic":"G","msg":{"t":"step","step":{"delta":1}}}]'::jsonb,
      jsonb_build_object('id', v_s, 'press', v_press, 'epoch', v_ans->>'epoch', 'base', jsonb_build_object('G', v_press - 1)));
    execute format('set local role %I', v_role);
    if v_ans->>'duplicate' is distinct from 'true'
       or (select count(*) from public.control_events e where e.show_id = v_show) <> v_press then
      raise exception '0166 self-check failed: a copy of a step was applied twice (%)', v_ans;
    end if;
    raise exception '0166 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0166 self-check skipped the live half: %', sqlerrm;
    elsif sqlerrm <> '0166 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
