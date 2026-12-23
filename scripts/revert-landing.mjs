#!/usr/bin/env node
// REVERT WHAT TURNED MAIN RED, and queue the revert through the merge queue.
//
//   node scripts/revert-landing.mjs --since <sha> --sha <sha> --run-url <url> --failing "<what>" [--dry-run]
//
// Chromium's answer to a red tree is a sheriff who reverts the culprit; the queue keeps moving
// and the author fixes forward on a branch. This is that answer without the sheriff
// (docs/WORKFLOW_ARCHITECTURE.md §6, phase 1c). ci.yml calls it after a main run whose failure
// was run a second time on the same commit and failed again, when the last main commit WITH A
// VERDICT was green - so everything since is the culprit by the only evidence there is. Landings
// arrive faster than full runs finish, and a superseded run cancels itself, so "since" is the
// last verdict, not the previous push: the range may hold several landings, and the pull request
// lists every one. The revert is a branch off the red commit carrying `git revert` of every
// first-parent commit in the range, newest first, landed through the same queue as everything
// else; the red-main issue names the pull request, and the next main run closes the issue when
// the revert lands.
//
// A MIGRATION FILE THE RANGE ADDED STAYS. Production may have applied it by now, and `db:push`
// refuses every later push when an applied version has no file (`ledgerDrift`). So the rest of the
// landing is reverted and the file kept: the older code beside the new schema is what the site runs
// between a migration and its deploy anyway, and an additive migration is written for that.
//
// WHAT IT REFUSES, and says so instead: an unknown `since`, an empty range, a revert that
// conflicts (aborted, nothing pushed), a revert already open (reused), one a person closed
// without merging (left alone), and a range with a migration the older code may not run beside.
// None of those is a crash: the caller writes the reason into the issue, and a person reads a
// reason rather than a silence.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifyMigration } from './db-push.mjs';
import { alreadyQueued, configureBotIdentity, LAND_LABEL, queuePullRequest, spawnRunner } from './queue-pr.mjs';

const ZERO_SHA = '0'.repeat(40);

/** A push's `before` (or any bounding sha) that can bound a range at all. */
export function isUsableSha(sha) {
  return typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha) && sha !== ZERO_SHA;
}

/** `revert/<sha7>` - one branch per red commit, so a re-run of the same run cannot queue it twice. */
export function revertBranchName(sha) {
  return `revert/${String(sha).slice(0, 7)}`;
}

/**
 * The commits between two main commits, oldest first: the first-parent walk from `since` to
 * `sha`. A merge-queue landing is a merge commit per pull request; a batch is several.
 * @returns {{ hash: string, merge: boolean, subject: string }[]}
 */
export function batchCommits(git, since, sha) {
  const out = git(['log', '--first-parent', '--reverse', '--format=%H %P%x1f%s', `${since}..${sha}`]).out;
  const commits = [];
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const [hashes, subject = ''] = line.split('\x1f');
    const [hash, ...parents] = hashes.trim().split(' ');
    commits.push({ hash, merge: parents.length > 1, subject: subject.trim() });
  }
  return commits;
}

/** The `git revert` invocations, newest commit first, a merge reverted against its first parent. */
export function revertCommands(commits) {
  return [...commits].reverse().map((c) => ['revert', '--no-edit', ...(c.merge ? ['-m', '1'] : []), c.hash]);
}

const MIGRATIONS = 'supabase/migrations';

/**
 * The migration files the range added, which a revert of it must keep, and why the older code may
 * not run beside them (null when it may). The proof is the one `db:push` already asks for: a file
 * it would apply unattended removes nothing, and a `cleanup` removes what older builds call.
 * @returns {{ files: string[], problem: string | null }}
 */
