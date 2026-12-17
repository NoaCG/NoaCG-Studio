#!/usr/bin/env node
// OLD GITHUB BRANCHES GO, AND NOTHING ON THEM IS LOST.
//
//   node scripts/stale-branches.mjs            # what would go, what stays, and why
//   node scripts/stale-branches.mjs --apply    # archive and delete what is due
//   node scripts/stale-branches.mjs --list     # every archived branch, and how to restore it
//
// GitHub deletes a branch when its pull request merges (`delete_branch_on_merge`). What piled up
// is everything else: 109 branches by 2026-12-17, from closed pull requests and from probes that
// never had one. The unattended worktree sweep (cleanup-worktrees.mjs) runs this once a day.
//
// Two rules decide (docs/work-specs/stale-branches/spec.md):
//   - its last pull request ended 7 days ago and nothing was pushed since;
//   - no pull request covers its newest commits, and nothing happened for 30 days. If it holds
//     product code or a spec that main does not have, it is reported and kept, because nobody has
//     decided about it yet.
// "Happened" means committed OR pushed: a branch restored from the archive has old commits.
//
// ARCHIVED FIRST, IN THE SAME PUSH. The tip moves to `refs/archive/branches/<name>/<sha>`, which
// GitHub keeps but shows in no branch list and no ordinary clone fetches. The push is atomic and
// leased to the head that was judged: either the archive exists and the branch is gone, or nothing
// changed. Any read that fails stops the whole run, because "could not ask" is not "nobody needs it".

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { primaryCheckout } from './reattach-main.mjs';
import { recoveryCheckpointBranch } from './recovery-branch.mjs';
import { acquireSweepLock, cleanupStateDir, worktreeEntries } from './worktree-cleanup-lib.mjs';

const DAY = 86_400_000;
export const CLOSED_PR_DAYS = 7;
export const NO_PR_DAYS = 30;
export const ARCHIVE_PREFIX = 'refs/archive/branches/';
/** The branch plugin releases are published from (.github/workflows/release-cli.yml). */
const PERMANENT = ['main', 'agent-toolkit-dist'];
/** Below this, a difference in product code is a probe's leftover line, not somebody's work. */
const WORK_LINES = 20;
const PRODUCT = [
  'src', 'api', 'supabase', 'cli', 'companion-module', 'player-host', 'render-worker', 'packs', 'public',
  ':(glob)docs/work-specs/**/spec.md',
];
const NOT_WORK = /(^|\/)(tests?|fixtures|evidence)\/|\.(test|spec)\.|(^|\/)(package-lock\.json|yarn\.lock|AGENTS\.md)$|e2eRegistry\.ts$/;
const STATE_FILE = 'branches.json';

/**
 * What happens to one branch: `{ action: 'keep' | 'archive' | 'report', why }`. Pure. `prs` is every
 * pull request from the branch as `{ number, state, closedAt }`. `workLines` is called only for a
 * branch that is due and whose newest commits no pull request covered; null means it could not tell.
 */
export function judgeBranch({ committedAt, pushedAt, prs, workLines, now }) {
  if (prs.some((pr) => pr.state === 'open')) return { action: 'keep', why: 'its pull request is open' };
  const touched = Math.max(committedAt, pushedAt);
  const ended = Math.max(0, ...prs.map((pr) => Date.parse(pr.closedAt)));
  if (!Number.isFinite(touched) || !Number.isFinite(ended)) return { action: 'keep', why: 'its last activity could not be dated' };
  const daysSince = (then) => Math.floor((now - then) / DAY);
  if (ended >= touched) {
    const days = daysSince(ended);
    const why = `its last pull request ended ${days} day(s) ago`;
    return days >= CLOSED_PR_DAYS ? { action: 'archive', why } : { action: 'keep', why: `${why} (goes after ${CLOSED_PR_DAYS})` };
  }
  const days = daysSince(touched);
  const why = `no pull request covers it, last touched ${days} day(s) ago`;
  if (days < NO_PR_DAYS) return { action: 'keep', why: `${why} (goes after ${NO_PR_DAYS})` };
  const lines = workLines();
  if (lines === null) return { action: 'report', why: `${why}, and it could not be compared with main` };
  return lines >= WORK_LINES
    ? { action: 'report', why: `${why}, and it holds product code or a spec that main does not have` }
    : { action: 'archive', why };
}

