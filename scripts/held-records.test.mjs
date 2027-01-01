// guards: src/model/heldRecords.ts, src/model/shows.ts, src/model/library.ts, src/model/teamShows.ts, src/model/rundownHistory.ts
// Stored records held parsed (docs/work-specs/per-document-library-storage, step 1): a copy is what
// JSON would give back, an edit parses nothing (AC-3), and no caller can change the store (AC-4).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import { findHeld, HeldList, heldReader, readHeld, replaceHeld, sameStored, sharedCopy, shareList, storeByRecord, storedCopy, writeHeld } from '../src/model/heldRecords.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'held-records-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const kept = new Map();
globalThis.window = new EventTarget();
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => kept.set(k, String(v)),
  removeItem: (k) => kept.delete(k),
  key: (i) => [...kept.keys()][i] ?? null,
  get length() { return kept.size; },
};
const entry = path.join(dir, 'entry.ts');
writeFileSync(entry, ['shows', 'library', 'teamShows', 'rundownHistory'].map((m) => `export * as ${m} from ${JSON.stringify(path.join(root, 'src/model', `${m}.ts`).replaceAll('\\', '/'))};`).join('\n'));
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'model.mjs'), output[0].code);
const { shows, library, teamShows, rundownHistory } = await import(pathToFileURL(path.join(dir, 'model.mjs')).href);

/** The characters `run` parses in stored documents: the small parses of a cue's own fields are not. */
function parsedBy(run) {
  const parse = JSON.parse, seen = [];
  JSON.parse = (text, ...rest) => { if (String(text).includes('"graphics"') || String(text).includes('"template"')) seen.push(String(text).length); return parse(text, ...rest); };
  try { run(); } finally { JSON.parse = parse; }
  return seen;
}

const json = (value) => JSON.stringify(value);
const viaJson = (value) => JSON.parse(json(value));

/** Values of every kind a record can hold, some that JSON changes, from a fixed seed. */
function* values(count) {
  let state = 7;
  const pick = (n) => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  const leaf = () => [undefined, null, true, 0, -0, 1.5, NaN, Infinity, '', 'text', 'dash –', '\ud800', () => 1, Symbol('s'), new Date(0), new Map([[1, 2]]), Object(3)][pick(17)];
  const make = (depth) => {
    const kind = depth ? pick(3) : 0;
    if (kind === 0) return leaf();
    if (kind === 1) return Array.from({ length: pick(4) }, () => make(depth - 1));
    return Object.fromEntries(Array.from({ length: pick(5) }, () => [['a', 'b', '1', '0', 'z', '__proto__'][pick(6)], make(depth - 1)]));
  };
  for (let i = 0; i < count; i++) yield { root: make(4) };
}

test('a copy is what writing and reading JSON gives, member for member', () => {
  const all = [...values(4000)];
  for (const value of all) {
    const copy = storedCopy(value);
    assert.equal(json(copy), json(value));
    assert.deepStrictEqual(copy, viaJson(value));
    assert.ok(sameStored(value, copy), json(value));
  }
  for (let i = 1; i < all.length; i++) assert.equal(sameStored(all[i], storedCopy(all[i - 1])), json(all[i]) === json(all[i - 1]));
  assert.equal(sameStored({ a: 1, b: 2 }, { b: 2, a: 1 }), false, 'another order is another text');
  assert.equal(sameStored([], {}), false);
  assert.equal(sameStored({}, []), false);
});

test('a read of a held record is that copy too, and shares nothing a caller can change', () => {
  for (const value of values(4000)) {
    const text = json([value]), first = readHeld('copies', text);
    assert.deepStrictEqual(first, JSON.parse(text));
    assert.equal(json(first), text);
    (function spoil(v) { for (const key of Object.keys(v)) { if (v[key] && typeof v[key] === 'object') spoil(v[key]); delete v[key]; } })(first);
    assert.equal(json(readHeld('copies', text)), text);
  }
});

test('an edit to one record neither copies nor compares another (AC-2)', () => {
  const looked = [];
  const other = (id) => new Proxy({ id, big: {} }, { get: (record, key) => { looked.push(key); return record[key]; }, ownKeys: () => assert.fail(`${id} was read`) });
  const list = new HeldList([other('a'), { id: 'b', n: 1 }, other('c')]);
  storeByRecord('one', true);
  try {
    const is = (record) => record.id === 'b';
    const own = findHeld('one', list, is);
    own.n = 2;
    const next = replaceHeld('one', list, is, own);
    assert.deepEqual([...new Set(looked)], ['id'], 'the others are only told apart');
    assert.ok(next.records[0] === list.records[0] && next.records[2] === list.records[2]);
    assert.deepEqual(next.records[1], { id: 'b', n: 2 });
    assert.equal(list.records[1].n, 1);
    assert.equal(replaceHeld('one', next, (record) => record.id === 'gone', own), null);
  } finally { storeByRecord('one', false); }
});

