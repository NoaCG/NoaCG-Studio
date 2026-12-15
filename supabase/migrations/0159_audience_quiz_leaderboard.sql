-- live-path change: audience_join_by_slug and audience_set_join bodies replaced (signatures and grants unchanged), audience_guard's body replaced, two new functions
--
-- QUIZ LEADERBOARD: NICKNAMES AND POINTS (docs/work-specs/audience-question-types/spec.md AC-8,
-- issue #3440).
--
-- A phone may give a nickname; it is audience text, so it lands in Messages as a submission and
-- airs only once the operator approves it. Each revealed quiz question gives one point to every
-- phone whose vote was its correct option. The correct option stays in the production record (the
-- quiz step, #3690): the operator page sends the revealed questions' answers with each read of the
-- points, and nothing here stores them.
--
--   * `audience_nickname(join slug, device, nickname)`: the phone's write. A submission with no
--     round and the source 'Nickname', at most 24 characters, only while the production asks for
--     nicknames. The same name sent again is not a new row. Nicknames have their own burst cap,
--     as words do (0114), so a room naming itself at once is not refused by the message throttle.
--   * `audience_guard`: 0114's, plus the nickname row above. Only `audience_nickname` can make a
--     row whose source is 'Nickname': any other writer's 'Nickname' source is cleared, so an
--     import cannot pass for one.
--   * `audience_set_join`: 0111's, plus the key `nicknames` (a boolean). The operator page sets it
--     when a quiz goes live; the phone then shows its nickname field.
--   * `audience_join_by_slug`: 0127's, plus `state.nicknames`, and each of this phone's messages
--     says whether it is a nickname (the phone shows its newest one in the field, not as a message).
--   * `audience_quiz_points(control slug, answers)`: the operator's read. `answers` is a list of
--     `{round, option}`, at most 200. Only CLOSED rounds of this production count, each once
--     however often it is listed, and only phone votes (a chat voter has no nickname). It answers
--     ONE jsonb list of `{name, points}` (PostgREST caps a set at a page), and only for a phone
--     whose NEWEST nickname is approved and not anonymous: a pending, rejected or anonymous one,
--     or a phone with none, never leaves the server, whatever its points. The name is the
--     approved broadcast text, cut to 24 characters.
--
-- What a control slug holder can learn: which approved nicknames chose an option of any closed
-- vote of the production (the server cannot tell a quiz from a poll). That holder is the
-- production's operator, who already moderates every message; a phone only has a name there if
-- it gave one for the leaderboard and the operator approved it.
--
-- Additive for the app: every existing signature and grant is unchanged, an older page sends no
-- `nicknames` key and reads keys it ignores. A phone page from before this change never calls
-- `audience_nickname`. Nothing here writes to `control_events`: nothing reaches air.
-- Functions only: no table, column, index, trigger or policy changes, so nothing here locks a
-- table a client uses. Revert: re-create the bodies of 0114 (guard), 0111 (set_join) and 0127
-- (join resolve); the two new functions can stay or be dropped.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ══ 1. The submission guard: nickname rows ═════════════════════════════════════════════════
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
        raise exception 'too many messages' using errcode = 'check_violation';
      end if;
    else
      select count(*) into recent_show from public.audience_submissions x
        where x.show_id = new.show_id and x.created_at > now() - interval '10 seconds'
          and x.device_token not like 'operator\_%'
          and coalesce(x.source, '') <> 'Nickname'
          and not exists (select 1 from public.audience_rounds r where r.id = x.round_id and r.kind = 'word');
      if recent_show >= 20 then
        raise exception 'too many messages' using errcode = 'check_violation';
      end if;
    end if;
    select count(*) into recent_device from public.audience_submissions x
      where x.show_id = new.show_id and x.device_token = new.device_token
        and x.created_at > now() - interval '30 seconds';
    if recent_device >= 3 then
      raise exception 'too many messages' using errcode = 'check_violation';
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

-- ══ 2. The phone's nickname ═══════════════════════════════════════════════════════════════
create or replace function public.audience_nickname(p_join_slug text, p_device text, p_nickname text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_owner uuid;
  v_state jsonb;
  v_name  text := btrim(coalesce(p_nickname, ''));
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
    raise exception 'that nickname could not be sent' using errcode = 'check_violation';
  end;
  perform set_config('noacg.audience_nickname', 'off', true);
end $$;
revoke all on function public.audience_nickname(text, text, text) from public;
grant execute on function public.audience_nickname(text, text, text) to anon, authenticated;

-- ══ 3. The join state patch: the nicknames switch ═════════════════════════════════════════
create or replace function public.audience_set_join(p_slug text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_key   text;
  v_state jsonb;
begin
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then
    raise exception 'not an audience state patch';
  end if;
  if p_patch = '{}'::jsonb then
    select s.audience_state into v_state from public.control_shows s where s.id = v_show;
    return v_state;
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key not in ('presenter', 'brand', 'nicknames') then
      raise exception 'not an audience state patch';
    end if;
  end loop;
  if p_patch ? 'nicknames' and jsonb_typeof(p_patch->'nicknames') <> 'boolean' then
    raise exception 'not an audience state patch';
  end if;
  if p_patch ? 'presenter' then
    if jsonb_typeof(p_patch->'presenter') <> 'object' then
      raise exception 'not an audience state patch';
    end if;
    for v_key in select jsonb_object_keys(p_patch->'presenter') loop
      if v_key not in ('current', 'next') then
        raise exception 'not an audience state patch';
      end if;
      if jsonb_typeof(p_patch->'presenter'->v_key) not in ('null', 'string')
         or coalesce(p_patch->'presenter'->>v_key, '') !~
            '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$' then
        raise exception 'not an audience state patch';
      end if;
    end loop;
  end if;
  update public.control_shows s
    set audience_state = s.audience_state || p_patch
      || jsonb_build_object('rev', coalesce((s.audience_state->>'rev')::int, 0) + 1)
    where s.id = v_show
    returning s.audience_state into v_state;
  return v_state;
end $$;

-- ══ 4. The join resolve: the switch, and which of this phone's messages are nicknames ══════
create or replace function public.audience_join_by_slug(p_join_slug text, p_device text)
returns table (production_name text, state jsonb, brand jsonb, mine jsonb, my_vote int)
language plpgsql security definer set search_path = '' stable as $$
declare
  v_show    uuid;
  v_owner   uuid;
  v_title   text;
  v_state   jsonb;
  v_denied  boolean;
  v_round   public.audience_rounds%rowtype;
begin
  select s.id, s.owner_id, s.title, s.audience_state
    into v_show, v_owner, v_title, v_state
    from public.control_shows s where s.join_slug = p_join_slug and p_join_slug is not null;
  if v_show is null then
    return;
  end if;
  v_denied := public.feature_denied_for(v_owner, 'audience');

  select * into v_round from public.audience_rounds r
    where r.show_id = v_show and r.closed_at is null
    order by r.opened_at desc limit 1;

  production_name := v_title;
  state := jsonb_build_object(
    -- R18: open only while a round is, so a state left by an older page shows the waiting text.
    'open', (coalesce((v_state->>'open')::boolean, false) and not v_denied and v_round.id is not null),
    'mode', case when v_round.id is null then 'waiting' else coalesce(v_state->>'mode', 'waiting') end,
    'prompt', coalesce(v_state->>'prompt', ''),
    -- The round WITHOUT its answer key, its question id or any tally.
    'round', case when v_round.id is null then null else jsonb_build_object(
      'id', v_round.id,
      'kind', v_round.kind,
      'question', v_round.question,
      'options', v_round.options,
      'openedAt', v_round.opened_at,
      'revision', v_round.revision,
      'allowChange', v_round.allow_change
    ) end,
    'nicknames', (coalesce((v_state->>'nicknames')::boolean, false) and not v_denied)
  );
  brand := v_state->'brand';
  mine := coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'body', x.body, 'createdAt', x.created_at, 'roundId', x.round_id,
                                        'word', coalesce(r.kind = 'word', false),
                                        'nickname', coalesce(x.source = 'Nickname' and x.round_id is null, false))
                     order by x.created_at)
    from public.audience_submissions x
    left join public.audience_rounds r on r.id = x.round_id
    where x.show_id = v_show and x.device_token = p_device
  ), '[]'::jsonb);
  my_vote := (
    select v.option_index from public.audience_votes v
    where v.round_id = v_round.id and v.device_token = p_device
  );
  return next;
