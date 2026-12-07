-- live-path cleanup: control_send_seq is for signed-in callers only; unused since 633bc61c5ee4
-- Seeded failure: production's pages still send commands through it with the anon key.
set local lock_timeout = '100ms';
revoke execute on function public.control_send_seq(text, jsonb, jsonb) from public, anon;
