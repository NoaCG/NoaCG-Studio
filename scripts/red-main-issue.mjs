#!/usr/bin/env node
// THE RED-MAIN ALARM: file it once, say each distinct thing once, never go quiet on a new fault.
//
//   node scripts/red-main-issue.mjs            (from ci.yml's gate job; reads the env below)
//
// Env: GH_REPO, GH_TOKEN (for `gh`), RUN_ID, SHA, RUN_URL; NOACG_BOT_GH_TOKEN and NOACG_BOT_TOKEN
// when the workflow holds the bot's App token, which the revert then queues with.
//
// WHY THIS IS A SCRIPT AND NOT SIX LINES OF BASH. It used to be six lines of bash, and they
// deduped by COMMIT SHA: a re-run of the same commit stayed silent, a new commit always commented.
// Every landing is a new commit, so between 2026-08-27 and 2026-08-28 one defect
// (`e2e/anim-engine.spec.ts:656`) produced 27 separate reports of itself as branch after branch
// landed onto the red main - two thirds of the owner's CI email for the fortnight
// (docs/CI_STABILITY.md). The sha was never the right key. WHAT IS FAILING is.
//
// The rule, and each half of it matters:
//   - a failure set nobody has reported yet ALWAYS comments - including a new spec appearing
//     alongside a familiar one, because that set is not the reported set;
//   - a set this gate could not classify ALWAYS comments - `unknown` is never equal to anything;
//   - a byte-identical repeat of the LATEST reported set comments nothing. The run is still red,
//     the issue is still open, the commit status is still red. Only the notification is withheld.
//
// This is the owner's constraint made mechanical, stated by him on 2026-08-29: "it's fine to turn
// off any extra emails, but I do not want to close my eyes if we have problems; I want to know
// about it." So: say each distinct problem loudly, once. Never say nothing about a new one.

import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describeFailureSet, everyFailurePassedAgain, fetchFailureSet, ghJsonLines, jobIdentity, mainPushRuns, runJobs, runSuperseded, setHash } from './ci-failure-set.mjs';
import { spawnRunner } from './queue-pr.mjs';
import { actOnReverts, failureSetMarker, planOpenReverts, readOpenReverts, revertLanding, revertNote } from './revert-landing.mjs';

// The alarm's title. ci.yml passes it as ISSUE_TITLE, so the workflow states which rolling alarm
// it files (scripts/alarm-issues.test.mjs reads the titles out of the workflows).
export const TITLE = process.env.ISSUE_TITLE || 'CI is red on main';

/**
 * SHOULD THIS RUN REVERT WHAT IT TESTED? Pure, for the same reason `planRedMainComment` is: a
 * revert is the one thing here that changes `main`, and the rule must be checkable by hand.
 *
 * The evidence a revert needs (docs/WORKFLOW_ARCHITECTURE.md §6, "A red main answers itself first"):
 *   - a push to main, so something landed here;
 *   - a verdict: a run that only ran out of clock reverts nothing;
 *   - a SECOND RUN that happened and failed, for at least one of the things that failed. For a
 *     spec, the retry job re-ran the failed specs (`retried` > 0) and they failed again. For a
 *     failed Build or Factory job, ci.yml's `rerun` job ran that job's steps again on the same
 *     commit (`rerun`) and they failed again. A second run that passed is a flake; one that was
 *     cancelled, skipped, or refused before re-running anything (a shard that died before
 *     reporting, a spec the change itself edited) is no verdict, so nothing is reverted on it.
 *     A flake on one side never shields a failure confirmed on the other: a build that broke twice
 *     beside a spec that flaked is still a break.
 *
 *     THERE IS NO FAILURE THAT IS DETERMINISTIC ON ITS OWN. This rule used to say a red build
 *     was, and skipped the second run for it. Run 34537651787 refuted that on 2026-09-10: on
 *     e06cd2d4 one unit test of 1592 failed inside the Build job, the identical tree was green on
 *     re-run, and this rule had already queued pull request 246 reverting a landed row;
 *   - the last main commit WITH a verdict was green, so everything since it is the culprit by the
 *     only evidence there is. A main that was already red is not this landing's doing, and
 *     stacking a revert on a red main would revert an innocent landing; that case is written into
 *     the issue instead. `previous` may be a function, called only once the cheaper rules have
 *     passed - it costs API calls and a git walk.
 *
 * @returns {{ revert: boolean, reason: string, since?: string }}
 */
