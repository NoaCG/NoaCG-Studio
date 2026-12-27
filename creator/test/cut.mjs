#!/usr/bin/env node
// Creator is ended by force while an agent works, as by the Task Manager. The real Claude Code and Codex
// programs must end too, with what they had started. A pretend model stands behind them.
//   node test/cut.mjs [claude] [codex]
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AGENTS, agentEnv, codexProtection, findAgent, launch, untrusted } from '../src/agents.mjs';
import { toolServer } from '../src/connect.mjs';
import { family, programs } from '../src/programs.mjs';
import { AgentSession } from '../src/session.mjs';
import { pretendEnv, pretendModel } from './pretend-model.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MESSAGES = { 'in the middle of an answer': 'Explain in about 200 words what a lower third is.', 'while a command runs': 'Run exactly: node wait.js' };

/** The programs that run this script, by its own long name. An agent can give a command a group of its own,
 *  and hold it back from writing anything. */
async function running(script) {
  const ask = process.platform === 'win32'
    ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*${script}*' } | ForEach-Object { $_.ProcessId }`]]
    : ['ps', ['-A', '-o', 'pid=', '-o', 'args=']];
  const { stdout } = await promisify(execFile)(...ask, { windowsHide: true, maxBuffer: 16e6 });
  return stdout.split('\n').filter((line) => (process.platform === 'win32' ? line.trim() : /^\s*\d+ \S*node /.test(line) && line.includes(script))).map((line) => parseInt(line, 10));
}

/** The part of Creator, in a program of its own. */
async function creator(id, project, address, message) {
  const agent = AGENTS[id];
  const { file } = await findAgent(agent);
  const start = launch(agent, file, project);
  // Codex fetches its list of plugins from GitHub at a start, and a download under way goes on by itself
  // until it is done. How fast GitHub answers is not what this test asks, so Git gets no answer at all here.
  const offline = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.http://127.0.0.1:9/.insteadOf', GIT_CONFIG_VALUE_0: 'https://' };
  const env = { ...agentEnv().env, ...offline, ...start.env, ...pretendEnv(id, address, path.join(project, '..', 'home'), { ...codexProtection({ CODEX_HOME: path.join(project, '..', 'home') }), ...untrusted(project) }) };
  const session = await AgentSession.start({
    agent, start, project, env, mcpServers: [toolServer(agent, project, env)], signIns: ['api_key', 'gateway'], answer: async () => 'allow',
    onEvent: ({ type }) => { if (type === 'text') console.log('answers'); },
  });
  await session.prompt(message, 120_000);
}

async function cut(id, when) {
  const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), 'noacg cut ')));
  const project = path.join(folder, 'project');
  for (const name of ['project', 'home']) fs.mkdirSync(path.join(folder, name));
  const script = `wait-${randomUUID()}.js`;
  fs.writeFileSync(path.join(project, script), 'setTimeout(() => {}, 600000);');
  const since = Date.now();
  const model = await pretendModel(project);
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--creator', id, project, model.address, MESSAGES[when].replace('wait.js', script)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  child.stdout.on('data', (text) => { said += text; });
  const command = when.includes('command');
  const begun = async () => (command ? (await running(script)).filter((pid) => pid !== child.pid).length > 0 : said.includes('answers'));
  for (let left = 200; !await begun(); left -= 1) {
    if (!left || child.exitCode !== null) throw new Error(`${id} did not begin (${when})`);
    await wait(200);
  }
  await wait(500);
  // On Linux an agent has a group of its own, so the one that Creator started is looked for first.
  const all = await programs();
  const root = process.platform === 'win32' ? { pid: child.pid, since, ended: null } : { pid: Number((await promisify(execFile)('ps', ['-A', '-o', 'ppid=', '-o', 'pid='])).stdout.split('\n').map((line) => line.trim().split(/\s+/)).find(([parent]) => Number(parent) === child.pid)[1]), since, ended: null };
  const its = family(root, all).filter(({ pid }) => pid !== child.pid);
  // The part of Creator has the name of the script in its message.
  const own = command ? (await running(script)).filter((pid) => pid !== child.pid) : [];
  // The command with its shells, up to the agent. On Windows Claude Code leaves it to end by itself when
  // Claude Code is ended, with or without Creator. That is told, and everything else must end.
  const chain = new Set(own);
  for (const pid of chain) { const one = all.find((each) => each.pid === pid); const by = all.find((each) => each.pid === one?.parent); if (by && !/^(claude|codex)/i.test(by.name) && process.platform === 'win32') chain.add(by.pid); }
  for (const { pid, parent, name } of all) if (chain.has(parent) && /^conhost/i.test(name)) chain.add(pid);
  its.push(...all.filter(({ pid }) => own.includes(pid) && !its.some((one) => one.pid === pid)));
  if (!its.length) throw new Error('nothing was started');
  child.kill('SIGKILL');
  let left = its;
  for (let tries = 40; left.length && tries; tries -= 1) {
    await wait(500);
    const now = await programs();
    left = its.filter((one) => now.some(({ pid, born }) => pid === one.pid && born === one.born));
  }
  // A program whose own starter ended first belongs to nobody, and Windows still tells when it began.
  const more = process.platform === 'win32' ? (await programs()).filter(({ pid, born, name }) => born >= since && !left.some((one) => one.pid === pid) && !/^(powershell|conhost|WmiPrvSE|dllhost|svchost)\.exe$/i.test(name)) : [];
  console.log(`${AGENTS[id].name}, ${when}: ${its.length} programs (${its.map(({ name }) => name).join(', ')}), ${left.length ? `LEFT: ${left.map(({ name }) => name).join(', ')}` : 'all ended'}${more.length ? `. Begun since then and still there: ${more.map(({ name, pid, parent }) => `${name} ${pid} of ${parent}`).join(', ')}` : ''}`);
  // Those that this test started, and nothing else.
  for (const { pid } of left) try { process.kill(pid, 'SIGKILL'); } catch { /* gone just now */ }
  model.close();
  // Windows does not remove a folder that a program still works in.
  try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (error) {
    console.log(`Its folder is still in use: ${error.code}`);
    return false;
  }
  const known = id === 'claude' && process.platform === 'win32' && left.every(({ pid }) => chain.has(pid));
  if (left.length && known) console.log('Only the command itself went on, as Claude Code does it on Windows.');
  return left.length === 0 || known;
}

if (process.argv[2] === '--creator') await creator(...process.argv.slice(3));
else {
  const names = process.argv.length > 2 ? process.argv.slice(2) : ['claude', 'codex'];
  let good = true;
  for (const id of names) for (const when of Object.keys(MESSAGES)) good = await cut(id, when) && good;
  process.exit(good ? 0 : 1);
}
