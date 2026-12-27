// guards: src/control/bridgeLook.ts, src/control/playoutLink.ts
//
// THE BRIDGE LINE OF AN OPEN OSC, HTTP OR MIDI CUE (issue #4598), run in Node: it follows a Bridge that
// stops and comes back, lists the MIDI outputs once per find, never raises the browser's permission
// prompt again, and a look at a slow Bridge changes nothing for the next Take. The watcher's own timing
// is in obs-scene-send.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { cueBridgeReader, midiOutputsReader } = await import('../src/control/bridgeLook.ts');
const { forgetBridges, localNetworkPermission, oscBridgeState, sendHttp } = await import('../src/control/playoutLink.ts');

const READY = { ready: true, detail: 'NoaCG Bridge ready' };
const AWAY = { ready: false, detail: 'Could not reach it.' };

test('while the browser waits for its permission prompt nothing is asked, and asking resumes when it is answered', async () => {
  let state = { ready: false, detail: 'Allow it.', permission: true };
  let permission = 'prompt';
  let asked = 0;
  const { read } = cueBridgeReader({ state: async () => (asked++, state), permission: async () => permission });
  assert.equal((await read()).detail, 'Allow it.');
  assert.equal((await read()).detail, 'Allow it.');
  assert.equal(asked, 1, 'the prompt is raised once');
  permission = 'granted';
  state = READY;
  assert.equal(await read(), READY);
  permission = 'prompt';
  state = AWAY;
  assert.equal(await read(), AWAY, 'a Bridge that merely stopped is asked every time');
  assert.equal(await read(), AWAY);
  assert.equal(asked, 4);
});

test('the MIDI outputs are listed once per find and per Refresh, and a list error is not a Bridge that is away', async () => {
  let bridge = READY;
  let answer = { ports: ['Desk'] };
  let lists = 0;
  const reader = midiOutputsReader({ bridge: { read: async () => bridge }, list: async () => (lists++, answer) });
  for (let i = 0; i < 3; i++) assert.deepEqual(await reader.read(), { ports: ['Desk'] });
  assert.equal(lists, 1);
  bridge = AWAY;
  assert.deepEqual(await reader.read(), { detail: AWAY.detail }, 'no outputs are claimed while it is away');
  assert.equal(lists, 1);
  bridge = READY;
  answer = { detail: 'The MIDI outputs could not be read.' };
  await reader.read();
  assert.deepEqual(await reader.read(), answer, 'a list error stays');
  assert.equal(lists, 2);
  answer = { ports: ['Desk', 'Lights'] };
  reader.renew();
  assert.deepEqual(await reader.read(), answer);
  assert.equal(lists, 3);
});

test('Refresh while a list is out lists once more', async () => {
  const outs = [];
  const reader = midiOutputsReader({ bridge: { read: async () => READY }, list: () => new Promise((r) => outs.push(r)) });
  const settle = () => new Promise((r) => setImmediate(r));
  const first = reader.read();
  await settle();
  reader.renew();
  outs[0]({ ports: [] });
  await first;
  const second = reader.read();
  await settle();
  assert.equal(outs.length, 2);
  outs[1]({ ports: ['Desk'] });
  assert.deepEqual(await second, { ports: ['Desk'] });
  await reader.read();
  assert.equal(outs.length, 2);
});

/** `mode`: the Bridge answers, refuses the connection, or lets a request hang until the page gives up. */
async function withBridge(run, origin = 'http://localhost:5173') {
  const old = globalThis.fetch;
  const oldWindow = globalThis.window;
  globalThis.window = { location: { origin } };
  const bridge = { mode: 'answers', features: ['http'], calls: [] };
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    bridge.calls.push(path);
    if (bridge.mode === 'refuses') throw new TypeError('Failed to fetch');
    if (bridge.mode === 'hangs') return new Promise((_, no) => init.signal.addEventListener('abort', () => no(new Error('aborted'))));
    if (path === '/health') return new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.19.0', adapters: [], features: bridge.features }));
    return new Response(JSON.stringify({ ok: true, v: 2, sent: { to: 'desk:80', status: 200 } }));
  };
  forgetBridges();
  try {
    await run(bridge, { agentUrl: 'http://127.0.0.1:8899', agentToken: 't' });
  } finally {
    globalThis.fetch = old;
    globalThis.window = oldWindow;
    forgetBridges();
  }
}