export function addedMigrations(git, since, sha, classify = classifyMigration) {
  const rows = git(['diff', '--name-status', '--no-renames', since, sha, '--', MIGRATIONS]).out
    .split('\n').map((line) => line.trim().split('\t')).filter(([, file]) => file?.endsWith('.sql'));
  const files = rows.filter(([status]) => status === 'A').map(([, file]) => file);
  if (files.length === 0) return { files, problem: null };
  const name = (file) => file.slice(MIGRATIONS.length + 1);
  // A renumbered file would come back beside its new name, and both would be applied.
  const gone = rows.find(([status]) => status === 'D');
  if (gone) return { files, problem: `the range replaces the migration ${name(gone[1])} with another file` };
  for (const file of files) {
    const [, version, title] = /^(\d+)_(.*)\.sql$/.exec(name(file)) ?? [];
    if (!version) return { files, problem: `${name(file)} is not named as a migration` };
    let found;
    try {
      found = classify(version, title, git(['show', `${sha}:${file}`]).out);
    } catch (error) {
      return { files, problem: `the migration ${name(file)} could not be read (${String(error.message).split('\n')[0]})` };
    }
    if (found.livePath.kind === 'cleanup') return { files, problem: `the migration ${name(file)} is a cleanup, which removes what older code calls` };
    if (found.blocked) return { files, problem: `the migration ${name(file)} holds a statement db:push does not apply unattended` };
  }
  return { files, problem: null };
}

export function revertTitle(commits, sha) {
  if (commits.length === 1) return `Revert "${commits[0].subject}" - main went red`.slice(0, 120);
  return `Revert the ${commits.length} landings up to ${String(sha).slice(0, 7)} - main went red`;
}

export function revertBody({ commits, sha, since, runUrl, failing, hash = '', kept = [] }) {
  const lines = [
    `main went red at ${sha} (${runUrl}): ${failing || 'see the run'}.`,
    'The failure survived a second run on the same commit, and the last main commit',
    `with a verdict (${String(since).slice(0, 7)}) was green, so everything since it is reverted. Fix forward on a`,
    'branch and land it through the queue.',
    '',
    `Reverted (first-parent commits ${String(since).slice(0, 7)}..${String(sha).slice(0, 7)}):`,
    ...commits.map((c) => `- ${c.hash.slice(0, 7)} ${c.subject}`),
  ];
  if (kept.length > 0) {
    lines.push('', 'Kept, because production may already have applied them and `db:push` refuses an applied migration with no file:', ...kept.map((file) => `- ${file}`));
  }
  // The failure this revert answers, in the alarm's own marker, so a later red run can tell
  // whether main is still red for THIS reason before it queues the revert again.
  if (hash) lines.push('', failureSetMarker(hash));
  return lines.join('\n');
}

/**
 * Do it. Returns `{ status: 'queued', url, number }`, `{ status: 'skipped', reason }` or
 * `{ status: 'failed', reason }` - never throws for a reason the issue should carry instead.
 */
export function revertLanding({ since, sha, runUrl = '', failing = '', hash = '', dryRun = false, git = spawnRunner('git'), gh = spawnRunner('gh'), classify = classifyMigration }) {
  if (!isUsableSha(since) || !isUsableSha(sha)) {
    return { status: 'skipped', reason: 'no main commit with a verdict bounds the range, so the culprit cannot be named' };
  }
  const branch = revertBranchName(sha);
  const state = alreadyQueued(branch, git, gh);
  if (state.state === 'open') return { status: 'queued', url: state.pr.url, number: state.pr.number, existing: true };
  if (state.state === 'closed') return { status: 'skipped', reason: `${state.pr.url} was closed without merging - a person decided against this revert` };
  let commits;
  try {
    commits = batchCommits(git, since, sha);
  } catch (error) {
    return { status: 'failed', reason: `could not list the range: ${error.message}` };
  }
  if (commits.length === 0) return { status: 'skipped', reason: `no commits between ${since.slice(0, 7)} and ${sha.slice(0, 7)}` };
  let migrations;
  try {
    migrations = addedMigrations(git, since, sha, classify);
  } catch (error) {
    return { status: 'failed', reason: `could not list the range's migrations: ${error.message}` };
  }
  if (migrations.problem) {
    return { status: 'skipped', reason: `${migrations.problem}, so the older code may not work with the database, and the file cannot go because production may have applied it - fix main forward` };
  }
  const kept = migrations.files;
  if (dryRun) return { status: 'dry-run', branch, commits, commands: revertCommands(commits), kept };

  configureBotIdentity(git);
  git(['checkout', '-q', '-B', branch, sha]);
  for (const args of revertCommands(commits)) {
    const res = git(args, { allowFailure: true });
    if (res.status !== 0) {
      git(['revert', '--abort'], { allowFailure: true });
      git(['checkout', '-q', sha], { allowFailure: true });
      return { status: 'failed', reason: `git ${args.join(' ')} did not apply cleanly (${(res.err || res.out).split('\n')[0]}) - the revert needs a person` };
    }
  }
  if (kept.length > 0) {
    const back = git(['checkout', sha, '--', ...kept], { allowFailure: true });
    const saved = back.status === 0 ? git(['commit', '-q', '-m', 'Keep the migrations production may have applied'], { allowFailure: true }) : back;
    // The tree that would land is what counts: every kept file as main has it, and something reverted.
    const same = saved.status === 0 && git(['diff', '--quiet', sha, 'HEAD', '--', ...kept], { allowFailure: true }).status === 0;
    const empty = same && git(['diff', '--quiet', sha, 'HEAD'], { allowFailure: true }).status === 0;
    if (!same || empty) {
      git(['checkout', '-q', '-f', sha], { allowFailure: true });
      return empty
        ? { status: 'skipped', reason: 'the range only adds migrations, which production may have applied, so there is nothing to revert - fix main forward' }
        : { status: 'failed', reason: `the migrations the range added could not be kept (${(saved.err || saved.out).split('\n')[0]}) - the revert needs a person` };
    }
  }
  const title = revertTitle(commits, sha);
  const body = revertBody({ commits, sha, since, runUrl, failing, hash, kept });
  try {
    const pr = queuePullRequest({ branch, title, body, mechanism: `revert of ${since.slice(0, 7)}..${sha.slice(0, 7)}, main red on ${failing || 'CI'}`, runUrl, diffBase: sha, force: state.state === 'stale-branch', git, gh });
    return { status: 'queued', url: pr.url, number: pr.number, commits, kept };
  } catch (error) {
    return { status: 'failed', reason: `queueing the revert failed: ${error.message}` };
  }
}

