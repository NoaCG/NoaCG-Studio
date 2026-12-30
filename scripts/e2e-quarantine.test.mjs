// The quarantine's rules, pinned: what enters, what leaves, how passes are counted off the commit
// statuses quarantine.yml posts, and that the stored shape survives a round trip. All pure - the
// store on disk is exercised only through the serializer, and the status history through an
// injected `gh`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { coverageGaps, incidentIssueAction, incidentIssueBody, proofFlakeTitle, proofsForEntry, quarantineIncidents, readCoverageProofs, reportProofFlake, splitProofs } from './e2e-quarantine.mjs';

import {
  RELEASE_AFTER,
  STORE_PATH,
  STALE_AFTER_DAYS,
  STORE_VERSION,
  staleEntries,
  staleIssueBody,
  consecutivePasses,
  dueForRelease,
  emptyStore,
  enter,
  matrixOf,
  passHistories,
  postVerdict,
  UNPOSTED_FAILURE_STEP,
  quarantinedSpecs,
  branchFor,
  queueStoreChange,
  runCreatedAt,
  readStore,
  release,
  serializeStore,
  slugOf,
  statusContext,
} from './e2e-quarantine.mjs';
import { editedSpecs, planIdentity, specFilterArg, specPath } from './e2e-spec-names.mjs';
import { proofSpecs as coverageProofs } from './template-coverage.mjs';

const A = 'e2e/anim-engine.spec.ts';
const B = 'e2e/import-svg.spec.ts';

test('entering records the date, the run and a count; a spec already in is left as it was', () => {
  const first = enter(emptyStore(), [A, 'import-svg.spec.ts'], { date: '2026-09-06', run: 'https://run/1' });
  assert.deepEqual(first.entered, [A, B]);
  assert.deepEqual(first.store.specs[A], { since: '2026-09-06', count: 1, run: 'https://run/1' });
  assert.equal(first.store.specs[B].count, 1, 'a bare planner name is stored under its e2e/ path');
  const again = enter(first.store, [A], { date: '2026-09-07', run: 'https://run/2' });
  assert.deepEqual(again.entered, []);
  assert.deepEqual(again.store.specs[A], first.store.specs[A]);
});

test('a released spec that comes back carries its count up by one', () => {
  const { store: inOnce } = enter(emptyStore(), [A], { date: '2026-09-01', run: 'r1' });
  const { store: out, released } = release(inOnce, A, { date: '2026-09-05' });
  assert.equal(released, true);
  assert.deepEqual(quarantinedSpecs(out), []);
  assert.deepEqual(out.released[A], { count: 1, last: '2026-09-05' });
  const { store: back } = enter(out, [A], { date: '2026-09-06', run: 'r2' });
  assert.equal(back.specs[A].count, 2);
  assert.equal(back.released[A], undefined);
  assert.equal(release(emptyStore(), A).released, false, 'releasing what is not there is a no-op');
});

test('passes are counted newest first, a commit without the status is skipped, the first failure ends the streak', () => {
  assert.equal(consecutivePasses([]), 0);
  assert.equal(consecutivePasses(['success', 'success', null, 'success', 'failure', 'success']), 3);
  assert.equal(consecutivePasses(['failure', 'success']), 0);
  assert.equal(consecutivePasses([null, null]), 0);
});

test('release is due at RELEASE_AFTER consecutive passes and not one earlier', () => {
  const { store } = enter(emptyStore(), [A, B], { date: '2026-09-01' });
  const history = { [A]: Array(RELEASE_AFTER).fill('success'), [B]: Array(RELEASE_AFTER - 1).fill('success') };
  assert.deepEqual(dueForRelease(store, (spec) => history[spec]), [A]);
});

test('the status history reads one statuses call per commit for every spec, and stops once each has enough answers', () => {
  const runs = Array.from({ length: 30 }, (_, i) => ({ head_sha: `sha${100 - i}` }));
  const store = enter(emptyStore(), [A, B], { date: '2026-10-19', run: 'https://github.com/o/r/actions/runs/100' }).store;
  const asked = [];
  const gh = (args) => {
    if (args[0].includes('/contents/e2e/quarantine.json')) return [{ encoding: 'base64', content: Buffer.from(serializeStore(store)).toString('base64') }];
    asked.push(args[0]);
    if (args[0].includes('/workflows/quarantine.yml/runs')) return runs;
    const n = Number(args[0].match(/commits\/sha(\d+)\/status\?per_page=100$/)[1]);
    // The two newest commits carry no status yet; the third failed A; the rest passed both.
    if (n >= 99) return [{ context: 'Vercel', state: 'success' }];
    if (n === 98) return [{ context: statusContext(A), state: 'failure' }, { context: statusContext(B), state: 'success' }];
    return [{ context: statusContext(A), state: 'success' }, { context: statusContext(B), state: 'success' }];
  };
  const histories = passHistories({ repo: 'o/r', specs: [A, B], store, gh, need: 5 });
  assert.deepEqual(histories.get(A).slice(0, 4), [null, null, 'failure', 'success']);
  assert.equal(consecutivePasses(histories.get(A)), 0, 'the failure at sha98 ends A\'s streak');
  assert.equal(consecutivePasses(histories.get(B)), 5);
  assert.equal(asked.length, 1 + 7, 'one runs call, then one combined-status call per commit until every spec has five answers');
  assert.ok(asked[1].endsWith('/status?per_page=100'), 'the combined endpoint, one latest state per context');
  assert.equal(statusContext('anim-engine.spec.ts'), `noacg/quarantine/${A}`);
});

// ---- The verdict post (issue #2137) ----
// A post GitHub answers with an error, or with nothing, is reported on its own: a warning naming
// the spec, the unposted outcome and the API error, and the same in the job summary. The job's
// colour follows the spec: the post step stays green and hands `unposted=<state>` on, and a failure
// the status could not record fails UNPOSTED_FAILURE_STEP, the only record of it (read below).
function verdictPost(answer, outcome) {
  const lines = [], summary = [], calls = [], outputs = [];
  const gh = (args, opts) => { calls.push({ args, opts }); return answer; };
  const code = postVerdict({ repo: 'o/r', sha: 'abc', spec: A, outcome, runUrl: 'https://run/9', gh, log: (l) => lines.push(l), summary: (l) => summary.push(l), output: (l) => outputs.push(l) });
  return { code, lines, summary, calls, outputs };
}

test('a verdict GitHub accepts is a notice and exit 0', () => {
  const ok = verdictPost({ status: 0, out: JSON.stringify({ context: statusContext(A), state: 'failure' }), err: '' }, 'failure');
  assert.equal(ok.code, 0, 'a failing spec keeps the job green as before: the verdict is the status');
  assert.deepEqual(ok.lines, [`::notice title=Quarantine::${A}: failed in quarantine`]);
  assert.deepEqual(ok.summary, []);
  assert.deepEqual(ok.outputs, []);
  assert.equal(ok.calls.length, 1, 'one call, no retry');
  assert.deepEqual(ok.calls[0].args.slice(0, 2), ['api', 'repos/o/r/statuses/abc']);
  assert.equal(ok.calls[0].opts?.allowFailure, true);
});

