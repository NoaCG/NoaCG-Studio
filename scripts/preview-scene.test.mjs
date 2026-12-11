// guards: src/control/previewScene.ts
//
// WHAT PREVIEW DRAWS BESIDE ITS CUE (issue #3381), in Node: an OBS scene's graphics that are up,
// wherever their cues sit, and an All-together folder's other graphics; nothing anywhere else. The
// browser half (that PREVIEW draws them in playout's order) is e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { previewCompanions } = await import('../src/control/previewScene.ts');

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
  ...extra,
});
const drawn = (list) => list.map((x) => `${x.graphic}:${x.cue.id}:${x.live ? 'up' : 'takes'}`);

test('a cue of a scene graphic: the scene graphics that are up, with the cue that put each there', () => {
  assert.deepEqual(drawn(previewCompanions(input())), []);
  assert.deepEqual(drawn(previewCompanions(input({ liveCue: { Score: 'a2', Ticker: 'c', Bug: 'o' } }))), ['Score:a2:up', 'Ticker:c:up']);
  // Its own graphic up with another cue is replaced by the Take: not drawn twice.
  assert.deepEqual(drawn(previewCompanions(input({ cue: a, liveCue: { Score: 'a2', Ticker: 'c' } }))), ['Ticker:c:up']);
});

test('a cue outside every scene, a cue with no graphic, and no cue draw nothing beside it', () => {
  assert.deepEqual(previewCompanions(input({ cue: out, liveCue: { Score: 'a', Ticker: 'c' } })), []);
  assert.deepEqual(previewCompanions(input({ cue: clip, liveCue: { Score: 'a' } })), []);
  assert.deepEqual(previewCompanions(input({ cue: null, liveCue: { Score: 'a' } })), []);
});

test('an All-together folder draws its other graphics with their own values, unless its Take would be refused', () => {
  const together = (extra = {}) => ({ mode: 'together', members: [b, clip, out], blocked: false, step: null, ...extra });
  const noScene = { sceneOf: () => null };
  assert.deepEqual(drawn(previewCompanions(input({ ...noScene, folder: together() }))), ['Bug:o:takes']);
  assert.deepEqual(previewCompanions(input({ ...noScene, folder: together({ blocked: true }) })), []);
  // Its first cue a clip: PREVIEW still draws the graphics its Take puts up, and no scene's.
  assert.deepEqual(drawn(previewCompanions(input({ cue: clip, folder: together({ members: [clip, b, out] }), liveCue: { Ticker: 'c' } }))), ['Strap:b:takes', 'Bug:o:takes']);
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
