-- live-path change: control_output_by_slug no longer answers last_event_id
-- Seeded failure: the production build reads last_event_id from this answer.
set local lock_timeout = '100ms';
drop function public.control_output_by_slug(text);
create function public.control_output_by_slug(p_output_slug text)
returns table(id uuid, title text, output jsonb, live jsonb)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.title,
         coalesce(public.control_published_output(s.id, s.published_head, s.published_ver), s.output),
         public.control_live_merged(s.live, h.live)
  from public.control_shows s
  left join public.control_heads h on h.show_id = s.id
  where s.output_slug = p_output_slug and p_output_slug is not null;
$$;
grant execute on function public.control_output_by_slug(text) to anon, authenticated;
