#!/usr/bin/env node
// THE SHORT-PROMPT BENCH (docs/work-specs/agent-polished-default/spec.md, D2 and AC-1 to AC-3).
//
//   node scripts/short-bench.mjs --run S<n> --stage <name> --model <id> --effort <level>
//        [--set short|intensity|tuning|recipe-<id>] [--plugin <dir>] [--briefs id,..] [--lanes 1-3] [--out <dir>]
//        [--codex <binary or codex.js>] Use one fresh Codex CLI session on a ChatGPT subscription.
//                         SUBSCRIPTION. By default one `claude -p` per brief of the set (`short`, benchmarks/
//                         harness/short/briefs.json; `intensity`, three of those prompts plain,
//                         subtle and impressive, intensity.json beside it; `tuning`, the harness's 15 long library briefs;
//                         `recipe-<id>`, a recipe's round, benchmarks/agent/recipes/)
//                         with this checkout's CLI (cli/dist) and the plugin `--plugin` names
//                         (default cli/plugin, this checkout's skill), the ladder's prompt and 20
//                         minutes, the forced look required. Each cell's arm is the stage, so two
//                         stages' cells in one run directory pair. A stage resumed into its directory
//                         skips the cells that ran, and is refused with another model, effort or
//                         plugin. Every session goes in the harness ledger under S<n>, at $0 credit.
//   node scripts/short-bench.mjs --judge <runDir> [--pairs] [--concurrency 1-4]
//                         SUBSCRIPTION. Without --pairs: the ladder's frozen judge on every cell,
//                         singles only, three readings a graphic (harness-ladder D8 as amended).
//                         With --pairs: the exam's frozen judge (D2) on each brief's two stages,
//                         both orders, delivered graphics only, no singles.
//   node scripts/short-bench.mjs --tally <runDir> [--stage <name>]
//                         FREE. Delivered, usable (airable with no basic mistake, validator clean,
//                         no missing action) and cost per brief, counted as the ladder counts
//                         (tallyRung), written to tally.json.
//   node scripts/short-bench.mjs --compare <runDir> --new <stage> --old <stage>
//                         FREE. The pairs each stage won, the ties and the briefs not paired (AC-2
//                         counts a tie as not won), with each stage's validator errors, missing
//                         actions and the pair judge's not-airable readings, in compare.json.
//
// Funding: on the owner's own machine the children get the OAuth token from the main checkout's
// .env, as the harness bench's. In a Claude Code cloud session there is no token to pass; there
// Claude Code is logged in to the owner's subscription through the session's proxy, and the
// children use it (lib/subscription.mjs sessionProxyEnv). Either way `claude auth status` must
// read `oauth_token` before anything starts.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainEnv } from './lite-eval-paths.mjs';
import { judgeRun, runCells } from './harness-bench.mjs';
import { loadHarnessApi } from '../benchmarks/harness/lib/api-runtime.mjs';
import { codexArm } from '../benchmarks/harness/lib/codex.mjs';
import { subscriptionArm } from '../benchmarks/harness/lib/arms.mjs';
import { makeCli, CLI_ENTRY } from '../benchmarks/harness/lib/cli.mjs';
import { buildGallery } from '../benchmarks/harness/lib/gallery.mjs';
import { LEDGER_FILE, PHASE, readLedger, writeLedger } from '../benchmarks/harness/lib/ledger.mjs';
import { ladderJudge, rungMarkdown, SINGLE_READINGS, tallyRung } from '../benchmarks/harness/lib/ladder.mjs';
import { loadJudge } from '../benchmarks/harness/lib/judge.mjs';
import { checkSubscriptionAuth, claudeExecutable, sessionProxyEnv, subscriptionEnv } from '../benchmarks/harness/lib/subscription.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SHORT_BRIEFS = path.join(ROOT, 'benchmarks', 'harness', 'short', 'briefs.json');
export const TUNING_BRIEFS = path.join(ROOT, 'benchmarks', 'harness', 'tuning', 'briefs.json');
/** The sets a run can take: the short prompts, three of them at three strengths (AC-3), the harness's long tuning briefs (library
 *  graphics only: the hand-written OGraf brief stays out, as in the harness, 4.2), and a recipe's
 *  own short briefs (docs/work-specs/agent-graphic-recipes/spec.md, D6). */
