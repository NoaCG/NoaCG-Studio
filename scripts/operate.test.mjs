// guards: src/control/operate.ts
//
// OPERATE (components/home/Operate.tsx): which cues stand beside the pictures for the picked card.
// Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { rundownRuns, sceneBeside } = await import('../src/control/operate.ts');
const { PROGRAM_CARD } = await import('../src/control/multiview.ts');

const graphic = (name) => ({ id: `g-${name}`, name, template: {} });
const cue = (id, name, folderId) => ({ id, label: id, sourceId: `g-${name}`, values: {}, ...(folderId ? { folderId } : {}) });
const show = {
  id: 's',
  obsScenes: true,
  graphics: ['Desk name', 'Score', 'Bug'].map(graphic),
  folders: [{ id: 'desk', name: 'Desk', obsScene: true }, { id: 'game', name: 'Game', obsScene: true }],
  cues: [cue('anna', 'Desk name', 'desk'), cue('ben', 'Desk name', 'desk'), cue('score', 'Score', 'game'), cue('bug', 'Bug')],
};
const cards = [
  { id: 'desk', name: 'Desk', obs: 'program' },
  { id: 'game', name: 'Game', obs: 'preview' },
  { id: PROGRAM_CARD, name: 'Program', obs: null },
];
const ids = (scene) => scene.cues.map((c) => c.id);

test('the picked scene shows its own cues, and the first card stands until one is picked', () => {
  assert.deepEqual(ids(sceneBeside(show, cards, 'game')), ['score']);
  const first = sceneBeside(show, cards, null);
  assert.deepEqual([first.name, first.obs, ids(first)], ['Desk', 'program', ['anna', 'ben']]);
  assert.equal(sceneBeside(show, cards, 'deleted').id, 'desk', 'a scene that is gone falls back');
  // Opened, the page stands on the scene of the cue PREVIEW shows, so the two never disagree.
  assert.equal(sceneBeside(show, cards, null, 'score').id, 'game');
  assert.equal(sceneBeside(show, cards, null, 'bug').id, PROGRAM_CARD);
  assert.equal(sceneBeside(show, cards, 'desk', 'score').id, 'desk', 'a pick wins');
});

test('the Program card shows the graphic cues no scene has, so every graphic has a Take somewhere', () => {
  assert.deepEqual(ids(sceneBeside(show, cards, PROGRAM_CARD)), ['bug']);
  const all = cards.flatMap((c) => ids(sceneBeside(show, cards, c.id)));
  assert.deepEqual([...all].sort(), show.cues.map((c) => c.id).sort());
});

test('with no OBS scene, every graphic cue of the rundown', () => {
  assert.deepEqual(ids(sceneBeside(show, null, null)), ['anna', 'ben', 'score', 'bug']);
});

test('the rundown beside the pictures: every graphic cue in order, cut where the folder changes', () => {
  const runs = (s) => rundownRuns(s).map((r) => [r.folder, r.cues.map((c) => c.id)]);
  assert.deepEqual(runs(show), [['Desk', ['anna', 'ben']], ['Game', ['score']], [null, ['bug']]]);
  // A folder split by a loose cue shows twice, in its real order; a folder that is gone names nothing.
  const [anna, ben, score, bug] = show.cues;
  assert.deepEqual(runs({ ...show, cues: [anna, bug, ben, { ...score, folderId: 'gone' }] }), [['Desk', ['anna']], [null, ['bug']], ['Desk', ['ben']], [null, ['score']]]);
});
