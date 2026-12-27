# supabase - migrations, policies and the remote ledger

`supabase/README.md` covers what the folder is and how a self-hoster stands an instance up; this
file holds the rules that are only learnable by getting them wrong against a real database.

## Grants are the migration's job, not the host's

**A migration must grant table privileges explicitly.** Until `0051_client_table_grants.sql`
(2026-08-25) not one migration granted anything to `anon` or `authenticated`, and only fourteen
named `service_role` - yet production worked, because hosted Supabase's bootstrap runs
`alter default privileges in schema public grant all on tables to anon, authenticated,
service_role`. A local `supabase start` has no such bootstrap, so every signed-in read came back
`42501 permission denied for table documents` and the app showed "Sync error": 17 of 32 configured
specs failed that way. Self-hostability is a stated pillar, so a schema that only works on the
vendor's default privileges is a product defect, not a test-environment quirk.

Verify with `information_schema.role_table_grants` on a LOCAL stack, never on production - the
hosted project's answer is the one that hides the omission.

**Only a CLI before 2.116.0 still gives you that local stack.** From 2.116.0 the CLI's Postgres 15
stack has the hosted default privileges too, on Docker and on the experimental native runtime
alike, so a migration that grants nothing passes locally there. `configured-suite.yml` fails on
such a stack rather than going quietly blind. Before raising that workflow's CLI pin past 2.115,
revoke those default privileges before the migrations apply: start with the migrations and
`seed.sql` held back, run `alter default privileges for role postgres in schema public revoke all
on tables from anon, authenticated, service_role`, put the files back, then run
`supabase migration up` and apply `seed.sql`. `supabase db reset` brings the default privileges
back.

**The revoke is the migration's job too.** A migration that grants only what it wants still leaves
whatever the host handed out, and the two statements do not cancel: `0052` had to take back DELETE,
INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE and UPDATE from `anon` and `authenticated` on eighteen
tables, including `anon` on `documents` and `agent_keys`. Say `revoke all … from public, anon,
authenticated` before the narrow grants - the idiom every table from `0010` on already uses - and a
self-check that asserts ABSENCE, not only presence, is what makes the claim checkable.

## A push needs the management token, not a database password

`supabase db push --linked` initialises a temporary login role over the Management API, so
`SUPABASE_ACCESS_TOKEN` alone is enough and there is no database password to find. The token is
ACCOUNT-WIDE - it enumerates every organisation and project, and the same API deletes them - which
is why it lives in `.env` on a maintainer's machine and is deliberately not a CI secret in a public
repo (`scripts/migration-drift.mjs` says the same about reading the ledger).

**There are TWO hosted projects, and both get every migration.** Production is whatever
`VITE_SUPABASE_URL` names; `noacg-staging` is the separate free project the `hosted-latency`
workflow runs against, declared in `scripts/supabase-projects.mjs` because nothing in the app
derives it. The drift check reports both and `.github/workflows/post-land.yml` pushes both after a
landing, production first. By hand, staging needs the ref: `npm run db:push -- --ref <ref>`. Before that was
a mechanism, staging drifted silently - 0053/0054 sat unapplied there for a day and the suite went
red on `PGRST205 Could not find the table 'public.teams'`, which reads like a latency regression
rather than like a database nobody pushed to.

## An extension must exist before the migration that calls it, and be called qualified

Same shape as the grants rule, found the same way, one day apart. `0003_show_chat.sql` used
`gen_random_bytes` in a column default and pgcrypto was not created until `0004` - so the
migrations could not be applied to a fresh HOSTED project at all:
`ERROR: function gen_random_bytes(integer) does not exist (SQLSTATE 42883)`. `0004`'s own comment
said it created the extension "so this migration also applies on a fresh project", which was right
about the need and wrong about the file, and its claim that Supabase ships pgcrypto preinstalled is
false - available, not installed.

**A later migration cannot fix this.** On an empty database `0003` runs before anything added
afterwards, so the repair has to live in the file that needs the extension FIRST. That is the whole
reason the rule is worth stating: the instinctive fix does not work.

**Creating it is only half.** Supabase installs extensions into the `extensions` schema and the
CLI's ephemeral migration role does not carry that schema on its `search_path`, so an unqualified
call fails even once the extension exists. Write `extensions.gen_random_bytes(...)`, as
`0029`/`0035`/`0047` already did and `0003`/`0004`/`0008` now do.

