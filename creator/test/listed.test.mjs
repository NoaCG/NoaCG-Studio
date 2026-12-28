import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notListed, readBy } from '../scripts/listed.mjs';

const workflow = "on:\n  push:\n    branches-ignore: ['src/other.ts']\n    paths:\n      - 'cli/src/**'\n      - '!cli/src/playout/**'\n      - 'src/one.ts'\n\nconcurrency:\n  - 'src/two.ts'\n";

test('a file that Creator reads has to stand in the list by its own name or its folder', () => {
  assert.deepEqual(notListed(['src/one.ts', 'cli/src/deep/x.ts'], workflow), []);
  assert.deepEqual(notListed(['src/two.ts', 'src/other.ts', 'src/one.tsx', 'cli/srcs/x.ts', 'src/two.ts'], workflow), ['src/two.ts', 'src/other.ts', 'src/one.tsx', 'cli/srcs/x.ts']);
  assert.deepEqual(notListed(['src/one.ts'], 'no list'), ['src/one.ts']);
});

test('only what reached the result was read', () => {
  const inputs = { 'src/one.ts': { bytesInOutput: 5 }, 'src/types.ts': { bytesInOutput: 0 }, 'raw:/top/src/x.css': { bytesInOutput: 1 } };
  assert.deepEqual(readBy({ outputs: { a: { inputs } } }, '/top'), ['src/one.ts', 'src/x.css']);
});