const RECIPE_ROUNDS = path.join(ROOT, 'benchmarks', 'agent', 'recipes');
export const SETS = {
  short: SHORT_BRIEFS,
  intensity: path.join(ROOT, 'benchmarks', 'harness', 'short', 'intensity.json'),
  tuning: TUNING_BRIEFS,
  ...Object.fromEntries(['timer', 'scoreboard', 'poll', 'winner', 'question-qr'].map((id) => [`recipe-${id}`, path.join(RECIPE_ROUNDS, id, 'briefs.json')])),
};
/** The plugin a stage runs unless `--plugin` names another: this checkout's skill. */
const DEFAULT_PLUGIN = 'cli/plugin';

/** A set's briefs, or the ones `ids` names. */
export function setBriefs(set = 'short', ids = []) {
  if (!SETS[set]) throw new Error(`--set ${set}: ${Object.keys(SETS).join(' or ')}`);
  const bank = JSON.parse(readFileSync(SETS[set], 'utf8')).briefs.filter((b) => b.kind === 'noacg');
  const unknown = ids.filter((id) => !bank.some((b) => b.id === id));
  if (unknown.length) throw new Error(`no ${set} brief ${unknown.join(', ')}`);
  return ids.length ? bank.filter((b) => ids.includes(b.id)) : bank;
}

/** A run directory's summary, or an empty one. A summary written before sets were named is the short set's. */
export function readSummary(runDir) {
  const file = path.join(runDir, 'summary.json');
  const s = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return { ...s, set: s.set ?? (s.phase ? 'short' : undefined) };
}

/** Why a stage cannot run into this directory with these settings, or null: one phase and one set
 *  a directory, and a stage keeps the model, effort, plugin and skill it started with, so a resume
 *  never turns one stage into a mixed experiment. A record from before skills were hashed has no
 *  `skill` to compare. */
export function resumeRefusal(summary, { phase, set, stage, model, effort, plugin, skill, engine = 'claude' }) {
  if (summary.phase && summary.phase !== phase) return `the directory holds a ${summary.phase} run, not ${phase}`;
  if (summary.set && summary.set !== set) return `the directory holds the ${summary.set} set, not ${set}`;
  const was = summary.stages?.[stage];
  if (!was) return null;
  const recorded = { engine: 'claude', ...was, plugin: was.plugin ?? DEFAULT_PLUGIN };
  const changed = [['engine', engine], ['model', model], ['effort', effort], ['plugin', plugin], ['skill', skill]].filter(([k, v]) => recorded[k] !== undefined && recorded[k] !== v).map(([k]) => k);
  return changed.length ? `stage ${stage} ran with another ${changed.join(' and ')}: name a new stage or directory` : null;
}

/** What a session reads as the skill: the plugin's skills and the skill `noacg docs` prints from
 *  beside the CLI, hashed together, so a skill edited in place is another skill. */
export function skillHash(pluginDir, docsSkillDir = path.join(ROOT, 'cli', 'skill')) {
  const h = createHash('sha256');
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((e) => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) return walk(f);
    h.update(path.relative(dir, f)).update(readFileSync(f));
  });
  for (const dir of [path.join(pluginDir, 'skills'), docsSkillDir]) if (existsSync(dir)) walk(dir);
  return h.digest('hex').slice(0, 16);
}

/** A short-prompt phase: `S1`, `S2`..., the harness ledger's spelling for this set. */
export function shortPhase(phase) {
  if (!/^S/.test(phase ?? '') || !PHASE.test(phase)) throw new Error(`--run needs a short-prompt phase like S1, got "${phase ?? ''}"`);
  return phase;
}

/** How the children reach the subscription: the owner's token where there is one, else a cloud
 *  session's own proxy. Neither: refused. */
