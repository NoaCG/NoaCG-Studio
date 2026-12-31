// "New chat" and the level of reasoning, without the window. Nothing that a person asked for may be lost, go out twice
// or go out without a press, and no level that a person set may change without a word.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexLevel, readLevels } from '../src/agents.mjs';
import { AgentSession, levelsIn } from '../src/session.mjs';
import { REMEMBERED } from '../src/show.mjs';
import { Workbench } from '../src/workbench.mjs';
import { until } from './until.mjs';

const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);
const PAGE = '<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"Maya"}]};</script></head><body><b id="f0">Maya</b></body></html>';
const [one, two] = ['one', 'two'].map((id) => ({ id, name: `Agent ${id}`, mode: 'default', adapter: 'stand-in' }));
let root; let bench; let id; let wrong;
const at = (...names) => path.join(root, ...names);
const kept = (name) => at('data', 'projects', id, name);
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
/** What the agents got, a message each. */
const heard = () => (fs.existsSync(at('heard')) ? fs.readFileSync(at('heard'), 'utf8').split('\n').filter(Boolean).map((text) => JSON.parse(text)) : []);
const view = () => bench.view();
const later = async () => (await view()).later.map(({ text, held }) => [text, held]);
const idle = () => until(async () => (await view()).state === 'idle');
const LONG = 'Explain in about a thousand words';

