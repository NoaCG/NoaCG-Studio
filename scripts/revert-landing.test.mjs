// The revert, pinned against a fake git: which commits a range holds, how each is reverted, what
// a conflict does, and that a revert already open, or closed by a person, is not made again.
// `batchCommits` parses exactly the `log --format` line git prints. Only the migration tests spawn
// the real git, in a repository of their own: what they ask about is the tree that would land.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { actOnReverts, batchCommits, closeComment, failureSetMarker, isUsableSha, MERGE_QUEUE_ACTOR, NEEDS_PERSON_MARK, planOpenReverts, queueHistory, readOpenReverts, REQUEUED_MARK, revertBody, revertBranchName, revertCommands, revertLanding, revertNote, revertTitle } from './revert-landing.mjs';
import { spawnRunner } from './queue-pr.mjs';

const H = (c) => c.repeat(40);
const LOG = [
  `${H('1')} ${H('4')} ${H('a')}\x1fMerge pull request #70 from NoaCG/claude/first`,
  `${H('2')} ${H('1')}\x1fA plain commit`,
  `${H('3')} ${H('2')} ${H('b')}\x1fMerge pull request #71 from NoaCG/claude/second`,
].join('\n');

function fakeGit({ log = LOG, remoteBranch = false, conflictOn = null } = {}) {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[0] === 'log') return { status: 0, out: log, err: '' };
    if (args[0] === 'ls-remote') return { status: 0, out: remoteBranch ? 'sha\trefs/heads/x' : '', err: '' };
    if (args[0] === 'rev-parse') return { status: 0, out: H('9'), err: '' };
    if (args[0] === 'revert' && conflictOn && args.includes(conflictOn)) return { status: 1, out: '', err: 'error: could not revert' };
    return { status: 0, out: '', err: '' };
  };
  return { calls, git };
}

function fakeGh({ openPr = null, closedPr = null } = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    if (args[0] === 'pr' && args[1] === 'list') {
      const pr = args[args.indexOf('--state') + 1] === 'open' ? openPr : closedPr;
      return { status: 0, out: JSON.stringify(pr ? [pr] : []), err: '' };
    }
    if (args[0] === 'pr' && args[1] === 'create') return { status: 0, out: 'https://github.com/o/r/pull/80', err: '' };
    return { status: 0, out: '', err: '' };
  };
  return { calls, gh };
}

test('the range is the first-parent walk, oldest first, merges marked', () => {
  const { calls, git } = fakeGit();
  const commits = batchCommits(git, H('4'), H('3'));
  assert.deepEqual(commits.map((c) => [c.hash[0], c.merge, c.subject]), [
    ['1', true, 'Merge pull request #70 from NoaCG/claude/first'],
    ['2', false, 'A plain commit'],
    ['3', true, 'Merge pull request #71 from NoaCG/claude/second'],
  ]);
  assert.deepEqual(calls[0].slice(0, 3), ['log', '--first-parent', '--reverse']);
  assert.deepEqual(revertCommands(commits), [
    ['revert', '--no-edit', '-m', '1', H('3')],
    ['revert', '--no-edit', H('2')],
    ['revert', '--no-edit', '-m', '1', H('1')],
  ]);
});

test('a clean revert lands on revert/<sha7> through the queue and reports the pull request', () => {
  const { calls, git } = fakeGit();
  const { calls: ghCalls, gh } = fakeGh();
  const result = revertLanding({ since: H('4'), sha: H('3'), runUrl: 'https://run/1', failing: 'e2e/x.spec.ts', git, gh });
  assert.equal(result.status, 'queued');
  assert.equal(result.url, 'https://github.com/o/r/pull/80');
  assert.ok(calls.some((c) => c[0] === 'checkout' && c.includes(revertBranchName(H('3')))));
  assert.equal(calls.filter((c) => c[0] === 'revert').length, 3);
  const create = ghCalls.find((c) => c[0] === 'pr' && c[1] === 'create');
  assert.match(create[create.indexOf('--title') + 1], /^Revert the 3 landings up to 3333333 - main went red$/);
  const dispatch = ghCalls.find((c) => c[0] === 'workflow');
  assert.ok(dispatch.includes(`diff_base=${H('3')}`), 'the branch run plans from the red commit it was cut from');
  assert.ok(!calls.some((c) => c[0] === 'push' && c[1] === '--force'), 'a free branch is not force-pushed');
});

