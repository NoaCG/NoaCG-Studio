-- live-path change: control_source_report_by_key's body replaced, signature and grants unchanged; one new internal helper no client can call
--
-- A CHANGED COLUMN OR FORMAT AIRS AT THE NEXT READ (#1679).
--
-- When an operator changes how a connector field is read (a ticker's column, a number's format) and
-- confirms Connect, PROGRAM kept the old form until the provider's answer next changed: an unchanged
-- read filled only paths the source had never written. Here an unchanged read also rewrites a path
-- whose recipe changed since its text was written, from the revision already accepted.
--
-- The fence is the recipe, never the text alone. Each write keeps a mark of the recipe that made it
-- (production_source_snapshots.recipe_marks, 0186): the field's own list adapter and output, nothing
-- else. So:
--   * the same recipe never writes twice, and a value an operator typed over the source's stays,
--     even when a later build of the evaluator words the text differently;
--   * a changed recipe writes only its own field, once, and never over a value put into the
--     production's data by hand: that one may be newer than the recipe, and holds until this field's
--     own value changes, as it does today. A plain update row (/update, a control panel) leaves the
--     data as it is, so a changed recipe airs after one, as a changed value always has;
--   * a recipe that gives the text already written writes nothing;
--   * text written before this file has no mark. It is marked with the recipe of the first
--     unchanged read and left as it airs. So a mapping changed before this file applies still waits
--     for the provider's next change, as it does today;
--   * the route says which recipe it evaluated. If another was saved meanwhile, that read rewrites
--     nothing and the next one does.
-- One more value could stay old: a field connected to another value and later back again kept the
-- text from the first time, since its path counted as written. A changed revision now forgets the
-- paths nothing reads, so connecting one again fills it.
--
-- Everything a fill obeys stays: a paused source writes nothing, Another system's Pause holds the
-- value for Resume, one receipt in 15 s, the same value rules, row size and budget. A text
-- over the row size is skipped and the rest is written; texts too large only together, in one row,
-- hold that fill. Either way the read counts, so a healthy source does not look silent.
--
-- A route of before this file names no recipe and gets the old behaviour. The new route on a
-- database without this file does too: the old body ignores the recipe it sends.
--
-- Revert: restore 0104's control_source_report_by_key, then drop control_source_recipe_mark.

set lock_timeout = '100ms';
set statement_timeout = '10s';

-- ── 1. The mark, and the report ────────────────────────────────────────────────────────────────
-- What of a recipe makes one path's text: its list adapter and its output, as a short digest.
create or replace function public.control_source_recipe_mark(p_recipe jsonb, p_path text, p_source text)
returns text language sql immutable set search_path = '' as $$
  select md5(jsonb_build_array(p_recipe->'lists'->l.leaf, p_recipe->'outputs'->l.leaf)::text)
  from (select substr(p_path, length('external.' || p_source || '.') + 1) as leaf) l
$$;
revoke execute on function public.control_source_recipe_mark(jsonb, text, text) from public, anon, authenticated;

create or replace function public.control_source_report_by_key(p_key text, p_source text, p_report jsonb, p_writes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_lease_ms constant integer := 30000;
  c_revision_gap constant interval := interval '5 seconds';
  c_receipt_gap constant interval := interval '15 seconds';
  c_payload_bytes constant integer := 262144;
  c_row_bytes constant integer := 65536;
  c_budget constant integer := 25;
  v_show uuid;
  v_owner uuid;
  v_read public.control_source_reads%rowtype;
  v_snap public.production_source_snapshots%rowtype;
  v_entry jsonb;
  v_bindings jsonb;
  v_data jsonb;
  v_paused boolean;
  v_pending_tree jsonb;
  v_held jsonb;
  v_refusal text;
  v_status text := p_report->>'status';
  v_revision bigint;
  v_sequence double precision;
  v_bytes integer;
  v_bound text[];
  v_collections jsonb;
  v_collected text[];
  v_path text;
  v_value jsonb;
  v_one jsonb;
  v_seg text[];
  v_i int;
  v_fits boolean;
  v_patch jsonb := '{}'::jsonb;
  v_skipped text[] := '{}';
  v_snapshot jsonb;
  v_changes jsonb;
  v_graphic text;
  v_changed jsonb;
  v_rows int;
  v_ingest int;
  v_result jsonb;
  v_state jsonb;
  v_in jsonb := p_writes;
  v_fill boolean := false;
  v_recipe jsonb;
  v_current boolean;
  v_marks jsonb;
  v_marked jsonb;
begin
  if p_report is null or jsonb_typeof(p_report) <> 'object' or p_writes is null or jsonb_typeof(p_writes) <> 'object'
     or jsonb_typeof(p_report->'ownerEpoch') is distinct from 'number'
     or jsonb_typeof(p_report->'configRevision') is distinct from 'number'
     or jsonb_typeof(p_report->'acceptedRevision') is distinct from 'number'
     or v_status is null or v_status not in ('changed', 'unchanged', 'stale', 'invalid', 'denied', 'refused', 'failed') then
    raise exception 'not a source report';
  end if;
  v_revision := (p_report->>'acceptedRevision')::bigint;
  v_sequence := case jsonb_typeof(p_report->'providerSequence') when 'number' then (p_report->>'providerSequence')::double precision end;

  select s.id, s.owner_id into v_show, v_owner from public.control_shows s where s.data_key = p_key and p_key is not null;
  if v_show is null then raise exception 'unknown data key'; end if;
  if public.feature_denied_for(v_owner, 'control.hosted') then
    raise exception 'hosted control is switched off for this page' using errcode = '42501';
  end if;

  -- The lease first, then the production, then the snapshot: 0097's order, so no deadlock with a
  -- browser reader's or the tick's write.
  select * into v_read from public.control_source_reads r where r.show_id = v_show and r.source_id = p_source for update;
  if v_read.claim is null or v_read.claim is distinct from p_report->>'claim' or v_read.lease_until <= now() then
    return jsonb_build_object('ok', false, 'refused', 'moved');
  end if;
  select s.bindings, s.collections, coalesce(s.data, '{}'::jsonb), s.data_paused, s.data_pending, coalesce(s.data_held, '{}'::jsonb),
         (select e.value from jsonb_array_elements(case jsonb_typeof(s.sources) when 'array' then s.sources else '[]'::jsonb end) e
           where e.value->>'id' = p_source limit 1)
    into v_bindings, v_collections, v_data, v_paused, v_pending_tree, v_held, v_entry
    from public.control_shows s where s.id = v_show for no key update;
  v_refusal := public.control_source_registration_refusal(v_entry, (p_report->>'configRevision')::integer);
  if v_refusal is not null then
    -- Disconnected or changed under the claim: the fence goes too, so a reconnect needs a new one.
    update public.control_source_reads r set lease_until = now(), updated_at = now()
     where r.show_id = v_show and r.source_id = p_source;
    return jsonb_build_object('ok', false, 'refused', v_refusal);
  end if;
  select * into v_snap from public.production_source_snapshots p where p.show_id = v_show and p.source_id = p_source for update;
  if v_snap.show_id is null or v_snap.owner_claim is distinct from p_report->>'claim'
     or v_snap.owner_epoch is distinct from (p_report->>'ownerEpoch')::bigint then
    return jsonb_build_object('ok', false, 'refused', 'epoch', 'ownerEpoch', v_snap.owner_epoch);
  end if;
  if v_snap.v > 1 then return jsonb_build_object('ok', false, 'refused', 'unsupported'); end if;

  -- 0187: the recipe the route evaluated with (its lists and outputs), and whether it is still the
  -- registration's: the operator may have saved another between the route's read and this lock.
  v_recipe := p_report->'recipe';
  v_current := v_recipe is not null and v_recipe = jsonb_build_object('lists', v_entry->'config'->'lists',
                                                                      'outputs', v_entry->'config'->'mapping'->'outputs');
  -- The mark that recipe gives each path, sent now or written before: its own part of the recipe, so
  -- a change to one field's column or format never touches another field.
  select coalesce(jsonb_object_agg(k.path, public.control_source_recipe_mark(v_recipe, k.path, p_source)), '{}'::jsonb)
    into v_marked
    from jsonb_object_keys(coalesce(v_read.snapshot, '{}'::jsonb) || p_writes) k(path) where v_recipe is not null;

  -- The owner is current: its report renews the lease.
  update public.control_source_reads r set lease_until = now() + make_interval(secs => c_lease_ms / 1000.0), updated_at = now()
   where r.show_id = v_show and r.source_id = p_source;

  v_state := jsonb_strip_nulls(jsonb_build_object('state', v_status, 'checkedAt', p_report->'checkedAt',
                                                  'providerEventTime', p_report->'providerEventTime', 'error', p_report->'error'));

  -- An unchanged read with a newer provider sequence keeps it (a change outside the sent paths still
  -- moves the provider's revision), so a later claim never continues from an older one.
  if v_status = 'unchanged' and v_sequence is not null
     and (v_snap.provider_sequence is null or v_sequence > v_snap.provider_sequence) then
    update public.production_source_snapshots p set provider_sequence = v_sequence
     where p.show_id = v_show and p.source_id = p_source;
  end if;

  if v_status = 'unchanged' then
    -- A FILL: the route evaluates the accepted payload again at every receipt, so a field bound after
    -- that revision gets its value without a new one. A path this source never wrote is filled, and
    -- (0187) a path written with another recipe takes the text the current one makes. Anything else
    -- it wrote before (and an operator's override of it) is left alone; nothing while paused.
    -- A fill keeps the receipt gap: a path the rules below skip stays unwritten, so it is tried again
    -- at most every 15 s, never at every read.
    if v_snap.checked_at is not null and v_snap.checked_at > now() - c_receipt_gap then
      return jsonb_build_object('ok', true, 'ignored', true, 'acceptedRevision', v_snap.accepted_revision);
    end if;
    select coalesce(jsonb_object_agg(w.key, w.value), '{}'::jsonb) into v_in
      from jsonb_each(p_writes) w
     where not (coalesce(v_read.snapshot, '{}'::jsonb) ? w.key)
        or (v_current and v_snap.recipe_marks->w.key <> v_marked->w.key and v_read.snapshot->w.key <> w.value
            -- Still the source's own text there (in the tree Resume will send, while that is held).
            and coalesce(v_pending_tree, v_data) #> string_to_array(w.key, '.') = v_read.snapshot->w.key);
    -- A value put there by hand stays, against the text the new recipe makes: otherwise the next
    -- revision would see that wording as a change of this field's value, and air over it.
    if v_current then
      select v_read.snapshot || coalesce(jsonb_object_agg(w.key, w.value), '{}'::jsonb) into v_read.snapshot
        from jsonb_each(p_writes) w
       where v_read.snapshot ? w.key and v_snap.recipe_marks->w.key <> v_marked->w.key and not v_in ? w.key;
    end if;
    -- The rest needs no write. Text written before 0187 kept a mark is left as it airs, since nobody
    -- can say with which recipe it was made, and is marked here, whether or not the answer holds a
    -- value for it now: a mapping repaired later then differs from its mark. Text the current recipe
    -- gives just the same takes the current mark, and so does a value typed by hand: it stays.
    v_marks := v_snap.recipe_marks;
    if v_current then
      select v_marks || coalesce(jsonb_object_agg(m.key, m.value), '{}'::jsonb) into v_marks
        from jsonb_each(v_marked) m
       where not v_in ? m.key and (p_writes ? m.key or not v_snap.recipe_marks ? m.key);
    end if;
    v_fill := v_in <> '{}'::jsonb and not coalesce((v_entry->>'paused')::boolean, false);
    if not v_fill then
      update public.production_source_snapshots p
         set checked_at = now(), status = v_state, status_at = now(), recipe_marks = v_marks
       where p.show_id = v_show and p.source_id = p_source;
      update public.control_source_reads r set snapshot = v_read.snapshot
       where r.show_id = v_show and r.source_id = p_source and r.snapshot is distinct from v_read.snapshot;
      return jsonb_build_object('ok', true, 'acceptedRevision', v_snap.accepted_revision);
    end if;
  else
    v_marks := v_snap.recipe_marks;
  end if;

  if v_status not in ('changed', 'unchanged') then
    -- A hold or a failure: the status only, when it is news or every 15 s.
    if v_snap.status->>'state' is distinct from v_status or v_snap.status_at is null or v_snap.status_at <= now() - c_receipt_gap then
      update public.production_source_snapshots p set status = v_state, status_at = now()
       where p.show_id = v_show and p.source_id = p_source;
    end if;
    return jsonb_build_object('ok', true, 'acceptedRevision', v_snap.accepted_revision);
  end if;

  -- A changed payload: the fence, then the limits, all before anything moves. (A fill is the
  -- accepted revision's own values and skips the revision fence; the value rules and limits below
  -- apply to it all the same.)
  if v_fill then
    null;
  elsif v_revision <= v_snap.accepted_revision
     or (v_sequence is not null and v_snap.provider_sequence is not null and v_sequence < v_snap.provider_sequence) then
    return jsonb_build_object('ok', false, 'refused', 'old_revision', 'acceptedRevision', v_snap.accepted_revision);
  end if;
  if v_fill then
    null;
  elsif coalesce((v_entry->>'paused')::boolean, false) then
    return jsonb_build_object('ok', false, 'refused', 'paused');
  elsif v_snap.changed_at is not null and v_snap.changed_at > now() - c_revision_gap then
    return jsonb_build_object('ok', false, 'refused', 'too_soon',
                              'retryMs', ceil(extract(epoch from (v_snap.changed_at + c_revision_gap - now())) * 1000));
  end if;
  if not v_fill then
    if p_report->'payload' is null then raise exception 'not a source report'; end if;
    v_bytes := octet_length((p_report->'payload')::text);
    if v_bytes > c_payload_bytes then
      return jsonb_build_object('ok', false, 'refused', 'too_large');
    end if;
  end if;

  select coalesce(array_agg(distinct f.value), '{}') into v_bound
  from jsonb_each(coalesce(v_bindings, '{}'::jsonb)) g
  cross join lateral jsonb_each_text(case when jsonb_typeof(g.value) = 'object' then g.value else '{}'::jsonb end) f;

  -- E7.2b: the leaves of THIS source that a published collection recipe (v 1) reads. No field binds
  -- them: a cue's selection reads the collection from the tree, so they move the tree and append
  -- no update row. A list of more than 64, or anything that is not one, names none (the route
  -- holds the same, src/control/sourceMapping.ts MAX_PUBLISHED_COLLECTIONS).
  select coalesce(array_agg(distinct 'external.' || p_source || '.' || (c.value->>'from')), '{}') into v_collected
  from jsonb_array_elements(case when jsonb_typeof(v_collections) = 'array' and jsonb_array_length(v_collections) <= 64
                                 then v_collections else '[]'::jsonb end) c
  where jsonb_typeof(c.value) = 'object' and c.value->'v' = '1'::jsonb and c.value->'sourceId' = to_jsonb(p_source)
    and jsonb_typeof(c.value->'from') = 'string' and c.value->>'from' ~ '^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$';

  v_snapshot := coalesce(v_read.snapshot, '{}'::jsonb);
  if not v_fill then
    -- A path nothing reads any more is not kept up to date, so it is forgotten with this revision:
    -- connected again later, it fills as one never written instead of airing its old text.
    select coalesce(jsonb_object_agg(k.key, k.value), '{}'::jsonb) into v_snapshot
      from jsonb_each(v_snapshot) k where k.key = any(v_bound) or k.key = any(v_collected);
    v_marks := v_marks - array(select m.path from jsonb_object_keys(v_marks) m(path) where not v_snapshot ? m.path);
  end if;
  for v_path, v_value in select w.key, w.value from jsonb_each(v_in) w loop
    if not starts_with(v_path, 'external.' || p_source || '.') then raise exception 'not a source report'; end if;
    -- 0104: a bound path takes a typed value, judged by 0088's rules below (a record or a null is
    -- skipped there, never written); a collection leaf, and anything that is neither, takes text.
    -- Its own words, so the route can tell this from a database before 0104, which refuses any.
    if jsonb_typeof(v_value) <> 'string' and not v_path = any(v_bound) then
      raise exception 'not a source report: a typed value at a path nothing binds';
    end if;
    -- What this source last wrote here: no write, so an operator's override holds.
    if v_snapshot->v_path = v_value then
      v_marks := (v_marks - v_path) || jsonb_strip_nulls(jsonb_build_object(v_path, v_marked->v_path));
      continue;
    end if;
    v_seg := string_to_array(v_path, '.');
    if v_path = any(v_bound) then
      v_fits := public.production_data_may_replace(v_data #> v_seg, v_value)
        and not (v_fill and octet_length(v_value::text) > c_row_bytes);
    else
      -- A collection leaf takes the JSON text of one revision, in place of nothing, of the text an
      -- earlier revision left, or of the collection as an object (a pack's starter seed).
      -- Never above or below a bound path or another collection's leaf: text there would replace
      -- that subtree, or land inside text.
      v_fits := v_path = any(v_collected)
        and (v_data #> v_seg is null or jsonb_typeof(v_data #> v_seg) in ('null', 'string', 'object'))
        and not exists (select 1 from unnest(v_bound || v_collected) o(path)
                         where starts_with(o.path, v_path || '.') or starts_with(v_path, o.path || '.'));
    end if;
    for v_i in 1 .. coalesce(array_length(v_seg, 1), 1) - 1 loop
      v_fits := v_fits and coalesce(jsonb_typeof(v_data #> v_seg[1:v_i]), 'null') in ('object', 'null');
    end loop;
    if not v_fits then
      v_skipped := v_skipped || v_path;
      continue;
    end if;
    v_one := v_value;
    for v_i in reverse coalesce(array_length(v_seg, 1), 0) .. 1 loop
      v_one := jsonb_build_object(v_seg[v_i], v_one);
    end loop;
    v_patch := public.jsonb_merge_patch(v_patch, v_one);
    v_snapshot := jsonb_set(v_snapshot, array[v_path], v_value);
    -- A route of before 0187 names no recipe: no mark, so an older one is never compared with.
    v_marks := (v_marks - v_path) || jsonb_strip_nulls(jsonb_build_object(v_path, v_marked->v_path));
  end loop;

  -- The rows it would append. While Another system is paused, none now: Resume sends one row per
  -- graphic with everything held since the Pause, so that row, this revision included, is what
  -- must fit (0100's Resume: the pending tree's diff against air, the held /update values over it).
  if v_paused then
    -- The apply drops every held /update field this patch names (0100), so those are not in the row.
    v_held := public.production_data_held_without(v_held, public.production_data_addressed(v_patch, v_bindings));
    v_changes := public.production_data_changes(public.jsonb_merge_patch(coalesce(v_pending_tree, v_data), v_patch), v_data, v_bindings);
    select coalesce(jsonb_object_agg(k.graphic, coalesce(v_changes->k.graphic, '{}'::jsonb) || coalesce(v_held->k.graphic, '{}'::jsonb)), '{}'::jsonb)
      into v_changes
      from (select jsonb_object_keys(v_changes) as graphic) k;
  else
    v_changes := public.production_data_changes(public.jsonb_merge_patch(v_data, v_patch), v_data, v_bindings);
  end if;
  select count(*) into v_rows from jsonb_object_keys(v_changes);
  for v_graphic, v_changed in select key, value from jsonb_each(v_changes) loop
    if octet_length(jsonb_build_object('t', 'update', 'data', v_changed, 'src', 'api')::text) > c_row_bytes then
      if v_fill then
        -- Several fields too large together: nothing is written or marked, and the read counts.
        update public.production_source_snapshots p set checked_at = now(), status = v_state, status_at = now()
         where p.show_id = v_show and p.source_id = p_source;
        return jsonb_build_object('ok', true, 'acceptedRevision', v_snap.accepted_revision,
                                  'skipped', (select jsonb_agg(k.path) from jsonb_object_keys(v_in) k(path)));
      end if;
      return jsonb_build_object('ok', false, 'refused', 'row_too_large', 'graphic', v_graphic);
    end if;
  end loop;
  if not v_paused and v_rows > 0 then
    select count(*) into v_ingest from public.control_events e
     where e.show_id = v_show and e.created_at > now() - interval '5 seconds' and e.msg->>'src' = 'api';
    if v_ingest + v_rows > c_budget then
      return jsonb_build_object('ok', false, 'refused', 'budget', 'rows', v_rows, 'left', greatest(c_budget - v_ingest, 0));
    end if;
  end if;

  if v_patch <> '{}'::jsonb then
    v_result := public.control_data_apply(v_show, v_patch, 'api');
  end if;
  update public.control_source_reads r set snapshot = v_snapshot, status = v_state, updated_at = now()
   where r.show_id = v_show and r.source_id = p_source;
  if v_fill then
    update public.production_source_snapshots p set checked_at = now(), status = v_state, status_at = now(), recipe_marks = v_marks
     where p.show_id = v_show and p.source_id = p_source;
    return jsonb_build_object('ok', true, 'acceptedRevision', v_snap.accepted_revision, 'filled', true,
                              'writes', coalesce(jsonb_array_length(v_result->'writes'), 0),
                              'paused', coalesce((v_result->>'paused')::boolean, false),
                              'skipped', to_jsonb(v_skipped));
  end if;
  update public.production_source_snapshots p
     set accepted_revision = v_revision, provider_sequence = coalesce(v_sequence, p.provider_sequence),
         config_revision = (p_report->>'configRevision')::integer,
         checked_at = now(), changed_at = now(), status = v_state, status_at = now(),
         byte_size = v_bytes, payload = p_report->'payload', recipe_marks = v_marks
   where p.show_id = v_show and p.source_id = p_source;
  return jsonb_build_object('ok', true, 'acceptedRevision', v_revision,
                            'writes', coalesce(jsonb_array_length(v_result->'writes'), 0),
                            'paused', coalesce((v_result->>'paused')::boolean, false),
                            'skipped', to_jsonb(v_skipped));
end $$;
revoke execute on function public.control_source_report_by_key(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.control_source_report_by_key(text, text, jsonb, jsonb) to service_role;

-- ── 2. Self-check ──────────────────────────────────────────────────────────────────────────────
-- supabase/AGENTS.md: shape, then CALL the thing, in a block that is always rolled back.
do $$
declare
  v_user uuid := gen_random_uuid();
  v_show uuid := '00000000-0187-4000-8000-000000000187';
  v_key text;
  v_c jsonb;
  v_a jsonb;
  v_report jsonb;
  v_same jsonb;
  -- What the route sends for the registration below, and for each recipe saved after it.
  v_plain jsonb := '{"lists":{"cands":"lines"},"outputs":null}'::jsonb;
  v_upper jsonb := '{"lists":{"cands":"lines"},"outputs":{"name":{"from":"name","format":{"text":"upper"}}}}'::jsonb;
  v_rows int;
begin
  if has_function_privilege('anon', 'public.control_source_report_by_key(text,text,jsonb,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.control_source_report_by_key(text,text,jsonb,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.control_source_report_by_key(text,text,jsonb,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.control_source_recipe_mark(jsonb,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.control_source_recipe_mark(jsonb,text,text)', 'execute') then
    raise exception '0187 self-check failed: the wrong grants';
  end if;

  begin
    begin
      insert into auth.users (id, instance_id, aud, role, email)
      values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '0187-self-check@noacg.invalid');
    exception when others then
      raise notice '0187 self-check: no throwaway account could be made (%), skipping the behavioural half', sqlerrm;
      return;
    end;
    insert into public.control_shows (id, owner_id, title, bindings, sources)
      values (v_show, v_user, '0187 self-check', '{"Board":{"f0":"external.e1.name","f1":"external.e1.count"}}'::jsonb,
              '[{"id":"e1","kind":"external","label":"Results","config":{"v":1,"configRevision":1,"endpoint":"https://results.invalid/r","lists":{"cands":"lines"}}}]'::jsonb)
      returning data_key into v_key;
    insert into public.production_source_snapshots (show_id, source_id) values (v_show, 'e1');
    if public.feature_denied_for(v_user, 'control.hosted') then
      raise notice '0187 self-check: hosted control is switched off on this instance, skipping the behavioural half';
      raise exception '0187 self-check passed';
    end if;
    v_c := public.control_source_claim_by_key(v_key, 'e1', 1, null, 30000);
    if (v_c->>'ok')::boolean is not true then raise exception '0187 self-check failed: the claim (%)', v_c; end if;
    v_report := jsonb_build_object('claim', v_c->>'claim', 'ownerEpoch', v_c->'ownerEpoch', 'configRevision', 1, 'acceptedRevision', 1);
    v_same := v_report || '{"status":"unchanged"}';

    -- A route that names no recipe writes, and leaves no mark.
    v_a := public.control_source_report_by_key(v_key, 'e1', v_report || '{"status":"changed","payload":{"name":"Aino"}}',
             '{"external.e1.name":"Aino","external.e1.count":"1"}');
    if (v_a->>'ok')::boolean is not true
       or (select p.recipe_marks from public.production_source_snapshots p where p.show_id = v_show) <> '{}'::jsonb then
      raise exception '0187 self-check failed: a report with no recipe (%)', v_a;
    end if;

    -- Unmarked text is marked by the first unchanged read and not rewritten, whatever it says.
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_plain),
             '{"external.e1.name":"Other wording","external.e1.count":"1"}');
    if v_a ? 'filled' or (select count(*) from public.production_source_snapshots p, jsonb_object_keys(p.recipe_marks) where p.show_id = v_show) <> 2 then
      raise exception '0187 self-check failed: unmarked text (%)', v_a;
    end if;

    -- The same recipe never rewrites, so an operator's value holds.
    update public.control_shows set data = jsonb_set(data, '{external,e1,name}', '"By hand"') where id = v_show;
    update public.control_shows set data = jsonb_set(data, '{external,e1,count}', '"7"') where id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_plain),
             '{"external.e1.name":"Other wording","external.e1.count":"1"}');
    if v_a ? 'filled' or (select s.data #>> '{external,e1,name}' from public.control_shows s where s.id = v_show) <> 'By hand' then
      raise exception '0187 self-check failed: an operator''s value was overwritten (%)', v_a;
    end if;

    -- A recipe saved after the route read the old one: nothing yet.
    update public.control_shows set sources = jsonb_set(sources, '{0,config,mapping}', jsonb_build_object('outputs', v_upper->'outputs')) where id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_plain),
             '{"external.e1.name":"Other wording","external.e1.count":"1"}');
    if v_a ? 'filled' then raise exception '0187 self-check failed: an old recipe was applied (%)', v_a; end if;

    -- While the source is paused: nothing, and the change is not forgotten.
    update public.control_shows set sources = jsonb_set(sources, '{0,paused}', 'true') where id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_upper),
             '{"external.e1.name":"AINO","external.e1.count":"1"}');
    if v_a ? 'filled' then raise exception '0187 self-check failed: a paused source wrote (%)', v_a; end if;
    update public.control_shows set sources = sources #- '{0,paused}' where id = v_show;

    -- A changed recipe never replaces a value typed there, and is done with it.
    select count(*) into v_rows from public.control_events e where e.show_id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_upper),
             '{"external.e1.name":"AINO","external.e1.count":"1"}');
    if v_a ? 'filled' or (select s.data #>> '{external,e1,name}' from public.control_shows s where s.id = v_show) <> 'By hand' then
      raise exception '0187 self-check failed: a changed recipe replaced a typed value (%)', v_a;
    end if;
    -- Nor does a revision that changes only the other field.
    update public.production_source_snapshots set changed_at = now() - interval '6 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_report || jsonb_build_object('recipe', v_upper, 'status', 'changed', 'acceptedRevision', 2, 'payload', '{"name":"Aino"}'::jsonb),
             '{"external.e1.name":"AINO","external.e1.count":"3"}');
    if (select s.data #> '{external,e1}' from public.control_shows s where s.id = v_show) <> '{"name":"By hand","count":"3"}'::jsonb then
      raise exception '0187 self-check failed: another field''s change replaced a typed value (%)', v_a;
    end if;

    -- The source's own text again, last written with the plain recipe; the other field typed over.
    update public.control_shows set data = jsonb_set(data, '{external,e1}', '{"name":"AINO","count":"7"}') where id = v_show;
    update public.production_source_snapshots
       set recipe_marks = recipe_marks || jsonb_build_object('external.e1.name', public.control_source_recipe_mark(v_plain, 'external.e1.name', 'e1')),
           checked_at = now() - interval '16 seconds' where show_id = v_show;
    -- Too long for one row: skipped, the read counts, and the change is not forgotten.
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_upper),
             jsonb_build_object('external.e1.name', repeat('A', 70000), 'external.e1.count', '1'));
    if (v_a->>'ok')::boolean is not true or v_a->'skipped' <> '["external.e1.name"]'::jsonb
       or (select p.checked_at from public.production_source_snapshots p where p.show_id = v_show) < now() then
      raise exception '0187 self-check failed: a text too long for one row (%)', v_a;
    end if;

    -- The changed recipe: its own field, once. The other field keeps the operator's value.
    select count(*) into v_rows from public.control_events e where e.show_id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_upper),
             '{"external.e1.name":"AINO L","external.e1.count":"1"}');
    if (v_a->>'filled')::boolean is not true
       or (select s.data #> '{external,e1}' from public.control_shows s where s.id = v_show) <> '{"name":"AINO L","count":"7"}'::jsonb
       or (select count(*) from public.control_events e where e.show_id = v_show) <> v_rows + 1 then
      raise exception '0187 self-check failed: a changed recipe (%)', v_a;
    end if;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_upper),
             '{"external.e1.name":"AINO again","external.e1.count":"1"}');
    if v_a ? 'filled' then raise exception '0187 self-check failed: one recipe was applied twice (%)', v_a; end if;

    -- Unmarked text whose value the answer no longer holds, then its mapping repaired: it airs.
    update public.production_source_snapshots set recipe_marks = '{}'::jsonb, checked_at = now() - interval '16 seconds' where show_id = v_show;
    perform public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_upper), '{}');
    update public.control_shows set sources = sources #- '{0,config,mapping}' where id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_plain), '{"external.e1.name":"Repaired"}');
    if (v_a->>'filled')::boolean is not true
       or (select s.data #>> '{external,e1,name}' from public.control_shows s where s.id = v_show) <> 'Repaired' then
      raise exception '0187 self-check failed: a repaired mapping waited (%)', v_a;
    end if;

    -- A field connected elsewhere while a revision changes, then back: the current value, not the old.
    update public.control_shows set bindings = '{"Board":{"f1":"external.e1.count"}}' where id = v_show;
    update public.production_source_snapshots set changed_at = now() - interval '6 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_report || jsonb_build_object('recipe', v_plain, 'status', 'changed', 'acceptedRevision', 3, 'payload', '{"name":"Eero"}'::jsonb),
             '{"external.e1.count":"2"}');
    if (v_a->>'ok')::boolean is not true then raise exception '0187 self-check failed: the next revision (%)', v_a; end if;
    update public.control_shows set bindings = '{"Board":{"f0":"external.e1.name","f1":"external.e1.count"}}' where id = v_show;
    update public.production_source_snapshots set checked_at = now() - interval '16 seconds' where show_id = v_show;
    v_a := public.control_source_report_by_key(v_key, 'e1', v_same || jsonb_build_object('recipe', v_plain), '{"external.e1.name":"Eero","external.e1.count":"2"}');
    if (select s.data #> '{external,e1}' from public.control_shows s where s.id = v_show) <> '{"name":"Eero","count":"2"}'::jsonb then
      raise exception '0187 self-check failed: a field connected again kept its old text (%)', v_a;
    end if;

    raise exception '0187 self-check passed';
  exception when others then
    if sqlerrm <> '0187 self-check passed' then raise; end if;
  end;
end $$;

-- Room for the CLI's ledger insert, which carries this whole file.
set statement_timeout = '10s';
