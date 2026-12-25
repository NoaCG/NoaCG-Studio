-- live-path change: team_designs_put's body replaced, signature, answer and grants unchanged
--
-- A TEAM PRODUCTION'S UNUSED DESIGNS ARE KEPT AGAIN (#2648).
--
-- 0195 made team_designs_put remove a design its production's record had not named for a day. An old
-- design can be the last copy of a look someone changed or took out, so whether and when one may go
-- is the owner's decision. Until then nothing is removed: this is 0195's function with
-- its removal switched off (`c_remove`). Its code stays: the surface legs would read its internal
-- alias `earlier` as an answer this function no longer gives.
--
-- What stays from 0195: the ceiling (400 MB of designs named, being put or first stored in the last
-- ten minutes) and the date a design was first found unnamed, which removes nothing by itself. As
-- before 0195, the table grows by one design per design change until the production is deleted.
--
-- A later removal must not trust the dates alone: by then many are old, and it would start on them
-- at the first put.
--
-- Revert: restore 0195's team_designs_put, only once removing is decided.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.team_designs_put(p_id uuid, p_bodies jsonb)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  -- 0197: off until removing is decided (header).
  c_remove constant boolean := false;
  c_hurry constant bigint := 200000000;
  c_total constant bigint := 400000000;
  c_prune constant bigint := 20000000;
  v_names text[] := '{}';
  v_body  jsonb;
  v_text  text;
  v_name  text;
  v_doc   jsonb;
  v_kept  text[];
  v_before timestamptz;
begin
  perform public.team_production_member(p_id);
  if jsonb_typeof(p_bodies) is distinct from 'array' then
    raise exception 'designs must be a list' using errcode = 'check_violation';
  end if;
  for v_body in select b from jsonb_array_elements(p_bodies) b loop
    if jsonb_typeof(v_body) is distinct from 'object' then
      raise exception 'a design must be a JSON object' using errcode = 'check_violation';
    end if;
    v_text := v_body::text;
    if octet_length(v_text) > 40000000 then
      raise exception 'this design is too large to save' using errcode = 'check_violation';
    end if;
    v_names := v_names || encode(extensions.digest(convert_to(v_text, 'UTF8'), 'sha256'), 'hex');
  end loop;
  -- In the order of their names, so two puts of the same designs never each hold one the other wants.
  for v_name, v_body in
    select distinct on (n.name) n.name, p_bodies->(n.at::int - 1) from unnest(v_names) with ordinality n(name, at) order by n.name
  loop
    -- Put again: wanted now, so its date is cleared.
    insert into public.team_production_designs as d (production_id, name, body, bytes)
    values (p_id, v_name, v_body, octet_length(v_body::text))
    on conflict (production_id, name) do update set unnamed_at = null where d.unnamed_at is not null;
  end loop;

  -- 0195: the dates, the removal (off) and the ceiling. The row lock first, then the record as it stands under it.
  select p.doc into v_doc from public.team_productions p where p.id = p_id for no key update skip locked;
  if v_doc is not null then
    -- What stays: the designs the record names and the ones just put, which the save after this names.
    select v_names || coalesce(array_agg(g->>'designRef') filter (where jsonb_typeof(g->'designRef') = 'string'), '{}') into v_kept
      from jsonb_array_elements(case when jsonb_typeof(v_doc->'graphics') = 'array' then v_doc->'graphics' else '[]'::jsonb end) g;
    -- Dated before any is removed, so each has its time from the first put that found it unnamed. A
    -- design row another put holds is left to that put.
    update public.team_production_designs d set unnamed_at = case when m.kept then null else now() end
      from (select u.name, u.name = any (v_kept) as kept from public.team_production_designs u
             where u.production_id = p_id and (u.unnamed_at is null) <> (u.name = any (v_kept))
               for update skip locked) m
     where d.production_id = p_id and d.name = m.name;
    if c_remove then
      select now() - case when coalesce(sum(d.bytes), 0) > c_hurry then interval '10 minutes' else interval '1 day' end into v_before
        from public.team_production_designs d where d.production_id = p_id;
      delete from public.team_production_designs d
       using (select u.name from public.team_production_designs u
               where u.production_id = p_id and u.name <> all (v_kept) and u.unnamed_at < v_before
                 and u.name in (select o.name
                                  from (select w.name, w.unnamed_at,
                                               sum(w.bytes) over (order by w.unnamed_at, w.name) - w.bytes as earlier
                                          from public.team_production_designs w
                                         where w.production_id = p_id and w.name <> all (v_kept) and w.unnamed_at < v_before) o
                                 where o.earlier < c_prune order by o.unnamed_at, o.name limit 200)
                 for update skip locked) gone
       where d.production_id = p_id and d.name = gone.name;
    end if;
    -- Only what is wanted, or new enough to be part of this save, counts: counting the old designs
    -- would refuse every put once they are many.
    if (select coalesce(sum(d.bytes), 0) from public.team_production_designs d where d.production_id = p_id
          and (d.name = any (v_kept) or d.created_at > now() - interval '10 minutes')) > c_total then
      raise exception 'the graphics of this production are too large to save together (400 MB at most)' using errcode = 'check_violation';
    end if;
  end if;
  return v_names;
end $$;
revoke all on function public.team_designs_put(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.team_designs_put(uuid, jsonb) to authenticated;

-- Self-check: the grants, and that the function removes nothing. The behaviour is
-- e2e/configured/teams.spec.ts, "a put keeps the designs nothing names".
do $$
begin
  if has_function_privilege('anon', 'public.team_designs_put(uuid, jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.team_designs_put(uuid, jsonb)', 'execute') then
    raise exception '0197: team_designs_put has the wrong grants';
  end if;
  if (select p.prosrc from pg_catalog.pg_proc p where p.oid = 'public.team_designs_put(uuid, jsonb)'::regprocedure) !~ 'c_remove constant boolean := false;' then
    raise exception '0197: team_designs_put still removes designs';
  end if;
end $$;
