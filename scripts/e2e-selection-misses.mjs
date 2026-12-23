#!/usr/bin/env node
// gate: workflow weekly-audit.yml
// guards: scripts/e2e-affected.mjs, scripts/ci-failure-set.mjs, scripts/e2e-lists.mjs, scripts/e2e-quarantine.mjs
// DID SELECTION MISS IT? The AC-4 miss audit (cicd-improvement ci07, evidence/phase-ci07.md Rules
// A1 to A5 and Q5). Every red full run on main - the offline suite in ci.yml and the configured
// suite in configured-suite.yml - is replayed against the ORIGINAL selection of each landing that
// could have caused it, and the audit window is measured from the latest audit reset.
//
//   node scripts/e2e-selection-misses.mjs [--days 7] [--before 0] [--calls 100] [--ref HEAD] [--workflow <file>] [--json]
//   node scripts/e2e-selection-misses.mjs resets [--ref HEAD] [--landings 400] [--json]
//
// THE BUDGET. Every `gh api` call counts against --calls, log reads included. A budget that runs
// out leaves the rest of the window unread: the status is then `incomplete` and the report names
// the calls used and what was left, never an `unknown`, which is kept for a plan GitHub could not
// give. The cost grows with red runs, not days: each red run costs its jobs list, one annotations
// read per failing job and, for the configured suite, its verdict log; a ci.yml run whose retry
// passed adds the retry log. A spec its run's retry did not excuse adds one read of the runs on its
// commit and, for ci.yml, two per other green run there; a spec still not excused adds three calls
// per culprit plan (one culprit offline). Measured on main on 2026-12-13, a 14-day
// window with the publish-guard timeout reds of 2026-12-07 to 12-09 needed 728 calls, so a
// 14-day verdict is read with `--days 14 --calls 1000`; a lower budget reports itself incomplete.
//
// THE ORIGINAL SELECTION, NOT TODAY'S PLANNER. The question is whether the plan that actually ran
// before a landing merged selected the spec its full run then failed. That plan is printed by the
// E2E plan job of the landing's merge-group CI run (`plan: {...}`; the merge group's commit is the
// landed commit), so it is read from that job's log. A plan that cannot be read is `unknown`, which
// counts with the misses as unexplained; it is never taken for `selected`. Replaying today's
// planner instead would credit a later header to an earlier landing.
//
// FLAKES ARE INVESTIGATED, NOT DROPPED. A spec the quarantine store knows from the window keeps its
// verdict and is marked `flake`: a fail-then-pass on main is still a fault the selection may have
// let in. A spec the plan left out as quarantined is a `quarantined` coverage gap (Rules Q1 to Q5).
//
// RESETS. The two-week comparison runs from the latest audit reset (docs/work-specs/cicd-improvement
// runbook.md "Audit reset and coverage rules"): a landing that changes selector code, adds or
// removes a shared-change (`// focus`) or critical-journey (`// critical:`) header line, deletes a
// spec, narrows a spec's `covers:` so that a file in the landing's tree loses that spec, or whose
// commits carry a `Selection-audit-reset: <reason>` trailer (a mapping corrected after a miss, or
// any other selection change the files alone do not show). Read from git, so it cannot go stale.
// The reset rules are docs/work-specs/cicd-followup/evidence/phase-fix-2751.md R1 to R12.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { failureSet, ghJsonLines, resolveRepo } from './ci-failure-set.mjs';
import { parseSpecHeader } from './e2e-lists.mjs';
import { loadIncidentContext, quarantineIncidents, readStore } from './e2e-quarantine.mjs';
import { measured } from './measured.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gitIn = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });

/**
 * SELECTOR CODE (reset class "selector or header/list semantics" and "critical/shared membership").
 * The planner (which holds the quarantine split), its header and list reader, the traced-map
 * reader, copy matching, spec identity and the catalog slicer. Critical and shared membership is
 * read from the header lines themselves. The traced map's data (scripts/e2e-traced.json), the
 * durations table, the quarantine store and the contract map's prose are not selection semantics.
 */
export const SELECTION_CODE = [
  'scripts/e2e-affected.mjs',
  'scripts/e2e-affected-copy.mjs',
  'scripts/e2e-lists.mjs',
  'scripts/e2e-traced.mjs',
  'scripts/e2e-spec-names.mjs',
  'scripts/catalog-affected.mjs',
];

/** The row for a red run whose failure set was not read. */
const SET_UNREAD = 'failure set unread';

/** A failing item that names a spec; anything else (a job item) is judged without a plan. */
const isSpec = (item) => /\.spec\.ts$/.test(item);

/** The commit trailer that declares a reset the files alone do not show. */
export const RESET_TRAILER = 'Selection-audit-reset';