test('a conflict aborts, leaves nothing pushed, and says which revert did not apply', () => {
  const { calls, git } = fakeGit({ conflictOn: H('2') });
  const { gh } = fakeGh();
  const result = revertLanding({ since: H('4'), sha: H('3'), git, gh });
  assert.equal(result.status, 'failed');
  assert.match(result.reason, /revert --no-edit 2{40} did not apply cleanly/);
  assert.ok(calls.some((c) => c[0] === 'revert' && c[1] === '--abort'));
  assert.ok(!calls.some((c) => c[0] === 'push'));
});

test('an unusable range and an empty range are skipped with a reason', () => {
  const { gh } = fakeGh();
  assert.equal(isUsableSha('0'.repeat(40)), false);
  assert.equal(isUsableSha(''), false);
  assert.equal(isUsableSha(null), false);
  assert.equal(isUsableSha('abc1234'), true);
  assert.match(revertLanding({ since: '0'.repeat(40), sha: H('3'), git: fakeGit().git, gh }).reason, /cannot be named/);
  assert.match(revertLanding({ since: null, sha: H('3'), git: fakeGit().git, gh }).reason, /cannot be named/);
  assert.match(revertLanding({ since: H('4'), sha: H('3'), git: fakeGit({ log: '' }).git, gh }).reason, /no commits/);
});

test('a revert already open is reported as queued; one a person closed is left alone; a dead one is retried with force', () => {
  const open = revertLanding({ since: H('4'), sha: H('3'), git: fakeGit({ remoteBranch: true }).git, gh: fakeGh({ openPr: { number: 4, url: 'u4' } }).gh });
  assert.deepEqual({ status: open.status, url: open.url, existing: open.existing }, { status: 'queued', url: 'u4', existing: true });
  const closed = revertLanding({ since: H('4'), sha: H('3'), git: fakeGit({ remoteBranch: true }).git, gh: fakeGh({ closedPr: { number: 5, url: 'u5', mergedAt: null } }).gh });
  assert.equal(closed.status, 'skipped');
  assert.match(closed.reason, /closed without merging/);
  const stale = fakeGit({ remoteBranch: true });
  const retried = revertLanding({ since: H('4'), sha: H('3'), git: stale.git, gh: fakeGh().gh });
  assert.equal(retried.status, 'queued');
  assert.ok(stale.calls.some((c) => c[0] === 'push' && c[1] === '--force'), 'the branch a dead landing left behind is replaced');
});

test('dry-run plans without touching git beyond reading', () => {
  const { calls, git } = fakeGit();
  const result = revertLanding({ since: H('4'), sha: H('3'), dryRun: true, git, gh: fakeGh().gh });
  assert.equal(result.status, 'dry-run');
  assert.equal(result.commands.length, 3);
  assert.ok(calls.every((c) => ['ls-remote', 'log', 'diff'].includes(c[0])));
});

