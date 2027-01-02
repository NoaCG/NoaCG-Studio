// Where a person's own graphic stands on the screen when its file holds only the graphic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstPlace, moved, resized, wholeFrame } from '../app/ui/places-on-screen.mjs';

test('a picture of the whole screen is not asked about, and every other one is', () => {
  for (const size of [[1280, 720], [1920, 1080], [3840, 2160], [7680, 4320], [1080, 1920], [720, 1280]]) assert.equal(wholeFrame(...size), true, size.join());
  for (const size of [[940, 158], [1880, 316], [640, 360], [1080, 1080], [4096, 2160], [640, 480], [312, 312]]) assert.equal(wholeFrame(...size), false, size.join());
});

test('the first place: a strip drawn for HD, 4K or 8K is as large on air, low on the left', () => {
  const strap = { x: 120, y: 826, width: 940, height: 158 };
  for (const size of [[940, 158], [1880, 316], [3760, 632]]) assert.deepEqual(firstPlace('Our strap.png', ...size), strap);
  assert.deepEqual(firstPlace('score.png', 800, 100), { x: 120, y: 64, width: 800, height: 100 });
  // Across the whole screen, and a picture of another shape.
  assert.deepEqual(firstPlace('ticker.png', 1920, 70), { x: 0, y: 914, width: 1920, height: 70 });
  assert.deepEqual(firstPlace('square.png', 1080, 1080), { x: 420, y: 0, width: 1080, height: 1080 });
  assert.deepEqual(firstPlace('endless.png', 20000, 100), { x: 0, y: 974, width: 1920, height: 10 });
});

test('a hand moves it and changes its size, and it never leaves the screen or its shape', () => {
  const place = { x: 120, y: 800, width: 800, height: 200 };
  assert.deepEqual(moved(place, 30, -50), { ...place, x: 150, y: 750 });
  assert.deepEqual(moved(place, 5000, 5000), { ...place, x: 1120, y: 880 });
  assert.deepEqual(resized(place, 'se', -400, 4), { x: 120, y: 800, width: 400, height: 100 });
  assert.deepEqual(resized(place, 'nw', 400, 4), { x: 520, y: 900, width: 400, height: 100 });
  assert.deepEqual(resized(place, 'se', 5000, 4), { x: 120, y: 800, width: 1120, height: 280 });
  assert.deepEqual(resized(place, 'nw', -5000, 4), { x: 0, y: 770, width: 920, height: 230 });
  // Small and back: the shape is the picture's, not what was left of it in whole px.
  const small = resized({ x: 980, y: 0, width: 940, height: 120 }, 'sw', 5000, 1880 / 240);
  assert.deepEqual(small, { x: 1760, y: 0, width: 160, height: 20 });
  assert.deepEqual(resized(small, 'sw', -5000, 1880 / 240), { x: 0, y: 0, width: 1920, height: 245 });
  assert.deepEqual(resized(place, 'se', -5000, 4), { x: 120, y: 800, width: 160, height: 40 });
});
