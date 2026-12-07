-- AUTOMATIC PUBLISHING ONLY IN PARTS (#2670, fix plan step 4).
--
-- Since 0134 a publish in parts writes about 2 KB of log at 6 graphics and 7 KB at 60. A whole
-- publish still rewrites `output`, every image inline: 295 KB and 2.9 MB, and a Take's commit waits
-- behind that log. Automatic updates publish on every save, so they must never take the whole path.
--
--   auto_publish_state() (0118)
--                       answers "on" only when both the `auto_publish` and the `partial_writes`
--                       switches are on. A page whose publisher is off keeps Publish changes, which
--                       publishes whole on a press, as before automatic updates.
--
-- auto_publish_on() is unchanged: the publication guard (0118, 0132) refuses a stale revision
-- while `auto_publish` is on, whatever `partial_writes` says, and keeps doing so.
--
-- The app does not need this file: from the same change, a page also asks `partial_writes_state`
-- before it starts its publisher (src/control/autoPublish.ts, automaticUpdatesOn). This file makes
-- the server's answer say the same to every page, including one loaded before that change.
--
-- Not live-path: auto_publish_state is read by editor pages only, every 30 s. Signature, return
-- shape and grants unchanged. Revert: 0118's body (`'on', public.auto_publish_on()`).

set lock_timeout = '2s';
set statement_timeout = '60s';

create or replace function public.auto_publish_state()
returns jsonb
language sql security definer set search_path = '' stable as $$
  select jsonb_build_object('installed', true, 'on', public.auto_publish_on() and public.partial_writes_on());
$$;
revoke all on function public.auto_publish_state() from public, anon, authenticated;
grant execute on function public.auto_publish_state() to authenticated;

-- Self-check: privileges, and the answer called against the switches as they stand. It writes no
-- switch: every instance applies this file, production included, and its switches are not this
-- file's to touch. scripts/auto-publish.test.mjs holds the four combinations on the page's side.
do $$
declare
  v_got  jsonb := public.auto_publish_state();
  v_want boolean := public.auto_publish_on() and public.partial_writes_on();
begin
  if has_function_privilege('anon', 'public.auto_publish_state()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.auto_publish_state()', 'EXECUTE') then
    raise exception '0135: EXECUTE on auto_publish_state is wrong for a client role';
  end if;
  if v_got is distinct from jsonb_build_object('installed', true, 'on', v_want) then
    raise exception '0135: auto_publish_state answered % with auto_publish % and partial_writes %',
      v_got, public.auto_publish_on(), public.partial_writes_on();
  end if;
end $$;