test('the title and body name the commit, the run, the failure and every reverted landing', () => {
  const commits = [{ hash: H('1'), merge: true, subject: 'Merge pull request #70 from NoaCG/claude/first' }];
  assert.equal(revertTitle(commits, H('1')), 'Revert "Merge pull request #70 from NoaCG/claude/first" - main went red');
  const body = revertBody({ commits, sha: H('1'), since: H('4'), runUrl: 'https://run/1', failing: 'e2e/x.spec.ts' });
  assert.match(body, /https:\/\/run\/1/);
  assert.match(body, /e2e\/x\.spec\.ts/);
  assert.match(body, /with a verdict \(4444444\) was green/);
  assert.match(body, /- 1111111 Merge pull request #70/);
});

// ISSUE #3920: a revert deleted migration files production already held, and `db:push` then refuses.
const ADD = "-- a note table\nset lock_timeout = '2s';\nset statement_timeout = '30s';\ncreate table public.notes_x (id uuid primary key);\n";
const M = 'supabase/migrations';

/** Revert `landings` (each a map of path to text, null deletes) for real, up to the push. */
function revertFor(t, landings) {
  const cwd = mkdtempSync(join(tmpdir(), 'revert-landing-'));
  const real = spawnRunner('git');
  const pushed = [];
  const git = (args, opts = {}) => {
    if (args[0] === 'ls-remote') return { status: 0, out: '', err: '' };
    if (args[0] === 'push') { pushed.push(args); return { status: 0, out: '', err: '' }; }
    return real(args, { ...opts, cwd });
  };
  const write = (files) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      if (text === null) rmSync(join(cwd, file)); else writeFileSync(join(cwd, file), text);
    }
    git(['add', '-A']);
  };
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(['init', '-q', '-b', 'main']);
  for (const [key, value] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(['config', key, value]);
  write({ 'src/a.ts': 'old', [`${M}/0901_before.sql`]: 'select 1;' });
  git(['commit', '-q', '-m', 'base']);
  const since = git(['rev-parse', 'HEAD']).out;
  landings.forEach((files, i) => {
    git(['checkout', '-q', '-b', `topic-${i}`]);
    write(files);
    git(['commit', '-q', '-m', `work ${i}`]);
    git(['checkout', '-q', 'main']);
    git(['merge', '-q', '--no-ff', '-m', `Merge pull request #${i}`, `topic-${i}`]);
  });
  const sha = git(['rev-parse', 'HEAD']).out;
  const { calls, gh } = fakeGh();
  const result = revertLanding({ since, sha, git, gh });
  const create = calls.find((c) => c[0] === 'pr' && c[1] === 'create');
  return {
    result, pushed: pushed.length, body: create?.[create.indexOf('--body') + 1] ?? '',
    code: readFileSync(join(cwd, 'src/a.ts'), 'utf8'), migrations: readdirSync(join(cwd, M)).sort(),
    text: (file) => real(['show', `HEAD:${file}`], { cwd }).out,
    clean: git(['status', '--porcelain']).out === '',
  };
}

test('a migration the range added stays, and the rest of every landing is reverted', (t) => {
  const r = revertFor(t, [{ 'src/a.ts': 'new', [`${M}/0902_notes.sql`]: ADD }, { 'src/b.ts': 'more' }, { [`${M}/0902_notes.sql`]: `${ADD}-- later words\n` }]);
  assert.equal(r.result.status, 'queued', r.result.reason);
  assert.deepEqual(r.result.kept, [`${M}/0902_notes.sql`]);
  assert.equal(r.code, 'old');
  assert.deepEqual(r.migrations, ['0901_before.sql', '0902_notes.sql']);
  assert.match(r.text(`${M}/0902_notes.sql`), /later words$/, 'as main has it, the text production may have applied');
  assert.throws(() => r.text('src/b.ts'));
  assert.ok(r.clean);
  assert.match(r.body, /Kept, because production may already have applied them[^]*- supabase\/migrations\/0902_notes\.sql/);
});

test('a range with no new migration is reverted whole, and its text says nothing of migrations', (t) => {
  const r = revertFor(t, [{ 'src/a.ts': 'new' }]);
  assert.equal(r.result.status, 'queued');
  assert.deepEqual(r.result.kept, []);
  assert.equal(r.code, 'old');
  assert.doesNotMatch(r.body, /Kept/);
});

