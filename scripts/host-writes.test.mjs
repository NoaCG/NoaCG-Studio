// guards: src/audience/hostWrites.ts
//
// The Host tab's two write rules (Codex review on #3668): the graphics list the server ends on is
// the newest one the tab sent, whatever order the network answers in, and a finished note send
// never takes away words typed after Send was pressed.

import assert from 'node:assert/strict';
import test from 'node:test';
import { draftAfterSend, latestWrites } from '../src/audience/hostWrites.ts';

/** A server whose answers the test releases by hand, in any order. */
function slowServer() {
  let stored = null;
  const open = [];
  return {
    write: (value) => new Promise((resolve) => open.push(() => { stored = value; resolve(); })),
    open,
    stored: () => stored,
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('the newest list wins even when the network answers out of order', async () => {
  const server = slowServer();
  const send = latestWrites(server.write, () => {});
  send('A');
  send('B');
  send('C');
  await tick();
  // One in flight: A. B never goes (C replaced it while A was out).
  assert.equal(server.open.length, 1);
  server.open[0]();
  await tick();
  assert.equal(server.open.length, 2);
  server.open[1]();
  await tick();
  assert.equal(server.stored(), 'C');
  assert.equal(server.open.length, 2);
});

test('a failed write is reported and the next value still goes', async () => {
  const seen = [];
  let fail = true;
  const send = latestWrites(async (v) => {
    if (fail) { fail = false; throw new Error('offline'); }
    seen.push(v);
  }, (e) => seen.push(e ? e.message : 'ok'));
  send('A');
  await tick();
  send('B');
  await tick();
  await tick();
  assert.deepEqual(seen, ['offline', 'B', 'ok']);
});

test('the note box keeps what was typed after Send, and Clear never empties it', () => {
  assert.equal(draftAfterSend('Wrap up', 'Wrap up'), '');
  assert.equal(draftAfterSend('  Wrap up  ', 'Wrap up'), '');
  assert.equal(draftAfterSend('Wrap up in two', 'Wrap up'), 'Wrap up in two');
  assert.equal(draftAfterSend('Next: the coach', ''), 'Next: the coach');
});