// Only a real launch with no supplied settings may read the local credential.
export function funding({ token, from = process.env } = { token: mainEnv().CLAUDE_CODE_OAUTH_TOKEN }) {
  if (token) return { token, sessionProxy: false };
  if (sessionProxyEnv(from)) return { token: null, sessionProxy: true };
  throw new Error('no CLAUDE_CODE_OAUTH_TOKEN in the main checkout .env, and no Claude Code cloud session proxy (CLAUDE_CODE_REMOTE, its session id and ANTHROPIC_BASE_URL): nothing can reach the subscription');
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
  const set = value('set', 'short');
  const briefs = orFail(() => setBriefs(set, list('briefs')));
  const plugin = value('plugin', DEFAULT_PLUGIN);
  const pluginDir = path.resolve(ROOT, plugin);
  if (!existsSync(path.join(pluginDir, 'skills'))) fail(`--plugin ${plugin}: no plugin (no skills/ folder) there`);
  if (!existsSync(CLI_ENTRY)) fail('the CLI in cli/dist is missing: run `npm run build` in cli/');
  const url = process.env.NOACG_URL || 'https://noacg.studio';
  const cli = makeCli({ url });
  const doctor = await cli(['doctor', '--json']);
  if (doctor.code !== 0) fail(`no NoaCG bridge at ${url}: ${doctor.stderr.slice(-300)}`);
  const runDir = path.resolve(value('out', path.join(os.tmpdir(), 'noacg-short', `${phase}-${stage}-${stamp()}`)));
  if (runDir.startsWith(ROOT + path.sep)) fail(`--out must be outside the repository (${ROOT}): a session there would load this repo's instructions`);
  mkdirSync(runDir, { recursive: true });
  const skill = skillHash(pluginDir);
  const executable = value('codex');
  if (argv.includes('--codex') && !executable) fail('--codex needs an executable');
  const engine = executable ? 'codex' : 'claude';
  const refusal = resumeRefusal(readSummary(runDir), { phase, set, stage, model, effort, plugin, skill, engine });
  if (refusal) fail(`${runDir}: ${refusal}`);
  // The stage's settings are recorded before any cell runs, so a run stopped part way is still
  // held to them when it resumes.
  const stageRecord = { model, effort, url, plugin, skill, engine };
  const head = readSummary(runDir);
  writeFileSync(path.join(runDir, 'summary.json'), `${JSON.stringify({ ...head, phase, set, stages: { ...(head.stages ?? {}), [stage]: stageRecord }, runDir }, null, 2)}\n`);
  const funds = executable ? {} : orFail(() => funding());
  const arm = { ...orFail(() => executable
    ? codexArm({ executable, model, effort, url, pluginDir })
    : subscriptionArm({ claude: claudeExecutable(), ...funds, model, effort, url, pluginDir })), id: stage };
  const auth = orFail(() => arm.preflight(path.join(runDir, 'preflight')));
  console.log(`SHORT ${phase} ${stage}: ${briefs.length} ${set} brief(s), plugin ${plugin}, ${model} at ${effort}, the subscription's ${auth.authMethod}${funds.sessionProxy ? " through this cloud session's proxy" : ''}, ${lanes} lane(s), against ${url} -> ${runDir}`);
  const ledger = readLedger(LEDGER_FILE);
  // Each cell's entries go to the ledger as read from disk at that moment, so another run writing
  // the ledger meanwhile keeps its own entries.
  let written = ledger.entries.length;
  const record = () => {
    const fresh = readLedger(LEDGER_FILE);
    fresh.entries.push(...ledger.entries.slice(written));
    written = ledger.entries.length;
    writeLedger(LEDGER_FILE, fresh);
  };
  // Resumed into the same directory, a run skips a cell that already ran (not paused or refused).
  const pending = briefs.filter((b) => !ranIn(runDir, `${b.id}.${stage}`));
  if (pending.length < briefs.length) console.log(`  ${briefs.length - pending.length} cell(s) already ran in ${runDir}, not run again`);
  const api = await loadHarnessApi();
  try {
    const cells = pending.map((brief, i) => ({ id: `${brief.id}.${stage}`, brief, arm, ...(lanes > 1 ? { lane: `lane-${i % lanes}` } : {}) }));
    await runCells({ cells, runDir, cli, ledger, entry: { phase, stage, budgetCents: 1, requireReview: true }, api, runId: `${phase}-${stage}-${stamp()}`, lanes: true, onCell: record });
    // The summary and the gallery are of every cell in the directory, every stage's; each stage
    // keeps its own model and effort.
    const done = runCellsIn(runDir);
    const gallery = buildGallery({ runDir, cells: done, briefs: setBriefs(set) });
    const before = readSummary(runDir);
    writeFileSync(path.join(runDir, 'summary.json'), `${JSON.stringify({ phase, set, stages: { ...(before.stages ?? {}), [stage]: stageRecord }, runDir, cells: done.map((d) => ({ id: d.id, ...d.cell })), gallery }, null, 2)}\n`);
    console.log(`Gallery: ${gallery.review}`);
  } finally {
    await api.cleanup();
  }
}

