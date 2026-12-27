// Projects on disk, and undo of a whole project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { compare, snapshot } from '../src/files.mjs';
import { History } from '../src/history.mjs';
import { folderName, Projects } from '../src/projects.mjs';

let root; let project; let store;
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-undo-')));
  project = path.join(root, 'Campus News');
  store = path.join(root, 'creator', 'history');
  put('strap/index.html', '<b>Maya</b>');
  put('strap/css/template.css', 'b { color: red }');
  put('opening/index.html', '<h1>Campus News</h1>');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const at = (name) => path.join(project, name);
function put(name, text) {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), text);
}
const read = (name) => fs.readFileSync(at(name), 'utf8');
const nothing = { added: [], removed: [], changed: [] };
const isAgain = (before) => assert.deepEqual(compare(before, snapshot(project)), nothing);
const turn = (history, label, work) => history.turn({ label, by: 'claude' }, async () => work());
const kept = () => JSON.parse(fs.readFileSync(path.join(store, 'history.json'), 'utf8'));

test('a turn is one step, with everything that happened in it', async () => {
  const history = await History.open(project, store);
  const before = snapshot(project);
  const { step } = await history.turn({ label: 'Make the strap narrower', by: 'codex' }, async () => {
    put('strap/css/template.css', 'b { color: red; width: 4em }');
    put('clock/index.html', '04:32');
    fs.rmSync(at('opening'), { recursive: true });
    // What `noacg validate` renews after the agent is done.
    put('strap/thumbnail.png', 'new picture');
  });
  const after = snapshot(project);
  assert.deepEqual([step.by, step.label], ['codex', 'Make the strap narrower']);
  assert.deepEqual(step.added.sort(), ['clock/index.html', 'strap/thumbnail.png']);
  assert.deepEqual([step.changed, step.removed], [['strap/css/template.css'], ['opening/index.html']]);

  const undone = await history.undo();
  assert.equal(undone.moved, true);
  assert.equal(undone.step.label, 'Make the strap narrower');
  isAgain(before);
  assert.equal(fs.existsSync(at('clock')), false, 'an emptied folder goes too');
  assert.deepEqual([history.canUndo, history.canRedo], [false, true]);
  assert.equal((await history.redo()).moved, true);
  isAgain(after);
  assert.equal((await history.redo()).moved, false);
});

test('undo and redo go on after a restart', async () => {
  const first = await History.open(project, store);
  const moments = [snapshot(project)];
  for (const text of ['one', 'two', 'three']) {
    await turn(first, text, () => put('strap/index.html', text));
    moments.push(snapshot(project));
  }
  await first.undo();
  const second = await History.open(project, store);
  assert.equal(second.noticed, null);
  isAgain(moments[2]);
  await second.redo();
  isAgain(moments[3]);
  for (const moment of [2, 1, 0]) { await second.undo(); isAgain(moments[moment]); }
  assert.equal((await second.undo()).moved, false);
  assert.deepEqual(second.steps.map(({ label, now }) => [label, now]), [['Start', true], ['one', false], ['two', false], ['three', false]]);
});

test('the packages of a program are not in the undo, and it leaves them where they are', async () => {
  // A step of an earlier build that has them.
  const history = await History.open(project, store);
  await turn(history, 'One', () => { put('strap/index.html', 'one'); put('strap/node_modules/a/index.js', 'a'); put('strap/other/a.js', 'a'); });
  await turn(history, 'Two', () => { put('strap/index.html', 'two'); });
  assert.deepEqual(history.steps[1].added.sort(), ['strap/other/a.js']);
  const file = (hash) => path.join(store, 'objects', hash.slice(0, 2), hash.slice(2));
  for (const { tree } of kept().steps.slice(1)) fs.writeFileSync(file(tree), fs.readFileSync(file(tree), 'utf8').replaceAll('strap/other', 'strap/node_modules'));
  fs.rmSync(at('strap/other'), { recursive: true });
  const again = await History.open(project, store);
  assert.equal(again.noticed, null);
  for (const text of ['one', '<b>Maya</b>']) {
    assert.equal((await again.undo()).moved, true);
    assert.equal(read('strap/index.html'), text);
  }
  assert.equal(read('strap/node_modules/a/index.js'), 'a');
});