export function shouldRevert({ event = '', ref = '', exhausted = false, retry = 'skipped', retried = 0, rerun = 'skipped', items = [], previous = () => ({ sha: null, conclusion: 'unknown' }) } = {}) {
  if (event !== 'push' || ref !== 'refs/heads/main') return { revert: false, reason: 'not a push to main, so nothing landed here' };
  if (exhausted) return { revert: false, reason: 'the run reached no verdict, so nothing is known to be broken' };
  const specFailed = items.some(isSpecItem);
  const jobFailed = items.some((i) => !isSpecItem(i));
  const specConfirmed = specFailed && retry === 'failure' && retried > 0;
  const jobConfirmed = jobFailed && rerun === 'failure';
  if (!specConfirmed && !jobConfirmed) {
    const why = [];
    if (specFailed) why.push(unconfirmedSpecs(retry));
    if (jobFailed) why.push(unconfirmedJob(rerun));
    if (why.length === 0) why.push('no failure was named, so none was confirmed by a second run');
    return { revert: false, reason: why.join('; ') };
  }
  const last = typeof previous === 'function' ? previous() : previous;
  if (last?.conclusion === 'failure') return { revert: false, reason: `main was already red at ${String(last.sha).slice(0, 7)}, before this landing, so it is not the culprit - fix main forward` };
  if (last?.conclusion !== 'success' || !last?.sha) return { revert: false, reason: 'no earlier main commit has a verdict of its own, so nothing can be blamed on this evidence' };
  return { revert: true, since: last.sha, reason: `main was green at ${String(last.sha).slice(0, 7)} and the failure survived a second run on the same commit` };
}

/** A failure the E2E retry job re-runs: a spec file, or an E2E shard that died naming none. */
function isSpecItem(item) {
  return /^e2e\//.test(item) || /^job: E2E/.test(item);
}

/** Why a spec failure is not yet evidence. Only called when it was not confirmed. */
function unconfirmedSpecs(retry) {
  if (retry === 'success') return 'the failed specs passed on their second run - a flake, quarantined rather than reverted';
  if (retry !== 'failure') return `the failed specs never got a second run (retry job: ${retry}), so this may be a flake`;
  return 'the retry job re-ran nothing - a shard died before reporting, or the failing spec is one this landing edited - so the specs have no second verdict';
}

/**
 * Why a failed job is not yet evidence. Only called when it was not confirmed. The `rerun` job
 * repeats Build and Factory only, so a failed job of any other kind (the catalog gate, the E2E
 * plan) never gets a second run, and the reason says so rather than implying it passed.
 */
function unconfirmedJob(rerun) {
  if (rerun === 'success') return 'the failed job passed when it was re-run on the same commit - a flaky test, reported rather than reverted (only Build and Factory are re-run; any other failed job had no second run)';
  return `the failed job never got a second run (re-run job: ${rerun}), so this may be a flake`;
}

/**
 * The nearest main commit before `sha` that a completed push run judged: `{ sha, conclusion }`
 * with `success` or `failure`, or `{ sha: null, conclusion: 'unknown' }`. Walked along main's
 * first-parent history, because the previous PUSH is not the previous verdict: a run whose commit
 * main moved past cancels itself, and two landings a minute apart finish in either order, so the
 * newest completed run can belong to a commit AFTER the one being judged. Only pushes count - a
 * dispatched run on main is somebody asking a question, not a landing.
 *
 * A `failure` whose every failed job passed its second run on that commit counts as `success`: the
 * commit is proven, and one flaky test must not shield the next landing's real break (#804). Green
 * rather than "no verdict", because walking past it would revert that innocent landing too. Its jobs
 * are read only when it is the run the walk stops at, so this costs at most one API call.
 */
