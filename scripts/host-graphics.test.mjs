// guards: src/control/hostGraphics.ts
//
// Which graphics reach the host page (docs/work-specs/host-page/spec.md D2, phase 1): the message
// graphic the production remembers and every quiz board, each with the fields the host reads.
// The server (migration 0150) refuses a list past its bounds or with a name twice, so the list
// this builds must never be one it refuses.

import assert from 'node:assert/strict';
import test from 'node:test';
import { hostGraphics } from '../src/control/hostGraphics.ts';

const graphic = (id, name, titles) => ({
  id,
  name,
  template: { fields: titles.map((title, i) => ({ field: `f${i}`, title })) },
});
const QUIZ = ['Question', 'Answer A', 'Answer B', 'Answer C', 'Correct answer', 'Selected answer'];
const CARD = ['Name', 'Message'];
const STRAP = ['Name', 'Title', 'Text'];

test('the remembered message graphic and every quiz board, in pool order, nothing else', () => {
  const show = {
    messageTarget: 'card',
    graphics: [graphic('strap', 'Strap', STRAP), graphic('quiz', 'Quiz', QUIZ), graphic('card', 'Q&A', CARD), graphic('other', 'Other card', CARD)],
  };
  assert.deepEqual(hostGraphics(show), [
    {
      g: 'Quiz',
      kind: 'quiz',
      fields: [
        { f: 'f0', label: 'Question' },
        { f: 'f1', label: 'Answer A' },
        { f: 'f2', label: 'Answer B' },
        { f: 'f3', label: 'Answer C' },
      ],
      answer: 'f4',
    },
    { g: 'Q&A', kind: 'message', fields: [{ f: 'f0', label: 'Name' }, { f: 'f1', label: 'Message' }], answer: null },
  ]);
});

test('a lower third with a Text field is not a message graphic unless it is the remembered one', () => {
  const show = { graphics: [graphic('strap', 'Strap', STRAP)] };
  assert.deepEqual(hostGraphics(show), []);
  assert.equal(hostGraphics({ ...show, messageTarget: 'strap' })[0]?.kind, 'message');
});

test('the Selected answer is never the answer, and a board with only one keeps no answer', () => {
  const show = { graphics: [graphic('pick', 'Pick', ['Question', 'Answer A', 'Answer B', 'Selected answer'])] };
  const [board] = hostGraphics(show);
  assert.equal(board.kind, 'quiz');
  assert.equal(board.answer, null);
  assert.equal(board.fields.some((f) => f.label === 'Selected answer'), false);
});

test('a quiz board that is also the message graphic is listed once, as a quiz', () => {
  const show = { messageTarget: 'quiz', graphics: [graphic('quiz', 'Quiz', QUIZ)] };
  assert.deepEqual(hostGraphics(show).map((g) => g.kind), ['quiz']);
});

test('the list stays inside the bounds the server keeps: 64 graphics, 8 fields, a name once', () => {
  const many = Array.from({ length: 70 }, (_, i) => graphic(`q${i}`, `Quiz ${i}`, QUIZ));
  assert.equal(hostGraphics({ graphics: many }).length, 64);
  const wide = graphic('w', 'Wide', ['Question', ...'ABCDEFGHIJ'.split('').map((l) => `Answer ${l}`), 'Correct answer']);
  assert.equal(hostGraphics({ graphics: [wide] })[0].fields.length, 8);
  assert.equal(hostGraphics({ graphics: [graphic('a', 'Same', QUIZ), graphic('b', 'Same', QUIZ)] }).length, 1);
});
