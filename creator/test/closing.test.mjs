// When Creator may go, and what it asks before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveAll } from '../src/closing.mjs';

const never = () => assert.fail('nobody is asked');
const open = () => new AbortController().signal;
/** Answers in turn, and remembers what was asked. */
const answers = (...all) => { const asked = []; return { asked, ask: async ({ buttons }) => { asked.push(buttons.join()); return all.shift(); } }; };
const saves = (...all) => { const save = async () => { save.count += 1; const one = all.shift(); if (one instanceof Error) throw one; return one; }; save.count = 0; return save; };
/** A person who does not answer: the question ends only when it is taken away. */
const silent = (_question, stop) => new Promise((resolve) => { stop.addEventListener('abort', () => resolve(true), { once: true }); });

test('nobody is asked when everything is saved', async () => {
  assert.equal(await saveAll({ save: saves(true), ask: never, shutdown: open() }), true);
});

test('what was not saved is tried again as often as the person wants', async () => {
  const save = saves(false, new Error('ENOSPC'), true);
  const { ask, asked } = answers(true, true);
  assert.equal(await saveAll({ save, ask, shutdown: open() }), true);
  assert.deepEqual([save.count, asked], [3, ['Try again,Close anyway', 'Try again,Close anyway']]);
});

test('the person can always close', async () => {
  const save = saves(false, false);
  const { ask } = answers(true, false);
  assert.equal(await saveAll({ save, ask, shutdown: open() }), false);
  assert.equal(save.count, 2);
  assert.equal(await saveAll({ save: () => new Promise(() => {}), ask: answers(false).ask, shutdown: open(), patience: 5 }), false);
});

test('a slow one goes on, is not begun twice, and takes its question away', async () => {
  const slow = Promise.withResolvers();
  let count = 0;
  const { ask, asked } = answers(true, true);
  const done = saveAll({ save: () => { count += 1; return slow.promise; }, ask: (question, stop) => (asked.length < 2 ? ask(question) : silent(question, stop)), shutdown: open(), patience: 5 });
  setTimeout(() => slow.resolve(true), 60);
  assert.equal(await done, true);
  assert.deepEqual([count, asked[0]], [1, 'Wait,Close anyway']);
});

test('a slow one that fails in the end is asked about anew', async () => {
  const slow = Promise.withResolvers();
  const save = saves(slow.promise, false);
  const asked = [];
  const done = saveAll({ save, ask: async ({ buttons }, stop) => { asked.push(buttons[0]); if (buttons[0] === 'Try again') return false; setTimeout(() => slow.resolve(false), 10); return silent(null, stop); }, shutdown: open(), patience: 5 });
  assert.equal(await done, false);
  assert.deepEqual([asked, save.count], [['Wait', 'Try again'], 1]);
});

test('a computer that shuts down is not held up', async () => {
  const off = new AbortController();
  setTimeout(() => off.abort(), 20);
  assert.equal(await saveAll({ save: saves(false), ask: silent, shutdown: off.signal }), false);
  assert.equal(await saveAll({ save: saves(false), ask: never, shutdown: off.signal }), false);
  assert.equal(await saveAll({ save: saves(true), ask: never, shutdown: off.signal }), true);
});
