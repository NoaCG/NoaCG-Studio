// guards: src/backend/syncController.ts, src/backend/graphicWhenSynced.ts, src/backend/readLog.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import * as readLog from '../src/backend/readLog.ts';
import * as listLimit from '../src/model/listLimit.ts';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const result = () => ({ failures: [] });
function load(file, stubs, window = new EventTarget(), timers = [], browser = {}) {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL(`../src/backend/${file}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, { exports, require: name => {
    assert.ok(name in stubs, `unexpected dependency: ${name}`);
    return stubs[name];
  }, window, CustomEvent: Event, ...browser,
  setTimeout: (fn, ms) => { const timer = Object.assign(() => { timer.fired = true; fn(); }, { ms }); return timers.push(timer); }, clearTimeout: (id) => { if (id) timers[id - 1].cleared = true; } });
  return exports;
}
let tabs = 0;
function controller(timers = [], browser = { navigator: {} }, closing = Promise.resolve()) {
  const tab = `tab-${++tabs}`;
  const writes = {};
  const window = new EventTarget(), passes = [];
  let user = 'owner', auth;
  const noop = () => {};
  const stubs = {
    './config': { isBackendConfigured: () => true },
    './readLog': readLog,
    './pacing': { focusPassDue: (last, gap, now) => now - last >= gap, backoffDelay: (failures, base, max) => Math.min(max, base * 2 ** (failures - 1)) },
    './supabase': { CLOUD_NO_ANSWER: 'no answer', cloudFailureWords: (message) => (/did not answer/.test(message) ? 'no answer' : message) },
    './auth': { getSignedInUserId: async () => user, subscribeAuth: cb => { auth = cb; }, consumeDeliberateSignOut: () => true },
    './accountLibrary': { followLibraryChangesInOtherTabs: noop, bindLibraryToAccount: async () => 'ready' },
    '../model/durableStore': { libraryInUse: () => 'owner', canAuthorAccount: () => true,
      commitDurableWrites: async () => null, closingTaken: () => closing, markOwnWritesSynced: noop, setAccountAuthoringEnabled: noop,
      changeByPress: (event) => event.press === true, changeSyncedElsewhere: (event) => event.adopted === true, changeTeamOnly: () => false,
      changeWrote: (event) => event.wrote, ownWrites: () => ({ ...writes }) },
    './storage': { LocalStorageProvider: class {} },
    '../model/accountScope': { onReserveCopy: () => false },
    '../model/reserveWords': { LIBRARY_NOT_OPEN: 'The library did not open.' },
    '../model/listLimit': listLimit,
    '../model/keptWrite': {},
    './supabaseProvider': { SupabaseProvider: class { async purgeTombstones() {} } },
    './sync': { libraryHasArrived: () => true, runSync: () => { const pass = deferred(); passes.push(pass); return pass.promise; } },
    '../model/packets': { purgeOldTombstones: noop },
    '../model/shows': { purgeOldShowTombstones: noop, loadShows: () => [], settleShowCopies: () => ({ shows: [], error: null, changed: false }) },
    '../model/copySettle': { needsSettle: () => false },
    '../model/videoProject': { purgeOldVideoTombstones: noop },
    '../model/library': { purgeOldGraphicTombstones: noop },
  };
  const api = load('syncController', stubs, window, timers, browser);
  api.startAutoSync();
  return { api, passes, timers, wrote: (key) => ({ [`${tab}/${key}`]: writes[`${tab}/${key}`] }),
    edit: (key = 'graphics') => { writes[`${tab}/${key}`] = (writes[`${tab}/${key}`] ?? 0) + 1; window.dispatchEvent(new Event('spx-data-changed')); },
    press: () => window.dispatchEvent(Object.assign(new Event('spx-data-changed'), { press: true })),
    // Another tab's latest write reaches this one. Without `writer`, from a build that names none.
    adopt: (writer, key = 'graphics') => window.dispatchEvent(Object.assign(new Event('spx-data-changed'), { adopted: true, wrote: writer?.wrote(key) })),
    loseSession() { user = null; },
    signIn(expiresAt) { auth({ status: 'signed-in', user: { id: user }, expiresAt }); },
    signOut() { user = null; auth({ status: 'signed-out' }); } };
}

test('a skipped pass and a thrown cloud read cannot report completion', async () => {
  const skipped = controller(); skipped.signOut();
  assert.equal((await skipped.api.syncNow()).completed, false);
  assert.equal(skipped.passes.length, 0);
  const thrown = controller(), answer = thrown.api.syncNow();
  await tick(); thrown.passes[0].reject(new Error('read unavailable'));
  assert.equal((await answer).completed, false);
  assert.equal(thrown.api.getSyncState().phase, 'error');
});

test('a completed read with an unrelated apply failure still answers its caller', async () => {
  const h = controller(), answer = h.api.syncNow();
  await tick(); h.passes[0].resolve({ failures: [{ kind: 'graphic', name: 'Other', message: 'not applied' }] });
  assert.equal((await answer).completed, true);
  assert.equal(h.api.getSyncState().phase, 'error');
});

test('a list that is full is said once, and an edit that is only here is not called safe (#5493)', async () => {
  const h = controller(), message = listLimit.tooLargeWords('spx-gfx-shows');
  void h.api.syncNow();
  await tick();
  h.passes[0].resolve({ failures: [
    { op: 'pull', kind: 'show', name: 'A', message }, { op: 'pull', kind: 'show', name: 'B', message },
    { op: 'conflict-copy', kind: 'show', name: 'C', message }, { op: 'pull', kind: 'graphic', name: 'D', message: 'not applied' },
  ] });
  await tick();
  assert.equal(h.api.getSyncState().detail, "Some productions in your account don't fit in this browser. They are safe in your account. "
    + "Some changes made here are not in your account yet, because this browser can't hold more productions. 1 record failed to sync — graphic \"D\": not applied");
});

test('a pass reads the library once what closed pages noted is in it (#5405)', async () => {
  const closing = deferred(), h = controller([], { navigator: {} }, closing.promise);
  void h.api.syncNow();
  await tick();
  assert.equal(h.passes.length, 0);
  closing.resolve();
  await tick();
  assert.equal(h.passes.length, 1);
  h.passes[0].resolve(result()); await tick();
});

test('an account that changes while closed pages are taken in gets no pass over the library before it', async () => {
  const closing = deferred(), h = controller([], { navigator: {} }, closing.promise), answer = h.api.syncNow();
  await tick();
  h.signOut();
  closing.resolve();
  assert.equal((await answer).completed, false);
  assert.equal(h.passes.length, 0);
});

test('what the reserve copy had no room for is said once, and every other failure is still listed (#5406)', async () => {
  const refused = (name) => ({ kind: 'graphic', name, message: 'The library did not open.' });
  const said = async (failures) => {
    const h = controller(), answer = h.api.syncNow();
    await tick(); h.passes[0].resolve({ failures }); await answer;
    assert.equal(h.api.getSyncState().phase, 'error');
    return h.api.getSyncState().detail;
  };
  assert.equal(await said([refused('A'), refused('B')]), 'The library did not open.');
  assert.equal(await said([refused('A'), { kind: 'show', name: 'C', message: 'refused' }, refused('B')]), 'The library did not open. 1 record failed to sync — show "C": refused');
});

test('opening a library list looks in the cloud without a window focus: once per gesture, once per 30 s', async () => {
  const clock = { at: 1_000_000 }, timers = [];
  const h = controller(timers, { navigator: {}, Date: class extends Date { static now() { return clock.at; } } });
  const later = () => timers.filter((t) => t.ms > 1000 && t.ms <= 30_000 && !t.fired && !t.cleared);
  h.api.checkCloudSoon(); await tick();
  assert.equal(h.passes.length, 1);
  // The focus the press gives is the same gesture: no second pass now, and none armed for later.
  clock.at += 50;
  h.api.checkCloudSoon(); await tick();
  h.passes[0].resolve(result()); await tick();
  assert.equal(h.passes.length, 1);
  assert.equal(later().length, 0);
  // A new ask inside the gap runs once, at its end.
  clock.at += 10_000;
  h.api.checkCloudSoon(); h.api.checkCloudSoon(); await tick();
  assert.equal(h.passes.length, 1);
  assert.deepEqual(later().map((t) => t.ms), [19_950]);
  clock.at += 19_950;
  later()[0](); await tick();
  assert.equal(h.passes.length, 2);
  h.passes[1].resolve(result()); await tick();
});

test('a pass superseded by an account change cannot report completion', async () => {
  const h = controller(), answer = h.api.syncNow();
  await tick(); h.signOut(); h.passes[0].resolve(result());
  assert.equal((await answer).completed, false);
});

test('coalesced callers receive the next pass receipt even when newer work starts another pass', async () => {
  const h = controller(), first = h.api.syncNow();
  await tick();
  let answered = false;
  const second = h.api.syncNow().then(receipt => { answered = true; return receipt; });
  const third = h.api.syncNow();
  await tick(); h.passes[0].resolve(result());
  assert.equal((await first).completed, true);
  await tick(); assert.equal(answered, false); assert.equal(h.passes.length, 2);
  h.edit(); h.passes[1].resolve(result());
  const receipt = await second;
  assert.equal(receipt.completed, true); assert.equal(await third, receipt);
  // The edit that landed during pass 1 does not chain a pass at once (#2494): it waits for the
  // debounce it armed, so the follow-up is one pass per pause, not one pass per pass.
  await tick(); assert.equal(h.passes.length, 2);
  assert.equal(h.api.getSyncState().phase, 'pending');
  const debounce = h.timers.filter((fn) => fn.ms === 2500 && !fn.cleared && !fn.fired);
  assert.equal(debounce.length, 1);
  debounce[0](); await tick();
  assert.equal(h.passes.length, 3);
  assert.equal(h.api.getSyncState().phase, 'syncing');
  h.passes[2].resolve(result()); await tick();
});

test('continuous edits during a pass cost one pass per pause, not one pass per pass (#2494)', async () => {
  const timers = [], h = controller(timers);
  void h.api.syncNow();               // the pass at page load overlaps the edits
  await tick();
  assert.equal(h.passes.length, 1);
  h.edit(); h.edit(); h.edit();       // edits land faster than the pass completes
  h.passes[0].resolve(result());
  await tick();
  // The pass ended with a newer revision waiting. Pre-fix it re-ran at once and kept re-running
  // for as long as the edits continued, slowing every Take; now it waits for the debounce.
  assert.equal(h.passes.length, 1, 'no pass-to-pass chain while edits keep arriving');
  assert.equal(h.api.getSyncState().phase, 'pending');
  const debounce = () => timers.filter((fn) => fn.ms === 2500 && !fn.cleared && !fn.fired);
  assert.equal(debounce().length, 1, 'the follow-up waits for the debounce, not an immediate re-run');
  // When typing pauses the debounce fires: exactly one pass confirms the latest revision.
  debounce()[0](); await tick();
  assert.equal(h.passes.length, 2, 'a pass still runs once the edits stop');
  h.passes[1].resolve(result()); await tick();
  assert.equal(h.api.getSyncState().phase, 'synced', 'the revision is confirmed: no edit lost');
  assert.equal(h.passes.length, 2, 'and the chain has ended');
});

test('an adopted cross-tab change during a pass triggers no local pass or debounce (#2494)', async () => {
  const timers = [], h = controller(timers);
  void h.api.syncNow();              // a pass is running
  await tick();
  assert.equal(h.passes.length, 1);
  h.adopt();                         // another tab's change arrives from IndexedDB during the pass
  h.passes[0].resolve(result());
  await tick();
  // The tab that made the change owns pushing it and broadcasts its confirmation; this tab must
  // not run a redundant per-tab pass, nor arm a debounce (which would stall that confirmation).
  assert.equal(h.passes.length, 1, 'the tab that made the change pushes it; this tab runs no pass');
  assert.equal(timers.filter((fn) => fn.ms === 2500 && !fn.cleared && !fn.fired).length, 0,
    'and arms no debounce of its own');
});

test('coalesced callers released without a runnable next pass receive no completion', async () => {
  const h = controller(), first = h.api.syncNow();
  await tick(); const second = h.api.syncNow(); await tick();
  h.signOut(); h.passes[0].resolve(result());
  assert.equal((await first).completed, false);
  assert.equal((await second).completed, false);
  assert.equal(h.passes.length, 1);
});

test('a pass the cloud did not answer tries again by itself, later each time, until one is answered (#2154)', async () => {
  const timers = [], h = controller(timers);
  // The debounce after an edit is shorter; what waits a retry's base or longer is a retry.
  const retries = () => timers.filter((fn) => fn.ms >= 15_000).map((fn) => fn.ms);
  void h.api.syncNow();
  await tick(); h.passes[0].resolve({ failures: [{ kind: 'look', name: 'A', message: 'Cloud get(look) failed: The cloud did not answer.' }], unanswered: true });
  await tick(); assert.deepEqual(retries(), [15_000]);
  timers.at(-1)(); await tick();
  assert.equal(h.passes.length, 2, 'the retry runs a pass with nobody pressing');
  h.passes[1].reject(new Error('Cloud list(look) failed: AbortError: The cloud did not answer.'));
  await tick(); assert.deepEqual(retries(), [15_000, 30_000]);
  timers.at(-1)(); await tick();
  h.passes[2].resolve(result());
  await tick(); assert.equal(h.api.getSyncState().phase, 'synced');
  assert.deepEqual(retries(), [15_000, 30_000], 'an answered pass arms nothing');
});

test('a pass that failed for another reason waits for its usual triggers', async () => {
  const timers = [], h = controller(timers);
  void h.api.syncNow();
  await tick(); h.passes[0].reject(new Error('Browser storage is full'));
  await tick(); assert.equal(h.api.getSyncState().phase, 'error');
  assert.deepEqual(timers.filter((fn) => fn.ms >= 15_000), []);
});

test('a receipt says whether this browser tries again by itself, and which productions a pass brought in since when (#5059)', async () => {
  const h = controller(), t0 = Date.now();
  const pass = async (end) => { const answer = h.api.syncNow(); await tick(); end(h.passes.at(-1)); return answer; };
  const show = { kind: 'show', id: 'mine', name: 'Mine', message: 'made up' };
  assert.equal(h.api.syncReadSince('mine', t0), false, 'nothing read yet');
  assert.equal((await pass((p) => p.reject(new Error('Cloud list(show) failed: made up')))).retrying, false, 'refused: nothing tries again');
  assert.equal((await pass((p) => p.reject(new Error('The cloud did not answer.')))).retrying, true);
  assert.equal(h.api.syncReadSince('mine', t0), false);
  // A finished pass that could not bring this production in, its connection broken or refused.
  const missed = await pass((p) => p.resolve({ failures: [show] }));
  assert.deepEqual([missed.completed, missed.retrying], [true, false]);
  assert.deepEqual(['mine', 'other'].map((id) => h.api.syncReadSince(id, t0)), [false, true]);
  await pass((p) => p.resolve(result()));
  assert.equal(h.api.syncReadSince('mine', t0), true);
  await pass((p) => p.resolve({ failures: [show] }));
  assert.equal(h.api.syncReadSince('mine', t0), true, 'an earlier read still stands');
  // A pass counts from its start: one that listed the cloud before `at` may lack what was saved after.
  const early = h.api.syncNow();
  await tick(); await new Promise((r) => setTimeout(r, 5));
  const at = Date.now();
  h.passes.at(-1).resolve(result()); await early;
  assert.equal(h.api.syncReadSince('other', at), false);
});

/** Tabs of one browser: what one posts on a channel the others hear, and one Web Lock each name. */
function browserTabs() {
  const channels = [], held = new Set();
  class BroadcastChannel {
    constructor(name) { this.name = name; this.onmessage = null; channels.push(this); }
    postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) other.onmessage?.({ data }); }
  }
  const locks = { request(name, _options, callback) {
    if (held.has(name)) return Promise.resolve().then(() => callback(null));
    held.add(name);
    return Promise.resolve().then(() => callback({ name })).finally(() => held.delete(name));
  } };
  return { held, tab: () => controller([], { BroadcastChannel, navigator: { locks } }) };
}
const NO_ANSWER = { failures: [{ kind: 'look', name: 'A', message: 'Cloud list(look) failed: The cloud did not answer.' }], unanswered: true };
const armed = (h) => h.timers.filter((fn) => fn.ms >= 15_000 && !fn.cleared && !fn.fired);
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

test('a tab that takes another tab\'s confirmed pass as its own stops its own retry', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  void a.api.syncNow(); void b.api.syncNow();
  await tick(); b.passes[0].resolve(result()); await settle(); a.passes[0].resolve(NO_ANSWER);
  await settle(); assert.equal(armed(a).length, 1);
  a.adopt(); assert.equal(a.api.getSyncState().phase, 'pending');
  void b.api.syncNow(); await tick(); b.passes[1].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.deepEqual(armed(a), [], 'no retry left to run a pass the other tab already ran');
});

test('a confirmation from the writing tab that lands during this tab\'s pass settles it when the pass ends (#2494)', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  void a.api.syncNow(); void b.api.syncNow();
  await tick();
  a.adopt();                                  // b's edit reaches a from IndexedDB during a's pass
  b.passes[0].resolve(result()); await settle(); // b confirms while a is still running
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced', 'the held confirmation settles the chip');
  assert.equal(a.passes.length, 1, 'with no pass of its own');
});

test('a held confirmation does not cover an adoption that came after it', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  void a.api.syncNow(); void b.api.syncNow();
  await tick();
  a.adopt();
  b.passes[0].resolve(result()); await settle();
  a.adopt();                                  // a newer change the confirmation predates
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending');
});

const debounceOf = (h) => h.timers.filter((fn) => fn.ms === 2500 && !fn.cleared && !fn.fired);

test('own edit pushed, adopted change behind it: the writer\'s later confirmation settles the tab', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  a.edit(); debounceOf(a)[0](); await tick();     // a's own edit, its debounced pass running
  a.adopt();                                      // b's change reaches a during that pass
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending', 'b has not confirmed its change yet');
  assert.equal(a.passes.length, 1);
  void b.api.syncNow(); await tick(); b.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced', 'b\'s confirmation is accepted: nothing of a\'s is unsent');
  assert.equal(a.passes.length, 1);
});

test('own edit pushed, adopted change confirmed during the pass: the pass ends synced', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  a.edit(); debounceOf(a)[0](); await tick();
  a.adopt();
  void b.api.syncNow(); await tick(); b.passes[0].resolve(result()); await settle();
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(a.passes.length, 1);
});

test('a pass that ends pending tells no other tab it confirmed anything', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab(), c = browser.tab();
  a.edit(); debounceOf(a)[0](); await tick();     // a's own edit, its pass running
  b.edit(); a.adopt(b); c.adopt(b);               // b's edit reaches a and c; b has not synced it
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending');
  assert.equal(c.api.getSyncState().phase, 'pending', 'b\'s edit is not in the cloud yet');
});

const settleOf = (h) => h.timers.filter((fn) => fn.ms === 30_000 && !fn.cleared && !fn.fired);

test('two tabs that each adopted the other\'s edit during their passes confirm each other', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  a.edit(); b.edit(); debounceOf(a)[0](); debounceOf(b)[0](); await tick();
  a.adopt(b); b.adopt(a);                         // each tab's edit reaches the other mid-pass
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending', 'b has not confirmed its edit yet');
  b.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(b.api.getSyncState().phase, 'synced');
  assert.equal(settleOf(a).length + settleOf(b).length, 0, 'neither owes a pass of its own');
});

test('a tab whose adopted change is never confirmed by its writer runs one settle pass, which confirms it for every tab', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab(), c = browser.tab();
  a.edit(); debounceOf(a)[0](); await tick();
  b.edit(); a.adopt(b); c.adopt(b);               // b is killed before its pass
  a.passes[0].resolve(result()); await settle();
  assert.equal(settleOf(a).length, 1, 'one settle pass armed, not an immediate re-run');
  assert.equal(a.passes.length, 1);
  settleOf(a)[0](); await tick(); a.passes[1].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(c.api.getSyncState().phase, 'synced', 'a\'s pass had b\'s change in it');
});

// A confirmation covers what its writer had, and nothing else (#2499).
test('with two tabs writing, a third is synced only when both changes are confirmed', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab(), c = browser.tab();
  b.edit(); a.adopt(b);
  c.edit(); a.adopt(c);
  debounceOf(c)[0](); await tick(); c.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending', 'c never had b\'s change, which is not in the cloud yet');
  debounceOf(b)[0](); await tick(); b.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(a.passes.length, 0, 'with no pass of its own');
});

test('a tab waiting for a writer that was reloaded settles by itself, with one pass however many tabs wait', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab(), c = browser.tab();
  b.edit(); a.adopt(b); c.adopt(b);               // b goes before its pass
  const again = browser.tab();                    // and the page opened in its place pushes the edit
  void again.api.syncNow(); await tick(); again.passes[0].resolve(result()); await settle();
  assert.equal(settleOf(a).length, 1); assert.equal(settleOf(c).length, 1);
  settleOf(a)[0](); settleOf(c)[0](); await settle();
  assert.equal(a.passes.length + c.passes.length, 1);
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(c.api.getSyncState().phase, 'synced');
  assert.equal(settleOf(a).length + settleOf(c).length, 0);
  assert.equal(browser.held.size, 0);
});

test('a confirmation does not cover a later change of the same tab', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  b.edit(); a.adopt(b);
  debounceOf(b)[0](); await tick();
  b.edit(); a.adopt(b);                           // during b's pass
  b.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending');
  debounceOf(b)[0](); await tick(); b.passes[1].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
});

test('having one write of a tab says nothing of its earlier write to another list', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab(), c = browser.tab();
  b.edit('graphics'); b.edit('shows');
  c.adopt(b, 'graphics'); c.adopt(b, 'shows');
  a.adopt(b, 'shows');                            // its read of the graphics is still out
  void a.api.syncNow(); await tick();
  a.adopt(b, 'graphics');
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending');
  assert.equal(c.api.getSyncState().phase, 'pending');
  debounceOf(b)[0](); await tick(); b.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(c.api.getSyncState().phase, 'synced');
});

test('a change adopted after its confirmation was heard is synced at once', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  b.edit(); debounceOf(b)[0](); await tick(); b.passes[0].resolve(result()); await settle();
  a.adopt(b);                                     // read from the database late
  assert.equal(a.api.getSyncState().phase, 'synced');
});

test('a confirmation that arrives first cancels the settle pass', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  a.edit(); debounceOf(a)[0](); await tick();
  a.adopt();
  a.passes[0].resolve(result()); await settle();
  assert.equal(settleOf(a).length, 1);
  void b.api.syncNow(); await tick(); b.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(settleOf(a).length, 0);
  assert.equal(a.passes.length, 1);
});

test('an own edit made during the pass is not covered by a held confirmation', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  void a.api.syncNow(); await tick();
  a.adopt(); a.edit();                            // b's change and a's own, both during the pass
  void b.api.syncNow(); await tick(); b.passes[0].resolve(result()); await settle();
  a.passes[0].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'pending');
  assert.equal(debounceOf(a).length, 1, 'a\'s own edit still owes its debounced pass');
  debounceOf(a)[0](); await tick(); a.passes[1].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
});

test('only one tab of a browser retries against a silent cloud; the others follow its answer', async () => {
  const browser = browserTabs(), a = browser.tab(), b = browser.tab();
  void a.api.syncNow(); void b.api.syncNow();
  await tick(); a.passes[0].resolve(NO_ANSWER); b.passes[0].resolve(NO_ANSWER);
  await settle(); assert.equal(armed(a).length, 1); assert.equal(armed(b).length, 1);
  armed(a)[0](); await settle();
  assert.equal(a.passes.length, 2);
  armed(b)[0](); await settle();
  assert.equal(b.passes.length, 1, 'the other tab skips its tick while one retries');
  a.passes[1].resolve(NO_ANSWER); await settle();
  armed(b).at(-1)(); await settle();
  assert.equal(b.passes.length, 1, 'the retrying tab keeps its turn between its tries');
  armed(a).at(-1)(); await settle();
  a.passes[2].resolve(result()); await settle();
  assert.equal(a.api.getSyncState().phase, 'synced');
  assert.equal(b.api.getSyncState().phase, 'synced', 'the skipping tab takes the answer as its own');
  assert.deepEqual(armed(b), []);
  assert.equal(browser.held.size, 0);
});

test('an account change ends the retries of the account before it', async () => {
  const h = controller();
  void h.api.syncNow();
  await tick(); h.passes[0].resolve(NO_ANSWER); await settle();
  assert.equal(armed(h).length, 1);
  h.signOut(); await settle();
  assert.deepEqual(armed(h), []);
});

test('a retrying tab that can no longer sync gives the turn up', async () => {
  const browser = browserTabs(), a = browser.tab();
  void a.api.syncNow();
  await tick(); a.passes[0].resolve(NO_ANSWER); await settle();
  armed(a)[0](); await settle();
  a.passes[1].resolve(NO_ANSWER); await settle();
  assert.equal(browser.held.size, 1);
  a.loseSession(); armed(a)[0](); await settle();
  assert.equal(browser.held.size, 0, 'a tab that cannot sync keeps no other tab from retrying');
  assert.deepEqual(armed(a), []);
});

test('a session that expires during another pass of the retrying tab gives the turn up', async () => {
  const browser = browserTabs(), a = browser.tab();
  a.signIn(Date.now() + 5_000); await settle();
  a.passes[0].resolve(NO_ANSWER); await settle();
  armed(a)[0](); await settle();
  a.passes[1].resolve(NO_ANSWER); await settle();
  assert.equal(browser.held.size, 1);
  void a.api.syncNow(); await settle();
  a.timers.find((fn) => fn.ms > 2_500 && fn.ms <= 5_000)();
  a.passes[2].resolve(NO_ANSWER); await settle();
  assert.equal(browser.held.size, 0, 'the lock is not held by a tab whose retries are over');
});

function lookup(session = 'session') {
  const sync = deferred(), teams = deferred(), window = new EventTarget(), timers = [];
  let doc = null, teamReads = 0;
  const api = load('graphicWhenSynced', {
    './config': { isBackendConfigured: () => true }, './auth': { getAccessToken: async () => session },
    './syncController': { syncNow: () => sync.promise, getSyncState: () => ({ phase: 'syncing' }) },
    './pacing': { backoffDelay: (failures, base, max) => Math.min(max, base * 2 ** (failures - 1)) },
    './teamProductions': { refreshTeams: () => { teamReads += 1; return teams.promise; } },
    '../model/library': { graphicById: () => doc }, '../model/shows': { loadShows: () => doc ? [doc] : [] },
  }, window, timers);
  return { api, sync, teams, timers, teamReads: () => teamReads, arrive() { doc = { id: 'wanted' }; window.dispatchEvent(new Event('spx-data-changed')); } };
}

test('an absent record uses the completed receipt while the global phase is already syncing', async () => {
  const h = lookup(), answer = h.api.productionWhenSynced('wanted');
  await tick(); h.sync.resolve({ completed: true }); h.teams.resolve();
  assert.equal((await answer).status, 'unknown');
});

test('a production is called absent only after the teams were asked again (#4126)', async () => {
  const h = lookup(); let settled = false;
  const answer = h.api.productionWhenSynced('wanted').then(value => { settled = true; return value; });
  await tick(); assert.equal(h.teamReads(), 1);
  h.sync.resolve({ completed: true });
  await tick(); assert.equal(settled, false, 'a colleague may have shared it a moment ago');
  h.arrive(); h.teams.resolve();
  assert.equal((await answer).status, 'found');

  // A team read that fails does not hold the page, and a graphic link asks no team.
  const failed = lookup(), missing = failed.api.productionWhenSynced('wanted');
  await tick(); failed.sync.resolve({ completed: true }); failed.teams.reject(new Error('unavailable'));
  assert.equal((await missing).status, 'unknown');
  const graphic = lookup(), gone = graphic.api.graphicWhenSynced('wanted');
  await tick(); graphic.sync.resolve({ completed: true });
  assert.equal((await gone).status, 'unknown');
  assert.equal(graphic.teamReads(), 0);
});

/** The question a "no" left for later: the timer that is neither fired nor cleared (a lookup
 *  that has answered cleared its own 60 s backstop). */
const againOf = (h) => h.timers.filter((t) => !t.fired && !t.cleared);

test('a page asks again after a "no", opens the production once it is saved, and stops asking (#4840)', async () => {
  const h = lookup(), heard = [];
  h.sync.resolve({ completed: true }); h.teams.resolve();
  const stop = h.api.followProduction('wanted', (answer) => heard.push(`${answer.status} ${answer.checked}`));
  await tick(); await tick();
  assert.deepEqual(heard, ['unknown false'], 'the first "no" is not yet one to say');
  againOf(h)[0]();
  await tick(); await tick();
  assert.deepEqual(heard, ['unknown false', 'unknown true']);
  h.arrive(); againOf(h)[0]();
  await tick(); await tick();
  assert.deepEqual(heard.slice(2), ['found true']);
  assert.deepEqual(againOf(h), [], 'found: nothing more is asked');
  stop();
});

test('the asking ends for a production that never comes, and when the page is left', async () => {
  const h = lookup(), heard = [], waits = [];
  h.sync.resolve({ completed: true }); h.teams.resolve();
  h.api.followProduction('gone', (answer) => heard.push(answer.status));
  for (let i = 0; i < 20; i++) {
    await tick(); await tick();
    const [next] = againOf(h);
    if (!next) break;
    waits.push(next.ms); next();
  }
  assert.deepEqual(waits, [3_000, 6_000, 12_000, 24_000, 48_000, 60_000]);
  assert.equal(heard.length, 7);

  const left = lookup();
  left.sync.resolve({ completed: true }); left.teams.resolve();
  const stop = left.api.followProduction('gone', () => undefined);
  await tick(); await tick();
  assert.equal(againOf(left).length, 1);
  stop();
  assert.equal(againOf(left).length, 0);

  // Left while a question is out: its answer is not heard and leaves no timer.
  const out = lookup(), late = [];
  const leave = out.api.followProduction('gone', (answer) => late.push(answer.status));
  await tick(); leave();
  out.sync.resolve({ completed: true }); out.teams.resolve();
  await tick(); await tick();
  assert.deepEqual([late, againOf(out)], [[], []]);
});

test('a cloud that does not answer, and a reader with no session, are not asked again', async () => {
  const h = lookup(), heard = [];
  h.api.followProduction('wanted', (answer) => heard.push(`${answer.status} ${answer.checked}`));
  await tick(); againOf(h)[0]();
  await tick(); await tick();
  assert.deepEqual([heard, againOf(h)], [['unknown true'], []]);

  const out = lookup(null), said = [];
  out.api.followProduction('wanted', (answer) => said.push(answer.status));
  await tick(); await tick();
  assert.deepEqual([said, againOf(out)], [['needs-sign-in'], []]);
});

for (const outcome of ['skipped', 'thrown']) test(`a ${outcome} pass keeps listening instead of declaring absence`, async () => {
  const h = lookup(); let settled = false;
  const answer = h.api.productionWhenSynced('wanted').then(value => { settled = true; return value; });
  await tick();
  if (outcome === 'thrown') h.sync.reject(new Error('unavailable'));
  else h.sync.resolve({ completed: false });
  await tick(); assert.equal(settled, false);
  h.arrive(); assert.equal((await answer).status, 'found');
});

/** A controller on a clock: `after` moves it and fires what falls due, `began` is when each pass started. */
function onClock() {
  let at = 1_000_000; const from = at, began = [], timers = [];
  const plain = timers.push.bind(timers);
  timers.push = (timer) => { timer.at = at + timer.ms; return plain(timer); };
  const h = controller(timers, { navigator: {}, Date: class extends Date { static now() { return at; } } });
  const seen = async () => { await tick(); while (began.length < h.passes.length) began.push((at - from) / 1000); };
  return Object.assign(h, { began, seen, jump: (ms) => { at += ms; for (const t of timers) t.at += ms; },
    async after(ms) {
      for (const end = at + ms; ;) {
        const next = timers.filter((t) => !t.fired && !t.cleared && t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) { at = end; return; }
        at = Math.max(at, next.at); next(); await seen();
      }
    },
    async done() { h.passes.at(-1).resolve(result()); await seen(); },
    /** `act` every `gap` ms, `times` over; each pass it meets takes `lasts` ms. */
    async every(act, gap, times, lasts = 0) {
      let ends = null, known = h.passes.length;
      for (let i = 0; i < times; i++) {
        act(i); await seen();
        for (let left = gap; left > 0; left -= 100) {
          await h.after(100);
          if (h.passes.length > known) { known = h.passes.length; ends = at + lasts; }
          if (ends !== null && at >= ends) { ends = null; await h.done(); }
        }
      }
    } });
}

test('presses without a pause are saved 10 s after the first and 10 s after each save (#5470)', async () => {
  const h = onClock();
  await h.every(h.press, 2000, 16);
  assert.deepEqual(h.began, [10, 20, 30]);
  // A press just before that moment moves it once, so the save stays clear of the press's own send.
  const near = onClock();
  await near.every(near.press, 1900, 8);      // 9.5 s, then 11.4 s
  assert.deepEqual(near.began, [10.5]);
});

test('presses faster than one a second are saved too, and a few quick ones once (#5470)', async () => {
  const fast = onClock();
  await fast.every(fast.press, 300, 60);
  assert.ok(fast.began[0] >= 10 && fast.began[0] <= 11, String(fast.began));
  const few = onClock();
  await few.every(few.press, 400, 3); await few.after(5000);
  assert.deepEqual(few.began, [3.3]);
});

test('a save never starts in the middle of typing, a press before it or after it (#5470)', async () => {
  const typed = onClock();
  typed.press(); await typed.every(() => typed.edit(), 500, 40);
  assert.deepEqual(typed.began, []);
  typed.press(); await typed.after(1900);     // the last letter was 0.5 s before the press
  assert.deepEqual(typed.began, []);
  await typed.after(200);
  assert.equal(typed.began.length, 1);
  // The press had already settled the moment when the typing began.
  const settled = onClock();
  await settled.every(settled.press, 1900, 5); settled.press();
  await settled.every(() => settled.edit(), 500, 6); settled.press(); await settled.after(1500);
  assert.deepEqual(settled.began, []);
});

test('a long save is not followed at once by the next one while presses go on (#5470)', async () => {
  const h = onClock();
  await h.every(h.press, 1500, 24, 8000);
  assert.equal(h.began.length, 2);
  assert.ok(h.began[1] - (h.began[0] + 8) >= 10, String(h.began));
  const longer = onClock();
  await longer.every(longer.press, 1500, 24, 13_000);
  assert.ok(longer.began.length === 2 && longer.began[1] - (longer.began[0] + 13) >= 10, String(longer.began));
});

test('the next pass after a push refused for a newer version keeps its own wait (#5470)', async () => {
  const h = onClock();
  h.press(); await h.after(2500);
  h.passes[0].resolve({ failures: [], stale: true }); await h.seen();
  await h.after(2400); assert.equal(h.passes.length, 1);
  await h.after(100); assert.equal(h.passes.length, 2);
});

test('a cloud that does not answer is asked by its retries only while presses go on (#5470)', async () => {
  const h = onClock();
  h.press(); await h.after(2500);
  h.passes[0].reject(new Error('The cloud did not answer')); await h.seen();
  await h.every(h.press, 2000, 7);
  assert.deepEqual(h.began, [2.5]);
  await h.every(h.press, 2000, 1);
  assert.deepEqual(h.began, [2.5, 17.5]);
});

test('where automatic updates may run, every save waits for a pause (#5470)', async () => {
  const h = onClock();
  h.api.savesWaitForPause(true);
  await h.every(h.press, 2000, 15);
  assert.deepEqual(h.began, []);
  await h.after(600); assert.equal(h.began.length, 1);
});

test('an account that changes leaves the next press its own wait (#5470)', async () => {
  const h = onClock();
  await h.every(h.press, 1900, 4); h.press(); h.signOut();
  await h.after(20_000);
  const before = h.passes.length;
  h.press(); await h.after(2400);
  assert.equal(h.timers.filter((t) => !t.fired && !t.cleared && t.ms === 2500).length, 1);
  assert.equal(h.passes.length, before);
});

test('a clock that is set back or forward never makes a save wait longer than a pause (#5470)', async () => {
  for (const ms of [-3_600_000, 3_600_000]) {
    const h = onClock();
    h.press(); await h.after(1000); h.jump(ms); h.press();
    await h.after(2500);
    assert.equal(h.passes.length, 1);
  }
});
