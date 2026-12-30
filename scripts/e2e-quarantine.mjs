#!/usr/bin/env node
// THE QUARANTINE: specs that failed and then passed on the same commit, kept out of the blocking
// plan and watched until they have earned their way back.
//
//   node scripts/e2e-quarantine.mjs list
//   node scripts/e2e-quarantine.mjs enter <spec...> --run <url> [--queue]
//   node scripts/e2e-quarantine.mjs enter --from-json '["e2e/x.spec.ts"]' --run <url> --queue
//   node scripts/e2e-quarantine.mjs release <spec> [--queue]
//   node scripts/e2e-quarantine.mjs release-due [--queue]     # reads main's status history
//   node scripts/e2e-quarantine.mjs matrix [--all]            # quarantine.yml's job list, as JSON
//   node scripts/e2e-quarantine.mjs filter <spec>             # the Playwright filter for one spec
//   node scripts/e2e-quarantine.mjs status <spec> <outcome> --run <url>   # post one verdict
//   node scripts/e2e-quarantine.mjs close-obsolete           # close bot PRs main or a newer one holds
//
// WHY A FILE AND NOT A TABLE IN A DOC. docs/CI_STABILITY.md kept a flake table by hand, with the
// rule that a row needs a re-run-green receipt on the same sha. Nothing read the table, so a spec
// in it still turned main red and still stopped the queue, and the receipt was a person's
// screenshot. This file is the same rule made mechanical (docs/WORKFLOW_ARCHITECTURE.md §6,
// phase 1c): ci.yml re-runs the failed specs of a red main run once on the same commit, and a
// fail-then-pass IS the receipt - the gate writes the entry here through the merge queue, so the
// history shows who quarantined what, from which run, and the change went through the same door
// as every other. `scripts/e2e-affected.mjs` reads it: a quarantined spec leaves the blocking
// shards, and `quarantine.yml` runs it on every push to main in its own job, which posts the
// verdict as the commit status `noacg/quarantine/<spec>` on that commit (the `status` command
// here, so the string is written and read by one file) - a status is read the same way whatever
// GitHub does with a job's conclusion, and one status call per commit answers for every
// quarantined spec at once. `release-due` reads those statuses newest first and queues the
// release after RELEASE_AFTER consecutive passes. A spec stays out of quarantine only by passing,
// never by somebody forgetting it was there.
//
// THE CONFIGURED SUITE KEEPS ITS OWN. A spec under `e2e/configured/` needs the local Supabase stack
// that only configured-suite.yml brings up, so quarantine.yml cannot run it. That workflow enters
// its own flakes here (scripts/configured-verdict.mjs `quarantineSplit`), keeps running its
// quarantined specs on every push to main without reddening on them, and posts the same
// `noacg/quarantine/<spec>` status. `matrix` leaves those specs out of quarantine.yml's jobs, and
// `release-due` counts them like any other.
//
// A COVERAGE PROOF IS NEVER QUARANTINED (issue #3605). A spec that a covered row of
// docs/template-library/coverage.json names as its proof cannot leave the blocking gate:
// scripts/template-coverage.mjs fails while it is quarantined, so its entry would be a bot pull
// request that can never land and has no repair owner (#3537). `enter` routes such a spec to one
// open issue per spec instead, `Flaky coverage proof: <spec>`, assigned to the owner, and enters
// only the rest. The race is then fixed in the spec, never by loosening the coverage check.
//
// Identity is the repo-relative path (`e2e/anim-engine.spec.ts`), the same string the failure set
// and the annotations use; scripts/e2e-spec-names.mjs converts to the planner's bare name.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ghJsonLines, mainPushRuns } from './ci-failure-set.mjs';
import { planIdentity, specFilterArg, specPath } from './e2e-spec-names.mjs';
import { alarmOwner, findAlarmIssue, ghText, issueNumber, routeOrWarn } from './alarm-owner.mjs';
import { MATRIX_FILE, loadMatrix, proofSpecs } from './template-coverage.mjs';
import { BOT_IDENTITY, alreadyQueued, configureBotIdentity, queuePullRequest, spawnRunner } from './queue-pr.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STORE_PATH = path.join(ROOT, 'e2e', 'quarantine.json');
export const STORE_VERSION = 1;

/** Consecutive passes on main after which a spec leaves quarantine. */
export const RELEASE_AFTER = 20;

/** How many main commits to read when counting passes: enough to hold RELEASE_AFTER plus skipped ones. */
const HISTORY_RUNS = 40;

/**
 * Days after which a quarantined spec that has not earned its release is STALE and is reported as
 * work owed, not forgotten. Twenty passes take two or three days of ordinary landing traffic, so
 * two weeks means the spec keeps failing, or nothing runs it: `configured/dashboard-hosted-walk`
 * entered five times in 2026-10 and nothing said so. Nothing is released or deleted by age.
 */
export const STALE_AFTER_DAYS = 14;

/** The title of the rolling issue `stale --issue` keeps; one issue, closed when the list empties. */
export const STALE_ISSUE_TITLE = 'Quarantined specs older than 14 days';

/**
 * Quarantined specs whose `since` is STALE_AFTER_DAYS or more before `today` (ISO dates), oldest first.
 * @param {{ specs: Record<string, { since: string, count: number, run?: string }> }} store
 * @param {string} today YYYY-MM-DD
 */
export function staleEntries(store, today = new Date().toISOString().slice(0, 10)) {
  const now = Date.parse(`${today}T00:00:00Z`);
  return Object.entries(store.specs ?? {})
    .map(([spec, e]) => ({ spec, since: e.since, count: e.count ?? 1, run: e.run ?? '', days: Math.floor((now - Date.parse(`${e.since}T00:00:00Z`)) / 86_400_000) }))
    .filter((e) => Number.isFinite(e.days) && e.days >= STALE_AFTER_DAYS)
    .sort((a, b) => b.days - a.days || a.spec.localeCompare(b.spec));
}

/** The issue body for a stale list: what is owed and how it ends. The last line is the set's identity. */
export function staleIssueBody(stale, today) {
  return [
    `These specs have sat in \`e2e/quarantine.json\` for ${STALE_AFTER_DAYS} days or more without earning their ${RELEASE_AFTER} consecutive passes (read ${today}).`,
    "A quarantined spec is a flake the suite has stopped reading, so this is coverage owed: reproduce the flake, fix the cause, and let the passes release it; or, under the owner's ruling for a retired surface, retire it with a maintenance entry (docs/work-specs/e2e-suite-budget/spec.md). Nothing is released by age.",
    '',
    '| Spec | Since | Days | Entries | Last run |',
    '|---|---|---|---|---|',
    ...stale.map((e) => `| \`${e.spec}\` | ${e.since} | ${e.days} | ${e.count} | ${e.run || '-'} |`),
    '',
    `<!-- quarantine-stale-set: ${stale.map((e) => e.spec).sort().join(' ')} -->`,
  ].join('\n');
}

/**
 * QUARANTINE INCIDENTS (cicd-improvement ci07, evidence/phase-ci07.md Rules Q1 to Q5). A quarantined
 * spec is protection the blocking gate stopped reading: the run on main that replaces it blocks
 * nothing, so it is never counted as retained protection. Every entry is an incident - `critical`
 * when the spec is a critical journey (its `// critical:` header line), `affected` otherwise,
 * because the planner selects it for the changes its header or a central rule maps - with an owner,
 * a repair due date and the coverage gap it leaves. Nothing here adds a retry or releases a spec:
 * a spec still leaves only by its RELEASE_AFTER passes.
 */
export const INCIDENT_REPAIR_DAYS = { critical: 7, affected: STALE_AFTER_DAYS };

/** The title of the one rolling issue `incidents --issue` keeps. */
export const INCIDENT_ISSUE_TITLE = 'Quarantine incidents: protection out of the blocking gate';

