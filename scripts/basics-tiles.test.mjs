// guards: src/model/basics.ts, src/model/shows.ts, src/model/poolIdentity.ts, src/model/library.ts, packs/basics/**, public/packs/basics/**
//
// ADDING BASIC GRAPHICS (docs/work-specs/basics/add-rules.md, picker-rules.md): one write that puts in each
// picked graphic and its cue, or a cue on the graphic that is there. A name never stands for a Basics graphic, nor for a
// user's own. Bundled for Node, run on the stored productions.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, beforeEach } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'basics-tiles-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, String(v)),
  removeItem: (k) => stored.delete(k),
  key: (i) => [...stored.keys()][i] ?? null,
  clear: () => stored.clear(),
  get length() { return stored.size; },
};

async function load() {
  const entry = path.join(dir, 'entry.ts');
  const from = (file) => `export * from ${JSON.stringify(path.join(root, file))};`;
  writeFileSync(entry, ['src/model/basics.ts', 'src/model/shows.ts', 'src/packs/graphicsPack.ts'].map(from).join('\n')
    + `\nexport { resolveSavedGraphicDoc } from ${JSON.stringify(path.join(root, 'src/model/library.ts'))};`
    + `\nexport { validateProductionTemplate } from ${JSON.stringify(path.join(root, 'src/validation/productionGate.ts'))};`
    + `\nexport { buildPanelSpec } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};`);
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'basics.mjs');
  writeFileSync(file, output[0].code);
  return import(pathToFileURL(file).href);
}
const m = await load();
const { BASICS, STARTER_TILES, addBasics, addGraphicToShow, buildPanelSpec, createShowNamed, loadShows, parsePack, resolveSavedGraphicDoc, upsertShow, validateProductionTemplate } = m;

