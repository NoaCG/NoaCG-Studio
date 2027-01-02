// guards: src/backend/syncController.ts, src/backend/supabaseProvider.ts, src/model/shows.ts, src/model/teamShows.ts, src/model/durableStore.ts
// WHAT A TEAM SAVE COSTS THE PERSONAL LIBRARY SYNC (#2686), counted in cloud requests. A team
// production lives on the server, never in the personal library, yet every team save used to set
// off a full personal pass 2.5 s later: one index read per kind (six GETs) and a tombstone purge
// (a DELETE). With two editors typing that was about 90 GETs a minute per page.
//
// The real save envelope (shows.ts), team store (teamShows.ts) and durable store run bundled; the
// real sync controller and Supabase provider run beside them on the same window, with fake timers
// and a client that counts. The pass itself is a stand-in that lists every kind, as runSync does.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as readLog from '../src/backend/readLog.ts';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'team-save-sync-cost-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// One browser: one window and one localStorage for the model bundle and the controller.
const window = new EventTarget();
const kept = new Map();
globalThis.window = window;
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => kept.set(k, String(v)),
  removeItem: (k) => kept.delete(k),
  key: (i) => [...kept.keys()][i] ?? null,
  get length() { return kept.size; },
};

const entry = path.join(dir, 'entry.ts');
const model = (file) => JSON.stringify(path.join(root, 'src/model', file).replaceAll('\\', '/'));
writeFileSync(entry, `export * as shows from ${model('shows.ts')};\nexport * as teamShows from ${model('teamShows.ts')};\nexport * as durableStore from ${model('durableStore.ts')};\n`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'model.mjs'), output[0].code);
const { shows, teamShows, durableStore } = await import(pathToFileURL(path.join(dir, 'model.mjs')).href);