const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Every quarantined spec as an incident (Rules Q1, Q2). Pure.
 * @param {{ specs: Record<string, { since: string, count?: number, run?: string }> }} store
 * @param {{ headers: Map<string, object>, configured?: Map<string, object>, today: string, owner: string }} context
 *   offline and configured spec headers (scripts/e2e-lists.mjs), keyed by bare name
 * @returns {{ spec: string, severity: 'critical' | 'affected', since: string, due: string, overdue: boolean,
 *   owner: string, gap: string, count: number, run: string }[]} critical first, then oldest first
 */
export function quarantineIncidents(store, { headers, configured = new Map(), today, owner }) {
  return quarantinedSpecs(store).map((spec) => {
    const e = store.specs[spec];
    const name = spec.split('/').pop();
    const h = (isConfiguredSpec(spec) ? configured : headers).get(name);
    const critical = h?.critical?.length > 0;
    const severity = critical ? 'critical' : 'affected';
    const due = addDays(e.since, INCIDENT_REPAIR_DAYS[severity]);
    const gap = critical
      ? `critical journey for ${h.critical.join(', ')} is not blocking`
      : h?.covers?.length
        ? `changes to ${h.covers.map((c) => c.globs.join(' ')).join(', ')} merge without it blocking`
        : h?.none
          ? `full-run check out of the blocking gate (covers: none - ${h.none})`
          : 'no header found for it: its selection is unknown';
    return { spec, severity, since: e.since, due, overdue: today > due, owner, gap, count: e.count ?? 1, run: e.run ?? '' };
  }).sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1) || a.since.localeCompare(b.since) || a.spec.localeCompare(b.spec));
}

/** The rolling issue's body. The last line is the incident set's identity. */
export function incidentIssueBody(incidents, today) {
  return [
    `Each spec below is quarantined (\`e2e/quarantine.json\`), so the blocking gate does not read it: the run on main that replaces it blocks nothing (read ${today}). Each is an incident with an owner and a repair due date, and every open incident stops affected narrowing and expansion until it is back in the blocking gate. Repair the cause and let its ${RELEASE_AFTER} passes release it. No retry and no nonblocking run counts as the repair.`,
    '',
    '| Spec | Severity | Since | Repair due | Owner | Coverage gap | Entries | Run |',
    '|---|---|---|---|---|---|---|---|',
    ...incidents.map((i) => `| \`${i.spec}\` | ${i.severity} | ${i.since} | ${i.due}${i.overdue ? ' **overdue**' : ''} | ${i.owner} | ${i.gap} | ${i.count} | ${i.run || '-'} |`),
    '',
    // The identity holds everything a reader acts on (severity, due date, overdue, owner, gap), so
    // a change to any of them refreshes the issue; only the read date is left out.
    `<!-- quarantine-incident-set: ${createHash('sha1').update(JSON.stringify(incidents.map((i) => [i.spec, i.severity, i.due, i.overdue, i.owner, i.gap]).sort())).digest('hex').slice(0, 16)} -->`,
  ].join('\n');
}

/**
 * What to do with the rolling issue (Rule Q3). Pure. `existing` is the open issue (or null) as read;
 * the caller never gets here when the store or the issue list could not be read, so an unread
 * state never closes it.
 * @returns {{ kind: 'none' | 'close' | 'edit' | 'create', body?: string }}
 */
export function incidentIssueAction(incidents, existing, today) {
  if (incidents.length === 0) return existing ? { kind: 'close' } : { kind: 'none' };
  const body = incidentIssueBody(incidents, today);
  if (existing && String(existing.body ?? '').includes(body.split('\n').at(-1))) return { kind: 'none' };
  return { kind: existing ? 'edit' : 'create', body };
}

/**
 * The coverage gaps one plan carries (Rule Q4): every spec it selected and left out as quarantined,
 * offline and configured, as workflow warnings and summary lines. Pure.
 * @param {{ quarantined?: string[], configured?: { quarantined?: string[] } | null }} plan
 * @param {ReturnType<typeof quarantineIncidents>} incidents
 */
export function coverageGaps(plan, incidents) {
  const bySpec = new Map(incidents.map((i) => [i.spec, i]));
  const specs = [...new Set([...(plan.quarantined ?? []), ...(plan.configured?.quarantined ?? [])])].sort();
  return specs.map((spec) => {
    const i = bySpec.get(spec);
    const what = i ? `${i.severity} incident, repair due ${i.due}${i.overdue ? ' (overdue)' : ''}` : 'incident not found in the store';
    return {
      spec,
      warning: `::warning title=Coverage gap::${spec} is quarantined (${what}): this change selects it and this run does not block on it.`,
      summary: `- Coverage gap: \`${spec}\` (${what}) is selected and not blocking here.`,
    };
  });
}

/** The coverage proofs in this checkout; a missing matrix proves nothing. */
export function readCoverageProofs() {
  return proofSpecs(existsSync(path.join(ROOT, MATRIX_FILE)) ? loadMatrix(ROOT) : null);
}

/**
 * The proofs of the checkout AND of origin/main, the tree an entry is written on: a row that
 * landed since this commit makes its proof unquarantinable too. Unread origin/main: the checkout's.
 */
