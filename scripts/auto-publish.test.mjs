// guards: src/control/autoPublish.ts
//
// AUTOMATIC UPDATES (docs/work-specs/live-publishing/designs/G3.md section 3, rules R6 to R9, R18).
// A small simulated world: a server holding the record's revision and the published one, with the
// guard's rule (a publish of an older revision changes nothing), a virtual clock, and pages that save,
// fail, close and open. The checks are the rules' own words, not the module's algorithm.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { createAutoPublisher, syncSaveWatch, teamSaveWatch, OTHERS_GRACE_MS, RED_AFTER_MS, RED_HEADER } = await import('../src/control/autoPublish.ts');
assert.equal(RED_HEADER, 'Saved, not on the outputs');

/** A virtual clock with timers. */
function clock() {
  let now = 0;
  let timers = [];
  return {
    now: () => now,
    setTimer(ms, run) {
      const t = { at: now + ms, run, live: true };
      timers.push(t);
      return () => { t.live = false; };
    },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        timers = timers.filter((t) => t.live);
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        next.live = false;
        next.run();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** The server: the record's revision and the published one, with the guard. */
function server() {
  return {
    rev: 1,
    published: null,
    publishes: [],
    save() { this.rev += 1; return this.rev; },
    land(rev) {
      this.publishes.push(rev);
      if (this.published !== null && rev < this.published) return false;
      this.published = rev;
      return true;
    },
  };
}

/** A page holding a record that is `held` (a revision it has confirmed, or null while catching up). */
function page(world, c, opts = {}) {
  const p = {
    held: world.rev,
    views: [],
    fail: opts.fail ?? (() => null),
    calls: 0,
  };
  p.pub = createAutoPublisher({
    now: c.now,
    setTimer: c.setTimer,
    confirmed: async () => (p.held === world.rev ? { rev: p.held } : { wait: p.held > world.rev ? 'local' : 'server' }),
    stored: async () => ({ rev: world.rev, published: world.published }),
    catchUp: async () => { p.held = world.rev; },
    publish: async (rev) => {
      p.calls += 1;
      const failed = p.fail(rev, p.calls);
      if (failed) return failed;
      return world.land(rev) ? { kind: 'published', rev } : { kind: 'superseded' };
    },
    changed: (v) => p.views.push(v),
  });
  p.save = () => { p.held = world.save(); p.pub.saved(); };
  return p;
}

test('R6: one publish at a time; saves meanwhile are published after it, newest only', async () => {
  const c = clock();
  const world = server();
  let release;
  const p = page(world, c);
  const slow = createAutoPublisher({
    now: c.now, setTimer: c.setTimer,
    confirmed: async () => ({ rev: world.rev }),
    stored: async () => ({ rev: world.rev, published: world.published }),
    catchUp: async () => {},
    publish: (rev) => new Promise((r) => { release = () => r(world.land(rev) ? { kind: 'published', rev } : { kind: 'superseded' }); }),
    changed: () => {},
  });
  p.pub.stop();
  world.save(); slow.saved(); await settle();
  world.save(); slow.saved(); world.save(); slow.saved(); await settle();
  assert.deepEqual(world.publishes, []);
  release(); await settle();
  assert.equal(world.publishes.length, 1);
  release(); await settle();
  assert.deepEqual(world.publishes, [2, 4], 'the second publish is the newest save, not each one');
  assert.equal(world.published, 4);
  slow.stop();
});

test('R7: a transient failure retries 2, 4, 8 s and reads red after the second; the save is kept', async () => {
  const c = clock();
  const world = server();
  const p = page(world, c, { fail: (rev, n) => (n <= 3 ? { kind: 'transient', reason: 'the server did not answer' } : null) });
  p.save(); await settle();
  assert.equal(p.calls, 1);
  assert.equal(p.pub.view().tone, 'amber');
  await c.advance(2_000);
  assert.equal(p.calls, 2);
  assert.equal(p.pub.view().tone, 'red');
  assert.match(p.pub.view().line, /the server did not answer/);
  await c.advance(4_000);
  assert.equal(p.calls, 3);
  await c.advance(8_000);
  assert.equal(p.calls, 4);
  assert.equal(world.published, world.rev);
  assert.equal(p.pub.view().tone, 'idle');
  p.pub.stop();
});

test('R7: a refusal is not retried until a newer save, and reads red at once with its line', async () => {
  const c = clock();
  const world = server();
  let refuse = true;
  const p = page(world, c, { fail: () => (refuse ? { kind: 'refused', refusal: 'gate', reason: 'Scorebug cannot go on air: it has a script error. Fix it and the next save publishes.' } : null) });
  p.save(); await settle();
  assert.equal(p.pub.view().tone, 'red');
  assert.match(p.pub.view().line, /Scorebug cannot go on air/);
  await c.advance(120_000);
  assert.equal(p.calls, 1, 'no retry of a refusal');
  refuse = false;
  p.save(); await settle();
  assert.equal(world.published, world.rev);
  assert.equal(p.pub.view().tone, 'idle');
  p.pub.stop();
});

test('R8: a save whose page closed is published at once by the next page that opens', async () => {
  const c = clock();
  const world = server();
  const a = page(world, c, { fail: () => ({ kind: 'transient', reason: 'offline' }) });
  a.save(); await settle();
  a.pub.stop(); // the page closes
  assert.equal(world.published, null);
  const b = page(world, c);
  b.held = world.rev - 1; // it opens holding an older record
  b.pub.check(true); await settle();
  assert.equal(world.published, world.rev);
  b.pub.stop();
});

test('R8: an open page publishes another page\'s save after the grace, not before', async () => {
  const c = clock();
  const world = server();
  const watcher = page(world, c);
  world.save(); // another page saved and then went silent
  watcher.pub.check(false); await settle();
  assert.equal(world.published, null);
  assert.equal(watcher.pub.view().tone, 'amber');
  await c.advance(OTHERS_GRACE_MS - 1);
  assert.equal(world.published, null);
  await c.advance(1);
  assert.equal(world.published, world.rev);
  watcher.pub.stop();
});

test('R18: a saved revision whose publish has not landed in 20 s reads red', async () => {
  const c = clock();
  const world = server();
  const p = createAutoPublisher({
    now: c.now, setTimer: c.setTimer,
    confirmed: async () => ({ rev: world.rev }),
    stored: async () => ({ rev: world.rev, published: world.published }),
    catchUp: async () => {},
    publish: () => new Promise(() => {}), // never answered
    changed: () => {},
  });
  world.save(); p.saved(); await settle();
  assert.equal(p.view().tone, 'amber');
  await c.advance(RED_AFTER_MS - 1);
  assert.equal(p.view().tone, 'amber');
  await c.advance(1);
  assert.equal(p.view().tone, 'red');
  p.stop();
});

test('a sync of another record does not light the publisher', async () => {
  const c = clock();
  const world = server();
  const p = page(world, c);
  p.pub.check(true); await settle();
  assert.equal(world.published, world.rev);
  const seen = p.views.length;
  p.pub.saved(); await settle();
  assert.ok(p.views.slice(seen).every((v) => v.tone === 'idle'), 'no amber for a revision already published');
  p.pub.stop();
});

test('R3 and R8: random saves, failures, closes and opens end with the newest save published, never going down', async () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let round = 0; round < 200; round++) {
    const c = clock();
    const world = server();
    const pages = [];
    const open = () => {
      const p = page(world, c, { fail: () => (rnd() < 0.3 ? { kind: 'transient', reason: 'x' } : null) });
      p.held = world.rev;
      pages.push(p);
      p.pub.check(true);
    };
    open(); open();
    let last = null;
    for (let step = 0; step < 30; step++) {
      const live = pages.filter((p) => !p.closed);
      const r = rnd();
      if (r < 0.5 && live.length) { const p = live[Math.floor(rnd() * live.length)]; p.save(); }
      else if (r < 0.6 && live.length > 1) { const p = live[0]; p.closed = true; p.pub.stop(); }
      else if (r < 0.7) open();
      await c.advance(Math.floor(rnd() * 5_000));
      if (last !== null && world.published !== null) assert.ok(world.published >= last, 'the published revision never goes down');
      last = world.published;
    }
    const survivor = pages.find((p) => !p.closed);
    survivor.fail = () => null;
    await c.advance(120_000);
    assert.equal(world.published, world.rev, `round ${round}: the newest save is published`);
    for (const p of pages) p.pub.stop();
  }
});

