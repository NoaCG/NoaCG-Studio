// AC-4's seeded failures (docs/work-specs/live-safe-migrations/spec.md; issue #756): each fixture in
// scripts/surface-legs-fixtures/ fails the one leg it is aimed at, on a LOCAL Supabase stack, and a
// correct add passes every leg. Not in the build's `scripts/**/*.test.mjs` glob: it needs the stack.
// ci.yml's `surface-legs` job runs it when the legs' own code changes:
//
//   node --test scripts/surface-legs.seeded.mjs
//
// with VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and SUPABASE_DB_URL
// naming the local stack (configured-stack exports them). Every fixture is rolled back or undone.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { checkoutTree, gitTree, ROOT } from './live-surface.mjs';
import {
  answerProblems, applyMigration, buildCalls, callProblems, companionAnswers, companionTag, COMPANION_ENTRY,
  joinProblems, joins, kindProblems, psql, runLegs, snapshot, snapshotWith, stackEnv, surfaceChanges,
} from './surface-legs.mjs';

const FIXTURES = join(ROOT, 'scripts/surface-legs-fixtures');
const fixture = (name) => join(FIXTURES, name);
let stack;
let s0;
let production;
let companion;

/** A tree of the checkout's migrations (with `extra` ones) and only the live-client files given. */
function tree(files, extra = []) {
  const base = checkoutTree();
  const own = new Map(Object.entries(files));
  for (const f of extra) own.set(`supabase/migrations/${f}`, readFileSync(fixture(f), 'utf8'));
  return {
    read: (f) => (own.has(f) ? own.get(f) : f.startsWith('supabase/migrations/') ? base.read(f) : null),
    list: (dir) => [...new Set([...base.list(dir), ...[...own.keys()].filter((f) => f.startsWith(`${dir}/`))])],
  };
}

/** Apply a fixture for real (the API and Realtime must see it), and undo it afterwards. */
async function applied(name, undo, body) {
  applyMigration(stack.db, fixture(name));
  try {
    return await body();
  } finally {
    psql(stack.db, { sql: `${undo}; delete from supabase_migrations.schema_migrations where version = '${name.slice(0, 4)}'` });
  }
}

before(() => {
  stack = stackEnv();
  s0 = snapshot(stack.db);
  // origin/main stands in for production's build: the test must not depend on the network.
  production = gitTree('origin/main');
  companion = gitTree(companionTag());
});

after(() => {
  // A failed run must not leave the stack different from the migrations.
  assert.deepEqual(snapshot(stack.db).functions.map((f) => `${f.name}(${f.identity})`), s0.functions.map((f) => `${f.name}(${f.identity})`));
});

test('a correct add passes every leg', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'surface-legs-'));
  copyFileSync(fixture('0900_legs_correct_add.sql'), join(dir, '0900_legs_correct_add.sql'));
  let legs;
  try {
    ({ legs } = await runLegs({
      stack,
      held: [join(dir, '0900_legs_correct_add.sql')],
      branch: { label: 'checkout', tree: checkoutTree() },
      builds: [{ label: 'production', tree: production }],
      older: [{ label: 'older', tree: () => { throw new Error('an add cannot break an older build, so none is read'); } }],
      companions: [{ label: 'released', tree: companion }],
    }));
  } finally {
    psql(stack.db, { sql: "drop function if exists public.control_legs_fixture_ok(text); delete from supabase_migrations.schema_migrations where version = '0900'" });
  }
  assert.deepEqual(legs, { 'old schema': [], snapshot: [], 'old build': [], companion: [], join: [] });
});

test('snapshot leg: an add that is really an overload fails', () => {
  const file = '0901_legs_overload_as_add.sql';
  const problems = kindProblems(file, readFileSync(fixture(file), 'utf8'), surfaceChanges(s0, snapshotWith(stack.db, fixture(file))));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /declares `add` but its real surface diff is a change: control_output_seen\(p_output_slug text, p_reason text\) overloads the existing control_output_seen/);
});

test('old-build leg: a change that drops a result column the production build reads fails', () => {
  const file = '0902_legs_drop_result_column.sql';
  const s1 = snapshotWith(stack.db, fixture(file));
  // The kind is honest, so the snapshot leg passes it: only the old build catches it.
  assert.deepEqual(kindProblems(file, readFileSync(fixture(file), 'utf8'), surfaceChanges(s0, s1)), []);
  const problems = callProblems(buildCalls(production), s0, s1, { label: 'the production build' });
  assert.deepEqual(problems, ["the production build reads control_output_by_slug's result column last_event_id, which the new schema drops"]);
});

