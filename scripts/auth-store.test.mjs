// guards: src/backend/auth.ts, src/components/auth/useAuthState.ts
//
// One shared sign-in state (#3608): every useAuthState consumer reads the same state, the session
// is asked for once per page, and every change reaches every consumer at the same moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const AUTH = compile('../src/backend/auth.ts');
const HOOK = compile('../src/components/auth/useAuthState.ts');

const flush = () => new Promise(resolve => setImmediate(resolve));

// Timers and rethrown listener errors the store schedules are held here for the test to inspect.
const timers = [];
const rethrown = [];
const runTimers = () => timers.splice(0).forEach(fn => fn());

function load(code, stubs) {
  const exports = {};
  vm.runInNewContext(code, {
    exports, window: { location: { origin: 'https://x', pathname: '/app' } }, queueMicrotask: fn => rethrown.push(fn),
    console: { warn: () => {} }, setTimeout: fn => { timers.push(fn); return 0; }, clearTimeout: () => {},
    require: name => { assert.ok(name in stubs, `unexpected dependency: ${name}`); return stubs[name]; },
  });
  return exports;
}

// A Supabase client whose session reads resolve only when the test says so, one by one.
function fakeClient() {
  const reads = [];
  const handlers = [];
  const client = {
    auth: {
      getSession: () => new Promise(resolve => reads.push(session => resolve({ data: { session } }))),
      onAuthStateChange: handler => {
        handlers.push(handler);
        return { data: { subscription: { unsubscribe: () => handlers.splice(handlers.indexOf(handler), 1) } } };
      },
    },
  };
  return { client, reads, handlers, fire: (event, session) => handlers.forEach(h => h(event, session)) };
}

function loadAuth(getSupabase, clearAdSession = () => {}) {
  return load(AUTH, {
    './supabase': {
      getSupabase,
      readSessionBounded: async sb => (await sb.auth.getSession()).data.session,
      SESSION_READ_TIMEOUT_MS: 6000,
    },
    './config': { loadBackendConfig: () => ({}) },
    './adMeasurement': { clearAdSession },
    './accountLibrary': { releaseLibrary: async () => {} },
    './signUpOutcome': { signUpOutcome: () => 'signed-in' },
    '../model/outputSetup': { OUTPUT_DEFAULT_KEY: 'k', readOutputSetup: () => null },
  });
}

// The smallest React that mounts a hook as a component: state slots, effects after render, and
// useSyncExternalStore subscriptions, each re-rendering only its own component when told to.
function miniReact() {
  let current = null;
  const react = {
    useState(init) {
      const inst = current, i = inst.cursor++;
      if (!(i in inst.slots)) inst.slots[i] = typeof init === 'function' ? init() : init;
      return [inst.slots[i], value => { inst.slots[i] = value; inst.render(); }];
    },
    useEffect(fn) {
      const inst = current, i = inst.cursor++;
      if (!(i in inst.slots)) { inst.slots[i] = true; inst.effects.push(fn); }
    },
    // Like React: re-render only when the snapshot changed (Object.is), and check once more on
    // subscribing for a change that landed between render and subscribe.
    useSyncExternalStore(subscribe, getSnapshot) {
      const inst = current, i = inst.cursor++;
      const snapshot = getSnapshot();
      assert.equal(getSnapshot(), snapshot, 'getSnapshot must return the same object for the same state');
      if (!(i in inst.slots)) {
        inst.effects.push(() => {
          const check = () => { if (!Object.is(getSnapshot(), inst.slots[i])) inst.render(); };
          subscribe(check);
          check();
        });
      }
      inst.slots[i] = snapshot;
      return snapshot;
    },
  };
  const mount = hook => {
    const inst = { slots: {}, effects: [], cursor: 0, value: null };
    inst.render = () => { current = inst; inst.cursor = 0; inst.value = hook(); current = null; };
    inst.render();
    inst.effects.splice(0).forEach(fn => fn());
    return inst;
  };
  return { react, mount };
}

function loadHook(auth) {
  const { react, mount } = miniReact();
  const { useAuthState } = load(HOOK, {
    react,
    '../../backend/config': { isBackendConfigured: () => true },
    '../../backend/auth': auth,
  });
  return () => mount(useAuthState);
}

const user = { id: 'u1', email: 'a@b.c' };
const session = { user, expires_at: 2_000_000_000 };

