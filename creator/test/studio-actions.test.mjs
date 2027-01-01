// The window's side of "Add to Playout": what the page may ask, and that nothing is added unseen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { nowShown, panelLook, showCue, wordsOf } from '../app/frames.mjs';
import { studioActions } from '../app/studio.mjs';
import { readRundown, writeRundown } from '../src/show.mjs';
import { beforehand, CHANGED, Studio } from '../src/studio.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-actions-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const project = { id: 'one', name: 'Evening', folder: root };
const bench = {
  project,
  graphics: [{ name: 'strap', title: 'Strap' }, { name: 'clock', title: 'Clock' }],
  graphic(name) { if (!this.graphics.some((one) => one.name === name)) throw new Error('This graphic is not there any more'); return { folder: path.join(root, name) }; },
  step: (label, work) => work({ project }),
  say: () => {},
  view: async () => ({ cannot: [], checks: {}, entries: [], steps: [], agents: [] }),
  marks: async () => ({}),
  rememberFor: async (_id, change) => { Object.assign(project, change); },
};
const rest = { bench, scratch: root, onChange: () => {}, open: () => {}, where: async () => null, command: async () => ({ ok: true, output: '' }) };

test('nothing is added before its plan was seen, and then exactly that', async () => {
  const asked = [];
  const opened = [];
  const studio = { plan: async (what) => { asked.push(what); return { id: 'a1' }; }, add: async (id) => { asked.push(id); if (id !== 'a1') throw new Error('Look at what will be added first.'); return { ok: true, production: 'News', url: 'https://noacg.studio/app#/production/1' }; } };
  const { actions } = studioActions({ ...rest, studio, open: (url) => opened.push(url) });
  await assert.rejects(actions.addtostudio(), /Look at what will be added/);
  await assert.rejects(actions.plan({ graphics: ['../else'], where: { kind: 'new', name: 'News' } }), /not there any more/);
  await actions.plan({ graphics: ['clock', 'strap'], where: { kind: 'new', name: ' News ' }, repeat: 'update' });
  await assert.rejects(actions.addtostudio('a0'), /Look at what/);
  await actions.addtostudio('a1');
  assert.deepEqual(asked, [{ project: root, graphics: ['clock', 'strap'], titles: ['Clock', 'Strap'], all: ['Strap', 'Clock'], production: 'News', upright: false, repeat: 'update' }, 'a0', 'a1']);
  assert.equal(actions.wentlast().last.name, 'News', 'offered the next time');
  actions.openstudio();
  assert.equal(opened.length, 1);
  // Also when the list is opened again later, or in another session.
  const later = studioActions({ ...rest, studio, open: (url) => opened.push(url) });
  assert.deepEqual(later.also().inStudio, { production: 'News' });
  later.actions.openstudio();
  assert.equal(opened.length, 2);
});

test('what Studio calls the graphics is kept, also after half an update', async () => {
  const own = { ...project, id: 'two' };
  const about = (graphics) => ({ about: { production: { id: 'p1', name: 'News', url: 'https://noacg.studio/1' }, graphics } });
  const results = [{ ok: false, error: 'no', done: ['Strap'], left: ['Clock'], ...about({ strap: { id: 'g1' } }) }, { ok: true, production: 'News', url: 'https://noacg.studio/1', ...about({ clock: { id: 'g2' } }) }];
  const { actions } = studioActions({
    ...rest,
    bench: { ...bench, project: own, rememberFor: async (_id, change) => { Object.assign(own, change); } },
    studio: { plan: async () => ({ id: 'a1' }), add: async () => results.shift() },
  });
  for (const ok of [false, true]) {
    await actions.plan({ graphics: ['strap', 'clock'], where: { kind: 'new', name: 'News' } });
    assert.equal((await actions.addtostudio('a1')).ok, ok);
  }
  assert.deepEqual([own.added.id, own.added.graphics], ['p1', { strap: { id: 'g1' }, clock: { id: 'g2' } }]);
});

/** Two graphics, the first with its panel on the screen, and what is asked of Studio. */
function typing({ rundown = null } = {}) {
  const at = fs.mkdtempSync(path.join(root, 'typing-'));
  if (rundown) fs.writeFileSync(path.join(at, 'rundown.json'), JSON.stringify(rundown));
  const it = { asked: [], added: 0, files: { f0: 'Anna', f1: 3 }, action: 'add', isNew: true, on: { data: { f0: 'Anna', f1: 3 } } };
  it.bench = { ...bench, project: { id: 'three', name: 'Points', folder: at }, graphics: [{ name: 'strap', title: 'Strap', origin: 'http://a' }, { name: 'clock', title: 'Clock', origin: 'http://b' }], valuesOf: async () => it.files };
  const was = { was: { f0: 'Anna', f1: 3 }, files: { f0: 'Anna', f1: '3' } };
  const { actions } = studioActions({
    ...rest, bench: it.bench,
    shown: async (name) => (it.silent ? new Promise(() => {}) : name === 'strap' && it.on ? { ...was, ...it.on } : null),
    studio: { plan: async (what) => { it.asked.push(what); return { id: 'a1', ...(what.library && { library: it.library }), plan: { production: { isNew: it.isNew }, cues: it.cues ?? [], graphics: [{ name: 'Strap', action: it.action }] } }; }, add: async () => { it.added += 1; return { ok: true }; } },
  });
  it.actions = actions;
  it.values = (origin, data) => actions.values(origin, { ...was, data });
  it.plan = async () => { const told = await actions.plan({ graphics: ['strap', 'clock'], where: { kind: 'new', name: 'News' } }); return [it.asked.at(-1).typed, told.typed, told.follow]; };
  return it;
}

test('what was typed below a picture goes along, also of a graphic that is not on the screen any more', async () => {
  const it = typing();
  assert.deepEqual(await it.plan(), [undefined, [], undefined]);
  it.on.data = { f0: 'Bo', f1: '3', other: 'x' };
  assert.deepEqual(await it.plan(), [{ Strap: { f0: 'Bo' } }, [], undefined]);
  // One that is there keeps its cues, and the person hears it.
  Object.assign(it, { action: 'update', isNew: false });
  assert.deepEqual((await it.plan())[1], ['Strap']);
  Object.assign(it, { action: 'add', isNew: true, on: null });
  it.values('http://b', { f0: 'Cid', f1: 3 });
  assert.deepEqual((await it.plan())[0], { Clock: { f0: 'Cid' } });
  // The first one is on the screen again, and its panel loads: what it told before counts.
  it.values('http://a', { f0: 'Eve', f1: 3 });
  it.on = { was: undefined, data: { f0: 'Anna', f1: 3 } };
  assert.deepEqual((await it.plan())[0], { Strap: { f0: 'Eve' }, Clock: { f0: 'Cid' } });
  it.on = null;
  // A panel of a project that was closed since, and the same one opened again with new panels.
  it.values('http://old', { f0: 'Dan', f1: 3 });
  it.bench.graphics = it.bench.graphics.map((one) => ({ ...one, origin: `${one.origin}2` }));
  assert.equal((await it.plan())[0], undefined);
});

test('a panel that never answers holds up nothing, and what it told last goes along', async () => {
  const it = typing();
  it.values('http://a', { f0: 'Eve', f1: 3 });
  it.silent = true;
  assert.deepEqual((await it.plan())[0], { Strap: { f0: 'Eve' } });
});

test('what was typed does not go to the person’s own graphics, and they hear it', async () => {
  const it = typing();
  it.on.data = { f0: 'Bo', f1: 3 };
  it.library = { account: 'anna', graphics: ['strap', 'clock'].map((name) => ({ name, title: name === 'strap' ? 'Strap' : 'Clock', version: 'v1' })) };
  const told = await it.actions.plan({ graphics: ['strap', 'clock'], where: { kind: 'library' } });
  assert.deepEqual([it.asked.at(-1).typed, it.asked.at(-1).library, told.typed, told.id], [undefined, true, ['Strap'], 'a1']);
  // One that lies there already does not go, so nothing of it is left behind.
  it.bench.project.library = [{ account: 'anna', graphic: 'strap', version: 'v1', title: 'Strap', at: '2026-12-27T10:00:00Z' }];
  assert.deepEqual((await it.actions.plan({ graphics: ['strap', 'clock'], where: { kind: 'library' } })).typed, []);
});

test('what is typed between the look and the press is looked at first', async () => {
  const it = typing();
  const asked = { graphics: ['strap', 'clock'], where: { kind: 'new', name: 'News' } };
  it.on.data = { f0: 'Bo', f1: 3 };
  const { key, show } = await it.actions.before(asked);
  it.cues = show.rows;
  assert.equal((await it.actions.plan({ ...asked, seen: key })).asSeen, true);
  it.on.data = { f0: 'Cid', f1: 3 };
  const { ok, again, error } = await it.actions.addtostudio('a1');
  assert.deepEqual([ok, again, it.added], [false, true, 0]);
  assert.match(error, /Something changed since you looked/);
  assert.equal((await it.actions.plan({ ...asked, seen: key })).asSeen, false);
  assert.equal((await it.actions.addtostudio('a1')).ok, true);
  assert.equal(it.added, 1);
});

test('a word that changed in the files wins over the one below the picture, on the screen or not', async () => {
  const it = typing();
  it.files = { f0: 'Dora', f1: 3 };
  it.values('http://b', { f0: 'Cid', f1: 4 });
  // Nothing was typed in the first one: its panel has not loaded again yet.
  assert.deepEqual((await it.plan())[0], { Clock: { f1: '4' } });
});

test('a clock that was tried out goes along with the time it was set to, and not running', async () => {
  const it = typing();
  it.files = { f0: '0:00', f1: 3 };
  const say = async (f0) => { it.on = { was: { f0: '0:00', f1: 3 }, files: { f0: '0:00', f1: '3' }, data: { f0, f1: 3 } }; return (await it.plan())[0]; };
  for (const tried of ['0:00@1798402231716/0:00/0:00', '0:18@/0:30/0:00', '0:18@p700/0:30/0:00', '0:00@1798402231716']) assert.equal(await say(tried), undefined, tried);
  assert.deepEqual([await say('45:00@1798402231716/0:00/45:00'), await say('45:00@1798402231716'), await say('mail@home.fi'), await say('5@home')], ['45:00', '45:00', 'mail@home.fi', '5@home'].map((f0) => ({ Strap: { f0 } })));
});

test('a typed value that shared data stands over in a new production is named', async () => {
  const it = typing({ rundown: { cues: [], data: { a: { b: '1' } }, bindings: { Strap: { f1: 'a.b' } } } });
  it.on.data = { f0: 'Bo', f1: 3 };
  assert.equal((await it.plan())[2], undefined);
  it.on.data = { f0: 'Anna', f1: '95' };
  assert.deepEqual((await it.plan())[2], ['Strap']);
  it.isNew = false;
  assert.equal((await it.plan())[2], undefined);
});

test('a set is planned also when only one of its graphics is on the screen', async () => {
  const { actions } = studioActions({ ...rest, shown: () => null, studio: { plan: async () => ({ id: 'a1' }) } });
  assert.deepEqual(await actions.plan({ graphics: ['strap', 'clock'], where: { kind: 'new', name: 'News' } }), { id: 'a1', typed: [] });
});

