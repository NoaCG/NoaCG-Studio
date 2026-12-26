#!/usr/bin/env node
// gate: workflow ci.yml
// guards: scripts/e2e-durations.json, scripts/growth-ceilings.json, e2e/**, docs/work-specs/**/spec.md, .github/workflows/**, scripts/configured-shards.mjs
// THE CAPACITY LINE - how much of the full E2E run's envelope the suite uses, and whether THIS
// change may add to it (docs/work-specs/e2e-suite-budget/spec.md, decisions 1-3).
//
//   node scripts/e2e-capacity.mjs                               # usage today, from the table
//   node scripts/e2e-capacity.mjs --changed <base>              # ...with this change's spec files
//   node scripts/e2e-capacity.mjs --changed <base> --report <merged.json>   # ...measured from the run
//   flags: --github-output (write capacity=ok|warn|refuse and capacity_reason), --summary <file>
//          (append a markdown summary), --today YYYY-MM-DD (exception expiry, tests),
//          --growth <growth-report.json> (the latest weekly growth report; the D7 tiers below)
//
// THE GROWTH TIERS (docs/work-specs/cicd-improvement/spec.md D7, scripts/growth-controls.mjs).
// Beside the table line, the same verdict judges what the change adds to each of the four frozen
// tiers (offline, backend, graphics, fixed overhead), each alone, against the latest weekly
// report's measurement; whether the durations table is past its 8-day bound (a warning: weaker
// evidence never makes the gate stricter, land-2 rule B1); whether the change moves that table's date
// without a newer recording; and whether the change edits the frozen ceilings or removes
// or renews an exception without a measured repayment. There is no aggregate gate.
//
// WHY A LINE AND NOT A COUNT. The offline suite grew from 115 to 169 measured minutes in the three
// weeks to 2026-10-11, almost all of it new spec files, and the full run on main lost a shard at
// the 20-minute cap on 70 of 153 runs in one week and 49 of 121 the next. Nothing said "this is
// nearly full" before a shard said it by dying. The number the packer already lives by -
// table-minutes of the suite on disk against runners x budgetMinutes - is the one to watch, and
// this script watches it on every pull request and merge group.
//
// THE ENVELOPE IS FIXED, NOT DERIVED FROM THE SHARD COUNT. `MAX_SHARDS` in e2e-affected.mjs may
// follow the table so a full run fits its cap; MAIN_RUNNERS here is the BUDGET LINE - the share
// of the account's twenty concurrent runners a full run is budgeted, in runners' worth of
// table-minutes - and raising it is a reviewed decision that cites the measured peak concurrency
// (evidence/cost-and-growth.md: the account sat at exactly twenty running jobs for 17% of all busy
// time). It is not the count a full run holds: since 2026-10-17 a full run holds MAX_SHARDS (15)
// runners against a budget of 13, because the packer places whole files and keeps a margin for
// the slowest runner, which this fluid-fill line does not see; the line itself reads 98%. A shard
// count that creeps up must not quietly raise the budget, so the two constants are separate on
// purpose.
//
// WHAT IT REFUSES, AND WHAT IT CANNOT. Above HARD_SHARE a change that ADDS measured spec-minutes
// needs an exception line in a work spec (format below), with the spec file, the minutes, what it
// protects and an expiry at most 30 days out. Below WARN_SHARE it says nothing; between the two
// it warns. A change that adds no spec minutes is never refused, whoever made it, so there is no
// bot exemption to grant or abuse. Only a NEW spec file is growth worth that decision: an edit to
// a spec file that already exists is never refused, however its minutes move (an unmeasured one
// is still priced and its minutes still show in the usage line and the summary, so real growth
// stays visible; the weekly refresh and report carry it from there). What it cannot see is a
// spec made slower without being edited (shared code): that drift arrives in the weekly refresh pull request (e2e-durations.mjs), which
// prints the same usage line; and a shard that uploaded no report leaves its specs unmeasured,
// which counts them at the suite's p90 rather than the median so a partial report cannot flatter a
// change.
//
// Exceptions live in the pull request's own work spec, under a `## Budget exceptions` heading:
//
//   - e2e/editor-foo.spec.ts: 3.4 min, protects the saved graphic reopening as it was, expires 2026-11-10
//
// Such a line clears the table line only. Above the offline TIER's line the spec needs an offline
// exception in growth-ceilings.json instead: the two lists are one scope with one exception at a
// time (Rule X5), so file the one whose line the change would cross.
//
// An automatic repair never writes one (root/auto-fix rule); a reviewer reads it like any claim.
//
// A COST CEILING NEVER BLOCKS A LANDING (owner, 2026-11-12; land-2c). Where everything above would
// refuse a change for its cost (the table line, a tier line, a confirmed stop), the verdict is
// `repay`: the change lands, the CI gate prints `Repay (<tier>): <cost>`, and post-land records it
// as one dated repayment item per tier for the owner (scripts/capacity-repay.mjs). Only a refusal
// of the records (an unreviewed ceilings revision, a ledger or exception-record error) or of the
// change's own evidence (a diff that cannot be read) still refuses.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { planMinutes } from './e2e-affected.mjs';
import { budgetMinutes, minutesByFile, readTable, specFilesOnDisk } from './e2e-durations.mjs';
import { JOB_TIERS_FILE, TIERS, assessTiers, ceilingsRevision, exceptionStatus, knownCovers, ledgerChanges, needsRevision, newExceptionProblems, priceAdditions, receiptAfter, reportCadence, summarizeTiers, tableDateProblem, tableFreshness, tierMapMoves } from './growth-controls.mjs';
import { withRetries } from './gh-retry.mjs';
import { measured } from './measured.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Runners one full main run may hold; see the header before changing it.
 *
 * 11 -> 13 on 2026-10-17, with MAX_SHARDS, because the 11 was sized on a table that read 10%
 * light: recorded from one run, it priced specs measured on fast runners as if every runner were
 * fast (scripts/e2e-durations.mjs header). At the slow-runner percentile the suite is 183.3
 * table-minutes, 101% of eleven runners - it had not fitted for days, which 32 of the 55 full
 * main runs from 2026-10-15 04:00 to 2026-10-17 04:00 showed by losing a shard at the cap. Against the twenty-job ceiling: the
 * full run's shards hold about the same slot-minutes as before (the same tests split thinner, plus
 * ~0.5 per added shard), two more slots for two to three fewer minutes. A main run's own peak was
 * 11, 13 and 14 concurrent jobs on runs 38986504813, 38990305985 and 38997059058 (the shards
 * start after build, factory and the Vercel wait have mostly finished), so 13-16 from now on.
 * This restores the fit; it is not the long-term answer the suite budget spec asks for
 * (docs/work-specs/e2e-suite-budget/spec.md), which is holding and then cutting the minutes.
 *
 * HELD AT 13 when MAX_SHARDS went to 15, later on 2026-10-17 (#1405). The suite is 209.9
 * table-minutes once the save-transaction matrix is measured (26.7 minutes the table had never
 * seen: scripts/e2e-affected.mjs MAX_SHARDS), which is 98% of thirteen runners. That reading is
 * true - the suite grew by a shard and a half in two editor repairs - and the budget spec's
 * decision 1 is that the shard count may follow the table and the envelope does not. So every
 * pull request is warned, one that adds measured minutes needs an exception, and the minutes
 * are cut or the envelope is raised by a decision that cites the twenty-job ceiling, not here.
 */
export const MAIN_RUNNERS = 13;
/** Usage above which every pull request is warned. */
export const WARN_SHARE = 0.85;
/** Usage above which added spec-minutes need a recorded, expiring exception. */
export const HARD_SHARE = 0.95;
/** The longest an exception may run; a longer need is a decision, not an exception. */
export const EXCEPTION_MAX_DAYS = 30;

/** Table-minutes one full run may carry: the envelope. */
export function capacityMinutes(table = readTable()) {
  return MAIN_RUNNERS * budgetMinutes(table);
}

const sorted = (values) => [...values].sort((a, b) => a - b);
const percentile = (values, p) => (values.length ? sorted(values)[Math.min(values.length - 1, Math.floor(p * values.length))] : 0);

/**
 * Parse the `## Budget exceptions` section of one work spec's markdown.
 * @returns {{ spec: string, minutes: number, protects: string, expires: string }[]}
 */
export function parseExceptions(markdown) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Budget exceptions\s*$/i.test(l));
  if (start < 0) return [];
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    const m = /^-\s+`?(e2e\/[^\s:`]+\.spec\.ts)`?:\s*([\d.]+)\s*min,\s*(.+?)(?:,\s*repaid\s+([\d.]+)\s*min\s+in\s+run\s+(\d+)(?:\s+on\s+(\d{4}-\d{2}-\d{2}))?)?,\s*expires\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line.trim());
    if (m) out.push({ spec: m[1], minutes: Number(m[2]), protects: m[3].trim(), expires: m[7], ...(m[4] ? { repaid: { minutes: Number(m[4]), runs: [m[5]], measuredAt: m[6] ?? null } } : {}) });
  }
  return out;
}

/** Every exception in every work spec on disk. */
export function readExceptions(root = ROOT) {
  const dir = path.join(root, 'docs', 'work-specs');
  if (!existsSync(dir)) return [];
  const out = [];
  for (const folder of readdirSync(dir, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const file = path.join(dir, folder.name, 'spec.md');
    if (!existsSync(file)) continue;
    for (const e of parseExceptions(readFileSync(file, 'utf8'))) out.push({ ...e, from: `docs/work-specs/${folder.name}/spec.md` });
  }
  return out;
}

/**
 * What a change does to the offline exceptions, against its base. The offline tier is one scope
 * (Rule X5): the work-spec lines and the `growth-ceilings.json` exceptions filed under the offline
 * tier. Lines stay on record after they expire (append-only). The lines a change adds are one
 * exception that starts the day it is judged; it, or a new offline entry in `growth-ceilings.json`
 * (`newEntries`), is judged against every earlier offline exception (`base` lines and
 * `baseEntries`) as Rules X3 and X4 judge the ledger. A line records no start, so its expiry
 * stands for it. A later line carries a dated receipt:
 * `, repaid <minutes> min in run <run id> on <YYYY-MM-DD>` before `expires`.
 */
export function offlineExceptionChanges(base, head, { today, baseEntries = [], newEntries = [] } = {}) {
  const key = (e) => `${e.from}|${e.spec}|${e.minutes}|${e.expires}`;
  const day = (s) => Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`);
  const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : 'an unreadable date');
  const baseKeys = new Set(base.map(key));
  const headKeys = new Set(head.map(key));
  const problems = [];
  for (const e of base) if (!headKeys.has(key(e))) problems.push(`the budget exception for ${e.spec} in ${e.from} (expires ${e.expires}) was removed or moved: exception lines stay on record after they expire`);
  const lines = head.filter((e) => !baseKeys.has(key(e)));
  // A new line starts the day it is judged and runs at most 30 days from it (Rule X5).
  for (const e of lines) if (!(day(e.expires) >= day(today) && day(e.expires) - day(today) <= EXCEPTION_MAX_DAYS * 86_400_000)) problems.push(`the new budget exception for ${e.spec} expires ${e.expires}: a new line starts today (${today}) and runs at most ${EXCEPTION_MAX_DAYS} days`);
  if (lines.length && newEntries.length) problems.push(`this change adds offline lines and the offline exception ${newEntries.map((x) => x.id).join(', ')} in growth-ceilings.json: the offline tier is one scope with one exception at a time`);
  const earlier = [...base.map((b) => ({ start: b.expires, expires: b.expires })), ...baseEntries.map((x) => ({ start: x.from, expires: x.expires }))];
  if (!earlier.length) return problems;
  const latest = Math.max(...earlier.map((x) => day(x.start)));
  const last = Math.max(...earlier.map((x) => day(x.expires)));
  for (const e of lines) if (!receiptAfter(e.repaid, latest, day(today))) problems.push(`the new budget exception for ${e.spec} is not the first offline exception and has no measured repayment receipt dated between ${iso(latest)} and today (\`, repaid <minutes> min in run <id> on <date>\`)`);
  if (lines.length && !(day(today) > last)) problems.push(`the new offline budget exception starts ${today}, while an earlier offline exception runs to ${iso(last)}: one active exception per tier`);
  for (const x of newEntries) {
    if (!receiptAfter(x.repaid, latest, Math.min(day(x.from), day(today)))) problems.push(`the offline exception ${x.id} is not the first offline exception and has no measured repayment receipt measured between ${iso(latest)} and its start, and no later than today (${today})`);
    if (!(day(x.from) > last)) problems.push(`the offline exception ${x.id} starts ${x.from}, while an earlier offline exception runs to ${iso(last)}: one active exception per tier`);
  }
  return problems;
}