test('a turn that changes nothing is no step, and one that fails half-way is', async () => {
  const history = await History.open(project, store);
  assert.equal((await turn(history, 'Only a question', () => {})).step, null);
  assert.equal(kept().pending, null);
  await assert.rejects(turn(history, 'Lost', () => { put('strap/index.html', 'half'); throw new Error('the agent stopped'); }), /the agent stopped/);
  assert.equal(history.steps.at(-1).label, 'Lost');
  await history.undo();
  assert.equal(read('strap/index.html'), '<b>Maya</b>');
});

test('undo does not take away what someone else changed, and says so first', async () => {
  const history = await History.open(project, store);
  await turn(history, 'Agent', () => put('strap/index.html', 'by the agent'));
  put('strap/css/template.css', 'by hand, in another program');
  const first = await history.undo();
  assert.deepEqual(first, { moved: false, noticed: { added: [], removed: [], changed: ['strap/css/template.css'] }, step: null });
  assert.equal(read('strap/css/template.css'), 'by hand, in another program');
  assert.equal(read('strap/index.html'), 'by the agent');
  assert.deepEqual(history.steps.map(({ by }) => by), ['start', 'claude', 'other']);
  await history.undo();
  assert.equal(read('strap/css/template.css'), 'b { color: red }');
  await history.redo();
  assert.equal(read('strap/css/template.css'), 'by hand, in another program');
});

test('a change by someone else is a step of its own before a turn, and after a restart', async () => {
  const history = await History.open(project, store);
  put('notes.txt', 'mine');
  const { noticed, step } = await turn(history, 'Agent', () => put('strap/index.html', 'new'));
  assert.deepEqual([noticed.added, step.changed, step.added], [['notes.txt'], ['strap/index.html'], []]);
  put('strap/index.html', 'changed while Creator was closed');
  const next = await History.open(project, store);
  assert.deepEqual(next.noticed.changed, ['strap/index.html']);
  await next.undo();
  assert.equal(read('strap/index.html'), 'new');
});

test('the same size and the same time do not hide a change', async () => {
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(at('strap/index.html'), old, old);
  const history = await History.open(project, store);
  put('strap/index.html', '<b>Lena</b>');
  fs.utimesSync(at('strap/index.html'), old, old);
  assert.deepEqual((await history.notice())?.changed, ['strap/index.html']);
});

test('nothing else runs during a turn', async () => {
  const history = await History.open(project, store);
  await turn(history, 'Agent', async () => {
    assert.equal(history.canUndo, false);
    await assert.rejects(history.undo(), /being changed/);
  });
});

test('Creator stopped during a turn: the turn is still one step', async () => {
  const history = await History.open(project, store);
  let started;
  const running = new Promise((resolve) => { started = resolve; });
  history.turn({ label: 'Cut off', by: 'antigravity' }, () => { put('strap/index.html', 'half'); started(); return new Promise(() => {}); });
  await running;
  const next = await History.open(project, store);
  assert.equal(next.noticed, null);
  assert.deepEqual([next.steps.at(-1).label, next.steps.at(-1).by], ['Cut off', 'antigravity']);
  await next.undo();
  assert.equal(read('strap/index.html'), '<b>Maya</b>');
});

test('Creator stopped during an undo: the next start finishes it and keeps newer work', async () => {
  const history = await History.open(project, store);
  await turn(history, 'Agent', () => { put('strap/index.html', 'new'); put('opening/index.html', 'new'); put('extra.txt', 'new'); });
  // As if it stopped after the first file, and someone wrote another file since.
  put('strap/index.html', '<b>Maya</b>');
  put('opening/index.html', 'by hand since');
  put('strap/.noacg-creator-aa11-0011', 'half a file');
  put('strap/.noacg-creator-notes', 'not of Creator');
  fs.writeFileSync(path.join(store, 'history.json'), JSON.stringify({ ...kept(), pending: { kind: 'move', to: 0, arriving: '.noacg-creator-aa11-' } }));
  const next = await History.open(project, store);
  assert.equal(read('strap/index.html'), '<b>Maya</b>');
  assert.equal(read('opening/index.html'), 'by hand since');
  assert.deepEqual([fs.existsSync(at('extra.txt')), fs.readdirSync(at('strap')).sort()], [false, ['.noacg-creator-notes', 'css', 'index.html']]);
  assert.deepEqual(next.noticed.changed, ['opening/index.html']);
  await next.undo();
  assert.equal(read('opening/index.html'), '<h1>Campus News</h1>');
});