test('the order is kept with the project, from the graphics when nobody arranged them', async () => {
  const cues = [{ graphic: 'Strap', label: 'Strap' }, { graphic: 'Clock', label: 'Clock' }];
  const studio = { plan: async () => ({ id: 'a1', plan: { production: {}, graphics: [], cues } }) };
  const { actions } = studioActions({ ...rest, studio });
  await actions.cue(1, -1);
  assert.equal(await readRundown(root), null, 'not before a plan shows the rows');
  await actions.plan({ graphics: ['strap', 'clock'], where: { kind: 'new', name: 'Next' } });
  await actions.cue(1, -1);
  assert.deepEqual((await readRundown(root)).cues.map((one) => one.label), ['Clock', 'Strap']);
  // The rows on the screen are older than the file now, so nothing moves by them.
  await actions.cue(1, -1);
  assert.deepEqual((await readRundown(root)).cues.map((one) => one.label), ['Clock', 'Strap']);
  // One that came later stands at the end, and can be moved from there.
  const rows = [{ row: 0, graphic: 'Clock', label: 'Clock' }, { row: 1, graphic: 'Strap', label: 'Strap' }, { row: null, graphic: 'Bug', label: 'Bug' }];
  const more = studioActions({ ...rest, bench: { ...bench, graphics: [...bench.graphics, { name: 'bug', title: 'Bug' }] }, studio: { plan: async () => ({ id: 'a1', show: { rows } }) } }).actions;
  await more.plan({ graphics: ['strap', 'clock', 'bug'], where: { kind: 'new', name: 'Next' } });
  await more.cue(2, -1);
  assert.deepEqual((await readRundown(root)).cues.map((one) => one.label), ['Clock', 'Bug', 'Strap']);
  fs.rmSync(path.join(root, 'rundown.json'));
});

test('the button is there only when the command can plan, and the exports go where the person says', async () => {
  const run = [];
  const parts = (output) => ({ ...rest, bench: { ...bench, project: { id: 'one', name: 'Evening', folder: root } }, studio: { onCopy: async (project, graphics, work) => work(graphics.map((name) => path.join('copy', name))) }, where: async (name) => path.join(root, name), command: async (args) => { run.push(args); return { ok: true, output }; } });
  let told = 0;
  const old = studioActions({ ...parts('noacg save'), onChange: () => { told += 1; } });
  const now = studioActions({ ...parts('noacg save --plan'), onChange: () => { told += 1; } });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual([old.also(), now.also(), told], [{ studio: false, unsettled: false, spx: false, drawing: null, making: null, inStudio: null, uprightInStudio: null }, { studio: true, unsettled: false, spx: false, drawing: null, making: null, inStudio: null, uprightInStudio: null }, 1]);
  const both = ['strap', 'clock'];
  await now.actions.pack(both);
  assert.deepEqual(run.slice(2), [['pack', path.join('copy', 'strap'), path.join('copy', 'clock'), '--name', 'Evening', '--out', path.join(root, 'Evening backup.json')]]);
  // A part has another name, so it does not take the place of the whole.
  assert.equal(await now.actions.pack(['clock']), 'Evening (Clock).json');
  await assert.rejects(now.actions.pack([]), /Choose a graphic first/);
  // The order goes along with both kinds of file, and the pins with the backup: SPX has no place for them.
  fs.writeFileSync(path.join(root, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Clock', label: 'Kick-off' }, { clip: { name: 'Opener' }, label: 'Opener' }, { graphic: 'Later', label: 'Later' }, { graphic: 'Strap', label: 'Anna' }], pins: [{ cue: 'Anna' }] }));
  const beside = fs.mkdtempSync(path.join(root, 'beside-'));
  const ordered = studioActions({ ...parts('noacg save'), studio: { onCopy: async (project, graphics, work) => work(graphics, beside) } }).actions;
  const cues = [{ graphic: 'Clock', label: 'Kick-off' }, { graphic: 'Strap', label: 'Anna' }];
  for (const [press, kind, goes] of [[() => ordered.pack(both), [], { cues, pins: [{ cue: 'Anna' }] }], [() => ordered.spx(false, both), ['--for', 'spx'], cues]]) {
    await press();
    assert.deepEqual(run.at(-1).slice(3, -2), ['--name', 'Evening', '--rundown', path.join(beside, 'rundown.json'), ...kind]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), goes);
  }
  fs.rmSync(path.join(root, 'rundown.json'));
  // The picture has what is shown now, not what the files hold.
  await studioActions({ ...parts('noacg save'), shown: async () => ({ data: { f0: 'Aino | Mäki', f1: 3 }, presses: ['next', 'Reveal'] }) }).actions.still('strap');
  assert.deepEqual(run.at(-1), ['screenshot', path.join('copy', 'strap'), '--state', 'onair', '--background', 'transparent', '--data', 'f0=Aino | Mäki', '--data', 'f1=3', '--event', 'next', '--event', 'Reveal', '--out', path.join(root, 'Strap.png')]);
  // Also a cue of the show, while one is on it.
  await studioActions({ ...parts('noacg save'), shown: async () => ({ data: { f0: 'Aino', f1: '3' }, cue: { f0: 'Lina' } }) }).actions.still('strap');
  assert.deepEqual(run.at(-1).slice(6, -2), ['--data', 'f0=Lina', '--data', 'f1=3']);
  assert.equal(await studioActions(rest).actions.zip('ograf', ['strap']), false, 'nothing without a place');
});

test('a row that is still typed goes along to Studio, but is not in the picture that is saved', async () => {
  const log = { data: { f0: 'Bo' }, typed: { f0: 'Bob' }, sent: [] };
  const from = { was: { f0: 'Anna' }, files: { f0: 'Anna' } };
  const now = new Function('localStorage', 'GRAPHICS', 'window', `return ${nowShown()}`)({ getItem: () => JSON.stringify(log) }, [{ channel: 'strap' }], { creatorFrom: from });
  const it = typing();
  Object.assign(it.on, now);
  assert.deepEqual((await it.plan())[0], { Strap: { f0: 'Bob' } });
  const run = [];
  await studioActions({ ...rest, shown: async () => now, where: async (name) => path.join(root, name), studio: { onCopy: (project, names, work) => work(names) }, command: async (args) => { run.push(args); return { ok: true, output: '' }; } }).actions.still('strap');
  assert.ok(run.at(-1).includes('f0=Bo'));
});

test('what is typed after Clear all goes along to Studio, as the panel tells it, but is not in the picture that is saved', async () => {
  // The log of such a panel knows only what was sent. A row that it kept from before does not count any more.
  const log = { data: { f0: 'Bo', f1: '3' }, typed: { f0: 'Old row' }, sent: [] };
  const from = { was: { f0: 'Anna', f1: 3 }, files: { f0: 'Anna', f1: '3' } };
  const now = (typedNow) => new Function('localStorage', 'GRAPHICS', 'window', `return ${nowShown()}`)({ getItem: () => JSON.stringify(log) }, [{ channel: 'strap', typedNow }], { creatorFrom: from });
  const it = typing();
  // One name typed, and a cell that was only cleared.
  Object.assign(it.on, now(() => ({ f0: 'Cy', f1: '' })));
  assert.deepEqual((await it.plan())[0], { Strap: { f0: 'Cy', f1: '' } });
  const run = [];
  await studioActions({ ...rest, shown: async () => it.on, where: async (name) => path.join(root, name), studio: { onCopy: (project, names, work) => work(names) }, command: async (args) => { run.push(args); return { ok: true, output: '' }; } }).actions.still('strap');
  assert.ok(run.at(-1).includes('f0=Bo') && run.at(-1).includes('f1=3'));
  // It has nothing to tell after Update.
  Object.assign(it.on, now(() => ({})));
  assert.deepEqual((await it.plan())[0], { Strap: { f0: 'Bo' } });
});

test('a panel tells what is typed in it before another graphic takes its place, and an older one what its log kept', () => {
  const tells = (typedNow) => {
    const store = { 'noacg-log-strap': JSON.stringify({ data: { f0: 'Bo' }, typed: { f0: 'Row' } }), 'creator-strap': JSON.stringify({ f0: 'Anna' }) };
    const storage = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: () => {} };
    const [heard, said] = [{}, []];
    const page = {
      document: { head: { append: () => {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({}) },
      window: { addEventListener: (kind, run) => { heard[kind] = run; } }, localStorage: storage, sessionStorage: storage,
      GRAPHICS: [{ channel: 'strap', controls: [{ key: 'f0', defaultValue: 'Anna' }], typedNow }],
      BroadcastChannel: class { postMessage() {} }, setInterval: () => {}, parent: { postMessage: (message) => { if (message.creatorValues) said.push(message.creatorValues); } },
    };
    new Function(...Object.keys(page), panelLook({ f0: 'Anna' }))(...Object.values(page));
    heard.click();
    return said.map(({ data }) => data);
  };
  assert.deepEqual(tells(() => ({ f0: 'Cy' })), [{ f0: 'Cy' }]);
  assert.deepEqual(tells(() => ({})), [{ f0: 'Bo' }]);
  assert.deepEqual(tells(undefined), [{ f0: 'Row' }]);
});

test('a first Play that brought nothing on is pressed again when the graphic loads again, and one that worked is not', () => {
  const store = {};
  const storage = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: (key) => { delete store[key]; } };
  let [on, plays, line, tick] = [false, 0, null, null];
  const page = {
    document: { head: { append: () => {} }, body: { classList: { toggle: () => {} } }, querySelector: (what) => (what === '.card.on-air' && on ? {} : null), querySelectorAll: () => [{ textContent: 'Play', click: () => { plays += 1; } }], addEventListener: () => {}, createElement: () => ({}) },
    window: { addEventListener: () => {} }, addEventListener: () => {}, location: { reload: () => {} }, localStorage: storage, sessionStorage: storage,
    GRAPHICS: [{ channel: 'strap', controls: [] }],
    addEventListener: () => {}, BroadcastChannel: class { constructor() { line = this; } postMessage() {} }, setInterval: (work) => { tick = work; }, parent: { postMessage: () => {} },
  };
  new Function(...Object.keys(page), panelLook({}))(...Object.values(page));
  /** A page of the graphic loads, and time goes by. */
  const loads = (ticks) => { line.onmessage({ data: { t: 'graphic-online' } }); line.onmessage({ data: { t: 'state' } }); const before = plays; for (let left = ticks; left; left -= 1) tick(); return plays - before; };
  // Its files are half written: nothing comes on, and it is not pressed for ever.
  assert.equal(loads(100), 4);
  // Whole now, long after that or in the middle of it.
  assert.equal(loads(5) > 0, true);
  for (let left = 11; left; left -= 1) tick();
  const before = plays;
  loads(0);
  for (let left = 5; left; left -= 1) tick();
  assert.equal(plays > before, true);
  on = true;
  for (let left = 20; left; left -= 1) tick();
  assert.equal(store['creator-press'], undefined);
});

test('a cue on the picture goes past the panel, and ends with the next thing that the panel sends', () => {
  const store = { 'noacg-log-strap': JSON.stringify({ seq: 2, data: { f0: 'Typed' }, sent: [{ seq: 1, msg: { t: 'play' } }, { seq: 2, msg: { t: 'next' } }] }), 'creator-strap': JSON.stringify({ f0: 'Anna', f1: 'Anna' }) };
  const storage = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: (key) => { delete store[key]; } };
  const [posted, told, marks] = [[], [], {}];
  let [line, tick] = [null, null];
  const window = { addEventListener: () => {} };
  const page = {
    document: { head: { append: () => {} }, body: { classList: { toggle: (name, on) => { marks[name] = on; } } }, querySelector: (what) => (what === '.card.on-air' ? {} : null), querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({}) },
    window, localStorage: storage, sessionStorage: storage,
    GRAPHICS: [{ channel: 'strap', controls: ['f0', 'f1'].map((key) => ({ key, defaultValue: 'Anna' })), typedNow: () => ({}) }],
    BroadcastChannel: class { constructor() { line = this; } postMessage(message) { posted.push(message); } }, setInterval: (work) => { tick = work; }, parent: { postMessage: (message) => told.push(message) },
  };
  const run = (code) => new Function(...Object.keys(page), `return ${code}`)(...Object.values(page));
  const send = (msg) => { const log = JSON.parse(store['noacg-log-strap']); log.seq += 1; log.sent.push({ seq: log.seq, msg }); store['noacg-log-strap'] = JSON.stringify(log); tick(); };
  const over = () => [marks['creator-cue'], told.splice(0).some(({ creatorBoxes }) => creatorBoxes)];
  assert.equal(run(showCue({ f0: 'Lina' })), false, 'the panel is still loading');
  run(panelLook({ f0: 'Anna' }));
  // A mark from before this page loaded goes.
  assert.equal(told.some(({ creatorBoxes }) => creatorBoxes), true);
  tick();
  const [before] = [store['noacg-log-strap'], posted.splice(0), told.splice(0)];
  assert.equal(run(showCue({ f0: 'Lina' })), true);
  assert.deepEqual(posted.splice(0), [{ t: 'update', data: { f0: 'Lina' } }, { t: 'play' }]);
  // Nothing of it is among the values of the panel, which are the ones that go to Studio.
  tick();
  assert.deepEqual([store['noacg-log-strap'], told, marks['creator-cue']], [before, [], true]);
  const now = run(nowShown());
  assert.deepEqual([now.data, now.cue, now.presses], [{ f0: 'Typed' }, { f0: 'Lina' }, []]);
  send({ t: 'next' });
  send({ t: 'event', event: 'reveal' });
  assert.deepEqual([over(), run(nowShown()).presses], [[true, false], ['next', 'reveal']]);
  // A button and a clock send their own fields alone. The other words of the cue stay on the picture.
  send({ t: 'event', event: 'goal', payload: { f1: '1' } });
  send({ t: 'update', data: { f1: '2' } });
  assert.deepEqual([over(), run(nowShown()).cue], [[true, false], { f0: 'Lina', f1: '2' }]);
  for (const msg of [{ t: 'update', data: { f0: 'Typed', f1: '' } }, { t: 'stop' }, { t: 'play' }]) {
    run(showCue({ f0: 'Lina' }));
    told.length = 0;
    send(msg);
    // The press of Next from before the cue is no part of what is on the picture now.
    const after = run(nowShown());
    assert.deepEqual([over(), 'cue' in after, after.presses], [[false, true], false, []], msg.t);
  }
  // The graphic loaded again, with the values of its panel or of its files.
  run(showCue({ f0: 'Lina' }));
  told.length = 0;
  line.onmessage({ data: { t: 'graphic-online' } });
  assert.deepEqual(over(), [false, true]);
});