test('a hosted page asks once while the real permission is undecided, forgets the Bridge, and asks again at Refresh', async (t) => {
  let state = 'granted';
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state }) } });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await withBridge(async (bridge, settings) => {
      const bridgeLine = cueBridgeReader({ state: () => oscBridgeState(settings, 'midi'), permission: localNetworkPermission });
      const reader = midiOutputsReader({ bridge: bridgeLine, list: async () => ({ ports: ['Desk'] }) });
      bridge.features = ['midi', 'http'];
      assert.deepEqual(await reader.read(), { ports: ['Desk'] });
      state = 'prompt';
      bridge.mode = 'hangs';
      const look = async () => {
        const out = reader.read();
        await new Promise((r) => setImmediate(r));
        t.mock.timers.tick(6000);
        return out;
      };
      bridge.calls.length = 0;
      const held = await look();
      assert.ok(held.detail);
      assert.deepEqual(await look(), held);
      assert.equal(bridge.calls.length, 1, 'the looks raise the prompt once');
      reader.renew();
      await look();
      assert.equal(bridge.calls.length, 2, 'Refresh is the operator asking');
      // The Bridge that could not be asked is not taken as known: a Take asks first and sends nothing.
      bridge.mode = 'refuses';
      bridge.calls.length = 0;
      assert.equal((await sendHttp(settings, request)).state, 'no-bridge');
      assert.deepEqual(bridge.calls, ['/health']);
    }, 'https://noacg.studio');
  } finally {
    delete navigator.permissions;
  }
});

const request = { sendId: 's', method: 'GET', url: 'http://desk/' };

test('a look at a stopped Bridge names it, and the next Take is refused unsent', async () => {
  await withBridge(async (bridge, settings) => {
    assert.deepEqual(await oscBridgeState(settings, 'http'), READY);
    bridge.mode = 'refuses';
    const state = await oscBridgeState(settings, 'http');
    assert.equal(state.ready, false);
    assert.match(state.detail, /Could not reach http:\/\/127\.0\.0\.1:8899/);
    bridge.calls.length = 0;
    assert.equal((await sendHttp(settings, request)).state, 'no-bridge');
    assert.deepEqual(bridge.calls, ['/health'], 'nothing is sent');
    bridge.mode = 'answers';
    bridge.features = [];
    assert.match((await oscBridgeState(settings, 'http')).detail, /too old/, 'an older Bridge in its place');
  });
});

test('a look a slow Bridge does not answer in time leaves the next Take as it was: sent at once', async (t) => {
  await withBridge(async (bridge, settings) => {
    await oscBridgeState(settings, 'http');
    bridge.mode = 'hangs';
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const slow = oscBridgeState(settings, 'http');
    t.mock.timers.tick(6000);
    assert.equal((await slow).ready, false);
    t.mock.timers.reset();
    bridge.mode = 'answers';
    bridge.calls.length = 0;
    assert.equal((await sendHttp(settings, request)).state, 'sent');
    assert.deepEqual(bridge.calls, ['/http'], 'no second question before the Take');
  });
});

test('an unpaired browser asks no address, and says what to connect', async () => {
  await withBridge(async (bridge) => {
    const state = await oscBridgeState({ agentUrl: 'http://127.0.0.1:8899', agentToken: '' }, 'http');
    assert.match(state.detail, /^Connect NoaCG Bridge in Playout settings/);
    assert.deepEqual(bridge.calls, []);
  });
});
