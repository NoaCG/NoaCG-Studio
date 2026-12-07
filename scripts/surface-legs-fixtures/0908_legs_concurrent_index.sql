-- live-path add: a table of notes per production, with its index built concurrently
-- The passing control for a file the CLI applies in parts: the index runs on its own.
set lock_timeout = '100ms';
create table if not exists public.control_legs_notes (id bigint generated always as identity primary key, show_id uuid not null, note text);
revoke all on table public.control_legs_notes from public, anon, authenticated;
create index concurrently if not exists control_legs_notes_show on public.control_legs_notes (show_id);
comment on table public.control_legs_notes is 'surface legs fixture';