test('a cue brings in a graphic without states, also after Stop and once the cue is over', () => {
  const store = { 'noacg-log-strap': JSON.stringify({ seq: 1, data: {}, sent: [{ seq: 1, msg: { t: 'stop' } }] }), 'creator-strap': JSON.stringify({ f0: 'Anna' }) };
  const storage = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = String(value); }, removeItem: (key) => { delete store[key]; } };
  const [marks, pressed, shown] = [{}, [], { document: { readyState: 'complete' } }];
  let [line, tick] = [null, null];
  const page = {
    document: { head: { append: () => {} }, body: { classList: { toggle: (name, on) => { marks[name] = on; } } }, querySelector: () => null, querySelectorAll: (what) => (what === '.actions button' ? ['Play', 'Stop'].map((textContent) => ({ textContent, click: () => pressed.push(textContent) })) : []), addEventListener: () => {}, createElement: () => ({}) },
    window: { addEventListener: () => {} }, localStorage: storage, sessionStorage: storage,
    GRAPHICS: [{ channel: 'strap', stateNames: {}, controls: [{ key: 'f0', defaultValue: 'Anna' }], typedNow: () => ({}) }],
    BroadcastChannel: class { constructor() { line = this; } postMessage() {} }, setInterval: (work) => { tick = work; }, parent: { postMessage: () => {}, length: 1, 0: shown },
  };
  const run = (code) => new Function(...Object.keys(page), `return ${code}`)(...Object.values(page));
  run(panelLook({ f0: 'Anna' }));
  // The first look at the page is the panel's own, for what was on air before.
  tick();
  tick();
  assert.equal(marks['creator-off'], true);
  run(showCue({ f0: 'Lina' }));
  tick();
  assert.equal(marks['creator-off'], false);
  // Its files changed: it comes back by itself, with the values of the boxes.
  delete shown.creatorSeen;
  line.onmessage({ data: { t: 'graphic-online' } });
  tick();
  assert.deepEqual([pressed, marks['creator-off'], marks['creator-cue']], [['Play'], false, false]);
  // The panel alone loads again, while the picture keeps the cue: its own values come on the picture once.
  run(showCue({ f0: 'Lina' }));
  pressed.length = 0;
  page.window = { addEventListener: () => {} };
  run(panelLook({ f0: 'Anna' }));
  for (let at = 0; at < 3; at += 1) tick();
  assert.deepEqual([pressed, 'cue' in run(nowShown())], [['Play'], false]);
});

test('a graphic without states comes on at once, stays on when it loads again, and dims its buttons after Stop', () => {
  const store = {};
  const storage = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: (key) => { delete store[key]; } };
  const pressed = [];
  let [line, tick, off] = [null, null, null];
  const sent = [];
  const button = (textContent, t) => ({ textContent, click: () => { pressed.push(textContent); sent.push({ msg: { t } }); store['noacg-log-table'] = JSON.stringify({ sent }); } });
  const buttons = [button('Play', 'play'), button('Stop', 'stop'), button('Update', 'update')];
  const loaded = () => ({ document: { readyState: 'complete' } });
  const window = { addEventListener: () => {} };
  const parent = { postMessage: () => {}, length: 3, 0: window, get 1() { throw new Error('of another graphic'); }, 2: { document: { readyState: 'loading' } } };
  const page = {
    document: { head: { append: () => {} }, body: { classList: { toggle: (_name, on) => { off = on; } } }, querySelector: () => null, querySelectorAll: () => buttons, addEventListener: () => {}, createElement: () => ({}) },
    window, addEventListener: () => {}, location: { reload: () => {} }, localStorage: storage, sessionStorage: storage, parent,
    GRAPHICS: [{ channel: 'table', controls: [], stateNames: {} }],
    addEventListener: () => {}, BroadcastChannel: class { constructor() { line = this; } postMessage() {} }, setInterval: (work) => { tick = work; },
  };
  const time = (ticks) => { for (let left = ticks; left; left -= 1) tick(); };
  new Function(...Object.keys(page), panelLook({}))(...Object.values(page));
  time(3);
  assert.deepEqual(pressed, [], 'not before its page is there');
  parent[2] = loaded();
  time(4);
  assert.deepEqual([pressed.splice(0), off], [['Play'], false]);
  // Its files changed: the page is a new one, and empty.
  const again = (word) => { parent[2] = loaded(); if (word) store['creator-press'] = word; line.onmessage({ data: { t: 'graphic-online' } }); time(20); return pressed.splice(0); };
  assert.deepEqual([again('Update'), again()], [['Update', 'Play'], ['Play']]);
  buttons[1].click();
  time(1);
  assert.deepEqual([pressed.splice(0), off, again('Update'), off], [['Stop'], true, ['Update'], true]);
  // Its page loads in the moment after Stop.
  buttons[0].click();
  time(1);
  buttons[1].click();
  pressed.length = 0;
  assert.deepEqual(again('Update'), ['Update']);
  // The panel forgets old presses, and a slow page is waited for.
  buttons[0].click();
  time(1);
  store['noacg-log-table'] = JSON.stringify({ sent: [{ msg: { t: 'update' } }] });
  parent[2] = { document: { readyState: 'loading' } };
  store['creator-press'] = 'Update';
  pressed.length = 0;
  line.onmessage({ data: { t: 'graphic-online' } });
  time(30);
  assert.deepEqual(pressed, []);
  parent[2] = loaded();
  time(2);
  assert.deepEqual([pressed, off], [['Update', 'Play'], false]);
});

test('a panel that is still loading says nothing, and makes no fault in its page', () => {
  assert.equal(new Function('localStorage', 'window', `return ${nowShown()}`)({ getItem: () => null }, {}), null);
});

test('for SPX go the graphics of one shape and their cues, in their order', async () => {
  // Not in `root`: another test's Studio still empties that.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-spx-'));
  after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const beside = path.join(folder, 'beside');
  fs.mkdirSync(beside);
  const graphics = [{ name: 'strap', title: 'Strap' }, { name: 'clock', title: 'Clock' }, { name: 'phone', title: 'Phone', width: 1080, height: 1920 }, { name: 'theirs', title: 'Clock', elsewhere: { format: 'spx' } }];
  const all = graphics.map(({ name }) => name);
  const run = [];
  let copies = 'copy';
  let typed = null;
  const { actions, also } = studioActions({ ...rest,
    shown: async (name) => (name === 'strap' ? typed : null),
    bench: { ...bench, graphics, valuesOf: async () => ({ f0: 'Aino' }), project: { id: 'one', name: 'Evening', folder } },
    studio: { onCopy: async (project, names, work) => work(names.map((name) => path.join(copies, name)), beside) },
    where: async (name) => path.join(root, name),
    command: async (args) => { run.push(args); return { ok: true, output: '--plan --for spx' }; } });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(also().spx, true);
  const out = ['--for', 'spx', '--out', path.join(root, 'Evening for SPX.zip')];
  assert.equal(await actions.spx(false, all), 'Evening for SPX.zip');
  assert.deepEqual(run.at(-1), ['pack', path.join('copy', 'strap'), path.join('copy', 'clock'), '--name', 'Evening', ...out], 'nobody arranged them');
  const cues = [{ graphic: 'Clock', label: 'Now' }, { label: 'Camera 2', osc: { device: 'Camera', address: '/2' } }, { graphic: 'Phone', label: 'Phone' }, { graphic: 'Strap', label: 'Host', values: { f0: 'Aino' } }, { graphic: 'Table', label: 'Not made yet' }];
  fs.writeFileSync(path.join(folder, 'rundown.json'), JSON.stringify({ cues, pins: [{ cue: 'Host' }] }));
  await actions.spx(false, all);
  assert.deepEqual(run.at(-1).slice(3), ['--name', 'Evening', '--rundown', path.join(beside, 'rundown.json'), ...out]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), [cues[0], cues[3]]);
  // A word that was typed below the picture goes along, as to Studio.
  typed = { data: { f0: 'Bo' }, was: { f0: 'Aino' }, files: { f0: 'Aino' } };
  await actions.spx(false, all);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), [cues[0], { ...cues[3], values: { f0: 'Bo' } }]);
  await actions.spx(true, all);
  assert.deepEqual(run.at(-1).slice(1, 2), [path.join('copy', 'phone')]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), [cues[2]]);
  // Its pin is of the other shape.
  assert.deepEqual([await actions.behind(false, all), await actions.behind(true, all), await actions.behind(null, all), await actions.behind(null, ['clock'])], [['the cues of “Table”', 'pins', 'device cues'], ['the cues of “Table”', 'device cues'], ['the cues of “Table”', 'device cues'], []]);
  // The layers of a template set go into both files.
  const { marked } = await import('../src/layers.mjs');
  for (const name of ['strap', 'clock']) { fs.mkdirSync(path.join(root, 'copies', name), { recursive: true }); fs.writeFileSync(path.join(root, 'copies', name, 'index.html'), marked('<head></head>', { set: 'basics', layer: 20, shared: true }, name)); }
  copies = path.join(root, 'copies');
  await actions.spx(false, all);
  assert.deepEqual(run.at(-1).slice(3, 7), ['--name', 'Evening', '--layer', '20,20']);
  // And so does what the running order says of them, in the order that they go in.
  fs.writeFileSync(path.join(folder, 'rundown.json'), JSON.stringify({ cues, stays: { Strap: true } }));
  await actions.spx(false, all);
  assert.deepEqual(run.at(-1).slice(1, 7).map((one) => path.basename(one)), ['strap', 'clock', '--name', 'Evening', '--layer', '21,20']);
  assert.equal('stays' in JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), false);
});

