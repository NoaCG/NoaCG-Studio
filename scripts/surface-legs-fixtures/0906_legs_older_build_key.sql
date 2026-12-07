-- live-path change: control_output_version answers ver alone
-- Seeded failure: an older build still reads rev; production's does not.
set local lock_timeout = '100ms';
create or replace function public.control_output_version(p_output_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('ver', s.published_ver)
  from public.control_shows s
  where s.output_slug = p_output_slug and p_output_slug is not null;
$$;