/** The marker scripts/red-main-issue.mjs puts on the alarm; the same text names a revert's failure. */
export function failureSetMarker(hash) {
  return `<!-- red-main-failure-set: ${hash} -->`;
}

// A REVERT THAT STOPS MOVING (issue #1202). A queued revert is the alarm's answer to a red main,
// and the alarm reads "handled" while it is open. Twice it was not handled: #1176 was removed from
// the merge queue after another landing went in ahead of it and nothing re-queued it (main red two
// more hours), and #2980 kept its auto-merge with a conflict after main was fixed forward, so it
// sat open and unlandable while its alarm closed "Green again". So every main verdict, and every
// failed merge-queue run of a revert, looks at the open revert pull requests and does one of:
//   - main is green at a commit that contains the revert's red commit: the revert is not needed.
//     Close it with a comment saying why, and delete its branch so a later red run on that commit
//     is not read as "a person closed this revert" (`alreadyQueued`);
//   - main is red, the merge queue removed the revert (its timeline's `removed_from_merge_queue`
//     by the queue itself - GitHub leaves auto-merge on, so that flag proves nothing), and main is
//     red for the SAME failure it answers: bring it up to date with main and queue it again, once;
//   - removed a second time, red for another reason, or conflicting with main: say it needs a
//     person, on the pull request and on the alarm, once;
//   - a person took it out of the queue or turned auto-merge off: that is their decision, left alone.
// Every outcome is written into the alarm issue as well as the pull request.

/** Comment markers on a revert pull request: the counters the rule above reads. */
export const REQUEUED_MARK = '<!-- revert-requeued -->';

/** The account GitHub's merge queue acts as; a removal by anyone else is a person's decision. */
export const MERGE_QUEUE_ACTOR = 'github-merge-queue[bot]';
const QUEUE_EVENTS = new Set(['added_to_merge_queue', 'removed_from_merge_queue', 'auto_merge_enabled', 'auto_merge_disabled']);

/**
 * What a revert's timeline says about the queue: whether it is in the queue now (its latest queue
 * event is an entry - `gh pr list` has no merge-queue field), how many times the queue itself
 * removed it, and whether a person's act is the latest word (a removal by them, or auto-merge off).
 */