/** An exception covers a spec today if it names it, has not expired, and does not run too long. */
export function exceptionFor(exceptions, spec, today) {
  const name = spec.split('/').pop();
  const t = Date.parse(`${today}T00:00:00Z`);
  return exceptions.find((e) => {
    if (e.spec.split('/').pop() !== name) return false;
    const exp = Date.parse(`${e.expires}T00:00:00Z`);
    return Number.isFinite(exp) && exp >= t && exp - t <= EXCEPTION_MAX_DAYS * 86_400_000;
  });
}

/**
 * The assessment. Pure.
 *
 * `changed` are the spec files (basenames) this change adds or edits; `edited` are those of them
 * that already existed at the base, which are priced and shown but never counted as added minutes,
 * so never refused; `measured` is a basename -> minutes map from the run's own report, when there
 * is one. A changed spec with no table entry
 * and no measurement counts at the median before a run and at the p90 once a report exists but
 * omits it (the shard that carried it died).
 */
export function assess({ table = readTable(), suite = specFilesOnDisk(), changed = [], edited = [], measured = null, exceptions = [], today = new Date().toISOString().slice(0, 10) } = {}) {
  const minutes = { ...table.minutes };
  const values = Object.values(table.minutes);
  const median = percentile(values, 0.5);
  const p90 = percentile(values, 0.9);
  const capacity = capacityMinutes(table);
  const changedSet = new Set(changed.map((f) => f.split('/').pop()));
  const editedSet = new Set(edited.map((f) => f.split('/').pop()));
  // Before = the suite as the table knows it: a changed spec the table has measured counts at
  // its table value, a spec this change adds is not there yet.
  const before = planMinutes({ mode: 'full', specs: [] }, table, suite.filter((f) => !(changedSet.has(f) && !editedSet.has(f) && table.minutes[f] === undefined)));
  const details = [];
  for (const name of changedSet) {
    if (!suite.includes(name)) continue; // deleted by this change
    const was = table.minutes[name];
    let now;
    let how;
    if (measured && measured[name] !== undefined) { now = measured[name]; how = 'measured in this run'; }
    else if (measured) { now = Math.max(was ?? 0, p90); how = 'not in this run\'s report - counted at the suite p90'; }
    else if (was !== undefined) { now = was; how = 'table'; }
    else { now = median; how = 'unmeasured - estimated at the median until the run reports'; }
    minutes[name] = now;
    const delta = now - (was ?? 0);
    // An edit to a spec that already exists is never growth worth a refusal (owner, 2026-11-12):
    // its minutes are priced and shown, and count as added nothing.
    const edit = editedSet.has(name);
    details.push({ spec: name, was: was ?? null, now, delta, adds: edit ? 0 : Math.max(0, delta), how: edit ? `${how}; an edit to an existing spec, never refused` : how, exception: exceptionFor(exceptions, name, today) ?? null });
  }
  const after = planMinutes({ mode: 'full', specs: [] }, { ...table, minutes }, suite);
  const added = details.reduce((a, d) => a + d.adds, 0);
  const share = after / capacity;
  const uncovered = details.filter((d) => d.adds > 0 && !d.exception);
  let status = 'ok';
  let reason = `${after.toFixed(1)} of ${capacity.toFixed(1)} table-minutes (${(100 * share).toFixed(0)}%) on ${MAIN_RUNNERS} runners`;
  // A stale table warns (the growth verdict names its age); it never moves the line from 95% to
  // 85%, because weaker evidence must not make the gate stricter (owner, 2026-11-12; land-2 B1).
  const line = HARD_SHARE;
  if (share >= line && added > 0 && uncovered.length > 0) {
    status = 'refuse';
    reason = `${reason}; this change adds ${added.toFixed(1)} minute(s) above the ${Math.round(100 * line)}% line without a budget exception for ${uncovered.map((d) => d.spec).join(', ')}`;
  } else if (share >= WARN_SHARE) {
    status = 'warn';
    reason = `${reason}; above the ${Math.round(100 * WARN_SHARE)}% line${added > 0 ? `, this change adds ${added.toFixed(1)} minute(s)` : ''}`;
  }
  return { capacity, before, after, share, added, status, reason, details, median, p90, line };
}

