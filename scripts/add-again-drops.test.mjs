// guards: src/control/addAgainDrops.ts, src/model/poolIdentity.ts
//
// ADDING AGAIN ASKS WHAT UPDATE ASKS (issue #2412, live-publishing G1 section 2). Adding a graphic
// the production already holds replaces its copy, so a design that drops a field a cue uses is
// named first, in Update's words. Nothing dropped, nothing asked. Bundled for Node, run on plain
// production objects.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'add-again-drops-'));
after(() => rmSync(dir, { recursive: true, force: true }));

async function load() {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, `export * from ${JSON.stringify(path.join(root, 'src/control/addAgainDrops.ts'))};`);
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'drops.mjs');
  writeFileSync(file, output[0].code);
  const stored = new Map();
  globalThis.localStorage ??= {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: (k) => stored.delete(k),
    key: (i) => [...stored.keys()][i] ?? null,
    get length() { return stored.size; },
  };
  return import(pathToFileURL(file).href);
}
const { addAgainDrops, dropsSentence } = await load();

const name = { field: 'f0', ftype: 'textfield', title: 'Name', value: '' };
const role = { field: 'f1', ftype: 'textfield', title: 'Role', value: '' };
const template = (n, fields) => ({ name: n, type: 'lower-third', html: '', css: '', js: '', assets: [], fields, resolution: { width: 1920, height: 1080 }, fps: 50 });
const copy = (id, n, fields, graphicId) => ({ id, name: n, type: 'lower-third', savedAt: 't', template: template(n, fields), ...(graphicId ? { graphicId } : {}) });

function production({ values = { f0: 'Ada', f1: 'Host' }, bindings } = {}) {
  return {
    graphics: [copy('p1', 'Strap', [name, role], 'lib-strap')],
    cues: [{ id: 'c1', sourceId: 'p1', label: 'Ada', values }, { id: 'c2', sourceId: 'p1', label: 'Bo', values: {} }],
    ...(bindings ? { bindings } : {}),
  };
}

test('adding again a design that drops a field a cue holds names it, as Update does', () => {
  const show = production();
  const said = addAgainDrops(show, [{ template: template('Strap', [name]), graphicId: 'lib-strap' }]);
  assert.equal(said, 'Update drops Role from 2 cues.');
  assert.equal(said, dropsSentence(show, show.graphics[0], template('Strap', [name])));
});

test('a field a binding names is a dropped field too', () => {
  const show = production({ values: { f0: 'Ada' }, bindings: { Strap: { f1: 'guest.role' } } });
  assert.equal(addAgainDrops(show, [{ template: template('Strap', [name]), graphicId: 'lib-strap' }]), 'Update drops Role from 2 cues.');
});

test('nothing dropped, nothing asked', () => {
  // The design keeps every field.
  assert.equal(addAgainDrops(production(), [{ template: template('Strap', [name, role]), graphicId: 'lib-strap' }]), null);
  // It drops a field no cue holds and no binding names.
  assert.equal(addAgainDrops(production({ values: { f0: 'Ada', f1: '' } }), [{ template: template('Strap', [name]), graphicId: 'lib-strap' }]), null);
  // A graphic the production does not hold is a new graphic, not a replace.
  assert.equal(addAgainDrops(production(), [{ template: template('Score', []), graphicId: 'lib-score' }]), null);
  // A different library graphic sharing the name goes in beside it under a free name.
  assert.equal(addAgainDrops(production(), [{ template: template('Strap', []), graphicId: 'lib-other' }]), null);
});

test('the copy is found by its library link, whatever its name in the pool', () => {
  const show = production();
  show.graphics[0] = { ...show.graphics[0], name: 'Guest strap', template: { ...show.graphics[0].template, name: 'Guest strap' } };
  assert.equal(addAgainDrops(show, [{ template: template('Strap', [name]), graphicId: 'lib-strap' }]), 'Update drops Role from 2 cues.');
});

test('a set names each graphic, placed in order as the bulk add pools them', () => {
  const show = production();
  show.graphics.push(copy('p2', 'Score', [name], 'lib-score'));
  show.cues.push({ id: 'c3', sourceId: 'p2', label: 'Score', values: { f0: '1-0' } });
  const said = addAgainDrops(show, [
    { template: template('Strap', [name]), graphicId: 'lib-strap' },
    { template: template('Score', []), graphicId: 'lib-score' },
  ]);
  assert.equal(said, 'Strap: Update drops Role from 2 cues. Score: Update drops Name from 1 cue.');
  // An unlinked copy is replaced by the first same-named graphic only: that add links it, so the
  // second goes in beside it under a free name and drops nothing.
  const unlinked = production();
  delete unlinked.graphics[0].graphicId;
  assert.equal(addAgainDrops(unlinked, [
    { template: template('Strap', [name, role]), graphicId: 'lib-a' },
    { template: template('Strap', []), graphicId: 'lib-b' },
  ]), null);
});

test('a list naming one graphic twice asks once and never reads past the pool', () => {
  const said = addAgainDrops({ graphics: [], cues: [] }, [
    { template: template('New', [name]), graphicId: 'lib-new' },
    { template: template('New', []), graphicId: 'lib-new' },
  ]);
  assert.equal(said, null);
});

test('a library graphic with the name of a Basics graphic is a second one: nothing is dropped, nothing asked', () => {
  const show = production();
  delete show.graphics[0].graphicId;
  assert.ok(addAgainDrops(show, [{ template: template('Strap', [name]), graphicId: 'other' }]), 'a graphic of the user is replaced, and asked about');
  show.graphics[0].basics = { id: 'name', v: 1 };
  assert.equal(addAgainDrops(show, [{ template: template('Strap', [name]), graphicId: 'other' }]), null);
});