export function queueHistory(events = []) {
  const queued = events.filter((e) => QUEUE_EVENTS.has(e?.event));
  const queueDrops = queued.filter((e) => e.event === 'removed_from_merge_queue' && e.actor?.login === MERGE_QUEUE_ACTOR).length;
  const last = queued.at(-1);
  const heldByPerson = Boolean(last) && (last.event === 'auto_merge_disabled' || (last.event === 'removed_from_merge_queue' && last.actor?.login !== MERGE_QUEUE_ACTOR));
  return { inQueue: last?.event === 'added_to_merge_queue', queueDrops, heldByPerson };
}
export const NEEDS_PERSON_MARK = '<!-- revert-needs-person -->';

const count = (bodies, mark) => bodies.filter((b) => String(b ?? '').includes(mark)).length;

/**
 * The open automatic reverts, as the plan below reads them. `contains(redSha)` answers whether
 * main's tested commit has the revert's red commit in its history.
 */
export function readOpenReverts({ gh = spawnRunner('gh'), contains = () => false, timeline = () => [] } = {}) {
  const res = gh(['pr', 'list', '--state', 'open', '--base', 'main', '--label', LAND_LABEL, '--limit', '50',
    '--json', 'number,url,headRefName,author,mergeStateStatus,body,comments'], { allowFailure: true });
  if (res.status !== 0) return { reverts: [], error: (res.err || res.out).split('\n')[0] };
  let prs;
  try {
    prs = JSON.parse(res.out || '[]');
  } catch {
    return { reverts: [], error: 'the pull request list was not JSON' };
  }
  const reverts = prs
    .filter((pr) => /^revert\//.test(pr.headRefName ?? '') && pr.author?.is_bot)
    .map((pr) => {
      const body = String(pr.body ?? '');
      const comments = (pr.comments ?? []).map((c) => c.body);
      const redSha = body.match(/main went red at ([0-9a-f]{40})/)?.[1] ?? null;
      return {
        number: pr.number,
        url: pr.url,
        branch: pr.headRefName,
        redSha,
        failureHash: body.match(/<!-- red-main-failure-set: (\S+) -->/)?.[1] ?? null,
        mergeState: pr.mergeStateStatus ?? 'UNKNOWN',
        requeues: count(comments, REQUEUED_MARK),
        ...queueHistory(timeline(pr.number)),
        notified: count(comments, NEEDS_PERSON_MARK) > 0,
        contained: redSha ? Boolean(contains(redSha)) : false,
      };
    });
  return { reverts };
}

/**
 * WHAT TO DO WITH EACH OPEN REVERT. Pure: this is the rule that decides whether a revert is
 * dropped, re-landed or handed to a person, and it must be checkable by hand.
 *
 * @param {object} input
 * @param {object[]} input.reverts from `readOpenReverts`
 * @param {boolean} input.green this verdict on main is green
 * @param {string} [input.hash] the failure set main is red on now (red runs)
 * @param {number|null} [input.justCreated] a revert this very run opened: it has not had a chance yet
 * @returns {object[]} each revert with `action` (close | requeue | needs-person | leave), `reason`, `news`
 */
export function planOpenReverts({ reverts = [], green = false, hash = 'unknown', justCreated = null } = {}) {
  return reverts.map((r) => ({ ...r, ...decideRevert(r, { green, hash, justCreated }) }));
}

function decideRevert(r, { green, hash, justCreated }) {
  if (green) {
    if (r.contained) return { action: 'close', reason: 'main is green again without it', news: true };
    return { action: 'leave', reason: 'this green verdict is for a commit before the revert\'s red one', news: false };
  }
  if (r.number === justCreated) return { action: 'leave', reason: 'opened by this run', news: false };
  if (r.inQueue) return { action: 'leave', reason: 'in the merge queue', news: false };
  if (r.heldByPerson) return { action: 'leave', reason: 'a person took it out of the queue', news: false };
  let why = '';
  if (r.mergeState === 'DIRTY') why = 'it conflicts with main';
  else if (r.queueDrops <= r.requeues) return { action: 'leave', reason: 'waiting for its checks before it enters the queue', news: false };
  else if (r.requeues >= 1) why = 'the queue removed it again after it was re-queued once';
  else if (hash === 'unknown' || !r.failureHash || r.failureHash !== hash) why = 'main is red now on a different failure from the one it answered, so it might revert innocent code';
  if (why) return { action: 'needs-person', reason: why, news: !r.notified };
  return { action: 'requeue', reason: 'the merge queue removed it while main is still red on the failure it answers', news: true };
}

/** The comment a revert closed as no longer needed carries. */
export function closeComment({ sha, runUrl }) {
  return `Main is green again at ${sha} (${runUrl}) without this revert: the fault was fixed forward or did not come back. Closed as no longer needed. If main goes red again, the red-main alarm opens a new revert.`;
}

/** The alarm's line for one revert the rule acted on, or null for one it left alone. */
export function revertNote(r, { sha }) {
  const ref = `Revert #${r.number} (${r.url})`;
  if (r.action === 'close') return `${ref} was closed as no longer needed: main is green at ${String(sha).slice(0, 7)} without it.`;
  if (r.action === 'requeue') return `${ref} left the merge queue without landing; it was brought up to date with main and queued again.`;
  if (r.action === 'needs-person') return `${ref} is not landing and was not queued again: ${r.reason}. It needs a person: land a fix forward, or close the revert.`;
  return null;
}

/** Merge current main into the revert's branch and queue it again. Never throws. */
export function requeueRevert(r, opts = {}) {
  try {
    return requeueOrThrow(r, opts);
  } catch (error) {
    return { ok: false, reason: `re-queueing failed: ${String(error.message).split('\n')[0]}` };
  }
}

function requeueOrThrow(r, { runUrl = '', git = spawnRunner('git'), gh = spawnRunner('gh') }) {
  const fetched = git(['fetch', '--deepen=200', 'origin', '+refs/heads/main:refs/remotes/origin/main', `+refs/heads/${r.branch}:refs/remotes/origin/${r.branch}`], { allowFailure: true });
  if (fetched.status !== 0) return { ok: false, reason: `its branch could not be fetched (${(fetched.err || fetched.out).split('\n')[0]})` };
  configureBotIdentity(git);
  git(['checkout', '-q', '-B', r.branch, `origin/${r.branch}`]);
  const merged = git(['merge', '--no-edit', 'origin/main'], { allowFailure: true });
  if (merged.status !== 0) {
    git(['merge', '--abort'], { allowFailure: true });
    return { ok: false, reason: 'it no longer merges cleanly with main' };
  }
  const main = git(['rev-parse', 'origin/main']).out;
  queuePullRequest({ branch: r.branch, title: '', body: '', mechanism: `revert re-queued onto ${main.slice(0, 7)}`, runUrl, diffBase: main, git, gh });
  return { ok: true };
}

/**
 * Carry out a plan: close, re-queue, or hand to a person, each with its comment on the pull
 * request. Returns the plan with the outcome folded in (a re-queue that failed is needs-person).
 */
export function actOnReverts(plan, { sha, runUrl = '', git = spawnRunner('git'), gh = spawnRunner('gh') } = {}) {
  return plan.map((r) => {
    if (r.action === 'close') {
      gh(['pr', 'close', String(r.number), '--delete-branch', '--comment', closeComment({ sha, runUrl })], { allowFailure: true });
      return r;
    }
    let done = r;
    if (r.action === 'requeue') {
      const res = requeueRevert(r, { runUrl, git, gh });
      if (res.ok) {
        gh(['pr', 'comment', String(r.number), '--body', `The merge queue removed this revert while main is still red (${runUrl}). It was brought up to date with main and queued again. If the queue removes it again, it is handed to a person.\n\n${REQUEUED_MARK}`], { allowFailure: true });
        return r;
      }
      done = { ...r, action: 'needs-person', reason: res.reason, news: true };
    }
    if (done.action === 'needs-person' && done.news) {
      gh(['pr', 'comment', String(r.number), '--body', `This revert is not landing and was not queued again: ${done.reason}. Main is still red (${runUrl}); land a fix forward, or close this.\n\n${NEEDS_PERSON_MARK}`], { allowFailure: true });
    }
    return done;
  });
}

// The CLI is for a person reading a range before trusting the mechanism; ci.yml reaches
// `revertLanding` through scripts/red-main-issue.mjs, which supplies every argument itself.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
  const result = revertLanding({ since: flag('--since'), sha: flag('--sha'), runUrl: flag('--run-url') ?? '', failing: flag('--failing') ?? '', dryRun: argv.includes('--dry-run') });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === 'failed' ? 1 : 0);
}