/** Run a command; its stdout, or a throw naming what failed. Nothing here may guess past a failure. */
function must(command, args, cwd) {
  const res = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) {
    const said = String(res.stderr || res.stdout || res.error?.message || 'failed').trim();
    throw new Error(`${command} ${args.slice(0, 3).join(' ')}: ${said}`);
  }
  return res.stdout;
}

const rows = (text) => text.split('\n').filter(Boolean);

/** The reads that need GitHub itself. Injectable, so the tests need no network. */
export function githubReads(cwd, run = must) {
  const api = (path, jq) => rows(run('gh', ['api', '--paginate', `repos/{owner}/{repo}/${path}`, '--jq', jq], cwd)).map((line) => JSON.parse(line));
  return {
    /** Titles and bodies of every open issue: a branch one of them names is still wanted. */
    openIssueText: () => api('issues?state=open&per_page=100', '.[] | select(.pull_request | not) | "\\(.title)\\n\\(.body)" | tojson').join('\n'),
    /** The branches open pull requests merge INTO. */
    openBases: () => api('pulls?state=open&per_page=100', '.[].base.ref | tojson'),
    /** When the branch was last pushed or created, in epoch ms; -Infinity when GitHub has no record. */
    lastPush: (branch) =>
      Math.max(...api(`activity?per_page=100&ref=refs/heads/${encodeURIComponent(branch)}`, '.[].timestamp | tojson').map((at) => Date.parse(at))),
    pullRequests: (branch) =>
      api(`pulls?state=all&per_page=100&head={owner}:${encodeURIComponent(branch)}`, '.[] | {number, state, closedAt: .closed_at} | tojson'),
  };
}

