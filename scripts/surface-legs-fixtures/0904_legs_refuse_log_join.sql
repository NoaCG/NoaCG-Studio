-- live-path change: the log topic needs a signed-in reader
-- Seeded failure: a restrictive policy that refuses an old renderer's anonymous join on log-.
set local lock_timeout = '100ms';
create policy legs_fixture_log_signed_in on realtime.messages as restrictive for select to anon
  using (realtime.topic() !~ '^log-');