export function proofsForEntry(git = spawnRunner('git')) {
  const local = existsSync(path.join(ROOT, MATRIX_FILE)) ? loadMatrix(ROOT).rows : [];
  git(['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { allowFailure: true });
  const main = git(['show', `refs/remotes/origin/main:${MATRIX_FILE}`], { allowFailure: true });
  return proofSpecs({ rows: [...local, ...(main.status === 0 ? JSON.parse(main.out).rows ?? [] : [])] });
}

/** Which flaky specs go into the store and which are coverage proofs that never can. Pure. */
export function splitProofs(targets, proofs) {
  return { quarantine: targets.filter((s) => !proofs.has(s)), proofs: targets.filter((s) => proofs.has(s)) };
}

export const proofFlakeTitle = (spec) => `Flaky coverage proof: ${spec}`;

/** How many proved rows the issue lists before it summarises the rest. */
const PROOF_ROWS_SHOWN = 12;

/** The flake issue's body for one coverage proof. Pure. */
export function proofFlakeBody({ spec, rows, runUrl }) {
  const shown = rows.slice(0, PROOF_ROWS_SHOWN).map((r) => `\`${r}\``).join(', ');
  const more = rows.length > PROOF_ROWS_SHOWN ? ` and ${rows.length - PROOF_ROWS_SHOWN} more` : '';
  return [
    `\`${spec}\` failed and then passed on the same commit (${runUrl || 'run url unknown'}): a flake.`,
    '',
    `It is the coverage proof for ${rows.length} row(s) of \`${MATRIX_FILE}\` (${shown}${more}), so it is not quarantined: \`scripts/template-coverage.test.mjs\` fails while a proof is in \`e2e/quarantine.json\`, and the entry could never land. It stays in the blocking gate.`,
    '',
    'To repair: read the failing log, find the race and make the spec wait for the state it reads (e2e/AGENTS.md: fault-inject a race you cannot reproduce). Never loosen the coverage check, skip the test or quarantine the spec. Each later fail-then-pass of this spec comments here.',
  ].join('\n');
}

/**
 * Open or update the one flake issue for a coverage proof, and assign it to the owner, so the
 * flake has a repair owner and no pull request is opened. `gh` returns stdout text and throws on
 * failure; REST only, so it works where gh refuses GraphQL.
 * @returns {{ kind: 'create' | 'comment' | 'none', number: number }}
 */
export function reportProofFlake({ spec, rows, runUrl, repo, login, gh = ghText }) {
  const title = proofFlakeTitle(spec);
  const existing = findAlarmIssue(title, { repo, gh });
  if (!existing) {
    const number = issueNumber(gh(['api', '-X', 'POST', `repos/${repo}/issues`, '-f', `title=${title}`, '-f', `body=${proofFlakeBody({ spec, rows, runUrl })}`, '-f', 'labels[]=bug', '-f', 'labels[]=P2', '-f', 'labels[]=area: e2e']));
    routeOrWarn(number, { login, repo, gh });
    return { kind: 'create', number };
  }
  const { number } = existing;
  // A re-run of the same workflow run reports it once.
  const names = (text) => String(text ?? '').includes(runUrl);
  const said = runUrl && (names(existing.body) || JSON.parse(gh(['api', '-X', 'GET', `repos/${repo}/issues/${number}/comments?per_page=100`]) || '[]').some((c) => names(c.body)));
  if (!said) gh(['api', '-X', 'POST', `repos/${repo}/issues/${number}/comments`, '-f', `body=Failed and then passed again: ${runUrl || 'run url unknown'}. Still a coverage proof, so still not quarantined.`]);
  routeOrWarn(number, { login, repo, gh });
  return { kind: said ? 'none' : 'comment', number };
}

/** The commit status one quarantined spec's run posts (quarantine.yml, through `status` below). */
export function statusContext(spec) {
  return `noacg/quarantine/${specPath(spec)}`;
}

const COMMENT =
  'Specs that failed and then passed on the same commit (scripts/e2e-quarantine.mjs). ' +
  'They run on every push to main (quarantine.yml; configured-suite.yml for e2e/configured/) and leave after RELEASE_AFTER consecutive passes. ' +
  'Entries are written by ci.yml and configured-suite.yml through the merge queue; edit by hand only to release early.';

export function emptyStore() {
  return { $comment: COMMENT, version: STORE_VERSION, specs: {}, released: {} };
}

/**
 * Read the store; a missing file is an empty store, a newer version is refused rather than misread.
 * `strict` refuses a missing or unreadable file too: the incident report must never read "no
 * incident" off a store it did not read.
 */
export function readStore(file = STORE_PATH, { strict = false } = {}) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (strict) throw new Error(`e2e/quarantine.json could not be read (${e.code ?? e.message})`, { cause: e });
    return emptyStore();
  }
  const parsed = JSON.parse(text);
  if (parsed.version !== STORE_VERSION) {
    throw new Error(`e2e/quarantine.json is version ${parsed.version}; this build reads version ${STORE_VERSION}`);
  }
  return { ...emptyStore(), ...parsed, specs: parsed.specs ?? {}, released: parsed.released ?? {} };
}

/** Serialize with sorted keys, so two entries made on two branches diff as two lines, not a rewrite. */
export function serializeStore(store) {
  const sortKeys = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
  const out = { ...emptyStore(), specs: sortKeys(store.specs ?? {}), released: sortKeys(store.released ?? {}) };
  return `${JSON.stringify(out, null, 2)}\n`;
}

function writeStore(store, file = STORE_PATH) {
  writeFileSync(file, serializeStore(store));
}

/** The quarantined specs, as repo-relative paths, sorted. */
export function quarantinedSpecs(store) {
  return Object.keys(store.specs ?? {}).sort();
}

/** True for a spec configured-suite.yml runs and quarantines, rather than quarantine.yml. */
function isConfiguredSpec(spec) {
  return specPath(spec).startsWith('e2e/configured/');
}

/** The specs quarantine.yml runs (every one with `all`, which is what decides whether its release job runs). */
export function matrixOf(store, { all = false } = {}) {
  const specs = quarantinedSpecs(store);
  return all ? specs : specs.filter((s) => !isConfiguredSpec(s));
}

/**
 * Put specs into quarantine. A spec already there is left as it is (its entry is the record of
 * the run that first caught it); a spec that has been here before comes back with its count up
 * by one, so a repeat offender is visible as one.
 *
 * @returns {{ store: object, entered: string[] }}
 */
export function enter(store, specs, { date = today(), run = '' } = {}) {
  const next = { ...store, specs: { ...store.specs }, released: { ...store.released } };
  const entered = [];
  for (const raw of specs) {
    const spec = specPath(raw);
    if (next.specs[spec]) continue;
    const before = next.released[spec];
    next.specs[spec] = { since: date, count: (before?.count ?? 0) + 1, run };
    delete next.released[spec];
    entered.push(spec);
  }
  return { store: next, entered };
}

/** Take a spec out of quarantine, remembering how many times it has been in and when it last left. */
export function release(store, spec, { date = today() } = {}) {
  const key = specPath(spec);
  const entry = store.specs?.[key];
  if (!entry) return { store, released: false };
  const next = { ...store, specs: { ...store.specs }, released: { ...store.released } };
  delete next.specs[key];
  next.released[key] = { count: entry.count, last: date };
  return { store: next, released: true };
}

/**
 * Consecutive passes, newest first. A commit where the spec did not run (null) is neither a pass
 * nor a failure and is skipped; the first failure ends the streak.
 * @param {Array<'success'|'failure'|null>} results
 */
export function consecutivePasses(results) {
  let n = 0;
  for (const r of results) {
    if (r === null || r === undefined) continue;
    if (r === 'success') n += 1;
    else break;
  }
  return n;
}

/** Which quarantined specs have earned their release, given each spec's history newest first. */
export function dueForRelease(store, historyOf, threshold = RELEASE_AFTER) {
  return quarantinedSpecs(store).filter((spec) => consecutivePasses(historyOf(spec)) >= threshold);
}

/**
 * The verdicts of every quarantined spec over main's recent commits, newest first, as a map
 * spec -> results. One combined-status call per commit answers for all specs (the endpoint holds
 * the latest state per context, so a reposted status cannot shadow the verdict): quarantine.yml
 * posts `noacg/quarantine/<spec>` as `success` or `failure`, and a commit with no status for a
 * spec (it was not yet quarantined, or the run never got there) is null for it.
 * Only commits whose stored entry matches the current cycle qualify. In particular, a same-day
 * re-entry cannot reuse successes from before its triggering failure. An unreadable boundary
 * stops the walk rather than turning older statuses into release evidence.
 */