test('nothing is pushed where the older code may not run beside the migration, and the reason names it', (t) => {
  const cleanup = "-- live-path cleanup: drops control_old(text); unused since 3c5a9e1\nset lock_timeout = '100ms';\nset statement_timeout = '30s';\ndrop function public.control_old(text);\n";
  const cases = [
    [{ [`${M}/0902_cleanup.sql`]: cleanup }, /0902_cleanup\.sql is a cleanup/],
    [{ [`${M}/0902_drop.sql`]: `${ADD}drop table public.shows;\n` }, /0902_drop\.sql holds a statement db:push does not apply unattended/],
    [{ [`${M}/0901_before.sql`]: null, [`${M}/0902_before.sql`]: 'select 1;' }, /replaces the migration 0901_before\.sql/],
    [{ [`${M}/notes.sql`]: ADD }, /notes\.sql is not named as a migration/],
  ];
  for (const [files, why] of cases) {
    const r = revertFor(t, [{ 'src/a.ts': 'new', ...files }]);
    assert.equal(r.result.status, 'skipped');
    assert.match(r.result.reason, why);
    assert.match(r.result.reason, /fix main forward$/);
    assert.equal(r.pushed, 0);
    assert.equal(r.code, 'new', 'the checkout is left on main');
  }
});

test('a range that only adds migrations has nothing to revert', (t) => {
  const r = revertFor(t, [{ [`${M}/0902_notes.sql`]: ADD }]);
  assert.equal(r.result.status, 'skipped');
  assert.match(r.result.reason, /only adds migrations/);
  assert.equal(r.pushed, 0);
  assert.deepEqual(r.migrations, ['0901_before.sql', '0902_notes.sql']);
});

// ISSUE #1202: a revert that stops moving is never silent. Revert #1176 was removed from the
// merge queue and nothing re-queued it; revert #2980 stayed open after main was fixed forward.

const RED = H('d');
const OPEN_REVERT = {
  number: 2980, url: 'https://github.com/o/r/pull/2980', branch: 'revert/ddddddd', redSha: RED, failureHash: 'abc123',
  inQueue: false, mergeState: 'BLOCKED', requeues: 0, queueDrops: 0, heldByPerson: false, notified: false, contained: true,
};
const only = (plan) => { assert.equal(plan.length, 1); return plan[0]; };
const ev = (event, login = 'noacg-automation-ci-prs[bot]') => ({ event, actor: { login } });

test('the queue history comes off the timeline: removals by the queue count, a person\'s act is theirs', () => {
  // #1176's own timeline: queued by the bot, removed by the queue, auto-merge never turned off.
  const t1176 = [ev('labeled'), ev('auto_merge_enabled'), ev('added_to_merge_queue'), ev('cross-referenced', 'miwco'), ev('removed_from_merge_queue', MERGE_QUEUE_ACTOR)];
  assert.deepEqual(queueHistory(t1176), { inQueue: false, queueDrops: 1, heldByPerson: false });
  assert.deepEqual(queueHistory([...t1176, ev('added_to_merge_queue')]), { inQueue: true, queueDrops: 1, heldByPerson: false }, 're-entered: in the queue again');
  assert.deepEqual(queueHistory([...t1176, ev('added_to_merge_queue'), ev('removed_from_merge_queue', MERGE_QUEUE_ACTOR)]), { inQueue: false, queueDrops: 2, heldByPerson: false });
  assert.deepEqual(queueHistory([ev('added_to_merge_queue'), ev('removed_from_merge_queue', 'miwco')]), { inQueue: false, queueDrops: 0, heldByPerson: true });
  assert.deepEqual(queueHistory([...t1176, ev('auto_merge_disabled', 'miwco')]), { inQueue: false, queueDrops: 1, heldByPerson: true });
  assert.deepEqual(queueHistory([]), { inQueue: false, queueDrops: 0, heldByPerson: false });
});