/** A cell that ran to an end: anything but paused or refused, which may still run. */
export const finishedCell = (cell) => Boolean(cell) && !cell.refused && !['paused', 'refused'].includes(cell.outcome);

/** Whether the run directory holds a cell that ran (`finishedCell`). */
export function ranIn(runDir, id) {
  const file = path.join(runDir, 'cells', id, 'cell.json');
  return existsSync(file) && finishedCell(JSON.parse(readFileSync(file, 'utf8')));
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
  const summary = readSummary(runDir);
  if (!summary.phase) fail(`${runDir} has no summary.json naming its phase (is its run still going?)`);
  const claude = claudeExecutable();
  const env = orFail(() => subscriptionEnv({ ...funding(), home: path.join(runDir, 'judge', 'home'), pathDirs: [path.dirname(process.execPath), path.dirname(claude), process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : '/usr/bin'] }));
  orFail(() => checkSubscriptionAuth({ claude, env }));
  const concurrency = Number(value('concurrency', '2'));
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) fail('--concurrency takes 1 to 4');
  // Pairs: the exam's frozen judge, as D2 names it; singles: the ladder's, which keeps the exam
  // judge's weekly cap for the pairs (harness-ladder D8).
  const pairs = argv.includes('--pairs');
  // Each pair reading is a costly one, and the judge pairs every two stages it finds: two, no more.
  const stagesHere = [...new Set(runCellsIn(runDir).map((d) => d.arm))];
  if (pairs && stagesHere.length !== 2) fail(`--pairs needs exactly two stages in ${runDir}, found ${stagesHere.join(', ') || 'none'}: move the others out`);
  const how = pairs ? { judge: orFail(() => loadJudge(path.join(ROOT, 'benchmarks', 'harness', 'judge'))), pairsOnly: true, deliveredOnly: true } : { judge: orFail(() => ladderJudge(ROOT)), singlesOnly: true, readings: SINGLE_READINGS.count };
  if (!how.judge.frozen) fail(`the judge is not frozen: ${how.judge.reason}`);
  const r = await judgeRun({ runDir, phase: summary.phase, ...how, claude, env, concurrency }).catch((e) => fail(e instanceof Error ? e.message : String(e)));
  console.log(`Judged with ${r.judge.model} (${r.judge.fingerprint.slice(0, 12)}): ${r.file}`);
}

/** One stage's figures, counted as a ladder rung over the whole short set (a brief with no cell
 *  reads as not run, and the verdict as incomplete), with no screen or match. A directory holding
 *  one stage needs no `stage`. */
export function tallyShort({ runDir, stage = null, root = ROOT, set = readSummary(runDir).set ?? 'short' }) {
  const all = runCellsIn(runDir).map((d) => d.cell);
  const stages = [...new Set(all.map((c) => c.arm))];
  if (!stage && stages.length > 1) throw new Error(`${runDir} holds the stages ${stages.join(', ')}: name one with --stage`);
  const arm = stage ?? stages[0];
  const cells = all.filter((c) => c.arm === arm);
  const file = path.join(runDir, 'judgements.jsonl');
  const judgements = (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []).filter((j) => String(j.id).endsWith(`.${arm}`));
  const order = setBriefs(set).map((b) => b.id);
  return tallyRung({ cells, judgements, fingerprint: ladderJudge(root).fingerprint, order, match: false });
}

