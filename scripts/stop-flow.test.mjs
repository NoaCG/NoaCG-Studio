// guards: src/control/stopFlow.ts
//
// STOP PUBLISHING ALWAYS ASKS AND THEN DOES IT (#5041), walked against a small server that keeps heads and
// a log: what goes off air, how long an output gets, and what is said when something is in the way.

import test from 'node:test';
import assert from 'node:assert/strict';

const { runStop, RAN_MAX_MS, RAN_MIN_MS, OUTS_MS } = await import('../src/control/stopFlow.ts');

/** `on`: the graphics up. `output`: ms after an Out until the output reports it, or null for none open.
 *  Each function in `over` replaces a part of the server and gets it as its first argument. */
function server({ on = [], live = {}, output = 200, seenAgo = 1_000, over = {} } = {}) {
  let now = 1_800_000_000_000;
  const w = {
    heads: Object.fromEntries(on.map((g) => [g, { on: true, cue: 'c' }])), live, seq: 40, log: [], published: true, epoch: 'e1',
    newest: 0, sends: [], stops: [], removed: 0, steps: [],
    get time() { return now; },
    take(g) { w.heads[g] = { on: true, cue: 'c' }; w.log.push({ seq: ++w.seq, graphic: g, msg: { t: 'play' }, at: now }); },
    onNow: () => Object.keys(w.heads).filter((g) => w.heads[g].on),
  };
  const base = {
    read: async () => ({ answer: w.published ? { live_cue: { v: 2, layers: {} }, graphics: structuredClone(w.heads), live: w.live, epoch: w.epoch, seq: w.seq, output_seen_at: seenAgo === null ? null : new Date(now - seenAgo).toISOString() } : null, serverNow: now }),
    send: async (items, press, epoch) => {
      now += 50;
      if (epoch !== w.epoch) return { kind: 'other' };
      // As control_send_seq: a number it knows is answered and not applied, one below the newest refused.
      if (press === w.newest) return { kind: 'landed', seq: w.seq, epoch: w.epoch };
      if (press < w.newest) return { kind: 'never' };
      w.newest = press;
      w.sends.push({ press, graphics: [...new Set(items.map((i) => i.graphic))], items });
      for (const { graphic, msg } of items) {
        w.heads[graphic] = { ...w.heads[graphic], ...(msg.t === 'stop' ? { on: false } : { cue: null }) };
        w.log.push({ seq: ++w.seq, graphic, msg, at: now });
      }
      if (output !== null) w.log.push({ seq: w.seq + 1, graphic: items[0].graphic, msg: { t: 'live', state: { run: { o: 'o', p: w.seq, h: {}, e: w.epoch } } }, at: now + output }), w.seq += 1;
      return { kind: 'landed', seq: w.seq - (output !== null ? 1 : 0), epoch: w.epoch };
    },
    tail: async (after) => ({ rows: w.log.filter((r) => r.seq > after && r.at <= now) }),
    stop: async (force) => {
      w.stops.push(force);
      if (!w.published) return { outcome: 'gone' };
      if (w.onNow().length && !force) return { outcome: 'on', on: w.onNow() };
      w.published = false;
      return { outcome: 'stopped' };
    },
    row: async () => (w.published ? { outputSeenAt: 'h1' } : 'gone'),
    remove: async () => { w.removed += 1; w.published = false; return 'gone'; },
    now: () => now,
    pause: async (ms) => { now += ms; },
  };
  const io = { ...base };
  for (const [name, fn] of Object.entries(over)) io[name] = (...args) => fn(w, base[name], ...args);
  w.press = (agreed = null, extra = {}) => runStop(io, { agreed, onStep: (s) => w.steps.push(s), ...extra });
  w.yes = async () => { const q = await w.press(); assert.equal(q.kind, 'ask'); return w.press(q.agree); };
  return w;
}

test('the first press only asks, also with nothing on air and no output', async () => {
  for (const s of [server(), server({ on: ['Bug'] }), server({ output: null, seenAgo: null })]) {
    assert.equal((await s.press()).kind, 'ask');
    assert.equal(s.published, true);
    assert.deepEqual([s.sends.length, s.stops.length], [0, 0]);
  }
});

test('nothing on air: the yes stops at once, though an output is open', async () => {
  const s = server();
  const from = s.time;
  assert.deepEqual(await s.yes(), { kind: 'stopped' });
  assert.equal(s.time, from);
  assert.deepEqual([s.sends.length, s.steps], [0, ['stopping']]);
});

