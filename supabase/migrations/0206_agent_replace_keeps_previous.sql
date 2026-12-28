set lock_timeout = '2s';
set statement_timeout = '30s';

-- THE VERSION AN AGENT REPLACES IS KEPT (#4849, docs/AGENT_SAVE.md section 12).
--
-- `noacg save --replace` and `--update` write a new design over a library graphic. The design that
-- was there now stays on the same record, as `previous` = { template, baseline?, origin?,
-- replacedAt }, and the library offers Restore. ONE copy: a later replace takes the slot.
--
-- SAVES IN A ROW KEEP THE VERSION BEFORE THE FIRST OF THEM. An agent often saves several times while
-- it works, and its own last attempt is not the version somebody misses. So a replace leaves the slot
-- when the design it writes over is itself an agent's save (`origin.design`), less than an hour old
-- and untouched since (the record's `updatedAt` is still that save's `replacedAt`). Only `replacedAt`
-- moves, so the next save is measured from this one. A person's save or rename moves `updatedAt` and
-- a Restore removes the stamp, and the version they left then takes the slot.
--
-- agent_replace_graphic_kept locks the graphic, reads its design, lets 0145 (no `p_seen`) or 0203
-- (with it) do the replace unchanged, and writes `previous` in the same transaction. Their refusals
-- raise through it, and a replay or a conflict writes nothing, the copy included.
--
-- THE SAME DESIGN SENT AGAIN KEEPS THE COPY THAT IS THERE, or a repeated save would push out the
-- version worth having. agent_same_design_sent compares the whole template apart from its name,
-- and each file by content: the studio stores a file the agent sent under another name (its sha-256
-- or a 32-bit hash, src/backend/assets.ts), and `origin.design` (api/_lib/me/designStamp.ts) holds
-- both names of each file sent. What cannot be decided counts as another design, which is then kept.
--
-- LOCK ORDER: graphic, productions, claim or graphic, claim, productions, always the graphic first,
-- so two replaces of one graphic wait for each other here. 0145 called directly (an API deployed
-- before this file) takes the claim first: the same operation down both paths can deadlock, one side
-- is ended, and the CLI sends it again.
--
-- NOT SHARED. review_share and agent_review_item (0178) read a graphic whole. The version before may
-- be a person's own work that they never agreed to share, so both now leave `previous` out. Nothing
-- else in them changes, and their grants stay.
--
-- NOT LIVE PATH: writes no publication, live cue or `control_*` row, and no production beyond what
-- 0145 writes. Revert: drop the two new functions (the API then saves through 0145 and 0203) and
-- leave the other two as they are.

create or replace function public.agent_same_design_sent(p_stored jsonb, p_sent jsonb, p_files jsonb)
returns boolean language sql immutable security invoker set search_path = '' as $$
  with stored as (
    select f.e, f.e ->> 'data' as data, f.n
      from jsonb_array_elements(case when jsonb_typeof(p_stored -> 'assets') = 'array' then p_stored -> 'assets' else '[]'::jsonb end) with ordinality as f (e, n)
  ), sent as (
    select f.e, f.e ->> 'data' as data, f.n
      from jsonb_array_elements(case when jsonb_typeof(p_sent -> 'assets') = 'array' then p_sent -> 'assets' else '[]'::jsonb end) with ordinality as f (e, n)
  )
  select (p_stored - 'name' - 'assets') is not distinct from (p_sent - 'name' - 'assets')
     and not exists (
       select 1 from stored s full join sent t on t.n = s.n
        where not coalesce(
          s.e - 'data' = t.e - 'data'
          and (s.data = t.data or exists (
            select 1 from jsonb_array_elements(case when jsonb_typeof(p_files) = 'array' then p_files else '[]'::jsonb end) as k (name)
             where k.name ->> 0 = t.e ->> 'path'
               and case
                     when s.data ~ '^spx-storage:.*/s256-[0-9a-f]{64}$' then right(s.data, 64) = k.name ->> 1
                     when s.data ~ '^spx-storage:.*/[0-9a-f]{8}$' then right(s.data, 8) = k.name ->> 2
                     when s.data like 'data:%' then encode(sha256(convert_to(s.data, 'UTF8')), 'hex') = k.name ->> 1
                     else false
                   end)), false));
$$;
revoke all on function public.agent_same_design_sent(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agent_same_design_sent(jsonb, jsonb, jsonb) to service_role;

create or replace function public.agent_replace_graphic_kept(
  p_user_id uuid,
  p_key_id uuid,
  p_operation_id uuid,
  p_payload_hash text,
  p_graphic_id uuid,
  p_design jsonb,
  p_at text,
  p_seen jsonb default null
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_before jsonb;
  v_answer jsonb;
  v_iso    constant text := '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$';
begin
  select d.body into v_before
    from public.documents d
   where d.id = p_graphic_id and d.user_id = p_user_id and d.kind = 'graphic' and not d.deleted
     for update;

  if p_seen is null then
    v_answer := public.agent_replace_graphic(p_user_id, p_key_id, p_operation_id, p_payload_hash, p_graphic_id, p_design, p_at);
  else
    v_answer := public.agent_replace_graphic_seen(p_user_id, p_key_id, p_operation_id, p_payload_hash, p_graphic_id, p_design, p_at, p_seen);
  end if;

  if v_answer ->> 'outcome' is distinct from 'replaced' then
    return v_answer;
  end if;
  if jsonb_typeof(v_before -> 'previous' -> 'template') = 'object'
     and jsonb_typeof(v_before -> 'origin' -> 'design') = 'object'
     and v_before ->> 'updatedAt' = v_before -> 'previous' ->> 'replacedAt'
     and (case when v_before ->> 'updatedAt' ~ v_iso
               then (v_answer ->> 'updatedAt')::timestamptz - (v_before ->> 'updatedAt')::timestamptz < interval '1 hour'
               else false end) then
    update public.documents d
       set body = jsonb_set(d.body, '{previous,replacedAt}', v_answer -> 'updatedAt')
     where d.id = p_graphic_id and d.user_id = p_user_id;
  elsif jsonb_typeof(v_before -> 'template') = 'object'
     and not public.agent_same_design_sent(v_before -> 'template', p_design -> 'template', p_design -> 'origin' -> 'design' -> 'files') then
    update public.documents d
       set body = d.body || jsonb_build_object('previous',
             jsonb_build_object('template', v_before -> 'template', 'replacedAt', v_answer ->> 'updatedAt')
             || case when jsonb_typeof(v_before -> 'baseline') = 'object' then jsonb_build_object('baseline', v_before -> 'baseline') else '{}'::jsonb end
             || case when jsonb_typeof(v_before -> 'origin') = 'object' then jsonb_build_object('origin', v_before -> 'origin') else '{}'::jsonb end)
     where d.id = p_graphic_id and d.user_id = p_user_id;
  end if;
  return v_answer;
end;
$$;
revoke all on function public.agent_replace_graphic_kept(uuid, uuid, uuid, text, uuid, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.agent_replace_graphic_kept(uuid, uuid, uuid, text, uuid, jsonb, text, jsonb) to service_role;

-- 0178's share, without the version before.
create or replace function public.review_share(p_graphic uuid, p_version text, p_note text default '')
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_note text := btrim(coalesce(p_note, ''));
  v_at timestamptz;
begin
  if v_user is null or public.is_suspended() then
    raise exception 'sign in to share a graphic' using errcode = '42501';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'the note is longer than 500 characters' using errcode = '22001';
  end if;
  -- Two shares at once must not both count 49.
  perform pg_advisory_xact_lock(hashtextextended('agent_review_items:' || v_user::text, 0));
  v_at := public.review_share_state(p_graphic);
  if v_at is not null then
    return v_at;
  end if;
  if (select count(*) from public.agent_review_items i where i.user_id = v_user and i.shared is not null) >= 50 then
    raise exception 'too many shared graphics' using errcode = '54000';
  end if;
  insert into public.agent_review_items (user_id, operation_id, document_ids, brief, shared)
  select v_user, d.id, '{}', coalesce(nullif(v_note, ''), '(shared without a note)'), d.body - 'previous'
    from public.documents d
   where d.id = p_graphic and d.user_id = v_user and d.kind = 'graphic' and not d.deleted
     and d.body ->> 'updatedAt' = p_version
  returning created_at into v_at;
  return v_at;
end;
$$;

-- 0178's item, without the version before.
create or replace function public.agent_review_item(p_reviewer uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := public.agent_review_role(p_reviewer);
  v_item jsonb;
begin
  perform public.agent_review_stamp(p_item);
  select jsonb_build_object(
           'id', i.id, 'owner', i.user_id, 'createdAt', i.created_at, 'brief', i.brief,
           'shared', i.shared is not null,
           'graphics', case when i.shared is not null then jsonb_build_array(jsonb_build_object(
             'id', i.operation_id, 'name', i.shared ->> 'name', 'record', i.shared)) else (
             select jsonb_agg(jsonb_build_object(
                      'id', g.document_id,
                      'name', d.name,
                      'record', case when d.deleted then null else d.body - 'previous' end,
                      'outcome', i.outcomes -> g.document_id::text,
                      'delivery', case when r.id is not null then jsonb_build_object(
                        'state', r.state, 'productionId', r.production_id, 'at', r.updated_at) end)
                    order by g.place)
               from unnest(i.document_ids) with ordinality as g(document_id, place)
               left join public.documents d on d.id = g.document_id and d.user_id = i.user_id
               left join public.agent_deliveries r
                 on r.kind = 'graphic' and r.resource_id = g.document_id and r.user_id = i.user_id) end,
           'feedback', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'id', f.id, 'createdAt', f.created_at, 'look', f.look, 'use', f.use, 'note', f.note,
                      'answeredBy', f.answered_by) order by f.created_at), '[]'::jsonb)
               from public.agent_review_feedback f where f.item_id = i.id))
    into v_item
    from public.agent_review_items i
   where i.id = p_item;
  if v_item is null then
    return null;
  end if;

  insert into public.admin_audit_log (actor_id, actor_role, action, target_type, target_id, summary)
  values (p_reviewer, v_role, 'review.read', 'review_item', p_item::text, 'read a review item');
  return v_item;
end;
$$;

-- Self-check: the posture.
do $$
declare
  v_sig constant text := 'public.agent_replace_graphic_kept(uuid, uuid, uuid, text, uuid, jsonb, text, jsonb)';
begin
  if has_function_privilege('anon', v_sig, 'execute') or has_function_privilege('authenticated', v_sig, 'execute')
     or not has_function_privilege('service_role', v_sig, 'execute')
     or has_function_privilege('authenticated', 'public.agent_same_design_sent(jsonb, jsonb, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.review_share(uuid, text, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.review_share(uuid, text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.agent_review_item(uuid, uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.agent_review_item(uuid, uuid)', 'execute') then
    raise exception '0206: the wrong role may execute a function of this file';
  end if;
end $$;

-- Self-check, the behaviour, on a real owner's own made-up graphic: a replace keeps what it wrote
-- over; a later one takes the slot, one more save in a row does not; a replay, a refusal and the same design again, its picture
-- stored under another name since, leave it; a changed field is another design; the copy is not
-- shared. Rolled back by a sentinel the block catches, so nothing here deletes. Skipped on an
-- instance with no account yet.
do $$
declare
  v_owner  uuid;
  v_g      uuid := '00000000-0206-4000-8000-00000000000a';
  v_pic    text := 'data:image/png;base64,QUJD';
  v_v1     jsonb := jsonb_build_object('name', 'Strap', 'type', 'lowerthird', 'html', '<p>v1</p>');
  v_v2     jsonb;
  v_body   jsonb;
  v_answer jsonb;
  v_hash   text := repeat('f', 64);
begin
  select u.id into v_owner from auth.users u
   where not exists (select 1 from public.user_accounts a where a.user_id = u.id and a.state = 'suspended')
     and (select count(*) from public.agent_review_items i where i.user_id = u.id and i.shared is not null) < 50
   limit 1;
  if v_owner is null then
    raise notice '0206 self-check skipped: no account on this instance';
    return;
  end if;
  begin
    insert into public.documents (id, user_id, kind, name, body, deleted)
    values (v_g, v_owner, 'graphic', 'Strap', jsonb_build_object('id', v_g, 'name', 'Strap', 'type', 'lowerthird', 'updatedAt', '2026-12-01T10:00:00.000Z',
      'template', v_v1, 'baseline', v_v1, 'origin', jsonb_build_object('tool', 'hand')), false);
    v_v2 := jsonb_build_object('template', jsonb_build_object('name', 'Built', 'type', 'lowerthird', 'html', '<p>v2</p>', 'assets',
              jsonb_build_array(jsonb_build_object('path', 'a.png', 'data', v_pic))),
      'origin', jsonb_build_object('tool', 'noacg-cli', 'design', jsonb_build_object('code', 'c', 'files',
        jsonb_build_array(jsonb_build_array('a.png', encode(sha256(convert_to(v_pic, 'UTF8')), 'hex'), '0a1b2c3d')))));

    v_answer := public.agent_replace_graphic_kept(v_owner, null, '00000000-0206-4000-8000-000000000001', v_hash, v_g, v_v2, '2026-12-01T11:00:00.000Z');
    select d.body into v_body from public.documents d where d.id = v_g;
    if v_answer ->> 'outcome' is distinct from 'replaced' or v_body ->> 'updatedAt' is distinct from v_answer ->> 'updatedAt'
       or v_body -> 'template' ->> 'html' is distinct from '<p>v2</p>'
       or v_body -> 'previous' is distinct from jsonb_build_object('template', v_v1, 'baseline', v_v1, 'origin', jsonb_build_object('tool', 'hand'), 'replacedAt', v_answer ->> 'updatedAt') then
      raise exception '0206: the version replaced was not kept: %', v_body;
    end if;

    -- Replayed, refused, and the same design with its picture under either stored name: the copy stays.
    v_answer := public.agent_replace_graphic_kept(v_owner, null, '00000000-0206-4000-8000-000000000001', v_hash, v_g, v_v2, '2026-12-01T12:00:00.000Z');
    if v_answer ->> 'outcome' is distinct from 'replayed' or (select d.body from public.documents d where d.id = v_g) is distinct from v_body then
      raise exception '0206: a replay wrote something: %', v_answer;
    end if;
    begin
      perform public.agent_replace_graphic_kept(v_owner, null, '00000000-0206-4000-8000-000000000002', v_hash, v_g,
        jsonb_build_object('template', jsonb_build_object('type', 'fullscreen')), '2026-12-01T12:00:00.000Z');
      raise exception '0206: another type was accepted';
    exception when sqlstate 'NC422' then null;
    end;
    for v_n in 3..5 loop
      update public.documents d set body = jsonb_set(d.body, '{template,assets,0,data}', to_jsonb(case v_n
        when 3 then 'spx-storage:' || v_owner || '/0a1b2c3d'
        when 4 then 'spx-storage:' || v_owner || '/s256-' || encode(sha256(convert_to(v_pic, 'UTF8')), 'hex')
        else v_pic end)) where d.id = v_g;
      v_answer := public.agent_replace_graphic_kept(v_owner, null, ('00000000-0206-4000-8000-00000000000' || v_n)::uuid, v_hash, v_g, v_v2, '2026-12-01T13:00:00.000Z');
      if v_answer ->> 'outcome' is distinct from 'replaced' or (select d.body -> 'previous' from public.documents d where d.id = v_g) is distinct from v_body -> 'previous' then
        raise exception '0206: the same design again took the slot (%)', v_n;
      end if;
    end loop;

    -- Only the fields changed: another design, so the one before takes the slot. With the look, as 0203.
    select d.body into v_body from public.documents d where d.id = v_g;
    v_answer := public.agent_replace_graphic_kept(v_owner, null, '00000000-0206-4000-8000-000000000006', v_hash, v_g,
      jsonb_set(v_v2, '{template,fields}', '[{"field":"new"}]'::jsonb), '2026-12-01T14:00:00.000Z',
      jsonb_build_object('graphic', v_body -> 'updatedAt', 'productions', '{}'::jsonb));
    if v_answer ->> 'outcome' is distinct from 'replaced' or (select d.body -> 'previous' -> 'template' from public.documents d where d.id = v_g) is distinct from v_body -> 'template'
       or (select d.body -> 'previous' ? 'baseline' from public.documents d where d.id = v_g) then
      raise exception '0206: a changed field did not keep the design before it';
    end if;

    -- Saves in a row (7 to 9, the same design again as 8) leave the slot. After an hour (10), once
    -- somebody touched the graphic (11) and once somebody restored it, which leaves the two stamps
    -- equal and removes the design stamp (12), the design written over takes it.
    select d.body -> 'previous' into v_body from public.documents d where d.id = v_g;
    for v_n in 7..12 loop
      if v_n = 11 then
        update public.documents d set body = d.body || '{"updatedAt": "2026-12-01T17:05:00.000Z"}'::jsonb where d.id = v_g;
      elsif v_n = 12 then
        update public.documents d set body = d.body #- '{origin,design}' where d.id = v_g;
      end if;
      v_answer := public.agent_replace_graphic_kept(v_owner, null, ('00000000-0206-4000-8000-0000000001' || lpad(v_n::text, 2, '0'))::uuid, v_hash, v_g,
        jsonb_set(v_v2, '{template,html}', to_jsonb('row ' || case v_n when 8 then 7 else v_n end)),
        (array['2026-12-01T14:40:00.000Z', '2026-12-01T15:20:00.000Z', '2026-12-01T16:00:00.000Z', '2026-12-01T17:00:00.000Z', '2026-12-01T17:10:00.000Z', '2026-12-01T17:20:00.000Z'])[v_n - 6]);
      if exists (select 1 from public.documents d where d.id = v_g and case when v_n < 10
           then d.body -> 'previous' is distinct from v_body || jsonb_build_object('replacedAt', v_answer -> 'updatedAt')
           else d.body -> 'previous' -> 'template' ->> 'html' is distinct from 'row ' || (v_n - 1) end) then
        raise exception '0206: a save in a row, or after one, kept the wrong version (%)', v_n;
      end if;
    end loop;

    perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    perform public.review_share(v_g, v_answer ->> 'updatedAt', '');
    if (select i.shared ? 'previous' or not i.shared ? 'template' from public.agent_review_items i where i.user_id = v_owner and i.operation_id = v_g) is distinct from false then
      raise exception '0206: the version before was shared, or the graphic was not';
    end if;
    raise exception '0206 self-check rollback';
  exception when raise_exception then
    if sqlerrm is distinct from '0206 self-check rollback' then raise; end if;
  end;
end $$;

-- Ordinary timeouts last, with room for the ledger row of a file this size (supabase/AGENTS.md,
-- "A large file leaves the ledger insert room").
set lock_timeout = '2s';
set statement_timeout = '1s';
