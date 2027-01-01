// guards: supabase/migrations/**, .github/workflows/**, .github/actions/**, scripts/connector-oauth-spike.mjs
// The guard on `npm run db:push` is this classifier, not the prose that describes it.
//
// `scripts/db-push.mjs` applies pending migrations to the hosted project unattended. The only thing
// standing between that and a `drop table documents` is `classifyStatement`, so the dangerous cases
// are FIXTURES here rather than sentences there. Two halves, and both matter:
//
//   1. The dangerous shapes are refused, and the near-misses that read like them are not. `for
//      delete` in a policy, `on delete cascade` in a column, `grant delete` and the word "drop" in
//      a comment all look exactly like the real thing to a regex - and a guard that cries wolf on
//      the ordinary migration is a guard somebody switches off.
//   2. Every migration in the repository classifies with no UNKNOWN statement. The classifier fails
//      CLOSED, so an unrecognised statement shape refuses the push; that is only tolerable if the
//      recognised set actually covers what this project's migrations do. This half is what keeps it
//      covering them as more are written - a new statement shape fails HERE, at build time, rather
//      than at the moment somebody is trying to land something.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SUPABASE_CLI,
  isPinnedCli,
  pickCli,
  FIRST_LIVE_PATH_MIGRATION,
  FIRST_LEDGER_ROOM_MIGRATION,
  FIRST_LIVE_SAFE_MIGRATION,
  FIRST_TIMED_MIGRATION,
  HOLD_ALARM_HOURS,
  LIVE_PATH_FUNCTIONS,
  LIVE_PATH_PREFIX,
  LOCK_RETRY_WAITS_MS,
  DRY_RUN_ARGS,
  PUSH_ARGS,
  holdReason,
  reportHold,
  migrationObjects,
  objectCatalog,
  outOfOrder,
  touching,
  classifyMigration,
  cleanupBuildProblems,
  heldForProof,
  isCleanup,
  classifyStatement,
  holdAlarms,
  holdOverdue,
  ledgerDrift,
  ManagementApiError,
  poolerLookup,
  plan,
  liveHold,
  livePathHeader,
  livePathKind,
  functionSignature,
  liveKindNeeds,
  checkoutStateBefore,
  livePathNames,
  livePathProblem,
  liveJoins,
  setLiveSurface,
  liveFunctionLockFloor,
  liveLocks,
  liveTailBudget,
  lockTimeoutFailure,
  pushWithLockRetries,
  normalize,
  readQuietWindow,
  retryNotice,
  QUIET_WINDOW_SQL,
  splitStatements,
  stagedWorkdir,
  timeoutRetryDetails,
  timeoutMs,
  unknownArgs,
  unreachable,
} from './db-push.mjs';
import { decide, stateOf } from './held-retry.mjs';
import { repository } from './cleanup-proof.mjs';

// ── The arguments: an unknown one stops the run before it contacts anything ─────────────────────

test('an argument db:push does not know stops it, because no argument means apply to production', () => {
  assert.deepEqual(unknownArgs(['--help']), []);
  assert.deepEqual(unknownArgs(['-h']), []);
  assert.deepEqual(unknownArgs(['--dry-run', '--json', '--ref', 'abc', '--allow', '0052', '--live', '0068,0069']), []);
  // A valued flag consumes its value, even one that looks like a flag of its own.
  assert.deepEqual(unknownArgs(['--ref', '--dry-run']), []);
  assert.deepEqual(unknownArgs(['--usage']), ['--usage']);
  assert.deepEqual(unknownArgs(['--dryrun']), ['--dryrun']);
  assert.deepEqual(unknownArgs(['0052']), ['0052']);
});

const verdict = (sql, created = []) => classifyStatement(sql, new Set(created)).verdict;
const reasons = (sql, created = []) => classifyStatement(sql, new Set(created)).reasons.map((r) => r.id);
// A version before FIRST_TIMED_MIGRATION, so a fixture about another rule is judged on that rule
// alone; the timeout rule has its own fixtures below.
const LEGACY = '0001';

// ── The lexer: a statement this cannot see whole is a statement it cannot judge ───────────────────

test('splits on semicolons outside quotes, comments and dollar-quoted bodies', () => {
  const sql = `
    create table a (id int);
    -- a comment with ; in it
    /* a /* nested */ block ; comment */
    insert into a values (1);
    do $$ begin perform 1; perform 2; end $$;
    select 'a ; b', "col;name" from a;
  `;
  const parts = splitStatements(sql);
  assert.equal(parts.length, 4);
  assert.match(parts[0].raw, /create table a/);
  assert.match(parts[2].raw, /do \$\$/);
  // The DO block is ONE statement, not three: a body split into pieces would be classified in
  // pieces, and the pieces of a dangerous body look harmless.
  assert.match(parts[2].raw, /perform 2/);
});

test('a dollar-quote with a tag closes only on the same tag', () => {
  const sql = `create function f() returns void language plpgsql as $fn$ begin perform $$x$$; end $fn$;`;
  assert.equal(splitStatements(sql).length, 1);
});

test('normalize keeps quoted identifiers but blanks string contents', () => {
  const { code } = normalize(`insert into t values ('drop table documents')`);
  assert.equal(code, "insert into t values ('')");
  assert.match(normalize(`alter table "documents" drop column "x"`).code, /alter table documents drop column x/);
});

test('a comment mentioning a dangerous verb is prose, not a statement', () => {
  assert.equal(verdict('-- we never drop or truncate anything\ncreate index i on t (c)'), 'safe');
  assert.equal(verdict('/* dropping this would lose data */ grant select on table public.t to anon'), 'safe');
});

// ── The dangerous set ────────────────────────────────────────────────────────────────────────────

test('DROP of an object is refused, in every spelling', () => {
  assert.equal(verdict('drop table public.documents'), 'dangerous');
  assert.equal(verdict('drop table if exists public.documents cascade'), 'dangerous');
  assert.equal(verdict('alter table public.documents drop column body'), 'dangerous');
  assert.equal(verdict('alter table public.documents drop body'), 'dangerous');
  assert.equal(verdict('drop policy "documents_select_own" on public.documents'), 'dangerous');
  assert.equal(verdict('drop function public.is_moderator()'), 'dangerous');
  assert.equal(verdict('drop index if exists public.assets_user_idx'), 'dangerous');
  assert.deepEqual(reasons('drop table public.documents'), ['drop']);
});

test('DROP DEFAULT and DROP NOT NULL relax a constraint and remove no object', () => {
  assert.equal(verdict('alter table public.documents alter column name drop default'), 'safe');
  assert.equal(verdict('alter table public.documents alter column name drop not null'), 'safe');
});

test('TRUNCATE, DELETE FROM, a type change and a rename are refused', () => {
  assert.equal(verdict('truncate table public.control_events'), 'dangerous');
  assert.equal(verdict('delete from public.control_events where created_at < now()'), 'dangerous');
  assert.equal(verdict('alter table public.assets alter column bytes type bigint'), 'dangerous');
  assert.equal(verdict('alter table public.assets alter column bytes set data type bigint'), 'dangerous');
  assert.equal(verdict('alter table public.assets rename to attachments'), 'dangerous');
  assert.equal(verdict('alter table public.assets rename column bytes to size_bytes'), 'dangerous');
});

test('turning RLS off, changing an owner and setting a database option are refused', () => {
  assert.equal(verdict('alter table public.documents disable row level security'), 'dangerous');
  assert.equal(verdict('alter function public.is_moderator() owner to postgres'), 'dangerous');
  // `db reset` wipes schemas but NOT database settings, so this outlives every reset and quietly
  // does a later fix's work for it (supabase/AGENTS.md).
  assert.equal(verdict("alter database postgres set search_path to 'public, extensions'"), 'dangerous');
});

test('a dangerous statement hidden in a dollar-quoted body is still found', () => {
  assert.equal(verdict('do $$ begin drop table public.documents; end $$'), 'dangerous');
  assert.equal(verdict('do $$ begin delete from public.documents; end $$'), 'dangerous');
  assert.equal(
    verdict('create function f() returns void language plpgsql as $$ begin drop table public.assets; end $$'),
    'dangerous',
  );
  // …but prose and message strings inside a body are not SQL.
  assert.equal(
    verdict("do $$ begin -- never drop this\n  raise exception 'refusing to truncate'; end $$"),
    'safe',
  );
});

test('a DO block runs now; a function body runs later, so only the DO block is judged on rows', () => {
  // The retention crons are functions that delete old rows on a schedule (0037, 0039). Creating
  // one removes nothing - the deleting happens later, on rows that do not exist yet - so treating
  // a function body's DELETE as a push-time loss would refuse every retention migration forever.
  assert.equal(
    verdict('create function public.prune() returns void language sql as $$ delete from public.control_events where created_at < now() - interval \'14 days\' $$'),
    'safe',
  );
  // A DO block executes during the push, so the same statement inside one is a real deletion.
  assert.equal(verdict('do $$ begin delete from public.control_events; end $$'), 'dangerous');
  // The schema rules still reach a function body: what it will DROP is not future behaviour a
  // later migration can undo by adding one.
  assert.equal(
    verdict('create function public.f() returns void language sql as $$ drop table public.documents $$'),
    'dangerous',
  );
});

test('a self-check that inserts a throwaway row and deletes it again is the documented shape', () => {
  // supabase/AGENTS.md: "a self-check proves SHAPE, never behaviour - so CALL the thing", which
  // means insert a row against a real owner, run the function, assert the effect, delete the row.
  const selfCheck = `do $$
    begin
      insert into public.control_shows (id, owner_id, title) values ('…', '…', 'self-check');
      perform public.control_show_by_slug('x');
      delete from public.control_shows where id = '…';
    end $$`;
  assert.equal(verdict(selfCheck), 'safe');
  // Deleting from a table the block never inserted into is not that shape, and is not excused.
  const sweep = `do $$
    begin
      insert into public.control_shows (id) values ('…');
      delete from public.documents where user_id is null;
    end $$`;
  assert.equal(verdict(sweep), 'dangerous');
});

test('drop-and-recreate is a replacement; a bare drop is a removal', () => {
  // A trigger, a policy and a constraint have no `create or replace`, so redefining one means
  // dropping it first. Net, nothing is removed - and refusing this shape would make the override
  // the normal path.
  const replaced = `
    drop trigger if exists t_updated_at on public.t;
    create trigger t_updated_at before update on public.t for each row execute function public.set_updated_at();
  `;
  assert.equal(classifyMigration(LEGACY, 'replace', replaced).blocked, false);
  const removed = `drop trigger if exists t_updated_at on public.t;`;
  assert.equal(classifyMigration(LEGACY, 'remove', removed).blocked, true);
});

test('a concurrent index build that first clears its own failed leftover is a replacement', () => {
  // 0074's shape: a failed `create index concurrently` leaves an invalid index of the same name,
  // so the file drops it before building. `concurrently` is not the index's name.
  const rebuilt = `
    drop index if exists public.t_seq_idx;
    create index concurrently t_seq_idx on public.t (show_id, seq) where seq is not null;
  `;
  assert.equal(classifyMigration(LEGACY, 'rebuild', rebuilt).blocked, false);
  assert.equal(classifyMigration(LEGACY, 'drop_only', 'drop index if exists public.t_seq_idx;').blocked, true);
  assert.equal(
    classifyMigration(LEGACY, 'other', 'drop index if exists public.u_idx; create index concurrently t_idx on public.t (c);').blocked,
    true,
  );
});

test('a concurrent statement the CLI would run inside the file\'s transaction is refused in the build', () => {
  // The CLI's splitter runs a statement alone only when it STARTS with one of its forms; anything
  // else saying CONCURRENTLY goes into the batch and fails there with SQLSTATE 25001, on db push
  // and on a local `supabase db reset` alike (supabase/AGENTS.md).
  const batched = (sql) => reasons(sql).includes('concurrently-in-batch');
  assert.equal(batched('create index concurrently t_idx on public.t (c)'), false);
  assert.equal(batched('-- the build\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS t_idx ON public.t (c)'), false);
  assert.equal(batched('reindex (verbose) index concurrently public.t_idx'), false);
  assert.equal(batched('refresh materialized view concurrently public.mv'), false);
  assert.equal(batched("comment on index public.t_idx is 'built concurrently'"), false);
  assert.equal(batched('drop index concurrently if exists public.t_idx'), true);
  assert.equal(batched('alter table public.p detach partition public.p1 concurrently'), true);
  assert.equal(batched('do $$ begin create index concurrently t_idx on public.t (c); end $$'), true);
});

// ── The near-misses: shapes that read like the dangerous set and are not ──────────────────────────

test('the word "delete" as a privilege, a policy command or an FK action is not a DELETE', () => {
  assert.equal(verdict('grant select, insert, update, delete on table public.documents to authenticated'), 'safe');
  assert.equal(verdict('create policy "d" on public.assets for delete to authenticated using (true)'), 'safe');
  assert.equal(verdict('create table t (doc uuid references public.documents (id) on delete cascade)'), 'safe');
});

test('the ordinary migration vocabulary passes', () => {
  assert.equal(verdict('create table if not exists public.t (id uuid primary key)'), 'safe');
  assert.equal(verdict('create index if not exists t_idx on public.t (id)'), 'safe');
  assert.equal(verdict('alter table public.t enable row level security'), 'safe');
  assert.equal(verdict('alter table public.t add column extra text not null default \'\''), 'safe');
  assert.equal(verdict('create policy "p" on public.t for select to authenticated using (true)'), 'safe');
  assert.equal(verdict('create or replace function public.f() returns int language sql as $$ select 1 $$'), 'safe');
  assert.equal(verdict('comment on table public.t is \'a table\''), 'safe');
  assert.equal(verdict('create extension if not exists pgcrypto with schema extensions'), 'safe');
  assert.equal(verdict('insert into public.storage_quotas (bucket) values (\'user-assets\')'), 'safe');
  assert.equal(verdict('update public.plans set label = \'Free\' where key = \'free\''), 'safe');
});

// ── REVOKE: the rule that decides whether the lock-down idiom is noise or a finding ───────────────

