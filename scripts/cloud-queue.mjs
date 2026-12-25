#!/usr/bin/env node
// STAMP A CLOUD SESSION'S REVIEWED TIP - `/queue-merge` when status writes need Actions.
//
//   node scripts/cloud-queue.mjs     # in .github/workflows/cloud-queue-merge.yml; inputs are env vars
//
// `npm run queue:merge` (scripts/jobs.mjs `queueOnGitHub`) is the declaration that a branch is
// finished, and it runs on a machine with a signed-in `gh`: it posts the review verdict as the
// `noacg/reviewed` status, labels the pull request `land` and turns auto-merge on. A cloud session
// may have git, gh and provider tools with different permissions. Until 2026-09-23 its
// finished work waited for somebody's laptop - the one thing a cloud session exists not to need.
//
// This is the same declaration made from the GitHub side. The session pushes its branch, opens its
// pull request, and dispatches this workflow with the tip it reviewed and its verdict in one line;
// the workflow's own token posts the stamp and the label. AUTO-MERGE IS THE SESSION'S, NOT THIS
// SCRIPT'S: the session turns it on with its own GitHub tools, which act as the person who owns
// it. Measured on pull requests 392 and 393, 2026-09-23: auto-merge turned on by a workflow token
// is recorded on the pull request and then never hands it to the merge queue, however green its
// checks go, while the same switch thrown as a person queues it at once. What it keeps from the
// laptop path, deliberately:
//
//   - THE TIP IS PINNED. The stamp goes on the sha the session names, and only if the branch still
//     points there - a push after the review is refused, exactly as `add-merge --expect-sha` is.
//   - THE VERDICT IS THE SESSION'S, IN ITS OWN WORDS, on the status and nowhere invented: the
//     description reads "cloud session: <verdict>", so a reader of the check sees who said what.
//   - THE CODE THAT RUNS IS MAIN'S. The workflow checks out `main`, never the branch, so a branch
//     cannot change what stamps it.
//
// THE PULL REQUEST'S OWN `Reviewed` IS THE ONE THAT COUNTS. Its job waits 150 s for the stamp
// (scripts/reviewed-status.mjs), and a cloud session pushes, opens the pull request and reviews
// before it dispatches this, so that job has usually given up and gone red by the time the stamp
// exists. Measured on pull request 390, 2026-09-23: a `Reviewed` that passed in a separately
// dispatched ci.yml run did NOT clear it - with every required check green on the tip, GitHub
// held the pull request out of the queue for 43 minutes, and re-running the red job in the pull
// request's own run put it in the queue 30 seconds later. So after stamping, this waits for that
// run to finish (a job cannot be re-run while its run is still going) and re-runs a `Reviewed`
// that failed; one still waiting reads the stamp by itself. Only a branch with no pull-request run
// at all has ci.yml and reviewed.yml dispatched, as the mechanical landings do (queue-pr.mjs).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAND_LABEL, REVIEW_CONTEXT, pullRequestFor, spawnRunner } from './queue-pr.mjs';
import { parseHeads, stackedRefusal, unacceptedParents, unlandedParents } from './stacked-branch.mjs';
import { observeVerification } from './verification-dispatch.mjs';

/** A full 40-hex sha - a short one could name a commit the session never saw. */
const SHA = /^[0-9a-f]{40}$/;

/** How long to wait for the pull request's own run to finish. A full-suite run takes about 20. */
export const RUN_WAIT_MS = 40 * 60_000;

/** How often to look while waiting. */
export const RUN_POLL_MS = 20_000;

/** Block for `ms` - the runner has nothing else to do, and the git/gh calls here are synchronous. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** An unreadable API response is not evidence that a run is absent. Fail before any dispatch. */
function ghJson(gh, args) {
  const res = gh(args, { allowFailure: true });
  if (res.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${res.err || `exit ${res.status}`}`);
  try {
    return JSON.parse(res.out);
  } catch {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} returned invalid JSON; no CI run was dispatched.`);
  }
}

