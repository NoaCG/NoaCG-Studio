-- live-path change: control_send_seq and control_cue_arm count Outs apart from other commands; signatures and grants unchanged
--
-- EARLIER TAKES DO NOT HOLD BACK AN OUT (issue #4912; the rules and the measurements are in
-- docs/work-specs/live-publishing/evidence/fix-4912.md). A production may write 50 command rows in
-- 5 s, and an Out counted toward the same 50 as the Takes before it: All out right after a folder of
-- 11 graphics or more was refused, sent again, and left graphics on air for up to 7 s.
--
--   control_send_seq  0166's body but for step 7: 50 rows in 5 s that are not Outs, as before, and
--                     100 that are, each kind judged against its own number.
--   control_cue_arm   0075's body but for the count in its step 5: its row is judged against the 50,
--                     and Outs are not in them.
--
-- Additive: two function bodies replaced, no table touched. Every page already open gets it at its
-- next press; the error, its code and its words are the same. Revert: restore the two bodies.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- 0166's body, step 7 as above.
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
  v_outs int;
  v_recent_outs int;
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

  -- 7. The burst cap (0207): 50 rows in 5 s, and 100 more that are Outs, each kind judged against its
  --    own number, so Takes never hold an Out back nor Outs a Take. An Out's rows are its `stop` and
  --    its `cue` of nothing; the row says so, never the sender. A kind this press does not hold
  --    cannot refuse it. Read over at most the last 151 COMMAND rows (the (show_id, id) index), so it
  --    costs the same on a production with a long log. A renderer's report (`live`) is not an
  --    operator's command: counted, a burst of reports (every renderer re-banking after a
  --    republish) refused the operator's Takes (review 3 client:F2).
  select count(*) filter (where x.value->'msg'->>'t' = 'stop'
                             or (x.value->'msg'->>'t' = 'cue' and x.value->'msg'->>'cue' is null))
    into v_outs from jsonb_array_elements(v_items) x;
  select count(*) filter (where not t.is_out), count(*) filter (where t.is_out) into v_recent, v_recent_outs
    from (select e.created_at,
                 e.msg->>'t' = 'stop' or (e.msg->>'t' = 'cue' and e.msg->>'cue' is null) as is_out
            from public.control_events e
           where e.show_id = v_show and e.msg->>'t' is distinct from 'live'
           order by e.id desc limit 151) t
   where t.created_at > now() - interval '5 seconds';
  if (v_n > v_outs and v_recent + v_n - v_outs > 50) or (v_outs > 0 and v_recent_outs + v_outs > 100) then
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