test('an empty or invalid status answer is a warning and a summary line, and the job follows the spec', () => {
  for (const answer of [
    { status: 1, out: '', err: 'unexpected end of JSON input' },
    { status: 0, out: '', err: '' },
    { status: 0, out: '{"message":"oops"', err: '' },
    { status: 0, out: JSON.stringify({ context: 'other', state: 'success' }), err: '' },
  ]) {
    const passed = verdictPost(answer, 'success');
    assert.equal(passed.code, 0, `a passing spec stays green: ${JSON.stringify(answer)}`);
    assert.deepEqual(passed.outputs, ['unposted=success'], 'nothing for the record step to fail on');
    assert.equal(passed.calls.length, 1, 'no retry');
    assert.equal(passed.lines.length, 1);
    assert.match(passed.lines[0], /^::warning title=Quarantine verdict not posted::e2e\/anim-engine\.spec\.ts: passed in quarantine was not posted as noacg\/quarantine\/e2e\/anim-engine\.spec\.ts \(/);
    assert.equal(passed.summary.length, 1);
    assert.match(passed.summary[0], /^- Quarantine verdict not posted: `e2e\/anim-engine\.spec\.ts` passed in quarantine, as `noacg\/quarantine\/e2e\/anim-engine\.spec\.ts` \(/);
    const failed = verdictPost(answer, 'failure');
    assert.equal(failed.code, 0, 'the post step itself stays green');
    assert.deepEqual(failed.outputs, ['unposted=failure'], 'the record step fails the job on this');
    assert.match(failed.lines[0], /failed in quarantine was not posted/);
    const cancelled = verdictPost(answer, 'cancelled');
    assert.equal(cancelled.code, 0, 'no verdict to lose');
    assert.deepEqual(cancelled.outputs, ['unposted=error']);
  }
  const { lines, summary } = verdictPost({ status: 1, out: '', err: 'gh api failed: unexpected end of JSON input\nmore' }, 'success');
  assert.match(lines[0], /\(gh api failed: unexpected end of JSON input\)/, 'the API error, first line');
  assert.match(summary[0], /unexpected end of JSON input/);
  // The workflow: the post step always runs, the record step fails the job on `unposted=failure`
  // under the exact name passHistories reads, and the evidence upload still runs on a red job.
  const q = readFileSync(new URL('../.github/workflows/quarantine.yml', import.meta.url), 'utf8');
  assert.match(q, /- name: Post the verdict on the commit\n\s+id: post\n\s+if: \$\{\{ always\(\) \}\}/);
  assert.ok(q.includes(`- name: ${UNPOSTED_FAILURE_STEP}\n        if: \${{ always() && steps.post.outputs.unposted == 'failure' }}\n        run: exit 1\n`));
  assert.match(q, /- name: Upload failure evidence\n\s+uses: [^\n]+\n\s+if: \$\{\{ always\(\) && steps\.run\.outcome == 'failure' \}\}/);
});

test('the status CLI writes the warning, the summary line, the output and exit 0 through a real gh that answers nothing', { skip: process.platform === 'win32' && 'a POSIX shell stands in for gh' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'quarantine-status-'));
  try {
    const gh = path.join(dir, 'gh');
    writeFileSync(gh, '#!/bin/sh\necho "unexpected end of JSON input" >&2\nexit 1\n', { mode: 0o755 });
    const summaryFile = path.join(dir, 'summary.md'), outputFile = path.join(dir, 'output');
    const script = new URL('./e2e-quarantine.mjs', import.meta.url).pathname;
    const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'abc', GITHUB_STEP_SUMMARY: summaryFile, GITHUB_OUTPUT: outputFile };
    delete env.GH_REPO;
    const run = (outcome) => spawnSync(process.execPath, [script, 'status', A, outcome, '--run', 'https://run/9'], { encoding: 'utf8', env, windowsHide: true });
    const passed = run('success');
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /::warning title=Quarantine verdict not posted::e2e\/anim-engine\.spec\.ts: passed in quarantine .*unexpected end of JSON input/);
    assert.match(readFileSync(summaryFile, 'utf8'), /e2e\/anim-engine\.spec\.ts.*passed in quarantine.*unexpected end of JSON input/);
    const failed = run('failure');
    assert.equal(failed.status, 0, failed.stderr);
    assert.equal(readFileSync(outputFile, 'utf8'), 'unposted=success\nunposted=failure\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failure whose status was not posted still ends the streak: its record step is read instead', () => {
  const run = 'https://github.com/o/r/actions/runs/300';
  const store = enter(emptyStore(), [A, B], { date: '2026-10-19', run }).store;
  const runs = Array.from({ length: RELEASE_AFTER + 2 }, (_, i) => ({ id: 1000 + i, head_sha: `sha${i}`, conclusion: i === 1 ? 'failure' : 'success' }));
  const make = (jobs) => (args) => {
    if (args[0].includes('/workflows/quarantine.yml/runs')) return runs;
    if (args[0].includes('/contents/e2e/quarantine.json')) return [{ encoding: 'base64', content: Buffer.from(serializeStore(store)).toString('base64') }];
    if (args[0].includes('/jobs')) { assert.ok(args[0].includes('runs/1001/jobs'), args[0]); return jobs; }
    const i = Number(args[0].match(/commits\/sha(\d+)\/status\?per_page=100$/)[1]);
    // sha1: A's spec failed and its post failed, so no status for A; B posted a pass.
    return i === 1 ? [{ context: statusContext(B), state: 'success' }] : [{ context: statusContext(A), state: 'success' }, { context: statusContext(B), state: 'success' }];
  };
  const job = (spec, ...failed) => ({ name: `Quarantine (${spec})`, steps: [{ name: 'Run the quarantined spec', conclusion: 'success' }, ...failed.map((name) => ({ name, conclusion: 'failure' }))] });
  const red = passHistories({ repo: 'o/r', specs: [A, B], store, gh: make([job(A, UNPOSTED_FAILURE_STEP), job(B)]) });
  assert.deepEqual(red.get(A).slice(0, 2), ['success', 'failure']);
  assert.equal(consecutivePasses(red.get(A)), 1);
  assert.equal(consecutivePasses(red.get(B)), RELEASE_AFTER);
  // A job red for any other reason (a run from before the record step, whose post failed after a
  // pass; a lost runner; a failed install) is no verdict, as before.
  for (const other of [job(A, 'Post the verdict on the commit'), job(A, 'Install'), job(A), { name: `Quarantine (${A})` }]) {
    const h = passHistories({ repo: 'o/r', specs: [A], store, gh: make([other]) });
    assert.deepEqual(h.get(A).slice(0, 3), ['success', null, 'success'], JSON.stringify(other));
  }
  // An unreadable job list on that red run stops the walk: nothing older counts.
  const unread = passHistories({ repo: 'o/r', specs: [A], store, gh: make([]) });
  assert.deepEqual(unread.get(A), ['success']);
});

// Issue #3577: configured-suite.yml posts a configured spec's status, and records the failure it
// could not post in a `Quarantine (<spec>)` job of its own run on that commit, which stays green.
test('a configured spec whose post failed counts as a failure, read off configured-suite.yml\'s run on that commit', () => {
  const C = 'e2e/configured/teams.spec.ts';
  const store = enter(emptyStore(), [A, C], { date: '2026-10-19', run: 'https://github.com/o/r/actions/runs/300' }).store;
  const runs = Array.from({ length: RELEASE_AFTER + 3 }, (_, i) => ({ id: 1000 + i, head_sha: `sha${i}`, conclusion: 'success' }));
  // sha0 has no configured-suite run yet; sha1's post failed after C failed; sha2 neither posted
  // nor recorded anything for C; every other commit posted C's pass.
  const suiteRuns = runs.filter((r) => r.head_sha !== 'sha0').map((r) => ({ id: 2000 + r.id, head_sha: r.head_sha, conclusion: 'success' }));
  const record = (failed) => ({ name: `Quarantine (${C})`, steps: [{ name: UNPOSTED_FAILURE_STEP, conclusion: failed ? 'failure' : 'skipped' }] });
  const asked = [];
  const make = (sha1Jobs) => (args) => {
    if (args[0].includes('/workflows/quarantine.yml/runs')) return runs;
    if (args[0].includes('/workflows/configured-suite.yml/runs')) { assert.ok(args[0].includes('branch=main&event=push&status=completed')); return suiteRuns; }
    if (args[0].includes('/contents/e2e/quarantine.json')) return [{ encoding: 'base64', content: Buffer.from(serializeStore(store)).toString('base64') }];
    if (args[0].includes('/jobs')) {
      asked.push(args[0]);
      if (args[0].includes('runs/3001/jobs')) return sha1Jobs;
      return [{ name: 'Configured E2E (authenticated, local Supabase)', steps: [] }];
    }
    const i = Number(args[0].match(/commits\/sha(\d+)\/status\?per_page=100$/)[1]);
    const a = { context: statusContext(A), state: 'success' };
    return i === 0 || i === 1 || i === 2 ? [a] : [a, { context: statusContext(C), state: 'success' }];
  };
  const h = passHistories({ repo: 'o/r', specs: [A, C], store, gh: make([record(true)]) });
  assert.deepEqual(h.get(C).slice(0, 4), [null, 'failure', null, 'success'], 'no suite run yet, the recorded failure, neither, a posted pass');
  assert.equal(consecutivePasses(h.get(C)), 0, 'the unposted failure ends the streak');
  assert.ok(h.get(A).every((v) => v === 'success'), 'an offline spec is read as before');
  assert.deepEqual(asked, ['repos/o/r/actions/runs/3001/jobs?per_page=100', 'repos/o/r/actions/runs/3002/jobs?per_page=100'], 'only the suite runs of commits missing a configured status, never quarantine.yml\'s green runs');
  // A record job whose step did not fail (a pass whose post failed) or no record at all is no verdict.
  for (const jobs of [[record(false)], [{ name: 'Configured quarantine', steps: [{ name: 'Post each quarantined spec\'s verdict on the commit', conclusion: 'failure' }] }]]) {
    assert.deepEqual(passHistories({ repo: 'o/r', specs: [C], store, gh: make(jobs) }).get(C).slice(0, 4), [null, null, null, 'success'], JSON.stringify(jobs));
  }
  // An unreadable job list stops the walk: nothing older counts.
  assert.deepEqual(passHistories({ repo: 'o/r', specs: [C], store, gh: make([]) }).get(C), [null]);
  // The workflow: the post loop hands the specs whose failure went unposted to a record job named
  // as passHistories reads it, `continue-on-error` so the run's conclusion follows the suite.
  const w = readFileSync(new URL('../.github/workflows/configured-suite.yml', import.meta.url), 'utf8');
  assert.match(w, /- name: Post each quarantined spec's verdict on the commit\n\s+id: post\n/);
  assert.ok(w.includes(`if grep -qx 'unposted=failure' "$out"; then unposted+=("$spec"); fi`));
  assert.ok(w.includes(`unposted: \${{ steps.post.outputs.unposted || '[]' }}`));
  const job = w.slice(w.indexOf('\n  unposted:\n'));
  assert.match(job, /^\n {2}unposted:\n {4}name: Quarantine \(\$\{\{ matrix\.spec \}\}\)\n {4}needs: quarantine\n/);
  assert.match(job, /\n {4}continue-on-error: true\n/);
  assert.match(job, /spec: \$\{\{ fromJSON\(needs\.quarantine\.outputs\.unposted\) \}\}/);
  assert.ok(job.includes(`- name: ${UNPOSTED_FAILURE_STEP}\n        run: exit 1\n`));
});

function cycleHistory({ fresh = 1, failureAt = -1, duplicate = false, missingSource = false, missingRun = false } = {}) {
  const run = 'https://github.com/o/r/actions/runs/200';
  const store = enter(emptyStore(), [A], { date: '2026-10-19', run }).store;
  store.specs[A].count = 12;
  if (missingRun) delete store.specs[A].run;
  // Re-entry on the same calendar day: twenty successes from cycle 11 are not cycle 12.
  const prior = structuredClone(store);
  prior.specs[A] = { since: '2026-10-19', count: 11, run: 'https://github.com/o/r/actions/runs/100' };
  const runs = Array.from({ length: fresh + RELEASE_AFTER }, (_, i) => ({ head_sha: `sha${i}` }));
  if (duplicate) runs.splice(1, 0, runs[0]);
  const gh = (args) => {
    if (args[0].includes('/workflows/quarantine.yml/runs')) return runs;
    if (args[0].includes('/contents/e2e/quarantine.json')) {
      if (missingSource) return [];
      const i = Number(args[0].split('sha')[1]);
      return [{ encoding: 'base64', content: Buffer.from(serializeStore(i < fresh ? store : prior)).toString('base64') }];
    }
    const i = Number(args[0].match(/commits\/sha(\d+)\/status\?per_page=100$/)[1]);
    return [{ context: statusContext(A), state: i === failureAt ? 'failure' : 'success' }];
  };
  return { store, histories: passHistories({ repo: 'o/r', specs: [A], store, gh }) };
}

test('a new quarantine entry cannot release from twenty old successes and one fresh success', () => {
  const { store, histories } = cycleHistory();
  assert.equal(consecutivePasses(histories.get(A)), 1);
  assert.deepEqual(dueForRelease(store, spec => histories.get(spec)), []);
});

test('release needs twenty unique successes in the current cycle, and a later failure resets it', () => {
  const ready = cycleHistory({ fresh: RELEASE_AFTER });
  assert.deepEqual(dueForRelease(ready.store, spec => ready.histories.get(spec)), [A]);
  const duplicate = cycleHistory({ fresh: RELEASE_AFTER - 1, duplicate: true });
  assert.deepEqual(dueForRelease(duplicate.store, spec => duplicate.histories.get(spec)), []);
  const failed = cycleHistory({ fresh: RELEASE_AFTER + 1, failureAt: 1 });
  assert.equal(consecutivePasses(failed.histories.get(A)), 1);
  assert.deepEqual(dueForRelease(failed.store, spec => failed.histories.get(spec)), []);
});

test('an unreadable source boundary or missing triggering run cannot earn an automatic release', () => {
  for (const fault of [{ missingSource: true }, { missingRun: true }]) {
    const { store, histories } = cycleHistory({ fresh: RELEASE_AFTER, ...fault });
    assert.deepEqual(dueForRelease(store, spec => histories.get(spec)), []);
  }
});

test('the store round-trips through the serializer with sorted keys, and a newer version is refused', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'quarantine-'));
  try {
    const file = path.join(dir, 'quarantine.json');
    const { store } = enter(emptyStore(), [B, A], { date: '2026-09-06', run: 'r' });
    writeFileSync(file, serializeStore(store));
    const text = readFileSync(file, 'utf8');
    assert.ok(text.indexOf(A) < text.indexOf(B), 'keys are sorted so two entries diff as two lines');
    assert.ok(text.endsWith('\n'));
    const back = readStore(file);
    assert.equal(back.version, STORE_VERSION);
    assert.deepEqual(quarantinedSpecs(back), [A, B]);
    writeFileSync(file, JSON.stringify({ version: STORE_VERSION + 1, specs: {} }));
    assert.throws(() => readStore(file), /version/);
    assert.deepEqual(readStore(path.join(dir, 'missing.json')).specs, {}, 'no file is an empty store');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a store change that origin/main already holds is not committed, and a queued or refused branch is left alone', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'quarantine-'));
  try {
    const file = path.join(dir, 'quarantine.json');
    writeFileSync(file, serializeStore(enter(emptyStore(), [A], { date: '2026-09-01', run: 'r' }).store));
    const calls = [];
    const git = (args) => {
      calls.push(args);
      if (args[0] === 'ls-remote') return { status: 0, out: '', err: '' };
      if (args[0] === 'rev-parse') return { status: 0, out: 'm'.repeat(40), err: '' };
      return { status: 0, out: '', err: '' };
    };
    const gh = () => ({ status: 0, out: '[]', err: '' });
    const result = queueStoreChange({ branch: 'quarantine/enter-x', title: 't', body: 'b', mechanism: 'm', mutate: (store) => enter(store, [A]).store, git, gh, file });
    assert.match(result.skipped, /already holds/);
    assert.ok(!calls.some((c) => c[0] === 'commit' || c[0] === 'push'));

    const open = queueStoreChange({
      branch: 'quarantine/enter-x',
      title: 't',
      body: 'b',
      mechanism: 'm',
      mutate: (s) => s,
      git: (args) => (args[0] === 'ls-remote' ? { status: 0, out: 'sha\tref', err: '' } : { status: 0, out: '', err: '' }),
      gh: (args) => ({ status: 0, out: args.includes('open') ? '[{"number":9,"url":"u9"}]' : '[]', err: '' }),
      file,
    });
    assert.match(open.skipped, /already queued as u9/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a closed request is a no to the runs before it, and a flake from a later run is entered on a branch of its own', () => {
  const NO = '2026-12-29T12:14:39Z';
  const origin = (prs) => ({
    git: (args) => ({ status: 0, out: args[0] === 'ls-remote' && args.some((a) => Object.keys(prs).some((b) => a === `refs/heads/${b}` || a === b)) ? 'sha\tref' : '', err: '' }),
    gh: (args) => {
      const pr = prs[args[args.indexOf('--head') + 1]];
      return { status: 0, out: JSON.stringify(pr && pr.state === args[args.indexOf('--state') + 1] ? [pr] : []), err: '' };
    },
  });
  const closed = (number, closedAt) => ({ number, url: `u${number}`, state: 'closed', mergedAt: null, closedAt });
  const at = (prs, since) => { const { branch, state } = branchFor({ branch: 'q', since, ...origin(prs) }); return [branch, state.state]; };

  assert.deepEqual(at({}, '2026-12-29T19:59:14Z'), ['q', 'free']);
  assert.deepEqual(at({ q: closed(1, NO) }, '2026-12-29T19:59:14Z'), ['q-2', 'free'], 'the run began after the no');
  assert.deepEqual(at({ q: closed(1, NO) }, '2026-12-29T10:27:33Z'), ['q', 'closed'], 'the run the no was about, or one beside it');
  for (const unread of [undefined, '', 'gone']) assert.deepEqual(at({ q: closed(1, NO) }, unread), ['q', 'closed'], 'no readable time: the no stands');
  assert.deepEqual(at({ q: closed(1) }, '2026-12-29T19:59:14Z'), ['q', 'closed'], 'nor without the time of the no');
  assert.deepEqual(at({ q: closed(1, NO), 'q-2': { number: 2, url: 'u2', state: 'open' } }, '2026-12-29T21:00:00Z'), ['q-2', 'open'], 'one open request, not two');
  assert.deepEqual(at({ q: closed(1, NO), 'q-2': closed(2, '2026-12-29T20:30:00Z') }, '2026-12-29T19:59:14Z'), ['q-2', 'closed'], 'the second no holds too');
  assert.deepEqual(at({ q: closed(1, NO), 'q-2': closed(2, '2026-12-29T20:30:00Z') }, '2026-12-29T21:00:00Z'), ['q-3', 'free']);

  const asked = [];
  const gh = (args) => { asked.push(args[1]); return { status: 0, out: '2026-12-29T19:59:14Z\n', err: '' }; };
  assert.equal(runCreatedAt('https://github.com/NoaCG/NoaCG-Studio/actions/runs/52602008823', gh), '2026-12-29T19:59:14Z');
  assert.deepEqual(asked, ['repos/NoaCG/NoaCG-Studio/actions/runs/52602008823']);
  assert.equal(runCreatedAt('', gh), '');
  assert.equal(runCreatedAt('https://github.com/o/r/actions/runs/1', () => ({ status: 1, out: '', err: 'no' })), '');
});

test('identities convert both ways and the branch slug is stable', () => {
  assert.equal(planIdentity(A), 'anim-engine.spec.ts');
  assert.equal(planIdentity('e2e\\anim-engine.spec.ts'), 'anim-engine.spec.ts');
  assert.equal(specPath('anim-engine.spec.ts'), A);
  assert.equal(specPath(A), A);
  assert.equal(specFilterArg(A), specFilterArg('anim-engine.spec.ts'), 'the filter is the same from either name');
  assert.deepEqual([...editedSpecs(['e2e\\x.spec.ts', 'src/a.ts', 'e2e/_helper.ts', 'e2e/configured/y.spec.ts'])], ['x.spec.ts', 'configured/y.spec.ts']);
  assert.equal(slugOf([A, B]), slugOf([B, A]));
  assert.notEqual(slugOf([A]), slugOf([B]));
  assert.match(slugOf([A]), /^[0-9a-f]{8}$/);
});

// A configured spec cannot run in quarantine.yml (it needs configured-suite.yml's local Supabase
// stack), so that workflow's jobs leave it out, while the release job still sees it and counts it.
test('quarantine.yml runs only the specs it can, and still releases the configured ones', () => {
  const C = 'e2e/configured/teams.spec.ts';
  const store = enter(emptyStore(), [A, C], { date: '2026-10-09', run: 'r' }).store;
  assert.deepEqual(matrixOf(store), [A]);
  assert.deepEqual(matrixOf(store, { all: true }), [A, C]);
  const onlyConfigured = enter(emptyStore(), [C], { date: '2026-10-09', run: 'r' }).store;
  assert.deepEqual(matrixOf(onlyConfigured), []);
  assert.deepEqual(matrixOf(onlyConfigured, { all: true }), [C], 'so the release job is not skipped');
});

test('an entry older than STALE_AFTER_DAYS is stale, oldest first, and nothing younger is', () => {
  const store = { ...emptyStore(), specs: {
    'e2e/a.spec.ts': { since: '2026-09-20', count: 2, run: 'https://example/run/1' },
    'e2e/b.spec.ts': { since: '2026-10-01', count: 1 },
    'e2e/c.spec.ts': { since: '2026-09-10', count: 5 },
  } };
  const stale = staleEntries(store, '2026-10-12');
  assert.deepEqual(stale.map((e) => [e.spec, e.days, e.count]), [['e2e/c.spec.ts', 32, 5], ['e2e/a.spec.ts', 22, 2]]);
  assert.deepEqual(staleEntries(store, '2026-09-23'), [], 'nothing is stale before the fourteenth day');
  assert.equal(staleEntries(store, '2026-09-24').length, 1, 'the fourteenth day counts');
  const body = staleIssueBody(stale, '2026-10-12');
  assert.match(body, /\| `e2e\/c\.spec\.ts` \| 2026-09-10 \| 32 \| 5 \| - \|/);
  assert.ok(body.endsWith('<!-- quarantine-stale-set: e2e/a.spec.ts e2e/c.spec.ts -->'), 'the last line identifies the set so a repeat edits nothing');
  assert.equal(STALE_AFTER_DAYS, 14);
});

// --- Quarantine incidents (cicd-improvement ci07, evidence/phase-ci07.md Rules Q1 to Q4) ---

const incidentStore = {
  specs: {
    'e2e/flows.spec.ts': { since: '2026-10-20', count: 1, run: 'r1' },
    'e2e/import-svg.spec.ts': { since: '2026-10-31', count: 5, run: 'r2' },
    'e2e/configured/late-send-abandoned.spec.ts': { since: '2026-10-28', count: 16 },
  },
};
const glob = (g) => ({ globs: [g], test: () => true });
const incidentHeaders = new Map([
  ['flows.spec.ts', { critical: ['site-entry'], covers: [glob('src/components/wizard/**')], none: null }],
  ['import-svg.spec.ts', { critical: [], covers: [glob('src/importedDesign/**')], none: null }],
]);
const incidentConfigured = new Map([['late-send-abandoned.spec.ts', { critical: [], covers: [glob('src/control/**')], none: null }]]);
const context = { headers: incidentHeaders, configured: incidentConfigured, today: '2026-11-01', owner: 'the coordinator' };

test('Rule Q1: every quarantined spec is an incident, critical for a critical journey and affected otherwise', () => {
  const incidents = quarantineIncidents(incidentStore, context);
  assert.deepEqual(incidents.map((i) => [i.spec, i.severity]), [
    ['e2e/flows.spec.ts', 'critical'],
    ['e2e/configured/late-send-abandoned.spec.ts', 'affected'],
    ['e2e/import-svg.spec.ts', 'affected'],
  ]);
  assert.equal(quarantineIncidents({ specs: {} }, context).length, 0);
});

test('Rule Q2: an incident has an owner, a bounded repair date and a stated gap, and reads overdue past it', () => {
  const [flows, late, svg] = quarantineIncidents(incidentStore, context);
  assert.equal(flows.owner, 'the coordinator');
  assert.equal(flows.due, '2026-10-27', 'critical: 7 days');
  assert.equal(flows.overdue, true);
  assert.match(flows.gap, /critical journey for site-entry is not blocking/);
  assert.equal(svg.due, '2026-11-14', 'affected: 14 days');
  assert.equal(svg.overdue, false);
  assert.match(svg.gap, /src\/importedDesign\/\*\* merge without it blocking/);
  assert.equal(late.due, '2026-11-11');
  const unknown = quarantineIncidents({ specs: { 'e2e/gone.spec.ts': { since: '2026-11-01' } } }, context)[0];
  assert.match(unknown.gap, /selection is unknown/);
  assert.match(incidentIssueBody([flows], '2026-11-01'), /2026-10-27 \*\*overdue\*\* \| the coordinator/);
});

test('Rule Q3: one rolling issue, opened with the first incident, updated when the set changes, closed only when none is left', () => {
  const incidents = quarantineIncidents(incidentStore, context);
  assert.equal(incidentIssueAction(incidents, null, '2026-11-01').kind, 'create');
  const body = incidentIssueBody(incidents, '2026-11-01');
  assert.equal(incidentIssueAction(incidents, { number: 1, body }, '2026-11-02').kind, 'none', 'same set, no mail');
  const fewer = incidents.slice(1);
  assert.equal(incidentIssueAction(fewer, { number: 1, body }, '2026-11-02').kind, 'edit');
  assert.equal(incidentIssueAction(incidents.slice(2), { number: 1, body }, '2026-11-02').kind, 'edit', 'one incident left keeps the issue open');
  // A new owner, gap or due date on the same specs refreshes the issue; a new read date alone does not.
  assert.equal(incidentIssueAction(incidents.map((i) => ({ ...i, owner: 'someone else' })), { number: 1, body }, '2026-11-02').kind, 'edit');
  assert.equal(incidentIssueAction(incidents.map((i) => ({ ...i, gap: 'a narrower gap' })), { number: 1, body }, '2026-11-02').kind, 'edit');
  assert.equal(incidentIssueAction(incidents.map((i) => ({ ...i, due: '2026-12-01' })), { number: 1, body }, '2026-11-02').kind, 'edit');
  assert.equal(incidentIssueAction([], { number: 1, body }, '2026-11-02').kind, 'close');
  assert.equal(incidentIssueAction([], null, '2026-11-02').kind, 'none');
  // An unread store throws rather than reading as empty, so nothing closes the issue.
  const dir = mkdtempSync(path.join(tmpdir(), 'q-incidents-'));
  try {
    assert.throws(() => readStore(path.join(dir, 'missing.json'), { strict: true }), /could not be read/);
    assert.deepEqual(readStore(path.join(dir, 'missing.json')).specs, {}, 'the lenient read the planner uses is unchanged');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.match(readFileSync(new URL('./e2e-quarantine.mjs', import.meta.url), 'utf8'), /readStore\(STORE_PATH, \{ strict: true \}\)/, 'the incident report reads strictly');
  // An unread issue list throws before any action: the CLI reads it with throwing calls.
  const cli = readFileSync(new URL('./e2e-quarantine.mjs', import.meta.url), 'utf8');
  const block = cli.slice(cli.indexOf("if (command === 'incidents')"), cli.indexOf("if (command === 'release-due')"));
  assert.doesNotMatch(block, /allowFailure/, 'no read in the incidents command may fail quietly');
});

test('Rule Q4: a plan that selects a quarantined spec states each gap on the run, offline and configured', () => {
  const incidents = quarantineIncidents(incidentStore, context);
  const gaps = coverageGaps({ quarantined: ['e2e/flows.spec.ts'], configured: { quarantined: ['e2e/configured/late-send-abandoned.spec.ts'] } }, incidents);
  assert.deepEqual(gaps.map((g) => g.spec), ['e2e/configured/late-send-abandoned.spec.ts', 'e2e/flows.spec.ts']);
  assert.match(gaps[1].warning, /^::warning title=Coverage gap::e2e\/flows\.spec\.ts is quarantined \(critical incident, repair due 2026-10-27 \(overdue\)\)/);
  assert.deepEqual(coverageGaps({ quarantined: [], configured: null }, incidents), []);
  // ci.yml prints them right after the plan, with no retry around them.
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /echo "plan: \$PLAN"\n(?:\s*#.*\n)*\s*node scripts\/e2e-quarantine\.mjs incidents --plan "\$PLAN"\n/);
  const q = readFileSync(new URL('../.github/workflows/quarantine.yml', import.meta.url), 'utf8');
  assert.match(q, /node scripts\/e2e-quarantine\.mjs incidents --issue --run "\$RUN_URL"/);
});

// ---- Obsolete bot PRs (issue #2784, evidence/phase-fix-2784.md Rules R1 to R14) ----
import { OBSOLETE_MARKER, closeObsolete, obsoleteVerdict, specState, storeChange } from './e2e-quarantine.mjs';

const REPO = 'NoaCG/NoaCG-Studio';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';
const sha = (n) => String(n).padStart(40, '0').replace(/^0/, 'a');
const st = (specs = {}, released = {}) => ({ ...emptyStore(), specs, released });
const q = (count) => ({ since: '2026-11-21', count, run: 'https://github.com/NoaCG/NoaCG-Studio/actions/runs/1' });
const r = (count) => ({ count, last: '2026-11-22' });
const SPEC = 'e2e/import-svg-credits.spec.ts';

/**
 * THE REFERENCE MODEL (Rule R3, independent of the step arithmetic): main's store history, one
 * bot step at a time. A PR cut at point i makes one step; main at j >= i holds it exactly when the
 * spec's state the PR writes (kind and count) appears in main's history after i. Counts are never
 * compared here.
 */
const stateKey = (store, spec) => (store.specs[spec] ? `q${store.specs[spec].count}` : store.released[spec] ? `r${store.released[spec].count}` : '-');
function modelHolds(history, i, j, pr) {
  return pr.targets.every((t) => history.slice(i + 1, j + 1).some((s) => stateKey(s, t.spec) === `${t.kind[0]}${t.count}`));
}

test('Rule R3 against the reference model: main holds a bot step exactly when its history has been through it', () => {
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const specs = ['e2e/a.spec.ts', 'e2e/b.spec.ts'];
  const step = (store, spec) => (store.specs[spec] ? release(store, spec, { date: '2026-11-22' }).store : enter(store, [spec], { date: '2026-11-21', run: 'x' }).store);
  let compared = 0, held = 0;
  for (let round = 0; round < 300; round += 1) {
    const history = [st()];
    for (let k = 0; k < 8; k += 1) history.push(step(history.at(-1), specs[rand(2)]));
    const i = rand(history.length), j = i + rand(history.length - i);
    const prStore = step(history[i], specs[rand(2)]);
    const change = storeChange(history[i], prStore);
    assert.ok(change.targets, 'a bot step is a readable change');
    const v = obsoleteVerdict({ number: 1, change, main: { sha: sha(1), store: history[j] } });
    assert.equal(v.obsolete, modelHolds(history, i, j, change), `round ${round}: ${JSON.stringify(change.targets)} at ${i}->${j}`);
    compared += 1; held += v.obsolete ? 1 : 0;
  }
  assert.ok(held > 30 && held < compared - 30, `both outcomes exercised (${held} of ${compared})`);
});

test('Rule R2: only the steps the bot writes are a readable change; anything else keeps the PR open', () => {
  assert.deepEqual(storeChange(st({}, { [SPEC]: r(2) }), st({ [SPEC]: q(3) })).targets, [{ spec: SPEC, kind: 'quarantined', count: 3 }]);
  assert.deepEqual(storeChange(st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) })).targets, [{ spec: SPEC, kind: 'released', count: 3 }]);
  assert.ok(storeChange(st(), st({ [SPEC]: q(1) })).targets, 'a first entry');
  for (const [base, head, what] of [
    [st({}, { [SPEC]: r(2) }), st({ [SPEC]: q(5) }), 'a count jump'],
    [st({ [SPEC]: q(3) }), st(), 'a deleted entry'],
    [st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(2) }), 'a release that lowers the count'],
    [st(), st({ [SPEC]: { ...q(1), count: 0 } }), 'a count that is not positive'],
    [st(), st({ [SPEC]: q(1) }, { [SPEC]: r(1) }), 'a spec in both maps'],
    [st(), { ...st({ [SPEC]: q(1) }), notes: 'edited' }, 'a change outside the spec entries'],
    [st(), { ...st({ [SPEC]: q(1) }), version: 2 }, 'another store version'],
    [st({ [SPEC]: q(3) }), st({ [SPEC]: q(3) }), 'no change'],
  ]) assert.ok(storeChange(base, head).unreadable, what);
  assert.ok(storeChange({ ...st(), $comment: 'older wording' }, st({ [SPEC]: q(1) })).targets, 'serializeStore rewrites $comment on every bot write');
  assert.equal(specState(st({ [SPEC]: q(1) }, { [SPEC]: r(1) }), SPEC), 'unreadable');
  assert.equal(specState(st(), SPEC), null);
});

