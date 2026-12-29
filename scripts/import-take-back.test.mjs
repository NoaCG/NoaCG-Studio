// guards: src/model/templateSet.ts, src/model/takeBack.ts, src/model/keptWrite.ts, src/packs/graphicsPack.ts
//
// AN IMPORT OR A SET THAT FAILS TAKES BACK WHAT IT MADE, AND NOTHING ELSE (#4780). The storage here
// refuses the writes a test names, in the middle of the save. What the browser's database adds (a
// refusal that comes back later) is e2e/pack-import.spec.ts.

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
const dir = mkdtempSync(path.join(tmpdir(), 'import-take-back-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const stored = new Map();
/** Whether the storage refuses this write; a test sets it. */
let refuses = () => false;
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => {
    if (refuses(k, String(v))) throw new DOMException('full', 'QuotaExceededError');
    stored.set(k, String(v));
  },
  removeItem: (k) => stored.delete(k),
  key: (i) => [...stored.keys()][i] ?? null,
  get length() { return stored.size; },
};

const entry = path.join(dir, 'entry.ts');
const from = (file) => JSON.stringify(path.join(root, file));
writeFileSync(entry, `export * as shows from ${from('src/model/shows.ts')};
export * as library from ${from('src/model/library.ts')};
export { saveTemplateSetToProduction as save } from ${from('src/model/templateSet.ts')};\n`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'set.mjs'), output[0].code);
const { shows, library, save } = await import(pathToFileURL(path.join(dir, 'set.mjs')).href);

const template = (name) => ({ name, type: 'lower-third', html: '', css: '', js: '', assets: [], fields: [], resolution: { width: 1920, height: 1080 }, fps: 50 });
const SET = ['One', 'Two', 'Three'].map(template);
const NEW = { kind: 'new', name: 'Evening' };
const SHOWS = 'spx-gfx-shows', GRAPHICS = 'spx-gfx-graphics';
const graphicsIn = () => library.loadGraphics().map((g) => g.name).sort();
const showsIn = () => shows.loadShows().map((s) => [s.name, s.graphics.map((g) => g.name)]);
/** Wait until the clock has moved, so an edit made now is later than the last one. */
const tick = () => { for (const at = Date.now(); Date.now() <= at;); };

beforeEach(() => { refuses = () => false; stored.clear(); });

for (const [step, refused] of [
  ['the second graphic', (k, v) => k === GRAPHICS && v.includes('"Two"') && !v.includes('"deleted":true')],
  ['the production', (k, v) => k === SHOWS && v.includes('Evening') && !v.includes('"deleted":true')],
  ['the second add', (k, v) => k === SHOWS && v.includes('"Two"') && !v.includes('"deleted":true')],
]) {
  test(`refused at ${step}: nothing of the set is left, and it goes in once there is room`, async () => {
    refuses = refused;
    await assert.rejects(save(SET, 'Set', NEW), (e) => /^Browser storage is full[^.]*\.?$/.test(e.message));
    assert.deepEqual([showsIn(), graphicsIn()], [[], []]);
    refuses = () => false;
    await save(SET, 'Set', NEW);
    assert.deepEqual([showsIn(), graphicsIn()], [[['Evening', ['One', 'Two', 'Three']]], ['One', 'Three', 'Two']]);
  });
}

test('a refusal while the pack fills the production takes both back', async () => {
  const finish = () => { throw new Error('The pins could not be saved.'); };
  await assert.rejects(save(SET, 'Set', NEW, undefined, { finish }), { message: 'The pins could not be saved.' });
  assert.deepEqual([showsIn(), graphicsIn()], [[], []]);
});