/** Markdown for the step summary: the three costs kept apart. */
export function summarize(result, { runnerMinutes = null, wallMinutes = null, label = 'estimate' } = {}) {
  const rows = result.details.map((d) => `| \`${d.spec}\` | ${d.was === null ? '-' : d.was.toFixed(2)} | ${d.now.toFixed(2)} | ${d.delta >= 0 ? '+' : ''}${d.delta.toFixed(2)} | ${d.how}${d.exception ? ` (exception until ${d.exception.expires})` : ''} |`);
  return [
    `### E2E capacity (${label}): ${result.status.toUpperCase()}`,
    '',
    `- Execution: ${result.after.toFixed(1)} of ${result.capacity.toFixed(1)} table-minutes, ${(100 * result.share).toFixed(1)}% of ${MAIN_RUNNERS} runners x budget (warn ${Math.round(100 * WARN_SHARE)}%, exception needed ${Math.round(100 * HARD_SHARE)}%).`,
    `- Runner minutes of this run: ${runnerMinutes === null ? 'not read here' : runnerMinutes.toFixed(1)}.`,
    `- Wall clock of this run so far: ${wallMinutes === null ? 'not read here' : `${wallMinutes.toFixed(1)} min`} (queue entry to landed is the weekly figure in docs/work-specs/e2e-suite-budget/).`,
    ...(rows.length ? ['', '| Changed spec | Table | Now | Delta | How |', '|---|---|---|---|---|', ...rows] : ['', 'No spec file added or edited by this change.']),
    '',
  ].join('\n');
}

/**
 * Spec files this change added or modified (not deleted), repo-relative, from a diff against
 * `base`: `changed` all of them, `edited` those that already existed there (modified, or renamed
 * from an offline spec), which are never growth.
 */
export function specChanges(base, cwd = ROOT, head = 'HEAD') {
  const out = execFileSync('git', ['diff', '--name-status', `${base}...${head}`], { cwd, encoding: 'utf8', windowsHide: true });
  const offlineSpec = (f) => /^e2e\/[^/]+\.spec\.ts$/.test(f ?? '');
  const changed = [];
  const edited = [];
  for (const line of out.split('\n')) {
    const [status, ...rest] = line.trim().split(/\s+/);
    if (!status) continue;
    const file = rest.at(-1); // a rename lists old then new
    if (!/^[AMR]/.test(status) || !offlineSpec(file)) continue;
    changed.push(file);
    if (/^M/.test(status) || (/^R/.test(status) && offlineSpec(rest[0]))) edited.push(file);
  }
  return { changed, edited };
}

/**
 * The table line for this change as the CLI judges it: the spec files it adds or edits against
 * `base` (none for a missing or all-zero base, or a diff that cannot be read), then `assess`.
 */
export function specAssessment({ base, cwd = ROOT, ...rest }) {
  let changed = [];
  let edited = [];
  if (base && !/^0{40}$/.test(base)) {
    try { ({ changed, edited } = specChanges(base, cwd)); } catch (e) { console.error(`e2e-capacity: cannot diff ${base} (${String(e?.message ?? e).split('\n')[0]}) - assessing the table alone.`); }
  }
  return { changed, result: assess({ ...rest, changed, edited }) };
}

/** An offline spec's added minutes as an item of the offline tier. */
const offlineSpecItem = (file, minutes, e) => ({ tier: 'offline', id: `spec:${file}`, perLanding: minutes * (e.runsPerLanding?.everyRun ?? 1), perDay: minutes * (e.scheduledRunsPerDay?.offline ?? 1) });

/**
 * The weekly report's offline stop reaches the table line: a stop on the offline tier, confirmed
 * by complete, in-bound evidence (`growthAssessment` passes only those), refuses a change that
 * adds offline minutes. A report that could not be read never refuses (land-2 B3).
 */
