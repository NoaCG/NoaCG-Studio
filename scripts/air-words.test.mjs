// guards: src/control/airReading.ts, src/control/folderLine.ts
//
// WHAT THE PAGE SAYS OF AIR (#5010): before its first reading, and once a folder's Take is off again. That the
// page shows it is e2e/configured/playout-resolve-race.spec.ts and e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { airUnread } = await import('../src/control/airReading.ts');
const { folderLineOver } = await import('../src/control/folderLine.ts');

const page = { asks: true, read: false, offline: false, waiting: false, missing: false, late: false };
const line = () => ({ text: '✓ Take: Opening, 2 of 2 on air', cues: [{ id: 'a' }, { id: 'b' }], seen: false });
const up = (...ids) => (cue) => ids.includes(cue.id);

test('before the first reading the page is checking, and says so only while it can be', () => {
  assert.equal(airUnread(page), 'checking what is on air');
  for (const why of ['offline', 'waiting', 'missing', 'late']) assert.equal(airUnread({ ...page, [why]: true }), 'cannot see what is on air', why);
  assert.equal(airUnread({ ...page, read: true, offline: true }), null, 'a connection lost later has its own words');
  assert.equal(airUnread({ ...page, asks: false, offline: true }), null, 'unpublished, a practice, or no cloud');
});

test('the line ends once none of the cues of that Take is on air, never before one was seen', () => {
  const l = line();
  assert.equal(folderLineOver(l, up(), true), false, 'the marks can come after the line');
  assert.equal(folderLineOver(l, up('a', 'b'), true), false);
  assert.equal(folderLineOver(l, up('b'), true), false, 'part of it is still on air');
  assert.equal(folderLineOver(l, up('other'), true), true);
});

test('while the page cannot tell what is on air the line stays', () => {
  const l = line();
  folderLineOver(l, up('a'), true);
  assert.equal(folderLineOver(l, up(), false), false);
  assert.equal(folderLineOver(l, up(), true), true);
});
