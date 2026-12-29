#!/usr/bin/env node
// THE CONFIGURED SUITE'S SHARDS: e2e/configured/ packed onto configured-suite.yml's runners by
// measured minutes.
//
//   node scripts/configured-shards.mjs [--github-output] [<earlier configured report.json> ...]
//
// The reports are Playwright JSON reports of earlier configured-suite runs, NEWEST FIRST. Prints
// one JSON object - { shardSpecs, matrix, weights } - and with --github-output also writes
// `shardspecs` and `matrix` for the jobs that need them.
//
// WHY (issue #1668). On one worker the suite reached 130 tests and 33.5 minutes of Playwright, and
// a run was cancelled by the 40-minute job cap with no verdict. Several specs watch live behaviour
// for 60 to 90 seconds on purpose, so every added test grows the total. Four runners, each with its
// own stack, give the verdict inside 15 minutes with the cap unchanged.
//
// THE SAME PACKER AS ci.yml AND THE NIGHTLY (`packShards`, longest first onto the lightest runner),
// weighed the nightly's way (`nightlyMinutes`: the slowest of the newest three runs that finished a
// file cleanly). Playwright's own `--shard` splits by test count in file order, which would put the
// long live-behaviour specs wherever the alphabet does. One difference from the nightly: a file
// that only ever ran with a failure (a quarantined spec fails every run until it is fixed) keeps
// its newest finished minutes rather than the median, because it is often among the heaviest.
//
// TWO STACKS PER RUNNER (issue #3873). A runner runs two bins at once, each against a stack of its own
// (scripts/configured-lanes.mjs), when that ends sooner than one after the other. `shardSpecs`
// holds one bin per stack and `matrix` one entry per runner: runner i of n runs bins i and i + n.
// The tests in ALONE then make one more bin, 2n + 1: runner 1 runs them after its other two, with
// nothing beside them, and every other bin leaves them out.
//
// A FIXED COUNT. The count follows hosted-latency.yml, which runs the same specs on four shards.
// When a shard nears the 15-minute verdict, raise CONFIGURED_SHARDS; never the job cap.
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { minutesFor, packShards } from './e2e-affected.mjs';
import { minutesByFile } from './e2e-durations.mjs';
import { nightlyMinutes } from './nightly-shards.mjs';
import { unfinishedByFile } from './nightly-triage.mjs';

/** Runners for one configured-suite run. Each brings up its own Supabase stack. */
export const CONFIGURED_SHARDS = 4;

const CONFIGURED_DIR = fileURLToPath(new URL('../e2e/configured/', import.meta.url));

/** Every spec file in e2e/configured/, sorted - the suite as the disk holds it. */
export function configuredSpecFiles() {
  return readdirSync(CONFIGURED_DIR).filter((f) => f.endsWith('.spec.ts')).sort();
}

/**
 * Per-file minutes: the nightly's clean-runs rule first, then the newest report that finished a
 * file at all, so a file that failed in every report still weighs what it costs.
 *
 * @param {object[]} reports Playwright JSON reports, newest first
 * @returns {Record<string, number>} basename -> minutes
 */
export function configuredMinutes(reports) {
  const finished = {};
  for (const report of [...reports].reverse()) {
    const unfinished = unfinishedByFile(report);
    for (const [file, m] of Object.entries(minutesByFile(report))) {
      if (!unfinished.has(file)) finished[file] = m;
    }
  }
  return { ...finished, ...nightlyMinutes(reports) };
}

/** The most runners a pull request's selection gets (ci.yml). More than a full run's four, because a
 *  pull request waits for these jobs and nothing waits for the full run on main. Six and not eight:
 *  the longest file takes 9 minutes by itself, and six runners already come down to that. */
export const SELECTED_SHARDS = 6;

/** Test-minutes one runner is aimed at when a pull request runs a selection (ci.yml, ci06). */
export const SELECTED_SHARD_MINUTES = 10;

/**
 * The weights both the runner count and the packing read: the suite's measured files, or, with
 * nothing measured, one minute each (zeros would all pack onto the first runner; ones split by count).
 */
function weightTable(suite, reports) {
  const known = Object.entries(configuredMinutes(reports)).filter(([f]) => suite.includes(f));
  return { known: known.length, table: { minutes: Object.fromEntries(known.length ? known : suite.map((f) => [f, 1])) } };
}

/**
 * How many runners a SELECTION gets: one per `SELECTED_SHARD_MINUTES` of its weight, at least one
 * and at most `SELECTED_SHARDS`, so a two-spec selection pays for one runner, not six.
 */
