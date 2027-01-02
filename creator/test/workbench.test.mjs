// What the window can do, without the window: a stand-in agent and a check that only renews a file.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import files from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cutShort, lastOn } from '../app/ui/ends.mjs';
import { AgentSession, modelsIn, firstModel } from '../src/session.mjs';
import { marked } from '../src/layers.mjs';
import { Stage } from '../src/stage.mjs';
import { styleFrom, styleNote } from '../src/style.mjs';
import { foundIn, Workbench } from '../src/workbench.mjs';
import { until as waitUntil } from './until.mjs';

/** One that stands still is told by its name, not only by the end of the whole run. */
const test = (name, ...more) => nodeTest(name, { timeout: 60_000, ...(more.length > 1 && more[0]) }, more.at(-1));
const PAGE = '<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"Maya"}]};</script></head><body><b id="f0">Maya</b><i id="f1">Anchor</i></body></html>';
/** What the page of a graphic is called, or its folder. */
const titleOf = (name) => { try { return /<title>([^<]*)/.exec(read(name, 'index.html'))[1]; } catch { return name; } };
const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' };
let root; let project; let bench; let checked;
/** Creators that a test leaves running on purpose. */
const others = [];
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-bench-')));
  checked = [];
});
afterEach(async () => {
  for (const one of [bench, ...others.splice(0)]) await one?.end();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});
