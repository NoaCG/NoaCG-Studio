// guards: src/backend/supabase.ts, src/backend/partialWrites.ts, src/backend/productionCopies.ts, src/control/productionDataApi.ts
// A page without a session never asks for what the server grants to signed-in accounts only: it
// takes the signed-out answer itself (#2800). The server would refuse it and log an ERROR for each
// ask, and the OBS dock asks on every load. A sign-in is read at once, nothing kept from before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, stubs, window = undefined) {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, { exports, require: (name) => stubs[name] ?? {}, console, Date, Map, Promise, JSON, setTimeout, clearTimeout, URL, window, globalThis: { crypto: { subtle: {} } } });
  return exports;
}

/** The real `hasSession`, over a client whose session the test sets, recording every request. */
function client() {
  const asked = [];
  const sb = {
    session: null,
    auth: { getSession: async () => ({ data: { session: sb.session } }) },
    rpc: async (name) => {
      asked.push(`rpc ${name}`);
      return { data: { installed: true, on: true }, error: null };
    },
    from: (table) => {
      asked.push(`from ${table}`);
      const b = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: { data_key: 'key-1' }, error: null }) };
      return b;
    },
  };
  const { hasSession } = load('backend/supabase.ts', {});
  const supabase = {
    getSupabase: async () => sb,
    hasSession,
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
