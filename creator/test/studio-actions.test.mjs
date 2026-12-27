// The window's side of "Add to Studio": what the page may ask, and that nothing is added unseen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { studioActions } from '../app/studio.mjs';
import { readRundown } from '../src/studio.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-actions-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const project = { id: 'one', name: 'Evening', folder: root };
const bench = {
  project,
  graphics: [{ name: 'strap', title: 'Strap' }, { name: 'clock', title: 'Clock' }],
  graphic(name) { if (!this.graphics.some((one) => one.name === name)) throw new Error('This graphic is not there any more'); return { folder: path.join(root, name) }; },
  step: (label, work) => work({ project }),
  say: () => {},
  rememberFor: async (_id, change) => { Object.assign(project, change); },
};
const rest = { bench, scratch: root, onChange: () => {}, open: () => {}, where: async () => null, command: async () => ({ ok: true, output: '' }) };

test('nothing is added before its plan was seen, and then exactly that', async () => {
  const asked = [];
  const opened = [];
  const studio = { plan: async (what) => { asked.push(what); return { id: 'a1' }; }, add: async (id) => { asked.push(id); if (id !== 'a1') throw new Error('Look at what will be added first.'); return { ok: true, production: 'News', url: 'https://noacg.studio/app#/production/1' }; } };
  const { actions } = studioActions({ ...rest, studio, open: (url) => opened.push(url) });
  await assert.rejects(actions.addtostudio(), /Look at what will be added/);
  await assert.rejects(actions.plan({ graphics: ['../else'], production: 'News' }), /not there any more/);
  await actions.plan({ graphics: ['clock', 'strap'], production: ' News ', repeat: 'update' });
  await assert.rejects(actions.addtostudio('a0'), /Look at what/);
  await actions.addtostudio('a1');
  assert.deepEqual(asked, [{ project: root, graphics: ['clock', 'strap'], production: 'News', repeat: 'update' }, 'a0', 'a1']);
  assert.equal(actions.production(), 'News', 'offered the next time');
  actions.openstudio();
  assert.equal(opened.length, 1);
  // Also when the list is opened again later, or in another session.
  const later = studioActions({ ...rest, studio, open: (url) => opened.push(url) });
  assert.deepEqual(later.also().inStudio, { production: 'News' });
  later.actions.openstudio();
  assert.equal(opened.length, 2);
});

test('what Studio calls the graphics is kept, also after half an update, and values only on the picture are named', async () => {
  const own = { ...project, id: 'two' };
  const about = (graphics) => ({ about: { production: { id: 'p1', name: 'News', url: 'https://noacg.studio/1' }, graphics } });
  const results = [{ ok: false, error: 'no', done: ['Strap'], left: ['Clock'], ...about({ strap: { id: 'g1' } }) }, { ok: true, production: 'News', url: 'https://noacg.studio/1', ...about({ clock: { id: 'g2' } }) }];
  const { actions } = studioActions({
    ...rest,
    bench: { ...bench, project: own, rememberFor: async (_id, change) => { Object.assign(own, change); }, valuesOf: async () => ({ f0: 'Anna', f1: 3 }) },
    shown: async (name) => ({ data: name === 'strap' ? { f0: 'Bo', f1: '3' } : { f1: 3, other: 'x' } }),
    studio: { plan: async () => ({ id: 'a1' }), add: async () => results.shift() },
  });
  for (const ok of [false, true]) {
    assert.deepEqual((await actions.plan({ graphics: ['strap', 'clock'], production: 'News' })).typed, ['Strap']);
    assert.equal((await actions.addtostudio('a1')).ok, ok);
  }
  assert.deepEqual([own.added.id, own.added.graphics], ['p1', { strap: { id: 'g1' }, clock: { id: 'g2' } }]);
});

test('a set is planned also when only one of its graphics is on the screen', async () => {
  const { actions } = studioActions({ ...rest, shown: () => null, studio: { plan: async () => ({ id: 'a1' }) } });
  assert.deepEqual(await actions.plan({ graphics: ['strap', 'clock'], production: 'News' }), { id: 'a1', typed: [] });
});

test('the order is kept with the project, from the graphics when nobody arranged them', async () => {
  const { actions } = studioActions({ ...rest, studio: {} });
  assert.deepEqual(await actions.cues(false), [{ label: 'Strap', graphic: 'Strap' }, { label: 'Clock', graphic: 'Clock' }], 'told without asking Studio');
  await actions.cue(1, 0);
  assert.deepEqual((await readRundown(root)).cues.map((one) => one.label), ['Clock', 'Strap']);
  // One that came later stands at the end, and can be moved from there.
  const more = studioActions({ ...rest, bench: { ...bench, graphics: [...bench.graphics, { name: 'bug', title: 'Bug' }] }, studio: {} }).actions;
  await more.cue(2, 1);
  assert.deepEqual((await readRundown(root)).cues.map((one) => one.label), ['Clock', 'Bug', 'Strap']);
});

