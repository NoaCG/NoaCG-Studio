// guards: src/control/sceneLayers.ts
//
// NO TAKE OUTS A GRAPHIC OF ANOTHER OBS SCENE (docs/work-specs/obs-scene-operations/spec.md AC-2):
// the rule alone. The sender's use of it (refused whole, nothing sent) is in
// scripts/graphic-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { sceneOfGraphics, crossSceneRefusal, crossSceneLayerMates } = await import('../src/control/sceneLayers.ts');
/** The first mate the sender would be refused over, as ./graphicVerbs.ts takes it. */
const crossScenePeer = (graphic, peers, sceneOf) => crossSceneLayerMates(graphic, peers, sceneOf)[0] ?? null;

const SCENES = [
  { id: 'desk', graphics: ['Strap · Desk', 'Pkg'] },
  { id: 'wide', graphics: ['Strap · Wide'] },
];
const of = sceneOfGraphics(SCENES);
const sceneOf = (g) => of.get(g) ?? null;

test('each scene graphic is read to its scene, and a graphic of no scene to none', () => {
  assert.equal(sceneOf('Pkg'), 'desk');
  assert.equal(sceneOf('Strap · Wide'), 'wide');
  assert.equal(sceneOf('Ticker'), null);
});

test('a Take of a scene graphic that would out a graphic of another scene, or of none, names it', () => {
  assert.equal(crossScenePeer('Pkg', ['Strap · Wide'], sceneOf), 'Strap · Wide');
  assert.equal(crossScenePeer('Pkg', ['Ticker'], sceneOf), 'Ticker');
  // The first such peer, in the order the layer lists them, after any of its own scene.
  assert.equal(crossScenePeer('Pkg', ['Strap · Desk', 'Ticker', 'Strap · Wide'], sceneOf), 'Ticker');
});

test('replacement inside one scene, a Take with nothing to out, and a graphic of no scene are left as they were', () => {
  assert.equal(crossScenePeer('Pkg', ['Strap · Desk'], sceneOf), null);
  assert.equal(crossScenePeer('Pkg', [], sceneOf), null);
  // AC-2 is about a Take of a scene graphic; a Take outside every scene keeps today's rule.
  assert.equal(crossScenePeer('Ticker', ['Pkg'], sceneOf), null);
  // A graphic is never its own peer.
  assert.equal(crossScenePeer('Pkg', ['Pkg'], sceneOf), null);
});

test('the refusal names the graphic and the shared layer', () => {
  const words = crossSceneRefusal('Desk bug', 'Strap · Wide', 3);
  assert.match(words, /^Desk bug was not taken/);
  assert.match(words, /Strap · Wide/);
  assert.match(words, /layer 3/);
  assert.match(crossSceneRefusal('Desk bug', 'Strap · Wide', null), /its layer/);
});

test('the rundown reads the same rule before air: the layer mates a Take would be refused over', () => {
  assert.deepEqual(crossSceneLayerMates('Pkg', ['Strap · Desk', 'Strap · Wide', 'Ticker'], sceneOf), ['Strap · Wide', 'Ticker']);
  assert.deepEqual(crossSceneLayerMates('Ticker', ['Pkg'], sceneOf), []);
});

test('obs-overlay-default AC-6, D7: a graphic in several scenes takes off only a mate whose every scene is one of its own', async () => {
  const { scenesOfGraphics } = await import('../src/control/sceneLayers.ts');
  const of = scenesOfGraphics([
    { id: 'desk', graphics: ['Score', 'Strap'] },
    { id: 'wide', graphics: ['Score', 'Wide strap'] },
    { id: 'close', graphics: ['Close strap'] },
  ]);
  assert.deepEqual(of.get('Score'), ['desk', 'wide']);
  const scenesOf = (g) => of.get(g) ?? null;
  // Score is in Desk and Wide: both mates are in one of them, so the Out is the Take's own.
  assert.deepEqual(crossSceneLayerMates('Score', ['Strap', 'Wide strap'], scenesOf), []);
  // A mate of a scene Score is not in, or of none, is refused.
  assert.deepEqual(crossSceneLayerMates('Score', ['Close strap', 'Ticker'], scenesOf), ['Close strap', 'Ticker']);
  // Strap is in Desk only: Score is also in Wide, where the Out of Score would show no button of Strap's.
  assert.deepEqual(crossSceneLayerMates('Strap', ['Score'], scenesOf), ['Score']);
});