test('an undo that cannot be finished leaves everything as it was', async () => {
  put('aa.txt', 'aa');
  const history = await History.open(project, store);
  await turn(history, 'Agent', () => { put('aa.txt', 'bb'); put('strap/index.html', 'new'); put('extra.txt', 'new'); });
  const before = snapshot(project);
  // Damage Creator's own copy of one file, without changing its size.
  const objects = path.join(store, 'objects');
  const copy = fs.readdirSync(objects, { recursive: true }).map((name) => path.join(objects, name)).find((file) => fs.statSync(file).isFile() && fs.readFileSync(file, 'utf8') === '<b>Maya</b>');
  fs.writeFileSync(copy, '<b>XXXX</b>');
  await assert.rejects(history.undo(), /copy of strap\/index.html is damaged/);
  isAgain(before);
  assert.equal(kept().pending, null);
  fs.rmSync(copy);
  await assert.rejects(history.undo(), /copy of strap\/index.html is missing/);
  isAgain(before);
});

test('undo waits for a file that another program holds, and says so when that does not end', async (t) => {
  const history = await History.open(project, store);
  const before = snapshot(project);
  await turn(history, 'red', () => put('strap/css/template.css', 'b { color: blue }'));
  const after = snapshot(project);
  const { rename } = fs.promises;
  let held = 20;
  t.mock.method(fs.promises, 'rename', async (from, to) => {
    if (to === at('strap/css/template.css') && held > 0) { held -= 1; throw Object.assign(new Error(`EPERM: ${to}`), { code: 'EPERM' }); }
    return rename(from, to);
  });
  assert.equal((await history.undo()).moved, true);
  isAgain(before);
  held = Infinity;
  await assert.rejects(history.redo(), /^Error: Another program is using a file of this project, so nothing was changed/);
  isAgain(before);
  held = 0;
  assert.equal((await history.redo()).moved, true);
  isAgain(after);
});

test('large media goes through without being held in memory, and is stored once', async () => {
  const history = await History.open(project, store);
  const size = 160 * 2 ** 20;
  const part = Buffer.alloc(2 ** 20, 'noacg');
  let most = 0;
  const memory = () => { most = Math.max(most, process.memoryUsage().rss); };
  const before = process.memoryUsage().rss;
  const timer = setInterval(memory, 5);
  await turn(history, 'A film', () => {
    const file = fs.openSync(at('film.mp4'), 'w');
    for (let written = 0; written < size; written += part.length) fs.writeSync(file, part);
    fs.closeSync(file);
  });
  await turn(history, 'The same film again', () => fs.copyFileSync(at('film.mp4'), at('film 2.mp4')));
  await history.undo();
  await history.undo();
  assert.equal(fs.existsSync(at('film.mp4')), false);
  await history.redo();
  memory();
  clearInterval(timer);
  assert.equal(fs.statSync(at('film.mp4')).size, size);
  assert.ok(most - before < size / 2, `${Math.round((most - before) / 2 ** 20)} MB more memory`);
  const stored = fs.readdirSync(store, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0);
  assert.ok(stored < size * 1.1, 'one copy');
});

test('a file becomes a folder, a name changes only its capitals, a read-only file is replaced', async () => {
  put('data', 'a file');
  put('Logo.png', 'old');
  const history = await History.open(project, store);
  const before = snapshot(project);
  await turn(history, 'Agent', () => {
    fs.rmSync(at('data'));
    put('data/list.csv', 'a,b');
    fs.renameSync(at('Logo.png'), at('logo.png'));
    put('strap/index.html', 'locked');
    fs.chmodSync(at('strap/index.html'), 0o444);
  });
  const after = snapshot(project);
  await history.undo();
  isAgain(before);
  await history.redo();
  isAgain(after);
});

