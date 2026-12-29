import assert from 'node:assert/strict';
import test from 'node:test';
import { until } from './until.mjs';

test('a wait ends as soon as it is so, and otherwise says what was missing and how far it got', async () => {
  let looks = 0;
  await until(async () => ++looks === 3);
  assert.equal(looks, 3);
  await assert.rejects(until(() => looks === 9, () => ({ state: 'working' }), 0.05), /still not so: \(\) => looks === 9\n[^]*"state": "working"/);
});