test('old-build leg: a change only an older build cannot use fails for that build alone', () => {
  const file = '0906_legs_older_build_key.sql';
  const s1 = snapshotWith(stack.db, fixture(file));
  const call = "const { data } = await sb.rpc('control_output_version', { p_output_slug: slug });\n";
  const newer = buildCalls(tree({ 'src/output/main.ts': `${call}show(data.ver);\n` }));
  const older = buildCalls(tree({ 'src/output/main.ts': `${call}show(data.ver, data.rev);\n` }));
  assert.deepEqual(callProblems(newer, s0, s1, { label: 'the production build' }), []);
  assert.deepEqual(callProblems(older, s0, s1, { label: 'the older build' }), ["the older build reads control_output_version's answer key rev, which the new schema no longer answers"]);
});

test('companion leg: a narrowed panel_hello answer fails the released module', async () => {
  const calls = buildCalls(companion, [COMPANION_ENTRY]);
  const def = psql(stack.db, { sql: "select pg_get_functiondef('public.panel_hello(text)'::regprocedure)" });
  const a0 = await companionAnswers(stack);
  const a1 = await applied('0903_legs_narrow_panel_hello.sql', def.replace(/\s+$/, ''), () => companionAnswers(stack));
  assert.deepEqual(answerProblems(a0, a1, calls.words, 'Companion'), ["Companion: panel_hello's answer lost feedback_topic, which the module reads"]);
  // And the static half sees it too, through the function's body.
  assert.ok(callProblems(calls, s0, snapshotWith(stack.db, fixture('0903_legs_narrow_panel_hello.sql')), { label: 'Companion' })
    .some((p) => /panel_hello's answer key feedback_topic/.test(p)));
});

test("join check: a policy refusing an old client's join on log- fails", async () => {
  const j0 = await joins(stack, ['log-', 'cmd-']);
  assert.deepEqual(j0, { 'log-': true, 'cmd-': true });
  const j1 = await applied('0904_legs_refuse_log_join.sql', 'drop policy legs_fixture_log_signed_in on realtime.messages', () => joins(stack, ['log-', 'cmd-']));
  assert.deepEqual(joinProblems(j0, j1), ['an anonymous client can no longer join log-* (it could on the old schema)']);
});

test('old-schema leg: branch code that needs its own new RPC fails', () => {
  const file = '0905_legs_branch_rpc.sql';
  const branch = buildCalls(tree({ 'src/output/main.ts': "await sb.rpc('control_output_legs_status', { p_output_slug: slug });\n" }, [file]));
  assert.deepEqual(callProblems(branch, s0, s0, { label: 'the branch', onlyAfter: true }), ['the branch calls control_output_legs_status, which the old schema lacks']);
  // Production's own build does not make the call, so it stays the branch's; a build that does is allowed it.
  assert.equal(callProblems(branch, s0, s0, { label: 'the branch', onlyAfter: true, live: [buildCalls(production)] }).length, 1);
  assert.deepEqual(callProblems(branch, s0, s0, { label: 'the branch', onlyAfter: true, live: [branch] }), []);
  // Against the schema with its migration, the same code is fine: the leg is about the old one.
  const s1 = snapshotWith(stack.db, fixture(file));
  assert.deepEqual(callProblems(branch, s1, s1, { label: 'the branch', onlyAfter: true }), []);
});

test('old-build leg: a cleanup revoking execute the production build still calls with fails', () => {
  const s1 = snapshotWith(stack.db, fixture('0907_legs_revoke_send.sql'));
  const problems = callProblems(buildCalls(production), s0, s1, { label: 'the production build' });
  assert.ok(problems.includes('the production build calls control_send_seq, which the new schema no longer lets anon execute'), problems.join('\n'));
});

test('a file with a concurrent index applies as the CLI applies it, and passes the snapshot leg', () => {
  const file = '0908_legs_concurrent_index.sql';
  try {
    applyMigration(stack.db, fixture(file));
    const s1 = snapshot(stack.db);
    assert.deepEqual(kindProblems(file, readFileSync(fixture(file), 'utf8'), surfaceChanges(s0, s1)), []);
    assert.equal(psql(stack.db, { sql: "select count(*) from pg_indexes where indexname = 'control_legs_notes_show'" }).trim(), '1');
    assert.equal(psql(stack.db, { sql: "select count(*) from supabase_migrations.schema_migrations where version = '0908'" }).trim(), '1');
  } finally {
    psql(stack.db, { sql: "drop table if exists public.control_legs_notes; delete from supabase_migrations.schema_migrations where version = '0908'" });
  }
});