/**
 * AC-2's count, per brief: the stage the exam judge's combined pair answer preferred, or a tie (a
 * win for neither). A stage with no delivered, captured graphic (failed, not ready, no frames) loses its
 * brief to the other by default; with neither captured, or a pair both captured but not yet
 * answered, the brief is unjudged and the count is incomplete. Beside it, each stage's validator
 * errors, missing actions and not-airable pair readings, and, where the ladder judge's singles
 * exist for both stages, the new basic mistakes: briefs whose new graphic the majority reading
 * finds a basic mistake in while the old one had none.
 */
export function compareStages({ runDir, newStage, oldStage, set = readSummary(runDir).set ?? 'short' }) {
  const cells = runCellsIn(runDir).map((d) => ({ id: d.id, ...d.cell }));
  const file = path.join(runDir, 'judgements.jsonl');
  const exam = loadJudge(path.join(ROOT, 'benchmarks', 'harness', 'judge')).fingerprint;
  const pairs = (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []).filter((j) => j.task === 'pairwise' && !j.error && j.judge === exam);
  const rows = setBriefs(set).map((b) => {
    const n = cells.find((c) => c.brief === b.id && c.arm === newStage);
    const o = cells.find((c) => c.brief === b.id && c.arm === oldStage);
    // Only a graphic handed in as ready is weighed, as the exam weighed them (phase-8.md).
    const captured = (c) => c?.outcome === 'delivered' && Boolean(c?.capture?.frames);
    const pair = n && o ? pairs.find((j) => j.id.split('|').sort().join('|') === [n.id, o.id].sort().join('|')) : null;
    // A default needs both cells finished (`finishedCell`): one not run, paused or refused decides nothing.
    const byDefault = !finishedCell(n) || !finishedCell(o) || captured(n) === captured(o) ? null : captured(n) ? newStage : oldStage;
    const winner = pair ? (pair.combined === n.id ? newStage : pair.combined === o.id ? oldStage : 'tie') : byDefault;
    const notAirable = (cell) => (pair?.orders ?? []).filter((ord) => ord.answer?.airable?.[ord.a === cell?.id ? 'A' : 'B'] === false).length;
    const side = (c) => (c ? { outcome: c.outcome, validatorErrors: c.validation?.errors?.length ?? null, missing: c.operator?.missing ?? [], notAirableReadings: notAirable(c) } : null);
    return { brief: b.id, winner, ...(byDefault && !pair ? { byDefault: true } : {}), [newStage]: side(n), [oldStage]: side(o) };
  });
  const stagesHere = new Set(cells.map((c) => c.arm));
  const singles = (stage) => (stagesHere.has(stage) ? tallyShort({ runDir, stage, set }).rows : null);
  const [ns, os_] = [singles(newStage), singles(oldStage)];
  const judgedBoth = ns && os_ && ns.some((r) => r.judged) && os_.some((r) => r.judged);
  // A graphic the old stage made clean and the new one did not hand in counts too: a lost graphic.
  const cleanOld = (brief) => os_.find((x) => x.brief === brief && x.judged && !x.defects.length);
  const newBasicMistakes = judgedBoth ? ns.filter((r) => cleanOld(r.brief) && ((r.judged && r.defects.length) || !r.delivered)).map((r) => ({ brief: r.brief, mistakes: r.delivered ? r.defects.map((m) => m.kind) : ['not delivered', ...r.defects.map((m) => m.kind)] })) : null;
  // Singles not yet given for a delivered graphic, by cell id. Where singles were taken at all,
  // the count stays open until every one is in; with none for a stage, the count is not taken.
  const singlesTaken = Boolean(ns?.some((r) => r.judged) || os_?.some((r) => r.judged));
  const singlesMissing = singlesTaken ? [[ns, newStage], [os_, oldStage]].flatMap(([rs, st]) => (rs ?? []).filter((r) => r.delivered && !r.judged).map((r) => `${r.brief}.${st}`)) : [];
  const judged = rows.filter((r) => r.winner);
  const count = (w) => judged.filter((r) => r.winner === w).length;
  const errors = (st) => rows.filter((r) => r[st] && (r[st].validatorErrors || r[st].missing.length)).map((r) => r.brief);
  const notAirable = (st) => rows.filter((r) => r[st]?.notAirableReadings).map((r) => r.brief);
  return {
    set,
    newStage,
    oldStage,
    briefs: rows.length,
    judged: judged.length,
    won: { [newStage]: count(newStage), [oldStage]: count(oldStage), tie: count('tie') },
    // The judge's own preferences, without the briefs decided by default.
    preferredByJudge: { [newStage]: rows.filter((r) => !r.byDefault && r.winner === newStage).length, [oldStage]: rows.filter((r) => !r.byDefault && r.winner === oldStage).length },
    complete: rows.every((r) => r.winner) && !singlesMissing.length,
    singlesMissing,
    notPaired: rows.filter((r) => !r.winner).map((r) => r.brief),
    wonByDefault: rows.filter((r) => r.byDefault).map((r) => `${r.brief} (${r.winner})`),
    newBasicMistakes,
    validatorOrMissing: { [newStage]: errors(newStage), [oldStage]: errors(oldStage) },
    pairNotAirable: { [newStage]: notAirable(newStage), [oldStage]: notAirable(oldStage) },
    rows,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (argv.includes('--run')) await run();
  else if (argv.includes('--judge')) await judge();
  else if (argv.includes('--tally')) {
    const runDir = path.resolve(value('tally', ''));
    const stage = value('stage', null);
    const tally = orFail(() => tallyShort({ runDir, stage }));
    writeFileSync(path.join(runDir, stage ? `tally.${stage}.json` : 'tally.json'), `${JSON.stringify(tally, null, 2)}\n`);
    console.log(rungMarkdown(path.basename(runDir), tally));
    console.log(`\n${path.join(runDir, stage ? `tally.${stage}.json` : 'tally.json')}`);
  } else if (argv.includes('--compare')) {
    const runDir = path.resolve(value('compare', ''));
    const c = orFail(() => compareStages({ runDir, newStage: value('new') ?? fail('--new <stage>'), oldStage: value('old') ?? fail('--old <stage>') }));
    writeFileSync(path.join(runDir, 'compare.json'), `${JSON.stringify(c, null, 2)}\n`);
    console.log(`${c.set}: the judge preferred ${c.newStage} ${c.preferredByJudge[c.newStage]}, ${c.oldStage} ${c.preferredByJudge[c.oldStage]}; with defaults:`);
    console.log(`${c.set}: ${c.complete ? 'complete' : 'INCOMPLETE'}, ${c.judged} of ${c.briefs} decided${c.wonByDefault.length ? ` (by default: ${c.wonByDefault.join(', ')})` : ''}; ${c.newStage} won ${c.won[c.newStage]}, ${c.oldStage} won ${c.won[c.oldStage]}, ties ${c.won.tie}${c.notPaired.length ? `; not decided yet: ${c.notPaired.join(', ')}` : ''}`);
    if (c.singlesMissing.length) console.log(`  singles not complete for: ${c.singlesMissing.join(', ')}; the mistake count is not final`);
    console.log(`  new basic mistakes (singles, majority reading): ${c.newBasicMistakes === null ? 'not taken: no singles for one or both stages' : c.newBasicMistakes.map((m) => `${m.brief} (${m.mistakes.join(', ')})`).join('; ') || 'none'}`);
    for (const st of [c.newStage, c.oldStage]) console.log(`  ${st}: validator errors or missing actions on ${c.validatorOrMissing[st].join(', ') || 'none'}; a pair reading not airable on ${c.pairNotAirable[st].join(', ') || 'none'}`);
    console.log(path.join(runDir, 'compare.json'));
  } else fail('--run S<n> ..., --judge <runDir>, --tally <runDir> or --compare <runDir>');
}
