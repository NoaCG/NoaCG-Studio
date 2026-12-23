-- live-path change: audience_go_live, audience_join_by_slug and audience_round_json bodies replaced (signatures and grants unchanged), three new functions
--
-- QUESTIONS AND ANSWERS (docs/work-specs/audience-question-types/spec.md AC-5, issue #3440), over
-- the column and the table of 0172.
--
-- A questions and answers is an Open question that also shows its APPROVED questions to every phone,
-- each with one upvote per phone. Its round keeps the kind 'open', so sending, moderating and
-- clearing work as they do for any Open question, and an older page reads it as one. The column
-- audience_rounds.upvotes marks it: null is not a questions and answers, true or false is one with
-- its Upvotes switch on or off.
--
--   * `audience_go_live`: 0127's, plus an optional `upvotes` (a boolean) in the question of an Open
--     one. A page that sends none leaves the round's own.
--   * `audience_round_json`: 0127's, plus `upvotes`.
--   * `audience_join_by_slug`: 0159's, plus `state.round.upvotes` and, for a questions and answers
--     only, `state.questions`: the approved questions as the operator worded them, with whether THIS
--     phone upvoted each. A new or rejected one is never in it, and neither is a sender's name or a
--     count. A rejected (hidden) question is gone from the next read.
--   * `audience_upvote(join slug, device, question)`: the phone's write. Only for an approved
--     question of the live round, only while the switch is on, once per phone: the primary key keeps
--     the second out and the function says "your upvote is already in". Its burst cap is the vote's
--     (3000 in ten seconds per round, 0127), read with a bound.
--   * `audience_set_upvotes(control slug, round, on)`: the switch, while the question is live. It
--     keeps the upvotes already given.
--   * `audience_question_upvotes(control slug, round)`: the operator's read, one jsonb object of
--     question id to count (PostgREST caps a set at a page).
--
-- Additive for the app: no signature or grant changes, and a round that is not a questions and
-- answers answers as before with one more null key. Nothing here writes to `control_events`: nothing
-- reaches air. Functions only, so nothing here locks a table a client uses. Rollback: re-create
-- 0127's go_live and round_json and 0159's join resolve; the new functions can stay.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ══ 1. A round as the operator reads it ════════════════════════════════════════════════════
create or replace function public.audience_round_json(p_round public.audience_rounds)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_round.id, 'kind', p_round.kind, 'question', p_round.question,
    'options', p_round.options, 'correct_option', p_round.correct_option,
    'opened_at', p_round.opened_at, 'closed_at', p_round.closed_at,
    'question_id', p_round.question_id, 'revision', p_round.revision,
    'allow_change', p_round.allow_change, 'earlier_of', p_round.earlier_of,
    'upvotes', p_round.upvotes)
$$;

