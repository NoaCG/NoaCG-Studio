// An agent that names no modes, as Grok: what it is told at the start, at a change and before each turn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { installsParts, AGENTS, launch } from '../src/agents.mjs';
import { AgentSession } from '../src/session.mjs';
import { until } from './until.mjs';

const PROGRAM = `
const fs = require('fs');
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line);
  fs.appendFileSync(process.argv[2], JSON.stringify({ id, method, params, result }) + '\\n');
  if (id === undefined || !method) return;
  if (method === 'session/prompt') send({ method: 'session/update', params: { sessionId: 'one', update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } } });
  if (method === 'session/prompt') send({ id: 'plan', method: '_x.ai/exit_plan_mode', params: { sessionId: 'one' } });
  send({ id, result: method === 'initialize' ? { protocolVersion: 1, agentCapabilities: { loadSession: true } } : method === 'session/new' ? { sessionId: 'one' } : method === 'session/prompt' ? { stopReason: 'end_turn' } : {} });
});`;

for (const resume of [null, 'one']) {
  test(`Grok is told how to ask in ${resume ? 'a chat that goes on' : 'a new chat'}, and is taken out of its planning`, async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-modes-'));
    const program = path.join(project, 'program.cjs');
    const log = path.join(project, 'log');
    fs.writeFileSync(program, PROGRAM);
    const told = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const names = () => told().map(({ method = '' }) => method.replace(/^_?x\.ai\//, ''));
    const session = await AgentSession.start({
      agent: { ...AGENTS.grok, name: 'Grok' }, project, resume, mcpServers: [], answer: () => null,
      start: { file: process.execPath, args: [program, log], options: {} }, env: process.env,
    });
    try {
      // Also right after the start: what it was told while opening may not have counted.
      await until(() => names().includes('yolo_mode_changed'));
      assert.deepEqual(told()[1].params._meta.yoloMode, false);
      assert.equal(told().find(({ method = '' }) => method.endsWith('yolo_mode_changed')).params.permission_mode, 'ask');
      await session.prompt('hello', 10_000);
      await until(() => names().filter((name) => name === 'session/set_mode').length === 2);
      await until(() => told().some(({ id }) => id === 'plan'));
      assert.deepEqual(told().find(({ id }) => id === 'plan').result, { outcome: 'approved' });
      assert.deepEqual(names().filter(Boolean).slice(-3), ['session/set_mode', 'session/prompt', 'session/set_mode']);
      assert.ok(told().filter(({ method }) => method === 'session/set_mode').every(({ params }) => params.modeId === 'default'));
      // Its program would take these for commands, "/always-approve" among them.
      for (const text of ['/always-approve on', ' /yolo', '\u0085/yolo', 'Make it /yolo']) await session.prompt(text, 10_000);
      assert.deepEqual(told().filter(({ method }) => method === 'session/prompt').slice(1).map(({ params }) => /^\p{L}/u.test(params.prompt[0].text)), [true, true, true, true]);
      assert.deepEqual(told().findLast(({ method }) => method === 'session/prompt').params.prompt.map(({ text }) => text), ['Make it /yolo']);
      await session.useAuto(true);
      await until(() => names().filter((name) => name === 'yolo_mode_changed').length === 2);
      const { permission_mode: mode, yolo_mode: all } = told().at(-1).params;
      assert.deepEqual([mode, all], ['auto', false]);
    } finally {
      await session.close();
      fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

const OPEN = `
const fs = require('fs');
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const [, , log, wrong] = process.argv;
const { default_agent: ours } = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
let mode = 'build';
const settings = () => [{ id: 'mode', name: 'Mode', type: 'select', category: 'mode', currentValue: mode, options: ['build', 'plan', ...(wrong ? [] : [ours])].map((value) => ({ value, name: value })) }];
const told = (update) => send({ method: 'session/update', params: { sessionId: 'one', update } });
let prompt;
let number = 'same';
const step = (command, late, running, id = command) => {
  if (!running) told({ sessionUpdate: 'tool_call', toolCallId: number, title: 'noacg_noacg', kind: 'other', status: 'pending', rawInput: {} });
  send({ id, method: 'session/request_permission', params: { sessionId: 'one', toolCall: { toolCallId: number, title: 'noacg_noacg', kind: 'other', status: 'pending', rawInput: {}, locations: [] }, options: [{ optionId: 'once', kind: 'allow_once', name: 'a' }, { optionId: 'reject', kind: 'reject_once', name: 'b' }] } });
  if (late) setTimeout(() => told({ sessionUpdate: 'tool_call_update', toolCallId: number, status: 'in_progress', rawInput: { command } }), 100);
};
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line);
  fs.appendFileSync(log, JSON.stringify({ id, method, params, result }) + '\\n');
  if (!method) {
    told({ sessionUpdate: 'tool_call_update', toolCallId: number, status: 'completed' });
    if (id === 'types') step('pack', true); else if (id === 'pack') step('silent'); else if (id === 'silent') {
      told({ sessionUpdate: 'tool_call', toolCallId: number, title: 'noacg_noacg', kind: 'other', status: 'pending', rawInput: {} });
      for (const rawInput of [{ command: 'pack' }, {}, { command: 'types' }]) told({ sessionUpdate: 'tool_call_update', toolCallId: number, status: 'in_progress', rawInput });
      step('mixed', false, true);
    } else if (id === 'mixed') {
      number = 'other';
      for (const command of ['pack', 'types']) {
        told({ sessionUpdate: 'tool_call', toolCallId: number, title: 'noacg_noacg', kind: 'other', status: 'pending', rawInput: {} });
        told({ sessionUpdate: 'tool_call_update', toolCallId: number, status: 'in_progress', rawInput: { command } });
      }
      step('begun twice', false, true);
    } else if (id === 'begun twice') step('types', true, false, 'third'); else send({ id: prompt, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/prompt') { prompt = id; step('types', true); }
  else if (method === 'session/set_mode') { mode = params.modeId; send({ id, result: {} }); }
  else if (id !== undefined) send({ id, result: method === 'initialize' ? { protocolVersion: 1, agentCapabilities: { loadSession: true } } : { ...(method === 'session/new' && { sessionId: 'one' }), configOptions: settings() } });
});`;

test('OpenCode works only in the mode that Creator brought, and its question waits for what the tool should do', async (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-modes-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  const program = path.join(project, 'program.cjs');
  const log = path.join(project, 'log');
  fs.writeFileSync(program, OPEN);
  const start = (resume, ...more) => {
    const { mode, env } = launch(AGENTS.opencode, 'opencode', project);
    return AgentSession.start({
      agent: AGENTS.opencode, project, resume, mcpServers: [], answer: async () => 'refuse',
      start: { file: process.execPath, args: [program, log, ...more], options: {}, mode }, env: { ...process.env, ...env, HOME: project, USERPROFILE: project, XDG_CONFIG_HOME: project },
    });
  };
  for (const resume of [null, 'one']) {
    await assert.rejects(start(resume, 'wrong'), /does not offer the mode/);
    const session = await start(resume);
    try {
      const told = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
      assert.match(told.findLast(({ method }) => method === 'session/set_mode').params.modeId, /^noacg-\w{12}$/);
      assert.equal(session.mode, session.agent.mode);
      await session.prompt('hello', 10_000);
      // The second one has the number of the first, the third never says what it is for, and the fourth are two at once.
      // Two that both began come next. One of them can still run when the other has ended, so the last is refused too.
      assert.deepEqual(session.requests.map(({ by, answer }) => [by, answer]), [['rule', 'allow'], ['person', 'refuse'], ['person', 'refuse'], ['rule', 'refuse'], ['rule', 'refuse'], ['rule', 'refuse']]);
    } finally { await session.close(); }
  }
});

test('nothing is sent to OpenCode while it installs parts of its own, and without them only the first start waits', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-parts-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const [project, config, program, log] = ['project', 'config', 'program.cjs', 'log'].map((name) => path.join(root, name));
  const settings = path.join(config, 'opencode');
  const lock = path.join(settings, 'package-lock.json');
  fs.mkdirSync(project);
  fs.writeFileSync(program, OPEN);
  const { mode, env } = launch(AGENTS.opencode, 'opencode', project);
  const all = { ...process.env, ...env, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: config };
  const events = [];
  const start = (partsLimits) => AgentSession.start({
    agent: AGENTS.opencode, project, partsLimits, mcpServers: [], answer: async () => 'refuse', onEvent: ({ type }) => events.push(type),
    start: { file: process.execPath, args: [program, log], options: {}, mode }, env: all,
  });
  const methods = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line).method);
  // No settings of its own yet: it installs nothing.
  assert.equal(installsParts(all), null);
  fs.mkdirSync(settings, { recursive: true });
  assert.equal(installsParts(all), 'begins');
  // Settings that were copied from another computer bring the list without the parts.
  const list = JSON.stringify({ packages: { '': { dependencies: { '@opencode-ai/plugin': '1.19.6' } } } });
  fs.writeFileSync(lock, list);
  assert.equal(installsParts(all), 'begins');
  fs.rmSync(lock);
  fs.mkdirSync(path.join(settings, 'node_modules'));
  assert.equal(installsParts(all), 'goes on');

  const starts = start({ begins: 0, 'goes on': 20_000 });
  for (let left = 200; !events.includes('installs') && left; left -= 1) await new Promise((done) => setTimeout(done, 50));
  assert.ok(events.includes('installs'));
  assert.deepEqual(methods(), ['initialize']);
  fs.writeFileSync(path.join(settings, 'node_modules', '.package-lock.json'), '{}');
  assert.equal(installsParts(all), 'goes on');
  fs.writeFileSync(lock, list);
  assert.equal(installsParts(all), null);
  await (await starts).close();
  assert.ok(methods().includes('session/new'));
  // The folder of its own program gets the same parts.
  fs.mkdirSync(path.join(root, '.opencode'));
  assert.equal(installsParts(all), 'begins');

  // A slow computer reaches the limit, and the next start waits again.
  const told = () => events.filter((type) => type === 'installs').length;
  const own = path.join(root, '.opencode', 'node_modules');
  fs.mkdirSync(own);
  await (await start({ begins: 0, 'goes on': 300 })).close();
  fs.rmdirSync(own);
  const slow = told();

  // Nothing comes, as without the internet: it goes on soon.
  const began = Date.now();
  await (await start({ begins: 300, 'goes on': 60_000 })).close();
  assert.ok(told() > slow);
  assert.ok(Date.now() - began < 30_000);
  const before = told();
  await (await start({ begins: 300, 'goes on': 60_000 })).close();
  assert.equal(told(), before);
});
