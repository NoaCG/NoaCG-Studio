-- ADD TO A TEAM PRODUCTION - `noacg save a --production <team production>` (#3451), the team half
-- of 0144's add to a personal production (#3429, docs/AGENT_SAVE.md §11).
--
-- `agent_deliver_into_team_production` runs `agent_deliver_graphics` (the claim, the records, the
-- receipts) and, in the same transaction, appends the pool entries and cues the API built
-- (src/model/productionDelivery.ts `addedToProduction`) to the team record, then names the
-- production on every receipt as an add (0144's `production_added`). A failure anywhere rolls all of
-- it back, the claim included. The new cues start Off: nothing here writes a publication, a live cue
-- or any `control_*` row.
--
-- THROUGH THE TEAM RECORD'S COMPARE-AND-SWAP. A team production's only writer is its
-- compare-and-swap (0054), and the actor is `auth.uid()`: membership, suspension, the split-record
-- refusal, the row lock, the token compare and the strictly later token all hang off it. The agent
-- door reaches the database as the service role, which has no `auth.uid()` and holds no EXECUTE on
-- those functions. So this function, definer and service role only, names the caller as the actor
-- for the length of one call to `team_production_save_v2` (0124, body 0126) and puts the request's
-- claims back after it. Everything that function decides for a page, it decides here, in one place;
-- nothing else of the record is written. The role in those claims stays `service_role`, so 0115's
-- authoring guard, which acts on signed-in browser writes only, treats this as the server writer it
-- is. `updated_by` becomes the caller, as when they save in the studio, and the studio's head poll
-- picks the new token up and merges it like a teammate's save.
--
-- Before that call it locks the row (the save locks it again, harmlessly, so nothing can change
-- between these checks and the write) and refuses what the API must answer plainly: no such team
-- production (NC404), a caller who is not in its team or is suspended (NC403; the studio neither
-- lists nor saves it for them, and the save would refuse them with a bare 42501), a split
-- record (NC422; its designs live in team_production_designs, which an add does not write yet), and
-- a record whose token moved since the API read it (NC409; the API reads again and rebuilds). Should
-- the save still answer `saved: false`, that is NC409 too: never an overwrite. The token is compared
-- as the timestamptz the API was handed, text in and text out, so no microsecond is lost.
--
-- REPLAY. The same operation, hash and key replays the set's ids and answers the production the
-- first call named, as 0144 does. The record is read only on a new delivery.
--
-- ACCESS POSTURE. Service role only: the API checks the credential's `graphics:create` AND
-- `productions:edit` first. Nothing is granted to `anon` or `authenticated`. Definer, because the
-- team save is granted to `authenticated` only and the service role is not that.
--
-- Additive: one new function. Revert: drop it; added cues stay, as ordinary cues.
set lock_timeout = '2s';
set statement_timeout = '30s';

-- Deliver a set into a team production: { outcome, ids, production, added } - or
-- { outcome: 'conflict', ids: [] }. `p_production` is { id, expected, updatedAt, graphics, cues,
-- first }: `expected` the row's token (`updated_at`) the API built against.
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
  v_saved      jsonb;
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
  if v_form is not null then
    raise exception using errcode = 'NC422', message = 'agent_deliver_into_team_production: a split record';
  end if;
  if v_at is distinct from v_expected then
    raise exception using errcode = 'NC409', message = 'agent_deliver_into_team_production: the production moved';
  end if;

  v_cues := case
    when (p_production -> 'first') = 'true'::jsonb then (p_production -> 'cues') || coalesce(v_doc -> 'cues', '[]'::jsonb)
    else coalesce(v_doc -> 'cues', '[]'::jsonb) || (p_production -> 'cues')
  end;
  v_doc := v_doc || jsonb_build_object(
    'graphics', coalesce(v_doc -> 'graphics', '[]'::jsonb) || (p_production -> 'graphics'),
    'cues', v_cues,
    'updatedAt', p_production -> 'updatedAt');

  -- The caller is the actor for this one call, then the request's own claims are back.
  v_claims := current_setting('request.jwt.claims', true);
  v_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user_id, 'role', 'service_role')::text, true);
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  begin
    v_saved := public.team_production_save_v2(v_production, v_expected, v_doc);
  exception when others then
    -- Put the claims back before the error leaves, so no caller that catches it acts as this one.
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
    raise;
  end;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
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
    raise exception '0146: only service_role may execute agent_deliver_into_team_production';
  end if;
end $$;