test('R16: an expected output whose entry has no `au` is named, one that has it is not, once read off the wire', async () => {
  const { oldOutputNames } = await import('../src/control/autoPublish.ts');
  const { readLiveEntry } = await import('../src/control/livePath.ts');
  const peers = [
    readLiveEntry({ kind: 'output', id: 'new', engine: 'chrome', at: 2, au: 1 }),
    readLiveEntry({ kind: 'output', id: 'old', engine: 'chrome', at: 2 }),
  ];
  assert.equal(peers[0].au, 1, 'the reader keeps the mark');
  const expected = [{ id: 'new', name: 'Desk A', seen: 0 }, { id: 'old', name: 'Old', seen: 0 }, { id: 'gone', name: 'Gone', seen: 0 }];
  assert.deepEqual(oldOutputNames(peers, expected), ['Old']);
});

test('R7: "not allowed" is not retried on later saves either; another account starts a fresh publisher', async () => {
  const c = clock();
  const world = server();
  const p = page(world, c, { fail: () => ({ kind: 'refused', refusal: 'denied', reason: 'This account cannot publish this production. Open it on a device that can.' }) });
  p.save(); await settle();
  assert.equal(p.calls, 1);
  assert.equal(p.pub.view().tone, 'red');
  p.save(); await settle();
  p.save(); await settle();
  await c.advance(120_000);
  assert.equal(p.calls, 1, 'no publish is tried again for this account');
  p.pub.stop();
});

