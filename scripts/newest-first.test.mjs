// guards: src/model/newestFirst.ts
//
// NEWEST FIRST (#3418, #3460): the one order every production and graphic list is offered in -
// Home, the production picker, a production's library pick and both wizard Finish steps - so the
// production touched last is the first entry, and the single-graphic Finish preselects it. Pinned:
// newest first by `updatedAt` compared as times (a Postgres-formatted team stamp sorts with ISO
// ones), an unreadable stamp last, and the input left in stored order. The wizard's preselection
// is pinned in the browser (e2e/wizard-finish.spec.ts).

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { newestFirst } = await import('../src/model/newestFirst.ts');

test('newest first by updatedAt, as times, on a copy', () => {
  const stored = [
    { id: 'oldest', updatedAt: '2026-11-01T09:00:00.000Z' },
    { id: 'team', updatedAt: '2026-12-13 10:00:00+00' },
    { id: 'broken', updatedAt: '' },
    { id: 'newest', updatedAt: '2026-12-14T08:00:00.000Z' },
  ];
  const before = stored.map((s) => s.id);
  assert.deepEqual(newestFirst(stored).map((s) => s.id), ['newest', 'team', 'oldest', 'broken']);
  assert.deepEqual(stored.map((s) => s.id), before, 'the stored list keeps its order');
});

