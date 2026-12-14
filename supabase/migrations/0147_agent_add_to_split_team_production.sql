-- ADD TO A TEAM PRODUCTION WHOSE DESIGNS ARE KEPT APART - `noacg save a --production <team
-- production>` for a record in 0126's split form (#3545), the half 0146 (#3451) refused with NC422.
--
-- `agent_deliver_into_team_production` keeps its signature, definer, search_path and grant (service
-- role only); only its body is replaced. A whole record (doc_form null) takes 0146's path unchanged:
-- the same statements, through `team_production_save_v2`. A split record (doc_form 1) now takes the
-- studio's own split save, in the same transaction as the claim, the records and the receipts:
--
--   1. each added pool entry's `template` is stored once under its content name
--      (`team_designs_put`, the name the server computes, as for a page's put);
--   2. the entry carries `designRef: <name>` in place of `template`, appended after the record's
--      own entries (already `designRef`), the cues as 0146 places them;
--   3. the record is written through `team_production_store`, the compare-and-swap of a split record.
--
-- THE ACTOR AND THE MARK. As in 0146 the caller is the actor (`auth.uid()`) for the length of the
-- write, and the request's claims are put back after it. `team_production_store` also asks for the
-- designs mark (`x-noacg-team-designs: 1`, 0126) a page built for split records sends; the API is
-- such a writer, so the mark is merged into the request's headers for the same span and the headers
-- are put back after it, on an error too. The role in the claims stays `service_role`, so 0115's
-- authoring guard and 0126's read policy, which act on signed-in browser requests only, do not act.
--
-- REFUSALS, as 0146's: no such team production (NC404), a caller not in its team or suspended
-- (NC403), a token that moved since the API read it (NC409, before anything is written; a store
-- answering `saved: false` is NC409 too, never an overwrite). A record of a form this function does
-- not know (neither null nor 1) is refused with NC422, named. So is a split record while the
-- `team_designs` switch is off (the store answers `off`): the studio's whole save makes such a
-- record whole again, so the API still says to add in the studio; and a split record that names a
-- design it does not hold (the store answers `missing`), which a resend would meet again. A refusal after the put rolls the
-- put back with everything else; nothing here reads or writes the switch.
--
-- REPLAY as 0144 and 0146: the same operation, hash and key answers the first call's production.
--
-- Additive: one function body replaced, same signature and grants. Revert: 0146's body again. An
-- add made here leaves `designRef` entries and their design rows, which is any split record:
-- `team_production_unsplit` (0126) writes it back whole.
set lock_timeout = '2s';
set statement_timeout = '30s';

create or replace function public.agent_deliver_into_team_production(
  p_user_id uuid,
  p_key_id uuid,
  p_operation_id uuid,
  p_payload_hash text,
  p_graphics jsonb,
  p_production jsonb
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_answer     jsonb;
  v_production uuid;
  v_added      boolean;
  v_team       uuid;
  v_doc        jsonb;
  v_at         timestamptz;
  v_form       smallint;
  v_expected   timestamptz;
  v_cues       jsonb;
  v_claims     text;
  v_sub        text;
  v_headers    text;
  v_saved      jsonb;
  v_names      text[];
  v_entries    jsonb;
begin
  v_answer := public.agent_deliver_graphics(p_user_id, p_key_id, p_operation_id, p_payload_hash, p_graphics);
  if v_answer ->> 'outcome' = 'conflict' then
    return v_answer;
  end if;

  if v_answer ->> 'outcome' = 'replayed' then
    select d.production_id, coalesce(d.production_added, false) into v_production, v_added
      from public.agent_deliveries d
     where d.user_id = p_user_id and d.operation_id = p_operation_id and d.kind = 'graphic'
       and d.position is not null and d.production_id is not null
     limit 1;
    if v_production is null then
      return jsonb_build_object('outcome', 'conflict', 'ids', '[]'::jsonb);
    end if;
    return v_answer || jsonb_build_object('production', v_production, 'added', v_added);
  end if;

  if jsonb_typeof(p_production) is distinct from 'object'
     or (p_production ->> 'id') is null
     or jsonb_typeof(p_production -> 'expected') is distinct from 'string'
     or jsonb_typeof(p_production -> 'graphics') is distinct from 'array'
     or jsonb_typeof(p_production -> 'cues') is distinct from 'array'
     or jsonb_typeof(p_production -> 'updatedAt') is distinct from 'string' then
    raise exception 'agent_deliver_into_team_production: a production { id, expected, updatedAt, graphics, cues } is required';
  end if;
  v_production := (p_production ->> 'id')::uuid;
  v_expected := (p_production ->> 'expected')::timestamptz;

  select p.team_id, p.doc, p.updated_at, p.doc_form into v_team, v_doc, v_at, v_form
    from public.team_productions p where p.id = v_production for no key update;
  if v_team is null or jsonb_typeof(v_doc) is distinct from 'object'
     or coalesce(jsonb_typeof(v_doc -> 'graphics'), 'array') <> 'array'
     or coalesce(jsonb_typeof(v_doc -> 'cues'), 'array') <> 'array' then
    raise exception using errcode = 'NC404', message = 'agent_deliver_into_team_production: no such team production';
  end if;
  if not exists (select 1 from public.team_members m where m.team_id = v_team and m.user_id = p_user_id)
     or exists (select 1 from public.user_accounts a where a.user_id = p_user_id and a.state = 'suspended') then
    raise exception using errcode = 'NC403', message = 'agent_deliver_into_team_production: not a member of its team';
  end if;
  if v_form is not null and v_form <> 1 then
    raise exception using errcode = 'NC422', message = format('agent_deliver_into_team_production: a record of form %s', v_form);
  end if;
  if v_at is distinct from v_expected then
    raise exception using errcode = 'NC409', message = 'agent_deliver_into_team_production: the production moved';
  end if;

  v_cues := case
    when (p_production -> 'first') = 'true'::jsonb then (p_production -> 'cues') || coalesce(v_doc -> 'cues', '[]'::jsonb)
    else coalesce(v_doc -> 'cues', '[]'::jsonb) || (p_production -> 'cues')
  end;

  -- The caller is the actor for this one write, then the request's own claims (and headers) are back.
  v_claims := current_setting('request.jwt.claims', true);
  v_sub := current_setting('request.jwt.claim.sub', true);
  v_headers := current_setting('request.headers', true);

  if v_form is null then
    -- A whole record: 0146's path.
    v_doc := v_doc || jsonb_build_object(
      'graphics', coalesce(v_doc -> 'graphics', '[]'::jsonb) || (p_production -> 'graphics'),
      'cues', v_cues,
      'updatedAt', p_production -> 'updatedAt');
    perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id, 'role', 'service_role')::text, true);
    perform set_config('request.jwt.claim.sub', p_user_id::text, true);
    begin
      v_saved := public.team_production_save_v2(v_production, v_expected, v_doc);
    exception when others then
      perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
      perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
      raise;
    end;
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  else
    -- A split record: each new design stored under its content name, the entry naming it.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id, 'role', 'service_role')::text, true);
    perform set_config('request.jwt.claim.sub', p_user_id::text, true);
    perform set_config('request.headers',
      (coalesce(nullif(v_headers, ''), '{}')::jsonb || '{"x-noacg-team-designs":"1"}'::jsonb)::text, true);
    begin
      v_names := public.team_designs_put(v_production,
        coalesce((select jsonb_agg(g -> 'template' order by i)
                    from jsonb_array_elements(p_production -> 'graphics') with ordinality t(g, i)), '[]'::jsonb));
      select coalesce(jsonb_agg((g - 'template') || jsonb_build_object('designRef', v_names[i]) order by i), '[]'::jsonb)
        into v_entries
        from jsonb_array_elements(p_production -> 'graphics') with ordinality t(g, i);
      v_doc := v_doc || jsonb_build_object(
        'graphics', coalesce(v_doc -> 'graphics', '[]'::jsonb) || v_entries,
        'cues', v_cues,
        'updatedAt', p_production -> 'updatedAt');
      v_saved := public.team_production_store(v_production, v_expected, v_doc);
    exception when others then
      perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
      perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
      perform set_config('request.headers', coalesce(v_headers, ''), true);
      raise;
    end;
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
    perform set_config('request.headers', coalesce(v_headers, ''), true);
    if (v_saved -> 'off') = 'true'::jsonb then
      raise exception using errcode = 'NC422', message = 'agent_deliver_into_team_production: a split record while team designs are off';
    end if;
    if v_saved ? 'missing' then
      -- The record itself names a design it no longer holds: a resend fails the same way.
      raise exception using errcode = 'NC422', message = format('agent_deliver_into_team_production: the record names designs it does not hold: %s', v_saved -> 'missing');
    end if;
  end if;
  if v_saved ->> 'saved' is distinct from 'true' then
    raise exception using errcode = 'NC409', message = 'agent_deliver_into_team_production: the production moved';
  end if;

  update public.agent_deliveries d
     set production_id = v_production, production_added = true, updated_at = now()
   where d.user_id = p_user_id and d.operation_id = p_operation_id and d.kind = 'graphic'
     and d.position is not null;

  return v_answer || jsonb_build_object('production', v_production, 'added', true);
