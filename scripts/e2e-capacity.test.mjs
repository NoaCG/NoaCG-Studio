// guards: scripts/e2e-capacity.mjs, scripts/repair-wake.mjs, docs/work-specs/e2e-suite-budget/spec.md, scripts/configured-shards.mjs, scripts/growth-controls.mjs, scripts/job-tiers.json
// The capacity line: what counts as usage, when a change is warned or refused, how an exception
// covers it, and that an unmeasured spec in a partial report counts at the p90, never the median.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { EXCEPTION_MAX_DAYS, HARD_SHARE, MAIN_RUNNERS, WARN_SHARE, applyOfflineStop, assess, capacityMinutes, checkCitations, exceptionFor, finalVerdict, growthAssessment, landedSince, ownerKinds, parseExceptions, repoView, specAssessment, stackAdditions, stacksIn, summarize } from './e2e-capacity.mjs';
import { TIERS, assessTiers, landingDispatched, ledgerChanges, priceAdditions } from './growth-controls.mjs';
import { CONFIGURED_SHARDS, SELECTED_SHARDS, SELECTED_SHARD_MINUTES } from './configured-shards.mjs';
import { OWNER_KIND } from './repair-wake.mjs';
import CEILINGS from './growth-ceilings.json' with { type: 'json' };

// A table whose budget is easy to reason about: jobMinutes 0.42 and testFactor 1.01 give
// budgetMinutes 16.416 and, on 13 runners, a capacity of 213.40 table-minutes.
const overhead = { jobMinutes: 0.42, testFactor: 1.01, medianJobMinutes: 0.3, samples: 10 };
function table(total, n = 100) {
  const minutes = {};
  for (let i = 0; i < n; i++) minutes[`s${i}.spec.ts`] = total / n;
  return { source: {}, minutes, overhead };
}
const suiteOf = (t, extra = []) => [...Object.keys(t.minutes), ...extra].sort();

test('capacity is runners times the budget, and the lines sit where the spec says', () => {
  assert.equal(MAIN_RUNNERS, 13);
  assert.equal(WARN_SHARE, 0.85);
  assert.equal(HARD_SHARE, 0.95);
  assert.ok(Math.abs(capacityMinutes(table(100)) - 213.40) < 0.05);
});

test('below the warning line a change that adds a spec is ok, and the added minutes are reported', () => {
  const t = table(100);
  const r = assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], today: '2026-10-12' });
  assert.equal(r.status, 'ok');
  assert.equal(r.details[0].how, 'unmeasured - estimated at the median until the run reports');
  assert.ok(Math.abs(r.added - 1) < 1e-9, 'the median of a flat table is one minute');
});

test('between the lines every change is warned, whether or not it adds minutes', () => {
  const t = table(189);
  assert.equal(assess({ table: t, suite: suiteOf(t), today: '2026-10-12' }).status, 'warn');
  assert.equal(assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], today: '2026-10-12' }).status, 'warn');
});

test('above the hard line a change is refused only when it ADDS minutes without an exception', () => {
  const t = table(204);
  const quiet = assess({ table: t, suite: suiteOf(t), today: '2026-10-12' });
  assert.equal(quiet.status, 'warn', 'a change that adds nothing is never refused, whoever made it');
  const adds = assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], today: '2026-10-12' });
  assert.equal(adds.status, 'refuse');
  assert.match(adds.reason, /without a budget exception for new\.spec\.ts/);
  const edited = assess({ table: t, suite: suiteOf(t), changed: ['e2e/s1.spec.ts'], measured: { 's1.spec.ts': 1.0 }, today: '2026-10-12' });
  assert.equal(edited.status, 'warn', 'editing a spec without making it slower adds nothing');
  const faster = assess({ table: t, suite: suiteOf(t), changed: ['e2e/s1.spec.ts'], measured: { 's1.spec.ts': 0.2 }, today: '2026-10-12' });
  assert.ok(faster.after < faster.before + 1e-9, 'a spec made faster lowers the usage');
});

test('a valid exception covers the added spec; an expired or too-long one does not', () => {
  const t = table(204);
  const ex = (expires) => [{ spec: 'e2e/new.spec.ts', minutes: 2, protects: 'the saved graphic reopening', expires, from: 'docs/work-specs/x/spec.md' }];
  const covered = assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], exceptions: ex('2026-11-01'), today: '2026-10-12' });
  assert.equal(covered.status, 'warn');
  assert.equal(covered.details[0].exception.expires, '2026-11-01');
  assert.equal(assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], exceptions: ex('2026-10-11'), today: '2026-10-12' }).status, 'refuse', 'expired yesterday');
  assert.equal(assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], exceptions: ex('2026-12-31'), today: '2026-10-12' }).status, 'refuse', `longer than ${EXCEPTION_MAX_DAYS} days is not an exception`);
  assert.equal(exceptionFor(ex('2026-10-12'), 'e2e/new.spec.ts', '2026-10-12')?.expires, '2026-10-12', 'the expiry day itself still counts');
});