test('Rule R4: one target is superseded by a newer bot PR with the same target; several targets only by main', () => {
  const main = { sha: sha(1), store: st({ [SPEC]: q(3) }) };
  const one = storeChange(main.store, st({}, { [SPEC]: r(3) }));
  assert.equal(obsoleteVerdict({ number: 10, change: one, main, newer: [{ number: 12, login: 'noacg-automation-ci-prs[bot]', change: one }] }).by, 12);
  assert.equal(obsoleteVerdict({ number: 12, change: one, main, newer: [{ number: 10, change: one }] }).obsolete, false, 'an older PR supersedes nothing');
  const other = storeChange(st({ 'e2e/x.spec.ts': q(1) }), st({}, { 'e2e/x.spec.ts': r(1) }));
  assert.equal(obsoleteVerdict({ number: 10, change: one, main, newer: [{ number: 12, change: other }] }).obsolete, false, 'another spec');
  const app = 'noacg-automation-ci-prs[bot]', wf = 'github-actions[bot]';
  assert.equal(obsoleteVerdict({ number: 10, login: app, change: one, main, newer: [{ number: 12, login: wf, change: one }] }).obsolete, false, 'a workflow-token PR never supersedes an App PR');
  assert.equal(obsoleteVerdict({ number: 10, login: wf, change: one, main, newer: [{ number: 12, login: app, change: one }] }).by, 12, 'an App PR supersedes a workflow-token PR');
  const two = storeChange(st({ [SPEC]: q(3), 'e2e/x.spec.ts': q(1) }), st({}, { [SPEC]: r(3), 'e2e/x.spec.ts': r(1) }));
  assert.equal(obsoleteVerdict({ number: 10, change: two, main, newer: [{ number: 12, login: 'noacg-automation-ci-prs[bot]', change: two }] }).obsolete, false, 'two targets are never closed as superseded');
});

