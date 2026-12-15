#!/usr/bin/env node
// THE SHORT-PROMPT BENCH (docs/work-specs/agent-polished-default/spec.md, D2 and AC-1 to AC-3).
//
//   node scripts/short-bench.mjs --run S<n> --stage <name> --model <id> --effort <level>
//        [--briefs id,..] [--lanes 1-3] [--out <dir>]
//                         SUBSCRIPTION. One `claude -p` per short brief (benchmarks/harness/short/
//                         briefs.json) with this checkout's CLI (cli/dist) and skill (cli/plugin),
//                         the ladder's prompt and 20 minutes, the forced look required. Each cell's
//                         arm is the stage, so two stages' cells in one run directory pair. Every
//                         session goes in the harness ledger under phase S<n>, at $0 credit.
//   node scripts/short-bench.mjs --judge <runDir> [--concurrency 1-4]
//                         SUBSCRIPTION. The ladder's frozen judge on every cell, singles only, three
//                         readings a graphic (harness-ladder D8 as amended).
//   node scripts/short-bench.mjs --tally <runDir>
//                         FREE. Delivered, usable (airable with no basic mistake, validator clean,
//                         no missing action) and cost per brief, counted as the ladder counts
//                         (tallyRung), written to tally.json.
//
// Funding: on the owner's own machine the children get the OAuth token from the main checkout's
// .env, as the harness bench's. In a Claude Code cloud session there is no token to pass; there
// Claude Code is logged in to the owner's subscription through the session's proxy, and the
// children use it (lib/subscription.mjs sessionProxyEnv). Either way `claude auth status` must
// read `oauth_token` before anything starts.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainEnv } from './lite-eval-paths.mjs';
import { judgeRun, runCells } from './harness-bench.mjs';
import { loadHarnessApi } from '../benchmarks/harness/lib/api-runtime.mjs';
import { subscriptionArm } from '../benchmarks/harness/lib/arms.mjs';
import { makeCli, CLI_ENTRY } from '../benchmarks/harness/lib/cli.mjs';
import { buildGallery } from '../benchmarks/harness/lib/gallery.mjs';
import { LEDGER_FILE, PHASE, readLedger, writeLedger } from '../benchmarks/harness/lib/ledger.mjs';
import { ladderJudge, rungMarkdown, SINGLE_READINGS, tallyRung } from '../benchmarks/harness/lib/ladder.mjs';
import { checkSubscriptionAuth, claudeExecutable, subscriptionEnv } from '../benchmarks/harness/lib/subscription.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SHORT_BRIEFS = path.join(ROOT, 'benchmarks', 'harness', 'short', 'briefs.json');

/** The short briefs, or the ones `ids` names. */
export function shortBriefs(ids = [], file = SHORT_BRIEFS) {
  const bank = JSON.parse(readFileSync(file, 'utf8')).briefs;
  const unknown = ids.filter((id) => !bank.some((b) => b.id === id));
  if (unknown.length) throw new Error(`no short brief ${unknown.join(', ')}`);
  return ids.length ? bank.filter((b) => ids.includes(b.id)) : bank;
}

/** A short-prompt phase: `S1`, `S2`..., the harness ledger's spelling for this set. */
export function shortPhase(phase) {
  if (!/^S/.test(phase ?? '') || !PHASE.test(phase)) throw new Error(`--run needs a short-prompt phase like S1, got "${phase ?? ''}"`);
  return phase;
}

/** How the children reach the subscription: the owner's token where there is one, else a cloud
 *  session's own proxy. Neither: refused. */
export function funding({ token = mainEnv().CLAUDE_CODE_OAUTH_TOKEN, from = process.env } = {}) {
  if (token) return { token, sessionProxy: false };
  if (from.CLAUDE_CODE_REMOTE === 'true') return { token: null, sessionProxy: true };
  throw new Error('no CLAUDE_CODE_OAUTH_TOKEN in the main checkout .env, and not a Claude Code cloud session: nothing can reach the subscription');
}

