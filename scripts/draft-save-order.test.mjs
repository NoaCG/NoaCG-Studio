// guards: src/model/draftSaveOrder.ts, src/components/home/useRundownHistory.ts, src/control/cueDraft.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { draftSaveOrder, draftSaveOvertaken } from '../src/model/draftSaveOrder.ts';

test('a typed save is skipped only when later saves of its typing follow it with nothing between (#2589, D9)', () => {
  // Saves at 5, 6, 7 of one typing, nothing else queued: 5 and 6 are carried by 7.
  assert.equal(draftSaveOvertaken(5, 2, 7), true);
  assert.equal(draftSaveOvertaken(6, 1, 7), true);
  assert.equal(draftSaveOvertaken(7, 0, 7), false, 'the newest always writes');
  // A group close, a move or an Undo queued at 7, the next save at 8: 5 and 6 must write first.
  assert.equal(draftSaveOvertaken(5, 2, 8), false);
  assert.equal(draftSaveOvertaken(6, 1, 8), false);
  // The later save never reached the queue (its typing was dropped): this one stays as it is.
  assert.equal(draftSaveOvertaken(5, 1, 5), false);
  assert.equal(draftSaveOvertaken(5, 1, undefined), false);
});

/** One typing as `flush` (control/cueDraft.ts) hands its saves over and `writeDraft`
 *  (useRundownHistory.ts) queues them: the save takes its place, then its check is taken. */
function typing(order) {
  let sends = 0;
  const self = {};
  return {
    save() {
      const turn = sends + 1;
      order.queued();
      const overtaken = order.saved(self, () => sends - turn);
      sends = turn;
      return overtaken;
    },
  };
}

test('saves of one typing with nothing between: only the newest writes (#2589, D9)', () => {
  const order = draftSaveOrder(), t = typing(order);
  const saves = [t.save(), t.save(), t.save()];
  assert.deepEqual(saves.map(overtaken => overtaken()), [true, true, false]);
});

test('save, group close, save: the first save is written before the close (#2593)', () => {
  const order = draftSaveOrder(), t = typing(order);
  const first = t.save();
  order.queued(); // the group close, a move or an Undo
  const second = t.save();
  assert.equal(first(), false, 'the close needs it written first');
  assert.equal(second(), false);
  const third = t.save();
  assert.deepEqual([first(), second(), third()], [false, true, false], 'a save after the close still overtakes the one before it');
});

test('a quiet operation between two saves takes no place, so the first is still overtaken', () => {
  const order = draftSaveOrder(), t = typing(order);
  const first = t.save();
  // A group's quiet snapshot is never counted (enqueue's `quiet`).
  const second = t.save();
  assert.deepEqual([first(), second()], [true, false]);
});

test("another cue's save between them keeps the first, and never overtakes it", () => {
  const order = draftSaveOrder(), a = typing(order), b = typing(order);
  const first = a.save();
  const other = b.save();
  const again = a.save();
  assert.deepEqual([first(), other(), again()], [false, false, false]);
});

test('a later save counted but never queued does not skip this one', () => {
  const order = draftSaveOrder();
  const self = {};
  order.queued();
  const only = order.saved(self, () => 1);
  assert.equal(only(), false);
});
