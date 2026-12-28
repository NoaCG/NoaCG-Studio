import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { checkInputs, cloudDescription, cloudQueue, reviveReviewed } from './cloud-queue.mjs';

const SHA = 'a'.repeat(40);

/**
 * Fake `git` and `gh` that record every call and answer like GitHub would. `runs` is the sequence
 * of pull-request runs `gh run list` returns, one per look (the last repeats); each is
 * `{ status, reviewed: { status, conclusion } }`, or null for no run at all.
 */
function fakes({ remoteSha = SHA, lines = null, pr = { number: 7, url: 'https://github.com/o/r/pull/7' }, runs = [{ status: 'completed', reviewed: { status: 'completed', conclusion: 'success' } }] } = {}) {
  const calls = [];
  let look = 0;
  const current = () => runs[Math.min(look, runs.length - 1)];
  const git = (args) => {
    calls.push(['git', ...args]);
    const out = lines ?? (remoteSha ? `${remoteSha}\trefs/heads/feature` : '');
    return { status: 0, out, err: '' };
  };
  const gh = (args) => {
    calls.push(['gh', ...args]);
    if (args[0] === 'pr' && args[1] === 'list') return { status: 0, out: JSON.stringify(pr ? [pr] : []), err: '' };
    if (args[0] === 'run' && args[1] === 'list') {
      const run = current();
      look += 1;
      return { status: 0, out: JSON.stringify(run ? [{ databaseId: 42, status: run.status, workflowName: 'CI' }] : []), err: '' };
    }
    if (args[0] === 'run' && args[1] === 'view') {
      const run = runs[Math.min(look - 1, runs.length - 1)];
      return { status: 0, out: JSON.stringify({ jobs: [{ databaseId: 900, name: 'Build', status: 'completed', conclusion: 'success' }, { databaseId: 901, name: 'Reviewed', ...run.reviewed }] }), err: '' };
    }
    return { status: 0, out: '', err: '' };
  };
  return { calls, git, gh };
}

/** A clock that only moves when the code sleeps. */
function clock() {
  let t = 0;
  return { now: () => t, sleep: (ms) => { t += ms; } };
}

test('a reviewed tip still on origin is stamped and labelled, and auto-merge is left to the session', () => {
  const { calls, git, gh } = fakes();
  const result = cloudQueue({ branch: 'feature', sha: SHA, review: 'build green, specs pass', git, gh });
  assert.deepEqual(result, { number: 7, url: 'https://github.com/o/r/pull/7', reviewed: { outcome: 'passing', run: 42 } });
  const said = calls.map((c) => c.join(' '));
  assert.ok(said.some((c) => c.includes(`statuses/${SHA}`) && c.includes('context=noacg/reviewed') && c.includes('description=cloud session: build green, specs pass')));
  assert.ok(said.includes('gh pr edit 7 --add-label land'));
  // A workflow token's auto-merge never reaches the queue (pull requests 392 and 393).
  assert.ok(!said.some((c) => c.startsWith('gh pr merge')));
  // Its own run already passed Reviewed: nothing re-run, no second run dispatched.
  assert.ok(!said.some((c) => c.startsWith('gh run rerun') || c.startsWith('gh workflow run')));
});