export function applyOfflineStop(growth, result, { refuseShare = HARD_SHARE, paths = [] } = {}) {
  if (!(result.added > 0)) return growth;
  // A confirmed stop refuses before any waiver (Rules E18, E21).
  if (growth.stops?.offline) { growth.status = 'refuse'; growth.offlineRefusal = `offline growth stopped: ${growth.stops.offline}; this change adds ${result.added.toFixed(1)} minute(s)`; growth.reasons.push(growth.offlineRefusal); return growth; }
  const e = growth.estimates ?? {};
  let landing = result.added * (e.runsPerLanding?.everyRun ?? 1);
  let day = result.added * (e.scheduledRunsPerDay?.offline ?? 1);
  // An offline addition goes through the same bounded exception waiver as every other tier
  // (Rule X9): an approved offline exception waives up to its room, and only what is left is
  // judged below.
  if (growth.assessWith && Array.isArray(result.details)) {
    const pathOf = (name) => paths.find((p) => p.split('/').pop() === name) ?? `e2e/${name}`;
    const specs = result.details.filter((d) => d.adds > 0).map((d) => offlineSpecItem(pathOf(d.spec), d.adds, e));
    // The offline jobs this change adds are judged in the same sum as its spec minutes (Rule X10),
    // so the two never each fit under the line that together they cross.
    const jobs = (growth.items ?? []).filter((i) => i.tier === 'offline');
    const t = growth.assessWith([...jobs, ...specs]).tiers.offline;
    landing = t.addedLanding;
    day = t.addedDay;
    if (!(landing > 0) && !(day > 0)) return growth;
  }
  const tier = growth.tiers?.tiers?.offline;
  // The capacity line on a pull request judges at the normal line, whatever the evidence (B2).
  const line = tier?.line ?? refuseShare;
  // No offline measurement or verdict: judged on the change's own cost, as assessTiers judges an
  // unmeasured tier with trusted evidence, and said; never refused for the absence (land-2 B3).
  const used = tier?.used ?? { perLanding: 0, perDay: 0 };
  if (!tier?.used) { if (growth.status === 'ok') growth.status = 'warn'; growth.reasons.push(`the offline tier has no measurement; this change's ${result.added.toFixed(1)} offline minute(s) are judged on their own cost`); }
  // The offline tier's measured runner-minutes, including any slowdown the weekly report
  // attributed, judge an offline addition too, as in every other tier: the added spec minutes run
  // in every CI run of a landing and in each nightly run, and the tier with them must stay under
  // its 95% line. The table line prices them separately.
  if (tier?.ceiling) {
    const after = Math.max((used.perLanding + landing) / tier.ceiling.perLanding, (used.perDay + day) / tier.ceiling.perDay);
    // Already at its line before this change: no cheaper change clears it (cf22 fix 2).
    if (after >= line) { growth.status = 'refuse'; growth.offlineFull = (tier.share ?? 0) >= line; growth.offlineRefusal = `this change adds ${result.added.toFixed(1)} offline minute(s), ${landing.toFixed(1)} runner-minutes per landing and ${day.toFixed(1)} per day, taking the offline tier to ${Math.round(100 * after)}% of its ceiling (the ${Math.round(100 * line)}% line)`; growth.reasons.push(growth.offlineRefusal); }
    // The early signal: past the warning line every other tier warns for its added cost, so this one does too.
    else if (after >= WARN_SHARE) { if (growth.status === 'ok') growth.status = 'warn'; growth.reasons.push(`this change adds ${result.added.toFixed(1)} offline minute(s), taking the offline tier to ${Math.round(100 * after)}% of its ceiling (warned from ${Math.round(100 * WARN_SHARE)}%, stopped at ${Math.round(100 * line)}%)`); }
  }
  return growth;
}

/** Every e2e spec path on disk, repo-relative, across the offline, configured and catalog folders. */
function specPathsOnDisk(root) {
  // Recursive, like the Playwright configs that read these folders, so a nested spec that pricing
  // sees is also a scope an exception may name.
  const abs = path.join(root, 'e2e');
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true }).map((f) => `e2e/${String(f).split(path.sep).join('/')}`).filter((f) => f.endsWith('.spec.ts'));
}

/** The covers that name a real job or spec in this checkout. */
export function knownCoversOnDisk(root = ROOT, specs = specPathsOnDisk(root)) {
  return knownCovers(workflowsOnDisk(root), specs);
}

/** Every workflow file in this checkout, by file name. */
function workflowsOnDisk(root) {
  const wfDir = path.join(root, '.github', 'workflows');
  return Object.fromEntries(readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, readFileSync(path.join(wfDir, f), 'utf8')]));
}