-- Self-check, the behaviour, against a real account and a throwaway team, team production and
-- records: a set of one is added as the last pool entry and the last cue through the team save
-- (a new token, `updated_by` the caller), every other member of the record as it was; the request's
-- claims are back after it; the same call again replays and writes nothing; `first` puts the cue at
-- the top; a stale token is refused with NC409, a caller outside the team with NC403 and a split
-- record with NC422, each leaving nothing (no claim, no record, no receipt). Rolled back by a
-- sentinel the block catches, so nothing here deletes. Skipped on an instance with no account yet.
do $$
declare
  v_owner  uuid;
  v_team   uuid := '00000000-0146-4000-8000-0000000000bb';
  v_team2  uuid := '00000000-0146-4000-8000-0000000000cc';
  v_p2     uuid := '00000000-0146-4000-8000-0000000000dd';
  v_rev    bigint;
  v_rev2   bigint;
  v_p      uuid := '00000000-0146-4000-8000-0000000000aa';
  v_op     uuid := '00000000-0146-4000-8000-000000000001';
  v_op2    uuid := '00000000-0146-4000-8000-000000000002';
  v_bad    uuid := '00000000-0146-4000-8000-000000000003';
  v_a      uuid := '00000000-0146-4000-8000-00000000000a';
  v_b      uuid := '00000000-0146-4000-8000-00000000000b';
  v_c      uuid := '00000000-0146-4000-8000-00000000000c';
  v_hash   text := repeat('f', 64);
  v_before jsonb;
  v_after  jsonb;
  v_at     timestamptz;
  v_at2    timestamptz;
  v_by     uuid;
  v_answer jsonb;
  v_add    jsonb;
  v_one    jsonb;