-- ══ 2. Go live: the Upvotes switch rides with the question ═════════════════════════════════
create or replace function public.audience_go_live(p_slug text, p_question jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show   uuid;
  v_id     text;
  v_kind   text;
  v_text   text;
  v_opts   jsonb;
  v_change boolean;
  v_new    boolean;
  v_up     boolean;
  v_round  public.audience_rounds%rowtype;
begin
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;
  if jsonb_typeof(coalesce(p_question, 'null'::jsonb)) <> 'object' then
    raise exception 'not a question' using errcode = '22023';
  end if;
  v_id := p_question->>'id';
  if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'not a question' using errcode = '22023';
  end if;
  v_kind := case p_question->>'type' when 'open' then 'open' when 'choice' then 'poll' when 'word' then 'word' end;
  if v_kind is null then
    raise exception 'not a question' using errcode = '22023';
  end if;
  v_text := btrim(left(coalesce(p_question->>'text', ''), 200));
  if v_text = '' then
    raise exception 'a question needs its text' using errcode = '22023';
  end if;
  -- The snapshot in the guard's own normal form, so comparing it with the stored one is fair.
  if v_kind in ('open', 'word') then
    v_opts := '[]'::jsonb;
  else
    if jsonb_typeof(coalesce(p_question->'options', 'null'::jsonb)) <> 'array' then
      raise exception 'a vote needs its options' using errcode = '22023';
    end if;
    v_opts := coalesce((
      select jsonb_agg(btrim(left(value #>> '{}', 60)) order by ord)
      from jsonb_array_elements(p_question->'options') with ordinality as o(value, ord)
      where jsonb_typeof(value) = 'string' and ord <= 8
    ), '[]'::jsonb);
    if jsonb_array_length(v_opts) < 2 then
      raise exception 'a vote needs two options at least' using errcode = '22023';
    end if;
  end if;
  v_new := jsonb_typeof(p_question->'new_count') = 'boolean' and (p_question->>'new_count')::boolean;
  if v_new and v_kind <> 'poll' then
    raise exception 'a new count is for a vote' using errcode = '22023';
  end if;

  -- R1: one press at a time per production (NO KEY UPDATE: see 0111, R22).
  perform 1 from public.control_shows s where s.id = v_show for no key update;

  select * into v_round from public.audience_rounds r
    where r.show_id = v_show and r.question_id = v_id;
  if v_round.id is not null and v_round.kind <> v_kind then
    raise exception 'a question keeps its type' using errcode = '22023';
  end if;
  -- The change policy is a vote's; any other kind keeps the default. A page from before the policy
  -- sends none: it keeps the round's own, so an operator page left open across the deploy can
  -- never turn a final vote back into a changeable one.
  v_change := case
    when v_kind <> 'poll' then true
    when jsonb_typeof(p_question->'allow_change') = 'boolean' then (p_question->>'allow_change')::boolean
    else coalesce(v_round.allow_change, true)
  end;

  -- Questions and answers: an Open question that says whether phones may upvote. Never part of what
  -- was asked, so it may differ from the round's own at any time. Not sent, the round keeps its own.
  v_up := case
    when v_kind <> 'open' then null
    when jsonb_typeof(p_question->'upvotes') = 'boolean' then (p_question->>'upvotes')::boolean
    else v_round.upvotes
  end;

  -- A NEW COUNT: the round with votes moves aside, kept whole and closed for good, and this
  -- question gets a fresh round below. A round with no votes has nothing to keep, so it is used as
  -- it is.
  if v_new and v_round.id is not null
     and exists (select 1 from public.audience_votes v where v.round_id = v_round.id) then
    if v_round.closed_at is null then
      raise exception 'stop the question before starting a new count' using errcode = '22023';
    end if;
    update public.audience_rounds r set question_id = null, earlier_of = v_id
      where r.id = v_round.id;
    v_round.id := null;
  end if;

  if v_round.id is not null then
    if v_round.question is distinct from v_text or v_round.options is distinct from v_opts
       or v_round.allow_change is distinct from v_change then
      -- R8: the result always matches what was asked, and the rule it was asked under.
      if v_round.closed_at is null then
        raise exception 'a live question cannot change' using errcode = '22023';
      end if;
      if exists (select 1 from public.audience_submissions x where x.round_id = v_round.id)
         or exists (select 1 from public.audience_votes v where v.round_id = v_round.id) then
        raise exception 'this question has answers, so it cannot change' using errcode = '22023';
      end if;
      update public.audience_rounds r
        set question = v_text, options = v_opts, allow_change = v_change, revision = r.revision + 1
        where r.id = v_round.id;
    end if;
  end if;

  update public.audience_rounds r set closed_at = now()
    where r.show_id = v_show and r.closed_at is null and r.id is distinct from v_round.id;

  if v_round.id is null then
    insert into public.audience_rounds (show_id, kind, question, options, question_id, allow_change, upvotes)
      values (v_show, v_kind, v_text, v_opts, v_id, v_change, v_up)
      returning * into v_round;
  else
    update public.audience_rounds r
      set closed_at = null, upvotes = v_up, opened_at = case when r.closed_at is null then r.opened_at else now() end
      where r.id = v_round.id
      returning * into v_round;
  end if;

  update public.control_shows s set audience_state = s.audience_state || jsonb_build_object(
      'open', true,
      'mode', case v_kind when 'open' then 'question' when 'word' then 'word' else 'poll' end,
      'prompt', v_text,
      'round', v_round.id,
      'question', v_id,
      'rev', coalesce((s.audience_state->>'rev')::int, 0) + 1
    ) where s.id = v_show;
  return public.audience_round_json(v_round);
end $$;

-- ══ 3. The join resolve: the approved questions ════════════════════════════════════════════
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
      'allowChange', v_round.allow_change,
      'upvotes', v_round.upvotes
    ) end,
    'nicknames', (coalesce((v_state->>'nicknames')::boolean, false) and not v_denied)
  );
  -- The approved questions of a live questions and answers, and nothing else anyone sent: the text
  -- the operator approved, no name, no count. The newest 100, oldest first, so a new one lands last
  -- and never moves the button under a thumb.
  if v_round.upvotes is not null and not v_denied then
    state := state || jsonb_build_object('questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id,
               'body', q.body,
               'upvoted', exists (select 1 from public.audience_upvotes u
                                   where u.submission_id = q.id and u.device_token = p_device))
             order by q.created_at, q.id)
        from (select x.id, x.broadcast_body as body, x.created_at
                from public.audience_submissions x
               where x.round_id = v_round.id and x.status = 'approved' and btrim(x.broadcast_body) <> ''
               order by x.created_at desc, x.id desc
               limit 100) q
    ), '[]'::jsonb));
  end if;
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