test('a link comes back as a link, and nothing is written through one', async () => {
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'index.html'), 'not yours');
  const history = await History.open(project, store);
  await turn(history, 'Agent', () => {
    fs.rmSync(at('strap'), { recursive: true });
    fs.symlinkSync(outside, at('strap'), 'junction');
  });
  await history.undo();
  assert.equal(read('strap/index.html'), '<b>Maya</b>');
  assert.equal(fs.lstatSync(at('strap')).isSymbolicLink(), false);
  await history.redo();
  assert.equal(fs.lstatSync(at('strap')).isSymbolicLink(), true);
  assert.equal(await history.notice(), null);
  assert.equal(fs.readFileSync(path.join(outside, 'index.html'), 'utf8'), 'not yours');
  assert.deepEqual(fs.readdirSync(outside), ['index.html']);
});

test('what the systems and Git write by themselves is no change and stays', async () => {
  const history = await History.open(project, store);
  put('.git/HEAD', 'ref');
  put('strap/Thumbs.db', 'x');
  assert.equal(await history.notice(), null);
  await turn(history, 'Agent', () => put('.claude/settings.json', '{}'));
  await history.undo();
  assert.deepEqual([fs.existsSync(at('.claude')), read('.git/HEAD'), read('strap/Thumbs.db')], [false, 'ref', 'x']);
});