export function lastVerdictBefore({ repo, sha, gh = ghJsonLines, git = gitLines, limit = 40 } = {}) {
  const none = { sha: null, conclusion: 'unknown' };
  if (!repo || !sha) return none;
  // `success` and `failure` only. A `timed_out` run is exhaustion (scripts/main-health.mjs counts
  // it red for its own question, "may I land onto this?"); for blame it is no verdict, and the
  // walk goes on to the nearest commit that was actually judged.
  const verdicts = new Map();
  for (const run of mainPushRuns({ repo, limit, gh })) {
    if (run.conclusion === 'success' || run.conclusion === 'failure') verdicts.set(run.head_sha, run);
  }
  for (const ancestor of git(['log', '--first-parent', '--format=%H', `--max-count=${limit}`, `${sha}^`])) {
    const run = verdicts.get(ancestor);
    if (!run) continue;
    const flaked = run.conclusion === 'failure' && everyFailurePassedAgain(runJobs(run.id, { repo, gh }));
    return { sha: ancestor, conclusion: flaked ? 'success' : run.conclusion };
  }
  return none;
}

/** One line per commit from git, or nothing when git cannot answer. */
function gitLines(args) {
  return spawnRunner('git')(args, { allowFailure: true }).out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** The HTML comment that carries the failure set from one run to the next, through the issue. */
export function marker(hash) {
  return failureSetMarker(hash);
}

/**
 * A JOB THAT RAN OUT OF TIME IS NAMED, NEVER CALLED GREEN. GitHub records a job killed by its own
 * `timeout-minutes` as `cancelled`. Until 2026-10-17 the alarm filed nothing for such a run, and
 * when the E2E retry re-ran the files of a shard killed at its cap and they passed, the gate passed
 * and the issue was closed "Green again" - issue #1348, after shard 6 of run 38990305985 was
 * cancelled twice at 20 minutes. 32 of the 55 full main runs in the two days to then lost a shard
 * at the cap, and the alarm said nothing about any of them, because nothing had FAILED.
 *
 * Both halves of the 2026-09-04 lesson still hold. Issue #52 reported "something this gate could
 * not name" for four shards killed at the cap: an invented fault. So the set names the job that hit
 * its limit, as such, and claims no test failed; and a run that only ran out of time reverts
 * nothing (`shouldRevert`). The shard index is left out of the identity (`jobIdentity`), so the
 * next commit's timeout on a different shard is a repeat, not news.
 *
 * @returns {{ items: string[], hash: string }} the set the issue reports and deduplicates on
 */
export function alarmSet({ items = [], hash = 'unknown', cancelled = [] } = {}) {
  if (cancelled.length === 0) return { items, hash };
  const all = [...new Set([...items, ...cancelled.map((name) => `time limit: ${jobIdentity(name)}`)])].sort();
  return { items: all, hash: setHash(all) };
}

/**
 * What this run should do about the rolling issue.
 *
 * `bodies` is the issue body followed by its comments, oldest first - the issue as a reader sees
 * it. Pure, because this is the decision that either keeps the owner informed or quietly stops
 * telling him things, and it must be checkable without a repository or a network.
 */
export function planRedMainComment({ existing = null, bodies = [], sha = '', hash = 'unknown', news = false } = {}) {
  if (!existing) return { action: 'create', reason: 'no open red-main issue yet' };

  // A revert that left the merge queue is news whatever the failure set (issue #1202): the alarm
  // read "handled" while it was not, so a change in who is handling it is always said.
  if (news) return { action: 'comment', reason: 'an open revert left the merge queue, or was handed to a person' };

  // THE EXISTING REFUSAL, kept exactly as it was: a re-run of a commit already reported adds
  // nothing at all, whatever it failed on. This is checked first because it is the stronger
  // statement - the same commit failing again is the same event, not a repeat report of one.
  if (sha && bodies.some((b) => String(b ?? '').includes(sha))) {
    return { action: 'withhold', reason: `commit ${sha} is already reported on issue #${existing}` };
  }

  // Unclassifiable never dedups. An `unknown` hash means the annotations could not be read, not
  // that nothing failed, and treating "I could not tell" as "same as last time" is precisely the
  // eyes-closed failure this whole mechanism is written against.
  if (hash === 'unknown') {
    return { action: 'comment', reason: 'this run\'s failure set could not be identified - reporting it rather than guessing' };
  }

  // The LATEST word only, matching configured-suite.yml. A set that came back after something else
  // was reported in between is news again, and should be.
  const last = String(bodies[bodies.length - 1] ?? '');
  if (last.includes(marker(hash))) {
    return {
      action: 'withhold',
      reason: `the same failure set (${hash}) is already the latest word on issue #${existing} - the run is still red, only the comment is withheld`,
    };
  }
  return { action: 'comment', reason: `a failure set not yet reported (${hash})` };
}

/** The issue body / comment text. The failing specs are IN it, so the alarm names the fault. */
export function issueBody({ sha, runUrl, items, hash, reason = null, cancelled = [], retry = 'skipped', retried = 0, rerun = 'skipped', revert = null, revertNotes = [] }) {
  const outOfTime = items.length === 0 && cancelled.length > 0;
  const lines = [`Commit ${sha} ${outOfTime ? 'did not finish CI inside its time limits' : 'failed CI'}: ${runUrl}`];
  if (!outOfTime) lines.push('', `Failing: ${describeFailureSet(items, { max: 12, reason })}`);
  if (cancelled.length > 0) {
    lines.push('', `Out of time: ${cancelled.join(', ')} hit the job time limit and ${cancelled.length === 1 ? 'was' : 'were'} cancelled.`);
    if (outOfTime && retry === 'success') {
      lines.push('', 'The retry job ran what never reported on this same commit and it passed, so no test is known to be broken and the gate passed on that answer. This is still not green: the full run no longer fits its time limit. Make the shards fit (`MAX_SHARDS` in scripts/e2e-affected.mjs, a re-recorded scripts/e2e-durations.json); a longer limit is not the fix.');
    } else if (outOfTime) {
      lines.push('', 'No job reported a fault, so nothing is named as broken and nothing is reverted; what ran out of time has no verdict.');
    }
  }
  // One sentence per kind of failure that is present, each saying what its second run found.
  // Neither sentence may claim a second run the other kind had.
  if (items.some(isSpecItem)) {
    if (retry === 'failure' && retried > 0) lines.push('', `The ${retried} failed spec file(s) were re-run once on this same commit and failed again, so this is not a flake.`);
    else if (retry === 'failure') lines.push('', 'The retry job could not re-run the failed specs (a shard died before reporting, or the failing spec is one this landing edited) - open its log.');
    else if (retry === 'success') lines.push('', 'The failed specs passed when re-run on this same commit - a flake, written into e2e/quarantine.json.');
    else if (retry === 'cancelled') lines.push('', 'The retry job ran out of time, so the failed specs have no second verdict.');
    else lines.push('', 'No second run of the failed specs: this was not a main push.');
  }
  if ((items.length === 0 && !outOfTime) || items.some((i) => !isSpecItem(i))) {
    if (rerun === 'failure') lines.push('', 'The failed job was re-run once on this same commit and failed again, so this is not a flake.');
    else if (rerun === 'success') lines.push('', 'The failed job passed when re-run on this same commit: a flaky test, not this landing. Nothing is reverted for it; the test needs fixing.');
    else if (rerun === 'cancelled') lines.push('', 'The re-run of the failed job ran out of time, so it has no second verdict.');
    else lines.push('', 'No second run of the failed job: this was not a main push, or the re-run job did not start.');
  }
  if (revert?.status === 'queued') {
    lines.push('', `Reverting the batch: ${revert.url} - queued through the merge queue; main is green again when it lands, and this issue closes on that run.`);
  } else if (revert && !outOfTime) {
    lines.push('', `Not reverted automatically: ${revert.reason}.`);
  }
  for (const note of revertNotes) lines.push('', note);
  lines.push(
    '',
    outOfTime
      ? 'This closes on the next main run that finishes every job in time. A repeat of this exact set'
      : 'Main stays red until this is fixed or the revert lands. A repeat of this exact failure set',
    'will NOT comment again - a new or changed one always will.',
    '',
    marker(hash),
  );
  return lines.join('\n');
}

function gh(args) {
  const res = spawnSync('gh', args, { encoding: 'utf8', windowsHide: true });
  return { ok: res.status === 0, out: String(res.stdout ?? '').trim(), err: String(res.stderr ?? '').trim() };
}

function findIssue(state = 'open') {
  const res = gh(['issue', 'list', '--state', state, '--search', `"${TITLE}" in:title`, '--json', 'number', '--jq', '.[0].number']);
  return res.ok && res.out ? res.out : null;
}

function readBodies(number) {
  const res = gh(['issue', 'view', String(number), '--json', 'body,comments', '--jq', '[.body] + [.comments[].body] | .[]']);
  return res.ok ? res.out.split('\n') : [];
}

/** Does `sha` have `redSha` in its history? The compare API, because the runner's clone is shallow. */
function containsCommit(sha) {
  return (redSha) => {
    const res = gh(['api', `repos/{owner}/{repo}/compare/${redSha}...${sha}`, '--jq', '.status']);
    return res.ok && (res.out === 'ahead' || res.out === 'identical');
  };
}

/** The revert writes use the bot's App token when the workflow has one, so a re-queue starts CI. */
const botGh = () => spawnRunner('gh', { token: process.env.NOACG_BOT_GH_TOKEN ?? '' });

/** A pull request's timeline events (one page: a revert's timeline is short). */
function timelineOf(number) {
  const res = gh(['api', `repos/{owner}/{repo}/issues/${number}/timeline?per_page=100`]);
  try {
    return res.ok ? JSON.parse(res.out) : [];
  } catch {
    return [];
  }
}

/**
 * Read, decide and act on the open reverts: the alarm's lines for what was done, and whether any
 * is news. Never throws - the alarm itself must still be written when this part fails.
 */
function handleOpenReverts({ green, sha, hash = 'unknown', runUrl, justCreated = null }) {
  try {
    const { reverts, error } = readOpenReverts({ gh: botGh(), contains: containsCommit(sha), timeline: timelineOf });
    if (error) throw new Error(`could not list them: ${error}`);
    const done = actOnReverts(planOpenReverts({ reverts, green, hash, justCreated }), { sha, runUrl, gh: botGh() });
    for (const r of done) console.log(`Revert #${r.number}: ${r.action} - ${r.reason}`);
    return { notes: done.map((r) => revertNote(r, { sha })).filter(Boolean), news: done.some((r) => r.news), closed: done.some((r) => r.action === 'close') };
  } catch (error) {
    console.log(`::warning title=Open reverts::${error.message}`);
    return { notes: [`The open revert pull requests could not be checked (${String(error.message).split('\n')[0]}).`], news: true, closed: false };
  }
}

/** Green on main: close the alarm, and every revert this green verdict makes unnecessary. */
function onGreen({ sha, runUrl }) {
  const { notes, closed } = handleOpenReverts({ green: true, sha, runUrl });
  const open = findIssue();
  const text = [`Green again at ${sha}: ${runUrl}`, ...notes].join('\n\n');
  if (open) gh(['issue', 'close', open, '--comment', text]);
  else if (closed) {
    // The alarm closed on an earlier green while a revert stayed open (#2980): say so on it.
    const last = findIssue('closed');
    if (last) gh(['issue', 'comment', last, '--body', notes.join('\n\n')]);
  }
}

/**
 * A merge-queue run failed, so the queue may just have removed a revert - in a batch, not
 * necessarily the group's head. While the alarm is open (main is red), decide every open revert
 * against main as it is now; the queue's own removal is on each one's timeline. With no alarm
 * open, or no way to tell, nothing is touched: the next green main closes what it makes unneeded.
 */
function onMergeGroupFailure({ runUrl }) {
  const open = findIssue();
  if (!open) return console.log('No open red-main alarm, so no revert is answering a red main; nothing to check.');
  const main = gh(['api', 'repos/{owner}/{repo}/commits/main', '--jq', '.sha']);
  if (!main.ok || !main.out) return console.log(`::warning title=Open reverts::main's commit could not be read (${main.err}); nothing checked.`);
  const bodies = readBodies(open);
  const hash = [...bodies].reverse().map((b) => b.match(/<!-- red-main-failure-set: (\S+) -->/)?.[1]).find(Boolean) ?? 'unknown';
  const { notes, news } = handleOpenReverts({ green: false, sha: main.out, hash, runUrl });
  if (news && notes.length > 0) gh(['issue', 'comment', open, '--body', `Still red. ${notes.join('\n\n')}`]);
}

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv.includes('--green')) {
  onGreen({ sha: process.env.SHA ?? '', runUrl: process.env.RUN_URL ?? '' });
} else if (isMain && process.argv.includes('--merge-group')) {
  onMergeGroupFailure({ runUrl: process.env.RUN_URL ?? '' });
} else if (isMain && runSuperseded(process.env.RUN_ID)) {
  // No verdict on this commit, so nothing is filed, commented, closed or reverted (#3860).
  console.log('::notice title=Red-main alarm::a newer landing replaced this run and it cancelled itself; the newer commit\'s run gives the verdict.');
} else if (isMain) {
  const sha = process.env.SHA ?? '';
  const runUrl = process.env.RUN_URL ?? '';
  const repo = process.env.GH_REPO;
  const retry = process.env.RETRY_RESULT ?? 'skipped';
  const { items, hash, reason, exhausted, cancelled } = fetchFailureSet(process.env.RUN_ID, { repo });
  // What the issue reports and deduplicates on: the failures plus any job that hit its time limit.
  // The revert below reads the failures alone - running out of time names no culprit.
  const alarm = alarmSet({ items, hash, cancelled });
  const existing = findIssue();

  // THE REVERT, decided before the issue is written so the issue can name it. The last verdict
  // is looked up lazily, only once the cheaper rules have not already said no.
  const event = process.env.EVENT ?? '';
  const ref = process.env.REF ?? '';
  let retried;
  try {
    retried = JSON.parse(process.env.RETRY_SPECS || '[]').length;
  } catch {
    retried = 0;
  }
  const rerun = process.env.RERUN_RESULT || 'skipped';
  const verdict = shouldRevert({ event, ref, exhausted, retry, retried, rerun, items, previous: () => lastVerdictBefore({ repo, sha }) });
  let revert;
  if (verdict.revert) {
    console.log(`Reverting: ${verdict.reason}`);
    // The revert queues with the bot's App token when the workflow has one (NOACG_BOT_GH_TOKEN),
    // so its pull request starts its own CI; the issue comments stay on the workflow token.
    const gh = spawnRunner('gh', { token: process.env.NOACG_BOT_GH_TOKEN ?? '' });
    revert = revertLanding({ since: verdict.since, sha, runUrl, failing: describeFailureSet(items, { max: 4 }), hash: alarm.hash, gh });
    console.log(revert.status === 'queued' ? `Revert queued: ${revert.url}` : `::warning title=Revert::${revert.status}: ${revert.reason}`);
  } else {
    revert = { status: 'skipped', reason: verdict.reason };
    console.log(`::notice title=Revert::not reverting - ${verdict.reason}`);
  }
  // THE OPEN REVERTS (issue #1202): one that left the queue is re-queued or handed to a person,
  // and the alarm says which. Not on a run with no verdict: nothing is known to be broken then.
  const reverts = exhausted || items.length === 0
    ? { notes: [], news: false }
    : handleOpenReverts({ green: false, sha, hash: alarm.hash, runUrl, justCreated: revert.status === 'queued' && !revert.existing ? revert.number : null });
  const body = issueBody({ sha, runUrl, items, hash: alarm.hash, reason, cancelled, retry, retried, rerun, revert, revertNotes: reverts.notes });
  // `readBodies` on a live issue returns the body plus every comment; joined with newlines by the
  // jq filter above, so a comment is one element per line - which is enough for both the substring
  // checks the decision makes, and cheaper than paging structured comment objects.
  const decision = planRedMainComment({ existing, bodies: existing ? readBodies(existing) : [], sha, hash: alarm.hash, news: reverts.news });

  if (decision.action === 'create') {
    console.log(`Filing the red-main issue: ${decision.reason}`);
    gh(['issue', 'create', '--title', TITLE, '--body', body]);
  } else if (decision.action === 'comment') {
    console.log(`Commenting on issue #${existing}: ${decision.reason}`);
    gh(['issue', 'comment', String(existing), '--body', `${items.length === 0 && cancelled.length > 0 ? 'Still not green.' : 'Still red.'} ${body}`]);
  } else {
    // A notice rather than silence: whoever opens the run must be able to see that the alarm
    // CHOSE not to comment, and why. An alarm that suppresses invisibly is indistinguishable
    // from one that is broken.
    console.log(`::notice title=Red-main comment withheld::${decision.reason}`);
  }
}
