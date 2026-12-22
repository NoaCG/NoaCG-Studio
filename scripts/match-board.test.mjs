// guards: src/control/matchBoard.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { matchDecision, matchRows, readMatchBoard } from '../src/control/matchBoard.ts';

const fields = Array.from({ length: 11 }, (_, i) => ({ field: 'f' + i }));
const rows = [
  ['First', 'f4', 'f0', 'f1'],
  ['Second', 'f5', 'f2', 'f3'],
  ['Upper', 'f6', 'W1', 'W2'],
  ['Lower', 'f7', 'L1', 'L2'],
  ['Lower final', 'f8', 'L3', 'W4'],
  ['Grand final', 'f9', 'W3', 'W5'],
  ['Final reset', 'f10', 'W3', 'W5', '6B'],
];
const read = (matches) =>
  readMatchBoard('// @noacg-dashboard ' + JSON.stringify({ version: 1, title: 'Finals', matches }), fields);
const board = read(rows);
const teams = { f0: 'North', f1: 'South', f2: 'East', f3: 'West' };

test('only allow earlier references, distinct result fields and declared field IDs', () => {
  assert.ok(board);
  assert.equal(read([['Bad', 'f4', 'W2', 'f0']]), null);
  assert.equal(read([['Bad', 'f4', 'f1', 'f11']]), null);
  assert.equal(read([['Bad', 'f0', 'f0', 'f1']]), null);
  assert.equal(read([...rows, rows[0]]), null);
  assert.equal(read([['Bad', 'f4', 'f0', 'f1', '1B']]), null);
  assert.equal(readMatchBoard('// @noacg-dashboard invalid', fields), null);
});
test('64 outcomes through the first final, both reset outcomes and repeat presses', () => {
  for (let mask = 0; mask < 64; mask++) {
    const data = { ...teams };
    assert.equal(matchDecision(board, data, 'f9', 'A'), null);
    for (let i = 0; i < 6; i++) {
      const field = rows[i][1],
        side = mask & (1 << i) ? 'B' : 'A';
      Object.assign(data, matchDecision(board, data, field, side).patch);
      assert.equal(matchDecision(board, data, field, side), null);
    }
    const [one, two, upper, lower, last, final, reset] = matchRows(board, data);
    assert.deepEqual([upper.a, upper.b, lower.a, lower.b], [one.winner, two.winner, one.loser, two.loser]);
    assert.deepEqual([final.a, final.b], [upper.winner, last.winner]);
    assert.equal(reset.available, data.f9 === 'B');
    if (!reset.available) assert.equal(matchDecision(board, data, 'f10', 'A'), null);
    else
      for (const side of ['A', 'B']) {
        const patch = matchDecision(board, data, 'f10', side).patch;
        assert.equal(
          matchRows(board, { ...data, ...patch })[6].winner,
          side === 'A' ? upper.winner : last.winner,
        );
      }
  }
});
test('corrections clear dependent results only, including a conditional final', () => {
  const data = {
    ...teams,
    f4: 'A',
    f5: 'B',
    f6: 'A',
    f7: 'B',
    f8: 'B',
    f9: 'B',
    f10: 'A',
  };
  assert.deepEqual(matchDecision(board, data, 'f6', 'B'), {
    patch: { f6: 'B', f8: '', f9: '', f10: '' },
    cleared: ['Lower final', 'Grand final', 'Final reset'],
  });
  assert.deepEqual(matchDecision(board, data, 'f9', 'A').patch, {
    f9: 'A',
    f10: '',
  });
  assert.deepEqual(matchDecision(board, data, 'f4', '').patch, {
    f4: '',
    f6: '',
    f7: '',
    f8: '',
    f9: '',
    f10: '',
  });
  assert.equal(matchDecision(board, { ...data, f0: '' }, 'f4', 'B'), null);
});
