// guards: scripts/held-retry.mjs, scripts/migration-notices.mjs, scripts/db-push.mjs, .github/workflows/held-retry.yml, .github/workflows/post-land.yml
// The 30-minute retry of held migrations (L7, AC-9 of docs/work-specs/live-safe-migrations/spec.md;
// #3089). The decision is pure: whether a tick pushes (something held or not), what the push then
// does (quiet: applies; busy: holds and reports), and when a held file's alarm turns a run red.
// No network: GitHub is a fake, the quiet window is a fixture.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { alarmKey, holdAlarms, liveHold, migrationObjects, objectCatalog, readQuietWindow, reportHold, retryNotice, standingAlarms } from './db-push.mjs';
import { RETRY_TITLE, SETTLED_TITLE } from './migration-notices.mjs';
import { DECISION_TITLE, GATE_JOB, MIGRATE_JOB, decide, previousState, readAndDecide, retryLines, stateOf } from './held-retry.mjs';

const SETTLED = { title: SETTLED_TITLE, message: 'nothing for a later run to retry' };
const pushed = (conclusion, annotations) => ({ migrate: { conclusion, annotations } });

const quiet = () => readQuietWindow(async () => []);
const onAir = () => readQuietWindow(async () => [{ id: 'show-1' }]);
const BASE = 'create table public.control_x (id uuid primary key, n int);';
const TEXT = {
  '0136': 'alter table public.control_x add column m int;',
  '0137': 'update public.control_x set n = 0 where false;',
};
const catalog = objectCatalog([BASE, ...Object.values(TEXT)]);
const file = (version, live) => ({ version, name: `m${version}`, file: `${version}_m.sql`, livePath: { is: live, declared: 'fixture' }, objects: migrationObjects(TEXT[version], catalog) });
const RECENT = new Date(Date.now() - 3_600_000).toISOString();
const OLD = new Date(Date.now() - 30 * 3_600_000).toISOString();

