#!/usr/bin/env node
// The whole test with the real Claude Code and Codex programs and the real NoaCG tools, and a
// pretend model behind them. No account is used. Needs both programs on the PATH and a browser.
//   node test/programs.mjs [claude] [codex]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENTS, findAgent } from '../src/agents.mjs';
import { writeReceipt } from '../src/receipt.mjs';
import { runTrial } from '../src/trial.mjs';
import { pretendModel } from './pretend-model.mjs';

const names = process.argv.length > 2 ? process.argv.slice(2) : ['claude', 'codex'];
// Not the temporary folder: Codex lets commands write there without a question.
const root = fs.mkdtempSync(path.join(os.homedir(), 'noacg agent test '));

async function run(id) {
  const agent = AGENTS[id];
  const found = await findAgent(agent);
  if (found?.fit !== 'ok') throw new Error(`${agent.name}: ${found ? `${found.version} is ${found.fit}` : 'not found'}`);
  const folder = path.join(root, id);
  const home = path.join(folder, 'home');
  fs.mkdirSync(home, { recursive: true });
  const model = await pretendModel(path.join(folder, 'project'));
  const extraEnv = id === 'claude' ? {
    CLAUDE_CONFIG_DIR: home,
    ANTHROPIC_BASE_URL: model.address,
    ANTHROPIC_API_KEY: 'not-a-real-key',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
  } : {
    CODEX_HOME: home,
    MODEL_PROVIDER: 'pretend',
    PRETEND_KEY: 'not-a-real-key',
    CODEX_CONFIG: JSON.stringify({ ...(process.platform === 'win32' ? { windows: { sandbox: 'unelevated' } } : {}), model_provider: 'pretend', model_providers: { pretend: { name: 'Pretend', base_url: `${model.address}/v1`, env_key: 'PRETEND_KEY', wire_api: 'responses', request_max_retries: 0, stream_max_retries: 0, supports_websockets: false } } }),
  };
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
