-- live-path: the publication guard, the audio owner stamp and the two authoring guards also act on a write of control_shows.published_head; an output write is unchanged
--
-- A HEAD WRITE IS A PUBLICATION (#2670, fix plan step 1).
--
-- Every publish rewrites the whole `output` (295 KB of WAL for a one-word edit at 6 graphics, 2.9 MB
-- at 60), and that WAL is what a Take waits behind. A publish in parts (0120, 0129) changes only
-- `published_head` and `published_units` (3 KB). Later steps make readers compose from the head and
-- then stop writing `output`. This step makes the triggers ready for that: until now they fired only
-- on a write of `output`, so a head-only write would have skipped the stamps and the guards.
--
--   control_publication_guard_ab_head   new: before update of published_head, the 0118 function with
--                                       the argument 'published_head'. It reads the stamp from
--                                       published_head->'ver' and decides exactly as for output:
--                                       sets published_ver and published_rev, skips an older
--                                       revision, refuses a future one, and refuses an unversioned
--                                       one while auto_publish is on. A head without a `ver` key is
--                                       not a publication and changes no stamp (readers trust a head
--                                       only while its ver is published_ver, 0120).
--   control_stamp_audio_owner           also on update of published_head. The function (0121) already
--                                       stamps when published_ver moves.
--   control_shows_production_authoring_guard (0115) and control_shows_team_designs_guard (0126):
--                                       also on update of published_head, and a write whose head
--                                       changed is no longer "nothing changed" (a Pause or Resume).
--
-- Order. Triggers fire by name: ab_head, b_output, then the two guards and the audio stamp. When a
-- statement writes both (today's publish in parts, whose head and output carry the same stamp), the
-- head's decision is the output's, and b_output then sets the stamp from output as before. So every
-- write that names output lands, skips or is refused exactly as today. That holds while a writer of
-- both gives them one stamp: with two, the head's would decide first. An insert is still stamped
-- from output only: every insert carries output.
--
-- Backwards compatible with every open page: no signature, column, grant or policy changes, and no
-- page writes published_head except through control_publish_parts. Revert: drop the trigger
-- control_publication_guard_ab_head, create the 0118, 0121 and 0126 functions again as they define
-- them, and the three triggers with their 0108, 0115 and 0126 column lists.

set lock_timeout = '2s';
set statement_timeout = '30s';

-- 0118's guard, reading the stamp from the column its trigger names: output (no argument, as
-- control_publication_guard_b_output calls it) or published_head. Every decision is unchanged.
create or replace function public.control_publication_guard_output()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_ver jsonb;
  v_r   bigint;
begin
  if tg_nargs > 0 and tg_argv[0] = 'published_head' then
    if new.published_head is null or not (new.published_head ? 'ver') then
      return new;
    end if;
    v_ver := new.published_head->'ver';
  else
    v_ver := new.output->'ver';
  end if;
  new.published_ver := v_ver;
  if v_ver is null or v_ver->>'r' is null then
    if tg_op = 'UPDATE' and old.published_rev is not null and public.auto_publish_on() then
      raise exception 'Reload this page to edit' using errcode = 'P0001',
        hint = 'This page was opened before automatic updates. Takes still work; reload it to edit the production.';
    end if;
    new.published_rev := null;
    return new;
  end if;
  v_r := (v_ver->>'r')::bigint;
  if v_r > coalesce(public.control_record_rev(new.id), 0) then
    raise exception 'This publication names a save that does not exist' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and old.published_rev is not null and v_r < old.published_rev then
    return null;
  end if;
  new.published_rev := v_r;
  return new;
end $$;
revoke all on function public.control_publication_guard_output() from public, anon, authenticated;

create or replace trigger control_publication_guard_ab_head
  before update of published_head on public.control_shows
  for each row execute function public.control_publication_guard_output('published_head');

create or replace trigger control_stamp_audio_owner
  before insert or update of output, audio_owner_id, published_head on public.control_shows
  for each row execute function public.control_stamp_audio_owner();

-- 0121's guard; in the control_shows branch a changed head is a change.
create or replace function public.production_authoring_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_claims jsonb;
begin
  -- Every pass leaves this block and returns the row it was given (not a copy).
  <<decide>>
  begin
    -- Not an API request (a migration, a cron job, a definer called by the server): never refused.
    if nullif(current_setting('request.headers', true), '') is null then exit decide; end if;
    begin
      v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    exception when others then
      v_claims := null;
    end;
    if coalesce(v_claims->>'role', '') <> 'authenticated' then exit decide; end if;
    if public.production_copies_marked() then exit decide; end if;

    if tg_table_name = 'documents' then
      if tg_op = 'DELETE' then
        if old.kind <> 'show' or old.deleted then return old; end if;
      elsif new.kind <> 'show' and (tg_op = 'INSERT' or old.kind <> 'show') then
        return new;
      end if;
    elsif tg_table_name = 'control_shows' and tg_op = 'UPDATE' then
      -- A moved stamp is a changed output (0118): only equal stamps compare the whole output.
      if new.published_ver is not distinct from old.published_ver then
        if new.published_head is not distinct from old.published_head
           and new.output is not distinct from old.output
           and new.panel is not distinct from old.panel
           and new.title is not distinct from old.title
           and new.profile is not distinct from old.profile
           and new.bindings is not distinct from old.bindings
           and new.collections is not distinct from old.collections
           and public.production_sources_unpaused(new.sources) is not distinct from public.production_sources_unpaused(old.sources) then
          return new; -- a source's Pause or Resume, or nothing at all
        end if;
      end if;
    end if;

    -- The switch is read last, so a write that passes for any other reason never reads it.
    if not public.production_copies_on() then exit decide; end if;
    raise exception 'Reload this page to edit' using errcode = 'P0001',
      hint = 'This page was opened before an update. Takes still work; reload it to edit the production.';
  end;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.production_authoring_guard() from public, anon, authenticated;

create or replace trigger control_shows_production_authoring_guard
  before insert or delete or update of output, panel, title, profile, bindings, sources, collections, published_head on public.control_shows
  for each row execute function public.production_authoring_guard();

-- 0126's guard; a changed head is a change.
create or replace function public.control_shows_team_designs_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid := case when tg_op = 'DELETE' then old.id else new.id end;
  v_claims jsonb;
begin
  -- Every pass returns the row it was given, never a copy: a copy of a 5 MB output costs a publish
  -- tens of milliseconds (#2616). A marked page leaves at the third test, before any comparison.
  if nullif(current_setting('request.headers', true), '') is not null then
    begin
      v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    exception when others then
      v_claims := null;
    end;
    if coalesce(v_claims->>'role', '') = 'authenticated'
       and not public.control_team_designs_marked()
       and public.control_team_record_split(v_id)
       and not (tg_op = 'UPDATE'
                and new.published_head is not distinct from old.published_head
                and new.output is not distinct from old.output
                and new.panel is not distinct from old.panel
                and new.title is not distinct from old.title
                and new.profile is not distinct from old.profile
                and new.bindings is not distinct from old.bindings
                and new.collections is not distinct from old.collections
                and public.production_sources_unpaused(new.sources) is not distinct from public.production_sources_unpaused(old.sources)) then
      raise exception 'Reload this page to edit' using errcode = 'P0001',
        hint = 'This page was opened before an update. Takes still work; reload it to edit the production.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.control_shows_team_designs_guard() from public, anon, authenticated;

create or replace trigger control_shows_team_designs_guard
  before insert or delete or update of output, panel, title, profile, bindings, sources, collections, published_head on public.control_shows
  for each row execute function public.control_shows_team_designs_guard();

-- Self-check: CALL it (supabase/AGENTS.md). Always: the firing order and that each of the four
-- triggers names published_head (b_output does not). Where an account exists, on throwaway rows
-- undone by a sentinel the block catches: a head-only write stamps, skips and refuses as 0118's
-- output writes do; an output write is stamped from output as before; with two accounts, a head-only
-- publish stamps its publisher as the audio owner and a heartbeat does not; an unmarked signed-in
-- head-only write is refused by the 0115 guard and, on a split team record, by the 0126 guard.
do $$
declare
  v_order  text[];
  v_cols   text[];
  v_name   text;
  v_users  uuid[];
  v_owner  uuid;
  v_show   uuid := '00000000-0132-4000-8000-000000000001';
  v_team   uuid := '00000000-0132-4000-8000-000000000002';
  v_tp     uuid := '00000000-0132-4000-8000-000000000003';
  v_r1     bigint;
  v_r2     bigint;
  v_rev    bigint;
  v_n      int;
  v_got    jsonb;
  v_err    text;
  v_stamp  uuid;
  v_at     timestamptz;
  v_names  text[];
  v_split  jsonb;
  v_bare   text := '{"accept":"application/json"}';
  v_copies text := '{"accept":"application/json","x-noacg-production-copies":"1"}';
  v_both   text := '{"accept":"application/json","x-noacg-production-copies":"1","x-noacg-team-designs":"1"}';
begin
  select array_agg(t.tgname::text order by t.tgname collate "C") into v_order
    from pg_trigger t
   where t.tgrelid = 'public.control_shows'::regclass and not t.tgisinternal
     and t.tgname in ('control_publication_guard_ab_head', 'control_publication_guard_b_output', 'control_shows_production_authoring_guard',
                      'control_shows_team_designs_guard', 'control_stamp_audio_owner');
  if v_order is distinct from array['control_publication_guard_ab_head', 'control_publication_guard_b_output', 'control_shows_production_authoring_guard',
                                    'control_shows_team_designs_guard', 'control_stamp_audio_owner'] then
    raise exception '0132: the five triggers, whose names set the firing order (head guard, b_output, the guards, the stamp), are %', v_order;
  end if;
  foreach v_name in array v_order loop
    select array_agg(a.attname::text) into v_cols
      from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr::int2[])
     where t.tgrelid = 'public.control_shows'::regclass and t.tgname = v_name;
    if (v_name = 'control_publication_guard_b_output') = ('published_head' = any (coalesce(v_cols, '{}'))) then
      raise exception '0132: trigger % fires on %', v_name, v_cols;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.control_publication_guard_output()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.production_authoring_guard()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.control_shows_team_designs_guard()', 'EXECUTE') then
    raise exception '0132: a client role can call a guard';
  end if;

  select array_agg(u.id) into v_users from (select id from auth.users order by created_at limit 2) u;
  if v_users is null then
    raise notice '0132 self-check skipped: no account on this instance';
    return;
  end if;
  v_owner := v_users[1];
  begin
    insert into public.system_settings (key, value) values ('auto_publish', '{"on": false}')
    on conflict (key) do update set value = excluded.value;
    insert into public.system_settings (key, value) values ('production_copies', '{"on": false}')
    on conflict (key) do update set value = excluded.value;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    insert into public.documents (id, user_id, kind, body) values (v_show, v_owner, 'show', '{"name":"a"}');
    select d.rev into v_r1 from public.documents d where d.id = v_show;
    insert into public.control_shows (id, owner_id, title, output, published_head)
    values (v_show, v_owner, '0132 self-check',
            jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 1, 'h', 'h1', 'r', v_r1)),
            jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 1, 'h', 'h1', 'r', v_r1)));

    -- A newer save, published by its head alone: both stamps move.
    update public.documents set body = '{"name":"b"}' where id = v_show;
    select d.rev into v_r2 from public.documents d where d.id = v_show;
    update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 2, 'h', 'h2', 'r', v_r2)) where id = v_show;
    select s.published_rev, s.published_ver into v_rev, v_got from public.control_shows s where s.id = v_show;
    if v_rev is distinct from v_r2 or v_got->>'h' is distinct from 'h2' then
      raise exception '0132: a head-only publish stamped % at revision %', v_got, v_rev;
    end if;

    -- An older revision after it: skipped, nothing written.
    update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 3, 'h', 'h1', 'r', v_r1)) where id = v_show;
    get diagnostics v_n = row_count;
    select s.published_ver into v_got from public.control_shows s where s.id = v_show;
    if v_n <> 0 or v_got->>'h' is distinct from 'h2' or (select s.published_head->'ver'->>'h' from public.control_shows s where s.id = v_show) is distinct from 'h2' then
      raise exception '0132: an older head replaced a newer one';
    end if;

    -- A revision the record does not have: refused.
    v_err := null;
    begin
      update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 3, 'h', 'h3', 'r', v_r2 + 1000)) where id = v_show;
    exception when raise_exception then v_err := sqlerrm;
    end;
    if v_err is distinct from 'This publication names a save that does not exist' then
      raise exception '0132: a head naming a future revision answered %', coalesce(v_err, 'no refusal');
    end if;

    -- A head with no stamp: lands, no stamp moves.
    update public.control_shows set published_head = '{"v":1}' where id = v_show;
    select s.published_rev, s.published_ver into v_rev, v_got from public.control_shows s where s.id = v_show;
    if v_rev is distinct from v_r2 or v_got->>'h' is distinct from 'h2' then raise exception '0132: a head with no stamp moved the stamps'; end if;

    -- No revision, switch on: refused with the words. Switch off: lands and clears the revision.
    update public.system_settings set value = '{"on": true}' where key = 'auto_publish';
    v_err := null;
    begin
      update public.control_shows set published_head = '{"v":1,"ver":{"n":4,"h":"h4"}}' where id = v_show;
    exception when raise_exception then v_err := sqlerrm;
    end;
    if v_err is distinct from 'Reload this page to edit' then
      raise exception '0132: an unversioned head with the switch on answered %', coalesce(v_err, 'no refusal');
    end if;
    update public.system_settings set value = '{"on": false}' where key = 'auto_publish';
    update public.control_shows set published_head = '{"v":1,"ver":{"n":4,"h":"h4"}}' where id = v_show;
    select s.published_rev, s.published_ver into v_rev, v_got from public.control_shows s where s.id = v_show;
    if v_rev is not null or v_got->>'h' is distinct from 'h4' then raise exception '0132: an unversioned head left a revision claim'; end if;

    -- An output write is stamped from output, as before; head and output together land as one.
    update public.control_shows set output = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 5, 'h', 'h5', 'r', v_r2)) where id = v_show;
    select s.published_rev, s.published_ver into v_rev, v_got from public.control_shows s where s.id = v_show;
    if v_rev is distinct from v_r2 or v_got->>'h' is distinct from 'h5' then raise exception '0132: an output write stamped % at revision %', v_got, v_rev; end if;
    update public.control_shows
       set output = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 6, 'h', 'h6', 'r', v_r2)),
           published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 6, 'h', 'h6', 'r', v_r2))
     where id = v_show;
    select s.published_rev, s.published_ver into v_rev, v_got from public.control_shows s where s.id = v_show;
    if v_rev is distinct from v_r2 or v_got->>'h' is distinct from 'h6' then raise exception '0132: a publish in parts stamped % at revision %', v_got, v_rev; end if;

    -- The audio owner: a head-only publish stamps who published it; a heartbeat does not.
    if v_users[2] is not null then
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_users[2], 'role', 'authenticated')::text, true);
      update public.control_shows set output_seen_at = now() where id = v_show;
      select s.audio_owner_id into v_stamp from public.control_shows s where s.id = v_show;
      if v_stamp is distinct from v_owner then raise exception '0132: a heartbeat moved the audio owner'; end if;
      update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 7, 'h', 'h7', 'r', v_r2)) where id = v_show;
      select s.audio_owner_id into v_stamp from public.control_shows s where s.id = v_show;
      if v_stamp is distinct from v_users[2] then raise exception '0132: a head-only publish stamped audio owner %', v_stamp; end if;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    else
      raise notice '0132 audio owner check skipped: needs two accounts on this instance';
    end if;

    -- The 0115 guard, switch on: an unmarked signed-in head write is refused, whether it moves the
    -- stamp or only the content; a marked one lands.
    update public.system_settings set value = '{"on": true}' where key = 'production_copies';
    perform set_config('request.headers', v_bare, true);
    foreach v_name in array array['moved', 'kept'] loop
      v_err := null;
      begin
        update public.control_shows
           set published_head = case v_name when 'moved' then jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 8, 'h', 'h8', 'r', v_r2))
                                            else published_head || '{"cues":[]}' end
         where id = v_show;
      exception when raise_exception then v_err := sqlerrm;
      end;
      if v_err is distinct from 'Reload this page to edit' then
        raise exception '0132: an unmarked head write (stamp %) answered %', v_name, coalesce(v_err, 'no refusal');
      end if;
    end loop;
    perform set_config('request.headers', v_copies, true);
    update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 8, 'h', 'h8', 'r', v_r2)) where id = v_show;
    get diagnostics v_n = row_count;
    if v_n <> 1 then raise exception '0132: a marked head write was refused'; end if;

    -- The 0126 guard: on a split team record, an unmarked head write is refused; a marked one lands.
    insert into public.teams (id, name, owner_id) values (v_team, '0132 self-check', v_owner);
    insert into public.team_members (team_id, user_id, display_name, role) values (v_team, v_owner, 'self-check', 'owner') on conflict do nothing;
    if not public.is_suspended() then
      perform set_config('request.headers', v_both, true);
      insert into public.team_productions (id, team_id, doc, updated_by)
      values (v_tp, v_team, '{"name":"w","graphics":[{"id":"g1","template":{"html":"<p>a</p>"}}],"cues":[]}', v_owner);
      v_names := public.team_designs_put(v_tp, '[{"html":"<p>a</p>"}]');
      v_split := jsonb_build_object('name', 's', 'cues', '[]'::jsonb, 'graphics', jsonb_build_array(jsonb_build_object('id', 'g1', 'designRef', v_names[1])));
      insert into public.system_settings (key, value) values ('team_designs', '{"on": true}')
      on conflict (key) do update set value = excluded.value;
      select p.updated_at into v_at from public.team_productions p where p.id = v_tp;
      v_got := public.team_production_store(v_tp, v_at, v_split);
      if v_got->>'saved' <> 'true' or not public.control_team_record_split(v_tp) then
        raise exception '0132: the team record did not split (%)', v_got;
      end if;
      select p.rev into v_rev from public.team_productions p where p.id = v_tp;
      insert into public.control_shows (id, owner_id, team_id, title, output, published_head)
      values (v_tp, v_owner, v_team, '0132 self-check team',
              jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 1, 'h', 't1', 'r', v_rev)),
              jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 1, 'h', 't1', 'r', v_rev)));
      perform set_config('request.headers', v_copies, true);
      v_err := null;
      begin
        update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 2, 'h', 't2', 'r', v_rev)) where id = v_tp;
      exception when raise_exception then v_err := sqlerrm;
      end;
      if v_err is distinct from 'Reload this page to edit' then
        raise exception '0132: an unmarked head write on a split team record answered %', coalesce(v_err, 'no refusal');
      end if;
      perform set_config('request.headers', v_both, true);
      update public.control_shows set published_head = jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 2, 'h', 't2', 'r', v_rev)) where id = v_tp;
      select s.published_ver into v_got from public.control_shows s where s.id = v_tp;
      if v_got->>'h' is distinct from 't2' then raise exception '0132: a marked head write on a split team record answered %', v_got; end if;
    else
      raise notice '0132 team designs check skipped: the account is suspended';
    end if;

    raise exception 'self-check-done';
  exception when raise_exception then
    if sqlerrm <> 'self-check-done' then raise; end if;
  end;
  perform set_config('request.headers', '', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