test('a graphic that is the project itself or lies deeper in it is found, and its show stays with its project', async () => {
  const kept = [];
  let done;
  let sent;
  const begun = new Promise((resolve) => { sent = resolve; });
  const own = { ...bench, project: { ...project }, graphics: [{ name: '.', title: 'Bug' }, { name: 'more/strap', title: 'Strap' }], rememberFor: async (...what) => { kept.push(what); } };
  const asked = [];
  const studio = { plan: async (what) => { asked.push(what); return { id: 'a1' }; }, add: () => { return new Promise((resolve) => { done = () => resolve({ ok: true, production: 'News', url: 'https://noacg.studio' }); sent(); }); } };
  const { actions } = studioActions({ ...rest, bench: own, studio });
  await actions.plan({ graphics: ['.', 'more/strap'], where: { kind: 'new', name: 'News' } });
  const adding = actions.addtostudio('a1');
  assert.deepEqual(asked[0].graphics, ['.', 'more/strap']);
  await begun;
  own.project = { id: 'two', name: 'Sports', folder: root };
  await assert.rejects(actions.addtostudio('a1'), /Look at what/, 'a plan belongs to its project');
  done();
  await adding;
  assert.deepEqual([kept, own.project.production], [[['one', { production: 'News', page: 'https://noacg.studio', added: null, named: [], rundowns: {} }]], undefined]);
});

test('wide and upright graphics go to a production each', async () => {
  const shapes = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-shapes-'));
  after(() => fs.rmSync(shapes, { recursive: true, force: true }));
  const asked = [];
  const own = { ...bench, project: { id: 'two', name: 'Evening', folder: shapes, production: 'News', page: 'https://noacg.studio/1' }, graphics: [{ name: 'strap', title: 'Strap', width: 1920, height: 1080 }, { name: 'tall', title: 'Strap upright', width: 1080, height: 1920 }, { name: 'clock', title: 'Clock', width: 1920, height: 1080 }] };
  own.step = (label, work) => work({ project: own.project });
  own.rememberFor = async (_id, change) => { Object.assign(own.project, change); };
  const studio = { plan: async (what) => { asked.push(what); return { id: 'a1' }; }, add: async () => ({ ok: true, production: 'Phones', url: 'https://noacg.studio/2' }) };
  const { actions, also } = studioActions({ ...rest, bench: own, studio });
  await assert.rejects(actions.plan({ graphics: ['strap', 'tall'], where: { kind: 'new', name: 'News' } }), /rundown of their own/);
  assert.match((await actions.plan({ graphics: ['tall'], where: { kind: 'new', name: 'News' } })).error, /“News” holds the wide graphics/);
  await assert.rejects(actions.addtostudio('a1'), /Look at what/);
  assert.equal(actions.wentlast(true).last, null);
  await actions.plan({ graphics: ['tall'], where: { kind: 'new', name: 'Phones' } });
  assert.deepEqual(asked, [{ project: own.project.folder, graphics: ['tall'], titles: ['Strap upright'], all: ['Strap', 'Strap upright', 'Clock'], production: 'Phones', upright: true }]);
  await actions.addtostudio('a1');
  assert.deepEqual([false, true].map((upright) => actions.wentlast(upright).last.name), ['News', 'Phones']);
  assert.deepEqual([also().inStudio, also().uprightInStudio], [{ production: 'News' }, { production: 'Phones' }]);
});

/** A project of its own with a show, and a Studio that says what it is told to. */
function set(rundown, { graphics = [{ name: 'strap', title: 'Strap' }, { name: 'clock', title: 'Clock' }, { name: 'goal', title: 'Goal' }], view = {}, more = {}, studio = {} } = {}) {
  const folder = fs.mkdtempSync(path.join(root, 'show-'));
  if (rundown) fs.writeFileSync(path.join(folder, 'rundown.json'), JSON.stringify(rundown));
  const asked = [];
  const kept = [];
  const own = {
    ...bench, graphics, project: { id: 'show', name: 'Evening', folder, ...more },
    view: async () => ({ cannot: [], checks: {}, entries: [], steps: [], agents: [], ...view }), marks: async () => ({ goal: 'm1' }),
    keepChecks: async (results, marks) => { kept.push([results, marks]); view.checks = Object.fromEntries(results.map(({ graphic }) => [graphic, 'fault'])); },
  };
  own.step = (label, work) => work({ project: own.project });
  own.rememberFor = async (_id, change) => { Object.assign(own.project, change); };
  const heard = { count: 0 };
  const { actions, also } = studioActions({ ...rest, onChange: () => { heard.count += 1; }, bench: own, studio: { plan: async (what) => { asked.push(what); return { id: 'a1' }; }, ...studio } });
  const all = graphics.map(({ name }) => name);
  return { actions, also, heard, asked, kept, own, folder, plan: (extra) => actions.plan({ graphics: all, where: { kind: 'new', name: 'News' }, ...extra }) };
}
const row = (graphic, label = graphic) => ({ graphic, label });
const SHOW = { cues: [row('Strap', 'Anna'), row('Goal'), { label: 'Goal light', osc: { device: 'Desk', address: '/goal' } }, row('Clock'), row('Table')], folders: [{ name: 'Goal moment', cues: ['Goal', 'Goal light'] }], devices: [{ name: 'Desk' }] };

test('what is not made, cannot be shown or has a fault is named first, and nothing goes without a choice', async () => {
  const { plan, asked } = set(SHOW, { view: { checks: { goal: 'fault' }, cannot: [{ name: 'broken-one', why: 'x' }] } });
  const { held, id } = await plan();
  assert.equal(id, null);
  assert.deepEqual(held.list, [{ title: 'Table', why: 'missing' }, { title: 'broken-one', why: 'broken' }, { title: 'Goal', why: 'fault' }]);
  assert.deepEqual([held.goes, held.later, held.torn], [true, true, [{ name: 'Goal moment', without: ['Goal'] }]]);
  assert.equal(held.repair, 'The graphic “broken-one” cannot be shown. Repair it.\nThe check found something in “Goal”. Repair it.');
  assert.equal(asked.length, 0);
  assert.ok((await plan({ without: 'something else' })).held, 'only what the person saw');
  const told = await plan({ without: held.key });
  assert.deepEqual([told.without, asked[0].graphics, asked[0].all], [['Table', 'broken-one', 'Goal'], ['strap', 'clock'], ['Strap', 'Clock', 'Goal']]);
  // With nothing broken the rest can be made, and a project without a running order is held back by its faults alone.
  const { held: rest } = await set(SHOW).plan();
  assert.match(rest.make, /^Make the rest: “Table”\./);
  assert.deepEqual((await set(null, { view: { checks: { goal: 'fault' } } }).plan()).held.list.map(({ title }) => title), ['Goal']);
  assert.equal((await set(null, { graphics: [{ name: 'goal', title: 'Goal' }], view: { checks: { goal: 'fault' } } }).plan()).held.goes, false);
  assert.equal((await set(null, { view: { checks: { goal: 'owed' } } }).plan()).id, 'a1', 'the save checks it');
});

test('what an agent left in the middle is named before the press, and goes all the same', async () => {
  const entries = [
    { type: 'done', agent: 'codex', end: 'end_turn', changed: ['strap', 'clock', 'goal'], kept: 'b' },
    { type: 'done', agent: 'codex', end: 'stopped', changed: ['strap'], kept: 'c' },
    { type: 'done', agent: 'codex', end: 'failed', changed: ['clock'], kept: 'd' },
    { type: 'done', agent: 'codex', end: 'stopped', changed: ['goal'], kept: 'e' },
  ];
  const view = { entries, steps: ['a', 'b', 'c', 'd'], agents: [{ id: 'codex', name: 'Codex' }] };
  const one = set(null, { view, studio: { plan: async (what) => (what.library ? { id: 'a1', library: { account: 'x', graphics: [{ name: 'strap', title: 'Strap', version: '1' }] } } : { id: 'a1', plan: { production: { isNew: true }, graphics: [], cues: [] }, show: beforehand(null, what) }) } });
  const names = { graphics: ['strap', 'clock', 'goal'] };
  const asked = { ...names, where: { kind: 'new', name: 'News' } };
  const short = [{ title: 'Strap', why: 'It was stopped' }, { title: 'Clock', why: 'Codex stopped before the end' }];
  const told = await one.actions.before(asked);
  assert.deepEqual(told.short, short, 'and not the one whose message was undone');
  const plan = await one.plan({ seen: told.key });
  assert.deepEqual([plan.id, plan.short, plan.asSeen], ['a1', short, true], 'one press is enough for what stood above it');
  assert.deepEqual((await one.actions.plan({ ...names, where: { kind: 'library' } })).short, short);
  // One more is stopped between the list and the press.
  view.steps.push('e');
  assert.equal((await one.plan({ seen: told.key })).asSeen, false);
  // Finished by a later message.
  entries.push({ type: 'done', agent: 'codex', end: 'end_turn', changed: ['strap', 'clock', 'goal'], kept: 'e' });
  assert.equal((await one.actions.before(asked)).short, undefined);
});