// A program that still runs would hold this one open without a word.
after(() => { setTimeout(() => { console.error(`Still open: ${process.getActiveResourcesInfo().join(' ')}`); process.exit(1); }, 20_000).unref(); });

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
  stage: () => ({ graphics: [], async follow(names) { this.graphics = names.map((name) => ({ name, entry: 'index.html', title: titleOf(name) })); }, shownAlready: (name, work) => work(), async close() {} }),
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
/** How far each Creator got is told with a wait that ends without what it waited for. */
const until = (what) => waitUntil(what, () => Promise.all([...new Set([bench, ...others])].map(async (one) => {
  const { state, waiting, notice, entries } = await one.view();
  return { state, waiting, notice, last: entries?.slice(-3) };
})));
/** Says yes to whatever is asked until the message is through. */
async function answerAll(sent) {
  let through = false;
  void sent.finally(() => { through = true; }).catch(() => {});
  while (!through) {
    for (const id of (await bench.view()).waiting) bench.answer(id, 'allow');
    await wait(20);
  }
  await sent;
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('links that lead out of the folder are asked about once, also after a restart, and again when one leads elsewhere', async () => {
  const id = await open({ agents: [{ ...agent, followsLinks: true }] });
  const link = path.join(project, 'strap', 'notes.txt');
  for (const name of ['one.txt', 'two.txt']) fs.writeFileSync(path.join(root, name), 'mine');
  const leadTo = (name) => { fs.rmSync(link, { force: true }); fs.symlinkSync(path.join(root, name), link, 'file'); };
  const send = async (pick) => {
    const sent = bench.send('Hello');
    if (pick !== undefined) {
      await until(async () => (await bench.view()).waiting.length);
      const { waiting, entries } = await bench.view();
      assert.match(JSON.stringify(entries.at(-1)), /This folder has links to places outside it\. Stand-in may read.*notes\.txt → /);
      bench.answer(waiting[0], { yes: { picks: [pick] } });
    }
    await sent;
    const { end, type } = (await bench.view()).entries.at(-1);
    return end ?? type;
  };
  const started = () => fs.existsSync(path.join(root, 'memory.json'));
  leadTo('one.txt');
  assert.deepEqual([await send(1), started()], ['trouble', false]);
  assert.equal(await send(0), 'end_turn');
  assert.equal(await send(), 'end_turn');
  await bench.end();
  bench = make({ agents: [{ ...agent, followsLinks: true }] });
  await bench.findAgents();
  await bench.open(id);
  assert.equal(await send(), 'end_turn');
  leadTo('two.txt');
  assert.equal(await send(0), 'end_turn');
});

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

test('a text that is changed on the picture is changed in its cue too, as one step', async () => {
  await open();
  const { title } = bench.graphics.find(({ name }) => name === 'strap');
  const { f0 } = await bench.valuesOf('strap');
  const cues = (value) => JSON.stringify({ cues: [{ graphic: title, label: 'One', values: { f0: value } }] });
  fs.writeFileSync(path.join(project, 'rundown.json'), cues(f0));
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  const said = () => JSON.parse(read('.', 'rundown.json')).cues[0].values.f0;
  assert.equal(said(), 'Anna');
  await bench.undo();
  assert.equal(said(), f0);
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

test('presses that come close together run in their order, and a redo that is asked only for fewer changes says when there is none', async () => {
  await open();
  const write = (text) => bench.setText({ graphic: 'strap', selector: '#f0', text });
  await write('Anna');
  await write('Ben');
  const { steps: { length } } = await bench.view();
  assert.equal((await bench.redo(length)).none, true, 'nothing was undone');
  const [, first, , second] = await Promise.all([bench.undo(), bench.redo(length), bench.undo(), bench.redo(length - 1)]);
  assert.deepEqual([first.none, second.none], [false, true], 'one that was undone before the message stays undone');
  assert.ok(read('strap', 'index.html').includes('Anna'));
  // A change that is made after two presses of Undo is not taken back by them.
  await bench.redo();
  await Promise.all([bench.undo(), bench.undo(), write('Cleo')]);
  assert.ok(read('strap', 'index.html').includes('Cleo'));
  assert.equal((await bench.view()).redo, null);
});

test('a change does not wait for the check of the changes before it, also when those came close together', async () => {
  let running = 0;
  await open({ checkAfter: 100, validate: (folder, signal) => new Promise((resolve) => {
    checked.push(path.basename(folder));
    running += 1;
    const end = (ok) => { running -= 1; resolve({ ok, output: '' }); };
    const long = setTimeout(end, 3000, true);
    signal.addEventListener('abort', () => { clearTimeout(long); end(false); });
  }) });
  await Promise.all(['A', 'An', 'Ann'].map((text) => bench.setText({ graphic: 'strap', selector: '#f0', text })));
  await until(async () => running === 1);
  const from = Date.now();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  assert.ok(Date.now() - from < 1500, `it took ${Date.now() - from} ms`);
});

test('undo and redo keep what still waits for its check, also after a restart', async () => {
  await open({ validate: async () => ({ ok: false, away: 'studio', output: '' }), againAfter: 5000 });
  const { id } = bench.project;
  const kept = async () => (await bench.projects.list()).find((one) => one.id === id).unchecked.toSorted();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.setText({ graphic: 'reporter', selector: '#f0', text: 'Bo' });
  assert.deepEqual(await kept(), ['reporter', 'strap']);
  // The other graphic was not touched, so its check is still missing.
  await bench.undo();
  assert.deepEqual(await kept(), ['strap']);
  await bench.undo();
  assert.deepEqual(await kept(), []);
  await bench.redo();
  await bench.redo();
  assert.deepEqual(await kept(), ['reporter', 'strap']);
  await bench.close();
  bench = make();
  await bench.open(id);
  await bench.settled();
  assert.deepEqual([checked.toSorted(), (await bench.view()).checks], [['reporter', 'strap'], { strap: 'passed', reporter: 'passed' }]);
});

test('a check of another graphic does not take away what was undone', async () => {
  await open({ checkAfter: 200 });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.setText({ graphic: 'reporter', selector: '#f0', text: 'Bo' });
  await bench.undo();
  await wait(300);
  assert.deepEqual([checked, (await bench.view()).redo], [[], 'Text: Bo']);
  await bench.redo();
  await bench.settled();
  assert.deepEqual(checked.toSorted(), ['reporter', 'strap']);
});

test('without the internet nothing is said against a graphic, and it is checked as soon as that is possible', async () => {
  let away = true;
  const { validate } = make();
  await open({ againAfter: 40, validate: async (folder) => (away ? { ok: false, away: 'studio', output: 'No NoaCG bridge at https://noacg.studio/bridge' } : validate(folder)) });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await until(async () => Boolean((await bench.view()).notice));
  assert.match((await bench.view()).notice, /cannot be reached, so this graphic is not checked yet/);
  assert.deepEqual((await bench.projects.list())[0].unchecked, ['strap']);
  away = false;
  for (let left = 60; left && !checked.length; left -= 1) await wait(50);
  await bench.settled();
  assert.deepEqual([checked, (await bench.view()).notice, (await bench.projects.list())[0].unchecked], [['strap'], null, []]);
});

test('the window says in one line what a check found', () => {
  const said = (output) => foundIn('Strap', output);
  assert.equal(said('Its page reports: “a is not defined”\nIts page reports: “b is not defined”'), 'The check found something in “Strap”. Its page reports: “a is not defined”. Ask the agent to look at it.');
  assert.equal(said('It cannot be shown.'), 'The check found something in “Strap”. It cannot be shown. Ask the agent to look at it.');
  assert.equal(said('FAIL - 1 error(s), 0 warning(s)\n- NOTE one: Not this.\n- ERROR two-words: The text leaves the frame.'), 'The check found something in “Strap”. The text leaves the frame. Ask the agent to look at it.');
  assert.equal(said('The browser went away'), 'The check found something in “Strap”. Ask the agent to look at it.');
  assert.ok(said(`Its page reports: “${'x'.repeat(5000)}”`).length < 300);
});

test('what a check elsewhere found is kept for the files that it looked at', async () => {
  await open({ checkAfter: 60_000 });
  const how = async () => (await bench.view()).checks;
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  const looked = await bench.marks();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Bo' });
  await bench.keepChecks([{ graphic: 'strap', ok: false }, { graphic: 'reporter', ok: true }, { graphic: 'gone', ok: false }], looked);
  assert.deepEqual(await how(), { strap: 'owed', reporter: 'passed' });
  await bench.keepChecks([{ graphic: 'strap', ok: false }], await bench.marks());
  assert.deepEqual(await how(), { strap: 'fault', reporter: 'passed' });
  assert.deepEqual((await bench.projects.list())[0].unchecked, []);
});

test('a result of a check belongs to the files, not to the message', async () => {
  let fault = false;
  await open({ validate: async () => ({ ok: !fault, output: fault ? 'The text is too small' : '' }), checkAfter: 60 });
  const how = async () => (await bench.view()).checks.strap;
  assert.equal(await how(), undefined);
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  assert.equal(await how(), 'owed');
  await bench.settled();
  assert.equal(await how(), 'passed');
  fault = true;
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Bo' });
  await bench.settled();
  assert.equal(await how(), 'fault');
  // Undo brings back files that passed, and one more that were never looked at. A restart changes nothing.
  await bench.undo();
  assert.equal(await how(), 'passed');
  const { id } = bench.project;
  await bench.close();
  await bench.open(id);
  assert.equal(await how(), 'passed');
  await bench.undo();
  assert.equal(await how(), undefined);
});

test('that the kept copy of the page did a check stays with its result', async () => {
  const made = '2026-12-27T10:00:00.000Z';
  let kept = made;
  await open({ validate: async () => ({ ok: true, output: '', ...(kept && { kept }) }) });
  const how = async () => { const { checks, kept: copies } = await bench.view(); return [checks.strap, copies.strap]; };
  const text = async (words) => { await bench.setText({ graphic: 'strap', selector: '#f0', text: words }); await bench.settled(); };
  await text('Anna');
  assert.deepEqual(await how(), ['passed', made]);
  kept = null;
  await text('Bo');
  assert.deepEqual(await how(), ['passed', undefined], 'the site did this one');
  await bench.undo();
  assert.deepEqual(await how(), ['passed', made]);
  const { id } = bench.project;
  await bench.close();
  await bench.open(id);
  assert.deepEqual(await how(), ['passed', made], 'after a restart too');
  await bench.redo();
  assert.deepEqual(await how(), ['passed', undefined]);
  // The site checked the very same files later.
  await bench.undo();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Cy' });
  assert.deepEqual((await how())[1], undefined, 'nothing is said while a check is owed');
  await bench.settled();
});

test('a check that took too long is no fault, and runs again only after the next change', async () => {
  let runs = 0;
  let away = 'slow';
  await open({ againAfter: 20, validate: async () => { runs += 1; return away ? { ok: false, away, output: '' } : { ok: true, output: '' }; } });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.settled();
  await wait(200);
  const { checks, notice } = await bench.view();
  assert.deepEqual([checks.strap, runs], ['slow', 1]);
  assert.match(notice, /took too long/);
  away = null;
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Bo' });
  await bench.settled();
  assert.deepEqual([(await bench.view()).checks.strap, runs], ['passed', 2]);
});

test('a folder from elsewhere starts with an agent that asks, and its choice is its own', async () => {
  await open();
  for (const name of ['strap', 'reporter']) { fs.mkdirSync(path.join(project, name, 'js')); fs.writeFileSync(path.join(project, name, 'js', 'template.js'), ''); }
  const other = path.join(root, 'From a friend');
  fs.cpSync(project, other, { recursive: true });
  assert.equal((await bench.view()).auto, true);
  await bench.adopt(other);
  const { id } = bench.project;
  assert.equal((await bench.view()).auto, false);
  await bench.setAuto(true);
  assert.equal((await bench.view()).auto, true);
  await bench.setAuto(false);
  await bench.create('New beside it');
  assert.equal((await bench.view()).auto, true, 'the choice for all is as it was');
  await bench.setAuto(false);
  await bench.open(id);
  await bench.setAuto(true);
  await bench.create('Another');
  assert.equal((await bench.view()).auto, false);
  await bench.open(id);
  assert.equal((await bench.view()).auto, true);
});

test('Auto reaches an agent that works in another project with its next message, and Ask at once', async () => {
  const heard = [];
  await open({ connect: async (start) => {
    const session = await AgentSession.start({ ...start, mcpServers: [], stopLimit: 500, start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
    const was = session.useAuto.bind(session);
    session.useAuto = (auto) => { heard.push(auto); return was(auto); };
    return session;
  } });
  const { id } = bench.project;
  await bench.setAuto(false);
  const sent = bench.send('Explain in about');
  await until(async () => (await bench.view()).entries.some(({ type }) => type === 'agent'));
  await bench.create('Another');
  await bench.setAuto(true);
  assert.deepEqual(heard, []);
  await bench.open(id);
  assert.equal((await bench.view()).auto, false, 'it works as it was begun');
  await bench.setAuto(true);
  await bench.create('A third');
  await bench.setAuto(false);
  assert.deepEqual(heard, [true, false]);
  await bench.open(id);
  await bench.stop();
  await sent;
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
  await until(async () => (await bench.view()).waiting.length);
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.undo();
  const { notice, undo, state, waiting } = await bench.view();
  assert.deepEqual([notice, undo, state], ['Wait until the agent is done.', null, 'waiting']);
  assert.equal(bench.cutsOff, true);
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

test('a message says in plain words that the folder of the project is gone', async () => {
  await open();
  fs.renameSync(project, `${project} moved`);
  await assert.rejects(bench.send('Hello'), /^Error: The folder of "Evening news" is not there any more/);
  fs.renameSync(`${project} moved`, project);
  await bench.send('Hello');
});

test('the style goes to the agent with every message, for new design work only, and "Normal" says nothing', async () => {
  const id = await open();
  const heard = () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).join('\n');
  await bench.send('Hello');
  assert.doesNotMatch(heard(), /only for new design work/);
  await bench.setStyle({ strength: 'Extra', else: 'x' });
  await bench.send('Hello again');
  assert.match(heard(), /only for new design work[^]*For a small change[^]*do just that[^]*EXTRA SPICY/);
  assert.doesNotMatch(heard(), /OVER THE TOP/);
  await bench.setStyle({ strength: 'Over the top' });
  await bench.send('And now');
  assert.match(heard(), /TOTALLY OVER THE TOP/);
  await bench.close();
  await bench.open(id);
  assert.deepEqual((await bench.view()).style, { strength: 'Over the top' });
  await bench.setStyle({ strength: 'Normal' });
  await bench.send('And back');
  assert.match(JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).at(-2), /no style is chosen now/);
  // A choice that is not known is Normal, and so is one from before this menu.
  await bench.setStyle({ strength: 'nonsense' });
  assert.deepEqual((await bench.view()).style, { strength: 'Normal' });
  assert.deepEqual(styleFrom({ look: 'Super Hot', motion: 'Alive' }), { strength: 'Normal' });
  assert.equal(styleNote({ look: 'Super Hot' }), null);
  assert.match(styleNote({ strength: 'Extra' }), /not finished yet[^]*better or livelier movement[^]*A transition keeps[^]*EXTRA SPICY/);
  // The words that were tried. Whoever changes them tries them again with an agent.
  assert.deepEqual(['Extra', 'Over the top'].map((strength) => createHash('sha256').update(styleNote({ strength }).split('\n\n').slice(1).join('\n\n')).digest('hex').slice(0, 12)), ['37b3f358606b', '56625157d00b']);
});

test('a project that is being left does not say that its graphics are gone', async () => {
  const views = [];
  const stage = () => ({
    graphics: [],
    async follow(names) { this.graphics = names.map((name) => ({ name, entry: 'index.html', title: name })); },
    // The window can ask at any time, so also right before and after they are gone.
    async close() { views.push(bench.view()); this.graphics = []; views.push(bench.view()); await views.at(-1); },
  });
  await open({ stage });
  views.length = 0;
  await bench.close();
  assert.deepEqual((await Promise.all(views)).map(({ project: { name }, opening }) => [name, opening]), [['Evening news', true], ['Evening news', true]]);
  assert.equal((await bench.view()).project, null);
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

test('a message written while the agent works goes out afterwards, unless it is taken back or the agent was stopped', async () => {
  await open();
  const first = bench.send('Explain in about');
  await until(async () => (await bench.view()).state === 'working');
  await bench.send('One');
  await bench.send('Two');
  const { later } = await bench.view();
  assert.deepEqual(later.map(({ text }) => text), ['One', 'Two']);
  assert.equal(await bench.takeBack(later[0].id), 'One');
  await bench.stop();
  await first;
  assert.deepEqual((await bench.view()).later.map(({ text }) => text), ['Two'], 'a stop is not a reason to send more');
  const third = bench.send('Three');
  await bench.send('Four');
  await third;
  const said = (await bench.view()).entries.filter(({ type }) => type === 'person').map(({ text }) => text);
  assert.deepEqual(said, ['Explain in about', 'Three', 'Four'], 'and neither is a later message that went well');
  assert.deepEqual((await bench.view()).later.map(({ text, held }) => [text, held]), [['Two', true]]);
});

test('two messages sent one after the other stay in their order, however long the first takes to get ready', async () => {
  await open();
  const take = bench.own.take.bind(bench.own);
  let times = 0;
  bench.own.take = async (project) => { const slow = times++ === 0; const material = await take(project); if (slow) await wait(50); return material; };
  await Promise.all([bench.send('First'), bench.send('Second')]);
  await until(async () => (await bench.view()).state === 'idle' && !(await bench.view()).later.length);
  assert.deepEqual((await bench.view()).entries.filter(({ type }) => type === 'person').map(({ text }) => text), ['First', 'Second']);
});

test('a message written after a stop goes out by itself, and what waited goes only when the person sends it', async () => {
  await open();
  const first = bench.send('Explain in about');
  await until(async () => (await bench.view()).state === 'working');
  for (const text of ['Before', 'And', 'Last']) await bench.send(text);
  assert.deepEqual((await bench.view()).later.map(({ held }) => held), [false, false, false]);
  const stopped = bench.stop();
  await bench.send('Instead');
  await stopped;
  await first;
  const said = async () => (await bench.view()).entries.filter(({ type }) => type === 'person').map(({ text }) => text);
  assert.deepEqual(await said(), ['Explain in about', 'Instead']);
  const { later, runs } = await bench.view();
  assert.deepEqual([later.map(({ text, held }) => [text, held]), runs[0].later], [[['Before', true], ['And', true], ['Last', true]], 0]);
  // One that is sent while the agent works goes when its turn comes. The others stay.
  const again = bench.send('Explain in about');
  await until(async () => (await bench.view()).state === 'working');
  await bench.sendWaiting(later[1].id);
  assert.deepEqual((await bench.view()).later.map(({ held }) => held), [true, false, true]);
  const stops = bench.stop();
  assert.deepEqual((await bench.view()).later.map(({ held }) => held), [true, true, true], 'a second stop holds it again');
  await Promise.all([stops, again]);
  await bench.sendWaiting(later[1].id);
  assert.deepEqual([(await said()).at(-1), (await bench.view()).later.map(({ text }) => text)], ['And', ['Before', 'Last']]);
});

test('what waits stays after a fault and after a new start, and a stop does not wait for the disk', async () => {
  const id = await open();
  const said = async () => (await bench.view()).entries.filter(({ type }) => type === 'person').map(({ text }) => text);
  const waits = async () => (await bench.view()).later.map(({ text, held }) => [text, held]);
  const first = bench.send('Explain in about');
  await until(async () => (await bench.view()).state === 'working');
  await bench.send('Red');
  const back = fullDisk();
  try { await bench.stop(); } finally { back(); }
  await first;
  assert.deepEqual(await waits(), [['Red', true]]);
  await bench.end();
  bench = make();
  let session;
  const { connect } = bench;
  bench.connect = async (request) => { session = await connect(request); return session; };
  await bench.findAgents();
  await bench.open(id);
  await bench.send('Hello');
  assert.deepEqual([await said(), await waits()], [['Explain in about', 'Hello'], [['Red', true]]]);
  // The program of the agent ends in the middle.
  const lost = bench.send('Explain in about 1500 words');
  await until(async () => (await bench.view()).entries.at(-1).type === 'agent');
  await bench.send('Green');
  await session.kill();
  await lost;
  await bench.send('Hello');
  assert.deepEqual([await said(), await waits()], [['Explain in about', 'Hello', 'Explain in about 1500 words', 'Hello'], [['Red', true], ['Green', true]]]);
  // A project that nobody looks at goes on with its own.
  const works = bench.send('Hello');
  await bench.send('Blue');
  await bench.close();
  await works;
  await bench.open(id);
  assert.deepEqual([(await said()).slice(-2), (await waits()).length], [['Hello', 'Blue'], 2]);
});

test('a message is not lost when Creator is closed just then, and a waiting one is sent by hand', async () => {
  const id = await open({ checkAfter: 1 });
  const edit = bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  const left = bench.end();
  await bench.send('Do not lose me').catch(() => {});
  await Promise.all([edit, left]);
  // The check after the edit has no project now. It comes when the project is opened again.
  await wait(50);
  await bench.open(id);
  const { later } = await bench.view();
  assert.deepEqual(later.map(({ text }) => text), ['Do not lose me']);
  await bench.sendWaiting(later[0].id);
  const view = await bench.view();
  assert.deepEqual([view.later, view.entries.findLast(({ type }) => type === 'person').text], [[], 'Do not lose me']);
});

test('an agent works on while the person looks at the list or at another project, and the list tells how it went', async () => {
  const id = await open();
  const outside = path.join(root, 'outside.txt');
  const sent = bench.send(`Write hello into the file ${outside}. It is outside`);
  await bench.close();
  const work = async () => (await bench.view()).projects.find((one) => one.id === id).work;
  await until(async () => await work() === 'waiting');
  await bench.create('Second');
  await bench.send('Hello');
  const second = await bench.view();
  assert.deepEqual([second.project.name, second.entries.at(-1).end, second.runs.map(({ name, work, here }) => [name, work, here])], ['Second', 'end_turn', [['Evening news', 'waiting', false], ['Second', null, true]]]);
  await bench.open(id);
  const { waiting, state } = await bench.view();
  assert.equal(state, 'waiting');
  bench.answer(waiting[0], 'allow');
  await bench.close();
  await sent;
  await until(async () => await work() === 'done');
  assert.ok(fs.existsSync(outside));
  // Seen now, so it is no news any more.
  await bench.open(id);
  assert.equal((await bench.view()).entries.at(-1).end, 'end_turn');
  await bench.close();
  assert.equal(await work(), null);
});

test('an agent that ended with a question waits for the person, but closing cuts nothing off', async () => {
  const id = await open();
  const sent = bench.send('Plan a map');
  await bench.close();
  await sent;
  await until(async () => (await bench.view()).projects.find((one) => one.id === id).work === 'waiting');
  await until(() => !bench.cutsOff);
});

test('a message sent just before the project is left goes out, and what waits behind it too', async () => {
  const id = await open();
  const sent = [bench.send('One'), bench.send('Two')];
  await bench.close();
  await Promise.all(sent);
  await bench.open(id);
  const { entries, later } = await bench.view();
  assert.deepEqual([entries.filter(({ type }) => type === 'person').map(({ text }) => text), later], [['One', 'Two'], []]);
});

test('a project that is taken off the list lets its agent go', async () => {
  const id = await open();
  const sent = bench.send('Explain in about');
  await until(async () => (await bench.view()).state === 'working');
  await bench.close();
  await bench.removeProject(id);
  await sent;
  const { projects, runs } = await bench.view();
  assert.deepEqual([projects, runs], [[], []]);
});

test('a message that is on its way when its project is closed for good starts no agent, and is kept', async () => {
  const id = await open();
  for (const way of ['removeProject', 'end']) {
    let started = 0;
    const { connect } = bench;
    bench.connect = (options) => { started += 1; return connect(options); };
    const { brand, take } = bench.own;
    let taken = false;
    bench.own.take = async (project) => { const material = await take.call(bench.own, project); taken = true; return material; };
    const reached = Promise.withResolvers();
    const go = Promise.withResolvers();
    bench.own.brand = async (project) => {
      // Asked for before too, while the message is still put together.
      if (taken) { reached.resolve(); await go.promise; }
      return brand.call(bench.own, project);
    };
    const sent = bench.send(`Explain in about ${way}`);
    await reached.promise;
    if (way === 'removeProject') await bench.close();
    const ended = way === 'end' ? bench.end() : bench.removeProject(id);
    await wait(20);
    go.resolve();
    await Promise.all([ended, sent]);
    assert.equal(started, 0, way);
    Object.assign(bench, { connect });
    Object.assign(bench.own, { brand, take });
    await bench.open(id);
    assert.equal((await bench.view()).later[0].text, `Explain in about ${way}`);
  }
});

test('the end tells when a message on its way could not be kept', async () => {
  await open();
  const reached = Promise.withResolvers();
  const go = Promise.withResolvers();
  const { brand, take } = bench.own;
  let taken = false;
  bench.own.take = async (project) => { const material = await take.call(bench.own, project); taken = true; return material; };
  bench.own.brand = async (project) => { if (taken) { reached.resolve(); await go.promise; } return brand.call(bench.own, project); };
  const sent = bench.send('Hello').catch(() => {});
  await reached.promise;
  const ended = bench.end();
  await wait(20);
  const update = bench.projects.update.bind(bench.projects);
  bench.projects.update = async (id, change) => { if (change.later) throw new Error('ENOSPC'); return update(id, change); };
  go.resolve();
  assert.equal(await ended, false);
  await sent;
  // Asked again, it is not saved only because its project was let go.
  assert.equal(await bench.end(), false);
  bench.projects.update = update;
  assert.equal(await bench.end(), true);
  assert.deepEqual((await bench.projects.list())[0].later.map(({ text }) => text), ['Hello']);
});

test('a model is chosen for a project, and the agent keeps its own elsewhere', async () => {
  const id = await open();
  assert.equal((await bench.view()).models, null);
  await bench.askModels();
  assert.equal((await bench.view()).model, 'large');
  await bench.pickModel('small');
  await bench.send('Which model');
  const said = async () => (await bench.view()).entries.findLast(({ type }) => type === 'agent').text;
  assert.equal(await said(), 'small');
  await bench.create('Second');
  await bench.send('Which model');
  assert.equal(await said(), 'large');
  await bench.close();
  bench = make();
  await bench.findAgents();
  await bench.open(id);
  assert.equal((await bench.view()).model, 'small');
});

test('an agent that only starts, to tell its models, leaves the project as it stood', async () => {
  const gate = { start: Promise.withResolvers() };
  const { connect } = make();
  const other = { ...agent, id: 'other', name: 'Other' };
  await open({ agents: [agent, other], connect: async (start) => { await gate.start.promise; return connect(start); } });
  const look = async () => { const { state, by, checks, undo, runs } = await bench.view(); return { state, by, checks, undo, runs: runs.map((one) => [one.state, one.work]) }; };
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.settled();
  const before = await look();
  const asked = bench.askModels();
  assert.deepEqual(await look(), before);
  assert.deepEqual([before.state, bench.working], ['idle', false]);
  // The person goes on as before.
  await bench.undo();
  assert.equal(read('strap', 'index.html'), PAGE);
  // A message that waits for it is work, and Stop is there.
  const sent = bench.send('Which model');
  await until(async () => (await bench.view()).state === 'starting');
  assert.deepEqual([(await bench.view()).agent, bench.working], ['stand-in', true]);
  gate.start.resolve();
  await Promise.all([asked, sent]);
  await until(async () => (await bench.view()).state === 'idle');
  assert.equal((await bench.view()).entries.findLast(({ type }) => type === 'agent').text, 'large');

  // The next one is named from the first moment, also while the one before it still closes.
  gate.start = Promise.withResolvers();
  await bench.pickAgent('other');
  const names = new Set();
  bench.onChange = () => { void bench.view().then(({ state, by }) => { if (state !== 'idle') names.add(by); }); };
  const next = bench.send('Which model');
  await until(() => names.size > 0);
  gate.start.resolve();
  await next;
  assert.deepEqual([...names].filter(Boolean), ['other']);
  bench.onChange = () => {};
});

test('a message after "New conversation" belongs to the new one, also while the agent only starts', async () => {
  const gate = Promise.withResolvers();
  const { connect } = make();
  await open({ connect: async (start) => { await gate.promise; const session = await connect(start); const { close } = session; session.close = async () => { await wait(200); return close.call(session); }; return session; } });
  const asked = bench.askModels();
  const fresh = bench.newChat();
  const sent = bench.send('Which model');
  gate.resolve();
  await Promise.all([asked, fresh, sent]);
  await until(async () => { const { state, later } = await bench.view(); return state === 'idle' && !later.length; });
  assert.deepEqual((await bench.view()).entries.map(({ type }) => type), ['fresh', 'person', 'agent', 'done']);
});

test('Stop and the end of the project count for a message that waits behind "New conversation"', async () => {
  for (const way of ['stop', 'stop at once', 'end']) {
    const closing = Promise.withResolvers();
    const { connect } = make();
    let started = 0;
    await open({ connect: async (start) => { started += 1; const session = await connect(start); const { close } = session; session.close = async () => { await closing.promise; return close.call(session); }; return session; } });
    await bench.send('Hello');
    const fresh = bench.newChat();
    const sent = bench.send('Which model');
    if (way !== 'stop at once') await until(async () => (await bench.view()).state === 'working');
    const ends = way === 'end' ? bench.end() : bench.stop();
    closing.resolve();
    await Promise.all([fresh, sent, ends]);
    assert.equal(started, 1, way);
    // Stopped, or kept: for the next start, or until the person sends it, when Stop came before it was on its way.
    const { later = [] } = (await bench.projects.list())[0];
    assert.deepEqual(later.map(({ text }) => text), way === 'stop' ? [] : ['Which model']);
    await bench.end();
    fs.rmSync(path.join(root, 'data'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'documents'), { recursive: true, force: true });
  }
});

test('an agent is not started by itself after a stop, after its message failed, or at the end', async () => {
  const { connect } = make();
  const other = { ...agent, id: 'other', name: 'Other' };
  for (const way of ['failed', 'stopped', 'closed']) {
    const gate = Promise.withResolvers();
    const started = [];
    await open({ agents: [agent, other], connect: async (start) => { started.push(start.agent.id); await gate.promise; if (start.agent.id === 'other') throw new Error('It cannot start'); return connect(start); } });
    const asked = bench.askModels();
    await until(() => started.length);
    await bench.pickAgent('other');
    const sent = way === 'closed' ? null : bench.send('Hello');
    if (sent) await until(async () => (await bench.view()).later.length);
    if (way === 'stopped') await bench.stop();
    const ends = way === 'closed' ? bench.end() : null;
    gate.resolve();
    await Promise.all([asked, sent, ends]);
    await wait(100);
    assert.deepEqual(started, way === 'failed' ? ['stand-in', 'other'] : ['stand-in'], way);
    await bench.end();
    fs.rmSync(path.join(root, 'data'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'documents'), { recursive: true, force: true });
  }
});

test('an agent that is chosen while another one starts tells its models too', async () => {
  const gate = Promise.withResolvers();
  const { connect } = make();
  await open({ agents: [agent, { ...agent, id: 'other', name: 'Other' }], connect: async (start) => { await gate.promise; return connect(start); } });
  const asked = bench.askModels();
  await bench.pickAgent('other');
  await bench.askModels();
  // A new conversation waits its turn.
  const fresh = bench.newChat();
  gate.resolve();
  await Promise.all([asked, fresh]);
  await until(async () => (await bench.view()).models?.length === 2);
  assert.equal((await bench.view()).agent, 'other');
});

test('the model of a project never changes by itself, also when the agent begins to take another one', async () => {
  const usual = (now) => fs.writeFileSync(path.join(root, 'memory.json.usual'), JSON.stringify(now));
  const said = async () => { await bench.send('Which model'); const view = await bench.view(); return [view.model, view.entries.findLast(({ type }) => type === 'agent').text]; };
  const id = await open();
  // Nobody chose one: it is the agent's own, from the first message on.
  assert.deepEqual(await said(), ['large', 'large']);
  // The agent takes another one by itself now. A new conversation is told at once.
  usual({ own: 'small' });
  await bench.newChat();
  assert.deepEqual(await said(), ['large', 'large']);
  await bench.close();
  bench = make();
  await bench.findAgents();
  await bench.open(id);
  assert.equal((await bench.view()).model, 'large');
  assert.deepEqual(await said(), ['large', 'large']);
  // Its row "Default" leads to another model. The project stays with the one that it had, under its own row.
  usual({ behind: 'Small' });
  await bench.newChat();
  assert.deepEqual(await said(), ['large-3', 'large-3']);
  assert.equal((await bench.view()).notice, null);
  // It is not offered at all for a while. The person is told, and has it again as soon as it is back.
  usual({ behind: 'Small', without: true });
  await bench.newChat();
  await said();
  assert.match((await bench.view()).notice, /does not offer Large 3 now\. It goes on with Small until you choose/);
  usual({ behind: 'Small' });
  await bench.newChat();
  assert.deepEqual(await said(), ['large-3', 'large-3']);
  assert.equal((await bench.view()).notice, null);
  // Another project begins with what the agent recommends, also when its own program is set to another one.
  // Claude Code does so: "Default (recommended)" is Opus, and a new conversation can still begin with Fable.
  usual({ own: 'small' });
  await bench.newChat();
  await bench.send('Hello');
  await bench.create('Second');
  await bench.send('Hello');
  const now = async () => { const { model, models } = await bench.view(); return [model, models.find(({ value }) => value === model).usual, models.filter((one) => one.usual).length]; };
  assert.deepEqual(await now(), ['large', 'recommended', 1]);
  assert.deepEqual(await said(), ['large', 'large']);
  // An agent that recommends none: the one that it takes by itself, and that is said beside its name.
  usual({ own: 'small', alone: true });
  await bench.newChat();
  await bench.send('Hello');
  await bench.create('Third');
  await bench.send('Hello');
  assert.deepEqual(await now(), ['small', 'default', 1]);
});

test('the graphic that was on the picture is known after the next start', async () => {
  const id = await open();
  assert.equal((await bench.view()).shown, null);
  await Promise.all([bench.keepShown(id, 'topic'), bench.keepShown(id, 'guest')]);
  await bench.end();
  bench = make();
  await bench.open(id);
  assert.equal((await bench.view()).shown, 'guest');
});

test('what is written and not sent is there after the next start', async () => {
  const id = await open();
  bench.keepDraft(id, 'Half a');
  bench.keepDraft(id, 'Half a message');
  await bench.end();
  bench = make();
  await bench.open(id);
  assert.equal((await bench.view()).draft, 'Half a message');
  // It is being written when Creator is closed, and the disk is slow.
  const { projects } = bench;
  const update = projects.update.bind(projects);
  let [begun, written] = [false, false];
  projects.update = async (...args) => { begun = true; await wait(300); const done = await update(...args); written = true; return done; };
  // Sent right before that, it is no draft any more.
  bench.keepDraft(id, '');
  await until(() => begun);
  await bench.end();
  assert.ok(written);
  bench = make();
  await bench.open(id);
  assert.equal((await bench.view()).draft, '');
});

test('what was typed below a picture is kept with its project, also right before it is closed and on a full disk', async () => {
  const id = await open();
  const { opened } = bench.typedIn('strap');
  const said = (value) => ({ f0: { value, was: 'Anna' } });
  bench.keepTyped(id, 'strap', said('B'));
  bench.keepTyped(id, 'strap', said('Bo'));
  bench.keepTyped(id, 'clock', { f0: { value: '', was: '10:00' } });
  await bench.close();
  // The last words come when it was left already.
  bench.keepTyped(id, 'strap', said('Bob'));
  await bench.open(id);
  assert.deepEqual(bench.typedIn('strap').fields, said('Bob'));
  assert.deepEqual(bench.typedIn('clock').fields, { f0: { value: '', was: '10:00' } });
  assert.notEqual(bench.typedIn('strap').opened, opened);
  // The disk is full, and has room again when Creator is closed.
  const { projects } = bench;
  const update = projects.update.bind(projects);
  projects.update = async () => { throw new Error('ENOSPC'); };
  bench.keepTyped(id, 'strap', said('Carl'));
  await until(async () => (await bench.view()).notice?.includes('could not be saved'));
  projects.update = update;
  bench.keepTyped(id, 'clock', {});
  await bench.end();
  bench = make();
  await bench.open(id);
  assert.deepEqual([bench.typedIn('strap').fields, bench.typedIn('clock').fields], [said('Carl'), {}]);
  // Closed and opened again while nothing can be written: they are said to wait, and are still there.
  const third = bench.projects;
  const write = third.update.bind(third);
  third.update = async (of, change) => { if (change.typed) throw new Error('EBUSY'); return write(of, change); };
  bench.keepTyped(id, 'strap', said('Dan'));
  await bench.close();
  assert.match((await bench.view()).notice, /What you typed in the fields could not be saved/);
  await bench.open(id);
  assert.match((await bench.view()).notice, /What you typed in the fields could not be saved/);
  assert.deepEqual(bench.typedIn('strap').fields, said('Dan'));
  third.update = write;
  bench.keepTyped(id, 'clock', { f0: { value: '9:00', was: '10:00' } });
  await bench.end();
  // A record that no panel could read counts for nothing.
  const { typed } = await third.update(id, {});
  await third.update(id, { typed: { ...typed, bug: { f0: null, f1: { value: 'x' } }, other: 'no' } });
  bench = make();
  await bench.open(id);
  assert.deepEqual(['strap', 'clock', 'bug', 'other'].map((name) => bench.typedIn(name).fields), [said('Dan'), { f0: { value: '9:00', was: '10:00' } }, {}, {}]);
});

test('an unsent message whose write failed is not lost, in the project or after closing', async () => {
  const id = await open();
  const back = fullDisk();
  try {
    bench.keepDraft(id, 'Make a lower');
    await until(async () => (await bench.view()).notice === 'What you typed in the chat could not be saved. Is the disk full?');
    assert.equal(await bench.end(), false);
    assert.equal(await bench.end(), false);
  } finally { back(); }
  assert.equal(await bench.end(), true);
  bench = make();
  await bench.open(id);
  assert.equal((await bench.view()).draft, 'Make a lower');
  // Left and opened again before anything could be written.
  const { projects } = bench;
  const update = projects.update.bind(projects);
  projects.update = async (of, change) => { if ('draft' in change) throw new Error('EBUSY'); return update(of, change); };
  bench.keepDraft(id, 'Make a lower third');
  await bench.close();
  await bench.open(id);
  assert.equal((await bench.view()).draft, 'Make a lower third');
  bench.keepDraft(id, '');
  projects.update = update;
  assert.equal(await bench.end(), true);
  assert.equal((await projects.list())[0].draft, '');
});

test('what was said is not lost when its file could not be written at the end', async () => {
  const id = await open();
  await bench.send('Hello');
  const count = (await bench.view()).entries.length;
  const { open: real } = files;
  const file = path.join(root, 'data', 'projects', id, 'conversation.json');
  files.open = async (at, ...more) => { if (String(at).startsWith(file)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(at, ...more); };
  try {
    await bench.send('And now this');
    await bench.close();
    // It is still there when the project is opened again, and still not saved.
    await bench.open(id);
    assert.ok((await bench.view()).entries.length > count);
    assert.equal(await bench.end(), false);
    assert.equal(await bench.end(), false);
  } finally { files.open = real; }
  assert.equal(await bench.end(), true);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).some(({ text }) => text === 'And now this'));
});

test('a choice that could not be saved is tried again at the end', async () => {
  await open();
  const back = fullDisk();
  try {
    await assert.rejects(bench.setNews('sounds', false));
    assert.equal(await bench.end(), false);
  } finally { back(); }
  assert.equal(await bench.end(), true);
  bench = make();
  assert.equal((await bench.choicesRead()).sounds, false);
});

test('a message that waited for the disk does not return when it was taken back since', async () => {
  const id = await open();
  const reached = Promise.withResolvers();
  const go = Promise.withResolvers();
  const { brand, take } = bench.own;
  let taken = false;
  bench.own.take = async (project) => { const material = await take.call(bench.own, project); taken = true; return material; };
  bench.own.brand = async (project) => { if (taken) { reached.resolve(); await go.promise; } return brand.call(bench.own, project); };
  const { projects } = bench;
  const update = projects.update.bind(projects);
  const sent = bench.send('Hello');
  await reached.promise;
  const ended = bench.end();
  await wait(20);
  projects.update = async (of, change) => { if (change.later) throw new Error('ENOSPC'); return update(of, change); };
  go.resolve();
  await sent;
  assert.equal(await ended, false);
  Object.assign(bench.own, { brand, take });
  await bench.open(id);
  const [{ id: message, text }] = (await bench.view()).later;
  assert.equal(text, 'Hello');
  projects.update = update;
  assert.equal(await bench.takeBack(message), 'Hello');
  assert.equal(await bench.end(), true);
  assert.deepEqual((await projects.list())[0].later, []);
});

test('a message that was sent just before the end is kept, also while what is beside it is read', async () => {
  await open();
  const { take } = bench.own;
  const { promise: ready, resolve: read } = Promise.withResolvers();
  bench.own.take = async (...of) => { await ready; return take.apply(bench.own, of); };
  const { projects } = bench;
  const sent = [bench.send('Hello'), bench.send('And this')];
  let ended = false;
  const end = bench.end().then((kept) => { ended = true; return kept; });
  await wait(100);
  assert.equal(ended, false);
  read();
  assert.equal(await end, true);
  await Promise.all(sent);
  assert.deepEqual((await projects.list())[0].later.map(({ text }) => text), ['Hello', 'And this']);
});

for (const slow of [false, true]) test(`a message that could not be taken back stays, also when its list waited for the disk${slow ? ' and was written slowly' : ''}`, async () => {
  const id = await open();
  const { projects } = bench;
  await bench.stop();
  const { take } = bench.own;
  let read;
  bench.own.take = async (...of) => { await new Promise((resolve) => { read = resolve; }); return take.apply(bench.own, of); };
  const update = projects.update.bind(projects);
  const sent = bench.send('Hello');
  await until(() => read);
  projects.update = async (of, change) => { if (change.later) throw new Error('ENOSPC'); return update(of, change); };
  const end = bench.end();
  await wait(20);
  read();
  assert.equal(await end, false);
  await sent;
  bench.own.take = take;
  await bench.open(id);
  const [{ id: message }] = (await bench.view()).later;
  // Its write fails late, and another one goes well meanwhile.
  let refuse;
  const other = Promise.withResolvers();
  const written = Promise.withResolvers();
  if (!slow) other.resolve();
  projects.update = async (of, change) => { if (!change.later) return update(of, change); if (refuse) { await other.promise; await update(of, change); return written.resolve(); } return new Promise((resolve, reject) => { refuse = () => reject(new Error('EBUSY')); }); };
  const back = bench.takeBack(message);
  await until(() => refuse);
  bench.keepDraft(id, { text: 'More' });
  await until(async () => (await projects.list())[0].draft?.text === 'More');
  if (!slow) await written.promise;
  refuse();
  await assert.rejects(back, /EBUSY/);
  other.resolve();
  assert.equal(await bench.end(), true);
  assert.deepEqual((await projects.list())[0].later.map(({ text }) => text), ['Hello']);
});

test('a text that replaces a typed one gives it back with undo, also when the files had that text already', async () => {
  const id = await open();
  const typed = { f0: { value: 'Bo', was: 'Anna' }, f1: { value: 'Host', was: 'Guest' } };
  const edit = (text, over) => bench.setText({ graphic: 'strap', selector: '#f0', text, field: 'f0', over });
  const now = () => bench.typedIn('strap');
  const texts = async () => [now().fields.f0?.value, (await bench.valuesOf('strap')).f0];
  await edit('Anna');
  bench.keepTyped(id, 'strap', typed);
  // The small picture shows it, without what the files say anew since then.
  assert.deepEqual(await bench.valuesSeen('strap'), { ...await bench.valuesOf('strap'), f0: 'Bo' });
  bench.keepTyped(id, 'strap', { f0: { value: 'Bo', was: 'Older' } });
  assert.equal(await bench.valuesSeen('strap'), null);
  bench.keepTyped(id, 'strap', typed);
  // The panel said nothing, as while it loads again. What is typed is known all the same.
  await edit('Bob');
  assert.deepEqual([await texts(), now().put, now().fields.f1], [[undefined, 'Bob'], { f0: 1 }, typed.f1]);
  // One more before the panel is there. It is no typed word that this one replaces.
  await edit('Bobby');
  await bench.undo();
  assert.deepEqual(await texts(), [undefined, 'Bob']);
  await bench.undo();
  assert.deepEqual([await texts(), now().fields, now().put], [['Bo', 'Anna'], typed, { f0: 2 }]);
  // A panel from before that knows only its own words. The one that was put back stays, and what is typed elsewhere counts.
  const { opened } = now();
  const later = { f0: { value: 'Bob', was: 'Anna' }, f1: { value: 'Hosts', was: 'Guest' } };
  assert.deepEqual(bench.typedBy('strap', { opened, put: { f0: 1 } }, later), { f0: typed.f0, f1: later.f1 });
  assert.deepEqual(bench.typedBy('strap', { opened, put: { f0: 2 } }, later), later);
  assert.deepEqual(bench.typedBy('strap', { opened: 'before' }, later), later);
  await bench.redo();
  assert.deepEqual([await texts(), now().fields], [[undefined, 'Bob'], { f1: typed.f1 }]);
  await bench.undo();
  // Nothing in the files changes, and it is a step all the same.
  const steps = (await bench.view()).steps.length;
  await edit('Anna');
  assert.deepEqual([now().fields, (await bench.view()).steps.length], [{ f1: typed.f1 }, steps + 1]);
  await bench.undo();
  assert.deepEqual(now().fields, typed);
  // What a button put there comes back too.
  bench.keepTyped(id, 'strap', {});
  await edit('Cy', { value: 'Dot' });
  await bench.undo();
  assert.deepEqual(now().fields, { f0: { value: 'Dot', was: 'Anna' } });
});

test('undo brings a typed word back after the project was opened again', async () => {
  const id = await open();
  const typed = { f0: { value: 'Bo', was: 'Anna' } };
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  bench.keepTyped(id, 'strap', typed);
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Bob', field: 'f0' });
  await bench.end();
  bench = make();
  await bench.findAgents();
  await bench.open(id);
  assert.deepEqual(bench.typedIn('strap').fields, {});
  await bench.undo();
  assert.deepEqual([bench.typedIn('strap').fields, (await bench.valuesOf('strap')).f0], [typed, 'Anna']);
});

test('a notice that was closed is gone, and one that came since stays', async () => {
  await open();
  bench.say('One');
  bench.unsay('Another');
  assert.equal((await bench.view()).notice, 'One');
  bench.unsay('One');
  assert.equal((await bench.view()).notice, null);
});

test('words whose write failed late never come over the newer ones', async () => {
  const id = await open();
  const said = (value) => ({ f0: { value, was: 'Anna' } });
  const { projects } = bench;
  const update = projects.update.bind(projects);
  let refuse;
  projects.update = (of, change) => {
    if (!change.typed || refuse) return update(of, change);
    return new Promise((resolve, reject) => { refuse = () => reject(new Error('EBUSY')); });
  };
  bench.keepTyped(id, 'strap', said('Old'));
  await until(() => refuse);
  bench.keepTyped(id, 'strap', said('New'));
  // The time in which the newer words would go to the disk as well.
  await new Promise((resolve) => { setTimeout(resolve, 600); });
  refuse();
  await bench.end();
  bench = make();
  await bench.open(id);
  assert.deepEqual(bench.typedIn('strap').fields, said('New'));
});

test('the words typed below versions go with the one that is chosen, and come back with its undo', async () => {
  const id = await open({ stage: ({ project: at, onChange, onLost }) => new Stage({ project: at, onChange, onLost, embedIn: 'http://127.0.0.1:1', state: path.join(root, 'preview') }) });
  for (const n of [2, 3]) fs.cpSync(path.join(project, 'strap'), path.join(project, `strap-version-${n}`), { recursive: true });
  // It came from a template set, and the versions were made anew: the chosen one gets its layer.
  const { entry } = bench.graphics.find(({ name }) => name === 'strap');
  fs.writeFileSync(path.join(project, 'strap', entry), marked(read('strap', entry), { set: 'basics', layer: 20 }, 'strap'));
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  const said = (value) => ({ f0: { value, was: 'Anna' } });
  const all = () => ['strap', 'strap-version-2', 'strap-version-3'].map((name) => bench.typedIn(name).fields.f0?.value);
  // What a panel remembers belongs to its address. Another one starts with the words that are kept here.
  const addresses = new Set();
  const anew = () => { const { origin } = bench.graphics.find(({ name }) => name === 'strap'); assert.ok(!addresses.has(origin), 'the panel remembers other words'); addresses.add(origin); };
  anew();
  bench.keepTyped(id, 'strap', said('one'));
  bench.keepTyped(id, 'strap-version-2', said('two'));
  bench.keepTyped(id, 'strap-version-3', said('three'));
  await bench.keepVersion('strap-version-2');
  anew();
  assert.deepEqual(all(), ['two', undefined, undefined]);
  assert.match(read('strap', entry), /<meta name="noacg-set" content="basics strap 20" \/>/);
  await bench.undo();
  anew();
  assert.deepEqual(all(), ['one', 'two', 'three']);
  await bench.redo();
  anew();
  assert.deepEqual(all(), ['two', undefined, undefined]);
  await bench.undo();
  await bench.keepVersion('strap');
  assert.deepEqual(all(), ['one', undefined, undefined]);
});

test('new versions begin with the words typed below the original, where they have the same field', async () => {
  const id = await open();
  const page = (...fields) => PAGE.replace(/\[.*?\]/, JSON.stringify(fields.map(([field, title, value]) => ({ field, title, value }))));
  const write = (name, html) => answerAll(bench.send(`Write ${name}/index.html: ${html}`));
  await write('strap', page(['f0', 'Home', '0'], ['f1', 'Away', '0'], ['f2', 'Place', 'Hall']));
  const typed = { f0: { value: '3', was: '0' }, f1: { value: '2', was: '0' }, f2: { value: 'Arena', was: 'Hall' } };
  bench.keepTyped(id, 'strap', typed);
  await write('strap-version-1', page(['f0', 'Home', '0'], ['f1', 'Away', '0'], ['f2', 'Place', 'Hall']));
  assert.deepEqual(bench.typedIn('strap-version-1').fields, typed);
  // The sides changed places, and the place says what the person asked for now.
  await write('strap-version-2', page(['f0', 'Away', '0'], ['f1', 'Away', '0'], ['f2', 'Place', 'Ice rink']));
  assert.deepEqual(bench.typedIn('strap-version-2').fields, { f1: typed.f1 });
  // Later messages leave them alone.
  bench.keepTyped(id, 'strap-version-1', {});
  await write('strap-version-3', page(['f9', 'Other', '']));
  assert.deepEqual([bench.typedIn('strap-version-1').fields, bench.typedIn('strap-version-3').fields], [{}, {}]);
});

test('a version in the folder of one that was undone begins with the words that count now, and undo finds each its own', async () => {
  const id = await open();
  const make = (name) => answerAll(bench.send(`Write ${name}/index.html: ${PAGE}`));
  const typed = (value) => ({ f0: { value, was: 'Anna' } });
  await make('strap');
  bench.keepTyped(id, 'strap', typed('3'));
  await make('strap-version-1');
  const first = bench.typedIn('strap-version-1').fields;
  assert.deepEqual(first, typed('3'));
  await bench.undo();
  bench.keepTyped(id, 'strap', typed('5'));
  await make('strap-version-1');
  assert.deepEqual(bench.typedIn('strap-version-1').fields, typed('5'));
  await bench.undo();
  await bench.redo();
  assert.deepEqual(bench.typedIn('strap-version-1').fields, typed('5'));
});

test('words below a graphic that was removed are there when it comes back, whatever was made meanwhile', async () => {
  const id = await open();
  const make = (name) => answerAll(bench.send(`Write ${name}/index.html: ${PAGE}`));
  await make('strap');
  const words = { f0: { value: 'Aino', was: 'Anna' } };
  bench.keepTyped(id, 'strap', words);
  await bench.removeGraphics(['strap']);
  await make('strap');
  assert.deepEqual(bench.typedIn('strap').fields, {});
  bench.keepTyped(id, 'strap', { f0: { value: 'Other', was: 'Anna' } });
  await bench.undo();
  // The steps are still there when the project is opened again, so their words are too.
  await bench.close();
  await bench.open(id);
  await bench.undo();
  assert.deepEqual(bench.typedIn('strap').fields, words);
  await bench.redo();
  await bench.close();
  await bench.open(id);
  await bench.redo();
  assert.deepEqual(bench.typedIn('strap').fields, { f0: { value: 'Other', was: 'Anna' } });
  await bench.undo();
  await bench.undo();
  await bench.removeGraphics(['strap']);
  await make('other');
  await bench.undo();
  await bench.undo();
  assert.deepEqual(bench.typedIn('strap').fields, words);
});

test('a step that fails halfway has its own words too, and the older ones come back with its undo', async () => {
  const id = await open();
  const words = { f0: { value: 'Aino', was: 'Maya' } };
  bench.keepTyped(id, 'strap', words);
  await bench.removeGraphics(['strap']);
  const { error } = await bench.step('Half', async () => {
    fs.mkdirSync(path.join(project, 'strap'));
    fs.writeFileSync(path.join(project, 'strap', 'index.html'), PAGE);
    throw new Error('no more');
  });
  assert.match(error, /no more/);
  assert.deepEqual(bench.typedIn('strap').fields, {});
  await bench.undo();
  await bench.undo();
  assert.deepEqual(bench.typedIn('strap').fields, words);
  // One that leaves nothing changes nothing.
  await bench.removeGraphics(['strap']);
  await bench.step('Nothing', async () => { throw new Error('at once'); });
  await bench.undo();
  assert.deepEqual(bench.typedIn('strap').fields, words);
});

test('the message after a stopped one can be stopped too', async () => {
  await open();
  const first = bench.send('Ask after the stop');
  await until(async () => (await bench.view()).entries.some(({ type }) => type === 'agent'));
  await bench.stop();
  await first;
  // What goes before an agent gets its message can take a while.
  bench.house.view = async () => null;
  const rules = bench.house.of.bind(bench.house);
  let go;
  const held = new Promise((resolve) => { go = resolve; });
  bench.house.of = async (...all) => { await held; return rules(...all); };
  const next = bench.send('And this');
  await until(async () => (await bench.view()).state === 'working');
  assert.equal((await bench.view()).stops, false);
  go();
  await answerAll(next);
});

test('a graphic that an agent gave more than its planned name has the planned one in the end', async () => {
  await open();
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Menu', label: 'Menu' }] }));
  await answerAll(bench.send(`Write menu/index.html: ${PAGE.replace('<head>', '<head><title>Salt and Smoke: Menu</title>').replace('{"DataFields"', '{"description":"Salt and Smoke: Menu","DataFields"')}`));
  const { graphics, show } = await bench.view();
  assert.deepEqual([graphics.find(({ name }) => name === 'menu').title, show.count], ['Menu', { made: 3, all: 3 }]);
});

test('the version that is kept gets the name without a number, and its cues follow', async () => {
  await open({ stage: ({ project: at, onChange, onLost }) => new Stage({ project: at, onChange, onLost, embedIn: 'http://127.0.0.1:1', state: path.join(root, 'preview') }) });
  for (const [name, title] of [['goal-version-1', 'Goal'], ['goal-version-2', 'Goal 2']]) {
    fs.cpSync(path.join(project, 'strap'), path.join(project, name), { recursive: true });
    fs.writeFileSync(path.join(project, name, 'index.html'), PAGE.replace('<head>', `<head><title>${title}</title>`));
  }
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Goal', label: 'First' }, { graphic: 'Goal 2', label: 'Second' }] }));
  // Any change makes the window look at the folder again.
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  await bench.keepVersion('goal-version-2');
  const now = () => [bench.graphics.map((one) => one.title).filter((one) => /^goal/i.test(one)).sort(), JSON.parse(fs.readFileSync(path.join(project, 'rundown.json'), 'utf8')).cues.map(({ graphic }) => graphic)];
  assert.deepEqual(now(), [['Goal'], ['Goal', 'Goal']]);
  await bench.undo();
  assert.deepEqual(now(), [['Goal', 'Goal 2'], ['Goal', 'Goal 2']]);
});

test('a graphic is renamed, colored and removed by hand, and undo brings all of it back', async () => {
  await open();
  const page = PAGE.replace('<head>', '<head><title>Strap</title>').replace('{"DataFields"', '{"description":"Strap","DataFields"');
  fs.writeFileSync(path.join(project, 'strap', 'index.html'), page);
  await bench.renameGraphic('strap', 'Host & guest');
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  assert.ok(read('strap', 'index.html').includes('<title>Host &amp; guest</title>') && read('strap', 'index.html').includes('{"description":"Host & guest","DataFields"'));
  assert.equal((await bench.about('strap', '#f0')).color, '#ff8800');
  await bench.removeGraphic('strap');
  assert.deepEqual([bench.graphics.map(({ name }) => name), fs.existsSync(path.join(project, 'strap'))], [['reporter'], false]);
  await bench.undo();
  assert.deepEqual(bench.graphics.map(({ name }) => name), ['reporter', 'strap']);
  await bench.undo();
  await bench.undo();
  assert.equal(read('strap', 'index.html'), page);
});

test('a graphic gets another place in the row as one step of Undo', async () => {
  const id = await open();
  const before = whole();
  const order = async () => (await bench.view()).graphics.map(({ name }) => name);
  const titles = bench.graphics.map(({ title }) => title);
  assert.equal(await bench.arrange('reporter', titles[1]), false);
  assert.deepEqual(whole(), before);
  assert.deepEqual(await order(), ['reporter', 'strap']);
  assert.equal(await bench.arrange('strap', titles[0]), true);
  assert.deepEqual([await order(), (await bench.view()).undo, JSON.parse(read('rundown.json')).cues.map(({ graphic }) => graphic)], [['strap', 'reporter'], 'Order of the graphics', [titles[1]]]);
  await bench.undo();
  assert.deepEqual([whole(), await order()], [before, ['reporter', 'strap']]);
  assert.equal(await bench.arrange('gone', null), false);
  // The versions of one design go together, in their own order.
  for (const n of [1, 2]) { fs.cpSync(path.join(project, 'strap'), path.join(project, `strap-version-${n}`), { recursive: true }); fs.writeFileSync(path.join(project, `strap-version-${n}`, 'index.html'), PAGE.replace('<head>', `<head><title>Strap ${n}</title>`)); }
  await bench.close();
  await bench.open(id);
  assert.deepEqual(await order(), ['reporter', 'strap', 'strap-version-1', 'strap-version-2']);
  assert.equal(await bench.arrange('strap', titles[0]), true);
  assert.deepEqual(await order(), ['strap', 'strap-version-1', 'strap-version-2', 'reporter']);
  await bench.undo();
  // One that nobody can read stays as it is, and that is said.
  fs.writeFileSync(path.join(project, 'rundown.json'), 'no');
  assert.equal(await bench.arrange('reporter', null), false);
  assert.match((await bench.view()).notice, /cannot be read/);
  assert.equal(read('rundown.json'), 'no');
});

test('a graphic is duplicated with its words, its color and a cue of its own, and Undo takes the copy away', async () => {
  const id = await open();
  fs.writeFileSync(path.join(project, 'strap', 'index.html'), PAGE.replace('<head>', '<head><title>Strap</title>'));
  fs.mkdirSync(path.join(project, 'strap', 'deep', '.git'), { recursive: true });
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Strap', label: 'Anna', values: { f0: 'Anna' } }, { graphic: 'Strap', label: 'Ben' }, { graphic: 'Later', label: 'Strap 2' }], folders: [{ name: 'Guests', cues: ['Anna', 'Ben'] }] }));
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  bench.keepTyped(id, 'strap', { f0: { value: 'Carla', was: 'Anna' } });
  const before = whole();
  // The name of one that is only planned is not free.
  const made = await bench.duplicate('strap');
  assert.equal(made, 'strap-3');
  assert.equal(read(made, 'index.html'), read('strap', 'index.html').replace('<title>Strap</title>', '<title>Strap 3</title>'));
  assert.deepEqual([fs.existsSync(path.join(project, made, 'deep', '.git')), bench.graphics.find(({ name }) => name === made).title, (await bench.about(made, '#f0')).color, bench.typedIn(made).fields.f0.value], [false, 'Strap 3', '#ff8800', 'Carla']);
  const { cues, folders } = JSON.parse(read('rundown.json'));
  assert.deepEqual([cues.map(({ label }) => label), cues[2], folders], [['Anna', 'Ben', 'Strap 3', 'Strap 2'], { graphic: 'Strap 3', label: 'Strap 3', values: { f0: 'Anna' } }, [{ name: 'Guests', cues: ['Anna', 'Ben', 'Strap 3'] }]]);
  await bench.undo();
  assert.deepEqual([whole(), names()], [before, ['reporter', 'strap']]);
  assert.equal(await bench.duplicate('gone'), null);
  // One whose page has no name cannot get another. Nothing of a copy stays.
  const there = whole();
  assert.equal(await bench.duplicate('reporter'), null);
  assert.match((await bench.view()).notice, /has no name in its page/);
  assert.deepEqual(whole(), there);
});

test('a graphic with a Git history of its own is not removed, because undo could not bring that back', async () => {
  await open();
  fs.mkdirSync(path.join(project, 'strap', 'deep', '.git'), { recursive: true });
  await bench.removeGraphic('strap');
  assert.match((await bench.view()).notice, /“.+” has a Git history of its own/);
  assert.ok(fs.existsSync(path.join(project, 'strap', 'index.html')));
  assert.deepEqual(bench.graphics.map(({ name }) => name), ['reporter', 'strap']);
  // The same for the versions that are not kept.
  fs.cpSync(path.join(project, 'reporter'), path.join(project, 'strap-version-1'), { recursive: true });
  await bench.setColor({ graphic: 'reporter', selector: '#f0', color: '#FF8800' });
  assert.ok(bench.graphics.some(({ name }) => name === 'strap-version-1'));
  await bench.keepVersion('strap-version-1');
  assert.match((await bench.view()).notice, /Git history of its own/);
  assert.ok(fs.existsSync(path.join(project, 'strap', 'deep', '.git')));
});

/** Everything in the project, to the letter. */
const whole = () => Object.fromEntries(fs.readdirSync(project, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name)).sort().map((at) => [path.relative(project, at), fs.readFileSync(at, 'utf8')]));
const names = () => bench.graphics.map(({ name }) => name);
/** Another program holds this file, as it is on Windows. `asks` and `goes`: whether it is refused to the question, and to the removal. */
function hold(file, { asks = true, goes = true } = {}) {
  const { rename, rm } = files;
  const refuse = () => { throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${file}'`), { code: 'EBUSY' }); };
  files.rename = async (from, to) => (asks && from === file && to === file ? refuse() : rename(from, to));
  files.rm = async (at, options) => (goes && at === file ? refuse() : rm(at, options));
  return () => Object.assign(files, { rename, rm });
}

test('graphics go together or not at all when another program holds a file of one', async () => {
  await open();
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'strap', label: 'Anna' }] }));
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  await bench.settled();
  const [was, undo] = [whole(), (await bench.view()).undo];
  const held = path.join(project, 'strap', 'index.html');
  for (const how of [{}, { asks: false }]) {
    const back = hold(held, how);
    let went;
    try { went = await bench.removeGraphics(['reporter', 'strap']); } finally { back(); }
    assert.equal(went.error, '“strap” cannot be removed now, so nothing was removed. Another program may be using one of its files. Close it there and try again.');
    assert.deepEqual([went.at, whole(), names(), (await bench.view()).undo], [undefined, was, ['reporter', 'strap'], undo], JSON.stringify(how));
  }
  // Held for a moment only, as by a virus scanner.
  const back = hold(held, { goes: false });
  setTimeout(back, 400);
  await bench.removeGraphics(['reporter', 'strap']);
  assert.deepEqual([names(), Object.keys(whole())], [[], ['rundown.json']]);
  await bench.undo();
  assert.deepEqual(whole(), was);
});

test('what somebody else saves while a removal fails stays, also in the graphic that should go', async () => {
  await open();
  const mine = [['strap', 'index.html'], ['strap', 'notes.txt'], ['reporter', 'index.html'], ['rundown.json']];
  const back = hold(path.join(project, 'strap', 'index.html'), { asks: false });
  const { rm } = files;
  files.rm = async (...what) => { for (const one of mine) fs.writeFileSync(path.join(project, ...one), 'mine'); return rm(...what); };
  try { await bench.removeGraphics(['strap']); } finally { files.rm = rm; back(); }
  assert.deepEqual([...mine.map((one) => read(...one)), read('strap', 'css', 'template.css')], [...mine.map(() => 'mine'), 'b { color: red }\n']);
  assert.equal((await bench.view()).undo, 'Changed outside Creator');
});

test('a file that somebody saves just before it goes stays', async () => {
  await open();
  const css = path.join(project, 'strap', 'css', 'template.css');
  const { rm } = files;
  files.rm = async (at, ...more) => { if (at.startsWith(path.join(project, 'reporter'))) fs.writeFileSync(css, 'mine'); return rm(at, ...more); };
  let how;
  try { how = await bench.removeGraphics(['reporter', 'strap']); } finally { files.rm = rm; }
  assert.match(how.error, /“strap” cannot be removed now, so nothing was removed/);
  assert.deepEqual([fs.readFileSync(css, 'utf8'), names()], ['mine', ['reporter', 'strap']]);
});

test('one Undo brings all of it back when a removal and its way back both fail', async () => {
  await open();
  await bench.settled();
  const was = whole();
  const { rename, rm } = files;
  let how;
  // What was undone before stays undone.
  await bench.setColor({ graphic: 'reporter', selector: '#f0', color: '#FF8800' });
  await bench.undo();
  files.rename = async (from, to) => { if (from !== to && to.startsWith(path.join(project, 'strap'))) throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); return rename(from, to); };
  files.rm = async (at, ...more) => { if (at === path.join(project, 'strap', 'css', 'template.css')) { await rm(at, ...more); throw new Error('The disk is gone'); } return rm(at, ...more); };
  try { how = await bench.removeGraphics(['strap']); } finally { Object.assign(files, { rename, rm }); }
  assert.equal(how.error, 'This went only by half. Undo brings back what is missing.');
  await bench.undo();
  assert.deepEqual(whole(), was);
});