const compile = (file) => ts.transpileModule(readFileSync(path.join(root, 'src/backend', file), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const KINDS = ['look', 'brand', 'project', 'show', 'video', 'graphic', 'profile'];
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** A fresh page: the real provider over a counting client, the real controller over it. */
function page() {
  const requests = { get: 0, delete: 0 };
  let now = Date.parse('2026-12-06T12:00:00.000Z');
  class Clock extends Date { static now() { return now; } }
  const client = {
    from: () => ({
      select: () => ({ eq: async () => { requests.get += 1; return { data: [], error: null }; } }),
      delete: () => ({ eq: () => ({ lt: () => ({ select: async () => { requests.delete += 1; return { data: [], error: null }; } }) }) }),
    }),
  };
  const provider = {};
  vm.runInNewContext(compile('supabaseProvider.ts'), {
    exports: provider,
    Date: Clock,
    require: (name) => ({
      './supabase': { getSupabase: async () => client },
      './storage': { isSingleton: () => false, markPutDenied: () => {}, toStoredRecord: (kind, id, body) => ({ kind, id, body }) },
      './assets': { StoredKeys: Set },
      '../model/id': {},
      './partialWrites': { partialWritesOn: async () => false, unitPace: async () => {}, noteWritten: () => {} },
      './unitPatch': {},
    })[name],
  });
  const timers = [];
  const noop = () => {};
  const stubs = {
    './config': { isBackendConfigured: () => true },
    './readLog': readLog,
    './pacing': { focusPassDue: () => true, backoffDelay: () => 1000 },
    './supabase': { CLOUD_NO_ANSWER: 'no answer', cloudFailureWords: (message) => message },
    './auth': { getSignedInUserId: async () => 'owner', subscribeAuth: noop, consumeDeliberateSignOut: () => true },
    './accountLibrary': { followLibraryChangesInOtherTabs: noop, bindLibraryToAccount: async () => 'ready' },
    // The real event readers; the library is an account's, so sync runs.
    '../model/listLimit': { syncFullWords: () => null },
    '../model/durableStore': {
      libraryInUse: () => 'owner', canAuthorAccount: () => true, commitDurableWrites: async () => null, closingTaken: async () => {},
      markOwnWritesSynced: noop, setAccountAuthoringEnabled: noop,
      changeByPress: durableStore.changeByPress, changeSyncedElsewhere: durableStore.changeSyncedElsewhere, changeTeamOnly: durableStore.changeTeamOnly,
      changeWrote: durableStore.changeWrote, ownWrites: durableStore.ownWrites,
    },
    './storage': { LocalStorageProvider: class {} },
    '../model/accountScope': { onReserveCopy: () => false },
    '../model/reserveWords': {},
    '../model/keptWrite': {},
    './supabaseProvider': provider,
    './sync': {
      libraryHasArrived: () => true,
      tombstoneCutoff: () => '2026-09-07T12:00:00.000Z',
      runSync: async (_local, remote) => {
        for (const kind of KINDS) await remote.list(kind);
        return { failures: [] };
      },
    },
    '../model/packets': { purgeOldTombstones: noop },
    '../model/shows': { purgeOldShowTombstones: noop, loadShows: () => [], settleShowCopies: () => ({ shows: [], error: null, changed: false }) },
    '../model/copySettle': { needsSettle: () => false },
    '../model/videoProject': { purgeOldVideoTombstones: noop },
    '../model/library': { purgeOldGraphicTombstones: noop },
  };
  const api = {};
  vm.runInNewContext(compile('syncController.ts'), {
    exports: api, window, navigator: {}, CustomEvent, Date: Clock,
    require: (name) => {
      assert.ok(name in stubs, `unexpected dependency: ${name}`);
      return stubs[name];
    },
    setTimeout: (fn, ms) => { const timer = Object.assign(() => { timer.fired = true; fn(); }, { ms }); return timers.push(timer); },
    clearTimeout: (id) => { if (id) timers[id - 1].cleared = true; },
  });
  // A page that has synced once and is settled: what it costs from here on is what is counted.
  return {
    api, requests,
    later: (ms) => { now += ms; },
    /** Let every debounce that is armed run, and the passes they start finish. */
    async settle() {
      for (let round = 0; round < 5; round++) {
        const due = timers.filter((t) => t.ms === 2500 && !t.cleared && !t.fired);
        if (due.length === 0) break;
        for (const t of due) t();
        for (let i = 0; i < 20; i++) await tick();
      }
    },
    async start() {
      api.startAutoSync();
      await api.syncNow();
      requests.get = 0;
      requests.delete = 0;
    },
  };
}

const teamShow = (name) => ({ id: 'team-show', teamId: 'team', version: 2, name, updatedAt: '2026-12-06T11:00:00.000Z', graphics: [], cues: [] });
const changes = () => {
  const seen = [];
  const listen = (event) => seen.push(event);
  window.addEventListener('spx-data-changed', listen);
  return { seen, stop: () => window.removeEventListener('spx-data-changed', listen) };
};

test('a team save, and a teammate\'s save arriving, cost the personal library sync nothing (#2686)', async () => {
  kept.clear();
  const personal = shows.createShowNamed('Personal');
  const p = page();
  await p.start();
  const heard = changes();
  teamShows.applyServerTeamShows([teamShow('Team')]);
  assert.equal(shows.loadShows().find((s) => s.id === 'team-show')?.teamId, 'team');
  const before = localStorage.getItem('spx-gfx-shows');
  assert.equal(shows.renameShowChecked('team-show', 'Team, renamed').error, null);
  assert.equal(teamShows.loadTeamShows()[0].name, 'Team, renamed', 'the team edit is made');
  assert.equal(localStorage.getItem('spx-gfx-shows'), before, 'and the personal library is not rewritten for it');
  teamShows.applyServerTeamShow(teamShow('Team, from a teammate'));
  window.dispatchEvent(new CustomEvent('spx-account-edit-pending', { detail: { teamOnly: true } }));
  await p.settle();
  heard.stop();
  // Before #2686: 6 GETs and 1 DELETE for these, as for any personal edit.
  assert.deepEqual(p.requests, { get: 0, delete: 0 }, 'no personal pass for a change to team records only');
  assert.equal(heard.seen.length, 3, 'screens still hear every change');
  assert.equal(p.api.getSyncState().phase, 'synced', 'and the chip stays settled');
  assert.ok(shows.loadShows().some((s) => s.id === personal.id));
});

test('a personal edit still costs one pass, also with a team edit after it inside the debounce', async () => {
  kept.clear();
  const personal = shows.createShowNamed('Personal');
  const p = page();
  await p.start();
  teamShows.applyServerTeamShows([teamShow('Team')]);
  assert.equal(shows.renameShowChecked(personal.id, 'Personal, renamed').error, null);
  assert.equal(p.api.getSyncState().phase, 'pending');
  assert.equal(shows.renameShowChecked('team-show', 'Team, renamed').error, null);
  assert.equal(p.api.getSyncState().phase, 'pending', 'a team edit does not settle a personal one');
  await p.settle();
  assert.deepEqual(p.requests, { get: KINDS.length, delete: 0 }, 'one pass pushes the personal edit; the purge ran at the page\'s first pass');
  assert.equal(p.api.getSyncState().phase, 'synced');
});

test('one save that changes a team and a personal production still costs one pass', async () => {
  kept.clear();
  const personal = shows.createShowNamed('Personal');
  const p = page();
  await p.start();
  teamShows.applyServerTeamShows([teamShow('Team')]);
  const team = shows.loadShows().find((s) => s.id === 'team-show');
  const mine = shows.loadShows().find((s) => s.id === personal.id);
  const updatedAt = '2026-12-06T12:30:00.000Z';
  assert.equal(shows.upsertShows([{ ...team, name: 'Team, renamed', updatedAt }, { ...mine, name: 'Personal, renamed', updatedAt }]), null);
  assert.equal(teamShows.loadTeamShows()[0].name, 'Team, renamed', 'the team half is made');
  assert.equal(shows.loadAllShows().find((s) => s.id === personal.id)?.name, 'Personal, renamed', 'and the personal half is stored');
  assert.equal(p.api.getSyncState().phase, 'pending', 'the personal half waits for its pass');
  await p.settle();
  assert.deepEqual(p.requests, { get: KINDS.length, delete: 0 }, 'one pass pushes the personal half');
  assert.equal(p.api.getSyncState().phase, 'synced');
});

test('a personal library stored in an older shape is not written by a team save', async () => {
  kept.clear();
  localStorage.setItem('spx-gfx-shows', JSON.stringify([{ id: 'old', name: 'Older record', graphics: [] }]));
  const p = page();
  await p.start();
  teamShows.applyServerTeamShows([teamShow('Team')]);
  const before = localStorage.getItem('spx-gfx-shows');
  for (const name of ['First', 'Second']) {
    assert.equal(shows.renameShowChecked('team-show', name).error, null);
    await p.settle();
    assert.deepEqual(p.requests, { get: 0, delete: 0 }, 'a team save costs no personal pass');
    assert.equal(localStorage.getItem('spx-gfx-shows'), before, 'and leaves what another tab may have saved');
  }
});

test('the tombstone purge, a cloud write, runs at most once an hour', async () => {
  kept.clear();
  const personal = shows.createShowNamed('Personal');
  const p = page();
  p.api.startAutoSync();
  await p.api.syncNow();
  assert.equal(p.requests.delete, 1, 'the page\'s first pass purges');
  for (const name of ['One', 'Two']) {
    assert.equal(shows.renameShowChecked(personal.id, name).error, null);
    await p.settle();
  }
  assert.deepEqual(p.requests, { get: 3 * KINDS.length, delete: 1 }, 'passes inside the hour list, and purge nothing');
  p.later(3_600_000);
  assert.equal(shows.renameShowChecked(personal.id, 'Three').error, null);
  await p.settle();
  assert.deepEqual(p.requests, { get: 4 * KINDS.length, delete: 2 }, 'the first pass after the hour purges again');
});
