// guards: src/control/previewScene.ts
//
// WHAT PREVIEW DRAWS BESIDE ITS CUE (issues #3381 and #3626), in Node: what is up on the output the
// cue airs on (its OBS scene's graphics, else every graphic up), and an All-together folder's other
// graphics; nothing with no cue PREVIEW can draw. Then the overlap warning's rule. The browser half
// (that PREVIEW draws them in playout's order, and the warning line) is e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { previewCompanions, overlapNames } = await import('../src/control/previewScene.ts');

const cue = (id, graphic) => ({ id, graphic });
const a = cue('a', 'Score');
const b = cue('b', 'Strap');
const c = cue('c', 'Ticker');
const a2 = cue('a2', 'Score');
const clip = cue('v', null);
const out = cue('o', 'Bug');
const cues = [a, b, c, a2, clip, out];

const input = (extra = {}) => ({
  cue: b,
  folder: null,
  graphicOf: (x) => x.graphic,
  sceneOf: (g) => (['Score', 'Strap', 'Ticker'].includes(g) ? 'S' : null),
  sceneGraphics: () => ['Score', 'Strap', 'Ticker'],
  liveCue: {},
  cueById: (id) => cues.find((x) => x.id === id),
  replaces: () => [],
  ...extra,
});
const drawn = (list) => list.map((x) => `${x.graphic}:${x.cue.id}:${x.live ? 'up' : 'takes'}`);

test('a cue of a scene graphic: the scene graphics that are up, with the cue that put each there', () => {
  assert.deepEqual(drawn(previewCompanions(input())), []);
  assert.deepEqual(drawn(previewCompanions(input({ liveCue: { Score: 'a2', Ticker: 'c', Bug: 'o' } }))), ['Score:a2:up', 'Ticker:c:up']);
  // Its own graphic up with another cue is replaced by the Take: not drawn twice.
  assert.deepEqual(drawn(previewCompanions(input({ cue: a, liveCue: { Score: 'a2', Ticker: 'c' } }))), ['Ticker:c:up']);
});

test('a cue outside every scene airs on the ordinary output: every graphic up is drawn behind it, scene graphics included (#3626)', () => {
  // This replaces #3381's "a cue outside every scene draws alone": that output draws them all.
  assert.deepEqual(drawn(previewCompanions(input({ cue: out, liveCue: { Score: 'a', Ticker: 'c' } }))), ['Score:a:up', 'Ticker:c:up']);
  // No OBS scenes at all: the same.
  assert.deepEqual(drawn(previewCompanions(input({ sceneOf: () => null, liveCue: { Score: 'a2', Bug: 'o' } }))), ['Score:a2:up', 'Bug:o:up']);
  // Nothing up: nothing behind.
  assert.deepEqual(previewCompanions(input({ cue: out })), []);
});

test("the previewed cue's own graphic is never drawn behind it, whichever cue put it up (retake, Update, another cue)", () => {
  const noScene = { sceneOf: () => null };
  // Retaken or updated: its own cue is the one on air.
  assert.deepEqual(drawn(previewCompanions(input({ ...noScene, cue: out, liveCue: { Bug: 'o' } }))), []);
  assert.deepEqual(drawn(previewCompanions(input({ ...noScene, cue: out, liveCue: { Bug: 'o', Ticker: 'c' } }))), ['Ticker:c:up']);
  // Another cue of the same graphic up.
  assert.deepEqual(drawn(previewCompanions(input({ ...noScene, cue: a, liveCue: { Score: 'a2', Ticker: 'c' } }))), ['Ticker:c:up']);
});

test('a graphic the Take replaces on its layer is not drawn, a member\'s of an All-together folder included (#4554)', () => {
  const replaces = (g) => (g === 'Strap' ? ['Bug'] : []);
  assert.deepEqual(drawn(previewCompanions(input({ sceneOf: () => null, cue: b, replaces, liveCue: { Bug: 'o', Ticker: 'c' } }))), ['Ticker:c:up']);
  const folder = { mode: 'together', members: [a, b], blocked: false, step: null };
  assert.deepEqual(drawn(previewCompanions(input({ sceneOf: () => null, cue: a, folder, replaces, liveCue: { Bug: 'o', Ticker: 'c' } }))), ['Strap:b:takes', 'Ticker:c:up']);
});

test('with nothing PREVIEW can draw - a cue with no graphic, or no cue (preview-first mode before SPACE) - nothing is drawn behind', () => {
  assert.deepEqual(previewCompanions(input({ cue: clip, liveCue: { Score: 'a' } })), []);
  assert.deepEqual(previewCompanions(input({ cue: null, liveCue: { Score: 'a', Bug: 'o' } })), []);
  assert.deepEqual(previewCompanions(input({ cue: null, sceneOf: () => null, liveCue: { Score: 'a', Bug: 'o' } })), []);
  // An up graphic whose cue is not a native graphic PREVIEW can draw (a package) is not drawn.
  assert.deepEqual(previewCompanions(input({ cue: out, graphicOf: (x) => (x.id === 'a' ? null : x.graphic), liveCue: { Score: 'a' } })), []);
});

