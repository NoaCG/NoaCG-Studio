// guards: src/control/practiceStart.ts
// Starting a practice (docs/work-specs/practice-run/spec.md Q8, Q9, Q12): it holds while anything is up, after
// every wait too, it stops when typed text was not saved, and one published show gets one copy.
import test from 'node:test';
import assert from 'node:assert/strict';

import './lib/tsResolve.mjs';

const { createPracticeStart } = await import('../src/control/practiceStart.ts');

function page(over = {}) {
  const did = [];
  const state = { up: [], saved: null, version: 'v1', copies: 0, copyError: null, ...over };
  const io = {
    up: () => state.up,
    save: async () => { did.push('save'); state.whileSaving?.(); return state.saved; },
    copy: state.published ? {
      of: () => state.version,
      make: async () => { state.copies += 1; state.whileCopying?.(); return { id: `copy-${state.copies}`, error: state.copyError }; },
    } : undefined,
    note: (text) => did.push(text),
    open: (copy) => did.push(['open', copy]),
  };
  return { did, state, io, start: createPracticeStart() };
}

test('it opens the production once what was typed is saved', async () => {
  const p = page();
  await p.start(p.io);
  assert.deepEqual(p.did, ['save', ['open', null]]);
});

test('it holds while something is up, also when that went up during the save', async () => {
  const p = page({ up: ['Lights', 'OPENER'] });
  await p.start(p.io);
  assert.deepEqual(p.did, ['Take these off first: Lights, OPENER']);
  const late = page({ whileSaving: () => { late.state.up = ['Lights']; } });
  await late.start(late.io);
  assert.deepEqual(late.did, ['save', 'Take these off first: Lights']);
});

test('it stays when typed text or the copy was not saved', async () => {
  const p = page({ saved: 'what you typed was not saved.' });
  await p.start(p.io);
  assert.deepEqual(p.did, ['save', 'Practice did not open: what you typed was not saved.']);
  const full = page({ published: true, copyError: 'The library is full.' });
  await full.start(full.io);
  assert.deepEqual(full.did, ['save', 'Practice did not open: The library is full.']);
});

test('two presses, or a start held after the copy was made, make one copy', async () => {
  const p = page({ published: true });
  await Promise.all([p.start(p.io), p.start(p.io)]);
  assert.deepEqual([p.state.copies, p.did], [1, ['save', ['open', 'copy-1']]]);

  const held = page({ published: true, whileCopying: () => { held.state.up = ['OPENER']; } });
  await held.start(held.io);
  assert.deepEqual(held.did, ['save', 'Take these off first: OPENER']);
  held.state.whileCopying = null;
  held.state.up = [];
  await held.start(held.io);
  assert.deepEqual([held.state.copies, held.did.at(-1)], [1, ['open', 'copy-1']]);
  // Changed since: the old copy is not the show any more.
  held.state.version = 'v2';
  await held.start(held.io);
  assert.deepEqual([held.state.copies, held.did.at(-1)], [2, ['open', 'copy-2']]);
});