async function start(more = {}) {
  bench = new Workbench({
    data: at('data'), documents: at('documents'), home: root, agents: [one, two], checkAfter: 30, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }),
    validate: async () => ({ ok: true, output: '' }),
    stage: () => ({ graphics: [], async follow(names) { this.graphics = names.map((name) => ({ name, entry: 'index.html', title: name })); }, shownAlready: (name, work) => work(), async close() {} }),
    connect: (options) => AgentSession.start({
      ...options, mcpServers: [], stopLimit: 500,
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN: wrong, STAND_IN_MEMORY: at('memory.json'), STAND_IN_WHOLE: at('heard') },
    }),
    ...more,
  });
  await bench.findAgents();
  if (id) await bench.open(id);
  else {
    await bench.create('Show');
    [{ id }] = await bench.projects.list();
  }
}
const again = async (more) => { await bench.end(); await start(more); };
const graphic = (name) => { fs.mkdirSync(at('documents', 'Show', name), { recursive: true }); fs.writeFileSync(at('documents', 'Show', name, 'index.html'), PAGE); };
/** The window closes in the middle of an answer. */
async function cutOff(text, ...more) {
  void bench.send(text, ...more);
  await until(async () => { const now = await view(); return now.state === 'working' && now.entries.at(-1)?.type === 'agent'; });
  await again();
}
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-new-'))); id = null; wrong = ''; });
afterEach(async () => { await bench?.end(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
after(() => { setTimeout(() => process.exit(1), 20_000).unref(); });

test('what was cut off waits in the new chat until the person sends it, and goes out once', async () => {
  await start();
  await bench.send('Hello');
  await cutOff(LONG, [{ graphic: 'strap', selector: '#f0', text: 'Maya' }]);
  assert.deepEqual(await later(), []);
  await bench.newChat();
  assert.deepEqual(await later(), [[LONG, true]]);
  assert.deepEqual((await view()).entries.at(-1).all, true);
  // Twice is once, and a new start changes nothing.
  await bench.newChat();
  await again();
  await bench.newChat();
  assert.deepEqual([await later(), (await view()).entries.filter(({ type }) => type === 'fresh').length], [[[LONG, true]], 1]);
  assert.deepEqual(json(kept('project.json')).sessions, {});
  // Another message goes first, and tells nothing of it.
  await bench.send('Hello again');
  assert.match(heard().at(-1), /You work in NoaCG Creator/);
  assert.doesNotMatch(heard().at(-1), /asked for this|thousand words/);
  assert.deepEqual(await later(), [[LONG, true]]);
  const before = heard().length;
  void bench.sendWaiting((await view()).later[0].id);
  await until(() => heard().length > before);
  await bench.stop();
  await idle();
  assert.equal(heard().length, before + 1);
  assert.match(heard().at(-1), /asked for this in an earlier chat[^]*not finished/);
  assert.match(heard().at(-1), /in the folder "strap": #f0/);
  assert.deepEqual(await later(), []);
  // The person stopped it, so it is over.
  await bench.newChat();
  assert.deepEqual(await later(), []);
});

test('what was cut off comes before what waited already, with its files, and one that is gone is named', async () => {
  await start();
  for (const name of ['logo.png', 'notes.txt']) fs.writeFileSync(at(name), 'x');
  await bench.own.add([at('logo.png'), at('notes.txt')]);
  await cutOff(LONG);
  await bench.remember({ later: [{ id: 'old', text: 'Waits', points: [], versions: false }] });
  fs.rmSync(at('documents', 'Show', 'material', 'notes.txt'));
  await bench.newChat();
  assert.deepEqual(await later(), [[LONG, true], ['Waits', true]]);
  const [{ material }] = (await view()).later;
  assert.deepEqual([material.names, material.gone], [['logo.png'], ['notes.txt']]);
  assert.equal(await bench.takeBack((await view()).later[0].id), LONG);
  assert.deepEqual((await view()).given.map(({ name }) => name), ['logo.png']);
});

test('a message that failed is not lost with the chat, and the one of two that say the same waits once', async () => {
  await start();
  await bench.send('Hello');
  wrong = 'limit-reached';
  await again();
  for (const text of ['A red clock', 'A blue strap', 'A blue strap']) await bench.send(text);
  assert.equal((await view()).entries.findLast(({ type }) => type === 'trouble').kind, 'limit');
  await bench.newChat();
  assert.deepEqual(await later(), [['A red clock', true], ['A blue strap', true]]);
});

test('what was undone or answered does not come back, and "Go on with it" is no wish of its own', async () => {
  await start();
  await cutOff(LONG);
  await cutOff(`${LONG}, please`);
  void bench.send('Go on with it.');
  await until(async () => (await view()).state !== 'idle');
  await bench.stop();
  await idle();
  await bench.newChat();
  assert.deepEqual(await later(), []);
});

test('Creator can end between the two writes of a new chat', async () => {
  await start();
  await bench.send('Hello');
  await cutOff(LONG);
  const chat = fs.readFileSync(kept('conversation.json'));
  await bench.newChat();
  await bench.end();
  for (const taken of [false, true]) {
    fs.writeFileSync(kept('conversation.json'), chat);
    await start();
    assert.deepEqual(await later(), taken ? [] : [[LONG, true]]);
    assert.equal((await view()).entries.at(-1).type, 'fresh');
    // Taken back before that: nothing goes along by itself.
    for (const { id: waits } of (await view()).later) await bench.takeBack(waits);
    await bench.send('Next');
    assert.doesNotMatch(heard().at(-1), /asked for this|thousand words/);
    await bench.end();
  }
  await start();
});

test('a full disk leaves the chat as it was, and nothing goes twice', async () => {
  await start();
  await bench.send('Hello');
  await cutOff(LONG);
  const update = bench.projects.update.bind(bench.projects);
  bench.projects.update = async (of, change) => { if (change.newChat) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return update(of, change); };
  const press = bench.newChat();
  const sent = bench.send('Meanwhile');
  await assert.rejects(press);
  await sent;
  assert.deepEqual(await later(), []);
  assert.ok(!(await view()).entries.some(({ type }) => type === 'fresh'));
  // The agent goes on in the chat of before, and hears of what was cut off once.
  assert.equal(heard().at(-1).split(LONG).length, 2);
});

test('a message that waits stays on the disk until the chat has it there', async () => {
  await start();
  await bench.remember({ later: [{ id: 'w1', text: 'Hello', points: [], versions: false }] });
  const update = bench.projects.update.bind(bench.projects);
  const seen = [];
  bench.projects.update = (of, change) => { if (change.later) seen.push(json(kept('conversation.json')).some((entry) => entry.id === 'w1')); return update(of, change); };
  await bench.sendWaiting('w1');
  assert.deepEqual(seen, [true]);
  assert.deepEqual(json(kept('project.json')).later, []);
  await bench.end();
  // It ended right before that.
  fs.writeFileSync(kept('project.json'), JSON.stringify({ ...json(kept('project.json')), later: [{ id: 'w1', text: 'Hello', points: [] }] }));
  await start();
  assert.deepEqual(await later(), []);
});

test('what is beside the message stays there when a new chat could not be kept, and goes with the held one when it was', async () => {
  await start();
  await bench.send('Hello');
  fs.writeFileSync(at('logo.png'), 'x');
  await bench.own.add([at('logo.png')]);
  bench.own.ask(true);
  wrong = 'limit-reached';
  await bench.newChat();
  // Its program does not start, so nobody got the message.
  const { connect } = bench;
  bench.connect = async () => { throw new Error('It does not start'); };
  await bench.send('A clock with this logo');
  const beside = async () => { const { given, ask } = await view(); return [given.map(({ name }) => name), ask]; };
  assert.deepEqual(await beside(), [['logo.png'], true]);
  const update = bench.projects.update.bind(bench.projects);
  bench.projects.update = async (of, change) => { if (change.newChat) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return update(of, change); };
  await assert.rejects(bench.newChat());
  assert.deepEqual([await beside(), await later()], [[['logo.png'], true], []]);
  bench.projects.update = update;
  await bench.newChat();
  assert.deepEqual([await beside(), await later()], [[[], false], [['A clock with this logo', true]]]);
  assert.deepEqual((await view()).later[0].material.names, ['logo.png']);
  Object.assign(bench, { connect });
});

test('a held message that fails once more is still told as one of an earlier chat, with every answer', async () => {
  await start();
  await bench.send('Hello');
  await cutOff(LONG);
  const file = kept('conversation.json');
  await bench.end();
  // It had asked two things before the window closed.
  const said = json(file);
  const answer = [{ question: 'Which color?', answer: 'Red' }];
  said.splice(said.findLastIndex(({ type }) => type === 'person') + 1, 0, { id: 'q', type: 'asked', answer });
  fs.writeFileSync(file, JSON.stringify(said));
  await start();
  await bench.newChat();
  const { connect } = bench;
  bench.connect = async () => { throw new Error('It does not start'); };
  await bench.sendWaiting((await view()).later[0].id);
  bench.connect = connect;
  // A second new chat keeps the answers too.
  await bench.newChat();
  assert.deepEqual((await view()).later.map(({ text, again: of }) => [text, of]), [[LONG, { said: answer }]]);
  bench.connect = async () => { throw new Error('It does not start'); };
  await bench.sendWaiting((await view()).later[0].id);
  bench.connect = connect;
  // "Try again" names the message that it repeats.
  const { id: failed } = (await view()).entries.findLast(({ type }) => type === 'person');
  const before = heard().length;
  void bench.send(LONG, [], false, { again: failed });
  await until(() => heard().length > before);
  await bench.stop();
  await idle();
  assert.match(heard().at(-1), /asked for this in an earlier chat[^]*Which color\? Red/);
});

test('a message that waits stays on the disk when the chat could not be written, and is not there twice', async () => {
  await start();
  await bench.send('Hello');
  await bench.remember({ later: [{ id: 'w1', text: 'A clock', points: [], versions: false }] });
  const file = kept('conversation.json');
  // Nothing can take the place of a folder.
  const chat = fs.readFileSync(file);
  fs.rmSync(file);
  fs.mkdirSync(path.join(file, 'x'), { recursive: true });
  await bench.sendWaiting('w1').catch(() => {});
  await idle();
  assert.deepEqual(json(kept('project.json')).later.map(({ id: waits }) => waits), ['w1']);
  assert.ok((await view()).entries.some((entry) => entry.id === 'w1'));
  assert.deepEqual(await later(), []);
  const before = heard().length;
  await bench.sendWaiting('w1');
  assert.equal(heard().length, before);
  // The disk takes it again.
  fs.rmSync(file, { recursive: true });
  fs.writeFileSync(file, chat);
  await bench.end();
  assert.deepEqual([json(kept('project.json')).later, json(file).some((entry) => entry.id === 'w1')], [[], true]);
  await start();
});

test('the same words for another graphic, with other files or for versions are another wish', async () => {
  await start();
  for (const name of ['a', 'b']) graphic(name);
  await again();
  for (const name of ['a.png', 'b.png']) fs.writeFileSync(at(name), 'x');
  const { connect } = bench;
  bench.connect = async () => { throw new Error('It does not start'); };
  const RED = 'Make it red';
  for (const on of ['a', 'b', 'b']) await bench.send(RED, [], false, { on });
  await bench.send(RED, [], false, { fresh: true });
  await bench.send(RED, [], true);
  for (const name of ['a.png', 'b.png']) {
    for (const { name: beside } of (await view()).given) await bench.own.drop(beside);
    await bench.own.add([at(name)]);
    await bench.send(RED);
  }
  await bench.newChat();
  bench.connect = connect;
  assert.deepEqual((await view()).later.map(({ on, fresh, versions, material }) => [on, fresh, versions, material.names]), [
    ['a', undefined, undefined, []], ['b', undefined, undefined, []], [undefined, true, undefined, []], [undefined, undefined, true, []],
    [undefined, undefined, undefined, ['a.png']], [undefined, undefined, undefined, ['b.png']],
  ]);
});

test('what was cut off and then undone does not come back', async () => {
  await start();
  await bench.send('Hello');
  for (const undone of [false, true]) {
    fs.writeFileSync(at('memory.json.step'), '1');
    void bench.send('Work step by step');
    await until(() => fs.existsSync(at('documents', 'Show', 'notes.md')));
    await again();
    assert.equal((await view()).entries.at(-1).end, 'interrupted');
    if (undone) await bench.undo();
    await bench.newChat();
    assert.deepEqual(await later(), undone ? [] : [['Work step by step', true]]);
    for (const { id: waits } of (await view()).later) await bench.takeBack(waits);
    fs.rmSync(at('documents', 'Show', 'notes.md'), { force: true });
    await again();
  }
});

test('of versions by several agents the last one decides whether the message is finished', async () => {
  await start();
  const makers = [{ agent: 'one' }, { agent: 'two' }, { agent: 'two' }];
  void bench.send('A clock, and ask after it', [], makers);
  const asks = (agent) => until(async () => { const now = await view(); return now.state === 'waiting' && now.entries.at(-1)?.agent === agent; });
  await asks('one');
  bench.answer((await view()).waiting[0], 'allow');
  await asks('two');
  await again();
  assert.deepEqual((await view()).entries.filter(({ type }) => type === 'done').map(({ end }) => end), ['end_turn', 'interrupted']);
  await bench.newChat();
  assert.deepEqual((await view()).later.map(({ text, versions }) => [text, versions]), [['A clock, and ask after it', makers]]);
});

test('a chat that the disk does not take after the project keeps what is held', async () => {
  await start();
  await bench.send('Hello');
  await cutOff(LONG);
  const file = kept('conversation.json');
  const chat = fs.readFileSync(file);
  fs.rmSync(file);
  fs.mkdirSync(path.join(file, 'x'), { recursive: true });
  await bench.newChat().catch(() => {});
  assert.deepEqual(await later(), [[LONG, true]]);
  fs.rmSync(file, { recursive: true });
  fs.writeFileSync(file, chat);
  await again();
  assert.deepEqual([await later(), (await view()).entries.filter(({ type }) => type === 'fresh').length], [[[LONG, true]], 1]);
  await bench.send('Hello again');
  assert.doesNotMatch(heard().at(-1), /thousand words/);
});

test('a second press on a held message sends it once, and a new chat can begin afterwards', async () => {
  await start();
  await bench.remember({ later: [{ id: 'w1', text: 'Hello', points: [], versions: false }] });
  const brand = bench.own.brand.bind(bench.own);
  bench.own.brand = async (of) => { await new Promise((resolve) => { setTimeout(resolve, 100); }); return brand(of); };
  const first = bench.sendWaiting('w1');
  await until(async () => (await later()).length === 0);
  await bench.sendWaiting('w1');
  assert.equal(await bench.takeBack('w1'), '');
  await first;
  await idle();
  assert.deepEqual([heard().length, (await view()).renews, await later()], [1, true, []]);
});

test('no new chat begins while an agent works or a message is on its way', async () => {
  await start();
  const refused = /when the work is finished/;
  const sent = bench.send('Hello');
  await assert.rejects(bench.newChat(), refused);
  await sent;
  void bench.send(LONG);
  await until(async () => (await view()).state === 'working');
  assert.equal((await view()).renews, false);
  await assert.rejects(bench.newChat(), refused);
  await bench.stop();
  await idle();
  assert.equal((await view()).renews, true);
});

test('an agent new to the chat hears what is there, and a new graphic takes over a look only when the person chose that', async () => {
  await start();
  for (const name of ['a-table', 'strap']) graphic(name);
  await again();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.settled();
  const THERE = /graphics in these folders: "a-table", "strap"/;
  const OWN = /Any other new graphic gets a look of its own/;
  const ANY = /look of (its own|the others)|take over its typeface/;
  await bench.send('Hello');
  for (const words of [THERE, OWN]) assert.match(heard().at(-1), words);
  await bench.send('Hello');
  assert.doesNotMatch(heard().at(-1), ANY);
  await bench.send('Another', [], false, { fresh: true });
  assert.match(heard().at(-1), /The person chose a new look/);
  assert.doesNotMatch(heard().at(-1), /take over its/);
  await bench.setStyle({ strength: 'Over the top' });
  await bench.send('Another', [], false, { fresh: true, like: 'strap' });
  assert.match(heard().at(-1), /look like the one in "strap"\. Look at that one first/);
  assert.match(heard().at(-1), /a graphic that the new one should be like[^]*OVER THE TOP[^]*style counts only as far as it fits that graphic/);
  assert.equal((await view()).entries.findLast(({ type }) => type === 'person').like, 'strap');
  await bench.pickAgent('two');
  await bench.send('Hello');
  assert.match(heard().at(-1), OWN);
  // The graphics of one running order belong together.
  fs.writeFileSync(at('documents', 'Show', 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'a-table' }] }));
  await bench.newChat();
  await bench.send('Hello');
  assert.match(heard().at(-1), /first look at the one in "a-table"/);
  await bench.send('Another', [], false, { fresh: true });
  assert.match(heard().at(-1), /The person chose a new look/);
});

test('a look that is gone when a message goes out is a new look, and the window says so', async () => {
  await start();
  for (const name of ['a-table', 'strap']) graphic(name);
  await again();
  await bench.send('Another', [], false, { fresh: true, like: 'gone' });
  assert.match(heard().at(-1), /The person chose a new look/);
  assert.match((await view()).notice ?? '', /new look/);
});

test('an untouched start is not named as a graphic to look at', async () => {
  await start();
  for (const name of ['a-start', 'strap']) graphic(name);
  await again();
  for (const name of ['a-start', 'strap']) await bench.setText({ graphic: name, selector: '#f0', text: 'Anna' });
  await bench.settled();
  await bench.end();
  fs.writeFileSync(kept('project.json'), JSON.stringify({ ...json(kept('project.json')), [REMEMBERED.bare]: ['a-start'] }));
  await start();
  await bench.send('Hello');
  assert.match(heard().at(-1), /graphics in these folders: "strap"\./);
});

// ── The level of reasoning ──

const usual = (more) => fs.writeFileSync(at('memory.json.usual'), JSON.stringify({ levels: { large: ['low', 'medium', 'high', 'ultra'], small: ['low', 'medium'] }, ...more }));
const set = () => (fs.existsSync(at('memory.json.set')) ? fs.readFileSync(at('memory.json.set'), 'utf8').split('\n').filter(Boolean) : []);
const LISTED = { levels: async () => ({ large: { usual: 'low', choices: ['low', 'medium', 'high', 'ultra'] }, small: { usual: 'medium', choices: ['low', 'medium'] } }), ownLevel: () => null };
const level = async () => (await view()).reasoning?.value;

test('Creator sends a level only when the person chose one, and it stays', async () => {
  usual({ level: 'high' });
  await start({ ...LISTED, ownLevel: () => 'high' });
  await bench.askModels();
  assert.equal(await level(), 'high');
  await bench.send('Hello');
  assert.deepEqual([set(), (await view()).entries.at(-1).used], [[], { model: 'large', level: 'high' }]);
  const { choices } = (await view()).reasoning;
  assert.deepEqual(choices, [{ value: 'low', name: 'Low', usual: true }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }]);
  await bench.pickLevel('medium');
  await bench.send('Hello');
  await bench.send('Hello');
  assert.deepEqual([set(), (await view()).entries.at(-1).used.level], [['medium'], 'medium']);
  // After a new chat and a new start too: a new conversation begins with the agent's own.
  await bench.newChat();
  await again({ ...LISTED, ownLevel: () => 'high' });
  assert.equal(await level(), 'medium');
  await bench.send('Hello');
  assert.deepEqual([(await view()).entries.at(-1).used.level, set().length], ['medium', 2]);
  // A new project begins with the last choice.
  await bench.create('Second');
  assert.equal(await level(), 'medium');
});