test('two consumers mounted together ask for the session once and agree at every step', async () => {
  const fake = fakeClient();
  const auth = loadAuth(async () => fake.client);
  const mountConsumer = loadHook(auth);
  const a = mountConsumer();
  const b = mountConsumer();
  const seen = [];
  const step = async () => { await flush(); seen.push([a.value.status, b.value.status]); };

  await step();
  assert.equal(fake.reads.length, 1, 'the session is read once, not once per consumer');
  assert.equal(fake.handlers.length, 1, 'one subscription to auth changes');
  fake.reads.forEach(resolve => resolve(session));
  await step();
  fake.fire('TOKEN_REFRESHED', { ...session, expires_at: 2_000_000_600 });
  await step();
  fake.fire('SIGNED_OUT', null);
  await step();
  fake.fire('SIGNED_IN', session);
  await step();

  for (const [sa, sb] of seen) assert.equal(sa, sb, `consumers disagree: ${JSON.stringify(seen)}`);
  assert.deepEqual(seen.map(([s]) => s), ['loading', 'signed-in', 'signed-in', 'signed-out', 'signed-in']);
  assert.equal(a.value.signedIn, true);
  assert.equal(a.value.user.id, 'u1');
  assert.equal(a.value.expiresAt, 2_000_000_000_000);
});

test('a consumer that mounts after sign-in starts signed in, without asking again', async () => {
  const fake = fakeClient();
  const auth = loadAuth(async () => fake.client);
  const mountConsumer = loadHook(auth);
  mountConsumer();
  await flush();
  fake.reads.forEach(resolve => resolve(session));
  await flush();
  const late = mountConsumer();
  assert.equal(late.value.status, 'signed-in');
  assert.equal(late.value.needsSignIn, false);
  assert.equal(fake.reads.length, 1);
});

test('subscribeAuth callers share the store: one read, the known state at once, never loading', async () => {
  const fake = fakeClient();
  const auth = loadAuth(async () => fake.client);
  const first = [], second = [];
  auth.subscribeAuth(s => first.push(s.status));
  await flush();
  assert.deepEqual(first, [], 'no callback while the state is unknown');
  fake.reads.forEach(resolve => resolve(null));
  await flush();
  auth.subscribeAuth(s => second.push(s.status));
  assert.deepEqual(second, ['signed-out'], 'a late subscriber is told the known state at once');
  fake.fire('SIGNED_IN', session);
  assert.deepEqual(first, ['signed-out', 'signed-in']);
  assert.deepEqual(second, ['signed-out', 'signed-in']);
  assert.equal(fake.reads.length, 1);
});

test('a change event before the first read lands wins over the read', async () => {
  const fake = fakeClient();
  const auth = loadAuth(async () => fake.client);
  const seen = [];
  auth.subscribeAuth(s => seen.push(s.status));
  await flush();
  fake.fire('SIGNED_IN', session);
  fake.reads.forEach(resolve => resolve(null));
  await flush();
  assert.deepEqual(seen, ['signed-in']);
});

test('a listener that throws does not stop the others from hearing the change', async () => {
  const fake = fakeClient();
  const auth = loadAuth(async () => fake.client);
  const mountConsumer = loadHook(auth);
  auth.subscribeAuth(s => { if (s.status === 'signed-out') throw new Error('boom'); });
  const consumer = mountConsumer();
  await flush();
  fake.reads.forEach(resolve => resolve(session));
  await flush();
  rethrown.length = 0;
  fake.fire('SIGNED_OUT', null);
  assert.equal(consumer.value.status, 'signed-out');
  assert.equal(rethrown.length, 1, 'the error still surfaces');
  assert.throws(rethrown[0], /boom/);
});

test('a failed client load is retried, so consumers mounted at boot do not stay loading', async () => {
  const fake = fakeClient();
  let attempts = 0;
  const auth = loadAuth(async () => { attempts++; if (attempts === 1) throw new Error('chunk'); return fake.client; });
  const seen = [];
  auth.subscribeAuth(s => seen.push(s.status));
  await flush();
  assert.equal(attempts, 1);
  runTimers();
  await flush();
  fake.reads.forEach(resolve => resolve(session));
  await flush();
  assert.equal(attempts, 2);
  assert.deepEqual(seen, ['signed-in']);
});

test('a configured page whose client never loads reports signed in, as before', async () => {
  const auth = loadAuth(async () => null);
  const seen = [];
  auth.subscribeAuth(s => seen.push(s.status));
  await flush();
  assert.deepEqual(seen, ['signed-in']);
});

test('deliberate sign-out clears the consented ad session before signing out', async () => {
  const calls = [];
  const auth = loadAuth(async () => ({ auth: { signOut: async () => { calls.push('auth-signout'); } } }), () => calls.push('ad-clear'));
  await auth.signOut();
  assert.deepEqual(calls, ['ad-clear', 'auth-signout']);
});