`scripts/extension-order.test.mjs` holds both halves in the build gate. Nothing else can:
**a green nightly says the migrations apply to the CLI's LOCAL image, which ships pgcrypto already
reachable - it says nothing about a fresh hosted project**, and production has had the extension
for months so a push there never re-runs the early files. The only real evidence is a from-scratch
apply against a hosted database: `supabase db reset --linked --yes` against the STAGING project
(`garafohbzmsybtysxphb`, free org) does exactly that, and is how this fix was proven.

If you do that, clear any `search_path` accommodation first. `db reset` wipes schemas but NOT
database-level settings, so an `alter database ... set search_path` from an earlier debugging
session survives the reset and quietly does the work the fix is supposed to be doing.

## A policy expression runs with the QUERYING role's privileges

The caller must hold EXECUTE on every function a policy names, **even a `SECURITY DEFINER` one**.
Revoking a predicate does not quietly make the policy fall back to denying - the whole statement
fails with `42501 permission denied for function`. `is_suspended` is called by nine restrictive
policies on every write, so revoking it would have denied documents, assets, community publishes,
control shows and uploads to every signed-in user.

The instinctive fix for "this function is exposed" is `revoke execute`. For anything a policy
references, that is an outage. Change the function's SHAPE instead - dropping the `uuid` argument
removed the probe while keeping the grant the policies need.

## A migration must never change the session role

`supabase db push` connects as an unprivileged `cli_login_postgres` and elevates with
`SET SESSION ROLE postgres`. A `RESET ROLE` inside a migration drops the session back down, and
the CLI then cannot write `supabase_migrations.schema_migrations` - the whole migration rolls back
on `permission denied for schema supabase_migrations`, an error that looks entirely unrelated to
what you changed.

## A self-check proves SHAPE, never behaviour - so CALL the thing

Migration 0035 shipped `audience_open_round` broken and every gate said yes. Its body closed the
previous round with an unqualified `where ... closed_at is null`, while the function's own
`RETURNS TABLE` declares an OUT parameter named `closed_at` - so every call failed at runtime with
`42702 column reference "closed_at" is ambiguous`.

Nothing caught it because **a plpgsql body is not resolved at CREATE time.** The function
compiles, `to_regprocedure` finds it, `pg_get_function_result` reports the right columns, the
grants are right; 0035's self-check asserted all of that and passed. Only calling it fails.

- In a self-check, CALL it: insert a throwaway row against a real owner, run the function, assert
  the effect, delete the row (that is what 0036 does). Shape checks are still worth having - they
  are just not evidence that it works.
- In any `RETURNS TABLE` plpgsql function, **table-qualify every column reference in the body**.
  `RETURNS TABLE (...)` silently creates a variable per column; six of that function's seven OUT
  names were also columns of the table it writes.
- **Never edit an applied migration to fix it.** 0035 stayed exactly as applied; 0036 is the fix.

## Apply migrations with `npm run db:push`, never the MCP tool

**You should not have to run this at all.** A branch landing through `npm run queue:merge` applies
whatever production is missing as soon as it is on `origin/main` (`.github/workflows/post-land.yml`). Reach
for the command by hand only when a push refused, or when a migration arrived some other way.

Applying to the hosted project needs no permission and no waiting: `npm run db:push` classifies
every pending statement, applies what can only add, and REFUSES what can remove - a DROP, TRUNCATE,
DELETE FROM, column-type change, RENAME, `disable row level security`, `owner to`, `alter database`,
or a REVOKE on an object the same migration did not create - and a migration from 0068 on that does
not set its own timeouts (next section). A live-path migration waits for a quiet window instead
(the section after that). It fails CLOSED on a shape it does not
recognise, so a new kind of statement stops at `scripts/db-push.test.mjs` in the build rather than
mid-push. A refusal is answered by naming the version - `npm run db:push -- --allow 0052` - and the
run prints the before/after grant, column, policy and ledger diff, which is the evidence that the
migration did what its header claims. It drives `supabase db push` underneath, so everything below
still holds.

**With no argument it applies to production**, so an argument it does not know stops it before it
reads or writes anything; `--help` prints the forms. To look without writing, use `--dry-run`, and
`--ref` for any project that is not production.