-- 0075's body, the count in step 5 as above.
create or replace function public.control_cue_arm(p_slug text, p_lane text, p_cue text, p_op text, p_by text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show     uuid;
  v_owner    uuid;
  v_head     public.control_heads%rowtype;
  v_take_seq bigint;
  v_take_at  timestamptz;
  v_take_msg jsonb;
  v_spec     jsonb;
  v_arm      public.control_cue_arms%rowtype;
  v_have     boolean;
  v_phase    text;
  v_now      timestamptz;
  v_left     bigint;
  v_due      timestamptz;
  v_report   jsonb;
  v_from     timestamptz;
  v_mark     text;
  v_reason   text;
  v_wait     bigint;
  v_recent   int;
  v_msg      jsonb;
  v_seq      bigint;
  v_refire   boolean := false;
  v_wire     jsonb;
begin
  if p_op is null or p_op not in ('arm', 'aired', 'hold', 'resume', 'cancel', 'fire') then
    raise exception 'not an arm operation' using errcode = '22023';
  end if;
  if coalesce(p_lane, '') = '' or coalesce(p_cue, '') = '' then
    raise exception 'not a control command';
  end if;
  -- 1. Who: control_send_seq's checks, word for word.
  select s.id, s.owner_id into v_show, v_owner from public.control_shows s where s.slug = p_slug;
  if v_show is null then raise exception 'unknown control page'; end if;
  if public.feature_denied_for(v_owner, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;

  -- 2. 0071's lock order: the production's row at KEY SHARE, then the head. Each wait 1 s at most
  --    (55P03, and the page asks again), then nothing held here waits long.
  perform set_config('lock_timeout', '1000', true);
  perform 1 from public.control_shows s where s.id = v_show for key share;
  if not found then raise exception 'unknown control page'; end if;
  insert into public.control_heads (show_id) values (v_show) on conflict (show_id) do nothing;
  select * into v_head from public.control_heads h where h.show_id = v_show for update;
  perform set_config('lock_timeout', '250ms', true);
  -- The clock AFTER the lock: a deadline is judged when the answer is decided, not when asked.
  v_now := clock_timestamp();

  -- 3. The lane's latest TAKE marker: its newest cue row that is not an arm row. Written by any
  --    writer, old or new, every such row is numbered, and the head lock held here means none can
  --    commit under us. The arm is the one that marker makes, or nothing.
  select e.seq, e.created_at, e.msg into v_take_seq, v_take_at, v_take_msg
    from public.control_events e
   where e.show_id = v_show and e.seq is not null and e.graphic = p_lane
     and e.msg->>'t' = 'cue' and not (e.msg ? 'arm')
   order by e.seq desc
   limit 1;
  select * into v_arm from public.control_cue_arms a where a.show_id = v_show and a.lane = p_lane;
  v_have := found;
  if v_have and v_arm.take_seq is distinct from v_take_seq then
    -- An arm from an older Take: the layer has had a new marker since (a re-take, a manual Take,
    -- an Out), and that marker decides.
    delete from public.control_cue_arms a where a.show_id = v_show and a.lane = p_lane;
    v_have := false;
  end if;
  v_spec := case when v_take_msg->>'cue' = p_cue and v_head.graphics->p_lane->>'cue' = p_cue
                 then public.control_cue_spec(v_take_msg->'auto') end;
  if v_spec is null then
    return jsonb_build_object('ok', false, 'reason', 'gone', 'arm', null, 'rev', v_head.seq,
      'at', round(extract(epoch from v_now) * 1000));
  end if;
  if not v_have then
    insert into public.control_cue_arms as a (show_id, lane, cue, take_seq, take_at, action, ms, next_cue, rev)
      values (v_show, p_lane, p_cue, v_take_seq, v_take_at, v_spec->>'then', (v_spec->>'ms')::int,
              v_spec->>'next', v_take_seq)
      returning * into v_arm;
  end if;

  v_phase := case when v_arm.ended is not null then 'gone'
                  when v_arm.missed_at is not null then 'missed'
                  when v_arm.held_ms is not null then 'held'
                  when v_arm.from_at is null then 'waiting'
                  else 'running' end;
  v_due := v_arm.from_at + v_arm.ms * interval '1 millisecond';

  -- 4. The operation. `v_mark` names the row to write; `v_reason` refuses with nothing written.
  if v_phase = 'gone' then
    -- The page that won a fire and never heard its answer asks again (`p_by`, minted per page):
    -- while the lane still holds the cue, so its end action has not gone out, it is told `ok`
    -- again and sends it, once. Every other caller, and any caller once the action has gone out
    -- (an Out replaces the marker), finds it gone.
    if p_op = 'fire' and v_arm.ended = 'fire' and p_by is not null and v_arm.fired_by = p_by then
      v_refire := true;
    else
      v_reason := 'gone';
    end if;
  elsif p_op = 'aired' then
    if v_phase = 'waiting' then
      v_report := v_head.live->p_lane;
      if jsonb_typeof(v_report) = 'object' and jsonb_typeof(v_report->'seq') = 'number'
         and (v_report->>'seq')::bigint >= v_arm.take_seq and jsonb_typeof(v_report->'at') = 'string' then
        v_from := greatest(v_arm.take_at, (v_report->>'at')::timestamptz);
      elsif v_now >= v_arm.take_at + interval '3 seconds' then
        v_from := v_arm.take_at;
      else
        v_reason := 'waiting';
        v_wait := ceil(extract(epoch from (v_arm.take_at + interval '3 seconds' - v_now)) * 1000);
      end if;
      if v_from is not null then
        update public.control_cue_arms a set from_at = v_from where a.show_id = v_show and a.lane = p_lane
          returning * into v_arm;
        v_mark := 'aired';
      end if;
    end if;
  elsif p_op = 'hold' then
    if v_phase = 'running' then
      v_left := floor(extract(epoch from (v_due - v_now)) * 1000);
      if v_now > v_due + interval '5 seconds' then
        -- Nothing fired it in time: missed, exactly as a late fire marks it.
        update public.control_cue_arms a set missed_at = v_now where a.show_id = v_show and a.lane = p_lane
          returning * into v_arm;
        v_mark := 'late';
        v_reason := 'late';
      elsif v_left <= 0 then
        v_reason := 'due';
      else
        update public.control_cue_arms a set held_ms = v_left, from_at = null
         where a.show_id = v_show and a.lane = p_lane returning * into v_arm;
        v_mark := 'hold';
      end if;
    elsif v_phase = 'waiting' then
      update public.control_cue_arms a set held_ms = a.ms where a.show_id = v_show and a.lane = p_lane
        returning * into v_arm;
      v_mark := 'hold';
    elsif v_phase = 'missed' then
      v_reason := 'missed';
    end if;
  elsif p_op = 'resume' then
    if v_phase = 'held' then
      update public.control_cue_arms a set ms = a.held_ms, held_ms = null, from_at = v_now
       where a.show_id = v_show and a.lane = p_lane returning * into v_arm;
      v_mark := 'resume';
    elsif v_phase = 'missed' then
      v_reason := 'missed';
    end if;
  elsif p_op = 'cancel' then
    update public.control_cue_arms a set ended = 'cancel' where a.show_id = v_show and a.lane = p_lane
      returning * into v_arm;
    v_mark := 'cancel';
  elsif p_op = 'fire' then
    if v_phase <> 'running' then
      v_reason := v_phase;
    elsif v_now < v_due then
      v_reason := 'early';
      v_wait := ceil(extract(epoch from (v_due - v_now)) * 1000);
    elsif v_now > v_due + interval '5 seconds' then
      -- MISSED: nothing fired it in time, so nothing ever will (the owner's 5 s rule, §2.5).
      update public.control_cue_arms a set missed_at = v_now where a.show_id = v_show and a.lane = p_lane
        returning * into v_arm;
      v_mark := 'late';
      v_reason := 'late';
    else
      update public.control_cue_arms a set ended = 'fire', fired_by = p_by where a.show_id = v_show and a.lane = p_lane
        returning * into v_arm;
      v_mark := 'fire';
    end if;
  end if;

  -- 5. The row every follower sees, numbered under the lock as control_send_seq numbers its own.
  --    The burst cap is that function's 50, so hold and resume pressed over and over cannot flood the
  --    log any more than presses can. An Out's rows are not in it (0207): counted, an All out beside
  --    many Takes could refuse a timed cue's fire until it was marked missed.
  if v_mark is not null then
    select count(*) filter (where not t.is_out) into v_recent
      from (select e.created_at,
                   e.msg->>'t' = 'stop' or (e.msg->>'t' = 'cue' and e.msg->>'cue' is null) as is_out
              from public.control_events e
             where e.show_id = v_show and e.msg->>'t' is distinct from 'live'
             order by e.id desc limit 151) t
     where t.created_at > now() - interval '5 seconds';
    if v_recent + 1 > 50 then
      raise exception 'too many commands — slow down' using errcode = 'check_violation';
    end if;
    v_seq := v_head.seq + 1;
    -- `then` on every arm row, so the log can word a fire or a Manual, whose arm has ended.
    v_msg := jsonb_build_object('t', 'cue', 'cue', p_cue, 'arm', v_mark, 'then', v_arm.action);
    v_wire := public.control_cue_arm_wire(v_arm);
    if v_wire is not null then
      v_msg := v_msg || jsonb_build_object('auto', v_wire);
    end if;
    update public.control_heads h
       set seq = v_seq, graphics = public.control_head_effect(h.graphics, p_lane, v_msg, 'arm', 0), updated_at = now()
     where h.show_id = v_show;
    insert into public.control_events (show_id, graphic, msg, seq, created_at)
      values (v_show, p_lane, v_msg, v_seq, clock_timestamp());
    update public.control_cue_arms a set rev = v_seq, updated_at = now() where a.show_id = v_show and a.lane = p_lane
      returning * into v_arm;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'ok', v_reason is null,
    'reason', v_reason,
    'ms', v_wait,
    'op', coalesce(v_mark, case when v_refire then 'fire' end),
    'rev', coalesce(v_seq, v_head.seq),
    'at', round(extract(epoch from v_now) * 1000)))
    -- `rev` is not part of the arm, so the one the row carries is the one answered.
    || jsonb_build_object('arm', coalesce(case when v_mark is not null then v_wire else public.control_cue_arm_wire(v_arm) end, 'null'::jsonb));
end $$;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- CALLS both as a signed-out page would, on throwaway productions. now() stands still in here, so no
-- row grows old and each count is exact.
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_slug  text;
  v_slug2 text;
  v_s     text := '00000000-0207-4000-8000-00000000000a';
  v_press int := 0;
  v_ans   jsonb;
  v_case  jsonb;
  v_said  text;
  v_out   jsonb := '[{"graphic":"X","msg":{"t":"stop"}},{"graphic":"X","msg":{"t":"cue","cue":null}}]';
  v_take  jsonb := '[{"graphic":"X","msg":{"t":"update","data":{}}},{"graphic":"X","msg":{"t":"play"}},{"graphic":"X","msg":{"t":"cue","cue":"c"}}]';
begin
  if not has_function_privilege('anon', 'public.control_send_seq(text,jsonb,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_send_seq(text,jsonb,jsonb)', 'execute')
     or not has_function_privilege('anon', 'public.control_cue_arm(text,text,text,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_cue_arm(text,text,text,text,text)', 'execute') then
    raise exception '0207 self-check failed: the grants moved';
  end if;
  select u.id into v_owner from auth.users u
   where not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
   order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0207 self-check skipped the live half: no account that may save on this instance';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, output)
      values (v_show, v_owner, '0207 self-check', '{"v":1,"graphics":[{"key":"G"}],"cues":[]}'::jsonb)
      returning slug into v_slug;
    insert into public.control_shows (id, owner_id, title, output)
      values (v_other, v_owner, '0207 self-check', '{"v":1,"graphics":[{"key":"G"}],"cues":[]}'::jsonb)
      returning slug into v_slug2;
    set local role anon;
    -- Each case: the production, a press sent `times` times on graphics of its own, and whether its
    -- last copy is taken. A refused one is answered 23514.
    for v_case in select value from jsonb_array_elements(jsonb_build_array(
        jsonb_build_object('at', v_slug, 'items', v_take, 'times', 16, 'ok', true),
        jsonb_build_object('at', v_slug, 'items', v_take, 'times', 1, 'ok', false),
        jsonb_build_object('at', v_slug, 'items', '[{"graphic":"X","msg":{"t":"next"}}]'::jsonb, 'times', 2, 'ok', true),
        -- Fifty that are not Outs. Nothing more of that kind, whatever it is dressed as.
        jsonb_build_object('at', v_slug, 'items', '[{"graphic":"X","msg":{"t":"update","data":{},"cue":null}}]'::jsonb, 'times', 1, 'ok', false),
        jsonb_build_object('at', v_slug, 'items', '[{"graphic":"X","msg":{"t":"cue","cue":"c"}}]'::jsonb, 'times', 1, 'ok', false),
        jsonb_build_object('at', v_slug, 'items', '[{"graphic":"X","msg":{"t":"event","event":"e"}}]'::jsonb, 'times', 1, 'ok', false),
        jsonb_build_object('at', v_slug, 'items', v_out || v_take, 'times', 1, 'ok', false),
        -- Fifty Outs, a hundred rows, go beside them, and not one more.
        jsonb_build_object('at', v_slug, 'items', v_out, 'times', 49, 'ok', true),
        jsonb_build_object('at', v_slug, 'items', '[{"graphic":"X","msg":{"t":"stop","sound":false}},{"graphic":"X","msg":{"t":"cue"}}]'::jsonb, 'times', 1, 'ok', true),
        jsonb_build_object('at', v_slug, 'items', '[{"graphic":"X","msg":{"t":"stop"}}]'::jsonb, 'times', 1, 'ok', false),
        -- The other way round: a full hundred of Outs holds back neither a Take nor a timed cue.
        jsonb_build_object('at', v_slug2, 'items', v_out, 'times', 50, 'ok', true),
        jsonb_build_object('at', v_slug2, 'items', v_out || v_take, 'times', 1, 'ok', false),
        jsonb_build_object('at', v_slug2, 'items', '[{"graphic":"T","msg":{"t":"play"}},{"graphic":"T","msg":{"t":"cue","cue":"c","auto":{"then":"out","ms":60000}}}]'::jsonb, 'times', 1, 'ok', true))) loop
      for v_i in 1..(v_case->>'times')::int loop
        v_press := v_press + 1;
        v_said := null;
        begin
          v_ans := public.control_send_seq(v_case->>'at',
            replace((v_case->'items')::text, '"X"', '"X' || v_press || '"')::jsonb,
            jsonb_build_object('id', v_s, 'press', v_press, 'base', '{}'::jsonb));
        exception when check_violation then
          v_said := sqlerrm;
        end;
        if (v_said is null and v_ans->>'ok' = 'true') is distinct from (v_case->>'ok')::boolean then
          raise exception '0207 self-check failed: copy % of % answered % %', v_i, v_case, v_said, v_ans;
        end if;
      end loop;
    end loop;
    v_ans := public.control_cue_arm(v_slug2, 'T', 'c', 'hold', null);
    if v_ans->>'op' is distinct from 'hold' then
      raise exception '0207 self-check failed: Outs held back a timed cue (%)', v_ans;
    end if;
    execute format('set local role %I', v_role);
    if (select count(*) from public.control_events e where e.show_id = v_show) <> 150
       or (select count(*) from public.control_events e where e.show_id = v_other) <> 103 then
      raise exception '0207 self-check failed: a refused press wrote something';
    end if;
    raise exception '0207 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm = 'hosted control is switched off for this page' then
      raise notice '0207 self-check skipped the live half: %', sqlerrm;
    elsif sqlerrm <> '0207 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