test('the list before the press comes from this computer, and only an answer that says the same is as seen', async () => {
  const cues = [SHOW.cues[0], SHOW.cues[1], SHOW.cues[2], SHOW.cues[3]];
  const file = { ...SHOW, cues };
  let answer = {};
  let onPlan = () => {};
  const one = set(file, { studio: { plan: async (what) => { one.asked.push(what); onPlan(); return { id: 'a1', plan: { production: { isNew: true }, graphics: [], cues: [] }, show: beforehand(await readRundown(one.folder), what), ...answer }; } } });
  const asked = { graphics: ['strap', 'clock', 'goal'], where: { kind: 'new', name: 'News' } };
  const { show, key } = await one.actions.before(asked);
  assert.deepEqual([show.rows.map(({ label, needs }) => [label, needs]), one.asked.length], [[['Anna', undefined], ['Goal', undefined], ['Goal light', 'approval'], ['Clock', undefined]], 0]);
  assert.match(show.rows[2].take, /goal/);
  await assert.rejects(one.actions.addtostudio('a1'), /Look at what will be added first/);
  assert.equal((await one.plan({ seen: key })).asSeen, true);
  assert.equal((await one.plan()).asSeen, undefined);
  assert.equal((await one.plan({ seen: key, where: { kind: 'new', name: 'Other' } })).asSeen, true, 'the name is typed on beside the list');
  assert.equal((await one.plan({ seen: key, here: true })).asSeen, true, 'they went along anyway');
  // A light that sends something else, a production that is there, and one that Studio reads in another way.
  await writeRundown(one.folder, { ...file, cues: [cues[0], cues[1], { ...cues[2], osc: { device: 'Desk', address: '/other' } }, cues[3]] });
  assert.equal((await one.plan({ seen: key })).asSeen, false);
  // What the list does not say counts too: the words of a cue, a pin, shared values, the files of a graphic.
  for (const other of [{ cues: [{ ...cues[0], values: { f0: 'Other' } }, ...cues.slice(1)] }, { pins: [{ cue: 'Anna' }] }, { data: { x: 1 } }]) {
    await writeRundown(one.folder, { ...file, ...other });
    assert.equal((await one.plan({ seen: key })).asSeen, false, JSON.stringify(other));
  }
  await writeRundown(one.folder, file);
  // Another program can change a graphic while Creator has not heard of it.
  const css = path.join(one.folder, 'strap', 'css', 'template.css');
  fs.mkdirSync(path.dirname(css), { recursive: true });
  fs.writeFileSync(css, 'a {}');
  assert.equal((await one.plan({ seen: key })).asSeen, false);
  const { key: later } = await one.actions.before(asked);
  // What a check renews by itself is no change.
  fs.writeFileSync(path.join(one.folder, 'strap', 'controlpanel.html'), 'x');
  assert.equal((await one.plan({ seen: later })).asSeen, true);
  onPlan = () => fs.writeFileSync(css, 'b {}');
  assert.equal((await one.plan({ seen: later })).asSeen, false, 'also while Studio is asked');
  onPlan = () => {};
  fs.rmSync(path.join(one.folder, 'strap'), { recursive: true });
  assert.equal((await one.plan({ seen: key })).asSeen, true);
  answer = { show: { ...show, rows: show.rows.slice(1) } };
  assert.equal((await one.plan({ seen: key })).asSeen, false);
  for (answer of [{ plan: { production: { isNew: false } } }, { id: null }]) assert.equal((await one.plan({ seen: key })).asSeen, undefined);
  // What is held back and an answer that is missing are told before the press too.
  assert.ok((await set(SHOW).actions.before(asked)).held);
  assert.equal((await set(null, { more: { pending: { called: 'News', what: {} } } }).actions.before(asked)).unconfirmed.production, 'News');
  // Without a running order the rows are compared with the plan.
  const plain = set(null, { studio: { plan: async () => ({ id: 'a1', plan: { production: { isNew: true }, graphics: [], cues: ['Strap', 'Clock', 'Goal'].map((name) => ({ graphic: name, label: name })) } }) } });
  const first = await plain.actions.before({ ...asked, graphics: ['strap', 'clock', 'goal'] });
  assert.equal((await plain.plan({ seen: first.key })).asSeen, true);
  assert.equal((await plain.plan({ seen: first.key, graphics: ['clock', 'strap', 'goal'] })).asSeen, false);
});

test('which graphics stay up is asked for a new rundown only, and one press says it of one graphic', async () => {
  const asked = { graphics: ['strap', 'clock', 'goal'], where: { kind: 'new', name: 'News' } };
  const show = { ...SHOW, cues: SHOW.cues.slice(0, 4) };
  const one = set(show);
  const on = async () => (await one.actions.before(asked)).stays.filter((graphic) => graphic.on).map(({ title }) => title);
  assert.deepEqual(await on(), ['Strap', 'Clock', 'Goal'], 'as Studio has always done it');
  await one.actions.stays('Clock', false);
  assert.deepEqual((await readRundown(one.folder)).stays, { Strap: true, Clock: false, Goal: true });
  assert.deepEqual((await readRundown(one.folder)).cues, show.cues);
  assert.deepEqual(await on(), ['Strap', 'Goal']);
  await one.actions.stays('Nobody', true);
  await writeRundown(one.folder, { ...show, stays: {} });
  await one.actions.stays('Strap', true);
  assert.deepEqual((await readRundown(one.folder)).stays, {}, 'the file is another one than the person saw');
  assert.deepEqual(await on(), []);
  for (const other of [{ graphics: ['strap'] }, { where: { kind: 'old', name: 'News' } }]) assert.equal((await one.actions.before({ ...asked, ...other }).catch(() => ({}))).stays, undefined);
  // Without a running order the first press makes one.
  const plain = set(null);
  await plain.actions.before(asked);
  await plain.actions.stays('Goal', false);
  assert.deepEqual(await readRundown(plain.folder), { cues: [], stays: { Strap: true, Clock: true, Goal: false } });
});

test('an untouched template counts as missing, in its own shape', async () => {
  const graphics = [{ name: 'strap', title: 'Strap', width: 1920, height: 1080 }, { name: 'tall', title: 'Tall', width: 1080, height: 1920 }];
  const one = set({ cues: [row('Strap'), row('Tall')] }, { graphics, view: { show: { tiles: [{ title: 'Strap', name: 'strap', state: 'made' }, { title: 'Tall', name: 'tall', state: 'bare' }] } } });
  assert.equal((await one.actions.plan({ graphics: ['strap'], where: { kind: 'new', name: 'News' } })).id, 'a1');
  assert.deepEqual((await one.actions.plan({ graphics: ['tall'], where: { kind: 'new', name: 'Phones' } })).held.list, [{ title: 'Tall', why: 'missing' }]);
});

test('two graphics with one name, or a row that cannot be used, stop it before any command', async () => {
  const twice = [{ name: 'a', title: 'Goal' }, { name: 'b', title: 'Goal', width: 1080, height: 1920 }];
  const one = set({ cues: [row('Goal')] }, { graphics: twice });
  assert.match((await one.actions.plan({ graphics: ['a'], where: { kind: 'new', name: 'News' } })).error, /Two graphics are called “Goal”/);
  const versions = set({ cues: [row('Goal')] }, { graphics: [{ name: 'goal', title: 'Goal' }, { name: 'goal-version-1', title: 'Goal', width: 1080, height: 1920 }] });
  assert.match((await versions.actions.plan({ graphics: ['goal'], where: { kind: 'new', name: 'News' } })).error, /Two graphics are called “Goal”/, 'versions are graphics like all others');
  // One from elsewhere never goes along, so it is not mixed up with any other.
  const strange = set({ cues: [row('Goal')] }, { graphics: [{ name: 'goal', title: 'Goal' }, { name: 'goal-2', title: 'Goal', elsewhere: { format: 'spx' } }], view: { cannot: [{ name: 'gone', why: 'x', elsewhere: true }] } });
  assert.equal((await strange.actions.plan({ graphics: ['goal'], where: { kind: 'new', name: 'News' } })).id, 'a1');
  const wrong = set({ ...SHOW, cues: [...SHOW.cues, { label: 'Off', osc: { device: 'Desk', address: 'off' } }] });
  const told = await wrong.plan();
  assert.match(told.repair, /Row 6 of rundown\.json \(“Off”\)/);
  assert.equal(wrong.asked.length + one.asked.length, 0);
});

test('a graphic that Studio refuses is held back the next time, with its check kept', async () => {
  let n = 0;
  const one = set(null, { studio: { plan: async () => { n += 1; return n === 1 ? { id: null, error: 'found', refused: ['goal'] } : { id: 'a2' }; }, add: async () => ({ ok: false, error: 'found', refused: ['strap'] }) } });
  const { held, changed } = await one.plan();
  assert.deepEqual([held.list, changed, one.kept], [[{ title: 'Goal', why: 'fault' }], 'found', [[[{ graphic: 'goal', ok: false }], { goal: 'm1' }]]]);
  assert.equal((await one.plan({ without: held.key })).id, 'a2');
  assert.deepEqual(await one.actions.addtostudio('a2'), { ok: false, error: 'found', again: true });
  assert.deepEqual(one.kept[1][0], [{ graphic: 'strap', ok: false }]);
});

test('what a production got adds up, and the equipment stays with the one that took it', async () => {
  const about = (titles, cues, more = {}) => ({ ok: true, production: 'News', url: 'https://studio/x', about: { production: { id: 'p1', name: 'News', url: 'https://studio/x' }, graphics: Object.fromEntries(titles.map((title) => [title.toLowerCase(), { id: title, title }])), sent: { rundown: { cues }, titles }, ...more } });
  const results = [about(['Strap'], [SHOW.cues[0], SHOW.cues[2]], { equipment: true }), about(['Clock'], [SHOW.cues[3]])];
  const { devices, folders } = SHOW;
  results[0].about.sent.rundown.devices = devices;
  const one = set({ cues: SHOW.cues.slice(0, 4), devices, folders }, { studio: { add: async () => results.shift() } });
  await one.plan();
  await one.actions.addtostudio('a1');
  await one.plan();
  assert.deepEqual([one.asked[1].equipment.taken, one.asked[1].sent.p1.cues.length], [{ id: 'p1', name: 'News' }, 2]);
  await one.actions.addtostudio('a1');
  assert.deepEqual([one.own.project.sent.p1.cues.map(({ label }) => label), one.own.project.equipment.id], [['Anna', 'Goal light', 'Clock'], 'p1']);
  // Studio knows a graphic by its name.
  one.own.graphics[0].title = 'Name strap';
  await writeRundown(one.folder, { cues: [row('Name strap')] });
  const renamed = set(null, { graphics: one.own.graphics, more: one.own.project, studio: { plan: async () => ({ id: 'a1', plan: { production: { id: 'p1' }, graphics: [], cues: [] } }) } });
  assert.deepEqual((await renamed.plan({ where: { kind: 'there', id: 'p1' } })).renamed, [{ name: 'strap', title: 'Name strap', before: 'Strap' }]);
  // A text that was replaced, and that one of several cues still says, is named before it goes.
  const old = set({ cues: [{ ...row('Clock', 'One'), values: { f0: 'Sleep' } }, row('Clock', 'Two')] }, { graphics: one.own.graphics, more: { ...one.own.project, folder: undefined, still: [{ title: 'Clock', label: 'One', text: 'Sleep' }] }, studio: { plan: async () => ({ id: 'a1', plan: { production: { id: 'p1' }, graphics: [], cues: [] } }) } });
  old.own.project.folder = old.folder;
  old.own.valuesOf = async () => ({ f0: 'Buses' });
  assert.deepEqual((await old.plan({ where: { kind: 'there', id: 'p1' } })).still, [{ label: 'One', text: 'Sleep' }]);
});

