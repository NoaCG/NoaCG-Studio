-- live-path add: a new function team_overview
--
-- A PAGE'S TEAMS IN ONE READ (issue #4318).
--
-- WHY. Every signed-in page reads its teams, their members and their productions every 15 seconds,
-- as three selects without a filter: row level security is the filter. The policies on those tables
-- call is_team_member once for every row of the table, so each read grows with every team that
-- exists, whoever asks. At 3,000 teams the reads took all of a database's time and Takes waited
-- behind them (docs/research/capacity-2026-12-24.md).
--
-- WHAT. The same three lists in one answer, named by the caller's own memberships, so the indexes
-- find the rows and the policies are asked only about those.
--
-- WHO SEES WHAT DOES NOT CHANGE. The function is SECURITY INVOKER: the policies of 0053, 0054 and
-- 0126 still decide every row it answers. The filters below only repeat what those policies ask
-- for today, so they hide nothing the plain selects show. A policy that lets more people read one of
-- these tables must widen the filter here in the same migration.
--
-- A show on air: a new name that no open page calls. A page opened before this has applied is told the
-- function is missing once, and keeps the three selects until it is loaded again.
-- Revert: drop function public.team_overview().

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- { teams, members, productions }: the columns and the order of listMyTeams, listMyTeamMembers and
-- listTeamProductionHeads (src/backend). Never a production's document.
create function public.team_overview()
returns jsonb language sql security invoker set search_path = '' stable as $$
  with mine as materialized (
    select coalesce(array_agg(m.team_id), '{}') as ids
      from public.team_members m
     where m.user_id = (select auth.uid())
  )
  select jsonb_build_object(
    'teams', (
      select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'join_code', t.join_code,
          'owner_id', t.owner_id, 'created_at', t.created_at) order by t.created_at), '[]'::jsonb)
        from public.teams t
       where t.id = any ((select ids from mine)::uuid[]) or t.owner_id = (select auth.uid())),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object('team_id', m.team_id, 'user_id', m.user_id,
          'display_name', m.display_name, 'role', m.role, 'joined_at', m.joined_at) order by m.joined_at), '[]'::jsonb)
        from public.team_members m
       where m.team_id = any ((select ids from mine)::uuid[])),
    'productions', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'team_id', p.team_id,
          'updated_at', p.updated_at, 'updated_by', p.updated_by) order by p.created_at), '[]'::jsonb)
        from public.team_productions p
       where p.team_id = any ((select ids from mine)::uuid[])));
$$;
revoke all on function public.team_overview() from public, anon;
grant execute on function public.team_overview() to authenticated;