export function passHistories({ repo, specs, store, gh = ghJsonLines, limit = HISTORY_RUNS, need = RELEASE_AFTER }) {
  const histories = new Map(specs.map((spec) => [spec, []]));
  const answered = new Map(specs.map((spec) => [spec, 0]));
  const active = new Set(specs.filter((spec) => {
    const entry = store?.specs?.[spec];
    return entry?.run?.startsWith(`https://github.com/${repo}/actions/runs/`)
      && /^\d+$/.test(entry.run.split('/').at(-1)) && Number.isInteger(entry.count) && entry.count > 0;
  }));
  // configured-suite.yml posts the configured specs' statuses and records their unposted failures
  // in its own run on the same commit, so its main push runs are looked up by commit, not walked.
  const suiteRuns = [...active].some(isConfiguredSpec)
    ? new Map(mainPushRuns({ repo, workflow: 'configured-suite.yml', limit, gh }).map((r) => [r.head_sha, r]))
    : new Map();
  for (const run of mainPushRuns({ repo, workflow: 'quarantine.yml', limit, gh })) {
    if (![...active].some((spec) => answered.get(spec) < need)) break;
    const [file] = gh([`repos/${repo}/contents/e2e/quarantine.json?ref=${encodeURIComponent(run.head_sha)}`, '--jq', '{encoding, content}']);
    let recorded;
    try {
      if (file?.encoding !== 'base64' || typeof file.content !== 'string') break;
      recorded = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
      if (recorded.version !== STORE_VERSION || !recorded.specs) break;
    } catch { break; }
    for (const spec of active) {
      const entry = store.specs[spec], previous = recorded.specs[spec];
      if (previous?.run !== entry.run || previous?.count !== entry.count || previous?.since !== entry.since) active.delete(spec);
    }
    if (active.size === 0) break;
    const statuses = gh([`repos/${repo}/commits/${run.head_sha}/status?per_page=100`, '--jq', '.statuses[] | {context, state}']);
    // A failure whose status could not be posted fails one named step of its spec's
    // `Quarantine (<spec>)` job (postVerdict), so a spec with no status is read off that step: in
    // quarantine.yml's run when it is red, and for a configured spec in configured-suite.yml's run
    // on the commit, which stays green (its record job is `continue-on-error`). Only that step
    // counts: a lost runner, a cancelled job or a run from before the step existed stays no
    // verdict, as before. Unreadable jobs stop the walk.
    const unanswered = (configured) => [...active].some((spec) => isConfiguredSpec(spec) === configured && !statuses.some((s) => s?.context === statusContext(spec)));
    const jobsOf = (id) => (id ? gh([`repos/${repo}/actions/runs/${id}/jobs?per_page=100`, '--jq', '.jobs[] | {name, steps: [.steps[]? | {name, conclusion}]}']) : []);
    let jobs = null, suiteJobs = null;
    if (run.conclusion === 'failure' && unanswered(false)) {
      jobs = jobsOf(run.id);
      if (!jobs.length) break;
    }
    const suite = suiteRuns.get(run.head_sha);
    if (suite && unanswered(true)) {
      suiteJobs = jobsOf(suite.id);
      if (!suiteJobs.length) break;
    }
    for (const spec of active) {
      const status = statuses.find((s) => s?.context === statusContext(spec));
      const unposted = !status && (isConfiguredSpec(spec) ? suiteJobs : jobs)?.find((j) => j?.name === `Quarantine (${spec})`)?.steps?.some((st) => st?.name === UNPOSTED_FAILURE_STEP && st?.conclusion === 'failure');
      const verdict = status?.state === 'success' ? 'success' : status?.state === 'failure' || status?.state === 'error' || unposted ? 'failure' : null;
      histories.get(spec).push(verdict);
      if (verdict !== null) answered.set(spec, answered.get(spec) + 1);
    }
  }
  return histories;
}

/** The step that fails a spec's `Quarantine (<spec>)` job (quarantine.yml, configured-suite.yml) whose failure could not be posted as a status. */
export const UNPOSTED_FAILURE_STEP = 'Record the failure whose verdict was not posted';

/**
 * Post one spec's verdict as its commit status (issue #2137). A post GitHub refuses or answers with
 * anything but the status it wrote is reported on its own, as a warning and a job-summary line
 * naming the spec, the outcome and the API error, never retried, and `unposted=<state>` goes to the
 * step's outputs. The step itself exits 0 so the job follows the spec: a pass (or no verdict) stays
 * green, and for a failure UNPOSTED_FAILURE_STEP fails the job, the record passHistories reads.
 */
export function postVerdict({ repo, sha, spec, outcome, runUrl = '', gh, log = console.log, summary = appendTo('GITHUB_STEP_SUMMARY'), output = appendTo('GITHUB_OUTPUT') }) {
  const state = outcome === 'success' ? 'success' : outcome === 'failure' ? 'failure' : 'error';
  const description = state === 'error' ? `no verdict (${outcome})` : `${state === 'success' ? 'passed' : 'failed'} in quarantine`;
  const context = statusContext(spec);
  const res = gh(['api', `repos/${repo}/statuses/${sha}`, '-f', `state=${state}`, '-f', `context=${context}`, '-f', `description=${description}`, ...(runUrl ? ['-f', `target_url=${runUrl}`] : [])], { allowFailure: true });
  let answer = null;
  try { answer = JSON.parse(res.out); } catch { /* an empty or cut-off answer is not a posted status */ }
  if (res.status === 0 && answer?.context === context && answer?.state === state) {
    log(`::notice title=Quarantine::${specPath(spec)}: ${description}`);
    return 0;
  }
  const error = String(res.err || res.out || `exit ${res.status}`).trim().split('\n')[0] || 'an empty answer';
  const why = res.status === 0 ? `GitHub answered without the status: ${error}` : error;
  const red = state === 'failure' ? ' The job is red so the failure is still on record.' : '';
  log(`::warning title=Quarantine verdict not posted::${specPath(spec)}: ${description} was not posted as ${context} (${why}).${red}`.replace(/%/g, '%25').replace(/\r/g, '%0D'));
  summary(`- Quarantine verdict not posted: \`${specPath(spec)}\` ${description}, as \`${context}\` (${why}).${red}`);
  output(`unposted=${state}`);
  return 0;
}

/** Appends a line to the file the workflow names in env var `name`; outside a workflow, nothing. */
function appendTo(name) {
  return (line) => { if (process.env[name]) appendFileSync(process.env[name], `${line}\n`); };
}

function today(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** A short stable slug for a branch name. */
export function slugOf(specs) {
  const joined = [...specs].sort().join(',');
  let h = 0;
  for (const ch of joined) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h.toString(16).padStart(8, '0').slice(0, 8);
}

/**
 * The branch a store change goes on, and what origin holds for it. A request that was closed without
 * merging is a no to what was known when it was closed. With `since`, the time the run behind this
 * change began, a run that began after every such no is new evidence and gets a branch of its own
 * (`<branch>-2` and on); without a readable time the no stands for the day the branch names.
 */
export function branchFor({ branch, since = '', git, gh }) {
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? branch : `${branch}-${n}`;
    const state = alreadyQueued(name, git, gh);
    if (state.state !== 'closed' || !(Date.parse(since) > Date.parse(state.pr.closedAt))) return { branch: name, state };
  }
}

/** When a workflow run was created, '' when it cannot be read. A re-run keeps its first time. */
export function runCreatedAt(runUrl, gh) {
  const [, repo, id] = /github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)/.exec(runUrl) ?? [];
  if (!id) return '';
  const res = gh(['api', `repos/${repo}/actions/runs/${id}`, '--jq', '.created_at'], { allowFailure: true });
  return res.status === 0 ? res.out.trim() : '';
}

/**
 * Commit a store change on a fresh branch off origin/main and queue it. `mutate` returns the next
 * store; a store that comes back unchanged is a landing that already happened (the same spec was
 * entered or released by an earlier run), reported and not committed. Returns the pull request,
 * or `{ skipped: reason }`.
 */
