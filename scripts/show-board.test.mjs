// guards: src/control/showBoard.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readShowBoard, boardFields } from '../src/control/showBoard.ts';

function fixture() {
  return {
    version: 1,
    title: 'Venue',
    selector: 'Stage',
    selected: 'a',
    records: [
      { id: 'a', label: 'Main', values: { speaker: 'Jo' } },
      { id: 'b', label: 'Side', values: { speaker: 'Kim' } },
    ],
    controls: [
      {
        graphic: 'Strap',
        label: 'Name',
        group: 'Talent',
        fields: { f2: 'speaker' },
      },
    ],
    map: {
      width: 20,
      height: 10,
      regions: [
        { id: 'a', path: 'M0 0H10V10H0Z', x: 5, y: 5, short: 'A' },
        { id: 'b', path: 'M10 0H20V10H10Z', x: 15, y: 5, short: 'B' },
      ],
    },
  };
}
test('a map is optional and only mapped text is prepared', () => {
  const board = readShowBoard(fixture());
  assert.deepEqual(board, fixture());
  assert.deepEqual(boardFields(board, 'Strap'), { f2: 'Jo' });
  delete board.map;
  board.selected = 'b';
  assert.deepEqual(boardFields(readShowBoard(board), 'Strap'), { f2: 'Kim' });
  assert.deepEqual(boardFields(board, 'Unrelated'), {});
});
test('reject ambiguous, incomplete, unbounded and executable proposals', () => {
  for (const change of [
    (b) => b.controls.push(b.controls[0]),
    (b) => b.records.push(b.records[0]),
    (b) => (b.records[1].values = {}),
    (b) => (b.controls[0].fields = { f1000: 'speaker' }),
    (b) => (b.records[1].values.speaker = 'X'.repeat(2001)),
    (b) => (b.selected = 'x'),
    (b) => b.map.regions.pop(),
    (b) => (b.map.regions[0].id = 'b'),
    (b) => (b.map.regions[0].path = 'M0 0"/><script>'),
    (b) => (b.map.regions[1].x = 21),
    (b) => (b.map.width = Infinity),
    (b) => (b.map.regions[1].onclick = 'take()'),
    (b) => (b.controls[0].action = 'take'),
    (b) => (b.controls[0].fields = { f0: 'toString' }),
    (b) => (b.records[0].values = JSON.parse('{"__proto__":"bad","speaker":"Jo"}')),
  ]) {
    const board = fixture();
    change(board);
    assert.equal(readShowBoard(board), null, String(change));
  }
});