test('a file that is saved between the two looks of a removal stays too', async () => {
  await open();
  const css = path.join(project, 'strap', 'css', 'template.css');
  const { rename } = files;
  let n = 0;
  // The note that work begins is saved between them.
  files.rename = async (from, to) => { await rename(from, to); if (to.endsWith('history.json') && !n) { n = 1; fs.writeFileSync(css, 'mine'); } };
  let how;
  try { how = await bench.removeGraphics(['strap']); } finally { files.rename = rename; }
  assert.equal(n, 1);
  assert.match(how.error, /nothing was removed/);
  assert.equal(fs.readFileSync(css, 'utf8'), 'mine');
});

test('keeping the original takes back nothing that somebody saved in it when it fails', async () => {
  await open();
  for (const n of [2, 3]) fs.cpSync(path.join(project, 'strap'), path.join(project, `strap-version-${n}`), { recursive: true });
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  await bench.settled();
  const css = path.join(project, 'strap', 'css', 'template.css');
  const back = hold(path.join(project, 'strap-version-3', 'index.html'), { asks: false });
  fs.writeFileSync(css, 'mine');
  try { assert.equal(await bench.keepVersion('strap'), 'strap'); } finally { back(); }
  assert.deepEqual([fs.readFileSync(css, 'utf8'), names()], ['mine', ['reporter', 'strap', 'strap-version-2', 'strap-version-3']]);
});

