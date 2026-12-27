// guards: src/backend/supabase.ts, src/backend/teams.ts, src/backend/partialWrites.ts, src/backend/productionCopies.ts, src/control/productionDataApi.ts
// A page without a session never asks for what the server grants to signed-in accounts only: it
// takes the signed-out answer itself (#2800). The server would refuse it and log an ERROR for each
// ask, and the OBS dock asks on every load. A sign-in is read at once, nothing kept from before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, stubs, window = undefined, timers = { setTimeout, clearTimeout }, date = Date, crypto = { subtle: {} }) {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, { exports, require: (name) => stubs[name] ?? {}, console, Date: date, Map, Promise, JSON, ...timers, URL, window, globalThis: { crypto } });
  return exports;
}

/** The real `hasSession`, over a client whose session the test sets, recording every request. */
function client() {
  const asked = [];
  const sb = {
    session: null,
    auth: { getSession: async () => ({ data: { session: sb.session }, error: sb.refreshError ?? null }) },
    rpc: async (name) => {
      asked.push(`rpc ${name}`);
      return { data: { installed: true, on: true }, error: null };
    },
    from: (table) => {
      asked.push(`from ${table}`);
      const b = { select: () => b, eq: () => b, order: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: { data_key: 'key-1' }, error: null }) };
      return b;
    },
  };
  const { hasSession, sessionState, NO_SESSION } = load('backend/supabase.ts', {});
  const supabase = {
    getSupabase: async () => sb,
    hasSession,
    sessionState,
    NO_SESSION,
    getSignedInSupabase: async () => ((await hasSession(sb)) ? sb : null),
  };
  const listeners = new EventTarget();
  const window = { addEventListener: (type, fn) => listeners.addEventListener(type, fn) };
  /** The session goes, and account editing pauses (syncController.ts, durableStore.ts). */
  const signOut = () => {
    sb.session = null;
    listeners.dispatchEvent(new Event('noacg-account-authoring-pausing'));
  };
  return { sb, asked, supabase, signOut, window };
}

const live = () => ({ user: { id: 'me' } });

test('signed out, partial writes are off without asking; a sign-in asks at once', async () => {
  const { sb, asked, supabase } = client();
  const pw = load('backend/partialWrites.ts', { './supabase': supabase });
  assert.equal(await pw.partialWritesOn(), false);
  assert.equal(await pw.partialWritesKnown(), false, 'signed out is the answer "off", not an unknown');
  assert.deepEqual(asked, []);
  sb.session = live();
  assert.equal(await pw.partialWritesOn(), true, 'the signed-out answer was not kept');
  assert.deepEqual(asked, ['rpc partial_writes_state']);
});

test('a sign-out takes effect at once: nothing kept from the signed-in reads, not even a failed one', async () => {
  const { sb, asked, supabase, signOut, window } = client();
  const pw = load('backend/partialWrites.ts', { './supabase': supabase }, window);
  sb.session = live();
  assert.equal(await pw.partialWritesOn(), true);
  signOut();
  assert.equal(await pw.partialWritesOn(), false, 'not the answer read while signed in, inside its 30 s');
  sb.session = live();
  sb.rpc = async (name) => {
    asked.push(`rpc ${name}`);
    return { data: null, error: { code: '08006', message: 'connection failure' } };
  };
  assert.equal(await pw.partialWritesKnown(), null, 'a failed read is unknown');
  signOut();
  assert.equal(await pw.partialWritesKnown(), false, 'signed out is "off", whatever the last read was');
  assert.deepEqual(asked, ['rpc partial_writes_state', 'rpc partial_writes_state']);
});

// #4627: a read that failed is kept only as long as the read took (at least 2 s, at most 30 s). It
// was kept for 30 s like the server's own word, so after a short loss of connection a saved change
// reached the outputs up to 30 s late.
function switchPage() {
  const { sb, asked, supabase, signOut, window } = client();
  sb.session = live();
  const clock = { now: 1_000_000 };
  /** What the next question takes, and what it answers. */
  const server = { ms: 0, answer: { data: { installed: true, on: true }, error: null } };
  sb.rpc = async (name) => {
    asked.push(name);
    clock.now += server.ms;
    return server.answer;
  };
  const down = { data: null, error: { message: 'TypeError: Failed to fetch' } };
  const says = (on) => ({ data: { installed: true, on }, error: null });
  const date = { now: () => clock.now };
  const pw = load('backend/partialWrites.ts', { './supabase': supabase }, window, undefined, date);
  return { sb, asked, clock, server, down, says, signOut, on: () => pw.partialWritesOn(clock.now), knownNow: () => pw.partialWritesKnown(clock.now) };
}

