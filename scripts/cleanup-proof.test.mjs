// guards: scripts/db-push.mjs, scripts/live-surface.mjs
//
// AC-7 of docs/work-specs/live-safe-migrations/spec.md: a cleanup applies only when nothing running
// depends on what it removes. Each of the four checks, failed alone, holds it and is the one named.
// Git is real (a throwaway repository with its own origin/main); the database's answer and the live
// site are fixtures. The half that needs a hosted project (a renderer opened and closed) is not here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after } from 'node:test';

import { CHECKS, PROOF_DAYS, REPORT_SLACK_S, cleanupProof, namedIn, pathProof, readRunning, readRunningVersions, repository, rollbackFloor, sourceProblems } from './cleanup-proof.mjs';
import {
  CLEANUP_ALARM_DAYS, cleanupBuildProblems, cleanupOf, classifyMigration, holdAlarms, isCleanup, liveHold, migrationObjects, objectCatalog,
  onlyRemoves, readQuietWindow, reportHold, rollbackLine, touching, waitingForQuiet,
} from './db-push.mjs';
import { gitTree, readBlobs } from './live-surface.mjs';

// ── A repository: old code calls control_old, then main stops, slips once, and stops again ───────

const NOW = 1_800_000_000;
const DAY = 86_400;
/** Long enough ago that no page from before a commit can still be open, by the fixture's clock or a real one. */
const COMMITTED = NOW - 60 * DAY;
const root = mkdtempSync(join(tmpdir(), 'noacg-cleanup-'));
after(() => rmSync(root, { recursive: true, force: true }));
let clock = COMMITTED;
const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_COMMITTER_DATE: `${clock} +0000` } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const write = (file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
const commit = (files, message = 'x') => {
  for (const [file, text] of Object.entries(files)) write(file, text);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
  return git('rev-parse', 'HEAD');
};
const calls = (name) => `export const send = () => sb.rpc('${name}', {});\n`;
git('init', '-q', '-b', 'main');
const OLD = commit({
  'src/output/main.ts': "import { send } from './send';\nsend();\n",
  'src/output/send.ts': calls('control_old'),
  'src/output/row.ts': 'export {};\n',
  'cli/src/index.ts': calls('control_bridge_only'),
  'companion-module/src/main.ts': calls('control_new'),
});
git('tag', 'bridge-v0.1.0');
git('tag', 'companion-v0.1.0');
const SINCE = commit({ 'src/output/send.ts': `// control_old is not called any more\n${calls('control_new')}`, 'cli/src/index.ts': calls('control_new') });
git('tag', 'bridge-v0.2.0');
const SLIP = commit({ 'src/editor.ts': calls('control_slip') });
// A branch that used a name and stopped again before it merged: its first commit may have a page open.
git('checkout', '-q', '-b', 'inner');
const INNER = commit({ 'src/inner.ts': calls('control_inner') });
commit({ 'src/inner.ts': 'export const send = (v) => sb.rpc(`control_tpl_${v}`, {});\n' });
commit({ 'src/inner.ts': 'export {};\n' });
git('checkout', '-q', 'main');
commit({ 'src/other.ts': 'export {};\n' });
git('merge', '-q', '--no-ff', '-m', 'merge', 'inner');
const LATER = commit({ 'src/editor.ts': calls('control_new') });
git('checkout', '-q', '-b', 'side', SINCE);
const SIDE = commit({ 'src/side.ts': 'export {};\n' });
git('checkout', '-q', 'main');
git('update-ref', 'refs/remotes/origin/main', 'main');
const repo = repository(root);

// ── What runs: everyone on SINCE or later, and a whole record ────────────────────────────────────

const short = (id) => id.slice(0, 7);
const client = (over = {}) => ({ show: 'show-1', role: 'production', client: 'aaaaaaaa', build: short(LATER), seen: NOW - 60, ...over });
const send = (over = {}) => ({ show: 'show-1', stamped: true, build: short(LATER), at: NOW - 90, ...over });
const running = (over = {}) => ({
  now: NOW,
  oldest: NOW - 20 * DAY,
  clients: [client(), client({ role: 'output', client: 'bbbbbbbb', build: short(SINCE) }), client({ role: 'bridge', build: '0.2.0' }), client({ role: 'panel', build: '0.1.0' })],
  sends: [send(), send({ stamped: false, build: null })],
  ...over,
});
const add = (...clients) => running({ clients: [...running().clients, ...clients] });
const fn = (name, gone = true) => ({ kind: 'function', name, gone });
const cleanup = (over = {}) => ({ since: short(SINCE), takes: [fn('control_old')], bodies: new Map([['the database function control_new', { sql: 'select 1' }]]), ...over });
const prove = (over = {}, run = running(), serving = { commit: LATER }) => cleanupProof(cleanup(over), { repo, running: run, serving });
/** The proof held it by `check` alone; returns what it said. */
const heldBy = (check, problems) => {
  assert.deepEqual([...new Set(problems.map((p) => p.check))], [check], JSON.stringify(problems));
  return problems.map((p) => p.why).join('\n');
};

test('nothing running depends on it: the proof passes', () => {
  assert.deepEqual(prove(), []);
});

test('check 1 alone: code or a database function that stays still names what goes', () => {
  // A new caller in the checkout that main has not seen.
  write('src/output/row.ts', calls('control_old'));
  try {
    assert.match(heldBy(CHECKS.now, prove()), /still named: control_old in src\/output\/row\.ts/);
    write('src/output/row.ts', 'export const send = (v) => sb.rpc(`control_${v}`, {});\n');
    assert.match(heldBy(CHECKS.now, prove()), /control_old in src\/output\/row\.ts/, 'a template that can spell the name');
  } finally {
    write('src/output/row.ts', 'export {};\n');
  }
  assert.match(heldBy(CHECKS.now, prove({ bodies: new Map([['the database function control_new', { sql: 'perform public.control_old(1);' }]]) })), /the database function control_new/);
  assert.deepEqual(prove({ bodies: new Map([['the database function control_new', { sql: '-- was control_old\nselect control_older();' }]]) }), [], 'a comment or a longer name is not a use');
  assert.match(heldBy(CHECKS.now, prove({ takes: null })), /cannot be read/);
  // Graphics exported in summer 2026 still call it from a playout machine, and no source has to say so.
  assert.match(heldBy(CHECKS.now, prove({ takes: [fn('control_tail')] })), /control_tail in graphics exported/);
});

test('check 2 alone: the commit is on main, and nothing from it on names what goes', () => {
  assert.match(heldBy(CHECKS.history, prove({ since: short(SIDE) })), /is not on main/);
  assert.match(heldBy(CHECKS.history, prove({ since: null })), /is not on main/);
  assert.match(heldBy(CHECKS.history, prove({ since: short(OLD) })), new RegExp(`${OLD.slice(0, 9)} on main names control_old in src/output/send\\.ts`));
  // Gone at the commit and gone now, but used in between.
  assert.match(heldBy(CHECKS.history, prove({ takes: [fn('control_slip')] })), new RegExp(`${SLIP.slice(0, 9)} on main names control_slip`));
  // Only inside a branch that merged, and only in a template that can spell the name.
  assert.match(heldBy(CHECKS.history, prove({ takes: [fn('control_inner')] })), new RegExp(`${INNER.slice(0, 9)} on main names control_inner in src/inner\\.ts`));
  assert.match(heldBy(CHECKS.history, prove({ takes: [fn('control_tpl_x')] })), /names control_tpl_x in src\/inner\.ts/);
  // A column counts in any shipped file.
  assert.match(heldBy(CHECKS.history, prove({ takes: [{ kind: 'column', table: 'control_shows', name: 'control_slip', gone: true }] })), /names control_shows\.control_slip/);
  assert.deepEqual(prove({ since: short(LATER), takes: [fn('control_slip')] }, running({ clients: [client()] })), []);
});

test('check 3 alone: a client from before the commit holds it, by role, production and build', () => {
  const old = heldBy(CHECKS.registry, prove({}, add(client({ show: 'show-9', role: 'output', client: 'cccccccc', build: short(OLD), seen: NOW - DAY }))));
  assert.match(old, new RegExp(`output on build ${short(OLD)}, from before ${SINCE.slice(0, 9)} on production show-9 \\(cccccccc, last seen `));
  assert.ok(old.includes(`Clear on ${new Date((NOW + (PROOF_DAYS - 1) * DAY) * 1000).toISOString().slice(0, 10)}`), old);
  for (const [build, said] of [['unknown', /unknown build/], ['dev', /unrecognised build dev/], ['abcdef0', /unrecognised build abcdef0/], [null, /unknown build/], [short(SIDE), /not on main/]]) {
    assert.match(heldBy(CHECKS.registry, prove({}, add(client({ build })))), said, String(build));
  }
});

test('check 3: a released program is judged by its own source, and the site by what it serves', () => {
  // Bridge 0.1.0 is older than the commit but never called it.
  assert.deepEqual(prove({}, add(client({ role: 'bridge', build: '0.1.0' }))), []);
  assert.match(heldBy(CHECKS.registry, prove({ takes: [fn('control_bridge_only')] }, add(client({ role: 'bridge', build: '0.1.0' })))), /NoaCG Bridge 0\.1\.0 names control_bridge_only/);
  assert.match(heldBy(CHECKS.registry, prove({}, add(client({ role: 'panel', build: '9.9.9' })))), /panel of unknown version 9\.9\.9/);
  assert.match(heldBy(CHECKS.registry, prove({}, add(client({ role: 'panel', build: 'unknown' })))), /panel of unknown version on production/);
  // Nobody old is open, but the site itself is still behind: the next page opened would be.
  assert.match(heldBy(CHECKS.registry, prove({}, running(), { commit: OLD })), /what the site serves now is on build/);
  assert.match(heldBy(CHECKS.registry, prove({}, running(), { error: 'offline' })), /what the site serves now could not be read \(offline\)/);
});

test('check 3: pages nobody records get the whole window from when the commit reached main', () => {
  const at = (now) => ({ ...running(), now, oldest: 0, clients: [], sends: [] });
  const clear = COMMITTED + PROOF_DAYS * DAY;
  assert.match(heldBy(CHECKS.registry, prove({}, at(clear - 60))), new RegExp(`${SINCE.slice(0, 9)} reached main on .* may still be open`));
  assert.deepEqual(prove({}, at(clear)), []);
  // A commit inside a branch reached main when the branch merged, not when it was written.
  const fresh = mkdtempSync(join(tmpdir(), 'noacg-landed-'));
  try {
    spawnSync('git', ['clone', '-q', root, fresh], { windowsHide: true });
    const run = (when, ...args) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: fresh, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_COMMITTER_DATE: `${when} +0000` } });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    run(NOW, 'checkout', '-q', '-b', 'late');
    run(NOW - 9 * DAY, 'commit', '-q', '--allow-empty', '-m', 'x');
    const written = run(NOW, 'rev-parse', 'HEAD');
    run(NOW, 'checkout', '-q', 'main');
    run(NOW - 2 * DAY, 'merge', '-q', '--no-ff', '-m', 'm', 'late');
    const local = repository(fresh, 'main');
    assert.equal(local.landedAt(written), NOW - 2 * DAY);
    assert.equal(local.landedAt(local.main()), NOW - 2 * DAY);
    assert.equal(local.landedAt(LATER), COMMITTED);
    // Not the last commit of its branch, which is the usual case.
    run(NOW, 'checkout', '-q', '-b', 'longer');
    run(NOW - 8 * DAY, 'commit', '-q', '--allow-empty', '-m', 'stops the use');
    const early = run(NOW, 'rev-parse', 'HEAD');
    run(NOW - 7 * DAY, 'commit', '-q', '--allow-empty', '-m', 'more');
    run(NOW, 'checkout', '-q', 'main');
    assert.throws(() => local.landedAt(early), /cannot be told/);
    run(NOW - DAY, 'merge', '-q', '--no-ff', '-m', 'm', 'longer');
    const again = repository(fresh, 'main');
    assert.equal(again.landedAt(early), NOW - DAY);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
});