/** A fake GitHub for closeObsolete: main's heads in order of reading, stores by sha, PRs, comments, events. */
function fakeGitHub({ mainHeads, stores, prs, comments = {}, events = {}, racing = {}, failOn = () => false }) {
  const writes = [];
  let mainReads = 0, nextId = 1000;
  const api = (p, { method = 'GET', fields = {} } = {}) => {
    if (failOn(p, method)) throw new Error(`gh api ${p} failed`);
    const path = p.replace(`repos/${REPO}/`, '');
    if (method !== 'GET') {
      writes.push({ method, path, fields });
      if (method === 'POST') {
        const c = { id: nextId++, body: fields.body, created_at: '2026-12-05T21:00:00Z' };
        (comments[path.split('/')[1]] ??= []).push(c, ...(racing[path.split('/')[1]] ?? []));
        return c;
      }
      if (method === 'DELETE') for (const list of Object.values(comments)) { const i = list.findIndex((c) => `issues/comments/${c.id}` === path); if (i >= 0) list.splice(i, 1); }
      if (method === 'PATCH') prs.find((x) => `pulls/${x.number}` === path).state = 'closed';
      return {};
    }
    if (path === 'commits/main') return { sha: mainHeads[Math.min(mainReads++, mainHeads.length - 1)] };
    let m;
    if ((m = path.match(/^contents\/e2e\/quarantine\.json\?ref=(\w+)$/))) {
      if (!stores[m[1]]) throw new Error('404');
      return { encoding: 'base64', content: Buffer.from(JSON.stringify(stores[m[1]])).toString('base64') };
    }
    if (path.startsWith('pulls?state=open')) {
      const page = Number(path.match(/[?&]page=(\d+)/)[1]);
      return prs.filter((x) => x.state === 'open').map((x) => x.pr()).slice((page - 1) * 100, page * 100);
    }
    if ((m = path.match(/^pulls\/(\d+)$/))) return prs.find((x) => x.number === Number(m[1])).pr();
    if ((m = path.match(/^pulls\/(\d+)\/commits/))) return prs.find((x) => x.number === Number(m[1])).commits;
    if ((m = path.match(/^pulls\/(\d+)\/files/))) return prs.find((x) => x.number === Number(m[1])).files;
    if ((m = path.match(/^issues\/(\d+)\/comments/))) return comments[m[1]] ?? [];
    if ((m = path.match(/^issues\/(\d+)\/events/))) return events[m[1]] ?? [];
    throw new Error(`unexpected ${path}`);
  };
  return { api, writes, comments };
}