const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const list = (name) => (value(name, '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
function fail(message) {
  console.error(`short-bench: ${message}`);
  process.exit(2);
}
const orFail = (step) => {
  try {
    return step();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
};

async function run() {
  const phase = orFail(() => shortPhase(value('run')));
  const stage = value('stage');
  const model = value('model');
  const effort = value('effort');
  if (!/^[a-z0-9-]+$/.test(stage ?? '')) fail('--stage <name>, lowercase words and hyphens: it names the arm the cells pair by');
  if (!model || !effort) fail('--model and --effort: the exact model id and effort the sessions run');
  const lanes = Number(value('lanes', '1'));
  if (!Number.isInteger(lanes) || lanes < 1 || lanes > 3) fail('--lanes takes 1 to 3 sessions at once');
  const briefs = orFail(() => shortBriefs(list('briefs')));
  if (!existsSync(CLI_ENTRY)) fail('the CLI in cli/dist is missing: run `npm run build` in cli/');
  const url = process.env.NOACG_URL || 'https://noacg.studio';
  const cli = makeCli({ url });
  const doctor = await cli(['doctor', '--json']);
  if (doctor.code !== 0) fail(`no NoaCG bridge at ${url}: ${doctor.stderr.slice(-300)}`);
  const runDir = path.resolve(value('out', path.join(os.tmpdir(), 'noacg-short', `${phase}-${stage}-${stamp()}`)));
  if (runDir.startsWith(ROOT + path.sep)) fail(`--out must be outside the repository (${ROOT}): a session there would load this repo's instructions`);
  mkdirSync(runDir, { recursive: true });
  const arm = { ...orFail(() => subscriptionArm({ claude: claudeExecutable(), ...funding(), model, effort, url })), id: stage };
  const auth = orFail(() => arm.preflight(path.join(runDir, 'preflight')));
  console.log(`SHORT ${phase} ${stage}: ${briefs.length} brief(s), ${model} at ${effort}, the subscription's ${auth.authMethod}${funding().sessionProxy ? " through this cloud session's proxy" : ''}, ${lanes} lane(s), against ${url} -> ${runDir}`);
  const ledger = readLedger(LEDGER_FILE);
  const api = await loadHarnessApi();
  try {
    const cells = briefs.map((brief, i) => ({ id: `${brief.id}.${stage}`, brief, arm, ...(lanes > 1 ? { lane: `lane-${i % lanes}` } : {}) }));
    await runCells({ cells, runDir, cli, ledger, entry: { phase, stage, budgetCents: 1, requireReview: true }, api, runId: `${phase}-${stage}-${stamp()}`, lanes: true, onCell: () => writeLedger(LEDGER_FILE, ledger) });
    // A run resumed into the same directory (a paused cell run again) keeps its earlier cells: the
    // summary and the gallery are of every cell there.
    const done = runCellsIn(runDir);
    const gallery = buildGallery({ runDir, cells: done, briefs: shortBriefs() });
    writeFileSync(path.join(runDir, 'summary.json'), `${JSON.stringify({ phase, stage, model, effort, url, runDir, cells: done.map((d) => ({ id: d.id, ...d.cell })), gallery }, null, 2)}\n`);
    console.log(`Gallery: ${gallery.review}`);
  } finally {
    await api.cleanup();
  }
}

/** Every cell a run directory holds, in the shape runCells returns. */
export function runCellsIn(runDir) {
  const cellsDir = path.join(runDir, 'cells');
  return readdirSync(cellsDir).filter((d) => existsSync(path.join(cellsDir, d, 'cell.json'))).sort().map((d) => {
    const cell = JSON.parse(readFileSync(path.join(cellsDir, d, 'cell.json'), 'utf8'));
    return { id: d, dir: path.join(cellsDir, d), brief: cell.brief, arm: cell.arm, model: cell.model, cell };
  });
}

async function judge() {
  const runDir = path.resolve(value('judge', ''));
  if (!existsSync(path.join(runDir, 'cells'))) fail('--judge needs a run directory holding cells/');
  const summary = JSON.parse(readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
  const claude = claudeExecutable();
  const env = orFail(() => subscriptionEnv({ ...funding(), home: path.join(runDir, 'judge', 'home'), pathDirs: [path.dirname(process.execPath), path.dirname(claude), '/usr/bin'] }));
  orFail(() => checkSubscriptionAuth({ claude, env }));
  const concurrency = Number(value('concurrency', '2'));
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) fail('--concurrency takes 1 to 4');
  const r = await judgeRun({ runDir, phase: summary.phase, judge: orFail(() => ladderJudge(ROOT)), singlesOnly: true, readings: SINGLE_READINGS.count, claude, env, concurrency }).catch((e) => fail(e instanceof Error ? e.message : String(e)));
  console.log(`Judged with ${r.judge.model} (${r.judge.fingerprint.slice(0, 12)}): ${r.file}`);
}

/** A run's figures, counted as a ladder rung over the short set's order, with no screen or match. */
export function tallyShort({ runDir, root = ROOT, briefsFile = SHORT_BRIEFS }) {
  const cellsDir = path.join(runDir, 'cells');
  const cells = readdirSync(cellsDir).filter((d) => existsSync(path.join(cellsDir, d, 'cell.json'))).map((d) => JSON.parse(readFileSync(path.join(cellsDir, d, 'cell.json'), 'utf8')));
  const file = path.join(runDir, 'judgements.jsonl');
  const judgements = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const order = [...new Set(cells.map((c) => c.brief))].sort((a, b) => shortBriefs([], briefsFile).findIndex((x) => x.id === a) - shortBriefs([], briefsFile).findIndex((x) => x.id === b));
  return tallyRung({ cells, judgements, fingerprint: ladderJudge(root).fingerprint, order, match: false });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (argv.includes('--run')) await run();
  else if (argv.includes('--judge')) await judge();
  else if (argv.includes('--tally')) {
    const runDir = path.resolve(value('tally', ''));
    const tally = orFail(() => tallyShort({ runDir }));
    writeFileSync(path.join(runDir, 'tally.json'), `${JSON.stringify(tally, null, 2)}\n`);
    console.log(rungMarkdown(path.basename(runDir), tally));
    console.log(`\n${path.join(runDir, 'tally.json')}`);
  } else fail('--run S<n> ..., --judge <runDir> or --tally <runDir>');
}
