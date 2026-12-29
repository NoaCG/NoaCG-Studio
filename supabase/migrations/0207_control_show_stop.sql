-- live-path add: control_show_stop removes a publication unless a graphic is on air
--
-- STOP PUBLISHING ASKS AND THEN DOES IT (#5041, docs/CLOUD_PLAYOUT.md "Publication lifecycle").
--
-- A production can be stopped while an output is open and while a graphic is on air. The page asks,
-- takes the graphics off (ordinary Outs through control_send_seq), waits for the output, and then
-- calls this. The page's own delete could not tell whether somebody took a graphic between its last
-- read and the delete: that picture would stay on the outputs with nothing left to take it off. Here
-- the answer and the delete are one transaction that no Take can enter.
--
-- control_show_stop answers {"outcome": ...}:
--   stopped  the publication is gone. Its addresses stay in control_show_identity (0040).
--   gone     there was none.
--   on       graphics are on air, named in "on": nothing changed. `p_force` stops all the same.
--   other    published again since the page read it (`p_created` is that row's created_at): nothing changed.
--   denied   not this account's to stop: nothing changed.
--
-- WHO MAY is what the policies of control_shows say of a delete, restated, since a definer function
-- meets no policy: the owner of a personal production, and in a team only the team's owner (0054). As
-- with the policies, the switch control.hosted does not hold a stop back.
--
-- LOCK ORDER: the show, then its head, as every writer of both takes them (0071). A Take that holds
-- them commits first and is seen; one that comes after waits, and finds no production. Each wait is
-- bounded at 500 ms and answers 55P03, on which the page tries again.
--
-- Additive: one new function. Revert: drop it, and the page uses its own delete.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.control_show_stop(p_show uuid, p_created timestamptz, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_owner    uuid;
  v_team     uuid;
  v_created  timestamptz;
  v_cue      jsonb;
  v_graphics jsonb;
  v_on       text[];
begin
  -- Before any lock, so that no other account can hold a production up.
  if v_uid is null then
    return jsonb_build_object('outcome', 'denied');
  end if;
  select s.owner_id, s.team_id into v_owner, v_team from public.control_shows s where s.id = p_show;
  if not found then
    return jsonb_build_object('outcome', 'gone');
  end if;
  if not (case when v_team is null then v_owner = v_uid
               else exists (select 1 from public.teams t where t.id = v_team and t.owner_id = v_uid) end) then
    return jsonb_build_object('outcome', 'denied');
  end if;

  perform set_config('lock_timeout', '500ms', true);
  select s.owner_id, s.team_id, s.created_at, s.live_cue into v_owner, v_team, v_created, v_cue
    from public.control_shows s where s.id = p_show for update;
  if not found then
    return jsonb_build_object('outcome', 'gone');
  end if;
  -- Again, on the row as it is now: it may have moved to a team while this waited.
  if not (case when v_team is null then v_owner = v_uid
               else exists (select 1 from public.teams t where t.id = v_team and t.owner_id = v_uid) end) then
    return jsonb_build_object('outcome', 'denied');
  end if;
  if v_created is distinct from p_created then
    return jsonb_build_object('outcome', 'other');
  end if;
  select h.graphics into v_graphics from public.control_heads h where h.show_id = p_show for update;

  -- On air as the pages read it (src/control/publishedUse.ts `airFrom`): a layer with a cue, or a
  -- head that says on.
  v_cue := public.control_live_cue_view(v_cue, v_graphics);
  select coalesce(array_agg(distinct n.name order by n.name), '{}') into v_on from (
    select l.key as name
      from jsonb_each(case when jsonb_typeof(v_cue->'layers') = 'object' then v_cue->'layers' else '{}'::jsonb end) l
     where coalesce(l.value->>'cue', '') <> ''
    union all
    select v_cue->>'graphic'
     where jsonb_typeof(v_cue->'layers') is distinct from 'object'
       and coalesce(v_cue->>'graphic', '') <> '' and coalesce(v_cue->>'cue', '') <> ''
    union all
    select g.key
      from jsonb_each(case when jsonb_typeof(v_graphics) = 'object' then v_graphics else '{}'::jsonb end) g
     where g.value->'on' = 'true'::jsonb) n;
  if cardinality(v_on) > 0 and p_force is distinct from true then
    return jsonb_build_object('outcome', 'on', 'on', to_jsonb(v_on));
  end if;

  delete from public.control_shows s where s.id = p_show;
  return jsonb_build_object('outcome', 'stopped');
end $$;
revoke all on function public.control_show_stop(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.control_show_stop(uuid, timestamptz, boolean) to authenticated;

-- Self-check: CALLS it as the pages do, on throwaway productions, in a block that is always rolled back.
do $$
declare
  v_role    text := current_role;
  v_sig     constant text := 'public.control_show_stop(uuid, timestamptz, boolean)';
  v_owner   uuid;
  v_other   uuid := gen_random_uuid();
  v_mate    uuid := gen_random_uuid();
  v_team    uuid;
  v_show    uuid := gen_random_uuid();
  v_created timestamptz;
  v_slug    text;
  v_said    text;
  v_case    jsonb;
begin
  if has_function_privilege('anon', v_sig, 'execute') or not has_function_privilege('authenticated', v_sig, 'execute') then
    raise exception '0207 self-check failed: the wrong role may execute control_show_stop';
  end if;
  select u.id into v_owner from auth.users u
   where not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
   order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0207 self-check skipped the live half: no account that may save on this instance';
    return;
  end if;
  begin
    -- Each case: what the row and its head say, who asks, and the answer.
    for v_case in select value from jsonb_array_elements(jsonb_build_array(
        jsonb_build_object('say', 'stopped'),
        jsonb_build_object('graphics', '{"A":{"on":false,"cue":null,"rev":2},"B":{"rev":1}}'::jsonb, 'say', 'stopped'),
        jsonb_build_object('graphics', '{"B":{"on":true},"A":{"on":false,"cue":"c"}}'::jsonb, 'say', 'on', 'on', '["A","B"]'::jsonb),
        jsonb_build_object('graphics', '{"B":{"on":true}}'::jsonb, 'force', true, 'say', 'stopped'),
        jsonb_build_object('cue', '{"v":2,"layers":{"C":{"cue":"c"}}}'::jsonb, 'say', 'on', 'on', '["C"]'::jsonb),
        jsonb_build_object('cue', '{"graphic":"D","cue":"d"}'::jsonb, 'say', 'on', 'on', '["D"]'::jsonb),
        jsonb_build_object('cue', '{"graphic":"D","cue":null}'::jsonb, 'say', 'stopped'),
        jsonb_build_object('late', true, 'force', true, 'say', 'other'),
        jsonb_build_object('who', v_other, 'force', true, 'say', 'denied'))) loop
      insert into public.control_shows (id, owner_id, title, live_cue)
        values (v_show, v_owner, '0207 self-check', v_case->'cue')
        returning created_at, slug into v_created, v_slug;
      if v_case ? 'graphics' then
        insert into public.control_heads (show_id, graphics) values (v_show, v_case->'graphics');
      end if;
      perform set_config('request.jwt.claims', json_build_object('sub', coalesce(v_case->>'who', v_owner::text), 'role', 'authenticated')::text, true);
      set local role authenticated;
      v_case := v_case || jsonb_build_object('got', public.control_show_stop(v_show,
        v_created - case when v_case ? 'late' then interval '1 second' else interval '0' end, coalesce((v_case->>'force')::boolean, false)));
      execute format('set local role %I', v_role);
      if v_case->'got'->>'outcome' is distinct from v_case->>'say' or v_case->'got'->'on' is distinct from v_case->'on'
         or exists (select 1 from public.control_shows s where s.id = v_show) is distinct from (v_case->>'say' <> 'stopped') then
        raise exception '0207 self-check failed: %', v_case;
      end if;
      delete from public.control_shows s where s.id = v_show;
    end loop;
    -- In a team only its owner, whoever published first and so stands on the row. Needs a second
    -- account, made here and rolled back with the rest, where this instance lets it be made.
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_mate, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '0207-self-check@noacg.invalid');
    exception when others then
      raise notice '0207 self-check: no throwaway account could be made (%), skipping the team half', sqlerrm;
      v_mate := null;
    end;
    if v_mate is not null then
      insert into public.teams (name, owner_id) values ('0207 self-check', v_mate) returning id into v_team;
      insert into public.team_members (team_id, user_id, display_name) values (v_team, v_mate, 'A'), (v_team, v_owner, 'B') on conflict do nothing;
      insert into public.control_shows (id, owner_id, team_id, title) values (v_show, v_owner, v_team, '0207 self-check')
        returning created_at into v_created;
      for v_case in select value from jsonb_array_elements(jsonb_build_array(
          jsonb_build_object('who', v_owner, 'say', 'denied'), jsonb_build_object('who', v_other, 'say', 'denied'),
          jsonb_build_object('who', v_mate, 'say', 'stopped'))) loop
        perform set_config('request.jwt.claims', json_build_object('sub', v_case->>'who', 'role', 'authenticated')::text, true);
        set local role authenticated;
        v_said := public.control_show_stop(v_show, v_created, true)->>'outcome';
        execute format('set local role %I', v_role);
        if v_said is distinct from v_case->>'say' then
          raise exception '0207 self-check failed: in a team, % answered %', v_case, v_said;
        end if;
      end loop;
    end if;
    set local role authenticated;
    v_said := public.control_show_stop(v_show, v_created, true)->>'outcome';
    execute format('set local role %I', v_role);
    if v_said is distinct from 'gone' then
      raise exception '0207 self-check failed: a production that is not published answered %', v_said;
    end if;
    raise exception '0207 self-check passed';
  exception when others then
    execute format('set local role %I', v_role);
    if sqlerrm <> '0207 self-check passed' then
      raise;
    end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
