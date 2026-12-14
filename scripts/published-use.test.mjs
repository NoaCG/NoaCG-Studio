// guards: src/control/publishedUse.ts
//
// PUBLISHED PRODUCTIONS TIDY (#2304): the productions list shows each published production's last
// use, marks the ones unused for 30 days, and refuses Stop publishing while the output reported in
// the last day. The list and the press are e2e/configured/production-links.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

// The day words are calendar days in the browser's zone: pinned so the test reads the same anywhere.
process.env.TZ = 'UTC';

const { lastUse, isUnused, stopRefusal, lastUseText, daysSince, publishedRowFrom } = await import('../src/control/publishedUse.ts');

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

test('Stop publishing is refused while the output reported in the last day', () => {
  assert.match(stopRefusal(ago(HOUR), NOW) ?? '', /reported in the last day/);
  assert.match(stopRefusal(ago(DAY - 1000), NOW) ?? '', /reported in the last day/);
  assert.equal(stopRefusal(ago(DAY), NOW), null);
  assert.equal(stopRefusal(ago(10 * DAY), NOW), null);
  assert.equal(stopRefusal(null, NOW), null, 'an output that never reported refuses nothing');
  // A clock a little ahead on the server still refuses.
  assert.match(stopRefusal(new Date(NOW + 5000).toISOString(), NOW) ?? '', /reported in the last day/);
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
