// The one choice of graphics that the row of pictures and "Export" share.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { also, choice, choose, follow, hidden, howMany, isChosen, onChoice, settle, toggle } from '../app/ui/chosen.mjs';

const view = (id, ...names) => ({ project: { id }, graphics: names.map((name) => ({ name })) });
beforeEach(() => { onChoice(() => {}); follow(view('none')); follow(view('one', 'a', 'b', 'c')); });

test('nothing chosen means all, and so does taking the last one away', () => {
  assert.deepEqual([choice(), howMany(), isChosen('a')], [null, 0, false]);
  toggle('a');
  assert.deepEqual([choice(), howMany(), isChosen('a')], [['a'], 1, true]);
  toggle('a');
  assert.equal(choice(), null);
  // In "Export" the person is about to choose another one.
  toggle('a', true);
  toggle('a', true);
  assert.deepEqual(choice(), []);
});

test('the first click with the key takes the graphic on the picture along', () => {
  also('b', 'a');
  assert.deepEqual(choice(), ['a', 'b']);
  also('c', 'a');
  also('b', 'a');
  assert.deepEqual(choice(), ['a', 'c']);
  choose(null);
  also('a', 'a');
  assert.deepEqual(choice(), ['a']);
});

test('a removed graphic leaves the choice, and an emptied choice is not everything', () => {
  choose(['a', 'b']);
  follow(view('one', 'b', 'c'));
  assert.deepEqual(choice(), ['b']);
  follow(view('one', 'c'));
  assert.deepEqual(choice(), [], 'still to choose');
  follow(view('two', 'c'));
  assert.equal(choice(), null, 'another project');
});

test('one that cannot be shown for a moment is still chosen when it is back, and is named until then', () => {
  choose(['a', 'b']);
  follow({ ...view('one', 'b', 'c'), cannot: [{ name: 'a' }, { name: 'x' }] });
  assert.deepEqual([choice(), howMany(), hidden()], [['b'], 1, ['a']]);
  toggle('c');
  assert.deepEqual([choice(), hidden()], [['b', 'c'], ['a']]);
  follow(view('one', 'a', 'b', 'c'));
  assert.deepEqual([choice(), hidden()], [['a', 'b', 'c'], []]);
});

test('a choice that was emptied by a removal stays empty also when "Export" is closed', () => {
  choose(['a']);
  follow(view('one', 'b', 'c'));
  settle(['b', 'c'], true);
  assert.deepEqual(choice(), []);
  toggle('b');
  toggle('b');
  assert.equal(choice(), null);
});

test('closing "Export" with none chosen means all, and with everything ticked as it was before', () => {
  for (const [names, before, left] of [[[], true, null], [['a', 'b', 'c'], false, null], [['a', 'b', 'c'], true, ['a', 'b', 'c']], [['a'], false, ['a']]]) {
    choose(names);
    settle(['a', 'b', 'c'], before);
    assert.deepEqual(choice(), left);
  }
});