test('a table dropped and made again needs --allow, since its rows are gone', () => {
  const ids = (sql) => classifyMigration('9998', 'm', `set lock_timeout = '1s';\nset statement_timeout = '1s';\n${sql}`).findings.flatMap((f) => f.reasons.map((r) => r.id)).filter((id) => !id.startsWith('live-path'));
  const make = (t) => `create table public.${t} (id uuid primary key);\nrevoke all on public.${t} from public, anon, authenticated;\n`;
  assert.deepEqual(ids(`drop table public.community_posts;\n${make('community_posts')}`), ['drop']);
  assert.deepEqual(ids(`create table if not exists public.teams (id uuid primary key);\ndrop table public.teams;`), ['drop'], 'an earlier file made it');
  assert.deepEqual(ids(`${make('scratch')}drop table public.scratch, public.teams;`), ['drop'], 'every table of the list counts');
  // Its own table, made first.
  assert.deepEqual(ids(`${make('scratch')}drop table public.scratch;`), []);
  assert.deepEqual(ids('create temp table scratch (n int);\ndrop table if exists scratch;'), []);
  assert.deepEqual(ids('create temp table scratch (n int);\ndrop table public.scratch;'), ['drop'], 'the temporary one is not the public one');
  assert.deepEqual(ids('create temp table teams (n int);\ndrop table teams;\ndrop table teams;'), ['drop'], 'the second drop reaches the permanent one');
});

test('a REVOKE on an object the same migration created removes nothing', () => {
  const sql = `
    create table public.new_table (id uuid primary key);
    revoke all on table public.new_table from public, anon, authenticated;
    grant select, insert on table public.new_table to service_role;
  `;
  // This is the idiom every table from 0010 on uses. If it refused, the guard would refuse almost
  // every migration that adds a table, and the override would become routine.
  assert.equal(classifyMigration(LEGACY, 'new_table', sql).blocked, false);
});

test('a REVOKE on a pre-existing object is refused, and says which', () => {
  const sql = `revoke truncate, references, trigger on table public.documents from anon, authenticated;`;
  const result = classifyMigration(LEGACY, 'tighten', sql);
  assert.equal(result.blocked, true);
  assert.deepEqual(result.findings[0].reasons.map((r) => r.id), ['revoke']);
  assert.match(result.findings[0].reasons[0].why, /documents/);
  assert.match(result.findings[0].reasons[0].why, /anon, authenticated/);
});

test('a REVOKE listing several new tables clears every one of them, not just the first', () => {
  // Each object after a comma arrives with a leading space, so a name that keeps its `public.`
  // prefix misses what the migration created and the lock-down idiom starts refusing itself.
  const sql = `
    create table public.a (id uuid primary key);
    create table public.b (id uuid primary key);
    revoke all on table public.a, public.b from public, anon, authenticated;
  `;
  assert.equal(classifyMigration(LEGACY, 'two_tables', sql).blocked, false);
});

test('a REVOKE naming one new table and one old one is refused for the old one', () => {
  const sql = `
    create table public.new_table (id uuid primary key);
    revoke all on table public.new_table, public.documents from anon;
  `;
  assert.equal(classifyMigration(LEGACY, 'mixed', sql).blocked, true);
});

test('REVOKE ... ON ALL TABLES IN SCHEMA cannot be limited to this migration', () => {
  const sql = `
    create table public.new_table (id uuid primary key);
    revoke all on all tables in schema public from anon;
  `;
  assert.equal(classifyMigration(LEGACY, 'sweeping', sql).blocked, true);
});

test('a REVOKE of function EXECUTE follows the same rule', () => {
  const created = `
    create function public.f() returns int language sql as $$ select 1 $$;
    revoke all on function public.f() from public, anon, authenticated;
  `;
  assert.equal(classifyMigration(LEGACY, 'definer', created).blocked, false);
  // Revoking EXECUTE on a predicate a policy names is an OUTAGE, not a hardening
  // (supabase/AGENTS.md) - exactly the class that must reach a human.
  assert.equal(verdict('revoke execute on function public.is_suspended() from authenticated'), 'dangerous');
});

// ── Shapes that read differently than they parse ─────────────────────────────────────────────────

test('a retention cron scheduled through a function call is a schedule, not a deletion', () => {
  // 0037 and 0039 register prunes this way. The DELETE is the cron's future behaviour on rows that
  // do not exist yet; nothing is removed by scheduling it.
  const schedule = `select cron.schedule('prune', '0 3 * * *', $$ delete from public.control_events where created_at < now() - interval '14 days' $$)`;
  assert.equal(verdict(schedule), 'safe');
  // The schema rules still reach the same body.
  assert.equal(verdict(`select cron.schedule('x', '0 3 * * *', $$ drop table public.documents $$)`), 'dangerous');
});

test('case and a byte-order mark do not change a verdict', () => {
  assert.equal(verdict('DROP TABLE Public.Documents'), 'dangerous');
  // A Windows editor writes a BOM, and without stripping it the FIRST statement of a file is the
  // one that misreads - which is the statement most likely to be the `drop`.
  assert.equal(verdict('﻿drop table public.documents'), 'dangerous');
  assert.equal(verdict('﻿create table public.t (id uuid primary key)'), 'safe');
});

// ── The ledger: pushing onto a drifted one is the worst documented failure ───────────────────────

test('a ledger whose versions match the filenames is not drift', () => {
  const remote = [{ version: '0001', name: 'documents' }, { version: '0002', name: 'auth_allowlist' }];
  assert.equal(ledgerDrift(remote, ['0001', '0002', '0003']), null, 'behind is not drifted - 0003 is simply pending');
});

test('a generated timestamp version stops the push before anything is applied', () => {
  // What a Supabase MCP `apply_migration` or an SQL-editor paste records. Everything looks fine
  // until the NEXT push, which sees those files as pending and re-runs them against the live
  // database - and `create policy` has no `if not exists`, so it dies partway through.
  const remote = [{ version: '0001', name: 'documents' }, { version: '20260730062721', name: '0002_auth_allowlist.sql' }];
  const drift = ledgerDrift(remote, ['0001', '0002']);
  assert.equal(drift.status, 'drifted');
  assert.deepEqual(drift.badVersions, ['20260730062721 (0002_auth_allowlist.sql)']);
});

test('a version applied on the project with no file on disk is drift too', () => {
  // The same disease from the other end: an applied migration was deleted or renamed, or something
  // wrote a version this repository never had.
  const remote = [{ version: '0001', name: 'documents' }, { version: '0002', name: 'gone' }];
  const drift = ledgerDrift(remote, ['0001']);
  assert.equal(drift.status, 'drifted');
  assert.deepEqual(drift.orphans, ['0002 (gone)']);
});

// ── Fail closed ──────────────────────────────────────────────────────────────────────────────────

test('an unrecognised statement shape refuses rather than passing', () => {
  const result = classifyStatement('cluster public.documents using documents_pkey');
  assert.equal(result.verdict, 'unknown');
  assert.deepEqual(result.reasons.map((r) => r.id), ['unrecognised']);
});

test('an empty or comment-only statement is not a finding', () => {
  assert.equal(verdict('   '), 'safe');
  assert.equal(verdict('-- just a note'), 'safe');
});

// ── Session timeouts: no migration may queue a live show behind a lock ──────────────────────────

const TIMED = "-- 0068: a header comment\nset lock_timeout = '2s';\nset statement_timeout = '30s';\n";
const ALTER = 'alter table public.control_events add column note text;\n';
const timeoutIds = (version, text) =>
  classifyMigration(version, 'x', text).findings.flatMap((f) => f.reasons.map((r) => r.id)).filter((id) => id === 'timeouts');

test('a migration from 0068 on that sets both timeouts first is not refused for them', () => {
  assert.deepEqual(timeoutIds('0068', TIMED + ALTER), []);
  assert.deepEqual(timeoutIds('0068', "SET lock_timeout TO 2000;\nset local statement_timeout = '10min';\n" + ALTER), []);
});

test('a migration from 0068 on without lock_timeout or statement_timeout is refused', () => {
  assert.deepEqual(timeoutIds('0068', ALTER), ['timeouts']);
  assert.deepEqual(timeoutIds('0068', "set lock_timeout = '2s';\n" + ALTER), ['timeouts']);
  assert.deepEqual(timeoutIds('0068', "set statement_timeout = '30s';\n" + ALTER), ['timeouts']);
  // It blocks the push and names the fix.
  const result = classifyMigration('0070', 'x', ALTER);
  assert.equal(result.blocked, true);
  assert.match(result.findings[0].reasons[0].why, /set lock_timeout = '2s'/);
});

test('a timeout set AFTER the first real statement protects nothing, so it does not count', () => {
  assert.deepEqual(timeoutIds('0068', ALTER + TIMED), ['timeouts']);
});

test('a lock_timeout of zero, or longer than 5 s, is a queue again', () => {
  assert.deepEqual(timeoutIds('0068', "set lock_timeout = '0';\nset statement_timeout = '30s';\n" + ALTER), ['timeouts']);
  assert.deepEqual(timeoutIds('0068', "set lock_timeout = '1min';\nset statement_timeout = '30s';\n" + ALTER), ['timeouts']);
  assert.deepEqual(timeoutIds('0068', "set lock_timeout = '5s';\nset statement_timeout = '30s';\n" + ALTER), []);
});

test('a statement_timeout of zero is no bound, so it is refused too', () => {
  assert.deepEqual(timeoutIds('0068', "set lock_timeout = '2s';\nset statement_timeout = 0;\n" + ALTER), ['timeouts']);
  assert.deepEqual(timeoutIds('0068', "set lock_timeout = '2s';\nset statement_timeout = default;\n" + ALTER), ['timeouts']);
});

test('migrations before 0068 are exempt: they are applied everywhere already', () => {
  assert.equal(FIRST_TIMED_MIGRATION, '0068');
  assert.deepEqual(timeoutIds('0067', ALTER), []);
});

test('Postgres time units read as milliseconds', () => {
  assert.equal(timeoutMs('2s'), 2000);
  assert.equal(timeoutMs('2000'), 2000);
  assert.equal(timeoutMs('1min'), 60_000);
  assert.equal(timeoutMs('250ms'), 250);
  assert.equal(timeoutMs('soon'), null);
});

// The CLI's own words, captured from `supabase db push --linked` (2.111) on a preview branch whose
// control_events was held by a reader: the push gave up after lock_timeout instead of queueing.
const CLI_LOCK_TIMEOUT = [
  '{"_tag":"Error","error":{"code":"LegacyDbPushApplyError","message":"ERROR: canceling statement due to lock timeout (SQLSTATE 55P03)\\nAt statement: 2\\nalter table public.control_events add column if not exists lock_probe text"}}',
  'Initialising login role...',
  'Connecting to remote database...',
  'Applying migration 0068_lock_probe.sql...',
].join('\n');

test('a lock timeout is recognised, and names the file that could not get its lock', () => {
  assert.deepEqual(lockTimeoutFailure(CLI_LOCK_TIMEOUT), { file: '0068_lock_probe.sql' });
});

test('a concurrent index build behind an open writer is a lock timeout too, so it is retried', () => {
  // CLI 2.111's words on a local stack, the build waiting on a writer that held its transaction 8 s.
  const output =
    'Connecting to local database...\nApplying migration 0074_seq_log_index.sql...\n' +
    '{"_tag":"Error","error":{"code":"LegacyMigrationApplyError","message":"ERROR: canceling statement due to lock timeout (SQLSTATE 55P03)\\nAt statement: 4\\ncreate index concurrently control_events_show_seq_idx\\n  on public.control_events (show_id, seq) where seq is not null"}}';
  assert.deepEqual(lockTimeoutFailure(output), { file: '0074_seq_log_index.sql' });
});

test('any other failure is not a lock timeout, so it is not retried', () => {
  assert.equal(lockTimeoutFailure('ERROR: column "x" of relation "y" already exists (SQLSTATE 42701)\nApplying migration 0068_x.sql...'), null);
  assert.equal(lockTimeoutFailure('ERROR: canceling statement due to statement timeout (SQLSTATE 57014)'), null);
  // The CLI echoes the failing statement; a comment in it is not the server's answer.
  assert.equal(lockTimeoutFailure('ERROR: syntax error (SQLSTATE 42601)\n-- retried on a lock timeout\nalter tabel x'), null);
});

test('a lock timeout is retried a bounded number of times', () => {
  assert.ok(LOCK_RETRY_WAITS_MS.length >= 1 && LOCK_RETRY_WAITS_MS.length <= 3);
});

// ── The repository's own migrations ───────────────────────────────────────────────────────────────

const dir = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(dir)).filter((f) => /^[0-9]+_.*\.sql$/.test(f)).sort();
const texts = new Map(await Promise.all(files.map(async (f) => [f, await readFile(new URL(f, dir), 'utf8')])));

test('every shipped migration parses into statements this guard can judge', async () => {
  const unrecognised = [];
  for (const file of files) {
    const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file);
    const result = classifyMigration(version, name, await readFile(new URL(file, dir), 'utf8'));
    for (const finding of result.findings) {
      if (finding.verdict === 'unknown') unrecognised.push(`${file}:${finding.line} ${finding.excerpt}`);
    }
  }
  assert.deepEqual(
    unrecognised,
    [],
    'These statements are neither recognised as safe nor matched by a danger rule, so db-push would\n' +
      'refuse them and every migration behind them. Either add the shape to SAFE_VERBS in\n' +
      'scripts/db-push.mjs (with a reason it cannot lose anything) or give it a danger rule:\n  ' +
      unrecognised.join('\n  '),
  );
});

test('every shipped concurrent statement is one the CLI runs on its own', async () => {
  const batched = [];
  for (const file of files) {
    const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file);
    const result = classifyMigration(version, name, await readFile(new URL(file, dir), 'utf8'));
    for (const finding of result.findings) {
      if (finding.reasons.some((r) => r.id === 'concurrently-in-batch')) batched.push(`${file}:${finding.line} ${finding.excerpt}`);
    }
  }
  assert.deepEqual(batched, [], `these would fail inside the CLI's batch with SQLSTATE 25001:\n  ${batched.join('\n  ')}`);
});

// THE PRE-MERGE HALF of the timeout rule. db-push runs after the landing, so a migration that
// forgot its timeouts would otherwise be found only when production refused it; this fails the
// build that adds it instead.
test('every shipped migration from 0068 on sets its own lock_timeout and statement_timeout first', async () => {
  const missing = [];
  for (const file of files) {
    const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file);
    const result = classifyMigration(version, name, await readFile(new URL(file, dir), 'utf8'));
    for (const finding of result.findings) {
      const timeouts = finding.reasons.find((r) => r.id === 'timeouts');
      if (timeouts) missing.push(`${file}: ${timeouts.why}`);
    }
  }
  assert.deepEqual(missing, [], `db-push would refuse these after the landing:\n  ${missing.join('\n  ')}`);
});

