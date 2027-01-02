// guards: src/model/listLimit.ts
import test from 'node:test';
import assert from 'node:assert/strict';
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36' } });
const limit = await import('../src/model/listLimit.ts');
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' } });
const safari = await import('../src/model/listLimit.ts?safari');
const refusal = { name: 'UnknownError' };

test('one character outside Latin-1 halves what fits', () => {
  assert.equal(limit.refusedForSize(refusal, 'é'.repeat(67e6)), false);
  assert.equal(limit.refusedForSize(refusal, `${'é'.repeat(67e6)}–`), true);
  assert.equal(limit.refusedForSize(refusal, 'A'.repeat(133_169_152 - 40)), true);
  assert.equal(limit.refusedForSize({ name: 'AbortError' }, `${'A'.repeat(67e6)}–`), false);
  assert.equal(limit.refusedForSize(refusal, null), false);
});

test('nearly full from 80 percent, only in Chromium and only for a text', () => {
  const near = `–${'A'.repeat(53.3e6)}`;
  assert.equal(limit.nearlyFull(near), true);
  assert.equal(limit.nearlyFull('A'.repeat(53.3e6)), false);
  assert.equal(limit.nearlyFull(`–${'A'.repeat(53e6)}`), false);
  assert.equal(limit.nearlyFull({ records: [] }), false);
  assert.equal(safari.nearlyFull(near), false);
});

test('each refusal is known again by its words', () => {
  for (const [key, section] of [['spx-gfx-shows', 'productions'], ['spx-gfx-graphics', 'graphics'], ['spx-gfx-video-saved', 'videos']]) {
    assert.equal(limit.fullList(limit.tooLargeWords(key)).section, section);
    assert.match(limit.nearlyFullWords(key), new RegExp(`nearly full of ${section}`));
  }
  assert.equal(limit.fullList(limit.tooLargeWords('spx-gfx-project')), null);
  assert.equal(limit.fullList('Your work could not be saved to browser storage.'), undefined);
  assert.equal(limit.tooLargeWords('spx-gfx-looks'), null);
});

test('sync calls safe only what the account has', () => {
  const shows = limit.tooLargeWords('spx-gfx-shows'), graphics = limit.tooLargeWords('spx-gfx-graphics');
  assert.equal(limit.syncFullWords('pull', shows), "Some productions in your account don't fit in this browser. They are safe in your account.");
  for (const op of ['push', 'conflict-copy']) assert.equal(limit.syncFullWords(op, graphics), "Some changes made here are not in your account yet, because this browser can't hold more graphics.");
  assert.equal(limit.syncFullWords('pull', limit.tooLargeWords('spx-gfx-project')), "Some open graphics in your account don't fit in this browser. They are safe in your account.");
  assert.equal(limit.syncFullWords('pull', 'Your work could not be saved to browser storage.'), null);
});
