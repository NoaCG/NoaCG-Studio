#!/usr/bin/env node
// The whole test with the real Claude Code and Codex programs and the real NoaCG tools, and a
// pretend model behind them. No account is used. Needs both programs on the PATH and a browser.
//   node test/programs.mjs [claude] [codex]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

async function run(id) {
  const agent = AGENTS[id];
  const found = await findAgent(agent);
  if (found?.fit !== 'ok') throw new Error(`${agent.name}: ${found ? `${found.version} is ${found.fit}` : 'not found'}`);
  const folder = path.join(root, id);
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

const results = await Promise.all(names.map(run));
writeReceipt(root, { at: new Date().toISOString(), system: process.platform, noacg: '', agents: results });
console.log(root);
process.exit(results.every((result) => result.holds) ? 0 : 1);
