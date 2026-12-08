// guards: src/model/shows.ts, src/model/teamShows.ts
// The undo history's read of its own production (#3189): `loadEditableShow` finds exactly what
// `loadShows().find(...)` finds, a team record hiding the personal one of its id, without parsing
// the other team productions.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'editable-show-read-'));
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
const model = (file) => JSON.stringify(path.join(root, 'src/model', file).replaceAll('\\', '/'));
writeFileSync(entry, `export * as shows from ${model('shows.ts')};\nexport * as teamShows from ${model('teamShows.ts')};\n`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'model.mjs'), output[0].code);
const { shows, teamShows } = await import(pathToFileURL(path.join(dir, 'model.mjs')).href);

const record = (id, extra = {}) => ({ id, version: 2, name: id, updatedAt: '2026-01-01T00:00:00.000Z', graphics: [], cues: [{ id: `${id}-cue`, sourceId: 'g', label: id }], ...extra });

test('the production\'s own read finds what the whole-store read finds (#3189)', () => {
  kept.set('spx-gfx-shows', JSON.stringify([
    record('personal'), record('gone', { deleted: true }), record('moved'), record('twice', { deleted: true }), record('twice', { name: 'second' }),
  ]));
  teamShows.applyServerTeamShows([record('moved', { teamId: 't' }), record('team', { teamId: 't' }), record('team-gone', { teamId: 't', deleted: true })]);
  const asks = [['personal', undefined], ['personal', 't'], ['gone', undefined], ['moved', undefined], ['moved', 't'], ['twice', undefined],
    ['team', 't'], ['team', 'other'], ['team', undefined], ['team-gone', 't'], ['missing', undefined]];
  for (const [id, teamId] of asks) {
    assert.deepEqual(shows.loadEditableShow(id, teamId), shows.loadShows().find((s) => s.id === id && s.teamId === teamId), `${id} / ${teamId}`);
  }
  assert.equal(shows.loadEditableShow('moved', 't')?.teamId, 't', 'the team record hides the personal one');
  assert.equal(shows.loadEditableShow('twice', undefined)?.name, 'second');
});

test('a team production is read without parsing the other team records (#3189)', () => {
  teamShows.applyServerTeamShows([record('mine', { teamId: 't' }), record('other', { teamId: 't' })]);
  const parse = JSON.parse;
  let parsed = 0;
  JSON.parse = (...args) => { parsed += 1; return parse(...args); };
  try { assert.equal(shows.loadEditableShow('mine', 't')?.id, 'mine'); } finally { JSON.parse = parse; }
  assert.equal(parsed, 1, 'only its own record is parsed');
  const a = shows.loadEditableShow('mine', 't'), b = shows.loadEditableShow('mine', 't');
  assert.notEqual(a.cues, b.cues, 'each read is a fresh copy the caller owns');
});
