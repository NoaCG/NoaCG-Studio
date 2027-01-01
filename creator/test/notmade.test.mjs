// What a message asked for and did not bring, without the window: it is told with its reason, "Try again" makes that and
// nothing else, and no press does a thing twice. Removing several graphics is one step, all of them or none.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentSession } from '../src/session.mjs';
import { titlesApart } from '../src/versions.mjs';
import { Workbench } from '../src/workbench.mjs';
import { until } from './until.mjs';

const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);
const PAGE = '<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"Maya"}]};</script></head><body><b id="f0">Maya</b></body></html>';
const [one, two] = ['one', 'two'].map((id) => ({ id, name: `Agent ${id}`, mode: 'default', adapter: 'stand-in', whenAsking: id === 'one' ? 'From Creator: you can change files here.' : undefined }));
let root; let bench; let id; let away;
const at = (...names) => path.join(root, ...names);
const show = (...names) => at('documents', 'Show', ...names);
const heard = () => (fs.existsSync(at('heard')) ? fs.readFileSync(at('heard'), 'utf8').split('\n').filter(Boolean).map((text) => JSON.parse(text)) : []);
const view = () => bench.view();
const unmade = async () => (await view()).unmade.map(({ number, agent, why }) => [number, agent, why]);
const names = async () => (await view()).graphics.map(({ name }) => name).sort();
const last = async (type) => (await view()).entries.findLast((entry) => entry.type === type);
const able = () => fs.writeFileSync(at('memory.json.able'), '');
const graphic = (name) => { fs.mkdirSync(show(name), { recursive: true }); fs.writeFileSync(show(name, 'index.html'), PAGE); };
const BY = [{ agent: 'one' }, { agent: 'two' }, { agent: 'one', model: 'small' }];
const WHY = (n) => `I could not make version ${n}, because this session can only read the project.`;

