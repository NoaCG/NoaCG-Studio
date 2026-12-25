set lock_timeout = '2s';
set statement_timeout = '30s';

-- A SAMPLE OF AGENT-MADE GRAPHICS IS DRAWN EACH MONTH (#3436, AC-7 of
-- docs/work-specs/consent-and-review/spec.md).
--
-- WHY. The owner asked for a regular review of a sample (O5). On the 1st, up to 20 of the items kept
-- during the month before are marked for review, all of them when there are fewer. The job runs every
-- night and a drawn month is left alone, so a night that failed on the 1st is made up on the 2nd. The weekly product
-- brief (scripts/admin-report.sql) counts the marked items that still lack feedback.
--
-- agent_review_items.sampled_at      when the item was drawn; null when it was not
-- public.agent_review_sample(now)    draws for the UTC month before `now`, and answers how many it
--                                    marked. A month is drawn once: a second run marks nothing.
--                                    Types take turns, so a type with one item is drawn before
--                                    another type's second; within a type the draw is random. An item
--                                    counts as the type of its first graphic still in the library,
--                                    and one with none left is drawn last.
-- public.agent_review_sampled(reviewer)   the drawn items without feedback, newest first, as
--                                    0176's agent_review_list shows them
--
-- WHO CALLS. The nightly job draws, as its owner. The service key in a trusted operator session may
-- draw too, which marks nothing more in a drawn month, and lists, as a listed reviewer, and each call is logged (D8). No client role holds anything.
--
-- NOT LIVE PATH. A column on 0158's table, two functions and a job; no live page touches them.
-- Revert: unschedule the job, then drop both functions and the column.

alter table public.agent_review_items add column if not exists sampled_at timestamptz;

create or replace function public.agent_review_sample(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := date_trunc('month', p_now at time zone 'UTC') at time zone 'UTC';
  v_since timestamptz := (date_trunc('month', p_now at time zone 'UTC') - interval '1 month') at time zone 'UTC';
  v_marked integer;
begin
  -- Two runs at once must not each draw 20.
  perform pg_advisory_xact_lock(hashtextextended('agent_review_sample', 0));
  if exists (select 1 from public.agent_review_items i
              where i.created_at >= v_since and i.created_at < v_until and i.sampled_at is not null) then
    return 0;
  end if;
  with typed as (
    select i.id, (
        select d.body ->> 'type' from unnest(i.document_ids) with ordinality as g(document_id, place)
          join public.documents d on d.id = g.document_id and d.user_id = i.user_id and not d.deleted
         order by g.place limit 1) as type
      from public.agent_review_items i
     where i.created_at >= v_since and i.created_at < v_until
  ), turns as (
    select t.id, t.type, row_number() over (partition by t.type order by random()) as turn from typed t
  ), drawn as (
    select t.id from turns t order by (t.type is null), t.turn, random() limit 20
  )
  update public.agent_review_items i set sampled_at = p_now from drawn where i.id = drawn.id;
  get diagnostics v_marked = row_count;
  return v_marked;
end;
$$;

create or replace function public.agent_review_sampled(p_reviewer uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'createdAt', i.created_at, 'outcomes', i.outcomes, 'feedback', 0, 'unanswered', 0,
           'types', (
             select coalesce(jsonb_agg(case when d.id is null then 'deleted' else coalesce(d.body ->> 'type', 'untyped') end order by g.place), '[]'::jsonb)
               from unnest(i.document_ids) with ordinality as g(document_id, place)
               left join public.documents d on d.id = g.document_id and d.user_id = i.user_id and not d.deleted))
         order by i.created_at desc, i.id desc), '[]'::jsonb)
    into v_items
    from public.agent_review_items i
   where i.sampled_at is not null
     and not exists (select 1 from public.agent_review_feedback f where f.item_id = i.id);
  insert into public.admin_audit_log (actor_id, actor_role, action, target_type, summary)
  values (p_reviewer, v_role, 'review.list', 'review_item', 'listed the sampled review items');
  return v_items;
end;
$$;

revoke all on function public.agent_review_sample(timestamptz) from public, anon, authenticated;
revoke all on function public.agent_review_sampled(uuid) from public, anon, authenticated;
grant execute on function public.agent_review_sample(timestamptz) to service_role;
grant execute on function public.agent_review_sampled(uuid) to service_role;