export function queueStoreChange({ branch: wanted, title, body, mechanism, runUrl, since, mutate, git = spawnRunner('git'), gh = spawnRunner('gh'), file = STORE_PATH }) {
  const { branch, state } = branchFor({ branch: wanted, since, git, gh });
  if (state.state === 'open') return { skipped: `already queued as ${state.pr.url}` };
  if (state.state === 'closed') return { skipped: `${state.pr.url} was closed without merging - a person said no` };
  git(['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
  const base = git(['rev-parse', 'refs/remotes/origin/main']).out;
  git(['checkout', '-q', '-B', branch, base]);
  const store = readStore(file);
  const next = mutate(store);
  if (serializeStore(next) === serializeStore(store)) {
    git(['checkout', '-q', base], { allowFailure: true });
    return { skipped: 'origin/main already holds this change' };
  }
  writeStore(next, file);
  configureBotIdentity(git);
  git(['add', path.relative(ROOT, file).replaceAll('\\', '/')]);
  git(['commit', '-q', '-m', title, '-m', body]);
  return queuePullRequest({ branch, title, body, mechanism, runUrl, diffBase: base, force: state.state === 'stale-branch', git, gh });
}

/*
 * OBSOLETE BOT PULL REQUESTS (issue #2784, evidence/phase-fix-2784.md Rules R1 to R14). Branch names
 * carry a date, so a bot PR that waits while another one with the same outcome lands stays open,
 * conflicting with main, until a person closes it. `close-obsolete` closes such a PR, and only one
 * whose change main already holds or a newer bot PR carries; anything it cannot read stays open.
 */

/** The logins the bot opens quarantine PRs as: the App, and the workflow token's fallback. */
const APP_LOGIN = 'noacg-automation-ci-prs[bot]';
const BOT_PR_AUTHORS = new Set([APP_LOGIN, 'github-actions[bot]']);
/** The marker the close comment carries, so a later run never comments again. */
export const OBSOLETE_MARKER = '<!-- quarantine-obsolete -->';
const OBSOLETE_BRANCH = /^quarantine\/(enter|release)-/;
const OBSOLETE_CALL_BUDGET = 100;
const OBSOLETE_CANDIDATES = 12;
const PAGE = 100;

/**
 * One spec's state in a store: `{ kind: 'quarantined' | 'released', count }`, `null` when absent,
 * or `'unreadable'` (a count that is not a positive integer, or the spec in both maps). Pure.
 */
export function specState(store, spec) {
  const q = Object.hasOwn(store.specs, spec) ? store.specs[spec] : undefined;
  const r = Object.hasOwn(store.released, spec) ? store.released[spec] : undefined;
  if (q !== undefined && r !== undefined) return 'unreadable';
  const entry = q ?? r;
  if (entry === undefined) return null;
  if (!Number.isInteger(entry?.count) || entry.count < 1) return 'unreadable';
  return { kind: q !== undefined ? 'quarantined' : 'released', count: entry.count };
}

/** quarantined n is step 2n-1, released n is step 2n; absent and unreadable have no step. */
const stepOf = (state) => (state && state !== 'unreadable' ? state.count * 2 - (state.kind === 'quarantined' ? 1 : 0) : null);

/** A parsed store with the two maps as plain objects, or null. */
function storeShape(store) {
  const isMap = (m) => m !== null && typeof m === 'object' && !Array.isArray(m);
  return isMap(store) && store.version === STORE_VERSION && isMap(store.specs) && isMap(store.released) ? store : null;
}

/**
 * What a bot PR would do to the store (Rule R2), read off the store at its commit's parent and at
 * its head: `{ targets: [{ spec, kind, count }] }`, or `{ unreadable: reason }`. Pure.
 */
export function storeChange(baseStore, headStore) {
  const base = storeShape(baseStore), head = storeShape(headStore);
  if (!base || !head) return { unreadable: 'a store that is not a version-1 store' };
  // `$comment` is left out: serializeStore rewrites it on every bot write, so it is the bot's too.
  const rest = (s) => JSON.stringify(Object.keys(s).filter((k) => !['specs', 'released', '$comment'].includes(k)).sort().map((k) => [k, s[k]]));
  if (rest(base) !== rest(head)) return { unreadable: 'it changes more of the store than spec entries' };
  const specs = [...new Set([base, head].flatMap((s) => [...Object.keys(s.specs), ...Object.keys(s.released)]))].sort();
  const targets = [];
  for (const spec of specs) {
    const raw = (s) => JSON.stringify([s.specs[spec] ?? null, s.released[spec] ?? null]);
    if (raw(base) === raw(head)) continue;
    const from = specState(base, spec), to = specState(head, spec);
    if (from === 'unreadable' || to === 'unreadable' || to === null) return { unreadable: `${spec} is not readable on both sides` };
    const entered = to.kind === 'quarantined' && (from === null ? to.count === 1 : from.kind === 'released' && to.count === from.count + 1);
    const released = to.kind === 'released' && from?.kind === 'quarantined' && to.count === from.count;
    if (!entered && !released) return { unreadable: `${spec} makes a step the bot does not write` };
    targets.push({ spec, kind: to.kind, count: to.count });
  }
  return targets.length ? { targets } : { unreadable: 'it changes no spec' };
}

/**
 * Is this bot PR obsolete (Rules R3 to R5)? `change` is its storeChange, `main` main's store and
 * sha, `newer` the other candidates with a readable change. Pure.
 * @returns {{ obsolete: boolean, why: string[] }}
 */
export function obsoleteVerdict({ number, login = APP_LOGIN, change, main, newer = [] }) {
  if (!change?.targets) return { obsolete: false, why: [`its change is unreadable (${change?.unreadable ?? 'not read'})`] };
  const describe = (s) => (s === null ? 'absent' : s === 'unreadable' ? 'unreadable' : `${s.kind} at count ${s.count}`);
  const held = change.targets.map((t) => {
    const onMain = specState(main.store, t.spec);
    return { t, onMain, held: stepOf(onMain) !== null && stepOf(onMain) >= stepOf(t) };
  });
  if (held.every((h) => h.held)) {
    return { obsolete: true, why: held.map(({ t, onMain }) => `\`${t.spec}\`: this PR makes it ${describe(t)}; main already has it ${describe(onMain)} at ${main.sha}.`) };
  }
  if (change.targets.length === 1) {
    const [t] = change.targets;
    // A workflow-token PR never supersedes an App PR: its CI waits for a person, the App's does not.
    const by = newer.filter((p) => p.number > number && (p.login === login || p.login === APP_LOGIN)
      && p.change?.targets?.some((o) => o.spec === t.spec && o.kind === t.kind && o.count === t.count))
      .sort((a, b) => b.number - a.number)[0];
    if (by) return { obsolete: true, why: [`\`${t.spec}\`: superseded by #${by.number}, which makes the same change (${describe(t)}).`], by: by.number };
  }
  return { obsolete: false, why: held.filter((h) => !h.held).map(({ t, onMain }) => `\`${t.spec}\`: main has it ${describe(onMain)}, not yet ${describe(t)}`) };
}

/** The close comment (Rule R7): why, the evidence, and the marker. */
export function obsoleteComment(why, repo) {
  const link = (text) => text.replace(/at ([0-9a-f]{40})\./, (_, sha) => `at [${sha.slice(0, 8)}](https://github.com/${repo}/commit/${sha}).`);
  return [
    'The quarantine bot closes this pull request because it is obsolete:',
    '',
    ...why.map((w) => `- ${link(w)}`),
    '',
    'Nothing was merged and the branch is kept. Reopen it if this is wrong, and the bot will leave it open (`scripts/e2e-quarantine.mjs close-obsolete`, issue #2784).',
    '',
    OBSOLETE_MARKER,
  ].join('\n');
}

/**
 * The sweep (Rules R1, R6 to R9, R12). `api(path, { method, fields })` is `gh api` parsed as JSON;
 * a call that fails throws. Returns `{ closed: number[], kept: { number, why }[] }`; throws when
 * main or the open PR list cannot be read, before anything is closed.
 */
export function closeObsolete({ repo, api, log = console.log }) {
  let calls = 0;
  const call = (p, opts) => {
    calls += 1;
    if (calls > OBSOLETE_CALL_BUDGET) throw new Error(`the ${OBSOLETE_CALL_BUDGET}-call budget is spent`);
    return api(p, opts);
  };
  const stores = new Map();
  const storeAt = (ref) => {
    if (stores.has(ref)) return stores.get(ref);
    const file = call(`repos/${repo}/contents/e2e/quarantine.json?ref=${encodeURIComponent(ref)}`);
    if (file?.encoding !== 'base64' || typeof file.content !== 'string') throw new Error(`no store at ${ref}`);
    const store = storeShape(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')));
    if (!store) throw new Error(`the store at ${ref} is not a version-1 store`);
    stores.set(ref, store);
    return store;
  };
  const mainHead = () => {
    const sha = call(`repos/${repo}/commits/main`)?.sha;
    if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('main has no readable head');
    return sha;
  };
  const isCandidate = (pr) => pr?.state === 'open' && pr.base?.ref === 'main' && OBSOLETE_BRANCH.test(pr.head?.ref ?? '')
    && pr.head?.repo?.full_name === repo && BOT_PR_AUTHORS.has(pr.user?.login);
  const changeOf = (pr) => {
    const commits = call(`repos/${repo}/pulls/${pr.number}/commits?per_page=2`);
    const [c] = Array.isArray(commits) ? commits : [];
    if (commits?.length !== 1 || c.sha !== pr.head.sha || c.parents?.length !== 1) return { unreadable: 'not exactly one commit at its head' };
    if (c.commit?.author?.email !== BOT_IDENTITY.email || c.commit?.committer?.email !== BOT_IDENTITY.email) return { unreadable: 'its commit is not the bot\'s' };
    const files = call(`repos/${repo}/pulls/${pr.number}/files?per_page=2`);
    if (!Array.isArray(files) || files.length !== 1 || files[0]?.filename !== 'e2e/quarantine.json') return { unreadable: 'it changes more than e2e/quarantine.json' };
    return storeChange(storeAt(c.parents[0].sha), storeAt(pr.head.sha));
  };
  const safely = (fn, fallback) => { try { return fn(); } catch (e) { return fallback(String(e?.message ?? e).split('\n')[0]); } };
  /** Every page of a list endpoint; a page that is not a list throws. */
  const pages = (p) => {
    const items = [];
    for (let page = 1; ; page += 1) {
      const got = call(`${p}${p.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`);
      if (!Array.isArray(got)) throw new Error(`${p.split('?')[0]} could not be read`);
      items.push(...got);
      if (got.length < PAGE) return items;
    }
  };

  const all = pages(`repos/${repo}/pulls?state=open&base=main`).filter(isCandidate).sort((a, b) => b.number - a.number);
  // Main is read only when there is a bot PR to judge, and before any PR's change.
  let main = all.length ? { sha: mainHead() } : null;
  if (main) main.store = storeAt(main.sha);
  const candidates = all.slice(0, OBSOLETE_CANDIDATES);
  if (all.length > candidates.length) log(`::notice title=Quarantine PRs::${all.length - candidates.length} older bot PR(s) left for a later run.`);
  const read = candidates.map((pr) => ({ number: pr.number, login: pr.user.login, head: pr.head.sha, change: safely(() => changeOf(pr), (m) => ({ unreadable: m })) }));
  const readable = () => read.filter((p) => p.change?.targets);
  const closed = [], kept = [];
  for (const p of [...read].sort((a, b) => a.number - b.number)) {
    const first = obsoleteVerdict({ ...p, main, newer: readable() });
    if (!first.obsolete) { kept.push({ number: p.number, why: first.why.join(' ') }); continue; }
    const outcome = safely(() => {
      // Rule R6: read main, this PR and the superseding PR again, and decide again on what moved.
      const head = mainHead();
      if (head !== main.sha) main = { sha: head, store: storeAt(head) };
      const fresh = call(`repos/${repo}/pulls/${p.number}`);
      if (!isCandidate(fresh)) return { keep: 'it is no longer an open bot PR' };
      if (fresh.head.sha !== p.head) Object.assign(p, { head: fresh.head.sha, change: changeOf(fresh) });
      let newer = readable();
      let verdict = obsoleteVerdict({ ...p, main, newer });
      // Whichever PR the fresh decision names is itself read again: it must still be open at the
      // head that was read, or it supersedes nothing and the decision is made again without it.
      while (verdict.by) {
        const by = call(`repos/${repo}/pulls/${verdict.by}`);
        if (isCandidate(by) && by.head.sha === read.find((o) => o.number === verdict.by)?.head) break;
        newer = newer.filter((o) => o.number !== verdict.by);
        verdict = obsoleteVerdict({ ...p, main, newer });
      }
      if (!verdict.obsolete) return { keep: `on a fresh read: ${verdict.why.join(' ')}` };
      // Rule R8: never a second comment, and never close what a person reopened after the bot.
      const firstMarker = () => pages(`repos/${repo}/issues/${p.number}/comments`)
        .filter((c) => String(c?.body ?? '').includes(OBSOLETE_MARKER)).sort((a, b) => a.id - b.id)[0];
      const earliest = firstMarker();
      if (earliest) {
        const reopened = pages(`repos/${repo}/issues/${p.number}/events`)
          .some((e) => e?.event === 'reopened' && !(Date.parse(e.created_at) < Date.parse(earliest.created_at)));
        if (reopened) return { keep: 'a person reopened it after the bot closed it' };
      } else {
        const mine = call(`repos/${repo}/issues/${p.number}/comments`, { method: 'POST', fields: { body: obsoleteComment(verdict.why, repo) } });
        // Two sweeps that overlap may both post: the later comment is withdrawn, the first stays.
        const kept = firstMarker();
        if (kept && mine?.id && kept.id !== mine.id) call(`repos/${repo}/issues/comments/${mine.id}`, { method: 'DELETE' });
      }
      call(`repos/${repo}/pulls/${p.number}`, { method: 'PATCH', fields: { state: 'closed' } });
      return { closed: verdict.why };
    }, (m) => ({ keep: `left open: ${m}` }));
    if (outcome.closed) {
      closed.push(p.number);
      // A closed PR supersedes nothing from here on.
      read.splice(read.findIndex((o) => o.number === p.number), 1);
      log(`::notice title=Quarantine PRs::closed #${p.number}: ${outcome.closed.join(' ')}`);
    } else kept.push({ number: p.number, why: outcome.keep });
  }
  for (const k of kept) log(`quarantine: #${k.number} stays open - ${k.why}`);
  log(`quarantine: ${closed.length} obsolete bot PR(s) closed, ${kept.length} left open, ${calls} API call(s).`);
  return { closed, kept };
}

/** `gh api` as closeObsolete's `api`: JSON in and out, a failed call throws. A page of 100 PRs is
 * several MB, past spawnSync's 1 MB default. */
export function ghApi(p, { method = 'GET', fields = {} } = {}) {
  const args = ['api', '-X', method, p, ...Object.entries(fields).flatMap(([k, v]) => ['-f', `${k}=${v}`])];
  const res = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (res.error || res.status !== 0) throw new Error(`gh api ${p.split('?')[0]} failed: ${res.error?.code || String(res.stderr ?? '').trim().split('\n')[0] || `exit ${res.status}`}`);
  const out = String(res.stdout ?? '').trim();
  return out ? JSON.parse(out) : null;
}

/** `--flag value` pairs, bare `--flag`s, and the rest positional. Shared with the retry's CLI. */
export function parseArgs(argv) {
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(a, next);
        i += 1;
      } else flags.set(a, true);
    } else positional.push(a);
  }
  return { command: positional[0], rest: positional.slice(1), flags };
}

