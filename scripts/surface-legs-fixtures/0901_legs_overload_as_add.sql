-- live-path add: a heartbeat with a reason
-- Seeded failure: declared an add, but it overloads control_output_seen, which renderers call.
set local lock_timeout = '100ms';
create function public.control_output_seen(p_output_slug text, p_reason text)
returns void language sql security definer set search_path = ''
as $$ select public.control_output_seen(p_output_slug) $$;
grant execute on function public.control_output_seen(text, text) to anon, authenticated;