test('a fault after all is removed leaves one step, and Undo takes it back with nothing lost', async () => {
  await open();
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'strap', label: 'Anna' }] }));
  await bench.settled();
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  const was = whole();
  bench.own.forget = async () => { delete bench.own.forget; fs.writeFileSync(path.join(project, 'reporter', 'index.html'), 'mine'); throw new Error('The disk is full'); };
  assert.equal((await bench.removeGraphics(['strap'])).error, 'This went only by half. Undo brings back what is missing. It also takes back anything that another program saved meanwhile, and Redo has that.');
  assert.deepEqual([names(), fs.readFileSync(path.join(project, 'reporter', 'index.html'), 'utf8'), (await bench.view()).undo], [['reporter'], 'mine', 'Remove strap, not finished']);
  await bench.undo();
  assert.deepEqual([whole(), (await bench.view()).redo], [was, 'Remove strap, not finished']);
});

test('a removal that went through is no failure when only its note needed a second try', async () => {
  await open();
  await bench.settled();
  const { rename } = files;
  let n = 0;
  files.rename = async (from, to) => { if (to.endsWith('history.json') && !fs.existsSync(path.join(project, 'strap')) && !n++) throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); return rename(from, to); };
  let how;
  try { how = await bench.removeGraphics(['strap']); } finally { files.rename = rename; }
  assert.deepEqual([n > 0, how.error, how.titles?.length, names()], [true, undefined, 1, ['reporter']]);
  await bench.undo();
  assert.deepEqual(names(), ['reporter', 'strap']);
});