test('on air: each graphic goes off, the output gets its time, and then the publication goes', async () => {
  const s = server({ on: ['Bug', 'Logo'] });
  const from = s.time;
  let ended = 0;
  const q = await s.press();
  assert.deepEqual(await s.press(q.agree, { before: () => { ended += 1; assert.equal(s.sends.length, 0); } }), { kind: 'stopped' });
  assert.equal(ended, 1);
  assert.deepEqual(s.steps, ['off', 'waiting', 'stopping']);
  assert.deepEqual(s.onNow(), []);
  assert.equal(s.published, false);
  assert.ok(s.time - from >= RAN_MIN_MS && s.time - from < RAN_MIN_MS + 2_000);
  const rows = s.sends.flatMap((x) => x.items);
  assert.ok(rows.every(({ msg }) => (msg.t === 'stop' || (msg.t === 'cue' && !msg.cue)) && msg.oid && msg.ends?.of === 'all'), 'only Outs, ending the folders of other pages');
});

test('no output open: nothing is waited for', async () => {
  for (const seenAgo of [null, 3_600_000]) {
    const s = server({ on: ['Bug'], output: null, seenAgo });
    const from = s.time;
    assert.deepEqual(await s.yes(), { kind: 'stopped' });
    assert.ok(s.time - from < 1_000);
  }
});

test('an output that reads the log only every 30 s is waited for', async () => {
  const s = server({ on: ['Bug'], output: 30_000 });
  assert.deepEqual(await s.yes(), { kind: 'stopped' });
});

test('an open output that never confirms does not hold the stop back, and it is said', async () => {
  const s = server({ on: ['Bug'], output: null, seenAgo: 1_000 });
  const from = s.time;
  const end = await s.yes();
  assert.equal(end.kind, 'stopped');
  assert.match(end.note, /No output confirmed that "Bug" went off air/);
  assert.ok(s.time - from >= RAN_MAX_MS && s.time - from < RAN_MAX_MS + 3_000);
  // Nor does a log that cannot be read.
  assert.equal((await server({ on: ['Bug'], over: { tail: async () => null } }).yes()).kind, 'stopped');
});

test('a graphic only an output knows of is taken off too', async () => {
  const s = server({ live: { Old: { data: {} } } });
  assert.deepEqual(await s.yes(), { kind: 'stopped' });
  assert.deepEqual(s.sends.map((x) => x.graphics), [['Old']]);
});

test('a graphic taken after the question is a new question, and nothing goes off', async () => {
  const s = server({ on: ['Bug'] });
  const q = await s.press();
  s.take('Logo');
  const again = await s.press(q.agree);
  assert.equal(again.kind, 'ask');
  assert.match(again.message, /"Bug" and "Logo" on air/);
  assert.deepEqual([s.sends.length, s.published], [0, true]);
});

test('a graphic taken while the stop runs is seen by the server: a new one is asked about', async () => {
  let once = true;
  const s = server({ on: ['Bug'], over: { stop: async (w, real, force) => { if (once) { once = false; w.take('Logo'); } return real(force); } } });
  const end = await s.yes();
  assert.equal(end.kind, 'ask');
  assert.match(end.message, /^NoaCG has "Logo" on air\./);
  assert.equal(s.published, true);
});

test('one that comes back is taken off once more on the same yes, and then it is asked', async () => {
  const comes = (times) => ({ stop: async (w, real, force) => { if (times > 0 && !force) { times -= 1; w.take('Bug'); } return real(force); } });
  const once = server({ on: ['Bug'], over: comes(1) });
  assert.deepEqual(await once.yes(), { kind: 'stopped' });
  assert.deepEqual(once.sends.map((x) => x.press), [1, 2]);

  const always = server({ on: ['Bug'], over: comes(9) });
  const stuck = await always.yes();
  assert.equal(stuck.kind, 'ask');
  assert.match(stuck.message, /^"Bug" came back on air after the Out/);
  assert.equal(always.published, true);
  assert.deepEqual(await always.press(stuck.agree), { kind: 'stopped' });
  assert.equal(always.sends.length, 2, 'the forced stop takes nothing off');
  assert.deepEqual(always.stops, [false, false, true]);
});

test('Outs that cannot land end in a question, in time, and never leave later', async () => {
  for (const [kind, most] of [['again', OUTS_MS + 1_000], ['never', 100]]) {
    const s = server({ on: ['Bug'], over: { send: async (w) => { w.sends.push({}); return { kind }; } } });
    const from = s.time;
    const stuck = await s.yes();
    assert.equal(stuck.kind, 'ask');
    assert.match(stuck.message, /^Could not take "Bug" off air\. It is still published/);
    assert.equal(stuck.yes, 'Stop without taking it off');
    assert.ok(s.time - from <= most, kind);
    assert.deepEqual([s.stops.length, s.published], [0, true]);
    assert.deepEqual(await s.press(stuck.agree), { kind: 'stopped' });
  }
});

test('an Out whose answer is lost is sent again under the same number, and applied once', async () => {
  const tried = [];
  const s = server({ on: ['Bug'], over: { send: async (w, real, ...a) => { tried.push(a[1]); const said = await real(...a); return tried.length === 1 ? { kind: 'again' } : said; } } });
  assert.deepEqual(await s.yes(), { kind: 'stopped' });
  assert.deepEqual([tried, s.sends.length], [[1, 1], 1]);
});