test('another model does not keep the level of the one before', async () => {
  usual();
  await start(LISTED);
  await bench.askModels();
  await bench.pickLevel('high');
  await bench.send('Hello');
  await bench.pickModel('small');
  assert.equal(await level(), 'medium');
  await bench.send('Hello');
  assert.deepEqual((await view()).entries.at(-1).used, { model: 'small', level: 'medium' });
  await bench.pickModel('large');
  await bench.send('Hello');
  assert.deepEqual((await view()).entries.at(-1).used, { model: 'large', level: 'high' });
  // What a person set for the agent's program comes before the model's own.
  await again({ ...LISTED, ownLevel: () => 'low' });
  await bench.pickModel('small');
  await bench.send('Hello');
  assert.equal((await view()).entries.at(-1).used.level, 'low');
});

test('who set no level begins at the suggested one, in every new conversation', async () => {
  usual();
  await start(LISTED);
  await bench.send('Hello');
  assert.deepEqual([set(), await level()], [[], 'low']);
  // The next version of Creator suggests one: what runs goes on as it was.
  const suggests = { ...LISTED, agents: [{ ...one, begins: { level: 'medium', models: /large/ } }, two] };
  await again(suggests);
  await bench.askModels();
  assert.equal(await level(), 'low');
  await bench.send('Hello');
  assert.deepEqual([set(), (await view()).entries.at(-1).used.level], [[], 'low']);
  await bench.newChat();
  assert.equal(await level(), 'medium');
  assert.deepEqual((await view()).reasoning.choices.map(({ name, usual: its, begins }) => [name, its, begins]), [['Low', true, undefined], ['Medium', undefined, true], ['High', undefined, undefined]]);
  await bench.send('Hello');
  assert.deepEqual([set(), (await view()).entries.at(-1).used.level], [['medium'], 'medium']);
  // A choice here comes first, also when it is a lower one.
  await bench.pickLevel('low');
  await bench.newChat();
  assert.equal(await level(), 'low');
  await bench.send('Hello');
  assert.equal((await view()).entries.at(-1).used.level, 'low');
});

