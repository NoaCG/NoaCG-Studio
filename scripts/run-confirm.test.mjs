// guards: src/control/runConfirm.ts, src/control/runReport.ts
//
// WHAT EVERY OUTPUT HAS CONFIRMED (live-publishing G2 sections 1 and 6, R1, R12, R13): an output's
// run report says, per graphic, the last command it ran; the page owes every command it knows of
// and reads green only when every expected output has confirmed all of them. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';

const { confirmLines, newerRun, pruneOwed } = await import('../src/control/runConfirm.ts');
const { listed, ranFor, readRun, withoutRun } = await import('../src/control/runReport.ts');

const run = (p, h = {}, o = 'out-a', e = 'ep1') => ({ o, p, h, e });
const out = (r, extra = {}) => ({ id: r ? r.o : 'out-a', name: 'Desk A', run: r, present: true, speaks: !!r, ...extra });
const owed = (at, graphic, learnedAt = 0) => ({ at, graphic, learnedAt });
const lines = (o, outputs, now = 0, presenceJoined = true) => confirmLines({ now, owed: o, outputs, presenceJoined });

test('ran(o, g) is the cursor, or just before a listed graphic\'s held work (R1)', () => {
  const r = run(50, { Scorebug: [40, 'loading'] });
  assert.equal(ranFor(r, 'Scorebug'), 39);
  assert.equal(ranFor(r, 'Clock'), 50);
});

test('a truncated list lowers the cursor below every unlisted graphic (R1)', () => {
  const h = {};
  for (let i = 0; i < 14; i += 1) h[`g${i}`] = [100 + i, 'loading'];
  const short = listed(run(200, h), 12);
  assert.equal(Object.keys(short.h).length, 12);
  assert.equal(short.p, 111, 'g12 starts at 112: nothing at or above it is claimed');
  for (let i = 0; i < 14; i += 1) assert.ok(ranFor(short, `g${i}`) <= 100 + i - 1);
});

test('the wire: what is read, what is dropped, and the run stripped from machine state', () => {
  assert.equal(readRun(null), null);
  assert.equal(readRun({ o: 'x' }), null);
  const r = readRun({ o: 'x', p: 3, e: 'abcdefghij', h: { A: [2, 'late'], B: [1, 'nonsense'], C: [1, 'failed', 'unpublished'] } });
  assert.deepEqual(r, { o: 'x', p: 3, e: 'abcdefgh', h: { A: [2, 'late'], C: [1, 'failed', 'unpublished'] } });
  assert.deepEqual(withoutRun({ groups: { a: 'b' }, run: { o: 'x' } }), { groups: { a: 'b' } });
  assert.equal(withoutRun({ run: { o: 'x' } }), null);
  assert.equal(withoutRun(null), null);
});

test('confirmed per graphic: a held graphic never blocks another graphic\'s commands (R12)', () => {
  const r = run(60, { Scorebug: [40, 'failed', 'unpublished'] });
  const got = lines([owed(55, 'Clock')], [out(r)]);
  assert.equal(got.length, 1, 'only the failure is said');
  assert.equal(got[0].tone, 'bad');
  assert.equal(got[0].short, 'Scorebug did not play');
  assert.equal(ranFor(r, 'Clock'), 60);
  assert.ok(ranFor(r, 'Scorebug') < 45);
});

test('a received position its h entry covers is judged by the entry, never by its age (R12)', () => {
  const r = run(60, { Scorebug: [50, 'late'] });
  const got = lines([owed(50, 'Scorebug', 0)], [out(r)], 20_000);
  assert.equal(got.length, 1);
  assert.equal(got[0].tone, 'warn');
  assert.match(got[0].label, /it will appear without its entrance/);
  const loading = lines([owed(50, 'Scorebug', 0)], [out(run(60, { Scorebug: [50, 'loading'] }))], 20_000);
  assert.equal(loading[0].short, 'Updating outputs');
});

test('a position not received ages oldest first: grey, amber at 5 s, red at 15 s (R13)', () => {
  const r = run(10);
  const o = [owed(11, 'Bug', 1_000), owed(12, 'Bug', 9_000)];
  assert.equal(lines(o, [out(r)], 2_000)[0].short, 'Confirming…');
  assert.equal(lines(o, [out(r)], 6_000)[0].tone, 'warn');
  // A stream of newer commands never resets the oldest one's age.
  const got = lines(o.concat(owed(13, 'Bug', 15_900)), [out(r)], 16_000);
  assert.equal(got[0].tone, 'bad');
  assert.equal(got[0].short, 'Desk A did not confirm');
});