test('check 4 alone: a record that went silent, is too young, or misses a sender is no proof', () => {
  // Its page keeps sending after its reports stopped, while its output still reports (AC-6).
  const silent = running({ clients: [client({ seen: NOW - DAY }), client({ role: 'output', build: short(LATER) })] });
  assert.match(heldBy(CHECKS.health, prove({}, silent)), /not whole for 1 production\(s\): show-1 \(a page sent a command at/);
  assert.match(heldBy(CHECKS.health, prove({}, running({ sends: [send({ show: 'show-2', stamped: false, build: null })] }))), /show-2 \(a command at .*nothing of it on record/);
  assert.match(heldBy(CHECKS.health, prove({}, running({ oldest: NOW - 2 * DAY }))), /does not cover the last 14 days/);
  assert.match(heldBy(CHECKS.health, prove({}, running({ oldest: null }))), /is empty/);
  // Every client on record is new, yet a command came from an old page.
  assert.match(heldBy(CHECKS.health, prove({}, running({ sends: [send({ build: short(OLD) })] }))), /commands were sent by a page on build .*from before/);
  // A project nobody uses has nothing to miss.
  assert.deepEqual(prove({}, running({ oldest: null, clients: [], sends: [] })), []);
});

// ── A site path, judged in CI by the public list ─────────────────────────────────────────────────

const row = (over = {}) => ({ as_of: new Date((NOW - 3600) * 1000).toISOString(), builds: [short(LATER)], bridges: ['0.2.0'], panels: ['0.1.0'], complete: true, ...over });
const path = (over = {}, { path: name = '/old.json', since = SINCE, serving = { commit: LATER }, now = NOW } = {}) =>
  pathProof({ path: name, since }, { repo, row: row(over), serving, now }).map((p) => p.why).join('\n');

test('a path may go when every version still open is from after its last use', () => {
  assert.equal(path(), '');
});

test('a path waits for each thing that is not proven', () => {
  assert.match(path({ builds: [short(LATER), short(OLD)] }), new RegExp(`on build ${short(OLD)}, from before`));
  assert.match(path({ builds: ['unknown'] }), /of unknown build/);
  assert.match(path({ builds: [short(SIDE)] }), /not on main/);
  assert.match(path({ bridges: ['9.9.9'] }), /of unknown version 9\.9\.9/);
  assert.match(path({ complete: false }), /not whole/);
  assert.match(path({ as_of: new Date((NOW - 27 * 3600) * 1000).toISOString() }), /more than 26 hours ago/);
  assert.match(path({ as_of: 'never' }), /more than 26 hours ago/);
  assert.match(path({ error: 'no answer' }), /could not be read: no answer/);
  assert.match(path({}, { serving: { commit: OLD } }), /the site serves a page on build/);
  assert.match(path({}, { serving: { error: 'down' } }), /could not be read \(down\)/);
  assert.match(path({}, { since: 'fffffff' }), /not on main/);
  assert.match(path({}, { now: COMMITTED + DAY }), /reached main on/);
});

test('a path still named in shipped source, or since the commit, may not go', () => {
  const past = commit({ 'src/fetch.ts': "fetch(`${base}/slip.json?x=1`);\nfetch('/slip.json5');\nfetch(`/api/slips/${verb}`);\n" });
  const clean = commit({ 'src/fetch.ts': 'export {};\n' });
  git('update-ref', 'refs/remotes/origin/main', 'main');
  try {
    const fresh = repository(root);
    const ask = (name, since) => pathProof({ path: name, since }, { repo: fresh, row: row({ builds: [] , panels: [], bridges: [] }), serving: { commit: clean }, now: NOW }).map((p) => p.why).join('\n');
    assert.match(ask('/slip.json', SINCE), new RegExp(`${past.slice(0, 9)} on main names /slip\\.json`));
    assert.equal(ask('/slip.json', clean), '');
    assert.match(ask('/api/slips/one', SINCE), /names \/api\/slips\/one/);
    assert.equal(ask('/slip', SINCE), '', 'a longer name is another path');
  } finally {
    git('update-ref', 'refs/remotes/origin/main', LATER);
  }
});

test('a public list nobody can read is an error, never an empty list', async (t) => {
  const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => body });
  const from = async (rows) => {
    t.mock.method(globalThis, 'fetch', async (url) => (String(url).endsWith('/panel.json') ? answer({ supabaseUrl: 'https://db.example', supabaseKey: 'k' }) : rows));
    return readRunningVersions();
  };
  assert.deepEqual(await from(answer([row()])), row());
  for (const bad of [answer([]), answer([{}]), answer([{ ...row(), builds: null }]), answer({}, false)]) assert.ok((await from(bad)).error);
});