select cron.schedule('noacg-sample-agent-review-items', '20 4 * * *', $$select public.agent_review_sample()$$);

-- SELF-CHECK. Grants and the job, then the draw itself on a real account, in a sub-block that always
-- ends by raising so nothing it writes stays. The rows sit in March 2001, where no real item can be:
-- 24 whose graphic is gone and one in the library gives 20 with that one in, a second run gives none,
-- an item from the next month is left alone, and the list shows the drawn ones to a reviewer only.
-- Types taking turns is walked in e2e/configured/account.spec.ts, on graphics of several types.
do $$
declare
  v_user uuid;
  v_graphic uuid;
  v_odd uuid;
  v_next uuid;
  v_first integer;
  v_again integer;
  v_listed jsonb;
begin
  if has_function_privilege('anon', 'public.agent_review_sample(timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_review_sample(timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.agent_review_sampled(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_review_sampled(uuid)', 'execute') then
    raise exception '0177 self-check failed: someone who may not can draw or list the sample';
  end if;
  if not exists (select 1 from cron.job j where j.jobname = 'noacg-sample-agent-review-items' and j.active) then
    raise exception '0177 self-check failed: the nightly job is not scheduled';
  end if;

  -- The odd one names a real graphic with a type; without one in the database it cannot be told apart.
  select d.user_id, d.id into v_user, v_graphic from public.documents d
   where d.kind = 'graphic' and not d.deleted and d.body ->> 'type' is not null limit 1;
  if v_user is null then
    raise notice '0177 self-check skipped its behaviour half: no graphic';
    return;
  end if;

  begin
    insert into public.improvement_consent (user_id, allowed) values (v_user, true);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief, created_at)
      select v_user, gen_random_uuid(), array[gen_random_uuid()], 'a lower third', '2001-03-10T00:00:00Z' from generate_series(1, 24);
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief, created_at)
      values (v_user, gen_random_uuid(), array[v_graphic], 'a scoreboard', '2001-03-31T23:59:59Z') returning id into v_odd;
    insert into public.agent_review_items (user_id, operation_id, document_ids, brief, created_at)
      values (v_user, gen_random_uuid(), array[v_graphic], 'a ticker', '2001-04-01T00:00:00Z') returning id into v_next;

    v_first := public.agent_review_sample('2001-04-01T04:20:00Z');
    v_again := public.agent_review_sample('2001-04-01T05:20:00Z');
    if v_first <> 20 or v_again <> 0 then
      raise exception '0177 self-check failed: the draws marked % and then %', v_first, v_again;
    end if;
    if not exists (select 1 from public.agent_review_items i where i.id = v_odd and i.sampled_at is not null)
       or exists (select 1 from public.agent_review_items i where i.id = v_next and i.sampled_at is not null) then
      raise exception '0177 self-check failed: the draw missed the graphic in the library or took another month''s item';
    end if;
    begin
      perform public.agent_review_sampled(gen_random_uuid());
      raise exception '0177 self-check failed: someone who is not a reviewer listed the sample';
    exception when insufficient_privilege then null;
    end;
    if not exists (select 1 from public.admin_users a where a.user_id = v_user) then
      insert into public.admin_users (user_id, role) values (v_user, 'support');
    end if;
    perform public.agent_review_judge(v_user, v_odd, 'good', 'good');
    select jsonb_agg(x.value) into v_listed from jsonb_array_elements(public.agent_review_sampled(v_user)) as x(value)
     where (x.value ->> 'createdAt')::timestamptz < '2001-04-02T00:00:00Z';
    if jsonb_array_length(v_listed) <> 19 or v_listed -> 0 ? 'brief' or v_listed @> jsonb_build_array(jsonb_build_object('id', v_odd)) then
      raise exception '0177 self-check failed: the sample does not list the 19 without feedback';
    end if;
    raise exception using errcode = 'P0001', message = '0177 probe done';
  exception when raise_exception then
    if sqlerrm <> '0177 probe done' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, with room for the ledger row of a file this size (supabase/AGENTS.md,
-- "A large file leaves the ledger insert room").
set lock_timeout = '2s';
set statement_timeout = '1s';
