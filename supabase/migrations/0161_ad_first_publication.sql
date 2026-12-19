-- live-path change: record the first successful hosted production for opted-in new accounts.
set lock_timeout = '50ms';
set statement_timeout = '1s';

-- A new hosted output is the durable publication milestone. A later unpublish/delete does
-- not erase it. No content or production id is copied. This bookkeeping cannot block a publish.
create function public.control_ad_record_first_publication()
returns trigger language plpgsql security definer set search_path = '' set lock_timeout = '250ms' as $$
begin
  if tg_op = 'UPDATE' and old.output is not null then return new; end if;
  update public.ad_click_conversions c set first_published_at = now()
    where c.user_id = coalesce(auth.uid(), new.owner_id)
      and c.registered_at <= now() and c.registered_at > now() - interval '14 days'
      and c.first_published_at is null;
  return new;
exception when others then
  raise warning 'Ad publication measurement failed';
  return new;
end;
$$;
revoke all on function public.control_ad_record_first_publication() from public, anon, authenticated, service_role;
set lock_timeout = '50ms';
set statement_timeout = '80ms';

create trigger ad_first_publication after insert or update of output on public.control_shows
  for each row when (new.output is not null) execute function public.control_ad_record_first_publication();

set statement_timeout = '30ms';