end $$;

-- ══ 5. The operator's read: points of approved nicknames ══════════════════════════════════
create or replace function public.audience_quiz_points(p_slug text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = '' stable as $$
declare
  v_show uuid;
begin
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;
  if jsonb_typeof(coalesce(p_answers, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_answers) > 200 then
    raise exception 'not a list of answers' using errcode = '22023';
  end if;
  return coalesce((
    with asked as (
      select case when a.value->>'round' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                  then (a.value->>'round')::uuid end as round_id,
             case when a.value->>'option' ~ '^[0-7]$' then (a.value->>'option')::int end as opt
        from jsonb_array_elements(p_answers) a
    ),
    -- Each closed round of this production once, however often it was listed.
    answers as (
      select distinct on (r.id) r.id as round_id, q.opt
        from asked q
        join public.audience_rounds r on r.id = q.round_id
       where r.show_id = v_show and r.closed_at is not null and q.opt is not null
       order by r.id, q.opt
    ),
    scores as (
      select v.device_token, count(*)::int as points
        from public.audience_votes v
        join answers a on a.round_id = v.round_id and v.option_index = a.opt
       where v.source = 'phone'
       group by v.device_token
    ),
    -- A phone's NEWEST nickname decides: pending, rejected or anonymous means unnamed.
    names as (
      select distinct on (x.device_token) x.device_token, x.status, x.anonymize, x.broadcast_body
        from public.audience_submissions x
       where x.show_id = v_show and x.source = 'Nickname' and x.round_id is null
         and x.device_token not like 'operator\_%'
       order by x.device_token, x.created_at desc, x.id desc
    ),
    named as (
      select left(btrim(n.broadcast_body), 24) as name, s.points
        from scores s
        join names n on n.device_token = s.device_token
       where n.status = 'approved' and not n.anonymize and btrim(n.broadcast_body) <> ''
    )
    select jsonb_agg(jsonb_build_object('name', d.name, 'points', d.points) order by d.points desc, d.name)
      from named d
  ), '[]'::jsonb);
end $$;
revoke all on function public.audience_quiz_points(text, jsonb) from public;
grant execute on function public.audience_quiz_points(text, jsonb) to anon, authenticated;

-- ══ 6. Self-check: CALL it, against a throwaway production ═════════════════════════════════
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_join  text;
  v_q1    jsonb;
  v_q2    jsonb;
  v_ana   uuid;
  v_ben   uuid;
  v_got   jsonb;
  v_fail  boolean;
begin
  if has_function_privilege('public', 'public.audience_quiz_points(text, jsonb)', 'execute')
     or has_function_privilege('public', 'public.audience_nickname(text, text, text)', 'execute') then
    raise exception '0159 self-check failed: a new function is executable by public';
  end if;
  select u.id into v_owner from auth.users u order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0159 self-check skipped: no account here';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, 'Quiz leaderboard self-check');
    select s.slug, s.join_slug into v_slug, v_join from public.control_shows s where s.id = v_show;

    -- No nickname before the production asks for one.
    begin
      perform public.audience_nickname(v_join, 'phone-ana-0159', 'Ana');
      v_fail := false;
    exception when check_violation then
      v_fail := true;
    end;
    if not v_fail then
      raise exception '0159 self-check failed: a nickname was taken while none was asked for';
    end if;
    perform public.audience_set_join(v_slug, '{"nicknames":true}');
    if (select (j.state->>'nicknames')::boolean from public.audience_join_by_slug(v_join, 'phone-ana-0159') j) is not true then
      raise exception '0159 self-check failed: the join resolve does not say nicknames are asked for';
    end if;

    -- Two phones vote on a closed question: Ana right, Ben right too.
    v_q1 := public.audience_go_live(v_slug, '{"id":"q-0159-a","type":"choice","text":"Largest?","options":["Mars","Jupiter"]}');
    perform public.audience_vote(v_join, 'phone-ana-0159', (v_q1->>'id')::uuid, 1, 1);
    perform public.audience_vote(v_join, 'phone-ben-0159', (v_q1->>'id')::uuid, 1, 1);
    perform public.audience_stop(v_slug, (v_q1->>'id')::uuid);
    perform public.audience_nickname(v_join, 'phone-ana-0159', 'Ana');
    perform public.audience_nickname(v_join, 'phone-ana-0159', 'Ana');
    perform public.audience_nickname(v_join, 'phone-ben-0159', 'Ben');
    if (select count(*) from public.audience_submissions x where x.show_id = v_show and x.source = 'Nickname') <> 2 then
      raise exception '0159 self-check failed: the same nickname sent twice made two rows';
    end if;
    if (select (j.mine->0->>'nickname')::boolean from public.audience_join_by_slug(v_join, 'phone-ana-0159') j) is not true then
      raise exception '0159 self-check failed: the phone cannot tell its nickname from a message';
    end if;
    select x.id into v_ana from public.audience_submissions x where x.show_id = v_show and x.device_token = 'phone-ana-0159';
    select x.id into v_ben from public.audience_submissions x where x.show_id = v_show and x.device_token = 'phone-ben-0159';

    -- Nothing approved: no row, whatever the points.
    v_got := public.audience_quiz_points(v_slug, jsonb_build_array(jsonb_build_object('round', v_q1->>'id', 'option', 1)));
    if v_got <> '[]'::jsonb then
      raise exception '0159 self-check failed: an unapproved nickname left the server: %', v_got;
    end if;
    -- Ana approved, Ben rejected; the round listed twice counts once.
    perform public.audience_update(v_slug, v_ana, '{"status":"approved"}');
    perform public.audience_update(v_slug, v_ben, '{"status":"rejected"}');
    v_got := public.audience_quiz_points(v_slug, jsonb_build_array(
      jsonb_build_object('round', v_q1->>'id', 'option', 1),
      jsonb_build_object('round', v_q1->>'id', 'option', 1)));
    if v_got <> '[{"name":"Ana","points":1}]'::jsonb then
      raise exception '0159 self-check failed: points read %', v_got;
    end if;
    -- An open round gives nothing.
    v_q2 := public.audience_go_live(v_slug, '{"id":"q-0159-b","type":"choice","text":"Smallest?","options":["Mercury","Mars"]}');
    perform public.audience_vote(v_join, 'phone-ana-0159', (v_q2->>'id')::uuid, 0, 1);
    v_got := public.audience_quiz_points(v_slug, jsonb_build_array(
      jsonb_build_object('round', v_q1->>'id', 'option', 1),
      jsonb_build_object('round', v_q2->>'id', 'option', 0)));
    if v_got <> '[{"name":"Ana","points":1}]'::jsonb then
      raise exception '0159 self-check failed: an open round counted: %', v_got;
    end if;
    -- A newer nickname waiting for approval makes the phone unnamed.
    perform public.audience_nickname(v_join, 'phone-ana-0159', 'Ana Two');
    v_got := public.audience_quiz_points(v_slug, jsonb_build_array(jsonb_build_object('round', v_q1->>'id', 'option', 1)));
    if v_got <> '[]'::jsonb then
      raise exception '0159 self-check failed: a pending newer nickname kept the old one on: %', v_got;
    end if;
    -- An operator import cannot pass for a nickname.
    perform public.audience_operator_add(v_slug, '[{"body":"Mallory","source":"Nickname"}]');
    if exists (select 1 from public.audience_submissions x
                where x.show_id = v_show and x.device_token like 'operator\_%' and x.source = 'Nickname') then
      raise exception '0159 self-check failed: an operator row kept the Nickname source';
    end if;
    raise exception '0159 self-check passed';
  exception when others then
    if sqlerrm = 'audience participation is switched off for this page' then
      raise notice '0159 self-check skipped: the first account here may not use the audience feature';
    elsif sqlerrm <> '0159 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- Back to ordinary session timeouts (#3688): the CLI's ledger insert and anything a local stack
-- runs after the last migration in the same session run under them.
set lock_timeout = '2s';
set statement_timeout = '1s';
