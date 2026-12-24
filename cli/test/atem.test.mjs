// The ATEM key switch against a fake mixer (docs/work-specs/bridge-atem-key, AC-1 to AC-4). A real
// mixer is AC-7.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createAtemAdapter } from '../dist/playout/adapters/atem.js';
import { createBridgeServer } from '../dist/playout/server.js';
import { startFakeAtem } from './_fakeAtem.mjs';

const target = { adapter: 'atem', host: '127.0.0.1' };
const expected = { model: 'ATEM Television Studio HD8', fill: 5, key: 6 };
const key = (on, patch = {}) => ({ verb: 'key', slot: { adapter: 'atem', keyer: 1 }, on, expected, ...patch });

async function withAtem(init, run, options = {}) {
  const atem = await startFakeAtem(init);
  const adapter = createAtemAdapter({ port: atem.port, ...options });
  try {
    await run(atem, adapter);
  } finally {
    adapter.close();
    await atem.close();
  }
  // Whatever a test did, a mixer only ever hears the one command.
  for (const c of atem.commands) assert.equal(c.name, 'CDsL', `the Bridge sent ${c.name}`);
}
/** The adapter hears a change at the mixer a moment after it happens. */
async function eventually(read, want) {
  for (let i = 0; i < 100; i++) {
    const got = await read();
    if (want(got)) return got;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`never happened: ${JSON.stringify(await read())}`);
}

test('status reads the mixer, its keys and the inputs on them, and sends nothing', () =>
  withAtem({}, async (atem, adapter) => {
    const r = await adapter.status(target);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.value, {
      version: 'ATEM Television Studio HD8',
      atem: {
        model: 'ATEM Television Studio HD8',
        protocol: '2.30',
        switchable: true,
        fadedToBlack: false,
        keyers: [
          { keyer: 1, onAir: false, inTransition: false, tie: false, fill: { id: 5, name: 'NoaCG fill' }, key: { id: 6, name: 'NoaCG key' } },
          { keyer: 2, onAir: false, inTransition: false, tie: false, fill: { id: 1, name: 'Camera 1' }, key: { id: 1, name: 'Camera 1' } },
        ],
      },
    });
    // Somebody works the mixer: the next reading says so, over the same connection.
    atem.touch(0, { onAir: true, tie: true, fill: 7 });
    atem.fade(true);
    const later = await eventually(() => adapter.status(target), (s) => s.ok && s.value.atem.fadedToBlack);
    assert.deepEqual(later.value.atem.keyers[0], { keyer: 1, onAir: true, inTransition: false, tie: true, fill: { id: 7, name: 'Laptop' }, key: { id: 6, name: 'NoaCG key' } });
    assert.equal(atem.hellos, 1);
    assert.deepEqual(atem.commands, []);
  }));

test('a press switches that one key, says what the mixer then reports, and is not repeated for a key already there', () =>
  withAtem({}, async (atem, adapter) => {
    const on = await adapter.switchKey(target, key(true), Date.now());
    assert.equal(on.ok, true, JSON.stringify(on));
    assert.equal(on.raw, 'DSK 1 on');
    assert.deepEqual((await adapter.status(target)).value.atem.keyers.map((k) => k.onAir), [true, false]);
    assert.deepEqual(atem.commands, [{ name: 'CDsL', body: [0, 1, 0, 0] }]);
    assert.equal((await adapter.switchKey(target, key(true), Date.now())).raw, 'already on');
    assert.equal(atem.commands.length, 1);
    assert.equal((await adapter.switchKey(target, key(false), Date.now())).raw, 'DSK 1 off');
    assert.equal((await adapter.switchKey(target, key(false), Date.now())).raw, 'already off');
    assert.deepEqual(atem.commands.map((c) => c.body), [[0, 1, 0, 0], [0, 0, 0, 0]]);
  }));

test('a mixer that never said its TIE or its fade to black is not read as off', async () => {
  for (const missing of ['DskP', 'FtbS']) {
    await withAtem({ missing: [missing] }, async (_atem, adapter) => {
      const r = await adapter.status(target);
      assert.equal(r.ok, false, missing);
    }, { timings: { answerMs: 200 } });
  }
});

