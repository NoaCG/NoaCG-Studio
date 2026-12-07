-- live-path add: a new function control_log_read(text, text, bigint, integer), granted to anon and authenticated as control_tail is
--
-- ONE PRODUCTION'S LOG, AND A READ THAT SAYS WHEN IT DID NOT READ (#1698).
--
-- control_tail (0008) answers one production's rows after an id, 500 at most. Two things a page
-- reopening needs were missing:
--   - The newest rows of THIS production. Row ids are one sequence across every production, so the
--     action log's history was read as "the rows after the head minus 400": a window of 400 ids
--     that other productions' rows fill on a busy instance, leaving this one's out of it.
--   - Its head, and a different answer for a production that is not there. control_tail answers
--     [] for an unknown slug as for a quiet log, and the page cannot tell whether it reached the
--     end of the log or only the end of a page.
--
--   control_log_read(p_slug, p_graphic, p_after, p_limit) -> jsonb
--     null                  no production has this slug: not known, never "nothing happened"
--     { head, rows }        head: this production's newest row id (0 when it has none)
--                           rows: id, graphic, msg, created_at, in id order, at most p_limit
--                           (1..500, null is 500); of p_graphic only when it is given
--     p_after not null      the rows after p_after
--     p_after null          the newest rows (the action log's history)
--
-- SECURITY DEFINER because a client cannot read control_events itself (0066): the slug is the
-- capability, the audience is control_tail's (anon and authenticated), and the answer is that
-- production's rows only. Both reads walk control_events_show_idx (show_id, id); a graphic is a
-- filter on that walk, as in control_tail.
--
-- The head is the production's newest id the read could see, a lower bound and not a promise in
-- commit order: an id is taken at insert, so a row below it can still commit later (0071). The
-- id road's follower re-reads its late-commit window for that (src/control/logFollow.ts); the
-- numbered road (control_tail_seq) is the one ordered by commit. With a graphic, the head is still
-- the production's, and a short page is the end of that graphic's rows.
--
-- control_tail stays as it is: open pages and older builds call it. The pages move to this
-- function in their own change, which lands after this file (the surface legs run a branch's
-- build against the schema before its migrations), and fall back to control_tail on a server
-- that does not have it yet.
--
-- Nothing here locks a table a client uses: a new function, its grants and a self-check whose
-- inserts take a row lock on its own throwaway productions. Revert: drop the function.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create or replace function public.control_log_read(p_slug text, p_graphic text, p_after bigint, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_show  uuid;
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 500);
  v_head  bigint;
  v_rows  jsonb;
begin
  select s.id into v_show from public.control_shows s where s.slug = p_slug;
  if v_show is null then
    return null;
  end if;
  select coalesce(max(e.id), 0) into v_head from public.control_events e where e.show_id = v_show;
  if p_after is null then
    select coalesce(jsonb_agg(r order by r.id), '[]'::jsonb) into v_rows
      from (select e.id, e.graphic, e.msg, e.created_at
              from public.control_events e
             where e.show_id = v_show and (p_graphic is null or e.graphic = p_graphic)
             order by e.id desc
             limit v_limit) r;
  else
    select coalesce(jsonb_agg(r order by r.id), '[]'::jsonb) into v_rows
      from (select e.id, e.graphic, e.msg, e.created_at
              from public.control_events e
             where e.show_id = v_show and e.id > p_after and (p_graphic is null or e.graphic = p_graphic)
             order by e.id
             limit v_limit) r;
  end if;
  return jsonb_build_object('head', v_head, 'rows', v_rows);
end $$;
revoke all on function public.control_log_read(text, text, bigint, integer) from public, anon, authenticated;
grant execute on function public.control_log_read(text, text, bigint, integer) to anon, authenticated;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- Privileges, then CALLED (supabase/AGENTS.md: a self-check proves shape, never behaviour) on two
-- throwaway productions whose rows interleave: B writes after A, so a window of ids behind the
-- head would hold B's rows and miss A's. The behaviour half runs in a block that is always rolled
-- back (0088's shape), so nothing it writes stays, the identity record 0040 keeps per production
-- included.
do $$
declare
  v_owner uuid;
  v_a     uuid := gen_random_uuid();
  v_b     uuid := gen_random_uuid();
  v_slug  text;
  v_a1    bigint;
  v_a2    bigint;
  v_a3    bigint;
  v_ans   jsonb;
  v_ids   bigint[];
begin
  if exists (select 1 from information_schema.routine_privileges
              where routine_schema = 'public' and routine_name = 'control_log_read' and grantee = 'PUBLIC') then
    raise exception '0136 self-check failed: PUBLIC can call control_log_read';
  end if;
  if not has_function_privilege('anon', 'public.control_log_read(text,text,bigint,integer)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_log_read(text,text,bigint,integer)', 'execute') then
    raise exception '0136 self-check failed: anon or authenticated cannot call control_log_read';
  end if;
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.control_log_read(text,text,bigint,integer)'::regprocedure) then
    raise exception '0136 self-check failed: control_log_read is not security definer';
  end if;

  select u.id into v_owner from auth.users u limit 1;
  if v_owner is null then
    raise notice '0136 self-check skipped the call: no account on this instance to own a throwaway production';
    return;
  end if;

  begin
    insert into public.control_shows (id, owner_id, title) values (v_a, v_owner, '0136 self-check A');
    insert into public.control_shows (id, owner_id, title) values (v_b, v_owner, '0136 self-check B');
    insert into public.control_events (show_id, graphic, msg) values (v_a, 'Bug', '{"t":"update","data":{"n":1}}') returning id into v_a1;
    insert into public.control_events (show_id, graphic, msg) values (v_b, 'Bug', '{"t":"play"}');
    insert into public.control_events (show_id, graphic, msg) values (v_a, 'Card', '{"t":"play"}') returning id into v_a2;
    insert into public.control_events (show_id, graphic, msg) values (v_a, 'Bug', '{"t":"stop"}') returning id into v_a3;
    insert into public.control_events (show_id, graphic, msg) values (v_b, 'Bug', '{"t":"stop"}');
    insert into public.control_events (show_id, graphic, msg) values (v_b, 'Card', '{"t":"stop"}');
    select s.slug into v_slug from public.control_shows s where s.id = v_a;

    -- The newest two of A: A's own, in id order, past B's later rows; the head is A's.
    v_ans := public.control_log_read(v_slug, null, null, 2);
    select array_agg((r->>'id')::bigint order by o) into v_ids from jsonb_array_elements(v_ans->'rows') with ordinality t(r, o);
    if (v_ans->>'head')::bigint is distinct from v_a3
       or v_ids is distinct from array[v_a2, v_a3]
       or v_ans->'rows'->0->>'graphic' is distinct from 'Card' then
      raise exception '0136 self-check failed: the newest rows of A answered %', v_ans;
    end if;

    -- After A's first row: A's other two, never B's.
    v_ans := public.control_log_read(v_slug, null, v_a1, null);
    select array_agg((r->>'id')::bigint order by o) into v_ids from jsonb_array_elements(v_ans->'rows') with ordinality t(r, o);
    if v_ids is distinct from array[v_a2, v_a3] then
      raise exception '0136 self-check failed: the rows of A after its first answered %', v_ans;
    end if;

    -- One graphic, and a limit below 1 read as 1.
    v_ans := public.control_log_read(v_slug, 'Bug', 0, 0);
    select array_agg((r->>'id')::bigint order by o) into v_ids from jsonb_array_elements(v_ans->'rows') with ordinality t(r, o);
    if v_ids is distinct from array[v_a1] then
      raise exception '0136 self-check failed: one row of A''s Bug answered %', v_ans;
    end if;

    -- At the head: no rows, the head still named.
    v_ans := public.control_log_read(v_slug, null, v_a3, null);
    if jsonb_array_length(v_ans->'rows') <> 0 or (v_ans->>'head')::bigint is distinct from v_a3 then
      raise exception '0136 self-check failed: the read at A''s head answered %', v_ans;
    end if;

    -- No production with that slug: null, not an empty log.
    if public.control_log_read(v_slug || '-gone', null, 0, null) is not null then
      raise exception '0136 self-check failed: an unknown slug did not answer null';
    end if;

    raise exception '0136 self-check passed';
  exception when others then
    if sqlerrm <> '0136 self-check passed' then raise; end if;
  end;
end $$;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '1s';