test('while an answer is missing the project adds nothing else, until it is found or a person has looked', async () => {
  const sending = { called: 'News', at: '2027-01-01T00:00:00Z', url: 'https://studio/x', what: { upright: false } };
  const settled = [{ ok: false, unconfirmed: true, error: 'no connection' }, { ok: false, asks: true }];
  const forgot = [];
  const one = set(null, { studio: {
    add: async (_id, keep) => { await keep(sending); return { ok: false, unconfirmed: true, error: 'No answer came.' }; },
    settle: async () => settled.shift(), forget: async (it) => { forgot.push(it); },
  } });
  await one.plan();
  assert.deepEqual((await one.actions.addtostudio('a1')).unconfirmed, { production: 'News', at: sending.at, error: 'No answer came.' });
  assert.equal((await one.plan()).unconfirmed.production, 'News');
  assert.equal(one.asked.length, 1);
  // "Export" opens at NoaCG Studio while that is so.
  assert.deepEqual([one.also().unsettled, one.heard.count > 0], [true, true]);
  one.heard.count = 0;
  assert.equal((await one.actions.settle()).unconfirmed.error, 'no connection');
  assert.equal((await one.actions.settle()).unconfirmed.asks, true);
  assert.deepEqual([one.own.project.pending, one.own.project.production], [sending, undefined]);
  assert.equal((await one.actions.looked(false)).none, true);
  assert.deepEqual([one.own.project.pending, forgot], [null, [sending]]);
  assert.deepEqual([one.also().unsettled, one.heard.count], [false, 1]);
  assert.equal((await one.plan()).id, 'a1');
});

test('an update that waits for its answer is looked at by itself, and a second press sends nothing', async () => {
  let adds = 0;
  const waits = Promise.withResolvers();
  const one = set(null, { more: { pending: { called: 'News', what: { repeat: 'update', upright: false } } }, studio: {
    settle: async () => ({ ok: false, none: true, about: { production: { id: 'p1', name: 'News', url: 'https://studio/x' }, graphics: {} } }),
    add: async () => { adds += 1; await waits.promise; return { ok: true, production: 'News', url: 'https://studio/x' }; },
  } });
  assert.equal((await one.plan()).id, 'a1');
  assert.deepEqual([one.own.project.pending, one.own.project.production], [null, 'News']);
  const [first, second, next] = [one.actions.addtostudio('a1'), one.actions.addtostudio('a1'), one.plan()];
  waits.resolve();
  assert.equal((await first).ok, true);
  assert.equal((await second).ok, true);
  await next;
  assert.deepEqual([adds, one.asked.length], [1, 2]);
});

test('a project that changed after the look gets a new one, with everything that a look asks', async () => {
  const page = (title) => `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ description: title, DataFields: [{ field: 'f0', ftype: 'textfield', title: 'Name' }] })};</script>`;
  for (const [change, says] of [
    [(one) => { one.own.graphics[0].title = 'Name'; }, ({ held }) => assert.deepEqual(held.list, [{ title: 'Strap', why: 'missing' }])],
    [(one) => writeRundown(one.folder, { cues: [row('Strap'), row('Clock'), row('Table')] }), ({ held }) => assert.deepEqual(held.list, [{ title: 'Table', why: 'missing' }])],
    [(one) => writeRundown(one.folder, { cues: [row('Strap', 'An\u202ena'), row('Clock')] }), ({ show }) => assert.ok(!show.rows[0].label.includes('\u202e'), 'a character that turns the text round is shown')],
  ]) {
    const saved = [];
    let one;
    const studio = new Studio({ scratch: path.join(root, 'scratch'), answer: async (args) => {
      if (args[0] !== 'save') return { ok: true, loggedIn: true };
      if (!args.includes('--plan')) saved.push(args);
      const { cues } = await readRundown(one.folder);
      return { ok: true, plan: { production: { isNew: true, name: 'News' }, graphics: ['Strap', 'Clock'].map((name) => ({ name, poolName: name, action: 'add' })), cues: cues.map(({ graphic, label }) => ({ graphic, label })) } };
    } });
    one = set({ cues: [row('Strap'), row('Clock')] }, { graphics: [{ name: 'strap', title: 'Strap' }, { name: 'clock', title: 'Clock' }], studio: { plan: (what) => studio.plan(what), add: (...all) => studio.add(...all) } });
    for (const { name, title } of one.own.graphics) { fs.mkdirSync(path.join(one.folder, name)); fs.writeFileSync(path.join(one.folder, name, 'index.html'), page(title)); }
    const { id } = await one.plan();
    assert.ok(id);
    fs.appendFileSync(path.join(one.folder, 'strap', 'index.html'), '<!-- -->');
    await change(one);
    const told = await one.actions.addtostudio(id);
    assert.deepEqual([told, saved], [{ ok: false, error: CHANGED, again: true }, []]);
    says(await one.plan());
  }
});

test('an adding that ends after its project was closed is kept with that project, and nothing waits', async () => {
  const sending = { called: 'News', at: '2027-01-01T00:00:00Z', what: { upright: false } };
  for (const [result, pending] of [
    [{ ok: true, production: 'News', url: 'https://studio/x' }, null],
    [{ ok: false, error: 'no' }, null],
    [{ ok: false, unconfirmed: true, error: 'No answer came.' }, sending],
  ]) {
    const meta = { id: 'show' };
    const one = set(null, { studio: { add: async (_id, keep) => { one.own.project = null; await keep(sending); return result; } } });
    one.own.rememberFor = async (id, change) => { assert.equal(id, 'show'); Object.assign(meta, change); };
    await one.plan();
    const told = await one.actions.addtostudio('a1');
    assert.deepEqual([meta.pending, told.unconfirmed?.production], [pending, pending ? 'News' : undefined]);
  }
});

test('one that cannot be shown may be the wide one, so upright ones do not take the equipment', async () => {
  const graphics = [{ name: 'tall', title: 'Tall', width: 1080, height: 1920 }];
  const one = set({ cues: [row('Tall')] }, { graphics, view: { cannot: [{ name: 'wide', why: 'x' }] } });
  await one.plan({ without: (await one.plan()).held.key });
  assert.equal(one.asked[0].equipment.hasWide, true);
});

test('a stinger is offered for a transition, one at a time, and can be stopped', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-sting-'));
  after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const [name, type] of [['wipe', 'transition'], ['swoosh', 'transition'], ['strap', 'lower-third']]) {
    fs.mkdirSync(path.join(folder, name));
    fs.writeFileSync(path.join(folder, name, 'x.ograf.json'), JSON.stringify({ v_noacg: { type }, renderRequirements: [{ frameRate: { ideal: 25 } }] }));
  }
  const show = { id: 'three', name: 'Evening', folder };
  const size = { width: 1920, height: 1080 };
  const drawn = [];
  let next;
  let picked = '/sounds/whoosh.wav';
  const parts = (output) => ({
    ...rest,
    bench: { ...bench, project: show, graphics: [{ name: 'wipe', title: 'Wipe', ...size }, { name: 'swoosh', title: 'Swoosh', ...size }, { name: 'strap', title: 'Strap', ...size }, { name: 'theirs', title: 'Theirs', elsewhere: { format: 'ograf' }, ...size }], graphic: (name) => ({ folder: path.join(folder, name === 'theirs' ? 'wipe' : name) }), valuesOf: async () => ({ f0: 'x' }), rememberFor: async (_id, change) => { Object.assign(show, change); } },
    studio: { onCopy: async (_project, [name], work) => work([path.join('copy', name)], 'beside') },
    where: async (name) => path.join(root, name), sound: async () => picked, shown: async () => ({ data: { f0: 'GOAL', gone: 'x' }, presses: [] }),
    command: async () => ({ ok: true, output }),
    draw: async (what, how) => { drawn.push(what); how.onFrames(50); return next(how); },
  });
  const settled = () => new Promise((resolve) => { setImmediate(resolve); });
  const old = studioActions(parts('noacg save --plan'));
  const { actions, also } = studioActions(parts('  save --plan\n  stinger <dir|zip> [--for obs]'));
  await settled();
  assert.equal(await old.actions.stings('wipe'), null, 'not with a command that cannot make one');
  assert.equal(await actions.stings('strap'), null, 'not for a graphic that hides no cut');
  assert.equal(await actions.stings('theirs'), null, 'not for one that was made elsewhere');
  const { programs, ...first } = await actions.stings('wipe');
  assert.deepEqual([programs.map(({ name }) => name), first], [['OBS', 'CasparCG'], { program: 'obs', rate: '25', sound: null }]);

  assert.equal(await actions.stingersound('wipe', true), 'whoosh.wav', 'the page hears the name and never the place');
  next = async () => {
    assert.deepEqual(also().drawing, { project: 'three', graphic: 'wipe', title: 'Wipe', frames: 50 });
    await assert.rejects(actions.stinger('wipe', 'obs', '50'), /being drawn already/);
    return { ok: true, setup: ['OBS: do this'], notes: [] };
  };
  assert.deepEqual(await actions.stinger('wipe', 'casparcg', '50i'), { saved: 'Wipe.mov', setup: ['OBS: do this'], notes: [] });
  // Only the fields that the graphic has: the command refuses any other.
  assert.deepEqual(drawn[0], { folder: path.join('copy', 'wipe'), beside: 'beside', file: path.join(root, 'Wipe.mov'), size, program: 'casparcg', rate: '50i', sound: '/sounds/whoosh.wav', data: { f0: 'GOAL' } });
  assert.equal(also().drawing, null);
  const { program, rate, sound } = await actions.stings('wipe');
  assert.deepEqual([program, rate, sound], ['casparcg', '50i', 'whoosh.wav'], 'the show runs at the same the next time');
  assert.equal(await actions.stingersound('wipe', false), null);

  // The agent made a sound: it is offered by itself, but not over what the person said.
  const made = path.join(folder, 'wipe', 'agent.wav');
  fs.writeFileSync(made, 'x');
  assert.equal((await actions.stings('wipe')).sound, null, 'the person took the sound away');
  assert.equal((await actions.stings('swoosh')).sound, null);
  assert.equal((await actions.stings('wipe')).sound, null, 'also after a look at another transition');
  const later = studioActions(parts('  stinger <dir|zip>')).actions;
  await settled();
  assert.equal((await later.stings('wipe')).sound, 'agent.wav');
  next = async () => ({ ok: true, setup: [], notes: [] });
  await later.stinger('wipe', 'obs', '50');
  assert.equal(drawn.at(-1).sound, made, 'what the list showed is in the movie');
  picked = null;
  assert.equal(await later.stingersound('swoosh', true), null);
  fs.writeFileSync(path.join(folder, 'swoosh', 'late.wav'), 'x');
  assert.equal((await later.stings('swoosh')).sound, 'late.wav', 'closing the list of files chooses nothing');
  picked = '/sounds/whoosh.wav';
  await later.stingersound('wipe', true);
  await later.stings('swoosh');
  assert.equal((await later.stings('wipe')).sound, 'whoosh.wav', 'the person’s own choice stays');
  fs.rmSync(made);

  next = async ({ signal }) => { actions.stopstinger(); return signal.aborted ? { ok: false, stopped: true, errors: [] } : { ok: false, errors: ['not stopped'] }; };
  assert.equal(await actions.stinger('wipe', 'obs', '50'), null);
  assert.equal(also().drawing, null);

  // A save window that gives the name as it was typed.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-sting-out-'));
  after(() => fs.rmSync(out, { recursive: true, force: true }));
  let place = path.join(out, 'My sting');
  const typed = studioActions({ ...parts('  stinger <dir|zip>'), where: async () => place });
  next = async () => ({ ok: true, setup: [], notes: [] });
  assert.equal((await typed.actions.stinger('wipe', 'obs', '50')).saved, 'My sting.mov');
  fs.writeFileSync(path.join(out, 'My sting.mov'), 'earlier');
  await assert.rejects(typed.actions.stinger('wipe', 'obs', '50'), /is there already/);

  // Never in the project: it would go along with every later copy of the graphic.
  fs.symlinkSync(path.join(folder, 'wipe'), path.join(out, 'link'), 'junction');
  drawn.length = 0;
  for (place of [path.join(folder, 'Wipe.mov'), path.join(folder, 'wipe', 'Wipe.mov'), path.join(out, 'link', 'Wipe.mov')]) {
    await assert.rejects(typed.actions.stinger('wipe', 'obs', '50'), /outside the project/, place);
  }
  assert.equal(drawn.length, 0);
  // A folder beside it whose name only begins like it is another place.
  place = path.join(`${folder}-movies`, 'Wipe.mov');
  assert.equal((await typed.actions.stinger('wipe', 'obs', '50')).saved, 'Wipe.mov');
});

