-- live-path change: audience_submit's body replaced (signature and grants unchanged), and audience_guard's body
--
-- A ROOM MAY SEND ABOUT 100 MESSAGES IN 10 SECONDS (issue #4094).
--
-- WHY. In a rehearsal 40 phones sent a question at the same moment, as a room does when a host asks
-- for questions. The production's cap of 20 in 10 seconds (0035) refused 17 to 18 of them, and the
-- phones could not say that sending again helps, because audience_submit gave every refusal the same
-- words.
--
--   * audience_guard: 0159's, with the production's cap at 100 messages in 10 seconds instead of 20.
--     The refusals now differ: 'too many messages at once' for the caps a whole room shares (the
--     production's, and the 300 of a Word round or of nicknames), 'too many messages from this
--     phone' for a phone's own cap, which stays 3 in 30 seconds. The caps on words, nicknames, votes
--     and upvotes are unchanged.
--   * audience_submit: 0114's, and it passes those two refusals on, as audience_vote does with its
--     own (0127). Every other failure keeps the generic words.
--
-- A show on air: nothing here writes to control_events, so nothing reaches air. A phone page from
-- before this change shows its generic words for either refusal. Functions only: nothing here locks
-- a table a client uses. Revert: re-create 0159's audience_guard and 0114's audience_submit.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ══ 1. The submission guard ════════════════════════════════════════════════════════════════
create or replace function public.audience_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recent_show   int;
  recent_device int;
  recent_round  int;
  bad           text;
  operator_row  boolean := coalesce(current_setting('noacg.audience_operator', true), '') = 'on';
  nickname_row  boolean := coalesce(current_setting('noacg.audience_nickname', true), '') = 'on';
  word_row      boolean := new.round_id is not null and exists (
    select 1 from public.audience_rounds r where r.id = new.round_id and r.kind = 'word');
begin
  if new.device_token !~ '^[A-Za-z0-9_-]{8,128}$' then
    raise exception 'invalid device' using errcode = 'check_violation';
  end if;
  new.author := btrim(left(coalesce(new.author, ''), 40));
  new.body   := btrim(left(coalesce(new.body, ''), 500));
  if new.body = '' then
    raise exception 'nothing to send' using errcode = 'check_violation';
  end if;
  new.external_id := nullif(btrim(left(coalesce(new.external_id, ''), 200)), '');
  new.source      := nullif(btrim(left(coalesce(new.source, ''), 60)), '');
  new.reference   := nullif(btrim(left(coalesce(new.reference, ''), 200)), '');
  -- Only audience_nickname makes a nickname: any other writer's 'Nickname' label goes.
  if nickname_row and not operator_row then
    new.source   := 'Nickname';
    new.author   := '';
    new.round_id := null;
  elsif lower(coalesce(new.source, '')) = 'nickname' then
    new.source := null;
  end if;

  if not operator_row then
    if new.device_token like 'operator\_%' then
      raise exception 'invalid device' using errcode = 'check_violation';
    end if;
    if word_row or nickname_row then
      -- Words count against their round, nicknames against the production's nicknames: neither
      -- against the message throttle, so a room that answers at once is not refused.
      -- Two plain counts, so each keeps its index (0114's round_id count for words).
      if nickname_row then
        select count(*) into recent_round from public.audience_submissions x
          where x.show_id = new.show_id and x.source = 'Nickname' and x.round_id is null
            and x.created_at > now() - interval '10 seconds';
      else
        select count(*) into recent_round from public.audience_submissions x
          where x.round_id = new.round_id and x.created_at > now() - interval '10 seconds';
      end if;
      if recent_round >= 300 then
        raise exception 'too many messages at once' using errcode = 'check_violation';
      end if;
    else
      select count(*) into recent_show from public.audience_submissions x
        where x.show_id = new.show_id and x.created_at > now() - interval '10 seconds'
          and x.device_token not like 'operator\_%'
          and coalesce(x.source, '') <> 'Nickname'
          and not exists (select 1 from public.audience_rounds r where r.id = x.round_id and r.kind = 'word');
      if recent_show >= 100 then
        raise exception 'too many messages at once' using errcode = 'check_violation';
      end if;
    end if;
    select count(*) into recent_device from public.audience_submissions x
      where x.show_id = new.show_id and x.device_token = new.device_token
        and x.created_at > now() - interval '30 seconds';
    if recent_device >= 3 then
      raise exception 'too many messages from this phone' using errcode = 'check_violation';
    end if;
  end if;

  for bad in select b.word from public.chat_blocklist b loop
    new.body := regexp_replace(new.body, bad, repeat('*', char_length(bad)), 'gi');
  end loop;

  new.broadcast_author := new.author;
  new.broadcast_body   := new.body;
  new.status           := 'new';
  new.shortlisted      := false;
  new.used_at          := null;
  new.skipped_at       := null;
  new.moderated_at     := null;
  return new;
end $$;
revoke execute on function public.audience_guard() from public, anon, authenticated;

-- ══ 2. The phone's send ════════════════════════════════════════════════════════════════════
create or replace function public.audience_submit(
  p_join_slug text, p_device text, p_author text, p_body text, p_round uuid, p_revision int
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_owner uuid;
  v_round uuid;
  v_kind  text;
  v_body  text := p_body;
  v_msg   text;
begin
  select s.id, s.owner_id into v_show, v_owner
    from public.control_shows s where s.join_slug = p_join_slug and p_join_slug is not null;
  if v_show is null or public.feature_denied_for(v_owner, 'audience') then
    raise exception 'that message could not be sent' using errcode = 'check_violation';
  end if;
  -- FOR SHARE (0111, R6): a Go live or Stop closing this round waits for this send, or this send
  -- waits for it and then finds the round closed.
  select r.id, r.kind into v_round, v_kind from public.audience_rounds r
    where r.id = p_round and r.show_id = v_show and r.kind in ('open', 'word')
      and r.closed_at is null and r.revision = p_revision
    for share;
  if v_round is null then
    raise exception 'that question has closed' using errcode = 'check_violation';
  end if;
  if v_kind = 'word' then
    -- W2: one word, no space and no line divider inside, at most 25 characters. The spaces are the
    -- ones the phone refuses (JavaScript's \s, model/wordCloud.ts), listed by code point because
    -- what [:space:] covers depends on the database's locale.
    v_body := btrim(coalesce(p_body, ''));
    if v_body = '' or char_length(v_body) > 25
       or v_body ~ ('[[:space:]|[:cntrl:]' || chr(160) || chr(5760) || chr(8192) || '-' || chr(8202)
                    || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || ']') then
      raise exception 'that message could not be sent' using errcode = 'check_violation';
    end if;
    -- W3: one word per phone per question. The lock makes two sends from one phone take turns,
    -- so the second always sees the first.
    perform pg_advisory_xact_lock(hashtextextended('audience-word:' || v_round::text || ':' || coalesce(p_device, ''), 0));
    if exists (select 1 from public.audience_submissions x
                where x.round_id = v_round and x.device_token = p_device) then
      raise exception 'you have already sent your word' using errcode = 'check_violation';
    end if;
  end if;
  begin
    insert into public.audience_submissions (show_id, author, body, device_token, round_id)
      values (v_show, case when v_kind = 'word' then '' else p_author end, v_body, p_device, v_round);
  exception when others then
    -- The burst caps say so (as a vote's does, 0127): sending again shortly works.
    get stacked diagnostics v_msg = message_text;
    if v_msg in ('too many messages at once', 'too many messages from this phone') then
      raise exception '%', v_msg using errcode = 'check_violation';
    end if;
    raise exception 'that message could not be sent' using errcode = 'check_violation';
  end;
end $$;

-- ══ Self-check: the caps, sent through the phone's own call ═════════════════════════════════
-- On a throwaway production, in a sub-block that always ends by raising so nothing it writes stays.
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_join  text;
  v_open  jsonb;
  v_said  text;
begin
  select u.id into v_owner from auth.users u order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0179 self-check skipped: no account here';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, 'Message caps self-check');
    select s.slug, s.join_slug into v_slug, v_join from public.control_shows s where s.id = v_show;
    v_open := public.audience_go_live(v_slug, '{"id":"q-0179","type":"open","text":"Ask the guest"}');

    -- One phone sends three; its fourth is refused in its own words.
    for i in 1..3 loop
      perform public.audience_submit(v_join, 'phone-ana-0179', '', 'Message ' || i, (v_open->>'id')::uuid, (v_open->>'revision')::int);
    end loop;
    begin
      perform public.audience_submit(v_join, 'phone-ana-0179', '', 'Message 4', (v_open->>'id')::uuid, (v_open->>'revision')::int);
      v_said := 'taken';
    exception when check_violation then
      v_said := sqlerrm;
    end;
    if v_said <> 'too many messages from this phone' then
      raise exception '0179 self-check failed: a fourth message from one phone: %', v_said;
    end if;

    -- 97 more phones fill the 100, and the next phone is told the room is busy.
    for i in 1..97 loop
      perform public.audience_submit(v_join, 'phone-0179-' || i, '', 'From the room', (v_open->>'id')::uuid, (v_open->>'revision')::int);
    end loop;
    begin
      perform public.audience_submit(v_join, 'phone-late-0179', '', 'One too many', (v_open->>'id')::uuid, (v_open->>'revision')::int);
      v_said := 'taken';
    exception when check_violation then
      v_said := sqlerrm;
    end;
    if v_said <> 'too many messages at once' then
      raise exception '0179 self-check failed: message 101 in 10 seconds: %', v_said;
    end if;

    -- Any other refusal still gives nothing away.
    begin
      perform public.audience_submit(v_join, 'phone-empty-0179', '', '  ', (v_open->>'id')::uuid, (v_open->>'revision')::int);
      v_said := 'taken';
    exception when check_violation then
      v_said := sqlerrm;
    end;
    if v_said <> 'that message could not be sent' then
      raise exception '0179 self-check failed: an empty message: %', v_said;
    end if;
    raise exception '0179 self-check passed';
  exception when others then
    if sqlerrm = 'audience participation is switched off for this page' then
      raise notice '0179 self-check skipped: the first account here may not use the audience feature';
    elsif sqlerrm <> '0179 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- Back to ordinary session timeouts (#3688): the CLI's ledger insert runs under these.
set lock_timeout = '2s';
set statement_timeout = '1s';
