// guards: scripts/configured-covered.mjs, .github/workflows/configured-suite.yml
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { MAX_AGE_HOURS, VERDICT_JOB, WAIT_MINUTES, decide, settle } from './configured-covered.mjs';

const NOW = Date.parse('2026-12-21T07:08:00Z');
const run = (over = {}) => ({ id: 7, status: 'completed', conclusion: 'success', run_attempt: 1, created_at: '2026-12-21T06:12:11Z', ...over });
const green = [{ name: VERDICT_JOB, conclusion: 'success' }];
const state = (over, jobs = green) => decide({ run: over === null ? null : run(over), jobs, now: NOW }).state;

test('only a fresh push run, green on its first attempt with a green verdict job, covers the cron', () => {
  assert.equal(state({}), 'covered');
  assert.equal(state(null), 'run');
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', null]) assert.equal(state({ conclusion }), 'run', String(conclusion));
  assert.equal(state({ run_attempt: 2 }), 'run');
  assert.equal(state({}, []), 'run');
  assert.equal(state({}, null), 'run');
  assert.equal(state({}, [{ name: VERDICT_JOB, conclusion: 'skipped' }]), 'run');
});

test('a landing run from an earlier day never covers tonight, finished or not', () => {
  const at = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
  assert.equal(state({ created_at: at(MAX_AGE_HOURS - 0.1) }), 'covered');
  assert.equal(state({ created_at: at(MAX_AGE_HOURS + 0.1) }), 'run');
  assert.equal(state({ created_at: at(MAX_AGE_HOURS + 0.1), status: 'in_progress' }), 'run');
  assert.equal(state({ created_at: undefined }), 'run');
});

/** `settle` on a fake clock: each sleep advances it, and `reads` answers in turn (the last repeats). */
const settled = async (reads) => {
  let clock = NOW;
  let i = 0;
  const answer = await settle({
    read: () => { const r = reads[Math.min(i++, reads.length - 1)]; if (r instanceof Error) throw r; return r; },
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
  return { ...answer, waited: (clock - NOW) / 60_000 };
};

test('a push run still going is waited for, then judged like any other', async () => {
  const going = { run: run({ status: 'in_progress', conclusion: null }), jobs: null };
  const done = await settled([going, going, { run: run(), jobs: green }]);
  assert.deepEqual([done.state, done.id, done.waited], ['covered', 7, 2]);
  assert.equal((await settled([going, { run: run({ conclusion: 'failure' }), jobs: green }])).state, 'run');
  const stuck = await settled([going]);
  assert.deepEqual([stuck.state, stuck.waited], ['run', WAIT_MINUTES]);
});

test('an answer GitHub does not give runs the suite', async () => {
  assert.equal((await settled([new Error('HTTP 502')])).state, 'run');
});

test('the workflow asks on the cron only, and skips the suite only on an answer', () => {
  const text = readFileSync(new URL('../.github/workflows/configured-suite.yml', import.meta.url), 'utf8');
  const job = (name) => text.slice(text.indexOf(`\n  ${name}:\n`)).split(/\n {2}(?=[a-z]+:\n)/)[1];
  const plan = job('plan');
  assert.match(plan, /\n {8}id: covered\n {8}if: \$\{\{ github\.event_name == 'schedule' \}\}\n {8}continue-on-error: true\n/);
  assert.ok(plan.includes('run: node scripts/configured-covered.mjs'));
  const cap = Number(plan.match(/timeout-minutes: \$\{\{ github\.event_name == 'schedule' && (\d+) \|\| 5 \}\}/)?.[1]);
  assert.ok(cap >= WAIT_MINUTES + 5, `the plan job's cap (${cap}) leaves no room after the wait`);
  const title = 'TITLE="Configured (authenticated) E2E suite is red"';
  assert.ok(plan.includes(title), 'a covered night still closes the rolling issue');
  assert.equal(text.split(title).length - 1, 3, 'the three steps name one issue');
  assert.match(job('shard'), /\n {4}if: \$\{\{ needs\.plan\.outputs\.covered == '' \}\}\n/);
  assert.match(job('configured'), /\n {4}if: \$\{\{ !cancelled\(\) && needs\.plan\.outputs\.covered == '' \}\}\n/);
  assert.match(job('quarantine'), /\n {4}if: \$\{\{ always\(\) && needs\.configured\.result != 'skipped' && /);
  assert.ok(text.includes(`\n    name: ${VERDICT_JOB}\n`), 'the verdict job was renamed: configured-covered.mjs reads it by name');
});