test('what a person typed in a panel is known from what a button made, and comes back where the files still fit', () => {
  const store = {};
  const storage = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: (key) => { delete store[key]; } };
  const log = 'noacg-log-bug';
  let [typed, said, runs, loads] = [{}, [], {}, 0];
  const send = (data) => { store[log] = JSON.stringify({ data: { ...JSON.parse(store[log] ?? '{}').data, ...data } }); typed = {}; };
  const files = { name: 'Anna', score: '0', clock: '10:00' };
  /** The panel loads, once more when it asks for it. */
  const load = (from, kept) => {
    [runs, said] = [{}, []];
    const window = { addEventListener: (kind, run, first) => { (runs[kind] ??= [])[first ? 'unshift' : 'push'](run); } };
    let [gone, again] = [null, false];
    const page = {
      document: { head: { append: () => {} }, body: { classList: { toggle: () => {} } }, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({}) },
      window, addEventListener: (_kind, run) => { gone = run; }, location: { reload: () => { again = true; } }, localStorage: storage, sessionStorage: storage,
      GRAPHICS: [{ channel: 'bug', setsClock: ['clock'], controls: Object.entries(files).map(([key, defaultValue]) => ({ key, defaultValue })), typedNow: () => typed }],
      BroadcastChannel: class { postMessage() {} }, setInterval: () => {}, parent: { postMessage: ({ creatorValues }) => said.push(creatorValues) },
    };
    new Function(...Object.keys(page), panelLook(from, kept))(...Object.values(page));
    if (!again) return;
    loads += 1;
    gone();
    load(from, kept);
  };
  /** Something happens in a box, or at a button. `work` is what the panel's own handler does. */
  const event = (kind, box, work, isTrusted = true) => {
    const [first, ...rest] = runs[kind];
    const target = { closest: (what) => (box && (box === 'clear' ? what.includes('field-table-clear') : kind !== 'click' || (box === 'choice' && what.includes('.seg'))) ? {} : null) };
    first({ type: kind, isTrusted, target });
    work();
    for (const run of rest) run({ type: kind, isTrusted, target });
    return said.at(-1)?.byHand;
  };
  load(files, { opened: 'one', fields: {} });
  assert.deepEqual(event('click', null, () => send({ name: 'Anna', score: '2', clock: '10:00' })), {}, 'a press is no typing');
  assert.deepEqual(event('input', 'box', () => send({ name: 'Bo' })), { name: { value: 'Bo', was: 'Anna' } });
  assert.deepEqual(event('input', 'box', () => send({ name: 'Eve' }), false), { name: { value: 'Eve', was: 'Anna' } }, 'what is sent later of a field that was typed in counts');
  // Half a time is none, until the panel sends it.
  assert.deepEqual(Object.keys(event('input', 'box', () => { typed = { clock: '7' }; })), ['name']);
  assert.equal(event('change', 'box', () => send({ clock: '7:30' })).clock.value, '7:30');
  // Emptied by a button and not sent: what was typed stays.
  assert.equal(event('click', null, () => { typed = { name: '' }; }).name.value, 'Eve');
  assert.equal(event('click', 'choice', () => send({ name: 'Cy' })).name.value, 'Cy');
  // Its table's own "Clear all" counts once it is sent, also where nothing was typed before.
  assert.equal(event('click', 'clear', () => { typed = { score: '' }; }).score, undefined);
  assert.deepEqual(event('click', null, () => send({ score: '' })).score, { value: '', was: '0' });
  assert.equal(event('input', 'box', () => send({ score: '0' })).score, undefined);
  // A row that waits until it is left counts already.
  assert.equal(event('input', 'box', () => { typed = { name: 'Dan' }; }).name.value, 'Dan');
  const kept = said.at(-1).byHand;
  // The agent changed one of them meanwhile. The files win there, and the other one comes back once.
  for (const key of Object.keys(store)) delete store[key];
  [typed, loads] = [{}, 0];
  const now = { ...files, clock: '12:00' };
  load(now, { opened: 'two', fields: kept });
  assert.deepEqual([JSON.parse(store[log]).data.name, JSON.parse(store[log]).data.clock, loads], ['Dan', '12:00', 1]);
  assert.deepEqual(event('focusout', 'box', () => {}), { name: { value: 'Dan', was: 'Anna' } });
  // It is no text of the files, so it still goes along to Studio as typed.
  assert.deepEqual([said.at(-1).was.name, said.at(-1).data.name], ['Anna', 'Dan']);
  load(now, { opened: 'two', fields: kept });
  assert.equal(loads, 1);
  // A change in the files wins over it, also while the project is open.
  load({ ...now, name: 'Fay' }, { opened: 'two', fields: kept });
  assert.equal(JSON.parse(store[log]).data.name, 'Fay');
  assert.deepEqual(event('focusout', 'box', () => {}), {});
  // An undo puts a typed word back into one box, and takes one out again. What a button made of another stays.
  send({ score: '4' });
  assert.equal(event('input', 'box', () => send({ clock: '9:00' })).clock.value, '9:00');
  load({ ...now, name: 'Fay' }, { opened: 'two', put: { name: 1 }, fields: { name: { value: 'Ida', was: 'Fay' } } });
  assert.deepEqual([JSON.parse(store[log]).data.name, JSON.parse(store[log]).data.score], ['Ida', '4']);
  // What was typed in another box, and that Creator does not know of yet, stays as well.
  assert.deepEqual(event('focusout', 'box', () => {}), { clock: { value: '9:00', was: '12:00' }, name: { value: 'Ida', was: 'Fay' } });
  assert.deepEqual([said.at(-1).opened, said.at(-1).put], ['two', { name: 1 }]);
  // Two boxes at once, also a number that the files hold as one.
  load({ ...now, name: 'Fay' }, { opened: 'two', put: { name: 2, score: 1 }, fields: { score: { value: '3', was: 0 } } });
  assert.deepEqual([JSON.parse(store[log]).data.name, JSON.parse(store[log]).data.score, JSON.parse(store[log]).data.clock], ['Fay', '3', '9:00']);
  assert.deepEqual(Object.keys(event('focusout', 'box', () => {})).toSorted(), ['clock', 'score']);
  event('input', 'box', () => send({ clock: '12:00', score: '0' }));
  // The same as in the files is nothing typed.
  assert.deepEqual(event('input', 'box', () => send({ name: 'Gus' })), { name: { value: 'Gus', was: 'Fay' } });
  assert.deepEqual(event('input', 'box', () => send({ name: 'Fay' })), {});
});

test('the bar on the picture begins with what the picture shows', () => {
  const told = { data: { f0: 'Bo', f1: 'One\nTwo', f2: 3 }, typed: {} };
  assert.deepEqual(wordsOf('#f0', 'Anna', told), { text: 'Bo', field: 'f0', over: { value: 'Bo' } });
  assert.deepEqual(wordsOf('#f0', 'Bo', told), { text: 'Bo', field: 'f0' });
  assert.deepEqual(wordsOf('#f2', '0', told), { text: '3', field: 'f2', over: { value: 3 } });
  // Lines have no place in it, and what only a script writes has none either.
  assert.equal(wordsOf('#f1', 'One', told).text, null);
  assert.equal(wordsOf('#f1', 'One Two', told).text, null);
  assert.deepEqual(wordsOf('#f0', null, told), { text: null });
  assert.deepEqual(wordsOf('#f0 > b', 'Anna', told), { text: 'Anna' });
  // A cue has its own words. What is typed in the box is not lost over them.
  assert.deepEqual(wordsOf('#f0', 'Anna', { ...told, cue: { f0: 'Cy' } }), { text: null, field: 'f0', over: { value: 'Bo' } });
  assert.deepEqual(wordsOf('#f0', 'Anna', { ...told, cue: { f0: 'Anna' } }), { text: 'Anna', field: 'f0', over: { value: 'Bo' } });
  // A panel that loads again says nothing, and one from before a change says something old. Creator knows what is typed.
  const files = { f0: 'Anna' };
  const kept = { opened: 'one', put: { f0: 1 }, fields: { f0: { value: 'Ida', was: 'Anna' } }, files };
  for (const old of [null, { ...told, files, opened: 'one' }, { ...told, files, opened: 'zero', put: { f0: 1 } }]) assert.equal(wordsOf('#f0', 'Anna', old, kept).text, 'Ida');
  assert.equal(wordsOf('#f0', 'Anna', { ...told, files, opened: 'one', put: { f0: 1 } }, kept).text, 'Bo');
  assert.deepEqual(wordsOf('#f0', 'Anna', null, { ...kept, fields: {} }), { text: 'Anna', field: 'f0' });
  // The files changed since, and the panel still has their value of before. Nobody typed that one.
  assert.deepEqual(wordsOf('#f0', 'Eve', { data: files, typed: {}, files, opened: 'one' }, { opened: 'one', put: {}, fields: {}, files: { f0: 'Eve' } }), { text: 'Eve', field: 'f0' });
  assert.deepEqual(wordsOf('#f0', 'Eve', null, { ...kept, files: { f0: 'Eve' } }), { text: 'Eve', field: 'f0' });
  // Lines of the files, before the panel is there.
  assert.equal(wordsOf('#f0', 'One Two', null, { ...kept, files: { f0: 'One\nTwo' } }).text, null);
});