test('graphics go also through a link to the project, and when two of their files are one on the disk', async (t) => {
  const id = await open();
  fs.cpSync(path.join(project, 'strap'), path.join(project, 'clock'), { recursive: true });
  const css = ['strap', 'clock'].map((name) => path.join(project, name, 'css', 'template.css'));
  fs.rmSync(css[1]);
  fs.linkSync(...css);
  await bench.settled();
  await bench.close();
  const moved = `${project} moved`;
  fs.renameSync(project, moved);
  fs.symlinkSync(moved, project, 'junction');
  t.after(() => fs.rmSync(project, { force: true }));
  await bench.open(id);
  await bench.settled();
  assert.equal((await bench.removeGraphics(['strap', 'clock'])).error, undefined);
  assert.deepEqual(names(), ['reporter']);
});

test('one version is kept only when all the others can go', async () => {
  await open();
  for (const n of [2, 3]) fs.cpSync(path.join(project, 'strap'), path.join(project, `strap-version-${n}`), { recursive: true });
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  await bench.settled();
  const [was, undo] = [whole(), (await bench.view()).undo];
  for (const how of [{}, { asks: false }]) for (const file of ['strap', 'strap-version-3']) {
    const back = hold(path.join(project, file, 'index.html'), how);
    try { assert.equal(await bench.keepVersion('strap-version-2'), 'strap-version-2'); } finally { back(); }
    assert.match((await bench.view()).notice, /cannot be removed now, so nothing was removed/);
    assert.deepEqual([whole(), names(), (await bench.view()).undo], [was, ['reporter', 'strap', 'strap-version-2', 'strap-version-3'], undo], `${file} ${JSON.stringify(how)}`);
  }
  assert.equal(await bench.keepVersion('strap-version-2'), 'strap');
  assert.deepEqual(names(), ['reporter', 'strap']);
});

