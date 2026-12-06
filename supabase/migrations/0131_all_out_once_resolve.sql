-- live-path: control_show_resolve's body replaced with its signature and grants unchanged; its answer gains one key
--
-- THE RESOLVE SAYS ALL_OUT_ONCE TOO (issue #2905). Since 0130 every control_send_seq answer carries
-- `all_out_once: true`, and a page sends an All out until it lands only after it has heard that. A
-- page heard it only from an answer to a press, so an All out that was its first press after it
-- opened or reloaded still gave up after 4 s while graphics stayed on air. The resolve every
-- operator page makes before its first press now says it as well.
--
-- Nothing else changes: 0071's control_show_resolve, every line as 0071 has it, with one key added
-- to its answer (older pages read it as nothing). Revert: restore 0071's control_show_resolve (copy
-- it from 0071 section 9). Revert this file together with 0130, never 0130 alone: a resolve that
-- says all_out_once on a server whose sends do not apply an All out once would let a page mark an
-- All out copy `held` until its first send answer corrects it.
-- scripts/all-out-once-migration.test.mjs holds the two together.

set lock_timeout = '2s';
set statement_timeout = '30s';

create or replace function public.control_show_resolve(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.control_shows%rowtype;
  v_h public.control_heads%rowtype;
begin
  select * into v_s from public.control_shows s where s.slug = p_slug and p_slug is not null;
  if v_s.id is null then return null; end if;
  select * into v_h from public.control_heads h where h.show_id = v_s.id;
  return jsonb_build_object(
    'proto', 2,
    'id', v_s.id, 'title', v_s.title, 'panel', v_s.panel, 'staged', v_s.staged,
    'live', public.control_live_merged(v_s.live, v_h.live),
    'last_event_id', coalesce((select max(e.id) from public.control_events e where e.show_id = v_s.id), 0),
    'output', v_s.output, 'output_seen_at', v_s.output_seen_at,
    'live_cue', public.control_live_cue_view(v_s.live_cue, v_h.graphics),
    'profile', v_s.profile,
    'epoch', v_h.epoch, 'seq', coalesce(v_h.seq, 0), 'graphics', coalesce(v_h.graphics, '{}'::jsonb),
    'all_out_once', true);
end $$;
grant execute on function public.control_show_resolve(text) to anon, authenticated;

-- ── Prove it, or refuse to apply ──────────────────────────────────────────────────────────────
-- CALLS the resolve on a throwaway production, as a signed-out page would (supabase/AGENTS.md).
do $$
declare
  v_role  text := current_role;
  v_owner uuid;
  v_show  uuid := gen_random_uuid();
  v_slug  text;
  v_ans   jsonb;
begin
  if not has_function_privilege('anon', 'public.control_show_resolve(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_show_resolve(text)', 'execute') then
    raise exception '0131 self-check failed: a page cannot reach control_show_resolve';
  end if;
  set local role anon;
  if public.control_show_resolve('no-such-production-0131') is not null then
    raise exception '0131 self-check failed: an unknown slug resolved to something';
  end if;
  execute format('set local role %I', v_role);
  select u.id into v_owner from auth.users u where not public.feature_denied_for(u.id, 'control.hosted') limit 1;
  if v_owner is null then
    raise notice '0131 self-check skipped the live half: no account on this instance may use hosted control';
    return;
  end if;
  insert into public.control_shows (id, owner_id, title, output)
    values (v_show, v_owner, '0131 self-check', '{"v":1,"graphics":[{"key":"G"}],"cues":[]}'::jsonb)
    returning slug into v_slug;
  set local role anon;
  v_ans := public.control_show_resolve(v_slug);
  execute format('set local role %I', v_role);
  if v_ans->'all_out_once' is distinct from 'true'::jsonb or v_ans->'proto' is distinct from '2'::jsonb
     or (v_ans->>'id')::uuid is distinct from v_show or not (v_ans ? 'epoch') or v_ans->'graphics' is distinct from '{}'::jsonb then
    raise exception '0131 self-check failed: the resolve does not say all_out_once, or lost a key (%)', v_ans;
  end if;
  delete from public.control_shows where id = v_show;
exception when others then
  execute format('set local role %I', v_role);
  raise;
end $$;