test('the suggested level never comes over the one that the person set, or where that cannot be told', async () => {
  const suggests = { ...LISTED, agents: [{ ...one, begins: { level: 'medium', models: /large/ } }, two] };
  usual({ level: 'high' });
  for (const ownLevel of [() => 'high', () => undefined]) {
    await start({ ...suggests, ownLevel });
    await bench.askModels();
    await bench.newChat();
    await bench.send('Hello');
    assert.deepEqual([set(), (await view()).entries.at(-1).used.level], [[], 'high']);
    await bench.end();
  }
  // Their own level is not one of this model's: still no word of Creator.
  usual({ level: 'high' });
  await start({ ...suggests, ownLevel: () => 'xhigh' });
  await bench.newChat();
  await bench.send('Hello');
  assert.deepEqual([set(), (await view()).entries.at(-1).used.level], [[], 'high']);
  await bench.end();
  // A model without the suggested one keeps its own.
  usual({ levels: { large: ['low', 'high'], small: ['low'] } });
  await start({ ...suggests, levels: async () => ({ large: { usual: 'low', choices: ['low', 'high'] } }) });
  await bench.newChat();
  await bench.send('Hello');
  assert.deepEqual([set(), (await view()).entries.at(-1).used.level], [[], 'low']);
});

test('the button shows no suggestion that the next message does not get', async () => {
  const suggests = { ...LISTED, agents: [{ ...one, begins: { level: 'medium', models: /large/ } }, two] };
  usual();
  await start(suggests);
  await bench.askModels();
  await bench.pickLevel('high');
  await bench.send('Hello');
  // The chosen one is gone.
  usual({ levels: { large: ['low', 'medium'] } });
  await bench.newChat();
  await again({ ...suggests, levels: async () => ({ large: { usual: 'low', choices: ['low', 'medium'] } }) });
  await bench.askModels();
  assert.notEqual(await level(), 'medium');
  await bench.send('Hello');
  assert.deepEqual([set().at(-1), await level()], ['high', 'low']);
});

