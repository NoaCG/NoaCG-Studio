// A BRANCH CUT FROM ANOTHER UNLANDED BRANCH LANDS THAT BRANCH'S COMMITS TOO, while the other session
// may still be working and has declared nothing. Both ways of queueing (`queue:merge` in
// scripts/jobs.mjs, scripts/cloud-queue.mjs) ask here first and refuse (#804).

import { recoveryCheckpointBranch } from './recovery-branch.mjs';

/**
 * The other branches whose tip is one of this branch's own unlanded commits.
 *
 * `own` is every commit on `branch` that main lacks; `refs` is `{ name, sha }` for the other
 * branches. The branch's own tip under a second name is not a parent: it is the reviewed commit
 * itself. A parent that has moved on since the branch was cut is not seen, because from here it looks
 * the same as a branch cut from this one.
 */
export function unlandedParents({ branch, tip, own, refs }) {
  const mine = new Set(own);
  mine.delete(tip);
  const names = refs.filter(({ name, sha }) => name !== branch && name !== 'main' && mine.has(sha) && !recoveryCheckpointBranch(name)).map(({ name }) => name);
  return [...new Set(names)].sort();
}

/** `{ name, sha }` per branch, from `git ls-remote --heads` or `git show-ref --heads`. */
export function parseHeads(out) {
  return [...String(out ?? '').matchAll(/^([0-9a-f]{40})\s+refs\/heads\/(\S+)$/gm)].map(([, sha, name]) => ({ name, sha }));
}

/** The parents nobody accepted. `accepted` is a comma-separated list of branch names. */
export function unacceptedParents(parents, accepted = '') {
  const named = new Set(String(accepted ?? '').split(',').map((name) => name.trim()));
  return parents.filter((name) => !named.has(name));
}

/** What to tell the session. `accept` is how this caller spells the declaration. */
export function stackedRefusal(branch, parents, accept) {
  return `${branch} contains ${parents.join(', ')}, not landed yet, so queueing it would land those commits too.\n` +
    '  Let that branch land first, or rebase this one onto origin/main without its commits.\n' +
    `  If that work is finished and yours to land with this one, say so: ${accept}`;
}
