// A STALE LOCAL MAIN, realigned with origin/main at session start (#2324).
//
// Nothing but the merge queue lands on `main`, and it lands on GitHub, so a local `main` only ever
// trails origin/main. Two shapes of it stop work rather than merely lag:
//   - NO SHARED HISTORY. A container from before GitHub's main history restarted (2026-11-05), or a
//     shallow clone that cut the history off, carries a main with no merge base with origin/main.
//     On 2026-11-09 the primary checkout sat on exactly that: `review-request` and `npm run stamp`
//     refused, and the session fixed it by hand.
//   - BEHIND. Harmless to `mainRef`, which answers origin/main for it, but misleading to anything
//     that reads the branch or the checkout holding it.
// Both are moved to origin/main's tip. A main with no shared history first has its tip saved as
// `refs/backup/stale-main-<date>-<sha8>`, because its commits are in no other ref. A main that holds
// commits on shared history (ahead or diverged) may be someone's work: one warning, nothing moved.
//
// WHEN AND WHAT. Only at a fresh `startup`: a resumed session is mid-work. A main no checkout holds
// moves by ref alone, with a compare-and-swap. A primary checkout on main, or detached at main's
// old tip, is checked out to origin/main on main, only when it has no tracked changes and nothing
// in progress, with `--no-overwrite-ignore`; untracked files git protects on its own. When that
// move changes a lockfile the line says to run `npm ci`. A main held by a linked worktree is left
// alone.
//
// The SessionStart hook (scripts/hooks/session-start.mjs) runs this before it reattaches the primary
// checkout to main, in the same process, so the two never race. Cloud sessions only: locally the
// primary checkout is where landings and sweeps work, and `advanceLocalMain` already keeps it level.

import { spawnSync } from 'node:child_process';
import { operationInProgress } from './worktree-cleanup-lib.mjs';

export const MAIN_FETCH_TIMEOUT_MS = 10000;
const LOCAL = 'refs/heads/main';
const LOCKFILES = ['package-lock.json', 'cli/package-lock.json'];

/** One git command in `root`, prompts off and killed at the cap; a non-zero exit is returned, not thrown. */
function runGit(root, args, timeout = MAIN_FETCH_TIMEOUT_MS) {
  return spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    timeout,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    windowsHide: true,
  });
}

/**
 * Move a stale local `main` to origin/main when that loses nothing. Returns one line to print,
 * empty when there was nothing to do. Never throws.
 * @param {string} root any checkout of the repository
 * @param {{ source?: string, git?: (root: string, args: string[]) => { status: number | null, stdout?: string } }} [options]
 *   `source` is the SessionStart source. Only a fresh `startup` acts: a resumed or compacted session
 *   is mid-work, and the reattach that follows would carry a moved ref into its tree.
 */