test('the button of a new chat does not tell the level of the chat before', async () => {
  usual();
  const suggests = { ...LISTED, agents: [{ ...one, begins: { level: 'medium', models: /large/ } }, two] };
  await start(suggests);
  await bench.send('Hello');
  assert.equal(await level(), 'medium');
  // Meanwhile the person sets one for the agent.
  usual({ level: 'high' });
  await again({ ...suggests, ownLevel: () => 'high' });
  assert.equal(await level(), 'medium');
  await bench.newChat();
  assert.equal(await level(), 'high');
  await bench.send('Hello');
  assert.equal((await view()).entries.at(-1).used.level, 'high');
  // Or chose one here that is gone, or set one that this model does not have: nobody knows it before it runs.
  await bench.pickLevel('low');
  const less = { ...suggests, levels: async () => ({ large: { usual: 'medium', choices: ['medium', 'high'] } }) };
  await bench.end();
  const models = json(at('data', 'models.json'));
  fs.writeFileSync(at('data', 'models.json'), JSON.stringify({ ...models, one: { ...models.one, levels: {} } }));
  await start(less);
  await bench.newChat();
  await until(async () => await level() === null);
  await bench.end();
  fs.writeFileSync(kept('project.json'), JSON.stringify({ ...json(kept('project.json')), levels: {} }));
  await start({ ...less, ownLevel: () => 'xhigh' });
  await until(async () => await level() === null);
});

