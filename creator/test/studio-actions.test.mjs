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
  remember: async (change) => { Object.assign(project, change); },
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

test('the order is kept with the project, from the graphics when nobody arranged them', async () => {
  const { actions } = studioActions({ ...rest, studio: {} });
  await actions.cue(1, 0);
  assert.deepEqual((await readRundown(root)).cues.map((one) => one.label), ['Clock', 'Strap']);
});

test('the button is there only when the command can plan, and the exports go where the person says', async () => {
  const run = [];
  const parts = (output) => ({ ...rest, bench: { ...bench, project: { id: 'one', name: 'Evening', folder: root } }, studio: { onCopy: async (project, graphics, work) => work(graphics.map((name) => path.join('copy', name))) }, where: async (name) => path.join(root, name), command: async (args) => { run.push(args); return { ok: true, output }; } });
  let told = 0;
  const old = studioActions({ ...parts('noacg save'), onChange: () => { told += 1; } });
  const now = studioActions({ ...parts('noacg save --plan'), onChange: () => { told += 1; } });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual([old.also(), now.also(), told], [{ studio: false, inStudio: null }, { studio: true, inStudio: null }, 1]);
  await now.actions.ograf('strap');
  await now.actions.pack();
  assert.deepEqual(run.slice(2), [
    ['validate', path.join('copy', 'strap'), '--zip', path.join(root, 'strap.zip')],
    ['pack', path.join('copy', 'strap'), path.join('copy', 'clock'), '--name', 'Evening', '--out', path.join(root, 'Evening.json')],
  ]);
  assert.equal(await studioActions(rest).actions.ograf('strap'), false, 'nothing without a place');
});

test('the folder for OBS goes where the person says, and again into the one of before', async () => {
  const asked = []; const shown = [];
  const at = (chosen) => studioActions({ ...rest, bench: { ...bench, project: { id: 'one', name: 'Late: news?', folder: root } }, folder: async () => chosen, show: (folder) => shown.push(folder), studio: { forObs: async (what) => { asked.push(what); return { sources: [], notices: [], leftOut: [] }; } } }).actions;
  assert.equal(await at(null).obs(), false);
  const first = at(root);
  first.obsfolder();
  assert.equal((await first.obs()).folder, 'Late news for OBS');
  first.obsfolder();
  const before = path.join(root, 'Late news for OBS');
  assert.deepEqual([asked, shown], [[{ project: root, graphics: ['strap', 'clock'], name: 'Late: news?', out: before }], [before]]);
  fs.mkdirSync(before);
  fs.writeFileSync(path.join(before, 'payload.json'), '{}');
  await at(before).obs();
  assert.equal(asked[1].out, before);
});

test('a graphic that is the project itself or lies deeper in it is found, and its show stays with its project', async () => {
  const kept = [];
  let done;
  const own = { ...bench, project: { ...project }, graphics: [{ name: '.', title: 'Bug' }, { name: 'more/strap', title: 'Strap' }], projects: { update: async (...what) => { kept.push(what); } } };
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