export function selectedShardCount(suite, reports = []) {
  const { table } = weightTable(suite, reports);
  return Math.min(SELECTED_SHARDS, Math.max(1, Math.ceil(minutesFor(suite, table) / SELECTED_SHARD_MINUTES)));
}

/** What a second stack on a runner costs: about 60 s to start and take down, and tests that run
 *  a little slower beside others (issue #3873, measured on GitHub's runners). */
export const SECOND_STACK_MINUTES = 2;

/** The tests that need a whole runner, by their file and title, and their minutes. The five-person
 *  test keeps six live pages busy: beside it, a page in the other run took 7.8 and 9.1 s to open, and
 *  the app gives up at 9 s (issue #3892). */
export const ALONE = { file: 'teams.spec.ts', title: 'five people on one production', minutes: 1.5 };

/**
 * @param {{ suite: string[], reports?: object[], shards?: number }} input `shards` is runners
 */
export function planConfigured({ suite, reports = [], shards = CONFIGURED_SHARDS }) {
  const { known, table } = weightTable(suite, reports);
  const single = packShards(suite, shards, table);
  const alone = suite.includes(ALONE.file);
  const minutes = (bin) => minutesFor(bin, table);
  const double = packShards(suite, shards * 2, table).sort((a, b) => minutes(a) - minutes(b));
  // Neighbours in length share a runner, the shortest two on the runner that also takes `alone`.
  const pairs = [...double.filter((_, i) => i % 2 === 0), ...double.filter((_, i) => i % 2 === 1)];
  const slowest = (bins) => Math.max(...bins.map(minutes));
  const twoStacks = double.length === shards * 2 && slowest(double) + (alone ? ALONE.minutes : 0) + SECOND_STACK_MINUTES < slowest(single);
  const shardSpecs = !twoStacks ? single : alone ? [...pairs, [ALONE.file]] : pairs;
  return {
    shardSpecs,
    matrix: { shardIndex: single.map((_, i) => i + 1), shardTotal: [single.length] },
    predicted: shardSpecs.map((bin) => Number(minutesFor(bin, table).toFixed(1))),
    weights: { measured: known, median: suite.length - known },
  };
}

/**
 * The report artifacts the verdict reads: each shard's newest attempt, out of every
 * `<artifact>-blob-<shard>-<attempt>` a re-run left (configured-merge/action.yml).
 */
export function newestAttempts(names) {
  const newest = new Map();
  for (const name of names) {
    const [, shard, attempt] = /^(.+-blob-\d+)-(\d+)$/.exec(name) ?? [];
    if (shard && !(newest.get(shard)?.attempt >= Number(attempt))) newest.set(shard, { name, attempt: Number(attempt) });
  }
  return [...newest.values()].map((n) => n.name);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    options: { 'github-output': { type: 'boolean' }, specs: { type: 'string' } },
    allowPositionals: true,
  });
  const reports = [];
  for (const file of positionals) {
    try {
      reports.push(JSON.parse(readFileSync(file, 'utf8')));
    } catch (error) {
      // Best effort: a report that cannot be read costs balance for its files, never the run.
      console.error(`configured-shards: ignoring ${file} - ${error.message}`);
    }
  }
  // `--specs '<json array>'`: a selection (ci.yml's pull-request job), sized by its own weight. A
  // name that is not a configured spec on disk is refused: it would run nothing and pass nothing.
  let suite = configuredSpecFiles();
  let shards = CONFIGURED_SHARDS;
  if (values.specs !== undefined) {
    const asked = JSON.parse(values.specs);
    if (!Array.isArray(asked) || asked.length === 0 || asked.some((f) => !suite.includes(f))) {
      console.error(`configured-shards: --specs must name configured specs on disk; got ${values.specs}`);
      process.exit(1);
    }
    suite = [...asked].sort();
    shards = selectedShardCount(suite, reports);
  }
  const plan = planConfigured({ suite, reports, shards });
  console.error(
    plan.weights.measured
      ? `configured-shards: ${plan.matrix.shardIndex.length} shards with ${plan.shardSpecs.length} stacks, predicted ${plan.predicted.join(', ')} test-minutes; ` +
          `weights from ${reports.length} earlier report(s) for ${plan.weights.measured} files, the median for ${plan.weights.median}.`
      : `configured-shards: ${plan.matrix.shardIndex.length} shards with ${plan.shardSpecs.length} stacks of ${plan.predicted.join(', ')} files - no earlier report, so split by file count.`,
  );
  const out = process.env.GITHUB_OUTPUT;
  if (values['github-output'] && out) {
    appendFileSync(out, `shardspecs=${JSON.stringify(plan.shardSpecs)}\nmatrix=${JSON.stringify(plan.matrix)}\n`);
  }
  process.stdout.write(`${JSON.stringify(plan)}\n`);
}
