// guards: src/control/webLockLead.ts
//
// THE RELOAD LOCK AMONG A BROWSER'S TABS (#2250): a grant that runs after the watch let go of its
// lead lets the lock go at once, so another tab can lead. Against a lock manager that grants late
// on purpose (the window the issue names, which a real browser rarely opens), and against Node's
// own Web Locks for the plain order: ask, let go at once, ask again. And the vote follow's lock
// (#3467): a tab out of view hands it to a tab that waits, and asks again behind it.

import test from 'node:test';
import assert from 'node:assert/strict';

const { handOffLead, webLockLead } = await import('../src/control/webLockLead.ts');

/** A lock manager whose grants the test runs by hand, aborted or not. */
function lateLocks() {
  const asks = [];
  return {
    asks,
    request: (key, options, callback) => {
      const ask = { key, options, settled: null };
      asks.push(ask);
      ask.grant = () => {
        ask.settled = Promise.resolve(callback({ name: key, mode: 'exclusive' }));
        return ask.settled;
      };
      return new Promise(() => {});
    },
  };
}

test('a grant that runs after release lets the lock go at once', async () => {
  const locks = lateLocks();
  const lead = webLockLead(locks, 'noacg-caspar-reload show-1');
  lead.release();
  // The browser had granted it already: the callback runs now.
  let freed = false;
  void locks.asks[0].grant().then(() => (freed = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(freed, true, 'the lock is handed back, not held until the tab closes');
  assert.equal(lead.held(), false);
});

test('a grant before release holds the lock until release', async () => {
  const locks = lateLocks();
  const lead = webLockLead(locks, 'k');
  let freed = false;
  void locks.asks[0].grant().then(() => (freed = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lead.held(), true);
  assert.equal(freed, false);
  lead.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lead.held(), false);
  assert.equal(freed, true);
});

test('with real Web Locks: asked, let go at once, asked again: the second is granted', async () => {
  assert.ok(globalThis.navigator?.locks, 'Node has Web Locks');
  const first = webLockLead(navigator.locks, 'reload-again');
  first.release();
  const second = webLockLead(navigator.locks, 'reload-again');
  for (let i = 0; i < 20 && !second.held(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(second.held(), true);
  second.release();
});

test('with real Web Locks: the holder knows when another tab waits for the same lock, and only that one (#2251)', async () => {
  const a = webLockLead(navigator.locks, 'reload-wait');
  for (let i = 0; i < 20 && !a.held(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await a.waiting(), false, 'alone');
  const other = webLockLead(navigator.locks, 'another production');
  assert.equal(await a.waiting(), false, 'the lock of another production is not this one');
  const b = webLockLead(navigator.locks, 'reload-wait');
  assert.equal(await a.waiting(), true, 'B waits');
  a.release();
  for (let i = 0; i < 20 && !b.held(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(b.held(), true, 'and leads once A lets go');
  b.release();
  other.release();
});

test('without Web Locks every tab holds it, as before #2245', async () => {
  const lead = webLockLead(undefined, 'k');
  assert.equal(lead.held(), true);
  assert.equal(await lead.waiting(), false);
  lead.release();
});

const until = async (ok) => {
  for (let i = 0; i < 40 && !ok(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
};

test('with real Web Locks: a holder out of view hands the lock to a waiting tab and waits behind it; in view, or alone, it keeps it (#3467)', async () => {
  const view = { a: false, b: false };
  const ask = () => webLockLead(navigator.locks, 'follow-show-1');
  const a = handOffLead(ask, () => view.a);
  await until(() => a.held());
  assert.equal(a.held(), true);
  // Out of view and alone: nobody to hand it to.
  view.a = true;
  a.offer();
  await until(() => false);
  assert.equal(a.held(), true, 'alone, it keeps it');
  // A second tab opens, in view, and waits. A tab in view keeps the lock.
  const b = handOffLead(ask, () => view.b);
  view.a = false;
  a.offer();
  await until(() => false);
  assert.equal(a.held(), true, 'in view, it keeps it');
  assert.equal(b.held(), false);
  // A goes out of view: B, in view, takes it, and A waits behind it.
  view.a = true;
  a.offer();
  await until(() => b.held());
  assert.equal(b.held(), true, 'the tab in view holds it');
  assert.equal(a.held(), false);
  // B closes: A takes it back.
  b.release();
  await until(() => a.held());
  assert.equal(a.held(), true, 'and the other tab takes it back when that one closes');
  a.release();
});

// KNOCKS (#3532): a tab long in the background runs its timers once a minute, so it would offer the
// lock only at its next slowed reading. A waiting tab in view knocks on a BroadcastChannel (Node's
// own here, as the browser's), and the holder out of view offers at once. Nobody calls `offer`
// below: the holder reads nothing.
test('with real Web Locks and channels: a holder out of view hands the lock to a tab that opens in view at once (#3532)', async () => {
  const view = { a: false, b: false };
  const ask = () => webLockLead(navigator.locks, 'knock-1');
  const a = handOffLead(ask, () => view.a);
  await until(() => a.held());
  view.a = true;
  const b = handOffLead(ask, () => view.b);
  await until(() => b.held());
  assert.equal(b.held(), true, 'the new tab holds it without a reading of the old one');
  assert.equal(a.held(), false);
  b.release();
  await until(() => a.held());
  assert.equal(a.held(), true, 'the old tab waited behind it');
  a.release();
});

test('with real Web Locks and channels: a holder in view never gives the lock away, however often a waiting tab knocks (#3532)', async () => {
  const a = handOffLead(() => webLockLead(navigator.locks, 'knock-2'), () => false);
  await until(() => a.held());
  const b = handOffLead(() => webLockLead(navigator.locks, 'knock-2'), () => false);
  for (let i = 0; i < 5; i += 1) {
    b.offer();
    await until(() => false);
  }
  assert.equal(a.held(), true);
  assert.equal(b.held(), false);
  a.release();
  await until(() => b.held());
  b.release();
});

test('with real Web Locks and channels: a background tab queued ahead of the knocking one passes the lock on at its grant (#3532)', async () => {
  const view = { a: true, b: true, c: false };
  const ask = () => webLockLead(navigator.locks, 'knock-3');
  const a = handOffLead(ask, () => view.a);
  await until(() => a.held());
  // B opened in the background: it waits ahead and says nothing.
  const b = handOffLead(ask, () => view.b);
  await until(() => false);
  assert.equal(a.held(), true, 'a tab out of view does not knock');
  // C opens in view, last in the queue.
  const c = handOffLead(ask, () => view.c);
  await until(() => c.held());
  assert.equal(c.held(), true, 'the tab in view holds it, past the background tab queued ahead');
  assert.equal(a.held() || b.held(), false);
  for (const t of [a, b, c]) t.release();
});

test('a tab out of view never knocks; one in view knocks only once its ask is in the lock manager (#3532)', async () => {
  const posts = [];
  const line = () => ({ post: (m) => posts.push(m), listen: () => {}, close: () => {} });
  const locks = lateLocks();
  locks.query = async () => ({ held: [], pending: [] });
  const hidden = handOffLead(() => webLockLead(locks, 'k', undefined, line), () => true);
  hidden.offer();
  await until(() => false);
  assert.deepEqual(posts, [], 'out of view: silent');
  const shown = handOffLead(() => webLockLead(locks, 'k', undefined, line), () => false);
  assert.deepEqual(posts, [], 'not before the lock manager has answered');
  await until(() => posts.length > 0);
  assert.deepEqual(posts, ['waiting']);
  hidden.release();
  shown.release();
});

test('with real Web Locks and channels: a knock never takes the lock from a holder whose send is out; its reading hands it over after (#3532)', async () => {
  const state = { busy: true };
  const ask = () => webLockLead(navigator.locks, 'knock-4');
  const a = handOffLead(ask, () => true, undefined, () => state.busy);
  await until(() => a.held());
  const b = handOffLead(ask, () => false);
  await until(() => false);
  assert.equal(a.held(), true, 'mid-send, it keeps it');
  state.busy = false;
  a.offer();
  await until(() => b.held());
  assert.equal(b.held(), true, 'the reading after the send hands it over');
  a.release();
  b.release();
});
