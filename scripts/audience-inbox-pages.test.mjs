// guards: src/audience/inboxPages.ts
//
// The operator's inbox holds every message, in order, however many there are (issue #4094). The
// server answers at most 1,000 rows a request; before this the newest were never shown.

import assert from 'node:assert/strict';
import test from 'node:test';
import { INBOX_PAGE, readInbox } from '../src/audience/inboxPages.ts';

/** `n` messages, five to each moment, with ids in no useful order. */
const messages = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: String((i * 7919) % 10007).padStart(5, '0'),
    created_at: `2026-12-24T07:00:00.${String(Math.floor(i / 5)).padStart(6, '0')}+00:00`,
    n: i,
  }));

/** The server: the plain read in its own order, and the read by id, both cut at a page. */
const server = (rows, between = () => {}) => {
  let requests = 0;
  return {
    requests: () => requests,
    first: async () => (requests++, rows.slice(0, INBOX_PAGE)),
    after: async (id) => {
      requests++;
      if (id !== null) between(rows);
      return rows.filter((r) => id === null || r.id > id).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, INBOX_PAGE);
    },
  };
};

test('an ordinary inbox is one request, in the order the server gave', async () => {
  const rows = messages(999);
  const s = server(rows);
  assert.deepEqual(await readInbox(s.first, s.after), rows);
  assert.equal(s.requests(), 1);
});

test('past a page every message is there once, oldest first, and the first page keeps its order', async () => {
  const rows = messages(2350);
  const s = server(rows);
  const got = await readInbox(s.first, s.after);
  assert.equal(new Set(got.map((r) => r.id)).size, 2350);
  assert.equal(got.length, 2350);
  assert.deepEqual(got.slice(0, INBOX_PAGE), rows.slice(0, INBOX_PAGE));
  assert.ok(got.every((r, i) => i === 0 || got[i - 1].created_at <= r.created_at));
});

test('a message cleared between two pages takes no other with it', async () => {
  const rows = messages(2350);
  const lowest = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  const s = server(rows, (all) => {
    const at = all.indexOf(lowest);
    if (at >= 0) all.splice(at, 1);
  });
  const got = new Set((await readInbox(s.first, s.after)).map((r) => r.id));
  assert.ok(rows.every((r) => got.has(r.id)));
});