/**
 * One store change, locally or through the queue: `mutate` is the change, `done` says what it did
 * to the store at this commit (so a no-op is reported rather than committed), and the branch,
 * title and body are the landing's. Returns the exit code.
 */
function applyStoreChange({ queue, branch, title, body, mechanism, runUrl, since, mutate, describe }) {
  if (!queue) {
    const before = readStore();
    const after = mutate(before);
    if (serializeStore(after) === serializeStore(before)) {
      console.log(`quarantine: ${describe} - already so, nothing to write.`);
      return 0;
    }
    writeStore(after);
    console.log(`quarantine: ${describe} (written locally; commit it or use --queue).`);
    return 0;
  }
  // The landing queues with the bot's App token when the workflow passes one (NOACG_BOT_GH_TOKEN),
  // so the step's own GH_TOKEN can stay the workflow token, which may write issues.
  const gh = spawnRunner('gh', { token: process.env.NOACG_BOT_GH_TOKEN ?? '' });
  const result = queueStoreChange({ branch, title, body, mechanism, runUrl, since, mutate, gh });
  console.log(result.skipped ? `quarantine: ${result.skipped}` : `quarantine: queued ${result.url}`);
  return 0;
}

function releaseSpecs(specs, { queue, runUrl, reason }) {
  const date = today();
  return applyStoreChange({
    queue,
    branch: `quarantine/release-${date}-${slugOf(specs)}`,
    title: `Release ${specs.length === 1 ? specs[0] : `${specs.length} specs`} from quarantine`,
    body: `${specs.join(', ')}: ${reason}. Back in the blocking plan from this landing on.`,
    mechanism: `quarantine release for ${specs.join(', ')}`,
    runUrl,
    mutate: (store) => specs.reduce((s, spec) => release(s, spec, { date }).store, store),
    describe: `released ${specs.join(', ')}`,
  });
}

