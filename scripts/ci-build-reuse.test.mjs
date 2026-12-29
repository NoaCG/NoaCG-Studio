// guards: scripts/ci-build-reuse.mjs, .github/workflows/ci.yml
//
// BUILD REUSE ON MAIN (docs/work-specs/cicd-followup/evidence/build-reuse-experiment.md): a push to
// main may skip its Build only for an even SHA, only on an exact-SHA merge-group run whose Build
// really built and passed, and every other answer, an error included, builds. ci.yml keeps every
// other event building whatever the script says.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { annotation, BUILD_JOB, BUILD_STEP as STEP, decide, findSource, inReuseHalf } from './ci-build-reuse.mjs';

const EVEN = '14c9f058803a2bfa6d57ef56f305ccd79e5ffd48';
const ODD = '14c9f058803a2bfa6d57ef56f305ccd79e5ffd47';
const main = (sha = EVEN, extra = {}) => ({ GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha, GH_REPO: 'o/r', ...extra });
const run = (id, sha = EVEN, extra = {}) => ({ id, event: 'merge_group', head_sha: sha, run_attempt: 1, created_at: `2026-12-22T10:0${id % 10}:00Z`, html_url: `https://github.com/o/r/actions/runs/${id}`, ...extra });
const build = (status, conclusion = null, step = conclusion, extra = {}) => ({ id: 900, name: 'Build', status, conclusion, steps: [{ name: 'Set up job', conclusion: 'success' }, { name: STEP, conclusion: step }], ...extra });

/** A fake GitHub: runs for the runs query, jobs by run id. Records every path asked. */
function fakeApi(runs, jobsById) {
  const asked = [];
  const api = (path) => {
    asked.push(path);
    if (path.includes('/workflows/ci.yml/runs?')) return { workflow_runs: runs };
    const id = Number(path.match(/runs\/(\d+)\/jobs/)[1]);
    return { jobs: jobsById[id] ?? [] };
  };
  return { api, asked };
}

test('the split: every even last hex digit reuses, every odd one is the control, and a malformed SHA is neither', () => {
  for (const digit of '02468ace') assert.equal(inReuseHalf(`${'f'.repeat(39)}${digit}`), true, digit);
  for (const digit of '13579bdf') assert.equal(inReuseHalf(`${'0'.repeat(39)}${digit}`), false, digit);
  for (const bad of ['', undefined, '14c9f058', `${'A'.repeat(39)}0`, `${'0'.repeat(41)}`]) assert.equal(inReuseHalf(bad), false, String(bad));
});

// THE REFERENCE MODEL: the Rules R1-R5 read as one line each, over the facts of a case, not over
// GitHub's shapes. Every combination of facts is run through the real decision on a fake GitHub
// built from the same facts, and the two must agree.
const FACTS = {
  event: ['push', 'pull_request', 'merge_group', 'workflow_dispatch'],
  ref: ['refs/heads/main', 'refs/heads/other'],
  digit: ['8', '7'],
  killSwitch: [undefined, '', 'on', 'off', 'OFF', ' Off '],
  run: ['none', 'same-sha', 'other-sha', 'push-event'],
  job: ['green', 'red', 'cancelled', 'unfinished', 'step-skipped', 'no-step', 'missing', 'two'],
  api: ['ok', 'throws'],
};
function oracle(f) {
  if (f.event !== 'push' || f.ref !== 'refs/heads/main') return false; // R1
  if (f.digit !== '8') return false; // R2: odd is the control
  if (typeof f.killSwitch === 'string' && f.killSwitch.trim().toLowerCase() === 'off') return false; // R3
  if (f.api !== 'ok') return false; // R5
  return f.run === 'same-sha' && f.job === 'green'; // R4
}
function github(f, sha) {
  if (f.api === 'throws') return { api: () => { throw new Error('HTTP 502'); } };
  const runs = { none: [], 'same-sha': [run(1, sha)], 'other-sha': [run(1, `${sha.slice(0, 39)}0`)], 'push-event': [run(1, sha, { event: 'push' })] }[f.run];
  const jobs = {
    green: [build('completed', 'success')],
    red: [build('completed', 'failure')],
    cancelled: [build('completed', 'cancelled')],
    unfinished: [build('in_progress', null)],
    'step-skipped': [build('completed', 'success', 'skipped')],
    'no-step': [{ id: 900, name: 'Build', status: 'completed', conclusion: 'success', steps: [] }],
    missing: [{ id: 901, name: 'Factory gates', status: 'completed', conclusion: 'success', steps: [{ name: STEP, conclusion: 'success' }] }],
    two: [build('completed', 'success'), build('completed', 'success', 'success', { id: 902 })],
  }[f.job];
  return { api: fakeApi(runs, { 1: jobs }).api };
}
function* cases(keys = Object.keys(FACTS), f = {}) {
  if (keys.length === 0) { yield { ...f }; return; }
  const [key, ...rest] = keys;
  for (const value of FACTS[key]) yield* cases(rest, { ...f, [key]: value });
}

