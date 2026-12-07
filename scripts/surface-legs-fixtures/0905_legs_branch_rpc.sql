-- live-path add: the renderer's new status call
-- Seeded failure: the branch's renderer calls this before production has it.
set local lock_timeout = '100ms';
create function public.control_output_legs_status(p_output_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$ select jsonb_build_object('ok', true) $$;
grant execute on function public.control_output_legs_status(text) to anon, authenticated;