test('an All-together folder draws its other graphics with their own values, unless its Take would be refused', () => {
  const together = (extra = {}) => ({ mode: 'together', members: [b, clip, out], blocked: false, step: null, ...extra });
  const noScene = { sceneOf: () => null };
  assert.deepEqual(drawn(previewCompanions(input({ ...noScene, folder: together() }))), ['Bug:o:takes']);
  assert.deepEqual(previewCompanions(input({ ...noScene, folder: together({ blocked: true }) })), []);
  // Its first cue a clip: PREVIEW still draws the graphics its Take puts up, and no scene's.
  assert.deepEqual(drawn(previewCompanions(input({ cue: clip, folder: together({ members: [clip, b, out] }), liveCue: { Ticker: 'c' } }))), ['Strap:b:takes', 'Bug:o:takes']);
  // Outside a scene, what is up joins them on the ordinary output (#3626).
  assert.deepEqual(drawn(previewCompanions(input({ ...noScene, folder: together(), liveCue: { Ticker: 'c' } }))), ['Bug:o:takes', 'Ticker:c:up']);
  // Play through and One by one put one cue up.
  assert.deepEqual(previewCompanions(input({ ...noScene, folder: together({ mode: 'through' }) })), []);
  assert.deepEqual(previewCompanions(input({ ...noScene, folder: together({ mode: 'manual' }) })), []);
  // In a scene: its members first, then what is up of the scene and not replaced by them.
  assert.deepEqual(drawn(previewCompanions(input({ folder: together({ members: [b, a] }), liveCue: { Score: 'a2', Ticker: 'c' } }))), ['Score:a:takes', 'Ticker:c:up']);
});

test("a One-by-one step in a scene: what the step takes off is not drawn", () => {
  const step = { kind: 'take', cueId: 'b', off: ['a2'] };
  assert.deepEqual(drawn(previewCompanions(input({ folder: { mode: 'manual', members: [a2, b, c], blocked: false, step }, liveCue: { Score: 'a2', Ticker: 'c' } }))), ['Ticker:c:up']);
});

test('outside a scene, a One-by-one step still leaves out what it takes off', () => {
  const step = { kind: 'take', cueId: 'o', off: ['a2'] };
  assert.deepEqual(drawn(previewCompanions(input({ cue: out, sceneOf: () => null, folder: { mode: 'manual', members: [a2, out], blocked: false, step }, liveCue: { Score: 'a2', Ticker: 'c' } }))), ['Ticker:c:up']);
});

test('the overlap warning names each graphic behind whose painted box shares pixels with the cue, placed by its look', () => {
  const band = { paint: { x: 100, y: 850, w: 1720, h: 150 } };
  const sponsor = { graphic: 'Sponsor', paint: { x: 1600, y: 900, w: 250, h: 120 } };
  const clock = { graphic: 'Clock', paint: { x: 40, y: 40, w: 200, h: 80 } };
  assert.deepEqual(overlapNames(band, [sponsor, clock]), ['Sponsor']);
  assert.deepEqual(overlapNames(band, [clock]), []);
  // Not measured yet, on either side: no warning, never a guess.
  assert.deepEqual(overlapNames(band, [{ graphic: 'Score', paint: null }]), []);
  assert.deepEqual(overlapNames({ paint: null }, [sponsor]), []);
  assert.deepEqual(overlapNames(null, [sponsor]), []);
  // Edges that only touch share no pixel.
  assert.deepEqual(overlapNames({ paint: { x: 0, y: 0, w: 100, h: 100 } }, [{ graphic: 'T', paint: { x: 100, y: 0, w: 50, h: 50 } }]), []);
  // The clock moved down by its look lands on the band; the band moved up clears the sponsor.
  assert.deepEqual(overlapNames(band, [{ ...clock, frame: { dx: 0, dy: 800, s: 1, ox: 0, oy: 0 } }]), ['Clock']);
  assert.deepEqual(overlapNames({ ...band, frame: { dx: 0, dy: -700, s: 1, ox: 0, oy: 0 } }, [sponsor]), []);
  // Scaled about its origin: a half-size sponsor anchored bottom right pulls clear of the band.
  assert.deepEqual(overlapNames({ paint: { x: 100, y: 850, w: 1400, h: 100 } }, [{ ...sponsor, frame: { dx: 0, dy: 0, s: 0.5, ox: 1850, oy: 1020 } }]), []);
});