test('a partial report counts a changed spec it does not carry at the p90, never the median', () => {
  const minutes = {};
  for (let i = 0; i < 100; i++) minutes[`s${i}.spec.ts`] = i < 90 ? 0.5 : 5; // median 0.5, p90 5
  const t = { source: {}, minutes, overhead };
  const r = assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], measured: { 's1.spec.ts': 0.5 }, today: '2026-10-12' });
  assert.equal(r.details[0].now, 5);
  assert.match(r.details[0].how, /p90/);
  const estimate = assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], today: '2026-10-12' });
  assert.equal(estimate.details[0].now, 0.5, 'before any run the median stands in');
});

test('exception lines parse from the work spec section and nothing else', () => {
  const md = [
    '# Spec', '', '## Budget exceptions', '',
    '- e2e/editor-foo.spec.ts: 3.4 min, protects the saved graphic reopening as it was, expires 2026-11-10',
    '- `e2e/bar.spec.ts`: 1 min, protects the take, expires 2026-11-01',
    '- e2e/bad.spec.ts: three minutes, protects nothing, expires soon',
    '', '## Test maintenance', '', '- e2e/not-an-exception.spec.ts: 9 min, protects x, expires 2026-11-01',
  ].join('\n');
  assert.deepEqual(parseExceptions(md).map((e) => [e.spec, e.minutes, e.expires]), [['e2e/editor-foo.spec.ts', 3.4, '2026-11-10'], ['e2e/bar.spec.ts', 1, '2026-11-01']]);
  assert.deepEqual(parseExceptions('# nothing here'), []);
});

test('the summary keeps execution, runner minutes and wall clock apart', () => {
  const t = table(100);
  const r = assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], today: '2026-10-12' });
  const text = summarize(r, { runnerMinutes: 42.5, wallMinutes: 9.1 });
  assert.match(text, /Execution: 101\.0 of 213\.4 table-minutes/);
  assert.match(text, /Runner minutes of this run: 42\.5/);
  assert.match(text, /Wall clock of this run so far: 9\.1 min/);
  assert.match(text, /\| `new\.spec\.ts` \| - \| 1\.00 \| \+1\.00 \|/);
});

