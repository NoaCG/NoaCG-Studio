// guards: src/audience/inboxReader.ts
//
// The operator's inbox holds every message, in order, while reading only what changed (issues #4094
// and #4150).

import assert from 'node:assert/strict';
import test from 'node:test';
import { INBOX_FULL_EVERY_MS, INBOX_LOOK_BACK_MS, inboxReader } from '../src/audience/inboxReader.ts';

const time = (n) => `2026-12-24T07:00:${String(n).padStart(2, '0')}+00:00`;
/** What a read after the answer at second `n` asks from. */
const from = (n) => new Date(Date.parse(time(n)) - INBOX_LOOK_BACK_MS).toISOString();
const row = (id, at, more = {}) => ({ id, created_at: time(at), status: 'new', ...more });

/** The server: its rows with the second each last changed at, and what it was asked. */
function server(rows) {
  const s = {
    clock: 0,
    asked: [],
    rows: rows.map((r) => ({ r, changed: 0 })),
    put(r) {
      s.rows = s.rows.filter((x) => x.r.id !== r.id).concat({ r, changed: s.clock });
    },
    remove(id) {
      s.rows = s.rows.filter((x) => x.r.id !== id);
    },
    ask: async (since) => {
      s.asked.push(since);
      const all = [...s.rows].sort((a, b) => (a.r.created_at < b.r.created_at ? -1 : a.r.created_at > b.r.created_at ? 1 : 0));
      return { at: time(s.clock), total: all.length, rows: all.filter((x) => since === null || Date.parse(time(x.changed)) >= Date.parse(since)).map((x) => x.r) };
    },
  };
  return s;
}
const ids = (rows) => rows.map((r) => r.id);

test('after the first read only what changed is asked for, and the inbox stays whole and in order', async () => {
  const s = server([row('b', 1), row('a', 1), row('c', 2)]);
  const list = inboxReader(s.ask, () => 0);
  assert.deepEqual(ids(await list()), ['b', 'a', 'c']);
  s.clock = 5;
  s.put(row('d', 5));
  // Moderated: the server now holds it after its neighbour of the same time, and here it stays put.
  s.put(row('b', 1, { status: 'approved' }));
  const rows = await list();
  assert.deepEqual(ids(rows), ['b', 'a', 'c', 'd']);
  assert.equal(rows[0].status, 'approved');
  assert.deepEqual(s.asked, [null, from(0)]);
  s.clock = 9;
  assert.deepEqual(ids(await list()), ['b', 'a', 'c', 'd']);
  assert.deepEqual(s.asked, [null, from(0), from(5)]);
});

test('a removed message is noticed by the count, also when another arrived with it', async () => {
  const s = server([row('b', 1), row('a', 1), row('c', 2)]);
  const list = inboxReader(s.ask, () => 0);
  await list();
  s.clock = 5;
  s.put(row('b', 1, { status: 'approved' }));
  s.remove('c');
  s.put(row('d', 5));
  assert.deepEqual(ids(await list()), ['b', 'a', 'd']);
  assert.deepEqual(s.asked, [null, from(0), null]);
});

test('the whole inbox is read again now and then', async () => {
  let now = 0;
  const s = server([row('a', 1)]);
  const list = inboxReader(s.ask, () => now);
  await list();
  now = INBOX_FULL_EVERY_MS;
  await list();
  now += 1;
  await list();
  assert.deepEqual(s.asked, [null, null, from(0)]);
});

test('reads never overlap, and a call during one gets a read that starts after it', async () => {
  const s = server([row('a', 1)]);
  const open = [];
  let most = 0;
  let now = 0;
  const list = inboxReader(async (since) => {
    most = Math.max(most, ++now);
    // What the server saw when it was asked, however late the answer.
    const answer = await s.ask(since);
    await new Promise((go) => open.push(go));
    now -= 1;
    return answer;
  }, () => 0);
  const tick = () => new Promise((r) => setTimeout(r));
  const first = list();
  const [second, third] = [list(), list()];
  assert.equal(second, third);
  await tick();
  // Written while the first is under way, which has not seen it.
  s.clock = 3;
  s.put(row('b', 3));
  open.shift()();
  assert.deepEqual(ids(await first), ['a']);
  await tick();
  // The second is under way: this one waits for a third.
  const fourth = list();
  assert.notEqual(fourth, second);
  open.shift()();
  assert.deepEqual(ids(await second), ['a', 'b']);
  await tick();
  open.shift()();
  assert.deepEqual(ids(await fourth), ['a', 'b']);
  assert.equal(most, 1);
  assert.equal(s.asked.length, 3);
});

test('when the whole read after a removal fails, the next read still notices it', async () => {
  const s = server([row('a', 1), row('b', 2)]);
  let failWhole = false;
  const list = inboxReader(async (since) => {
    if (since === null && failWhole) throw new Error('offline');
    return s.ask(since);
  }, () => 0);
  await list();
  s.remove('a');
  failWhole = true;
  await assert.rejects(list(), /offline/);
  failWhole = false;
  assert.deepEqual(ids(await list()), ['b']);
});

test('a failed read fails its own callers and changes nothing', async () => {
  const s = server([row('a', 1)]);
  let fail = false;
  const list = inboxReader(async (since) => {
    if (fail) {
      fail = false;
      throw new Error('offline');
    }
    return s.ask(since);
  }, () => 0);
  await list();
  fail = true;
  const [first, second] = [list(), list()];
  await assert.rejects(first, /offline/);
  assert.deepEqual(ids(await second), ['a']);
  assert.deepEqual(s.asked, [null, from(0)]);
});
