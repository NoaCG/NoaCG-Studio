-- Consent-based click attribution and private aggregate registration cohorts.
set lock_timeout = '2s';
set statement_timeout = '30s';

create table public.ad_click_conversions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  oppref text check (length(oppref) between 1 and 1500),
  campaign_label text check (campaign_label ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  ad_label text check (ad_label ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  consented_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  user_id uuid unique references auth.users(id) on delete cascade,
  event_id uuid not null unique default gen_random_uuid(),
  registered_at timestamptz,
  registration_sent_at timestamptz,
  first_published_at timestamptz
);
alter table public.ad_click_conversions enable row level security;
revoke all on public.ad_click_conversions from public, anon, authenticated;
grant select, insert, update, delete on public.ad_click_conversions to service_role;

-- Only the server may claim a click, after verifying the first-party session. The account
-- creation and confirmation times are checked here, using Auth's records rather than client input.
create function public.ad_claim_registration(p_token_hash text, p_user_id uuid)
returns table(event_id uuid, oppref text, registered_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  click public.ad_click_conversions%rowtype;
  account_created timestamptz;
  account_confirmed timestamptz;
begin
  select * into click from public.ad_click_conversions c
    where c.token_hash = p_token_hash and c.expires_at > now() for update;
  if not found or click.oppref is null or click.registration_sent_at is not null then return; end if;
  select u.created_at, u.confirmed_at into account_created, account_confirmed
    from auth.users u where u.id = p_user_id;
  if not found or account_confirmed is null or account_created < click.consented_at then return; end if;
  if click.user_id is null then
    begin
      update public.ad_click_conversions c set
        user_id = p_user_id,
        registered_at = greatest(account_created, account_confirmed),
        first_published_at = (
          select min(s.created_at) from public.control_shows s
          where s.owner_id = p_user_id and s.output is not null
          and s.created_at >= greatest(account_created, account_confirmed)
          and s.created_at < greatest(account_created, account_confirmed) + interval '14 days'
        )
      where c.token_hash = p_token_hash returning * into click;
    exception when unique_violation then return;
    end;
  end if;
  if click.user_id = p_user_id and click.registered_at >= now() - interval '7 days' then
    return query select click.event_id, click.oppref, click.registered_at;
  end if;
end;
$$;
revoke all on function public.ad_claim_registration(text, uuid) from public, anon, authenticated;
grant execute on function public.ad_claim_registration(text, uuid) to service_role;

-- Read-only cohort report. All dates are UTC, and only 14-day-old registrations contribute
-- to the mature denominator. This exposes no account identifiers or click references.
create function public.ad_conversion_report()
returns table(day date, campaign_label text, ad_label text, consented_clicks bigint, registrations bigint, registrations_sent bigint,
  mature_registrations bigint, first_publications bigint, mature_first_publications bigint)
language sql stable security invoker set search_path = '' as $$
  select (c.consented_at at time zone 'UTC')::date, c.campaign_label, c.ad_label,
    case when (c.consented_at at time zone 'UTC')::date > (now() at time zone 'UTC')::date - 30 then count(*) else null end,
    count(c.registered_at), count(c.registration_sent_at),
    count(*) filter (where c.registered_at <= now() - interval '14 days'),
    count(coalesce(c.first_published_at, p.persisted_at)),
    count(*) filter (where c.registered_at <= now() - interval '14 days' and coalesce(c.first_published_at, p.persisted_at) is not null)
  from public.ad_click_conversions c
  -- A publication still present in storage also covers a missed observation or a temporarily held trigger migration.
  left join lateral (
    select min(s.created_at) as persisted_at from public.control_shows s
    where s.owner_id = c.user_id and s.output is not null
      and s.created_at >= c.registered_at and s.created_at < c.registered_at + interval '14 days'
      and c.first_published_at is null
  ) p on true
  group by 1, 2, 3 order by 1 desc, 2, 3;
$$;
revoke all on function public.ad_conversion_report() from public, anon, authenticated;
grant execute on function public.ad_conversion_report() to service_role;

select cron.schedule('noacg-prune-ad-click-conversions', '34 3 * * *', $$
  delete from public.ad_click_conversions where consented_at < now() - interval '90 days'
    or (registered_at is null and expires_at <= now());
  update public.ad_click_conversions set oppref = null where expires_at <= now()
    or registered_at < now() - interval '7 days';
$$);
