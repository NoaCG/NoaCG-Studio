-- live-path: control_send_seq's body replaced with its signature and grants unchanged; its answers gain one key
--
-- AN ALL OUT IS APPLIED ONCE, SO A PAGE MAY SEND IT UNTIL IT LANDS (issue #2656; the rule and its
-- proof are in the pull request that adds this file, after docs/work-specs/live-publishing/
-- evidence/fix-2655.md R4 and R7a).
--
-- Since #2655 a page sends a Take, an Update or an Out again until it lands, because no copy of one
-- can write twice (R4). All out kept a 4 s window: step 6 never refuses an All out, so once the
-- head's `recent` list (64 keys) had forgotten one that landed, a late copy of it arriving after
-- another screen's Take of one of its graphics took that Take off air again. The sender's panic
-- mark (0071 `panic`: the press of its newest All out that landed, raised by every All out that
-- lands, never lowered, kept for the 16 newest senders) remembers it after `recent` forgot it.
-- Four changes:
--
--   step 3  An All out whose press IS its sender's panic mark has landed: it is answered as a
--           duplicate and writes nothing.
--   step 5  An All out numbered below the mark is refused as superseded, as every other press of
--           that page made before its All out already is: a later All out of the page stands over
--           it, and its graphics are that one's to clear.
--   step 4  An All out copy that says `held` (a page marks each copy sent after one that may have landed) is
--           refused across a republish like any other press: a head made again by an unpublish
--           and a publish remembers neither the mark nor `recent`. An unmarked copy, and every All
--           out of a page built before this file, is never refused there, as before.
--   answers Every answer carries `all_out_once: true`. A page sends an All out until it lands only
--           after it has seen that, so until this file is applied every page keeps the 4 s window.
--
-- Nothing else changes. Additive: one function body replaced with its signature and grants
-- unchanged, one key added to every answer (older pages read it as nothing), and an older page's
-- late All out copy below its own mark now refused as superseded where it was applied, which it
-- reads as a press a later one of its own replaced. Revert: restore 0125's control_send_seq (copy
-- it from 0125 section 4); a page then no longer hears `all_out_once` and keeps the 4 s window.

set lock_timeout = '2s';
set statement_timeout = '30s';

-- 0125's body; steps 3, 4 and 5 and the answers changed as above, every other line as 0125 has it.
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
    if coalesce(v_item->'msg'->>'t', '') not in ('update', 'play', 'stop', 'next', 'event', 'snap', 'cue')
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
grant execute on function public.control_send_seq(text, jsonb, jsonb) to anon, authenticated;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- CALLS each path on a throwaway production, as a signed-out page would (supabase/AGENTS.md).
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_epoch uuid;
  v_s     text := '00000000-0130-4000-8000-00000000000a';
  v_other text := '00000000-0130-4000-8000-00000000000b';
  v_stop  jsonb := '[{"graphic":"G","msg":{"t":"stop"}},{"graphic":"G","msg":{"t":"cue","cue":null}}]'::jsonb;
  v_play  jsonb := '[{"graphic":"G","msg":{"t":"play"}}]'::jsonb;
  v_ans   jsonb;
  v_n     bigint;