/** A bot PR: number, its parent store and head store go into `stores` under their shas. */
function botPr(number, stores, base, head, { login = 'noacg-automation-ci-prs[bot]', branch = `quarantine/release-2026-11-20-${number}`, email = BOT_EMAIL, files = ['e2e/quarantine.json'], commits } = {}) {
  const parent = sha(number * 100), headSha = sha(number * 100 + 1);
  stores[parent] = base;
  stores[headSha] = head;
  const x = {
    number, state: 'open', headSha,
    pr: () => ({ number, state: x.state, base: { ref: 'main' }, head: { ref: branch, sha: x.headSha, repo: { full_name: REPO } }, user: { login } }),
    commits: commits ?? [{ sha: headSha, parents: [{ sha: parent }], commit: { author: { email }, committer: { email } } }],
    files: files.map((filename) => ({ filename })),
  };
  return x;
}

const quiet = () => {};

test('a bot PR whose outcome main already holds is closed, with a comment naming main\'s commit and a marker', () => {
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }) };
  // #2643: enter at count 3, while main entered it at 3 elsewhere and then released it.
  const pr = botPr(2643, stores, st({}, { [SPEC]: r(2) }), st({ [SPEC]: q(3) }), { branch: 'quarantine/enter-2026-11-21-c3509784' });
  const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [pr] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, [2643]);
  assert.deepEqual(gh.writes.map((w) => `${w.method} ${w.path}`), ['POST issues/2643/comments', 'PATCH pulls/2643']);
  const body = gh.writes[0].fields.body;
  assert.match(body, new RegExp(`main already has it released at count 3 at \\[${sha(1).slice(0, 8)}\\]\\(https://github.com/${REPO}/commit/${sha(1)}\\)`));
  assert.ok(body.includes(OBSOLETE_MARKER));
});