test('a large file that ends under a short statement_timeout is refused: its ledger insert cannot arrive in time', () => {
  const room = (version, bytes, ending) => {
    const sql = [
      "set lock_timeout = '100ms';", "set statement_timeout = '10s';",
      `create function public.big() returns int language sql as $$ select 1 /* ${'x'.repeat(bytes)} */ $$;`, ending,
    ].join('\n');
    return classifyMigration(version, 'fixture', sql).findings.filter((f) => f.reasons[0].id === 'ledger-room').length;
  };
  const short = "set statement_timeout = '30ms';";
  // 0164 as it first shipped: 55 KB ending at 30 ms, refused by every production push.
  assert.equal(room('0164', 55_000, short), 1);
  assert.equal(room('0164', 1_000, short), 0, 'a small file may end short, so a lock tail stays possible');
  assert.equal(room('0164', 55_000, "set statement_timeout = '1s';"), 0);
  assert.equal(room('0164', 55_000, ''), 0, 'the leading 10s is still in force');
  assert.equal(room('0163', 55_000, short), 0, 'older files are applied already');
});

test('every shipped migration from 0164 on leaves its ledger insert room', async () => {
  for (const file of files.filter((f) => f >= FIRST_LEDGER_ROOM_MIGRATION)) {
    const { findings } = classifyMigration(file.slice(0, 4), file, await readFile(new URL(file, dir), 'utf8'));
    assert.deepEqual(findings.filter((f) => f.reasons[0].id === 'ledger-room').map((f) => f.reasons[0].why), [], file);
  }
});

/**
 * The migrations db-push refuses until a person accepts them with `--allow`, each with the kinds of
 * refusal it was accepted for. Add a file here only when the refusal is the point of it, such as a
 * removal that somebody is going to apply by name; otherwise change the file. A live-path cleanup
 * that only removes is not listed: its header says so, and db-push holds it instead of refusing.
 */
const REFUSED_ON_PURPOSE = {
  '0020_self_scoped_predicates.sql': ['revoke'], // execute on functions that were there before
  '0030_audit_log_append_only.sql': ['revoke'], // service_role may no longer change the audit log
  '0037_funnel_opt_in_retention.sql': ['delete'], // the funnel rows from before the opt-in
  '0040_production_url_identity.sql': ['delete'], // its self-check deletes a row a trigger wrote
  '0041_storage_quota_anon_revoke.sql': ['revoke'],
  '0042_identity_trigger_grants.sql': ['delete', 'revoke'],
  '0052_inherited_grants_tightened.sql': ['drop', 'revoke'],
  '0085_community_gallery_retired.sql': ['drop'], // the gallery's tables and functions
};

/** Every refusal of `file` that nobody accepted, as the lines a build prints. */
function unacceptedRefusals(file, text, accepted = REFUSED_ON_PURPOSE[file] ?? []) {
  const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file);
  const result = classifyMigration(version, name, text);
  if (!result.blocked || heldForProof(result)) return [];
  return result.findings.flatMap((f) => f.reasons.filter((r) => !accepted.includes(r.id))
    .map((r) => `${file}:${f.line} ${r.id}: ${r.why}\n      ${f.excerpt}`));
}

// THE PRE-MERGE HALF of every refusal. 0183 first shipped with five revokes that db-push refused
// after the landing, and each later landing repeated it until 0184 replaced the file (#4778).
test('no shipped migration is one the production push refuses, unless it is listed as refused on purpose', () => {
  const refused = files.flatMap((file) => unacceptedRefusals(file, texts.get(file)));
  assert.deepEqual(
    refused,
    [],
    'db-push would refuse these after the landing, and every migration behind them. Change the file so\n' +
      'that it removes nothing it did not create; if the removal is the point of it and a person will\n' +
      'apply it with --allow, add it to REFUSED_ON_PURPOSE in scripts/db-push.test.mjs:\n  ' +
      refused.join('\n  '),
  );
});

test('the list of migrations refused on purpose names only what is refused', () => {
  for (const [file, ids] of Object.entries(REFUSED_ON_PURPOSE)) {
    assert.ok(texts.has(file), `${file} is not in supabase/migrations`);
    const { findings } = classifyMigration(file.slice(0, 4), file, texts.get(file));
    assert.deepEqual([...new Set(findings.flatMap((f) => f.reasons.map((r) => r.id)))].sort(), ids, file);
  }
});

test('a file like the first 0183 fails the build with its line and the reason, and a listed one passes', () => {
  const sql = [
    "set lock_timeout = '2s';", "set statement_timeout = '30s';",
    'create or replace function public.team_seat_count(p uuid) returns int language sql as $$ select 1 $$;',
    'revoke execute on function public.team_seat_count(uuid) from public;',
    'revoke execute on function public.older_function(uuid) from anon;',
  ].join('\n');
  const refused = unacceptedRefusals('0183_fixture.sql', sql);
  assert.equal(refused.length, 1, refused.join('\n'));
  assert.match(refused[0], /^0183_fixture\.sql:5 revoke: .*older_function/s);
  assert.deepEqual(unacceptedRefusals('0183_fixture.sql', sql, ['revoke']), []);
  // Accepted for its revoke only: another kind of refusal in the same file still fails.
  assert.equal(unacceptedRefusals('0183_fixture.sql', `${sql}\ntruncate public.t;`, ['revoke']).length, 1);
});

// ── The live-path class: what renderers and operator pages hold open for hours ───────────────────

const TIMED_HEAD = "set lock_timeout = '2s';\nset statement_timeout = '30s';\n";
const isLive = (sql) => livePathNames(normalize(sql).code).length > 0;

test('a statement that changes or locks a named live-path object is live-path', () => {
  // The four shapes the research measured hurting a show (§5.3, §11.1).
  assert.ok(isLive(`create policy "live_readable" on realtime.messages for select to authenticated using (true)`));
  assert.ok(isLive('create trigger control_events_seq before insert on public.control_events for each row execute function public.control_events_seq()'));
  assert.ok(isLive('create or replace function public.control_send_many(p_slug text, p_items jsonb) returns void language sql as $$ select 1 $$'));
  assert.ok(isLive('revoke select on table public.control_events from anon'));
  // A new table under the prefix, and an index or column on an existing one.
  assert.ok(isLive('create table if not exists public.control_heads (show_id uuid primary key)'));
  assert.ok(isLive('alter table public.control_events add column if not exists seq bigint'));
  assert.ok(isLive('create index if not exists control_events_seq_idx on public.control_events (show_id, seq)'));
  assert.ok(isLive('alter publication supabase_realtime add table public.control_events'));
  // The team designs guard (G5, 0126) and its helpers: a later file replacing only one of them is
  // live-path by its name alone.
  assert.ok(isLive('create or replace function public.control_shows_team_designs_guard() returns trigger language plpgsql as $$ begin return new; end $$'));
  assert.ok(isLive('create or replace function public.control_team_designs_marked() returns boolean language sql as $$ select true $$'));
  assert.ok(isLive('create or replace function public.control_team_record_split(p_id uuid) returns boolean language sql as $$ select false $$'));
  // A foreign key to control_shows takes a lock on it that every Take waits behind.
  assert.ok(isLive('create table public.notes (show_id uuid references public.control_shows (id) on delete cascade)'));
  // Rows written at migration time: an insert into control_events is a command to every renderer.
  assert.ok(isLive('insert into public.control_events (show_id, kind) values (null, null)'));
  // The predicates the live tables' policies call count when they are the SUBJECT.
  assert.ok(isLive('create or replace function public.is_suspended() returns boolean language sql as $$ select false $$'));
  assert.ok(isLive('revoke execute on function public.is_team_member(uuid) from authenticated'));
});

test('an unrelated statement, or one that only calls or mentions the contract, is not live-path', () => {
  assert.equal(isLive('create table public.agent_packages (id uuid primary key)'), false);
  assert.equal(isLive('alter table public.billing add column note text'), false);
  // A new table's own trigger CALLS set_updated_at; only redefining it changes control_shows.
  assert.equal(isLive('create trigger t_updated_at before update on public.t for each row execute function public.set_updated_at()'), false);
  // A policy elsewhere that calls a live predicate.
  assert.equal(isLive('create policy "p" on public.t for insert to authenticated with check (not public.is_suspended())'), false);
  // A function BODY that reads the contract is behaviour, not a contract change.
  assert.equal(isLive('create function public.report() returns bigint language sql as $$ select count(*) from public.control_events $$'), false);
  // Calling, reading and commenting take no lock that blocks a Take.
  assert.equal(isLive('select public.control_unpublish_deleted()'), false);
  assert.equal(isLive("comment on table public.control_events is 'the log'"), false);
  assert.equal(isLive('-- control_events is not touched here\ncreate table public.t (id int)'), false);
  // A name that merely contains the prefix.
  assert.equal(isLive('create table public.team_control_notes (id int)'), false);
});

test('the header is a line in the leading comment, and only there', () => {
  assert.equal(
    livePathHeader("-- 0068: presence\n-- live-path: two policies on realtime.messages for live- topics\nset lock_timeout = '2s';"),
    'two policies on realtime.messages for live- topics',
  );
  assert.equal(livePathHeader('﻿-- live-path: x\n'), 'x');
  assert.equal(livePathHeader('-- live-path:   \nselect 1;'), null, 'an empty description is no declaration');
  assert.equal(livePathHeader('select 1;\n-- live-path: too late\n'), null);
});

test('from 0068 on, a live-path file without the header fails the build, and so does a stale header', () => {
  assert.equal(FIRST_LIVE_PATH_MIGRATION, '0068');
  const policy = 'create policy "live_readable" on realtime.messages for select to authenticated using (true);\n';
  const declared = '-- live-path: presence policies on realtime.messages\n';
  const unrelated = 'create table public.agent_notes (id uuid primary key);\n';

  assert.match(livePathProblem(classifyMigration('0068', 'x', TIMED_HEAD + policy)), /live-path: <what it changes/);
  assert.equal(livePathProblem(classifyMigration('0068', 'x', declared + TIMED_HEAD + policy)), null);
  assert.match(livePathProblem(classifyMigration('0069', 'x', declared + TIMED_HEAD + unrelated)), /stale/);
  assert.equal(livePathProblem(classifyMigration('0069', 'x', TIMED_HEAD + unrelated)), null);
  // Older files are grandfathered: they are applied everywhere already.
  assert.equal(livePathProblem(classifyMigration('0067', 'x', policy)), null);
});

test('the live-path class composes with the refusals: a live-path DROP is still refused', () => {
  const sql = '-- live-path: drops the old send\n' + TIMED_HEAD + 'drop function public.control_send(text, jsonb);\n';
  const result = classifyMigration('0070', 'x', sql);
  assert.equal(result.livePath.is, true);
  assert.equal(result.blocked, true);
  assert.deepEqual(result.findings.flatMap((f) => f.reasons.map((r) => r.id)), ['drop']);
});

test('the migrations the research names as live-path changes classify as live-path', async () => {
  const classify = async (prefix) => {
    const file = files.find((f) => f.startsWith(prefix));
    const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file);
    return classifyMigration(version, name, await readFile(new URL(file, dir), 'utf8')).livePath.is;
  };
  // 0056 redefined control_send_many and added a policy on realtime.messages; 0057 restored the
  // live_cue mirror 0056 dropped; 0064 added the log broadcast trigger and policy; 0066 revoked the
  // read renderers used (§5.3, §11.1).
  for (const version of ['0056', '0057', '0064', '0066']) assert.equal(await classify(version), true, version);
  assert.equal(await classify('0065'), false, '0065 adds agent packages and touches nothing live');
});

// LIVE_PATH_FUNCTIONS is a hand-kept list; this keeps it complete. A policy on a live-path table
// or a trigger on one that calls a new public helper would otherwise fall outside the class.
test('every public function a live-path policy or trigger calls is in the live-path contract', async () => {
  const called = new Set();
  for (const file of files) {
    for (const { raw } of splitStatements(await readFile(new URL(file, dir), 'utf8'))) {
      const { code } = normalize(raw);
      if (!/^(?:create|alter) (?:policy|trigger)\b.*\bon (?:public\.control_\w+|realtime\.messages)\b/.test(code)) continue;
      for (const m of code.matchAll(/\bpublic\.(\w+)\s*\(/g)) called.add(m[1]);
    }
  }
  const outside = [...called].filter((name) => !name.startsWith(LIVE_PATH_PREFIX) && !LIVE_PATH_FUNCTIONS.includes(name));
  assert.deepEqual(outside, [], `add these to LIVE_PATH_FUNCTIONS in scripts/db-push.mjs: ${outside.join(', ')}`);
  assert.ok(called.has('is_suspended'), 'the scan found the policies it is about');
});

// THE PRE-MERGE HALF of the class: a live-path migration that does not say so fails the build.
test('every shipped migration from 0068 on declares the live-path class exactly when it is one', async () => {
  const problems = [];
  for (const file of files) {
    const [, version, name] = /^([0-9]+)_(.*)\.sql$/.exec(file);
    const problem = livePathProblem(classifyMigration(version, name, await readFile(new URL(file, dir), 'utf8')));
    if (problem) problems.push(`${file}: ${problem}`);
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// ── The hold: an automatic run applies a live-path file only in a quiet window ───────────────────

const pending = (...specs) => specs.map(([version, live]) => ({ version, name: `m${version}`, livePath: { is: live } }));
const versions = (list) => list.map((m) => m.version);
const answering = (rows) => async () => rows;
const failing = (message) => async () => { throw new Error(message); };

test('the quiet window reads productions on air, and any failure to read it is NOT quiet', async () => {
  let asked = '';
  // Outside the daily update window (scripts/update-window.test.mjs covers inside it).
  const now = Date.parse('2026-12-20T10:00:00Z');
  const quiet = await readQuietWindow(async (sql) => { asked = sql; return []; }, { now });
  assert.deepEqual(quiet, { ok: true, shows: [], why: {}, rule: 'normal' });
  assert.equal(asked, QUIET_WINDOW_SQL);
  assert.doesNotMatch(asked, /title|name/, 'a CI log gets production ids, never titles');

  const why = { a1: 'graphic on air', b2: 'recent command' };
  assert.deepEqual(await readQuietWindow(answering([{ id: 'a1', why: why.a1 }, { id: 'b2', why: why.b2 }]), { now }), { ok: true, shows: ['a1', 'b2'], why, rule: 'normal' });
  assert.equal((await readQuietWindow(failing('management API answered 503'))).ok, false);
  assert.equal((await readQuietWindow(answering({ message: 'nope' }))).ok, false, 'an answer of the wrong shape');
  assert.equal((await readQuietWindow(answering([{ n: 1 }]))).ok, false, 'rows without an id');
});

// The query runs only on a real database, so this pins its parts; the cases it answers were run
// against Postgres when it was written (the pull request that introduced QUIET_WINDOW_SQL).
test('a renderer heartbeat alone is not on air: something must be airing or recently pressed', () => {
  const sql = QUIET_WINDOW_SQL;
  assert.match(sql, /where s\.output_seen_at > now\(\) - interval '10 minutes'/, 'every answer still needs a fresh heartbeat');
  assert.match(sql, /where \(\(no_head or graphic_on or cue_on\) and not off_screen\) or commanded\n/, 'and one sign that something airs');
  assert.match(sql, /h\.show_id is null as no_head/, 'no head to read counts as on air');
  assert.match(sql, /g\.value->'on' = 'true'::jsonb\) as graphic_on/);
  assert.match(sql, /public\.control_live_cue_view\(s\.live_cue, h\.graphics\)/, 'cues read by the pages\' own rule');
  assert.match(sql, /e\.created_at > now\(\) - interval '10 minutes'\s+and not \(e\.msg \? 'src'\)\) as commanded/, 'a data feed is not an operator');
});

// Its cases were run against Postgres too, in the pull request that introduced off_screen.
test('a graphic left on does not count while every output says OBS is not showing, streaming or recording it', () => {
  const sql = QUIET_WINDOW_SQL;
  assert.match(sql, /bool_and\(o\.program = 'obs' and o\.page_visible is false and o\.source_active is false\s+and o\.obs_streaming is false and o\.obs_recording is false\)/, 'all four answers, and an unknown one (null) is not a no');
  assert.match(sql, /and max\(o\.last_seen_at\) >= s\.output_seen_at\s+from/, 'an output that only sends the old heartbeat counts');
  assert.match(sql, /o\.last_seen_at > now\(\) - interval '10 minutes'\), false\)/, 'no output on record counts');
  assert.match(sql, /case when to_regprocedure\('public\.control_client_note\(uuid,text,text,text,smallint\)'\) is null then false\s+else xmlexists\([\s\S]*role = ''output''[\s\S]*is not true end as off_screen/, 'or that beat before a hidden one, which 0170 notes; without 0170 nothing is off screen');
  assert.match(sql, /o\.started_at > now\(\) - interval '1 day 10 minutes'\) < 100\n/, 'so does one the daily cap left out, until it has had time to ask again');
});

