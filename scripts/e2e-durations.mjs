#!/usr/bin/env node
// gate: none - the --check half only reports drift; record:e2e-durations is what changes the table
// guards: scripts/e2e-durations.json, e2e/**
//
// HOW LONG EACH SPEC FILE TAKES - the measured table `scripts/e2e-affected.mjs` sizes a CI run's
// shard count from, and the command that refreshes it.
//
//   node scripts/e2e-durations.mjs --check                 # report drift, change nothing
//   npm run record:e2e-durations                           # re-record from the newest green full run
//   npm run record:e2e-durations -- <run-id> [<run-id>...] # ...or from the runs you name
//   node scripts/e2e-durations.mjs --refresh [run-id]      # re-record, then keep it only if it MATTERS
//   node scripts/e2e-durations.mjs <merged-report.json>    # rewrite the table from a report you merged
//
// WHY A TABLE AND NOT A FILE COUNT. Until 2026-08-19 CI sized its shards off the NUMBER of spec
// files in the plan: nine shards for a full run, and `min(4, floor(files / 4))` for a subset.
// File count is a bad proxy for time - the spread across these 128 files is 0.001 min to 3.33 -
// and the cap made it worse the bigger the plan got. Measured on the 60 CI runs to 2026-08-19:
//
//   run 32174589727   103 specs  58.3 min of tests  on 4 shards = 14.6 min per shard
//   run 32152498866    88 specs  51.8 min           on 4 shards = 12.9 min per shard
//   run 32215290709    73 specs  40.8 min           on 4 shards = 10.2 min per shard
//   (a FULL run)      128 specs  66.9 min           on 9 shards =  7.4 min per shard
//
// A subset covering 80% of the suite was running on 44% of the runners, so a "cheap" targeted
// run finished LATER than the full suite it was meant to be cheaper than. Sizing off measured
// minutes puts every one of those at ~7 min per shard instead.
//
// WHAT IT DECIDES, AND WHAT IT CANNOT BREAK. Until 2026-09-04 this table only decided HOW MANY
// runners the plan asked for, and Playwright's own `--shard=i/n` did the assigning - so a stale
// entry cost wall clock and nothing else. It now also decides shard BALANCE: `packShards`
// (scripts/e2e-affected.mjs) bin-packs spec files by these durations and CI hands each runner an
// explicit file list. A wrong weight therefore costs a lopsided shard, which is how four `main`
// runs died at the 20-minute cap on 2026-09-03/04.
//
// AND SINCE 2026-09-04 IT ALSO CARRIES WHAT A SHARD COSTS BESIDES ITS TESTS (`overhead` below).
// The per-spec numbers were never the problem - measured against run 33854844447 they predicted
// the test STEP to 2.7% - but the planner read them as the shard's WALL CLOCK, and a runner also
// checks out, installs, starts Playwright and boots a dev server. That term averaged 6.4 minutes
// on the ten runs to that morning and reached 10.2 at the p90, which is what killed two shards
// carrying only 9.8 measured minutes each. Recording it is what lets `budgetMinutes` say how much
// a shard can carry and `emitJson` say when a plan does not fit, before the run rather than after.
//
// It still cannot cost COVERAGE, which is what kept bin-packing off the table for three weeks:
// the packer takes the suite from the e2e DIRECTORY (`specFilesOnDisk`) and reads this file for
// weights only, so an unmeasured spec is packed at the median and never dropped; the assignment
// asserts that its bins are exactly the suite; and the plan job warns, naming every spec it had
// to guess at. That is why this file is still not a gate and lives under `scripts/` (ignored by
// the affected-spec map: nothing a spec can observe changes when it does).
//
// HOW TO REFRESH IT. `npm run record:e2e-durations` does the whole thing. The numbers come from a
// real CI run's shard reports, because that is the hardware they are used on - a laptop's timings
// are a different machine's - so the command picks the newest GREEN FULL runs of ci.yml on `main`
// (main always runs full), up to `RECORD_RUNS` of them, downloads and merges each run's blob
// reports, and records every spec at its `RECORD_PERCENTILE` across those runs, stamping which runs
// it came from. Name a run id to record from that one run alone.
//
// WHY SEVERAL RUNS AND A HIGH PERCENTILE, NOT THE NEWEST RUN. GitHub hands a shard one of two
// kinds of runner, and they are not close: fitted over the 152 shards of 14 full main runs to
// 2026-10-17 (every file's time = its shard's runner speed x the file's own cost, which fits
// each shard's total within 0.3%), the shard speeds split into a fast group at 0.68-0.95 and a slow
// group at 1.00-1.10, 45% and 55% of shards. A spec measured on a fast runner is under-weighted by
// up to a third, so a table recorded from ONE run carries that run's runner lottery in every
// entry: bins that balance on it are 0.7x to 1.4x apart in truth. The planner's 17-minute line
// (the 20-minute cap less 3 of safety) was met on paper while shards ran 12 to 20+ minutes: run
// 38997059058 packed equal 15.1 table-minute bins, and one was cancelled at 20 while the fastest
// finished in 12.6. A runner moves all the files of its shard together, so a spec's 80th
// percentile over six runs is its time on a slow runner whatever bins it shared, and one hung test
// cannot set it. Two limits: a spec only one or two of the runs carried (a new one) keeps what
// those runs measured until more do, and only green runs are sampled, which leans fast while
// shards are still dying at the cap - MAX_SHARDS (scripts/e2e-affected.mjs) was checked against
// every runner speed measured, cancelled runs included, for that reason.
//
// A HALF-RUN IS REFUSED, not silently recorded: a run whose E2E jobs are not all `(full)`, or that
// is missing a shard, measures a SUBSET, and writing that would drop every unmeasured spec back to
// the median. Blob artifacts are kept for 7 days, so re-record from a recent run.
//
// AND NOBODY HAS TO REMEMBER TO. `--refresh` is the same recording with a verdict on the end, and
// `.github/workflows/e2e-durations-refresh.yml` runs it weekly and opens a PULL REQUEST when the
// answer moved enough to matter (`refreshVerdict`). It is a pull request and never a push because
// this table sets the shard budget every E2E plan is judged against, and a gate that edits its own
// budget unwatched is not a gate. The mechanism exists because the human step was skipped for 15
// days in August and again for 12 in September, both times unnoticed
// (docs/CI_STABILITY.md §4, "Reopened 2026-09-04").
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync, copyFileSync, mkdirSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measured } from './measured.mjs';
import { transient, withRetries } from './gh-retry.mjs';
import { recordingDate } from './growth-controls.mjs';

