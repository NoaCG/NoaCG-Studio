// guards: src/backend/storage.ts, src/model/project.ts, src/model/videoProject.ts
// A sync pass checks that nobody edited a record here and then has the browser write the cloud's
// version over it. Everything it hands over at once is written before the first wait, so no edit
// can fall between the check and the write (#4823), and a write the browser refuses fails the pull.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compiled = (file) => ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
/** One source file, with `given` for its imports. */
function load(file, given = {}, globals = {}) {
  const exports = {};
  vm.runInNewContext(compiled(file), {
    exports,
    require: (name) => {
      assert.ok(name in given, `unexpected dependency of ${file}: ${name}`);
      return given[name];
    },
    Date, Error, JSON, structuredClone, ...globals,
  });
  return exports;
}

/** LocalStorageProvider over model writes that are noted in `writes`. A write is kept once
 *  `settle(key, refusal)` answers for its key; `refuses` names the keys whose write is refused at once. */
function provider(refuses = []) {
  const writes = [];
  const waiting = new Map();
  const write = (key) => (value) => {
    writes.push([key, Array.isArray(value) ? Array.from(value, (v) => v.id) : value.id]);
    return refuses.includes(key) ? `${key} is full` : null;
  };
  const model = {
    '../model/packets': { upsertLooks: write('spx-gfx-looks') },
    '../model/accountProfile': { applyPulledProfile: write('profile') },
    '../model/brand': { saveLegacyBrand: write('brand') },
    '../model/project': { upsertProject: write('spx-gfx-project') },
    '../model/shows': { upsertShows: write('spx-gfx-shows') },
    '../model/showSyncMerge': {},
    '../model/workspaceStage': {},
    '../model/library': { upsertGraphics: write('spx-gfx-graphics') },
    '../model/videoProject': { upsertSavedVideoRecords: write('spx-gfx-video-saved') },
    '../model/durableStore': {
      captureDurableWrites: (key, run) => ({ result: run(), receipts: [key] }),
      commitDurableReceipt: (key) => new Promise((resolve) => waiting.set(key, resolve)),
    },
  };
  const { LocalStorageProvider } = load('backend/storage.ts', model);
  return { local: new LocalStorageProvider(), writes, settle: (key, refusal = null) => waiting.get(key)(refusal), waiting };
}
const record = (kind, id) => ({ kind, id, updatedAt: '2026-12-28T12:00:00.000Z', deleted: false, body: { id } });
const pulled = () => [
  record('graphic', 'g1'), record('project', 'draft'), record('video', 'v1'), record('graphic', 'g2'),
  record('profile', 'me'), record('video', 'v2'), record('show', 's1'), record('look', 'l1'),
];
const outcome = (promise) => {
  const seen = { done: false, error: null };
  promise.then(() => { seen.done = true; }, (e) => { seen.done = true; seen.error = e.message; });
  return seen;
};
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

test('every pulled record is written before the first wait, each list once', () => {
  const { local, writes } = provider();
  void local.putMany(pulled());
  assert.deepEqual(writes, [
    ['spx-gfx-graphics', ['g1', 'g2']], ['spx-gfx-shows', ['s1']], ['spx-gfx-looks', ['l1']],
    ['spx-gfx-video-saved', ['v1', 'v2']], ['spx-gfx-project', 'draft'], ['profile', 'me'],
  ]);
});

test('it answers once every write is kept, and a refused one fails it', async () => {
  for (const refused of ['spx-gfx-graphics', 'spx-gfx-video-saved', 'spx-gfx-project']) {
    const { local, settle, waiting } = provider();
    const answer = outcome(local.putMany(pulled()));
    await turn();
    settle(refused, 'refused by the database');
    await turn();
    assert.equal(answer.done, false, 'the other writes are still on their way');
    for (const key of waiting.keys()) if (key !== refused) settle(key);
    await turn();
    assert.deepEqual(answer, { done: true, error: 'refused by the database' });
  }
});

test('a write the browser refuses at once, with no database behind it, fails it too', async () => {
  for (const key of ['spx-gfx-project', 'spx-gfx-video-saved']) {
    const { local } = provider([key]);
    const [kind, id] = key === 'spx-gfx-project' ? ['project', 'draft'] : ['video', 'v1'];
    await assert.rejects(local.putMany([record(kind, id)]), { message: `${key} is full` });
    await assert.rejects(local.put(record(kind, id)), { message: `${key} is full` });
  }
});

/** LocalStorageProvider over the real draft and saved videos, in a browser that keeps what it is
 *  handed until `disk.full`. */