test('a failed switch read is asked again after 2 s, and never taken for the server\'s word', async () => {
  const p = switchPage();
  p.server.answer = p.down;
  assert.equal(await p.on(), false, 'never in parts on a guess');
  p.server.answer = p.says(true);
  p.clock.now += 1_999;
  assert.equal(await p.on(), false);
  assert.equal(await p.knownNow(), null, 'unknown, not off: the publisher keeps running');
  assert.equal(p.asked.length, 1, 'not asked within the 2 s');
  p.clock.now += 1;
  assert.equal(await p.on(), true);
  assert.equal(await p.knownNow(), true);
  assert.equal(p.asked.length, 2);
  // An "on" that has run out does not outlive a read that fails after it.
  p.clock.now += 30_000;
  p.server.answer = p.down;
  assert.equal(await p.on(), false);
  // The server's "off" after a failure is off, not unknown.
  p.clock.now += 2_000;
  p.server.answer = p.says(false);
  assert.equal(await p.knownNow(), false);
});

test('a switch read that throws is unknown too', async () => {
  const p = switchPage();
  p.sb.rpc = async () => {
    throw new Error('Failed to fetch dynamically imported module');
  };
  assert.equal(await p.knownNow(), null);
});

test('the server\'s own answer, on or off, is kept for 30 s', async () => {
  for (const on of [true, false]) {
    const p = switchPage();
    p.server.answer = p.says(on);
    assert.equal(await p.on(), on);
    p.server.answer = p.says(!on);
    p.clock.now += 29_999;
    assert.equal(await p.on(), on);
    assert.equal(p.asked.length, 1);
    p.clock.now += 1;
    assert.equal(await p.on(), !on);
  }
});

test('a read that failed slowly is kept as long as it took, at most 30 s', async () => {
  for (const [took, kept] of [[10_000, 10_000], [75_000, 30_000]]) {
    const p = switchPage();
    p.server.ms = took;
    p.server.answer = p.down;
    assert.equal(await p.on(), false);
    p.clock.now += kept - 1;
    assert.equal(await p.on(), false);
    assert.equal(p.asked.length, 1, `${took} ms: not asked again before ${kept} ms`);
    p.clock.now += 1;
    await p.on();
    assert.equal(p.asked.length, 2);
  }
});

test('while the switch cannot be read, one question at a time', async () => {
  const p = switchPage();
  p.server.answer = p.down;
  for (let round = 1; round <= 3; round++) {
    assert.deepEqual(await Promise.all([p.on(), p.on(), p.knownNow()]), [false, false, null]);
    assert.equal(p.asked.length, round);
    p.clock.now += 2_000;
  }
});

test('a session lost to a failed refresh is asked again after 2 s', async () => {
  const p = switchPage();
  p.sb.session = null;
  p.sb.refreshError = { name: 'AuthRetryableFetchError', message: 'Failed to fetch' };
  assert.equal(await p.knownNow(), null);
  p.sb.refreshError = null;
  p.sb.session = live();
  p.clock.now += 1_999;
  assert.equal(await p.knownNow(), null);
  p.clock.now += 1;
  assert.equal(await p.on(), true);
  assert.equal(p.asked.length, 1);
});

test('a question asked before a sign-out leaves nothing behind', async () => {
  for (const answer of ['on', 'failed']) {
    const p = switchPage();
    let reply;
    p.sb.rpc = (name) => {
      p.asked.push(name);
      return new Promise((resolve) => (reply = resolve));
    };
    const before = p.on();
    await new Promise((resolve) => setImmediate(resolve));
    p.signOut();
    // The next account's question is its own, and the old answer does not end it.
    p.sb.session = live();
    const old = reply;
    const after = p.on();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(p.asked.length, 2);
    old(answer === 'on' ? p.says(true) : p.down);
    assert.equal(await before, false);
    const joined = p.on();
    assert.equal(p.asked.length, 2, 'the new question is still the one in flight');
    reply(p.says(false));
    assert.deepEqual([await after, await joined, await p.knownNow()], [false, false, false]);
    assert.equal(p.asked.length, 2);
  }
});