begin
  if not has_function_privilege('anon', 'public.control_send_seq(text,jsonb,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_send_seq(text,jsonb,jsonb)', 'execute') then
    raise exception '0130 self-check failed: a page cannot reach control_send_seq';
  end if;
  select u.id into v_owner from auth.users u where not public.feature_denied_for(u.id, 'control.hosted') limit 1;
  if v_owner is null then
    raise notice '0130 self-check skipped the live half: no account on this instance may use hosted control';
    return;
  end if;
  insert into public.control_shows (id, owner_id, title, output)
    values (v_show, v_owner, '0130 self-check', '{"v":1,"graphics":[{"key":"G"}],"cues":[]}'::jsonb)
    returning slug into v_slug;
  set local role anon;

  -- Page S takes G (its first press makes the head), then its All out lands, sent until it lands.
  v_ans := public.control_send_seq(v_slug, v_play, jsonb_build_object('id', v_s, 'press', 1, 'base', '{}'::jsonb));
  if v_ans->>'ok' is distinct from 'true' or v_ans->'all_out_once' is distinct from 'true'::jsonb then
    raise exception '0130 self-check failed: a Take was refused or its answer does not say all_out_once (%)', v_ans;
  end if;
  v_epoch := (v_ans->>'epoch')::uuid;
  v_ans := public.control_send_seq(v_slug, v_stop,
    jsonb_build_object('id', v_s, 'press', 3, 'epoch', v_epoch, 'base', '{"G":1}'::jsonb, 'all_out', true, 'held', true));
  if v_ans->>'ok' is distinct from 'true' or v_ans->>'duplicate' = 'true' then
    raise exception '0130 self-check failed: the All out did not land (%)', v_ans;
  end if;
  -- Another screen, having seen it, takes G again.
  v_ans := public.control_send_seq(v_slug, v_play,
    jsonb_build_object('id', v_other, 'press', 1, 'epoch', v_epoch,
      'base', jsonb_build_object('G', (v_ans->'head'->'graphics'->'G'->>'rev')::int)));
  if v_ans->>'ok' is distinct from 'true' then
    raise exception '0130 self-check failed: the other screen''s Take was refused (%)', v_ans;
  end if;

  -- (a) `recent` forgets the All out (64 later presses would; here the migration role empties it).
  --     A late copy of it is a duplicate: nothing written, and G stays on as the other screen left it.
  execute format('set local role %I', v_role);
  update public.control_heads h set recent = '[]'::jsonb where h.show_id = v_show;
  v_n := (select count(*) from public.control_events e where e.show_id = v_show);
  set local role anon;
  v_ans := public.control_send_seq(v_slug, v_stop,
    jsonb_build_object('id', v_s, 'press', 3, 'epoch', v_epoch, 'base', '{"G":1}'::jsonb, 'all_out', true, 'held', true));
  execute format('set local role %I', v_role);
  if v_ans->>'duplicate' is distinct from 'true'
     or (select count(*) from public.control_events e where e.show_id = v_show) <> v_n
     or (select h.graphics->'G'->>'on' from public.control_heads h where h.show_id = v_show) is distinct from 'true' then
    raise exception '0130 self-check failed: a late copy of a landed All out took the other screen''s Take off (%)', v_ans;
  end if;

  -- (b) An All out of S pressed before the one that landed (press 3) arrives only now: refused as
  --     superseded, nothing written.
  set local role anon;
  v_ans := public.control_send_seq(v_slug, v_stop,
    jsonb_build_object('id', v_s, 'press', 2, 'epoch', v_epoch, 'base', '{}'::jsonb, 'all_out', true, 'held', true));
  execute format('set local role %I', v_role);
  if v_ans->>'refused' is distinct from 'superseded' or (select count(*) from public.control_events e where e.show_id = v_show) <> v_n then
    raise exception '0130 self-check failed: an earlier All out applied after a later one (%)', v_ans;
  end if;

  -- (c) Against another head (the production published again): a later copy of an All out sent
  --     until it lands is refused and writes nothing; an unmarked copy, or an All out of a page built
  --     before 0130, is never refused.
  set local role anon;
  v_ans := public.control_send_seq(v_slug, v_stop,
    jsonb_build_object('id', v_s, 'press', 4, 'epoch', gen_random_uuid(), 'base', '{}'::jsonb, 'all_out', true, 'held', true));
  execute format('set local role %I', v_role);
  if v_ans->>'refused' is distinct from 'stale' or v_ans->>'why' is distinct from 'epoch'
     or (select count(*) from public.control_events e where e.show_id = v_show) <> v_n then
    raise exception '0130 self-check failed: a held All out against another head was not refused (%)', v_ans;
  end if;
  set local role anon;
  v_ans := public.control_send_seq(v_slug, v_stop,
    jsonb_build_object('id', v_s, 'press', 5, 'epoch', gen_random_uuid(), 'base', '{}'::jsonb, 'all_out', true));
  execute format('set local role %I', v_role);
  if v_ans->>'ok' is distinct from 'true' or v_ans->>'duplicate' = 'true'
     or (select h.graphics->'G'->>'on' from public.control_heads h where h.show_id = v_show) is distinct from 'false' then
    raise exception '0130 self-check failed: an older page''s All out was refused (%)', v_ans;
  end if;
  delete from public.control_shows where id = v_show;
exception when others then
  execute format('set local role %I', v_role);
  raise;
end $$;