/** Is `branch` written out in `text` as a whole name, not as the start of a longer one? */
export function names(text, branch) {
  const escaped = branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w-])${escaped}(?![\\w/-]|\\.\\w)`, 'm').test(text);
}

/**
 * Lines of product code or spec `ref` adds, against where it left main, that main's copy does not
 * have. A changed binary file, and any spec line, counts as work by itself: a short spec is still a
 * decision nobody has made. Null when the two cannot be compared, as
 * when the branch shares no history with main: that is one branch's answer, not a failed run.
 */
function productLinesNotOnMain(ref, cwd) {
  if (spawnSync('git', ['merge-base', 'origin/main', ref], { cwd, windowsHide: true }).status !== 0) return null;
  const diff = must('git', ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', `origin/main...${ref}`, '--', ...PRODUCT], cwd);
  let onMain = null;
  let weight = 1;
  let missing = 0;
  for (const line of diff.split('\n')) {
    const binary = /^Binary files .* and b\/(.*) differ$/.exec(line);
    if (binary && !NOT_WORK.test(binary[1])) missing += WORK_LINES;
    if (line.startsWith('+++ ')) {
      const path = line.startsWith('+++ b/') ? line.slice(6) : null;
      weight = path?.endsWith('/spec.md') ? WORK_LINES : 1;
      if (!path || NOT_WORK.test(path)) onMain = null;
      else {
        const shown = spawnSync('git', ['show', `origin/main:${path}`], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
        onMain = new Set((shown.status === 0 ? shown.stdout : '').split('\n').map((l) => l.trim()));
      }
    } else if (onMain && line.startsWith('+') && line.slice(1).trim() && !onMain.has(line.slice(1).trim())) missing += weight;
  }
  return missing;
}

/** Judge every branch on GitHub. The caller has just fetched with `--prune`. Throws on any failed read. */
export function assessBranches(cwd, { github = githubReads(cwd), now = Date.now() } = {}) {
  const refs = rows(must('git', ['for-each-ref', '--format=%(refname) %(objectname) %(committerdate:unix)', 'refs/remotes/origin'], cwd))
    .map((line) => line.split(' '))
    .map(([ref, head, seconds]) => ({ name: ref.slice('refs/remotes/origin/'.length), ref, head, committedAt: Number(seconds) * 1000 }))
    .filter((branch) => branch.name !== 'HEAD');
  const checkedOut = new Set(worktreeEntries(cwd).map((entry) => entry.branch).filter(Boolean));
  const bases = new Set(github.openBases());
  const issues = github.openIssueText();
  return refs.map((branch) => {
    const keep = PERMANENT.includes(branch.name)
      ? 'permanent'
      : recoveryCheckpointBranch(branch.name)
        ? 'a plan run\'s recovery state'
        : checkedOut.has(branch.name)
          ? 'checked out in a worktree here'
          : bases.has(branch.name)
            ? 'an open pull request merges into it'
            : names(issues, branch.name)
              ? 'an open issue names it'
              : null;
    if (keep) return { ...branch, action: 'keep', why: keep };
    const facts = { ...branch, pushedAt: github.lastPush(branch.name), prs: github.pullRequests(branch.name), now };
    return { ...branch, ...judgeBranch({ ...facts, workLines: () => productLinesNotOnMain(branch.ref, cwd) }) };
  });
}

export const archiveRef = ({ name, head }) => `${ARCHIVE_PREFIX}${name}/${head.slice(0, 12)}`;

/** Archive and delete in one atomic push, refused if the branch moved since it was judged. */
function archiveBranch(branch, cwd) {
  must('git', [
    'push', '--atomic', `--force-with-lease=refs/heads/${branch.name}:${branch.head}`, 'origin',
    `${branch.head}:${archiveRef(branch)}`, `:refs/heads/${branch.name}`,
  ], cwd);
}

/**
 * Assess, then archive and delete what is due. Returns `{ archived, report, errors }`. One branch
 * GitHub refuses does not stop the next; a failed read stops everything, before any deletion.
 */
export function sweepBranches(cwd, options = {}) {
  const result = { archived: [], report: [], errors: [] };
  let branches;
  try {
    branches = assessBranches(cwd, options);
  } catch (error) {
    result.errors.push(`old GitHub branches were not checked: ${error.message}`);
    return result;
  }
  for (const branch of branches) {
    if (branch.action === 'report') result.report.push(`origin/${branch.name}: ${branch.why}`);
    if (branch.action !== 'archive') continue;
    try {
      archiveBranch(branch, cwd);
      result.archived.push({ name: branch.name, ref: archiveRef(branch), why: branch.why });
    } catch (error) {
      result.errors.push(`origin/${branch.name}: ${error.message}`);
    }
  }
  return result;
}

/**
 * The unattended sweep's call: at most once a day, remembering the last result in between, so a
 * branch that needs a person stays reported by the half-hourly sweeps that do not look again. A run
 * with an error is not remembered as done, so the next sweep tries again.
 */
export function dailyBranchSweep(cwd, stateDir, { now = Date.now(), sweep = sweepBranches } = {}) {
  const file = join(stateDir, STATE_FILE);
  try {
    const last = JSON.parse(readFileSync(file, 'utf8'));
    if (now - last.at < DAY && now >= last.at) return { archived: [], report: last.report, errors: [] };
  } catch {
    // Never run, or unreadable: run now.
  }
  const result = sweep(cwd, { now });
  if (result.errors.length === 0) {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(file, `${JSON.stringify({ at: now, ...result }, null, 2)}\n`);
  }
  return result;
}

function main(args) {
  const cwd = primaryCheckout(process.cwd());
  if (args.includes('--list')) {
    const archived = rows(must('git', ['ls-remote', 'origin', `${ARCHIVE_PREFIX}*`], cwd)).map((line) => line.split('\t')[1]);
    for (const ref of archived) console.log(ref);
    console.log(`\n${archived.length} archived. Restore one: git push origin <sha>:refs/heads/<name>, after git fetch origin <archive ref>.`);
    return 0;
  }
  must('git', ['fetch', 'origin', '--prune'], cwd);
  if (!args.includes('--apply')) {
    const branches = assessBranches(cwd);
    for (const action of ['archive', 'report', 'keep']) {
      const those = branches.filter((branch) => branch.action === action);
      console.log(`${{ archive: 'Would archive and delete', report: 'Needs a person', keep: 'Stays' }[action]} (${those.length})`);
      for (const { name, why } of those) console.log(`  ${name} - ${why}`);
    }
    return 0;
  }
  const lock = acquireSweepLock(cleanupStateDir(cwd));
  if (!lock.ok) {
    console.log(`Cannot apply now: ${lock.why}.`);
    return 2;
  }
  try {
    const { archived, report, errors } = sweepBranches(cwd);
    for (const { name, ref } of archived) console.log(`Archived ${name} -> ${ref}`);
    for (const line of report) console.log(`Needs a person: ${line}`);
    for (const line of errors) console.log(`  ! ${line}`);
    if (archived.length + report.length + errors.length === 0) console.log('Nothing is due.');
    return errors.length ? 1 : 0;
  } finally {
    lock.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