const gitShow = (rev, file, cwd = ROOT) => { try { return execFileSync('git', ['show', `${rev}:${file}`], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

/** What every landing follows (`/check`, `/verify`, `/queue-merge`), so a workflow it starts runs per landing. */
const LANDING_PROCEDURES = ['.agent-workflows/queue-merge.md', '.agent-workflows/check.md', '.agent-workflows/verify.md'];

// What the dispatch search can follow: workflows, scripts and the landing procedures, outside the
// trees it ignores (growth-controls.mjs landingDispatched); and the work specs, for their exceptions.
const FOLLOWED = /^(?!(src|e2e|api|docs|public|supabase|contracts)\/).*(\.(mjs|cjs|js|ts|sh|py|ya?ml|md)|^package\.json|^scripts\/job-tiers\.json)$|^docs\/work-specs\/[^/]+\/spec\.md$/;
const blobs = new Map();

/** Those files at one commit, by path, read in one git call: one process per file took half a minute. */
function filesAt(rev, root) {
  const git = (args, input) => execFileSync('git', args, { cwd: root, input, windowsHide: true, maxBuffer: 512 << 20, stdio: ['pipe', 'pipe', 'ignore'] });
  const tree = new Map(git(['ls-tree', '-r', '-z', rev]).toString('utf8').split('\0').map((l) => /^100\d+ blob (\w+)\t(.+)$/s.exec(l)).filter((m) => m && FOLLOWED.test(m[2])).map((m) => [m[2], m[1]]));
  const wanted = [...new Set(tree.values())].filter((oid) => !blobs.has(oid));
  const out = wanted.length ? git(['cat-file', '--batch'], `${wanted.join('\n')}\n`) : null;
  for (let at = 0, i = 0; i < wanted.length; i += 1) {
    const end = out.indexOf(10, at);
    const [oid, , size] = out.toString('utf8', at, end).split(' ');
    if (oid !== wanted[i] || !/^\d+$/.test(size ?? '')) throw new Error(`git did not return ${wanted[i]}`);
    blobs.set(oid, out.toString('utf8', end + 1, end + 1 + Number(size)));
    at = end + 2 + Number(size);
  }
  return tree;
}

/** The repository at one commit, or this checkout when `rev` is null, as the dispatch search reads it. */
function repoSide(rev, root) {
  if (rev === null) return { workflows: workflowsOnDisk(root), read: (f) => { try { return readFileSync(path.join(root, f), 'utf8'); } catch { return null; } }, procedures: LANDING_PROCEDURES };
  const tree = filesAt(rev, root);
  const listed = [...tree.keys()].filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  return { workflows: Object.fromEntries(listed.map((f) => [f.split('/').pop(), blobs.get(tree.get(f))])), read: (f) => blobs.get(tree.get(f)) ?? null, procedures: LANDING_PROCEDURES };
}

/**
 * The repository as the dispatch search reads it (growth-controls.mjs landingDispatched): every
 * workflow and a file reader, at `base` from git and at the head from this checkout.
 */
export function repoView(base, root = ROOT) {
  return { base: repoSide(base, root), head: repoSide(null, root) };
}

/**
 * The files one change adds and the workflows it touches, from `base` to `head` (this checkout
 * when null), as priceAdditions takes them. Throws when git cannot diff the two.
 */
function changeBetween(base, head, root) {
  const added = [];
  const workflows = {};
  const name = (f) => f.split('/').pop();
  const now = (f) => (head === null ? readFileSync(path.join(root, f), 'utf8') : gitShow(head, f, root) ?? '');
  const diff = execFileSync('git', ['diff', '--name-status', `${base}...${head ?? 'HEAD'}`], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  for (const line of diff.split('\n')) {
    const [status, ...rest] = line.trim().split(/\s+/);
    const file = rest.at(-1);
    if (!status || !file) continue;
    // A rename adds nothing unless it moves a case into a priced kind (an offline spec moved
    // into e2e/configured/ is a new backend case).
    const kind = (f) => (/^e2e\/configured\//.test(f) ? 'backend' : /^e2e\/catalog\//.test(f) ? 'graphics' : 'other');
    if (/^A/.test(status) || (/^R/.test(status) && kind(rest[0]) !== kind(file))) added.push(file);
    if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) continue;
    const from = /^R/.test(status) ? rest[0] : file;
    if (/^[AMR]/.test(status)) workflows[name(file)] = { base: gitShow(base, from, root) ?? '', head: now(file), baseFile: name(from) };
    if (/^D/.test(status)) workflows[name(file)] = { base: gitShow(base, file, root) ?? '', head: '' };
  }
  return { added, workflows };
}

/**
 * What landed between `since`, the moment the judged measurement ended, and `base`, priced as each change was: it
 * has used exception room that no measured cost shows yet. Null when git cannot say (no such
 * commit in this clone), which waives nothing. An offline spec counts at its table minutes, or the
 * median while the table lacks it, as `assess` prices one before a run.
 */
export function landedSince({ since, base, root = ROOT, estimates, table = readTable() }) {
  try {
    const rev = execFileSync('git', ['rev-list', '-1', '--first-parent', `--before=${since}`, base], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!rev) return null;
    const { changed, edited } = specChanges(rev, root, base);
    const median = percentile(Object.values(table.minutes ?? {}), 0.5);
    const offline = changed.filter((f) => !edited.includes(f)).map((f) => offlineSpecItem(f, table.minutes?.[f.split('/').pop()] ?? median, estimates));
    return [...offline, ...priceAdditions({ ...changeBetween(rev, base, root), estimates, repo: { base: repoSide(rev, root), head: repoSide(base, root) } })];
  } catch { return null; }
}

const REPO = process.env.GH_REPO || process.env.GITHUB_REPOSITORY || 'NoaCG/NoaCG-Studio';
const ghApi = withRetries((args) => execFileSync('gh', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 }));

/**
 * Whether the runs and the review comment a new record cites exist (`missing`), or could not be
 * looked up (`unread`). `records` are `{ what, runs?, reviewed? }`. A record that cites something
 * GitHub says is not there is refused; one that could not be looked up is named for the person who
 * reviews it, as weaker evidence never tightens the gate.
 */
export function checkCitations(records, gh = ghApi) {
  const missing = [];
  const unread = [];
  const look = (what, cited, route) => {
    try { return JSON.parse(gh(['api', '-X', 'GET', `repos/${REPO}/${route}`])); } catch (e) {
      (/HTTP (404|410)\b/.test(`${e?.stderr ?? ''} ${e?.message ?? ''}`) ? missing : unread).push(`${what} cites ${cited}`);
      return null;
    }
  };
  for (const { what, runs = [], reviewed = null } of records) {
    for (const id of new Set(runs.map(String))) if (/^\d+$/.test(id)) look(what, `run ${id}`, `actions/runs/${id}`);
    const comment = /#issuecomment-(\d+)$/.exec(reviewed ?? '')?.[1];
    // The comment exists, and on the issue the link names.
    if (comment) { const got = look(what, reviewed, `issues/comments/${comment}`); if (got && got.html_url !== reviewed) missing.push(`${what} cites ${reviewed}, which is a comment on another page (${got.html_url})`); }
  }
  return { missing, unread };
}
/** The job-to-tier map's rules on one side of a change, or null when it has none. */
const tierRules = (side) => { try { return JSON.parse(side.read(JOB_TIERS_FILE)).rules; } catch { return null; } };
const runnersIn = (text) => Number(/export const MAIN_RUNNERS = (\d+);/.exec(text ?? '')?.[1] ?? NaN);

/** The configured suite's stack constants as one side of a change holds them (scripts/configured-shards.mjs). */
export const stacksIn = (text) => {
  const shards = Number(/export const CONFIGURED_SHARDS = (\d+);/.exec(text ?? '')?.[1] ?? NaN);
  return {
    shards,
    // Without a count of its own, a selection gets at most what a full run gets.
    selected: Number(/export const SELECTED_SHARDS = (\d+);/.exec(text ?? '')?.[1] ?? shards),
    quantum: Number(/export const SELECTED_SHARD_MINUTES = (\d+(?:\.\d+)?);/.exec(text ?? '')?.[1] ?? NaN),
  };
};

/**
 * A change to the configured stack count (#2172), priced on the backend tier like an added spec.
 * `CONFIGURED_SHARDS`, `SELECTED_SHARDS` and `SELECTED_SHARD_MINUTES` add no spec and no job, yet each stack a run
 * gains pays `backendStackSetupMinutes` of setup. A full run holds `shards` stacks; a pull request's
 * selection of W test-minutes holds min(selected, max(1, ceil(W / quantum))) (`selectedShardCount`).
 * The added stacks per PR run are the most any selection gains, so the price never depends on
 * which specs a pull request happens to select. Per landing: the full-set runs
 * (`runsPerLanding.backend`) each gain the full count's difference, and every PR run
 * (`prRunsPerLanding`) up to the selection's; a PR run that selects the whole set is in both, so
 * the price errs high, like every estimate the gate prices before a run measures it. Per day: the
 * scheduled full runs. A side that cannot be read, or a change that adds no stack, prices nothing.
 * Pure.
 */
export function stackAdditions({ base, head, estimates: e }) {
  if (![base.shards, base.selected, base.quantum, head.shards, head.selected, head.quantum].every((n) => Number.isFinite(n) && n > 0)) return [];
  const stacks = ({ selected, quantum }, w) => Math.min(selected, Math.max(1, Math.ceil(w / quantum)));
  // The difference is constant between the two sides' breakpoints, so their multiples and a
  // selection past both counts (the whole set) find its largest value.
  const widths = [Infinity];
  for (const side of [base, head]) for (let m = 1; m <= Math.max(base.selected, head.selected); m++) widths.push(m * side.quantum);
  const perRun = Math.max(0, ...widths.map((w) => stacks(head, w) - stacks(base, w)));
  const full = Math.max(0, head.shards - base.shards);
  if (!(perRun > 0 || full > 0)) return [];
  const setup = e.backendStackSetupMinutes;
  const daily = e.scheduledRunsPerDay?.backend ?? 0;
  return [{
    tier: 'backend',
    id: 'stacks:scripts/configured-shards.mjs',
    perLanding: setup * (e.runsPerLanding.backend * full + e.prRunsPerLanding * perRun),
    perDay: setup * daily * full,
    how: `configured stacks ${base.shards} a full run and ${base.selected} a selection per ${base.quantum} test-min to ${head.shards} and ${head.selected} per ${head.quantum}: +${perRun} per PR run x ${e.prRunsPerLanding}, +${full} per full run x ${e.runsPerLanding.backend} per landing and ${daily} scheduled a day, at ${setup} setup-min a stack`,
  }];
}

/**
 * The D7 half of this line, with its I/O: the latest weekly growth report (or the frozen seed
 * when there is none), the files this change adds, the workflows it touches, and the ceilings
 * and exception records before and after. Never throws: what it cannot read is missing evidence.
 */
export function growthAssessment({ base, reportPath, table, today, root = ROOT, gh = ghApi }) {
  const ceilings = JSON.parse(readFileSync(path.join(root, 'scripts', 'growth-ceilings.json'), 'utf8'));
  const reasons = [];
  // The newest COMPLETE weekly report (`growth-report.mjs fetch` picks it and records the newest
  // report's state in `gate`). A missing, stale or partial newest report never tightens the line:
  // the tiers are judged on that complete report at the normal line, or on the frozen seed when no
  // complete report exists or the fetch wrote nothing, so a change is refused only for its own
  // cost. The bad report is named here and alarmed once after landing (`growth-report.mjs health`).
  let report = null;
  if (reportPath) { try { report = JSON.parse(readFileSync(reportPath, 'utf8')); } catch { report = { none: true, gate: { newest: { state: 'missing', why: 'the report fetch wrote nothing readable' }, judgedOn: null } }; } }
  let gate = report?.gate ?? null;
  // A report with nothing measured in it is a broken file, not an old week.
  if (report && !report.none && !report.measurement?.tiers) { gate = { newest: { ...gate?.newest, state: 'missing', why: 'the report holds no measurement' }, judgedOn: null }; report = null; }
  if (report?.none) report = null;
  // Refusals are judged on the newest complete measurement alone (land-2 B5, superseding #2379's
  // floor): a newer partial report's lower bound only warns, so partial evidence never turns ok
  // into refuse. The floor is named below wherever it is above the judged cost.
  const floor = gate?.newest?.floor ?? null;
  const measurement = report?.measurement ?? ceilings.measurement;
  const newest = gate?.newest;
  const cadence = reportCadence({ generatedAt: report?.generatedAt ?? null, today, maxAgeDays: ceilings.reportMaxAgeDays });
  // The stops of the newest report that could be read (Rule E21): it carried every breach forward
  // and cleared only on evidence, so an older report's stop it cleared does not return. With no
  // record (an older gate file), the judged report's stand. A stop refuses only when that newest
  // report is complete and in bounds; one carried by partial, stale or missing evidence warns and
  // is named (land-2 B4).
  const named = gate?.newest?.stops ?? report?.stops ?? {};
  const confirmed = newest ? newest.state === 'complete' : Boolean(report) && !cadence.overdue;
  const stops = confirmed ? named : {};
  for (const [t, why] of Object.entries(confirmed ? {} : named)) reasons.push(`${t} growth stop carried by ${newest ? `${newest.state} ` : 'old '}evidence, a warning only until a complete report confirms it: ${why}`);
  for (const t of TIERS) {
    const f = floor?.[t];
    const m = measurement.tiers?.[t];
    if (f && m && (f.perLanding > m.perLanding || f.perDay > (m.perDay ?? 0))) reasons.push(`${t} tier: a newer partial report proves at least ${f.perLanding.toFixed(1)}/landing ${f.perDay.toFixed(1)}/day, above the judged ${m.perLanding.toFixed(1)}/${(m.perDay ?? 0).toFixed(1)}; shown, never refused on`);
  }
  if (newest && newest.state !== 'complete') reasons.push(`the newest weekly growth report${newest.run ? ` (run ${newest.run})` : ''} is ${newest.state}${newest.why ? `: ${newest.why}` : ''}; judged on ${gate.judgedOn ? `the newest complete report, run ${gate.judgedOn.run}` : `the frozen seed measured to ${ceilings.measurement.windowEnd}`} at the normal line, and the owner (${ceilings.owner}) is alarmed after landing`);
  const fresh = tableFreshness({ recordedAt: table.source?.recordedAt, today, boundDays: ceilings.freshnessDays, pending: report?.table?.pending ?? [] });
  let change = { added: [], workflows: {} };
  let ledger = [];
  let offline = [];
  let diffFailed = false;
  let tableDate = null;
  const newExceptions = [];
  // Changes of what the gate allows, each shown under its own title so no one lands one unseen.
  const notices = [];
  const cited = [];
  // Every workflow before and after, so a manual-only workflow is priced per landing only when a
  // per-landing workflow starts it.
  let repo;
  if (base) {
    // An unreadable diff is unknown added cost, never zero: refused, and said so.
    try { change = changeBetween(base, null, root); } catch { diffFailed = true; reasons.push(`cannot diff ${base}: what this change adds is unknown, so it is refused`); }
    if (!diffFailed) repo = repoView(base, root);
    const baseTable = gitShow(base, 'scripts/e2e-durations.json', root);
    if (baseTable !== null) {
      // An unreadable base table has no date to compare, and must not block the change that repairs it.
      let was = null;
      try { was = JSON.parse(baseTable).source; } catch { /* no source */ }
      tableDate = tableDateProblem(was, table.source);
    }
    const baseCeilings = gitShow(base, 'scripts/growth-ceilings.json', root);
    const baseLedger = baseCeilings ? JSON.parse(baseCeilings) : null;
    if (baseLedger) {
      const before = baseLedger;
      const capIn = (text) => Number(/export const SHARD_CAP_MINUTES = (\d+);/.exec(text ?? '')?.[1] ?? NaN);
      ledger = ledgerChanges({ base: before, head: ceilings, mainRunners: { base: runnersIn(gitShow(base, 'scripts/e2e-capacity.mjs', root)), head: MAIN_RUNNERS }, shardCap: { base: capIn(gitShow(base, 'scripts/e2e-durations.mjs', root)), head: capIn(readFileSync(path.join(root, 'scripts', 'e2e-durations.mjs'), 'utf8')) }, tierMoves: repo ? tierMapMoves({ base: tierRules(repo.base), head: tierRules(repo.head), workflows: repo.base.workflows, kept: repo.head.workflows }) : [] });
      // A PR that adds an exception is flagged for the separate review the spec requires; the
      // coordinator or owner decides, never the change's own author or an automatic repair.
      // A reviewed revision of the ceilings is legal, never silent: it is named for the owner too.
      const revision = ceilingsRevision(before, ceilings);
      if (revision) cited.push({ what: `ceilings revision ${revision.version}`, reviewed: revision.reviewed });
      if (revision) notices.push(`this change revises the frozen ceilings file to version ${revision.version} (${revision.rationale ?? 'no rationale'}; authority ${revision.authority ?? 'none'}; ${revision.reviewed ?? 'no review link'}): the owner confirms it before it lands`);
      const before_ids = new Set((before.exceptions ?? []).map((e) => e.id));
      for (const e of ceilings.exceptions ?? []) if (!before_ids.has(e.id)) {
        newExceptions.push(e.id);
        cited.push({ what: `exception ${e.id}`, runs: e.repaid?.runs, reviewed: e.reviewed });
        ledger.push(...newExceptionProblems(e, today).map((p) => `exception ${e.id} ${p}`));
      }
      // Only an exception this change adds is judged here. One already on record that a rename or
      // a removed job makes invalid simply covers nothing: removing an excepted job is
      // cost-reducing maintenance and must land.
      for (const e of exceptionStatus(ceilings.exceptions, today, ceilings.exceptionMaxDays, knownCoversOnDisk(root)).invalid) if (newExceptions.includes(e.id)) ledger.push(`exception ${e.id} is invalid: ${e.problems.join('; ')}`);
    }
    const baseSpecs = (gitShow(base, 'docs/work-specs', root) ?? '').split('\n').filter((n) => n.endsWith('/'));
    const baseExceptions = baseSpecs.flatMap((dir) => parseExceptions((repo ? repo.base.read(`docs/work-specs/${dir}spec.md`) : gitShow(base, `docs/work-specs/${dir}spec.md`, root)) ?? '').map((e) => ({ ...e, from: `docs/work-specs/${dir}spec.md` })));
    const offlineIn = (c) => (c?.exceptions ?? []).filter((e) => e.tier === 'offline');
    const baseIds = new Set(offlineIn(baseLedger).map((e) => e.id));
    const headExceptions = readExceptions(root);
    const lineKey = (e) => JSON.stringify([e.from, e.spec, e.minutes, e.expires]);
    const baseLines = new Set(baseExceptions.map(lineKey));
    for (const e of headExceptions) if (!baseLines.has(lineKey(e))) {
      notices.push(`this change adds a budget exception line for ${e.spec} (${e.minutes} min, to ${e.expires}) in ${e.from}`);
      cited.push({ what: `the budget exception for ${e.spec}`, runs: e.repaid?.runs });
    }
    offline = offlineExceptionChanges(baseExceptions, headExceptions, { today, baseEntries: offlineIn(baseLedger), newEntries: offlineIn(ceilings).filter((e) => !baseIds.has(e.id)) });
  }
  const citations = checkCitations(cited, gh);
  ledger.push(...citations.missing.map((c) => `${c}, which GitHub does not have`));
  const items = priceAdditions({ ...change, estimates: ceilings.estimates, repo });
  // A change to the configured stack count adds no spec and no job, so it is priced here (#2172).
  if (repo) items.push(...stackAdditions({ base: stacksIn(repo.base.read('scripts/configured-shards.mjs')), head: stacksIn(repo.head.read('scripts/configured-shards.mjs')), estimates: ceilings.estimates }));
  const known = knownCoversOnDisk(root);
  // Only an active exception gives room that earlier landings can have used.
  const landed = exceptionStatus(ceilings.exceptions, today, ceilings.exceptionMaxDays, known).active.length ? (base ? landedSince({ since: measurement.measuredTo ?? `${measurement.windowEnd}T00:00:00Z`, base, root, estimates: ceilings.estimates, table }) : null) : [];
  const assessWith = (judged) => assessTiers({ ceilings, measurement, items: judged, today, stops, known, landed, trustEvidence: true });
  const tiers = assessWith(items);
  let status = tiers.status;
  for (const t of TIERS) if (tiers.tiers[t].status !== 'ok' && tiers.tiers[t].items.length) reasons.push(`${t} tier ${tiers.tiers[t].status}: ${tiers.tiers[t].why}`);
  if (tableDate) reasons.push(tableDate);
  if (ledger.length || offline.length || diffFailed || tableDate) { status = 'refuse'; reasons.push(...ledger, ...offline); }
  if (newExceptions.length) notices.push(`this change adds budget exception(s) ${newExceptions.join(', ')}: each needs a separate, recorded review before it lands`);
  if (citations.unread.length) notices.push(`GitHub could not be asked whether these exist, so the reviewer checks them: ${citations.unread.join('; ')}`);
  reasons.push(...notices);
  if (notices.length && status === 'ok') status = 'warn';
  if (Object.keys(named).length > Object.keys(stops).length && status === 'ok') status = 'warn';
  if (newest && newest.state !== 'complete' && status === 'ok') status = 'warn';
  else if (!newest && cadence.overdue) { reasons.push(`${cadence.reason} - an owned failure (${ceilings.owner}); ${report ? `the tiers are judged on it, week to ${report.measurement.windowEnd}, until a newer one runs` : 'tier evidence is the frozen seed until one runs'}`); if (status === 'ok') status = 'warn'; }
  if (fresh.stale) { reasons.push(fresh.reason); if (status === 'ok') status = 'warn'; }
  const markdown = [
    ...summarizeTiers(tiers),
    `- ${fresh.reason}.`,
    newest && newest.state !== 'complete'
      ? `- Newest weekly growth report${newest.run ? ` (run ${newest.run})` : ''} is ${newest.state}; tiers judged on ${gate.judgedOn ? `the newest complete report, run ${gate.judgedOn.run}, week to ${report.measurement?.windowEnd}` : `the frozen seed measured to ${ceilings.measurement.windowEnd}`}, at the normal line.`
      : `- ${cadence.reason}${report ? ` (week to ${report.measurement?.windowEnd})` : `; tiers judged on the frozen seed measured to ${ceilings.measurement.windowEnd}`}.`,
    ...(tableDate ? [`- Durations table: ${tableDate}.`] : []),
    ...ledger.map((p) => `- Ceilings file: ${p}.`),
    ...offline.map((p) => `- Budget exceptions: ${p}.`),
    '',
  ].join('\n');
  // The refusals that guard the records and the change's own evidence, not the cost (land-2 C5):
  // these still refuse; every other refusal is a cost refusal and becomes a repayment.
  const recordRefusal = recordRefusalOf({ ledger, offline, diffFailed, tableDate });
  return { status, reasons, markdown, table: fresh, tiers, items, stops, gate, estimates: ceilings.estimates, assessWith, ledger, notices, recordRefusal };
}

/** Whether a refusal guards the records or the change's own evidence, which still refuse (land-2 C5, B6). Pure. */
export function recordRefusalOf({ ledger = [], offline = [], diffFailed = false, tableDate = null }) {
  return ledger.length > 0 || offline.length > 0 || Boolean(diffFailed) || Boolean(tableDate);
}

/**
 * OWNER-ONLY REFUSALS (cicd-followup cf22 fix 2; rules in
 * docs/work-specs/cicd-followup/evidence/cf22-fix-2-owner-refusals.md, rule 1). The refusals no
 * change to the pull request's own cost can clear, short of adding nothing: a tier or the table
 * already at or over its line before this change (`full:`), a growth stop (`stopped:`), and a
 * ceilings change without a reviewed revision (`revision`). Every other refusal is the agent's and
 * keeps its message. `result` is the table's own verdict, before the growth verdict is merged into
 * it. Pure; returns the kinds in a fixed order.
 */
export function ownerKinds({ result, growth }) {
  const kinds = [];
  if (result.status === 'refuse' && result.before / result.capacity >= result.line) kinds.push('full:table');
  for (const tier of TIERS) {
    const t = growth.tiers?.tiers?.[tier];
    if (t?.status !== 'refuse') continue;
    if (growth.stops?.[tier]) kinds.push(`stopped:${tier}`);
    else if (t.share != null && t.share >= t.line) kinds.push(`full:${tier}`);
  }
  // applyOfflineStop refuses added offline spec minutes outside the tier verdict.
  if (growth.stops?.offline && result.added > 0) kinds.push('stopped:offline');
  if (growth.offlineFull) kinds.push('full:offline');
  if ((growth.ledger ?? []).some(needsRevision)) kinds.push('revision');
  return [...new Set(kinds)];
}

/**
 * The gate's verdict: the table's and the growth tiers' together, the worse one winning, with the
 * owner-only kinds of a refusal classed on the table's own verdict (fix 2 rule 1). Pure.
 */
export function finalVerdict({ result, growth }) {
  const order = { ok: 0, warn: 1, refuse: 2 };
  const status = order[growth.status] > order[result.status] ? growth.status : result.status;
  const reason = growth.status !== 'ok' && growth.reasons.length ? `${result.reason}; ${growth.reasons.join('; ')}` : result.reason;
  // REPAY, DO NOT BLOCK (owner, 2026-11-12; land-2 C1, C5). A refusal for cost alone lands with
  // the verdict `repay` and one repayment line per tier, which post-land records as a dated item
  // (scripts/capacity-repay.mjs). Only a refusal of the records or of the change's own evidence
  // still refuses, and of the owner-only kinds only `revision` can then remain.
  if (status === 'refuse' && !(growth.recordRefusal || (growth.ledger ?? []).length > 0)) return { status: 'repay', reason, owner: '', repay: repayments({ result, growth }) };
  return { status, reason, owner: status === 'refuse' ? ownerKinds({ result, growth }).filter((k) => k === 'revision').join(',') : '', repay: [] };
}

/**
 * What a cost refusal owes, one line per tier (land-2 C2): the tiers the growth verdict refused,
 * the offline line's refusal, and the table line's, which is filed under the offline tier. Pure.
 */
export function repayments({ result, growth }) {
  const owed = new Map();
  const add = (tier, why) => owed.set(tier, [...(owed.get(tier) ?? []), why]);
  if (result.status === 'refuse') add('offline', `the table line: ${result.reason}`);
  if (growth.offlineRefusal) add('offline', growth.offlineRefusal);
  for (const tier of TIERS) if (growth.tiers?.tiers?.[tier]?.status === 'refuse') add(tier, growth.tiers.tiers[tier].why);
  return [...owed].map(([tier, why]) => ({ tier, cost: why.join('; ').replace(/\s+/g, ' ').trim() }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const base = value('--changed');
  const reportPath = value('--report');
  const today = value('--today') ?? new Date().toISOString().slice(0, 10);
  let fromReport = null;
  if (reportPath) fromReport = minutesByFile(JSON.parse(readFileSync(reportPath, 'utf8')));
  const table = readTable();
  const suite = specFilesOnDisk();
  // The set this gate measures: the spec files on disk and the table entries weighing them. An
  // empty suite or an empty table is a moved directory or a lost file, never a 0% usage.
  measured(suite.length, 'e2e spec files on disk');
  measured(Object.keys(table.minutes).length, 'measured spec durations');
  // THE GROWTH TIERS (D7, scripts/growth-controls.mjs): the table's age, what this change adds to
  // each tier, and what it does to the frozen ceilings and the exception records.
  const growth = growthAssessment({ base: base && !/^0{40}$/.test(base) ? base : null, reportPath: value('--growth'), table, today });
  const { changed, result } = specAssessment({ base, table, suite, measured: fromReport, exceptions: readExceptions(), today });
  const runnerMinutes = value('--runner-minutes') !== undefined ? Number(value('--runner-minutes')) : null;
  const wallMinutes = value('--wall-minutes') !== undefined ? Number(value('--wall-minutes')) : null;
  // A growth stop on the offline tier (a cost or pre-merge latency breach whose one correction
  // failed) refuses added offline minutes too, whatever the table line says.
  applyOfflineStop(growth, result, { paths: changed });
  const verdict = finalVerdict({ result, growth });
  result.status = verdict.status;
  result.reason = verdict.reason;
  const text = `${summarize(result, { runnerMinutes, wallMinutes, label: fromReport ? 'measured' : 'estimate' })}${growth.markdown}`;
  console.log(text);
  const summary = value('--summary');
  if (summary) appendFileSync(summary, `${text}\n`);
  if (args.includes('--github-output') && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `capacity=${result.status}\ncapacity_reason=${result.reason.replace(/\r?\n/g, ' ')}\ncapacity_owner=${verdict.owner}\ncapacity_repay=${JSON.stringify(verdict.repay)}\n`);
  }
  // Whatever the verdict: a change of what the gate allows is seen before it lands.
  for (const n of growth.notices) console.log(`::warning title=This change moves a growth limit::${n.replace(/\r?\n/g, ' ')}`);
  if (result.status === 'refuse') console.log(`::error title=E2E capacity::${result.reason}`);
  else if (result.status === 'repay') console.log(`::warning title=E2E capacity::lands and owes a repayment (${verdict.repay.map((r) => r.tier).join(', ')}): ${result.reason}`);
  else if (result.status === 'warn') console.log(`::warning title=E2E capacity::${result.reason}`);
}
