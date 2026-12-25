-- live-path change: control_output_report_seq's body replaced, signature and grants unchanged
--
-- A REPLACED PACKAGE'S LATE REPORT IS REFUSED WHERE IT IS STORED (#1784, item 2).
--
-- An output that mounts an imported OGraf package again (its reload, a re-cue after the package
-- stopped answering) names the instance it replaced: `state.ograf.was`. A report the old instance
-- had on its way can still arrive after that. An open production page refuses it (`acceptOutcome`,
-- src/control/ografOutcome.ts), but the stored last report took it, so a page loaded afterwards
-- showed the old instance's line until the next report, and so did the output's own recovery.
--
-- Here the stored report of a graphic keeps the instances it has been told are replaced, newest 16,
-- beside its data (`replaced`), across reports and outputs. A report from one of them is not stored
-- and adds no row to the log: the answer to the output is the same as before (nothing).
--
-- What does not change: any report without `state.ograf`, so every NoaCG graphic and every graphic
-- exported before today; the numbering, the epoch rule, the locks and their waits, the errors and
-- the grants. A reader of the stored report meets one more key, which none reads.
--
-- Two older report functions write the same shape for pages from before the numbered log (0022,
-- 0033). No such page mounts an imported package, so they stay as they are.
--
-- Revert: restore 0071's control_output_report_seq.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The report ──────────────────────────────────────────────────────────────────────────────
create or replace function public.control_output_report_seq(
  p_output_slug text, p_graphic text, p_data jsonb, p_state jsonb, p_seq bigint, p_event bigint, p_epoch uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_show uuid;
  v_owner uuid;
  v_entry jsonb;
  v_prev bigint;
  v_epoch uuid;
  v_was jsonb;
  v_instance text;
  v_named text;
  v_replaced jsonb;
  v_late boolean;
begin
  select s.id, s.owner_id into v_show, v_owner
    from public.control_shows s where s.output_slug = p_output_slug and p_output_slug is not null;
  if v_show is null then raise exception 'unknown output page'; end if;
  if public.feature_denied_for(v_owner, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;
  if coalesce(p_graphic, '') = '' then raise exception 'not a control command'; end if;
  -- 1 s, as the send's: below a page's 1.5 s attempt, so a report is never left waiting unseen.
  perform set_config('lock_timeout', '1000', true);
  perform 1 from public.control_shows s where s.id = v_show for key share;
  if not found then raise exception 'unknown output page'; end if;
  insert into public.control_heads (show_id) values (v_show) on conflict (show_id) do nothing;
  select h.seq, h.epoch, h.live->p_graphic into v_prev, v_epoch, v_was from public.control_heads h where h.show_id = v_show for update;
  perform set_config('lock_timeout', '250ms', true);

  -- 0193: a foreign package's late word. `replaced` is read before this report adds to it, as the
  -- page's own fold does (src/control/ografOutcome.ts `acceptOutcome`).
  v_replaced := case when jsonb_typeof(v_was->'replaced') = 'array' then v_was->'replaced' else '[]'::jsonb end;
  if jsonb_typeof(p_state->'ograf') = 'object' and p_state->'ograf'->>'i' ~ '^[0-9a-f]{1,32}$' then
    v_instance := p_state->'ograf'->>'i';
    v_named := p_state->'ograf'->>'was';
  end if;
  v_late := v_instance is not null and v_replaced ? v_instance;
  if v_named ~ '^[0-9a-f]{1,32}$' and v_named <> v_instance and not v_replaced ? v_named then
    v_replaced := v_replaced || to_jsonb(v_named);
    -- The newest 16: only a recent instance can still have a report on its way.
    if jsonb_array_length(v_replaced) > 16 then v_replaced := v_replaced - 0; end if;
  end if;
  if v_late then
    -- What it says it replaced is kept even so: after two reloads whose reports arrive out of order
    -- the oldest instance is refused too. Nothing else of it is stored, and no row is logged.
    if v_replaced <> v_was->'replaced' then
      update public.control_heads h
         set live = jsonb_set(h.live, array[p_graphic, 'replaced'], v_replaced), updated_at = now()
       where h.show_id = v_show;
    end if;
    return;
  end if;

  v_entry := jsonb_build_object(
    'data', coalesce(p_data, '{}'::jsonb),
    'state', p_state,
    'at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  if p_seq is not null and p_epoch is not null and p_epoch = v_epoch then
    v_entry := v_entry || jsonb_build_object('seq', least(p_seq, v_prev));
  end if;
  if p_event is not null then v_entry := v_entry || jsonb_build_object('event', p_event); end if;
  if v_replaced <> '[]'::jsonb then v_entry := v_entry || jsonb_build_object('replaced', v_replaced); end if;
  update public.control_heads h
     set seq = v_prev + 1,
         live = jsonb_set(case when jsonb_typeof(h.live) = 'object' then h.live else '{}'::jsonb end,
                          array[p_graphic], v_entry),
         updated_at = now()
   where h.show_id = v_show;
  insert into public.control_events (show_id, graphic, msg, seq, created_at)
    values (v_show, p_graphic, jsonb_build_object('t', 'live', 'data', p_data, 'state', p_state), v_prev + 1, clock_timestamp());
end $$;
grant execute on function public.control_output_report_seq(text, text, jsonb, jsonb, bigint, bigint, uuid) to anon, authenticated;

-- ── 2. Self-check ──────────────────────────────────────────────────────────────────────────────
-- supabase/AGENTS.md: CALL the thing, in a block that is always rolled back.
do $$
declare
  v_user uuid := gen_random_uuid();
  v_show uuid := '00000000-0193-4000-8000-000000000193';
  v_slug text;
  v_live jsonb;
  v_rows int;
  v_seq bigint;
begin
  if not has_function_privilege('anon', 'public.control_output_report_seq(text,text,jsonb,jsonb,bigint,bigint,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_output_report_seq(text,text,jsonb,jsonb,bigint,bigint,uuid)', 'execute') then
    raise exception '0193 self-check failed: the output lost its grant';
  end if;
  begin
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '0193-self-check@noacg.invalid');
    exception when others then
      raise notice '0193 self-check: no throwaway account could be made (%), skipping the behavioural half', sqlerrm;
      return;
    end;
    insert into public.control_shows (id, owner_id, title) values (v_show, v_user, '0193 self-check')
      returning output_slug into v_slug;
    insert into public.control_heads (show_id) values (v_show);
    if public.feature_denied_for(v_user, 'control.hosted') then
      raise notice '0193 self-check: hosted control is switched off on this instance, skipping the behavioural half';
      raise exception '0193 self-check passed';
    end if;

    -- Instance a1, then b2 which replaced it, then c3 which replaced b2.
    perform public.control_output_report_seq(v_slug, 'Package', '{}', '{"ograf":{"i":"a1","on":true}}', null, null, null);
    perform public.control_output_report_seq(v_slug, 'Package', '{}', '{"ograf":{"i":"c3","was":"b2","on":false}}', null, null, null);
    select h.live, h.seq into v_live, v_seq from public.control_heads h where h.show_id = v_show;
    select count(*) into v_rows from public.control_events e where e.show_id = v_show;
    if v_live #>> '{Package,state,ograf,i}' <> 'c3' or v_live #> '{Package,replaced}' <> '["b2"]'::jsonb or v_rows <> 2 then
      raise exception '0193 self-check failed: the replaced instance was not kept (%)', v_live;
    end if;

    -- b2 late, naming a1: refused, no row and no number; a1 is refused from then on too.
    perform public.control_output_report_seq(v_slug, 'Package', '{"f0":"old"}', '{"ograf":{"i":"b2","was":"a1","on":true}}', null, null, null);
    perform public.control_output_report_seq(v_slug, 'Package', '{"f0":"older"}', '{"ograf":{"i":"a1","on":true}}', null, null, null);
    if (select h.live #- '{Package,replaced}' from public.control_heads h where h.show_id = v_show) <> v_live #- '{Package,replaced}'
       or (select h.live #> '{Package,replaced}' from public.control_heads h where h.show_id = v_show) <> '["b2","a1"]'::jsonb
       or (select h.seq from public.control_heads h where h.show_id = v_show) <> v_seq
       or (select count(*) from public.control_events e where e.show_id = v_show) <> v_rows then
      raise exception '0193 self-check failed: a late report was stored';
    end if;

    -- The current instance reports on, and another output's instance, with the list kept.
    perform public.control_output_report_seq(v_slug, 'Package', '{"f0":"new"}', '{"ograf":{"i":"c3","was":"b2","on":true}}', null, null, null);
    perform public.control_output_report_seq(v_slug, 'Package', '{"f0":"new"}', '{"ograf":{"i":"d4","on":true}}', null, null, null);
    select h.live into v_live from public.control_heads h where h.show_id = v_show;
    if v_live #>> '{Package,state,ograf,i}' <> 'd4' or v_live #> '{Package,replaced}' <> '["b2","a1"]'::jsonb then
      raise exception '0193 self-check failed: a current report was refused (%)', v_live;
    end if;

    -- A NoaCG graphic's report is stored exactly as before, a package's odd ids never kept.
    perform public.control_output_report_seq(v_slug, 'Card', '{"f0":"x"}', '{"groups":{}}', null, 7, null);
    perform public.control_output_report_seq(v_slug, 'Odd', '{}', '{"ograf":{"i":"zz!","was":["b2"]}}', null, null, null);
    perform public.control_output_report_seq(v_slug, 'None', '{}', null, null, null, null);
    select h.live into v_live from public.control_heads h where h.show_id = v_show;
    if (v_live->'Card') - 'at' <> '{"data":{"f0":"x"},"state":{"groups":{}},"event":7}'::jsonb
       or v_live->'Odd' ? 'replaced' or not v_live ? 'None' then
      raise exception '0193 self-check failed: an ordinary report changed (%)', v_live;
    end if;

    raise exception '0193 self-check passed';
  exception when others then
    if sqlerrm <> '0193 self-check passed' then raise; end if;
  end;
end $$;