end;
$$;
revoke execute on function public.agent_deliver_into_team_production(uuid, uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agent_deliver_into_team_production(uuid, uuid, uuid, text, jsonb, jsonb) to service_role;

-- Self-check: the posture.
do $$
begin
  if has_function_privilege('anon', 'public.agent_deliver_into_team_production(uuid, uuid, uuid, text, jsonb, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_deliver_into_team_production(uuid, uuid, uuid, text, jsonb, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.agent_deliver_into_team_production(uuid, uuid, uuid, text, jsonb, jsonb)', 'execute') then
    raise exception '0147: only service_role may execute agent_deliver_into_team_production';
  end if;
end $$;

-- Self-check, the behaviour, against a real account and a throwaway team and team production:
-- a whole add as 0146's (the pool entry keeps its template, the record stays whole); then the record
-- split, and an add to it: with the switch on, the entry carries `designRef` (the design's content
-- name, its body the template) and no template, the record stays split, through the split save (a new
-- token, `updated_by` the caller), the claims and headers back after it; with the switch off, refused
-- with NC422 and the put rolled back (no design row, no claim, no record). A stale token on the split
-- record is refused with NC409 and leaves nothing. This block never writes the switch, so which split
-- branch runs follows the instance; the configured suite (e2e/configured/agent-access.spec.ts)
-- runs the switch-on branch on a local stack. Rolled back by a sentinel the block catches.
do $$
declare
  v_owner  uuid;
  v_team   uuid := '00000000-0147-4000-8000-0000000000bb';
  v_p      uuid := '00000000-0147-4000-8000-0000000000aa';
  v_op     uuid := '00000000-0147-4000-8000-000000000001';
  v_op2    uuid := '00000000-0147-4000-8000-000000000002';
  v_bad    uuid := '00000000-0147-4000-8000-000000000003';
  v_a      uuid := '00000000-0147-4000-8000-00000000000a';
  v_b      uuid := '00000000-0147-4000-8000-00000000000b';
  v_c      uuid := '00000000-0147-4000-8000-00000000000c';
  v_hash   text := repeat('e', 64);
  v_tmpl   jsonb := '{"name":"0147 Score","type":"lower-third","html":"<p>0147</p>"}';
  v_name   text;
  v_before jsonb;
  v_after  jsonb;
  v_at     timestamptz;
  v_at2    timestamptz;
  v_by     uuid;
  v_answer jsonb;
begin
  select u.id into v_owner from auth.users u
   where not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
   order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0147 add self-check skipped: no account that may save on this instance';
    return;
  end if;
  v_name := encode(extensions.digest(convert_to(v_tmpl::text, 'UTF8'), 'sha256'), 'hex');
  begin
    v_before := jsonb_build_object(
      'id', v_p, 'name', '0147 self-check', 'version', 2, 'updatedAt', '2026-12-01T10:00:00.000Z',
      'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-1', 'name', 'Strap', 'layer', 20, 'template', '{"html":"<p>1</p>"}'::jsonb)),
      'cues', jsonb_build_array(jsonb_build_object('id', 'cue-1', 'sourceId', 'pool-1', 'label', 'On air', 'values', '{}'::jsonb)));
    insert into public.teams (id, name, owner_id) values (v_team, '0147 self-check', v_owner);
    insert into public.team_members (team_id, user_id, display_name, role) values (v_team, v_owner, 'self-check', 'owner') on conflict do nothing;
    insert into public.team_productions (id, team_id, doc, updated_by, updated_at)
    values (v_p, v_team, v_before, null, '2026-12-01T10:00:00.000Z');
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    -- A whole record: 0146's add, the template kept in the entry.
    v_answer := public.agent_deliver_into_team_production(v_owner, null, v_op, v_hash,
      jsonb_build_array(jsonb_build_object('id', v_a, 'name', '0147 self-check A', 'body', jsonb_build_object('id', v_a))),
      jsonb_build_object('id', v_p, 'expected', '2026-12-01T10:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.001Z',
        'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-2', 'name', 'Score', 'layer', 21, 'graphicId', v_a, 'template', v_tmpl)),
        'cues', jsonb_build_array(jsonb_build_object('id', 'cue-2', 'sourceId', 'pool-2', 'label', 'Score', 'values', '{}'::jsonb))));
    select p.doc, p.updated_at into v_after, v_at from public.team_productions p where p.id = v_p;
    if v_answer -> 'added' <> 'true'::jsonb or v_after -> 'graphics' -> 1 -> 'template' <> v_tmpl
       or (select p.doc_form from public.team_productions p where p.id = v_p) is not null
       or exists (select 1 from public.team_production_designs d where d.production_id = v_p)
       or v_at <= '2026-12-01T10:00:00.000Z'::timestamptz then
      raise exception '0147: a whole add was not 0146''s: % %', v_answer, v_after;
    end if;

    -- Split the record, as a page built for 0126 would: every entry names a stored design.
    insert into public.team_production_designs (production_id, name, body, bytes) values (v_p, '0147-design', '{}'::jsonb, 2);
    update public.team_productions p
       set doc = p.doc || jsonb_build_object('graphics', jsonb_build_array(
             jsonb_build_object('id', 'pool-1', 'name', 'Strap', 'layer', 20, 'designRef', '0147-design'),
             jsonb_build_object('id', 'pool-2', 'name', 'Score', 'layer', 21, 'graphicId', v_a, 'designRef', '0147-design')))
     where p.id = v_p
     returning p.updated_at, p.doc into v_at, v_before;
    if (select p.doc_form from public.team_productions p where p.id = v_p) is distinct from 1 then
      raise exception '0147: the throwaway record did not become split';
    end if;

    -- A stale token on the split record: refused before any write.
    begin
      perform public.agent_deliver_into_team_production(v_owner, null, v_bad, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_c, 'name', '0147 self-check C', 'body', jsonb_build_object('id', v_c))),
        jsonb_build_object('id', v_p, 'expected', '2026-12-01T09:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.009Z',
          'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-9', 'name', 'Clock', 'layer', 29, 'graphicId', v_c, 'template', v_tmpl)),
          'cues', '[]'::jsonb));
      raise exception '0147: a split add over a token that moved was accepted';
    exception when sqlstate 'NC409' then
      null;
    end;
    if exists (select 1 from public.agent_operations o where o.operation_id = v_bad)
       or exists (select 1 from public.documents d where d.id = v_c)
       or exists (select 1 from public.team_production_designs d where d.production_id = v_p and d.name = v_name)
       or (select p.updated_at from public.team_productions p where p.id = v_p) <> v_at then
      raise exception '0147: a refused split add left part of itself behind';
    end if;

    -- The add to the split record.
    perform set_config('request.headers', '', true);
    -- The switch as team_designs_on reads it, read here and never written.
    if coalesce((select (s.value ->> 'on')::boolean from public.system_settings s where s.key = 'team_designs'), false) then
      v_answer := public.agent_deliver_into_team_production(v_owner, null, v_op2, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_b, 'name', '0147 self-check B', 'body', jsonb_build_object('id', v_b))),
        jsonb_build_object('id', v_p, 'expected', to_jsonb(v_at)#>>'{}', 'updatedAt', '2026-12-01T10:00:00.002Z',
          'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-3', 'name', 'Clock', 'layer', 22, 'graphicId', v_b, 'template', v_tmpl)),
          'cues', jsonb_build_array(jsonb_build_object('id', 'cue-3', 'sourceId', 'pool-3', 'label', 'Clock', 'values', '{}'::jsonb))));
      select p.doc, p.updated_at, p.updated_by into v_after, v_at2, v_by from public.team_productions p where p.id = v_p;
      if v_answer ->> 'outcome' <> 'created' or v_answer -> 'added' <> 'true'::jsonb then
        raise exception '0147: a split add was not delivered: %', v_answer;
      end if;
      if v_after -> 'graphics' <> (v_before -> 'graphics') || jsonb_build_array(
           jsonb_build_object('id', 'pool-3', 'name', 'Clock', 'layer', 22, 'graphicId', v_b, 'designRef', v_name))
         or v_after -> 'cues' -> -1 ->> 'id' <> 'cue-3'
         or v_after ->> 'updatedAt' <> '2026-12-01T10:00:00.002Z' then
        raise exception '0147: a split add did not name its design in place of the template: %', v_after;
      end if;
      if (select d.body from public.team_production_designs d where d.production_id = v_p and d.name = v_name) is distinct from v_tmpl then
        raise exception '0147: the added design is not stored under its content name';
      end if;
      if (select p.doc_form from public.team_productions p where p.id = v_p) is distinct from 1
         or v_at2 <= v_at or v_by is distinct from v_owner then
        raise exception '0147: the split add did not go through the split save (token %, by %)', v_at2, v_by;
      end if;
      if current_setting('request.jwt.claims', true) <> '{"role":"service_role"}'
         or nullif(current_setting('request.headers', true), '') is not null then
        raise exception '0147: the request''s claims or headers were not put back';
      end if;
      if (select count(*) from public.agent_deliveries d
           where d.operation_id = v_op2 and d.user_id = v_owner and d.production_id = v_p and d.production_added) <> 1 then
        raise exception '0147: the split add''s receipt does not name the production as an add';
      end if;
    else
      begin
        perform public.agent_deliver_into_team_production(v_owner, null, v_op2, v_hash,
          jsonb_build_array(jsonb_build_object('id', v_b, 'name', '0147 self-check B', 'body', jsonb_build_object('id', v_b))),
          jsonb_build_object('id', v_p, 'expected', to_jsonb(v_at)#>>'{}', 'updatedAt', '2026-12-01T10:00:00.002Z',
            'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-3', 'name', 'Clock', 'layer', 22, 'graphicId', v_b, 'template', v_tmpl)),
            'cues', '[]'::jsonb));
        raise exception '0147: a split add with team designs off was accepted';
      exception when sqlstate 'NC422' then
        null;
      end;
      -- The put ran before the store answered off: it rolled back with the rest.
      if exists (select 1 from public.team_production_designs d where d.production_id = v_p and d.name = v_name)
         or exists (select 1 from public.agent_operations o where o.operation_id = v_op2)
         or exists (select 1 from public.documents d where d.id = v_b)
         or (select p.updated_at from public.team_productions p where p.id = v_p) <> v_at then
        raise exception '0147: a refused split add left part of itself behind';
      end if;
      if current_setting('request.jwt.claims', true) <> '{"role":"service_role"}'
         or nullif(current_setting('request.headers', true), '') is not null then
        raise exception '0147: a refused split add did not put the claims or headers back';
      end if;
    end if;

    raise exception '0147 self-check rollback';
  exception when raise_exception then
    if sqlerrm <> '0147 self-check rollback' then raise; end if;
  end;
end $$;