test('a conversation keeps its level when its program comes back with another model', async () => {
  usual();
  await start(LISTED);
  await bench.askModels();
  await bench.pickModel('small');
  await bench.pickLevel('low');
  await bench.send('Hello');
  await bench.end();
  // As if nobody had chosen the level here.
  fs.writeFileSync(kept('project.json'), JSON.stringify({ ...json(kept('project.json')), levels: {} }));
  await start({ ...LISTED, agents: [{ ...one, begins: { level: 'medium', models: /large/ } }, two] });
  assert.equal(await level(), 'low');
  await bench.send('Hello');
  assert.deepEqual((await view()).entries.at(-1).used, { model: 'small', level: 'low' });
});

test('nothing is set where it is not known what the person set, and a level that is gone is said', async () => {
  usual();
  await start({ ...LISTED, ownLevel: () => undefined });
  await bench.askModels();
  await bench.pickModel('small');
  await bench.send('Hello');
  assert.deepEqual(set(), []);
  await bench.pickLevel('medium');
  usual({ levels: { large: ['low'], small: ['low', 'high'] } });
  await bench.newChat();
  await bench.send('Hello');
  assert.match((await view()).notice, /does not offer the level “Medium” for this model now\. It goes on with “Low”/);
  assert.deepEqual([set(), await level()], [[], 'low']);
  // A model that decides it by itself.
  usual({ levels: {} });
  await bench.newChat();
  await bench.send('Hello');
  assert.deepEqual((await view()).reasoning, { value: null, name: null, choices: [] });
});