test('R7 classes: a lasting 401 is transient; a policy refusal is "not allowed"', async () => {
  const { classifyFailure: classify } = await import('../src/control/autoPublish.ts');
  assert.equal(classify({ status: 401, message: 'JWT expired' }).kind, 'transient');
  assert.equal(classify({ status: 500, message: 'boom' }).kind, 'transient');
  for (const e of [{ status: 403, message: 'x' }, { code: '42501', message: 'x' }, { message: 'new row violates row-level security policy' }]) {
    const out = classify(e);
    assert.equal(out.kind, 'refused');
    assert.equal(out.refusal, 'denied');
  }
  assert.equal(classify({ message: 'This publication names a save that does not exist' }).refusal, 'guard');
});

test('R7: a sync with no newer save neither lifts a refusal nor restarts the failure count', async () => {
  const c = clock();
  const world = server();
  // A refusal: the same revision is not tried again when a sync of another record arrives.
  const refused = page(world, c, { fail: () => ({ kind: 'refused', refusal: 'gate', reason: 'Scorebug cannot go on air: it has a script error. Fix it and the next save publishes.' }) });
  refused.save(); await settle();
  assert.equal(refused.calls, 1);
  assert.equal(refused.pub.view().tone, 'red');
  refused.pub.saved(); await settle(); // a sync that brings no newer revision
  assert.equal(refused.calls, 1, 'the refused revision is not tried again');
  assert.equal(refused.pub.view().tone, 'red', 'the light stays red');
  refused.pub.stop();

  // Two transient failures read red; a sync with no newer save keeps them counted.
  const world2 = server();
  const failing = page(world2, c, { fail: () => ({ kind: 'transient', reason: 'the server did not answer' }) });
  failing.save(); await settle();
  await c.advance(2_000);
  assert.equal(failing.calls, 2);
  assert.equal(failing.pub.view().tone, 'red');
  failing.pub.saved(); await settle();
  assert.equal(failing.pub.view().tone, 'red', 'two failures are not forgotten by a sync with no newer save');
  failing.pub.stop();
});

// WHICH CONFIRMATIONS ARE THIS PAGE'S SAVE (G3 section 3 "Its own saves"; cicd-followup fix-2535
// rules F1 to F5). The sequences are what the page sees: the sync controller replays its current
// state to a new subscriber (syncController.ts onSyncState), and a local edit makes the phase
// 'pending' at once, then 'syncing', then 'synced'. Each case asks only whether a save of this
// production is announced, and how often.
const personal = (confirmed, steps) => {
  const watch = syncSaveWatch(confirmed);
  return steps.map(([phase, updatedAt, catchingUp = false]) => watch.next(phase, () => updatedAt, catchingUp)).filter(Boolean).length;
};
const team = (pending, steps) => {
  const watch = teamSaveWatch(pending);
  return steps.map(([p, catchingUp = false]) => watch.next(p, catchingUp)).filter(Boolean).length;
};

test('F1: a save of this production on its way when the publisher starts is announced once confirmed', () => {
  // The edit (t2) was made before the start; the server last confirmed t1.
  assert.equal(personal('t1', [['pending', 't2'], ['syncing', 't2'], ['synced', 't2']]), 1, 'started while its push waited');
  assert.equal(personal('t1', [['syncing', 't2'], ['synced', 't2']]), 1, 'started while its pass ran');
  // A pass that fails, then one that confirms it.
  assert.equal(personal('t1', [['syncing', 't2'], ['error', 't2'], ['syncing', 't2'], ['synced', 't2']]), 1, 'after a failed pass');
  assert.equal(personal('t1', [['error', 't2'], ['syncing', 't2'], ['synced', 't2']]), 1, 'started on a failed pass');
  assert.equal(personal('t1', [['offline', 't2'], ['pending', 't2'], ['syncing', 't2'], ['synced', 't2']]), 1, 'started offline');
  // Team: started while its save was pending, announced when that clears.
  assert.equal(team(true, [[true], [false]]), 1);
});