test('quiet: every pending migration applies, live-path included', async () => {
  const list = pending(['0068', false], ['0069', true], ['0070', false]);
  const hold = liveHold(list, { window: await readQuietWindow(answering([])) });
  assert.deepEqual(versions(hold.apply), ['0068', '0069', '0070']);
  assert.deepEqual(hold.held, []);
});

test('live: the files before the first live-path one apply; it is held, and so is every later file whose objects were not read', async () => {
  const list = pending(['0068', false], ['0069', true], ['0070', false], ['0071', true]);
  const hold = liveHold(list, { window: await readQuietWindow(answering([{ id: 'show-1' }])) });
  assert.deepEqual(versions(hold.apply), ['0068']);
  assert.deepEqual(versions(hold.held), ['0069', '0070', '0071']);
});

test('a failed quiet-window query holds, and never applies', async () => {
  const list = pending(['0069', true], ['0070', false]);
  const hold = liveHold(list, { window: await readQuietWindow(failing('fetch failed')) });
  assert.deepEqual(hold.apply, []);
  assert.deepEqual(versions(hold.held), ['0069', '0070']);
  // No window at all (never read) is not quiet either.
  assert.deepEqual(versions(liveHold(list, {}).held), ['0069', '0070']);
});

test('--live names a file to apply now; the next unnamed live-path file still waits', async () => {
  const list = pending(['0068', true], ['0069', false], ['0070', true]);
  const window = await readQuietWindow(answering([{ id: 'show-1' }]));
  const hold = liveHold(list, { live: new Set(['0068']), window });
  assert.deepEqual(versions(hold.apply), ['0068', '0069']);
  assert.deepEqual(versions(hold.held), ['0070']);
  assert.deepEqual(versions(liveHold(list, { live: new Set(['0068', '0070']), window }).apply), ['0068', '0069', '0070']);
});

// ── L7: a held file holds only the later files that touch its objects ───────────────────────────

const L7_BASE = `
create table public.control_x (id uuid primary key, n int);
create function public.control_read(p uuid) returns int language sql as $$ select n from public.control_x where id = p $$;
create table public.billing (id uuid primary key);
create table public.notes (id uuid primary key, body text);
create function public.billing_count() returns bigint language sql as $$ select count(*) from public.billing $$;`;
/** Fixture files after L7_BASE, as [version, live-path?, text], read against one catalog. */
function l7(...files) {
  const catalog = objectCatalog([L7_BASE, ...files.map(([, , text]) => text)]);
  return files.map(([version, live, text]) => ({ version, name: `m${version}`, file: `${version}_m.sql`, livePath: { is: live }, objects: migrationObjects(text, catalog) }));
}
const onAir = () => readQuietWindow(answering([{ id: 'show-1' }]));

test('L7: with a live-path file held, a later file touching none of its objects applies past it, in order', async () => {
  const list = l7(
    ['0136', true, 'alter table public.control_x add column m int;'],
    ['0137', false, 'alter table public.billing add column amount int;'],
    ['0138', false, 'create function public.report() returns int language sql as $$ select 1 $$;\nupdate public.control_x set n = 0 where false;'],
    ['0139', false, 'grant execute on function public.report() to authenticated;'],
    ['0140', false, 'create function public.summary() returns int language sql as $$ select public.control_read(gen_random_uuid()) $$;'],
    ['0141', false, "alter table public.notes add column t text;\ndo $$ begin if not has_function_privilege('anon', 'public.billing_count()', 'EXECUTE') then raise notice 'may execute later'; end if; end $$;"],
  );
  const hold = liveHold(list, { window: await onAir() });
  assert.deepEqual(versions(hold.apply), ['0137', '0141'], 'billing and notes are not what 0136 touches; an EXECUTE in a literal is not dynamic SQL');
  assert.deepEqual(versions(hold.held), ['0136', '0138', '0139', '0140']);
  assert.deepEqual(hold.why.get('0136'), { live: true });
  assert.deepEqual(hold.why.get('0138'), { behind: '0136', via: ['control_x'] }, 'it writes what 0136 changes');
  assert.deepEqual(hold.why.get('0139'), { behind: '0138', via: ['report'] }, 'a chained hold: it touches only what held 0138 creates');
  assert.deepEqual(hold.why.get('0140').via, ['control_x'], 'a function it calls reads what 0136 changes');
  assert.match(holdReason(hold.why.get('0139')), /held with 0138: one changes what the other uses \(report\)/);
  // The quiet window, unchanged: everything applies in order.
  assert.deepEqual(versions(liveHold(list, { window: await readQuietWindow(answering([])) }).apply), ['0136', '0137', '0138', '0139', '0140', '0141']);
});

test('L7: reading what a held file only reads is not touching it; writing it is', async () => {
  const list = l7(
    ['0136', true, 'create function public.control_bill() returns bigint language sql as $$ select count(*) from public.billing $$;'],
    ['0137', false, 'create function public.bill_total() returns bigint language sql as $$ select count(*) from public.billing $$;'],
    ['0138', false, "insert into public.billing (id) values ('00000000-0000-0000-0000-000000000001');"],
    ['0139', false, 'create index billing_id on public.billing (id);'],
  );
  const hold = liveHold(list, { window: await onAir() });
  assert.deepEqual(versions(hold.apply), ['0137']);
  assert.deepEqual(versions(hold.held), ['0136', '0138', '0139']);
  assert.deepEqual(hold.why.get('0138').via, ['billing']);
});

test('L7: a form the check cannot read counts as touching, in a later file or in the held one', async () => {
  const dynamic = "do $$ begin execute 'drop table ' || 'public.notes'; end $$;";
  const later = l7(['0136', true, 'alter table public.control_x add column m int;'], ['0137', false, 'alter table public.billing add column a int;'], ['0138', false, dynamic]);
  const hold = liveHold(later, { window: await onAir() });
  assert.deepEqual(versions(hold.apply), ['0137']);
  assert.match(hold.why.get('0138').unreadable, /dynamic SQL/);
  assert.match(holdReason(hold.why.get('0138')), /counts as touching it/);
  // An unreadable held file holds every file after it.
  const first = l7(['0136', true, `alter table public.control_x add column m int;\n${dynamic}`], ['0137', false, 'alter table public.billing add column a int;']);
  assert.deepEqual(versions(liveHold(first, { window: await onAir() }).held), ['0136', '0137']);
  // So do statements that reach every object, and a function whose body runs built SQL.
  for (const text of ['alter default privileges in schema public grant select on tables to anon;', 'grant select on all tables in schema public to anon;']) {
    assert.ok(migrationObjects(text, objectCatalog([L7_BASE])).unreadable, text);
  }
  const catalog = objectCatalog([L7_BASE, "create function public.wipe(t text) returns void language plpgsql as $$ begin execute format('truncate %I', t); end $$;"]);
  assert.match(migrationObjects("select public.wipe('notes');", catalog).unreadable, /reaches wipe/);
  assert.equal(migrationObjects("create function public.as_role(r text) returns void language plpgsql as $$ begin execute format('set local role %I', r); end $$;", catalog).unreadable, null, 'a built `set` reaches no object');
});

test('L7: a trigger, a policy and a cascading foreign key carry what touching a table reaches', () => {
  const catalog = objectCatalog([L7_BASE, `
create function public.notes_stamp() returns trigger language plpgsql as $$ begin update public.billing set id = id where false; return new; end $$;
create trigger notes_stamp after insert on public.notes for each row execute function public.notes_stamp();
create policy notes_read on public.notes for select using (public.billing_count() > 0);
create table public.lines (id uuid primary key, bill uuid references public.billing on delete cascade);`]);
  const insertNote = migrationObjects("insert into public.notes (id) values ('00000000-0000-0000-0000-000000000001');", catalog);
  assert.ok(insertNote.reads.has('notes_stamp') && insertNote.reads.has('billing'), 'its trigger runs, and the trigger writes billing');
  const billingChange = migrationObjects('alter table public.billing add column x int;', catalog);
  assert.deepEqual(touching(billingChange, insertNote), ['billing', 'lines'], 'its trigger writes billing, whose delete cascades to lines');
  assert.ok(migrationObjects('delete from public.billing;', catalog).writes.has('lines'), 'a delete cascades to the referencing table');
  // A write through a trigger is a write: a held reader of billing waits for an insert into notes.
  const readsBilling = migrationObjects('do $$ begin if (select count(*) from public.billing) > 0 then raise notice $m$x$m$; end if; end $$;', catalog);
  assert.ok(insertNote.writes.has('billing'));
  assert.deepEqual(touching(readsBilling, insertNote), ['billing', 'lines']);
});

test('L7: a column default runs what it names, so a write to the table touches it', async () => {
  const replace = 'create or replace function public.control_default() returns int language sql as $$ select 2 $$;';
  const insert = 'insert into public.stamped default values;';
  const catalog = objectCatalog([
    L7_BASE,
    'create function public.control_default() returns int language sql as $$ select 1 $$;\ncreate table public.stamped (n int default public.control_default());',
    replace, insert,
  ]);
  const list = [['0136', true, replace], ['0137', false, insert]]
    .map(([version, live, text]) => ({ version, livePath: { is: live }, objects: migrationObjects(text, catalog) }));
  const hold = liveHold(list, { window: await onAir() });
  assert.deepEqual(versions(hold.held), ['0136', '0137']);
  assert.deepEqual(hold.why.get('0137').via, ['control_default']);
});

test('L7: a schema change inside a do block, a rename and an E-string do not slip past the check', () => {
  const catalog = objectCatalog([L7_BASE, 'alter table public.notes rename to memos;']);
  assert.match(migrationObjects('do $$ begin alter table public.control_x add column z int; end $$;', catalog).unreadable, /cannot read/);
  assert.match(migrationObjects('do $$ begin revoke select on public.billing from anon; end $$;', catalog).unreadable, /cannot read/);
  assert.equal(migrationObjects("do $$ begin raise notice 'we never drop table x'; end $$;", catalog).unreadable, null, 'prose in a literal is not DDL');
  const ddlFn = objectCatalog([L7_BASE, 'create function public.grow() returns void language plpgsql as $$ begin alter table public.notes add column y int; end $$;']);
  assert.match(migrationObjects('select public.grow();', ddlFn).unreadable, /reaches grow, which changes the schema/);
  const rename = migrationObjects('alter table public.notes rename to memos;', catalog);
  const usesNew = migrationObjects('create function public.f() returns bigint language sql as $$ select count(*) from public.memos $$;', catalog);
  assert.deepEqual(touching(rename, usesNew), ['memos']);
  const escaped = "do $$ declare s text := 'x'; begin raise notice E'it\\'s'; execute s; raise notice 'done'; end $$;";
  assert.match(migrationObjects(escaped, catalog).unreadable, /dynamic SQL/);
});

test('a file going in below a version the project holds must touch none of the later applied files', () => {
  const [held, unrelated, toucher, before] = l7(
    ['0136', true, 'alter table public.control_x add column m int;'],
    ['0137', false, 'alter table public.billing add column amount int;'],
    ['0138', false, 'update public.control_x set n = 0 where false;'],
    ['0135', false, 'alter table public.notes add column t text;'],
  );
  assert.deepEqual(outOfOrder([held], [unrelated]), [], 'what L7 applied past it does not touch it');
  assert.deepEqual(outOfOrder([held], [unrelated, toucher]), [{ version: '0136', after: [{ version: '0138', why: 'control_x' }] }]);
  assert.deepEqual(outOfOrder([before], [held, unrelated, toucher]), []);
});

test('L7 on the real files: with 0132 held, 0133 to 0135 wait, and a file touching none of them applies', async () => {
  const catalog = objectCatalog(files.map((f) => texts.get(f)));
  const real = ['0132', '0133', '0134', '0135'].map((v) => {
    const file = files.find((f) => f.startsWith(`${v}_`));
    return { ...classifyMigration(v, file, texts.get(file)), file, objects: migrationObjects(texts.get(file), catalog) };
  });
  const probe = 'create table public.l7_probe (id uuid primary key);';
  const list = [...real, { version: '9999', name: 'probe', file: '9999_probe.sql', livePath: { is: false }, objects: migrationObjects(probe, catalog) }];
  const hold = liveHold(list, { window: await onAir() });
  assert.deepEqual(versions(hold.held), ['0132', '0133', '0134', '0135']);
  assert.deepEqual(versions(hold.apply), ['9999']);
  // 0135's header says auto_publish_state is read by editor pages only, but the production page
  // calls it every 30 s (src/components/home/useAutoPublish.ts): the derived surface makes 0135
  // live-path in its own right. It waited with 0132 before; it waits for quiet now.
  assert.ok(real[3].livePath.is, '0135 is live-path: the production page calls auto_publish_state');
  assert.equal(hold.why.get('0135').live, true);
  assert.equal(hold.why.get('0133').live, true);
});