test('the seed waits longer, and never turns red while Presence is down (R13)', () => {
  const seed = [owed(30, null, 0)];
  assert.equal(lines(seed, [out(run(20))], 10_000)[0].tone, 'idle');
  assert.equal(lines(seed, [out(run(20))], 16_000)[0].tone, 'warn');
  assert.equal(lines(seed, [out(run(20))], 31_000)[0].tone, 'bad');
  const down = lines(seed, [out(run(20))], 60_000, false);
  assert.equal(down[0].tone, 'warn');
  assert.equal(down[0].short, 'Desk A cannot confirm');
  // Reached: nothing to say.
  assert.deepEqual(lines(seed, [out(run(30))], 60_000), []);
});

test('an output that cannot confirm: an older build, or the old log (R13)', () => {
  assert.equal(lines([owed(1, 'A')], [out(null, { speaks: false })])[0].short, 'Reload Desk A when nothing is on air');
  assert.equal(lines([], [out(null, { speaks: false })])[0].tone, 'warn', 'even with nothing owed: unknown is never green');
  assert.equal(lines([owed(1, 'A')], [out(run(5), { oldLog: true })])[0].short, 'Desk A cannot confirm');
});

test('an output with no report yet is unconfirmed, worst tone first across outputs', () => {
  const a = out(run(5, {}, 'a'));
  const b = { ...out(run(9, { X: [3, 'failed', 'load'] }, 'b')), name: 'Desk B' };
  const got = lines([owed(4, 'Y', 0), owed(9, 'X', 0)], [a, b], 7_000);
  assert.deepEqual(got.map((l) => l.tone), ['bad', 'warn']);
});

test('an All out batch: each position its graphic, each confirmed on its own', () => {
  const r = run(103, { C: [103, 'loading'] });
  const batch = [owed(101, 'A'), owed(102, 'B'), owed(103, 'C')];
  assert.deepEqual(pruneOwed(batch, [out(r)]).map((o) => o.graphic), ['C']);
});

test('the newest report wins within an epoch; a stale entry never pulls it back', () => {
  const fresh = run(50, {});
  const stale = run(40, { A: [35, 'loading'] });
  assert.equal(newerRun(fresh, stale), fresh);
  assert.equal(newerRun(stale, fresh), fresh);
  const sameP = run(50, { A: [45, 'loading'] });
  assert.equal(newerRun(fresh, sameP), sameP, 'at an equal position the one heard later wins');
  assert.equal(newerRun(run(90, {}, 'out-a', 'old'), run(3)).p, 3, 'a new epoch starts over');
});

test('a page opened mid-hold: the seed is reached, and the held work still keeps green away', () => {
  const r = run(10, { Strap: [9, 'loading'] });
  const got = lines([owed(10, null, 0)], [out(r)], 1_000);
  assert.equal(got.length, 1);
  assert.equal(got[0].short, 'Updating outputs');
  // W1's capped measurement reads grey, never amber: nothing is wrong, it has not run yet.
  assert.equal(lines([], [out(run(10, { Strap: [10, 'placing'] }))])[0].tone, 'idle');
  assert.equal(lines([], [out(run(10, { Strap: [10, 'placing'] }))])[0].short, 'Confirming…');
});

test('a page that resolves before any output is expected keeps its seed until an output can confirm it', () => {
  const seed = [{ at: 10, graphic: null, since: 0 }];
  const kept = pruneOwed(seed, []);
  assert.deepEqual(kept, seed);
  // An output joins later behind the head with nothing unsettled: the kept seed keeps it from Ready.
  const late = out({ o: 'out-a', p: 7, h: {}, e: 'e1' });
  assert.ok(lines(kept, [late], 1_000).length > 0, 'the joining output is not confirmed');
  assert.equal(pruneOwed(kept, [late]).length, 1, 'the seed stays until that output reaches it');
});

test('a normal Take\'s grey wait is quiet (the header keeps its word); amber and red are not (#3417)', () => {
  const sent = lines([owed(11, 'Bug', 1_000)], [out(run(10))], 2_000)[0];
  assert.equal(sent.tone, 'idle');
  assert.equal(sent.quiet, true);
  assert.match(sent.label, /Bug: sent, waiting for Desk A/, 'the panel still lists the wait');
  const placing = lines([owed(10, 'Strap', 0)], [out(run(10, { Strap: [10, 'placing'] }))], 500)[0];
  assert.equal(placing.quiet, true);
  for (const [now, tone] of [[6_000, 'warn'], [16_500, 'bad']]) {
    const late = lines([owed(11, 'Bug', 1_000)], [out(run(10))], now)[0];
    assert.equal(late.tone, tone);
    assert.equal(late.quiet, undefined);
  }
  // Waits that are not a Take keep the header's "Confirming…": a page still joining Presence.
  const joining = confirmLines({ now: 1_000, owed: [], outputs: [out(run(10))], presenceJoined: false, link: { status: 'joining', since: 0 } })[0];
  assert.equal(joining.tone, 'idle');
  assert.equal(joining.quiet, undefined);
});

