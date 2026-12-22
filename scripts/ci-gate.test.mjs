// guards: scripts/ci-gate.mjs, .github/workflows/deploy-verify.yml
//
// DEPLOY ON GREEN (docs/DEPLOYMENT.md): what main's CI said about a commit, read from ci.yml's push
// run and its `CI gate` job, and how deploy-verify uses it before it judges production.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { gateState, readGate, waitForGate } from './ci-gate.mjs';

const run = (id, created, event = 'push') => ({ id, event, created_at: created });
const gate = (status, conclusion = null) => ({ name: 'CI gate', status, conclusion });

test('the gate of the newest push run decides; unfinished is pending, anything but success is failure', () => {
  assert.equal(gateState([], []), 'none', 'no push run yet');
  assert.equal(gateState([run(1, '2026-12-20T10:00:00Z', 'merge_group')], [gate('completed', 'success')]), 'none', 'a merge group run is not main\'s');
  assert.equal(gateState([run(1, '2026-12-20T10:00:00Z')], []), 'pending', 'the gate job has not started');
  assert.equal(gateState([run(1, '2026-12-20T10:00:00Z')], [gate('in_progress')]), 'pending');
  assert.equal(gateState([run(1, '2026-12-20T10:00:00Z')], [{ name: 'Build', status: 'completed', conclusion: 'success' }, gate('completed', 'success')]), 'success');
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', 'action_required']) {
    assert.equal(gateState([run(1, '2026-12-20T10:00:00Z')], [gate('completed', conclusion)]), 'failure', conclusion);
  }
});

test('reading GitHub asks for ci.yml\'s push runs on the commit and the newest run\'s jobs', () => {
  const asked = [];
  const api = (path) => {
    asked.push(path);
    if (path.includes('/workflows/ci.yml/runs')) return { workflow_runs: [run(7, '2026-12-20T10:00:00Z'), run(9, '2026-12-20T10:05:00Z')] };
    return { jobs: [gate('completed', 'success')] };
  };
  assert.equal(readGate('o/r', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { api }), 'success');
  assert.deepEqual(asked, ['repos/o/r/actions/workflows/ci.yml/runs?head_sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&event=push&per_page=10', 'repos/o/r/actions/runs/9/jobs?per_page=100']);
});

test('waiting reads until a verdict, and stops at its limit with what it last saw', () => {
  let clock = 0;
  const seen = ['none', 'pending', 'pending', 'success'];
  const reads = [];
  const state = waitForGate('o/r', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 10, { read: () => { reads.push(clock); return seen.shift(); }, sleep: (ms) => { clock += ms; }, now: () => clock });
  assert.equal(state, 'success');
  assert.equal(reads.length, 4);
  clock = 0;
  assert.equal(waitForGate('o/r', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1, { read: () => 'pending', sleep: (ms) => { clock += ms; }, now: () => clock }), 'pending');
});

test('deploy-verify waits for main\'s gate before it judges production, and a red gate never closes the alarm', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy-verify.yml', import.meta.url), 'utf8');
  assert.match(workflow, /node scripts\/ci-gate\.mjs "\$DEPLOY_SHA" --wait 45/);
  assert.match(workflow, /echo "held=true" >> "\$GITHUB_OUTPUT"/);
  assert.match(workflow, /if: \$\{\{ success\(\) && steps\.live\.outputs\.held != 'true' \}\}/);
  assert.match(workflow, /if: \$\{\{ success\(\) && steps\.compare\.outputs\.held != 'true' \}\}/);
  assert.match(workflow, /checks: read|actions: read/);
});

test('only a push run leaves a check called "Main green", because Vercel counts a skipped one as passed', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const names = [...ci.matchAll(/^ {4}name: (.*Main green.*)$/gm)].map((m) => m[1]);
  assert.deepEqual(names, ["${{ github.event_name == 'push' && 'Main green' || 'Main verdict (push to main only)' }}"]);
});

test('deploy-verify reports a commit that went live without a green gate, before it waits for one', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy-verify.yml', import.meta.url), 'utf8');
  const early = workflow.indexOf('title=Live before green');
  assert.ok(early > 0 && early < workflow.indexOf('--wait 45'));
  assert.match(workflow, /if \[ "\$\(live_commit\)" = "\$DEPLOY_SHA" \]; then live_before_green "\$GATE"; fi\n\s+echo "::notice title=Held on red/, 'and again before it calls a red commit held');
});

test('the browser check on a deployment waits until that commit is live', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy-verify.yml', import.meta.url), 'utf8');
  const job = workflow.slice(workflow.indexOf('  deep-link:'), workflow.indexOf('  drift:'));
  assert.match(job, /needs: \[verify\]/);
  assert.match(job, /needs\.verify\.result == 'success' &&\s+needs\.verify\.outputs\.held != 'true'/);
});
