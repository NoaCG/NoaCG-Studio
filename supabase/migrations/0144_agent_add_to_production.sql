-- ADD TO AN EXISTING PRODUCTION - a set of graphics and the cues that bring them into a production
-- the account already has, as ONE idempotent operation (#3429, docs/AGENT_SAVE.md §11).
--
-- `noacg save a --production <existing name or id>` saves the graphics to the library and adds them
-- to that production: one pool entry per graphic and their cues, last in the rundown (or first). The
-- new cues start Off: this function writes the production's saved record only, never a publication,
-- a live cue or any `control_*` row, so nothing is taken, published or put on air by it.
--
-- `agent_deliver_into_production` runs `agent_deliver_graphics` (the claim, the records, the
-- receipts) and, in the same transaction, appends the pool entries and cues the API built
-- (src/model/productionDelivery.ts `addedToProduction`) to the stored record and names the
-- production on every receipt (`production_id`), marking it an add (`production_added`, the one new
-- column). A failure anywhere rolls all of it back, the claim included.
--
-- WHY A SERVER EDIT OF THE RECORD IS SAFE. A personal production is a `documents` row of kind `show`
-- that the owner's devices also write. This function changes three members only - `graphics` and
-- `cues` (appended to) and `updatedAt` - under a row lock and a compare-and-swap on the stored
-- `updatedAt` the API read (not `rev`: 0117 left it null on rows not saved since). The new
-- `updatedAt` is the API's, always after the stored one, and the 0107 and 0117 triggers move
-- `body_updated_at` and `rev` as on any save. So a device's stale write is refused as stale (its
-- patch base is an older `rev`, its whole write names an older `updatedAt`), and its next sync pass
-- merges its edit with this one from the kept base (#2562), as it does for two devices.
--
-- REPLAY. The same operation, hash and key replays the set's ids and answers the production the
-- first call named, and whether it was an add; this also answers a 0094 delivery (which made a new
-- production) under its operation. The production members are read only on a new delivery.
--
-- ACCESS POSTURE. Service role only, as 0093 and 0094: the API checks the credential's
-- `graphics:create` AND `productions:edit` first. Nothing is granted to `anon` or `authenticated`.
-- A team production is refused (its compare-and-swap is team_production_save's); so is a row that
-- is not the caller's live production. Errors carry their own SQLSTATE: NC404 (no such production of
-- the caller's) and NC409 (the record moved since the API read it; the API reads again).
--
-- Additive: one nullable column with no default on agent_deliveries (no rewrite; not a live-path
-- table), one function. Revert: drop the function and the column; added cues stay, as ordinary cues.
set lock_timeout = '2s';
set statement_timeout = '30s';

alter table public.agent_deliveries add column if not exists production_added boolean;

-- Deliver a set into an existing production: { outcome, ids, production, added } - or
-- { outcome: 'conflict', ids: [] }. `p_production` is { id, expected, updatedAt, graphics, cues,
-- first }: `expected` the stored `updatedAt` the API built against (null when the record has none).
create or replace function public.agent_deliver_into_production(
  p_user_id uuid,
  p_key_id uuid,
  p_operation_id uuid,
  p_payload_hash text,
  p_graphics jsonb,
  p_production jsonb
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_answer     jsonb;
  v_production uuid;
  v_added      boolean;
  v_body       jsonb;
  v_cues       jsonb;
begin
  -- The set: claim, records and receipts, or the replay of an earlier call, or a conflict.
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
    -- A library-only set under this operation hashes differently, so this cannot happen; refuse
    -- rather than answer a production that was never named.
    if v_production is null then
      return jsonb_build_object('outcome', 'conflict', 'ids', '[]'::jsonb);
    end if;
    return v_answer || jsonb_build_object('production', v_production, 'added', v_added);
  end if;

  if jsonb_typeof(p_production) is distinct from 'object'
     or (p_production ->> 'id') is null
     or jsonb_typeof(p_production -> 'graphics') is distinct from 'array'
     or jsonb_typeof(p_production -> 'cues') is distinct from 'array'
     or jsonb_typeof(p_production -> 'updatedAt') is distinct from 'string' then
    raise exception 'agent_deliver_into_production: a production { id, expected, updatedAt, graphics, cues } is required';
  end if;
  v_production := (p_production ->> 'id')::uuid;

  if exists (select 1 from public.team_productions t where t.id = v_production) then
    raise exception using errcode = 'NC404', message = 'agent_deliver_into_production: a team production';
  end if;

  select d.body into v_body
    from public.documents d
   where d.id = v_production and d.user_id = p_user_id and d.kind = 'show' and not d.deleted
     for update;
  if not found
     or jsonb_typeof(v_body) is distinct from 'object'
     or coalesce(jsonb_typeof(v_body -> 'graphics'), 'array') <> 'array'
     or coalesce(jsonb_typeof(v_body -> 'cues'), 'array') <> 'array' then
    raise exception using errcode = 'NC404', message = 'agent_deliver_into_production: no such production of the caller''s';
  end if;
  -- Compared as stored JSON (a stamp of any type, or none, matches only itself).
  if coalesce(v_body -> 'updatedAt', 'null'::jsonb) is distinct from coalesce(p_production -> 'expected', 'null'::jsonb) then
    raise exception using errcode = 'NC409', message = 'agent_deliver_into_production: the production moved';
  end if;

  v_cues := case
    when (p_production -> 'first') = 'true'::jsonb then (p_production -> 'cues') || coalesce(v_body -> 'cues', '[]'::jsonb)
    else coalesce(v_body -> 'cues', '[]'::jsonb) || (p_production -> 'cues')
  end;
  update public.documents d
     set body = v_body
       || jsonb_build_object(
            'graphics', coalesce(v_body -> 'graphics', '[]'::jsonb) || (p_production -> 'graphics'),
            'cues', v_cues,
            'updatedAt', p_production -> 'updatedAt')
   where d.id = v_production and d.user_id = p_user_id;

  update public.agent_deliveries d
     set production_id = v_production, production_added = true, updated_at = now()
   where d.user_id = p_user_id and d.operation_id = p_operation_id and d.kind = 'graphic'
     and d.position is not null;

  return v_answer || jsonb_build_object('production', v_production, 'added', true);
end;
$$;
revoke execute on function public.agent_deliver_into_production(uuid, uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agent_deliver_into_production(uuid, uuid, uuid, text, jsonb, jsonb) to service_role;

-- Self-check: the posture.
do $$
begin
  if has_function_privilege('anon', 'public.agent_deliver_into_production(uuid, uuid, uuid, text, jsonb, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_deliver_into_production(uuid, uuid, uuid, text, jsonb, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.agent_deliver_into_production(uuid, uuid, uuid, text, jsonb, jsonb)', 'execute') then
    raise exception '0144: only service_role may execute agent_deliver_into_production';
  end if;
end $$;

-- Self-check, the behaviour, against a real owner and a throwaway published-looking production: a
-- set of one is added as the last pool entry and the last cue, every other member of the record byte
-- for byte as it was (its publication bookkeeping included), the receipts naming it as an add; the
-- same call again replays and writes nothing; `first` puts the cue at the top; a record that moved
-- since the read is refused with NC409 and leaves nothing (no claim, no record, no receipt); a
-- production that is not the caller's is refused with NC404. Everything is rolled back by a sentinel
-- the block catches, so nothing here deletes. Skipped on an instance with no account yet.
do $$
declare
  v_owner  uuid;
  v_p      uuid := '00000000-0144-4000-8000-0000000000aa';
  v_op     uuid := '00000000-0144-4000-8000-000000000001';
  v_op2    uuid := '00000000-0144-4000-8000-000000000002';
  v_moved  uuid := '00000000-0144-4000-8000-000000000003';
  v_a      uuid := '00000000-0144-4000-8000-00000000000a';
  v_b      uuid := '00000000-0144-4000-8000-00000000000b';
  v_c      uuid := '00000000-0144-4000-8000-00000000000c';
  v_hash   text := repeat('e', 64);
  v_before jsonb;
  v_after  jsonb;
  v_answer jsonb;
  v_add    jsonb;
begin
  select id into v_owner from auth.users limit 1;
  if v_owner is null then
    raise notice '0144 add self-check skipped: no account on this instance';
    return;
  end if;
  begin
    v_before := jsonb_build_object(
      'id', v_p, 'name', '0144 self-check', 'version', 2, 'updatedAt', '2026-12-01T10:00:00.000Z',
      'publishedAt', '2026-12-01T09:00:00.000Z', 'hostedSlug', '0144-self-check', 'outputSlug', '0144-self-check-out',
      'publishedRecord', jsonb_build_object('digest', 'abc'),
      'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-1', 'name', 'Strap', 'layer', 20)),
      'cues', jsonb_build_array(jsonb_build_object('id', 'cue-1', 'sourceId', 'pool-1', 'label', 'On air', 'values', '{}'::jsonb)));
    insert into public.documents (id, user_id, kind, name, body, deleted)
    values (v_p, v_owner, 'show', '0144 self-check', v_before, false);

    v_add := jsonb_build_object('id', v_p, 'expected', '2026-12-01T10:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.001Z',
      'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-2', 'name', 'Score', 'layer', 21, 'graphicId', v_a)),
      'cues', jsonb_build_array(jsonb_build_object('id', 'cue-2', 'sourceId', 'pool-2', 'label', 'Score', 'values', '{}'::jsonb)));
    v_answer := public.agent_deliver_into_production(v_owner, null, v_op, v_hash,
      jsonb_build_array(jsonb_build_object('id', v_a, 'name', '0144 self-check A', 'body', jsonb_build_object('id', v_a))), v_add);
    if v_answer ->> 'outcome' <> 'created' or v_answer -> 'ids' <> jsonb_build_array(v_a)
       or (v_answer ->> 'production')::uuid is distinct from v_p or v_answer -> 'added' <> 'true'::jsonb then
      raise exception '0144: an add was not delivered whole: %', v_answer;
    end if;
    select d.body into v_after from public.documents d where d.id = v_p;
    if v_after -> 'graphics' <> (v_before -> 'graphics') || (v_add -> 'graphics')
       or v_after -> 'cues' <> (v_before -> 'cues') || (v_add -> 'cues')
       or v_after ->> 'updatedAt' <> '2026-12-01T10:00:00.001Z'
       or (v_after - 'graphics' - 'cues' - 'updatedAt') <> (v_before - 'graphics' - 'cues' - 'updatedAt') then
      raise exception '0144: the add changed more than the pool, the rundown and the stamp: %', v_after;
    end if;
    if (select count(*) from public.agent_deliveries d
         where d.operation_id = v_op and d.user_id = v_owner and d.production_id = v_p and d.production_added) <> 1 then
      raise exception '0144: the receipt does not name the production as an add';
    end if;

    v_answer := public.agent_deliver_into_production(v_owner, null, v_op, v_hash,
      jsonb_build_array(jsonb_build_object('id', v_a, 'name', '0144 self-check A', 'body', jsonb_build_object('id', v_a))), '{}'::jsonb);
    if v_answer ->> 'outcome' <> 'replayed' or (v_answer ->> 'production')::uuid is distinct from v_p or v_answer -> 'added' <> 'true'::jsonb
       or (select d.body from public.documents d where d.id = v_p) <> v_after then
      raise exception '0144: the same add again did not replay, or wrote: %', v_answer;
    end if;

    v_answer := public.agent_deliver_into_production(v_owner, null, v_op2, v_hash,
      jsonb_build_array(jsonb_build_object('id', v_b, 'name', '0144 self-check B', 'body', jsonb_build_object('id', v_b))),
      jsonb_build_object('id', v_p, 'expected', '2026-12-01T10:00:00.001Z', 'updatedAt', '2026-12-01T10:00:00.002Z', 'first', true,
        'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-3', 'name', 'Clock', 'layer', 22, 'graphicId', v_b)),
        'cues', jsonb_build_array(jsonb_build_object('id', 'cue-3', 'sourceId', 'pool-3', 'label', 'Clock', 'values', '{}'::jsonb))));
    if (select d.body -> 'cues' -> 0 ->> 'id' from public.documents d where d.id = v_p) is distinct from 'cue-3' then
      raise exception '0144: first did not put the cue at the top: %', v_answer;
    end if;

    -- The record moved since the read: refused, and nothing of the delivery stays.
    begin
      perform public.agent_deliver_into_production(v_owner, null, v_moved, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_c, 'name', '0144 self-check C', 'body', jsonb_build_object('id', v_c))),
        jsonb_build_object('id', v_p, 'expected', '2026-12-01T10:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.009Z',
          'graphics', '[]'::jsonb, 'cues', '[]'::jsonb));
      raise exception '0144: an add over a record that moved was accepted';
    exception when sqlstate 'NC409' then
      null;
    end;
    if exists (select 1 from public.agent_operations o where o.operation_id = v_moved)
       or exists (select 1 from public.documents d where d.id = v_c)
       or exists (select 1 from public.agent_deliveries d where d.operation_id = v_moved) then
      raise exception '0144: a refused add left part of itself behind';
    end if;

    -- Not the caller's production (no such row for this id): refused.
    begin
      perform public.agent_deliver_into_production(v_owner, null, v_moved, v_hash,
        jsonb_build_array(jsonb_build_object('id', v_c, 'name', '0144 self-check C', 'body', jsonb_build_object('id', v_c))),
        jsonb_build_object('id', v_c, 'expected', null, 'updatedAt', '2026-12-01T10:00:00.009Z', 'graphics', '[]'::jsonb, 'cues', '[]'::jsonb));
      raise exception '0144: an add to a production that is not the caller''s was accepted';
    exception when sqlstate 'NC404' then
      null;
    end;

    raise exception '0144 self-check rollback';
  exception when raise_exception then
    if sqlerrm <> '0144 self-check rollback' then raise; end if;
  end;
end $$;
