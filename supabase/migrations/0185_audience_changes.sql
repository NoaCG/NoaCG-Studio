-- live-path change: audience_operator_settle's body replaced (signature and grants unchanged); also adds audience_changes and replaces audience_nickname's body
--
-- THE INBOX READS WHAT CHANGED (issue #4150).
--
-- WHY. The production page reads the whole message inbox every 4 seconds while the Audience view is
-- open. A message is about 330 bytes, and since 0179 a room may send 100 in 10 seconds, so 10,000
-- messages are about 3 MB a read.
--
--   * audience_changes: the messages of audience_list, but only those that arrived or changed since
--     the last answer, with how many there are in all. A page that adds them to what it holds and
--     gets another number than `total` missed a delete, and reads everything again. With no time it
--     answers the whole inbox, in one value rather than a set of rows, so `max_rows` cuts nothing.
--   * audience_operator_settle: 0098's, and marking or unmarking a used message now stamps
--     moderated_at, as audience_update does. Without it that change would have no time to be found by.
--   * audience_nickname: 0159's, and it passes the two burst caps' words on, as audience_submit does
--     (0179). The phone page already has the words.
--
-- A show on air: nothing here writes to control_events, so nothing reaches air, and an open page keeps
-- calling audience_list, which is unchanged. Functions only: nothing here locks a table a client uses.
-- Revert: drop audience_changes, re-create 0098's audience_operator_settle and 0159's audience_nickname.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ══ 1. The operator's read of what changed ═════════════════════════════════════════════════
-- { at, total, rows }. `p_since` is the `at` of the answer the page already has. A write shows the
-- time its transaction began and is seen when it ends, so the read goes back 10 seconds more than
-- asked: longer than a client's statement may run (8 seconds). A row answered twice is the same row.
create or replace function public.audience_changes(p_slug text, p_since timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' stable as $$
declare
  v_show uuid;
begin
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;
  -- audience_list's columns (0114): device_token is deliberately NOT selected (0035), and the words
  -- of Word rounds are not messages (W9).
  return (
    select jsonb_build_object(
      'at', now(),
      'total', count(*),
      'rows', coalesce(jsonb_agg(jsonb_build_object(
          'id', m.id, 'created_at', m.created_at, 'author', m.author, 'body', m.body,
          'broadcast_author', m.broadcast_author, 'broadcast_body', m.broadcast_body, 'anonymize', m.anonymize,
          'status', m.status, 'shortlisted', m.shortlisted, 'used_at', m.used_at, 'skipped_at', m.skipped_at,
          'external_id', m.external_id, 'source', m.source, 'reference', m.reference,
          'withdrawn_at', m.withdrawn_at, 'round_id', m.round_id))
        filter (where p_since is null or greatest(m.created_at, m.moderated_at) >= p_since - interval '10 seconds'),
        '[]'::jsonb))
    from (
      select x.* from public.audience_submissions x
      where x.show_id = v_show
        and not exists (select 1 from public.audience_rounds r where r.id = x.round_id and r.kind = 'word')
      order by x.created_at
    ) m
  );
end $$;
revoke all on function public.audience_changes(text, timestamptz) from public;
grant execute on function public.audience_changes(text, timestamptz) to anon, authenticated;

-- ══ 2. One Sheet source's rows as they stand now ═══════════════════════════════════════════
create or replace function public.audience_operator_settle(p_slug text, p_prefix text, p_present text[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_show    uuid;
  v_present text[] := coalesce(p_present, '{}');
  v_count   integer;
  v_changed integer := 0;
begin
  if p_prefix is null or p_prefix !~ '^sheet:[A-Za-z0-9_-]{1,80}:$' then
    raise exception 'not an imported source' using errcode = '22023';
  end if;
  if cardinality(v_present) > 2000 then
    raise exception 'at most 2000 rows at a time' using errcode = '22023';
  end if;
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;

  -- A plain prefix compare: `_` in a source id is a LIKE wildcard.
  delete from public.audience_submissions x
   where x.show_id = v_show and left(x.external_id, length(p_prefix)) = p_prefix
     and x.used_at is null and not (x.external_id = any(v_present));
  get diagnostics v_count = row_count;
  v_changed := v_changed + v_count;

  update public.audience_submissions x set withdrawn_at = now(), moderated_at = now()
   where x.show_id = v_show and left(x.external_id, length(p_prefix)) = p_prefix
     and x.used_at is not null and x.withdrawn_at is null and not (x.external_id = any(v_present));
  get diagnostics v_count = row_count;
  v_changed := v_changed + v_count;

  update public.audience_submissions x set withdrawn_at = null, moderated_at = now()
   where x.show_id = v_show and left(x.external_id, length(p_prefix)) = p_prefix
     and x.withdrawn_at is not null and x.external_id = any(v_present);
  get diagnostics v_count = row_count;
  return v_changed + v_count;
end $$;

-- ══ 3. The phone's nickname ════════════════════════════════════════════════════════════════
create or replace function public.audience_nickname(p_join_slug text, p_device text, p_nickname text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_owner uuid;
  v_state jsonb;
  v_name  text := btrim(coalesce(p_nickname, ''));
  v_msg   text;
begin
  select s.id, s.owner_id, s.audience_state into v_show, v_owner, v_state
    from public.control_shows s where s.join_slug = p_join_slug and p_join_slug is not null;
  if v_show is null or public.feature_denied_for(v_owner, 'audience')
     or coalesce((v_state->>'nicknames')::boolean, false) is not true then
    raise exception 'that nickname could not be sent' using errcode = 'check_violation';
  end if;
  if v_name = '' or char_length(v_name) > 24 or v_name ~ '[[:cntrl:]]' then
    raise exception 'a nickname is 1 to 24 characters' using errcode = 'check_violation';
  end if;
  -- Two sends from one phone take turns, so the second always sees the first.
  perform pg_advisory_xact_lock(hashtextextended('audience-nickname:' || v_show::text || ':' || coalesce(p_device, ''), 0));
  -- The same name again is not a new row (and does not send an approved name back to waiting).
  if (select x.body from public.audience_submissions x
       where x.show_id = v_show and x.device_token = p_device and x.source = 'Nickname' and x.round_id is null
       order by x.created_at desc, x.id desc limit 1) = v_name then
    return;
  end if;
  perform set_config('noacg.audience_nickname', 'on', true);
  begin
    -- The clock when it is sent, not the transaction's start: the newest nickname decides, and two
    -- sends in one transaction (the self-check's) must still have a newest one.
    insert into public.audience_submissions (show_id, author, body, device_token, round_id, created_at)
      values (v_show, '', v_name, p_device, null, clock_timestamp());
  exception when others then
    perform set_config('noacg.audience_nickname', 'off', true);
    -- The burst caps say so, as a message's do (0179): sending again shortly works.
    get stacked diagnostics v_msg = message_text;
    if v_msg in ('too many messages at once', 'too many messages from this phone') then
      raise exception '%', v_msg using errcode = 'check_violation';
    end if;
    raise exception 'that nickname could not be sent' using errcode = 'check_violation';
  end;
  perform set_config('noacg.audience_nickname', 'off', true);
end $$;

-- ══ Self-check: the calls themselves ═══════════════════════════════════════════════════════
-- On a throwaway production, in a sub-block that always ends by raising so nothing it writes stays.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_join  text;
  v_id    uuid;
  v_all   jsonb;
  v_none  jsonb;
  v_said  text;
begin
  select u.id into v_owner from auth.users u order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0185 self-check skipped: no account here';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, 'Inbox changes self-check');
    select s.slug, s.join_slug into v_slug, v_join from public.control_shows s where s.id = v_show;
    perform public.audience_operator_add(v_slug,
      '[{"body":"One","external_id":"sheet:s1:a#0"},{"body":"Two","external_id":"sheet:s1:b#0"},{"body":"Three"}]');

    -- The whole inbox holds what audience_list answers, and a later time none of it but the count.
    v_all := public.audience_changes(v_slug);
    if (v_all->>'total')::int <> 3 or jsonb_array_length(v_all->'rows') <> 3
       or not v_all->'rows' @> (select jsonb_agg(to_jsonb(l)) from public.audience_list(v_slug) l) then
      raise exception '0185 self-check failed: the whole inbox: %', v_all;
    end if;
    v_none := public.audience_changes(v_slug, now() + interval '1 minute');
    if (v_none->>'total')::int <> 3 or v_none->'rows' <> '[]'::jsonb then
      raise exception '0185 self-check failed: nothing changed: %', v_none;
    end if;
    if jsonb_array_length(public.audience_changes(v_slug, now())->'rows') <> 3 then
      raise exception '0185 self-check failed: what just arrived is missing';
    end if;

    -- A used message whose row left its Sheet is marked, and has a time it changed at.
    select l.id into v_id from public.audience_list(v_slug) l where l.external_id = 'sheet:s1:a#0';
    perform public.audience_update(v_slug, v_id, jsonb_build_object('used_at', now()));
    update public.audience_submissions x set moderated_at = null where x.id = v_id and x.show_id = v_show;
    perform public.audience_operator_settle(v_slug, 'sheet:s1:', array[]::text[]);
    if not exists (select 1 from public.audience_submissions x
                    where x.id = v_id and x.withdrawn_at is not null and x.moderated_at is not null) then
      raise exception '0185 self-check failed: a marked message has no time';
    end if;
    if (public.audience_changes(v_slug)->>'total')::int <> 2 then
      raise exception '0185 self-check failed: a removed message is still counted';
    end if;

    -- A phone's fourth nickname in 30 seconds is refused in the cap's own words.
    perform public.audience_set_join(v_slug, '{"nicknames":true}');
    for i in 1..3 loop
      perform public.audience_nickname(v_join, 'phone-ana-0185', 'Ana ' || i);
    end loop;
    begin
      perform public.audience_nickname(v_join, 'phone-ana-0185', 'Ana 4');
      v_said := 'taken';
    exception when check_violation then
      v_said := sqlerrm;
    end;
    if v_said <> 'too many messages from this phone' then
      raise exception '0185 self-check failed: a fourth nickname from one phone: %', v_said;
    end if;
    raise exception '0185 self-check passed';
  exception when others then
    if sqlerrm = 'audience participation is switched off for this page' then
      raise notice '0185 self-check skipped: the first account here may not use the audience feature';
    elsif sqlerrm <> '0185 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- Back to ordinary session timeouts (#3688): the CLI's ledger insert runs under these.
set lock_timeout = '2s';
set statement_timeout = '1s';
