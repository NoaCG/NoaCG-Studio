// guards: src/model/shows.ts
// What one cue edit costs on a browser holding several productions (#3192): only the edited
// production is parsed and stringified, the stored text stays exactly what a whole write gives,
// and a list this tab did not write is read again.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'cue-edit-cost-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const KEY = 'spx-gfx-shows';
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
const model = (file) => JSON.stringify(path.join(root, 'src/model', file).replaceAll('\\', '/'));
writeFileSync(entry, `export * as shows from ${model('shows.ts')};\nexport * as teamShows from ${model('teamShows.ts')};\n`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'model.mjs'), output[0].code);
const { shows, teamShows } = await import(pathToFileURL(path.join(dir, 'model.mjs')).href);

const BULK = 'x'.repeat(50_000);
const record = (id, extra = {}) => ({
  id, version: 2, name: `${id} "å" ],[`, updatedAt: '2026-01-01T00:00:00.000Z', graphics: [],
  cues: [{ id: `${id}-cue`, sourceId: 'g', label: id, note: BULK, values: { f0: id } }], ...extra,
});
const stored = () => JSON.parse(kept.get(KEY));
const edit = (id, label) => shows.updateShowCueChecked(id, `${id}-cue`, { label });

/** Characters of the large texts parsed and stringified while `run` runs. */
function cost(run) {
  const { parse, stringify } = JSON;
  let parsed = 0, written = 0;
  JSON.parse = (text, ...rest) => { parsed += String(text).length; return parse(text, ...rest); };
  JSON.stringify = (...args) => { const text = stringify(...args); written += text?.length ?? 0; return text; };
  try { run(); } finally { Object.assign(JSON, { parse, stringify }); }
  return { parsed, written };
}

beforeEach(() => {
  teamShows.clearTeamShows();
  kept.set(KEY, JSON.stringify([record('a'), record('gone', { deleted: true }), record('b'), record('c')]));
});

test('after the first edit, an edit parses and stringifies its own production only', () => {
  edit('b', 'first');
  const onChange = () => { shows.readShows(); };
  window.addEventListener('spx-data-changed', onChange);
  const spent = cost(() => edit('b', 'second'));
  window.removeEventListener('spx-data-changed', onChange);
  assert.ok(spent.parsed < 1.5 * BULK.length, `parsed ${spent.parsed} characters`);
  assert.ok(spent.written < 1.5 * BULK.length, `stringified ${spent.written} characters`);
  assert.equal(shows.loadShows().find((s) => s.id === 'b').cues[0].label, 'second');
});

test('the stored text is exactly what writing the whole list gives', () => {
  for (const [id, label] of [['a', 'one'], ['c', 'two "quoted" ],['], ['a', 'three'], ['b', 'four'], ['c', 'five']]) {
    const before = stored();
    assert.equal(edit(id, label).error, null);
    const now = stored();
    assert.equal(kept.get(KEY), JSON.stringify(now));
    const expected = before.map((s) => (s.id === id ? { ...s, updatedAt: now.find((n) => n.id === id).updatedAt, cues: [{ ...s.cues[0], label }] } : s));
    assert.deepEqual(now, expected);
  }
});

test('a list written elsewhere is read again before the next edit', () => {
  edit('a', 'mine');
  const other = stored();
  other.find((s) => s.id === 'c').cues[0].label = 'from another tab';
  kept.set(KEY, JSON.stringify(other));
  assert.equal(shows.readShows().find((s) => s.id === 'c').cues[0].label, 'from another tab');
  edit('a', 'mine again');
  assert.deepEqual(stored().map((s) => s.cues[0].label), ['mine again', 'gone', 'b', 'from another tab']);
});

test('changing a shared production never reaches the store', () => {
  const returned = edit('a', 'saved').shows;
  for (const s of [...returned, ...shows.readShows()]) s.cues[0].label = 'not saved';
  edit('b', 'next');
  edit('a', 'last');
  assert.deepEqual(stored().map((s) => s.cues[0].label), ['last', 'gone', 'next', 'c']);
});

test('the undo history gets its own copy, and a refused edit changes nothing', () => {
  edit('a', 'saved');
  const own = shows.loadEditableShow('a', undefined);
  assert.notEqual(own, shows.loadEditableShow('a', undefined));
  own.cues[0].label = 'edited in the history';
  assert.equal(shows.readShows().find((s) => s.id === 'a').cues[0].label, 'saved');
  assert.equal(shows.loadEditableShow('gone', undefined), undefined);
  const before = kept.get(KEY);
  assert.ok(shows.updateShowCueChecked('a', 'a-cue', { label: 'x' }, 'not the text it has').error);
  assert.equal(kept.get(KEY), before);
  assert.equal(shows.readShows().find((s) => s.id === 'a').cues[0].label, 'saved');
});

test('a personal copy hidden behind a team production survives the edits', () => {
  edit('b', 'before');
  teamShows.applyServerTeamShows([record('c', { teamId: 't' })]);
  edit('b', 'after');
  assert.deepEqual(shows.readShows().map((s) => [s.id, s.teamId]), [['a', undefined], ['b', undefined], ['c', 't']]);
  assert.deepEqual(stored().map((s) => s.id).sort(), ['a', 'b', 'c', 'gone']);
  const personal = kept.get(KEY);
  edit('c', 'team edit');
  assert.equal(kept.get(KEY), personal);
});