test('a file that a real program holds on Windows keeps its graphic, and the picture is there again', { skip: process.platform !== 'win32' }, async () => {
  await open({ stage: ({ project: at, onChange, onLost }) => new Stage({ project: at, onChange, onLost, embedIn: 'http://127.0.0.1:1', state: path.join(root, 'preview') }) });
  const was = whole();
  const file = path.join(project, 'strap', 'css', 'template.css');
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'Read'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()`], { stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    await once(holder.stdout, 'data');
    assert.match((await bench.removeGraphics(['reporter', 'strap'])).error, /“.+” cannot be removed now, so nothing was removed/);
    assert.deepEqual(whole(), was);
    assert.deepEqual(names(), ['reporter', 'strap']);
  } finally { holder.stdin.end('\n'); await once(holder, 'exit'); }
  // A terminal that is open in the folder keeps no graphic there.
  const terminal = spawn('powershell', ['-NoProfile', '-Command', "'here'; [Console]::In.ReadLine() | Out-Null"], { cwd: path.join(project, 'strap'), stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    await once(terminal.stdout, 'data');
    await bench.removeGraphics(['reporter', 'strap']);
    assert.deepEqual([names(), whole()], [[], {}]);
  } finally { terminal.stdin.end('\n'); await once(terminal, 'exit'); }
  await bench.undo();
  assert.deepEqual([names(), whole()], [['reporter', 'strap'], was]);
});

test('the order of the cues follows a graphic that is renamed or removed, in the same step of undo', async () => {
  await open();
  fs.writeFileSync(path.join(project, 'strap', 'index.html'), PAGE.replace('<head>', '<head><title>Strap</title>'));
  await bench.setColor({ graphic: 'strap', selector: '#f0', color: '#FF8800' });
  const [reporter, strap] = bench.graphics.map(({ title }) => title);
  const file = path.join(project, 'rundown.json');
  const cues = () => JSON.parse(fs.readFileSync(file, 'utf8')).cues.map(({ graphic }) => graphic);
  const was = JSON.stringify({ cues: [{ graphic: strap, label: strap }, { graphic: reporter, label: reporter }] });
  fs.writeFileSync(file, was);
  await bench.renameGraphic('strap', ' The  host ');
  assert.deepEqual([cues(), bench.graphics.at(-1).title], [['The host', reporter], 'The host']);
  await bench.renameGraphic('strap', 'Host');
  assert.deepEqual(cues(), ['Host', reporter]);
  await bench.removeGraphic('strap');
  assert.deepEqual(cues(), [reporter]);
  await bench.undo();
  await bench.undo();
  await bench.undo();
  assert.equal(fs.readFileSync(file, 'utf8'), was);
  // Two of one name: the cues stay with the name they had.
  await bench.renameGraphic('strap', reporter);
  await bench.renameGraphic('strap', 'Host');
  assert.equal(fs.readFileSync(file, 'utf8'), was);
  await bench.undo();
  await bench.undo();
  for (const odd of ['not a list', '{"cues":[null]}', `{"cues":[{"graphic":"${strap}"}],"folders":{}}`]) {
    fs.writeFileSync(file, odd);
    await bench.renameGraphic('strap', 'Host');
    assert.match(read('strap', 'index.html'), /<title>Host</);
    await bench.removeGraphic('strap');
    assert.deepEqual([fs.readFileSync(file, 'utf8'), bench.graphics.length], [odd, 1]);
    await bench.undo();
    await bench.undo();
  }
});

test('a version that takes the place of the original takes its cues along', async () => {
  await open();
  for (const [folder, title] of [['strap', 'Strap'], ['strap-version-1', 'Strap bold'], ['strap-version-2', 'Strap calm']]) {
    fs.mkdirSync(path.join(project, folder), { recursive: true });
    fs.writeFileSync(path.join(project, folder, 'index.html'), PAGE.replace('<head>', `<head><title>${title}</title>`));
  }
  const file = path.join(project, 'rundown.json');
  const was = { cues: [{ graphic: 'Strap', label: 'Guest', values: { f0: 'Anna' } }, { graphic: 'Strap bold', label: 'Strap bold' }], folders: [{ name: 'Guests', cues: ['Guest'] }], pins: [{ cue: 'Guest' }] };
  fs.writeFileSync(file, JSON.stringify(was));
  await bench.setColor({ graphic: 'reporter', selector: '#f0', color: '#FF8800' });
  await bench.keepVersion('strap-version-2');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...was, cues: [{ ...was.cues[0], graphic: 'Strap calm' }] });
  await bench.undo();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), was);
});

test('a stop holds what was sent right before it, and one of long ago holds nothing', async () => {
  const id = await open();
  const said = async () => (await bench.view()).entries.filter(({ type }) => type === 'person').map(({ text }) => text);
  const waits = async () => (await bench.view()).later.map(({ text, held }) => [text, held]);
  const first = bench.send('Explain in about');
  await until(async () => (await bench.view()).state === 'working');
  // Still on its way, as with a large picture beside it.
  const { take } = bench.own;
  let read;
  bench.own.take = async (...of) => { await new Promise((resolve) => { read = resolve; }); return take.apply(bench.own, of); };
  const second = bench.send('Second');
  await until(() => read);
  await bench.stop();
  bench.own.take = take;
  read();
  await Promise.all([first, second]);
  assert.deepEqual([await said(), await waits()], [['Explain in about'], [['Second', true]]]);
  // The models of an agent are asked for: that is no answer, and what is written meanwhile goes.
  await bench.close();
  await bench.open(id);
  const third = bench.send('Third');
  await bench.send('Fourth');
  await third;
  assert.deepEqual([(await said()).slice(1), await waits()], [['Third', 'Fourth'], [['Second', true]]]);
});

test('a graphic that was left on a full disk counts as unfinished until a message changes it', async () => {
  const entries = [{ type: 'done', agent: 'codex', end: 'end_turn', changed: ['strap'], kept: 'a' }, { type: 'done', agent: 'codex', end: 'stopped' }, { type: 'trouble' }];
  const why = (name) => { const last = lastOn({ entries, steps: ['a', 'b'] }, name); return last && cutShort(last, 'Codex'); };
  assert.equal(why('strap'), 'It was stopped');
  entries.push({ type: 'done', agent: 'codex', end: 'end_turn', changed: [] });
  assert.equal(why('strap'), 'It was stopped');
  entries.push({ type: 'done', agent: 'codex', end: 'end_turn', changed: ['strap'], kept: 'b' });
  assert.deepEqual([why('strap'), why('clock')], [null, 'It was stopped']);
});

test('how the work on a version ended goes with it when it is chosen, and back with its undo', async () => {
  const id = await open();
  for (const n of [1, 2]) fs.cpSync(path.join(project, 'strap'), path.join(project, `strap-version-${n}`), { recursive: true });
  await answerAll(bench.send('Write strap-version-1/index.html: <b>one</b>'));
  await answerAll(bench.send('Write strap-version-2/index.html: <b>two</b>'));
  const ends = async (...names) => { const view = await bench.view(); return names.map((name) => { const last = lastOn(view, name); return last && cutShort(last, 'Codex'); }); };
  const stopped = (await bench.view()).entries.findLast(({ type }) => type === 'done');
  stopped.end = 'stopped';
  assert.deepEqual(await ends('strap', 'strap-version-1', 'strap-version-2'), [null, null, 'It was stopped']);
  await bench.keepVersion('strap-version-2');
  assert.deepEqual(await ends('strap'), ['It was stopped']);
  await bench.undo();
  assert.deepEqual(await ends('strap', 'strap-version-1', 'strap-version-2'), [null, null, 'It was stopped']);
  await bench.redo();
  // It is kept with the conversation.
  await bench.close();
  await bench.open(id);
  assert.deepEqual(await ends('strap'), ['It was stopped']);
  await answerAll(bench.send('Write strap/index.html: <b>whole</b>'));
  assert.deepEqual(await ends('strap'), [null]);
  await bench.undo();
  assert.deepEqual(await ends('strap'), ['It was stopped'], 'the message that finished it was taken back');
});

test('one of three versions is kept under the name they share, as one step of undo', async () => {
  await open();
  await answerAll(bench.send('A clock', [], true));
  const heard = () => fs.readFileSync(path.join(root, 'memory.json'), 'utf8');
  assert.match(heard(), /From Creator: the person wants three versions/);
  const names = () => bench.graphics.map(({ name }) => name);
  const all = ['clock-version-1', 'clock-version-2', 'clock-version-3'];
  assert.deepEqual(names(), [...all, 'reporter', 'strap']);
  const { graphics, entries } = await bench.view();
  assert.deepEqual(graphics.map(({ version }) => version?.number), [1, 2, 3, undefined, undefined]);
  assert.equal(entries.find(({ type }) => type === 'person').versions, true);
  await bench.keepVersion('strap');
  assert.match((await bench.view()).notice, /nothing to choose from/);
  assert.equal(await bench.keepVersion('clock-version-2'), 'clock');
  assert.deepEqual(names(), ['clock', 'reporter', 'strap']);
  assert.equal(read('clock', 'index.html'), '<b>clock-version-2</b>');
  assert.equal((await bench.view()).graphics.some(({ version }) => version), false);
  await bench.undo();
  assert.deepEqual(names(), [...all, 'reporter', 'strap']);
  await bench.redo();
  assert.deepEqual(names(), ['clock', 'reporter', 'strap']);
  // The next message is an ordinary one, and the agent hears that the folders are others now.
  await answerAll(bench.send('What is this job called?'));
  assert.equal(heard().match(/wants three versions/g).length, 1);
  assert.match(heard(), /files were changed/);
});

test('three versions by several agents: one step of undo, and one that cannot does not keep the others from it', async () => {
  const other = { ...agent, id: 'other', name: 'Other' };
  const third = { ...agent, id: 'third', name: 'Third' };
  let begin = () => { throw new Error('It does not start'); };
  const { connect } = make();
  await open({ agents: [agent, other, third], connect: async (start) => { if (start.resume) resumed.push(start.agent.id); if (start.agent.id === 'third') await begin(); return connect(start); } });
  const resumed = [];
  const heard = () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).filter((text) => /wants three versions/.test(text));
  const names = () => bench.graphics.map(({ name }) => name);
  await assert.rejects(bench.send('A clock', [], [{ agent: 'stand-in' }, { agent: 'gone' }, { agent: 'stand-in' }]), /cannot be used/);
  await answerAll(bench.send('A clock', [], [{ agent: 'stand-in', model: 'small' }, { agent: 'other' }, { agent: 'stand-in', model: 'small' }]));
  assert.equal(heard().length, 2, 'one agent makes all of its own in one go');
  assert.match(heard()[0], /Make only versions 1 and 3\./);
  assert.match(heard()[1], /Make only version 2\..*<name> is "clock"/);
  assert.deepEqual(names(), ['clock-version-1', 'clock-version-2', 'clock-version-3', 'reporter', 'strap']);
  const ends = async () => (await bench.view()).entries.filter(({ type }) => type === 'done').map(({ agent: by, maker, changed, untouched, end }) => [by, maker, changed.join(), untouched.join(), end]);
  assert.deepEqual(await ends(), [['stand-in', 'Small', 'clock-version-1,clock-version-3', '', 'end_turn'], ['other', 'Large 3', 'clock-version-2', '', 'end_turn']]);
  assert.equal((await bench.view()).agent, 'stand-in', 'the next message goes to the agent below it');
  await bench.undo();
  assert.deepEqual(names(), ['reporter', 'strap']);
  await bench.redo();
  assert.equal(names().length, 5);
  await bench.keepVersion('clock-version-2');
  assert.equal(read('clock', 'index.html'), '<b>clock-version-2</b>');

  // Each goes on with what it knows, also one that was not the last.
  await answerAll(bench.send('Make yours larger'));
  assert.equal(resumed.at(-1), 'stand-in');

  // The one that does not start is told, and the last one still makes its own.
  await bench.removeGraphic('clock');
  await answerAll(bench.send('A clock', [], [{ agent: 'other' }, { agent: 'third' }, { agent: 'stand-in' }]));
  assert.deepEqual(names(), ['clock-version-1', 'clock-version-3', 'reporter', 'strap']);
  const { entries } = await bench.view();
  assert.deepEqual(entries.filter(({ type }) => type === 'trouble').map(({ agent: by }) => by), ['third']);
  // Stop ends the whole message, here while the second one begins.
  begin = () => bench.stop();
  await bench.undo();
  await answerAll(bench.send('A clock', [], [{ agent: 'other' }, { agent: 'third' }, { agent: 'stand-in' }]));
  assert.deepEqual((await ends()).slice(-2).map(([by, , , , end]) => [by, end]), [['other', 'end_turn'], ['third', 'stopped']]);
  assert.deepEqual(names(), ['clock-version-1', 'reporter', 'strap']);
});

test('the agent hears of an empty canvas, and which graphic is on the picture, also after a wait', async () => {
  await open();
  const heard = () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).join('\n');
  const count = (words) => heard().split(words).length - 1;
  const first = bench.send('Think longer', [], false, { on: 'strap' });
  await until(async () => (await bench.view()).state === 'working');
  await bench.send('The results', [], false, { fresh: true, on: 'strap' });
  await bench.send('Hello', [], false, { on: 'gone' });
  assert.deepEqual((await bench.view()).later.map(({ fresh }) => fresh), [true, undefined]);
  await answerAll(first);
  await until(async () => (await bench.view()).entries.filter(({ type }) => type === 'done').length === 3);
  assert.equal(count('looks at the graphic in the folder "strap"'), 1);
  assert.equal(count('looks at the graphic'), 1, 'one that is not there any more is not named');
  assert.equal(count('opened an empty canvas'), 1);
  const { entries, graphics } = await bench.view();
  assert.deepEqual(entries.filter(({ type }) => type === 'person').map(({ fresh }) => fresh), [undefined, true, undefined]);
  // "Try again" means the same graphic.
  assert.deepEqual(entries.filter(({ type }) => type === 'person').map(({ on }) => on), ['strap', 'strap', 'gone']);
  assert.deepEqual(graphics.map(({ name }) => name), ['reporter', 'results', 'strap']);
  // Parts that somebody points at say it better.
  await answerAll(bench.send('Hello', [{ graphic: 'strap', selector: '#f0', text: 'Maya' }], false, { on: 'strap' }));
  assert.equal(count('looks at the graphic'), 1);
});

test('a picture that the agent puts behind the words goes with them in Undo, and comes back with Redo', async () => {
  const id = await open();
  await answerAll(bench.send('Put a stage behind it'));
  await bench.settled();
  const stage = path.join(project, 'strap', 'images', 'stage.png');
  const painted = fs.readFileSync(new URL('../app/ui/icon.png', import.meta.url));
  assert.ok(fs.readFileSync(stage).equals(painted));
  await bench.undo();
  assert.deepEqual([read('strap', 'index.html'), fs.existsSync(stage)], [PAGE, false]);
  // Also after a restart.
  await bench.close();
  await bench.open(id);
  await bench.redo();
  assert.match(read('strap', 'index.html'), /<img src="images\/stage\.png">/);
  assert.ok(fs.readFileSync(stage).equals(painted));
});

test('versions of a graphic that is there: the original can be kept too', async () => {
  await open();
  for (const number of [1, 2]) fs.cpSync(path.join(project, 'strap'), path.join(project, `strap-version-${number}`), { recursive: true });
  fs.writeFileSync(path.join(project, 'strap-version-2', 'index.html'), PAGE.replace('<b id="f0">Maya</b>', '<b id="f0">Two</b>'));
  await answerAll(bench.send('Hello'));
  assert.deepEqual((await bench.view()).graphics.find(({ name }) => name === 'strap').version, { base: 'strap', number: 0, all: ['strap', 'strap-version-1', 'strap-version-2'] });
  assert.equal(await bench.keepVersion('strap-version-2'), 'strap');
  assert.match(read('strap', 'index.html'), /Two/);
  await bench.undo();
  assert.equal(await bench.keepVersion('strap'), 'strap');
  assert.equal(read('strap', 'index.html'), PAGE);
  assert.deepEqual(bench.graphics.map(({ name }) => name), ['reporter', 'strap']);
});

test('a project off the list keeps its folder, and is the same one when it is opened again', async () => {
  const id = await open();
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.close();
  await bench.renameProject(id, 'Morning news');
  assert.deepEqual((await bench.view()).projects.map(({ name }) => name), ['Morning news']);
  await bench.removeProject(id);
  assert.deepEqual([(await bench.view()).projects, fs.existsSync(path.join(project, 'strap'))], [[], true]);
  await bench.adopt(project);
  const now = await bench.view();
  assert.deepEqual([now.project.id, now.undo], [id, 'Text: Anna']);
});

test('an edited graphic that the agent takes away does not end the checks of the others', async () => {
  await open({ checkAfter: 60 });
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  fs.renameSync(path.join(project, 'strap'), path.join(project, 'name-strap'));
  await bench.setText({ graphic: 'reporter', selector: '#f0', text: 'Bo' });
  await bench.settled();
  assert.deepEqual([checked, (await bench.view()).notice], [['reporter'], null]);
});

test('an agent that is ended while it is starting leaves no program behind', async () => {
  const project = fs.mkdtempSync(path.join(root, 'starting-'));
  const quiet = path.join(root, 'quiet.mjs');
  fs.writeFileSync(quiet, "import fs from 'node:fs'; fs.writeFileSync('here.txt', String(process.pid)); setInterval(() => {}, 1000);");
  const stop = new AbortController();
  const starting = AgentSession.start({ agent, project, mcpServers: [], answer: async () => 'allow', signal: stop.signal, start: { file: process.execPath, args: [quiet], options: {} }, env: process.env });
  const failed = assert.rejects(starting);
  await until(() => fs.existsSync(path.join(project, 'here.txt')) && fs.readFileSync(path.join(project, 'here.txt'), 'utf8'));
  stop.abort();
  await failed;
  assert.throws(() => process.kill(Number(fs.readFileSync(path.join(project, 'here.txt'), 'utf8')), 0));
  await assert.rejects(AgentSession.start({ agent, project, mcpServers: [], signal: stop.signal, start: { file: 'none', args: [], options: {} }, env: {} }), { name: 'AbortError' });
});

test('an agent that does not listen to Stop is ended, and the next message goes out', async () => {
  let wrong = 'ignores-cancel';
  await open({ connect: (start) => AgentSession.start({
    ...start, mcpServers: [], stopLimit: 300,
    start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
    env: { ...process.env, STAND_IN: wrong, STAND_IN_MEMORY: path.join(root, 'memory.json') },
  }) });
  const first = bench.send('Explain in about');
  await until(async () => (await bench.view()).entries.some(({ type }) => type === 'agent'));
  await bench.stop();
  await first;
  assert.deepEqual([(await bench.view()).state, (await bench.view()).entries.at(-1).end], ['idle', 'stopped']);
  wrong = '';
  await bench.send('Hello');
  assert.equal((await bench.view()).entries.at(-1).end, 'end_turn');
});

test('a new project begins with the model that the agent recommends', () => {
  const from = (currentValue, options) => { const models = modelsIn([{ id: 'model', type: 'select', currentValue, options }]); return firstModel({ own: models.value, choices: models.choices }); };
  const rows = [{ value: 'opus', name: 'Opus 5.6' }, { value: 'fable', name: 'Fable 5.2' }, { value: 'haiku', name: 'Haiku 5.5' }];
  // What Claude Code gave on a Mac: it recommends one model, and its conversation begins with a dearer one.
  assert.equal(from('fable', [{ value: 'default', name: 'Default (recommended)', description: 'Opus 5.6' }, ...rows]), 'default');
  // It does not tell which model that is.
  assert.equal(from('fable', [{ value: 'default', name: 'Default (recommended)', description: 'The one for your plan' }, ...rows]), 'default');
  // Nothing is recommended: the one that the agent begins with.
  assert.equal(from('fable', [{ value: 'default', name: 'Default', description: 'Opus 5.6' }, ...rows]), 'fable');
  assert.equal(from('haiku', rows), 'haiku');
  assert.equal(firstModel(undefined), undefined);
});

test('"Default" gets the name of the model behind it, and keeps its own when the agent does not tell', () => {
  const list = (currentValue, ...options) => modelsIn([{ id: 'model', type: 'select', currentValue, options }]);
  const opus = { value: 'opus', name: 'Opus 5.6', description: 'Opus 5.6 · For complex work' };
  const haiku = { value: 'haiku', name: 'Haiku 5.5', description: 'Haiku 5.5 · Fastest' };
  const row = (description) => ({ value: 'default', name: 'Default (recommended)', description });
  const named = { value: 'default', name: 'Opus 5.6', about: 'For complex work', usual: 'recommended' };
  const other = { value: 'haiku', name: 'Haiku 5.5', about: 'Fastest' };
  assert.deepEqual(list('default', row('Opus 5.6'), opus, haiku), { id: 'model', value: 'default', choices: [named, other] });
  // The same model by its own name is the same choice.
  assert.equal(list('opus', row('Opus 5.6'), opus, haiku).value, 'default');
  assert.equal(list('haiku', row('Opus 5.6'), opus, haiku).value, 'haiku');
  // An older program, with another sentence and without that model's own row.
  assert.deepEqual(list('default', row('Use the default model (currently Opus 5.5) · $5/$25 per Mtok'), haiku).choices[0], { value: 'default', name: 'Opus 5.5', about: '', usual: 'recommended' });
  assert.equal(list('default', row('The one for your plan'), opus).choices[0].name, 'Default (recommended)');
  assert.equal(list('default', row(undefined), row('Opus 5.6'), opus).choices.length, 2);
  assert.deepEqual(list('a', { value: 'a', name: 'A 1' }).choices, [{ value: 'a', name: 'A 1', about: '' }]);
});

test('a default model that the agent no longer offers is not asked for', async () => {
  await open();
  await bench.close();
  fs.writeFileSync(path.join(root, 'data', 'models.json'), JSON.stringify({ 'stand-in': { own: 'gone', choices: [{ value: 'large', name: 'Large', about: '' }] } }));
  await bench.findAgents();
  const [{ id }] = await bench.projects.list();
  await bench.open(id);
  assert.equal((await bench.view()).model, null);
});

test('who is signed in is told by the program, by an answer, or not at all', async () => {
  const told = { value: null };
  await open({ signedIn: async () => told.value, signIn: async () => { told.value = true; } });
  const known = async () => (await bench.view()).agents[0].signedIn;
  assert.equal(await known(), null);
  await bench.send('Hello');
  assert.equal(await known(), true);
  told.value = false;
  await bench.findAgents();
  await until(async () => await known() === false);
  assert.deepEqual(await bench.signInTo('stand-in'), { known: true });
  assert.equal(await known(), true);
  // Signed in somewhere else, while the window was in the background.
  told.value = false;
  await bench.findAgents();
  await until(async () => await known() === false);
  told.value = true;
  await bench.askAgain();
  assert.equal(await known(), true);
});

test('what pays for an agent is the choice of the person, and only that', async () => {
  const told = { value: false, hasKey: true };
  const ways = [{ name: 'Plan', args: [], is: true }, { name: 'API', args: [], is: 'key' }];
  const started = [];
  const asked = [];
  let after = async () => {};
  const options = {
    agents: [{ ...agent, ways }, { ...agent, id: 'other', name: 'Other', ways }],
    look: async () => ({ version: '1', problem: null, help: '', hasKey: told.hasKey }),
    signedIn: async (_, __, key) => { asked.push(key); return key ? 'key' : told.value; },
    signIn: async (_, { way }) => { await after(way); },
    connect: (start) => { started.push(start.pays); return AgentSession.start({ ...start, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } }); },
  };
  const again = async () => { await bench.end(); bench = make(options); await bench.findAgents(); };
  const pays = async () => (await bench.view()).agents[0].pays;
  await open(options);
  await bench.askModels();
  assert.deepEqual([started, await pays()], [[], undefined]);
  // A sign-in that was closed without an end changes nothing.
  await bench.signInTo('stand-in', 1);
  assert.equal(await pays(), undefined);
  // One that worked is the choice. The key on this computer stays out.
  after = async () => { told.value = 'key'; };
  await bench.signInTo('stand-in', 1);
  assert.equal(await pays(), 'api_key');
  await bench.send('Hello');
  assert.deepEqual([started, asked.includes(true)], [['api_key'], false]);
  // Kept over a restart, until the program is on a plan again.
  await again();
  await until(async () => (await bench.view()).agents[0].signedIn === 'key');
  assert.equal(await pays(), 'api_key');
  told.value = true;
  await bench.findAgents();
  await until(async () => await pays() === undefined);
  // The key on this computer, chosen by hand, and then gone.
  await bench.setKey('stand-in', true);
  assert.deepEqual([await pays(), asked.at(-1)], ['key', true]);
  told.hasKey = false;
  await bench.findAgents();
  assert.equal(await pays(), undefined);
  // The account does not take over by itself.
  await bench.open((await bench.projects.list())[0].id);
  const without = started.length;
  const sent = bench.send('Without the key');
  await until(async () => (await bench.view()).waiting.length === 1);
  assert.match((await bench.view()).entries.at(-1).text, /there is none now/);
  assert.equal(started.length, without);
  await bench.answer((await bench.view()).waiting[0], { yes: { picks: [1] } });
  await sent;
  assert.deepEqual([started.length, (await bench.view()).entries.at(-1).type], [without, 'trouble']);
  told.hasKey = true;
  await bench.findAgents();
  await bench.setKey('stand-in', false);
  assert.equal(await pays(), 'account');
  // A sign-in that was opened while the key is chosen: closed, it changes nothing. Done, it is the choice.
  await bench.setKey('stand-in', true);
  after = async () => {};
  told.value = false;
  await bench.signInTo('stand-in', 1);
  assert.deepEqual([await pays(), (await bench.view()).agents[0].signedIn], ['key', 'key']);
  after = async () => { told.value = true; };
  await bench.signInTo('stand-in', 0);
  assert.equal(await pays(), 'account');
  // Chosen by hand while a finished sign-in is still open: the later one stays, both ways round.
  for (const [way, is, key, end] of [[1, 'key', false, 'account'], [0, true, true, 'key']]) {
    await bench.setKey('stand-in', !key);
    told.value = is === true ? false : true;
    after = async () => { await bench.view(); await new Promise((resolve) => { setTimeout(resolve, 50); }); told.value = is; await bench.setKey('stand-in', key); };
    await bench.signInTo('stand-in', way);
    await bench.findAgents();
    assert.equal(await pays(), end);
  }
  // A choice for another agent leaves an open sign-in alone.
  await bench.setKey('stand-in', true);
  told.value = false;
  after = async () => { await bench.setKey('other', false); told.value = true; };
  await bench.signInTo('stand-in', 0);
  assert.equal(await pays(), 'account');
  // Read again while it is being changed: the newest choice stays.
  await Promise.all([bench.findAgents(), bench.setKey('stand-in', true)]);
  await Promise.all([bench.findAgents(), bench.setKey('stand-in', false)]);
  assert.equal(await pays(), 'account');
  // Two projects: a choice in one also holds for the agent that runs in the other.
  await bench.setKey('stand-in', true);
  const [{ id: first }] = await bench.projects.list();
  await bench.open(first);
  await bench.send('Hello');
  await bench.create('Second');
  started.length = 0;
  await bench.setKey('stand-in', false);
  await bench.open(first);
  await bench.send('Hello');
  assert.deepEqual(started, ['account']);
  // A yes that an earlier build kept.
  await bench.end();
  fs.writeFileSync(path.join(root, 'data', 'choices.json'), '{"keys":{"stand-in":true,"other":false}}');
  bench = make(options);
  await bench.findAgents();
  assert.equal(await pays(), 'key');
});

test('where something was exported to last is kept for every project, also after a restart', async () => {
  await open();
  const place = async () => (await bench.view()).place;
  assert.equal(await place(), null);
  await bench.setPlace('spx');
  assert.equal(await place(), 'spx');
  await bench.end();
  bench = make();
  await bench.findAgents();
  await bench.create('Another');
  assert.equal(await place(), 'spx');
});

test('of choices made in the same instant the last one is on the disk', async () => {
  await open();
  for (let round = 0; round < 30; round += 1) {
    await Promise.all([bench.setNews('sounds', false), bench.setNews('messages', false), bench.setNews('sounds', true), bench.setNews('messages', round % 2 === 0)]);
    const { sounds, messages } = JSON.parse(fs.readFileSync(path.join(root, 'data', 'choices.json'), 'utf8'));
    assert.deepEqual([sounds, messages], [true, round % 2 === 0]);
  }
});

test('each new graphic gets another drawing on the canvas, a change keeps it, and one switch takes it away', async () => {
  await open();
  const look = async () => (await bench.view()).building;
  const looks = [await look()];
  for (const [text, more] of [['Hello', { fresh: true }], ['Hello', { fresh: true }], ['Hello'], ['Hello', { fresh: true }]]) { await bench.send(text, [], false, more); looks.push(await look()); }
  assert.deepEqual(looks, ['dots', 'dots', 'blocks', 'blocks', 'draft']);
  // The next one goes on from there in every project, also after a restart.
  await bench.end();
  bench = make();
  await bench.findAgents();
  await bench.create('Another');
  await bench.send('Hello');
  assert.equal(await look(), 'dots');
  await bench.setNews('building', false);
  assert.equal(await look(), false);
});

test('nobody is asked to sign in while the program is still telling it', async () => {
  const answer = Promise.withResolvers();
  await open({ signedIn: () => answer.promise });
  const one = async () => (await bench.view()).agents[0];
  assert.deepEqual([(await one()).signedIn, (await one()).asking], [null, true]);
  answer.resolve(null);
  await until(async () => !(await one()).asking);
  assert.equal((await one()).signedIn, null);
});

test('the agent for a new project is one that somebody is signed in to', async () => {
  const told = { 'stand-in': false, other: null };
  await open({ agents: [agent, { ...agent, id: 'other', name: 'Other' }], signedIn: async ({ id }) => told[id], signIn: async ({ id }) => { told[id] = true; } });
  const signedIn = async (id) => (await bench.view()).agents.find((one) => one.id === id).signedIn;
  await until(async () => await signedIn('stand-in') === false);
  // Nobody knows whether the other one can be used.
  assert.equal((await bench.view()).agent, 'stand-in');
  await bench.signInTo('other');
  assert.equal((await bench.view()).agent, 'other');
  // What a project works with stays, also when that sign-in ends.
  await bench.send('Hello');
  told['stand-in'] = true;
  told.other = false;
  await bench.findAgents();
  await until(async () => await signedIn('other') === false && await signedIn('stand-in') === true);
  assert.equal((await bench.view()).agent, 'other');
});

test('what a person chose for a project stays, also when nobody is signed in there', async () => {
  const told = { 'stand-in': true, other: null };
  const answers = { other: Promise.withResolvers() };
  const agents = [agent, { ...agent, id: 'other', name: 'Other' }];
  await open({ agents, signedIn: async ({ id }) => (id === 'other' && answers.other ? answers.other.promise : told[id]) });
  await until(async () => (await bench.view()).agents[0].signedIn === true);
  await bench.pickAgent('other');
  answers.other.resolve(false);
  await until(async () => (await bench.view()).agents[1].signedIn === false);
  assert.equal((await bench.view()).agent, 'other');
});

test('a sign-in that does not say what came of it chooses that agent, when nobody is signed in to the other', async () => {
  await open({ agents: [agent, { ...agent, id: 'other', name: 'Other' }], signedIn: async ({ id }) => (id === 'other' ? null : false), signIn: async () => {} });
  await until(async () => (await bench.view()).agents[0].signedIn === false);
  assert.deepEqual(await bench.signInTo('other'), { known: null });
  assert.equal((await bench.view()).agent, 'other');
});

test('an agent that is slow to be found does not undo the choice', async () => {
  const slow = Promise.withResolvers();
  await open({ agents: [agent, { ...agent, id: 'other', name: 'Other' }], signedIn: async ({ id }) => id === 'other' });
  await until(async () => (await bench.view()).agent === 'other');
  const look = bench.look;
  bench.look = async (one) => { if (one.id === 'stand-in') await slow.promise; return look(one); };
  const found = bench.findAgents();
  slow.resolve();
  await found;
  assert.equal((await bench.view()).agent, 'other');
});

test('an agent that is slow to start does not keep the person from the others', async () => {
  const slow = Promise.withResolvers();
  bench = make({ agents: [{ ...agent, id: 'other', name: 'Other' }, agent], startsWithin: 20, look: async ({ id }) => { if (id === 'other') await slow.promise; return { version: '1', problem: null, help: '' }; } });
  const found = bench.findAgents();
  const agents = async () => (await bench.view()).agents.map(({ id, problem }) => [id, problem]);
  await until(async () => (await agents()).length === 2);
  assert.match((await agents())[0][1], /^Starting/);
  assert.deepEqual([(await agents())[1], (await bench.view()).agent], [['stand-in', null], 'stand-in']);
  slow.resolve();
  await found;
  assert.deepEqual([await agents(), (await bench.view()).agent], [[['other', null], ['stand-in', null]], 'stand-in']);
});

test('each agent shows as soon as it is found, also when several are slow to start', async () => {
  const slow = { 'stand-in': Promise.withResolvers(), other: Promise.withResolvers() };
  bench = make({ agents: [{ ...agent, id: 'other', name: 'Other' }, agent], startsWithin: 20, look: async ({ id }) => { await slow[id].promise; return { version: '1', problem: null, help: '' }; } });
  const found = bench.findAgents();
  const agents = async () => (await bench.view()).agents.map(({ id, starting }) => [id, starting]);
  await until(async () => (await agents()).length === 2);
  assert.deepEqual([await agents(), (await bench.view()).agent], [[['other', true], ['stand-in', true]], null]);
  slow['stand-in'].resolve();
  await until(async () => (await bench.view()).agent === 'stand-in');
  assert.deepEqual(await agents(), [['other', true], ['stand-in', false]]);
  slow.other.resolve();
  await found;
  assert.deepEqual([await agents(), (await bench.view()).agent], [[['other', false], ['stand-in', false]], 'stand-in']);
});

test('of two looks for agents at the same time, the newest answer for each one counts', async () => {
  const looks = [];
  bench = make({ agents: [{ ...agent, id: 'other', name: 'Other' }, agent], startsWithin: 20, look: ({ id }) => { const one = Promise.withResolvers(); looks.push([id, one]); return one.promise; } });
  const answer = (which, id, problem = null) => looks.filter(([one]) => one === id)[which][1].resolve({ version: '1', problem, help: '' });
  const now = async () => { const { agents, agent: chosen } = await bench.view(); return [...agents.map(({ problem }) => problem?.split(' ')[0] ?? null), chosen]; };
  const first = bench.findAgents();
  await until(async () => (await now()).length === 3);
  const second = bench.findAgents();
  await until(async () => looks.length === 4);
  // Found by the first look. The second one still waits, and does not take it away.
  answer(0, 'stand-in');
  await until(async () => (await now())[2] === 'stand-in');
  await wait(60);
  assert.deepEqual(await now(), ['Starting.', null, 'stand-in']);
  // Found by the second look, and the first one answers only then with what was before.
  answer(1, 'other');
  await until(async () => (await now())[0] === null);
  answer(0, 'other', 'Not installed');
  await first;
  assert.deepEqual(await now(), [null, null, 'stand-in']);
  answer(1, 'stand-in');
  await second;
  assert.deepEqual(await now(), [null, null, 'stand-in']);
});

test('while the agent of a project still starts, no other one takes its place unasked', async () => {
  let slow = { promise: null };
  await open({ agents: [agent, { ...agent, id: 'other', name: 'Other' }], startsWithin: 20, look: async ({ id }) => { if (id === 'other') await slow.promise; return { version: '1', problem: null, help: '' }; } });
  await bench.pickAgent('other');
  slow = Promise.withResolvers();
  const found = bench.findAgents();
  // It was known already, so this start does not doubt it.
  await wait(60);
  assert.equal((await bench.view()).agent, 'other');
  slow.resolve();
  await found;
  // After a restart it is not known yet.
  const { id } = bench.project;
  slow = Promise.withResolvers();
  others.push(bench);
  bench = make({ agents: bench.agents, startsWithin: 20, look: bench.look });
  await others.pop().end();
  const again = bench.findAgents();
  await until(async () => (await bench.view()).agents.length === 2);
  await bench.open(id);
  assert.equal((await bench.view()).agent, 'other');
  await assert.rejects(bench.send('Hello'), /Other is still starting/);
  slow.resolve();
  await again;
  assert.equal((await bench.view()).agent, 'other');
  // One that gave no answer in time keeps its project too.
  bench.look = async ({ id: which }) => (which === 'other' ? { version: null, problem: 'It did not start in time', help: '', starting: true } : { version: '1', problem: null, help: '' });
  await bench.findAgents();
  assert.equal((await bench.view()).agent, 'other');
  await assert.rejects(bench.send('Hello'), /Other did not start in time/);
});

test('an agent without its auto mode here says so in every project, also after a restart', async () => {
  let version = '1';
  let modes = 'no-review';
  const options = {
    agents: [{ ...agent, auto: 'review' }],
    look: async () => ({ version, problem: null, help: '' }),
    connect: (start) => AgentSession.start({
      ...start, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json'), STAND_IN: modes },
    }),
  };
  await open(options);
  const missing = async () => (await bench.view()).agents[0].autoMissing;
  assert.equal(await missing(), false);
  await bench.send('Hello');
  assert.equal(await missing(), true);
  await bench.create('Sports');
  assert.equal(await missing(), true);
  await bench.end();
  bench = make(options);
  await bench.findAgents();
  assert.equal(await missing(), true);
  // A new version can have it. Then it is asked again, and the answer counts.
  version = '2';
  modes = '';
  await bench.findAgents();
  assert.equal(await missing(), false);
  await bench.create('Weather');
  await bench.send('Hello');
  assert.equal(await missing(), false);
});

/** Every new file is refused, as on a full disk. */
function fullDisk() {
  const { open: real } = files;
  files.open = async (file, flags, ...more) => {
    if (flags === 'wx') throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    return real(file, flags, ...more);
  };
  return () => { files.open = real; };
}
const FULL = /^The disk of this computer is full/;

test('a full disk is told in plain words, and nothing is lost by it', async () => {
  const roomy = [];
  let fills = false;
  await open({ validate: async () => { if (fills) roomy.push(fullDisk()); return { ok: true, output: '' }; } });
  try {
    roomy.push(fullDisk());
    // Before it is sent: it can be tried again.
    await bench.send('Hello');
    const [asked, told] = (await bench.view()).entries;
    assert.deepEqual([asked.type, asked.text, told.type, told.kind], ['person', 'Hello', 'trouble', 'disk']);
    assert.match(told.text, FULL);
    // An edit and an undo change nothing.
    await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
    assert.match((await bench.view()).notice, FULL);
    assert.equal(read('strap', 'index.html'), PAGE);
    assert.deepEqual(fs.readdirSync(path.join(project, 'strap')).sort(), ['css', 'index.html']);
    roomy.pop()();
    // In the middle of the work: the agent has the message, so it is not offered again.
    fills = true;
    await bench.setAuto(true);
    const sent = bench.send('Make a lower third');
    await answerAll(sent);
    const { entries, notice } = await bench.view();
    assert.deepEqual([entries.at(-2).type, entries.at(-1).type, entries.at(-1).kind, notice], ['done', 'trouble', undefined, null]);
    assert.match(entries.at(-1).text, FULL);
  } finally { for (const back of roomy.reverse()) back(); }
  // The work gets its own name as soon as there is room again.
  fills = false;
  await bench.send('Hello again');
  const { undo, entries } = await bench.view();
  assert.equal(undo, 'Make a lower third');
  assert.equal(entries.some(({ type }) => type === 'noticed'), false);
});

test('a message that waits is not lost when it cannot be kept', async () => {
  await open();
  const sent = bench.send('Explain in about 10 words');
  await until(async () => (await bench.view()).entries.some(({ type }) => type === 'agent'));
  await bench.send('And then this');
  const back = fullDisk();
  try { await assert.rejects(bench.takeBack((await bench.view()).later[0].id)); } finally { back(); }
  assert.equal((await bench.view()).later.length, 1);
  await bench.stop();
  await sent;
});

test('what an agent did before a power cut is there again, with its step and its check', async () => {
  const id = await open();
  const sent = bench.send('Touch the lower third and wait');
  sent.catch(() => {});
  const cut = bench;
  others.push(cut);
  fs.mkdirSync(path.join(project, 'lower-third'), { recursive: true });
  fs.writeFileSync(path.join(project, 'lower-third', 'strap.html'), PAGE);
  await until(async () => { const { waiting } = await cut.view(); if (waiting.length) cut.answer(waiting[0], 'allow'); return read('lower-third', 'strap.html').includes('touched'); });
  // The same folders in a new Creator, while the first one never ended.
  bench = make();
  await bench.findAgents();
  await bench.open(id);
  await bench.settled();
  const { entries, undo, state } = await bench.view();
  const last = entries.at(-1);
  assert.deepEqual([last.type, last.end, last.agent, last.changed, state, undo], ['done', 'interrupted', 'stand-in', ['lower-third'], 'idle', 'Touch the lower third and wait']);
  assert.ok(checked.includes('lower-third'));
  // The agent goes on in the same conversation, and hears how it ended.
  await bench.send('Go on with it.');
  const heard = JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8'));
  assert.match(heard.at(-2), /closed in the middle of your last answer.*lower-third\/strap\.html/);
  assert.equal((await bench.view()).entries.some(({ type }) => type === 'forgot'), false);
  // Said once.
  await bench.close();
  await bench.open(id);
  assert.equal((await bench.view()).entries.filter(({ end }) => end === 'interrupted').length, 1);
});

test('an agent that tells nothing is seen, unless one of its steps still runs', async () => {
  await open();
  assert.equal((await bench.view()).quiet, null);
  const silent = bench.send('Explain in about 10 words');
  await until(async () => (await bench.view()).entries.some(({ type }) => type === 'agent'));
  const since = (await bench.view()).quiet;
  assert.ok(since > Date.now() - 5000);
  await wait(100);
  assert.equal((await bench.view()).quiet, since);
  await bench.stop();
  await silent;
  const busy = bench.send('Work without a word');
  await until(() => fs.existsSync(path.join(project, 'second', 'index.html')));
  await until(async () => (await bench.view()).quiet === null);
  await bench.stop();
  await busy;
});

test('a working agent shows how long it works, and which graphic changed last without a word about it', async () => {
  await open();
  assert.deepEqual([(await bench.view()).since, (await bench.view()).latest], [null, null]);
  await bench.send('Make a lower third');
  assert.deepEqual([(await bench.view()).since, (await bench.view()).latest], [null, null]);
  const before = Date.now();
  const silent = bench.send('Explain in about 10 words');
  await until(async () => (await bench.view()).quiet);
  const { since, latest } = await bench.view();
  assert.ok(since >= before && since <= Date.now());
  assert.equal(latest, null);
  fs.writeFileSync(path.join(project, 'lower-third', 'late.css'), 'b { color: red }');
  await until(async () => (await bench.view()).latest);
  const now = await bench.view();
  assert.equal(now.latest.name, 'lower-third');
  assert.ok(now.latest.at >= before);
  // Of several the newest counts, and one inside a graphic comes before one beside them.
  const put = (file, ago) => { const at = path.join(project, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, `<b>${ago}</b>`); fs.utimesSync(at, new Date(), new Date(Date.now() - ago)); };
  put('a-first/index.html', 1500);
  put('lower-third/late.css', 700);
  put('a.txt', 0);
  await until(async () => (await bench.view()).latest.at !== now.latest.at);
  assert.equal((await bench.view()).latest.name, 'lower-third');
  // A folder that is away for a moment is looked at again later.
  const { latest: older } = await bench.view();
  // Windows does not let the folder of a running program be moved, so only the reading of it fails here.
  const read = fs.readdirSync;
  let refused = 0;
  fs.readdirSync = (at, ...rest) => { if (at !== project) return read(at, ...rest); refused += 1; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
  try { await wait(5500); } finally { fs.readdirSync = read; }
  assert.ok(refused > 0);
  put('a-first/index.html', 0);
  await until(async () => (await bench.view()).latest.at !== older.at);
  assert.equal((await bench.view()).latest.name, 'a-first');
  // It is no word of the agent, and the time goes on from where it began.
  assert.equal(now.since, since);
  await bench.stop();
  await silent;
  assert.deepEqual([(await bench.view()).since, (await bench.view()).latest], [null, null]);
  // The time in which it waits for the person is not its own.
  const asks = bench.send('Change it and ask');
  const asked = async () => (await bench.view()).waiting[0];
  await until(asked);
  const [first, began] = [await asked(), (await bench.view()).since];
  // What it changed before the question is known at once, and what happens during the wait is not its work.
  const change = (await bench.view()).latest;
  assert.equal(change.name, 'lower-third');
  put('a-first/index.html', 0);
  await wait(300);
  await bench.answer(first, 'allow');
  await until(async () => await asked() && await asked() !== first);
  assert.ok((await bench.view()).since >= began + 300);
  assert.deepEqual((await bench.view()).latest, change);
  await bench.stop();
  await asks;
});

test('each of several agents has a time of its own, and no change of the one before', async () => {
  const third = { ...agent, id: 'third', name: 'Third' };
  const { connect } = make();
  let begins;
  await open({ agents: [agent, third], connect: async (start) => { if (start.agent.id === 'third') begins = await bench.view(); return connect(start); } });
  const asked = async (by) => { await until(async () => { const one = await bench.view(); return one.by === by && one.waiting.length; }); const one = await bench.view(); return { ...one, answer: () => bench.answer(one.waiting[0], 'allow') }; };
  const makers = [{ agent: 'stand-in' }, { agent: 'third' }, { agent: 'third' }];
  const sent = bench.send('A clock, and ask after it', [], makers);
  const first = await asked('stand-in');
  assert.ok(first.latest, 'its change is known');
  await first.answer();
  const second = await asked('third');
  assert.equal(begins.latest, null);
  assert.ok(second.since > first.since);
  await second.answer();
  await sent;
  await bench.undo();
  // The first one's last change came after the last look, and the second did nothing yet.
  const again = bench.send('A clock, and ask before it', [], makers);
  await (await asked('stand-in')).answer();
  const next = await asked('third');
  assert.equal(next.latest, null);
  await next.answer();
  await again;
});

test('Stop counts also in the moment before the agent has the message', async () => {
  await open();
  await bench.send('Hello');
  const sent = bench.send('Explain in about 10 words');
  await until(async () => (await bench.view()).state !== 'idle');
  await bench.stop();
  await sent;
  assert.equal((await bench.view()).entries.at(-1).end, 'stopped');
  // At the very moment that the work begins.
  const session = await AgentSession.start({
    agent: { ...agent, auto: 'review' }, project, mcpServers: [], stopLimit: 500, answer: async () => 'allow',
    start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
    env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'other.json') },
  });
  const turn = session.prompt('Explain in about 10 words', 10_000);
  await session.cancel();
  assert.equal((await turn).end, 'cancelled');
  assert.equal(fs.existsSync(path.join(root, 'other.json')), false);
  await session.close();
});