test('only the newest steps are kept, and copies that nothing needs go', async () => {
  let history = await History.open(project, store, { keep: 3 });
  for (const text of ['1', '2', '3', '4', '5']) await turn(history, text, () => put('strap/index.html', `version ${text}`));
  assert.deepEqual(history.steps.map(({ label }) => label), ['3', '4', '5']);
  history = await History.open(project, store, { keep: 3 });
  const texts = fs.readdirSync(path.join(store, 'objects'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
  assert.deepEqual(texts.filter((text) => text.startsWith('version')).sort(), ['version 3', 'version 4', 'version 5']);
  await history.undo();
  await history.undo();
  assert.equal(read('strap/index.html'), 'version 3');
});

test('undo takes only so much space: the oldest steps go, and one step back is always there', async () => {
  const history = await History.open(project, store, { most: 5000 });
  for (const text of ['1', '2', '3', '4', '5']) await turn(history, text, () => put('strap/film.mp4', text.repeat(2000)));
  assert.deepEqual(history.steps.map(({ label }) => label), ['4', '5']);
  await turn(history, 'Large', () => put('strap/film.mp4', 'x'.repeat(20000)));
  assert.deepEqual(history.steps.map(({ label, now }) => [label, now]), [['5', false], ['Large', true]]);
  await history.undo();
  assert.equal(read('strap/film.mp4'), '5'.repeat(2000));
  // What can still be done again is not let go of.
  const next = await History.open(project, store, { most: 5000 });
  assert.deepEqual(next.steps.map(({ label }) => label), ['5', 'Large']);
  await next.redo();
  assert.equal(read('strap/film.mp4').length, 20000);
});

test('a folder or a file that only looks like one of Creator is left alone', async () => {
  put('.noacg-creator-old/index.html', 'mine');
  put('.noacg-creator-plan.txt', 'mine too');
  const history = await History.open(project, store);
  await turn(history, 'Agent', () => put('strap/index.html', 'new'));
  await history.undo();
  assert.deepEqual([read('.noacg-creator-old/index.html'), read('.noacg-creator-plan.txt')], ['mine', 'mine too']);
});

const places = () => new Projects({ data: path.join(root, 'data'), documents: path.join(root, 'home', 'NoaCG Creator'), home: path.join(root, 'home') });

test('projects are made, found again and opened, also after a restart', async () => {
  const one = await places().create('Campus News: Friday?');
  const two = await places().create('Campus News: Friday?');
  assert.deepEqual([path.basename(one.folder), path.basename(two.folder)], ['Campus News Friday', 'Campus News Friday 2']);
  const { history } = await places().open(one.id);
  fs.writeFileSync(path.join(one.folder, 'a.txt'), 'a');
  await history.notice();
  await places().update(one.id, { name: 'Friday', sessions: { claude: 'abc' } });
  const list = await places().list();
  assert.deepEqual(list.map(({ name, missing }) => [name, missing]), [['Friday', false], ['Campus News: Friday?', false]]);
  assert.deepEqual(list[0].sessions, { claude: 'abc' });
  assert.deepEqual(fs.readdirSync(one.folder), ['a.txt'], 'nothing of Creator is in the project');
});

test('a folder that was moved is missing until it is shown, and keeps its undo', async () => {
  const made = await places().create('Show');
  const { history } = await places().open(made.id);
  await history.turn({ label: 'Agent', by: 'claude' }, async () => fs.writeFileSync(path.join(made.folder, 'a.txt'), 'a'));
  const now = path.join(root, 'home', 'elsewhere');
  fs.renameSync(made.folder, now);
  assert.equal((await places().list())[0].missing, true);
  await assert.rejects(places().open(made.id), /is not there/);
  await places().moved(made.id, now);
  const again = await places().open(made.id);
  assert.equal(again.history.noticed, null);
  assert.equal((await places().list())[0].auto, false);
  await again.history.undo();
  assert.deepEqual(fs.readdirSync(now), []);
});

test('a project that comes back to the list is looked at like a new one', async () => {
  const projects = places();
  const outer = path.join(root, 'shows');
  const inner = path.join(outer, 'news');
  fs.mkdirSync(inner, { recursive: true });
  const { id } = await projects.adopt(inner);
  await projects.remove(id);
  await projects.adopt(outer);
  await assert.rejects(projects.adopt(inner), /inside one another/);
});

test('a folder that holds more than a project is refused', async () => {
  const projects = places();
  const { id, folder } = await projects.create('Show');
  assert.equal((await projects.adopt(folder)).id, id);
  fs.mkdirSync(path.join(folder, 'strap'));
  for (const wrong of [root, path.join(root, 'home'), path.dirname(folder), path.join(root, 'data'), path.join(root, 'data', id)]) await assert.rejects(projects.adopt(wrong), /only this project/, wrong);
  await assert.rejects(projects.adopt(path.join(folder, 'strap')), /inside one another/);
  assert.equal((await projects.adopt(project)).name, 'Campus News');
  // The spreadsheets of all projects are kept beside them.
  assert.equal(path.basename((await projects.create('spreadsheets')).folder), 'spreadsheets 2');
  const shared = path.join(projects.documents, 'Spreadsheets');
  fs.mkdirSync(shared, { recursive: true });
  await assert.rejects(projects.adopt(shared), /spreadsheets of all your projects/);
});

test('a folder that is too large is refused before anything of it is copied', async () => {
  const projects = places();
  const large = path.join(root, 'recordings');
  fs.mkdirSync(path.join(large, 'evening'), { recursive: true });
  // It takes no room on the disk.
  fs.writeFileSync(path.join(large, 'evening', 'take.mov'), '');
  fs.truncateSync(path.join(large, 'evening', 'take.mov'), 1024 ** 3 + 1);
  await assert.rejects(projects.adopt(large), /too large/);
  assert.deepEqual(await projects.list(), []);
});

test('a first look that fails leaves no copies', async (t) => {
  const projects = places();
  const { id, folder } = await projects.create('Cut short');
  fs.writeFileSync(path.join(folder, 'a.html'), 'a');
  const store = path.join(projects.data, id, 'history');
  t.mock.method(History, 'open', async () => { fs.mkdirSync(path.join(store, 'objects'), { recursive: true }); throw new Error('The disk is full'); });
  await assert.rejects(projects.open(id), /full/);
  assert.equal(fs.existsSync(store), false);
});

test('names for folders work on every system', () => {
  assert.deepEqual(['CON', 'aux.txt', '  ..', 'Näytös 5/12', 'a.', '???'].map(folderName), ['CON project', 'aux.txt project', 'Untitled', 'Näytös 5 12', 'a', 'Untitled']);
});

test('two changes to what a project remembers do not undo each other', async () => {
  const projects = new Projects({ data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root });
  const { id } = await projects.create('Evening news');
  await Promise.all([projects.update(id, { agent: 'codex' }), projects.update(id, { style: { look: 'Bold' } })]);
  const [about] = await projects.list();
  assert.deepEqual([about.agent, about.style], ['codex', { look: 'Bold' }]);
});
