// Old GitHub branches: archived and deleted in one push, or left exactly as they are.
// guards: scripts/stale-branches.mjs
//
// docs/work-specs/stale-branches/spec.md. Real repositories with a local bare "origin"; only the
// questions GitHub itself answers (pull requests, issues) are supplied.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { archiveRef, assessBranches, dailyBranchSweep, judgeBranch, names, sweepBranches } from './stale-branches.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-17T12:00:00Z');
const daysAgo = (days) => new Date(NOW - days * DAY).toISOString();

function runGit(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed:\n${res.stderr || res.stdout}`);
  return res.stdout.trim();
}

function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'noacg-branches-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const primary = join(root, 'repo');
  runGit(root, 'init', '--bare', '--initial-branch=main', 'origin.git');
  runGit(root, 'clone', join(root, 'origin.git'), primary);
  runGit(primary, 'config', 'user.name', 'Branch Tests');
  runGit(primary, 'config', 'user.email', 'branch-tests@example.invalid');
  writeFileSync(join(primary, 'README.md'), 'initial\n');
  runGit(primary, 'add', '.');
  runGit(primary, 'commit', '-m', 'Initial commit');
  runGit(primary, 'push', '-u', 'origin', 'main');
  return primary;
}

/** A branch on origin only, with one commit made `days` ago; returns its head. */
function push(primary, name, days, file = 'docs/probe.txt', lines = 1) {
  runGit(primary, 'checkout', '-q', '-b', name, 'main');
  mkdirSync(dirname(join(primary, file)), { recursive: true });
  writeFileSync(join(primary, file), Array.from({ length: lines }, (_, i) => `${name} line ${i}\n`).join(''));
  return commitAs(primary, name, days);
}

/** Commit everything in the tree as `days` ago, push it as `name`, and go back to main. */
function commitAs(primary, name, days) {
  runGit(primary, 'add', '.');
  const env = { ...process.env, GIT_COMMITTER_DATE: daysAgo(days), GIT_AUTHOR_DATE: daysAgo(days) };
  assert.equal(spawnSync('git', ['commit', '-qm', name], { cwd: primary, env, windowsHide: true }).status, 0);
  const head = runGit(primary, 'rev-parse', 'HEAD');
  runGit(primary, 'push', '-q', 'origin', name);
  runGit(primary, 'checkout', '-q', 'main');
  runGit(primary, 'branch', '-D', name);
  return head;
}

const github = ({ prs = {}, issues = '', bases = [], pushed = {} } = {}) => ({
  openIssueText: () => issues,
  openBases: () => bases,
  lastPush: (branch) => (branch in pushed ? NOW - pushed[branch] * DAY : -Infinity),
  pullRequests: (branch) => prs[branch] ?? [],
});
const onOrigin = (primary) => runGit(primary, 'ls-remote', 'origin').split('\n').map((line) => line.split('\t')[1]);

test('a branch goes 7 days after its pull request ended, or 30 days after its last commit without one', () => {
  const judge = (committed, prs = [], lines = 0, pushed = committed) =>
    judgeBranch({ committedAt: NOW - committed * DAY, pushedAt: NOW - pushed * DAY, prs, workLines: () => lines, now: NOW }).action;
  const closed = (days) => [{ number: 1, state: 'closed', closedAt: daysAgo(days) }];
  assert.equal(judge(40, closed(6)), 'keep');
  assert.equal(judge(40, closed(7)), 'archive');
  assert.equal(judge(8, closed(40), 500), 'keep', 'commits after the close get the longer window');
  assert.equal(judge(31, closed(40), 500), 'report', 'and are reported: that pull request never covered them');
  assert.equal(judge(40, closed(39), 500), 'archive', 'what the closed pull request held was decided');
  assert.equal(judge(40, closed(39), 0, 1), 'keep', 'a branch restored yesterday stays, old as its commits are');
  assert.equal(judge(40, [...closed(30), { number: 2, state: 'open', closedAt: null }]), 'keep');
  assert.equal(judge(29), 'keep');
  assert.equal(judge(30), 'archive');
  assert.equal(judge(30, [], 500), 'report', 'product code nobody decided about is kept');
  assert.equal(judge(30, [], null), 'report', 'what cannot be compared is not guessed about');
  assert.equal(judge(NaN), 'keep');
});

test('a due branch moves to the archive with its commits, and the ones still wanted stay', (t) => {
  const primary = makeRepo(t);
  const due = push(primary, 'codex/probe', 40);
  const wanted = ['agent-toolkit-dist', 'claude/noacg-recovery/plan-x-2030-01-01', 'claude/base', 'codex/named', 'claude/here'];
  for (const name of [...wanted, 'codex/named-longer']) push(primary, name, 40);
  push(primary, 'claude/fresh', 1);
  push(primary, 'claude/feature', 40, 'src/feature.ts', 30);
  runGit(primary, 'worktree', 'add', '-q', '-b', 'claude/here', join(primary, '..', 'here'), 'origin/claude/here');
  const result = sweepBranches(primary, { now: NOW, github: github({ bases: ['claude/base'], issues: 'Use `codex/named` as reference.' }) });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.archived.map((b) => b.name).sort(), ['codex/named-longer', 'codex/probe']);
  assert.match(result.report.join(), /^origin\/claude\/feature: .*product code or a spec/);
  assert.deepEqual(
    onOrigin(primary).filter((ref) => ref.startsWith('refs/heads/')).sort(),
    ['main', 'claude/fresh', 'claude/feature', ...wanted].map((name) => `refs/heads/${name}`).sort(),
  );
  runGit(primary, 'fetch', 'origin', archiveRef({ name: 'codex/probe', head: due }));
  assert.equal(runGit(primary, 'rev-parse', 'FETCH_HEAD'), due, 'the archive holds the exact tip');
});

test('an undecided spec, new artwork and a branch with no shared history are reported, and stop nothing else', (t) => {
  const primary = makeRepo(t);
  push(primary, 'claude/idea', 40, 'docs/work-specs/idea/spec.md', 25);
  push(primary, 'codex/probe', 40);
  runGit(primary, 'checkout', '-q', '-b', 'codex/artwork', 'main');
  mkdirSync(join(primary, 'public'));
  writeFileSync(join(primary, 'public', 'tausta-ä.png'), Buffer.from([0x89, 0x50, 0, 1, 2, 0]));
  commitAs(primary, 'codex/artwork', 40);
  runGit(primary, 'checkout', '-q', '--orphan', 'codex/orphan', 'main');
  commitAs(primary, 'codex/orphan', 40);
  const result = sweepBranches(primary, { now: NOW, github: github() });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.archived.map((b) => b.name), ['codex/probe']);
  assert.deepEqual(result.report.map((line) => line.split(':')[0]).sort(), ['origin/claude/idea', 'origin/codex/artwork', 'origin/codex/orphan']);
});

test('a branch that moved after it was judged is neither archived nor deleted', (t) => {
  const primary = makeRepo(t);
  const judged = push(primary, 'codex/probe', 40);
  const newer = push(primary, 'codex/newer', 1);
  runGit(primary, 'push', '-q', '--force', 'origin', `${newer}:refs/heads/codex/probe`);
  runGit(primary, 'update-ref', 'refs/remotes/origin/codex/probe', judged);
  const result = sweepBranches(primary, { now: NOW, github: github() });
  assert.equal(result.archived.length, 0);
  assert.match(result.errors.join(), /codex\/probe/);
  const refs = onOrigin(primary);
  assert.ok(refs.includes('refs/heads/codex/probe'));
  assert.ok(!refs.some((ref) => ref.startsWith('refs/archive/')), 'the archive half of the push is refused with the rest');
});

test('a question GitHub did not answer stops the run before any deletion, and is asked again', (t) => {
  const primary = makeRepo(t);
  push(primary, 'codex/a-probe', 40);
  push(primary, 'codex/b-probe', 40);
  const broken = {
    ...github(),
    pullRequests: (branch) => {
      if (branch === 'codex/b-probe') throw new Error('HTTP 502');
      return [];
    },
  };
  assert.throws(() => assessBranches(primary, { now: NOW, github: broken }), /502/);
  const stateDir = join(primary, '..', 'state');
  const run = (now, answers) =>
    dailyBranchSweep(primary, stateDir, { now, sweep: (cwd, options) => sweepBranches(cwd, { ...options, github: answers }) });
  assert.match(run(NOW, broken).errors.join(), /not checked: HTTP 502/);
  assert.ok(onOrigin(primary).includes('refs/heads/codex/a-probe'));
  assert.equal(run(NOW + 1, github()).archived.length, 2, "a failed run does not count as today's");
});

test('the sweep looks once a day and keeps reporting what needs a person in between', (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'noacg-branches-state-'));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  let runs = 0;
  const sweep = () => ({ archived: [], report: [`run ${(runs += 1)}`], errors: [] });
  const at = (hours) => dailyBranchSweep('unused', stateDir, { now: NOW + hours * 3_600_000, sweep }).report;
  assert.deepEqual([at(0), at(1), at(23), at(24)], [['run 1'], ['run 1'], ['run 1'], ['run 2']]);
});

test('an issue names a branch only by its whole name', () => {
  assert.ok(names('see `codex/plan-vmix-v6-build` (behind main)', 'codex/plan-vmix-v6-build'));
  assert.ok(names('on origin/codex/x.', 'codex/x'));
  assert.ok(names('https://github.com/NoaCG/NoaCG-Studio/tree/codex/x', 'codex/x'));
  assert.ok(!names('codex/x-longer', 'codex/x'));
  assert.ok(!names('codex/x.1', 'codex/x'));
});