test('only a wait behind an owed Take is quiet: never the seed, never a redraw nobody pressed for (#3417, E1)', () => {
  // The seed (a page opening, a republish) keeps the header grey through its longer grey window.
  const seed = lines([owed(30, null, 0)], [out(run(20))], 10_000)[0];
  assert.equal(seed.tone, 'idle');
  assert.equal(seed.quiet, undefined);
  // A held placing entry this page did not press for.
  assert.equal(lines([], [out(run(10, { Strap: [10, 'placing'] }))])[0].quiet, undefined);
  // An output with a boot mark (#2608): its placing wait and its unreceived position.
  const marked = (r, wait) => out(r, { mark: { since: 0, ...(wait !== undefined ? { wait } : {}) } });
  const placing = { ...run(12, { Bug: [12, 'placing'] }), b: 'B', n: 1, w: 't', k: 'placing' };
  const pressed = lines([owed(12, 'Bug', 1_000)], [marked(placing, 1_000)], 2_000)[0];
  assert.equal(pressed.tone, 'idle');
  assert.equal(pressed.quiet, true);
  const redraw = lines([owed(5, null, 0)], [marked(placing, 1_000)], 2_000)[0];
  assert.equal(redraw.tone, 'idle');
  assert.equal(redraw.quiet, undefined, 'a restart\'s redraw keeps the header grey');
  assert.equal(lines([owed(12, 'Bug', 1_000)], [marked(placing, 1_000)], 6_500)[0].tone, 'warn');
  const settled = { ...run(10), b: 'B', n: 1, w: 0 };
  const sent = lines([owed(11, 'Bug', 1_000)], [marked(settled)], 2_000)[0];
  assert.match(sent.label, /Bug: sent, waiting for Desk A/);
  assert.equal(sent.quiet, true);
  assert.equal(lines([owed(11, null, 1_000)], [marked(settled)], 2_000)[0].quiet, undefined);
  assert.equal(lines([owed(11, 'Bug', 1_000)], [marked(settled)], 6_500)[0].tone, 'warn');
  assert.equal(lines([owed(11, 'Bug', 1_000)], [marked(settled)], 16_500)[0].tone, 'bad');
});

test('a quiet wait needs a fresh press behind it: no restart, no unreached seed, no newer held work, never past 5 s (#3417, E1)', () => {
  const marked = (r, mark) => out(r, { mark: { since: 0, ...mark } });
  const placing = (p, h) => ({ ...run(p, h), b: 'B', n: 1, w: 't', k: 'placing' });
  // The seed still unreached: the Take beside it never makes the wait quiet.
  assert.equal(lines([owed(20, null, 0), owed(21, 'Bug', 1_000)], [marked(placing(12, { Bug: [12, 'placing'] }), { wait: 1_000 })], 2_000)[0].quiet, undefined);
  // A restart's redraw of a graphic pressed before the boot this page saw.
  assert.equal(lines([owed(11, 'Bug', 1_000)], [marked(placing(12, { Bug: [11, 'placing'] }), { since: 1_500, wait: 1_500 })], 2_000)[0].quiet, undefined);
  // A held entry newer than the press this page knows of is not that press.
  assert.equal(lines([owed(5, 'Strap', 1_000)], [out(run(15, { Strap: [15, 'placing'] }))], 2_000)[0].quiet, undefined);
  // A held placing entry has no age of its own: past 5 s from the press it is no longer quiet.
  assert.equal(lines([owed(10, 'Strap', 1_000)], [out(run(10, { Strap: [10, 'placing'] }))], 2_000)[0].quiet, true);
  assert.equal(lines([owed(10, 'Strap', 1_000)], [out(run(10, { Strap: [10, 'placing'] }))], 6_500)[0].quiet, undefined);
  // Settled, a Take and the seed both unreached and both grey: the seed's line decides, whatever the order.
  const settled = { ...run(10), b: 'B', n: 1, w: 0 };
  for (const o of [[owed(11, null, 0), owed(12, 'Bug', 1_000)], [owed(12, 'Bug', 1_000), owed(11, null, 0)]]) {
    assert.equal(lines(o, [marked(settled, {})], 2_000)[0].quiet, undefined);
  }
});

test('a placing wait over a fresh Take and a redraw together is not quiet (#3417, E1)', () => {
  const placing = { ...run(12, { Bug: [12, 'placing'], Clock: [3, 'placing'] }), b: 'B', n: 1, w: 't', k: 'placing' };
  const both = lines([owed(12, 'Bug', 1_000)], [out(placing, { mark: { since: 0, wait: 1_000 } })], 2_000)[0];
  assert.equal(both.tone, 'idle');
  assert.equal(both.quiet, undefined);
  const alone = { ...placing, h: { Bug: [12, 'placing'] } };
  assert.equal(lines([owed(12, 'Bug', 1_000)], [out(alone, { mark: { since: 0, wait: 1_000 } })], 2_000)[0].quiet, true);
});