test('a dry run says which files a hold holds back, why, and which apply past it', async () => {
  const list = l7(
    ['0136', true, 'alter table public.control_x add column m int;'],
    ['0137', false, 'alter table public.billing add column amount int;'],
    ['0138', false, 'update public.control_x set n = 0 where false;'],
  );
  for (const m of list) m.livePath.declared = 'fixture';
  const hold = liveHold(list, { window: await onAir() });
  const said = [];
  const [error, log] = [console.error, console.log];
  console.error = (line) => said.push(line);
  console.log = (line) => said.push(line);
  try {
    assert.equal(reportHold(hold, { quiet: await onAir(), ref: 'prod', target: '', dryRun: true }), 0, 'a dry run never fails');
  } finally {
    [console.error, console.log] = [error, log];
  }
  const text = said.join('\n');
  assert.match(text, /HELD: 0136_m\.sql is a live-path migration \(fixture\) and productions were live on prod/);
  assert.match(text, /0138_m\.sql: held with 0136: one changes what the other uses \(control_x\)/);
  assert.match(text, /Applied past the hold, touching nothing held: 0137_m\.sql/);
  assert.match(text, /--live 0136\b/);
});

test('a held file can apply after later ones: the push includes every pending file the staged copy holds', () => {
  assert.ok(PUSH_ARGS.includes('--include-all'));
  assert.deepEqual(DRY_RUN_ARGS, ['db', 'push', '--linked', '--include-all', '--dry-run']);
});

test('with no live-path file pending, nothing is held and no window is needed', () => {
  const list = pending(['0068', false], ['0069', false]);
  assert.deepEqual(versions(liveHold(list, {}).apply), ['0068', '0069']);
});

test('a hold turns red after about a day, and an unknown start counts as overdue', () => {
  const now = Date.parse('2026-10-01T12:00:00Z');
  assert.equal(HOLD_ALARM_HOURS, 24);
  assert.equal(holdOverdue('2026-10-01T02:00:00Z', now), false);
  assert.equal(holdOverdue('2026-09-30T11:00:00Z', now), true);
  assert.equal(holdOverdue(null, now), true);
  assert.equal(holdOverdue('not a date', now), true);
});

test('a young hold of live-path files only needs nobody; an ordinary file behind it needs a person', () => {
  const now = Date.parse('2026-10-01T12:00:00Z');
  const recent = '2026-10-01T10:00:00Z';
  assert.deepEqual(holdAlarms(pending(['0069', true], ['0070', true]), recent, now), []);
  // Only the live-path file promised the landed app works without it; 0071's app may need 0071.
  assert.match(holdAlarms(pending(['0069', true], ['0071', false]), recent, now).join(), /1 ordinary migration/);
  assert.match(holdAlarms(pending(['0069', true]), '2026-09-29T10:00:00Z', now).join(), /more than 24 hours/);
});

test('a hold pushes from a staged copy that holds every migration except the held ones', () => {
  const keep = files.slice(0, 3);
  const staged = stagedWorkdir(keep);
  try {
    assert.ok(existsSync(join(staged, 'supabase', 'config.toml')), 'the CLI needs the project config');
    assert.deepEqual(readdirSync(join(staged, 'supabase', 'migrations')).sort(), keep);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
});

test("the real push answers the CLI's own confirmation, so a captured hand run cannot hang on a hidden prompt", () => {
  // A hand run hung on 2026-10-02: the CLI asked "push these migrations? [Y/n]" into the captured
  // stdout while it waited on the terminal's stdin.
  assert.deepEqual(PUSH_ARGS.slice(0, 3), ['db', 'push', '--linked']);
  assert.ok(PUSH_ARGS.includes('--yes'));
  assert.ok(!PUSH_ARGS.includes('--dry-run'));
});

// ── A project that cannot be asked: say so plainly, and still fail ──────────────────────────────
// The eight post-land failures of 2026-11-27..12-06 were all one of these two answers, read before
// anything was pushed, and each surfaced as a stack trace (run ids in db-push.mjs, `unreachable`).

async function planAgainst(status, body) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
  try {
    return await plan({ ref: 'abcdefghijklmnop', token: 'test' });
  } finally {
    globalThis.fetch = real;
  }
}

test('a paused project answers 400 "not accessible", and that is named with what to set', async () => {
  const error = await planAgainst(400, { message: 'Database is possibly not accessible at the moment' }).catch((e) => e);
  assert.ok(error instanceof ManagementApiError);
  assert.equal(error.status, 400);
  const reason = unreachable(error);
  assert.match(reason, /paused or restarting/);
  assert.match(reason, /STAGING_PAUSED/);
});

test("a 5xx or a timeout is Supabase's outage, not a defect here", async () => {
  const error = await planAgainst(502, {}).catch((e) => e);
  assert.match(unreachable(error), /HTTP 502\). That is an outage on Supabase's side/);
  const timeout = Object.assign(new Error('aborted'), { name: 'AbortError' });
  assert.match(unreachable(timeout), /did not answer within 30 s/);
});

test('any other failure is not explained away: a bad token, bad SQL or our own bug stays an error', async () => {
  assert.equal(unreachable(new ManagementApiError(401, 'Unauthorized')), null);
  assert.equal(unreachable(new ManagementApiError(400, 'syntax error at or near "selec"')), null);
  assert.equal(unreachable(new TypeError('x is undefined')), null);
  assert.equal(unreachable(undefined), null);
});

// ── The live-path lock gate (L3, AC-3's static half), from 0136 on ──────────────────────────────

const GATED = FIRST_LIVE_SAFE_MIGRATION;
const LIVE_HEADER = '-- live-path change: a trigger on control_shows\n';
/** The ways the gate refuses a fixture, by line: the reasons only, so a test names what it expects. */
const gate = (sql, version = GATED, options = { lockFloorMs: 250 }) =>
  classifyMigration(version, 'fixture', LIVE_HEADER + sql, options).findings
    .filter((f) => f.reasons[0].id === 'live-path-locks')
    .map((f) => f.reasons[0].why.split('. supabase/AGENTS.md')[0]);

/** The shape the rule text teaches: functions first, then the settings, a short tail, and a shorter
 *  statement_timeout for the ledger insert. 80 + 80 + 30 = 190 ms. */
const GOOD = [
  "set lock_timeout = '50ms';",
  "set statement_timeout = '1s';",
  'create or replace function public.control_stamp_x() returns trigger language plpgsql as $$ begin return new; end $$;',
  "do $$ begin perform 1; end $$;",
  "set lock_timeout = '50ms';",
  "set statement_timeout = '80ms';",
  'create or replace trigger control_stamp_x before update on public.control_shows for each row execute function public.control_stamp_x();',
  'create policy control_x_read on public.control_shows for select to authenticated using (true);',
  "set statement_timeout = '30ms';",
].join('\n');

test('the gate passes a live-path file that holds a Take for 200 ms at most', () => {
  assert.deepEqual(gate(GOOD), []);
});

test('a lock_timeout above 100 ms fails a live-path file from 0136, and is grandfathered before', () => {
  const slow = GOOD.replaceAll("'50ms'", "'2s'");
  assert.ok(gate(slow).some((w) => /lock_timeout = 2000 ms, above 100 ms/.test(w)));
  assert.deepEqual(gate(slow, '0135'), []);
  // An ordinary file from 0136 keeps today's rule: up to 5 s, no tail budget.
  const ordinary = classifyMigration(GATED, 'ordinary', "set lock_timeout = '2s';\nset statement_timeout = '30s';\nalter table public.notes add column x int;");
  assert.equal(ordinary.blocked, false);
});

test('a tail whose statement_timeouts sum past 200 ms fails, the ledger insert counted', () => {
  // 80 + 80 + 80 (the ledger insert runs under the last setting) = 240 ms.
  assert.ok(gate(GOOD.replace("set statement_timeout = '30ms';", '')).some((w) => /sum to 240 ms, above 200 ms/.test(w)));
  // A reset inside the tail is no bound at all.
  assert.ok(gate(GOOD.replace("set statement_timeout = '30ms';", 'reset statement_timeout;')).some((w) => /sum to no bound/.test(w)));
});

test('a live function with a 120 ms lock timeout makes a 200 ms tail fail', () => {
  const fn = "create or replace function public.control_fast() returns void language plpgsql as $$ begin perform set_config('lock_timeout', '120ms', true); end $$;";
  const floor = liveFunctionLockFloor([fn]);
  assert.equal(floor, 120);
  assert.equal(liveTailBudget(floor), 70);
  assert.ok(gate(GOOD, GATED, { lockFloorMs: floor }).some((w) => /sum to 190 ms, above 70 ms/.test(w)));
  // A migration's own top-level setting is not a live function's, and a function's SET clause is.
  assert.equal(liveFunctionLockFloor(["select set_config('lock_timeout', '60ms', false);"]), Infinity);
  assert.equal(liveFunctionLockFloor(["create function public.control_g() returns void language sql set lock_timeout = '90ms' as $$ select $$;"]), 90);
  // Today's migrations: the 250 ms of control_send_seq and the frame trigger (0071).
  const today = liveFunctionLockFloor(files.map((f) => readFileSync(new URL(f, dir), 'utf8')));
  assert.equal(today, 250);
});

test('the tail starts after its own settings, and its first statement times out on the lock', () => {
  const noSets = GOOD.replace("set lock_timeout = '50ms';\nset statement_timeout = '80ms';", '');
  assert.ok(gate(noSets).some((w) => /without setting lock_timeout and statement_timeout immediately before it/.test(w)));
  // A top-level set_config is a setting too.
  const viaConfig = GOOD.replace("set statement_timeout = '80ms';", "select set_config('statement_timeout', '80ms', false);");
  assert.deepEqual(gate(viaConfig), []);
  const cancelled = GOOD.replace("set statement_timeout = '80ms';", "set statement_timeout = '50ms';");
  assert.ok(gate(cancelled).some((w) => /statement_timeout not above its lock_timeout/.test(w)));
});

test('a do block, a self-check or a backfill in the tail fails', () => {
  assert.ok(gate(`${GOOD}\ndo $$ begin perform 1; end $$;`).some((w) => /inside the tail/.test(w)));
  assert.ok(gate(`${GOOD}\nselect 1 from public.control_shows limit 1;`).some((w) => /inside the tail/.test(w)));
  assert.ok(gate(`${GOOD}\ninsert into public.control_x_log (id) values (gen_random_uuid());`).some((w) => /inside the tail/.test(w)));
});

test('before the tail, a file locks only rows it inserted itself', () => {
  const pre = (sql) => gate(`set lock_timeout = '50ms';\nset statement_timeout = '1s';\n${sql}`);
  assert.ok(pre('update public.control_shows set name = name;').some((w) => /update control_shows. changes rows clients use/.test(w)));
  assert.ok(pre('select id from public.control_shows for update;').some((w) => /locking read of control_shows/.test(w)));
  assert.ok(pre('do $$ begin update public.control_heads set seq = seq; end $$;').some((w) => /rows clients use/.test(w)));
  assert.ok(pre("do $$ begin perform public.control_send_seq(gen_random_uuid(), '{}'::jsonb); end $$;").some((w) => /call of control_send_seq/.test(w)));
  // 0075's shape: a throwaway production, then calls and updates on it.
  assert.deepEqual(pre("do $$ declare v uuid; begin insert into public.control_shows (slug) values ('t') returning id into v; update public.control_shows set name = 'x' where id = v; perform public.control_send_seq(v, '{}'::jsonb); raise exception 'undo'; exception when raise_exception then null; end $$;"), []);
  // The row rule holds in a file that is not live-path by its verbs.
  const readOnly = classifyMigration(GATED, 'probe', "set lock_timeout = '2s';\nset statement_timeout = '30s';\nselect 1 from public.control_heads for update;", { lockFloorMs: 250 });
  assert.equal(readOnly.livePath.is, false);
  assert.ok(readOnly.findings.some((f) => /locking read of control_heads/.test(f.reasons[0].why)));
});

test('work that grows with a live-path table is refused wherever it stands', () => {
  const slow = (stmt) => gate(`set lock_timeout = '50ms';\nset statement_timeout = '80ms';\n${stmt}\nset statement_timeout = '30ms';`);
  for (const stmt of [
    'alter table public.control_shows alter column name type text;',
    'alter table public.control_shows alter column name set not null;',
    'alter table public.control_shows add constraint control_shows_x check (seq > 0);',
    'alter table public.control_shows add constraint control_shows_u unique (slug);',
    'alter table public.control_shows add column x uuid default gen_random_uuid();',
    'alter table public.control_shows add column n bigint generated always as identity;',
    'alter table public.control_shows add column s serial;',
    'alter table public.control_shows set logged;',
    'create index control_shows_x_idx on public.control_shows (slug);',
  ]) assert.ok(slow(stmt).some((w) => /holding every Take behind it/.test(w)), stmt);
  // The fast forms pass: an instant column, a `not valid` constraint, a default of now().
  for (const stmt of [
    'alter table public.control_shows add column x text;',
    'alter table public.control_shows add column at timestamptz default now();',
    'alter table public.control_shows add constraint control_shows_x check (seq > 0) not valid;',
  ]) assert.deepEqual(slow(stmt), [], stmt);
});