begin
  -- An account that may save: the function refuses a suspended one, as the studio does.
  select u.id into v_owner from auth.users u
   where not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
   order by u.created_at limit 1;
  if v_owner is null then
    raise notice '0146 add self-check skipped: no account that may save on this instance';
    return;
  end if;
  begin
    v_before := jsonb_build_object(
      'id', v_p, 'name', '0146 self-check', 'version', 2, 'updatedAt', '2026-12-01T10:00:00.000Z',
      'publishedAt', '2026-12-01T09:00:00.000Z', 'hostedSlug', '0146-self-check',
      'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-1', 'name', 'Strap', 'layer', 20)),
      'cues', jsonb_build_array(jsonb_build_object('id', 'cue-1', 'sourceId', 'pool-1', 'label', 'On air', 'values', '{}'::jsonb)));
    insert into public.teams (id, name, owner_id) values (v_team, '0146 self-check', v_owner);
    insert into public.team_members (team_id, user_id, display_name, role) values (v_team, v_owner, 'self-check', 'owner') on conflict do nothing;
    insert into public.team_productions (id, team_id, doc, updated_by, updated_at)
    values (v_p, v_team, v_before, null, '2026-12-01T10:00:00.000Z');
    -- A team the account owns but is not a member of: the outsider case, with no second account.
    insert into public.teams (id, name, owner_id) values (v_team2, '0146 self-check outside', v_owner);
    insert into public.team_productions (id, team_id, doc, updated_by, updated_at)
    values (v_p2, v_team2, v_before || jsonb_build_object('id', v_p2), null, '2026-12-01T10:00:00.000Z');
    select p.rev into v_rev from public.team_productions p where p.id = v_p;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    v_one := jsonb_build_array(jsonb_build_object('id', v_a, 'name', '0146 self-check A', 'body', jsonb_build_object('id', v_a)));
    v_add := jsonb_build_object('id', v_p, 'expected', '2026-12-01T10:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.001Z',
      'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-2', 'name', 'Score', 'layer', 21, 'graphicId', v_a)),
      'cues', jsonb_build_array(jsonb_build_object('id', 'cue-2', 'sourceId', 'pool-2', 'label', 'Score', 'values', '{}'::jsonb)));
    v_answer := public.agent_deliver_into_team_production(v_owner, null, v_op, v_hash, v_one, v_add);
    if v_answer ->> 'outcome' <> 'created' or v_answer -> 'ids' <> jsonb_build_array(v_a)
       or (v_answer ->> 'production')::uuid is distinct from v_p or v_answer -> 'added' <> 'true'::jsonb then
      raise exception '0146: an add was not delivered whole: %', v_answer;
    end if;
    if current_setting('request.jwt.claims', true) <> '{"role":"service_role"}' then
      raise exception '0146: the request''s claims were not put back: %', current_setting('request.jwt.claims', true);
    end if;
    select p.doc, p.updated_at, p.updated_by, p.rev into v_after, v_at, v_by, v_rev2 from public.team_productions p where p.id = v_p;
    if v_after -> 'graphics' <> (v_before -> 'graphics') || (v_add -> 'graphics')
       or v_after -> 'cues' <> (v_before -> 'cues') || (v_add -> 'cues')
       or v_after ->> 'updatedAt' <> '2026-12-01T10:00:00.001Z'
       or (v_after - 'graphics' - 'cues' - 'updatedAt') <> (v_before - 'graphics' - 'cues' - 'updatedAt') then
      raise exception '0146: the add changed more than the pool, the rundown and the stamp: %', v_after;
    end if;
    if v_at <= '2026-12-01T10:00:00.000Z'::timestamptz or v_by is distinct from v_owner
       or v_rev2 is not distinct from v_rev
       or (select p.doc_form from public.team_productions p where p.id = v_p) is not null then
      raise exception '0146: the add did not go through the team save (token %, by %)', v_at, v_by;
    end if;
    if exists (select 1 from public.documents d where d.id = v_p) then
      raise exception '0146: the add wrote a personal row';
    end if;
    if (select count(*) from public.agent_deliveries d
         where d.operation_id = v_op and d.user_id = v_owner and d.production_id = v_p and d.production_added) <> 1 then
      raise exception '0146: the receipt does not name the production as an add';
    end if;

    v_answer := public.agent_deliver_into_team_production(v_owner, null, v_op, v_hash, v_one, '{}'::jsonb);
    if v_answer ->> 'outcome' <> 'replayed' or (v_answer ->> 'production')::uuid is distinct from v_p or v_answer -> 'added' <> 'true'::jsonb
       or (select p.updated_at from public.team_productions p where p.id = v_p) <> v_at then
      raise exception '0146: the same add again did not replay, or wrote: %', v_answer;
    end if;

    v_answer := public.agent_deliver_into_team_production(v_owner, null, v_op2, v_hash,
      jsonb_build_array(jsonb_build_object('id', v_b, 'name', '0146 self-check B', 'body', jsonb_build_object('id', v_b))),
      jsonb_build_object('id', v_p, 'expected', to_jsonb(v_at)#>>'{}', 'updatedAt', '2026-12-01T10:00:00.002Z', 'first', true,
        'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-3', 'name', 'Clock', 'layer', 22, 'graphicId', v_b)),
        'cues', jsonb_build_array(jsonb_build_object('id', 'cue-3', 'sourceId', 'pool-3', 'label', 'Clock', 'values', '{}'::jsonb))));
    select p.updated_at into v_at2 from public.team_productions p where p.id = v_p;
    if (select p.doc -> 'cues' -> 0 ->> 'id' from public.team_productions p where p.id = v_p) is distinct from 'cue-3' or v_at2 <= v_at then
      raise exception '0146: first did not put the cue at the top: %', v_answer;
    end if;

    -- A stale token: refused, and nothing of the delivery stays.
    begin
      perform public.agent_deliver_into_team_production(v_owner, null, v_bad, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_c, 'name', '0146 self-check C', 'body', jsonb_build_object('id', v_c))),
        jsonb_build_object('id', v_p, 'expected', to_jsonb(v_at)#>>'{}', 'updatedAt', '2026-12-01T10:00:00.009Z', 'graphics', '[]'::jsonb, 'cues', '[]'::jsonb));
      raise exception '0146: an add over a token that moved was accepted';
    exception when sqlstate 'NC409' then
      null;
    end;
    if exists (select 1 from public.agent_operations o where o.operation_id = v_bad)
       or exists (select 1 from public.documents d where d.id = v_c)
       or exists (select 1 from public.agent_deliveries d where d.operation_id = v_bad) then
      raise exception '0146: a refused add left part of itself behind';
    end if;

    -- A caller outside the team (here, its owner who is not a member): refused, nothing stays.
    begin
      perform public.agent_deliver_into_team_production(v_owner, null, v_bad, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_c, 'name', '0146 self-check C', 'body', jsonb_build_object('id', v_c))),
        jsonb_build_object('id', v_p2, 'expected', '2026-12-01T10:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.009Z', 'graphics', '[]'::jsonb, 'cues', '[]'::jsonb));
      raise exception '0146: an add by someone outside the team was accepted';
    exception when sqlstate 'NC403' then
      null;
    end;
    if exists (select 1 from public.documents d where d.id = v_c)
       or exists (select 1 from public.agent_operations o where o.operation_id = v_bad)
       or (select p.updated_at from public.team_productions p where p.id = v_p2) <> '2026-12-01T10:00:00.000Z'::timestamptz then
      raise exception '0146: a refused outsider add left part of itself behind';
    end if;

    -- A split record: refused before any write.
    insert into public.team_production_designs (production_id, name, body, bytes) values (v_p, '0146-design', '{}'::jsonb, 2);
    update public.team_productions p
       set doc = p.doc || jsonb_build_object('graphics', jsonb_build_array(jsonb_build_object('id', 'pool-1', 'name', 'Strap', 'layer', 20, 'designRef', '0146-design')))
     where p.id = v_p
     returning p.updated_at into v_at2;
    if (select p.doc_form from public.team_productions p where p.id = v_p) is distinct from 1 then
      raise exception '0146: the throwaway record did not become split';
    end if;
    begin
      perform public.agent_deliver_into_team_production(v_owner, null, v_bad, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_c, 'name', '0146 self-check C', 'body', jsonb_build_object('id', v_c))),
        jsonb_build_object('id', v_p, 'expected', to_jsonb(v_at2)#>>'{}', 'updatedAt', '2026-12-01T10:00:00.009Z', 'graphics', '[]'::jsonb, 'cues', '[]'::jsonb));
      raise exception '0146: an add to a split record was accepted';
    exception when sqlstate 'NC422' then
      null;
    end;

    raise exception '0146 self-check rollback';
  exception when raise_exception then
    if sqlerrm <> '0146 self-check rollback' then raise; end if;
  end;
end $$;