test('what was typed before the project was closed goes along to Studio, and the last words find their project', async () => {
  const it = typing();
  const kept = [];
  Object.assign(it.bench, { keepTyped: (...what) => kept.push(what), typedIn: (name) => ({ opened: 'one', fields: name === 'clock' ? { f0: { value: 'Cid', was: 'Anna' } } : {} }) });
  assert.deepEqual((await it.plan())[0], { Clock: { f0: 'Cid' } }, 'its panel was not on the screen since');
  // The files say something else now, so they win.
  it.files = { f0: 'Dora', f1: 3 };
  assert.equal((await it.plan())[0], undefined);
  const tell = (origin, byHand) => it.actions.values(origin, { data: {}, was: {}, files: {}, byHand });
  tell('http://a', { f0: { value: '7:30@1798523366222/10:00/7:30', was: '10:00' } });
  // Studio gets the words themselves, never this record of them.
  Object.assign(it, { files: { f0: 'Anna', f1: 3 }, on: null });
  it.actions.values('http://a', { data: { f0: 'Bo', f1: 3 }, was: { f0: 'Anna', f1: 3 }, files: it.files, byHand: { f0: { value: 'Bo', was: 'Anna' } } });
  assert.deepEqual((await it.plan())[0], { Strap: { f0: 'Bo' }, Clock: { f0: 'Cid' } });
  kept.length = 1;
  // A version that was not chosen is gone, and its last message with it.
  const both = it.bench.graphics;
  it.bench.graphics = both.slice(1);
  tell('http://a', { f0: { value: 'Too late', was: 'Anna' } });
  assert.equal(kept.length, 1);
  it.bench.graphics = both;
  // Closed already, and another one is open.
  it.bench.project = { id: 'four', folder: root };
  it.bench.graphics = [];
  tell('http://a', { f0: { value: 'Last', was: 'Anna' } });
  tell('http://unknown', { f0: { value: 'Last', was: 'Anna' } });
  assert.deepEqual(kept, [['three', 'strap', { f0: { value: '7:30', was: '10:00' } }], ['three', 'strap', { f0: { value: 'Last', was: 'Anna' } }]]);
});

test('a graphic from elsewhere goes over an earlier file whole, or not at all', async () => {
  const file = path.join(root, 'Strap.zip');
  const went = { file: 'Strap.zip', bytes: Buffer.from('newer') };
  const { actions } = studioActions({ ...rest, studio: {}, where: async () => file, bench: { ...bench, goesOut: async () => went } });
  fs.writeFileSync(file, 'the good one');
  fs.linkSync(file, `${file}.kept`);
  assert.equal(await actions.asitcame('strap'), 'Strap.zip');
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readFileSync(`${file}.kept`, 'utf8')], ['newer', 'the good one']);
  went.bytes = {};
  await assert.rejects(actions.asitcame('strap'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'newer');
  assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith('.noacg')), []);
});

/** The window's side of a ZIP. `zip` stands for src/zips.mjs. */
function zipping(zip, { checks = {}, place } = {}) {
  const folder = fs.mkdtempSync(path.join(root, 'zipping-'));
  for (const name of ['strap', 'clock', 'bug']) { fs.mkdirSync(path.join(folder, name)); fs.writeFileSync(path.join(folder, name, 'index.html'), name); }
  const it = { folder, asked: [], kept: [], where: null, changes: 0, checks };
  it.bench = { ...bench, project: { id: 'zips', name: 'Evening', folder }, graphics: [...bench.graphics, { name: 'bug', title: 'Bug' }, { name: 'theirs', title: 'Theirs', elsewhere: { format: 'spx' } }], graphic: (name) => ({ folder: path.join(folder, name), entry: 'index.html' }), view: async () => ({ checks: it.checks }), keepChecks: async (all) => { it.kept.push(all); } };
  const parts = studioActions({ ...rest, bench: it.bench, onChange: () => { it.changes += 1; },
    studio: { onCopy: (_, names, work) => work(names.map((name) => path.join(folder, name))) },
    where: async (name) => { it.where = name; return place === undefined ? path.join(folder, name) : place; },
    zip: async (folders, options) => { it.asked.push(folders.map((one) => path.basename(one))); return zip(folders, options, it); } });
  return Object.assign(it, { zip: parts.actions.zip, behind: parts.actions.behind, stop: parts.actions.stopzip, also: parts.also });
}
const made = async () => ({ bytes: Buffer.from('zip'), faults: [], unreadable: [] });

test('one ZIP for CasparCG or OGraf has the chosen graphics, and a part has a name of its own', async () => {
  const it = zipping(made);
  assert.equal(await it.zip('casparcg', ['strap', 'clock', 'bug', 'theirs']), 'Evening for CasparCG.zip');
  assert.equal(await it.zip('ograf', ['bug', 'strap']), 'Evening (2 graphics) for OGraf.zip');
  assert.equal(await it.zip('casparcg', ['clock']), 'clock.zip');
  assert.deepEqual(it.asked, [['strap', 'clock', 'bug'], ['strap', 'bug'], ['clock']]);
  assert.equal(fs.readFileSync(path.join(it.folder, 'clock.zip'), 'utf8'), 'zip');
  assert.equal(it.also().making, null);
  for (const none of [[], ['theirs'], ['../else']]) await assert.rejects(it.zip('ograf', none), /Choose a graphic first/);
});

test('a file for CasparCG or OGraf gets the words below each picture, also of versions with one title', async () => {
  const typed = [];
  const it = zipping(async (_, options) => { typed.push(options.typed); return made(); });
  Object.assign(it.bench, {
    graphics: [{ name: 'strap', title: 'Strap' }, { name: 'bug', title: 'Strap' }, { name: 'clock', title: 'Clock' }],
    valuesOf: async () => ({ f0: 'Maya', f1: 'Guest' }),
    typedIn: (name) => ({ fields: { strap: { f0: { value: 'Mira', was: 'Maya' } }, bug: { f0: { value: 'Ben', was: 'Maya' }, f1: { value: 'Host', was: 'Somebody' } } }[name] ?? {} }),
  });
  for (const place of ['ograf', 'casparcg']) await it.zip(place, ['strap', 'bug', 'clock']);
  const wanted = [{ f0: 'Mira' }, { f0: 'Ben' }, {}].map((values) => ({ entry: 'index.html', values }));
  assert.deepEqual(typed, [wanted, wanted], 'and not the one whose file says something else since');
  // In the files with cues the words go into the cue, as long as there is no doubt into which one.
  const cues = (...labels) => fs.writeFileSync(path.join(it.folder, 'rundown.json'), JSON.stringify({ cues: labels.map((label) => ({ graphic: 'Strap', label })) }));
  it.bench.graphics = it.bench.graphics.toSpliced(1, 1);
  cues('Maya');
  assert.deepEqual(await it.behind(null, ['strap', 'clock']), []);
  cues('Maya', 'Ben');
  for (const shape of [null, false]) assert.deepEqual(await it.behind(shape, ['strap', 'clock']), ['what you typed in the fields of “Strap” (it has several cues)']);
});

test('a graphic with a fault goes only after the person read of it, and only with that very fault', async () => {
  const zip = async (folders, { anyway }) => { const at = folders.findIndex((one) => one.endsWith('clock')); return at < 0 || await anyway([at]) ? made() : { faults: [at], unreadable: [] }; };
  const it = zipping(zip);
  // The check of the file itself found it.
  const { held } = await it.zip('casparcg', ['strap', 'clock']);
  assert.deepEqual([held.list, held.others, held.repair], [[{ name: 'clock', title: 'Clock' }], 1, 'The check found something in “Clock”. Repair it.']);
  assert.deepEqual(it.kept, [[{ graphic: 'clock', ok: false }]], 'the row says it too');
  assert.equal(fs.existsSync(path.join(it.folder, it.where)), false);
  // One that is known already needs no check to be said, and has the same name.
  it.checks = { clock: 'fault' };
  assert.equal((await it.zip('casparcg', ['strap', 'clock'])).held.key, held.key);
  assert.equal(it.asked.length, 1);
  assert.match(await it.zip('casparcg', ['strap', 'clock'], held.key), /CasparCG\.zip$/);
  // It changed since: the person reads again.
  fs.writeFileSync(path.join(it.folder, 'clock', 'index.html'), 'other');
  const again = await it.zip('casparcg', ['strap', 'clock'], held.key);
  assert.notEqual(again.held.key, held.key);
  assert.match(await it.zip('casparcg', ['strap']), /strap\.zip$/, 'without it');
});

test('a graphic whose fields cannot be read has no way to go anyway', async () => {
  const it = zipping(async () => ({ faults: [0, 1], unreadable: [1] }));
  const { held } = await it.zip('ograf', ['strap', 'clock', 'bug'], 'any');
  assert.deepEqual([held.key, held.unreadable, held.others], [undefined, ['Clock'], 1]);
});

test('one ZIP at a time, which tells how far it is, stops, and leaves the old file when it fails', async () => {
  const seen = [];
  const it = zipping((_, { signal, progress }, me) => { progress(1); seen.push(me.also().making); return new Promise((resolve) => { signal.addEventListener('abort', () => resolve({ stopped: true })); }); });
  const file = path.join(it.folder, 'Evening (2 graphics) for OGraf.zip');
  fs.writeFileSync(file, 'old');
  const making = it.zip('ograf', ['strap', 'clock']);
  while (!seen.length) await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(seen, [{ project: 'zips', place: 'ograf', done: 1, all: 2 }]);
  await assert.rejects(it.zip('casparcg', ['bug']), /Another file is being made/);
  it.stop();
  assert.deepEqual([await making, it.also().making, fs.readFileSync(file, 'utf8')], [{ stopped: true }, null, 'old']);
  const fails = zipping(async () => { throw new Error('The page went away'); });
  await assert.rejects(fails.zip('ograf', ['strap']), /went away/);
  assert.equal(fails.also().making, null, 'and the next one can be made');
  const full = zipping(made, { place: path.join(root, 'not', 'there', 'x.zip') });
  await assert.rejects(full.zip('ograf', ['strap']));
  assert.equal(full.also().making, null);
  const closed = zipping(made, { place: null });
  assert.deepEqual([await closed.zip('ograf', ['strap']), closed.asked], [false, []], 'the person closed the list of files');
});

test('SPX says which graphic has a fault, and the backup file takes it and says so', async () => {
  const run = [];
  const own = fs.mkdtempSync(path.join(root, 'faults-'));
  const { actions } = studioActions({ ...rest, bench: { ...bench, project: { id: 'one', name: 'Evening', folder: own }, graphics: [...bench.graphics, { name: 'clock-2', title: 'Clock' }, { name: 'home', title: 'Home/Away: 1' }], view: async () => ({ checks: { clock: 'fault' } }) }, studio: { onCopy: async (_, names, work) => work(names, own) }, where: async (name) => path.join(own, name), command: async (args) => { run.push(args); return { ok: true, output: '' }; } });
  assert.equal(await actions.pack(['home']), 'Evening (Home Away 1).json', 'a name that every computer takes');
  const { held } = await actions.spx(false, ['strap', 'clock']);
  assert.deepEqual([held.list, held.others, held.key], [[{ name: 'clock', title: 'Clock' }], 1, undefined]);
  await assert.rejects(actions.spx(false, ['clock-2']), /Two graphics are called “Clock”/);
  assert.deepEqual(await actions.aboutbackup(['strap', 'clock', 'clock-2']), { faulty: ['Clock'], numbered: ['Clock 2'], broken: false });
  fs.writeFileSync(path.join(own, 'rundown.json'), '{');
  assert.equal((await actions.aboutbackup(['strap'])).broken, true);
  // A number is none that a cue has for its name.
  fs.writeFileSync(path.join(own, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Strap', label: 'Clock 2' }], pins: [{ cue: 'Clock 2' }] }));
  assert.deepEqual((await actions.aboutbackup(['strap', 'clock', 'clock-2'])).numbered, ['Clock 3']);
  fs.writeFileSync(path.join(own, 'rundown.json'), '{');
  assert.equal(await actions.pack(['strap']), 'Evening (Strap).json');
  assert.equal(run.at(-1).includes('--rundown'), false, 'the graphics are kept all the same');
});