/** The status description: the session's verdict, marked as a cloud session's, within GitHub's 140. */
export function cloudDescription(review) {
  return `cloud session: ${String(review).replace(/\s+/g, ' ').trim()}`.slice(0, 140);
}

/** Refuse inputs that cannot be a landing, before anything touches GitHub. */
export function checkInputs({ branch, sha, review }) {
  if (!branch || branch === 'main' || branch.startsWith('-') || /\s/.test(branch)) return `not a branch that can land: "${branch}"`;
  if (!SHA.test(String(sha ?? ''))) return `the reviewed tip must be a full 40-character sha, got "${sha}"`;
  if (!String(review ?? '').trim()) return 'the review verdict is empty - say in one line what was checked';
  return null;
}

/**
 * Stamp and label the open pull request for `branch`, if its tip on origin is still `sha`, then
 * make its own `Reviewed` read the stamp. Auto-merge is left to the session (header). Returns
 * `{ number, url, reviewed }`; throws with a sentence naming what to do otherwise.
 */
export function cloudQueue({
  branch,
  sha,
  review,
  landsToo = '',
  git = spawnRunner('git'),
  gh = spawnRunner('gh'),
  sleep = sleepSync,
  now = Date.now,
  waitMs = RUN_WAIT_MS,
  pollMs = RUN_POLL_MS,
}) {
  const refused = checkInputs({ branch, sha, review });
  if (refused) throw new Error(refused);

  // The EXACT ref: `ls-remote --heads origin <name>` matches by suffix, so `fix` would also list
  // `claude/fix`, and the first line could be somebody else's tip.
  const ref = `refs/heads/${branch}`;
  const remote =
    git(['ls-remote', 'origin', ref], { allowFailure: true })
      .out.split('\n')
      .map((line) => line.split(/\s+/))
      .find(([, name]) => name === ref)?.[0] ?? '';
  if (!remote) throw new Error(`${branch} is not on origin - push it first.`);
  if (remote !== sha) {
    throw new Error(`${branch} is at ${remote.slice(0, 12)} on origin, not the reviewed ${sha.slice(0, 12)}. Review the new tip and dispatch again.`);
  }

  const pr = pullRequestFor(branch, gh, 'open');
  if (!pr) throw new Error(`${branch} has no open pull request against main - open one first, then dispatch again.`);

  // The commits come from GitHub, not git: the workflow's checkout of main is one commit deep.
  const compared = gh(['api', '--paginate', `repos/{owner}/{repo}/compare/main...${sha}?per_page=100`, '--jq', '.commits[].sha']);
  const refs = parseHeads(git(['ls-remote', '--heads', 'origin']).out);
  const parents = unacceptedParents(unlandedParents({ branch, tip: sha, own: compared.out.split('\n'), refs }), landsToo);
  if (parents.length > 0) throw new Error(stackedRefusal(branch, parents, `dispatch again with lands_too=${parents.join(',')}`));

  gh(['api', `repos/{owner}/{repo}/statuses/${sha}`, '-f', 'state=success', '-f', `context=${REVIEW_CONTEXT}`, '-f', `description=${cloudDescription(review)}`]);
  gh(['label', 'create', LAND_LABEL, '--force', '--color', 'F5A623', '--description', 'Queued for the landing queue']);
  gh(['pr', 'edit', String(pr.number), '--add-label', LAND_LABEL]);
  const reviewed = reviveReviewed({ branch, sha, gh, sleep, now, waitMs, pollMs });
  return { number: pr.number, url: pr.url, reviewed };
}

/** Where a pull request's `Reviewed` runs: its own workflow, or `CI` in a run that started before #1341. */
const REVIEWED_WORKFLOWS = ['Reviewed', 'CI'];