/** The store's incidents, with the spec headers and the plan's recorded owner read off the checkout. */
export async function loadIncidentContext() {
  const { SPEC_HEADERS, CONFIGURED_HEADERS } = await import('./e2e-lists.mjs');
  const { owner } = alarmOwner();
  return { headers: SPEC_HEADERS, configured: CONFIGURED_HEADERS, owner };
}
let incidentContext = null;
function readIncidents(todayIso) {
  if (!incidentContext) throw new Error('the spec headers or the owner could not be read');
  return quarantineIncidents(readStore(STORE_PATH, { strict: true }), { ...incidentContext, today: todayIso });
}

function main(argv) {
  const { command, rest, flags } = parseArgs(argv);
  const queue = flags.has('--queue');
  const runUrl = String(flags.get('--run') ?? '');
  const repo = process.env.GH_REPO ?? process.env.GITHUB_REPOSITORY ?? '';

  if (command === 'list') {
    const store = readStore();
    const specs = quarantinedSpecs(store);
    if (specs.length === 0) console.log('quarantine: empty.');
    for (const spec of specs) {
      const e = store.specs[spec];
      console.log(`${spec}  since ${e.since}  count ${e.count}${e.run ? `  ${e.run}` : ''}`);
    }
    for (const [spec, e] of Object.entries(store.released ?? {})) console.log(`released: ${spec}  last ${e.last}  count ${e.count}`);
    return 0;
  }

  if (command === 'matrix') {
    process.stdout.write(`${JSON.stringify(matrixOf(readStore(), { all: flags.has('--all') }))}\n`);
    return 0;
  }

  if (command === 'filter') {
    if (!rest[0]) {
      console.error('filter: name the spec.');
      return 2;
    }
    console.log(specFilterArg(planIdentity(rest[0])));
    return 0;
  }

  if (command === 'status') {
    // quarantine.yml's verdict for one spec on the commit under test: `success` and `failure` are
    // the two answers, anything else (a cancelled step) is `error`, which the history counts as a
    // failure, so it can only delay a release. GH_TOKEN, GITHUB_REPOSITORY and GITHUB_SHA come from the workflow.
    const [spec, outcome] = rest;
    const sha = process.env.GITHUB_SHA ?? '';
    if (!spec || !outcome || !repo || !sha) {
      console.error('status: needs <spec> <outcome> and GITHUB_REPOSITORY + GITHUB_SHA in the environment.');
      return 2;
    }
    return postVerdict({ repo, sha, spec, outcome, runUrl, gh: spawnRunner('gh') });
  }

  if (command === 'enter') {
    let specs = rest;
    if (flags.has('--from-json')) {
      // A run with nothing to quarantine passes '' (its naming job never ran) or '[]': nothing to
      // enter. Anything else must be a list of spec names, and bad input fails loudly (#2325).
      const value = flags.get('--from-json');
      if (value === true || rest.length > 0) {
        console.error('enter: pass the specs either as names or as one --from-json value, not both or neither.');
        return 2;
      }
      const raw = String(value).trim();
      let parsed;
      try {
        parsed = raw === '' ? [] : JSON.parse(raw);
      } catch {
        parsed = null;
      }
      if (!Array.isArray(parsed) || !parsed.every((s) => typeof s === 'string' && s.trim() === s && s !== '')) {
        console.error(`enter: --from-json must be a JSON list of spec names, got ${JSON.stringify(raw)}.`);
        return 2;
      }
      if (parsed.length === 0) {
        console.log('quarantine: no specs to enter.');
        return 0;
      }
      specs = parsed;
    }
    if (specs.length === 0) {
      console.error('enter: name at least one spec, or pass --from-json \'["e2e/x.spec.ts"]\'.');
      return 2;
    }
    const date = today();
    const proofs = queue ? proofsForEntry() : readCoverageProofs();
    const { quarantine: targets, proofs: flaky } = splitProofs([...new Set(specs.map(specPath))], proofs);
    for (const spec of flaky) {
      if (!queue) {
        console.log(`quarantine: ${spec} is a coverage proof (${proofs.get(spec).length} row(s)), so it is not entered; with --queue it opens or updates "${proofFlakeTitle(spec)}".`);
        continue;
      }
      // One issue failing to file never keeps the other flakes out of quarantine.
      try {
        const { kind, number } = reportProofFlake({ spec, rows: proofs.get(spec), runUrl, repo: repo || '{owner}/{repo}', login: alarmOwner().login });
        console.log(`::warning title=Quarantine::${spec} is a coverage proof, so it is not quarantined; flake issue #${number} ${{ create: 'opened', comment: 'updated', none: 'already names this run' }[kind]}.`);
      } catch (e) {
        console.log(`::warning title=Quarantine::${spec} is a coverage proof, so it is not quarantined, and its flake issue could not be filed - ${String(e?.message ?? e).split('\n')[0]}`);
      }
    }
    if (targets.length === 0) return 0;
    const one = targets.length === 1;
    const configured = targets.every(isConfiguredSpec);
    return applyStoreChange({
      queue,
      branch: `quarantine/enter-${date}-${slugOf(targets)}`,
      title: `Quarantine ${one ? targets[0] : `${targets.length} specs`} after a fail-then-pass on one commit`,
      body: [
        `${targets.join(', ')} failed in ${configured ? 'the configured suite' : 'the blocking shards'} and passed when re-run on the same commit`,
        `(${runUrl || 'run url unknown'}), which is the receipt a flake needs. From now on ${one ? 'it runs' : 'they run'}`,
        `${configured ? 'in configured-suite.yml without reddening it' : 'in quarantine.yml'} on every push to main and ${one ? 'leaves' : 'leave'} after ${RELEASE_AFTER} consecutive passes.`,
      ].join('\n'),
      mechanism: `quarantine entry for ${targets.join(', ')}`,
      runUrl,
      since: queue ? runCreatedAt(runUrl, spawnRunner('gh')) : '',
      mutate: (store) => enter(store, targets, { date, run: runUrl }).store,
      describe: `entered ${targets.join(', ')}`,
    });
  }

  if (command === 'release') {
    if (!rest[0]) {
      console.error('release: name the spec.');
      return 2;
    }
    return releaseSpecs([specPath(rest[0])], { queue, runUrl, reason: 'released by hand' });
  }

  if (command === 'stale') {
    // The expiry: list what is stale, and with --issue keep ONE rolling issue about it on the
    // repository - opened when the list is non-empty, body replaced when it changes, closed when it
    // empties. A repeat of the same set edits nothing, so the issue does not mail every landing.
    const todayIso = String(flags.get('--today') ?? today());
    const stale = staleEntries(readStore(), todayIso);
    for (const e of stale) console.log(`stale: ${e.spec}  since ${e.since}  ${e.days} day(s)  entries ${e.count}`);
    if (stale.length === 0) console.log(`quarantine: nothing older than ${STALE_AFTER_DAYS} days.`);
    if (!flags.has('--issue')) return 0;
    if (!repo) {
      console.error('stale --issue: GH_REPO (or GITHUB_REPOSITORY) must name the repository.');
      return 2;
    }
    const gh = spawnRunner('gh');
    const login = alarmOwner().login;
    const route = (number) => routeOrWarn(number, { login, repo, gh: (args) => gh(args).out });
    // Exact title, opened by a bot or member: the issue found is assigned to the owner.
    const existing = findAlarmIssue(STALE_ISSUE_TITLE, { repo, gh: (args) => gh(args).out });
    if (stale.length === 0) {
      if (existing) {
        gh(['issue', 'close', '-R', repo, String(existing.number), '--comment', `Every quarantined spec is now younger than ${STALE_AFTER_DAYS} days or released (${runUrl || 'quarantine.yml'}).`]);
        console.log(`::notice title=Quarantine::closed #${existing.number} - nothing stale.`);
      }
      return 0;
    }
    const body = staleIssueBody(stale, todayIso);
    const setLine = body.split('\n').at(-1);
    if (existing && String(existing.body ?? '').includes(setLine)) {
      route(existing.number);
      console.log(`::notice title=Quarantine::#${existing.number} already lists this stale set.`);
      return 0;
    }
    if (existing) {
      gh(['issue', 'edit', '-R', repo, String(existing.number), '--body', body]);
      gh(['issue', 'comment', '-R', repo, String(existing.number), '--body', `The stale set changed: ${stale.map((e) => e.spec).join(', ')}.`]);
      route(existing.number);
      console.log(`::warning title=Quarantine::#${existing.number} updated - ${stale.length} spec(s) older than ${STALE_AFTER_DAYS} days.`);
    } else {
      route(gh(['issue', 'create', '-R', repo, '--title', STALE_ISSUE_TITLE, '--body', body, '--label', 'dev']).out);
      console.log(`::warning title=Quarantine::opened "${STALE_ISSUE_TITLE}" - ${stale.length} spec(s).`);
    }
    return 0;
  }

  if (command === 'incidents') {
    // The incident list (Rules Q1 to Q3), and with --issue the ONE rolling issue that carries it:
    // opened when the first incident exists, body replaced when the set changes, closed only when
    // the store holds none. A store or issue list that cannot be read throws before anything is
    // closed. With --plan '<plan json>' it prints that plan's coverage gaps instead (Rule Q4).
    const todayIso = String(flags.get('--today') ?? today());
    if (flags.has('--plan')) {
      // The plan step must not fail on a report: the planner already reads an unreadable store
      // toward running more. The gaps are still stated, with their incident unknown.
      let incidents = [];
      try { incidents = readIncidents(todayIso); } catch (e) {
        console.log(`::warning title=Coverage gap::the quarantine incidents could not be read (${String(e?.message ?? e).split('\n')[0]}); gaps below name no incident.`);
      }
      const gaps = coverageGaps(JSON.parse(String(flags.get('--plan'))), incidents);
      for (const g of gaps) console.log(g.warning);
      if (gaps.length && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Coverage gaps\n\n${gaps.map((g) => g.summary).join('\n')}\n\n`);
      return 0;
    }
    const incidents = readIncidents(todayIso);
    for (const i of incidents) console.log(`incident: ${i.spec}  ${i.severity}  since ${i.since}  repair due ${i.due}${i.overdue ? ' OVERDUE' : ''}  owner ${i.owner}`);
    if (incidents.length === 0) console.log('quarantine: no incident.');
    if (!flags.has('--issue')) return 0;
    if (!repo) {
      console.error('incidents --issue: GH_REPO (or GITHUB_REPOSITORY) must name the repository.');
      return 2;
    }
    const gh = spawnRunner('gh');
    const login = alarmOwner().login;
    const route = (number) => routeOrWarn(number, { login, repo, gh: (args) => gh(args).out });
    const existing = findAlarmIssue(INCIDENT_ISSUE_TITLE, { repo, gh: (args) => gh(args).out });
    const action = incidentIssueAction(incidents, existing, todayIso);
    if (action.kind === 'close') {
      gh(['issue', 'close', '-R', repo, String(existing.number), '--comment', `The quarantine holds no spec: every incident is repaired (${runUrl || 'quarantine.yml'}).`]);
    } else if (action.kind === 'edit') {
      gh(['issue', 'edit', '-R', repo, String(existing.number), '--body', action.body]);
      gh(['issue', 'comment', '-R', repo, String(existing.number), '--body', `The incident set changed: ${incidents.map((i) => `${i.spec} (${i.severity}${i.overdue ? ', overdue' : ''})`).join(', ')}.`]);
      route(existing.number);
    } else if (action.kind === 'create') {
      route(gh(['issue', 'create', '-R', repo, '--title', INCIDENT_ISSUE_TITLE, '--body', action.body, '--label', 'dev']).out);
    } else if (existing) {
      route(existing.number);
    }
    console.log(`::notice title=Quarantine incidents::${incidents.length} open, ${incidents.filter((i) => i.severity === 'critical').length} critical, ${incidents.filter((i) => i.overdue).length} overdue; issue ${action.kind}.`);
    return 0;
  }

  if (command === 'release-due') {
    const store = readStore();
    const specs = quarantinedSpecs(store);
    if (specs.length === 0) {
      console.log('quarantine: empty - nothing to release.');
      return 0;
    }
    if (!repo) {
      console.error('release-due: GH_REPO (or GITHUB_REPOSITORY) must name the repository to read status history from.');
      return 2;
    }
    const histories = passHistories({ repo, specs, store });
    for (const spec of specs) console.log(`${spec}: ${consecutivePasses(histories.get(spec))} consecutive pass(es) of ${RELEASE_AFTER} needed`);
    const due = dueForRelease(store, (spec) => histories.get(spec) ?? []);
    if (due.length === 0) {
      console.log('quarantine: nothing due for release.');
      return 0;
    }
    return releaseSpecs(due, { queue, runUrl, reason: `${RELEASE_AFTER} consecutive passes on main` });
  }

  if (command === 'close-obsolete') {
    // Rules R1 to R14 (evidence/phase-fix-2784.md): close the bot's enter and release PRs whose
    // change main already holds or a newer bot PR carries. Main or the PR list unread: nothing closed.
    if (!repo) {
      console.error('close-obsolete: GH_REPO (or GITHUB_REPOSITORY) must name the repository.');
      return 2;
    }
    try {
      closeObsolete({ repo, api: ghApi });
    } catch (e) {
      console.log(`::warning title=Quarantine PRs::nothing closed - ${String(e?.message ?? e).split('\n')[0]}`);
      return 1;
    }
    return 0;
  }

  console.error('usage: e2e-quarantine.mjs list | matrix | filter <spec> | status <spec> <outcome> --run <url> | enter <spec...> --run <url> [--queue] | release <spec> [--queue] | release-due [--queue] | stale [--issue] [--today YYYY-MM-DD] | incidents [--issue] [--plan <json>] [--today YYYY-MM-DD] | close-obsolete');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // A plan that left nothing out as quarantined (the usual case) needs no headers read at all.
  const planArg = process.argv.indexOf('--plan');
  const plan = planArg > 0 ? JSON.parse(process.argv[planArg + 1] ?? 'null') : null;
  if (plan && !(plan.quarantined ?? []).length && !(plan.configured?.quarantined ?? []).length) process.exit(0);
  if (process.argv[2] === 'incidents') {
    try { incidentContext = await loadIncidentContext(); } catch (e) {
      if (!process.argv.includes('--plan')) throw e;
      incidentContext = null;
    }
  }
  process.exit(main(process.argv.slice(2)));
}