The remote ledger keys each migration by the four-digit `version` parsed from the filename
(`0017_admin_roles.sql` -> version `0017`, name `admin_roles`), and `db push` decides what is
pending by diffing that column against this folder.

The Supabase MCP `apply_migration` tool mints its OWN timestamp version (`20260730062721`) and
stuffs the whole filename into `name`. The schema change lands correctly, and then **the damage is
silent and deferred**: everything works until the next `db push`, which sees those files as
pending and re-runs them against the live database. `create policy` and `create trigger` have no
`if not exists`, so it fails partway through. `list_migrations` looks fine in between, because it
prints whatever is in the table.

Confirm with `supabase migration list --linked` - every row should read `local == remote`. A row
with an empty `remote`, or a bare timestamp with an empty `local`, is drift. Repair by UPDATEing
`version`/`name` in place to match the filenames, in one transaction with a post-check that fails
unless every version is four digits. Never re-run the migration to "fix" the ledger.

## Every migration sets its own timeouts

From `0068` on, a migration starts with:

```sql
set lock_timeout = '2s';
set statement_timeout = '30s';
```

**Why.** Almost every schema change needs a strong lock for an instant, and it queues behind any
open reader; every Take on air then queues behind it for as long as it waits. With a short
`lock_timeout` the migration gives up instead, and nothing in the file applies.

**Why in the file.** Nothing outside reaches the CLI's session: `supabase db push --linked` ignores
`PGOPTIONS` and service files, runs `RESET ALL` before each file, and its login role waits for a
lock indefinitely. Each file runs in one transaction, so a `set` at its top covers exactly that
file, on every route that runs it (`FIRST_TIMED_MIGRATION` in `scripts/db-push.mjs` has the rest).

**An index on a live table is built concurrently, and that file is not one transaction.** "A
concurrent statement runs on its own" below says how to write it.

**Enforced twice.** `scripts/db-push.test.mjs` fails the build for a migration without both
settings before its first statement, with a `lock_timeout` of zero or above the cap, or with an
unbounded `statement_timeout`; `db:push`
refuses the same file after the landing, overridable with `--allow NNNN` like any refusal.

**The override for a long migration** is a longer `statement_timeout`, set in the file where the
reviewer sees it, for a real backfill. Keep the short `lock_timeout`; a longer one is a lock queue
again.

**A lock-timeout failure is not a broken migration.** `db:push` recognises SQLSTATE `55P03` (and,
in a tail of a gated live-path file, a `57014` statement timeout, which there can only be a lock
wait), waits and retries twice, and if the table is still held it says `LOCK TIMEOUT`: nothing in that file
applied, the files before it did (each with its ledger row), and the next landing, or a re-run of
the post-land job, pushes it again. Post-land still goes red, because the app that landed may need
the migration.

## A large file leaves the ledger insert room

The CLI's ledger insert carries the whole file's text over the network and runs under the file's
last `statement_timeout`, whose clock runs while the bytes arrive. A small insert arrives in one
send; a larger one waits for at least one network round trip. So a file above
`LEDGER_SHORT_MAX_BYTES` ends at `LEDGER_ROOM_MS` or longer (both in `scripts/db-push.mjs`; the
build and `db:push` refuse it otherwise). A file that locks a live-path table must end short, so
keep it small: put the lock in its own file and the function bodies and self-checks in the next
one, as `0164` and `0165` do. A retry does not help: it meets the same round trip.

**Start a local stack with `npm run db:start`, not `supabase start`.** Five older files are too large
for their short ending, and applied files are never edited, so on Docker Desktop for Windows a plain
start stops at `0139` with SQLSTATE `57014`. `scripts/local-stack.mjs` starts from a copy of this
folder that adds the room; CI's stacks use the same copy, and so does the first push to a brand new
hosted project (`npm run db:new`). A project in use and `db:push` never see it.

## A live-path file holds a Take for a fifth of a second at most

From `FIRST_LIVE_SAFE_MIGRATION` on, a live-path file is held to L3 of
`docs/work-specs/live-safe-migrations/spec.md` by `liveLockProblems` in `scripts/db-push.mjs`,
which holds the figures. Older files are grandfathered. The live functions give up on their own
locks quickly (0071), so a migration that made a Take wait as long would fail it.