test('held records answer only for their own text, and an unknown text is parsed', () => {
  const first = [{ id: 'a', n: 1 }], second = [{ id: 'a', n: 2 }], other = json([{ id: 'b' }]);
  const one = writeHeld('k', first);
  assert.equal(one, json(first));
  first[0].n = 99;
  assert.deepEqual(readHeld('k', one), [{ id: 'a', n: 1 }], 'the caller\'s object is not the held one');
  const before = heldReader('k');
  const two = writeHeld('k', second);
  // A write not in use yet stands beside the text still being read, and neither is parsed again.
  assert.deepEqual(parsedBy(() => { readHeld('k', one); readHeld('k', two); before(one); }), []);
  assert.deepEqual(before(one), [{ id: 'a', n: 1 }], 'a reader keeps the list it was made from');
  assert.deepEqual(before(other), [{ id: 'b' }]);
  assert.deepEqual(readHeld('k', two), second, 'text that was only looked at is not taken for the key\'s own');
  assert.deepEqual(readHeld('k', other), [{ id: 'b' }], 'another tab\'s write is read');
  assert.equal(findHeld('k', other, (r) => r.id === 'missing'), undefined);
  assert.throws(() => readHeld('k', '{damaged'));
  assert.deepEqual(readHeld('k', other), [{ id: 'b' }], 'damage leaves the held records alone');
});

const at = '2026-01-01T00:00:00.000Z';
const template = (name) => ({ name, type: 'lower-third', resolution: { width: 1920, height: 1080 }, fps: 50, html: '', css: 'css '.repeat(50), js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }], settings: {}, layers: [], assets: [] });
const production = (id, extra = {}) => ({
  id, version: 2, name: id, updatedAt: at,
  graphics: [{ id: `${id}-g`, name: 'Strap', type: 'lower-third', savedAt: at, designAt: at, template: template('Strap') }],
  cues: [{ id: 'c', sourceId: `${id}-g`, label: 'Cue', values: { f0: 'Ada' } }], ...extra,
});
const graphic = (id) => ({ id, version: 1, name: id, type: 'lower-third', packageId: null, template: template(id), entries: [], activeEntryId: null, createdAt: at, updatedAt: at });
function seed() {
  kept.set('spx-gfx-shows', json([production('p'), production('q')]));
  kept.set('spx-gfx-graphics', json([graphic('g1'), graphic('g2')]));
  teamShows.applyServerTeamShows([production('t', { teamId: 'team' })]);
  shows.loadShows(); library.loadGraphics();
}

test('an edit, the page\'s re-read after it and its undo step parse no stored document (AC-3)', () => {
  seed();
  const page = () => { shows.loadShows(); library.loadGraphics(); };
  window.addEventListener('spx-data-changed', page);
  const history = new rundownHistory.RundownHistory();
  const typed = (id, teamId) => {
    const before = rundownHistory.rundownSlice(shows.loadEditableShow(id, teamId));
    const result = shows.updateShowCueChecked(id, 'c', { label: 'Typed', note: null, values: { f0: 'Grace' } }, rundownHistory.cueTextKey(before, 'c'));
    assert.equal(result.error, null);
    history.record(before, rundownHistory.rundownSlice(shows.loadEditableShow(id, teamId)), 'Edit cue');
  };
  try {
    assert.deepEqual(parsedBy(() => {
      shows.updateShowCue('p', 'c', { label: 'Edited' });
      typed('p');
      shows.updateShowCue('t', 'c', { label: 'Edited by the team' });
      typed('t', 'team');
      assert.equal(library.updateGraphic('g1', { name: 'Renamed' }).error, null);
      assert.equal(library.graphicById('g1').name, 'Renamed');
    }), []);
  } finally { window.removeEventListener('spx-data-changed', page); }
  assert.equal(history.undo.length, 2);
  assert.equal(JSON.parse(kept.get('spx-gfx-shows'))[0].cues[0].label, 'Typed', 'and each edit is stored');
  assert.equal(shows.loadEditableShow('t', 'team').cues[0].values.f0, 'Grace');
  assert.equal(JSON.parse(kept.get('spx-gfx-graphics'))[0].name, 'Renamed');
});

