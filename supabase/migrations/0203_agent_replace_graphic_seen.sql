-- AN AGENT'S UPDATE KEEPS WHAT WAS EDITED JUST BEFORE IT (#4537, docs/AGENT_SAVE.md §12).
-- `noacg save --update` replaces a graphic only while nobody edited its design by hand. The API looks
-- at the library record and the copies of it, then writes; a studio save between the two was written
-- over. This function takes what the look saw, `p_seen` = { graphic: <updatedAt>, productions:
-- { <id>: <updatedAt> } }, and writes only over exactly that.
--
-- It locks the graphic, then the caller's own productions that hold it (0145's own filter and
-- order), and compares each locked row's stored `updatedAt` as 0144 does. `rev` is no token here:
-- 0117 gives it to productions only. One that differs, or that the look did not have, raises NC409:
-- nothing written, no claim. Rows only the look had are ignored, since 0145 does not write them.
--
-- THE CLAIM IS LOOKED FOR AFTER THE LOCKS. A second send of the same operation waits here for the
-- first one, sees its claim and goes straight to 0145's replay, whatever the records look like now.
--
-- A PRODUCTION THAT TAKES THE GRAPHIC AFTER THE COMPARISON was no row to lock. 0145 selects again and
-- would write it, so its answer is held against the ids compared here; one more raises NC409, which
-- undoes the writes and the claim together. So does a graphic that was deleted at the first look here
-- and came back before 0145's.
--
-- LOCK ORDER: graphic, productions, claim. 0145 called directly takes the claim first, so the same
-- operation sent down both paths at once can deadlock. PostgreSQL ends one side, the CLI sends it
-- again and is answered; nothing is lost.
--
-- NOT LIVE PATH: called by the agent save door only, and writes what 0145 writes: no publication,
-- live cue or `control_*` row. Additive: one new function. Revert: drop it; the API then writes
-- through 0145 as before.
set lock_timeout = '2s';
set statement_timeout = '30s';