export function realignStaleMain(root, { source, git = runGit } = {}) {
  if (source !== 'startup') return '';
  const leave = 'so it was left as it is. Compare against origin/main, not main.';
  const couldNot = (what) => `Main: could not ${what}, so local main was left as it is. Compare against origin/main, not main.`;
  try {
    const read = (...args) => {
      const res = git(root, args);
      return res.status === 0 ? (res.stdout ?? '').trim() : null;
    };
    const was = read('rev-parse', '--verify', '--quiet', `${LOCAL}^{commit}`);
    if (!was) return ''; // no local main: nothing to be stale

    // Fetch first, so `behind` is measured against what has landed. Offline, the copy on disk still
    // answers: origin/main only moves forward, so what it already shows is true, just not complete.
    // An explicit refspec, so a clone whose fetch refspec leaves main out still updates origin/main.
    const fetched = git(root, ['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']).status === 0;
    const target = read('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}');
    if (target === was) return '';
    if (!target) return couldNot(fetched ? 'read origin/main' : 'fetch origin/main');
    const ancestor = git(root, ['merge-base', '--is-ancestor', was, target]).status;
    if (ancestor !== 0 && ancestor !== 1) return couldNot('compare main with origin/main');
    const behind = ancestor === 0;
    if (!behind) {
      // Anything but a plain behind decides on a fact the fetch was needed for.
      if (!fetched) return couldNot('fetch origin/main');
      // `merge-base` exits 1 with no output when the two share no commit.
      const shared = git(root, ['merge-base', was, target]);
      if (shared.status === 0) return `Main: local main at ${was.slice(0, 8)} holds commits origin/main does not, so it was left as it is. Move that work to a branch; compare against origin/main, not main.`;
      if (shared.status !== 1) return couldNot('compare main with origin/main');
    }

    const worktrees = read('worktree', 'list', '--porcelain');
    if (worktrees === null) return couldNot('list the worktrees');
    const { primary, holder } = holderOf(worktrees);
    // A linked worktree on main is someone's own setup; only the primary checkout is this hook's.
    if (holder && holder !== primary) {
      return `Main: local main at ${was.slice(0, 8)} is ${behind ? 'behind origin/main' : 'unrelated to origin/main'}, but the checkout holding it (${holder}) is not the primary checkout, ${leave}`;
    }
    // The primary checkout moves with main when it holds it, or when it sits detached at the old tip:
    // the reattach that follows refuses a tip only the backup ref can reach, so it would stay there.
    const detachedAtOld = !holder && primary !== null
      && git(primary, ['symbolic-ref', '-q', 'HEAD']).status === 1
      && (git(primary, ['rev-parse', 'HEAD']).stdout ?? '').trim() === was;
    const tree = holder ?? (detachedAtOld ? primary : null);
    if (tree) {
      const state = `local main at ${was.slice(0, 8)} is ${behind ? 'behind origin/main' : 'unrelated to origin/main'}, but the primary checkout (${tree})`;
      const status = git(tree, ['status', '--porcelain', '--untracked-files=no']);
      if (status.status !== 0 || git(tree, ['rev-parse', '--absolute-git-dir']).status !== 0) return couldNot(`read the state of ${tree}`);
      if ((status.stdout ?? '').trim() !== '') return `Main: ${state} has uncommitted changes, ${leave}`;
      const busy = operationInProgress(tree);
      if (busy) return `Main: ${state} has ${busy} in progress, ${leave}`;
    }

    let saved = '';
    if (!behind) {
      saved = `refs/backup/stale-main-${new Date().toISOString().slice(0, 10)}-${was.slice(0, 8)}`;
      // An empty old value creates the ref and never overwrites one already there.
      if (git(root, ['update-ref', saved, was, '']).status !== 0 && read('rev-parse', '--verify', '--quiet', saved) !== was) {
        return couldNot(`save the old tip as ${saved}`);
      }
    }

    if (tree) {
      // The checkout must still be at the commit judged above, or this is not the move that was checked.
      if ((git(tree, ['rev-parse', 'HEAD']).stdout ?? '').trim() !== was) return couldNot('confirm the primary checkout had not moved');
      if (git(tree, ['checkout', '--quiet', '--no-overwrite-ignore', '-B', 'main', target]).status !== 0) {
        return couldNot('check out origin/main in the primary checkout');
      }
    } else if (git(root, ['update-ref', '-m', 'session start: realign stale main to origin/main', LOCAL, target, was]).status !== 0) {
      // update-ref checks the old value itself, so a concurrent move is refused rather than overwritten.
      return couldNot('move main');
    }

    let lockNote = '';
    if (tree) {
      const changed = LOCKFILES.filter((file) => read('rev-parse', `${was}:${file}`) !== read('rev-parse', `${target}:${file}`));
      if (changed.length) lockNote = ` ${changed.join(' and ')} changed: run npm ci${changed.length > 1 ? ' in each folder' : ''} before building.`;
    }
    const how = behind ? `was behind origin/main at ${was.slice(0, 8)} and was moved` : `at ${was.slice(0, 8)} shared no history with origin/main, so it was saved as ${saved} and moved`;
    return `Main: local main ${how} to ${target.slice(0, 8)}.${lockNote}`;
  } catch {
    return couldNot('run git');
  }
}

/** The primary checkout (listed first) and the checkout that has `main` checked out, if any. */
function holderOf(porcelain) {
  let path = null;
  let primary = null;
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) {
      path = line.slice('worktree '.length).trim();
      primary ??= path;
    } else if (line.trim() === `branch ${LOCAL}`) return { primary, holder: path };
  }
  return { primary, holder: null };
}
