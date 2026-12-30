// guards: src/validation/hiddenFrame.ts
import test from 'node:test';
import assert from 'node:assert/strict';

const { hiddenFrameCss } = await import('../src/validation/hiddenFrame.ts');

test('a frame out of sight keeps one pixel in the window, or Safari stops what plays in it', () => {
  for (const [width, height] of [[1920, 1080], [1080, 1920], [3840, 2160]]) {
    const css = hiddenFrameCss(width, height);
    const [, left] = /left:(-?\d+)px/.exec(css);
    assert.equal(Number(left) + width, 1);
    assert.match(css, /opacity:0;/);
  }
});