test('the repository view reads the base from git and the head from disk, so a newly started manual workflow is priced', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'repo-view-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const put = (f, text) => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), text); };
    const manual = 'on:\n  workflow_dispatch:\njobs:\n  a:\n    name: Manual\n';
    put('.github/workflows/m.yml', manual);
    put('.github/workflows/ci.yml', 'on:\n  pull_request:\njobs:\n  b:\n    steps:\n      - run: node scripts/kick.mjs\n');
    put('scripts/kick.mjs', 'console.log("nothing yet");\n');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD').trim();
    const view = () => repoView(base, root);
    assert.deepEqual(priceAdditions({ workflows: {}, estimates: CEILINGS.estimates, repo: view() }), [], 'nothing changed');
    put('scripts/kick.mjs', 'execSync("gh workflow run m.yml");\n');
    const repo = view();
    assert.deepEqual(Object.keys(repo.base.workflows).sort(), ['ci.yml', 'm.yml']);
    assert.match(repo.base.read('scripts/kick.mjs'), /nothing yet/);
    assert.deepEqual(priceAdditions({ workflows: {}, estimates: CEILINGS.estimates, repo }).map((i) => [i.id, i.perLanding]), [['job:m.yml/Manual', CEILINGS.estimates.newJobMinutes]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('on this repository, the landing procedure starts cloud-queue-merge.yml and nothing starts alarm-test.yml', () => {
  // Pins the one real route the dispatch search exists for (#2011): an edit that re-wraps or moves
  // the landing procedure's dispatch step must not make cloud-queue-merge.yml free.
  const started = landingDispatched(repoView('HEAD').head, CEILINGS.estimates);
  assert.ok(started.has('cloud-queue-merge.yml'), 'the landing procedure dispatches cloud-queue-merge.yml');
  assert.equal(started.has('alarm-test.yml'), false, 'alarm-test.yml runs only when a person asks');
});

// cf22 fix 2 rule 1: which refusals only the owner can move. Each case states its class by hand,
// on the real producers' output, so a reworded refusal cannot quietly change its class.
const fresh = { today: '2026-10-12' };
const adding = (total, o = {}) => { const t = table(total); return assess({ table: t, suite: suiteOf(t, ['new.spec.ts']), changed: ['e2e/new.spec.ts'], ...fresh, ...o }); };
const quietGrowth = (o = {}) => ({ status: 'ok', reasons: [], tiers: { tiers: {} }, stops: {}, ledger: [], ...o });

test('fix 2: the table is the owner\'s only when it was at its line before the change', () => {
  assert.deepEqual(ownerKinds({ result: adding(204), growth: quietGrowth() }), ['full:table'], 'already at 95%');
  const crossing = adding(202);
  assert.equal(crossing.status, 'refuse');
  assert.deepEqual(ownerKinds({ result: crossing, growth: quietGrowth() }), [], 'crossed by the change\'s own minutes: the agent\'s');
  // A stale table no longer has an 85% line (land-2 B1): at 85-95% nothing refuses, so no kind.
  assert.deepEqual(ownerKinds({ result: adding(182, { tableStale: true }), growth: quietGrowth() }), [], 'a stale table\'s line is 95%, like any other');
  assert.equal(adding(182, { tableStale: true }).status, 'warn');
});

test('fix 2: a tier is the owner\'s when full before the change or stopped; the agent\'s when the change crosses it', () => {
  const ok = adding(10);
  const tier = (o) => ({ status: 'refuse', line: 0.95, share: 0.5, ...o });
  assert.deepEqual(ownerKinds({ result: ok, growth: quietGrowth({ tiers: { tiers: { overhead: tier({ share: 0.95 }) } } }) }), ['full:overhead']);
  assert.deepEqual(ownerKinds({ result: ok, growth: quietGrowth({ tiers: { tiers: { overhead: tier({ share: 0.94 }) } } }) }), []);
  assert.deepEqual(ownerKinds({ result: ok, growth: quietGrowth({ tiers: { tiers: { graphics: tier({ share: 0.99 }) } }, stops: { graphics: 'G2' } }) }), ['stopped:graphics'], 'a stop, even over the line, is named as a stop');
  assert.deepEqual(ownerKinds({ result: ok, growth: quietGrowth({ tiers: { tiers: { backend: tier({ share: null }) } } }) }), [], 'no measurement is #2379\'s alarm, not here');
  assert.deepEqual(ownerKinds({ result: ok, growth: quietGrowth({ tiers: { tiers: { overhead: { status: 'warn', line: 0.95, share: 0.99 } } } }) }), [], 'a warning has no kind');
});

test('fix 2: added offline minutes are the owner\'s when the offline tier is stopped or already full', () => {
  const offline = (share) => quietGrowth({ tiers: { tiers: { offline: { status: 'warn', evidence: 'complete', line: 0.95, share, used: { perLanding: 100 * share, perDay: 100 * share }, ceiling: { perLanding: 100, perDay: 100 } } } } });
  const result = adding(100); // one added minute
  const full = applyOfflineStop(offline(0.97), result);
  assert.equal(full.status, 'refuse');
  assert.deepEqual(ownerKinds({ result, growth: full }), ['full:offline'], 'already at its line before the change');
  const crossed = applyOfflineStop(offline(0.945), result);
  assert.equal(crossed.status, 'refuse');
  assert.deepEqual(ownerKinds({ result, growth: crossed }), [], 'crossed by the change\'s own minutes');
  const stopped = applyOfflineStop({ ...offline(0.1), stops: { offline: 'O1' } }, result);
  assert.deepEqual(ownerKinds({ result, growth: stopped }), ['stopped:offline']);
});

test('fix 2: an unreviewed ceilings revision is the owner\'s; a ledger form error is the agent\'s', () => {
  const ok = adding(10);
  const base = JSON.parse(JSON.stringify(CEILINGS));
  const revision = (head, o) => ownerKinds({ result: ok, growth: quietGrowth({ ledger: ledgerChanges({ base, head, ...o }) }) });
  assert.deepEqual(revision({ ...base, revisions: [], estimates: { ...base.estimates, extra: 1 } }), ['revision'], 'the ceilings changed');
  assert.deepEqual(revision(base, { mainRunners: { base: 13, head: 14 } }), ['revision'], 'MAIN_RUNNERS raised');
  assert.deepEqual(revision(base, { shardCap: { base: 30, head: 40 } }), ['revision'], 'SHARD_CAP_MINUTES raised');
  const withEx = { ...base, exceptions: [{ id: 'E1', tier: 'overhead' }] };
  assert.notEqual(ledgerChanges({ base: withEx, head: base }).length, 0);
  assert.deepEqual(ownerKinds({ result: ok, growth: quietGrowth({ ledger: ledgerChanges({ base: withEx, head: base }) }) }), [], 'a removed entry is its author\'s to restore');
});

test('fix 2: the table is classed on its own verdict, before the growth verdict is merged in', () => {
  const covered = { ...adding(204), status: 'ok' }; // its addition covered by an exception
  const ledgerError = quietGrowth({ status: 'refuse', reasons: ['exception E9 was edited'], ledger: ['exception E9 was edited'] });
  const v = finalVerdict({ result: covered, growth: ledgerError });
  assert.equal(v.status, 'refuse');
  assert.equal(v.owner, '', 'the agent\'s to fix');
  // The table full before the change was the owner's refusal; since land-2c it lands and owes a repayment (C5).
  const full = finalVerdict({ result: adding(204), growth: quietGrowth() });
  assert.deepEqual([full.status, full.owner, full.repay.map((r) => r.tier)], ['repay', '', ['offline']]);
  assert.equal(finalVerdict({ result: { ...adding(204), status: 'warn' }, growth: quietGrowth({ status: 'warn', reasons: ['x'] }) }).owner, '', 'no refusal, no kind');
});

test('fix 2: every kind ownerKinds can name is one the repair check reads', () => {
  for (const t of TIERS) for (const k of [`full:${t}`, `stopped:${t}`]) assert.match(k, OWNER_KIND);
  for (const k of ['full:table', 'revision']) assert.match(k, OWNER_KIND);
});

test('fix 2: the edges: exactly at the line is full; an offline stop with no added minute is not this refusal', () => {
  assert.deepEqual(ownerKinds({ result: { status: 'refuse', before: 95, capacity: 100, line: 0.95, added: 1 }, growth: quietGrowth() }), ['full:table']);
  const t = table(10);
  const quiet = assess({ table: t, suite: suiteOf(t), ...fresh });
  const growth = quietGrowth({ stops: { offline: 'O1' }, tiers: { tiers: { overhead: { status: 'refuse', line: 0.95, share: 0.96 } } } });
  assert.deepEqual(ownerKinds({ result: quiet, growth }), ['full:overhead'], 'refused for the overhead tier alone');
});

// LANDING OUTRANKS COST (owner, 2026-11-12; cicd-followup land-2a). Phase 4 of live-publishing
// (#2408, run 43155577709) was refused for 0.4 "added" minutes that were an edit to
// e2e/production-data.spec.ts, a spec that existed but had no table row yet, while the offline
// tier read 122% on the week to 2026-11-11. An edit to an existing spec file is never growth.
test('an offline addition that takes the tier past 85% warns before the 95% line stops it', () => {
  const add = (used, added) => applyOfflineStop({ status: 'ok', reasons: [], stops: {}, tiers: { tiers: { offline: { status: 'ok', evidence: 'complete', line: 0.95, share: used / 100, used: { perLanding: used, perDay: 0 }, ceiling: { perLanding: 100, perDay: 1000 } } } } }, { added });
  const warned = add(80, 10);
  assert.equal(warned.status, 'warn');
  assert.match(warned.reasons.join(), /adds 10\.0 offline minute\(s\), taking the offline tier to 90% of its ceiling \(warned from 85%, stopped at 95%\)/);
  assert.equal(add(80, 5).status, 'warn', 'at the line');
  assert.deepEqual([add(80, 4).status, add(80, 4).reasons], ['ok', []], 'below it');
  assert.equal(add(80, 15).status, 'refuse');
  assert.equal(add(90, 0).status, 'ok', 'a change that adds nothing is not told so here');
});

test('a durations table dated later without a newer run is refused, and does not become a repayment', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'table-date-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    mkdirSync(path.join(root, 'scripts'));
    mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
    for (const f of ['growth-ceilings.json', 'e2e-capacity.mjs', 'e2e-durations.mjs']) writeFileSync(path.join(root, 'scripts', f), readFileSync(new URL(f, import.meta.url), 'utf8'));
    writeFileSync(path.join(root, 'scripts', 'e2e-durations.json'), JSON.stringify({ source: { run: '1', recordedAt: '2026-12-01' } }));
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const judge = (source) => growthAssessment({ base: git('rev-parse', 'HEAD').trim(), reportPath: null, table: { source }, today: '2026-12-20', root });
    const bumped = judge({ run: '1', recordedAt: '2026-12-20' });
    assert.equal(bumped.status, 'refuse');
    const verdict = finalVerdict({ result: { status: 'ok', reason: 'usage' }, growth: bumped });
    assert.deepEqual([verdict.status, verdict.owner], ['refuse', '']);
    assert.match(verdict.reason, /without a newer recording run/);
    assert.notEqual(judge({ run: '2', recordedAt: '2026-12-20' }).status, 'refuse', 'a real refresh');
    assert.notEqual(judge({ run: '1', recordedAt: '2026-12-01' }).status, 'refuse', 'an untouched table');
    writeFileSync(path.join(root, 'scripts', 'e2e-durations.json'), '<<<<<<< HEAD');
    git('commit', '-qam', 'broken table');
    assert.notEqual(judge({ run: '1', recordedAt: '2026-12-01' }).status, 'refuse', 'the repair of an unreadable table');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('land-2a: an edit to an existing spec is never refused, over the table line or a full offline tier', () => {
  const t = table(204); // 96% before anything changes
  const suite = suiteOf(t, ['production-data.spec.ts']); // on disk, no table row (as on 2026-11-12)
  const edit = { table: t, suite, changed: ['e2e/production-data.spec.ts'], edited: ['e2e/production-data.spec.ts'], ...fresh };
  const r = assess(edit);
  assert.equal(r.status, 'warn', 'over the line it warns, never refuses');
  assert.equal(r.added, 0, 'an edit adds no minutes to decide on');
  assert.equal(r.details[0].now, 2.04, 'it is still priced, at the median, so the usage stays visible');
  assert.match(r.details[0].how, /an edit to an existing spec, never refused/);
  assert.ok(Math.abs(r.after - r.before) < 1e-9, 'an unmeasured existing spec was already in the suite before the change');
  const ex = [{ spec: 'e2e/new.spec.ts', minutes: 2, protects: 'x', expires: '2026-10-20', from: 'docs/work-specs/x/spec.md' }];
  const mixed = assess({ ...edit, suite: suiteOf(t, ['production-data.spec.ts', 'new.spec.ts']), changed: ['e2e/production-data.spec.ts', 'e2e/new.spec.ts'], exceptions: ex });
  assert.equal(mixed.status, 'warn', 'the new spec has its exception, and the edit needs none');
  // On the offline tier too, only the new spec is priced: it alone fits under the 95% line, and
  // the edit's minutes on top would cross it.
  const sum = (items) => ({ tiers: { offline: { addedLanding: items.reduce((a, i) => a + i.perLanding, 0), addedDay: items.reduce((a, i) => a + i.perDay, 0) } } });
  const room = { status: 'ok', reasons: [], stops: {}, ledger: [], items: [], assessWith: sum, estimates: { runsPerLanding: { everyRun: 1 }, scheduledRunsPerDay: { offline: 0 } }, tiers: { tiers: { offline: { status: 'ok', evidence: 'complete', line: 0.95, share: 0.92, used: { perLanding: 92, perDay: 0 }, ceiling: { perLanding: 100, perDay: 1000 } } } } };
  assert.equal(applyOfflineStop(room, mixed, { paths: ['e2e/new.spec.ts', 'e2e/production-data.spec.ts'] }).status, 'warn', `92 + ${mixed.added} new minutes stays under 95; the edit is not priced`);
  const slower = assess({ ...edit, changed: ['e2e/s1.spec.ts'], edited: ['e2e/s1.spec.ts'], suite: suiteOf(t), measured: { 's1.spec.ts': 9 } });
  assert.equal(slower.status, 'warn', 'made slower by the edit, still not refused');
  assert.ok(slower.after > slower.before, 'the slower spec still shows in the usage line');
  const offline = { status: 'ok', reasons: [], stops: {}, ledger: [], estimates: { runsPerLanding: { everyRun: 4.75 }, scheduledRunsPerDay: { offline: 1 } }, tiers: { tiers: { offline: { status: 'warn', evidence: 'complete', line: 0.95, share: 1.22, used: { perLanding: 654.3, perDay: 191.5 }, ceiling: { perLanding: 535, perDay: 215 } } } } };
  assert.equal(applyOfflineStop(offline, r).status, 'ok', 'a full offline tier does not refuse an edit');
  assert.equal(finalVerdict({ result: r, growth: offline }).status, 'warn');
  // A new spec file is still growth worth a decision.
  const added = assess({ ...edit, edited: [] });
  assert.equal(added.status, 'refuse');
  assert.equal(applyOfflineStop(structuredClone(offline), added).status, 'refuse');
});

test('land-2a: only an added spec file is new; a modified one, or one renamed from an offline spec, is an edit', async () => {
  const { specChanges } = await import('./e2e-capacity.mjs');
  assert.equal(typeof specChanges, 'function');
  const dir = mkdtempSync(path.join(tmpdir(), 'e2e-capacity-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', windowsHide: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    mkdirSync(path.join(dir, 'e2e', 'configured'), { recursive: true });
    for (const f of ['e2e/old.spec.ts', 'e2e/moved.spec.ts', 'e2e/configured/back.spec.ts', 'e2e/gone.spec.ts']) writeFileSync(path.join(dir, f), `test('${f}', () => {});\n// ${'x'.repeat(200)}\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    writeFileSync(path.join(dir, 'e2e', 'old.spec.ts'), 'test("old, edited", () => {});\n');
    writeFileSync(path.join(dir, 'e2e', 'new.spec.ts'), 'test("new", () => {});\n');
    git('mv', 'e2e/moved.spec.ts', 'e2e/renamed.spec.ts');
    git('mv', 'e2e/configured/back.spec.ts', 'e2e/back.spec.ts');
    git('rm', '-q', 'e2e/gone.spec.ts');
    git('add', '.');
    git('commit', '-q', '-m', 'head');
    const { changed, edited } = specChanges('HEAD~1', dir);
    assert.deepEqual([...changed].sort(), ['e2e/back.spec.ts', 'e2e/new.spec.ts', 'e2e/old.spec.ts', 'e2e/renamed.spec.ts']);
    assert.deepEqual([...edited].sort(), ['e2e/old.spec.ts', 'e2e/renamed.spec.ts'], 'a configured spec moved into the offline suite is new offline cost');
    // The CLI's own path: an edit over a full table warns, the added spec beside it is still judged.
    const t = table(204);
    const suite = suiteOf(t, ['old.spec.ts', 'renamed.spec.ts', 'back.spec.ts', 'new.spec.ts']);
    const ex = (spec) => ({ spec, minutes: 3, protects: 'x', expires: '2026-10-20', from: 'docs/work-specs/x/spec.md' });
    const cli = specAssessment({ base: 'HEAD~1', cwd: dir, table: t, suite, exceptions: [ex('e2e/new.spec.ts'), ex('e2e/back.spec.ts')], ...fresh });
    assert.equal(cli.changed.length, 4);
    assert.equal(cli.result.status, 'warn', cli.result.reason);
    assert.ok(Math.abs(cli.result.added - 2 * 2.04) < 1e-9, 'only the two new files count');
    assert.equal(specAssessment({ base: 'HEAD~1', cwd: dir, table: t, suite, exceptions: [ex('e2e/new.spec.ts')], ...fresh }).result.status, 'refuse', 'back.spec.ts is new offline cost');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// #2172: a change to the configured stack count adds no spec and no job, yet every stack a run
// gains pays its setup on the backend tier. It is priced there and judged like an added spec.
const E = CEILINGS.estimates;
const side = (shards, quantum, selected = shards) => ({ shards, selected, quantum });
const backendAt = (perLanding) => ({ ...CEILINGS.measurement, windowEnd: '2026-12-08', tiers: { ...CEILINGS.measurement.tiers, backend: { perLanding, perDay: 10, evidence: 'complete' } } });
const judge = (items, perLanding) => assessTiers({ ceilings: CEILINGS, measurement: backendAt(perLanding), items, today: '2026-12-09', trustEvidence: true }).tiers.backend.status;
const full = 0.97 * CEILINGS.tiers.backend.perLanding;
const room = 0.4 * CEILINGS.tiers.backend.perLanding;

test('#2172: the stack constants are read from configured-shards.mjs as the gate sees them', () => {
  assert.deepEqual(stacksIn(readFileSync(new URL('./configured-shards.mjs', import.meta.url), 'utf8')), side(CONFIGURED_SHARDS, SELECTED_SHARD_MINUTES, SELECTED_SHARDS));
  assert.deepEqual(stacksIn('export const CONFIGURED_SHARDS = 4;\nexport const SELECTED_SHARD_MINUTES = 10;'), side(4, 10), 'an older file has one count for both');
});

test('#2172: raising the stack count is priced, refused past the backend line and passes with room', () => {
  const finer = stackAdditions({ base: side(4, 10), head: side(4, 5), estimates: E });
  assert.equal(finer.length, 1);
  assert.equal(finer[0].tier, 'backend');
  // A 20-minute selection held 2 stacks and now holds 4; a full run still holds 4.
  assert.ok(Math.abs(finer[0].perLanding - E.backendStackSetupMinutes * E.prRunsPerLanding * 2) < 1e-9);
  assert.equal(finer[0].perDay, 0, 'the scheduled full runs keep their four stacks');
  const more = stackAdditions({ base: side(4, 10), head: side(6, 10), estimates: E });
  assert.ok(Math.abs(more[0].perLanding - E.backendStackSetupMinutes * 2 * (E.runsPerLanding.backend + E.prRunsPerLanding)) < 1e-9);
  assert.ok(Math.abs(more[0].perDay - E.backendStackSetupMinutes * 2 * E.scheduledRunsPerDay.backend) < 1e-9);
  // Only the selection's count: every PR run pays, the full runs do not.
  const selection = stackAdditions({ base: side(4, 10), head: side(4, 10, 6), estimates: E });
  assert.ok(Math.abs(selection[0].perLanding - E.backendStackSetupMinutes * E.prRunsPerLanding * 2) < 1e-9);
  assert.equal(selection[0].perDay, 0);
  // Only the full run's count: the PR runs do not pay.
  const fullOnly = stackAdditions({ base: side(4, 10, 6), head: side(6, 10, 6), estimates: E });
  assert.ok(Math.abs(fullOnly[0].perLanding - E.backendStackSetupMinutes * E.runsPerLanding.backend * 2) < 1e-9);
  for (const items of [finer, more, selection, fullOnly]) {
    assert.equal(judge(items, full), 'refuse');
    assert.equal(judge(items, room), 'ok');
  }
  const r = finalVerdict({ result: adding(10), growth: quietGrowth({ status: 'refuse', reasons: ['backend'], tiers: { tiers: { backend: { status: 'refuse', line: 0.95, share: 0.97, why: 'x' } } } }) });
  assert.deepEqual([r.status, r.repay.map((x) => x.tier)], ['repay', ['backend']], 'refused for cost exactly like an added spec');
});

test('#2172: lowering the stack count, or leaving it, prices nothing', () => {
  assert.deepEqual(stackAdditions({ base: side(4, 10), head: side(3, 10), estimates: E }), []);
  assert.deepEqual(stackAdditions({ base: side(4, 10), head: side(4, 20), estimates: E }), []);
  assert.deepEqual(stackAdditions({ base: side(4, 10), head: side(4, 10), estimates: E }), []);
  assert.deepEqual(stackAdditions({ base: side(4, 10), head: side(NaN, 10), estimates: E }), [], 'an unreadable side prices nothing');
  assert.notEqual(judge([], full), 'refuse', 'a tier past its line warns a change that adds nothing to it');
});

test('#2172: the gate itself prices a stack change in configured-shards.mjs, and an unrelated edit to it prices nothing', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'stack-change-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const put = (f, text) => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), text); };
    const real = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const f of ['scripts/growth-ceilings.json', 'scripts/e2e-capacity.mjs', 'scripts/e2e-durations.mjs']) put(f, real(f));
    put('.github/workflows/ci.yml', 'on:\n  pull_request:\njobs:\n  b:\n    steps:\n      - run: true\n');
    const shardsFile = real('scripts/configured-shards.mjs');
    put('scripts/configured-shards.mjs', shardsFile);
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD').trim();
    const report = path.join(root, 'growth-report.json');
    const gate = (perLanding) => {
      writeFileSync(report, JSON.stringify({ generatedAt: '2026-12-08T00:00:00Z', measurement: backendAt(perLanding) }));
      return growthAssessment({ base, reportPath: report, table: { source: { recordedAt: '2026-12-08' } }, today: '2026-12-09', root });
    };
    const edit = (text) => { put('scripts/configured-shards.mjs', text); git('commit', '-qam', 'edit'); };
    edit(`${shardsFile}\n// a comment\n`);
    assert.deepEqual(gate(full).items, [], 'an unrelated edit prices nothing');
    edit(shardsFile.replace(/SELECTED_SHARD_MINUTES = \d+;/, `SELECTED_SHARD_MINUTES = ${SELECTED_SHARD_MINUTES / 2};`));
    assert.deepEqual(gate(full).items.map((i) => i.id), ['stacks:scripts/configured-shards.mjs']);
    assert.equal(gate(full).tiers.tiers.backend.status, 'refuse');
    assert.equal(gate(full).status, 'refuse');
    assert.equal(gate(room).tiers.tiers.backend.status, 'ok');
    edit(shardsFile.replace(/CONFIGURED_SHARDS = \d+;/, `CONFIGURED_SHARDS = ${CONFIGURED_SHARDS - 1};`));
    assert.deepEqual(gate(full).items, [], 'lowering the count is never refused');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('#1885: a new record that cites a run or comment GitHub does not have is refused; one that could not be looked up is named', () => {
  const link = 'https://github.com/NoaCG/NoaCG-Studio/issues/7#issuecomment-11';
  const gh = (args) => {
    const route = args.at(-1);
    if (route.endsWith('actions/runs/1')) return '{"id":1}';
    if (route.endsWith('issues/comments/11')) return JSON.stringify({ html_url: link });
    if (route.endsWith('issues/comments/12')) return JSON.stringify({ html_url: link.replace('issues/7', 'issues/8').replace('11', '12') });
    throw Object.assign(new Error('Command failed'), { stderr: route.endsWith('runs/2') ? 'gh: Not Found (HTTP 404)' : 'gh: rate limit (HTTP 403)' });
  };
  assert.deepEqual(checkCitations([{ what: 'x', runs: ['1'], reviewed: link }], gh), { missing: [], unread: [] });
  assert.deepEqual(checkCitations([{ what: 'x', runs: ['1', '2'] }], gh), { missing: ['x cites run 2'], unread: [] });
  assert.deepEqual(checkCitations([{ what: 'x', runs: ['3'] }], gh), { missing: [], unread: ['x cites run 3'] });
  assert.match(checkCitations([{ what: 'x', reviewed: link.replace('11', '12') }], gh).missing[0], /a comment on another page/);
});

test('#1885: the gate checks a new exception, shows it on its own, and takes off the room earlier landings used', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'exception-gate-'));
  try {
    const git = (args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } });
    const put = (f, text) => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), text); };
    const commit = (day) => { git(['add', '-A']); const at = `${day}T12:00:00Z`; git(['commit', '-qm', day], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }); return git(['rev-parse', 'HEAD']).trim(); };
    for (const f of ['scripts/e2e-capacity.mjs', 'scripts/e2e-durations.mjs', 'scripts/job-tiers.json']) put(f, readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
    const ledger = (exceptions) => put('scripts/growth-ceilings.json', JSON.stringify({ ...CEILINGS, exceptions }));
    const spec = (n) => put(`e2e/configured/${n}.spec.ts`, `// ${n} `.repeat(20)); // not empty: git reads two empty files as a rename
    put('.github/workflows/ci.yml', 'on:\n  pull_request:\njobs:\n  b:\n    name: B\n');
    git(['init', '-q']);
    ledger([]);
    spec('covered');
    spec('third');
    const before = commit('2026-12-01');
    const link = 'https://github.com/NoaCG/NoaCG-Studio/issues/7#issuecomment-11';
    const ex = { id: 'e', tier: 'backend', covers: ['spec:e2e/configured/covered.spec.ts', 'spec:e2e/configured/later.spec.ts', 'spec:e2e/configured/third.spec.ts'], perLanding: 9, perDay: 9, owner: 'o', reviewed: link, from: '2026-12-09', expires: '2026-12-20' };
    const report = path.join(root, '..', `${path.basename(root)}.json`);
    const gate = (base, gh) => {
      const full = (t) => ({ perLanding: t.perLanding / 2, perDay: t.perDay / 2, evidence: 'complete' });
      writeFileSync(report, JSON.stringify({ generatedAt: '2026-12-08T00:00:00Z', measurement: { windowEnd: '2026-12-08', landings: 9, tiers: Object.fromEntries(Object.entries(CEILINGS.tiers).map(([k, t]) => [k, full(t)])), jobs: {} } }));
      return growthAssessment({ base, reportPath: report, table: { source: { recordedAt: '2026-12-08' } }, today: '2026-12-09', root, gh });
    };
    spec('later');
    ledger([ex]);
    commit('2026-12-09');
    const found = gate(before, () => JSON.stringify({ html_url: link }));
    assert.notEqual(found.status, 'refuse', found.reasons.join('; '));
    assert.match(found.notices.join('; '), /adds budget exception\(s\) e/);
    const gone = gate(before, () => { throw Object.assign(new Error('x'), { stderr: 'HTTP 404' }); });
    assert.equal(gone.status, 'refuse');
    assert.equal(gone.recordRefusal, true, 'never a repayment');
    // The next change adds another covered spec: the one that landed used its part of the room.
    git(['mv', 'e2e/configured/third.spec.ts', 'e2e/third.spec.ts']);
    const moved = commit('2026-12-09');
    git(['mv', 'e2e/third.spec.ts', 'e2e/configured/third.spec.ts']);
    commit('2026-12-09');
    const none = () => { throw new Error('nothing new to look up'); };
    const next = gate(moved, none);
    const cost = next.items.reduce((n, i) => n + i.perLanding, 0);
    assert.ok(cost > 0);
    assert.ok(Math.abs(next.tiers.tiers.backend.addedLanding - (cost - (ex.perLanding - cost))) < 1e-9, 'one allowance, spent once');
    // An offline spec that landed is priced too, at the table's minutes or their median.
    put('e2e/off.spec.ts', '// off '.repeat(20));
    put('e2e/new.spec.ts', '// new '.repeat(20));
    const off = commit('2026-12-09');
    const spent = landedSince({ since: '2026-12-08T00:00:00Z', base: off, root, estimates: CEILINGS.estimates, table: { minutes: { 'off.spec.ts': 3, 'x.spec.ts': 1, 'y.spec.ts': 1 } } }).filter((i) => i.tier === 'offline');
    // What landed before the measurement ended, on its last day too, is in the measured cost.
    assert.deepEqual(landedSince({ since: '2026-12-09T13:00:00Z', base: off, root, estimates: CEILINGS.estimates }), []);
    assert.deepEqual(spent.map((i) => [i.id, i.perLanding / CEILINGS.estimates.runsPerLanding.everyRun]).sort(), [['spec:e2e/new.spec.ts', 1], ['spec:e2e/off.spec.ts', 3]]);
    rmSync(report, { force: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