test('the open reverts are read off the pull request list: bot-made revert/ branches only, with their history', () => {
  const prs = [
    { number: 2980, url: 'u', headRefName: 'revert/ddddddd', author: { is_bot: true }, mergeStateStatus: 'DIRTY',
      body: `main went red at ${RED} (run): x.\n\n${failureSetMarker('abc123')}`, comments: [{ body: `again ${REQUEUED_MARK}` }, { body: `told ${NEEDS_PERSON_MARK}` }] },
    { number: 1, url: 'u', headRefName: 'revert/eeeeeee', author: { is_bot: false }, body: '' },
    { number: 2, url: 'u', headRefName: 'claude/x', author: { is_bot: true }, body: '' },
  ];
  const asked = [];
  let fields = '';
  const { reverts } = readOpenReverts({
    gh: (args) => { fields = args[args.indexOf('--json') + 1]; return { status: 0, out: JSON.stringify(prs), err: '' }; },
    contains: (sha) => { asked.push(sha); return true; },
    timeline: (n) => (n === 2980 ? [ev('added_to_merge_queue'), ev('removed_from_merge_queue', MERGE_QUEUE_ACTOR)] : []),
  });
  assert.deepEqual(reverts, [{ number: 2980, url: 'u', branch: 'revert/ddddddd', redSha: RED, failureHash: 'abc123', inQueue: false, mergeState: 'DIRTY', requeues: 1, queueDrops: 1, heldByPerson: false, notified: true, contained: true }]);
  assert.deepEqual(asked, [RED]);
  // Only fields `gh pr list --json` accepts (gh 2.89 and 2.96): one it does not know fails the whole
  // call before any request, and the rule would then check nothing.
  const GH_PR_LIST_FIELDS = new Set(['additions', 'author', 'autoMergeRequest', 'body', 'comments', 'headRefName', 'labels', 'mergeStateStatus', 'mergeable', 'number', 'state', 'title', 'url']);
  assert.deepEqual(fields.split(',').filter((f) => !GH_PR_LIST_FIELDS.has(f)), []);
  assert.match(readOpenReverts({ gh: () => ({ status: 1, out: '', err: 'HTTP 502' }) }).error, /HTTP 502/);
});

