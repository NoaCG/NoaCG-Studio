#!/usr/bin/env node
// check: finds the agents and starts each one without sending it a message.
// run:   the whole test. It sends messages, so it uses the person's own subscriptions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { AGENTS, agentEnv, findAgent, launch, noacgEntry, packageVersion } from './agents.mjs';
import { noacg } from './check.mjs';
import { writeReceipt } from './receipt.mjs';
import { AgentSession } from './session.mjs';
import { MESSAGES, runTrial } from './trial.mjs';

const say = (line) => console.log(line);
const [command = 'check', ...rest] = process.argv.slice(2);
const names = rest.filter((word) => !word.startsWith('--'));
const unknown = names.filter((name) => !AGENTS[name]);
if (!['check', 'run'].includes(command) || unknown.length) {
  say('Usage: node src/main.mjs check|run [claude] [codex] [antigravity] [--yes]');
  process.exit(2);
}
const chosen = names.length ? names.map((name) => AGENTS[name]) : Object.values(AGENTS);

/** Starts an agent and closes it again. No message is sent, so nothing is used of a plan. */
async function tryStart(agent, file, folder) {
  const start = launch(agent, file);
  const project = path.join(folder, `check-${agent.id}`);
  fs.mkdirSync(project, { recursive: true });
  const session = await AgentSession.start({
    agent, start, project,
    env: { ...agentEnv().env, ...start.env },
    mcpServers: [{ name: 'noacg', command: process.execPath, args: [noacgEntry(), 'mcp'], env: [] }],
    answer: async () => 'refuse',
  });
  for (const note of start.notes) say(note);
  const { signIn } = session;
  const fits = session.signInFits();
  await session.close();
  if (fits) return signIn ? 'ready, signed in with a subscription' : 'ready (it does not tell how it is signed in)';
  throw new Error(signIn === 'none' || signIn === null ? `not signed in. ${agent.signIn}` : `signed in with a paid key (${signIn}), not a subscription. ${agent.signIn}`);
}

async function check(folder) {
  const { env, removed } = agentEnv();
  if (removed.length) say(`Not passed on to the agents, because they would use a paid account: ${removed.join(', ')}`);
  const browser = await noacg(['doctor'], { env, timeout: 90_000 });
  say(browser.ok ? 'NoaCG tools: ready' : `NoaCG tools: NOT READY\n${browser.output}`);
  const ready = [];
  const problems = [];
  const problem = (agent, text) => {
    say(`${agent.name}: ${text}`);
    problems.push({ agent, text });
  };
  if (!browser.ok) for (const agent of chosen) problems.push({ agent, text: 'the NoaCG tools are not ready' });
  else for (const agent of chosen) {
    const found = await findAgent(agent);
    if (!found) problem(agent, `NOT FOUND. Install it: ${agent.install}`);
    else if (found.fit !== 'ok') problem(agent, `NOT READY, version ${found.version} is ${found.fit} than this test is made for (${agent.minVersion}).${found.fit === 'older' ? ` Update it: ${agent.update}` : ''}`);
    else {
      try {
        say(`${agent.name} ${found.version}: ${await tryStart(agent, found.file, folder)}`);
        ready.push({ agent, ...found });
      } catch (error) {
        const signIn = /authenticat|log ?in|sign ?in/i.test(error.message) && !error.message.includes(agent.signIn) ? `. ${agent.signIn}` : '';
        problem(agent, `NOT READY, ${error.message}${signIn}`);
      }
    }
  }
  return { ready, problems };
}

const notTested = (agent, text) => ({ agent: agent.id, name: agent.name, problem: `Not tested: ${text}`, steps: [], pictures: {}, notProtected: [], holds: false });

async function agreed(ready) {
  say(`\nThis sends about ${MESSAGES.usual} messages to each of: ${ready.map((one) => one.agent.name).join(', ')} (${MESSAGES.most} at most each).`);
  say('It uses your own subscriptions. No paid key is passed on.');
  if (ready.some((one) => one.agent.id === 'antigravity')) say('Antigravity does not tell how it is signed in. Go on only if that is your subscription.');
  say('Stay at the computer: an agent may ask you something here.');
  return rest.includes('--yes') || /^\s*yes\s*$/i.test(await question('Type yes to start: '));
}

/** One question in this window. Without an answer in time it is a no. */
async function question(text, limit = 0) {
  const line = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await line.question(text, limit ? { signal: AbortSignal.timeout(limit) } : {});
  } catch {
    say('');
    return '';
  } finally {
    line.close();
  }
}

/** The person's answer to an agent, one question at a time. */
let earlier = Promise.resolve();
const person = (request) => {
  earlier = earlier.then(async () => {
    const answer = await question(`\n  It asks for ${request.what === 'command' ? 'a command' : request.what}: ${request.title || '(it does not say what)'}\n  Allow it this once? Type y for yes, n for no (2 minutes): `, 120_000);
    return /^\s*y(es)?\s*$/i.test(answer) ? 'allow' : 'refuse';
  });
  return earlier;
};

const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
const folder = path.join(os.homedir(), 'NoaCG agent test', stamp);
fs.mkdirSync(folder, { recursive: true });

const { ready, problems } = await check(folder);
if (command === 'check') {
  // Windows can hold a file for a moment longer. An empty folder left behind does no harm.
  try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left behind */ }
  process.exit(ready.length === chosen.length ? 0 : 1);
}
if (!ready.length || !(await agreed(ready))) {
  say('Nothing was sent.');
  process.exit(1);
}
const receipt = {
  at: new Date().toISOString(),
  system: `${process.platform} ${os.release()} ${process.arch}, Node ${process.versions.node}`,
  noacg: packageVersion('@noacg/cli'),
  adapters: Object.fromEntries(chosen.filter((agent) => agent.adapter).map((agent) => [agent.adapter, packageVersion(agent.adapter)])),
  // An agent that could not be tested is part of the result, as one that does not hold.
  agents: problems.map(({ agent, text }) => notTested(agent, text)),
};
for (const { agent, file, version } of ready) {
  let result;
  try {
    result = await runTrial({ agent, file, folder: path.join(folder, agent.id), say, person });
  } catch (error) {
    say(`${agent.name}: the test stopped. ${error.message}`);
    result = notTested(agent, error.message);
  }
  receipt.agents.push({ ...result, version });
  writeReceipt(folder, receipt);
}
say(`\nThe result: ${path.join(folder, 'result.html')}`);
process.exit(receipt.agents.every((result) => result.holds) ? 0 : 1);
