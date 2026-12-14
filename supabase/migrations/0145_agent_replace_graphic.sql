-- SAVE A NEW VERSION OF A LIBRARY GRAPHIC - `noacg save ./graphic --replace <graphic id>` (#3432,
-- docs/AGENT_SAVE.md §12). The graphic keeps its id; its design (template, baseline, provenance) is
-- the new one; and the copies of it in the caller's own productions take that design in the same
-- transaction, as the studio's Update does (src/model/shows.ts `updateCopyFromLibrary`): template
-- with the pool name kept, `savedAt` = `designAt` = the new stamp. Cues are not touched, so every cue
-- keeps its id, values, layer and place. No publication, live cue or `control_*` row is written: the
-- outputs show the new design when the production is next published, and a graphic already up keeps
-- its frame until its next Take (src/output/swapPlan.ts).
--
-- WHAT A NEW VERSION CHANGES. In the library record: `template` (its `name` set to the record's own
-- name), `baseline` (removed when the new version has none), `origin` and `updatedAt`. Kept: name,
-- entries, the selected entry, folder, createdAt and every other member. In each production: the
-- linked pool entries' `template`, `savedAt`, `designAt`, and the record's `updatedAt`. Refused: a
-- graphic that is not the caller's live library record (NC404), one installed from a community pack,
-- whose design is locked (NC423), and a new version of another type (NC422). The answer names the
-- fields the stored version had and the new one lacks (`dropped`): cue values for them stay in the
-- record but no longer show, as after the studio's Update.
--
-- ONE STAMP. The new `updatedAt` is the API's clock, or one millisecond after the latest stamp among
-- the records it writes when a clock ran ahead, formatted as JavaScript's toISOString. The 0107 and
-- 0117 triggers move `body_updated_at` and `rev`, so a device's stale patch or whole write is refused
-- and its next sync merges from its kept base (#2562), as for 0144's add.
--
-- IDEMPOTENT under the operation the CLI named before writing: the claim is 0093's agent_operations
-- row. The same operation, hash and key answers `replayed` and writes nothing; anything else under
-- that operation is a conflict. No agent_deliveries row: that table holds one row per resource, and
-- the graphic already has its first delivery's.
--
-- Team productions are not written (their compare-and-swap is team_production_save's): the studio
-- offers its own Update there. Service role only; the API checks `graphics:update` first.
--
-- Additive: one new function. Revert: drop it.
set lock_timeout = '2s';
set statement_timeout = '30s';

create or replace function public.agent_replace_graphic(
  p_user_id uuid,
  p_key_id uuid,
  p_operation_id uuid,
  p_payload_hash text,
  p_graphic_id uuid,
  p_design jsonb,
  p_at text
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_key     uuid;
  v_hash    text;
  v_body    jsonb;
  v_name    text;
  v_at      timestamptz;
  v_stamp   text;
  v_tpl     jsonb;
  v_shows   jsonb := '[]'::jsonb;
  v_latest  timestamptz;
  v_link    jsonb := jsonb_build_array(jsonb_build_object('graphicId', p_graphic_id::text));
  v_dropped jsonb;
begin
  if p_user_id is null or p_operation_id is null or p_graphic_id is null
     or jsonb_typeof(p_design) is distinct from 'object'
     or jsonb_typeof(p_design -> 'template') is distinct from 'object'
     or p_at is null or p_at !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$' then
    raise exception 'agent_replace_graphic: user, operation, graphic, a design { template } and a stamp are required';
  end if;

  -- An operation id a single save already used (0092 receipts with no claim) is not this one's.
  if exists (select 1 from public.agent_deliveries d where d.user_id = p_user_id and d.operation_id = p_operation_id)
     and not exists (select 1 from public.agent_operations o where o.user_id = p_user_id and o.operation_id = p_operation_id) then
    return jsonb_build_object('outcome', 'conflict');
  end if;

  insert into public.agent_operations (user_id, operation_id, key_id, payload_hash, item_count)
  values (p_user_id, p_operation_id, p_key_id, p_payload_hash, 1)
  on conflict (user_id, operation_id) do nothing;
  if not found then
    select o.key_id, o.payload_hash into v_key, v_hash
      from public.agent_operations o
     where o.user_id = p_user_id and o.operation_id = p_operation_id;
    if v_hash is distinct from p_payload_hash or v_key is distinct from p_key_id then
      return jsonb_build_object('outcome', 'conflict');
    end if;
    -- Replayed: what is there now, written by nothing.
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', coalesce(d.name, d.body ->> 'name', '')) order by d.id), '[]'::jsonb)
      into v_shows
      from public.documents d
     where d.user_id = p_user_id and d.kind = 'show' and not d.deleted
       and jsonb_typeof(d.body -> 'graphics') = 'array' and d.body -> 'graphics' @> v_link;
    select d.body into v_body from public.documents d
     where d.id = p_graphic_id and d.user_id = p_user_id and d.kind = 'graphic' and not d.deleted;
    if v_body is null or (v_body -> 'deleted') = 'true'::jsonb then
      raise exception using errcode = 'NC404', message = 'agent_replace_graphic: the graphic is gone since';
    end if;
    return jsonb_build_object('outcome', 'replayed', 'graphic', p_graphic_id, 'name', v_body -> 'name',
      'updatedAt', v_body -> 'updatedAt', 'productions', v_shows);
  end if;

  select d.body, d.name into v_body, v_name
    from public.documents d
   where d.id = p_graphic_id and d.user_id = p_user_id and d.kind = 'graphic' and not d.deleted
     for update;
  if not found or jsonb_typeof(v_body) is distinct from 'object' or (v_body -> 'deleted') = 'true'::jsonb then
    raise exception using errcode = 'NC404', message = 'agent_replace_graphic: no such graphic of the caller''s';
  end if;
  if jsonb_typeof(v_body -> 'fromPack') = 'object' then
    raise exception using errcode = 'NC423', message = 'agent_replace_graphic: a community pack graphic, design locked';
  end if;
  if (v_body ->> 'type') is distinct from (p_design -> 'template' ->> 'type') then
    raise exception using errcode = 'NC422', message = 'agent_replace_graphic: a new version of another type';
  end if;
  v_name := coalesce(v_body ->> 'name', v_name, '');
  -- The fields the stored version has and the new one does not: cue values for them stop showing.
  select coalesce(jsonb_agg(distinct o.f ->> 'field'), '[]'::jsonb) into v_dropped
    from jsonb_array_elements(case when jsonb_typeof(v_body -> 'template' -> 'fields') = 'array' then v_body -> 'template' -> 'fields' else '[]'::jsonb end) as o (f)
   where o.f ->> 'field' is not null
     and not exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof(p_design -> 'template' -> 'fields') = 'array' then p_design -> 'template' -> 'fields' else '[]'::jsonb end) as n (f)
        where n.f ->> 'field' = o.f ->> 'field');

  -- The stamp: the API's, or after every stamp this writes over.
  v_at := p_at::timestamptz;
  if (v_body ->> 'updatedAt') ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$' then
    v_at := greatest(v_at, (v_body ->> 'updatedAt')::timestamptz + interval '1 millisecond');
  end if;
  -- The productions written: locked once, their ids, names and stamps kept for the update below.
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.id), '[]'::jsonb),
         max(case when l.stamp ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$' then l.stamp::timestamptz end)
    into v_shows, v_latest
    from (select d.id, coalesce(d.name, d.body ->> 'name', '') as name, d.body ->> 'updatedAt' as stamp
            from public.documents d
           where d.user_id = p_user_id and d.kind = 'show' and not d.deleted
             and jsonb_typeof(d.body -> 'graphics') = 'array' and d.body -> 'graphics' @> v_link
             and not exists (select 1 from public.team_productions t where t.id = d.id)
           order by d.id
             for update) as l;
  if v_latest is not null then
    v_at := greatest(v_at, v_latest + interval '1 millisecond');
  end if;
  v_stamp := to_char(date_trunc('milliseconds', v_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  v_tpl := (p_design -> 'template') || jsonb_build_object('name', v_name);
  update public.documents d
     set body = (case when jsonb_typeof(p_design -> 'baseline') = 'object'
                      then v_body || jsonb_build_object('baseline', p_design -> 'baseline')
                      else v_body - 'baseline' end)
       || jsonb_build_object('template', v_tpl, 'updatedAt', v_stamp)
       || case when p_design ? 'origin' then jsonb_build_object('origin', p_design -> 'origin') else '{}'::jsonb end
   where d.id = p_graphic_id and d.user_id = p_user_id;

  update public.documents d
     set body = d.body || jsonb_build_object(
           'graphics', (
             select jsonb_agg(
                      case when g.e ->> 'graphicId' = p_graphic_id::text
                           then g.e || jsonb_build_object(
                                  'template', (p_design -> 'template') || jsonb_build_object('name', coalesce(g.e ->> 'name', v_name)),
                                  'savedAt', v_stamp, 'designAt', v_stamp)
                           else g.e end
                      order by g.ord)
               from jsonb_array_elements(d.body -> 'graphics') with ordinality as g (e, ord)),
           'updatedAt', v_stamp)
   where d.user_id = p_user_id and d.id in (select (r ->> 'id')::uuid from jsonb_array_elements(v_shows) as r);

  return jsonb_build_object('outcome', 'replaced', 'graphic', p_graphic_id, 'name', v_name, 'updatedAt', v_stamp,
    'productions', v_shows, 'dropped', v_dropped);
end;
$$;
revoke execute on function public.agent_replace_graphic(uuid, uuid, uuid, text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.agent_replace_graphic(uuid, uuid, uuid, text, uuid, jsonb, text) to service_role;

-- Self-check: the posture.
do $$
begin
  if has_function_privilege('anon', 'public.agent_replace_graphic(uuid, uuid, uuid, text, uuid, jsonb, text)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_replace_graphic(uuid, uuid, uuid, text, uuid, jsonb, text)', 'execute')
     or not has_function_privilege('service_role', 'public.agent_replace_graphic(uuid, uuid, uuid, text, uuid, jsonb, text)', 'execute') then
    raise exception '0145: only service_role may execute agent_replace_graphic';
  end if;
end $$;

-- Self-check, the behaviour, against a real owner: a library graphic and a published-looking
-- production holding a copy of it and one other graphic. A replace changes the library record's
-- design and stamp only (no second record), the linked copy's design and stamps only, the record's
-- stamp, and nothing else - its cues and publication bookkeeping byte for byte; the same call again
-- replays and writes nothing; another payload under the operation is a conflict; a stamp behind the
-- stored one moves past it; another type, a pack graphic and a graphic that is not the caller's are
-- refused and leave no claim. Rolled back by a sentinel the block catches, so nothing here deletes.
-- Skipped on an instance with no account yet.
do $$
declare
  v_owner   uuid;
  v_g       uuid := '00000000-0145-4000-8000-00000000000a';
  v_pack    uuid := '00000000-0145-4000-8000-00000000000b';
  v_p       uuid := '00000000-0145-4000-8000-0000000000aa';
  v_op      uuid := '00000000-0145-4000-8000-000000000001';
  v_op2     uuid := '00000000-0145-4000-8000-000000000002';
  v_op3     uuid := '00000000-0145-4000-8000-000000000003';
  v_hash    text := repeat('f', 64);
  v_design  jsonb := jsonb_build_object('template', jsonb_build_object('name', 'Built name', 'type', 'lowerthird', 'html', '<p>v2</p>', 'fields', jsonb_build_array(jsonb_build_object('field', 'kept'))),
                                        'baseline', jsonb_build_object('name', 'Built name', 'type', 'lowerthird', 'html', '<p>v2</p>'),
                                        'origin', jsonb_build_object('tool', 'noacg-cli', 'version', '9.9.9'));
  v_lib     jsonb;
  v_show    jsonb;
  v_after   jsonb;
  v_answer  jsonb;
  v_count   bigint;
begin
  select id into v_owner from auth.users limit 1;
  if v_owner is null then
    raise notice '0145 replace self-check skipped: no account on this instance';
    return;
  end if;
  begin
    v_lib := jsonb_build_object('version', 1, 'id', v_g, 'name', 'Strap', 'type', 'lowerthird',
      'template', jsonb_build_object('name', 'Strap', 'type', 'lowerthird', 'html', '<p>v1</p>',
        'fields', jsonb_build_array(jsonb_build_object('field', 'kept'), jsonb_build_object('field', 'gone'))),
      'entries', jsonb_build_array(jsonb_build_object('id', 'e1', 'label', 'Kept')), 'activeEntryId', 'e1', 'folder', 'Kept folder',
      'createdAt', '2026-12-01T09:00:00.000Z', 'updatedAt', '2026-12-01T10:00:00.000Z');
    insert into public.documents (id, user_id, kind, name, body, deleted) values (v_g, v_owner, 'graphic', 'Strap', v_lib, false);
    insert into public.documents (id, user_id, kind, name, body, deleted)
    values (v_pack, v_owner, 'graphic', 'Pack', jsonb_build_object('id', v_pack, 'name', 'Pack', 'type', 'lowerthird',
      'fromPack', jsonb_build_object('id', 'p'), 'updatedAt', '2026-12-01T10:00:00.000Z', 'template', '{}'::jsonb), false);
    v_show := jsonb_build_object('id', v_p, 'name', '0145 self-check', 'version', 2, 'updatedAt', '2026-12-01T11:00:00.000Z',
      'hostedSlug', '0145-self-check', 'publishedRecord', jsonb_build_object('digest', 'abc'),
      'graphics', jsonb_build_array(
        jsonb_build_object('id', 'pool-1', 'name', 'Lower strap', 'layer', 21, 'graphicId', v_g, 'savedAt', '2026-12-01T10:00:00.000Z',
          'template', jsonb_build_object('name', 'Lower strap', 'type', 'lowerthird', 'html', '<p>v1</p>')),
        jsonb_build_object('id', 'pool-2', 'name', 'Other', 'layer', 20, 'graphicId', '00000000-0145-4000-8000-0000000000ff',
          'savedAt', '2026-12-01T10:00:00.000Z', 'template', jsonb_build_object('name', 'Other'))),
      'cues', jsonb_build_array(jsonb_build_object('id', 'cue-1', 'sourceId', 'pool-1', 'label', 'On air', 'values', jsonb_build_object('name', 'Kept'))));
    insert into public.documents (id, user_id, kind, name, body, deleted) values (v_p, v_owner, 'show', '0145 self-check', v_show, false);

    -- The API's clock is behind the production's stamp: the new stamp moves past it.
    v_answer := public.agent_replace_graphic(v_owner, null, v_op, v_hash, v_g, v_design, '2026-12-01T10:30:00.000Z');
    if v_answer ->> 'outcome' is distinct from 'replaced' or v_answer ->> 'name' is distinct from 'Strap' or v_answer ->> 'updatedAt' is distinct from '2026-12-01T11:00:00.001Z'
       or v_answer -> 'productions' is distinct from jsonb_build_array(jsonb_build_object('id', v_p, 'name', '0145 self-check'))
       or v_answer -> 'dropped' is distinct from '["gone"]'::jsonb then
      raise exception '0145: a replace was not answered whole: %', v_answer;
    end if;
    select count(*) into v_count from public.documents d where d.user_id = v_owner and d.kind = 'graphic' and d.name = 'Strap';
    select d.body into v_after from public.documents d where d.id = v_g;
    if v_count is distinct from 1 or v_after -> 'template' is distinct from (v_design -> 'template') || jsonb_build_object('name', 'Strap')
       or v_after -> 'baseline' is distinct from v_design -> 'baseline' or v_after -> 'origin' is distinct from v_design -> 'origin'
       or v_after ->> 'updatedAt' is distinct from '2026-12-01T11:00:00.001Z'
       or (v_after - 'template' - 'baseline' - 'origin' - 'updatedAt') is distinct from (v_lib - 'template' - 'updatedAt') then
      raise exception '0145: the library record changed wrongly: %', v_after;
    end if;
    select d.body into v_after from public.documents d where d.id = v_p;
    if v_after -> 'graphics' -> 0 -> 'template' is distinct from (v_design -> 'template') || jsonb_build_object('name', 'Lower strap')
       or v_after -> 'graphics' -> 0 ->> 'savedAt' is distinct from '2026-12-01T11:00:00.001Z'
       or v_after -> 'graphics' -> 0 ->> 'designAt' is distinct from '2026-12-01T11:00:00.001Z'
       or (v_after -> 'graphics' -> 0) - 'template' - 'savedAt' - 'designAt' is distinct from (v_show -> 'graphics' -> 0) - 'template' - 'savedAt'
       or v_after -> 'graphics' -> 1 is distinct from v_show -> 'graphics' -> 1
       or v_after ->> 'updatedAt' is distinct from '2026-12-01T11:00:00.001Z'
       or (v_after - 'graphics' - 'updatedAt') is distinct from (v_show - 'graphics' - 'updatedAt') then
      raise exception '0145: the production changed more than the copy and the stamp: %', v_after;
    end if;

    -- The same call again replays and writes nothing; another payload under it is a conflict.
    v_answer := public.agent_replace_graphic(v_owner, null, v_op, v_hash, v_g, v_design, '2026-12-01T12:00:00.000Z');
    if v_answer ->> 'outcome' is distinct from 'replayed' or (select d.body from public.documents d where d.id = v_p) is distinct from v_after
       or v_answer -> 'productions' is distinct from jsonb_build_array(jsonb_build_object('id', v_p, 'name', '0145 self-check')) then
      raise exception '0145: the same replace again did not replay, or wrote: %', v_answer;
    end if;
    v_answer := public.agent_replace_graphic(v_owner, null, v_op, repeat('a', 64), v_g, v_design, '2026-12-01T12:00:00.000Z');
    if v_answer ->> 'outcome' is distinct from 'conflict' then
      raise exception '0145: another payload under the operation was not a conflict: %', v_answer;
    end if;

    -- The graphic deleted since: its replay is refused rather than answered as there.
    update public.documents d set deleted = true where d.id = v_g;
    begin
      perform public.agent_replace_graphic(v_owner, null, v_op, v_hash, v_g, v_design, '2026-12-01T12:00:00.000Z');
      raise exception '0145: the replay of a deleted graphic was answered';
    exception when sqlstate 'NC404' then null;
    end;
    update public.documents d set deleted = false where d.id = v_g;

    -- Refusals leave no claim.
    begin
      perform public.agent_replace_graphic(v_owner, null, v_op2, v_hash, v_g,
        jsonb_build_object('template', jsonb_build_object('type', 'fullscreen')), '2026-12-01T12:00:00.000Z');
      raise exception '0145: a new version of another type was accepted';
    exception when sqlstate 'NC422' then null;
    end;
    begin
      perform public.agent_replace_graphic(v_owner, null, v_op2, v_hash, v_pack, v_design, '2026-12-01T12:00:00.000Z');
      raise exception '0145: a pack graphic was replaced';
    exception when sqlstate 'NC423' then null;
    end;
    begin
      perform public.agent_replace_graphic(v_owner, null, v_op3, v_hash, v_p, v_design, '2026-12-01T12:00:00.000Z');
      raise exception '0145: a record that is not a library graphic was replaced';
    exception when sqlstate 'NC404' then null;
    end;
    if exists (select 1 from public.agent_operations o where o.user_id = v_owner and o.operation_id in (v_op2, v_op3)) then
      raise exception '0145: a refused replace left its claim behind';
    end if;

    raise exception '0145 self-check rollback';
  exception when raise_exception then
    if sqlerrm is distinct from '0145 self-check rollback' then raise; end if;
  end;
end $$;