test('what the first review found slips through stays refused', () => {
  const pre = (sql) => gate(`set lock_timeout = '50ms';\nset statement_timeout = '1s';\n${sql}`);
  // An upsert overwrites a client's row; it does not make the row the file's own.
  assert.ok(pre("insert into public.control_heads (show_id, seq) values (gen_random_uuid(), 1) on conflict (show_id) do update set seq = excluded.seq;").some((w) => /upsert into control_heads/.test(w)));
  // Codex: a live function called in FROM is a call, and an insert after the update, or one that
  // inserts nothing, does not make the rows the file's own.
  assert.ok(pre("select * from public.control_send_seq(gen_random_uuid(), '{}'::jsonb);").some((w) => /call of control_send_seq/.test(w)));
  assert.ok(pre("do $$ begin update public.control_heads set seq = seq; insert into public.control_heads (show_id, seq) values (gen_random_uuid(), 1); end $$;").some((w) => /update control_heads. changes rows clients use/.test(w)));
  assert.ok(pre("do $$ begin insert into public.control_heads (show_id, seq) select gen_random_uuid(), 1 where false; update public.control_heads set seq = seq; end $$;").some((w) => /update control_heads/.test(w)));
  // A call before the insert is a call on clients' rows; a column-list insert is no call at all.
  assert.ok(pre("do $$ declare v uuid := gen_random_uuid(); begin perform public.control_send_seq(v, '{}'::jsonb); insert into public.control_shows (id) values (v); end $$;").some((w) => /call of control_send_seq/.test(w)));
  assert.deepEqual(pre('insert into public.control_shows (id, title) select id, title from public.notes;'), []);
  // Only a plain insert ... values owns rows: not one whose values hide in a subquery, nor an
  // insert that may conflict with a client's row.
  assert.ok(pre("insert into public.control_shows (id) select * from (values ('a')) v where false;\nupdate public.control_shows set title = 'x';").some((w) => /update control_shows/.test(w)));
  assert.ok(pre("insert into public.control_shows (id) values ('a') on conflict do nothing;\nupdate public.control_shows set title = 'x';").some((w) => /update control_shows/.test(w)));
  // A merge in a do body writes rows clients use.
  assert.ok(pre("do $$ begin merge into public.control_shows s using (select 1) x on true when matched then update set name = 'x'; end $$;").some((w) => /merge into control_shows/.test(w)));
  // A setting with a trailing comment, or one the gate cannot read, is not ignored.
  assert.ok(gate(GOOD.replace("set statement_timeout = '30ms';", "set statement_timeout = '5min' -- long\n;")).some((w) => /sum to 300160 ms/.test(w)));
  assert.ok(gate(GOOD.replace("set statement_timeout = '30ms';", "select set_config('statement_timeout', '30ms', false), set_config('lock_timeout', '30ms', false);")).some((w) => /sum to no bound/.test(w)));
  // An unnamed constraint is validated under the lock as much as a named one.
  const slow = (stmt) => gate(`set lock_timeout = '50ms';\nset statement_timeout = '80ms';\n${stmt}\nset statement_timeout = '30ms';`);
  assert.ok(slow('alter table public.control_shows add check (seq > 0);').some((w) => /without .not valid./.test(w)));
  // `create or replace view` and `create table if not exists` name what exists.
  assert.ok(slow('create table if not exists public.control_shows (id uuid);\nalter table public.control_shows alter column name type text;').some((w) => /column type change/.test(w)));
  // A table no earlier migration created is new, `if not exists` or not: its index waits for nobody.
  assert.deepEqual(slow('create table if not exists public.control_brand_new (id uuid);\ncreate index control_brand_new_idx on public.control_brand_new (id);'), []);
  assert.ok(pre('create or replace view public.control_v as select 1;').some((w) => /its tail \(from line 4/.test(w)));
  // A live function's timeout set by `alter function` tightens the floor; a spaced value reads whole.
  assert.equal(liveFunctionLockFloor(["alter function public.control_send_seq(uuid, jsonb) set lock_timeout = '80ms';"]), 80);
  assert.equal(liveFunctionLockFloor(["create function public.control_g() returns void language sql set lock_timeout = '1 s' as $$ select $$;"]), 1000);
  // A file the gate refused and that was applied with --allow has no tail to retry a 57014 on.
  assert.equal(classifyMigration(GATED, 'refused', LIVE_HEADER + GOOD.replaceAll("'50ms'", "'2s'"), { lockFloorMs: 250 }).liveTail, null);
  assert.ok(classifyMigration(GATED, 'passed', LIVE_HEADER + GOOD, { lockFloorMs: 250 }).liveTail.length);
});

test('a statement form the gate does not know counts as ACCESS EXCLUSIVE', () => {
  assert.deepEqual(liveLocks('security label on table public.control_shows is null'), [{ table: 'control_shows', mode: 'access exclusive' }]);
  // So it starts a tail, and a tail without its own settings is refused.
  assert.ok(gate("set lock_timeout = '50ms';\nset statement_timeout = '1s';\ncreate or replace function public.control_f() returns void language sql as $$ select $$;\nsecurity label on table public.control_shows is null;")
    .some((w) => /starts the tail \(access exclusive on control_shows\)/.test(w)));
  // And the known forms take the modes PostgreSQL takes.
  assert.deepEqual(liveLocks('create trigger t before update on public.control_shows for each row execute function public.f()'), [{ table: 'control_shows', mode: 'share row exclusive' }]);
  assert.deepEqual(liveLocks('create index concurrently i on public.control_events (seq)'), [{ table: 'control_events', mode: 'share update exclusive' }]);
  assert.deepEqual(liveLocks('create table public.notes (show uuid references public.control_shows (id))'), [{ table: 'control_shows', mode: 'share row exclusive' }]);
  assert.deepEqual(liveLocks('create or replace function public.control_f() returns void language sql as $body$'), []);
  assert.deepEqual(liveLocks('alter table public.control_new add column x int', new Set(['control_new'])), []);
  assert.equal(liveLocks('drop function public.control_f() cascade')[0].mode, 'access exclusive');
});

test("a concurrent index build splits the tail where the CLI commits, in 0074's shape", () => {
  const sql = [
    "set lock_timeout = '50ms';", "set statement_timeout = '80ms';",
    'drop index if exists public.control_events_x_idx;',
    "set lock_timeout = '2s';", "set statement_timeout = '5min';",
    'create index concurrently control_events_x_idx on public.control_events (seq);',
    "set lock_timeout = '50ms';", "set statement_timeout = '1s';",
    "do $$ begin if to_regclass('public.control_events_x_idx') is null then raise exception 'missing'; end if; end $$;",
    "set statement_timeout = '30ms';",
  ].join('\n');
  assert.deepEqual(gate(sql), []);
});

test('every shipped migration from 0136 passes the live-path lock gate', async () => {
  for (const file of files.filter((f) => f >= GATED)) {
    const version = file.slice(0, 4);
    const sql = await readFile(new URL(file, dir), 'utf8');
    const refused = classifyMigration(version, file, sql).findings.filter((f) => f.reasons[0].id === 'live-path-locks');
    assert.deepEqual(refused.map((f) => `${file}:${f.line} ${f.reasons[0].why}`), []);
  }
});

// ── L3's retry: a lock held by another session ───────────────────────────────────────────────────

const HELD = 'Applying migration 0136_fixture.sql...\nERROR: canceling statement due to lock timeout (SQLSTATE 55P03)';

test('a push behind a held lock is tried three times, at least 10 s apart, then reported', async () => {
  const slept = [];
  const sleep = async (ms) => { slept.push(ms); };
  // The lock is released before the third try: it applies.
  const answers = [{ status: 1, output: HELD }, { status: 1, output: HELD }, { status: 0, output: 'Finished supabase db push.' }];
  const released = await pushWithLockRetries(async () => answers.shift(), { sleep });
  assert.deepEqual({ status: released.status, locked: released.locked, attempts: released.attempts }, { status: 0, locked: null, attempts: 3 });
  assert.ok(slept.length === 2 && slept.every((ms) => ms >= 10_000));
  // Held throughout: three tries, then the lock failure ends the run, never a fourth or a raise.
  let tries = 0;
  const held = await pushWithLockRetries(async () => { tries++; return { status: 1, output: HELD }; }, { sleep: async () => {} });
  assert.equal(tries, 3);
  assert.deepEqual(held.locked, { file: '0136_fixture.sql' });
  // Any other failure is not retried.
  tries = 0;
  await pushWithLockRetries(async () => { tries++; return { status: 1, output: 'ERROR: syntax error (SQLSTATE 42601)' }; }, { sleep: async () => {} });
  assert.equal(tries, 1);
});

test('a statement timeout on a tail statement of a gated file is a lock wait; anywhere else it is not', () => {
  const trigger = 'create or replace trigger control_stamp_x before update on public.control_shows\n  for each row execute function public.control_stamp_x()';
  const output = 'Applying migration 0136_fixture.sql...\n{"error":{"message":"ERROR: canceling statement due to statement timeout (SQLSTATE 57014)\\nAt statement: 6\\n' +
    trigger.replace(/\n/g, '\\n') + '"}}';
  const gated = new Map([['0136', [trigger]]]);
  assert.deepEqual(lockTimeoutFailure(output, gated), { file: '0136_fixture.sql' });
  // Not a gated file, not a tail statement, or an operator's cancel: not retried.
  assert.equal(lockTimeoutFailure(output), null);
  assert.equal(lockTimeoutFailure(output, new Map([['0136', ['create policy p on public.control_shows for select using (true)']]])), null);
  assert.equal(lockTimeoutFailure(output.replace('statement timeout', 'user request'), gated), null);
});

const LEDGER_INSERT = 'INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES($1, $2, $3)';
const ledgerError = (index, statement = LEDGER_INSERT) =>
  `ERROR: canceling statement due to statement timeout (SQLSTATE 57014)\nAt statement: ${index}\n${statement}`;

test('0164 retries only the pinned CLI ledger timeout at its accepted final tail index', () => {
  const file = '0164_paused_feed_deletion_markers.sql';
  const migration = classifyMigration('0164', file, readFileSync(new URL(file, dir), 'utf8'));
  const gated = new Map([['0164', { statements: migration.liveTail, ledgerIndex: migration.liveLedgerIndex }]]);
  const prefix = `Applying migration ${file}...\n`;
  const expected = { file, ledger: true };
  assert.equal(migration.liveLedgerIndex, 9);
  assert.deepEqual(lockTimeoutFailure(prefix + ledgerError(9), gated), expected);
  assert.deepEqual(lockTimeoutFailure(prefix + `\u001b[31m${ledgerError(9)}\u001b[39m`, gated), expected);
  assert.deepEqual(lockTimeoutFailure(prefix + JSON.stringify({ error: { message: ledgerError(9) } }), gated), expected);

  assert.equal(lockTimeoutFailure(prefix + ledgerError(9), new Map()), null);
  assert.equal(lockTimeoutFailure(prefix + ledgerError(9), new Map([['0164', migration.liveTail]])), null);
  assert.equal(lockTimeoutFailure(ledgerError(9), gated), null);
  assert.equal(lockTimeoutFailure(prefix + ledgerError(2), gated), null);
  assert.equal(lockTimeoutFailure(prefix + ledgerError(9, 'INSERT INTO public.other VALUES ($1)'), gated), null);
  assert.equal(lockTimeoutFailure(prefix + ledgerError(9, `${LEDGER_INSERT} RETURNING version`), gated), null);
  assert.equal(lockTimeoutFailure(prefix + ledgerError(9).replace('statement timeout', 'user request'), gated), null);
  assert.equal(lockTimeoutFailure(prefix + 'ERROR: syntax error (SQLSTATE 42601)\n' + ledgerError(9), gated), null);
});

test('a concurrent split retains earlier DDL retries and qualifies its ledger only with a final tail', () => {
  const sql = [
    '-- live-path change: replace a live events index',
    "set lock_timeout = '50ms';", "set statement_timeout = '80ms';",
    'drop index if exists public.control_events_x_idx;',
    "set lock_timeout = '2s';", "set statement_timeout = '5min';",
    'create index concurrently control_events_x_idx on public.control_events (seq);',
    "set lock_timeout = '50ms';", "set statement_timeout = '1s';",
    "do $$ begin if to_regclass('public.control_events_x_idx') is null then raise exception 'missing'; end if; end $$;",
    "set statement_timeout = '30ms';",
  ].join('\n');
  const file = '0136_split.sql';
  const prefix = `Applying migration ${file}...\n`;
  const before = classifyMigration('0136', file, sql, { lockFloorMs: 250 });
  const after = classifyMigration('0136', file, sql + [
    '', "set lock_timeout = '40ms';", "set statement_timeout = '55ms';",
    'create policy control_x_read on public.control_shows for select to authenticated using (true);',
    "set statement_timeout = '30ms';",
  ].join('\n'), { lockFloorMs: 250 });
  const gates = (result) => new Map([['0136', { statements: result.liveTail, ledgerIndex: result.liveLedgerIndex }]]);

  assert.deepEqual(before.findings, []);
  assert.deepEqual(after.findings, []);
  assert.equal(before.liveLedgerIndex, null);
  assert.equal(after.liveLedgerIndex, after.statements);
  assert.equal(lockTimeoutFailure(prefix + ledgerError(before.statements), gates(before)), null);
  assert.deepEqual(lockTimeoutFailure(prefix + ledgerError(2, before.liveTail[0].trim()), gates(before)), { file });
  assert.deepEqual(lockTimeoutFailure(prefix + ledgerError(after.statements), gates(after)), { file, ledger: true });

  const refused = classifyMigration('0136', file, sql.replace("'80ms'", "'500ms'"), { lockFloorMs: 250 });
  assert.equal(refused.blocked, true);
  assert.equal(refused.liveLedgerIndex, null);
});

test('a ledger timeout keeps the existing bounded waits and yields a held failure after exhaustion', async () => {
  const file = '0136_fixture.sql';
  const migration = classifyMigration('0136', file, LIVE_HEADER + GOOD, { lockFloorMs: 250 });
  const gated = new Map([['0136', { statements: migration.liveTail, ledgerIndex: migration.liveLedgerIndex }]]);
  const failure = { status: 1, output: `Applying migration ${file}...\n` + ledgerError(migration.statements) };
  const success = { status: 0, output: 'Finished supabase db push.' };
  const waited = [];
  const messages = [];
  const options = { gated, sleep: async (ms) => waited.push(ms), say: (message) => messages.push(message) };
  const results = [failure, success];
  assert.deepEqual(await pushWithLockRetries(async () => results.shift(), options), { status: 0, locked: null, attempts: 2 });
  assert.deepEqual(waited.splice(0), [10_000]);
  assert.match(messages.shift(), /ledger write.*timed out/);
  const held = await pushWithLockRetries(async () => failure, options);
  assert.deepEqual(held, { status: 1, locked: { file, ledger: true }, attempts: 3 });
  assert.deepEqual(waited, [10_000, 30_000]);
  const retry = timeoutRetryDetails('fixture-project', held.locked);
  assert.deepEqual(retry, {
    ref: 'fixture-project', why: 'lock', held: ['0136'],
  });
  const [title, message] = retryNotice(retry).slice('::notice title='.length).split('::');
  const state = stateOf({ conclusion: 'failure', annotations: [{ title, message }] });
  assert.deepEqual(decide({ state, landingBusy: false }), {
    run: true, reason: 'pending', standing: [],
    why: 'the last push left work to retry (fixture-project: lock 0136)',
  });
});

// ── The live-path kinds (L2, AC-2), from 0136 on ─────────────────────────────────────────────────

const SINCE = '; unused since 3c5a9e1';
/** Settings the lock gate passes for a file with no tail, so only the kind decides `blocked`. */
const KIND_HEAD = "set lock_timeout = '50ms';\nset statement_timeout = '1s';\n";
/** What the kind check says about a fixture at 0136, its earlier state replayed from 0001-0135. */
const kinds = (header, sql, version = GATED) =>
  classifyMigration(version, 'fixture', `${header}\n${KIND_HEAD}${sql}`).findings
    .filter((f) => f.reasons[0].id === 'live-path-kind')
    .map((f) => f.reasons[0].why.split('. supabase/AGENTS.md')[0]);
/** Each kind's header, so a fixture can be tried under all three. */
const as = { add: '-- live-path add: x', change: '-- live-path change: x', cleanup: `-- live-path cleanup: x${SINCE}` };

test('the kind header: add, change or cleanup, a cleanup naming its commit', () => {
  assert.deepEqual(livePathKind('-- 0136: x\n-- live-path add: a new function\nselect 1;'), { kind: 'add', what: 'a new function', since: null, line: 2 });
  assert.equal(livePathKind(`-- live-path cleanup: drops control_x${SINCE}\n`).since, '3c5a9e1');
  assert.equal(livePathKind('-- live-path cleanup: drops control_x\n').since, null);
  assert.deepEqual(livePathKind('-- live-path: x\n'), { kind: null, word: null, what: 'x', line: 1 });
  assert.equal(livePathKind('-- live-path chnage: x\n').kind, null);
  // A batch line (L3's backfill route) is not the kind line; the description still reads.
  assert.equal(livePathKind('-- live-path batch: control_fill\n-- live-path add: x\n').kind, 'add');
  assert.equal(livePathHeader('-- live-path change: a trigger\n'), 'a trigger');
});

test('from 0136 a live-path file without a valid kind is refused; 0135 and older are grandfathered', () => {
  const fn = 'create function public.control_brand_new() returns int language sql as $$ select 1 $$;';
  assert.ok(kinds('-- live-path: a new function', fn).some((w) => /declares no kind/.test(w)));
  assert.ok(kinds('-- live-path chnage: a new function', fn).some((w) => /`live-path chnage:` is not a kind/.test(w)));
  assert.deepEqual(kinds('-- live-path: a new function', fn, '0135'), []);
  // db:push refuses the same file: the finding blocks the plan.
  assert.equal(classifyMigration(GATED, 'x', `-- live-path: a new function\n${KIND_HEAD}${fn}`).blocked, true);
  assert.equal(classifyMigration(GATED, 'x', `${as.add}\n${KIND_HEAD}${fn}`).blocked, false);
});

test('add: a new function name and a cascading foreign key pass; a key with no action is a change', () => {
  assert.deepEqual(kinds(as.add, 'create function public.control_brand_new() returns int language sql as $$ select 1 $$;'), []);
  const table = (action) => `create table public.control_new_notes (id uuid primary key, show_id uuid not null references public.control_shows on delete ${action});`;
  assert.deepEqual(kinds(as.add, table('cascade')), []);
  assert.deepEqual(kinds(as.add, table('set null').replace(' not null', '')), []);
  assert.ok(kinds(as.add, table('no action')).some((w) => /foreign key to control_shows without .on delete cascade.* that is a \*change\*, not a \*add\*/.test(w)));
  assert.deepEqual(kinds(as.change, table('no action')), []);
  // A key to another column than the primary key is a change too.
  assert.ok(kinds(as.add, 'create table public.control_new_notes (slug text references public.control_shows (slug) on delete cascade);').some((w) => /other than its primary key/.test(w)));
  // A new Realtime topic is an add; a prefix that overlaps an existing topic is not (0070's shape).
  const topic = (prefix) => `drop policy if exists "x_topic_readable" on realtime.messages;\ncreate policy "x_topic_readable" on realtime.messages for select to authenticated using (realtime.topic() ~ '^${prefix}[0-9a-f]{32}$');`;
  assert.deepEqual(kinds(as.add, topic('pqr-')), []);
  assert.ok(kinds(as.add, topic('li')).some((w) => /existing Realtime topic \(li…\).*\*cleanup\*/.test(w)));
  // A topic the check cannot read admits what it cannot say.
  assert.ok(kinds(as.add, `create policy "y" on realtime.messages for select to authenticated using (realtime.topic() like 'pqr-%');`).some((w) => /\*cleanup\*/.test(w)));
  // An add-only file may claim a stronger kind; it only waits for more proof than it needs.
  assert.deepEqual(kinds(as.change, 'create function public.control_brand_new() returns int language sql as $$ select 1 $$;'), []);
});

test('change: a replaced, re-created or overloaded live function is refused as an add', () => {
  const replace = "create or replace function public.control_send_many(p_slug text, p_commands jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$;";
  assert.ok(kinds(as.add, replace).some((w) => /replaces the existing control_send_many\(text,jsonb\): that is a \*change\*/.test(w)));
  assert.deepEqual(kinds(as.change, replace), []);
  // 0134's shape: replaced, then its grants revoked and given back as they were.
  assert.deepEqual(kinds(as.change, `${replace}\nrevoke all on function public.control_send_many(text, jsonb) from public;\ngrant execute on function public.control_send_many(text, jsonb) to public;`), []);
  const recreate = 'drop function public.control_show_by_slug(text);\ncreate function public.control_show_by_slug(p_slug text) returns setof public.control_shows language sql as $$ select * from public.control_shows where false $$;';
  assert.ok(kinds(as.add, recreate).some((w) => /replaces the existing control_show_by_slug\(text\).*\*change\*/.test(w)));
  assert.deepEqual(kinds(as.change, recreate), []);
  const overload = 'create function public.control_output_seen(p_slug text, p_at timestamptz) returns void language sql as $$ select $$;';
  assert.ok(kinds(as.add, overload).some((w) => /control_output_seen\(text,timestamp with time zone\) beside the existing control_output_seen.*PGRST203.*\*change\*/.test(w)));
  // A new trigger or a new permissive policy on an existing live table is a change.
  assert.ok(kinds(as.add, 'create trigger control_x before update on public.control_shows for each row execute function public.set_updated_at();').some((w) => /a new trigger control_x on control_shows.*\*change\*/.test(w)));
  assert.ok(kinds(as.add, 'create policy control_x_read on public.control_shows for select to authenticated using (true);').some((w) => /a new policy control_x_read.*\*change\*/.test(w)));
  assert.ok(kinds(as.add, 'alter table public.control_shows add column x text not null;').some((w) => /not null. column without a default.*\*change\*/.test(w)));
  assert.deepEqual(kinds(as.add, 'alter table public.control_shows add column x text;'), []);
});

test('cleanup: a drop, a revoke or a changed Realtime policy needs the cleanup kind', () => {
  const drop = 'drop function public.control_output_seen(text);';
  const revoke = 'revoke execute on function public.control_send_many(text, jsonb) from anon;';
  for (const sql of [drop, revoke]) {
    for (const kind of ['add', 'change']) assert.ok(kinds(as[kind], sql).some((w) => /\*cleanup\*/.test(w)), `${kind}: ${sql}`);
    assert.deepEqual(kinds(as.cleanup, sql), [], sql);
  }
  // A changed policy on an existing topic is a cleanup whatever it says: Realtime keeps the answer.
  const livePolicy = `drop policy if exists "live_topic_readable" on realtime.messages;\ncreate policy "live_topic_readable" on realtime.messages for select to authenticated using (realtime.topic() ~ '^live-[0-9a-f]{32}$');`;
  assert.ok(kinds(as.change, livePolicy).some((w) => /a changed policy live_topic_readable on an existing Realtime topic \(live-…\).*that is a \*cleanup\*, not a \*change\*/.test(w)));
  assert.deepEqual(kinds(as.cleanup, livePolicy), []);
  // 0066's ALTER POLICY narrowed a read renderers used: a changed policy is a cleanup.
  assert.ok(kinds(as.change, 'alter policy "control_events_read" on public.control_events to authenticated using (true);').some((w) => /changes the policy control_events_read.*\*cleanup\*/.test(w)));
  // A cleanup names the commit since which nothing calls what it removes.
  assert.ok(kinds('-- live-path cleanup: drops control_output_seen', drop).some((w) => /unused since <commit>/.test(w)));
  // A change and a cleanup need different proofs, so they cannot share a file.
  const both = `create or replace function public.control_send_many(p_slug text, p_commands jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$;\n${drop}`;
  assert.ok(kinds(as.cleanup, both).some((w) => /\*change\*, not a \*cleanup\*.*separate files/.test(w)));
  assert.ok(kinds(as.change, both).some((w) => /\*cleanup\*, not a \*change\*/.test(w)));
});

test('a rename of a live-path object is refused in every kind', () => {
  for (const sql of [
    'alter table public.control_shows rename column title to name;',
    'alter function public.control_output_seen(text) rename to control_output_seen_v1;',
    'alter policy "control_events_read" on public.control_events rename to control_events_select;',
  ]) {
    for (const kind of ['add', 'change', 'cleanup']) assert.ok(kinds(as[kind], sql).some((w) => /refused in every kind/.test(w)), `${kind}: ${sql}`);
  }
});

test('the kinds read the shipped history the way the research does', async () => {
  const needed = async (prefix) => {
    const file = files.find((f) => f.startsWith(prefix));
    const statements = splitStatements(await readFile(new URL(file, dir), 'utf8')).map((s) => ({ ...s, ...normalize(s.raw) }));
    const needs = liveKindNeeds(statements, checkoutStateBefore(prefix));
    return ['cleanup', 'change', 'add'].find((k) => needs.some((n) => n.kind === k));
  };
  // 0066 narrowed the log read renderers used (§5.3); 0070 opened a new topic; 0069 and 0075 add
  // tables keyed to control_shows by a cascading key; 0130 and 0134 replace live functions and give
  // their grants back as they were.
  assert.equal(await needed('0066'), 'cleanup');
  for (const v of ['0069', '0070', '0072', '0075']) assert.equal(await needed(v), 'add', v);
  for (const v of ['0056', '0071', '0130', '0132', '0133', '0134']) assert.equal(await needed(v), 'change', v);
  // Every policy on realtime.messages names its topic in a form the overlap rule reads.
  const realtime = [...checkoutStateBefore(GATED).policies].filter(([key]) => key.startsWith('realtime.messages|'));
  assert.ok(realtime.length >= 8, `${realtime.length} realtime.messages policies replayed`);
  for (const [key, p] of realtime) assert.ok(p.topics?.length, key);
});

test('no shipped cleanup removes what shipped code still names', () => {
  const cleanups = files.filter((f) => f >= GATED).map((file) => ({ file, ...classifyMigration(file.slice(0, 4), file, texts.get(file)) })).filter(isCleanup);
  if (!cleanups.length) return;
  const repo = repository();
  const landed = new Set(repo.migrationsOnMain());
  for (const { version, file } of cleanups) {
    assert.deepEqual(cleanupBuildProblems(version, texts.get(file), { repo, landed: landed.has(file) }).map((p) => `${p.check}: ${p.why}`), [], file);
  }
});

test('what the first review of the kinds found slips through stays refused', () => {
  // A quoted policy name with a space is still a policy.
  assert.ok(kinds(as.add, 'drop policy "Shows readable" on public.control_shows;\ncreate policy "Shows readable" on public.control_shows for select using (false);').some((w) => /\*change\*|\*cleanup\*/.test(w)));
  assert.ok(kinds(as.add, `create policy "live topic readable" on realtime.messages for select to authenticated using (realtime.topic() ~ '^live-[0-9a-f]{32}$');`).some((w) => /existing Realtime topic.*\*cleanup\*/.test(w)));
  // An index made unique under its old name fails an old client's duplicate write.
  assert.ok(kinds(as.add, 'create index control_shows_x_idx on public.control_shows (owner_id);').length === 0);
  assert.ok(liveKindNeeds(
    ['drop index public.control_shows_x_idx', 'create unique index control_shows_x_idx on public.control_shows (owner_id)'].map((code, i) => ({ code, raw: code, line: i + 1 })),
    (() => { const s = checkoutStateBefore(GATED); s.indexes.set('control_shows_x_idx', { table: 'control_shows', unique: false }); return s; })(),
  ).some((n) => n.kind === 'change' && /unique/.test(n.why)));
  // A privilege on a sequence or a type is not lost from sight.
  assert.ok(kinds(as.add, 'revoke usage, select on sequence public.control_events_id_seq from authenticated;').some((w) => /\*cleanup\*/.test(w)));
  assert.ok(kinds(as.add, 'grant usage on type public.control_kind to anon;').some((w) => /\*change\*/.test(w)));
  // Moving a live function to another schema renames it for every caller.
  assert.ok(kinds(as.change, 'alter function public.control_output_seen(text) set schema private;').some((w) => /refused in every kind/.test(w)));
  // One type in two spellings is one function; a default with an array is one argument.
  assert.equal(functionSignature("p_ids int4[], p_at timestamptz, p_keys text[] default array['a','b'], p_n numeric(10,2), out p_x int"), 'integer[],timestamp with time zone,text[],numeric');
  assert.equal(functionSignature('_text, varchar(20), integer array'), 'text[],character varying,integer[]');
  // A new table in the publication is an add; an existing one is a change.
  assert.deepEqual(kinds(as.add, 'create table public.control_brand_new (id uuid primary key);\nalter publication supabase_realtime add table public.control_brand_new;'), []);
  assert.ok(kinds(as.add, 'alter publication supabase_realtime add table public.control_heads;').some((w) => /\*change\*/.test(w)));
  // A refusal points at the header line, and the build's own advice names the kinds.
  assert.equal(classifyMigration(GATED, 'x', `-- 0136: x\n-- notes\n-- live-path chnage: x\n${KIND_HEAD}create function public.control_brand_new() returns int language sql as $$ select 1 $$;`)
    .findings.find((f) => f.reasons[0].id === 'live-path-kind').line, 3);
  assert.match(livePathProblem(classifyMigration(GATED, 'x', `${KIND_HEAD}create function public.control_brand_new() returns int language sql as $$ select 1 $$;`)), /live-path add\|change\|cleanup:/);
});

test('what Codex found on the kinds stays refused', () => {
  // `set null` on a `not null` column makes an old client's delete of the show fail.
  assert.ok(kinds(as.add, 'create table public.control_new_notes (id uuid primary key, show_id uuid not null references public.control_shows on delete set null);').some((w) => /`on delete set null` on a `not null` column.*\*change\*/.test(w)));
  assert.ok(kinds(as.add, 'create table public.control_new_notes (id uuid primary key, show_id uuid not null, constraint fk foreign key (show_id) references public.control_shows on delete set null);').some((w) => /`not null` column/.test(w)));
  assert.deepEqual(kinds(as.add, 'create table public.control_new_notes (id uuid primary key, show_id uuid, constraint fk foreign key (show_id) references public.control_shows on delete set null);'), []);
  assert.deepEqual(kinds(as.add, 'create table public.control_new_notes (id uuid primary key, show_id uuid not null references public.control_shows on delete cascade);'), []);
  // A policy that changes only its topic pattern is a changed policy on an existing topic.
  const topic = (prefix) => `drop policy if exists "live_topic_readable" on realtime.messages;\ncreate policy "live_topic_readable" on realtime.messages for select to authenticated using (realtime.topic() ~ '^${prefix}[0-9a-f]{32}$');`;
  assert.ok(kinds(as.add, topic('other-')).some((w) => /changed policy live_topic_readable.*\*cleanup\*/.test(w)));
});

test('a constraint dropped and added again under its name is one change', () => {
  const replace = 'alter table public.control_shows drop constraint if exists control_shows_x_check;\nalter table public.control_shows add constraint control_shows_x_check check (true) not valid;';
  assert.deepEqual(kinds(as.change, replace), []);
  assert.ok(kinds(as.change, 'alter table public.control_shows drop constraint control_shows_x_check;').some((w) => /\*cleanup\*/.test(w)));
});

test('a topic policy whose predicate may admit more than its prefix is never a new topic', () => {
  const policy = (using) => `create policy "pqr_topic_readable" on realtime.messages for select to authenticated using (${using});`;
  assert.deepEqual(kinds(as.add, policy("realtime.topic() ~ '^pqr-[0-9a-f]{32}$'")), []);
  for (const using of [
    "realtime.topic() ~ '^pqr-[0-9a-f]{32}$' or true",
    "not (realtime.topic() ~ '^pqr-[0-9a-f]{32}$')",
    "case when true then true else realtime.topic() ~ '^pqr-' end",
  ]) assert.ok(kinds(as.add, policy(using)).some((w) => /\*cleanup\*/.test(w)), using);
  // USING and WITH CHECK govern different commands: each one present must be bounded by the topic.
  const all = (check) => `create policy "pqr_topic_all" on realtime.messages for all to authenticated using (realtime.topic() ~ '^pqr-[0-9a-f]{32}$') with check (${check});`;
  assert.ok(kinds(as.add, all('true')).some((w) => /\*cleanup\*/.test(w)));
  assert.deepEqual(kinds(as.add, all("realtime.topic() ~ '^pqr-[0-9a-f]{32}$'")), []);
  assert.ok(kinds(as.add, `create policy "pqr_topic_write" on realtime.messages for insert to authenticated with check (true);`).some((w) => /\*cleanup\*/.test(w)));
});

test('a unique index rebuilt on other columns under its name is a change', () => {
  const before = checkoutStateBefore(GATED);
  before.indexes.set('control_shows_u_idx', { table: 'control_shows', unique: true, def: 'public.control_shows (id)' });
  const run = (sql) => liveKindNeeds(sql.map((code, i) => ({ code, raw: code, line: i + 1 })), before);
  assert.ok(run(['drop index public.control_shows_u_idx', 'create unique index control_shows_u_idx on public.control_shows (owner_id)'])
    .some((n) => n.kind === 'change' && /rebuilds the unique index/.test(n.why)));
  assert.deepEqual(run(['drop index public.control_shows_u_idx', 'create unique index control_shows_u_idx on public.control_shows (id)']), []);
});

test('a row written into an existing live table is a change', () => {
  const insert = "insert into public.control_shows (slug) values ('probe');";
  assert.ok(kinds(as.add, insert).some((w) => /writes rows of control_shows.*\*change\*/.test(w)));
  assert.deepEqual(kinds(as.change, insert), []);
});

test('every shipped live-path migration from 0136 declares a kind that fits it', async () => {
  for (const file of files.filter((f) => f >= GATED)) {
    const sql = await readFile(new URL(file, dir), 'utf8');
    const refused = classifyMigration(file.slice(0, 4), file, sql).findings.filter((f) => f.reasons[0].id === 'live-path-kind');
    assert.deepEqual(refused.map((f) => `${file}:${f.line} ${f.reasons[0].why}`), []);
  }
});

test('AC-1: a migration replacing panel_press without a header fails the build, and with one is a change', () => {
  // panel_press has no control_ prefix: it is surface because the Companion module calls it
  // (scripts/live-surface.mjs derives it from companion-module/src/relay.ts).
  assert.ok(LIVE_PATH_FUNCTIONS.includes('panel_press'));
  const body = "create or replace function public.panel_press(p_key text, p_press jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$;";
  const bare = classifyMigration(GATED, 'x', `${KIND_HEAD}${body}`);
  assert.ok(bare.livePath.is);
  assert.match(livePathProblem(bare), /changes the live-path contract \(panel_press at line 3\)/);
  // A file before the client half was derived answers for the server half only: 0073 defined
  // panel_press without a header and stays as it is.
  assert.equal(livePathProblem(classifyMigration('0100', 'x', `${KIND_HEAD}${body}`)), null);
  // A client table counts where the statement acts on it, not where a policy merely reads it.
  assert.ok(isLive('alter table public.team_productions add column note text'));
  assert.equal(isLive('create policy "p" on public.t for select using (exists (select 1 from public.teams))'), false);
});

test('the client half counts every object in a list, either order of IF EXISTS and ONLY, and not a join in a policy', () => {
  // panel_press and documents are client names (the Companion module and the production page).
  assert.deepEqual(livePathNames(normalize('drop function if exists public.zzz(), public.panel_press(text, jsonb)').code), ['panel_press']);
  assert.deepEqual(livePathNames(normalize('drop table if exists public.zzz, public.documents').code), ['documents']);
  assert.ok(isLive('alter table if exists only public.documents add column z text'));
  assert.ok(isLive('revoke execute on function public.zzz(), public.panel_press(text, jsonb) from anon'));
  assert.ok(isLive('create policy "p" on public.documents for select using (true)'));
  assert.ok(isLive('create index documents_z on public.documents (id)'));
  assert.equal(isLive('create policy p on public.foo for select using (exists (select 1 from public.team_members join public.teams on teams.id = team_members.team_id))'), false);
  // A table only a client function's body reaches is surface too: panel_press updates panel_keys.
  assert.ok(isLive('alter table public.panel_keys add column z text'));
});

test('a throwaway row in a client table does not let a file call a live function on real rows', () => {
  const pre = (sql) => gate(`set lock_timeout = '50ms';\nset statement_timeout = '1s';\n${sql}`);
  assert.ok(pre("do $$ begin insert into public.teams (id, name) values (gen_random_uuid(), 'x'); perform public.control_send_many('real-show', '[]'::jsonb); end $$;")
    .some((w) => /call of control_send_many works on rows clients use/.test(w)));
});

test('a server-half function later in a drop list counts too', () => {
  assert.deepEqual(livePathNames(normalize('drop function if exists public.zzz(), public.set_updated_at()').code), ['set_updated_at']);
});

test('a helper a live RPC calls, and a table a live /api route uses, are surface', () => {
  // panel_press calls panel_room_live (0081); the data route reads production_source_snapshots.
  assert.ok(isLive('create or replace function public.panel_room_live(p_room uuid) returns boolean language sql as $$ select true $$'));
  assert.ok(isLive('alter table public.production_source_snapshots add column z text'));
});

test('a hand-run push uses the CLI build CI pins, and every pin names the same build', () => {
  // supabase/setup-cli `version:` lines in workflows and composite actions, and the OAuth spike's pin.
  const pins = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.ya?ml$/.test(e.name)) {
        const text = readFileSync(p, 'utf8');
        const uses = [...text.matchAll(/supabase\/setup-cli@/g)].length;
        const versions = [...text.matchAll(/supabase\/setup-cli@\S+\s+with:\s+version:[ \t]*['"]?([^'"\s]+)/g)].map((m) => m[1]);
        for (const v of versions) pins.push([p, v]);
        for (let i = versions.length; i < uses; i++) pins.push([p, 'unpinned']);
      }
    }
  };
  const root = new URL('../', import.meta.url);
  walk(fileURLToPath(new URL('.github', root)));
  const spikePin = readFileSync(new URL('scripts/connector-oauth-spike.mjs', root), 'utf8').match(/PINNED_CLI = ['"]([^'"]+)['"]/);
  assert.ok(spikePin, 'scripts/connector-oauth-spike.mjs no longer declares PINNED_CLI');
  pins.push(['scripts/connector-oauth-spike.mjs', spikePin[1]]);
  assert.ok(pins.length >= 5, `found only ${pins.length} pins`);
  for (const [file, version] of pins) assert.equal(version, SUPABASE_CLI, `${file} pins the Supabase CLI at ${version}`);
  assert.ok(isPinnedCli(`${SUPABASE_CLI}\n`));
  assert.ok(!isPinnedCli('2.112.0'));
  assert.ok(!isPinnedCli(`${SUPABASE_CLI}1`));
  assert.ok(!isPinnedCli(''));
  assert.ok(isPinnedCli(`${SUPABASE_CLI}\r\n`));
  assert.ok(!isPinnedCli(null));
  // What a hand run starts: the global CLI only at the pin, else the pinned build through npx.
  const npx = ['npx', ['--yes', `supabase@${SUPABASE_CLI}`]];
  assert.deepEqual(pickCli({ status: 0, stdout: `${SUPABASE_CLI}\n` }), ['supabase', []]);
  assert.deepEqual(pickCli({ status: 0, stdout: '2.112.0\n' }), npx);
  assert.deepEqual(pickCli({ status: 0, stdout: '2.113.0\n' }), npx);
  assert.deepEqual(pickCli({ error: new Error('ENOENT'), status: null, stdout: null }), npx);
  assert.deepEqual(pickCli({ status: 1, stdout: `${SUPABASE_CLI}\n` }), npx);
});

// ── A table that joins the live surface later (#3283) ───────────────────────────────────────────

test('a table an ordinary file created joins the live surface with a later declaring file', () => {
  const replaced = setLiveSurface({ functions: [], tables: ['late_names'], columns: {}, topics: [] });
  try {
    const timeouts = "set lock_timeout = '50ms';\nset statement_timeout = '55ms';\n";
    const created = `${timeouts}create table if not exists public.late_names (id uuid primary key);\ngrant select on table public.late_names to authenticated;\n`;
    const declared = `-- live-path add: a live page reads late_names\n${timeouts}grant select on table public.late_names to authenticated;\n`;
    const touched = `${timeouts}grant select on table public.late_names to authenticated;\n`;
    const joins = liveJoins([{ version: '0901', text: created }, { version: '0903', text: declared }]);
    assert.deepEqual([...joins], [['late_names', '0903']]);
    const classify = (version, text, j = joins) => classifyMigration(version, 'fixture', text, { joins: j, earlierTables: new Set(['late_names']) });
    // The creating file stays off the live path; the declaring file is a live-path add.
    assert.equal(classify('0901', created).livePath.is, false);
    assert.equal(livePathProblem(classify('0901', created)), null);
    assert.equal(classify('0903', declared).livePath.is, true);
    assert.equal(livePathProblem(classify('0903', declared)), null);
    // A file that only touches the table still owes the declaration, before the join or after it.
    assert.match(livePathProblem(classify('0902', touched)) ?? '', /late_names/);
    assert.match(livePathProblem(classify('0904', touched)) ?? '', /late_names/);
    // With no declaring file, the creating file owes it.
    assert.match(livePathProblem(classify('0901', created, new Map())) ?? '', /late_names/);
  } finally {
    setLiveSurface(replaced);
  }
});

test('a client function an ordinary file created joins the live surface with a later declaring file (#2300)', () => {
  const replaced = setLiveSurface({ functions: ['late_write'], tables: [], columns: {}, topics: [] });
  try {
    const timeouts = "set lock_timeout = '50ms';\nset statement_timeout = '55ms';\n";
    const created = `${timeouts}create or replace function public.late_write(p text) returns text language sql as $$ select p $$;\ngrant execute on function public.late_write(text) to anon;\n`;
    const declared = `-- live-path add: a live page calls late_write\n${timeouts}grant execute on function public.late_write(text) to anon;\n`;
    const replacing = `${timeouts}create or replace function public.late_write(p text) returns text language sql as $$ select upper(p) $$;\n`;
    const joins = liveJoins([{ version: '0901', text: created }, { version: '0903', text: declared }]);
    assert.deepEqual([...joins], [['late_write', '0903']]);
    const classify = (version, text, j = joins) => classifyMigration(version, 'fixture', text, { joins: j });
    // The creating file stays off the live path; the declaring file is a live-path add.
    assert.equal(classify('0901', created).livePath.is, false);
    assert.equal(classify('0903', declared).livePath.kind, 'add');
    assert.equal(livePathProblem(classify('0903', declared)), null);
    // A later file replacing it is live-path and owes its header, before the join or after it.
    assert.match(livePathProblem(classify('0904', replacing)) ?? '', /late_write/);
    // With no declaring file, the creating file owes it.
    assert.match(livePathProblem(classify('0901', created, new Map())) ?? '', /late_write/);
  } finally {
    setLiveSurface(replaced);
  }
});

// 2027-01-01: `supabase link` could not read the pooler's address, said "Finished" all the same, and
// the push stopped with "IPv6 is not supported". The run has to say why, and its log is public.
test('the pooler lookup says what kind of answer came, and never the answer itself', async () => {
  const primary = { database_type: 'PRIMARY', connection_string: 'postgres://user.secretref@host:6543/postgres' };
  const answer = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });
  const cases = [
    [answer(200, [{ database_type: 'READ_REPLICA' }, primary]), 'readable'],
    [answer(200, [{ database_type: 'READ_REPLICA', connection_string: 'secretref' }]), 'NOT usable, the answer names no primary database'],
    [answer(200, { message: 'secretref' }), 'NOT usable, the answer names no primary database'],
    [answer(403, { message: 'secretref lacks a permission' }), 'NOT readable, HTTP 403'],
    [answer(500, null), 'NOT readable, HTTP 500'],
    [async () => { throw new TypeError('secretref'); }, 'NOT readable, the request failed'],
    [async () => { throw Object.assign(new Error('secretref'), { name: 'AbortError' }); }, 'NOT readable, no answer in time'],
  ];
  for (const [ask, said] of cases) assert.equal(await poolerLookup('ref', 'token', ask), said);
});
