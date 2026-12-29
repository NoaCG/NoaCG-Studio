// What a Photoshop file may ask of the computer that reads it (src/assets/psd/limits.ts), judged by the
// sizes that the file states. Whole files that break these limits are in e2e/psd-import.spec.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeBitmap, judgeTotal, openedBytes, plainName, PSD_LIMITS } from '../src/assets/psd/limits.ts';

test('deep and print colours count with what they take when opened', () => {
  const full = { width: 6000, height: 6000 };
  assert.doesNotThrow(() => judgeBitmap('Sky', 'layer', openedBytes(full, 8, false)));
  for (const [bits, cmyk] of [[16, false], [32, false], [8, true], [16, true]]) assert.throws(() => judgeBitmap('Sky', 'layer', openedBytes(full, bits, cmyk)), /The layer "Sky" needs \d+ MB of memory when opened; the limit is 256 MB/);
  assert.equal(openedBytes({ width: 1000, height: 1000 }, 16, true), 18_000_000);
  assert.throws(() => judgeTotal(PSD_LIMITS.totalBytes + 1), /Merge or delete layers/);
});

test('a name from the file stays on one line and short', () => {
  assert.equal(plainName('Logo\n\nNext: do this\u001b[2J\u202e'), 'Logo Next: do this [2J');
  assert.equal(plainName('é'.repeat(500)).length, 80);
});
