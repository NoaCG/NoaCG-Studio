#!/usr/bin/env node
// TWO CONFIGURED RUNS AT ONCE ON ONE RUNNER, each against a local Supabase stack of its own.
//
//   node scripts/configured-lanes.mjs count                 lanes=<1|2> for this runner, to GITHUB_OUTPUT
//   node scripts/configured-lanes.mjs save <lane>           keep the stack just started for that lane
//   node scripts/configured-lanes.mjs run [playwright args] run every lane, report exit=<code>
//
// Read from the environment: SHARD_SPECS (the plan's bins), SHARD_INDEX and SHARD_TOTAL (runners).
//
// WHY (issue #3873). The configured tests mostly wait: for a lease to end, a heartbeat to be missed,
// or a window in which nothing may happen. One run left 68% of the runner's processor idle, so a
// second one beside it nearly halves the time without shortening any wait.
//
// NOTHING IS SHARED between two lanes: each has its own stack (its own database, so also its own
// accounts and `system_settings` switches), its own build of the app (a build carries its stack's
// URL), server and port, Vite cache, output folder and blob report. Inside a lane the suite runs as
// it always did: one worker, files in order.
//
// THE BUILT APP, NOT THE DEV SERVER (NOACG_E2E_ON_BUILD, playwright.live.config.ts), as the browser
// tests and hosted-latency.yml. On the dev server each cold page asks for about a thousand source
// files, and the slowest of GitHub's runners could not drive the five-person walk's pages inside its
// 120 s (run 52236658393, twice; the walk ended 0.3 s into its last check).
//
// BINS. The plan (configured-shards.mjs) lists one bin of files per lane. Runner i of n runs bin i
// and, when there is one, bin i + n beside it. A bin after those holds the plan's
// ALONE tests: it runs on the first lane's stack once both have ended, and the others skip them. A blob report is named for its BIN, so the verdict misses a
// lane that sent none exactly as it misses a runner.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { isLocalStackUrl, KEY_VARS } from './configured-target.mjs';
import { ALONE } from './configured-shards.mjs';
import { specFilterArg } from './e2e-spec-names.mjs';

/** What the configured-stack action exports for one stack beside its admin key (KEY_VARS), and so
 *  what tells two lanes apart. */
export const STACK_ENV = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_DB_URL', 'SUPABASE_WORKDIR', 'NOACG_STACK_PROJECT', 'NOACG_STACK_SLOT'];

/**
 * The bins one runner runs, first lane first. Throws on a runner with nothing to do: Playwright
 * reads no filter as EVERY test.
 *
 * @param {string[][]} bins
 * @param {number} index 1-based runner
 * @param {number} total runners
 * @returns {{ lane: number, bin: number, files: string[], alone: boolean }[]}
 */
export function lanesOf(bins, index, total) {
  const lanes = [];
  for (let bin = index; Array.isArray(bins) && index >= 1 && total >= 1 && bin <= bins.length; bin += total) {
    const alone = lanes.length >= 2;
    lanes.push({ lane: alone ? 1 : lanes.length + 1, bin, files: bins[bin - 1], alone });
  }
  if (lanes.length === 0 || lanes.some((l) => !Array.isArray(l.files) || l.files.length === 0)) {
    throw new Error(`shard ${index}/${total} has no spec files in the plan`);
  }
  return lanes;
}

/** Which tests of its files a bin runs, when the plan has a bin for the tests that run alone. */
export function testFilter(bins, total, { alone }) {
  return bins.length > 2 * total ? [alone ? '--grep' : '--grep-invert', ALONE.title] : [];
}

/** A lane's own environment over the job's: its stack, and everything two runs would fight over. */
export function laneEnv({ lane, bin, files }, stack, base = process.env) {
  const missing = STACK_ENV.filter((k) => !stack[k]);
  if (!KEY_VARS.some((k) => stack[k])) missing.push('admin key');
  if (missing.length) throw new Error(`lane ${lane}'s stack has no ${missing.join(', ')}`);
  if (!isLocalStackUrl(stack.VITE_SUPABASE_URL)) throw new Error(`lane ${lane}'s stack is not a local one`);
  return {
    ...base,
    ...stack,
    DEV_PORT: String(5174 + 10 * (lane - 1)),
    NOACG_VITE_CACHE_DIR: `node_modules/.vite-lane-${lane}`,
    NOACG_E2E_ON_BUILD: '1',
    NOACG_E2E_DIST: `dist-e2e-lane-${lane}`,
    NOACG_E2E_EXPECTED_SPECS: files.map((f) => `e2e/configured/${f}`).join(' '),
    PLAYWRIGHT_BLOB_OUTPUT_DIR: `blob-report/bin-${bin}`,
  };
}