test('the decision agrees with the reference model in every combination of facts', () => {
  let count = 0;
  let reused = 0;
  for (const f of cases()) {
    const sha = `${EVEN.slice(0, 39)}${f.digit}`;
    const env = { GITHUB_EVENT_NAME: f.event, GITHUB_REF: f.ref, GITHUB_SHA: sha, GH_REPO: 'o/r', ...(f.killSwitch === undefined ? {} : { REUSE_SWITCH: f.killSwitch }) };
    const verdict = decide(env, github(f, sha));
    assert.equal(verdict.reused, oracle(f), JSON.stringify(f));
    if (verdict.reused) assert.equal(verdict.source.sha, sha, 'a source is always on the push SHA');
    count += 1;
    reused += verdict.reused ? 1 : 0;
  }
  assert.ok(count > 6000 && reused > 0 && reused < count, `${reused} of ${count}`);
});

test('decide asks only for ci.yml, names the source exactly, and an ineligible run asks GitHub nothing', () => {
  const { api, asked } = fakeApi([run(50051641852, EVEN, { run_attempt: 2 })], { 50051641852: [build('completed', 'success')] });
  assert.deepEqual(decide(main(), { api }), { reused: true, reason: 'reused', source: { run: 50051641852, attempt: 2, sha: EVEN, job: 900, url: 'https://github.com/o/r/actions/runs/50051641852' } });
  assert.deepEqual(asked, [`repos/o/r/actions/workflows/ci.yml/runs?event=merge_group&head_sha=${EVEN}&per_page=20`, 'repos/o/r/actions/runs/50051641852/jobs?per_page=100']);
  for (const env of [main(ODD), main(EVEN, { REUSE_SWITCH: 'off' }), main(EVEN, { GITHUB_EVENT_NAME: 'merge_group' })]) {
    const fake = fakeApi([run(1)], { 1: [build('completed', 'success')] });
    assert.equal(decide(env, { api: fake.api }).reused, false);
    assert.deepEqual(fake.asked, []);
  }
  assert.equal(decide(main(), { api: () => ({}) }).reused, false, 'an unreadable answer builds');
  assert.equal(decide(main(), { api: () => null }).reused, false, 'a null answer builds');
  assert.deepEqual(decide(main(), { api: () => { throw new Error('HTTP 502: Bad Gateway\nmore'); } }), { reused: false, reason: 'api-error', error: 'HTTP 502: Bad Gateway' });
});

test('with several runs on the SHA, the newest one whose Build built and passed is the source', () => {
  const jobs = { 1: [build('completed', 'success')], 2: [build('completed', 'failure')] };
  assert.equal(findSource(EVEN, [run(1), run(2)], (id) => jobs[id]).run.id, 1);
});

test('the annotation is one line with every field, on both outcomes', () => {
  const id = { commit: EVEN, tree: 'a'.repeat(40), parents: `${'b'.repeat(40)},${'c'.repeat(40)}` };
  const tail = `commit=${EVEN} tree=${'a'.repeat(40)} parents=${'b'.repeat(40)},${'c'.repeat(40)}`;
  assert.equal(annotation({ reused: true, reason: 'reused', source: { run: 5, attempt: 1, sha: EVEN, job: 9 } }, id),
    `::notice title=Build reuse::decision=reuse reason=reused ${tail} source_run=5 source_attempt=1 source_sha=${EVEN} source_job=9`);
  assert.equal(annotation({ reused: false, reason: 'control-half' }, id),
    `::notice title=Build reuse::decision=build reason=control-half ${tail} source_run= source_attempt= source_sha= source_job=`);
});

