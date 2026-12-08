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
// WHO MAY BE MOVED. A main no checkout holds moves by ref alone, with a compare-and-swap, on any
// start. A main a checkout holds moves only at a fresh `startup` (a resumed session is mid-work),
// only when that checkout has no tracked changes and nothing in progress, and with
// `--no-overwrite-ignore`; untracked files git protects on its own. When the move changes
// package-lock.json the line says to run `npm ci`.
//
// The SessionStart hook (scripts/hooks/session-start.mjs) runs this before it reattaches the primary
// checkout to main, in the same process, so the two never race. Cloud sessions only: locally the
// primary checkout is where landings and sweeps work, and `advanceLocalMain` already keeps it level.

import { spawnSync } from 'node:child_process';
import { operationInProgress } from './worktree-cleanup-lib.mjs';

export const MAIN_FETCH_TIMEOUT_MS = 30000;
const LOCAL = 'refs/heads/main';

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
 *   `source` is the SessionStart source; a checkout holding main is moved only at `startup`.
 */
export function realignStaleMain(root, { source = 'startup', git = runGit } = {}) {
  const leave = 'so it was left as it is. Compare against origin/main, not main.';
  const couldNot = (what) => `Main: could not ${what}, so local main was left as it is. Compare against origin/main, not main.`;
  try {
    const read = (...args) => {
      const res = git(root, args);
      return res.status === 0 ? (res.stdout ?? '').trim() : null;
    };
    const was = read('rev-parse', '--verify', '--quiet', `${LOCAL}^{commit}`);
    if (!was) return ''; // no local main: nothing to be stale
    const contains = (older, newer) => git(root, ['merge-base', '--is-ancestor', older, newer]).status;

    // Fetch first, so `behind` is measured against what has landed. Offline, the copy on disk still
    // answers: origin/main only moves forward, so what it already shows is true, just not complete.
    // An explicit refspec, so a clone whose fetch refspec leaves main out still updates origin/main.
    const fetched = git(root, ['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']).status === 0;
    const target = read('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}');
    if (target === was) return '';
    if (!target) return couldNot(fetched ? 'read origin/main' : 'fetch origin/main');
    const ancestor = contains(was, target);
    if (ancestor !== 0 && ancestor !== 1) return couldNot('compare main with origin/main');
    const behind = ancestor === 0;
    // Anything but a plain behind decides on a fact the fetch was needed for.
    if (!behind && !fetched) return couldNot('fetch origin/main');
    if (!behind) {
      // `merge-base` exits 1 with no output when the two share no commit.
      const shared = git(root, ['merge-base', was, target]);
      if (shared.status === 0) return `Main: local main at ${was.slice(0, 8)} holds commits origin/main does not, so it was left as it is. Move that work to a branch; compare against origin/main, not main.`;
      if (shared.status !== 1) return couldNot('compare main with origin/main');
    }

    const worktrees = read('worktree', 'list', '--porcelain');
    if (worktrees === null) return couldNot('list the worktrees');
    const holder = holderOf(worktrees);
    if (holder) {
      if (source !== 'startup') return ''; // mid-work: mainRef already answers origin/main for both shapes
      const status = git(holder, ['status', '--porcelain', '--untracked-files=no']);
      if (status.status !== 0 || (status.stdout ?? '').trim() !== '' || operationInProgress(holder)) {
        return `Main: local main at ${was.slice(0, 8)} is ${behind ? 'behind origin/main' : 'unrelated to origin/main'}, but the checkout holding it (${holder}) has uncommitted changes, ${leave}`;
      }
    }

    let saved = '';
    if (!behind) {
      saved = `refs/backup/stale-main-${new Date().toISOString().slice(0, 10)}-${was.slice(0, 8)}`;
      // An empty old value creates the ref and never overwrites one already there.
      if (git(root, ['update-ref', saved, was, '']).status !== 0 && read('rev-parse', '--verify', '--quiet', saved) !== was) {
        return couldNot(`save the old tip as ${saved}`);
      }
    }

    let lockNote = '';
    if (holder) {
      // The checkout must still be at the commit judged above, or this is not the move that was checked.
      if ((git(holder, ['rev-parse', 'HEAD']).stdout ?? '').trim() !== was) return couldNot('confirm the checkout holding main had not moved');
      if (git(holder, ['checkout', '--quiet', '--no-overwrite-ignore', '-B', 'main', target]).status !== 0) {
        return couldNot('check out origin/main in the checkout holding main');
      }
      if (read('rev-parse', `${was}:package-lock.json`) !== read('rev-parse', `${target}:package-lock.json`)) {
        lockNote = ' package-lock.json changed: run npm ci before building.';
      }
    } else if (git(root, ['update-ref', '-m', 'session start: realign stale main to origin/main', LOCAL, target, was]).status !== 0) {
      // update-ref checks the old value itself, so a concurrent move is refused rather than overwritten.
      return couldNot('move main');
    }

    const how = behind ? `was behind origin/main at ${was.slice(0, 8)} and was moved` : `at ${was.slice(0, 8)} shared no history with origin/main, so it was saved as ${saved} and moved`;
    return `Main: local main ${how} to ${target.slice(0, 8)}.${lockNote}`;
  } catch {
    return couldNot('run git');
  }
}

/** The checkout that has `main` checked out, from `git worktree list --porcelain`, or null. */
function holderOf(porcelain) {
  let path = null;
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice('worktree '.length).trim();
    else if (line.trim() === `branch ${LOCAL}`) return path;
  }
  return null;
}