const TABLE = fileURLToPath(new URL('./e2e-durations.json', import.meta.url));
const E2E_DIR = fileURLToPath(new URL('../e2e/', import.meta.url));

/**
 * WHAT A SHARD COSTS BESIDES ITS TESTS, when the table has never been told.
 *
 * Every consumer reads `overhead` through `readTable`, so this is the shape they all see, and the
 * value they get until a run is recorded. It is not a bare guess: on the cache-hit path a shard's
 * setup is checkout (0.05 min), setup-node (0.05), the node_modules restore, the browser cache
 * (0.05, measured at 2.9 s for 261 MB on run 33854844447) and the artifact upload (0.02), and the
 * 1.05 factor is the ratio the same run showed between the shard STEPS and this table's totals.
 *
 * IT IS DELIBERATELY THE OPTIMISTIC END, and the table SHIPS without a recorded overhead on
 * purpose. The only overhead measurements in reach on 2026-09-04 came from runs that paid an
 * uncached `npm ci` - 6.6 min at the p90 - and `.github/actions/node-modules` removes exactly
 * that cost in the same commit. Carrying that number forward would have made a brand-new
 * instrument raise a permanent alarm about a configuration that no longer exists, which is how a
 * warning gets trained out of people. So the first honest reading has to come from a green FULL
 * run on `main` WITH the cache: `npm run record:e2e-durations`. Until then `--check` says the
 * figures are defaults, in those words.
 */
export const DEFAULT_OVERHEAD = { jobMinutes: 1, testFactor: 1.05, medianJobMinutes: 1, samples: 0 };

/** The table as `{ source, minutes, overhead }`, or a usable empty one if it has been removed. */
export function readTable(file = TABLE) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const overhead = { ...DEFAULT_OVERHEAD, ...(raw.overhead ?? {}) };
    // Normalize on read, the way every other versioned format here does, so nothing downstream
    // has to defend itself: a `testFactor` below 1 would SHRINK every prediction, and it cannot
    // be right for a `workers: 1` run whatever produced it.
    overhead.testFactor = Math.max(1, overhead.testFactor);
    return { source: raw.source ?? {}, minutes: raw.minutes ?? {}, overhead };
  } catch {
    return { source: {}, minutes: {}, overhead: { ...DEFAULT_OVERHEAD } };
  }
}

/** How many recent green full runs a recording reads. See the header for why more than one. */
export const RECORD_RUNS = 6;
/** The percentile across those runs a spec is recorded at: its time on a slow runner. */
export const RECORD_PERCENTILE = 0.8;
/**
 * The fewest runs a default recording accepts. Fewer, and it refuses rather than writing a table
 * that carries one or two runs' runner lottery again; name a run id to record one on purpose.
 */
export const MIN_RECORD_RUNS = 3;
/** Blob reports are kept 7 days; only runs younger than this are picked, so each still has them. */
const REPORT_DAYS = 6;

/**
 * ONE TABLE FROM SEVERAL RUNS: each spec at the `p`-th percentile (nearest rank) of the runs that
 * measured it. A spec only some runs carried is recorded from those; none is dropped or invented.
 * Pure, so the rule is pinned by a test rather than by a week of CI.
 *
 * @param {Array<Record<string, number>>} perRun one `minutesByFile` map per run
 * @param {number} [p]
 * @returns {Record<string, number>}
 */
