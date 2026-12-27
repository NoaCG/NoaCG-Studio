// guards: src/control/bridgeOffer.ts
import assert from 'node:assert/strict';
import test from 'node:test';
const { vmixPossible } = await import('../src/control/bridgeOffer.ts');

test('vMix is ruled out only on a system known to be another one', () => {
  assert.equal(vmixPossible('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140'), true);
  assert.equal(vmixPossible('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140'), false);
  assert.equal(vmixPossible('Mozilla/5.0 (X11; Linux x86_64) Chrome/140'), false);
  assert.equal(vmixPossible('something else'), true);
});