test('the public list of running versions keeps this proof\'s window and slack', () => {
  const sql = readFileSync(new URL('../supabase/migrations/0199_running_versions.sql', import.meta.url), 'utf8');
  const body = sql.slice(sql.indexOf('as $$'), sql.indexOf('\n$$;'));
  assert.deepEqual([...new Set(body.match(/interval '[^']+'/g))], [`interval '${PROOF_DAYS} days'`, `interval '${REPORT_SLACK_S / 60} minutes'`]);
});

test('an answer the database did not give holds both runtime checks', async () => {
  for (const read of [async () => { throw new Error('function control_running_clients does not exist'); }, async () => [], async () => [{ running: { now: 1 } }]]) {
    const answer = await readRunning(read);
    assert.ok(answer.error);
    assert.deepEqual(prove({}, answer).map((p) => p.check), [CHECKS.registry, CHECKS.health]);
  }
  assert.deepEqual(await readRunning(async () => [{ running: running() }]), running());
});

test('a git that cannot answer holds', () => {
  const lost = repository(root, 'origin/gone');
  assert.throws(() => readBlobs(['0123456789012345678901234567890123456789'], root), /no contents/, 'a file git cannot give is not an empty file');
  assert.throws(() => gitTree('nowhere', root), /ls-tree failed/);
  assert.match(heldBy(CHECKS.history, cleanupProof(cleanup(), { repo: lost, running: running(), serving: { commit: LATER } })), /could not be read: origin\/gone is not here/);
});

test('a column counts only where a live page reads it, a topic only as its own prefix', () => {
  const tree = (files) => ({ read: (f) => files[f] ?? null, list: (d) => Object.keys(files).filter((f) => f.startsWith(`${d}/`)) });
  const files = { 'src/output/main.ts': 'export const f = (row) => row.live_cue;\n', 'src/editor.ts': "export const g = (row) => [row.title, 'live-pill', `live-${row.id}`];\n" };
  const column = (name) => ({ kind: 'column', table: 'control_shows', name, gone: true });
  assert.deepEqual(namedIn(tree(files), [column('live_cue'), column('title')]).map((f) => f.item.name), ['live_cue']);
  assert.deepEqual(namedIn(tree(files), [{ kind: 'topic', name: 'live-' }, { kind: 'topic', name: 'log-' }]).map((f) => f.item.name), ['live-']);
  assert.deepEqual(namedIn(tree({ 'src/a.ts': "// 'control_old'\n", 'src/a.test.ts': calls('control_old') }), [fn('control_old')]), [], 'comments and tests ship nothing');
  for (const src of ['const f = (x) => sb.rpc(`control_${x}`);', 'const f = (x) => fetch(`${u}/rest/v1/rpc/control_${x}`);', "const f = (x) => sb.rpc('control_' + x);"]) {
    assert.equal(namedIn(tree({ 'src/a.ts': src }), [fn('control_old')]).length, 1, src);
  }
});

// ── db-push: what a cleanup file takes, and how the hold treats it ───────────────────────────────

const TIMED = "set lock_timeout = '100ms';\nset statement_timeout = '150ms';\n";
const V = '9998';
const file = (sql, since = short(SINCE)) => `-- live-path cleanup: fixture; unused since ${since}\n${TIMED}${sql}`;
const takes = (sql) => cleanupOf(V, file(sql)).takes;

test('what a file removes is read in the names a client could use', () => {
  assert.deepEqual(takes('drop function public.control_output_seen(text);'), [fn('control_output_seen')]);
  assert.deepEqual(takes('revoke execute on function public.control_send_many(text, jsonb) from anon;'), [fn('control_send_many', false)]);
  assert.deepEqual(takes('alter table public.control_shows drop column live_cue;'), [{ kind: 'column', table: 'control_shows', name: 'live_cue', gone: true }]);
  assert.deepEqual(takes('drop table public.control_clients;'), [{ kind: 'table', name: 'control_clients', gone: true }]);
  assert.deepEqual(takes('drop policy "control_events_read" on public.control_events;'), [{ kind: 'table', name: 'control_events', gone: false }]);
  assert.deepEqual(takes('drop policy "live_topic_readable" on realtime.messages;'), [{ kind: 'topic', name: 'live-', gone: false }]);
  // Off the live path too, since it is gone for every page.
  assert.deepEqual(takes('drop function public.control_output_seen(text), public.audience_vote;').map((t) => t.name).sort(), ['audience_vote', 'control_output_seen']);
  // What cannot be read cannot be proven.
  for (const sql of [
    'revoke execute on all functions in schema public from anon;',
    'alter table public.teams rename to squads;',
    'drop table public.control_clients;\ncreate table public.control_clients (show_id uuid primary key);',
    'drop table public.control_clients cascade;',
    'alter table public.control_shows drop column live_cue cascade;',
    'revoke usage on sequence public.control_events_id_seq from anon;',
    "drop function public.control_output_seen(text);\ndo $$ begin execute 'drop table ' || 'x'; end $$;",
    'drop function public.control_output_seen(text);\ndo $$ begin drop table public.control_clients; end $$;',
  ]) assert.equal(takes(sql), null, sql);
  assert.equal(cleanupOf(V, file('drop function public.control_output_seen(text);')).since, short(SINCE));
  const { bodies } = cleanupOf(V, file('drop function public.control_output_seen(text);'));
  const kept = [...bodies.keys()].join('\n');
  assert.match(kept, /^the database function control_send_seq\(/m);
  assert.doesNotMatch(kept, /control_output_seen\(/);
  // A policy runs with the caller's rights, so what the caller loses, the policy loses.
  const lost = (sql) => sourceProblems({ ...cleanupOf(V, file(sql)), since: SINCE }, { ...repo, checkout: () => ({ read: () => null, list: () => [] }) }, { history: false }).map((p) => p.why).join('\n');
  assert.match(lost('revoke execute on function public.is_suspended() from authenticated;'), /is_suspended in .*the policy /);
  assert.equal(lost('revoke execute on function public.control_clients_prune() from service_role;'), '', 'a scheduled job runs as its owner');
  // A scheduled job calls a function from outside any other's body, and so may a function the file adds.
  const named = (sql) => sourceProblems({ ...cleanupOf(V, file(sql)), since: SINCE }, repo, { history: false }).map((p) => p.why).join('\n');
  const prune = 'drop function public.control_clients_prune();';
  assert.match(named(prune), /control_clients_prune in the scheduled job noacg-prune-control-clients/);
  assert.equal(named(`select cron.unschedule('noacg-prune-control-clients');\n${prune}`), '');
  assert.match(named(`select cron.unschedule('noacg-prune-control-clients');\n${prune}\ncreate function public.control_zz() returns void language plpgsql as $$ begin perform public.control_clients_prune(); end $$;`), /in the database function control_zz\(\)/);
});

test('the build refuses a cleanup whose code is still there, and lets a narrowing wait for its proof', () => {
  // This checkout's code, with the fixture's history.
  const real = { ...repo, checkout: repository().checkout };
  const problems = (sql, options) => cleanupBuildProblems(V, file(sql), { repo: real, ...options }).map((p) => `${p.check}: ${p.why}`);
  assert.ok(problems('drop function public.control_output_seen(text);').some((w) => /build, now: still named: control_output_seen in src\/control\/hostedControl\.ts/.test(w)));
  assert.deepEqual(problems('revoke execute on function public.control_output_seen(text) from anon;'), []);
  assert.ok(problems('drop table public.control_clients cascade;').some((w) => /cannot be read/.test(w)));
  // Landed long ago, and a later file made the name again.
  assert.deepEqual(problems('drop function public.control_output_seen(text);', { landed: true }), []);
  // The replay keeps no columns, so a landed one is not asked about again.
  assert.deepEqual(problems('alter table public.control_shows drop column live_cue;', { landed: true }), []);
  // Landed too soon, it would hold what touches it for two weeks.
  const young = { ...real, landedAt: () => Date.now() / 1000 - DAY };
  assert.match(problems('revoke execute on function public.control_zz() from anon;', { repo: young }).join(), /reached main on .* may still be open/);
});

const catalog = objectCatalog(['create table public.control_x (id uuid primary key, n int);\ncreate table public.billing (id uuid primary key);']);
const pending = (version, sql, over = {}) => ({
  ...classifyMigration(version, 'm', sql), file: `${version}_m.sql`, objects: migrationObjects(sql, catalog), ...over,
});
const removal = (over) => pending('9996', file('alter table public.control_x drop column n;'), { needsAllow: false, ...over });
const quiet = await readQuietWindow(async () => []);
const busy = await readQuietWindow(async () => [{ id: 'show-1' }]);
const proven = new Map([['9996', []]]);
const unproven = new Map([['9996', [{ check: CHECKS.registry, why: 'output on build abc on production show-9' }]]]);

test('a cleanup waits for its proof even when no show is on air, and only what touches it waits with it', () => {
  const list = [removal(), pending('9997', 'alter table public.billing add column n int;'), pending('9998', 'update public.control_x set n = 0 where false;')];
  assert.ok(isCleanup(list[0]) && !isCleanup(list[1]));
  const hold = liveHold(list, { window: quiet, proofs: unproven });
  assert.deepEqual(hold.held.map((m) => m.version), ['9996', '9998']);
  assert.deepEqual(hold.apply.map((m) => m.version), ['9997']);
  assert.deepEqual(waitingForQuiet(hold), [], 'the dashboard promises nothing for the next window');
  // No answer is no proof.
  assert.deepEqual(liveHold([removal()], { window: quiet }).held.length, 1);
  // Proven, it applies at the next run with nobody acting, but still outside a show.
  assert.deepEqual(liveHold([removal()], { window: quiet, proofs: proven }).held, []);
  const waits = liveHold([removal()], { window: busy, proofs: proven });
  assert.deepEqual(waits.why.get('9996'), { live: true });
  assert.equal(waitingForQuiet(waits).length, 1);
  // The emergency path names it.
  assert.deepEqual(liveHold([removal()], { live: new Set(['9996']), window: busy, proofs: unproven }).held, []);
  // What only --allow accepts holds the file, never the others.
  assert.deepEqual(liveHold([removal({ needsAllow: true })], { window: quiet, proofs: proven }).why.get('9996'), { allow: true });
});

test('dropping a function holds only what names it, not what its body reached', () => {
  const texts = [
    'create table public.control_x (id uuid primary key, n int);',
    'create function public.control_f() returns void language plpgsql as $$ begin update public.control_x set n = 1; end $$;',
  ];
  const all = objectCatalog(texts);
  const drop = migrationObjects(file('drop function public.control_f();'), all);
  assert.deepEqual(touching(drop, migrationObjects('alter table public.control_x add column m int;', all)), []);
  assert.deepEqual(touching(drop, migrationObjects('create function public.g() returns void language sql as $$ select public.control_f() $$;', all)), ['control_f']);
  assert.deepEqual(touching(drop, migrationObjects(texts[1].replace('create', 'create or replace'), all)), ['control_f']);
});

test('only removals wait for a yes; any other finding on a cleanup is refused at once', () => {
  assert.ok(onlyRemoves(pending('9996', file('drop function public.control_output_seen(text);'))));
  assert.ok(!onlyRemoves(pending('9996', '-- live-path cleanup: x; unused since abcdef0\ndrop function public.control_output_seen(text);')), 'no timeouts');
});

test('a file that removes something under another kind needs the proof too', () => {
  const sql = `-- live-path change: fixture\n${TIMED}drop table public.control_clients;`;
  assert.ok(isCleanup(classifyMigration(V, 'm', sql)));
});

test('a cleanup in its two weeks alarms nobody; one missing only a yes, or stuck, does', () => {
  const now = Date.parse('2027-01-20T12:00:00Z');
  const daysAgo = (n) => new Date(now - n * DAY * 1000).toISOString();
  assert.ok(CLEANUP_ALARM_DAYS > PROOF_DAYS);
  assert.deepEqual(holdAlarms([removal()], daysAgo(PROOF_DAYS), now), []);
  assert.match(holdAlarms([removal()], daysAgo(CLEANUP_ALARM_DAYS + 1), now).join(), /cleanup 9996 held for more than 21 days/);
  assert.match(holdAlarms([removal()], null, now).join(), /more than 21 days/, 'an unknown start stays loud');
  assert.match(holdAlarms([removal()], daysAgo(1), now, new Map([['9996', { allow: true }]])).join(), /9996 removes something and is proven unused/);
  // Another live-path file held beside it keeps its own day.
  const other = pending('9997', `-- live-path add: x\n${TIMED}create table public.control_y (id uuid primary key);`);
  assert.match(holdAlarms([removal(), other], (m) => daysAgo(m === other ? 2 : 5), now).join(), /^held for more than 24 hours$/);
});

test('the report names the check, the client and what naming the file would skip', () => {
  const said = [];
  const real = console.error;
  console.error = (line) => said.push(line);
  try {
    assert.equal(reportHold(liveHold([removal()], { window: quiet, proofs: unproven }), { quiet, ref: 'prod', target: '', dryRun: false, since: new Date().toISOString() }), 0);
  } finally {
    console.error = real;
  }
  const text = said.join('\n');
  assert.match(text, /HELD: 9996_m\.sql .* waiting for proof that nothing uses what it removes:\n {4}runtime, registry: output on build abc on production show-9/);
  assert.match(text, /Naming it skips the proof/);
  assert.doesNotMatch(text, /productions were live/);
});

test('the command to paste leaves out a cleanup that is still in use, and what waits behind it', () => {
  const said = [];
  const real = console.error;
  console.error = (line) => said.push(line);
  try {
    const behind = pending('9997', 'update public.control_x set n = 0 where false;');
    const accepted = pending('9998', file('drop function public.control_output_seen(text);'), { needsAllow: true });
    const hold = liveHold([removal({ needsAllow: true }), behind, accepted], { window: quiet, proofs: new Map([...unproven, ['9998', []]]) });
    assert.deepEqual(hold.held.map((m) => m.version), ['9996', '9997', '9998']);
    reportHold(hold, { quiet, ref: 'prod', target: '', dryRun: true, since: new Date().toISOString() });
  } finally {
    console.error = real;
  }
  const text = said.join('\n');
  assert.match(text, /npm run db:push -- --allow 9998$/m);
  assert.doesNotMatch(text, /--live|Naming it skips/);
});

test('L14: after cleanups, production may be rolled back to the newest commit any of them names', () => {
  assert.deepEqual(rollbackFloor([short(SINCE), LATER], repo), [LATER]);
  assert.deepEqual(rollbackFloor([SIDE, LATER], repo).sort(), [SIDE, LATER].sort());
  const texts = new Map([['0200', file('select 1;')], ['0201', file('select 1;', short(LATER))], ['0202', '-- live-path add: x\nselect 1;']]);
  assert.match(rollbackLine(['0200', '0201', '0202'], { texts, repo }), new RegExp(`no further than ${LATER.slice(0, 9)}:`));
  assert.equal(rollbackLine(['0202'], { texts, repo }), null);
  assert.deepEqual(sourceProblems(cleanup({ takes: [] }), repo), [], 'a file that takes no name still needs its commit on main');
});