**The tail** is everything from the first statement that locks an existing live-path table at
SHARE or stronger (a trigger, a policy, most `alter table`s, a plain index, a form the gate does not
know) to the commit. A client waits at most for the tail. So write the file in this order: both
timeouts; functions, new tables, self-checks and `do` blocks, which lock no client's table; both
timeouts again, the `statement_timeout` above the `lock_timeout` so a lock it cannot get fails as
`55P03`; the triggers, policies and `alter table`s; last, a shorter `statement_timeout` for the
CLI's ledger insert, which runs under the last setting. The gate's passing fixture in
`scripts/db-push.test.mjs` (`GOOD`) is the worked example.

**The build refuses** (`scripts/db-push.test.mjs`; `db:push` refuses the same file):

- a `lock_timeout` above `LIVE_LOCK_TIMEOUT_MS` in force at any statement, except a concurrent
  index build's own;
- a tail not preceded immediately by both settings, or whose first statement's `statement_timeout`
  is not above its `lock_timeout`;
- tail `statement_timeout`s, the ledger insert's included, that sum above `LIVE_TAIL_BUDGET_MS`, or
  above the shortest lock timeout a live function sets for itself (read from the migrations) less
  `LIVE_MARGIN_MS`;
- a `do` block, `select`, insert, update or delete inside the tail;
- anywhere in the file, an update, delete, upsert, locking read or live-function call on rows the
  file did not insert first (in a `do` body too). Order counts, and only a plain `insert ... values`
  without `on conflict` counts, so a self-check inserts its throwaway production first and
  probes after (0075's shape);
- work that grows with a live-path table: a type change, `set not null`, a constraint without
  `not valid`, a unique or primary key, a generated, identity or serial column, a default that
  calls a function other than `now()`, a plain `create index` (build it concurrently, 0074), a
  rewrite, an `insert ... select` from a live-path table. A backfill on one has no route yet.

A concurrent index build splits the file where the CLI commits, so each part has its own tail.

**What it does not see**: other tables a live function reads (`team_members` behind
`is_team_member`); a lock taken inside a function the file calls. The quiet window still holds
every live-path file (next section).

## A live-path file declares its kind

From `FIRST_LIVE_SAFE_MIGRATION` on, the header line names one of L2's three kinds
(`docs/work-specs/live-safe-migrations/spec.md`), and the build and `db:push` refuse a file whose
kind does not fit what it does (`liveKindNeeds` and `liveKindProblems` in `scripts/db-push.mjs`):

```sql
-- live-path add: a new table control_cue_notes keyed to control_shows (on delete cascade)
-- live-path change: control_send_seq's body replaced, signature and grants unchanged
-- live-path cleanup: drops control_send(text, jsonb); unused since 3c5a9e1
```

- **add**: only new names no running client can call: a new function name, table, view or column
  (unless it is `not null` without a default, or carries an inline constraint), a non-unique
  index, a new permissive policy on a new Realtime topic, and a foreign key to a live table only
  with `on delete cascade` or `on delete set null` to its primary key.
- **change**: alters what an existing live object does or answers: a replaced, re-created or
  overloaded function, a new trigger, constraint, default, unique index, grant or permissive
  policy on an existing live table, a write to its rows, an existing live table added to the
  Realtime publication.
- **cleanup**: removes or narrows: a drop, a revoke, a restrictive policy, any changed policy (the
  check cannot tell a tighter predicate; widen with a new permissive policy instead), any new or
  changed policy on an existing Realtime topic, and a form the check does not know. Its header
  ends with `; unused since <commit>`, a commit on `main` from after the last use. It applies only
  once its dependency proof passes ("A cleanup proves nothing uses what it removes").

A change and a cleanup need different proofs, so they go in separate files; an add fits either.
A rename, or a move to another schema, is refused in every kind: add the new name, clean up the
old one later. The kind is judged
per object, before and after the file, replayed from the earlier migrations, so a drop and
re-create, or a revoke the file grants back as it was (0134's shape), counts as what it nets to.

**What it does not see**: what a replaced function body now answers (that is the old-build leg,
L4: a pull request adding a live-path file runs `scripts/surface-legs.mjs` on a local stack, which
compares the real catalog diff with the kind and proves production's build, the older ones still open and the released
Companion module still work against it); privileges per overload (they are kept per function name); grants on objects no migration
created, other than what earlier migrations granted. Every live-path file also waits for the quiet
window ("Live-path migrations wait for a quiet window").

## A cleanup proves nothing uses what it removes

A page stays open for days, so a function no source calls any more can still be called on air.
`db:push` therefore holds a cleanup until four checks pass (`scripts/cleanup-proof.mjs`; L5 of the
live-safe spec), and names each check that holds it:

- **build, now**: no shipped source (`src`, `api`, `cli/src`, `companion-module/src`) names what the
  file removes, and no database function or scheduled job that stays does. For a
  revoke or another narrowing, only database code that runs with the caller's rights counts: a policy,
  or a function that is not `security definer`.
- **build, history**: the `unused since` commit is on `main`, and neither it nor any commit built on it
  since, inside merged branches too, names it.
- **runtime, registry**: every client `control_running_clients` lists for the last 14 days runs that
  commit or a later one on `main`, and so does the build the site serves now. NoaCG Bridge and the
  Companion module are judged by their source at their release tag. An unknown build holds. The commit
  has been on `main` for 14 days too, since the audience's page and an open editor report nothing.
- **registry health**: the record is 14 days old, every production that was sent commands has page
  reports to match, and every build stamped on those commands passes the check above.

Whatever cannot be read holds, a drop with `cascade` or in dynamic SQL included. Land the code that
stops the use first, then the cleanup in a pull request at least 14 days later: the build refuses it
sooner, and refuses a cleanup whose source still names what it drops. A narrowed object (a policy, a revoke, a trigger, an overload)
stays, so the build lets it through, but the proof still holds it while any code names it. A column
passes only when its name is in no shipped file at all, so one with an ordinary name (`title`) needs
a person's `--live`. Three functions always hold, because graphics exported in summer 2026 call them
from playout machines (`EXPORTED`).

A held cleanup holds only the files that touch it, and `held-retry.yml` asks again every half hour.
Its alarm is 21 days rather than one, since a client seen just before it landed counts for 14. The destructive-statement guard
is unchanged: a `drop` also needs `--allow <version>`, and a landing reports it as held until then.
`--live <version>` skips the proof, after printing what it found. Once a cleanup has applied,
`db:push` and the drift check print the oldest commit production may be rolled back to.

**What it does not see**: a page opened before the record began that never sends, a page on a
production that was never published, and a page left open for more than 14 days that reports nothing.
Every publish deletes that production's commands older than 7 days (`pruneControlEvents`), so for a
production published in the last week the health check compares a week, not two.

## A concurrent statement runs on its own

Postgres refuses `create index concurrently` inside a transaction or a pipeline. The CLI runs a
file's statements in one transaction, except that it commits what came before such a statement,
runs it alone, then runs the rest of the file with the ledger row, all on one session, so the
file's `set`s still cover every part. Its splitter recognises only a top-level statement that
STARTS with `create [unique] index concurrently` or `reindex ... concurrently`. So:

- **Write the concurrent statement on its own, at the top level.** `drop index concurrently`, a
  `concurrently` inside a DO block or `detach partition ... concurrently` all run inside the batch
  and fail with SQLSTATE `25001`. The build refuses them (`concurrently-in-batch` in
  `scripts/db-push.mjs`).
- **Make the file safe to run again from its top.** A failed build leaves an INVALID index and no
  ledger row while the steps before it stay applied. Drop the leftover with a plain `drop index if
  exists` before building (it takes no lock when there is nothing to drop), and prove the index
  valid before anything reads through it. `0074` is the worked example.
- **Reset a local database with CLI 2.113.0 or later**, and before 2.116.0 to see a missing grant (2.112.0 resets too, but cannot push; next bullet). `db push`, `migration up` and `start`
  split the file on 2.111.0 already, but 2.111.0's local `supabase db reset` hands every file to its
  older Go applier as one pipeline, so from 0074 on it stops with `CREATE INDEX CONCURRENTLY cannot
  be executed within a pipeline (SQLSTATE 25001)`. On an older CLI, upgrade it or run `npx -y supabase@2.113.0 db
  reset`. No file can fix this: a concurrent build cannot run in a pipeline in any form.
- **Never push by hand with CLI 2.112.0.** Its `link` rejects the Management API's key timestamps
  (`+00:00`, where 2.112.0 accepts only `Z`), so `db:push` stops before pushing with
  `LegacyLinkApiKeysNetworkError ... SchemaError(... at [2]["inserted_at"])` on production and staging
  alike. `db:push` therefore runs the pinned build (`SUPABASE_CLI` in `scripts/db-push.mjs`, the
  same as CI's setup-cli `version:`): the global `supabase` only when it is that build, else
  `npx supabase@<pin>`. Change the pin in all of them together; `db-push.test.mjs` fails otherwise.

## Live-path migrations wait for a quiet window

Renderers and operator pages hold the live path open for hours and never reload, so a change to
it can hurt a show on air without losing anything: 0056 silently dropped the `live_cue` mirror, a
changed signature fails every send from an open page, and 0066 revoked a read renderers still used.

**The live-path contract** (`LIVE_PATH_PREFIX` and its neighbours in `scripts/db-push.mjs`):

- every `public` table and function named `control_*`: the RPCs renderers and operator pages call
  (`control_send_many`, `control_send`, `control_show_by_slug`, `control_output_by_slug`,
  `control_output_tail`, `control_output_report`, `control_output_seen`, `control_tail`,
  `control_stage`, `control_report`, `control_data_*`, `control_live_cue_set`), the trigger and
  helper functions behind them, and the tables `control_shows`, `control_events` and whatever comes
  next under the prefix (`control_heads`), with their columns, indexes, policies and triggers;
- `realtime.messages`, whose policies admit the `cmd-`, `log-`, `live-` and `seq-` topics;
- the functions the policies and triggers on those tables call: `is_suspended`, `feature_denied`,
  `is_team_member`, `set_updated_at`, and the guard `production_authoring_guard` (0115). These count only when a statement is about them (defining,
  altering, dropping, granting or revoking), not when a policy elsewhere calls one;
- **what the live clients call, derived** (`scripts/live-surface.mjs`): every function, table,
  column and Realtime topic the output renderer, the production page, the hosted control page,
  `/bridge` and the Companion module call, now or ever on `main` (`panel_press`, `team_production_store`,
  `auto_publish_state`, `pnp-`, ...), what the `/api` routes they call use (`/api/data/*`, not
  the editor's `/api/ai/*`), and what those functions' bodies read, write and call
  (`panel_keys`, `panel_room_live`, `system_settings`). A new `rpc('x')` in one of them makes `x` live-path with no
  edit to `db-push`. A client function counts like the functions above. A client table counts
  where the statement acts on it: after `table`, `into`, `update`, `delete from`, `references`,
  `truncate` or `view`, or the `on` of a policy, trigger, index, rule, grant or revoke, not where a
  policy or view only reads it. Any client name in a `drop`, `grant` or `revoke` list counts.
  Nothing reached is left out by name: a call only the join page makes (`audience_vote`) lives in
  `src/audience/joinClient.ts`, which no live page imports. `npm run check:live-surface` prints the whole surface. Files before
  `FIRST_LIVE_SAFE_MIGRATION` answer the header rule for the server half only; the hold counts both.

**The record.** `scripts/live-surface.json` lists every client name `main` has called, so a call a
later build deletes stays live while old pages may still make it. The build fails when a live
client calls a name the record lacks: run `npm run check:live-surface -- --write` and commit the
file. It also fails when the record lost a name `origin/main` records. A name leaves only through
a cleanup migration, and the build does not read that yet, so for now none leaves.

A `create`, `alter`, `drop`, `grant`, `revoke`, `insert`, `update`, `delete` or `truncate` that
names one of these makes the migration live-path. That includes a foreign key to `control_shows`,
which locks it. From `0068` on, such a file says so in its header comment (from
`FIRST_LIVE_SAFE_MIGRATION` on, with its kind: "A live-path file declares its kind"):

```sql
-- live-path: two policies on realtime.messages for the live- topics
```

**What happens to it.** Changes to the contract are additive and backwards compatible, and set
the usual timeouts. On a landing, `db:push` applies every pending file before the first live-path
one, then reads the quiet window: no production on air. A production is on air while its renderer
heartbeat (`control_shows.output_seen_at`) is under ten minutes old AND it has a graphic on, a live
cue, or a command or renderer report in those ten minutes (a data feed's rows do not count), or has
no command head to tell (`QUIET_WINDOW_SQL` in `scripts/db-push.mjs`). Only the
command or report counts while every output of the production reports from OBS that it is hidden and
that OBS is neither streaming nor recording; an output that does not report all of that counts, and
so does every one on a database without 0170. A heartbeat alone is not
enough: a CasparCG server left running with the output loaded beats for days after the show, and
held 0102 and 0104 until they were applied by hand. Quiet, it applies (its `lock_timeout` still protects it). Not quiet, or the window could not be read, it
HOLDS that file, prints the live production ids and the command to apply it, and exits 0 with a
warning: the landed app must work without it. The next landing retries, and so does
`.github/workflows/held-retry.yml` on a schedule while anything is held (L7), so a hold whose
show has ended applies soon after with nobody landing.

**The daily update window** (`updateWindow` and `WINDOW_QUIET_SQL` in `scripts/db-push.mjs`; the
why and the history are in `docs/work-specs/live-safe-migrations/spec.md`). Productions are live
almost all the time, and an output left open with a graphic on counts as on air, so live-path files
could wait days for a quiet moment. Every day from 04:45
to 04:50 Europe/Helsinki (it follows the time zone), quiet means something narrower: a production
holds live-path files only if an operator sent it a command within `WINDOW_COMMAND_MINUTES`, any
`control_events` row except a renderer's report (`t = 'live'`) and a data feed's rows (`src`).
Its open output, a graphic on, a live cue or a missing head do not hold there. One production with
a recent command holds the files for the whole database, and the next window retries. The window
counts when `db:push` reads it, whatever started the run; Vercel's cron starts `held-retry.yml`
at that minute (`/api/data/update-window`). The owner's Live dashboard can skip a day: a
`system_settings` row `update_window_skip` holding that window's Helsinki date, set or unreadable,
gives the usual rule. Each read of the window leaves the held versions in the row
`held_migrations` for the dashboard. Nothing else about the class changes: additive only, the
timeouts, the retries, the self-checks and the alarms all stay.
It exits 1, so post-land goes red and reaches a person the way a refusal does, when the hold is
older than a day or when an ordinary migration now waits with it (that one's app may need it).

**What waits with it** (L7 of `docs/work-specs/live-safe-migrations/spec.md`). A later file waits
only if it touches the held file: it changes something the held file uses, or uses something the
held file changes, or its objects cannot be read (dynamic SQL, `alter default privileges`, a form
the check does not know). "Uses" counts what a function it names reads, a table's triggers,
policies and cascading foreign keys, and rows a self-check writes (`migrationObjects` in
`scripts/db-push.mjs`). A file that waits joins the hold, so a file touching it waits too. Every
other later file applies past the hold, and the held file applies later out of number order
(`db push --include-all`). Two files that only read the same thing do not wait for each other.
A pending file below a version the project already holds is refused (`out-of-order`, `--allow`
overrides) if it touches one of those later files, so a late-landing branch cannot reorder them.
The report, `--dry-run` included, lists each file held and why, and the files applied past it.
Both alarms fire on the first landing or scheduled retry that finds them. A retry reports an
alarm an earlier run already raised as a warning instead of failing on every tick; a new or
changed alarm fails at once (until L8 retires the red alarm). The quiet window cannot see an
operator page that is open but idle, and inside the update window it does not look for open
outputs at all, which is why the change must stay backwards compatible anyway.

**Applying it now**: `npm run db:push -- --live 0068`, at a moment you judge safe. It prints who is
live and applies anyway. A destructive statement in it still needs `--allow 0068` as well. A hand
run then asks the Supabase advisors, as post-land does after its own pushes: a new finding it prints
fails the next landing until the baseline is re-recorded with the judgement written down
(`docs/STACK_FRESHNESS.md`), so do that on a branch straight away.

**Enforced in the build.** `scripts/db-push.test.mjs` fails for a live-path statement in a file
without the header, and for a header in a file with no live-path statement (a stale marker).

## Two branches must never mint the same number

The loser is SILENTLY SKIPPED by `db push`, which still reports success.
`node scripts/merge-order.mjs` detects this across every branch ahead of `main` and returns
`hold`; renumber the UNAPPLIED one.