test('a superseded bot PR is closed naming the newer PR, and the newer one stays open', () => {
  const stores = { [sha(1)]: st({ [SPEC]: q(3) }) };
  const old = botPr(2633, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }), { login: 'github-actions[bot]' });
  const newer = botPr(2640, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [newer, old] });
  const result = closeObsolete({ repo: REPO, api: gh.api, log: quiet });
  assert.deepEqual(result.closed, [2633]);
  assert.match(gh.writes[0].fields.body, /superseded by #2640/);
  assert.equal(newer.state, 'open');
});

test('a bot PR that is still needed stays open, and so do negative replays of the cases', () => {
  const stores = { [sha(1)]: st({}, { [SPEC]: r(2) }), [sha(2)]: st({ [SPEC]: q(3) }) };
  // #2643 against main before its competing entry landed, and a release while main still quarantines it.
  const enterPr = botPr(2643, stores, st({}, { [SPEC]: r(2) }), st({ [SPEC]: q(3) }));
  let gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [enterPr] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  const releasePr = botPr(2633, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  gh = fakeGitHub({ mainHeads: [sha(2)], stores, prs: [releasePr] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  assert.deepEqual(gh.writes, []);
});

test('mixed, unrelated or human changes stay open, whatever main holds', () => {
  const X = 'e2e/x.spec.ts';
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }) };
  const base = st({ [SPEC]: q(3), [X]: q(1) });
  const cases = [
    botPr(1, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) }), {}), // control: only SPEC changes, main holds it
    botPr(2, stores, base, st({}, { [SPEC]: r(3), [X]: r(1) })), // two specs, main holds one
    botPr(3, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) }), { files: ['e2e/quarantine.json', 'src/app.ts'] }),
    botPr(4, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) }), { login: 'miwco' }),
    botPr(5, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) }), { login: 'dependabot[bot]' }),
    botPr(6, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) }), { email: 'someone@example.com' }),
    botPr(7, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) }), { branch: 'claude/release-it' }),
    botPr(8, stores, base, { ...st({ [X]: q(1) }, { [SPEC]: r(3) }), notes: 'hand edit' }),
  ];
  cases.push(botPr(9, stores, base, st({ [X]: q(1) }, { [SPEC]: r(3) })));
  cases[8].commits = [...cases[8].commits, cases[8].commits[0]]; // a second commit on the branch
  const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: cases });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, [1]);
});

