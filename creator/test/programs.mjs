#!/usr/bin/env node
// The whole test with a real agent program, Codex, Grok or OpenCode, and the real NoaCG tools, and a
// pretend model behind them. No account is used. Needs it on the PATH and a browser.
//   node test/programs.mjs [codex|grok|opencode]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noacgUrl } from '@noacg/cli/dist/config.js';
import { AGENTS, codexProtection, findAgent, ofVersion, untrusted } from '../src/agents.mjs';
import { writeReceipt } from '../src/receipt.mjs';
import { runTrial } from '../src/trial.mjs';
import { onlyHere, watchListening } from './listening.mjs';
import { pretendEnv, pretendGrok, pretendModel, pretendOpenCode } from './pretend-model.mjs';

// Not the temporary folder: Codex lets commands write there without a question.
const root = fs.mkdtempSync(path.join(os.homedir(), 'noacg agent test '));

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
  const extraEnv = id === 'grok' ? pretendGrok(model.address, home) : id === 'opencode' ? pretendOpenCode(model.address, home) : pretendEnv(model.address, home, { ...codexProtection({ CODEX_HOME: home }), ...untrusted(path.join(folder, 'project')) });
  const lines = [];
  const listening = watchListening(new RegExp(id, 'i'));
  const result = await runTrial({
    agent: ofVersion(agent, found.version), file: found.file, folder, extraEnv,
    signIns: ['api_key', 'gateway'],
    limits: { make: 120_000, change: 60_000, short: 30_000, unanswered: 2000 },
    say: (line) => lines.push(line),
  });
  const { looks, itself, found: servers } = await listening();
  model.close();
  console.log(lines.join('\n'));
  // OpenCode always opens a server. Not seeing it would mean that nothing was measured.
  const here = itself && servers.every((one) => onlyHere(one.split(' at ')[1])) && (id !== 'opencode' || servers.length > 0);
  console.log(`${agent.name} ${found.version} listens ${here ? 'only on this computer' : 'ELSEWHERE, OR IT WAS NOT SEEN'} (${looks} looks${itself ? '' : ', not even this test was seen'}): ${servers.join(', ') || 'nowhere'}`);
  return { ...result, holds: result.holds && here, version: found.version };
}

const runs = await runOnOneVersion(process.argv[2] ?? 'codex');
writeReceipt(root, { at: new Date().toISOString(), system: process.platform, noacg: '', agents: runs });
console.log(root);
process.exit(runs.at(-1).holds ? 0 : 1);
