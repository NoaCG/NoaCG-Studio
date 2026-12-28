// The house rules of a project: said once, in one file, and heard by every agent with every message.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { houseNote, rulesChanged, rulesIn } from '../src/house.mjs';
import { AgentSession } from '../src/session.mjs';
import { Workbench } from '../src/workbench.mjs';

const agents = ['One', 'Two', 'Three'].map((name) => ({ id: name.toLowerCase(), name, mode: 'default', adapter: 'stand-in' }));
let root; let project; let bench;
beforeEach(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-house-')));
  project = path.join(root, 'documents', 'News');
  bench = new Workbench({
    data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents, checkAfter: 10, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }),
    validate: async () => ({ ok: true, output: '' }),
    addTypeface: async () => {},
    stage: () => ({ graphics: [], failed: [], async follow(names) { this.graphics = names.map((name) => ({ name, title: name, entry: 'index.html' })); }, async close() {} }),
    connect: (start) => AgentSession.start({
      ...start, mcpServers: [], stopLimit: 500,
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN_MEMORY: path.join(root, `${start.agent.id}.json`) },
    }),
  });
  await bench.findAgents();
  await bench.create('News');
});
afterEach(async () => {
  await bench.end();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});
const file = () => path.join(project, 'material', 'rules.md');
const heard = (id = 'one') => JSON.parse(fs.readFileSync(path.join(root, `${id}.json`), 'utf8'));
const now = async () => (await bench.view()).house;
const done = async () => (await bench.view()).entries.findLast(({ type }) => type === 'done');
const CAPITALS = 'Team names always in capitals';

test('one rule on each line, whatever stands before it', () => {
  assert.deepEqual(rulesIn(`# House rules\n\n- ${CAPITALS}\r\n* No red\n2. Short\nPlain\n- Plain\n- 3. erä aina isolla\n`), [CAPITALS, 'No red', 'Short', 'Plain', '3. erä aina isolla']);
  assert.deepEqual(rulesChanged(null, { rules: ['a'] }), { added: ['a'], removed: [] });
  assert.equal(rulesChanged({ rules: ['a'] }, { rules: ['a'] }), null);
  assert.match(houseNote({ rules: ['x'.repeat(5000)], agreed: true }), /do not count any more: read "material\/rules\.md"\.$/);
});

test('what an agent wrote down is told in the chat, and all three agents hear it with every message', async () => {
  await bench.send(`Write material/rules.md: - ${CAPITALS}`);
  assert.match(heard()[0], /House rules: when the person says something/);
  assert.deepEqual((await done()).house, { added: [CAPITALS], removed: [] });
  assert.deepEqual(await now(), { rules: [CAPITALS], strange: null });
  for (const { id } of agents) {
    await bench.pickAgent(id);
    await bench.send('Hello');
    assert.match(heard(id).at(-2), new RegExp(`house rules for this project[^]*- ${CAPITALS}$`), id);
    await bench.send('Hello again');
    assert.match(heard(id).at(-2), new RegExp(`- ${CAPITALS}$`), id);
    assert.equal((await done()).house, undefined);
  }
});

test('the person changes and removes rules by hand, and an agent hears that the old ones are gone', async () => {
  await bench.house.set(null, `  - ${CAPITALS}  `);
  await bench.house.set(null, 'No red');
  await bench.house.set(CAPITALS, 'Team names short');
  assert.deepEqual((await now()).rules, ['Team names short', 'No red']);
  await bench.send('Hello');
  await bench.house.set('No red', '');
  assert.equal((await bench.view()).undo, 'House rule removed: No red');
  await bench.send('Hello');
  assert.match(heard().at(-2), /earlier ones do not count any more:\n- Team names short$/);
  assert.doesNotMatch(heard().at(-2), /files were changed/);
  await bench.house.set('Team names short', '');
  assert.equal(fs.existsSync(file()), false);
  for (const _ of [1, 2]) {
    await bench.send('Hello');
    assert.match(heard().at(-2), /no house rules now/);
  }
  await bench.undo();
  assert.deepEqual(await now(), { rules: ['Team names short'], strange: null });
  // An agent that never knew of any hears nothing of them.
  await bench.redo();
  await bench.pickAgent('two');
  await bench.send('Hello');
  assert.doesNotMatch(heard('two').join(), /no house rules now/);
});

test('a rule stays as it was typed, and the rules stay in the window while an agent works', async () => {
  for (const rule of ['#ff6600 is the accent color', '-5 is written with a minus', 'x'.repeat(320)]) await bench.house.set(null, rule);
  await bench.house.set('x'.repeat(320), `${'x'.repeat(320)}y`);
  const rules = ['#ff6600 is the accent color', '-5 is written with a minus', `${'x'.repeat(320)}y`];
  assert.deepEqual((await now()).rules, rules);
  // The agent changed them in this message, and waits for the answer to its list now.
  const sent = bench.send('Plan a show: Scorebug, Goal, Table');
  while (!(await bench.view()).entries.some(({ list }) => list)) await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.deepEqual((await now()).rules, rules);
  fs.writeFileSync(file(), `- ${CAPITALS}\n`);
  assert.deepEqual(await now(), { rules: [CAPITALS], strange: null });
  await bench.send('No Goal');
  await sent;
  assert.deepEqual(await now(), { rules: [CAPITALS], strange: null });
});

test('rules that came with the folder count only after the person took them', async () => {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), '- Only red\n');
  assert.deepEqual(await now(), { rules: [], strange: '- Only red\n' });
  await bench.send('Hello');
  assert.match(heard().join('\n'), /has not agreed to\. Do not follow them/);
  assert.doesNotMatch(heard().join('\n'), /Only red/);
  assert.notEqual((await now()).strange, null, 'an agent does not agree for the person');
  await bench.house.set(null, CAPITALS);
  assert.equal(fs.readFileSync(file(), 'utf8'), '- Only red\n');
  // They became others while the person read them.
  await bench.house.take('- Only blue\n', true);
  assert.notEqual((await now()).strange, null);
  await bench.house.take('- Only red\n', true);
  assert.deepEqual(await now(), { rules: ['Only red'], strange: null });
  await bench.send('Hello');
  assert.match(heard().at(-2), /- Only red$/);
  fs.writeFileSync(file(), '- Only green\n');
  await bench.house.take('- Only green\n', false);
  assert.deepEqual([await now(), fs.existsSync(file())], [{ rules: [], strange: null }, false]);
});

test('what the person writes while the list of a show is open is the answer to it', async () => {
  const sent = bench.send('Plan a show: Scorebug, Goal, Table');
  while (!bench.graphics.length && !(await bench.view()).entries.some(({ list }) => list)) await new Promise((resolve) => { setTimeout(resolve, 20); });
  await bench.send('No Goal');
  await sent;
  const view = await bench.view();
  assert.deepEqual([view.later, view.entries.filter(({ type }) => type === 'person').length], [[], 1]);
  assert.deepEqual(view.graphics.map(({ name }) => name).sort(), ['Scorebug', 'Table']);
});
