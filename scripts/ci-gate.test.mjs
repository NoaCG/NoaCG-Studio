// guards: scripts/ci-gate.mjs, .github/workflows/deploy-verify.yml
//
// DEPLOY ON GREEN (docs/DEPLOYMENT.md): what main's CI said about a commit, read from ci.yml's push
// run and its `CI gate` job, and how deploy-verify uses it before it judges production.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { gateState, gateSuperseded, readGate, readGateAgain, waitForGate } from './ci-gate.mjs';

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

test('an empty run list is read once more, and every other answer stands as first read', () => {
  const look = (...answers) => {
    const waits = [];
    const state = readGateAgain('o/r', 'a'.repeat(40), { read: () => answers.shift(), sleep: (ms) => { waits.push(ms); } });
    return [state, waits.length, answers.length];
  };
  assert.deepEqual(look('none', 'success'), ['success', 1, 0], 'GitHub had left the run out');
  assert.deepEqual(look('none', 'none', 'success'), ['none', 1, 1], 'one more look, no more');
  assert.deepEqual(look('none', 'pending'), ['pending', 1, 0], 'live before green is still reported');
  assert.deepEqual(look('pending', 'success'), ['pending', 0, 1], 'an unfinished gate is reported at once');
  assert.deepEqual(look('failure', 'success'), ['failure', 0, 1]);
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
  assert.match(workflow, /if: \$\{\{ success\(\) && steps\.live\.outputs\.held != 'true' && steps\.failed\.outputs\.held != 'true' \}\}/);
  assert.match(workflow, /if: \$\{\{ success\(\) && steps\.compare\.outputs\.held != 'true' \}\}/);
  assert.match(workflow, /actions: read/);
  assert.match(workflow, /checks: read/);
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

test('whether a run was replaced is asked of the newest push run on the commit', () => {
  const asked = [];
  const superseded = (id, { repo }) => { asked.push([id, repo]); return true; };
  const api = () => ({ workflow_runs: [run(7, '2026-12-20T10:00:00Z'), run(9, '2026-12-20T10:05:00Z')] });
  assert.equal(gateSuperseded('o/r', 'a'.repeat(40), { api, superseded }), true);
  assert.deepEqual(asked, [[9, 'o/r']]);
  assert.equal(gateSuperseded('o/r', 'a'.repeat(40), { api: () => ({}), superseded }), false, 'no push run, no evidence');
});

test('a failed deployment is held only when Vercel blames the checks and a newer landing replaced them', { skip: process.platform === 'win32' && 'runs the step in bash' }, (t) => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy-verify.yml', import.meta.url), 'utf8');
  const step = workflow.slice(workflow.indexOf('- name: Report a failed production deployment'), workflow.indexOf('- name: Verify the live site'));
  const script = step.slice(step.indexOf('run: |') + 6).replaceAll(/\$\{\{.*?\}\}/g, 'x');
  const dir = mkdtempSync(join(tmpdir(), 'deploy-verify-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Stands in for `node scripts/ci-gate.mjs`: prints what the step should read.
  writeFileSync(join(dir, 'node'), '#!/bin/sh\n[ "$SUPERSEDED" = unreadable ] && exit 2\necho "$SUPERSEDED"\n');
  chmodSync(join(dir, 'node'), 0o755);
  const outcome = (description, superseded) => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const res = spawnSync('bash', ['-e', '-c', script], { encoding: 'utf8', windowsHide: true, env: { PATH: `${dir}:${process.env.PATH}`, DESCRIPTION: description, SUPERSEDED: superseded, DEPLOY_SHA: 'a'.repeat(40), GITHUB_OUTPUT: output } });
    return [res.status, readFileSync(output, 'utf8').trim()];
  };
  const checks = 'Checks for Deployment have failed';
  assert.deepEqual(outcome(checks, 'true'), [0, 'held=true']);
  assert.deepEqual(outcome(checks, 'false'), [1, ''], 'main is really red');
  assert.deepEqual(outcome(checks, 'unreadable'), [1, ''], 'GitHub could not be read');
  assert.deepEqual(outcome('Deployment has failed', 'true'), [1, ''], 'the build failed, whatever landed since');
  assert.deepEqual(outcome('', 'true'), [1, '']);
});