async function start(more = {}) {
  bench = new Workbench({
    data: at('data'), documents: at('documents'), home: root, agents: [one, two], checkAfter: 30, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }),
    validate: async () => ({ ok: true, output: '' }),
    stage: () => ({ graphics: [], async follow(all) { this.graphics = all.map((name) => ({ name, entry: 'index.html', title: name })); }, shownAlready: (name, work) => work(), async close() {} }),
    connect: (options) => {
      if (away === options.agent?.id) throw new Error('It did not start');
      return AgentSession.start({
        ...options, mcpServers: [], stopLimit: 500,
        start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
        env: { ...process.env, STAND_IN_MEMORY: at('memory.json'), STAND_IN_WHOLE: at('heard') },
      });
    },
    ...more,
  });
  await bench.findAgents();
  if (id) await bench.open(id);
  else {
    await bench.create('Show');
    [{ id }] = await bench.projects.list();
  }
}
const again = async () => { await bench.end(); await start(); };
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-lack-'))); id = null; away = null; });
afterEach(async () => { await bench?.end(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
after(() => { setTimeout(() => process.exit(1), 20_000).unref(); });

test('a version that its agent gave up is told, and comes with one press', async () => {
  await start();
  await bench.send('A clock, but you cannot make 1', [], BY);
  assert.deepEqual(await names(), ['clock-version-2', 'clock-version-3']);
  assert.deepEqual(await unmade(), [[1, 'one', WHY(1)]]);
  const { entry } = (await view()).unmade[0];
  // It stands there after a new start, and only that one is made. The others keep what they are.
  await again();
  assert.deepEqual(await unmade(), [[1, 'one', WHY(1)]]);
  const before = fs.readFileSync(show('clock-version-2', 'css', 'template.css'), 'utf8');
  able();
  const count = heard().length;
  await Promise.all([bench.resend(entry, { number: 1 }), bench.resend(entry, { number: 1 })]);
  await until(async () => (await view()).state === 'idle');
  assert.equal(heard().length, count + 1, 'a double press sends it once');
  assert.match(heard().at(-1), /Make only version 1\..*<name> is "clock"/s);
  assert.deepEqual([await names(), await unmade()], [['clock-version-1', 'clock-version-2', 'clock-version-3'], []]);
  assert.equal(fs.readFileSync(show('clock-version-2', 'css', 'template.css'), 'utf8'), before);
  // Undo takes that version back. The note of the first message is true again.
  await bench.undo();
  assert.deepEqual([await names(), await unmade()], [['clock-version-2', 'clock-version-3'], [[1, 'one', WHY(1)]]]);
});

test('it can go to another agent, fail again, or be left', async () => {
  await start();
  await bench.send('A clock, but you cannot make 2', [], BY);
  assert.deepEqual(await unmade(), [[2, 'two', WHY(2)]]);
  await bench.resend((await view()).unmade[0].entry, { number: 2 });
  assert.deepEqual(await unmade(), [[2, 'two', WHY(2)]]);
  able();
  await bench.resend((await view()).unmade[0].entry, { number: 2, agent: 'one' });
  assert.deepEqual([await unmade(), (await last('done')).agent, (await names()).length], [[], 'one', 3]);
  fs.rmSync(at('memory.json.able'));
  await bench.send('Another clock, but you cannot make 3', [], BY);
  assert.deepEqual(await unmade(), [], 'the folder of the third one is there already');
});

test('a note is closed by the person, and stays closed', async () => {
  await start();
  await bench.send('A clock, but you cannot make 3', [], BY);
  const [{ entry, number }] = (await view()).unmade;
  await bench.letGo(entry, number);
  assert.deepEqual(await unmade(), []);
  await again();
  assert.deepEqual(await unmade(), []);
  assert.equal(await bench.resend(entry, { number }), false);
  // Also when another try failed before.
  await bench.send('A second strap, but you cannot make 3', [], BY);
  await bench.resend((await view()).unmade[0].entry, { number: 3 });
  const [{ entry: newest }] = (await view()).unmade;
  assert.equal((await last('done')).id, newest);
  await bench.letGo(newest, 3);
  assert.deepEqual([await unmade(), (await last('done')).left], [[], true]);
});

test('an agent that cannot begin, or fails, leaves its version and not the others', async () => {
  await start();
  away = 'two';
  await bench.send('A clock', [], BY);
  assert.deepEqual((await unmade()).map(([number, agent]) => [number, agent]), [[2, 'two']]);
  assert.deepEqual(await names(), ['clock-version-1', 'clock-version-3']);
  away = null;
  await bench.send('A clock, a fault: cannot make 1', [], [{ agent: 'one' }, { agent: 'two' }, { agent: 'two' }]);
  assert.deepEqual((await last('done')).unmade.map(({ number, why }) => [number, why]), [[1, 'Its model declined this']]);
});

test('a note goes when nothing of its set is left', async () => {
  await start();
  await bench.send('A clock, but you cannot make 1', [], BY);
  await bench.removeGraphics(await names());
  assert.deepEqual(await unmade(), []);
  await bench.undo();
  assert.deepEqual((await unmade()).length, 1);
});

test('when nothing was made, another agent makes all of it', async () => {
  await start();
  await bench.send('A clock, but you cannot make any', [], BY);
  const { id: entry, nothing } = await last('done');
  assert.equal(nothing, 'This session can only read the project.');
  able();
  const count = heard().length;
  await bench.resend(entry, { agent: 'two' });
  assert.deepEqual([heard().length - count, (await last('done')).agent, await names(), await unmade()], [1, 'two', ['clock-version-1', 'clock-version-2', 'clock-version-3'], []]);
});

test('one agent whose limit comes after two of its three versions leaves the third, with that reason', async () => {
  await start();
  fs.writeFileSync(at('memory.json.limit'), '');
  await bench.send('A clock, but you cannot make 3', [], true);
  assert.deepEqual(await names(), ['clock-version-1', 'clock-version-2']);
  assert.deepEqual(await unmade(), [[3, 'one', (await last('trouble')).text]]);
  assert.equal((await last('done')).unmade[0].model, 'large');
});

test('a version that waits for the next chat still belongs to its set', async () => {
  await start();
  await bench.send('A clock, but you cannot make 2', [], BY);
  able();
  away = 'two';
  await bench.resend((await view()).unmade[0].entry, { number: 2 });
  away = null;
  await bench.newChat();
  const [{ id: waits }] = (await view()).later;
  await bench.sendWaiting(waits);
  await until(async () => (await view()).state === 'idle');
  assert.match(heard().at(-1), /Make only version 2\..*<name> is "clock"/s);
  assert.deepEqual(await names(), ['clock-version-1', 'clock-version-2', 'clock-version-3']);
});

test('what was planned or answered is not nothing', async () => {
  await start();
  await bench.send('Begin with only its order', [], false, { fresh: true });
  assert.equal((await last('done')).nothing, undefined);
  await bench.send('Leave only a note that this cannot be done', [], false, { fresh: true });
  assert.match((await last('done')).nothing, /^I could not make it/);
  await bench.send('This cannot work, can it?', [], false, { fresh: true });
  assert.equal((await last('done')).nothing, undefined);
});

test('the first message goes to the model that the button showed, also when the agent has another one now', async () => {
  await start();
  await bench.askModels();
  const { model } = await view();
  assert.equal(model, 'large');
  await bench.end();
  fs.writeFileSync(at('memory.json.usual'), JSON.stringify({ own: 'small', models: [{ value: 'small', name: 'Small' }, { value: 'large', name: 'Large' }] }));
  await start();
  assert.equal((await view()).model, 'large');
  await bench.send('Which model are you?');
  assert.deepEqual([(await last('agent')).text, bench.project.models.one, (await view()).model], ['large', 'large', 'large']);
});

test('a new graphic that was not made is told with its reason, and tried again', async () => {
  await start();
  graphic('strap');
  await again();
  await bench.send('This cannot work', [], false, { fresh: true });
  const done = await last('done');
  assert.equal(done.nothing, 'I could not make it, because this session can only read the project.');
  able();
  await bench.resend(done.id);
  assert.deepEqual([await names(), (await last('done')).nothing], [['results', 'strap'], undefined]);
  // A plain answer about a graphic that is there is no failure.
  await bench.send('Hello');
  assert.equal((await last('done')).nothing, undefined);
});

test('an agent that has to ask hears that it can change files, and in Auto it does not', async () => {
  await start();
  await bench.setAuto(false);
  await bench.send('Hello');
  assert.match(heard().at(-1), /From Creator: you can change files here\./);
});

test('several graphics go as one step, and one that may not go keeps all of them', async () => {
  await start();
  for (const name of ['a', 'b', 'c']) graphic(name);
  fs.writeFileSync(show('rundown.json'), JSON.stringify({ cues: [{ graphic: 'a' }, { graphic: 'c' }] }));
  await again();
  fs.mkdirSync(show('b', '.git'));
  assert.match((await bench.removeGraphics(['a', 'b'])).error, /./);
  assert.deepEqual(await names(), ['a', 'b', 'c']);
  fs.rmdirSync(show('b', '.git'));
  const { at: step, titles } = await bench.removeGraphics(['a', 'b', 'a', 'unknown']);
  assert.deepEqual([titles, await names()], [['a', 'b'], ['c']]);
  assert.deepEqual(JSON.parse(fs.readFileSync(show('rundown.json'), 'utf8')).cues.map((cue) => cue.graphic), ['c']);
  await bench.undo(step);
  assert.deepEqual([await names(), JSON.parse(fs.readFileSync(show('rundown.json'), 'utf8')).cues.length], [['a', 'b', 'c'], 2]);
  await bench.redo();
  assert.deepEqual(await names(), ['c']);
  // The button of an older removal never takes back something newer.
  const next = await bench.removeGraphics(['c']);
  assert.match((await bench.undo(step)).error, /changed since/);
  await bench.undo(next.at);
  assert.deepEqual(await names(), ['c']);
});

test('a folder that is held in the middle brings the others back', async (t) => {
  await start();
  for (const name of ['a', 'b']) graphic(name);
  await again();
  const rm = fs.promises.rm;
  t.mock.method(fs.promises, 'rm', (file, ...more) => (file === show('b', 'index.html') ? Promise.reject(Object.assign(new Error('EBUSY: busy'), { code: 'EBUSY' })) : rm(file, ...more)));
  assert.match((await bench.removeGraphics(['a', 'b'])).error, /./);
  t.mock.restoreAll();
  assert.deepEqual([await names(), fs.existsSync(show('a', 'index.html'))], [['a', 'b'], true]);
  await bench.redo();
  assert.deepEqual(await names(), ['a', 'b'], 'there is nothing to do again');
});

test('a removal that fails leaves what another program saved before it', async (t) => {
  await start();
  for (const name of ['a', 'b']) graphic(name);
  await again();
  fs.appendFileSync(show('a', 'index.html'), '<!-- by hand -->');
  const rm = fs.promises.rm;
  t.mock.method(fs.promises, 'rm', (file, ...more) => (file === show('b', 'index.html') ? Promise.reject(Object.assign(new Error('EBUSY: busy'), { code: 'EBUSY' })) : rm(file, ...more)));
  for (const those of [['b'], ['a', 'b']]) {
    assert.match((await bench.removeGraphics(those)).error, /./);
    assert.match(fs.readFileSync(show('a', 'index.html'), 'utf8'), /by hand/, those.join());
  }
});

test('keeping one version ends the note about another, and Undo brings it back', async () => {
  await start();
  await bench.send('A clock, but you cannot make 3', [], BY);
  await bench.keepVersion('clock-version-1');
  assert.deepEqual([await names(), await unmade()], [['clock'], []]);
  await again();
  assert.deepEqual(await unmade(), []);
  await bench.undo();
  assert.deepEqual((await unmade()).map(([number]) => number), [3]);
});

test('another agent can be picked while one works, and takes the next message', async () => {
  await start();
  void bench.send('Explain in about a thousand words');
  // The workbench says that it works before the agent is there. This is once the agent has the message.
  await until(async () => heard().length === 1 && (await view()).state === 'working');
  await bench.pickAgent('two');
  const now = await view();
  assert.deepEqual([now.agent, now.by, now.state], ['two', 'one', 'working']);
  await bench.stop();
  await until(async () => (await view()).state === 'idle');
  await bench.send('Hello');
  assert.deepEqual([(await last('done')).agent, (await view()).agent], ['two', 'two']);
});

test('versions get titles of their own, and what was there keeps its title', () => {
  const row = (name, title) => ({ name, title });
  const three = [1, 2, 3].map((n) => row(`goal-version-${n}`, 'Goal'));
  const all = three.map(({ name }) => name);
  assert.deepEqual([...titlesApart(three, all)], [['goal-version-2', 'Goal 2'], ['goal-version-3', 'Goal 3']]);
  // Version 1 comes last: the older one keeps the title, which a cue means.
  assert.deepEqual([...titlesApart([three[0], row('goal-version-2', 'Goal'), row('goal-version-3', 'Goal 3')], ['goal-version-1'])], [['goal-version-1', 'Goal 1']]);
  // A name that a planned cue has is not free.
  assert.deepEqual([...titlesApart(three.slice(0, 2), all.slice(0, 2), ['goal 2'])], [['goal-version-2', 'Goal 3']]);
  assert.deepEqual([...titlesApart([row('a', 'Goal'), row('b', 'Goal')], ['a', 'b'])], [], 'only versions of one set');
});