/** Run reportHold as Actions would, returning its exit code and the annotations it printed. */
function report(hold, window, { standing = [], since = RECENT, ref = 'prod', dryRun = false, retry = true } = {}) {
  const out = [];
  const [log, error, gha] = [console.log, console.error, process.env.GITHUB_ACTIONS];
  console.log = (line) => out.push(line);
  console.error = () => {};
  process.env.GITHUB_ACTIONS = 'true';
  try {
    const status = reportHold(hold, { quiet: window, ref, target: '', dryRun, standing, since, retry });
    const annotations = out.map((line) => /^::(\w+) title=([^:]+)::(.*)$/.exec(line)).filter(Boolean).map(([, level, title, message]) => ({ annotation_level: level === 'error' ? 'failure' : level, title, message }));
    return { status, annotations };
  } finally {
    console.log = log;
    console.error = error;
    if (gha === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = gha;
  }
}

test('AC-9: a file held on a landing applies at the next scheduled run once the window is quiet, with no landing between', async () => {
  const pending = [file('0136', true), file('0137', true)];
  // The landing: a show is on air, so 0136 and 0137 are held, the run says so, and nothing is red yet.
  const busy = await onAir();
  const landing = report(liveHold(pending, { window: busy }), busy);
  assert.equal(landing.status, 0);
  // The tick after it reads that run and pushes.
  const tick = decide({ state: previousState([pushed('success', landing.annotations)]), landingBusy: false });
  assert.equal(tick.run, true);
  // The tick's push, on a quiet window, applies both, in number order.
  const applied = liveHold(pending, { window: await quiet() });
  assert.deepEqual(applied.apply.map((m) => m.version), ['0136', '0137']);
  assert.deepEqual(applied.held, []);
  // That push leaves only the settled line, so the tick after it does nothing.
  assert.equal(decide({ state: previousState([pushed('success', [SETTLED]), pushed('success', landing.annotations)]), landingBusy: false }).run, false);
});

test('on a busy window a scheduled run holds and reports exactly as a landing does', async () => {
  const busy = await onAir();
  const hold = liveHold([file('0136', true), file('0137', false)], { window: busy });
  assert.deepEqual(hold.held.map((m) => m.version), ['0136', '0137'], 'an ordinary file that touches it waits with it');
  const first = report(hold, busy);
  assert.equal(first.status, 1, 'an ordinary file waiting needs a person: red at once');
  assert.ok(first.annotations.some((a) => a.annotation_level === 'failure' && a.title === 'Live-path migration held' && /Needs a person/.test(a.message)));
  const line = retryLines(first.annotations);
  assert.deepEqual(line, [{ ref: 'prod', why: 'held', held: ['0136', '0137'], alarm: alarmKey(hold.held, holdAlarms(hold.held, RECENT)) }]);
  // After a push that FAILED, the hold is still reported for a person, but nothing asks to be retried:
  // a broken file would only fail again every 30 minutes.
  const failed = report(hold, busy, { retry: false });
  assert.ok(failed.annotations.some((a) => a.title === 'Live-path migration held'));
  assert.deepEqual(retryLines(failed.annotations), []);
});

test('the alarm turns a run red when it is raised or changes, not again on every tick', async () => {
  const busy = await onAir();
  const young = liveHold([file('0136', true)], { window: busy });
  // A young hold of a live-path file only: a warning, retried, never red.
  const quietHold = report(young, busy);
  assert.equal(quietHold.status, 0);
  assert.equal(decide({ state: stateOf({ conclusion: 'success', annotations: quietHold.annotations }), landingBusy: false }).standing.length, 0);
  // It crosses a day on a tick with no landing: red on that tick, as a landing would be.
  const crossed = report(young, busy, { since: OLD });
  assert.equal(crossed.status, 1);
  // The next tick passes that alarm as standing: reported as a warning that still says it needs a person.
  const standing = decide({ state: stateOf({ conclusion: 'failure', annotations: crossed.annotations }), landingBusy: false }).standing;
  assert.equal(standing.length, 1);
  const again = report(young, busy, { since: OLD, standing });
  assert.equal(again.status, 0);
  const held = again.annotations.find((a) => a.title === 'Live-path migration held');
  assert.equal(held.annotation_level, 'warning');
  assert.match(held.message, /Needs a person: .*Raised by an earlier run and still standing/);
  // ...and it carries the alarm on, so the tick after that stays quiet too.
  assert.deepEqual(retryLines(again.annotations)[0].alarm, standing[0].alarm);
  // A changed alarm (an ordinary file joins) is red at once, standing or not.
  const joined = liveHold([file('0136', true), file('0137', false)], { window: busy });
  assert.equal(report(joined, busy, { since: OLD, standing }).status, 1);
  // The same alarm on ANOTHER project is not standing there.
  assert.equal(report(young, busy, { since: OLD, standing, ref: 'staging' }).status, 1);
  // A landing passes no standing alarms, so it stays red as before.
  assert.equal(report(young, busy, { since: OLD }).status, 1);
});

test('standing alarms come only from a well-formed list', () => {
  assert.deepEqual(standingAlarms(''), []);
  assert.deepEqual(standingAlarms('not json'), []);
  assert.deepEqual(standingAlarms('{"ref":"prod"}'), []);
  assert.deepEqual(standingAlarms('[{"ref":"prod","alarm":"a"},{"ref":"x"}]'), [{ ref: 'prod', alarm: 'a' }]);
});

test('pending or not: what the newest run that says anything decides the tick', () => {
  const line = (o) => ({ title: RETRY_TITLE, message: retryNotice(o).split('::').pop() });
  const lock = line({ ref: 'prod', why: 'lock', held: ['0136'] });
  const down = line({ ref: 'prod', why: 'unreachable' });
  const decided = (reason) => ({ conclusion: 'success', annotations: [{ title: DECISION_TITLE, message: JSON.stringify({ run: false, reason }) }] });
  // A lock it could not get, or a project that did not answer: retried, with no alarm to carry.
  assert.deepEqual(stateOf({ conclusion: 'failure', annotations: [lock] }), { pending: true, standing: [], why: 'the last push left work to retry (prod: lock 0136)' });
  assert.equal(stateOf({ conclusion: 'failure', annotations: [down] }).pending, true);
  // A refusal or a failed push ends settled: it needs a person, not a retry every 30 minutes.
  assert.equal(stateOf({ conclusion: 'failure', annotations: [{ title: 'Migrations not applied', message: 'x' }, SETTLED] }).pending, false);
  // post-land with no token never ran db-push, and never will.
  assert.equal(stateOf({ conclusion: 'success', annotations: [{ title: 'Migrations', message: 'no token in the production environment' }] }).pending, false);
  // A failure before db-push ran (setup-cli, npm) says nothing: look further back.
  assert.equal(previousState([pushed('failure', []), pushed('success', [lock])]).pending, true);
  // A tick whose gate found nothing held: nothing, without reading further back.
  assert.equal(previousState([{ migrate: { conclusion: 'skipped' }, gate: decided('nothing') }, pushed('success', [lock])]).pending, false);
  // A tick that stood down for a landing, or whose gate failed, says nothing: look further back.
  assert.equal(previousState([{ migrate: { conclusion: 'skipped' }, gate: decided('busy') }, pushed('success', [lock])]).pending, true);
  assert.equal(previousState([{ migrate: { conclusion: 'skipped' }, gate: { annotations: [] } }, pushed('success', [lock])]).pending, true);
  // Cancelled, unfinished or missing: look further back.
  assert.equal(previousState([null, pushed('cancelled'), pushed(null), pushed('success', [lock])]).pending, true);
  // Nothing says: retry rather than stop.
  assert.equal(previousState([]).pending, true);
  // A line the retry cannot read still counts as work.
  assert.equal(stateOf({ conclusion: 'success', annotations: [{ title: RETRY_TITLE, message: '{oops' }] }).pending, true);
});

/** A fake `gh api` over runs, jobs and annotations. */
function fakeApi({ landings = [], ticks = [], jobs = {}, annotations = {} }) {
  const calls = [];
  const api = (path) => {
    calls.push(path);
    if (path.includes('/post-land.yml/runs')) return { workflow_runs: landings };
    if (path.includes('/held-retry.yml/runs')) return { workflow_runs: ticks };
    const job = /runs\/(\d+)\/jobs/.exec(path);
    if (job) return { jobs: jobs[job[1]] ?? [] };
    const ann = /check-runs\/(\d+)\/annotations/.exec(path);
    if (ann) return annotations[ann[1]] ?? [];
    throw new Error(`unexpected ${path}`);
  };
  return { api, calls };
}

test('the tick reads GitHub: newest run by start first, a landing in flight wins, an error retries', () => {
  const held = [{ title: RETRY_TITLE, message: JSON.stringify({ ref: 'prod', why: 'held', held: ['0136'], alarm: null }) }];
  const landing = { id: 1, status: 'completed', created_at: '2026-12-07T10:10:00Z', updated_at: '2026-12-07T10:15:00Z' };
  const tick = { id: 2, status: 'completed', created_at: '2026-12-07T10:05:00Z', updated_at: '2026-12-07T10:05:30Z' };
  const world = {
    landings: [landing],
    ticks: [{ id: 9, status: 'in_progress', created_at: '2026-12-07T10:30:00Z' }, tick],
    jobs: {
      1: [{ id: 11, name: MIGRATE_JOB, conclusion: 'success' }],
      2: [{ id: 20, name: GATE_JOB, conclusion: 'success' }, { id: 21, name: MIGRATE_JOB, conclusion: 'skipped' }],
    },
    annotations: { 11: held, 20: [{ title: DECISION_TITLE, message: '{"run":false,"reason":"nothing"}' }] },
  };
  // The landing started after the tick, so its hold decides.
  const { api, calls } = fakeApi(world);
  assert.equal(readAndDecide('o/r', { api, self: 9 }).run, true);
  assert.ok(!calls.some((c) => c.includes('runs/2/jobs')), 'stops at the first run that says something');
  // A re-run of an old landing moves its updated_at, not its start: a later tick that found nothing still decides.
  tick.created_at = '2026-12-07T10:20:00Z';
  landing.updated_at = '2026-12-07T11:00:00Z';
  assert.equal(readAndDecide('o/r', { api: fakeApi(world).api, self: 9 }).run, false);
  // A landing's post-land queued or running: this tick leaves it to that run.
  const busy = readAndDecide('o/r', { api: fakeApi({ ...world, landings: [{ id: 3, status: 'queued' }, landing] }).api });
  assert.deepEqual([busy.run, busy.reason], [false, 'busy']);
  // GitHub does not answer: retry.
  const decision = readAndDecide('o/r', { api: () => { throw new Error('HTTP 502'); } });
  assert.equal(decision.run, true);
  assert.match(decision.why, /HTTP 502/);
});

test('a tick started by hand is read like a scheduled one, and only main pushes', () => {
  const held = [{ title: RETRY_TITLE, message: JSON.stringify({ ref: 'prod', why: 'held', held: ['0132'], alarm: null }) }];
  const world = {
    ticks: [{ id: 5, event: 'workflow_dispatch', status: 'completed', created_at: '2026-12-07T13:10:00Z' }],
    jobs: { 5: [{ id: 50, name: GATE_JOB, conclusion: 'success' }, { id: 51, name: MIGRATE_JOB, conclusion: 'success' }] },
    annotations: { 51: held },
  };
  const { api, calls } = fakeApi(world);
  assert.equal(readAndDecide('o/r', { api }).reason, 'pending', 'the dispatched run\'s hold carries over');
  const listing = calls.find((c) => c.includes('/held-retry.yml/runs'));
  assert.match(listing, /branch=main/);
  assert.doesNotMatch(listing, /event=/, 'listed by branch, never by event, so dispatched ticks count');

  const retry = readFileSync(new URL('../.github/workflows/held-retry.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(retry, /^on:\n(?: [^\n]*\n)*? {2}workflow_dispatch: \{\}\n/m, 'a person or agent can start a tick');
  assert.match(retry, new RegExp(`held:\\n\\s+name: ${GATE_JOB}\\n\\s+if: \\$\\{\\{ github\\.ref == 'refs/heads/main' \\}\\}\\n`), 'a dispatch from a branch never pushes its migrations');
  assert.doesNotMatch(retry, /always\(\)|!cancelled\(\)/, 'migrate never runs past a skipped gate');
  assert.match(retry, /^concurrency:\n\s+group: held-retry-\$\{\{ github\.ref \}\}\n/m, 'a branch dispatch cannot replace a pending tick on main');
});

/** The `run: |` block of the step named `name`, as text. */
function runBlock(source, name) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, `step "${name}" exists`);
  const run = lines.findIndex((l, i) => i > at && /^\s+run: \|$/.test(l));
  const indent = /^\s*/.exec(lines[run])[0].length;
  const body = [];
  for (const l of lines.slice(run + 1)) {
    if (l.trim() && /^\s*/.exec(l)[0].length <= indent) break;
    body.push(l);
  }
  return body.join('\n').trimEnd();
}

test('the scheduled push is post-land\'s push, word for word, every 30 minutes, only while something is held', () => {
  const retry = readFileSync(new URL('../.github/workflows/held-retry.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const postLand = readFileSync(new URL('../.github/workflows/post-land.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  for (const step of ['Push what production and staging are missing', 'Ask the advisors about what just applied']) {
    assert.equal(runBlock(retry, step), runBlock(postLand, step), `"${step}" is the same in both`);
  }
  assert.match(retry, /schedule:\n(?:\s+#[^\n]*\n)*\s+- cron: '(\d+),(\d+) \* \* \* \*'/);
  const [, a, b] = /- cron: '(\d+),(\d+) /.exec(retry);
  assert.equal(Number(b) - Number(a), 30, 'twice an hour, 30 minutes apart');
  assert.match(retry, new RegExp(`held:\\n\\s+name: ${GATE_JOB}\\n`));
  assert.match(retry, /migrate:\n\s+name: Apply migrations\n\s+needs: held\n\s+if: \$\{\{ needs\.held\.outputs\.run == 'true' \}\}/);
  assert.match(retry, /concurrency:\n\s+group: post-land\n\s+cancel-in-progress: false/, 'never pushes beside a landing');
  assert.match(retry, /HOLD_ALARM_STANDING: \$\{\{ needs\.held\.outputs\.standing \}\}/);
  assert.match(retry, /- name: Push what production and staging are missing\n\s+id: push\n/);
  assert.match(retry, /if: \$\{\{ \(success\(\) \|\| failure\(\)\) && steps\.push\.outputs\.applied == 'true' \}\}/, 'the advisors only after the tick applied something');
  assert.match(postLand, /^concurrency:\n\s+group: post-land\n/m, 'post-land keeps the group the retry shares');
  assert.doesNotMatch(postLand, /HOLD_ALARM_STANDING|schedule:/, 'a landing raises its alarm every time');
});

test('in Actions every db-push run ends with one line the retry reads, and --json output stays clean', () => {
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./db-push.mjs', import.meta.url)), '--no-such-flag', ...args], {
    encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, GITHUB_ACTIONS: 'true' },
  });
  // An ending that asks for no retry (here: refused before reading anything) says it is settled.
  const settled = run();
  assert.equal(settled.status, 2);
  assert.match(settled.stdout, new RegExp(`^::notice title=${SETTLED_TITLE}::`, 'm'));
  // With --json, stdout carries no notices at all.
  assert.doesNotMatch(run('--json').stdout, /::notice/);
});
