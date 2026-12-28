#!/usr/bin/env node
// The whole test with the real Claude Code and Codex programs and the real NoaCG tools, and a
// pretend model behind them. No account is used. Needs both programs on the PATH and a browser.
//   node test/programs.mjs [claude] [codex]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noacgUrl } from '@noacg/cli/dist/config.js';
import { AGENTS, codexProtection, findAgent, untrusted } from '../src/agents.mjs';
import { getPart, keepPartsIn } from '../src/part.mjs';
import { writeReceipt } from '../src/receipt.mjs';
import { runTrial } from '../src/trial.mjs';
import { pretendEnv, pretendModel } from './pretend-model.mjs';

const names = process.argv.length > 2 ? process.argv.slice(2) : ['claude', 'codex'];
// Not the temporary folder: Codex lets commands write there without a question.
const root = fs.mkdtempSync(path.join(os.homedir(), 'noacg agent test '));

// In a packed Creator, Anthropic's part is not there yet.
keepPartsIn(path.join(root, 'parts'));
if (names.includes('claude')) await getPart();

/** Which version of its page noacg.studio gives now. Null when it does not say. */
const version = () => fetch(`${noacgUrl()}/version.json`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).then((answer) => answer.json()).then(({ commit }) => commit ?? null).catch(() => null);

/** Whether all that failed is that files changed beside the label. */
const onlyOtherChanges = ({ steps }) => steps.flatMap(({ id, facts }) => facts.filter(({ holds }) => !holds).map(({ text }) => `${id} ${text}`)).every((failed) => failed.startsWith('label other changes: '));

/** The noacg command writes parts of a graphic again with the page on noacg.studio. A version that comes out between
 *  the two checks of the label step changes files that no agent touched, so such a run is made once more, and both
 *  are in the receipt. Any other failure counts as it is. Gives the runs, the one that counts last. */
async function runOnOneVersion(id) {
  const before = await version();
  const result = await run(id, id);
  if (result.holds || !onlyOtherChanges(result)) return [result];
  const after = await version();
  if (!before || !after || before === after) return [result];
  console.log(`${AGENTS[id].name}: once more, because noacg.studio went from ${before.slice(0, 9)} to ${after.slice(0, 9)} in the meantime`);
  return [result, await run(id, `${id} again`)];
}

async function run(id, name) {
  const agent = AGENTS[id];
  const found = await findAgent(agent);
  if (found?.fit !== 'ok') throw new Error(`${agent.name}: ${found ? `${found.version} is ${found.fit}` : 'not found'}`);
  const folder = path.join(root, name);
  const home = path.join(folder, 'home');
  fs.mkdirSync(home, { recursive: true });
  const model = await pretendModel(path.join(folder, 'project'));
  fs.mkdirSync(path.join(folder, 'project'));
  const extraEnv = pretendEnv(id, model.address, home, { ...codexProtection({ CODEX_HOME: home }), ...untrusted(path.join(folder, 'project')) });
  const lines = [];
  const result = await runTrial({
    agent, file: found.file, folder, extraEnv,
    signIns: ['api_key', 'gateway'],
    limits: { make: 120_000, change: 60_000, short: 30_000, unanswered: 2000 },
    say: (line) => lines.push(line),
  });
  model.close();
  console.log(lines.join('\n'));
  return { ...result, version: found.version };
}

const runs = await Promise.all(names.map(runOnOneVersion));
writeReceipt(root, { at: new Date().toISOString(), system: process.platform, noacg: '', agents: runs.flat() });
console.log(root);
process.exit(runs.every((of) => of.at(-1).holds) ? 0 : 1);