test('run as ci.yml runs it, the script exits 0, annotates, and writes no output when gh is unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'build-reuse-'));
  try {
    const output = join(dir, 'output');
    const summary = join(dir, 'summary');
    const script = fileURLToPath(new URL('./ci-build-reuse.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true, env: { PATH: dir, ...main(), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^::notice title=Build reuse::decision=build reason=api-error /);
    assert.match(readFileSync(summary, 'utf8'), /^Build runs in full \(api-error: /);
    assert.throws(() => readFileSync(output, 'utf8'), /ENOENT/, 'no output: the Build runs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// R1 IN THE WORKFLOW. Each later step's `if:` is evaluated here as GitHub would, for every event,
// ref and output: only a push to main whose reuse step said `reused=true` skips a step, and the
// output changes nothing anywhere else (a pull request or merge group answering `reused=true`
// still builds).
const toJs = (expr) => expr
  .replace(/steps\.reuse\.outputs\.reused/g, 'c.reused')
  .replace(/github\.event_name/g, 'c.event')
  .replace(/github\.ref/g, 'c.ref')
  .replace(/!=/g, '!==')
  .replace(/([^!=])==/g, '$1===');

test('ci.yml: the reuse step comes right after checkout, cannot fail the job, and only a main push it reused skips the rest', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = workflow.match(/\n {2}build:\n([\s\S]*?)\n {2}[a-z][a-z-]*:\n/)[1];
  assert.match(job, /\n {4}permissions:\n {6}contents: read\n {6}actions: read( #[^\n]*)?\n {4}steps:/);
  const steps = job.split(/\n {6}- /).slice(1);
  // The checkout's two more tries, for one that failed or stood still (checkout-second-try.test.mjs).
  for (const again of steps.splice(1, 2)) assert.match(again, /^uses: actions\/checkout@.*\n(?: {8}id: again\n)? {8}if: \$\{\{ steps\.code\.outcome != 'success' /);
  assert.match(steps[0], /^uses: actions\/checkout@/);
  assert.match(steps[1], /id: reuse\n/);
  assert.match(steps[1], /continue-on-error: true\n/);
  assert.match(steps[1], /timeout-minutes: 2\n/, 'a hung step cannot hold the job');
  assert.match(steps[1], /run: node scripts\/ci-build-reuse\.mjs/);
  assert.match(steps[1], /REUSE_SWITCH: \$\{\{ vars\.CI_REUSE_MAIN_BUILD \}\}/);
  assert.doesNotMatch(steps[1], /\n {8}if:/, 'it runs on every event (the annotation, R7)');
  const later = steps.slice(2);
  assert.ok(later.length >= 4, 'setup-node, node-modules, the protection check and the build');
  const contexts = [];
  for (const event of ['push', 'pull_request', 'merge_group', 'workflow_dispatch']) {
    for (const ref of ['refs/heads/main', 'refs/pull/1/merge', 'refs/heads/gh-readonly-queue/main/pr-1']) {
      for (const reused of ['true', '']) contexts.push({ event, ref, reused });
    }
  }
  for (const step of later) {
    const name = step.split('\n')[0];
    const expr = step.match(/\n {8}if: \$\{\{ (.+) \}\}\n/)?.[1];
    assert.ok(expr, `${name} has a condition`);
    assert.doesNotMatch(expr, /[^\w./!=&|()' -]/, `${name}: only the operators the evaluator here knows`);
    const evaluate = new Function('c', `return (${toJs(expr)});`);
    for (const c of contexts) {
      if (c.event === 'push' && c.ref === 'refs/heads/main' && c.reused === 'true') assert.equal(evaluate(c), false, `${name} skips on a reused main push`);
      else assert.equal(evaluate(c), evaluate({ ...c, reused: '' }), `${name}: the output changes nothing for ${JSON.stringify(c)}`);
    }
    const protection = name.startsWith('name: E2E protection check');
    assert.equal(evaluate({ event: 'push', ref: 'refs/heads/main', reused: '' }), !protection, `${name} on a main push that builds`);
    if (protection) assert.ok(evaluate({ event: 'merge_group', ref: 'refs/heads/gh-readonly-queue/main/pr-1', reused: 'true' }), 'the protection check keeps running in a merge group');
  }
  // R4 reads the source by these names; a rename here would quietly end every reuse.
  assert.match(job, new RegExp(`^ {4}name: ${BUILD_JOB}\\n`));
  assert.equal(later.at(-1).split('\n')[0], `name: ${STEP}`);
});