test('F2: a start with this production confirmed announces only its later saves, not other records', () => {
  // The record equals what the server confirmed; another record (or another tab's adopted change)
  // is unconfirmed at the start, and its pass confirms nothing of this production.
  assert.equal(personal('t1', [['pending', 't1'], ['syncing', 't1'], ['synced', 't1']]), 0, 'another record unconfirmed at the start');
  assert.equal(personal('t1', [['synced', 't1'], ['pending', 't1'], ['syncing', 't1'], ['synced', 't1']]), 0, 'another record saved later');
  assert.equal(personal('t1', [['synced', 't1'], ['pending', 't2'], ['syncing', 't2'], ['synced', 't2']]), 1, 'its own later save');
  assert.equal(team(false, [[false], [true], [false]]), 1, 'a team save after the start');
  assert.equal(team(false, [[false], [false]]), 0, 'no team save');
});

test('F4: one announcement per pass that confirms a change of this production', () => {
  assert.equal(personal('t1', [['syncing', 't2'], ['synced', 't2'], ['syncing', 't2'], ['synced', 't2']]), 1, 'the next pass of other records');
  assert.equal(personal('t1', [['syncing', 't2'], ['synced', 't2'], ['pending', 't3'], ['syncing', 't3'], ['synced', 't3']]), 2, 'two saves, two passes');
  assert.equal(personal('t1', [['synced', 't1'], ['synced', 't1']]), 0, 'a replayed synced state is not a pass');
});

test('F5: the publisher\'s own catch-up pass announces nothing, and the next pass of other records neither', () => {
  assert.equal(personal('t1', [['syncing', 't2', true], ['synced', 't2', true]]), 0);
  // The catch-up brought t3 from another device; a later pass pushes only another record.
  assert.equal(personal('t1', [['syncing', 't1', true], ['synced', 't3', true], ['pending', 't3'], ['syncing', 't3'], ['synced', 't3']]), 0);
  assert.equal(team(true, [[false, true]]), 0);
});

test('F2: another tab\'s change of this production, confirmed by that tab, is not this page\'s save', () => {
  // Adopted from another tab: the phase goes pending, then synced when that tab's pass confirms
  // it, with no pass here. That tab publishes it; this page steps in only after the grace.
  assert.equal(personal('t1', [['synced', 't1'], ['pending', 't5'], ['synced', 't5']]), 0);
  // And this page's own save after it is still announced.
  assert.equal(personal('t1', [['synced', 't1'], ['pending', 't5'], ['synced', 't5'], ['pending', 't6'], ['syncing', 't6'], ['synced', 't6']]), 1);
});

// ONLY IN PARTS (#2670, fix plan step 4): the publisher runs only with `partial_writes` on too, so
// an automatic publish never rewrites the whole output. Migration 0135 gives the server the same rule.
test('step 4: with partial_writes off the publisher is not active, whatever auto_publish_state says', async () => {
  const { automaticUpdatesOn } = await import('../src/control/autoPublish.ts');
  const on = { installed: true, on: true };
  let asked = 0;
  const parts = (answer) => async () => { asked += 1; return answer; };
  assert.equal(await automaticUpdatesOn(on, parts(true)), true, 'both switches on');
  assert.equal(await automaticUpdatesOn(on, parts(false)), false, 'auto_publish on, partial_writes off: not active');
  assert.equal(await automaticUpdatesOn(on, parts(null)), null, 'partial_writes unreadable: unknown, not off');
  asked = 0;
  assert.equal(await automaticUpdatesOn({ installed: true, on: false }, parts(true)), false, 'auto_publish off');
  assert.equal(await automaticUpdatesOn({ installed: false, on: true }, parts(true)), false, 'no guard installed');
  assert.equal(await automaticUpdatesOn(null, parts(true)), false, 'no answer');
  assert.equal(asked, 0, 'partial_writes is not asked while the rest is off');
});

test('a press keeps the whole wait for its save unless the switch is known to be off (#5470)', async () => {
  const { pressesWait } = await import('../src/control/autoPublish.ts');
  assert.equal(pressesWait(true, false, false), true, 'published, the switch not read yet');
  assert.equal(pressesWait(true, true, true), true, 'published, and on');
  assert.equal(pressesWait(true, true, false), false, 'published, and off');
  assert.equal(pressesWait(false, false, false), false, 'never published: nothing follows a save');
});
