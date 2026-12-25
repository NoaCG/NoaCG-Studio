-- live-path change: team_designs_put and the form trigger's function team_productions_doc_form replaced, signatures, answers and grants unchanged
--
-- A TEAM PRODUCTION'S OLD DESIGNS GO 30 DAYS AFTER THEY FELL OUT OF USE (#2648).
--
-- 0195 removed a design its production's record had not named for a day, and 0197 stopped that until
-- it was decided whether and when one may go. Decided: after 30 days, as unused stored files.
--
--   * team_designs_put removes a design that has been unnamed for 30 days, at the first put after
--     that, for that production alone. 0195's shorter time above 200 MB is gone;
--   * nothing goes before 1 February 2027, whatever date a design got while 0195 ran. That is 30 days
--     only when this file is applied by 1 January 2027; applied later, a new file must move the day;
--   * a save clears the date of every design the record named until then or names now. Before, only a
--     put did, so a design put back by an Undo and later replaced again kept its first date and could
--     go sooner than 30 days after its last use. The next put dates it anew.
--
-- What stays: a design the record names is never removed, one put removes at most 200 designs and
-- about 20 MB, and the ceiling of 400 MB (0195). A production nobody edits keeps what it has.
--
-- NO DEADLOCK. A save holds the production's row when the trigger touches designs, and skips one that
-- a put holds, so it never waits for a put there; that put clears the design's date itself. A put may
-- wait for a save that just cleared one, until the save commits, but takes the production's row only
-- when nobody holds it (skip locked). So there is no cycle.
--
-- Revert: restore 0197's team_designs_put and 0126's team_productions_doc_form.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.team_productions_doc_form()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    -- 0198: what the record named until this save, or names from it on, is in use (header).
    if old.doc_form is not null or public.team_doc_split(new.doc) then
      update public.team_production_designs d set unnamed_at = null
        from (select u.name from public.team_production_designs u
               where u.production_id = new.id and u.unnamed_at is not null
                 and u.name in (select g->>'designRef' from (values (old.doc), (new.doc)) r(doc),
                                       jsonb_array_elements(case when jsonb_typeof(r.doc->'graphics') = 'array' then r.doc->'graphics' else '[]'::jsonb end) g)
                 for update skip locked) used
       where d.production_id = new.id and d.name = used.name;
    end if;
  end if;
  if not public.team_doc_split(new.doc) then
    new.doc_form := null;
    return new;
  end if;
  if tg_op = 'INSERT' then
    raise exception 'a new team production must be saved whole' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_array_elements(new.doc->'graphics') g
              where jsonb_typeof(g) <> 'object' or jsonb_typeof(g->'designRef') is distinct from 'string' or g ? 'template') then
    raise exception 'a split team production names every design and carries none' using errcode = 'check_violation';
  end if;
  if cardinality(public.team_designs_missing_in(new.id, new.doc)) > 0 then
    raise exception 'a split team production names a design it does not hold' using errcode = 'check_violation';
  end if;
  new.doc_form := 1;
  return new;
end $$;
revoke all on function public.team_productions_doc_form() from public, anon, authenticated;

create or replace function public.team_designs_put(p_id uuid, p_bodies jsonb)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  -- 0198 (header): nothing is removed before this day.
  c_from constant timestamptz := '2027-02-01 00:00+00';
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

  -- 0195: the dates, the removal and the ceiling. The row lock first, then the record as it stands under it.
  select p.doc into v_doc from public.team_productions p where p.id = p_id for no key update skip locked;
  if v_doc is not null then
    -- What stays: the designs the record names and the ones just put, which the save after this names.
    select v_names || coalesce(array_agg(g->>'designRef') filter (where jsonb_typeof(g->'designRef') = 'string'), '{}') into v_kept
      from jsonb_array_elements(case when jsonb_typeof(v_doc->'graphics') = 'array' then v_doc->'graphics' else '[]'::jsonb end) g;
    -- Dated before any is removed, so each has its time from the first put that found it unnamed, by
    -- the clock: a save may have dropped it while this put ran. A design row another put holds is left
    -- to that put.
    update public.team_production_designs d set unnamed_at = case when m.kept then null else clock_timestamp() end
      from (select u.name, u.name = any (v_kept) as kept from public.team_production_designs u
             where u.production_id = p_id and (u.unnamed_at is null) <> (u.name = any (v_kept))
               for update skip locked) m
     where d.production_id = p_id and d.name = m.name;
    if now() >= c_from then
      v_before := now() - interval '30 days';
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

-- Self-check: the grants. The behaviour is e2e/configured/teams.spec.ts, "the stored designs of a team
-- production": the live-path gate lets no migration call these on a production.
do $$
begin
  if has_function_privilege('anon', 'public.team_designs_put(uuid, jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.team_designs_put(uuid, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.team_productions_doc_form()', 'execute') then
    raise exception '0198: a team designs function has the wrong grants';
  end if;
end $$;