test('a set is two writes however many graphics it has, and nobody is shown a production half made', async () => {
  const mine = shows.createShowNamed('Mine');
  const writes = [], seen = [];
  refuses = (k) => { writes.push(k); return false; };
  const look = () => seen.push(showsIn().map(([name, pool]) => `${name} ${pool.length}`));
  globalThis.window = new EventTarget();
  window.addEventListener('spx-data-changed', look);
  let inside;
  try {
    const show = await save(SET, 'Set', NEW, undefined, { finish: (id) => {
      shows.setShowLoudnessTarget(id, -20);
      // Two edits that go onto the stored list again as they land, as a pack's data connections do.
      shows.setFieldBindings(id, [{ graphic: 'One', fieldId: 'f0', path: 'home.name' }]);
      shows.setFieldBindings(id, [{ graphic: 'Two', fieldId: 'f0', path: 'away.name' }]);
      inside = showsIn();
    } });
    assert.deepEqual(shows.loadShows().find((s) => s.id === show.id), JSON.parse(JSON.stringify(show)));
    assert.equal(show.loudnessTarget, -20);
    assert.deepEqual(Object.keys(show.bindings), ['One', 'Two']);
  } finally { delete globalThis.window; }
  assert.deepEqual(writes, [GRAPHICS, SHOWS]);
  assert.deepEqual(seen, [['Mine 0'], ['Mine 0', 'Evening 3']]);
  assert.deepEqual(inside, [['Evening', ['One', 'Two', 'Three']]], 'the build sees its own production only');
  assert.ok(shows.loadShows().some((s) => s.id === mine.id));
});

test('two graphics of one name in a set, and one the library has, each get a name of their own', async () => {
  library.createGraphic(template('One'), { name: 'One' });
  await save([template('One'), template('Two'), template('One')], 'Set', NEW);
  assert.deepEqual(graphicsIn(), ['One', 'One 2', 'One 3', 'Two']);
});

test('storage that refuses the removal too: the message says what is left', async () => {
  refuses = (k, v) => (k === SHOWS && v.includes('Evening')) || (k === GRAPHICS && v.includes('"deleted":true'));
  await assert.rejects(save(SET, 'Set', NEW), /New graphics still in the library: 3\.$/);
  assert.deepEqual(showsIn(), []);
});

test('a production that was there before keeps everything it has, and its new graphics stay in the library', async () => {
  const mine = shows.createShowNamed('Mine');
  shows.addGraphicToShow(mine.id, template('Clock'));
  refuses = (k, v) => k === SHOWS && v.includes('"Two"');
  await assert.rejects(save(SET, 'Set', { kind: 'existing', id: mine.id }), /“Mine” already has 1 of the new graphics\.$/);
  assert.deepEqual(showsIn(), [['Mine', ['Clock', 'One']]]);
  assert.deepEqual(graphicsIn(), ['One']);
});

test('a production deleted before the import reached it: the new one made instead is taken back', async () => {
  refuses = (k, v) => k === SHOWS && v.includes('"Two"') && !v.includes('"deleted":true');
  await assert.rejects(save(SET, 'Set', { kind: 'existing', id: 'gone' }));
  assert.deepEqual([showsIn(), graphicsIn()], [[], []]);
});

test('a graphic that was in the library before is never removed', async () => {
  const { doc } = library.createGraphic(template('One'), { name: 'One' });
  const before = library.loadGraphics();
  refuses = (k, v) => k === SHOWS && v.includes('Evening') && !v.includes('"deleted":true');
  await assert.rejects(save(SET, 'Set', NEW, undefined, { reuse: [doc] }));
  assert.deepEqual(library.loadGraphics(), before);
});

test('a production deleted while the set goes into it is said, and its graphics are taken back', async () => {
  const mine = shows.createShowNamed('Mine');
  const going = save(SET, 'Set', { kind: 'existing', id: mine.id }, undefined, { finish: (id) => shows.deleteShow(id) });
  await assert.rejects(going, { message: 'That show no longer exists.' });
  assert.deepEqual([showsIn(), graphicsIn()], [[], []]);
});

// The graphics are stored when `save` first waits, so what is done right after the call is somebody's
// own work on them before the production is refused.
const failing = () => save(SET, 'Set', NEW, undefined, { finish: () => { throw new Error('Refused.'); } });

test('a graphic somebody changed meanwhile stays', async () => {
  const going = failing();
  tick();
  library.updateGraphic(library.loadGraphics().find((g) => g.name === 'Two').id, { folder: 'Mine' });
  await assert.rejects(going, /New graphics still in the library: 1\.$/);
  assert.deepEqual([showsIn(), graphicsIn()], [[], ['Two']]);
});

test('a graphic that another production uses by now stays', async () => {
  const mine = shows.createShowNamed('Mine');
  const going = failing();
  const two = library.loadGraphics().find((g) => g.name === 'Two');
  shows.addGraphicToShow(mine.id, two.template, { graphicId: two.id });
  await assert.rejects(going, { message: 'Refused.' });
  assert.deepEqual([showsIn(), graphicsIn()], [[['Mine', ['Two']]], ['Two']]);
});