test('a signed-out answer still on its way does not erase the next account\'s', async () => {
  const p = switchPage();
  let session;
  const { getSession } = p.sb.auth;
  p.sb.auth.getSession = () => new Promise((resolve) => (session = resolve));
  const before = p.on();
  await new Promise((resolve) => setImmediate(resolve));
  p.signOut();
  p.sb.auth.getSession = getSession;
  p.sb.session = live();
  assert.equal(await p.on(), true);
  session({ data: { session: null }, error: null });
  assert.equal(await before, false);
  assert.equal(await p.on(), true);
  assert.equal(p.asked.length, 1);
});

test('a server without the switch, and a page without Web Crypto, are off and not asked again', async () => {
  const p = switchPage();
  p.server.answer = { data: null, error: { code: 'PGRST202', message: 'no such function' } };
  assert.equal(await p.knownNow(), false);
  p.clock.now += 3_600_000;
  assert.equal(await p.knownNow(), false);
  assert.equal(p.asked.length, 1);
  const { sb, asked, supabase } = client();
  sb.session = live();
  const plain = load('backend/partialWrites.ts', { './supabase': supabase }, undefined, undefined, Date, {});
  assert.equal(await plain.partialWritesKnown(), false);
  assert.deepEqual(asked, []);
});

test('signed out, the production-copies switch is not asked', async () => {
  const { sb, asked, supabase } = client();
  const copies = load('backend/productionCopies.ts', { './supabase': supabase });
  assert.equal(await copies.readCopiesState(), null);
  assert.deepEqual(asked, []);
  sb.session = live();
  await copies.readCopiesState();
  assert.deepEqual(asked, ['rpc production_copies_state']);
});

test('signed out, a production has no data key to read; signed in, the owner reads it', async () => {
  const { sb, asked, supabase } = client();
  const api = load('control/productionDataApi.ts', { '../backend/supabase': supabase, './failedSends': {} });
  assert.equal(await api.productionDataKey('show-1'), null);
  assert.deepEqual(asked, []);
  sb.session = live();
  assert.equal(await api.productionDataKey('show-1'), 'key-1');
  assert.deepEqual(asked, ['from control_shows']);
});

// #3186: "could not read the key" is unknown, never "no key": a published production would put its
// Data edits in this browser only. Only a real answer (no row for this account, no key) is null.
test('a production\'s data key read that cannot tell throws; a real "no key" is null', async () => {
  const { sb, asked, supabase } = client();
  const api = load('control/productionDataApi.ts', { '../backend/supabase': supabase, './failedSends': {} });
  sb.refreshError = { name: 'AuthRetryableFetchError', message: 'Failed to fetch' };
  await assert.rejects(api.productionDataKey('show-1'), { message: supabase.NO_SESSION }, 'a lost session is unknown');
  assert.deepEqual(asked, [], 'and asks nothing as anonymous');
  sb.refreshError = null;
  sb.session = live();
  const answer = (result) => {
    sb.from = (table) => {
      asked.push(`from ${table}`);
      const b = { select: () => b, eq: () => b, maybeSingle: async () => result };
      return b;
    };
  };
  answer({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 });
  await assert.rejects(api.productionDataKey('show-1'), /Failed to fetch/, 'no answer is unknown');
  answer({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 });
  await assert.rejects(api.productionDataKey('show-1'), /statement timeout/, 'the server\'s own failure is unknown');
  for (const status of [401, 408, 429]) {
    answer({ data: null, error: { code: 'X', message: `status ${status}` }, status });
    await assert.rejects(api.productionDataKey('show-1'), { message: `status ${status}` });
  }
  answer({ data: null, error: { code: '42501', message: 'permission denied' }, status: 403 });
  assert.equal(await api.productionDataKey('show-1'), null, 'a refusal is the server\'s answer');
  answer({ data: null, error: null, status: 200 });
  assert.equal(await api.productionDataKey('show-1'), null, 'not the owner: no row');
  answer({ data: { data_key: null }, error: null, status: 200 });
  assert.equal(await api.productionDataKey('show-1'), null, 'not published');
});

