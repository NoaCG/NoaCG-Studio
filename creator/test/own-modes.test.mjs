// An agent that names no modes, as Grok: what it is told at the start, at a change and before each turn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AGENTS } from '../src/agents.mjs';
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