test('forty-five graphics leave in batches the server takes', async () => {
  const on = Array.from({ length: 45 }, (_, i) => `G${i}`);
  const s = server({ on });
  assert.deepEqual(await s.yes(), { kind: 'stopped' });
  assert.ok(s.sends.every((x) => x.items.length <= 8));
  assert.deepEqual(s.sends.map((x) => x.press), s.sends.map((_, i) => i + 1));
  assert.deepEqual(s.onNow(), []);
});

test('a lost answer: the page looks, and knows whether it stopped', async () => {
  const went = server({ over: { stop: async (w, real, force) => { await real(force); return null; } } });
  assert.deepEqual(await went.yes(), { kind: 'stopped' });

  let busy = 2;
  const later = server({ over: { stop: async (w, real, force) => (busy-- > 0 ? null : real(force)) } });
  assert.deepEqual(await later.yes(), { kind: 'stopped' });

  const never = server({ on: ['Bug'], over: { stop: async () => null } });
  const end = await never.yes();
  assert.equal(end.kind, 'failed');
  assert.match(end.message, /Its graphics are off air, and it is still published\. Try again\.$/);

  const dark = server({ over: { stop: async () => null, row: async () => null } });
  assert.match((await dark.yes()).message, /not known whether publishing stopped/);
});

test('published again meanwhile, not the owner, or no answer at all: nothing is stopped, and it is said', async () => {
  for (const [outcome, words] of [['other', /published again just now/], ['denied', /Only the team owner/]]) {
    const end = await server({ over: { stop: async () => ({ outcome }) } }).yes();
    assert.equal(end.kind, 'failed');
    assert.match(end.message, words);
  }
  const down = server({ over: { read: async () => null } });
  assert.deepEqual(await down.press(), { kind: 'failed', message: 'Could not reach the server. Try again.' });
  assert.equal((await server({ over: { stop: async (w) => { w.published = false; return { outcome: 'gone' }; } } }).yes()).kind, 'stopped');
});

test('published again while the Outs leave: none reaches the new publication', async () => {
  // It has the same address and may have the same graphic up. Between two batches, or before the first.
  const again = (w) => { w.epoch = 'e2'; w.heads = { G0: { on: true, cue: 'c' } }; };
  const on = Array.from({ length: 12 }, (_, i) => `G${i}`);
  const between = server({ on, over: { send: async (w, real, ...a) => { const said = await real(...a); if (w.sends.length === 1) again(w); return said; } } });
  const lost = server({ on, over: { send: async (w, real, ...a) => { if (w.epoch === 'e1') { again(w); return { kind: 'again' }; } return real(...a); } } });
  const before = server({ on, over: { row: async (w) => { again(w); return 'other'; } } });
  for (const [s, sends] of [[between, 1], [lost, 0], [before, 0]]) {
    const end = await s.yes();
    assert.equal(end.kind, 'failed');
    assert.match(end.message, /published again just now, so nothing was stopped/);
    assert.deepEqual([s.sends.length, s.onNow(), s.stops.length, s.published], [sends, ['G0'], 0, true]);
  }
  // Stopped by somebody else before the first Out: that is what was asked for.
  assert.deepEqual(await server({ on, over: { row: async () => 'gone' } }).yes(), { kind: 'stopped' });
  let rows = 0;
  const unanswered = server({ on, over: { send: async () => ({ kind: 'again' }), row: async () => (rows++ ? 'other' : { outputSeenAt: null }) } });
  assert.match((await unanswered.yes()).message, /published again just now/);
  // Or while they were tried, or after an Out that no output confirmed.
  assert.deepEqual(await server({ on, over: { send: async (w) => { w.published = false; return { kind: 'again' }; } } }).yes(), { kind: 'stopped' });
  const back = server({ on: ['Bug'], output: null, over: { stop: async (w) => { w.take('Bug'); w.published = false; return { outcome: 'on', on: ['Bug'] }; } } });
  assert.match((await back.yes()).note, /No output confirmed that "Bug" went off air/);
});

test('a server without 0207: what is on air is read again, and a report in between is tried past', async () => {
  const absent = async () => 'absent';
  let reports = 3;
  const s = server({ on: ['Bug'], over: { stop: absent, remove: async (w, real, seen) => (reports-- > 0 ? 'reported' : real(seen)) } });
  assert.deepEqual(await s.yes(), { kind: 'stopped' });
  assert.equal(s.published, false);

  let once = true;
  const taken = server({ over: { stop: absent, row: async (w, real) => { if (once) { once = false; w.take('Logo'); } return real(); } } });
  const end = await taken.yes();
  assert.equal(end.kind, 'ask');
  assert.match(end.message, /"Logo" on air/);
  assert.equal(taken.removed, 0);

  assert.match((await server({ over: { stop: absent, remove: async () => 'kept' } }).yes()).message, /Only the team owner/);
});
