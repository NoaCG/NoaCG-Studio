-- live-path change: team_designs_put's body replaced, signature, answer and grants unchanged
--
-- A TEAM PRODUCTION'S UNUSED DESIGNS ARE REMOVED, AND ITS DESIGNS HAVE A CEILING (#2648).
--
-- 0126 stores each graphic design of a team production once, under the name of its content. Every
-- change to a design adds one (85 to 146 KB) and nothing removed any, so the table grew with every
-- edit until the production was deleted. It only ever grows in team_designs_put, so that is where
-- it is kept in bounds, for that production alone:
--
--   * a design the stored record does not name is dated (`unnamed_at`, 0189) at the next put, and removed
--     at the first put a day later. A design the record names is never removed;
--   * above 200 MB in one production that day is ten minutes, still long enough for a save sent as
--     several puts to name what the first of them stored;
--   * when the designs the record names, the ones being put and those first stored in the last ten
--     minutes (earlier puts of the same save) are above 400 MB together, the put is refused.
--     Old and new count, so a production up to half of that can replace every design it has. 60
--     graphics are about 9 MB: none in use comes near it;
--   * one put removes at most 200 designs, and about 20 MB plus the design that crosses that, so a
--     large backlog goes over several and no save nears its 8 s for it.
--
-- WHY NOTHING NAMED CAN GO. The record is read under the row lock every save takes before it checks
-- that it holds each design it names (team_production_store, team_production_patch and the form
-- trigger, 0126). So a save either committed before, and its names are seen here, or it checks
-- after, and is told what is missing. When a save holds the row, the cleaning is left to the next
-- put: nothing waits for the row here.
--
-- A page that still knows the name of a removed design (an Undo after a day) is told it is missing
-- and puts it again, as 0126 built. The day is there so that a page still reading the record
-- before this one finds its designs, and Undo need not send them again. It counts from the first put
-- that found a design unnamed, and a record that named it in between without a put does not restart
-- it: such a read is told the design is missing and reads again.
--
-- What does not change: what a put stores, the names it answers, who may call it, the 40 MB limit
-- of one design, reads and saves. A production nobody edits keeps what it has.
--
-- Revert: restore 0126's team_designs_put.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.team_designs_put(p_id uuid, p_bodies jsonb)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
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
    -- Put again: wanted now, so its day starts over.
    insert into public.team_production_designs as d (production_id, name, body, bytes)
    values (p_id, v_name, v_body, octet_length(v_body::text))
    on conflict (production_id, name) do update set unnamed_at = null where d.unnamed_at is not null;
  end loop;

  -- 0190: the cleaning (header). The row lock first, then the record as it stands under it.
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
    -- Only what is wanted, or new enough to be part of this save, counts: a refusal undoes the
    -- cleaning above, so counting a backlog would refuse every put after it too.
    if (select coalesce(sum(d.bytes), 0) from public.team_production_designs d where d.production_id = p_id
          and (d.name = any (v_kept) or d.created_at > now() - interval '10 minutes')) > c_total then
      raise exception 'the graphics of this production are too large to save together (400 MB at most)' using errcode = 'check_violation';
    end if;
  end if;
  return v_names;
end $$;
revoke all on function public.team_designs_put(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.team_designs_put(uuid, jsonb) to authenticated;

-- Self-check, the grants. The behaviour is e2e/configured/teams.spec.ts, "a put removes the designs
-- nothing has named for a day": this file may call a live function only on a production of its own.
do $$
begin
  if has_function_privilege('anon', 'public.team_designs_put(uuid, jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.team_designs_put(uuid, jsonb)', 'execute') then
    raise exception '0190: team_designs_put has the wrong grants';
  end if;
end $$;