const tile = (id) => BASICS.find((t) => t.id === id);
const file = (id) => parsePack(readFileSync(path.join(root, `public/packs/basics/${id}.noacgpack.json`), 'utf8'));
const NAME = file('name').pack.graphics[0].template;
const own = (name) => ({ name, type: 'lower-third', html: '<p id="f0"></p>', css: '', js: '', assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Own' }], resolution: { width: 1920, height: 1080 }, fps: 50 });
const press = (id, template = null, into) => addBasics(show.id, [{ tile: tile(id), template }], { into });
const TEMPLATES = Object.fromEntries(BASICS.map(({ id }) => [id, file(id).pack.graphics[0].template]));
const SET = STARTER_TILES.map((tile) => ({ tile, template: TEMPLATES[tile.id] }));
const kinds = () => now().cues.map((c) => now().graphics.find((g) => g.id === c.sourceId).basics?.id ?? 'own');
const now = () => loadShows().find((s) => s.id === show.id);
const edit = (change) => {
  const next = structuredClone(now());
  change(next);
  upsertShow(next);
};

let show;
beforeEach(() => {
  stored.clear();
  show = createShowNamed('Tonight');
});

test('every tile has its file, and the file passes the gate of a production', () => {
  for (const { id, name } of BASICS) {
    const { pack, error } = file(id);
    assert.ok(pack, error ?? id);
    assert.equal(pack.graphics.length, 1, id);
    assert.equal(pack.graphics[0].template.name, name, id);
    const gate = validateProductionTemplate(pack.graphics[0].template);
    assert.ok(gate.ok, `${id}: ${gate.errors?.map((e) => e.message)}`);
  }
});

test('a press beside the user\'s own graphic of that name adds a second one and leaves theirs alone', () => {
  addGraphicToShow(show.id, own('Name'));
  const before = JSON.stringify(now().graphics[0]);
  const { cueId, error } = press('name', NAME);
  assert.equal(error, null);
  const after = now();
  assert.equal(after.graphics.length, 2);
  assert.equal(JSON.stringify(after.graphics[0]), before);
  assert.equal(after.graphics[1].name, 'Name 2');
  assert.equal(after.graphics[1].layer, 50);
  assert.equal(after.cues.at(-1).id, cueId);
  assert.equal(after.cues.at(-1).sourceId, after.graphics[1].id);
});

test('a user\'s own "Name" added later takes a free name beside it', () => {
  press('name', NAME);
  const before = JSON.stringify(now().graphics[0]);
  addGraphicToShow(show.id, own('Name'));
  assert.equal(now().graphics.length, 2);
  assert.equal(JSON.stringify(now().graphics[0]), before);
  assert.notEqual(now().graphics[1].name, 'Name');
});

test('the next press is another cue on the same graphic, edited, renamed or moved', () => {
  press('name', NAME);
  edit((s) => Object.assign(s.graphics[0], { name: 'Guests', layer: 7, template: { ...s.graphics[0].template, css: '/* mine */' } }));
  const before = JSON.stringify(now().graphics);
  const { cueId, error } = press('name');
  assert.equal(error, null);
  assert.equal(JSON.stringify(now().graphics), before);
  assert.equal(now().cues.length, 2);
  assert.equal(now().cues[1].id, cueId);
});

test('its last cue deleted, the graphic still there: a cue on it', () => {
  press('name', NAME);
  edit((s) => { s.cues = []; });
  press('name');
  assert.equal(now().graphics.length, 1);
  assert.equal(now().cues.length, 1);
});

test('one graphic without its file: nothing of the whole pick is written, and the answer says so', () => {
  const before = JSON.stringify(now());
  const { shows, cueId, error } = addBasics(show.id, [SET[0], { ...SET[1], template: null }]);
  assert.match(error, /nothing was added/);
  assert.equal(cueId, null);
  assert.equal(JSON.stringify(now()), before);
  assert.equal(JSON.stringify(shows.find((s) => s.id === show.id)), before);
});

test('add all: what has a cue is left out, a graphic without one is used as it is, and again adds nothing', () => {
  addGraphicToShow(show.id, own('Name'));
  press('title', TEMPLATES.title);
  press('score', TEMPLATES.score);
  edit((s) => { s.cues = s.cues.filter((c) => c.sourceId !== s.graphics[2].id); });
  const before = structuredClone(now());
  const all = SET.map((pick) => ({ ...pick, missing: true }));
  const { cueId, error } = addBasics(show.id, all);
  assert.equal(error, null);
  assert.deepEqual(now().graphics.slice(0, 3), before.graphics);
  assert.deepEqual(now().cues.slice(0, 2), before.cues);
  assert.deepEqual(kinds(), ['own', 'title', ...STARTER_TILES.map((t) => t.id).filter((id) => id !== 'title')]);
  assert.equal(now().cues[2].id, cueId);

  const full = JSON.stringify(now());
  assert.deepEqual([addBasics(show.id, all).cueId, addBasics(show.id, all).error], [null, null]);
  assert.equal(JSON.stringify(now()), full);
});

test('an All together folder takes one cue of a graphic: another goes to the end', () => {
  press('name', NAME);
  edit((s) => { s.folders = [{ id: 'f', name: 'Open', mode: 'together' }]; s.cues[0].folderId = 'f'; });
  addBasics(show.id, [{ tile: tile('title'), template: TEMPLATES.title }, { tile: tile('name'), template: null }], { into: 'f' });
  assert.deepEqual(now().cues.map((c) => c.folderId ?? null), ['f', 'f', null]);
  assert.deepEqual(kinds(), ['name', 'title', 'name']);
});

test('a taken layer gives the next free one, and the order of the set holds in any order of presses', () => {
  addGraphicToShow(show.id, own('Mine'));
  edit((s) => { s.graphics[0].layer = 50; });
  press('countdown', file('countdown').pack.graphics[0].template);
  press('name', NAME);
  const layer = (id) => now().graphics.find((g) => g.basics?.id === id).layer;
  assert.equal(layer('name'), 51);
  assert.ok(layer('countdown') > layer('name'));
});

test('only an OBS scene\'s copy is left: the graphic is added again', () => {
  press('name', NAME);
  edit((s) => { s.graphics[0].sceneCopyOf = 'gone'; });
  press('name', NAME);
  assert.equal(now().graphics.length, 2);
});

test('into the folder held; one that plays clips in order refuses, and nothing is written', () => {
  const folder = (mode) => edit((s) => { s.folders = [{ id: 'f', name: 'Open', mode }]; s.cues[0].folderId = 'f'; });
  press('name', NAME);
  folder('manual');
  press('name', null, 'f');
  assert.deepEqual(now().cues.map((c) => c.folderId), ['f', 'f']);
  folder('through');
  const before = JSON.stringify(now());
  // The graphic there is, and one the show would get with the cue.
  for (const id of ['name', 'countdown']) {
    const { shows, error, cueId } = press(id, id === 'name' ? null : file(id).pack.graphics[0].template, 'f');
    assert.ok(error, 'the folder says why');
    assert.equal(cueId, null);
    assert.equal(JSON.stringify(now()), before);
    assert.equal(JSON.stringify(shows.find((s) => s.id === show.id)), before);
  }
});

test('two presses with the same graphic at hand: one graphic, two cues', () => {
  press('name', NAME);
  press('name', NAME);
  assert.equal(now().graphics.length, 1);
  assert.equal(now().cues.length, 2);
});

test('its library graphic added again replaces it through the link, and the tile still finds it', () => {
  press('name', NAME);
  edit((s) => { s.graphics[0].graphicId = 'lib'; });
  addGraphicToShow(show.id, own('Name'), { graphicId: 'lib' });
  assert.equal(now().graphics.length, 1);
  assert.equal(now().graphics[0].template.css, '');
  press('name');
  assert.equal(now().graphics.length, 1);
  assert.equal(now().cues.length, 2);
});

test('no saved entries of a library graphic of the same name, on the page or in what is published', () => {
  press('name', NAME);
  const doc = { id: 'lib', name: 'Name', template: own('Name'), entries: [{ id: 'e', label: 'Theirs', values: { f0: 'X' } }] };
  assert.equal(resolveSavedGraphicDoc(now().graphics[0], [doc]), undefined);
  const published = [{ name: 'Name', entries: [{ id: 'e', label: 'Theirs', values: {} }] }];
  assert.deepEqual(buildPanelSpec(now(), [doc], published).map((g) => g.entries), [[]]);
  edit((s) => { s.graphics[0].graphicId = 'lib'; });
  assert.equal(resolveSavedGraphicDoc(now().graphics[0], [doc])?.id, 'lib');
});

test('the starter show: the whole set in its order, on what an empty rundown has, and never on a cue', () => {
  assert.deepEqual(new Set(STARTER_TILES), new Set(BASICS));
  addGraphicToShow(show.id, own('Name'), {});
  press('score', file('score').pack.graphics[0].template);
  edit((s) => { s.cues = []; });
  const [mine, score] = structuredClone(now().graphics);
  const { cueId, error } = addBasics(show.id, SET, { empty: true });
  assert.equal(error, null);
  assert.deepEqual(now().graphics.slice(0, 2), [mine, score]);
  assert.equal(now().graphics.length, 1 + SET.length);
  assert.deepEqual(now().cues.map((c) => now().graphics.find((g) => g.id === c.sourceId).basics.id), STARTER_TILES.map((t) => t.id));
  assert.equal(now().cues[0].id, cueId);
  assert.equal(new Set(now().graphics.map((g) => g.name)).size, 1 + SET.length);

  const before = structuredClone(now());
  const again = addBasics(show.id, SET, { empty: true });
  assert.match(again.error, /has cues now/);
  assert.equal(again.cueId, null);
  assert.deepEqual(now(), before);
});