/** The first `plan: {...}` line of a plan job's log, parsed, or null when there is none or it does not parse. */
export function parsePrintedPlan(log) {
  const line = String(log ?? '').split('\n').find((l) => /(?:^|\s)plan: \{/.test(l));
  if (!line) return null;
  try {
    const plan = JSON.parse(line.slice(line.indexOf('plan: {') + 'plan: '.length));
    return plan && typeof plan.mode === 'string' && Array.isArray(plan.specs) ? plan : null;
  } catch {
    return null;
  }
}

/** A configured verdict log's lines, without the runner's timestamps. Pure. */
const verdictLines = (log) => String(log ?? '').split('\n').map((l) => l.replace(/^\S+Z /, ''));
/** An entry of the verdict's `failing specs:` or `failure set (...)` block: `  <spec>::<title>`. */
const SPEC_ENTRY = /^\s+([\w.-]+\.spec\.ts)::/;
/** The verdict's annotation for one test: `##[error]<spec> - <title> (<statuses>)`. */
const ERROR_LINE = /^##\[error\]([\w.-]+\.spec\.ts) - .* \(([a-z ]+)\)\s*$/;
/** The verdict printed past its annotation cap. */
const CAP_PASSED = /further spec\(s\) were not clean/;
/** The allowed skips an `e2e/configured/expected-run.json` text names, as bare spec names. */
const skipsIn = (text) => new Set(Object.keys(JSON.parse(text).allowedSkips ?? {}));

/**
 * The configured specs that REALLY failed in a configured-suite verdict's log, as repo paths,
 * sorted. Pure. The verdict's `failure set (<hash>):` also holds skipped specs (it fingerprints a
 * run), so it is never read as failures on its own:
 *   - a `failing specs:` block (printed since ci07) is the exact list, read alone when present;
 *   - otherwise (older logs) the annotated `##[error]<spec> - <test> (<statuses>)` lines, which name
 *     every real failure up to the verdict's annotation cap. Only when the log says the cap was
 *     passed (`further spec(s) were not clean`) are failure-set entries not in today's allowed
 *     skips added too: that can count a skip allowed at the time as a failure (an audit then
 *     over-reports, never hides), and an allowed-skip spec that really failed past the cap is missed.
 * @param {string} log
 * @param {{ allowedSkips?: Set<string> }} [options] bare spec names from e2e/configured/expected-run.json
 */
export function configuredFailures(log, { allowedSkips = new Set() } = {}) {
  const lines = verdictLines(log);
  const block = (header) => {
    const out = new Set();
    let inside = false;
    let seen = false;
    for (const line of lines) {
      if (header.test(line)) { inside = true; seen = true; continue; }
      const m = inside && SPEC_ENTRY.exec(line);
      if (m) out.add(m[1]);
      else inside = false;
    }
    return seen ? out : null;
  };
  const exact = block(/^failing specs:$/);
  const named = exact ?? new Set([
    ...lines.map((l) => ERROR_LINE.exec(l)).filter((m) => m && !/^(?:skipped(?: then skipped)*)$/.test(m[2])).map((m) => m[1]),
    ...(lines.some((l) => CAP_PASSED.test(l)) ? [...(block(/^failure set \(/) ?? [])].filter((name) => !allowedSkips.has(name)) : []),
  ]);
  return [...named].map((name) => `e2e/configured/${name}`).sort();
}

/**
 * A configured run's failing items: the annotated ones and the verdict log's full failure set,
 * merged. The log's specs stand in for the verdict job's own job item. Pure.
 */
export function mergeConfigured(items, logged) {
  if (!logged.length) return items;
  return [...new Set([...logged, ...items.filter((i) => !/^job: Configured E2E \(/.test(i))])].sort();
}

/** One plan's answer for one failing spec. `plan` is null when it could not be read. */
function verdictOf(spec, kind, plan) {
  if (!plan) return 'unknown';
  const name = spec.split('/').pop();
  if (kind === 'configured') {
    const m = plan.configured;
    if (!m || typeof m !== 'object' || !Array.isArray(m.specs)) return 'no-selection';
    if (m.specs.includes(name)) return 'selected';
    if ((m.quarantined ?? []).includes(spec)) return 'quarantined';
    return 'not-selected';
  }
  // A full plan still leaves quarantined specs out of its shards, so the quarantine is read first.
  if ((plan.quarantined ?? []).includes(spec)) return 'quarantined';
  if (plan.mode === 'full') return 'full';
  if (plan.specs.includes(name)) return 'selected';
  return 'not-selected';
}

/**
 * Classify one failing spec against the original plans of the candidate culprits, NEWEST FIRST
 * (Rules A2 and A3). Pure.
 *
 * Offline: the newest candidate decides alone. Its merge group's tree is the failing commit (each
 * merge group holds every landing queued before it), so its plan is the last pre-merge check of
 * exactly what failed; an older candidate that ran the spec and passed was cleared by that pass and
 * explains nothing. not-selected there is a miss, an unread plan is unknown.
 *
 * Configured: the merge group skips the configured job, so each candidate was checked only on its
 * own pull request tree. Every candidate must have selected the spec for `selected`; one that read
 * and left it out makes a miss; then unknown (a plan unread), no-selection (before ci06), quarantined.
 * @param {string} spec repo-relative (`e2e/x.spec.ts`, `e2e/configured/x.spec.ts`) or a job item
 * @param {(object | null)[]} plans the candidates' printed plans, newest first, null where unread
 * @param {{ kind?: 'offline' | 'configured', flaky?: Set<string> }} [options]
 * @returns {{ spec: string, verdict: string, flake: boolean, answers: string[] }}
 */
export function classifyAgainst(spec, plans, { kind = 'offline', flaky = new Set() } = {}) {
  const flake = flaky.has(spec.split('/').pop());
  if (!isSpec(spec)) return { spec, verdict: 'not-a-spec', flake, answers: [] };
  const answers = plans.length ? plans.map((p) => verdictOf(spec, kind, p)) : ['unknown'];
  const named = (a) => (a === 'not-selected' ? 'miss' : a);
  const verdict = kind === 'offline'
    ? named(answers[0])
    : ['not-selected', 'unknown', 'no-selection', 'quarantined'].map(named).find((v) => answers.map(named).includes(v)) ?? 'selected';
  return { spec, verdict, flake, answers };
}

/**
 * The candidate plans a verdict needs, newest first (Rules A2 and A3). Offline the newest
 * candidate decides alone, so only its plan is read: an older one cannot change the verdict, and
 * reading it spent three calls per landing for nothing. Configured, every candidate's plan is
 * read, with a null for a range git could not read. When `read` throws BudgetSpent the plans read
 * so far are kept and `complete` is false.
 * @param {string[]} culprits newest first
 * @param {{ kind: 'offline' | 'configured', rangeRead: boolean, read: (sha: string) => object | null }} options
 * @returns {{ plans: (object | null)[], complete: boolean }}
 */
export function plansToJudge(culprits, { kind, rangeRead, read }) {
  const plans = [];
  for (const sha of kind === 'offline' ? culprits.slice(0, 1) : culprits) {
    try {
      plans.push(read(sha));
    } catch (e) {
      if (e instanceof BudgetSpent) return { plans, complete: false };
      throw e;
    }
  }
  return { plans: kind === 'offline' || rangeRead ? plans : [...plans, null], complete: true };
}

/**
 * One failing item's verdict from the plans read. Pure. When the budget cut the reads short, a
 * configured miss already found stands (one candidate that read the spec and left it out decides,
 * Rule A3) and a job item needs no plan; anything else is `unread`, never `unknown`.
 * @param {string} spec
 * @param {{ plans: (object | null)[], complete: boolean }} read from plansToJudge
 * @param {{ kind?: 'offline' | 'configured', flaky?: Set<string> }} [options]
 */
export function judge(spec, { plans, complete }, options = {}) {
  const row = classifyAgainst(spec, plans, options);
  if (complete || row.verdict === 'not-a-spec' || (options.kind === 'configured' && row.verdict === 'miss')) return row;
  return { ...row, verdict: 'unread' };
}

/**
 * Which failing specs each red run INTRODUCED. A red main stays red through the landings after it
 * until somebody fixes it, so a spec counts for the first run in which it fails after a run in
 * which it did not, and a run inherits the rest. Pure; `runs` oldest first. A run whose failure set
 * is unknown (`specs: null`) is skipped and keeps what came before, so the next red run is not
 * charged with failures it only inherited. A spec `excused` at a run passed on a rerun of that
 * commit (Rule RR7): the run still reports it, but the next run does not inherit it, so a later
 * failure of the same spec is introduced there and judged on its own.
 * @param {{ sha: string, conclusion: string, specs: string[] | null, excused?: Set<string> }[]} runs
 * @returns {{ sha: string, specs: string[] }[]}
 */
export function newlyFailing(runs) {
  let before = new Set();
  const out = [];
  for (const run of runs) {
    if (run.specs === null) continue;
    const now = new Set(run.specs ?? []);
    if (run.conclusion === 'failure') out.push({ sha: run.sha, specs: [...now].filter((s) => !before.has(s)) });
    before = new Set([...now].filter((s) => !run.excused?.has(s)));
  }
  return out;
}

/** ci.yml's in-run rerun of the specs its shards failed (scripts/e2e-retry.mjs). */
export const RETRY_JOB = 'E2E retry (failed specs, same commit)';
/** ci.yml's E2E shard jobs, and only those (not `Configured E2E n/m`). */
const SHARD_JOB = /^E2E \d+\/\d+ /;

/** The `specs` the retry job printed (`{"specs":[...],...}`), or null when there is no such line. Pure. */
export function retriedSpecs(log) {
  const line = String(log ?? '').split('\n').find((l) => l.includes('{"specs":'));
  if (!line) return null;
  try {
    const printed = JSON.parse(line.slice(line.indexOf('{"specs":')));
    return Array.isArray(printed.specs) ? new Set(printed.specs) : null;
  } catch {
    return null;
  }
}

/**
 * Rule RR2: the ci.yml spec items that passed the run's own retry on the same commit. Pure. Only a
 * spec a shard job annotated, that the retry printed among its `specs` (never `unreported`, a first
 * run), and only when the retry job concluded `success`.
 * @param {{ retry: { conclusion: string } | undefined, shardItems: string[], printed: Set<string> | null }} evidence
 */
export function retryPassed({ retry, shardItems, printed }) {
  if (retry?.conclusion !== 'success' || !printed) return new Set();
  return new Set(shardItems.filter((s) => isSpec(s) && printed.has(s)));
}

/**
 * Rule RR3: the configured specs whose every failing test passed on its retry in the same run
 * (`retries: 1`), as repo paths. Pure. Needs the `failing specs:` block (the exact list), no
 * passed annotation cap, and for each spec as many `##[error]<spec> - <title> (<statuses>)` lines
 * as block entries, every one ending `passed`. Entries are counted, not matched by title, because
 * titles can repeat.
 */
export function configuredRetryPassed(log) {
  const lines = verdictLines(log);
  if (lines.some((l) => CAP_PASSED.test(l))) return new Set();
  const start = lines.findIndex((l) => l === 'failing specs:');
  if (start < 0) return new Set();
  const entries = new Map();
  for (const line of lines.slice(start + 1)) {
    const m = SPEC_ENTRY.exec(line);
    if (!m) break;
    entries.set(m[1], (entries.get(m[1]) ?? 0) + 1);
  }
  const ends = new Map();
  for (const line of lines) {
    const m = ERROR_LINE.exec(line);
    if (!m) continue;
    const statuses = m[2].split(' then ');
    (ends.get(m[1]) ?? ends.set(m[1], []).get(m[1])).push(statuses.length > 1 && statuses.at(-1) === 'passed');
  }
  return new Set([...entries].filter(([name, n]) => ends.get(name)?.length === n && ends.get(name).every(Boolean)).map(([name]) => `e2e/configured/${name}`));
}

/**
 * Rule RR4: did another green run of the same workflow on the same commit run this spec? Pure.
 * Offline: its printed plan selected it (or was full) and did not quarantine it. Configured: a
 * run of the whole set, where at that commit the spec was neither an allowed skip nor quarantined.
 * Missing evidence (a null plan, an unread manifest) is no.
 * @param {string} spec
 * @param {{ kind: 'offline' | 'configured', plan?: object | null, allowedSkips?: Set<string> | null, quarantined?: Set<string> | null }} evidence
 */
export function ranElsewhere(spec, { kind, plan, allowedSkips, quarantined }) {
  const name = spec.split('/').pop();
  if (kind === 'configured') return !!allowedSkips && !!quarantined && !allowedSkips.has(name) && !quarantined.has(spec);
  // Only an offline shard spec: a catalog spec or a same-named file elsewhere is not what the shards ran.
  if (!plan || !/^e2e\/[^/]+\.spec\.ts$/.test(spec) || (plan.quarantined ?? []).includes(spec)) return false;
  return plan.mode === 'full' || plan.specs.includes(name);
}

/** Basenames of specs the quarantine store entered or released on or after `sinceIso`. */
export function flakyIn(store, sinceIso) {
  const out = new Set();
  for (const [spec, e] of Object.entries(store.specs ?? {})) if (e.since >= sinceIso) out.add(spec.split('/').pop());
  for (const [spec, e] of Object.entries(store.released ?? {})) if (e.last >= sinceIso) out.add(spec.split('/').pop());
  return out;
}

/** A spec file the selector reads: an offline or a configured spec. */
const SPEC_FILE = /^e2e\/(?:configured\/)?[^/]+\.spec\.ts$/;

/**
 * What a landing did to its specs' `covers:` protection (fix #2751 Rules R4 to R9). Pure; reads
 * through the injected callers. Each modified spec's covers at the parent are compared with its
 * covers at the landing, both read by the selector's own header reader, and expanded against the
 * files tracked at the landing: a file the old covers matched and the new ones do not has lost
 * that spec. A file only the parent had is no loss (a folder that moved). A deleted spec always
 * counts; an added one is additive and is not read. A spec that cannot be read or parsed is
 * `unreadable`, which resets: what the audit cannot evaluate, it never takes for additive.
 * @param {{ status: string, spec: string }[]} changed the landing's spec files and their `git diff --name-status` letters
 * @param {(spec: string) => string} before the spec's text at the parent (throws when unread)
 * @param {(spec: string) => string} after the spec's text at the landing (throws when unread)
 * @param {() => string[]} tree the files tracked at the landing (throws when unread); read at most once
 * @returns {{ deleted: string[], lost: { spec: string, files: string[] }[], unreadable: { spec: string, why: string }[] }}
 */
export function coverageChange({ changed, before, after, tree }) {
  const out = { deleted: [], lost: [], unreadable: [] };
  let files = null;
  for (const { status, spec } of changed) {
    if (status === 'D') { out.deleted.push(spec); continue; }
    if (status === 'A') continue; // added: additive, not read (R9); M and anything else is read
    try {
      const old = parseSpecHeader(before(spec), spec).covers;
      const now = parseSpecHeader(after(spec), spec).covers;
      // Covers lines are a union and each line is matched alone, so a spec that keeps every old
      // line as it was cannot lose a file; the tree is read only when one changed or went.
      const kept = new Set(now.map((l) => l.globs.join(',')));
      if (old.every((l) => kept.has(l.globs.join(',')))) continue;
      files ??= tree();
      const lost = files.filter((f) => old.some((l) => l.test(f)) && !now.some((l) => l.test(f)));
      if (lost.length) out.lost.push({ spec, files: lost });
    } catch (e) {
      out.unreadable.push({ spec, why: String(e?.message ?? e).split('\n')[0] });
    }
  }
  return out;
}

/**
 * Is one first-parent landing an audit reset (Rule A4; fix #2751 Rules R1 to R12)? Pure. Selector
 * code, a focus or critical line added or removed, a deleted spec, covers narrowed so a file loses
 * its spec, a spec that could not be evaluated, or a declared trailer.
 * @param {{ sha: string, date: string, files: string[], headerLines: string[], messages: string, covers?: ReturnType<typeof coverageChange> }} landing
 *   files: the landing's diff; headerLines: its added and removed spec lines (`+// focus`);
 *   messages: the commit messages it brought in; covers: what it did to covers protection. Without
 *   `covers` the change was not evaluated, and any covers line removed or changed resets.
 * @returns {{ sha: string, date: string, reason: string } | null}
 */
export function resetOf(landing) {
  const reasons = [];
  const code = landing.files.filter((f) => SELECTION_CODE.includes(f));
  if (code.length) reasons.push(`selector code: ${code.join(', ')}`);
  const membership = landing.headerLines.filter((l) => /^[+-]\s*\/\/+\s*(?:focus\s*$|critical\s*:)/.test(l));
  if (membership.length) reasons.push(`critical/shared membership: ${membership.length} header line(s) changed`);
  const covers = landing.covers;
  if (!covers) {
    // Not evaluated: a `covers:` line taken away (a changed line shows as removed and added) is
    // taken for narrowed protection. A line only added is additive and audited without a reset.
    const narrowed = landing.headerLines.filter((l) => /^-\s*\/\/+\s*covers?\s*:/.test(l));
    if (narrowed.length) reasons.push(`protection removed or changed: ${narrowed.length} covers line(s)`);
  } else {
    if (covers.deleted.length) reasons.push(`spec deleted: ${covers.deleted.join(', ')}`);
    for (const { spec, files } of covers.lost) reasons.push(`protection narrowed: ${spec} no longer covers ${files.length} file(s), e.g. ${files[0]}`);
    for (const { spec, why } of covers.unreadable) reasons.push(`protection removed or changed: ${spec} not evaluated (${why})`);
  }
  const trailers = [...String(landing.messages ?? '').matchAll(new RegExp(`^${RESET_TRAILER}:\\s*(.+)$`, 'gm'))].map((m) => m[1].trim());
  if (trailers.length) reasons.push(`declared: ${trailers.join('; ')}`);
  return reasons.length ? { sha: landing.sha, date: landing.date, reason: reasons.join(' | ') } : null;
}

/**
 * The latest reset on main's first-parent history, newest first (Rule A4). `git` is injected.
 * Returns `{ reset, read }`: `reset` null when none was found in the `landings` read, and `read`
 * false when the history could not be read (a shallow clone), which the status treats as unknown.
 */
export function latestReset({ ref = 'HEAD', landings = 400, git = gitIn } = {}) {
  let log;
  try {
    log = git('log', '--first-parent', `-${landings}`, '--format=%H %cI %P', ref).trim().split('\n').filter(Boolean);
  } catch {
    return { reset: null, read: false };
  }
  for (const line of log) {
    const [sha, date, parent] = line.split(' ');
    if (!parent) return { reset: null, read: false }; // the root, or a shallow boundary: history unread
    const files = git('diff', '--name-only', '--no-renames', parent, sha).split('\n').filter(Boolean);
    const specs = files.filter((f) => SPEC_FILE.test(f));
    const headerLines = specs.length ? git('diff', '--unified=0', parent, sha, '--', ...specs).split('\n').filter((l) => /^[+-](?![+-])/.test(l)) : [];
    const changed = specs.length
      ? git('diff', '--name-status', '--no-renames', parent, sha, '--', ...specs).split('\n').filter(Boolean).map((l) => { const [status, spec] = l.split('\t'); return { status, spec }; })
      : [];
    const covers = coverageChange({
      changed,
      before: (spec) => git('show', `${parent}:${spec}`),
      after: (spec) => git('show', `${sha}:${spec}`),
      tree: () => git('ls-tree', '-r', '--name-only', sha).split('\n').filter(Boolean),
    });
    const messages = git('log', '--format=%B', `${parent}..${sha}`);
    const reset = resetOf({ sha, date, files, headerLines, messages, covers });
    if (reset) return { reset, read: true };
  }
  return { reset: null, read: true };
}

/**
 * The audit's status (Rules A5 and Q5). Pure. `blocked` while any quarantine incident is open;
 * otherwise `misses` while a miss or unknown stands; `clean` only with none.
 * The days since the latest reset are reported, never read as qualification.
 */
export function auditStatus({ rows, incidents, reset, today }) {
  const misses = rows.filter((r) => r.verdict === 'miss');
  const unknown = rows.filter((r) => r.verdict === 'unknown');
  const unread = rows.filter((r) => r.verdict === 'unread');
  // Every incident is critical or affected protection out of the gate (Q1), and the runbook blocks
  // affected narrowing and expansion until it is back, so any open incident blocks.
  const blocking = incidents;
  const days = reset.reset ? Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(reset.reset.date.slice(0, 10) + 'T00:00:00Z')) / 86_400_000) : null;
  // A spent call budget leaves part of the window unjudged: never clean, and never `misses` alone,
  // which would read as a complete verdict.
  const status = blocking.length ? 'blocked' : unread.length ? 'incomplete' : misses.length || unknown.length || !reset.read ? 'misses' : 'clean';
  return { status, misses: misses.length, unknown: unknown.length, unread: unread.length, blocking: blocking.map((i) => i.spec), days };
}

/** The report text. Pure. `calls` is the budget, what was spent and why reads failed, `{ used, limit, failures? }`. */
export function summarize({ rows, status, reset, calls }) {
  const note = { miss: ' - add a covers line or a shared-set entry, and record the reset', unknown: ' - GitHub could not give the original plan: unexplained', unread: ' - not read: the call budget ran out first', 'passed-on-rerun': ' - failed, then passed on a rerun of the same commit: listed, not counted', quarantined: ' - a quarantined coverage gap (incident)', 'no-selection': ' - no pre-merge configured check existed then (before ci06)' };
  const r = reset.reset;
  const reruns = rows.filter((x) => x.verdict === 'passed-on-rerun').length;
  return [
    `### Selection miss audit: ${status.status}`,
    '',
    `${status.misses} miss(es) and ${status.unknown} unknown of ${rows.length} failing item(s) on ${new Set(rows.map((x) => x.runId)).size} red full run(s), each against its culprits' original plans.`,
    ...(reruns ? [`${reruns} of them failed and then passed on a rerun of the same commit: listed, not counted (owner decision 2026-12-13).`] : []),
    ...(!status.unread && calls ? [`Read in full: ${calls.used} of a budget of ${calls.limit} call(s).`] : []),
    ...(status.unread ? [`Incomplete: the call budget${calls ? ` of ${calls.limit}` : ''} ran out${calls ? ` after ${calls.used} call(s)` : ''}, so ${incompleteWhat(rows)} were left unread. This is no verdict on them: rerun with a larger --calls or a shorter --days.`] : []),
    ...(calls?.failures?.length ? [`${calls.failures.length} GitHub read(s) failed, and what they held counts as no evidence. The first: ${calls.failures[0]}`] : []),
    r ? `Latest audit reset: ${r.sha.slice(0, 9)} at ${r.date} (${r.reason}); ${status.days} day(s) since. Days are reported, not read as qualification.` : reset.read ? 'No audit reset in the history read.' : 'History unread (shallow clone?): the latest reset is unknown, so the audit is not clean.',
    status.blocking.length ? `Blocked by ${status.blocking.length} open quarantine incident(s): ${status.blocking.join(', ')}. No narrowing or expansion until they are back in the blocking gate.` : 'No open quarantine incident.',
    '',
    '| Red run | Workflow | Failing spec | Culprit landings | Against the original plans |',
    '|---|---|---|---|---|',
    ...rows.map((x) => `| ${x.runId} | ${x.workflow} | \`${x.spec}\` | ${x.culprits.map((c) => c.slice(0, 9)).join(' ')} | ${x.verdict}${x.flake ? ' (flake: investigate)' : ''}${note[x.verdict] ?? ''} |`),
    '',
    'Zero misses is evidence for the per-change plan, not proof of completeness; the full runs on main stay.',
    '',
  ].join('\n');
}

/** What a spent budget left unread, in words. Pure. */
function incompleteWhat(rows) {
  const unread = rows.filter((r) => r.verdict === 'unread');
  const lists = unread.filter((r) => r.runId === '-').map((r) => `the ${r.workflow} runs list`);
  const sets = unread.filter((r) => r.runId !== '-' && r.spec === SET_UNREAD).length;
  const specs = unread.filter((r) => r.runId !== '-' && r.spec !== SET_UNREAD).length;
  const parts = [...lists, ...(sets ? [`${sets} red run failure set(s)`] : []), ...(specs ? [`${specs} failing item(s)`] : [])];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('');
}

/** `gh api` for the audit: a failed call throws, so an unread answer is `unknown`, never "nothing red". */
export const ghStrict = (args, { raw = false } = {}) => ghJsonLines(args, { strict: true, raw });

/**
 * The refusal of a spent call budget. It is not an unreadable answer: a caller that turns failed
 * reads into `unknown` lets this one through, so the run reports itself incomplete instead.
 */
export class BudgetSpent extends Error {
  constructor(limit) {
    super(`call budget of ${limit} spent`);
    this.name = 'BudgetSpent';
  }
}

/**
 * A gh caller that refuses past its call budget. The runbook bounds a collection pass at 100 calls
 * and the CLI's default is 100; a whole 14-day window needs more (THE BUDGET, above), which the
 * cicd-followup budget fix (#3445) documents as `--calls 1000` rather than several resumed passes.
 */
export function budgetedGh(limit, gh = ghStrict) {
  let used = 0;
  const failures = [];
  const call = (args, options) => {
    if (used >= limit) throw new BudgetSpent(limit);
    used += 1;
    try {
      return gh(args, options);
    } catch (e) {
      failures.push(String(e?.message ?? e));
      throw e;
    }
  };
  call.used = () => used;
  /** Why each refused read failed. The verdicts only say `unknown`, which cannot name the cause. */
  call.failures = () => failures;
  call.limit = limit;
  return call;
}

/**
 * The plan a CI run printed for a commit, or null. Three calls at most. The offline question reads
 * the landing's merge-group run (the merge group's commit is the landed commit); the configured
 * question reads the pull request's run on its head, because the merge group skips the configured
 * job and only the pull request ran that selection.
 */
export function originalPlanOf(sha, { repo, gh, rawLog, event = 'merge_group' }) {
  if (!sha) return null;
  try {
    // Runs come newest first: the first is the last run on that commit.
    const run = gh([`repos/${repo}/actions/runs?head_sha=${sha}&event=${event}&per_page=20`, '--jq', '.workflow_runs[] | select(.path == ".github/workflows/ci.yml") | .id'])[0];
    return run ? printedPlanOf(run, { repo, gh, rawLog }) : null;
  } catch (e) {
    if (e instanceof BudgetSpent) throw e; // not read is not unreadable
    return null;
  }
}

/** The plan one ci.yml run printed in its `E2E plan` job, or null. Two calls; BudgetSpent passes through. */
export function printedPlanOf(run, { repo, gh, rawLog }) {
  try {
    const job = gh([`repos/${repo}/actions/runs/${run}/jobs?per_page=100`, '--jq', '.jobs[] | select(.name == "E2E plan") | .id'])[0];
    return job ? parsePrintedPlan(rawLog(job)) : null;
  } catch (e) {
    if (e instanceof BudgetSpent) throw e;
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (flag, dflt) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : dflt; };
  const reset = latestReset({ ref: value('--ref', 'HEAD'), landings: Number(value('--landings', 400)) });
  if (args[0] === 'resets') {
    if (args.includes('--json')) console.log(JSON.stringify(reset));
    else console.log(reset.reset ? `latest reset ${reset.reset.sha} ${reset.reset.date}: ${reset.reset.reason}` : reset.read ? 'no reset in the history read' : 'history unread');
    process.exit(reset.read ? 0 : 1);
  }
  const days = Number(value('--days', 7));
  const { repo } = resolveRepo();
  if (!repo) {
    console.error('e2e-selection-misses: cannot resolve the repository (GH_REPO or the origin remote).');
    process.exit(2);
  }
  const gh = budgetedGh(Number(value('--calls', 100)));
  const rawLog = (job) => gh([`repos/${repo}/actions/jobs/${job}/logs`], { raw: true });
  // `--before <days>` moves the window back, so older history is replayed in further bounded passes.
  const until = Date.now() - Number(value('--before', 0)) * 86_400_000;
  const since = until - days * 86_400_000;
  const sinceIso = new Date(since).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const store = readStore();
  // The configured verdict's allowed skips: a skip listed there is clean, never a failing item.
  const allowedSkips = skipsIn(readFileSync(path.join(ROOT, 'e2e', 'configured', 'expected-run.json'), 'utf8'));
  const flaky = flakyIn(store, sinceIso);
  const incidents = quarantineIncidents(store, { ...(await loadIncidentContext()), today });
  const plans = new Map();
  const planOf = (sha, event) => {
    const key = `${event}:${sha}`;
    if (!plans.has(key)) plans.set(key, originalPlanOf(sha, { repo, gh, rawLog, event }));
    return plans.get(key);
  };
  const git = gitIn;
  // The configured question reads the pull request's own run: its head is the landing's second parent.
  const prHeadOf = (sha) => {
    try { return git('rev-parse', '--verify', '--quiet', `${sha}^2`).trim() || null; } catch { return null; }
  };
  // Runs before the window are context, not judged: the run before the first judged one says what
  // was already red and where the first candidate range starts.
  const CONTEXT_DAYS = 2;
  const listFrom = since - CONTEXT_DAYS * 86_400_000;
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const rows = [];
  const only = value('--workflow', null); // replay one workflow alone (a bounded re-read)
  for (const [workflow, kind] of [['ci.yml', 'offline'], ['configured-suite.yml', 'configured']].filter(([w]) => !only || w === only)) {
    let all = [];
    try {
      for (let page = 1; page <= 5; page++) {
        const got = gh([`repos/${repo}/actions/workflows/${workflow}/runs?branch=main&event=push&status=completed&created=${day(listFrom)}..${day(until)}&per_page=100&page=${page}`, '--jq', '.workflow_runs[] | {id, head_sha, conclusion, created_at}']);
        all.push(...got);
        if (got.length < 100) break;
        if (page === 5) throw new Error('more than 500 runs in the window: cut short');
      }
    } catch (e) {
      const spent = e instanceof BudgetSpent;
      console.error(`e2e-selection-misses: ${workflow} runs unread (${String(e?.message ?? e).split('\n')[0]}) - ${spent ? 'the audit is incomplete' : 'counted as unknown'}.`);
      rows.push({ runId: '-', workflow, spec: `job: ${workflow} runs unread`, verdict: spent ? 'unread' : 'unknown', flake: false, culprits: [] });
      continue;
    }
    all = all.filter((r) => r?.id && (r.conclusion === 'failure' || r.conclusion === 'success') && Date.parse(r.created_at) >= listFrom && Date.parse(r.created_at) < until)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const judged = (r) => Date.parse(r.created_at) >= since;
    const red = all.filter((r) => r.conclusion === 'failure' && judged(r));
    measured.optional(red.length, `red ${workflow} runs on main in the window`, 'a week with no red main run has nothing to replay');
    // Red context runs need their failure sets too, so an inherited failure is not charged to the
    // first judged run. Job items stay: a failing job that annotated no spec (a build step, a lost
    // shard) is listed as `not-a-spec` rather than dropped. A configured run's specs come from its
    // verdict job's log. A red run with no item at all was not read.
    // Only the last context run says what was already red when the window opens; earlier red
    // context runs are skipped (`null`), so their reads do not spend the budget.
    const firstJudged = all.findIndex(judged);
    const lastContext = firstJudged > 0 ? all[firstJudged - 1] : null;
    // A run's failing items, or the verdict of a set not read: `unknown` when GitHub could not give
    // it, `unread` when the budget ran out first. Beside it, what the run's own retry showed
    // passing on its commit (Rules RR2, RR3) and the spec items whose retry evidence the budget
    // stopped (RR9).
    const failing = new Map();
    const excused = new Map();
    const unreadAt = new Map();
    for (const r of all.filter((x) => x.conclusion === 'failure' && (judged(x) || x === lastContext))) {
      excused.set(r.id, new Set());
      unreadAt.set(r.id, new Set());
      try {
        // The run's jobs are listed once: the failure set, the configured verdict job and the retry
        // evidence read the same list, and each job's annotations are read once.
        const jobs = gh([`repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`, '--jq', '.jobs[] | {id, name, conclusion}']);
        const notes = new Map();
        const annotations = (id) => (notes.has(id) ? notes.get(id) : notes.set(id, gh([`repos/${repo}/check-runs/${id}/annotations?per_page=100`, '--jq', '.[] | {path, annotation_level}'])).get(id));
        let { items } = failureSet(jobs, annotations);
        // The verdict annotates at most a few specs; its log's failure set names all of them, so
        // a configured run always reads it and merges the two.
        if (kind === 'configured') {
          const job = jobs.find((j) => String(j?.name ?? '').startsWith('Configured E2E ('))?.id;
          const log = job ? rawLog(job) : '';
          items = mergeConfigured(items, job ? configuredFailures(log, { allowedSkips }) : []);
          for (const spec of configuredRetryPassed(log)) if (items.includes(spec)) excused.get(r.id).add(spec);
        } else {
          const retry = jobs.find((j) => j?.name === RETRY_JOB);
          const shardItems = retry?.conclusion === 'success' ? failureSet(jobs.filter((j) => SHARD_JOB.test(String(j?.name ?? ''))), annotations).items.filter(isSpec) : [];
          try {
            const printed = shardItems.length ? retriedSpecs(rawLog(retry.id)) : null;
            for (const spec of retryPassed({ retry, shardItems, printed })) excused.get(r.id).add(spec);
          } catch (e) {
            // A retry log GitHub will not give is no evidence (RR8); a spent budget is not read (RR9).
            if (e instanceof BudgetSpent) for (const spec of shardItems) unreadAt.get(r.id).add(spec);
          }
        }
        failing.set(r.id, items.length ? items : 'unknown');
      } catch (e) { failing.set(r.id, e instanceof BudgetSpent ? 'unread' : 'unknown'); }
    }
    const setOf = (r) => { const f = failing.get(r.id); return Array.isArray(f) ? f : null; };
    // Rule RR4: another green run of this workflow on the commit that ran the spec. Read only for a
    // spec the run's own retry did not excuse (RR6): the runs on the commit once per run, a ci.yml
    // run's plan once per run, a commit's configured manifest and quarantine store once per commit.
    const others = new Map();
    const otherPlans = new Map();
    const manifests = new Map();
    const othersOf = (r) => {
      if (!others.has(r.head_sha)) {
        let got = null;
        try {
          const list = gh([`repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${r.head_sha}&status=completed&per_page=100`, '--jq', '.workflow_runs[] | {id, event, conclusion}']);
          got = list.length < 100 ? list.filter((o) => o?.conclusion === 'success') : null; // 100: maybe cut short
        } catch (e) { if (e instanceof BudgetSpent) throw e; }
        others.set(r.head_sha, got);
      }
      return (others.get(r.head_sha) ?? []).filter((o) => o?.id !== r.id);
    };
    const manifestAt = (sha) => {
      if (!manifests.has(sha)) {
        let got = { allowedSkips: null, quarantined: null };
        try {
          got = {
            allowedSkips: skipsIn(git('show', `${sha}:e2e/configured/expected-run.json`)),
            quarantined: new Set(Object.keys(JSON.parse(git('show', `${sha}:e2e/quarantine.json`)).specs ?? {})),
          };
        } catch { /* unreadable: no evidence */ }
        manifests.set(sha, got);
      }
      return manifests.get(sha);
    };
    const passedElsewhere = (r, spec) => (kind === 'configured'
      ? othersOf(r).some((o) => ['push', 'schedule', 'workflow_dispatch'].includes(o.event)) && ranElsewhere(spec, { kind, ...manifestAt(r.head_sha) })
      : othersOf(r).some((o) => {
        // A pull_request run tests a merge ref, not the commit; these three test the commit itself.
        if (!['push', 'merge_group', 'workflow_dispatch'].includes(o.event)) return false;
        if (!otherPlans.has(o.id)) otherPlans.set(o.id, printedPlanOf(o.id, { repo, gh, rawLog }));
        return ranElsewhere(spec, { kind, plan: otherPlans.get(o.id) });
      }));
    const asRuns = () => all.map((r) => ({ sha: r.head_sha, conclusion: r.conclusion, specs: r.conclusion === 'success' ? [] : setOf(r), excused: excused.get(r.id) }));
    // An excusal takes the spec out of the run's set (RR7), which can make a later run introduce
    // it; that run's evidence is read in turn, until nothing changes. Each run and spec is read once.
    // RR4 is read for what a judged run introduces, and for a spec it inherits only when the next
    // run with a read set fails it too: only then can an excusal change what is judged. The last
    // context run's items are all read, since each one decides what the first judged run inherits.
    const asked = new Set();
    const withSets = all.filter((r) => r.conclusion === 'success' || setOf(r));
    const nextOf = new Map(withSets.map((r, i) => [r, withSets[i + 1]]));
    const nextFails = (r, spec) => { const next = nextOf.get(r); return !!next && next.conclusion === 'failure' && setOf(next).includes(spec); };
    let introduced;
    for (;;) {
      introduced = new Map(newlyFailing(asRuns()).map((x) => [x.sha, x.specs]));
      let changed = false;
      for (const r of [lastContext, ...red].filter((x) => x && setOf(x))) {
        const fresh = introduced.get(r.head_sha) ?? [];
        const want = r === lastContext ? setOf(r) : setOf(r).filter((x) => fresh.includes(x) || nextFails(r, x));
        for (const spec of want.filter((x) => isSpec(x) && !excused.get(r.id).has(x) && !unreadAt.get(r.id).has(x))) {
          if (asked.has(`${r.id}:${spec}`)) continue;
          asked.add(`${r.id}:${spec}`);
          try {
            if (passedElsewhere(r, spec)) { excused.get(r.id).add(spec); changed = true; }
          } catch (e) {
            if (!(e instanceof BudgetSpent)) throw e;
            unreadAt.get(r.id).add(spec);
          }
        }
      }
      if (!changed) break;
    }
    // Rerun evidence the budget stopped on a spec no judged row will carry (any item of the last
    // context run, a spec a judged run only inherits) still decides what a later run is charged
    // with, so it is listed as unread too: the window is then incomplete, never clean.
    for (const r of [lastContext, ...red].filter((x) => x && setOf(x))) {
      const carried = r === lastContext ? [] : introduced.get(r.head_sha) ?? [];
      for (const spec of unreadAt.get(r.id)) if (!carried.includes(spec)) rows.push({ runId: r.id, workflow, spec, verdict: 'unread', flake: false, culprits: [] });
    }
    for (const run of red) {
      const set = failing.get(run.id);
      if (!Array.isArray(set)) {
        rows.push({ runId: run.id, workflow, spec: SET_UNREAD, verdict: set, flake: false, culprits: [run.head_sha] });
        continue;
      }
      const specs = introduced.get(run.head_sha) ?? [];
      if (specs.length === 0) continue;
      const previous = all[all.indexOf(run) - 1];
      // The candidates: every first-parent landing since the previous completed run. With no
      // previous run in reach, or a range git cannot read even after fetching both ends, the
      // candidates are unknown: a null plan joins them and nothing short of `selected` comes of it.
      let culprits = [run.head_sha];
      let rangeRead = false;
      if (previous) {
        const range = () => git('rev-list', '--first-parent', `${previous.head_sha}..${run.head_sha}`).split('\n').filter(Boolean);
        try { culprits = range(); rangeRead = true; } catch {
          try { git('fetch', '--quiet', 'origin', previous.head_sha, run.head_sha); culprits = range(); rangeRead = true; } catch { /* unread: below */ }
        }
      }
      // A red run on the commit the previous green run already had (a re-run on main) has an empty
      // range; its candidate is that commit itself. rev-list lists newest first, and the newest is
      // the failing commit, so an unread older range changes only the configured answer.
      if (culprits.length === 0) culprits = [run.head_sha];
      const read = (sha) => (kind === 'configured' ? planOf(prHeadOf(sha), 'pull_request') : planOf(sha, 'merge_group'));
      // A spec that passed on a rerun of its commit, or whose rerun evidence the budget stopped,
      // needs no plan; job items are judged without one. Plans are read only for the rest.
      const rerun = excused.get(run.id);
      const stopped = unreadAt.get(run.id);
      const toJudge = specs.filter((x) => isSpec(x) && !rerun.has(x) && !stopped.has(x));
      const got = toJudge.length ? plansToJudge(culprits, { kind, rangeRead, read }) : { plans: [], complete: true };
      for (const spec of specs) {
        const row = rerun.has(spec) ? { spec, verdict: 'passed-on-rerun', flake: true, answers: [] }
          : stopped.has(spec) ? { spec, verdict: 'unread', flake: flaky.has(spec.split('/').pop()), answers: [] }
            : judge(spec, got, { kind, flaky });
        rows.push({ ...row, runId: run.id, workflow, culprits });
      }
    }
  }
  const status = auditStatus({ rows, incidents, reset, today });
  const text = summarize({ rows, status, reset, calls: { used: gh.used(), limit: gh.limit, failures: gh.failures() } });
  if (args.includes('--json')) console.log(JSON.stringify({ days, status, reset, rows, calls: gh.used(), budget: gh.limit, failures: gh.failures() }, null, 1));
  else console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (!args.includes('--json') && status.unread) console.log(`::warning title=Selection audit incomplete::the call budget of ${gh.limit} ran out after ${gh.used()} call(s); ${status.unread} item(s) were not read.`);
  for (const m of args.includes('--json') ? [] : rows.filter((x) => x.verdict === 'miss' || x.verdict === 'unknown')) {
    console.log(`::warning title=Selection ${m.verdict}::${m.spec} failed on main (run ${m.runId}) and its culprits' original plans did not select it${m.verdict === 'unknown' ? ' (a plan was unreadable)' : ''}.`);
  }
}
