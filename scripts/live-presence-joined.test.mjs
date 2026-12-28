// guards: src/control/livePath.ts
//
// JOINED MEANS THE LIST HAS COME (#4741). The server answers a join first and sends the list of who
// is there after it. A page that took the answer for the list read a healthy output as missing, and
// could clear a hold on an old data reader because it saw no output that still ran it. This walks
// `joinLivePresence` on a stand-in channel, in every order the two can come.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { joinLivePresence } = await import('../src/control/livePath.ts');

const output = (id, over = {}) => ({ kind: 'output', id, engine: 'OBS · Chromium 127', build: '1a2b3c4', proto: 2, surface: 'output', log: true, cmd: true, at: 1, ...over });

/** One page on the topic. `said` keeps, in order, what it told the page. */
async function page(t) {
  const channels = [];
  const said = [];
  const client = async () => ({
    channel: () => {
      const handlers = [];
      const ch = {
        state: {},
        tracked: 0,
        on: (type, { event }, run) => handlers.push({ type, event, run }),
        subscribe: (run) => (ch.status = run),
        presenceState: () => ch.state,
        track: async () => {
          ch.tracked += 1;
          return 'ok';
        },
        fire: (type, event, payload) => {
          for (const h of handlers) if (h.type === type && h.event === event) h.run(payload);
        },
        /** The server's whole list, as supabase-js hands it on: leaves, joins, then the sync. */
        list: (...entries) => {
          for (const [key, metas] of Object.entries(ch.state)) ch.fire('presence', 'leave', { key, leftPresences: metas });
          ch.state = Object.fromEntries(entries.map((e) => [e.id, [{ ...e, presence_ref: `ref-${e.id}` }]]));
          for (const [key, metas] of Object.entries(ch.state)) ch.fire('presence', 'join', { key, newPresences: metas });
          ch.fire('presence', 'sync');
        },
      };
      channels.push(ch);
      return ch;
    },
    removeChannel: async () => 'ok',
  });
  const presence = joinLivePresence({
    showId: 'show',
    entry: () => ({ ...output('me'), kind: 'operator' }),
    onPeers: (peers) => said.push(peers.map((p) => (p.scene?.obs ? `${p.id} ${p.scene.obs}` : p.id))),
    onStatus: (status) => said.push(status),
    client,
  });
  t.after(() => presence.close());
  await new Promise((done) => setImmediate(done));
  return { said, channels, ch: channels[0], close: () => presence.close() };
}

test('the answer comes first: joined waits for the list, and the outputs are told before it', async (t) => {
  const { said, ch } = await page(t);
  ch.status('SUBSCRIBED');
  assert.deepEqual(said, ['joining']);
  assert.equal(ch.tracked, 1, 'the page announces itself at the answer');
  ch.list(output('a'));
  assert.deepEqual(said, ['joining', ['a'], 'joined']);
  ch.list(output('a'), output('b'));
  assert.deepEqual(said.slice(3), [['a', 'b']], 'said once');
});

test('the list comes first: joined waits for the answer', async (t) => {
  const { said, ch } = await page(t);
  ch.list(output('a'));
  assert.deepEqual(said, ['joining', ['a']]);
  ch.status('SUBSCRIBED');
  assert.deepEqual(said.slice(2), ['joined']);
});

test('an empty list is a list', async (t) => {
  const { said, ch } = await page(t);
  ch.status('SUBSCRIBED');
  ch.list();
  assert.deepEqual(said, ['joining', [], 'joined']);
});

test('after a drop, the list from before it counts for nothing', async (t) => {
  const { said, ch } = await page(t);
  ch.status('SUBSCRIBED');
  ch.list(output('a'), output('b'));
  said.length = 0;
  ch.status('CHANNEL_ERROR');
  ch.status('SUBSCRIBED');
  assert.deepEqual(said, ['down']);
  ch.list(output('b'));
  assert.deepEqual(said, ['down', ['b'], 'joined']);
});

test('a scene broadcast is no list, and what it said is kept for the list', async (t) => {
  const { said, ch } = await page(t);
  const link = output('a', { scene: { id: 'night', known: true, obs: 'preview', l: 'load1', n: 1 } });
  ch.status('SUBSCRIBED');
  ch.fire('broadcast', 'scene', { payload: { id: 'a', scene: 'night', obs: 'program', l: 'load1', n: 2 } });
  assert.deepEqual(said, ['joining'], 'neither joined nor an empty list of outputs');
  ch.list(link);
  assert.deepEqual(said, ['joining', ['a program'], 'joined']);
  ch.fire('broadcast', 'scene', { payload: { id: 'a', scene: 'night', obs: 'hidden', l: 'load1', n: 3 } });
  assert.deepEqual(said.slice(3), [['a hidden']], 'heard at once after the list');
});

test('a closed channel is opened again, and its new list is waited for', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { said, ch, channels } = await page(t);
  ch.status('SUBSCRIBED');
  ch.list(output('a'));
  said.length = 0;
  ch.status('CLOSED');
  t.mock.timers.tick(15_000);
  await new Promise((done) => setImmediate(done));
  const again = channels[1];
  again.status('SUBSCRIBED');
  ch.list(output('a'));
  assert.deepEqual(said, ['down'], 'the old channel says nothing more');
  again.list(output('b'));
  assert.deepEqual(said, ['down', ['b'], 'joined']);
});

test('a page that closed hears nothing more', async (t) => {
  const { said, ch, close } = await page(t);
  ch.status('SUBSCRIBED');
  close();
  ch.list(output('a'));
  assert.deepEqual(said, ['joining']);
});
