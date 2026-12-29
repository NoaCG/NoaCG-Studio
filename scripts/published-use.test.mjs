// guards: src/control/publishedUse.ts
//
// PUBLISHED PRODUCTIONS TIDY (#2304): the productions list shows each published production's last
// use, marks the ones unused for 30 days, and refuses Stop publishing while the output may be on air,
// or asks first when nothing says it is (#4387). The list and the press are e2e/configured/production-links.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

// The day words are calendar days in the browser's zone: pinned so the test reads the same anywhere.
process.env.TZ = 'UTC';

const { lastUse, isUnused, onAirFrom, stopVerdict, deleteRefusal, OUTPUT_SILENT_MS, lastUseText, daysSince, publishedRowFrom } = await import('../src/control/publishedUse.ts');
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
const verdict = (seen, onAir = [], serverNow = NOW, localNow = NOW) => stopVerdict({ outputSeenAt: seen, onAir, serverNow }, localNow);
/** The clock as the messages write it, whatever the machine's language. */
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

test('Stop publishing goes ahead at once only with no report for a day and nothing on air', () => {
  assert.deepEqual(verdict(ago(DAY)), { kind: 'go' });
  const up = verdict(ago(25 * HOUR), ['Logo']);
  assert.equal(up.kind, 'ask');
  assert.match(up.message, /still has "Logo" on air/);
  assert.equal(verdict(ago(DAY), null).kind, 'ask');
});

test('the production page asks also where nothing speaks against stopping (#5031)', () => {
  const v = stopVerdict({ outputSeenAt: ago(DAY), onAir: [], serverNow: NOW }, NOW, true);
  assert.equal(v.kind, 'ask');
  assert.match(v.message, /^No output has reported since .*, and NoaCG has no graphic on air\./);
  assert.match(v.message, /questions and votes and the live data are deleted/);
  assert.equal(stopVerdict({ outputSeenAt: ago(MIN), onAir: [], serverNow: NOW }, NOW, true).kind, 'refused');
});

test('a publication no output has reported to is asked about: one republished may be about to', () => {
  const v = verdict(null);
  assert.equal(v.kind, 'ask');
  assert.match(v.message, /^No output has reported since it was published, and NoaCG has no graphic on air/);
});

test('it is refused while an output reports, and says when it becomes possible', () => {
  for (const seen of [0, MIN, 5 * MIN, OUTPUT_SILENT_MS - 1]) {
    const v = verdict(ago(seen));
    assert.equal(v.kind, 'refused');
    assert.ok(v.message.includes(`last report ${clock(NOW - seen)}.`));
    assert.match(v.message, /once every output has been closed for 8 minutes/);
  }
  // The heartbeat is read after the clock, so it can be a moment ahead of it.
  assert.equal(verdict(new Date(NOW + 5000).toISOString()).kind, 'refused');
  // Just past midnight.
  const late = Date.parse('2026-12-14T00:02:00Z');
  assert.ok(verdict('2026-12-13T23:58:00Z', [], late).message.includes(`last report yesterday at ${clock(late - 4 * MIN)}.`));
});

test('a connected output that waits is never taken for a closed one', () => {
  assert.ok(OUTPUT_SILENT_MS > PARKED_BEAT_MS + NORMAL_BEAT_MS + BEAT_CAP_MS);
  assert.equal(OUTPUT_SILENT_MS, OUTPUT_FRESH_MS);
});

test('it is refused while a graphic is on air, names it, and says when it becomes possible', () => {
  const v = verdict(ago(2 * HOUR), ['Bug', 'Logo']);
  assert.equal(v.kind, 'refused');
  assert.match(v.message, /has "Bug" and "Logo" on air\. Take every graphic off/);
  assert.ok(v.message.includes(`from tomorrow at ${clock(NOW + 22 * HOUR)}`));
  assert.ok(verdict(ago(23 * HOUR), ['a', 'b', 'c', 'd', 'e']).message.includes('"a", "b", "c" and 2 more on air'));
  assert.ok(verdict(ago(23 * HOUR), ['Bug']).message.includes(`from ${clock(NOW + HOUR)}`), 'later today');
});