// #3130: a signed-in page whose access token ran out while the refresh failed (a network blip)
// stays signed in, but the library holds no session to send and sends the read as anonymous. The
// server refused each of those and logged it. The page now asks nothing and says it could not read,
// which keeps the teams on screen; it never claims "no teams", and the partial-writes switch is
// unknown rather than off.
test('a session lost to a failed refresh reads no teams and claims no empty list', async () => {
  const { sb, asked, supabase } = client();
  const teams = load('backend/teams.ts', { './supabase': supabase });
  sb.refreshError = { name: 'AuthRetryableFetchError', message: 'Failed to fetch' };
  const lost = [await teams.listMyTeams(), await teams.listMyTeamMembers()];
  assert.deepEqual(asked, []);
  for (const answer of lost) assert.equal(answer.error, supabase.NO_SESSION);
  const pw = load('backend/partialWrites.ts', { './supabase': supabase });
  assert.equal(await pw.partialWritesKnown(), null, 'a lost session is unknown, not "off": the page is still signed in');
  assert.deepEqual(asked, []);
  sb.refreshError = null;
  sb.session = live();
  const back = [await teams.listMyTeams(), await teams.listMyTeamMembers()];
  for (const answer of back) assert.equal(answer.error, null);
  assert.deepEqual(asked, ['from teams', 'from team_members']);
});

// #3130, as it happened: the library retries a failed refresh for up to 30 s, so the session answer
// came after 6 s. The check used to give up at 6 s and let the read go; the read then waited for the
// same answer, got no session, and went as anonymous. Here every timer fires at once (6 s pass
// before the refresh answers), and the answer is still "no session".
test('a refresh that fails after 6 s sends no read either', async () => {
  const { sb, asked } = client();
  const { hasSession, NO_SESSION } = load('backend/supabase.ts', {}, undefined, { setTimeout: (run) => { run(); return 0; }, clearTimeout: () => {} });
  sb.auth.getSession = () => new Promise((resolve) => setImmediate(() => resolve({ data: { session: null }, error: { message: 'Failed to fetch' } })));
  const teams = load('backend/teams.ts', { './supabase': { getSupabase: async () => sb, hasSession, NO_SESSION } });
  assert.equal((await teams.listMyTeams()).error, NO_SESSION);
  assert.deepEqual(asked, []);
});

// #885: the owner's edit inside a list goes with its leaves addressed (migration 0149); a database
// without that door answers PGRST202, and the whole patch goes the old way for five minutes.
test('an owner edit with addressed leaves uses the 0149 door, and falls back to the whole patch without it', async () => {
  const { sb, supabase } = client();
  const clock = { now: 1_000_000 };
  const api = load('control/productionDataApi.ts', { '../backend/supabase': supabase, './failedSends': {} }, undefined, undefined, { now: () => clock.now });
  const calls = [];
  // The module runs in its own realm: what it hands back is compared as JSON.
  const seen = (x) => JSON.parse(JSON.stringify(x));
  let door = true;
  sb.rpc = async (name, args) => {
    calls.push([name, args]);
    if (name === 'control_data_owner_set' && !door) return { data: null, error: { code: 'PGRST202', message: 'no function' }, status: 404 };
    return { data: { data: { from: name } }, error: null };
  };
  const whole = { drivers: [{ gap: '+0.2' }, { gap: '+1.0' }] };
  const addressed = { patch: {}, writes: [{ path: 'drivers.0.gap', value: '+0.2' }] };
  assert.equal((await api.patchProductionData('key-1', whole, 'show-1', addressed)).from, 'control_data_owner_set');
  assert.deepEqual(seen(calls), [['control_data_owner_set', { p_show: 'show-1', p_patch: {}, p_writes: addressed.writes }]]);
  door = false;
  calls.length = 0;
  assert.equal((await api.patchProductionData('key-1', whole, 'show-1', addressed)).from, 'control_data_owner_patch');
  assert.deepEqual(seen(calls.map(([name, args]) => [name, args.p_patch])), [['control_data_owner_set', {}], ['control_data_owner_patch', whole]]);
  calls.length = 0;
  await api.patchProductionData('key-1', whole, 'show-1', addressed);
  assert.deepEqual(seen(calls.map(([name]) => name)), ['control_data_owner_patch'], 'not asked again at once');
  door = true;
  clock.now += 5 * 60_000 + 1;
  calls.length = 0;
  assert.equal((await api.patchProductionData('key-1', whole, 'show-1', addressed)).from, 'control_data_owner_set', 'asked again after five minutes');
});