test('a level that another model does not have is said, and no other one is set', async () => {
  usual();
  await start(LISTED);
  await bench.askModels();
  await bench.pickModel('small');
  await bench.pickLevel('medium');
  await bench.pickModel('large');
  await bench.send('Hello');
  usual({ levels: { large: ['low'], small: ['low', 'high'] } });
  await again({ ...LISTED, ownLevel: () => 'high' });
  const before = set().length;
  await bench.pickModel('small');
  await bench.send('Hello');
  assert.match((await view()).notice, /does not offer the level “Medium”[^]*goes on with “Low”/);
  assert.deepEqual([set().length, await level()], [before, 'low']);
});

test('a level that the agent refuses is said, and the button shows the one in use', async () => {
  usual();
  await start(LISTED);
  await bench.askModels();
  wrong = 'no-level';
  await again(LISTED);
  await bench.pickLevel('high');
  await bench.send('Hello');
  const { entries } = await view();
  assert.ok(entries.some(({ type }) => type === 'trouble'));
  assert.deepEqual(entries.findLast(({ type }) => type === 'done').used, { model: 'large', level: 'low' });
  assert.equal(await level(), 'low');
});

test('another model gets its own level also when the program is slow to list them', async () => {
  usual();
  await start({ ...LISTED, levels: async () => { await new Promise((resolve) => { setTimeout(resolve, 400); }); return LISTED.levels(); } });
  await bench.pickModel('small');
  await bench.send('Hello');
  assert.deepEqual((await view()).entries.at(-1).used, { model: 'small', level: 'medium' });
});

