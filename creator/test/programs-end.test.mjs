// What an agent started ends with it, also when the agent itself was gone first. With real programs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { descendants, programs } from '../src/programs.mjs';
import { AgentSession } from '../src/session.mjs';

for (const [message, end] of [['Leave a helper', 'end_turn'], ['Leave a helper and go', 'lost']]) {
  test(`a helper of the agent does not stay behind: ${message}`, async (t) => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-programs-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
    const memory = path.join(project, 'memory.json');
    const events = [];
    const session = await AgentSession.start({
      agent: { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' }, project, mcpServers: [], stopLimit: 500, answer: async () => 'refuse', onEvent: (event) => events.push(event),
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN_MEMORY: memory },
    });
    assert.equal((await session.prompt(message, 20_000)).end, end);
    const helper = Number(fs.readFileSync(`${memory}.helper`, 'utf8'));
    if (end !== 'lost') assert.ok((await programs()).some(({ pid }) => pid === helper), 'it runs beside the agent');
    await session.close();
    assert.equal((await programs()).some(({ pid }) => pid === helper), false);
    assert.equal(events.some(({ type }) => type === 'left'), false);
  });
}

test('on Windows a program is found by who started it and when, never by a number that is used again', () => {
  const one = (pid, parent, born) => ({ pid, parent, born, name: `${pid}` });
  const all = [one(10, 1, 5000), one(11, 10, 6000), one(12, 11, 7000), one(13, 10, 100), one(14, 13, 8000), one(15, 2, 9000)];
  const pids = (root) => descendants(root, all).map(({ pid }) => pid);
  assert.deepEqual(pids({ pid: 10, since: 5100, ended: null }), [10, 11, 12], '13 is older than the one it names');
  assert.deepEqual(pids({ pid: 10, since: 5100, ended: 6500 }), [11, 12], 'the program is gone, and what has its number now is another one');
  assert.deepEqual(pids({ pid: 10, since: 2500, ended: 2600 }), [], 'what started after the end belongs to another one');
});