const refusals = [
  ['the key carries another input now', {}, (atem) => { atem.keyers[0].fill = 7; }, {}, 'refused', /now carries Laptop/],
  ['the key has another key input now', {}, (atem) => { atem.keyers[0].key = 7; }, {}, 'refused', /not the input that was set up/],
  ['another mixer has the address', { model: 'ATEM Mini Pro' }, () => {}, {}, 'refused', /is now ATEM Mini Pro/],
  ['the key is fading at the mixer', {}, (atem) => { atem.keyers[0].inTransition = true; }, {}, 'refused', /is fading/],
  ['the mixer has no such key', {}, () => {}, { slot: { adapter: 'atem', keyer: 3 } }, 'not-found', /no DSK 3/],
  ['the protocol is newer than the ones known', { version: [2, 33] }, () => {}, {}, 'unsupported', /protocol 2\.33/],
];
for (const [what, init, before, patch, code, detail] of refusals) {
  test(`refused with nothing sent: ${what}`, () =>
    withAtem(init, async (atem, adapter) => {
      before(atem);
      const r = await adapter.switchKey(target, key(true, patch), Date.now());
      assert.equal(r.ok, false);
      assert.equal(r.error.code, code);
      assert.match(r.error.detail, detail);
      assert.deepEqual(atem.commands, []);
    }));
}

test('a protocol newer than the ones known is still read', () =>
  withAtem({ version: [2, 33] }, async (_atem, adapter) => {
    const { value } = await adapter.status(target);
    assert.equal(value.atem.switchable, false);
    assert.equal(value.atem.keyers.length, 2);
  }));

for (const [what, init] of [['nothing answers', { silent: true }], ['the mixer has not said everything yet', { unfinished: true }]]) {
  test(`when ${what}, no state is guessed and no press is sent`, () =>
    withAtem(init, async (atem, adapter) => {
      const r = await adapter.status(target);
      assert.equal(r.error.code, 'unreachable');
      assert.match(r.error.detail, /No ATEM answers at 127\.0\.0\.1/);
      assert.equal((await adapter.switchKey(target, key(true), Date.now())).error.code, 'unreachable');
      // It answers after all: the refused press is not sent now.
      atem.silent = false;
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(atem.commands, []);
    }, { timings: { answerMs: 150 } }));
}

