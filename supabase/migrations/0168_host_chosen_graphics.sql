-- live-path change: host_set accepts one more kind of listed graphic, `chosen`, and 24 fields a graphic; signature and grants unchanged
--
-- HOST PAGE: GRAPHICS THE OPERATOR TICKS (docs/work-specs/host-page/spec.md D3, AC-2; #3659).
--
-- The Host tab's list becomes a checklist: besides the message graphic and the quiz boards, any
-- graphic the operator ticks reaches the host page as text. host_set (0150) refused a kind it did
-- not know, so this admits `chosen`, and 24 fields a graphic
-- where 0150 took 8, since a schedule or a line-up holds more text than a quiz. The rest of the body is 0150's, word for word, and a patch
-- it accepted before is stored exactly as before. host_view_by_slug passes the kind through.
-- Nothing here locks a table a client uses. Revert: re-create 0150's body.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.host_set(p_slug text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_key   text;
  v_state jsonb;
  v_host  jsonb;
  v_g     jsonb;
  v_f     jsonb;
begin
  -- The control slug is the capability, as for every operator write. No audience feature check:
  -- a note to the host is not audience participation, and the kill switch must not silence it.
  select s.id into v_show from public.control_shows s where s.slug = p_slug and p_slug is not null;
  if v_show is null then
    raise exception 'unknown control page';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then
    raise exception 'not a host patch';
  end if;
  if p_patch = '{}'::jsonb then
    select coalesce(s.audience_state->'host', '{}'::jsonb) into v_state from public.control_shows s where s.id = v_show;
    return v_state;
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key not in ('graphics', 'note') then
      raise exception 'not a host patch';
    end if;
  end loop;
  v_host := p_patch;
  -- The host part. Every value the host read later uses as a key or prints is checked here, so a
  -- malformed entry is refused at the write rather than breaking the presenter's tablet mid-show.
  if v_host ? 'note' then
    if jsonb_typeof(v_host->'note') <> 'string' then
      raise exception 'not a host patch';
    end if;
    v_host := v_host || jsonb_build_object(
      'note', btrim(left(v_host->>'note', 200)),
      'noteAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  if v_host ? 'graphics' then
    if jsonb_typeof(v_host->'graphics') <> 'array' or jsonb_array_length(v_host->'graphics') > 64
       or (select count(distinct x.value->>'g') from jsonb_array_elements(v_host->'graphics') x)
          <> jsonb_array_length(v_host->'graphics') then
      raise exception 'not a host patch';
    end if;
    for v_g in select x.value from jsonb_array_elements(v_host->'graphics') x loop
      if jsonb_typeof(v_g) <> 'object'
         or exists (select 1 from jsonb_object_keys(v_g) k where k not in ('g', 'kind', 'fields', 'answer'))
         or coalesce(jsonb_typeof(v_g->'g'), '') <> 'string' or length(v_g->>'g') not between 1 and 200
         or coalesce(v_g->>'kind', '') not in ('message', 'quiz', 'chosen')
         or coalesce(jsonb_typeof(v_g->'fields'), '') <> 'array' or jsonb_array_length(v_g->'fields') > 24
         or jsonb_typeof(coalesce(v_g->'answer', 'null'::jsonb)) not in ('null', 'string')
         or length(coalesce(v_g->>'answer', '')) > 200 then
        raise exception 'not a host patch';
      end if;
      for v_f in select y.value from jsonb_array_elements(v_g->'fields') y loop
        if jsonb_typeof(v_f) <> 'object'
           or exists (select 1 from jsonb_object_keys(v_f) k where k not in ('f', 'label'))
           or coalesce(jsonb_typeof(v_f->'f'), '') <> 'string' or length(v_f->>'f') not between 1 and 200
           or coalesce(jsonb_typeof(v_f->'label'), '') <> 'string' or length(v_f->>'label') > 60 then
          raise exception 'not a host patch';
        end if;
      end loop;
    end loop;
  end if;
  update public.control_shows s
    set audience_state = s.audience_state || jsonb_build_object('host',
          case when jsonb_typeof(s.audience_state->'host') = 'object' then s.audience_state->'host'
               else '{}'::jsonb end || v_host)
    where s.id = v_show
    returning s.audience_state->'host' into v_state;
  return v_state;
end $$;
revoke all on function public.host_set(text, jsonb) from public, anon, authenticated;
grant execute on function public.host_set(text, jsonb) to anon, authenticated;

-- CALLED on a throwaway production in a block that is always rolled back (0150's shape).
do $$
declare
  v_owner   uuid;
  v_show    uuid := gen_random_uuid();
  v_slug    text;
  v_refused boolean := false;
begin
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.host_set(text,jsonb)'::regprocedure)
     or not has_function_privilege('anon', 'public.host_set(text,jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.host_set(text,jsonb)', 'execute')
     or exists (select 1 from information_schema.routine_privileges
                 where routine_schema = 'public' and routine_name = 'host_set' and grantee = 'PUBLIC') then
    raise exception '0168 self-check failed: host_set lost its shape or its grants';
  end if;
  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0168 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;
  begin
    insert into public.control_shows (id, owner_id, title) values (v_show, v_owner, '0168 self-check');
    select s.slug into v_slug from public.control_shows s where s.id = v_show;
    if public.host_set(v_slug, '{"graphics":[{"g":"Strap","kind":"chosen","fields":[{"f":"f0","label":"Name"}],"answer":null}]}'::jsonb)
         ->'graphics'->0->>'kind' is distinct from 'chosen' then
      raise exception '0168 self-check failed: a chosen graphic was not stored';
    end if;
    begin
      perform public.host_set(v_slug, '{"graphics":[{"g":"Strap","kind":"lower third","fields":[]}]}'::jsonb);
    exception when raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception '0168 self-check failed: a host graphic of an unknown kind was accepted';
    end if;
    raise exception '0168 self-check passed';
  exception when others then
    if sqlerrm <> '0168 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
