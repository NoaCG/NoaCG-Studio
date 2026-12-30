// guards: src/control/publishedUse.ts
//
// PUBLISHED PRODUCTIONS TIDY (#2304): the productions list shows each published production's last
// use and marks the ones unused for 30 days. Stop publishing always asks, naming what is on air, and
// never refuses (#5041); deleting still waits for an open output (#4405). The list and the press are e2e/configured/production-links.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

// The day words are calendar days in the browser's zone: pinned so the test reads the same anywhere.
process.env.TZ = 'UTC';

const { lastUse, isUnused, airFrom, stopQuestion, outputOpen, covers, stuckQuestion, confirmOuts, deleteRefusal, OUTPUT_SILENT_MS, lastUseText, daysSince, publishedRowFrom } = await import('../src/control/publishedUse.ts');
const { PARKED_BEAT_MS, NORMAL_BEAT_MS, BEAT_CAP_MS } = await import('../src/output/checkin.ts');
const { OUTPUT_FRESH_MS } = await import('../src/control/livePath.ts');

const NOW = Date.parse('2026-12-14T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

test('last use is the latest of heartbeat, command and publish', () => {
  assert.equal(lastUse({ outputSeenAt: ago(5 * DAY), lastCommandAt: ago(2 * DAY), publishedAt: ago(40 * DAY) }), ago(2 * DAY));
  assert.equal(lastUse({ outputSeenAt: ago(HOUR), lastCommandAt: ago(2 * DAY) }), ago(HOUR));
  assert.equal(lastUse({ publishedAt: ago(3 * DAY) }), ago(3 * DAY), 'a publish alone counts');
  assert.equal(lastUse({ outputSeenAt: null, lastCommandAt: 'not a date', publishedAt: undefined }), null);
  assert.equal(lastUse({}), null);
});

test('the quiet mark comes at 30 days unused, and never for an unknown last use', () => {
  assert.equal(isUnused(ago(30 * DAY), NOW), true);
  assert.equal(isUnused(ago(29 * DAY + 23 * HOUR), NOW), false);
  assert.equal(isUnused(ago(400 * DAY), NOW), true);
  assert.equal(isUnused(null, NOW), false);
  // A heartbeat yesterday clears a month-old command and publish.
  assert.equal(isUnused(lastUse({ outputSeenAt: ago(DAY), lastCommandAt: ago(60 * DAY), publishedAt: ago(90 * DAY) }), NOW), false);
});

test('a live publish today counts, read from the server stamp', () => {
  // Automatic publishing writes the stamp's `at` on the server and never the local publishedAt.
  const row = publishedRowFrom({ id: 'p', output_seen_at: ago(45 * DAY), ver: { n: 7, at: ago(HOUR), h: 'x', g: {} } });
  assert.equal(row.publishedAt, ago(HOUR));
  const last = lastUse({ outputSeenAt: row.outputSeenAt, lastCommandAt: null, publishedAt: row.publishedAt });
  assert.equal(isUnused(last, NOW), false);
  assert.equal(lastUseText(last, NOW), 'Last used today');
  // No stamp, or one of the wrong shape: no publication time, never a crash.
  assert.equal(publishedRowFrom({ id: 'p', output_seen_at: null, ver: null }).publishedAt, null);
  assert.equal(publishedRowFrom({ id: 'p', ver: { at: 5 } }).publishedAt, null);
  assert.equal(publishedRowFrom({ id: 'p' }).outputSeenAt, null);
});

const MIN = 60_000;
const AIR = (on = [], maybe = [], reportedOff = []) => ({ on, maybe, reportedOff });
const ask = (seen, air = AIR(), serverNow = NOW, localNow = NOW) => stopQuestion({ outputSeenAt: seen, air, serverNow }, localNow);
/** The clock as the messages write it, whatever the machine's language. */
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

test('Stop publishing always asks, whatever is open or on air (#5041)', () => {
  for (const seen of [null, ago(0), ago(MIN), ago(2 * HOUR), ago(DAY), ago(150 * DAY)]) {
    for (const air of [AIR(), AIR(['Bug']), AIR([], ['Bug']), null]) {
      const q = ask(seen, air);
      assert.match(q.message, /links stop working until you publish again/);
      assert.match(q.message, /questions and votes and the live data are deleted/);
      assert.match(q.message, /Playout servers such as CasparCG, and packages made for them, keep playing/);
      assert.equal(q.strong, !air || air.on.length + air.maybe.length > 0);
    }
  }
});

test('with a graphic on air it names it, says what viewers see, and what an open output is', () => {
  const q = ask(ago(MIN), AIR(['Bug', 'Logo']));
  assert.match(q.message, /^NoaCG has "Bug" and "Logo" on air\. If you stop, they leave the air and the output should stay empty\./);
  assert.ok(q.message.includes(`An output is open: last report ${clock(NOW - MIN)}.`));
  assert.doesNotMatch(q.message, /without a connection/);
  assert.equal(q.yes, 'Take off air and stop');
  assert.deepEqual(q.agree, { names: ['Bug', 'Logo'], known: true });
  assert.ok(ask(ago(MIN), AIR(['a', 'b', 'c', 'd', 'e'])).message.includes('"a", "b", "c" and 2 more on air'));
  assert.match(ask(ago(MIN), AIR(['Card'], [], ['Card'])).message, /has "Card" on air, though an output reported it off\./);
  assert.match(ask(ago(MIN), AIR(['Bug', 'Card'], [], ['Card'])).message, /on air, though an output reported "Card" off\./);
  assert.match(ask(ago(MIN), AIR([], ['Old'])).message, /^An output may still show "Old"\. If you stop, it is taken off too\./);
});

test('a silent output is no closed one: the question says how to clear it later', () => {
  const q = ask(ago(2 * HOUR), AIR(['Bug']));
  assert.ok(q.message.includes(`The last report of an output was at ${clock(NOW - 2 * HOUR)}. One without a connection keeps its picture: to clear it, publish again and press All out.`));
  assert.ok(ask(ago(13 * HOUR)).message.includes(`was yesterday at ${clock(NOW - 13 * HOUR)}.`));
  assert.match(ask(null).message, /^NoaCG has no graphic on air\. No output has reported since it was published\.\n/);
  assert.match(ask(ago(MIN), null).message, /^NoaCG cannot tell whether a graphic is on air\./);
});

test('whether an output is open is judged by the server clock, and unknown without it', () => {
  const open = (seen, serverNow = NOW) => outputOpen({ outputSeenAt: seen, serverNow });
  assert.equal(open(null), false);
  // The heartbeat is read after the clock, so it can be a moment ahead of it.
  for (const seen of [ago(-5000), ago(0), ago(OUTPUT_SILENT_MS - 1)]) assert.equal(open(seen), true);
  assert.equal(open(ago(OUTPUT_SILENT_MS)), false);
  assert.equal(open(ago(MIN), null), null);
});

test('a connected output that waits is never taken for a closed one', () => {
  assert.ok(OUTPUT_SILENT_MS > PARKED_BEAT_MS + NORMAL_BEAT_MS + BEAT_CAP_MS);
  assert.equal(OUTPUT_SILENT_MS, OUTPUT_FRESH_MS);
});

test('a yes covers the graphics it was asked about, and no other', () => {
  const { agree } = ask(ago(MIN), AIR(['Bug'], ['Old']));
  assert.equal(covers(agree, AIR(['Bug'])), true);
  assert.equal(covers(agree, AIR(['Old'])), true);
  assert.equal(covers(agree, AIR()), true);
  assert.equal(covers(agree, AIR(['Bug', 'Logo'])), false);
  assert.equal(covers(agree, AIR([], ['Logo'])), false);
  assert.equal(covers(agree, null), false, 'it could tell then and cannot now');
  assert.equal(covers(ask(ago(MIN), null).agree, null), true);
  // Stopping without taking them off covers those it named, and a new one is still a new question.
  const stuck = stuckQuestion(['Bug'], agree, false);
  assert.match(stuck.message, /^Could not take "Bug" off air\. It is still published\./);
  assert.match(stuckQuestion(['Bug'], agree, true).message, /^"Bug" came back on air after the Out\./);
  assert.equal(stuck.agree.force, true);
  assert.equal(covers(stuck.agree, AIR(['Bug'])), true);
  assert.equal(covers(stuck.agree, AIR(['Logo'])), false);
});

test('an Out is confirmed by an output that has run it, not by any report', () => {
  const live = (seq, graphic, run) => ({ seq, graphic, msg: { t: 'live', data: {}, state: run ? { run: { o: 'x', e: 'e', h: {}, ...run } } : null } });
  const left = (...rows) => { const outs = new Map([['Bug', 10], ['Logo', 12]]); confirmOuts(outs, rows, 'e'); return [...outs.keys()]; };
  assert.deepEqual(left({ seq: 11, graphic: 'Bug', msg: { t: 'stop' } }), ['Bug', 'Logo'], 'the Out itself is no report');
  assert.deepEqual(left(live(13, 'Bug', { p: 9 })), ['Bug', 'Logo'], 'written before it ran the Out');
  assert.deepEqual(left(live(13, 'Bug', { p: 10 })), ['Logo']);
  assert.deepEqual(left(live(13, 'Other', { p: 12 })), [], 'its cursor covers every graphic');
  assert.deepEqual(left(live(13, 'Other', { p: 12, h: { Bug: [10, 'loading'] } })), ['Bug'], 'held while it loads');
  assert.deepEqual(left(live(13, 'Bug', { p: 99, e: 'older' })), ['Bug', 'Logo'], 'its numbers are of another log');
  // An output from before run reports.
  assert.deepEqual(left(live(13, 'Bug')), ['Logo']);
  assert.deepEqual(left(live(9, 'Bug')), ['Bug', 'Logo']);
});

test('a delete is refused only while an output is open, and says when it becomes possible', () => {
  const refusal = (seen, serverNow = NOW, name) => deleteRefusal({ outputSeenAt: seen, serverNow }, NOW, name);
  for (const quiet of [null, ago(OUTPUT_SILENT_MS), ago(HOUR), ago(150 * DAY)]) assert.equal(refusal(quiet), null);
  for (const seen of [ago(-5000), ago(MIN), ago(OUTPUT_SILENT_MS - 1)]) {
    assert.match(refusal(seen), /^Its output may still be open: last report .* closed for 8 minutes, or stop publishing first\.$/);
  }
  assert.match(refusal(ago(MIN), NOW, 'Friday'), /^The output of "Friday" may still be open/);
  // This computer runs fast: the server's clock decides. Without it, only the one-day rule.
  assert.match(deleteRefusal({ outputSeenAt: ago(MIN), serverNow: NOW }, NOW + HOUR), /may still be open/);
  assert.match(refusal(ago(HOUR), null), /^Could not check whether its output is still open/);
  assert.equal(refusal(ago(DAY), null), null);
});

test('what is on air is read from the cues and the heads, and an unreadable answer is not known', () => {
  const says = (live_cue, graphics, live = {}) => airFrom({ live_cue, graphics, live });
  const none = AIR();
  assert.deepEqual(says(null, {}), none);
  assert.deepEqual(says({ v: 2, layers: {} }, { Bug: { on: false, cue: null, rev: 4 } }, { Bug: { data: {} } }), none);
  assert.deepEqual(says({ v: 2, layers: {} }, { Bug: { rev: 1 } }), none, 'only typed into');
  assert.deepEqual(says({ v: 2, layers: { Bug: { cue: 'c1' } } }, { Bug: { on: true } }), AIR(['Bug']));
  assert.deepEqual(says({ cue: 'c1', graphic: 'Bug' }, {}), AIR(['Bug']), 'the oldest shape');
  assert.deepEqual(says({ v: 2, layers: {} }, { Bug: { on: true } }), AIR(['Bug']), 'played with no cue');
  // An output reported a graphic the heads say nothing about: it can be up since before a republish,
  // unless the report itself says that it stands off air.
  const off = { state: { groups: { main: 'off' } } };
  assert.deepEqual(says(null, {}, { Bug: { data: {} }, Logo: off }), AIR([], ['Bug']));
  assert.deepEqual(says(null, { Logo: { on: true } }, { Bug: { data: {} }, Logo: off }), AIR(['Logo'], ['Bug'], ['Logo']));
  // A hand-written graphic says whether it is shown; an output that kept its picture says neither (#4859).
  assert.deepEqual(says(null, {}, { Card: { state: { shown: false } }, Up: { state: { shown: true } }, Kept: { state: { run: { e: 'x', n: 4 } } } }), AIR([], ['Kept', 'Up']));
  for (const odd of [null, undefined, [], 'x', {}, { live_cue: null }, { graphics: {} }, { live_cue: 4, graphics: {} }, { live_cue: { v: 3 }, graphics: {} }]) {
    assert.equal(airFrom(odd), null, JSON.stringify(odd));
  }
});

test('the list words', () => {
  assert.equal(lastUseText(ago(HOUR), NOW), 'Last used today');
  assert.equal(lastUseText(ago(DAY + HOUR), NOW), 'Last used yesterday');
  assert.equal(lastUseText(ago(3 * DAY), NOW), 'Last used 3 days ago');
  assert.equal(lastUseText(ago(45 * DAY), NOW), 'Not used for 45 days');
  assert.equal(lastUseText(null, NOW), null);
  assert.equal(daysSince(new Date(NOW + DAY).toISOString(), NOW), 0, 'a future time reads as today');
  // Calendar days, not 24-hour buckets: 23:00 yesterday read at 08:00 is yesterday, 01:00 today is today.
  const at8 = Date.parse('2026-12-14T08:00:00Z');
  assert.equal(lastUseText('2026-12-13T23:00:00Z', at8), 'Last used yesterday');
  assert.equal(lastUseText('2026-12-14T01:00:00Z', at8), 'Last used today');
  assert.equal(lastUseText('2026-12-12T09:00:00Z', at8), 'Last used 2 days ago');
});