test('the button is there only when the command can plan, and the exports go where the person says', async () => {
  const run = [];
  const parts = (output) => ({ ...rest, bench: { ...bench, project: { id: 'one', name: 'Evening', folder: root } }, studio: { onCopy: async (project, graphics, work) => work(graphics.map((name) => path.join('copy', name))) }, where: async (name) => path.join(root, name), command: async (args) => { run.push(args); return { ok: true, output }; } });
  let told = 0;
  const old = studioActions({ ...parts('noacg save'), onChange: () => { told += 1; } });
  const now = studioActions({ ...parts('noacg save --plan'), onChange: () => { told += 1; } });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual([old.also(), now.also(), told], [{ studio: false, spx: false, inStudio: null, uprightInStudio: null }, { studio: true, spx: false, inStudio: null, uprightInStudio: null }, 1]);
  await now.actions.ograf('strap');
  await now.actions.pack();
  assert.deepEqual(run.slice(2), [
    ['validate', path.join('copy', 'strap'), '--zip', path.join(root, 'strap.zip')],
    ['pack', path.join('copy', 'strap'), path.join('copy', 'clock'), '--name', 'Evening', '--out', path.join(root, 'Evening.json')],
  ]);
  // The picture has what is shown now, not what the files hold.
  await studioActions({ ...parts('noacg save'), shown: async () => ({ data: { f0: 'Aino | Mäki', f1: 3 }, presses: ['next', 'Reveal'] }) }).actions.still('strap');
  assert.deepEqual(run.at(-1), ['screenshot', path.join('copy', 'strap'), '--state', 'onair', '--background', 'transparent', '--data', 'f0=Aino | Mäki', '--data', 'f1=3', '--event', 'next', '--event', 'Reveal', '--out', path.join(root, 'Strap.png')]);
  assert.equal(await studioActions(rest).actions.ograf('strap'), false, 'nothing without a place');
});

test('for SPX go the graphics of one shape and their cues, in their order', async () => {
  // Not in `root`: another test's Studio still empties that.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-spx-'));
  after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const beside = path.join(folder, 'beside');
  fs.mkdirSync(beside);
  const graphics = [{ name: 'strap', title: 'Strap' }, { name: 'clock', title: 'Clock' }, { name: 'phone', title: 'Phone', width: 1080, height: 1920 }];
  const run = [];
  const { actions, also } = studioActions({ ...rest,
    bench: { ...bench, graphics, project: { id: 'one', name: 'Evening', folder } },
    studio: { onCopy: async (project, names, work) => work(names.map((name) => path.join('copy', name)), beside) },
    where: async (name) => path.join(root, name),
    command: async (args) => { run.push(args); return { ok: true, output: '--plan --for spx' }; } });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(also().spx, true);
  const out = ['--for', 'spx', '--out', path.join(root, 'Evening for SPX.zip')];
  assert.equal(await actions.spx(false), 'Evening for SPX.zip');
  assert.deepEqual(run.at(-1), ['pack', path.join('copy', 'strap'), path.join('copy', 'clock'), '--name', 'Evening', ...out], 'nobody arranged them');
  const cues = [{ graphic: 'Clock', label: 'Now' }, { device: 'camera', label: 'Camera 2' }, { graphic: 'Phone', label: 'Phone' }, { graphic: 'Strap', label: 'Host', values: { f0: 'Aino' } }];
  fs.writeFileSync(path.join(folder, 'rundown.json'), JSON.stringify({ cues, pins: [{ cue: 'Host' }] }));
  await actions.spx(false);
  assert.deepEqual(run.at(-1).slice(3), ['--name', 'Evening', '--rundown', path.join(beside, 'rundown.json'), ...out]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), [cues[0], cues[3]]);
  await actions.spx(true);
  assert.deepEqual(run.at(-1).slice(1, 2), [path.join('copy', 'phone')]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(beside, 'rundown.json'), 'utf8')), [cues[2]]);
});

test('a graphic that is the project itself or lies deeper in it is found, and its show stays with its project', async () => {
  const kept = [];
  let done;
  const own = { ...bench, project: { ...project }, graphics: [{ name: '.', title: 'Bug' }, { name: 'more/strap', title: 'Strap' }], rememberFor: async (...what) => { kept.push(what); } };
  const asked = [];
  const studio = { plan: async (what) => { asked.push(what); return { id: 'a1' }; }, add: () => { return new Promise((resolve) => { done = () => resolve({ ok: true, production: 'News', url: 'https://noacg.studio' }); }); } };
  const { actions } = studioActions({ ...rest, bench: own, studio });
  await actions.plan({ graphics: ['.', 'more/strap'], production: 'News' });
  const adding = actions.addtostudio('a1');
  assert.deepEqual(asked[0].graphics, ['.', 'more/strap']);
  own.project = { id: 'two', name: 'Sports', folder: root };
  await assert.rejects(actions.addtostudio('a1'), /Look at what/, 'a plan belongs to its project');
  done();
  await adding;
  assert.deepEqual([kept, own.project.production], [[['one', { production: 'News', page: 'https://noacg.studio' }]], undefined]);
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
  await assert.rejects(actions.plan({ graphics: ['strap', 'tall'], production: 'News' }), /production of their own/);
  assert.match((await actions.plan({ graphics: ['tall'], production: 'News' })).error, /“News” holds the wide graphics/);
  await assert.rejects(actions.addtostudio('a1'), /Look at what/);
  assert.equal(actions.production(true), null);
  await actions.plan({ graphics: ['tall'], production: 'Phones' });
  assert.deepEqual(asked, [{ project: own.project.folder, graphics: ['tall'], production: 'Phones', apart: ['Strap', 'Clock'] }]);
  await actions.addtostudio('a1');
  assert.deepEqual([actions.production(), actions.production(true)], ['News', 'Phones']);
  assert.deepEqual([also().inStudio, also().uprightInStudio], [{ production: 'News' }, { production: 'Phones' }]);
  // The places are counted among the graphics of one shape.
  assert.deepEqual([(await actions.cues(false)).map((one) => one.label), (await actions.cues(true)).map((one) => one.label)], [['Strap', 'Clock'], ['Strap upright']]);
  await actions.cue(1, 0, false);
  assert.deepEqual((await readRundown(own.project.folder)).cues.map((one) => one.label), ['Clock', 'Strap', 'Strap upright']);
});
