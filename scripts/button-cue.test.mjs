// guards: src/model/buttonCue.ts, src/control/madeCueAir.ts, src/model/shows.ts, src/model/showFolders.ts, src/model/dashboardPages.ts, src/model/teamShowMerge.ts
//
// A NEW BUTTON MAKES ITS CUE (docs/work-specs/dashboard-pages/new-button-rules.md N2 to N5): one write or none, one
// folder for everybody, and an Undo that never takes what is on air or what something else uses. Bundled for Node.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, beforeEach } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'button-cue-'));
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
  writeFileSync(entry, ['src/model/shows.ts', 'src/model/buttonCue.ts', 'src/model/dashboardEdit.ts', 'src/model/teamShowMerge.ts'].map((file) => `export * from ${JSON.stringify(path.join(root, file))};`).join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'button-cue.mjs');
  writeFileSync(file, output[0].code);
  return import(pathToFileURL(file).href);
}
const m = await load();

const graphic = (name) => ({ name, type: 'lower-third', html: '<p id="f0"></p>', css: '', js: '', assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Own' }], resolution: { width: 1920, height: 1080 }, fps: 50 });
const clip = (name) => ({ kind: 'media', name, adapter: 'casparcg', channel: 1 });
const nothing = () => null;
let show, n;
const id = () => `n${++n}`;
const now = () => m.loadShows().find((s) => s.id === show.id);
const edit = (change) => { const next = structuredClone(now()); change(next); m.upsertShow(next); };
const points = (ids) => (pages) => ids.reduce((list, target) => list && m.addButton(list[0].groups[0].id, { kind: 'cue', target }, id())(list), pages);
const make = (what = { kind: 'controls', cues: [m.newControl.http()] }) => m.makeCueButtons(show.id, what, points);
const order = () => now().cues.map((c) => `${c.label}${c.folderId ? `@${c.folderId}` : ''}${c.onlyPressed ? '*' : ''}`);
const buttons = () => (now().dashboardPages ?? []).flatMap((p) => p.groups.flatMap((g) => g.buttons.map((b) => b.target)));
const back = (step, held = nothing) => m.takeBackDashboard(show.id, step, held);

beforeEach(() => {
  stored.clear();
  n = 0;
  show = m.createShowNamed('Tonight');
  m.addGraphicToShow(show.id, graphic('Name'));
  m.editDashboardPages(show.id, m.addPage(null, 'p', id));
});

test('one press: the cue, marked and in the folder, and its button', () => {
  const { error, step, loose } = make();
  assert.deepEqual([error, loose, order()], [null, false, ['Name', 'HTTP cue@buttons*']]);
  assert.deepEqual(buttons(), step.made.cues);
  assert.deepEqual(now().folders, [{ id: 'buttons', name: 'Buttons', mode: 'manual' }]);
  const second = make({ kind: 'graphic', sourceId: now().graphics[0].id });
  assert.equal(second.error, null);
  assert.deepEqual(order(), ['Name', 'HTTP cue@buttons*', 'Name@buttons*']);
});

test('several buttons of Companion: a cue each, with its own place, and one step to undo', () => {
  const { label, control } = m.newControl.companion();
  const at = (name, column) => ({ label: name, control: { ...control, page: 2, column, name, pageName: 'Light' } });
  const { step, error } = make({ kind: 'controls', cues: [at('Red', 3), at('Blue', 1)] });
  assert.equal(error, null);
  assert.equal(label, 'Companion cue');
  assert.deepEqual(order(), ['Name', 'Red@buttons*', 'Blue@buttons*']);
  assert.deepEqual(now().cues.slice(1).map((c) => c.control.column), [3, 1]);
  assert.equal(buttons().length, 2);
  back(step);
  assert.deepEqual([order(), buttons()], [['Name'], []]);
});

test('several picked at once: a cue and a button each, in their order, and one step to undo', () => {
  const { step } = make({ kind: 'items', items: [clip('a'), clip('b')] });
  assert.deepEqual(order(), ['Name', 'a@buttons*', 'b@buttons*']);
  assert.deepEqual(buttons(), step.made.cues);
  const undone = back(step);
  assert.deepEqual([order(), buttons(), now().playoutItems, now().folders], [['Name'], [], [], undefined]);
  back(undone.step);
  assert.deepEqual([order(), buttons(), now().playoutItems.length], [['Name', 'a@buttons*', 'b@buttons*'], step.made.cues, 2]);
});

test('refused, nothing of it is there', () => {
  const before = JSON.stringify(now());
  // The group was removed on another screen.
  assert.equal(m.makeCueButtons(show.id, { kind: 'controls', cues: [m.newControl.http()] }, () => () => null).error, m.DASHBOARD_CHANGED);
  assert.equal(JSON.stringify(now()), before);
  assert.equal(make({ kind: 'graphic', sourceId: 'gone' }).error, 'This graphic was removed.');
  assert.equal(JSON.stringify(now()), before);
});

test('what the rundown adds later stands before the folder while that is last, also beside its selected cue', () => {
  const { step } = make();
  m.addShowCue(show.id, now().graphics[0].id, { label: 'Next' });
  m.addMidiCue(show.id, step.made.cues[0]);
  m.addPlayoutItems(show.id, [clip('a')]);
  m.addGraphicToShow(show.id, graphic('Bug'));
  assert.deepEqual(order(), ['Name', 'Next', 'MIDI cue', 'a', 'Bug', 'HTTP cue@buttons*']);
  // Moved up, it is a folder like any other.
  m.moveInRundown(show.id, { folderId: 'buttons' }, { before: now().cues[0].id });
  m.addShowCue(show.id, now().graphics[0].id, { label: 'Last' });
  assert.equal(order().at(-1), 'Last');
});

test('a folder that plays through and cannot hold it leaves the cue loose, at the end and still marked', () => {
  make({ kind: 'items', items: [clip('a')] });
  edit((s) => { s.folders[0].mode = 'through'; s.folders[0].name = 'Mine'; });
  const { error, loose, step } = make();
  assert.deepEqual([error, loose, order().slice(-2)], [null, true, ['HTTP cue*', 'a@buttons*']]);
  back(step);
  assert.deepEqual([now().folders[0].name, order()], ['Mine', ['Name', 'a@buttons*']]);
});

test('Undo takes the typed cue, Redo brings it back as it was typed, message and all', () => {
  const { step } = make({ kind: 'controls', cues: [m.newControl.midi()] });
  const [cue] = step.made.cues;
  edit((s) => { s.folders[0].name = 'Lights'; });
  m.updateShowCueChecked(show.id, cue, { label: 'Blackout' });
  const kept = structuredClone(now());
  const undone = back(step);
  assert.deepEqual([undone.error, undone.stays, order()], [null, [], ['Name']]);
  const redone = back(undone.step);
  assert.equal(redone.error, null);
  for (const part of ['cues', 'folders', 'dashboardPages']) assert.deepEqual(now()[part], kept[part], part);
  // And round again.
  assert.deepEqual([back(redone.step).error, order()], [null, ['Name']]);
});

test('Undo keeps a cue that is on air, used elsewhere, or the last of a graphic from before, and says why', () => {
  const made = () => make().step;
  const stays = (step, held) => { const { stays: list } = back(step, held); return list.map((s) => s.why); };
  let step = made();
  assert.deepEqual(stays(step, () => 'it is on air'), ['it is on air']);
  assert.deepEqual([order().length, buttons()], [2, []]);

  step = made();
  m.editDashboardPages(show.id, points(step.made.cues));
  assert.deepEqual(stays(step), ['another button uses it']);
  step = made();
  m.setCueShortcut(show.id, step.made.cues[0], 'v');
  assert.deepEqual(stays(step), ['it has a shortcut']);
  step = made();
  edit((s) => { s.profile = { v: 1, arrange: {}, pinnedItems: [{ kind: 'cue', id: step.made.cues[0] }] }; });
  assert.deepEqual(stays(step), ['it is pinned']);

  const { sourceId, id: first } = now().cues[0];
  ({ step } = make({ kind: 'graphic', sourceId }));
  m.removeShowCuesChecked(show.id, [first]);
  assert.deepEqual(stays(step), ['it is the last cue of Name']);
  assert.equal(now().graphics.length, 1);
});

test('a second Undo after the cue stayed on air takes it then', () => {
  const { step } = make();
  const undone = back(step, () => 'it is on air');
  const redone = back(undone.step);
  assert.deepEqual([buttons(), order().length], [step.made.cues, 2]);
  assert.deepEqual([back(redone.step).stays, order()], [[], ['Name']]);
});

test('Redo when what the cue plays was removed since changes nothing', () => {
  const { step } = make({ kind: 'graphic', sourceId: now().graphics[0].id });
  const undone = back(step);
  m.removeShowGraphicChecked(show.id, now().graphics[0].id);
  const before = JSON.stringify(now());
  assert.match(back(undone.step).error, /cannot come back/);
  assert.equal(JSON.stringify(now()), before);
});

test('two people make their first button at once, with and without a page: one folder, two cues, two buttons', () => {
  for (const paged of [true, false]) {
    if (!paged) edit((s) => { delete s.dashboardPages; });
    const base = structuredClone(now());
    const one = () => {
      m.upsertShow(structuredClone(base));
      if (!paged) m.editDashboardPages(show.id, m.addPage(null, 'p', id));
      make();
      return structuredClone(now());
    };
    const [ours, theirs] = [one(), one()];
    const { doc, lost } = m.mergeTeamShow(base, ours, theirs, '2026-12-31T00:00:00.000Z');
    assert.deepEqual(lost, [], `with a page: ${paged}`);
    assert.deepEqual(doc.folders.map((f) => f.id), ['buttons']);
    const cues = doc.cues.filter((c) => c.folderId === 'buttons');
    assert.equal(cues.length, 2);
    assert.deepEqual(doc.dashboardPages.flatMap((p) => p.groups.flatMap((g) => g.buttons.map((b) => b.target))).sort(), cues.map((c) => c.id).sort());
    m.upsertShow(structuredClone(base));
  }
});

test('Undo leaves a cue that viewers see, or may: also a clip that NoaCG Bridge lost sight of', async () => {
  const { cueHeldOnAir } = await import('../src/control/madeCueAir.ts');
  const quiet = { taking: false, up: false, heard: true, owesOut: false, server: { unidentified: [], sequences: {} } };
  const graphicCue = { id: 'g', sourceId: 'pool' }, clipCue = { id: 'c', sourceId: 'item', source: 'playout' }, light = { id: 'l', sourceId: '', source: 'control' };
  for (const cue of [graphicCue, clipCue, light]) {
    assert.equal(cueHeldOnAir(cue, quiet), null);
    assert.equal(cueHeldOnAir(cue, { ...quiet, up: true, taking: true }), 'it is on air');
    assert.equal(cueHeldOnAir(cue, { ...quiet, taking: true }), 'it may be on air');
    assert.equal(cueHeldOnAir(cue, { ...quiet, owesOut: true }), 'its Out is still to be sent');
  }
  const deaf = { ...quiet, heard: false };
  assert.deepEqual([graphicCue, clipCue, light].map((cue) => cueHeldOnAir(cue, deaf)), ['it may be on air', null, null]);
  const restarted = { ...quiet, server: { unidentified: [{ slot: { channel: 2, layer: 10 }, producer: 'ffmpeg' }], sequences: {} } };
  assert.deepEqual([graphicCue, clipCue, light].map((cue) => cueHeldOnAir(cue, restarted)), [null, 'it may be on air', null]);
  const next = (cueId) => ({ ...quiet, server: { unidentified: [], sequences: { '2-10': { next: [{ cueId }] } } } });
  assert.deepEqual([cueHeldOnAir(clipCue, next('c')), cueHeldOnAir(clipCue, next('x'))], ['it may be on air', null]);
});

test('Redo into a folder that plays through by now brings the cue back outside it, still marked', () => {
  make({ kind: 'items', items: [clip('a')] });
  const undone = back(make().step);
  edit((s) => { s.folders[0].mode = 'through'; });
  const redone = back(undone.step);
  assert.deepEqual([redone.error, redone.loose, order()], [null, true, ['Name', 'HTTP cue*', 'a@buttons*']]);
  assert.equal(back(redone.step).loose, false);
});

test('an OGraf cue comes back with its values under the definition that its graphic has by now', () => {
  const definition = (properties) => ({ $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json', id: 'strap', name: 'Strap', version: '1', main: 'x.mjs', supportsRealTime: true, supportsNonRealTime: false, stepCount: 1, schema: { type: 'object', properties } });
  const place = { rendererId: 'r', renderTarget: { layerId: '2' }, rendererName: 'R', targetName: 'Layer 2' };
  const name = { type: 'string', default: 'Ada' };
  const ograf = (properties) => ({ id: 'strap', name: 'Strap', manifest: definition(properties), place });
  m.addOgrafGraphic(show.id, ograf({ name }));
  const { step, error } = make({ kind: 'ograf', graphic: ograf({ name }) });
  assert.equal(error, null);
  const typed = () => now().cues.filter((c) => c.source === 'ograf').map((c) => c.typed);
  const before = typed();
  let undone = back(step);
  const same = back(undone.step);
  assert.deepEqual([same.error, typed()], [null, before], 'as it was');
  undone = back(same.step);
  assert.deepEqual([undone.error, undone.stays], [null, []]);
  m.addOgrafGraphic(show.id, ograf({ name, team: { type: 'string', default: 'Home' } }));
  assert.equal(back(undone.step).error, null);
  const [other, , mine] = typed();
  assert.equal(typed().length, 3);
  assert.deepEqual(mine, other, 'the same definition as its other cues');
  assert.equal(mine.values.name, 'Ada');
});

test('a cue put back in the order meets its Play through folder as one that joins it', () => {
  const on = (id, folderId = 'F') => ({ id, label: id, values: {}, source: 'playout', sourceId: id, folderId });
  const media = (id, mediaKind, adapter = 'vmix') => ({ ...clip(id), id, mediaKind, adapter });
  edit((s) => Object.assign(s, {
    cues: [{ ...on('song'), onlyPressed: true }, on('v1'), { ...on('v2'), onlyPressed: true }],
    folders: [{ id: 'F', name: 'Reel', mode: 'through' }], playoutItems: [media('song', 'audio'), media('v1', 'movie'), media('v2', 'movie')],
  }));
  const marked = () => now().cues.filter((c) => c.onlyPressed).map((c) => c.id);
  assert.match(m.setOnlyPressed(show.id, ['song'], false).error, /^song plays on the vMix player NoaCG Audio/);
  assert.deepEqual(marked(), ['song', 'v2'], 'refused, the mark stays');
  assert.equal(m.setOnlyPressed(show.id, ['v2'], false).error, null);
  assert.deepEqual(marked(), ['song']);
});
