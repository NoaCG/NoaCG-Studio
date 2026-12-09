// node --test docs/work-specs/cicd-followup/evidence/phase-cf12-measure.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { chargeRuns } from './phase-cf12-measure.mjs';

const SINCE = '2026-11-03T12:00:00Z';
const BRANCH = 'claude/fix-2022-image-analysis-400';
// #2052 and #2076 both used one branch (#2138). GitHub no longer links the older runs to a pull request.
const pr2052 = { number: 2052, head: { ref: BRANCH }, created_at: '2026-11-04T11:48:33Z', merged_at: '2026-11-04T12:42:28Z' };
const pr2076 = { number: 2076, head: { ref: BRANCH }, created_at: '2026-11-04T12:54:34Z', merged_at: '2026-11-04T13:50:21Z' };
const prRun = (id, created_at, pull_requests = []) => ({ id, event: 'pull_request', head_branch: BRANCH, created_at, pull_requests });
const earlier = [
  prRun(41823937426, '2026-11-04T11:48:37Z'),
  prRun(41824283118, '2026-11-04T11:52:10Z'),
  prRun(41824924860, '2026-11-04T11:56:40Z'),
  prRun(41825572060, '2026-11-04T12:00:50Z'),
  prRun(41826199223, '2026-11-04T12:05:02Z'),
];
const later = [prRun(1, '2026-11-04T12:55:00Z'), prRun(2, '2026-11-04T13:20:00Z')];
const ids = (runs) => runs.map((r) => r.id);

test('a reused branch does not charge the later change for runs created before it was opened', () => {
  const charged = chargeRuns([pr2052, pr2076], [...earlier, ...later], [], SINCE);
  assert.deepEqual(ids(charged.get(2052)), ids(earlier));
  assert.deepEqual(ids(charged.get(2076)), [1, 2]);
});

test('merge_group runs are charged by the pull request number in their branch', () => {
  const group = { id: 9, event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-2076-abc', created_at: '2026-11-04T13:40:00Z' };
  const other = { id: 10, event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-20760-abc', created_at: '2026-11-04T13:41:00Z' };
  assert.deepEqual(ids(chargeRuns([pr2076], later, [group, other], SINCE).get(2076)), [1, 2, 9]);
});

test('a run charged to two changes is refused, naming the run and both changes', () => {
  // Two changes open on one branch at once: nothing tells their unlinked runs apart.
  const overlapping = { ...pr2076, created_at: '2026-11-04T11:40:00Z' };
  assert.throws(() => chargeRuns([pr2052, overlapping], earlier, [], SINCE), /run 41823937426 is charged to two changes: #2052 and #2076/);
});