create or replace function public.agent_replace_graphic_seen(
  p_user_id uuid,
  p_key_id uuid,
  p_operation_id uuid,
  p_payload_hash text,
  p_graphic_id uuid,
  p_design jsonb,
  p_at text,
  p_seen jsonb
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_there  boolean;
  v_stamp  jsonb;
  v_held   jsonb;
  v_answer jsonb;
begin
  if jsonb_typeof(p_seen -> 'productions') is distinct from 'object' then
    raise exception 'agent_replace_graphic_seen: what was looked at is required';
  end if;

  select coalesce(d.body -> 'updatedAt', 'null'::jsonb) into v_stamp
    from public.documents d
   where d.id = p_graphic_id and d.user_id = p_user_id and d.kind = 'graphic' and not d.deleted
     for update;
  v_there := found;

  select coalesce(jsonb_object_agg(l.id, l.stamp), '{}'::jsonb) into v_held
    from (select d.id, coalesce(d.body -> 'updatedAt', 'null'::jsonb) as stamp
            from public.documents d
           where d.user_id = p_user_id and d.kind = 'show' and not d.deleted
             and jsonb_typeof(d.body -> 'graphics') = 'array'
             and d.body -> 'graphics' @> jsonb_build_array(jsonb_build_object('graphicId', p_graphic_id::text))
             and not exists (select 1 from public.team_productions t where t.id = d.id)
           order by d.id
             for update) as l;

  -- No such graphic is 0145's own refusal, below.
  if v_there
     and not exists (select 1 from public.agent_operations o where o.user_id = p_user_id and o.operation_id = p_operation_id)
     and (v_stamp is distinct from coalesce(p_seen -> 'graphic', 'null'::jsonb)
          or exists (select 1 from jsonb_each(v_held) as h (id, stamp)
                      where (p_seen -> 'productions' -> h.id) is distinct from h.stamp)) then
    raise exception using errcode = 'NC409', message = 'agent_replace_graphic_seen: a record moved since it was looked at';
  end if;

  v_answer := public.agent_replace_graphic(p_user_id, p_key_id, p_operation_id, p_payload_hash, p_graphic_id, p_design, p_at);

  if v_answer ->> 'outcome' = 'replaced'
     and (not v_there
          or exists (select 1 from jsonb_array_elements(v_answer -> 'productions') as r (p) where not v_held ? (r.p ->> 'id'))) then
    raise exception using errcode = 'NC409', message = 'agent_replace_graphic_seen: a record nobody compared was written';
  end if;
  return v_answer;
end;
$$;
revoke execute on function public.agent_replace_graphic_seen(uuid, uuid, uuid, text, uuid, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.agent_replace_graphic_seen(uuid, uuid, uuid, text, uuid, jsonb, text, jsonb) to service_role;

-- Self-check: the posture.
do $$
declare
  v_sig constant text := 'public.agent_replace_graphic_seen(uuid, uuid, uuid, text, uuid, jsonb, text, jsonb)';
begin
  if has_function_privilege('anon', v_sig, 'execute') or has_function_privilege('authenticated', v_sig, 'execute')
     or not has_function_privilege('service_role', v_sig, 'execute') then
    raise exception '0203: only service_role may execute agent_replace_graphic_seen';
  end if;
end $$;

-- Self-check, the comparison, on a real owner's own made-up records: a graphic that moved, a
-- production that moved and one the look did not have are refused with nothing written and no claim;
-- the look as stored is written; the same call again replays though every stamp has moved. The locks
-- need two connections: e2e/configured/agent-access.spec.ts. Rolled back by a sentinel the block
-- catches, so nothing here deletes. Skipped on an instance with no account yet.
do $$
declare
  v_owner  uuid;
  v_g      uuid := '00000000-0203-4000-8000-00000000000a';
  v_p      uuid := '00000000-0203-4000-8000-0000000000aa';
  v_op     uuid := '00000000-0203-4000-8000-000000000001';
  v_hash   text := repeat('f', 64);
  v_design jsonb := jsonb_build_object('template', jsonb_build_object('name', 'S', 'type', 'lowerthird', 'html', '<p>v2</p>'));
  v_seen   jsonb := jsonb_build_object('graphic', '2026-12-01T10:00:00.000Z',
                                       'productions', jsonb_build_object('00000000-0203-4000-8000-0000000000aa', '2026-12-01T11:00:00.000Z',
                                                                         '00000000-0203-4000-8000-0000000000ff', 'gone since'));
  v_stale  jsonb;
  v_before jsonb;
  v_answer jsonb;
begin
  select id into v_owner from auth.users limit 1;
  if v_owner is null then
    raise notice '0203 self-check skipped: no account on this instance';
    return;
  end if;
  begin
    insert into public.documents (id, user_id, kind, name, body, deleted)
    values (v_g, v_owner, 'graphic', 'S', jsonb_build_object('id', v_g, 'name', 'S', 'type', 'lowerthird', 'updatedAt', '2026-12-01T10:00:00.000Z',
              'template', jsonb_build_object('name', 'S', 'type', 'lowerthird', 'html', '<p>v1</p>')), false),
           (v_p, v_owner, 'show', '0203 self-check', jsonb_build_object('id', v_p, 'name', '0203 self-check', 'version', 2, 'updatedAt', '2026-12-01T11:00:00.000Z',
              'cues', '[]'::jsonb, 'graphics', jsonb_build_array(jsonb_build_object('id', 'pool-1', 'name', 'S', 'graphicId', v_g,
                'template', jsonb_build_object('name', 'S', 'type', 'lowerthird', 'html', '<p>v1</p>')))), false);
    select jsonb_object_agg(d.id, d.body) into v_before from public.documents d where d.id in (v_g, v_p);

    foreach v_stale in array array[
      v_seen || '{"graphic":"2026-12-01T09:59:59.000Z"}'::jsonb,
      v_seen || '{"graphic":null}'::jsonb,
      v_seen || jsonb_build_object('productions', jsonb_build_object(v_p, '2026-12-01T10:59:59.000Z')),
      v_seen || '{"productions":{}}'::jsonb
    ] loop
      begin
        perform public.agent_replace_graphic_seen(v_owner, null, v_op, v_hash, v_g, v_design, '2026-12-01T12:00:00.000Z', v_stale);
        raise exception '0203: written over a record that was not the one looked at: %', v_stale;
      exception when sqlstate 'NC409' then null;
      end;
    end loop;
    if (select jsonb_object_agg(d.id, d.body) from public.documents d where d.id in (v_g, v_p)) is distinct from v_before
       or exists (select 1 from public.agent_operations o where o.user_id = v_owner and o.operation_id = v_op) then
      raise exception '0203: a refused update wrote something or left its claim';
    end if;

    v_answer := public.agent_replace_graphic_seen(v_owner, null, v_op, v_hash, v_g, v_design, '2026-12-01T12:00:00.000Z', v_seen);
    if v_answer ->> 'outcome' is distinct from 'replaced'
       or (select count(*) from public.documents d where d.id in (v_g, v_p) and d.body::text like '%<p>v2</p>%') is distinct from 2::bigint then
      raise exception '0203: the look as stored was not written: %', v_answer;
    end if;
    v_answer := public.agent_replace_graphic_seen(v_owner, null, v_op, v_hash, v_g, v_design, '2026-12-01T12:00:00.000Z', v_seen);
    if v_answer ->> 'outcome' is distinct from 'replayed' then
      raise exception '0203: the same update again did not replay: %', v_answer;
    end if;

    raise exception '0203 self-check rollback';
  exception when raise_exception then
    if sqlerrm is distinct from '0203 self-check rollback' then raise; end if;
  end;
end $$;