export function slowRunnerMinutes(perRun, p = RECORD_PERCENTILE) {
  const samples = new Map();
  for (const minutes of perRun) {
    for (const [file, value] of Object.entries(minutes)) {
      if (!samples.has(file)) samples.set(file, []);
      samples.get(file).push(value);
    }
  }
  return Object.fromEntries(
    [...samples].map(([f, values]) => [f, Number(percentile(values, p).toFixed(3))]).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * Per-file totals, in minutes, from a Playwright JSON report.
 *
 * Sums every RESULT rather than every test, so a retried test contributes what it actually cost
 * the runner - which is the number a shard's wall clock is made of.
 */
export function minutesByFile(report) {
  const totals = new Map();
  const walk = (suite, inherited) => {
    const file = suite.file ?? inherited;
    for (const child of suite.suites ?? []) walk(child, file);
    for (const spec of suite.specs ?? []) {
      const name = (spec.file ?? file ?? '').split(/[/\\]/).pop();
      if (!name) continue;
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) {
          totals.set(name, (totals.get(name) ?? 0) + (result.duration ?? 0) / 60_000);
        }
      }
    }
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file);
  return Object.fromEntries(
    [...totals].map(([f, m]) => [f, Number(m.toFixed(3))]).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** The p-th percentile of a numeric sample, nearest-rank. `p90` of nine samples is the worst. */
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

/**
 * THE PART OF A SHARD'S WALL CLOCK THAT IS NOT IN THE PER-SPEC TABLE.
 *
 * WHY IT HAS TO BE RECORDED. Until 2026-09-04 the table described the sum of Playwright's own
 * `result.duration` values and the planner treated that as the shard's wall clock. The sum is
 * excellent at what it measures - across the nine shards of run 33854844447 it predicted the
 * test STEP to 2.7% in aggregate - and it says nothing at all about the twenty minutes the job
 * actually has. Two shards of that run were killed at the cap carrying 9.8 measured minutes
 * each, because the job spent ten minutes in `npm ci` first and no number anywhere knew.
 *
 * So the model is now `wall clock = tests x testFactor + jobMinutes`, and both terms come from
 * the same run the per-spec minutes come from:
 *
 * - `jobMinutes` is the job's wall clock minus its `E2E shard` step: checkout, setup-node, the
 *   install, the browser cache, the artifact upload. Recorded at the p90 rather than the mean,
 *   because a cap kills the WORST shard and the mean is not what has to fit. `medianJobMinutes`
 *   rides along so the two can be compared - a wide gap is the signature of an install that is
 *   sometimes fast and sometimes not, which is exactly the fault this term was added to expose.
 * - `testFactor` is the shard STEPS' total over the table's total: Playwright's own start, the
 *   dev-server boot, and whatever a test costs the runner outside `result.duration`. It is
 *   floored at 1 because CI runs `workers: 1` (playwright.config.ts), so a step can never be
 *   shorter than the tests it ran; a value below 1 means the run was not the serial one this
 *   assumes and the figure would be misleading rather than merely wrong.
 *
 * Pure, so it can be tested against a recorded jobs payload with no network.
 *
 * @param {Array<{ name?: string, started_at?: string, completed_at?: string,
 *                 steps?: Array<{ name?: string, started_at?: string, completed_at?: string }> }>} jobs
 *        the REST shape of `/actions/runs/{id}/jobs` (snake_case - `gh run view` does not carry steps)
 * @param {number} totalTestMinutes the table's own total for the same run
 * @returns {{ jobMinutes: number, medianJobMinutes: number, testFactor: number, samples: number } | null}
 *          null when the payload carries no usable shard, so the caller can keep what it had
 */
export function overheadFrom(jobs, totalTestMinutes) {
  const minutesBetween = (from, to) => {
    if (!from || !to) return null;
    const ms = new Date(to) - new Date(from);
    return Number.isFinite(ms) && ms >= 0 ? ms / 60_000 : null;
  };

  const setup = [];
  let stepTotal = 0;
  for (const job of jobs ?? []) {
    if (!/^E2E \d+\/\d+ /.test(job.name ?? '')) continue;
    const wall = minutesBetween(job.started_at, job.completed_at);
    const step = (job.steps ?? []).find((s) => s.name === 'E2E shard');
    const stepMinutes = step ? minutesBetween(step.started_at, step.completed_at) : null;
    if (wall == null || stepMinutes == null) continue;
    setup.push(Math.max(0, wall - stepMinutes));
    stepTotal += stepMinutes;
  }
  if (setup.length === 0) return null;

  const round = (n) => Number(n.toFixed(2));
  return {
    jobMinutes: round(percentile(setup, 0.9)),
    medianJobMinutes: round(percentile(setup, 0.5)),
    testFactor: totalTestMinutes > 0 ? round(Math.max(1, stepTotal / totalTestMinutes)) : DEFAULT_OVERHEAD.testFactor,
    samples: setup.length,
  };
}

/**
 * THE DEADLINE A SHARD IS PLANNED AGAINST - ci.yml's `timeout-minutes` for the E2E job.
 *
 * Kept here beside the overhead rather than in the planner because the two are one model: this
 * is the number the prediction has to come in under. Raising it has been refused twice (T on
 * 2026-09-04, the ci.yml strategy comment for weeks before that) for the same reason each time -
 * a loose budget stops the timeout distinguishing a hung shard from a busy one, which is the
 * whole reason the limit exists. If this changes, change ci.yml in the same commit.
 */
export const SHARD_CAP_MINUTES = 20;

/**
 * How much of the cap is left unplanned, for runner variance.
 *
 * Not a guess: over the 26 green runs to 2026-09-04 the same shard index varied by 2-3 minutes
 * run to run with nothing wrong, and that variance is what tipped four runs over a cap the
 * planner thought they were comfortably inside.
 */
export const SHARD_SAFETY_MINUTES = 3;

/**
 * How many TABLE-MINUTES of tests one shard can carry and still finish inside the cap.
 *
 * The inverse of the wall-clock model in `overheadFrom`: `(cap - safety - jobMinutes) /
 * testFactor`. Never returns less than one minute, so a pathological overhead reading cannot
 * make the planner demand an unbounded number of shards - it makes the plan not FIT, which is a
 * warning a person reads, not an arithmetic explosion. `cap` is ci.yml's job cap unless a caller
 * plans against another deadline (the nightly's `--global-timeout`, scripts/nightly-shards.mjs).
 */
export function budgetMinutes(table = readTable(), cap = SHARD_CAP_MINUTES) {
  const { jobMinutes, testFactor } = { ...DEFAULT_OVERHEAD, ...table.overhead };
  return Math.max(1, (cap - SHARD_SAFETY_MINUTES - jobMinutes) / testFactor);
}

/** Predicted wall clock, in minutes, for a shard carrying `minutes` of measured tests. */
export function predictShardMinutes(minutes, table = readTable()) {
  const { jobMinutes, testFactor } = { ...DEFAULT_OVERHEAD, ...table.overhead };
  return minutes * testFactor + jobMinutes;
}

/** Spec files on disk that the table has never measured, and entries for files that are gone. */
export function drift(minutes, specFiles) {
  const known = new Set(Object.keys(minutes));
  return {
    unmeasured: specFiles.filter((f) => !known.has(f)),
    stale: [...known].filter((f) => !specFiles.includes(f)),
  };
}

/**
 * Every spec file in `e2e/`, sorted - the SUITE, as the disk holds it.
 *
 * Exported because the shard packer (`packShards`, scripts/e2e-affected.mjs) must enumerate the
 * suite from the DIRECTORY and never from this table's keys. Packing hands each runner an explicit
 * file list, so a spec the table has not measured must still be assigned to a shard; taking the
 * list from the table would make an unmeasured spec a spec nobody runs, which is the exact hazard
 * ci.yml's strategy comment refused bin-packing over until now.
 */
export function specFilesOnDisk() {
  return readdirSync(E2E_DIR).filter((f) => f.endsWith('.spec.ts')).sort();
}

/** Every measured minute in a table's `minutes` map, added up - the suite total, in test-minutes. */
function totalOf(minutes) {
  return Object.values(minutes).reduce((a, b) => a + b, 0);
}

/**
 * HOW FAR A RE-RECORDING HAS TO MOVE BEFORE IT IS WORTH ASKING SOMEBODY TO LOOK.
 *
 * A refresh that opened a pull request on ANY change would open one every Monday, and a weekly
 * pull request nobody needs is exactly how the weekly report that already existed came to be
 * ignored for a fortnight. So each threshold has to clear the NOISE FLOOR and still catch the
 * drift, and both were measured rather than guessed.
 *
 * THE NOISE FLOOR, measured 2026-09-16 by recording twice from two green full runs an hour apart
 * (35076557657 and 35077595313) over the same 151 spec files. Nothing about the suite changed
 * between them, and the two recordings disagreed by **4.0% on the total** and by **0.6
 * table-minutes on the slowest shard**. A runner's speed moves every number in the table at once,
 * which is the first half; the second half is that the repacked figure is an IN-SAMPLE optimum -
 * `packShards` minimises the heaviest bin for the very numbers it was just handed, so a fresh
 * recording always looks a little better than the one CI is packing with, even when it has
 * learned nothing. Against the 12-day-old table on main the same comparison read 2.3.
 *
 * - `totalFraction` 10%: clear of that 4%, and worth a look on its own terms - 10% of the 113.9
 *   minutes measured here is a shard's worth of test time appearing or disappearing.
 * - `budgetMinutes` 1: `budgetMinutes` says how many table-minutes one shard can carry inside its
 *   20-minute cap, and it is the number a plan's "does this fit" verdict is made of. A minute is
 *   ~6% of it, and both overhead terms feed it, so this covers a changed install cost and a
 *   changed test factor at once rather than thresholding each separately. The two recordings above
 *   differed by 0.02 minutes on the p90 overhead, so there is no noise problem here.
 * - `slowestShardMinutes` 1.5: between the floor of 0.6 and the 2.3 that a fortnight of real drift
 *   produced. The E2E stage waits on its slowest shard, so this is time off every full run until
 *   somebody re-records. Table-minutes are the tests alone; a runner also pays a fixed cost per job
 *   and per spec file, which is why the observed spread across shard indices is smaller than the
 *   spread between bins.
 *
 * A spec file on disk with no entry at all needs no threshold and has no noise floor: it is packed
 * at the median, which is a guess, and four of them were on disk on 2026-09-16.
 */
export const REFRESH_THRESHOLDS = { totalFraction: 0.1, budgetMinutes: 1, slowestShardMinutes: 1.5 };

/**
 * WHAT THE SLOWEST SHARD CARRIES UNDER EACH TABLE, both scored with the FRESH measurements.
 *
 * This is the cost of a stale table stated as the thing it breaks. `packShards` divides the suite
 * using the weights it is given; give it the OLD table and it produces the shard set CI is
 * shipping today, give it the NEW one and it produces the shard set this refresh would ship. Score
 * both with the new weights - this week's truth about how long each file takes - and the
 * difference between their slowest bins is what the stale table is costing the runner everything
 * waits on, in test-minutes, before any runner is asked anything.
 *
 * The planner is imported HERE rather than at the top of the file because it imports this module:
 * the table is the planner's input, and this one function is the only place the arrow runs the
 * other way. A dynamic import keeps the cycle out of the module graph that every consumer loads.
 *
 * @param {object} before the table as it stands on main
 * @param {object} after the table as this recording would write it
 * @param {string[]} suite every spec file on disk
 */
export async function shardBalance(before, after, suite = specFilesOnDisk()) {
  const { packShards, planMinutes, shardsFor } = await import('./e2e-affected.mjs');
  const full = { mode: 'full', specs: [] };
  const cost = (table) => {
    const bins = packShards(suite, shardsFor(full, table, suite), table);
    // `planMinutes` over one bin is what that runner is being handed, and it carries the
    // "unmeasured counts as the median" rule that the packer itself used - so the two agree.
    const loads = bins.map((bin) => planMinutes({ mode: 'subset', specs: bin }, after, suite));
    const total = loads.reduce((a, b) => a + b, 0);
    return {
      shards: bins.length,
      slowest: Math.max(...loads),
      spread: Math.max(...loads) - Math.min(...loads),
      balanced: total / loads.length,
    };
  };
  return { before: cost(before), after: cost(after) };
}

/**
 * WHETHER A FRESH RECORDING IS WORTH A PULL REQUEST, and the numbers that say so.
 *
 * Pure, so the thresholds can be pinned by a test rather than discovered on a Monday. Every reason
 * it returns is a sentence a person reads in the pull request body; an empty list means the table
 * on main still describes this suite and the recording is thrown away.
 *
 * @param {object} before the table as it stands on main
 * @param {object} after the table as this recording would write it
 * @param {string[]} suite every spec file on disk
 * @param {{ before: object, after: object }} balance from `shardBalance`
 */
export function refreshVerdict(before, after, suite, balance) {
  const beforeTotal = totalOf(before.minutes);
  const afterTotal = totalOf(after.minutes);
  const { unmeasured } = drift(before.minutes, suite);
  const totalFraction = beforeTotal > 0 ? Math.abs(afterTotal - beforeTotal) / beforeTotal : 1;
  const budgetMove = budgetMinutes(after) - budgetMinutes(before);
  const slowestGain = balance.before.slowest - balance.after.slowest;

  const reasons = [];
  if (unmeasured.length > 0) {
    reasons.push(
      `${unmeasured.length} spec file(s) the table on main has never measured, each packed at the ` +
        `median today: ${unmeasured.join(', ')}`,
    );
  }
  if (totalFraction >= REFRESH_THRESHOLDS.totalFraction) {
    reasons.push(
      `the suite total moved ${(totalFraction * 100).toFixed(1)}% - ` +
        `${beforeTotal.toFixed(1)} min recorded, ${afterTotal.toFixed(1)} min measured`,
    );
  }
  if (Math.abs(budgetMove) >= REFRESH_THRESHOLDS.budgetMinutes) {
    reasons.push(
      `a shard's budget moves ${budgetMove >= 0 ? '+' : ''}${budgetMove.toFixed(1)} table-minutes ` +
        `(${budgetMinutes(before).toFixed(1)} -> ${budgetMinutes(after).toFixed(1)}), so the plan's ` +
        'own "does this fit the cap" verdict changes',
    );
  }
  if (slowestGain >= REFRESH_THRESHOLDS.slowestShardMinutes) {
    reasons.push(
      `the slowest of ${balance.after.shards} shards loses ${slowestGain.toFixed(1)} table-minutes of ` +
        `tests - ${balance.before.slowest.toFixed(1)} under the weights CI packs with today, ` +
        `${balance.after.slowest.toFixed(1)} repacked, against a perfectly balanced ` +
        `${balance.after.balanced.toFixed(1)}`,
    );
  }
  return {
    material: reasons.length > 0,
    reasons,
    facts: { beforeTotal, afterTotal, totalFraction, budgetMove, slowestGain, unmeasured },
  };
}

/**
 * The branch the scheduled refresh proposes from, and the one the body below tells a person to
 * name. `.github/workflows/e2e-durations-refresh.yml` sets the same string in its own `env:`,
 * because a workflow cannot read a constant out of a module; `e2e-durations.test.mjs` asserts the
 * two agree, so the instruction in the pull request body cannot come to name a branch nobody has.
 */
export const REFRESH_BRANCH = 'bot/e2e-durations';

/** The headline, in one line - the commit message's second paragraph, and the log's own summary. */
export function refreshSummary(before, after, balance) {
  return (
    `${Object.keys(after.minutes).length} spec files, ${totalOf(after.minutes).toFixed(1)} min of tests ` +
    `(${Object.keys(before.minutes).length} and ${totalOf(before.minutes).toFixed(1)} before); the slowest of ` +
    `${balance.after.shards} shards carries ${balance.after.slowest.toFixed(1)} table-minutes repacked, ` +
    `against ${balance.before.slowest.toFixed(1)} under the weights CI packs with today.`
  );
}

/**
 * What a quiet week says, in one paragraph - the numbers that were NOT enough, and what they were
 * measured against.
 *
 * It goes where the loud week's pull request body would have gone, including the job summary the
 * acceptance route sends a person to read. Printing the body there instead would open a quiet run
 * with "# The E2E durations table, re-recorded from run N" over an empty "why it is worth landing"
 * section, which reads as a refresh that lost its own argument.
 */
export function quietBody({ facts }) {
  return (
    'The table on main still describes this suite - nothing proposed. Suite total ' +
    `${facts.beforeTotal.toFixed(1)} -> ${facts.afterTotal.toFixed(1)} min ` +
    `(${(facts.totalFraction * 100).toFixed(1)}%), the shard budget moves ` +
    `${facts.budgetMove >= 0 ? '+' : ''}${facts.budgetMove.toFixed(2)} min, repacking would take ` +
    `${facts.slowestGain.toFixed(2)} table-minutes off the slowest shard, and ${facts.unmeasured.length} ` +
    'spec file(s) have never been measured. It takes ' +
    `${REFRESH_THRESHOLDS.totalFraction * 100}%, ${REFRESH_THRESHOLDS.budgetMinutes} minute, ` +
    `${REFRESH_THRESHOLDS.slowestShardMinutes} table-minutes, or one unmeasured spec to be worth a ` +
    'pull request.'
  );
}

/** The pull request body, as markdown - the whole case for landing it, or for not opening it. */
export function refreshBody(before, after, verdict, balance) {
  const { facts } = verdict;
  const runs = (table) => (table.source.runs ? `runs ${table.source.runs.join(', ')}` : `run ${table.source.run ?? '?'}`);
  const stamp = (table) => `${runs(table)} (${table.source.recordedAt ?? '?'})`;
  const row = (label, a, b) => `| ${label} | ${a} | ${b} |`;
  return [
    `# The E2E durations table, re-recorded from ${runs(after)}`,
    '',
    '`scripts/e2e-durations.json` is the measured per-spec table `packShards` divides the E2E suite',
    'with, and the per-job overhead the plan judges a shard against its 20-minute cap with. This',
    'branch re-records it from the newest green FULL `ci.yml` runs on `main`, each spec at its 80th',
    'percentile across them: its time on a slow runner.',
    '',
    '## Why it is worth landing',
    '',
    ...verdict.reasons.map((reason) => `- ${reason}`),
    '',
    '## What moved',
    '',
    '| | table on main | this recording |',
    '|---|---|---|',
    row('recorded from', stamp(before), stamp(after)),
    row('spec files measured', Object.keys(before.minutes).length, Object.keys(after.minutes).length),
    row('suite total', `${facts.beforeTotal.toFixed(1)} min`, `${facts.afterTotal.toFixed(1)} min`),
    row('per-job overhead, p90', `${before.overhead.jobMinutes} min`, `${after.overhead.jobMinutes} min`),
    row('test factor', before.overhead.testFactor, after.overhead.testFactor),
    row('a shard can carry', `${budgetMinutes(before).toFixed(1)} table-min`, `${budgetMinutes(after).toFixed(1)} table-min`),
    row(
      'slowest bin, both scored with this recording',
      `${balance.before.slowest.toFixed(1)} table-min`,
      `${balance.after.slowest.toFixed(1)} table-min`,
    ),
    row(
      'spread across the bins, the same way',
      `${balance.before.spread.toFixed(2)} table-min`,
      `${balance.after.spread.toFixed(2)} table-min`,
    ),
    '',
    '## Before it lands',
    '',
    'Nothing here was reviewed: the job that opened this holds no opinion about the numbers, and it',
    'deliberately posts no `noacg/reviewed` stamp and turns no auto-merge on. Read the diff, then',
    'take it through the queue like any other branch - `/check`, then `/queue-merge`.',
    '',
    // The bot App token opened this pull request, so its own CI started with it; nothing needs a
    // dispatch any more (.github/workflows/e2e-durations-refresh.yml, scripts/queue-pr.mjs).
    'This pull request was opened with the bot\'s App token, so its CI has already run: `CI gate` is',
    'on it. `Reviewed` stays red until the review stamp exists, and `/queue-merge` re-runs it once it',
    'has posted the stamp. Auto-merge takes it from there.',
    '',
    `Opened by \`.github/workflows/e2e-durations-refresh.yml\`; \`node scripts/e2e-durations.mjs --refresh\` reproduces it while those runs' reports last.`,
  ].join('\n');
}

/** Rewrite the table, refusing a report that measured nothing. Returns the spec count, or 0. */
function writeTable(minutes, source, overhead) {
  if (Object.keys(minutes).length === 0) return 0;
  const written = {
    $comment: 'GENERATED - do not hand-edit. See scripts/e2e-durations.mjs for how to refresh it and why it exists.',
    source: {
      run: source.run,
      ...(source.runs ? { runs: source.runs, percentile: RECORD_PERCENTILE } : {}),
      workflow: 'ci.yml',
      branch: source.branch,
      sha: source.sha,
      mode: 'full',
      recordedAt: recordingDate(readTable().source, source, new Date().toISOString().slice(0, 10)),
    },
    // Keep whatever was measured last when this run could not produce a figure (blob reports
    // outlive the job payload, so a hand-fed report has no jobs to read) rather than dropping
    // back to the optimistic default, which would quietly widen the shard budget.
    overhead: overhead ?? readTable().overhead,
    minutes,
  };
  writeFileSync(TABLE, `${JSON.stringify(written, null, 2)}\n`);
  const total = totalOf(minutes);
  console.log(`e2e-durations: wrote ${Object.keys(minutes).length} specs, ${total.toFixed(1)} min total.`);
  return Object.keys(minutes).length;
}

function run(cmd, cmdArgs, opts = {}) {
  return execFileSync(cmd, cmdArgs, { encoding: 'utf8', shell: process.platform === 'win32', ...opts, windowsHide: true });
}

// Every GitHub read retries a 5xx or a dropped connection (gh-retry.mjs). The
// scheduled refreshes of 2026-11-23 and 2026-11-30 each died on one HTTP 502 from a jobs listing
// that answered fine minutes later, so the table went two weeks stale while
// `svg-templates.spec.ts` grew from 1 to about 10 minutes, and shard 14 of every full main run hit
// the 20-minute cap.
const ghRetried = withRetries(([cmdArgs, opts]) => run('gh', cmdArgs, opts));
const gh = (cmdArgs, opts = {}) => ghRetried([cmdArgs, opts]);

/**
 * Why this run's shard jobs are not a whole full suite, or `null` if they are.
 *
 * The names CI gives them (`E2E 3/9 (full)`) carry both facts the table needs: that every shard
 * measured the FULL plan rather than an affected subset, and that none of them is missing.
 */
export function fullRunRefusal(jobs) {
  const shards = [];
  for (const job of jobs) {
    const m = /^E2E (\d+)\/(\d+) \((\w+)\)$/.exec(job.name ?? '');
    if (m) shards.push({ index: Number(m[1]), of: Number(m[2]), mode: m[3], conclusion: job.conclusion });
  }
  if (shards.length === 0) return 'it ran no E2E shards';
  const subset = shards.filter((s) => s.mode !== 'full');
  if (subset.length > 0) return `it ran mode "${subset[0].mode}", not the full suite`;
  const expected = shards[0].of;
  if (shards.length !== expected) return `only ${shards.length} of its ${expected} shards reported`;
  const failed = shards.filter((s) => s.conclusion !== 'success');
  if (failed.length > 0) return `shard ${failed[0].index}/${expected} concluded "${failed[0].conclusion}"`;
  return null;
}

/**
 * The first `count` candidates, in order, whose jobs make a whole green full suite, as
 * `{ id, sha }`. A candidate whose job list cannot be read even after the retries is SKIPPED, not
 * fatal: it is one of up to sixty, and the recording still needs MIN_RECORD_RUNS that did read.
 * The scheduled refreshes of 2026-11-23 and 2026-11-30 each died on one such listing (HTTP 502 on
 * runs 45149694600 and 45786100069). The second one is not a blip: on 2026-12-07 its listing
 * still answered 502 after about ten seconds on every try at the 100 jobs per page `gh run view`
 * asks for, and in one second at five per page, so GitHub is timing out building that page and
 * asking again cannot help. A 4xx is still thrown: a token that may not read runs reads none.
 */
export function pickFullRuns(candidates, readJobs, count, log = console.log) {
  const found = [];
  for (const candidate of candidates) {
    if (found.length >= count) break;
    let jobs;
    try {
      jobs = readJobs(candidate.databaseId);
    } catch (e) {
      if (!transient(e)) throw e;
      log(`e2e-durations: skipping run ${candidate.databaseId} - GitHub could not list its jobs (${String(e?.stderr || e?.message).trim().split('\n')[0]}).`);
      continue;
    }
    const refusal = fullRunRefusal(jobs);
    if (refusal) {
      log(`e2e-durations: skipping run ${candidate.databaseId} - ${refusal}.`);
      continue;
    }
    found.push({ id: String(candidate.databaseId), sha: candidate.headSha });
  }
  return found;
}

/**
 * The newest green FULL ci.yml runs on `main` young enough to still have their blob reports,
 * newest first, as `{ id, sha }` - at most `count`. Sixty are listed because most main runs are
 * superseded or cancelled.
 */
function newestFullRuns(count) {
  const since = Date.now() - REPORT_DAYS * 86_400_000;
  const candidates = JSON.parse(
    gh(['run', 'list', '--workflow', 'ci.yml', '--branch', 'main', '--event', 'push', '--limit', '60',
      '--json', 'databaseId,conclusion,headSha,createdAt']),
  ).filter((r) => r.conclusion === 'success' && Date.parse(r.createdAt) >= since);
  return pickFullRuns(candidates, (id) => JSON.parse(gh(['run', 'view', String(id), '--json', 'jobs'])).jobs, count);
}

/**
 * One run's per-spec minutes: its shard reports downloaded and merged. Any failure THROWS: a run
 * quietly skipped would leave a recording of fewer runs than it says, and the refresh restores the
 * table it started with on a throw.
 */
function measureRun(runId, work) {
  const blobs = join(work, `blobs-${runId}`);
  const flat = join(work, `flat-${runId}`);
  mkdirSync(flat, { recursive: true });
  // stderr is piped, not inherited, so a failure's "HTTP 5xx" reaches the retry's test; each try
  // starts from an empty directory so a retry never meets a half-finished download.
  withRetries(() => {
    rmSync(blobs, { recursive: true, force: true });
    run('gh', ['run', 'download', runId, '--pattern', 'blob-report-*', '--dir', blobs], { stdio: ['ignore', 'inherit', 'pipe'] });
  })();
  // merge-reports wants every zip in ONE directory; `gh` gives each artifact its own.
  let zips = 0;
  for (const dir of readdirSync(blobs)) {
    for (const file of readdirSync(join(blobs, dir))) {
      if (!file.endsWith('.zip')) continue;
      copyFileSync(join(blobs, dir, file), join(flat, `${dir}-${file}`));
      zips += 1;
    }
  }
  if (zips === 0) throw new Error(`run ${runId} has no blob reports left - they expire after 7 days.`);
  // The merged report goes to a FILE, never stdout. Playwright's JSON reporter prints to stdout
  // and `merge-reports` exits the moment it returns; on Linux a write to a pipe is asynchronous,
  // so the exit cut the report off mid-string (at 146 KB of about 2 MB on run 35591672899, the
  // first scheduled refresh) and JSON.parse threw. On Windows, where this was first run by hand,
  // the same pipe is synchronous, which is why it worked there and never in the workflow.
  const report = join(work, `merged-${runId}.json`);
  run('npx', ['playwright', 'merge-reports', '--reporter=json', flat], {
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: report },
  });
  return minutesByFile(JSON.parse(readFileSync(report, 'utf8')));
}

/** The run ids named after `--record`: numeric arguments only, each once. */
export function recordRunIds(args) {
  return [...new Set(args.filter((a) => /^\d+$/.test(a)))];
}

/** Download recent runs' shard reports and rewrite the table from what they measured. */
function record(runIds) {
  let targets;
  if (runIds.length) {
    // Named runs, each checked whole. Several are named when only some recent runs measure what
    // the table should (the suite moved to the e2e build in #2530: older runs timed the dev server).
    targets = [];
    for (const runId of runIds) {
      const view = JSON.parse(gh(['run', 'view', String(runId), '--json', 'jobs,headSha']));
      const refusal = fullRunRefusal(view.jobs);
      if (refusal) {
        console.error(`e2e-durations: run ${runId} is not a whole full suite - ${refusal}. Refusing to record it.`);
        return 1;
      }
      targets.push({ id: String(runId), sha: view.headSha });
    }
    // Newest first, as newestFullRuns gives them: the table's source and overhead come from targets[0].
    targets.sort((a, b) => Number(b.id) - Number(a.id));
  } else {
    targets = newestFullRuns(RECORD_RUNS);
    if (targets.length < MIN_RECORD_RUNS) {
      console.error(
        `e2e-durations: only ${targets.length} green full run(s) on main in the last ${REPORT_DAYS} days, ` +
          `and a recording needs ${MIN_RECORD_RUNS} - refusing. Name a run id to record one run on purpose.`,
      );
      return 1;
    }
  }

  const work = mkdtempSync(join(tmpdir(), 'e2e-durations-'));
  try {
    const measuredRuns = targets.map((target) => {
      console.log(`e2e-durations: measuring run ${target.id} (${target.sha.slice(0, 8)}).`);
      return { ...target, minutes: measureRun(target.id, work) };
    });
    if (measuredRuns.some((r) => Object.keys(r.minutes).length === 0)) {
      console.error('e2e-durations: a run merged to no test results - refusing to write the table.');
      return 1;
    }
    const newest = measuredRuns[0];
    const minutes = measuredRuns.length === 1 ? newest.minutes : slowRunnerMinutes(measuredRuns.map((r) => r.minutes));
    console.log(
      `e2e-durations: recording ${Object.keys(minutes).length} specs from ${measuredRuns.length} run(s)` +
        (measuredRuns.length > 1 ? ` at the ${Math.round(RECORD_PERCENTILE * 100)}th percentile.` : '.'),
    );

    // The per-job OVERHEAD, from the newest run, against that run's OWN test total: the test factor
    // is what a step costs beyond its tests on the same runner, not a comparison across runners.
    // `gh run view --json jobs` does not carry step timings, so this asks the REST endpoint that
    // does; a failure here is not fatal, because a refreshed per-spec table with last week's
    // overhead is strictly better than no refresh.
    let overhead = null;
    try {
      // `per_page=100` rather than `--paginate`: this endpoint answers with an OBJECT, and
      // `--paginate` concatenates one JSON document per page, which `JSON.parse` refuses the
      // moment a run has more than 30 jobs. That failure would land in the catch below and read
      // as "no job timings in reach", quietly freezing the overhead at whatever was last
      // recorded. A ci.yml run is ~20 jobs, so one page of 100 is the whole answer.
      const payload = JSON.parse(
        gh(['api', `repos/{owner}/{repo}/actions/runs/${newest.id}/jobs?per_page=100`]),
      );
      overhead = overheadFrom(payload.jobs, totalOf(newest.minutes));
    } catch (error) {
      console.log(`e2e-durations: could not read run ${newest.id}'s job timings (${error.message.split('\n')[0]}).`);
    }
    if (overhead) {
      console.log(
        `e2e-durations: overhead p90 ${overhead.jobMinutes} min per job (median ${overhead.medianJobMinutes}), ` +
          `test factor ${overhead.testFactor}, from ${overhead.samples} shard(s).`,
      );
    } else {
      console.log('e2e-durations: no shard job timings in reach - keeping the overhead already recorded.');
    }

    const source = { run: newest.id, branch: 'main', sha: newest.sha };
    if (measuredRuns.length > 1) source.runs = measuredRuns.map((r) => r.id);
    writeTable(minutes, source, overhead);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * RE-RECORD, THEN DECIDE WHETHER ANYBODY SHOULD BE ASKED TO LOOK.
 *
 * The scheduled half of the refresh (.github/workflows/e2e-durations-refresh.yml). It records the
 * table the way a person would, judges the result against `REFRESH_THRESHOLDS`, and leaves the
 * working tree holding EITHER a refreshed table worth a pull request or the byte-for-byte file it
 * started with. The workflow needs no opinion of its own: a dirty `scripts/e2e-durations.json` is
 * the whole signal, and `material=` on $GITHUB_OUTPUT says the same thing without reading git.
 *
 * It never commits, pushes or opens anything - that is the workflow's half, deliberately, because
 * a script that can both measure the shard budget and land the measurement is the thing this
 * mechanism was built to avoid.
 *
 * @param {string|undefined} runId a run to record from, or undefined for the newest green full one
 * @param {string|undefined} bodyPath where to write the pull request body
 */
async function refresh(runId, bodyPath) {
  // The exact bytes, not a re-serialisation: an immaterial refresh has to leave NO diff at all,
  // and `writeTable` stamps a fresh `recordedAt` that would be one on its own.
  const held = readFileSync(TABLE, 'utf8');
  const before = readTable();
  // ONE RESTORE PATH FOR EVERY WAY OUT BUT THE GOOD ONE. A recording that died half way - expired
  // artifacts, a `gh` outage, a packer that threw over a malformed entry - must not leave the table
  // in whatever state it reached: the contract above is that this leaves one of two files on disk,
  // and a failure that leaves a third is the one nobody would think to look for.
  try {
    const recorded = record(runId ? [runId] : []);
    if (recorded !== 0) {
      writeFileSync(TABLE, held);
      return recorded;
    }

    const after = readTable();
    const suite = specFilesOnDisk();
    const balance = await shardBalance(before, after, suite);
    const verdict = refreshVerdict(before, after, suite, balance);
    // What gets written wherever a person will read it: the whole case when there is one, and the
    // numbers that were NOT enough when there is not.
    const body = verdict.material ? refreshBody(before, after, verdict, balance) : quietBody(verdict);

    if (verdict.material) {
      console.log(`e2e-durations: the refresh is worth a pull request - ${verdict.reasons.length} reason(s).`);
      for (const reason of verdict.reasons) console.log(`  - ${reason}`);
      if (bodyPath) writeFileSync(bodyPath, `${body}\n`);
    } else {
      writeFileSync(TABLE, held);
      console.log('e2e-durations: nothing material moved, so the table is left exactly as it was.');
      console.log(`  ${body}`);
    }

    if (process.env.GITHUB_OUTPUT) {
      // One line each, and `summary` is deliberately one line: the workflow puts it in the commit
      // message, and a multi-line output needs a heredoc delimiter that a reader has to get right.
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `material=${verdict.material}\nrun=${after.source.run ?? ''}\nsummary=${refreshSummary(before, after, balance)}\n`,
      );
    }
    // The job summary is where the acceptance route sends a person, so a quiet week must not open
    // with a pull request body whose "why it is worth landing" section is empty.
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${body}\n`);
    return 0;
  } catch (error) {
    writeFileSync(TABLE, held);
    throw error;
  }
}

/**
 * THE RUN ID AND THE BODY PATH OUT OF A COMMAND LINE.
 *
 * `--body <path>` takes the next argument, so that argument must not also be read as the run id.
 * The `bodyAt === -1` guard is load-bearing and is why this is a function with a test: with no
 * `--body` at all, `indexOf` returns -1 and a bare `bodyAt + 1` excludes ARGUMENT ZERO - which is
 * the report path in `e2e-durations.mjs <merged-report.json>`, the one mode whose positional is not
 * preceded by a flag. Written that way first, it turned that whole mode into the usage error, with
 * nothing failing anywhere.
 */
export function parseArgs(args) {
  const bodyAt = args.indexOf('--body');
  return {
    bodyPath: bodyAt === -1 ? undefined : args[bodyAt + 1],
    positional: args.find((a, i) => !a.startsWith('--') && (bodyAt === -1 || i !== bodyAt + 1)),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const table = readTable();

  if (args.includes('--check') || args.length === 0) {
    const files = specFilesOnDisk();
    // The suite this report is ABOUT. An e2e directory that stopped resolving would leave every
    // table entry looking stale and nothing on disk looking unmeasured, which reads as a clean
    // report; saying the count out loud turns that into a refusal instead.
    measured(files.length, 'e2e spec files');
    const { unmeasured, stale } = drift(table.minutes, files);
    const total = totalOf(table.minutes);
    console.log(
      `e2e-durations: ${Object.keys(table.minutes).length} specs, ${total.toFixed(1)} min total, ` +
        `recorded ${table.source.recordedAt ?? '?'} from run ${table.source.run ?? '?'}.`,
    );
    const { jobMinutes, medianJobMinutes, testFactor, samples } = table.overhead;
    console.log(
      `  overhead ${samples > 0 ? `from ${samples} shard(s)` : '(DEFAULTS - never recorded; record one from a green full run)'}: ` +
        `${jobMinutes} min per job at p90, ${medianJobMinutes} at the median, test factor ${testFactor}. ` +
        `A shard can carry ${budgetMinutes(table).toFixed(1)} table-minutes and still fit its 20-minute cap.`,
    );
    // The two ends of the same measurement disagreeing is the install lottery coming back: on
    // 2026-09-04 the same install took 8 seconds on one shard and ten minutes on another in the
    // same run, and nothing said so until two shards were killed at the cap.
    if (samples > 0 && jobMinutes - medianJobMinutes > 2) {
      console.log(
        `  the slowest shard's setup is ${(jobMinutes - medianJobMinutes).toFixed(1)} min above the median - ` +
          'per-job cost is unstable, and the budget above is being sized by the bad days.',
      );
    }
    if (unmeasured.length > 0) {
      console.log(`  ${unmeasured.length} spec file(s) not in the table (each counted as the median):`);
      for (const f of unmeasured) console.log('   -', f);
    }
    if (stale.length > 0) {
      console.log(`  ${stale.length} table entry/entries no longer on disk (ignored):`);
      for (const f of stale) console.log('   -', f);
    }
    // Deliberately exit 0 either way. A stale table costs wall clock and never coverage
    // (see the header), so this REPORTS - it is not a gate, and must not become one.
    return 0;
  }

  const { positional, bodyPath } = parseArgs(args);

  if (args.includes('--refresh')) return refresh(positional, bodyPath);

  if (args.includes('--record')) return record(recordRunIds(args));

  if (!positional) {
    console.error(
      'usage: node scripts/e2e-durations.mjs [--check | --record [run-id...] | --refresh [run-id] [--body <path>] | <merged-report.json>]',
    );
    return 1;
  }
  const minutes = minutesByFile(JSON.parse(readFileSync(positional, 'utf8')));
  if (
    writeTable(minutes, {
      run: process.env.E2E_DURATIONS_RUN ?? table.source.run ?? 'unknown',
      branch: process.env.E2E_DURATIONS_BRANCH ?? 'main',
      sha: process.env.E2E_DURATIONS_SHA ?? 'unknown',
    }) === 0
  ) {
    console.error(`e2e-durations: ${positional} contained no test results - refusing to write an empty table.`);
    return 1;
  }
  return 0;
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  process.argv[1].replaceAll('\\', '/').toLowerCase().endsWith('e2e-durations.mjs');
// `main` is async only because `--refresh` reaches for the planner (`shardBalance`); every other
// mode still returns its exit code synchronously and is awaited here for nothing.
if (isEntrypoint) main().then((code) => process.exit(code));