test('running twice is harmless: no second comment, a failed close is finished, a reopened PR is left alone', () => {
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }) };
  const mk = () => botPr(2753, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const pr = mk();
  const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [pr] });
  closeObsolete({ repo: REPO, api: gh.api, log: quiet });
  closeObsolete({ repo: REPO, api: gh.api, log: quiet });
  assert.equal(gh.writes.length, 2, 'the second run finds nothing open');
  // The comment landed and the close did not: the next run closes without a second comment.
  const half = mk();
  const marked = () => ({ 2753: [{ id: 5, body: `x\n${OBSOLETE_MARKER}`, created_at: '2026-12-05T10:00:00Z' }] });
  const gh2 = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [half], comments: marked(), events: { 2753: [{ event: 'reopened', created_at: '2026-12-01T10:00:00Z' }] } });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh2.api, log: quiet }).closed, [2753]);
  assert.deepEqual(gh2.writes.map((w) => w.method), ['PATCH']);
  // A person reopened it after the bot's close: it stays open for good.
  const back = mk();
  const gh3 = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [back], comments: marked(), events: { 2753: [{ event: 'closed', created_at: '2026-12-05T10:00:01Z' }, { event: 'reopened', created_at: '2026-12-05T11:00:00Z' }] } });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh3.api, log: quiet }).closed, []);
  assert.deepEqual(gh3.writes, []);
  // Two overlapping sweeps both post: the later comment is withdrawn and one stays.
  const raced = mk();
  const gh4 = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [raced], racing: { 2753: [{ id: 1, body: OBSOLETE_MARKER, created_at: '2026-12-05T20:59:59Z' }] } });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh4.api, log: quiet }).closed, [2753]);
  assert.deepEqual(gh4.writes.map((w) => w.method), ['POST', 'DELETE', 'PATCH']);
  assert.deepEqual(gh4.comments[2753].map((c) => c.id), [1]);
});

test('Rule R6: state that changes between the decision and the close is read again and decided again', () => {
  // Main moves (a revert) to a store that no longer holds the release: decided again, left open.
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }), [sha(2)]: st({ [SPEC]: q(3) }) };
  let pr = botPr(2830, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  let gh = fakeGitHub({ mainHeads: [sha(1), sha(2)], stores, prs: [pr] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  assert.deepEqual(gh.writes, []);
  // The PR's head moves to a commit a person made: it is no longer the bot's, so it stays open.
  pr = botPr(2797, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const realPr = pr.pr;
  let reads = 0;
  pr.pr = () => { const v = realPr(); if (++reads > 1) { v.head.sha = sha(9); pr.commits = [{ sha: sha(9), parents: [{ sha: sha(279700) }], commit: { author: { email: 'someone@example.com' }, committer: { email: 'someone@example.com' } } }]; } return v; };
  gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [pr] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  // The superseding PR is closed by a person meanwhile: the older one no longer counts as superseded.
  const stores3 = { [sha(1)]: st({ [SPEC]: q(3) }) };
  const old = botPr(10, stores3, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const newer = botPr(11, stores3, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const newerPr = newer.pr;
  let newerReads = 0;
  newer.pr = () => { const v = newerPr(); if (++newerReads > 1) v.state = 'closed'; return v; };
  gh = fakeGitHub({ mainHeads: [sha(1)], stores: stores3, prs: [old, newer] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  // #10, #11, #12 make one release; #12 and #11 are both closed by a person meanwhile: #10 stays open.
  const stores4 = { [sha(1)]: st({ [SPEC]: q(3) }) };
  const chain = [10, 11, 12].map((n) => botPr(n, stores4, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) })));
  for (const x of chain.slice(1)) { const real = x.pr; let n = 0; x.pr = () => { const v = real(); if (++n > 1) v.state = 'closed'; return v; }; }
  gh = fakeGitHub({ mainHeads: [sha(1)], stores: stores4, prs: chain });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed.includes(10), false);
});

test('Rule R9: unreadable main or PR list closes nothing; one unreadable PR stays open and supersedes nothing', () => {
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }) };
  const pr = botPr(2633, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  for (const fail of [(p) => p.endsWith('/commits/main'), (p) => p.includes(`ref=${sha(1)}`), (p) => p.includes('pulls?state=open')]) {
    const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [pr], failOn: fail });
    assert.throws(() => closeObsolete({ repo: REPO, api: gh.api, log: quiet }));
    assert.deepEqual(gh.writes, []);
  }
  // One PR's head store cannot be read: it stays open, and it does not supersede the older one.
  const stores2 = { [sha(1)]: st({ [SPEC]: q(3) }) };
  const old = botPr(10, stores2, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const broken = botPr(11, stores2, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  delete stores2[broken.headSha];
  let gh = fakeGitHub({ mainHeads: [sha(1)], stores: stores2, prs: [old, broken] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  // A comment that fails leaves the PR open.
  gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [botPr(2633, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }))], failOn: (p, m) => m === 'POST' });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, []);
  assert.deepEqual(gh.writes, []);
});

test('Rule R12: one pass stays within 100 API calls, and what the budget cuts off stays open', () => {
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }) };
  const prs = Array.from({ length: 20 }, (_, k) => botPr(100 + k, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) })));
  let calls = 0;
  const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs });
  const counted = (p, o) => { calls += 1; return gh.api(p, o); };
  const result = closeObsolete({ repo: REPO, api: counted, log: quiet });
  assert.ok(calls <= 100, `${calls} calls`);
  assert.ok(result.closed.length > 0 && result.closed.length < 12);
  const posts = gh.writes.filter((w) => w.method === 'POST').length, patches = gh.writes.filter((w) => w.method === 'PATCH').length;
  assert.equal(patches, result.closed.length);
  assert.ok(posts - patches <= 1, 'at most the last comment is left without its close, which the next run finishes');
});