test('a branch that moved after its review is refused before anything is stamped', () => {
  const { calls, git, gh } = fakes({ remoteSha: 'b'.repeat(40) });
  assert.throws(() => cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', git, gh }), /not the reviewed/);
  assert.equal(calls.filter(([tool]) => tool === 'gh').length, 0);
});

test('a branch that contains another unlanded branch is refused before the stamp, unless that is declared', () => {
  const parent = 'c'.repeat(40);
  const lines = `${SHA}\trefs/heads/feature\n${parent}\trefs/heads/other`;
  const stacked = () => {
    const fake = fakes({ lines });
    const gh = (args) => (args.some((a) => a.includes('/compare/main...')) ? { status: 0, out: `${parent}\n${SHA}`, err: '' } : fake.gh(args));
    return { ...fake, gh };
  };
  const refused = stacked();
  assert.throws(() => cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', git: refused.git, gh: refused.gh }), /feature contains other[\s\S]*lands_too=other/);
  assert.ok(!refused.calls.some((c) => c.join(' ').includes('statuses/')));
  const declared = stacked();
  assert.equal(cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', landsToo: 'other', git: declared.git, gh: declared.gh }).number, 7);
});

test('no open pull request, or no branch on origin, is refused with what to do', () => {
  const noPr = fakes({ pr: null });
  assert.throws(() => cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', git: noPr.git, gh: noPr.gh }), /no open pull request/);
  const noBranch = fakes({ remoteSha: '' });
  assert.throws(() => cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', git: noBranch.git, gh: noBranch.gh }), /not on origin/);
});

test('inputs that cannot be a landing are refused', () => {
  assert.match(checkInputs({ branch: 'main', sha: SHA, review: 'ok' }), /not a branch/);
  assert.match(checkInputs({ branch: 'feature', sha: 'abc123', review: 'ok' }), /40-character/);
  assert.match(checkInputs({ branch: 'feature', sha: SHA, review: '  ' }), /verdict is empty/);
  assert.equal(checkInputs({ branch: 'feature', sha: SHA, review: 'ok' }), null);
});

test('the stamp says whose verdict it is, and fits the status field', () => {
  assert.equal(cloudDescription('  build\n green  '), 'cloud session: build green');
  assert.equal(cloudDescription('x'.repeat(300)).length, 140);
});

test('only the exact branch counts: a longer name ending the same way is never read as its tip', () => {
  // What a suffix match returns for `feature`: another branch first, at the reviewed sha, and the
  // real branch after it, moved on.
  const lines = `${SHA}\trefs/heads/claude/feature\n${'b'.repeat(40)}\trefs/heads/feature`;
  const { calls, git, gh } = fakes({ lines });
  assert.throws(() => cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', git, gh }), /not the reviewed/);
  assert.equal(calls.filter(([tool]) => tool === 'gh').length, 0);
  assert.deepEqual(calls[0], ['git', 'ls-remote', 'origin', 'refs/heads/feature']);
});

test('a Reviewed that failed before the stamp existed is re-run once its run finishes', () => {
  // Measured on pull request 390: the red job in the pull request's own run held it out of the queue
  // even with a green Reviewed from a dispatched run, and a job cannot be re-run mid-run.
  const failed = { status: 'completed', conclusion: 'failure' };
  const { calls, git, gh } = fakes({ runs: [{ status: 'in_progress', reviewed: failed }, { status: 'in_progress', reviewed: failed }, { status: 'completed', reviewed: failed }] });
  const { now, sleep } = clock();
  const result = cloudQueue({ branch: 'feature', sha: SHA, review: 'ok', git, gh, now, sleep, pollMs: 1000 });
  assert.deepEqual(result.reviewed, { outcome: 'rerun', run: 42 });
  const said = calls.map((c) => c.join(' '));
  assert.deepEqual(said.filter((c) => c.startsWith('gh run rerun')), ['gh run rerun 42 --job 901']);
  // The stamp comes first, so the re-run reads a status that is already there.
  assert.ok(said.findIndex((c) => c.includes('statuses/')) < said.findIndex((c) => c.startsWith('gh run rerun')));
});

test('a Reviewed still waiting reads the stamp by itself, and is left alone', () => {
  const { calls, gh } = fakes({ runs: [{ status: 'in_progress', reviewed: { status: 'in_progress', conclusion: null } }] });
  assert.deepEqual(reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock() }), { outcome: 'passing', run: 42 });
  assert.ok(!calls.some(([, verb, sub]) => verb === 'workflow' || (verb === 'run' && sub === 'rerun')));
});

test('no pull-request run on the tip asks for both workflows with a required check', () => {
  const { calls, gh } = fakes({ runs: [null] });
  assert.deepEqual(reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock() }), { outcome: 'dispatched' });
  assert.deepEqual(calls.map((c) => c.join(' ')).filter((c) => c.includes('workflow run')), ['gh workflow run ci.yml --ref feature', 'gh workflow run reviewed.yml --ref feature']);
});

test('a run still going at the bound is reported, never re-run half-way', () => {
  const failed = { status: 'completed', conclusion: 'failure' };
  const { calls, gh } = fakes({ runs: [{ status: 'in_progress', reviewed: failed }] });
  const result = reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock(), waitMs: 5000, pollMs: 1000 });
  assert.deepEqual(result, { outcome: 'timeout', run: 42 });
  assert.ok(!calls.some((c) => c[1] === 'run' && c[2] === 'rerun'));
});

test('a denied Actions read refuses instead of pretending the PR has no run and dispatching', () => {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    return { status: 1, out: '', err: 'HTTP 403: Resource not accessible by integration' };
  };
  assert.throws(() => reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock() }), /403/);
  assert.equal(calls.length, 1);
});

test('malformed Actions output refuses instead of dispatching a duplicate CI run', () => {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    return { status: 0, out: '<not JSON>', err: '' };
  };
  assert.throws(() => reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock() }), /JSON/);
  assert.equal(calls.length, 1);
});