function browser() {
  const disk = { full: false, kept: new Map() };
  const durable = {
    getItem: (key) => disk.kept.get(key) ?? null,
    setItem: (key, value) => {
      if (disk.full) throw new Error('QuotaExceededError');
      disk.kept.set(key, value);
    },
  };
  const store = {
    durable, lastDurableWrite: () => undefined, libraryInUse: () => 'me',
    captureDurableWrites: (_key, run) => ({ result: run(), receipts: [] }), commitDurableReceipt: async () => null,
  };
  const authoringDocument = load('model/authoringDocument.ts');
  const workspaceStage = load('model/workspaceStage.ts', { './authoringDocument': authoringDocument });
  const noted = new Map();
  const project = load('model/project.ts', {
    './authoringDocument': authoringDocument, './workspaceStage': workspaceStage, './durableStore': store,
    './id': { uuid: () => crypto.randomUUID() }, './library': { graphicIdTaken: () => false },
    './deviceIds': { readDeviceIds: () => ({ ids: [], writable: true }), writeDeviceIds: (value) => JSON.stringify(value) },
  }, { localStorage: { getItem: (k) => noted.get(k) ?? null, setItem: (k, v) => noted.set(k, v) }, sessionStorage: { getItem: () => null, setItem: () => {} } });
  const videoProject = load('model/videoProject.ts', {
    './durableStore': store, './keptWrite': {}, './reserveWords': { storageFull: (words) => words }, './heldRecords.ts': { readHeld: (_key, text) => JSON.parse(text), writeHeld: (_key, value) => JSON.stringify(value), storedAsRead: () => () => undefined },
  });
  const { LocalStorageProvider } = load('backend/storage.ts', {
    '../model/packets': {}, '../model/accountProfile': {}, '../model/brand': {}, '../model/shows': {}, '../model/showSyncMerge': {},
    '../model/library': {}, '../model/project': project, '../model/workspaceStage': workspaceStage,
    '../model/videoProject': videoProject, '../model/durableStore': store,
  });
  return { disk, project, local: new LocalStorageProvider() };
}
const LISTED = '2026-12-28T11:00:00.000Z';
const template = (name) => ({ name, html: `<p>${name}</p>`, css: ':root {}', js: '', assets: [], fields: [] });
const draftBody = (more = {}) => ({
  id: 'draft', name: 'Strap', template: template('Strap'), baseline: template('Strap'), updatedAt: LISTED, graphicId: 'lost', dirty: true, ...more,
});
const draftRecord = (more) => ({ kind: 'project', id: 'draft', updatedAt: LISTED, deleted: false, body: draftBody(more) });
const lost = { kind: 'graphic', id: 'lost', updatedAt: LISTED, deleted: false, body: { id: 'lost' } };
const copy = { ...lost, id: 'copy', body: { id: 'copy', template: template('Strap') } };

test('moving the draft to the conflicted copy answers the version found and the one written', async () => {
  const { local } = browser();
  await local.put(draftRecord());
  const listed = JSON.stringify((await local.list('project'))[0]);
  const [{ found, rewritten }] = local.lostConflict(lost, copy);
  assert.equal(JSON.stringify(found), listed, 'the version the pass listed, when nobody edited it');
  assert.equal(rewritten.body.graphicId, 'copy');
  assert.notEqual(rewritten.updatedAt, LISTED);
  assert.equal(JSON.stringify(rewritten), JSON.stringify((await local.list('project'))[0]));
});

test('an edit of a project still waiting for its autosave makes the version found a new one', async () => {
  const { local, project } = browser();
  const document = (id, graphicId) => ({
    id, template: template(id), baseline: template(id), history: [], future: [], saved: { graphicId, dirty: true }, sampleData: {},
  });
  const workspace = { v: 1, projects: [{ id: 'p', name: 'Project', documents: ['d1', 'd2'] }], documents: [document('d1', 'lost'), document('d2', null)], active: 'd1' };
  await local.put(draftRecord({ workspace }));
  const held = project.authoringWorkspace();
  project.stageAuthoringWorkspace({ ...held, documents: [held.documents[0], { ...held.documents[1], template: template('Edited') }] });
  const [{ found, rewritten }] = local.lostConflict(lost, copy);
  assert.equal(rewritten.body.workspace.documents[1].template.name, 'Edited', 'the edit went into the rewrite');
  assert.equal(found.updatedAt, rewritten.updatedAt);
});

test('pulled videos replace their own and leave the others', async () => {
  const { local } = browser();
  const video = (id, name) => ({ kind: 'video', id, updatedAt: LISTED, deleted: false, body: { id, name, updatedAt: LISTED, project: { kind: 'video', id, tsx: '' } } });
  await local.putMany([video('a', 'A'), video('b', 'B')]);
  await local.putMany([video('b', 'B elsewhere'), video('c', 'C elsewhere')]);
  assert.deepEqual((await local.list('video')).map((v) => v.body.name).sort(), ['A', 'B elsewhere', 'C elsewhere']);
});

test('a full browser fails the pull of a draft and of a video, and keeps what it had', async () => {
  const { local, disk } = browser();
  await local.put(draftRecord());
  disk.full = true;
  await assert.rejects(local.putMany([draftRecord({ name: 'Elsewhere' })]), /could not store the draft/);
  await assert.rejects(local.putMany([{ kind: 'video', id: 'v', updatedAt: LISTED, deleted: false, body: { id: 'v', project: { kind: 'video', id: 'v', tsx: '' } } }]), /could not store the videos/);
  assert.equal((await local.list('project'))[0].body.name, 'Strap');
});
