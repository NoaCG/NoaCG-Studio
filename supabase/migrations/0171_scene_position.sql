-- live-path add: a new function control_output_scene(text, jsonb), which no page calls yet; no table, column, policy, trigger or existing function changes
--
-- WHERE OBS HAS A SCENE LINK, HEARD WITHIN A MOMENT HOWEVER QUICKLY IT CUTS.
--
-- WHAT WAS WRONG. A scene link says where OBS has it (Program, Preview, hidden) in its Presence
-- entry, and Realtime allows a client 5 Presence calls in 30 s, of which a page uses 3
-- (src/control/presenceGate.ts). Nine cuts in 15 s on a real OBS left wrong or double Program
-- marks for up to 15 s. The same three calls carry the link's word that it ran a command, so a
-- Take after quick cuts could read "did not confirm" although it was on air.
--
-- WHAT THIS ADDS. A link hands its position to this function, and the database broadcasts it as
-- `scene` on the production's private topic `live-<show id>` (0068), which every page showing the
-- marks has already joined. The Presence entry still carries the same position in its ordinary
-- turn, so a page that joins later, or misses a frame, reads it there.
--
-- WHO MAY. A holder of the output slug, as for control_output_checkin (0140). No policy changes:
-- the database stays the only broadcaster on any topic. What a holder can do with it, say where OBS
-- has a link, they can already do with a Presence entry. Each value is checked against a fixed
-- shape, nothing is stored in a table of ours, and nothing here reaches the log or the picture.
--
-- OLD PAGES do not listen for `scene`. While an old operator page is open, a link also goes on
-- saying each change through Presence at once, as before. A new link on a
-- server without this function reports through Presence alone, as before.
--
-- Revert: drop the function; links go back to Presence by themselves.
--
-- LOCKS. `create function`, `grant` and `revoke` only. A call reads one control_shows row without a
-- lock and waits at most 250 ms to broadcast.
set lock_timeout = '100ms';
set statement_timeout = '5s';

create or replace function public.control_output_scene(p_output_slug text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
  v_r    jsonb := case when jsonb_typeof(p_report) = 'object' then p_report else '{}'::jsonb end;
  v_msg  jsonb;
begin
  if coalesce(v_r->>'id', '') !~ '^[a-z0-9]{8,32}$'
     or coalesce(v_r->>'scene', '') !~ '^.{1,80}$'
     or coalesce(v_r->>'obs', '') not in ('program', 'preview', 'hidden')
     or coalesce(v_r->>'l', '') !~ '^[A-Za-z0-9_-]{1,16}$'
     or jsonb_typeof(v_r->'n') is distinct from 'number'
     or v_r->>'n' !~ '^[0-9]{1,9}$' then
    return null;
  end if;
  select s.id into v_show from public.control_shows s
   where s.output_slug = p_output_slug and p_output_slug is not null;
  if v_show is null then return null; end if;
  v_msg := jsonb_build_object('id', v_r->>'id', 'scene', v_r->>'scene', 'obs', v_r->>'obs',
                              'l', v_r->>'l', 'n', (v_r->>'n')::bigint);
  perform set_config('lock_timeout', '250ms', true);
  begin
    perform realtime.send(v_msg, 'scene', 'live-' || v_show::text, true);
    -- realtime.send turns its own failure into a warning, so the row is what says it was sent.
    -- Bounded to this minute, the partition key.
    if exists (select 1 from realtime.messages m
                where m.inserted_at >= now() - interval '1 minute'
                  and m.topic = 'live-' || v_show::text and m.event = 'scene' and m.payload @> v_msg) then
      return jsonb_build_object('ok', true);
    end if;
  exception when others then
    null;
  end;
  return null; -- the link then says it through Presence at once
end $$;
revoke all on function public.control_output_scene(text, jsonb) from public, anon, authenticated;
grant execute on function public.control_output_scene(text, jsonb) to anon, authenticated;

-- ── Prove it, or refuse to apply ─────────────────────────────────────────────────────────────
-- Privileges, then CALLED (supabase/AGENTS.md) on a throwaway production in a block that is always
-- rolled back.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text := 'selfcheck-0171-' || replace(gen_random_uuid()::text, '-', '');
  v_good  jsonb := '{"id":"abcdefgh1234","scene":"fold1","obs":"program","l":"aB3","n":7}';
  v_bad   jsonb;
  v_msg   jsonb;
  v_sent  jsonb;
begin
  if not has_function_privilege('anon', 'public.control_output_scene(text,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_output_scene(text,jsonb)', 'execute') then
    raise exception '0171 self-check failed: a scene link cannot report';
  end if;
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0171 self-check skipped the calls: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, slug, output_slug)
    values (v_show, v_owner, '0171 self-check', v_slug, v_slug || '-out');
    if public.control_output_scene(v_slug || '-gone', v_good) is not null
       or public.control_output_scene(v_slug, v_good) is not null
       or public.control_output_scene(null, v_good) is not null then
      raise exception '0171 self-check failed: something other than an output slug was answered';
    end if;
    foreach v_bad in array array[null, '[]'::jsonb, v_good - 'id', v_good - 'scene', v_good - 'l', v_good - 'n',
                                 v_good || '{"obs":"sideways"}', v_good || '{"n":"1"}', v_good || '{"n":1.5}', v_good || '{"id":"<b>"}'] loop
      if public.control_output_scene(v_slug || '-out', v_bad) is not null then
        raise exception '0171 self-check failed: a malformed report was sent (%)', v_bad;
      end if;
    end loop;
    v_sent := public.control_output_scene(v_slug || '-out', v_good || '{"more":"x"}');
    -- Asserted where Realtime can write at all: a stack whose realtime.messages has no partition for
    -- today cannot (0109).
    perform realtime.send('{"probe":1}'::jsonb, 'probe', 'live-' || v_show::text, true);
    if not exists (select 1 from realtime.messages m where m.inserted_at >= now() - interval '1 minute'
                    and m.topic = 'live-' || v_show::text and m.event = 'probe') then
      if v_sent is not null then raise exception '0171 self-check failed: a report nothing carried was answered ok'; end if;
      raise notice '0171 self-check: realtime.messages took no row on this instance; the broadcast is not asserted';
      raise exception '0171 self-check passed';
    end if;
    if v_sent is distinct from '{"ok":true}'::jsonb then
      raise exception '0171 self-check failed: a good report was refused';
    end if;
    select m.payload into v_msg from realtime.messages m
     where m.inserted_at >= now() - interval '1 minute' and m.topic = 'live-' || v_show::text and m.event = 'scene';
    if v_msg is null or not v_msg @> v_good or v_msg ? 'more' then
      raise exception '0171 self-check failed: the frame carries %', v_msg;
    end if;
    raise exception '0171 self-check passed';
  exception when others then
    if sqlerrm <> '0171 self-check passed' then raise; end if;
  end;
end $$;