/** `gh` over several runs of one commit: `runs` maps a run id to its workflow, state and jobs. */
function severalRuns(runs) {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(' '));
    if (args[1] === 'list') return { status: 0, out: JSON.stringify(Object.entries(runs).map(([id, run]) => ({ databaseId: Number(id), status: run.status, workflowName: run.workflow }))), err: '' };
    if (args[1] === 'view') return { status: 0, out: JSON.stringify({ jobs: runs[args[2]].jobs }), err: '' };
    if (args[1] === 'rerun') runs[args[2]] = { ...runs[args[2]], status: 'in_progress', jobs: [{ databaseId: 1, name: 'Reviewed', status: 'queued', conclusion: null }] };
    return { status: 0, out: '', err: '' };
  };
  return { gh, calls, reruns: () => calls.filter((c) => c.startsWith('run rerun')) };
}
const reviewedJob = (conclusion, databaseId = 901) => ({ databaseId, name: 'Reviewed', status: conclusion ? 'completed' : 'in_progress', conclusion });
const build = { databaseId: 900, name: 'Build', status: 'in_progress', conclusion: null };

test('#1341: Reviewed in its own workflow is re-run while CI is still going', () => {
  const { gh, reruns } = severalRuns({
    42: { workflow: 'CI', status: 'in_progress', jobs: [build] },
    43: { workflow: 'Reviewed', status: 'completed', jobs: [reviewedJob('failure', 902)] },
  });
  const { now, sleep } = clock();
  assert.deepEqual(reviveReviewed({ branch: 'feature', sha: SHA, gh, now, sleep }), { outcome: 'rerun', run: 43 });
  assert.deepEqual(reruns(), ['run rerun 43 --job 902']);
  assert.equal(now(), 0, 'no wait for the CI run');
});

test('#1341: with a red Reviewed in both workflows (a CI run from before the move), each is re-run once, when its own run has finished', () => {
  const runs = {
    42: { workflow: 'CI', status: 'in_progress', jobs: [reviewedJob('failure')] },
    43: { workflow: 'Reviewed', status: 'completed', jobs: [reviewedJob('failure', 902)] },
  };
  const { gh, reruns } = severalRuns(runs);
  const { now, sleep } = clock();
  const slept = (ms) => { sleep(ms); if (now() >= 3000) runs[42].status = 'completed'; };
  assert.deepEqual(reviveReviewed({ branch: 'feature', sha: SHA, gh, now, sleep: slept, waitMs: 60_000, pollMs: 1000 }), { outcome: 'rerun', run: 43 });
  assert.deepEqual(reruns(), ['run rerun 43 --job 902', 'run rerun 42 --job 901']);
});

test('#1341: one look without waiting re-runs what it can and says what is left', () => {
  const { gh, reruns } = severalRuns({
    42: { workflow: 'CI', status: 'in_progress', jobs: [reviewedJob('failure')] },
    43: { workflow: 'Reviewed', status: 'completed', jobs: [reviewedJob('failure', 902)] },
  });
  assert.deepEqual(reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock(), waitMs: 0 }), { outcome: 'timeout', run: 42 });
  assert.deepEqual(reruns(), ['run rerun 43 --job 902']);
});

test('#1341: another workflow of the pull request is no reason to skip the missing CI run', () => {
  const { gh, calls } = severalRuns({ 44: { workflow: 'Catalog gates', status: 'completed', jobs: [] } });
  assert.deepEqual(reviveReviewed({ branch: 'feature', sha: SHA, gh, ...clock(), observe() {} }), { outcome: 'dispatched' });
  assert.deepEqual(calls.filter((c) => c.startsWith('workflow run')), ['workflow run ci.yml --ref feature', 'workflow run reviewed.yml --ref feature']);
});

test('#1341: reviewed.yml always answers on pull requests and merge groups, under the required name', () => {
  const read = (name) => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
  const own = read('reviewed');
  assert.match(own, /^on:\n {2}pull_request:\n {2}merge_group:\n {2}workflow_dispatch:\n/m);
  assert.match(own, /^ {4}name: Reviewed$/m);
  // A skipped job passes a required check, so the one condition must let every pull request and
  // merge group through, and a dispatch unless it says otherwise.
  // The others are the checkout's two more tries, steps.
  assert.deepEqual(own.match(/^ +(?:- )?if:.*$/gm), ["    if: github.event_name == 'pull_request' || github.event_name == 'merge_group' || (github.event_name == 'workflow_dispatch' && inputs.require_review && github.ref != 'refs/heads/main')", "        if: ${{ steps.code.outcome != 'success' }}", "        if: ${{ steps.code.outcome != 'success' && steps.again.outcome != 'success' }}"]);
  assert.match(own, /require_review:\n(?: {8}.*\n)* {8}default: true\n/);
  assert.match(own, /run: node scripts\/reviewed-status\.mjs/);
  // Two jobs of a required name have no defined answer.
  for (const file of readdirSync(new URL('../.github/workflows/', import.meta.url))) {
    if (file !== 'reviewed.yml') assert.doesNotMatch(read(file.replace(/\.yml$/, '')), /^ {4}name: Reviewed$/m, file);
  }
});
