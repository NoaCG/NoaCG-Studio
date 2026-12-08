-- live-path change: control_typed_follow_write replaced with the same signature and grants; before a write it reads control_shows.panel and writes nothing for an envelope made for another schema than the published one
--
-- A RE-IMPORT WITH A NEW SCHEMA STOPS THE SERVER'S TYPED FOLLOW (#3278, item 3).
--
-- A marked Take (0139) carries the envelope the graphic airs, and that envelope carries the content
-- hash of the data schema it was made for (`typed.schema`, model/ografTyped.ts `describeOgraf`).
-- If the graphic is re-imported with a new schema while its cue is on air, the page refuses the
-- envelope ("made for another version", `typedValuesFault`), but 0139's follow kept writing values
-- into it, checked against the nodes in the old mark.
--
-- Every publish now writes each graphic's declared schema hash on its panel entry (`typedSchema`,
-- control/hostedControl.ts `buildPanelSpec`; null for a graphic that takes no typed data, no key
-- for a declaration that build cannot read, such as a later version). Here the
-- follow reads it: an entry whose `typedSchema` is not the envelope's schema writes nothing for
-- that graphic, as a value its node refuses writes nothing. The mark needs no change, since the
-- envelope already carries its schema.
--
-- ONE WRITER. A marked command stays the server's and no page's, as in 0139; the server writes
-- nothing for it now, and the page says why (its pass refuses the envelope). Nobody writes until a
-- new Take, which carries an envelope of the new schema. The graphic stays listed, so a publish
-- that puts the same schema back resumes the follow at the next tree write or output beat (0142).
-- An entry without the key (a publish by an older build, or an additive publish that left an
-- existing entry as it was) is followed as before.
--
-- Between a re-import and its publish the panel still names the old schema: the follow goes on
-- against the declaration the outputs render. A Take made in that gap carries an envelope of the
-- new schema, which the outputs do not render yet either; the server writes nothing for it until
-- the publish lands, then follows it at the next tree write or beat (#3287).
--
-- COST. The panel is read only when a listed graphic owes a write, once per call: a call that owes
-- nothing reads what 0139's did.
--
-- Revert: put back 0139's control_typed_follow_write. Pages keep writing `typedSchema`, which
-- nothing else reads.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The follow, with the published schema's check ──────────────────────────────────────────
create or replace function public.control_typed_follow_write(p_show uuid, p_before jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_lock text := current_setting('lock_timeout');
  v_tree jsonb;
  v_bindings jsonb;
  v_panel jsonb;
  v_entry jsonb;
  v_live jsonb;
  v_follow record;
  v_base record;
  v_report jsonb;
  v_env jsonb;
  v_recent integer;
  v_written integer := 0;
  v_id bigint;
  v_seq bigint;
  v_msg jsonb;
begin
  if not exists (select 1 from public.production_typed_follows f where f.show_id = p_show) then
    return 0;
  end if;
  begin
    -- The head first, as every command takes it: whatever committed before is in the log below.
    perform set_config('lock_timeout', '250ms', true);
    select h.live into v_live from public.control_heads h where h.show_id = p_show for update;
    if not found then
      perform set_config('lock_timeout', v_lock, true);
      return 0;
    end if;
    select s.data, s.bindings into v_tree, v_bindings from public.control_shows s where s.id = p_show;
    for v_follow in
      select f.graphic, f.event_id from public.production_typed_follows f
       where f.show_id = p_show
       order by f.graphic
    loop
      select e.id, e.seq, e.msg into v_base
        from public.control_events e
       where e.show_id = p_show and e.id >= v_follow.event_id and e.graphic = v_follow.graphic
         and (e.msg->>'t' = 'stop' or (e.msg->>'t' = 'update' and (e.msg ? 'typed' or not e.msg ? 'src')))
       order by e.id desc
       limit 1;
      if v_base.id is null or v_base.msg->>'t' is distinct from 'update'
         or v_base.msg->'follow'->'v' is distinct from '1'::jsonb or v_base.msg->'typed'->>'kind' is distinct from 'values' then
        -- Ended, or handed back to a page: nothing to follow until the next marked command.
        delete from public.production_typed_follows f where f.show_id = p_show and f.graphic = v_follow.graphic;
        continue;
      end if;
      if v_base.id <> v_follow.event_id then
        update public.production_typed_follows f set event_id = v_base.id
         where f.show_id = p_show and f.graphic = v_follow.graphic;
      end if;
      -- An output that read past this command and does not say it airs typed data did not take it.
      v_report := v_live->v_follow.graphic;
      if jsonb_typeof(v_report->'seq') = 'number' and v_base.seq is not null
         and (v_report->>'seq')::bigint >= v_base.seq and not coalesce(v_report->'state' ? 'typed', false) then
        continue;
      end if;
      v_env := public.control_typed_follow_values(v_base.msg, v_tree, v_bindings->v_follow.graphic);
      if v_env is null then continue; end if;
      -- 0143: an envelope made for another schema than the graphic's published declaration is
      -- not written, as the page refuses it (`typedValuesFault`). The graphic stays listed, so a
      -- publish of the same schema again resumes it; an entry without the key (published by an
      -- older build) is followed as before. The panel is read once, and only when a write is due.
      if v_panel is null then
        select coalesce(s.panel, '[]'::jsonb) into v_panel from public.control_shows s where s.id = p_show;
      end if;
      v_entry := null;
      if jsonb_typeof(v_panel) = 'array' then
        select p.value into v_entry from jsonb_array_elements(v_panel) p
         where p.value->>'name' = v_follow.graphic limit 1;
      end if;
      if jsonb_typeof(v_entry) = 'object' and v_entry ? 'typedSchema'
         and v_entry->'typedSchema' is distinct from v_base.msg->'typed'->'schema' then
        continue;
      end if;
      if v_recent is null then
        -- The cap as a send counts it (0130): the last 51 command rows, renderer reports aside,
        -- and the calling tree write's native rows still to come.
        select count(*) into v_recent
          from (select e.created_at from public.control_events e
                 where e.show_id = p_show and e.msg->>'t' is distinct from 'live'
                 order by e.id desc limit 51) t
         where t.created_at > now() - interval '5 seconds';
        if p_before is not null then
          v_recent := v_recent + (select count(*)::integer from jsonb_object_keys(public.production_data_changes(v_tree, p_before, v_bindings)));
        end if;
      end if;
      if v_recent + 1 > 50 then exit; end if;
      v_msg := jsonb_build_object('t', 'update', 'data', '{}'::jsonb, 'typed', v_env, 'follow', v_base.msg->'follow', 'src', 'follow');
      -- Numbered from the head this already holds, as control_events_seq numbers a row, so the
      -- insert takes no lock after the head's (a Take holds the head, never the show row).
      update public.control_heads h
         set seq = h.seq + 1,
             graphics = public.control_head_effect(h.graphics, v_follow.graphic, v_msg, 'legacy', 0),
             updated_at = now()
       where h.show_id = p_show
       returning h.seq into v_seq;
      insert into public.control_events (show_id, graphic, msg, seq, created_at)
        values (p_show, v_follow.graphic, v_msg, v_seq, clock_timestamp())
        returning public.control_events.id into v_id;
      update public.production_typed_follows f set event_id = v_id
       where f.show_id = p_show and f.graphic = v_follow.graphic;
      v_recent := v_recent + 1;
      v_written := v_written + 1;
    end loop;
    perform set_config('lock_timeout', v_lock, true);
    return v_written;
  exception when others then
    -- The subtransaction's writes and its lock_timeout are undone with it.
    return 0;
  end;
end $$;
revoke execute on function public.control_typed_follow_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.control_typed_follow_write(uuid, jsonb) to service_role;

-- ── 2. Prove it, or refuse to apply: CALL it ───────────────────────────────────────────────────
-- On a throwaway production, through 0139's and 0142's triggers: a published schema that is the
-- envelope's follows; another stops it, a beat included; the same one again resumes it; an entry
-- from an older build follows. Every row is undone by the passing raise.
do $$
declare
  v_owner uuid;
  v_show uuid := gen_random_uuid();
  v_take jsonb := '{"t":"update","data":{},"typed":{"v":1,"kind":"values","standard":"c","schema":"s","values":{"f0":"Anna","f1":1}},"follow":{"v":1,"nodes":{"f1":{"type":"integer","minimum":0}}}}';
  v_got jsonb;
  v_follows integer;
begin
  if has_function_privilege('anon', 'public.control_typed_follow_write(uuid,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.control_typed_follow_write(uuid,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.control_typed_follow_write(uuid,jsonb)', 'execute') then
    raise exception '0143 self-check failed: the grants are not as declared';
  end if;
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0143 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title, data, bindings, panel)
      values (v_show, v_owner, '0143 self-check', '{"m":{"s":1}}'::jsonb, '{"Hair":{"f1":"m.s"}}'::jsonb,
              '[{"name":"Other","typedSchema":"s"},{"name":"Hair","typedSchema":"s"}]'::jsonb);
    insert into public.control_heads (show_id) values (v_show);
    -- The marked Take: 0139's commands trigger lists its graphic.
    insert into public.control_events (show_id, graphic, msg) values (v_show, 'Hair', v_take);
    -- (a) The published schema is the envelope's: the follow writes.
    update public.control_shows s set data = '{"m":{"s":2}}'::jsonb where s.id = v_show;
    select e.msg into v_got from public.control_events e
     where e.show_id = v_show and e.msg->>'src' = 'follow' order by e.id desc limit 1;
    if v_got->'typed'->'values' is distinct from '{"f0":"Anna","f1":2}'::jsonb then
      raise exception '0143 self-check failed: a follow of the published schema did not write (%)', v_got;
    end if;
    -- (b) The graphic is re-imported with a new schema and published: nothing more, on a tree write
    --     or on an output's beat, and the graphic stays listed.
    update public.control_shows s set panel = '[{"name":"Other","typedSchema":"s"},{"name":"Hair","typedSchema":"s2"}]'::jsonb where s.id = v_show;
    update public.control_shows s set data = '{"m":{"s":3}}'::jsonb where s.id = v_show;
    update public.control_shows s set output_seen_at = now() where s.id = v_show;
    if public.control_typed_follow_write(v_show, null) <> 0 then
      raise exception '0143 self-check failed: a direct follow wrote for another schema';
    end if;
    select count(*) into v_follows from public.control_events e where e.show_id = v_show and e.msg->>'src' = 'follow';
    if v_follows <> 1 or not exists (select 1 from public.production_typed_follows f where f.show_id = v_show and f.graphic = 'Hair') then
      raise exception '0143 self-check failed: a follow wrote for another schema, or left the list (% rows)', v_follows;
    end if;
    -- A graphic that takes no typed data any more stops it too.
    update public.control_shows s set panel = '[{"name":"Hair","typedSchema":null}]'::jsonb where s.id = v_show;
    if public.control_typed_follow_write(v_show, null) <> 0 then
      raise exception '0143 self-check failed: a follow wrote for a graphic that takes no typed data';
    end if;
    -- (c) A publish of the same schema again resumes it with the newest value.
    update public.control_shows s set panel = '[{"name":"Hair","typedSchema":"s"}]'::jsonb where s.id = v_show;
    if public.control_typed_follow_write(v_show, null) <> 1 then
      raise exception '0143 self-check failed: the same schema again did not resume the follow';
    end if;
    select e.msg into v_got from public.control_events e
     where e.show_id = v_show and e.msg->>'src' = 'follow' order by e.id desc limit 1;
    if v_got->'typed'->'values' is distinct from '{"f0":"Anna","f1":3}'::jsonb then
      raise exception '0143 self-check failed: the resumed follow wrote %', v_got;
    end if;
    -- (d) An entry an older build published, and no entry at all: followed as before.
    update public.control_shows s set panel = '[{"name":"Hair"}]'::jsonb, data = '{"m":{"s":4}}'::jsonb where s.id = v_show;
    update public.control_shows s set panel = '[]'::jsonb, data = '{"m":{"s":5}}'::jsonb where s.id = v_show;
    if (select count(*) from public.control_events e where e.show_id = v_show and e.msg->>'src' = 'follow') <> 4 then
      raise exception '0143 self-check failed: an entry without the schema was not followed';
    end if;
    raise exception '0143 self-check passed';
  exception when others then
    if sqlerrm <> '0143 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
