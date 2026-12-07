-- live-path add: a new function no client calls yet
-- The passing control: every leg must pass with this held.
set local lock_timeout = '100ms';
create function public.control_legs_fixture_ok(p_output_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$ select jsonb_build_object('ok', p_output_slug is not null) $$;
revoke all on function public.control_legs_fixture_ok(text) from public;
grant execute on function public.control_legs_fixture_ok(text) to anon, authenticated;
