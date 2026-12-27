// THE CUE'S COLOUR (#2302): three levels, the most specific wins - the cue's own, then its graphic's
// (`Show.graphicColors`), then the channel's (`Show.rundownColors`). Old productions read as before,
// a removed graphic's colour stays for an undo, a copy keeps it, and a pack carries it.
// The lists a cue keeps ordered by hand (#4568) travel the same ways.
// guards: src/model/outputSetup.ts, src/model/handOrdered.ts, src/model/shows.ts, src/packs/graphicsPack.ts

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

import { cueColor, graphicsRouteColor, routeColor } from '../src/model/outputSetup.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'cue-colour-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('the most specific colour wins: cue, then graphic, then channel', () => {
  const channel = routeColor({ 'channel:2': '#222222' }, 2);
  assert.equal(channel, '#222222');
  assert.equal(cueColor('#111111', '#333333', channel), '#111111');
  assert.equal(cueColor(undefined, '#333333', channel), '#333333');
  assert.equal(cueColor(undefined, undefined, channel), '#222222');
  // An unreadable value at a level is no colour: the next level shows.
  assert.equal(cueColor('red', 'nope', channel), '#222222');
  assert.equal(cueColor('#ABCDEF', undefined, channel), '#abcdef');
});

test('an old production reads exactly as before: cue colour, then route colour', () => {
  // No graphicColors at all, as every production saved before #2302.
  const old = { rundownColors: { output: '#445566', 'channel:1': '#778899' } };
  assert.equal(cueColor(undefined, undefined, routeColor(old.rundownColors)), '#445566');
  assert.equal(cueColor(undefined, undefined, routeColor(old.rundownColors, 1)), '#778899');
  assert.equal(cueColor('#010203', undefined, routeColor(old.rundownColors)), '#010203');
  // And with nothing set, the built-in channel tones.
  assert.equal(cueColor(undefined, undefined, routeColor(undefined)), '#7dd3fc');
  assert.equal(cueColor(undefined, undefined, routeColor(undefined, 2)), '#c4b5fd');
});

test('NoaCG graphics follow their server channel\'s own colour, and read as before without one', () => {
  // No server, or no colour of its own on the graphics channel: the output colour, as always.
  assert.equal(graphicsRouteColor({ output: '#445566' }), '#445566');
  assert.equal(graphicsRouteColor({ output: '#445566' }, 1), '#445566');
  assert.equal(graphicsRouteColor(undefined, 3), routeColor(undefined));
  // The channel they air on has its own colour: the chip that says so is right about them.
  assert.equal(graphicsRouteColor({ output: '#445566', 'channel:1': '#22aa44' }, 1), '#22aa44');
  assert.equal(graphicsRouteColor({ 'channel:2': '#22aa44' }, 1), routeColor(undefined), 'another channel\'s colour is not theirs');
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
    `export { rundownSlice, replaceRundown } from ${JSON.stringify(path.join(root, 'src/model/rundownHistory.ts'))};`,
    `export { buildPack, installPack, parsePack } from ${JSON.stringify(path.join(root, 'src/packs/graphicsPack.ts'))};`,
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

test('a graphic colour is set and reset, and stays when its graphic is removed', async () => {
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
    // Removing a graphic keeps its colour, so an undo that brings it back brings the colour too.
    store.removeShowGraphic(show.id, strap.id);
    assert.equal(read(store, show.id).graphicColors[strap.id], '#aa0000');
    const bugAgain = bug;
    // Every cue of a graphic wears its colour, and the cue's own still wins.
    store.setGraphicColor(show.id, bugAgain.id, '#00aa00');
    const record = read(store, show.id);
    const cue = record.cues.find((c) => c.sourceId === bugAgain.id);
    assert.equal(cueColor(cue.accentColor, record.graphicColors[cue.sourceId], routeColor(record.rundownColors)), '#00aa00');
    store.setCueAccentColor(show.id, cue.id, '#0000aa');
    const cued = read(store, show.id);
    assert.equal(cueColor(cued.cues.find((c) => c.id === cue.id).accentColor, cued.graphicColors[cue.sourceId], routeColor(cued.rundownColors)), '#0000aa');
  });
});

test('undoing the removal of a graphic\'s last cue brings its colour back', async () => {
  await withStore(async (store) => {
    const show = store.createShowNamed('P');
    store.addGraphicToShow(show.id, template('Strap'));
    const [strap] = read(store, show.id).graphics;
    store.setGraphicColor(show.id, strap.id, '#abcdef');
    const before = store.rundownSlice(read(store, show.id));
    for (const c of read(store, show.id).cues) store.removeShowCue(show.id, c.id);
    const removed = read(store, show.id);
    assert.equal(removed.graphics.length, 0, 'the last cue took its graphic with it');
    const undone = store.replaceRundown(removed, store.rundownSlice(removed), before);
    assert.equal(undone.refused, null);
    const cue = undone.show.cues[0];
    assert.equal(cue.sourceId, strap.id);
    assert.equal(cueColor(cue.accentColor, undone.show.graphicColors?.[cue.sourceId], routeColor(undone.show.rundownColors)), '#abcdef');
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
    assert.equal(cueColor(copy.accentColor, record.graphicColors[copy.sourceId], routeColor(record.rundownColors)), '#123456');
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

test('the lists ordered by hand stay with a copy, an undo and a pack, and a malformed value is none', async () => {
  await withStore(async (store) => {
    const show = store.createShowNamed('P');
    store.addGraphicToShow(show.id, { ...template('Strap'), js: 'function play() {}\nfunction stop() {}\nfunction update(data) {}' });
    const cueOf = () => read(store, show.id).cues[0];
    const id = cueOf().id, before = store.rundownSlice(read(store, show.id));
    const put = (key, byHand) => assert.equal(store.setCueHandOrdered(show.id, id, key, byHand).error, null);
    put('f2', true); put('f0', true); put('f0', true);
    assert.deepEqual(cueOf().handOrdered, ['f0', 'f2']);
    const record = read(store, show.id);
    const pasted = store.pasteCopies(record, store.copyClip(record, [id]), { after: id }, () => 'copy');
    assert.deepEqual(pasted.cues.find((c) => c.id === 'copy').handOrdered, ['f0', 'f2']);
    const undone = store.replaceRundown(record, store.rundownSlice(record), before);
    assert.equal('handOrdered' in undone.show.cues[0], false);

    const file = await store.buildPack(record);
    assert.deepEqual(file.cues[0].handOrdered, ['f0', 'f2']);
    const installed = await store.installPack(store.parsePack(JSON.stringify(file)).pack);
    assert.deepEqual(installed.cues[0].handOrdered, ['f0', 'f2']);
    for (const bad of ['f0', { f0: true }, [1], [], null]) {
      file.cues[0].handOrdered = bad;
      assert.equal('handOrdered' in store.parsePack(JSON.stringify(file)).pack.rundown[0], false, JSON.stringify(bad));
    }
    put('f0', false); put('f2', false);
    assert.equal('handOrdered' in cueOf(), false);
  });
});