const stackFile = (lane) => path.join(process.env.RUNNER_TEMP ?? '/tmp', `configured-lane-${lane}.json`);

function output(line) {
  console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
}

/** Run a command with a lane's environment, its output prefixed when another runs beside it. */
function runFor(env, args, prefix) {
  const child = spawn('npx', ['--no-install', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (l) => console.log(`${prefix}${l}`));
  }
  return new Promise((resolve) => {
    child.on('error', (e) => { console.error(`${prefix}${e.message}`); resolve(1); });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/** The app built for a lane's stack, into the folder its Playwright run serves (NOACG_E2E_DIST). */
const buildArgs = (env) => ['vite', 'build', '--mode', 'e2e', '--outDir', env.NOACG_E2E_DIST, '--logLevel', 'warn'];

const testArgs = (lane, args) => ['playwright', 'test', '--config=playwright.live.config.ts', ...args, `--output=test-results/bin-${lane.bin}`, ...lane.files.map(specFilterArg)];

/** Move a lane's blob to the name the verdict looks for. */
function nameBlob({ bin }) {
  const dir = `blob-report/bin-${bin}`;
  const zip = existsSync(dir) && readdirSync(dir).find((f) => f.endsWith('.zip'));
  if (zip) renameSync(path.join(dir, zip), `blob-report/report-${bin}.zip`);
  rmSync(dir, { recursive: true, force: true });
}

async function main([command, ...args]) {
  if (command === 'save') {
    const lane = Number(args[0]);
    if (!(lane >= 1)) throw new Error('save needs the lane number');
    writeFileSync(stackFile(lane), JSON.stringify(Object.fromEntries([...STACK_ENV, ...KEY_VARS].filter((k) => process.env[k]).map((k) => [k, process.env[k]]))), { mode: 0o600 });
    return;
  }
  const bins = JSON.parse(process.env.SHARD_SPECS || '[]');
  const total = Number(process.env.SHARD_TOTAL);
  const lanes = lanesOf(bins, Number(process.env.SHARD_INDEX), total);
  if (command === 'count') return output(`lanes=${lanes.filter((l) => !l.alone).length}`);
  if (command !== 'run') throw new Error('usage: configured-lanes.mjs count | save <lane> | run [playwright args]');
  // Every lane's environment before any lane starts, so a stack that was never saved runs nothing.
  const runs = lanes.map((l) => ({ lane: l, env: laneEnv(l, JSON.parse(readFileSync(stackFile(l.lane), 'utf8'))) }));
  for (const { lane, bin, files } of lanes) console.log(`::notice title=Configured E2E ${process.env.SHARD_INDEX}, stack ${lane}::bin ${bin}, ${files.length} spec file(s): ${files.join(' ')}`);
  const prefix = ({ bin }) => (lanes.length > 1 ? `[${bin}] ` : '');
  // One build for each stack, side by side. The bin that runs alone uses the first stack's.
  const built = await Promise.all(runs.filter((r) => !r.lane.alone).map((r) => runFor(r.env, buildArgs(r.env), prefix(r.lane))));
  if (built.some((code) => code !== 0)) throw new Error('the app did not build, so no test ran');
  const running = [];
  for (const { lane, env } of runs) {
    if (lane.alone) await Promise.all(running);
    running.push(runFor(env, testArgs(lane, [...args, ...testFilter(bins, total, lane)]), prefix(lane)));
  }
  const codes = await Promise.all(running);
  lanes.forEach(nameBlob);
  // A red suite still ends this step green: the outcome is read from the merged report.
  output(`exit=${codes.find((c) => c !== 0) ?? 0}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((e) => {
    console.error(`::error title=Configured lanes::${e.message}`);
    process.exitCode = 1;
  });
}
