// What the window can do, without the window: a stand-in agent and a check that only renews a file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentSession } from '../src/session.mjs';
import { Workbench } from '../src/workbench.mjs';

const PAGE = '<html><head><script>window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"Maya"}]};</script></head><body><b id="f0">Maya</b><i id="f1">Anchor</i></body></html>';
const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' };
let root; let project; let bench; let checked;
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-bench-')));
  checked = [];
});
afterEach(async () => {
  await bench?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const make = (options) => new Workbench({
  data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents: [agent], checkAfter: 30, onChange: () => {},
  look: async () => ({ version: '1', problem: null, help: '' }),
  validate: async (folder) => {
    checked.push(path.basename(folder));
    // The generated half follows the graphic.
    fs.writeFileSync(path.join(folder, 'controlpanel.html'), fs.readFileSync(path.join(folder, 'index.html')).toString('base64'));
    return { ok: true, output: '' };
  },
  addTypeface: async () => { throw new Error('The typeface could not be added. No network'); },
  // The preview servers belong to the window's own test.
  stage: () => ({ graphics: [], async follow(names) { this.graphics = names.map((name) => ({ name, entry: 'index.html' })); }, async close() {} }),
  connect: (start) => AgentSession.start({
    ...start, mcpServers: [], stopLimit: 500,
    start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
    env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') },
  }),
  ...options,
});
async function open(options) {
  bench = make(options);
  await bench.findAgents();
  await bench.create('Evening news');
  project = path.join(root, 'documents', 'Evening news');
  for (const name of ['strap', 'reporter']) {
    fs.mkdirSync(path.join(project, name, 'css'), { recursive: true });
    fs.writeFileSync(path.join(project, name, 'index.html'), PAGE);
    fs.writeFileSync(path.join(project, name, 'css', 'template.css'), 'b { color: red }\n');
  }
  const [{ id }] = await bench.projects.list();
  await bench.close();
  await bench.open(id);
  return id;
}
const read = (...name) => fs.readFileSync(path.join(project, ...name), 'utf8');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('an edit by hand and the check after it are one step, and nothing else changes', async () => {
  await open();
  const before = read('reporter', 'index.html');
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.setSize({ graphic: 'strap', selector: '#f0', pixels: 60 });
  await bench.settled();
  assert.deepEqual(checked, ['strap']);
  assert.ok(Buffer.from(read('strap', 'controlpanel.html'), 'base64').toString().includes('Anna'));
  assert.deepEqual(await bench.valuesOf('strap'), { f0: 'Anna' });
  const about = await bench.about('strap', '#f0');
  assert.deepEqual([about.text, about.size], ['Anna', 60]);
  assert.equal((await bench.view()).undo, 'Size: 60');
  await bench.undo();
  assert.equal((await bench.view()).undo, 'Text: Anna');
  await bench.undo();
  assert.equal(read('strap', 'index.html'), PAGE);
  assert.equal(fs.existsSync(path.join(project, 'strap', 'controlpanel.html')), false);
  assert.deepEqual([read('reporter', 'index.html'), fs.readdirSync(path.join(project, 'reporter')).sort()], [before, ['css', 'index.html']]);
});

test('an edit that was undone before its check is checked when it comes back', async () => {
  await open({ checkAfter: 200 });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.undo();
  await wait(300);
  assert.deepEqual(checked, []);
  await bench.redo();
  await bench.settled();
  assert.deepEqual(checked, ['strap']);
  const { undo, redo } = await bench.view();
  assert.deepEqual([undo, redo], ['Text: Anna', null]);
});

test('undo does not take back what another program did without saying so', async () => {
  await open();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.settled();
  fs.writeFileSync(path.join(project, 'strap', 'index.html'), PAGE.replace('Anchor', 'Reporter'));
  await bench.undo();
  assert.match((await bench.view()).notice, /^Another program changed strap\/index\.html\. Nothing was undone/);
  assert.ok(read('strap', 'index.html').includes('Reporter'));
  await bench.undo();
  assert.ok(read('strap', 'index.html').includes('Anna'));
});

test('nothing is edited or undone while the agent works or asks', async () => {
  await open();
  const sent = bench.send(`Write hello into the file ${path.join(root, 'outside.txt')}. It is outside`);
  for (let left = 200; !(await bench.view()).waiting.length; left -= 1) { assert.ok(left); await wait(20); }
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.undo();
  const { notice, undo, state, waiting } = await bench.view();
  assert.deepEqual([notice, undo, state], ['Wait until the agent is done.', null, 'waiting']);
  assert.equal(read('strap', 'index.html'), PAGE);
  bench.answer(waiting[0], 'refuse');
  await sent;
  assert.equal(fs.existsSync(path.join(root, 'outside.txt')), false);
});

test('what cannot be edited by hand is told, and leaves no step', async () => {
  await open();
  const { undo } = await bench.view();
  await bench.setTypeface({ graphic: 'strap', selector: '#f0', family: 'Lobster' });
  assert.equal((await bench.view()).notice, 'The typeface could not be added. No network');
  await bench.setText({ graphic: 'strap', selector: '#none', text: 'Anna' });
  assert.match((await bench.view()).notice, /Ask the agent/);
  await bench.setText({ graphic: '../outside', selector: '#f0', text: 'Anna' });
  assert.equal((await bench.view()).notice, 'This graphic is not there any more');
  assert.equal((await bench.view()).undo, undo);
});

test('a project opens again with its conversation, its agent and its undo', async () => {
  const id = await open();
  await bench.send('Hello');
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.settled();
  await bench.close();
  assert.equal((await bench.view()).project, null);
  bench = make();
  await bench.findAgents();
  await bench.open(id);
  const { entries, undo, agent: chosen, notice } = await bench.view();
  assert.deepEqual([entries.find(({ type }) => type === 'person').text, undo, chosen, notice], ['Hello', 'Text: Anna', 'stand-in', null]);
});

test('look and motion guide the agent, and "Auto" says nothing', async () => {
  const id = await open();
  const heard = () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).join('\n');
  await bench.send('Hello');
  assert.doesNotMatch(heard(), /Look "|Motion "/);
  await bench.setStyle({ look: 'Super Hot' });
  await bench.setStyle({ motion: 'nonsense', else: 'x' });
  await bench.send('Hello again');
  assert.match(heard(), /Look "Super Hot"/);
  assert.doesNotMatch(heard(), /Motion "|nonsense/);
  await bench.close();
  await bench.open(id);
  assert.deepEqual((await bench.view()).style, { look: 'Super Hot', motion: 'Auto' });
});

test('a check that did not run before the project was left runs when it is opened', async () => {
  const id = await open({ checkAfter: 5000 });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.close();
  assert.deepEqual(checked, []);
  bench.checkAfter = 10;
  await bench.open(id);
  await bench.settled();
  assert.deepEqual(checked, ['strap']);
  assert.equal((await bench.view()).undo, 'Text: Anna');
});

test('a message right after an edit by hand also brings its check', async () => {
  await open({ checkAfter: 5000 });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.send('Hello');
  assert.deepEqual(checked, ['strap']);
});

test('opening twice at once opens once, and each project keeps the agent it was used with', async () => {
  const other = { ...agent, id: 'other', name: 'Other' };
  const id = await open({ agents: [other, agent] });
  await bench.pickAgent('stand-in');
  await bench.create('Second');
  await bench.send('Hello');
  const { project: { id: second } } = await bench.view();
  await bench.close();
  let stages = 0;
  const { stage } = bench;
  bench = make({ agents: [other, agent], stage: (options) => { stages += 1; return stage(options); } });
  await Promise.all([bench.open(second), bench.open(second)]);
  assert.equal(stages, 1);
  // The agents are found a moment after the project was opened.
  await bench.findAgents();
  assert.equal((await bench.view()).agent, 'stand-in');
  await bench.open(id);
  assert.equal((await bench.view()).agent, 'stand-in');
});

test('a message without a usable agent is refused, not lost', async () => {
  await open({ look: async () => ({ version: null, problem: 'not installed', help: '' }) });
  await assert.rejects(bench.send('A long description'), /No agent/);
});

test('a page in an old encoding is not touched', async () => {
  await open();
  const old = Buffer.from(PAGE.replace('Anchor', 'J\u00e4rvi'), 'latin1');
  fs.writeFileSync(path.join(project, 'strap', 'index.html'), old);
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  assert.match((await bench.view()).notice, /old text format/);
  assert.deepEqual(fs.readFileSync(path.join(project, 'strap', 'index.html')), old);
});
