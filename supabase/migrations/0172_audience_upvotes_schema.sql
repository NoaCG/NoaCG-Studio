-- live-path add: a nullable column audience_rounds.upvotes and a new table audience_upvotes, closed to clients
--
-- QUESTIONS AND ANSWERS, the schema (docs/work-specs/audience-question-types/spec.md AC-5, issue
-- #3440). What reads and writes both, and why, is the next file, 0173. This one is small and alone
-- because it locks two tables phones write, so it must end on a short timeout (supabase/AGENTS.md).
--
--   * audience_rounds.upvotes: null for every round that is not a questions and answers, so nothing
--     that runs today changes. True while phones may upvote its approved questions, false while the
--     operator has the Upvotes switch off.
--   * audience_upvotes: one row per phone and question. The primary key is what makes a second
--     upvote impossible, whatever calls. Clearing a question's results deletes its messages, and
--     their upvotes leave with them.
--
-- Rollback: a later migration drops both.

set lock_timeout = '100ms';
set statement_timeout = '10s';

create table if not exists public.audience_upvotes (
  submission_id uuid        not null,
  device_token  text        not null check (device_token ~ '^[A-Za-z0-9_-]{8,128}$'),
  -- The question's round, for the burst cap's count.
  round_id      uuid        not null,
  created_at    timestamptz not null default now(),
  primary key (submission_id, device_token)
);
create index if not exists audience_upvotes_recent_idx on public.audience_upvotes (round_id, created_at);

comment on table public.audience_upvotes is
  'One upvote per phone on an approved audience question. Written by audience_upvote, counted by '
  'audience_question_upvotes, deleted with the question.';

-- Deny-all to clients: row level security with no policy here, the revoke below.
alter table public.audience_upvotes enable row level security;

-- The tail: three statements of 50 ms and the ledger insert's 30 ms, 180 ms at most.
set lock_timeout = '40ms';
set statement_timeout = '50ms';
revoke all on table public.audience_upvotes from public, anon, authenticated;
alter table public.audience_rounds add column if not exists upvotes boolean;
alter table public.audience_upvotes add constraint audience_upvotes_submission_id_fkey
  foreign key (submission_id) references public.audience_submissions (id) on delete cascade not valid;

-- The CLI's ledger insert runs under the last setting.
set statement_timeout = '30ms';
