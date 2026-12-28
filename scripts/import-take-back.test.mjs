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

test('storage that refuses the removal too: the message says what is left, and nothing points at a graphic that is gone', async () => {
  refuses = (k, v) => k === SHOWS && (v.includes('"Two"') || v.includes('"deleted":true'));
  await assert.rejects(save(SET, 'Set', NEW), /storage is full.* The unfinished production “Evening” is still on Home\.$/);
  assert.deepEqual(showsIn(), [['Evening', ['One']]]);
  assert.deepEqual(graphicsIn(), ['One']);

  stored.clear();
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

test('a production or a graphic somebody changed meanwhile stays', async () => {
  // The refusal is known at once here, so the edit is made right behind it.
  const failing = (edit) => save(SET, 'Set', NEW, undefined, { finish: (id) => {
    queueMicrotask(() => { tick(); edit(id); });
    throw new Error('Refused.');
  } });
  await assert.rejects(failing((id) => shows.setShowLoudnessTarget(id, -20)), /^Error: Refused\. The unfinished production “Evening” is still on Home\.$/);
  assert.deepEqual([showsIn(), graphicsIn()], [[['Evening', ['One', 'Two', 'Three']]], ['One', 'Three', 'Two']]);

  stored.clear();
  await assert.rejects(failing(() => library.updateGraphic(library.loadGraphics().find((g) => g.name === 'Two').id, { folder: 'Mine' })), /New graphics still in the library: 1\.$/);
  assert.deepEqual([showsIn(), graphicsIn()], [[], ['Two']]);
});

test('a graphic that another production uses by now stays', async () => {
  const mine = shows.createShowNamed('Mine');
  await assert.rejects(save(SET, 'Set', NEW, undefined, { finish: () => {
    const two = library.loadGraphics().find((g) => g.name === 'Two');
    shows.addGraphicToShow(mine.id, two.template, { graphicId: two.id });
    throw new Error('Refused.');
  } }), { message: 'Refused.' });
  assert.deepEqual([showsIn(), graphicsIn()], [[['Mine', ['Two']]], ['Two']]);
});