-- ══ 4. The phone's upvote ══════════════════════════════════════════════════════════════════
create or replace function public.audience_upvote(p_join_slug text, p_device text, p_question uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show   uuid;
  v_owner  uuid;
  v_round  uuid;
  v_on     boolean;
  v_recent int;
  v_rows   int;
begin
  select s.id, s.owner_id into v_show, v_owner
    from public.control_shows s where s.join_slug = p_join_slug and p_join_slug is not null;
  if v_show is null or public.feature_denied_for(v_owner, 'audience')
     or coalesce(p_device, '') !~ '^[A-Za-z0-9_-]{8,128}$' or p_device like 'operator\_%' then
    raise exception 'that upvote could not be counted' using errcode = 'check_violation';
  end if;
  -- FOR SHARE (0111, R6): Go live, Stop, Clear results and the switch wait for this upvote or are
  -- seen by it.
  select r.id, r.upvotes into v_round, v_on
    from public.audience_rounds r
    join public.audience_submissions x on x.round_id = r.id
    where x.id = p_question and x.status = 'approved'
      and r.show_id = v_show and r.closed_at is null
    for share of r;
  if v_round is null or v_on is not true then
    raise exception 'that question has closed' using errcode = 'check_violation';
  end if;
  select count(*) into v_recent from (
    select 1 from public.audience_upvotes u
     where u.round_id = v_round and u.created_at > now() - interval '10 seconds'
     limit 3000
  ) as within;
  if v_recent >= 3000 then
    raise exception 'too many votes at once' using errcode = 'check_violation';
  end if;
  begin
    insert into public.audience_upvotes (submission_id, device_token, round_id)
      values (p_question, p_device, v_round)
      on conflict (submission_id, device_token) do nothing;
    get diagnostics v_rows = row_count;
  exception when others then
    raise exception 'that upvote could not be counted' using errcode = 'check_violation';
  end;
  if v_rows = 0 then
    raise exception 'your upvote is already in' using errcode = 'check_violation';
  end if;
end $$;
revoke all on function public.audience_upvote(text, text, uuid) from public, anon, authenticated;
grant execute on function public.audience_upvote(text, text, uuid) to anon, authenticated;

-- ══ 5. The operator's switch and counts ════════════════════════════════════════════════════
create or replace function public.audience_set_upvotes(p_slug text, p_round uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
begin
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;
  if p_on is null then
    raise exception 'not a switch' using errcode = '22023';
  end if;
  update public.audience_rounds r set upvotes = p_on
    where r.id = p_round and r.show_id = v_show and r.upvotes is not null;
  if not found then
    raise exception 'unknown round' using errcode = '22023';
  end if;
end $$;
revoke all on function public.audience_set_upvotes(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.audience_set_upvotes(text, uuid, boolean) to anon, authenticated;

create or replace function public.audience_question_upvotes(p_slug text, p_round uuid)
returns jsonb language plpgsql security definer set search_path = '' stable as $$
declare
  v_show uuid;
begin
  select o.show_id into v_show from public.audience_owner_for_control(p_slug) o;
  return coalesce((
    select jsonb_object_agg(c.id, c.upvotes)
      from (select x.id, count(*)::int as upvotes
              from public.audience_submissions x
              join public.audience_upvotes u on u.submission_id = x.id
             where x.show_id = v_show and x.round_id = p_round
             group by x.id) c
  ), '{}'::jsonb);
end $$;
revoke all on function public.audience_question_upvotes(text, uuid) from public, anon, authenticated;
grant execute on function public.audience_question_upvotes(text, uuid) to anon, authenticated;

-- ══ 6. Self-check: CALL it, against a throwaway production ═════════════════════════════════
do $$
declare
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_join  text;
  v_open  jsonb;
  v_qa    jsonb;
  v_round uuid;
  v_one   uuid;
  v_two   uuid;
  v_got   jsonb;
  v_case  text;
  v_said  text;
begin
  if has_table_privilege('anon', 'public.audience_upvotes', 'select')
     or has_table_privilege('authenticated', 'public.audience_upvotes', 'insert')
     or has_function_privilege('public', 'public.audience_upvote(text, text, uuid)', 'execute')
     or has_function_privilege('public', 'public.audience_set_upvotes(text, uuid, boolean)', 'execute')
     or has_function_privilege('public', 'public.audience_question_upvotes(text, uuid)', 'execute') then
    raise exception '0173 self-check failed: the upvotes are open to clients';
  end if;
  select u.id into v_owner from auth.users u order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0173 self-check skipped: no account here';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, 'Questions and answers self-check');
    select s.slug, s.join_slug into v_slug, v_join from public.control_shows s where s.id = v_show;

    -- An ordinary Open question shows phones nothing anyone sent, approved or not.
    v_open := public.audience_go_live(v_slug, '{"id":"q-0173-open","type":"open","text":"Thoughts?"}');
    perform public.audience_submit(v_join, 'phone-ana-0173', '', 'An open answer', (v_open->>'id')::uuid, 1);
    select x.id into v_one from public.audience_submissions x where x.show_id = v_show;
    perform public.audience_update(v_slug, v_one, '{"status":"approved"}');
    select j.state into v_got from public.audience_join_by_slug(v_join, 'phone-ben-0173') j;
    if v_got ? 'questions' or v_got->'round'->>'upvotes' is not null or v_open->>'upvotes' is not null then
      raise exception '0173 self-check failed: an Open question answers as a questions and answers: %', v_got;
    end if;

    -- Two questions sent; neither shows before it is approved, on any phone.
    v_qa := public.audience_go_live(v_slug, '{"id":"q-0173-qa","type":"open","text":"Ask the guest","upvotes":true}');
    v_round := (v_qa->>'id')::uuid;
    perform public.audience_submit(v_join, 'phone-ana-0173', 'Ana', 'First question', v_round, 1);
    perform public.audience_submit(v_join, 'phone-ben-0173', 'Ben', 'Second question', v_round, 1);
    select x.id into v_one from public.audience_submissions x where x.round_id = v_round and x.body = 'First question';
    select x.id into v_two from public.audience_submissions x where x.round_id = v_round and x.body = 'Second question';
    select j.state into v_got from public.audience_join_by_slug(v_join, 'phone-ben-0173') j;
    if v_got->'questions' <> '[]'::jsonb then
      raise exception '0173 self-check failed: an unapproved question reached a phone: %', v_got;
    end if;
    perform public.audience_update(v_slug, v_one, '{"status":"approved"}');
    select j.state into v_got from public.audience_join_by_slug(v_join, 'phone-ben-0173') j;
    if v_got->'questions' <> jsonb_build_array(jsonb_build_object('id', v_one, 'body', 'First question', 'upvoted', false)) then
      raise exception '0173 self-check failed: the approved question reads %', v_got->'questions';
    end if;

    -- One upvote per phone, and every upvote that must not count is refused.
    perform public.audience_upvote(v_join, 'phone-ben-0173', v_one);
    perform public.audience_upvote(v_join, 'phone-ana-0173', v_one);
    foreach v_case in array array['again', 'unapproved', 'off', 'hidden', 'closed'] loop
      if v_case = 'off' then
        perform public.audience_set_upvotes(v_slug, v_round, false);
      elsif v_case = 'hidden' then
        perform public.audience_set_upvotes(v_slug, v_round, true);
        perform public.audience_update(v_slug, v_one, '{"status":"rejected"}');
      elsif v_case = 'closed' then
        perform public.audience_update(v_slug, v_one, '{"status":"approved"}');
        perform public.audience_stop(v_slug, v_round);
      end if;
      begin
        perform public.audience_upvote(v_join,
          case when v_case = 'again' then 'phone-ben-0173' else 'phone-cy-0173' end,
          case when v_case = 'unapproved' then v_two else v_one end);
        v_said := 'taken';
      exception when check_violation then
        v_said := sqlerrm;
      end;
      if v_said <> (case when v_case = 'again' then 'your upvote is already in' else 'that question has closed' end) then
        raise exception '0173 self-check failed: upvote case %: %', v_case, v_said;
      end if;
      if v_case = 'hidden' then
        select j.state into v_got from public.audience_join_by_slug(v_join, 'phone-ben-0173') j;
        if v_got->'questions' <> '[]'::jsonb then
          raise exception '0173 self-check failed: a hidden question stayed on phones: %', v_got;
        end if;
      end if;
    end loop;
    -- The table itself refuses the second one, whatever writes it.
    begin
      insert into public.audience_upvotes (submission_id, device_token, round_id) values (v_one, 'phone-ben-0173', v_round);
      v_said := 'taken';
    exception when unique_violation then
      v_said := 'refused';
    end;
    if v_said <> 'refused' then
      raise exception '0173 self-check failed: the table took a second upvote from one phone';
    end if;
    if public.audience_question_upvotes(v_slug, v_round) <> jsonb_build_object(v_one, 2) then
      raise exception '0173 self-check failed: the counts read %', public.audience_question_upvotes(v_slug, v_round);
    end if;

    -- A page that sends no switch keeps it, and Clear results takes the upvotes with the questions.
    v_qa := public.audience_go_live(v_slug, '{"id":"q-0173-qa","type":"open","text":"Ask the guest"}');
    if (v_qa->>'upvotes')::boolean is not true then
      raise exception '0173 self-check failed: going live again lost the switch: %', v_qa;
    end if;
    perform public.audience_stop(v_slug, v_round);
    perform public.audience_clear_results(v_slug, 'q-0173-qa');
    if exists (select 1 from public.audience_upvotes u where u.round_id = v_round) then
      raise exception '0173 self-check failed: Clear results left upvotes behind';
    end if;
    raise exception '0173 self-check passed';
  exception when others then
    if sqlerrm = 'audience participation is switched off for this page' then
      raise notice '0173 self-check skipped: the first account here may not use the audience feature';
    elsif sqlerrm <> '0173 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- Back to ordinary session timeouts (#3688): the CLI's ledger insert carries this whole file.
set lock_timeout = '2s';
set statement_timeout = '1s';