test('changing what a read returned leaves the store and later reads as they were (AC-4)', () => {
  seed();
  const spoil = (record) => {
    record.name = 'spoiled';
    if (record.cues) { record.cues[0].values.f0 = 'spoiled'; record.cues.push({}); record.graphics[0].template.fields.length = 0; }
    else { record.template.fields[0].title = 'spoiled'; record.entries.push({}); }
  };
  const reads = {
    loadShows: () => shows.loadShows(), loadAllShows: () => shows.loadAllShows(),
    loadEditableShow: () => [shows.loadEditableShow('p', undefined), shows.loadEditableShow('t', 'team')],
    loadGraphics: () => library.loadGraphics(), graphicById: () => [library.graphicById('g1')],
    loadTeamShows: () => teamShows.loadTeamShows(),
    'an edit\'s own answer': () => shows.updateShowCueChecked('p', 'c', { label: 'Same' }).shows,
    'an undo slice': () => { const show = shows.loadEditableShow('p', undefined); const slice = rundownHistory.rundownSlice(show); return [{ ...slice, cues: slice.cues, graphics: slice.graphics }]; },
  };
  for (const [name, read] of Object.entries(reads)) {
    read();
    const all = () => json([shows.loadShows(), library.loadGraphics(), kept.get('spx-gfx-shows'), kept.get('spx-gfx-graphics')]);
    const expected = read === reads["an edit's own answer"] ? null : all();
    const got = read();
    const stands = expected ?? all();
    got.forEach(spoil);
    assert.equal(all(), stands, name);
  }
  // Nor does a record a caller goes on editing after it was saved.
  const mine = production('p', { name: 'Saved' });
  shows.upsertShow(mine);
  mine.cues[0].label = 'after the save';
  assert.equal(shows.loadShows().find((s) => s.id === 'p').cues[0].label, 'Cue');
});

test('an edit\'s answer is every production as the edit left it, whenever it is read', () => {
  seed();
  const first = shows.updateShowCueChecked('p', 'c', { label: 'First' });
  const second = shows.updateShowCueChecked('p', 'c', { label: 'Second' });
  shows.updateShowCue('q', 'c', { label: 'Later' });
  const label = (answer, id) => answer.shows.find((s) => s.id === id).cues[0].label;
  assert.deepEqual([label(first, 'p'), label(first, 'q'), label(second, 'p'), label(second, 'q')], ['First', 'Cue', 'Second', 'Cue']);
  assert.deepEqual(first.shows.map((s) => s.id), ['p', 'q', 't']);
  assert.equal(first.edited, first.shows[0]);
  assert.equal({ ...first }.edited, undefined, 'an answer made from this one says nothing of which production');
  assert.deepEqual(shows.loadShows().map((s) => s.cues[0].label), ['Second', 'Later', 'Cue']);
  // One tombstone more or less in the list, or an unknown production, changes nobody else.
  shows.deleteShow('q');
  assert.equal(shows.updateShowCueChecked('q', 'c', { label: 'Gone' }).edited, undefined);
  shows.updateShowCue('p', 'c', { label: 'Third' });
  assert.deepEqual(shows.loadAllShows().map((s) => [s.id, !!s.deleted]), [['p', false], ['q', true]]);
});

test('an edit that changes nothing personal writes nothing personal (#2686)', () => {
  seed();
  // Read shapes are stored by the first write; from then on the list is as it is read.
  shows.updateShowCue('p', 'c', { label: 'Once' });
  const stored = kept.get('spx-gfx-shows');
  let teamOnly;
  const heard = (e) => { teamOnly = e.detail?.teamOnly; };
  window.addEventListener('spx-data-changed', heard);
  shows.updateShowCue('t', 'c', { label: 'Team only' });
  window.removeEventListener('spx-data-changed', heard);
  assert.equal(teamOnly, true);
  assert.equal(kept.get('spx-gfx-shows'), stored);
});

test('an edit to a team production leaves the personal list alone, whatever shape its records have', () => {
  // The whole list written again from this tab's copy would put back what another tab has saved since.
  seed();
  const moved = { ...production('t'), deleted: true }, older = production('older');
  delete older.version; delete older.updatedAt;
  const text = json([moved, production('p'), older]);
  kept.set('spx-gfx-shows', text);
  let teamOnly;
  const heard = (e) => { teamOnly = e.detail?.teamOnly; };
  window.addEventListener('spx-data-changed', heard);
  shows.updateShowCue('t', 'c', { label: 'Team only' });
  window.removeEventListener('spx-data-changed', heard);
  assert.equal(teamOnly, true);
  assert.equal(kept.get('spx-gfx-shows'), text);
  assert.equal(shows.loadEditableShow('t', 'team').cues[0].label, 'Team only');
});

test('a tombstone that shares a live production\'s id is not shown as a second one', () => {
  kept.set('spx-gfx-shows', json([{ ...production('p'), deleted: true }, production('p')]));
  assert.deepEqual(shows.updateShowCueChecked('p', 'c', { label: 'Edited' }).shows.filter((s) => s.id === 'p').map((s) => s.cues[0].label), ['Edited']);
});