test('it is asked about when no output reports and nothing is known to be on air', () => {
  const v = verdict(ago(OUTPUT_SILENT_MS));
  assert.equal(v.kind, 'ask');
  assert.match(v.message, /NoaCG has no graphic on air/);
  assert.match(v.message, /Playout servers such as CasparCG are not checked/);
  assert.match(v.message, /lost its connection can still show a graphic/);
  assert.match(v.message, /until you publish again/);
  assert.ok(verdict(ago(13 * HOUR)).message.includes(`since yesterday at ${clock(NOW - 13 * HOUR)}`));
  const u = verdict(ago(HOUR), null);
  assert.equal(u.kind, 'ask');
  assert.match(u.message, /cannot tell whether a graphic is on air/);
  assert.doesNotMatch(u.message, /no graphic on air/);
});

test('minutes of silence are judged by the server clock, never by this computer', () => {
  // This computer runs an hour fast: an output that reported a minute ago still refuses.
  assert.equal(verdict(ago(MIN), [], NOW, NOW + HOUR).kind, 'refused');
  // With no server time there is no "Stop anyway" inside the day, only the one-day rule.
  const v = verdict(ago(2 * HOUR), [], null);
  assert.equal(v.kind, 'refused');
  assert.match(v.message, /Could not check/);
  assert.ok(v.message.includes(clock(NOW + 22 * HOUR)));
  assert.deepEqual(verdict(ago(DAY), [], null), { kind: 'go' });
});

test('a delete is refused only while an output is open, and says when it becomes possible', () => {
  const refusal = (seen, serverNow = NOW, name) => deleteRefusal({ outputSeenAt: seen, serverNow }, NOW, name);
  for (const quiet of [null, ago(OUTPUT_SILENT_MS), ago(HOUR), ago(150 * DAY)]) assert.equal(refusal(quiet), null);
  for (const seen of [ago(-5000), ago(MIN), ago(OUTPUT_SILENT_MS - 1)]) {
    assert.match(refusal(seen), /^Its output may still be open: last report .* closed for 8 minutes\.$/);
  }
  assert.match(refusal(ago(MIN), NOW, 'Friday'), /^The output of "Friday" may still be open/);
  // This computer runs fast: the server's clock decides. Without it, only the one-day rule.
  assert.match(deleteRefusal({ outputSeenAt: ago(MIN), serverNow: NOW }, NOW + HOUR), /may still be open/);
  assert.match(refusal(ago(HOUR), null), /^Could not check whether its output is still open/);
  assert.equal(refusal(ago(DAY), null), null);
});

test('what is on air is read from the cues and the heads, and an unreadable answer is not known', () => {
  const says = (live_cue, graphics, live = {}) => onAirFrom({ live_cue, graphics, live });
  assert.deepEqual(says(null, {}), []);
  assert.deepEqual(says({ v: 2, layers: {} }, { Bug: { on: false, cue: null, rev: 4 } }, { Bug: { data: {} } }), []);
  assert.deepEqual(says({ v: 2, layers: {} }, { Bug: { rev: 1 } }), [], 'only typed into');
  assert.deepEqual(says({ v: 2, layers: { Bug: { cue: 'c1' } } }, { Bug: { on: true } }), ['Bug']);
  assert.deepEqual(says({ cue: 'c1', graphic: 'Bug' }, {}), ['Bug'], 'the oldest shape');
  assert.deepEqual(says({ v: 2, layers: {} }, { Bug: { on: true } }), ['Bug'], 'played with no cue');
  // An output reported a graphic the heads say nothing about: it can be up since before a republish.
  assert.equal(says(null, {}, { Bug: { data: {} } }), null);
  assert.deepEqual(says(null, { Logo: { on: true } }, { Bug: { data: {} } }), ['Logo']);
  for (const odd of [null, undefined, [], 'x', {}, { live_cue: null }, { graphics: {} }, { live_cue: 4, graphics: {} }, { live_cue: { v: 3 }, graphics: {} }]) {
    assert.equal(onAirFrom(odd), null, JSON.stringify(odd));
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
