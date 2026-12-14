// THE CUE'S COLOUR (#2302): three levels, the most specific wins - the cue's own, then its graphic's
// (`Show.graphicColors`), then the channel's (`Show.rundownColors`). Old productions read as before,
// a removed graphic takes its colour with it, a copy keeps it, and a pack carries it.
// guards: src/model/outputSetup.ts, src/model/shows.ts, src/packs/graphicsPack.ts

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

import { cueColor, routeColor } from '../src/model/outputSetup.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'cue-colour-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('the most specific colour wins: cue, then graphic, then channel', () => {
  const channel = routeColor({ 'channel:2': '#222222' }, 2);
  assert.equal(channel, '#222222');
  assert.equal(cueColor({ accentColor: '#111111' }, '#333333', channel), '#111111');
  assert.equal(cueColor({}, '#333333', channel), '#333333');
  assert.equal(cueColor({}, undefined, channel), '#222222');
  // An unreadable value at a level is no colour: the next level shows.
  assert.equal(cueColor({ accentColor: 'red' }, 'nope', channel), '#222222');
  assert.equal(cueColor({ accentColor: '#ABCDEF' }, undefined, channel), '#abcdef');
});

test('an old production reads exactly as before: cue colour, then route colour', () => {
  // No graphicColors at all, as every production saved before #2302.
  const old = { rundownColors: { output: '#445566', 'channel:1': '#778899' } };
  assert.equal(cueColor({}, undefined, routeColor(old.rundownColors)), '#445566');
  assert.equal(cueColor({}, undefined, routeColor(old.rundownColors, 1)), '#778899');
  assert.equal(cueColor({ accentColor: '#010203' }, undefined, routeColor(old.rundownColors)), '#010203');
  // And with nothing set, the built-in channel tones.
  assert.equal(cueColor({}, undefined, routeColor(undefined)), '#7dd3fc');
  assert.equal(cueColor({}, undefined, routeColor(undefined, 2)), '#c4b5fd');
});

const template = (name) => ({
  name, type: 'lower-third', html: '<p id="f0"></p><script>window.SPXGCTemplateDefinition={"DataFields":[{"field":"f0","ftype":"textfield","title":"Name","value":""}]}</script>', css: '', js: 'window.play=()=>{}',
  assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }], resolution: { width: 1920, height: 1080 }, fps: 50,
});

/** The store and the pack, bundled for Node over an in-memory localStorage. */
async function withStore(run) {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, [
    `export * from ${JSON.stringify(path.join(root, 'src/model/shows.ts'))};`,
    `export { copyClip, pasteCopies } from ${JSON.stringify(path.join(root, 'src/model/cueClipboard.ts'))};`,
    `export { buildPack, parsePack } from ${JSON.stringify(path.join(root, 'src/packs/graphicsPack.ts'))};`,
  ].join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, `store-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, output[0].code);
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: (k) => stored.delete(k),
    key: (i) => [...stored.keys()][i] ?? null,
    get length() { return stored.size; },
  };
  try {
    return await run(await import(pathToFileURL(file).href));
  } finally {
    globalThis.localStorage = previous;
  }
}

const read = (store, id) => store.loadShows().find((s) => s.id === id);

test('a graphic colour is set and reset, and goes with its graphic', async () => {
  await withStore(async (store) => {
    const show = store.createShowNamed('P');
    store.addGraphicToShow(show.id, template('Strap'));
    store.addGraphicToShow(show.id, template('Bug'));
    const [strap, bug] = read(store, show.id).graphics;
    store.setGraphicColor(show.id, strap.id, '#AA0000');
    store.setGraphicColor(show.id, bug.id, '#00aa00');
    assert.deepEqual(read(store, show.id).graphicColors, { [strap.id]: '#aa0000', [bug.id]: '#00aa00' });
    store.setGraphicColor(show.id, bug.id, 'not a colour');
    assert.deepEqual(read(store, show.id).graphicColors, { [strap.id]: '#aa0000' }, 'an unreadable colour clears');
    store.removeShowGraphic(show.id, strap.id);
    assert.equal(read(store, show.id).graphicColors, undefined, 'the last one gone leaves no field');
    // Every cue of a graphic wears its colour, and the cue's own still wins.
    store.setGraphicColor(show.id, bug.id, '#00aa00');
    const record = read(store, show.id);
    const cue = record.cues.find((c) => c.sourceId === bug.id);
    assert.equal(cueColor(cue, record.graphicColors[cue.sourceId], routeColor(record.rundownColors)), '#00aa00');
    store.setCueAccentColor(show.id, cue.id, '#0000aa');
    const cued = read(store, show.id);
    assert.equal(cueColor(cued.cues.find((c) => c.id === cue.id), cued.graphicColors[cue.sourceId], routeColor(cued.rundownColors)), '#0000aa');
  });
});

test('a pasted copy wears its graphic colour, since it is a cue of the same graphic', async () => {
  await withStore(async (store) => {
    const show = store.createShowNamed('P');
    store.addGraphicToShow(show.id, template('Strap'));
    const record0 = read(store, show.id);
    store.setGraphicColor(show.id, record0.graphics[0].id, '#123456');
    const record = read(store, show.id);
    const clip = store.copyClip(record, [record.cues[0].id]);
    let n = 0;
    const pasted = store.pasteCopies(record, clip, { after: record.cues[0].id }, () => `copy-${++n}`);
    assert.ok(!('refused' in pasted), pasted.refused);
    const copy = pasted.cues.find((c) => c.id === 'copy-1');
    assert.equal(cueColor(copy, record.graphicColors[copy.sourceId], routeColor(record.rundownColors)), '#123456');
  });
});

test('a pack carries each graphic colour, and a pack without one reads unchanged', async () => {
  await withStore(async (store) => {
    const show = store.createShowNamed('P');
    store.addGraphicToShow(show.id, template('Strap'));
    store.addGraphicToShow(show.id, template('Bug'));
    const [strap] = read(store, show.id).graphics;
    store.setGraphicColor(show.id, strap.id, '#abcdef');
    const file = await store.buildPack(read(store, show.id));
    assert.deepEqual(file.graphics.map((g) => [g.name, g.accentColor ?? null]), [['Strap', '#abcdef'], ['Bug', null]]);
    const { pack, error } = store.parsePack(JSON.stringify(file));
    assert.equal(error, null);
    assert.deepEqual(pack.graphics.map((g) => g.accentColor ?? null), ['#abcdef', null]);
    // An unreadable colour in a file is dropped, never an error.
    file.graphics[1].accentColor = 'blue';
    assert.deepEqual(store.parsePack(JSON.stringify(file)).pack.graphics.map((g) => g.accentColor ?? null), ['#abcdef', null]);
  });
});