test('main green by a fix forward: the revert is closed with a comment saying why, and the alarm names it', () => {
  const r = only(planOpenReverts({ reverts: [OPEN_REVERT], green: true }));
  assert.equal(r.action, 'close');
  assert.equal(r.news, true);
  const { calls, gh } = fakeGh();
  actOnReverts([r], { sha: H('f'), runUrl: 'https://run/2', gh, git: fakeGit().git });
  assert.deepEqual(calls, [['pr', 'close', '2980', '--delete-branch', '--comment', closeComment({ sha: H('f'), runUrl: 'https://run/2' })]]);
  assert.match(closeComment({ sha: H('f'), runUrl: 'https://run/2' }), /green again at f{40} \(https:\/\/run\/2\) without this revert.*Closed as no longer needed/);
  assert.match(revertNote(r, { sha: H('f') }), /^Revert #2980 \(https:\/\/github\.com\/o\/r\/pull\/2980\) was closed as no longer needed: main is green at fffffff without it\.$/);
});

test('a green verdict for a commit before the red one closes nothing', () => {
  const r = only(planOpenReverts({ reverts: [{ ...OPEN_REVERT, contained: false }], green: true }));
  assert.equal(r.action, 'leave');
  assert.equal(revertNote(r, { sha: H('f') }), null);
});

test('a revert the queue removed while main is red on its failure is re-queued onto current main, and the alarm says so', () => {
  const r = only(planOpenReverts({ reverts: [{ ...OPEN_REVERT, queueDrops: 1 }], hash: 'abc123' }));
  assert.equal(r.action, 'requeue');
  assert.equal(r.news, true);
  const g = fakeGit();
  const { calls, gh } = fakeGh({ openPr: { number: 2980, url: OPEN_REVERT.url } });
  const [done] = actOnReverts([r], { sha: H('f'), runUrl: 'https://run/3', git: g.git, gh });
  assert.equal(done.action, 'requeue');
  assert.ok(g.calls.some((c) => c[0] === 'fetch' && c.includes('+refs/heads/revert/ddddddd:refs/remotes/origin/revert/ddddddd')));
  assert.ok(g.calls.some((c) => c.join(' ') === 'merge --no-edit origin/main'), 'brought up to date with current main');
  assert.ok(g.calls.some((c) => c.join(' ') === 'push origin refs/heads/revert/ddddddd:refs/heads/revert/ddddddd'), 'a fast-forward push, never a force');
  assert.ok(calls.some((c) => c.join(' ') === 'pr merge 2980 --auto'), 'queued again');
  assert.ok(calls.some((c) => c[0] === 'pr' && c[1] === 'comment' && c.at(-1).includes(REQUEUED_MARK)), 'the counter is written');
  assert.match(revertNote(done, { sha: H('f') }), /^Revert #2980 .* left the merge queue without landing; it was brought up to date with main and queued again\.$/);
});

test('a re-queue that cannot merge main, or that throws, hands the revert to a person and never throws itself', () => {
  const r = only(planOpenReverts({ reverts: [{ ...OPEN_REVERT, queueDrops: 1 }], hash: 'abc123' }));
  const g = fakeGit();
  const conflicting = (args) => (args[0] === 'merge' && args[1] === '--no-edit' ? { status: 1, out: 'CONFLICT', err: '' } : g.git(args));
  const { calls, gh } = fakeGh();
  const [done] = actOnReverts([r], { sha: H('f'), runUrl: 'u', git: conflicting, gh });
  assert.equal(done.action, 'needs-person');
  assert.ok(g.calls.some((c) => c.join(' ') === 'merge --abort'));
  assert.ok(!calls.some((c) => c[0] === 'pr' && c[1] === 'merge'), 'nothing queued');
  assert.ok(calls.some((c) => c[1] === 'comment' && c.at(-1).includes(NEEDS_PERSON_MARK) && c.at(-1).includes('no longer merges cleanly with main')));
  assert.match(revertNote(done, { sha: H('f') }), /was not queued again: it no longer merges cleanly with main\. It needs a person/);
  const throwing = (args) => { if (args[0] === 'checkout') throw new Error('git checkout failed: dirty tree'); return g.git(args); };
  const [thrown] = actOnReverts([r], { sha: H('f'), runUrl: 'u', git: throwing, gh: fakeGh().gh });
  assert.equal(thrown.action, 'needs-person');
  assert.match(thrown.reason, /re-queueing failed: git checkout failed: dirty tree/);
});

test('a conflict, a second removal, or a red main on another failure goes to a person once, never a re-queue', () => {
  const cases = [
    [{ mergeState: 'DIRTY' }, 'abc123', /conflicts with main/],
    [{ queueDrops: 2, requeues: 1 }, 'abc123', /removed it again after it was re-queued once/],
    [{ queueDrops: 1 }, 'zzz999', /different failure/],
    [{ queueDrops: 1 }, 'unknown', /different failure/],
    [{ queueDrops: 1, failureHash: null }, 'abc123', /different failure/],
  ];
  for (const [over, hash, why] of cases) {
    const r = only(planOpenReverts({ reverts: [{ ...OPEN_REVERT, ...over }], hash }));
    assert.equal(r.action, 'needs-person', JSON.stringify(over));
    assert.match(r.reason, why);
    assert.equal(r.news, true);
  }
  const told = only(planOpenReverts({ reverts: [{ ...OPEN_REVERT, mergeState: 'DIRTY', notified: true }], hash: 'abc123' }));
  assert.equal(told.news, false, 'said once, not on every red run');
  const { calls, gh } = fakeGh();
  actOnReverts([told], { sha: H('f'), gh, git: fakeGit().git });
  assert.deepEqual(calls, []);
});

test('a revert in the queue, waiting for its checks, held by a person, or opened by this run is left alone', () => {
  const cases = [
    { inQueue: true, queueDrops: 1 },
    { queueDrops: 1, requeues: 1 }, // re-queued, waiting for its new checks
    { queueDrops: 1, heldByPerson: true }, // a person took it out: their call
    { queueDrops: 1, number: 77, justCreated: 77 },
  ];
  for (const { justCreated = null, ...over } of cases) {
    const r = only(planOpenReverts({ reverts: [{ ...OPEN_REVERT, ...over }], hash: 'abc123', justCreated }));
    assert.equal(r.action, 'leave', JSON.stringify(over));
    assert.equal(r.news, false);
  }
});

test('the revert body carries the failure it answers, for the re-queue rule to compare', () => {
  const body = revertBody({ commits: [{ hash: H('1'), merge: false, subject: 's' }], sha: H('1'), since: H('4'), runUrl: 'r', failing: 'f', hash: 'abc123' });
  assert.ok(body.endsWith(failureSetMarker('abc123')));
});