test('the open PR list is read past its first page of 100', () => {
  const stores = { [sha(1)]: st({}, { [SPEC]: r(3) }) };
  const people = Array.from({ length: 150 }, (_, k) => botPr(3000 + k, stores, st(), st(), { login: 'miwco', branch: `claude/x-${k}` }));
  const bot = botPr(2633, stores, st({ [SPEC]: q(3) }), st({}, { [SPEC]: r(3) }));
  const gh = fakeGitHub({ mainHeads: [sha(1)], stores, prs: [...people, bot] });
  assert.deepEqual(closeObsolete({ repo: REPO, api: gh.api, log: quiet }).closed, [2633]);
});

// #2325: a configured run with nothing to quarantine hands `enter` an empty list - '' when the job
// that names the specs never ran, '[]' when it found none. That is "nothing to enter", not an error;
// a value that is not a JSON list of specs still fails, and names what it was given.
test('enter --from-json with an empty value or an empty list writes nothing and exits 0; bad input still fails', () => {
  const script = new URL('./e2e-quarantine.mjs', import.meta.url).pathname;
  const before = readFileSync(STORE_PATH, 'utf8');
  const cli = (args) => spawnSync(process.execPath, [script, 'enter', ...args], { encoding: 'utf8', windowsHide: true });
  const run = (value) => cli(['--from-json', value]);
  for (const value of ['', '   ', '[]', ' [ ] ']) {
    const res = run(value);
    assert.equal(res.status, 0, `${JSON.stringify(value)}: ${res.stderr}`);
    assert.match(res.stdout, /^quarantine: no specs to enter\.\n$/, JSON.stringify(value));
  }
  for (const value of ['[', 'e2e/x.spec.ts', '{}', '"e2e/x.spec.ts"', '[1]', '[" "]', '[" e2e/x.spec.ts"]']) {
    const res = run(value);
    assert.equal(res.status, 2, JSON.stringify(value));
    assert.match(res.stderr, /enter: --from-json must be a JSON list of spec names, got /, JSON.stringify(value));
  }
  for (const args of [['--from-json'], ['--from-json', '--run', 'https://run/1'], [A, '--from-json', '[]']]) {
    const res = cli(args);
    assert.equal(res.status, 2, args.join(' '));
    assert.match(res.stderr, /enter: pass the specs either as names or as one --from-json value/, args.join(' '));
  }
  assert.equal(readFileSync(STORE_PATH, 'utf8'), before);
});

// #3605: a coverage proof cannot be quarantined (scripts/template-coverage.mjs fails while it is),
// so its fail-then-pass opened bot PR #3537, which could never land and had no repair owner.
test('a coverage proof is never entered: only the other flaky specs go to the store', () => {
  const matrix = { rows: [
    { kind: 'type', id: 'a', status: 'covered', proof: { test: 'e2e/proof.spec.ts' } },
    { kind: 'contract', id: 'b', status: 'covered', proof: { test: 'e2e/proof.spec.ts' } },
    { kind: 'type', id: 'c', status: 'planned', proof: { test: B } },
    { kind: 'type', id: 'd', status: 'covered', proof: { observes: 'x' } },
  ] };
  const proofs = coverageProofs(matrix);
  assert.deepEqual([...proofs], [['e2e/proof.spec.ts', ['type:a', 'contract:b']]], 'a planned row or one without a test proves nothing');
  assert.deepEqual(splitProofs([A, 'e2e/proof.spec.ts', B], proofs), { quarantine: [A, B], proofs: ['e2e/proof.spec.ts'] });
  assert.deepEqual(splitProofs([A], proofs), { quarantine: [A], proofs: [] });
  assert.equal(coverageProofs(null).size, 0);
  // The committed matrix: the spec behind #3537 is a proof.
  assert.ok(readCoverageProofs().get('e2e/production-audience.spec.ts')?.length > 0);
});

test('a flaky coverage proof opens one issue assigned to the owner, and a later flake comments on it', () => {
  const fake = (open, comments = []) => {
    const calls = [];
    const gh = (args) => {
      calls.push(args);
      const url = args[3];
      if (url.includes('/issues?state=open')) return JSON.stringify(open);
      if (url.includes('/comments?')) return JSON.stringify(comments);
      if (url.endsWith('/assignees')) return JSON.stringify({ assignees: [{ login: 'owner' }] });
      if (url.endsWith('/issues')) return JSON.stringify({ number: 41 });
      return '{}';
    };
    return { calls, gh };
  };
  const spec = 'e2e/proof.spec.ts';
  const fresh = fake([]);
  const created = reportProofFlake({ spec, rows: ['type:a'], runUrl: 'https://run/1', repo: 'o/r', login: 'owner', gh: fresh.gh });
  assert.deepEqual(created, { kind: 'create', number: 41 });
  const post = fresh.calls.find((c) => c[3] === 'repos/o/r/issues');
  assert.ok(post.includes(`title=${proofFlakeTitle(spec)}`));
  const body = post.find((a) => a.startsWith('body='));
  assert.match(body, /https:\/\/run\/1/);
  assert.match(body, /`type:a`/);
  assert.match(body, /not quarantined/);
  assert.ok(fresh.calls.some((c) => c[3] === 'repos/o/r/issues/41/assignees'), 'the issue is routed to the owner');
  assert.ok(!fresh.calls.some((c) => /pulls|merge/.test(c.join(' '))), 'no pull request');

  const again = fake([{ number: 7, title: proofFlakeTitle(spec), user: { type: 'Bot' } }]);
  assert.deepEqual(reportProofFlake({ spec, rows: ['type:a'], runUrl: 'https://run/2', repo: 'o/r', login: 'owner', gh: again.gh }), { kind: 'comment', number: 7 });
  assert.ok(again.calls.some((c) => c[3] === 'repos/o/r/issues/7/comments' && c.some((a) => a.includes('https://run/2'))));
  assert.ok(!again.calls.some((c) => c[3] === 'repos/o/r/issues'), 'no second issue');

  // A re-run of the same workflow run comments nothing new.
  const rerun = fake([{ number: 7, title: proofFlakeTitle(spec), user: { type: 'Bot' } }], [{ body: 'Failed and then passed again: https://run/2.' }]);
  assert.deepEqual(reportProofFlake({ spec, rows: ['type:a'], runUrl: 'https://run/2', repo: 'o/r', login: 'owner', gh: rerun.gh }), { kind: 'none', number: 7 });
  assert.ok(!rerun.calls.some((c) => c[2] === 'POST' && c[3].endsWith('/comments')));
});

test('a spec that origin/main\'s matrix makes a proof is a proof here too, and an unread origin/main falls back to the checkout', () => {
  const mainMatrix = { rows: [{ kind: 'type', id: 'late', status: 'covered', proof: { test: 'e2e/late.spec.ts' } }] };
  const git = (args) => (args[0] === 'show' ? { status: 0, out: JSON.stringify(mainMatrix), err: '' } : { status: 0, out: '', err: '' });
  const proofs = proofsForEntry(git);
  assert.deepEqual(proofs.get('e2e/late.spec.ts'), ['type:late']);
  assert.ok(proofs.get('e2e/production-audience.spec.ts')?.length > 0, 'the checkout\'s proofs stay');
  const unread = proofsForEntry((args) => (args[0] === 'show' ? { status: 128, out: '', err: 'no ref' } : { status: 0, out: '', err: '' }));
  assert.deepEqual([...unread.keys()].sort(), [...readCoverageProofs().keys()].sort());
});

test('enter without --queue writes nothing for a coverage proof and says why', () => {
  const script = new URL('./e2e-quarantine.mjs', import.meta.url).pathname;
  const before = readFileSync(STORE_PATH, 'utf8');
  const res = spawnSync(process.execPath, [script, 'enter', 'e2e/production-audience.spec.ts', '--run', 'https://run/1'], { encoding: 'utf8', windowsHide: true });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /e2e\/production-audience\.spec\.ts is a coverage proof .* so it is not entered/);
  assert.equal(readFileSync(STORE_PATH, 'utf8'), before);
});
