-- live-path change: panel_hello answers without its feedback topic
-- Seeded failure: the released Companion module reads feedback_topic from hello.
set local lock_timeout = '100ms';
CREATE OR REPLACE FUNCTION public.panel_hello(p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_key public.panel_keys;
  v_room public.panel_rooms;
  v_title text;
  v_owner uuid;
  v_wants int;
  v_live boolean;
begin
  v_key := public.panel_key_row(p_key);
  if v_key.id is null then return jsonb_build_object('ok', false, 'refused', 'unknown-key'); end if;
  if v_key.revoked_at is not null then return jsonb_build_object('ok', false, 'refused', 'revoked'); end if;
  select s.title, s.owner_id into v_title, v_owner from public.control_shows s where s.id = v_key.show_id;
  -- Hosted control switched off for the account: as panel_press, no page can answer.
  if public.feature_denied_for(v_owner, 'control.hosted') then
    return jsonb_build_object('ok', false, 'refused', 'no-page');
  end if;
  insert into public.panel_rooms (show_id) values (v_key.show_id) on conflict (show_id) do nothing;
  select * into v_room from public.panel_rooms r where r.show_id = v_key.show_id;
  v_live := public.panel_room_live(v_room);
  -- The last use, and the want cap: at most five wants per key in ten seconds, so a module calling
  -- hello in a loop cannot make the page republish without end. A connect takes two.
  update public.panel_keys k set
      last_used_at = now(),
      hello_count = case when k.hello_start > now() - interval '10 seconds' then k.hello_count + 1 else 1 end,
      hello_start = case when k.hello_start > now() - interval '10 seconds' then k.hello_start else now() end
    where k.id = v_key.id
    returning k.hello_count into v_wants;
  -- The answering page republishes its state and rows for a panel that just (re)connected.
  if v_live and v_wants <= 5 then
    perform realtime.send(jsonb_build_object('v', 1, 'panel', jsonb_build_object('id', v_key.id, 'label', v_key.label)),
      'want', 'pnp-' || v_room.press_token, true);
  end if;
  return jsonb_build_object('ok', true, 'key_id', v_key.id, 'label', v_key.label, 'title', v_title,
    'answering', v_live);
end $function$

;