/**
 * Make the pull request's own `Reviewed` read the stamp that now exists. Returns what it did:
 * `passing` (passed, or still waiting and will see the stamp), `rerun` (it had failed; re-run),
 * `dispatched` (no pull-request run on `sha`, so both workflows were asked for one), or `timeout` (the run
 * was still going at the bound, with `Reviewed` red - re-run that job by hand once it finishes).
 * With `dispatch: false` a missing pull-request run is `none` instead: the landing watcher reads a
 * red `Reviewed` off some run, and a second whole CI run is not its call to make.
 *
 * No red one is left behind: each is re-run as soon as its own run has finished.
 */
export function reviveReviewed({ branch, sha, gh, sleep = sleepSync, now = Date.now, waitMs = RUN_WAIT_MS, pollMs = RUN_POLL_MS, dispatch = true, observe = observeVerification }) {
  const until = now() + waitMs;
  const rerun = new Set();
  for (;;) {
    // Newest first, so the first run of a workflow is the one read. The runs are listed by commit and
    // told apart by name, because asking for a workflow file GitHub does not know yet is an error.
    const listed = ghJson(gh, ['run', 'list', '--commit', sha, '--event', 'pull_request', '--json', 'databaseId,status,workflowName', '--limit', '30']);
    if (!Array.isArray(listed)) throw new Error('Actions run list is not an array; no CI run was dispatched.');
    const runs = REVIEWED_WORKFLOWS.map((name) => listed.find((run) => run.workflowName === name)).filter(Boolean);
    if (!runs.length) {
      if (!dispatch) return { outcome: 'none' };
      try { observe({ workflow: 'ci.yml', ref: branch, expectedRevision: sha, purpose: 'missing PR CI', gh }); }
      catch { /* Keep the existing fail-closed absence read and unchanged dispatch. */ }
      gh(['workflow', 'run', 'ci.yml', '--ref', branch]);
      gh(['workflow', 'run', 'reviewed.yml', '--ref', branch]);
      return { outcome: 'dispatched' };
    }
    const waiting = [];
    let passing = null;
    for (const run of runs) {
      if (rerun.has(run.databaseId)) continue;
      const view = ghJson(gh, ['run', 'view', String(run.databaseId), '--json', 'jobs']);
      if (!Array.isArray(view?.jobs)) throw new Error(`Actions jobs for run ${run.databaseId} are unreadable; inspect that run before retrying.`);
      const job = view.jobs.find((j) => j.name === 'Reviewed');
      // A CI run without the job is the normal one: `Reviewed` is the other run's to answer.
      if (!job && run.workflowName === 'CI' && runs.length > 1) continue;
      // Not reported yet, still waiting for the stamp, or already green: it reads the stamp itself.
      const red = job?.status === 'completed' && !['success', 'skipped'].includes(job.conclusion);
      if (job && !red) passing ??= run.databaseId;
      else if (red && run.status === 'completed') {
        gh(['run', 'rerun', String(run.databaseId), '--job', String(job.databaseId)]);
        rerun.add(run.databaseId);
      } else waiting.push(run.databaseId);
    }
    if (!waiting.length) return rerun.size ? { outcome: 'rerun', run: [...rerun][0] } : { outcome: 'passing', run: passing };
    if (now() >= until) return { outcome: 'timeout', run: waiting[0] };
    sleep(pollMs);
  }
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const { number, url, reviewed } = cloudQueue({ branch: process.env.BRANCH, sha: process.env.SHA, review: process.env.REVIEW, landsToo: process.env.LANDS_TOO });
    console.log(`Pull request #${number} (${url}): stamped and labelled \`${LAND_LABEL}\`. Turn auto-merge on from the session to queue it.`);
    const said = {
      passing: `Reviewed on its run ${reviewed.run} reads the stamp.`,
      rerun: `Reviewed had failed before the stamp existed; re-ran it on run ${reviewed.run}.`,
      dispatched: 'No pull-request run on this tip, so ci.yml and reviewed.yml were dispatched.',
      timeout: `Run ${reviewed.run} was still going at the bound with Reviewed red - re-run that job once it finishes.`,
    }[reviewed.outcome];
    if (reviewed.outcome === 'timeout') throw new Error(said);
    console.log(said);
  } catch (e) {
    console.error(`::error title=Not queued::${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
