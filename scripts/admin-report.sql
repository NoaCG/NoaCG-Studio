-- Read-only operations brief. Run with psql "$NOACG_DATABASE_URL" -X -v ON_ERROR_STOP=1
-- -f scripts/admin-report.sql, or through the connected Supabase execute_sql tool.
-- No emails, user ids, feedback messages, prompts, assets or credentials leave the database.
-- Missing tables/functions fail the report; absence must never become a plausible zero.
with windows as (
  select 'current' as period, now() - interval '7 days' as since, now() as until
  union all select 'previous', now() - interval '14 days', now() - interval '7 days'
), activity as (
  select s.scope, w.period, w.since, w.until, to_jsonb(m) as metrics
  from windows w
  cross join (values ('external'), ('internal'), ('all')) s(scope)
  cross join lateral public.admin_overview_window(w.since, w.until, s.scope) m
), state as (
  select s.scope, to_jsonb(m) as metrics
  from (values ('external'), ('all')) s(scope)
  cross join lateral public.admin_overview_state(s.scope) m
), feedback as (
  select w.period, count(f.id) as total,
    count(f.id) filter (where f.sentiment = 'negative') as negative,
    count(f.id) filter (where f.sentiment = 'positive') as positive,
    count(f.id) filter (where f.message <> '') as with_written_note
  from windows w left join public.user_feedback f
    on f.created_at >= w.since and f.created_at < w.until
  group by w.period
), ai_results as (
  -- AI results by reason per week, so a run of identical failures shows up as the same row
  -- repeating week after week (#3224: every Lite result for two months was one refusal).
  -- reason: the stored failure or decline code (e.g. provider_rejected:403), else the status.
  -- Finished weeks only: a partial week read early on a Monday looks like a failing profile.
  select date_trunc('week', g.created_at)::date as week, g.profile, g.status,
    coalesce(nullif(g.rejection_reason, ''), g.status) as reason,
    (i.user_id is not null) as internal,
    count(*) as generations, count(distinct g.user_id) as accounts
  from public.ai_generations g
  left join public.admin_internal_user_ids() i(user_id) on i.user_id = g.user_id
  where g.created_at >= date_trunc('week', now()) - interval '8 weeks'
    and g.created_at < date_trunc('week', now())
  group by 1, 2, 3, 4, 5
), audit as (
  select action, count(*) as changes from public.admin_audit_log
  where created_at >= now() - interval '7 days' group by action
)
select jsonb_build_object(
  'generated_at', now(),
  'activity', (select jsonb_agg(to_jsonb(a) order by scope, period) from activity a),
  'state', (select jsonb_agg(to_jsonb(s) order by scope) from state s),
  'feedback_all_accounts', (select jsonb_agg(to_jsonb(f) order by period) from feedback f),
  'feedback_backlog', (select jsonb_build_object(
    'unresolved', count(*), 'new', count(*) filter (where status = 'new'),
    'reviewed', count(*) filter (where status = 'reviewed'), 'oldest', min(created_at))
    from public.user_feedback where status <> 'resolved'),
  -- The monthly sample of agent-made graphics (0177): counts only, nothing of an item.
  'review_sample', (select jsonb_build_object(
    'sampled', count(*),
    'without_feedback', count(*) filter (where not exists (
      select 1 from public.agent_review_feedback r where r.item_id = i.id)),
    'last_drawn', max(i.sampled_at))
    from public.agent_review_items i where i.sampled_at is not null),
  'ai_results_by_week', coalesce((select jsonb_agg(to_jsonb(r)
    order by week desc, profile, internal, generations desc, reason) from ai_results r), '[]'::jsonb),
  'unused_files', (select jsonb_build_object('waiting', count(*), 'mb', round(coalesce(sum((o.metadata->>'size')::bigint), 0) / 1048576.0, 1),
      'due', count(*) filter (where f.since <= now() - interval '30 days'),
      'last_check', (select c.checked_at from public.unused_files_check c))
    from public.unused_files f join storage.objects o on o.bucket_id = 'user-assets' and o.name = f.name),
  'operator_changes', coalesce((select jsonb_agg(to_jsonb(a) order by action) from audit a), '[]'::jsonb),
  'disabled_features', (select value from public.system_settings where key = 'disabled_features'),
  'disabled_routes', (select value from public.system_settings where key = 'disabled_routes')
) as report;