test('a list stored by record names the same object for what did not change', () => {
  let before;
  for (const { root } of values(400)) {
    const plain = storedCopy({ root });
    assert.equal(json(sharedCopy({ root }, before)), json(viaJson({ root })), 'whatever it borrows from, it says the same');
    assert.equal(sharedCopy({ root }, plain), plain, 'nothing changed: the held object itself');
    before = plain;
  }
  const design = (id) => ({ id, template: { css: id } });
  const list = new HeldList([{ id: 'a', graphics: [design('g1'), design('g2')], cues: [{ id: 'c', label: 'x' }] }, { id: 'b', graphics: [] }]);
  const edited = storedCopy(list.records);
  edited[0].cues[0].label = 'y';
  edited[0].graphics.reverse();
  const next = shareList(edited, [list]);
  assert.equal(next.records[1], list.records[1]);
  assert.notEqual(next.records[0], list.records[0]);
  assert.equal(next.records[0].graphics[0], list.records[0].graphics[1], 'a design that only moved is the same design');
  assert.equal(list.records[0].cues[0].label, 'x', 'the held record is untouched');
  assert.equal(shareList(storedCopy(list.records), [list]), list, 'an unchanged list is the list');
});

test('a key stored by record is read and written as its records', () => {
  storeByRecord('by-record', true);
  try {
    const list = writeHeld('by-record', [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]);
    assert.ok(list instanceof HeldList);
    const read = readHeld('by-record', list);
    read[0].n = 3;
    assert.equal(list.records[0].n, 1);
    const next = writeHeld('by-record', read);
    assert.equal(next.records[1], list.records[1]);
    assert.deepEqual(findHeld('by-record', next, (r) => r.id === 'a'), { id: 'a', n: 3 });
    assert.deepEqual(heldReader('by-record')(list), [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]);
  } finally { storeByRecord('by-record', false); }
});

test('an edit stored after another tab\'s save is dated after it, so the sync sends it', () => {
  const now = Date.now();
  for (const saved of [new Date(now + 60_000).toISOString(), new Date(now - 60_000).toISOString()]) {
    kept.clear();
    const show = shows.createShowNamed('Two tabs');
    shows.addGraphicToShow(show.id, { name: 'Strap', type: 'lower-third', html: '<p id="f0"></p>', css: '', js: '', assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }], resolution: { width: 1920, height: 1080 }, fps: 50 });
    const own = () => shows.loadShows().find((s) => s.id === show.id);
    if (!own().cues?.length) shows.addShowCue(show.id, own().graphics[0].id, { label: 'Cue' });
    const stored = own();
    // What the other tab saved: later than this tab's edit, as its write landed first.
    kept.set('spx-gfx-shows', json([{ ...stored, updatedAt: saved }]));
    const cue = own().cues[0];
    const { error } = shows.updateShowCueChecked(show.id, cue.id, { label: 'Edited', note: null, values: cue.values }, rundownHistory.cueTextKey(own(), cue.id));
    assert.equal(error, null);
    assert.equal(own().cues[0].label, 'Edited');
    assert.ok(own().updatedAt > saved, `${own().updatedAt} is not after ${saved}`);
  }
});

test('two different versions of a production never share a time', () => {
  const at = (ms) => new Date(1_800_000_000_000 + ms).toISOString();
  assert.equal(shows.editTime(at(9), at(5), at(5)), at(9), 'nothing saved meanwhile: the time it was made');
  assert.equal(shows.editTime(at(9), at(9), at(5)), at(10), 'the other tab saved in the same millisecond');
  assert.equal(shows.editTime(at(9), at(12), at(5)), at(13), 'the other tab saved a later edit first');
  assert.equal(shows.editTime(at(9), at(7), at(5)), at(10), 'this tab showed its edit without that save at 9');
});

test('several cues get their values in one write; one that is gone, or that is not named, is left as it is', () => {
  const cues = ['c', 'd', 'e'].map((id) => ({ id, sourceId: 'p-g', label: id, note: 'n', values: { f0: 'Ada', f1: 'kept' } }));
  kept.set('spx-gfx-shows', json([production('p', { cues })]));
  shows.loadShows();
  let told = 0;
  const heard = () => { told += 1; };
  window.addEventListener('spx-data-changed', heard);
  try {
    const answer = shows.updateShowCuesChecked('p', new Map([['c', { f0: 'South' }], ['d', { f0: 'South' }], ['gone', { f0: 'South' }]]));
    assert.equal(answer.error, null);
    assert.deepEqual(answer.shows[0].cues.map(({ label, note, values }) => [label, note, values.f0, values.f1]), [['c', 'n', 'South', 'kept'], ['d', 'n', 'South', 'kept'], ['e', 'n', 'Ada', 'kept']]);
    assert.ok(told <= 1, 'one write');
  } finally { window.removeEventListener('spx-data-changed', heard); }
});
