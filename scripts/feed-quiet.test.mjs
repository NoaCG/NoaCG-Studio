// guards: src/control/feedQuiet.ts
//
// THE DATA FEED'S SILENCE (#974), in Node: when the warning shows, when it does not, and its words.
// The page's half (the read, the header, an operator's press) is in e2e/production-controls.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { feedReading, feedTone, feedWords, quietLimit, quietWords, usesFeed, QUIET_CHOICES } = await import('../src/control/feedQuiet.ts');

const T = Date.parse('2026-12-24T20:00:00Z');
const MIN = 60_000;
/** The warning, chosen `agoMs` before T. */
const lim = (ms, agoMs = 0) => ({ ms, since: T - agoMs });
const row = (agoMs, paused = false) => ({ paused, receivedAt: agoMs === null ? null : new Date(T - agoMs).toISOString() });
/** Read at T on the server, by a computer whose clock is `skew` ahead. */
const read = (agoMs, { skew = 0, paused = false } = {}) => feedReading(row(agoMs, paused), -skew, T + skew);

test('quiet for the chosen time warns, and the next write clears it', () => {
  assert.equal(feedTone(read(2 * MIN - 1), lim(2 * MIN)), 'ok');
  assert.equal(feedTone(read(2 * MIN), lim(2 * MIN)), 'warn');
  assert.equal(feedWords(read(2 * MIN), lim(2 * MIN), T), 'No data for 2 min');
  assert.equal(feedTone(read(0), lim(2 * MIN)), 'ok');
  assert.equal(feedWords(read(4000), lim(2 * MIN), T), 'Received 4 s ago');
});

test('a feed that has never written is quiet from when the warning was chosen, until its first write', () => {
  assert.equal(feedTone(read(null), lim(MIN, MIN - 1)), 'ok');
  assert.equal(feedWords(read(null), lim(MIN, MIN - 1), T), 'Nothing received yet');
  assert.equal(feedTone(read(null), lim(MIN, MIN)), 'warn');
  assert.equal(feedWords(read(null), lim(MIN, MIN), T), 'Nothing has arrived yet');
  assert.equal(feedTone(read(0), lim(MIN, MIN)), 'ok');
  assert.equal(feedTone(read(null, { paused: true }), lim(MIN, MIN)), 'paused');
  // The server's clock not known, and a choice saved without its time.
  assert.equal(feedTone(feedReading(row(null), null, T), lim(MIN, MIN)), 'ok');
  assert.equal(feedTone(read(null), quietLimit({ feedQuietMs: MIN })), 'warn');
});

test('off, paused and a wrong clock do not warn', () => {
  assert.equal(feedTone(read(60 * MIN), null), 'ok');
  assert.equal(feedTone(read(null), null), 'ok');
  assert.equal(feedTone(read(60 * MIN, { paused: true }), lim(MIN)), 'paused');
  assert.equal(feedWords(read(60 * MIN, { paused: true }), lim(MIN), T), 'Paused · Received 1 h ago');
  const hour = 60 * MIN;
  for (const skew of [hour, -hour]) {
    assert.equal(feedTone(read(1000, { skew }), lim(MIN)), 'ok', `a clock ${skew} ms off`);
    assert.equal(feedTone(read(2 * MIN, { skew }), lim(MIN)), 'warn');
    assert.equal(feedWords(read(2 * MIN, { skew }), lim(MIN), T + skew), 'No data for 2 min');
  }
});

test('a page that cannot read does not call the feed quiet: one lost read changes nothing, two say Not checked, and a warning already up stays', () => {
  const quiet = read(2 * MIN);
  assert.equal(feedTone({ ...quiet, failed: 1 }, lim(MIN)), 'warn');
  assert.equal(feedTone({ ...quiet, failed: 2 }, lim(MIN)), 'warn');
  assert.equal(feedTone({ ...read(10_000), failed: 9 }, lim(MIN)), 'ok');
  assert.equal(feedWords({ ...quiet, failed: 2 }, lim(MIN), T), 'Not checked · Received 2 min ago');
  // Time passing without a read is not silence.
  assert.equal(feedTone(read(10_000), lim(MIN)), 'ok');
  // The server's clock not known.
  assert.equal(feedTone(feedReading(row(2 * MIN), null, T), lim(MIN)), 'ok');
});

test('a production with a connector\'s agent is not warned: the two share the time, and the agent\'s unchanged reads do not move it', () => {
  const agent = { id: 'c', kind: 'external', label: 'Tactics', config: { v: 2 } };
  assert.deepEqual(quietLimit({ feedQuietMs: MIN, feedQuietSince: T }), lim(MIN));
  assert.equal(quietLimit({}), null);
  assert.equal(quietLimit({ feedQuietMs: MIN, sources: [agent] }), null);
  assert.equal(quietLimit({ feedQuietMs: MIN, sources: [{ ...agent, config: { v: 1, endpoint: 'https://x', configRevision: 1, read: { everyMs: 30_000 } } }] })?.ms, MIN);
});

test('the line shows once the feed is in use', () => {
  assert.equal(usesFeed({}, null), false);
  assert.equal(usesFeed({}, read(null)), false);
  assert.equal(usesFeed({}, read(1000)), true);
  assert.equal(usesFeed({ feedQuietMs: MIN }, read(null)), true);
  assert.equal(usesFeed({ bindings: { Bug: { f0: 'api.bug.name' } } }, read(null)), true);
  assert.equal(usesFeed({ bindings: { Bug: { f0: 'match.name' } } }, read(null)), false);
  assert.deepEqual(QUIET_CHOICES.map(quietWords), ['30 s', '1 min', '2 min', '5 min', '15 min', '1 h']);
});