test('each of several agents makes its version at its own level', async () => {
  usual();
  await start(LISTED);
  await bench.askModels();
  await bench.pickLevel('high');
  await bench.pickAgent('two');
  await bench.askModels();
  await bench.pickLevel('medium');
  await bench.send('Hello', [], [{ agent: 'one' }, { agent: 'two' }, { agent: 'two' }]);
  assert.deepEqual((await view()).entries.filter(({ type }) => type === 'done').map(({ agent, used }) => [agent, used.level]), [['one', 'high'], ['two', 'medium']]);
});

test('the levels are read from what the agent offers and from what its program lists', async () => {
  assert.equal(levelsIn([]), null);
  assert.deepEqual(levelsIn([{ id: 'x', category: 'thought_level', type: 'select', currentValue: 'xhigh', options: [{ value: 'xhigh', name: 'Xhigh' }, { value: 'own', name: 'Own' }] }]).choices, [{ value: 'xhigh', name: 'Extra high' }, { value: 'own', name: 'Own' }]);
  const program = at('list.mjs');
  const lists = (text, code = 0) => { fs.writeFileSync(program, `console.error('A warning'); console.log(${JSON.stringify(text)}); process.exitCode = ${code};`); return readLevels({ levels: [program] }, process.execPath); };
  assert.deepEqual(await lists(JSON.stringify({ models: [{ slug: 'm', default_reasoning_level: 'low', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] }] })), { m: { usual: 'low', choices: ['low', 'max'] } });
  for (const bad of ['', 'unknown command', '{}', '{"models":[]}']) assert.equal(await lists(bad, 1), null);
  assert.equal(await readLevels({}, process.execPath), null);
});

test('what a person set for Codex is told from what nobody set', () => {
  const own = (text) => { fs.writeFileSync(at('config.toml'), text); return codexLevel({ CODEX_HOME: root }); };
  assert.equal(codexLevel({ CODEX_HOME: at('none') }), null);
  assert.equal(own('model = "x"\n'), null);
  assert.equal(own('model = "x"\nmodel_reasoning_effort = "xhigh" # mine\n[tools]\n'), 'xhigh');
  assert.equal(own('[profiles.fast]\nmodel_reasoning_effort = "low"\n'), undefined);
  assert.equal(own('profile = "fast"\nmodel_reasoning_effort = "high"\n[profiles.fast]\nmodel = "y"\n'), undefined);
  assert.equal(own('profile = "fast"\n[profiles.fast]\nmodel = "y"\n'), undefined);
  assert.equal(own('model_reasoning_effort = low\n'), undefined);
});

test('a model that the agent took from its own service is asked about once in a project, and one that the person picks is not', async () => {
  const theirs = { agents: [{ ...one, ownService: { models: /^large$/, about: 'It chose this itself.' } }, two] };
  const asked = async () => (await view()).entries.filter(({ type }) => type === 'asked').length;
  const answering = async (picks) => { await until(async () => (await view()).waiting.length); bench.answer((await view()).waiting[0], { yes: { picks } }); };
  usual();
  await start({ ...LISTED, ...theirs });
  const no = bench.send('Hello');
  await answering([1]);
  await no;
  assert.deepEqual([await asked(), heard().length], [1, 0]);
  const yes = bench.send('Hello');
  await answering([0]);
  await yes;
  await again({ ...LISTED, ...theirs });
  await bench.newChat();
  await bench.send('Hello again');
  assert.deepEqual([await asked(), heard().length], [2, 2]);
  // Another project knows nothing of it, and there the person picks.
  await bench.create('Second');
  await bench.pickModel('small');
  await bench.send('Hello');
  await bench.pickModel('large');
  await bench.send('Hello');
  assert.deepEqual([await asked(), heard().length], [0, 4]);
});