test('a press the mixer does not confirm is uncertain and is never sent again, also after it comes back', () =>
  withAtem({ onCommand: 'lose-ack' }, async (atem, adapter) => {
    const r = await adapter.switchKey(target, key(true), Date.now());
    assert.equal(r.error.code, 'uncertain');
    assert.match(r.error.detail, /Look at the mixer/);
    // The operator there takes it off, and the mixer answers again: a new connection, and no press on it.
    atem.keyers[0].onAir = false;
    atem.onCommand = 'obey';
    atem.silent = false;
    // The old connection is given up within a second of the lost packet, and nothing it held is resent.
    for (let i = 0; i < 100 && atem.hellos < 2; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(atem.hellos, 2);
    const back = await eventually(() => adapter.status(target), (s) => s.ok);
    assert.equal(back.value.atem.keyers[0].onAir, false);
    assert.equal(atem.commands.length, 1);
  }));

test('a press the mixer acknowledges and does not carry out is not called done', () =>
  withAtem({ onCommand: 'ignore' }, async (atem, adapter) => {
    const r = await adapter.switchKey(target, key(true), Date.now());
    assert.equal(r.error.code, 'uncertain');
    assert.equal(atem.commands.length, 1);
  }, { timings: { confirmMs: 100 } }));

test('a press that waited too long is not sent late', () =>
  withAtem({}, async (atem, adapter) => {
    const r = await adapter.switchKey(target, key(true), Date.now() - 5_000);
    assert.equal(r.error.code, 'refused');
    assert.match(r.error.detail, /took too long/);
    assert.deepEqual(atem.commands, []);
  }));

test('two presses at once run one after the other, each on its own reading', () =>
  withAtem({}, async (atem, adapter) => {
    const [on, off] = await Promise.all([adapter.switchKey(target, key(true), Date.now()), adapter.switchKey(target, key(false), Date.now())]);
    assert.equal(on.raw, 'DSK 1 on');
    assert.equal(off.raw, 'DSK 1 off');
    assert.equal(atem.keyers[0].onAir, false);
  }));

test('an address outside the studio network is refused before any packet, and an unknown name is said', async () => {
  const at = async (ip) => {
    const adapter = createAtemAdapter({ resolve: async () => { if (!ip) throw new Error('ENOTFOUND'); return ip; } });
    try {
      return (await adapter.status({ adapter: 'atem', host: 'mixer' })).error;
    } finally {
      adapter.close();
    }
  };
  for (const ip of ['8.8.8.8', '255.255.255.255', '224.0.0.1', '0.0.0.0']) assert.equal((await at(ip)).code, 'refused', ip);
  assert.match((await at(null)).detail, /No device named mixer/);
});

test('the connection is given up when no page asks any more, and a later request opens a new one', () =>
  withAtem({}, async (atem, adapter) => {
    await adapter.status(target);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal((await adapter.status(target)).ok, true);
    assert.equal(atem.hellos, 2);
  }, { timings: { idleMs: 50 } }));

test('over HTTP: status and a press answer the page, and every other request about an ATEM is refused', () =>
  withAtem({}, async (atem, adapter) => {
    const lines = [];
    const server = createBridgeServer({ token: 't', origins: [], adapters: [adapter], version: '1.2.3' }, (l) => lines.push(l));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (route, body) => {
      const res = await fetch(base + route, { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { http: res.status, ...(await res.json()) };
    };
    try {
      assert.deepEqual((await (await fetch(`${base}/health`)).json()).adapters, ['atem']);
      const status = await post('/status', { target });
      assert.equal(status.atem.keyers.length, 2);
      assert.deepEqual(lines, [], 'a reading asked every few seconds is not logged');
      const act = await post('/act', { target, action: key(true) });
      assert.equal(act.ok, true);
      assert.equal(act.raw, 'DSK 1 on');
      assert.equal(typeof act.session, 'string');
      assert.deepEqual(lines, ['ATEM 127.0.0.1 key 1 on -> DSK 1 on']);

      const slot = { adapter: 'atem', keyer: 1 };
      for (const action of [
        { verb: 'take', slot, item: { kind: 'url', name: 'https://noacg.studio/output' } },
        { verb: 'out', slot },
        key('yes'),
        key(true, { slot: { adapter: 'atem', keyer: 0 } }),
        key(true, { slot: { adapter: 'casparcg', channel: 1, layer: 1 } }),
        key(true, { expected: undefined }),
        key(true, { expected: { ...expected, model: '' } }),
        undefined,
      ]) assert.equal((await post('/act', { target, action })).http, 400, JSON.stringify(action));
      for (const host of ['', 'a b', '10.0.0.1:9910', 'http://10.0.0.1']) assert.equal((await post('/status', { target: { adapter: 'atem', host } })).http, 400, host);
      assert.equal((await post('/list', { target, kind: 'media' })).error.code, 'unsupported');
      assert.equal(atem.commands.length, 1);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }));

test('the Bridge has one place that writes to a mixer, and it writes one command', () => {
  const source = readFileSync(new URL('../src/playout/atemLink.ts', import.meta.url), 'utf8');
  assert.equal(source.match(/sendPackets?\(/g).length, 1);
  assert.doesNotMatch(readFileSync(new URL('../src/playout/adapters/atem.ts', import.meta.url), 'utf8'), /sendPacket|atemSocketChild/);
});

test("the carried connection code keeps its licence, in the source and in what is published", () => {
  for (const at of ['../src/playout/vendor/atemSocketChild.cjs', '../dist/playout/vendor/atemSocketChild.cjs']) {
    assert.match(readFileSync(new URL(at, import.meta.url), 'utf8'), /MIT License[\s\S]*Norsk rikskringkasting AS[\s\S]*The above copyright notice/, at);
  }
});
