// guards: src/model/obsScenes.ts, src/model/shows.ts, src/model/teamShowMerge.ts, src/control/sceneReady.ts
//
// SHARED COLLECTIONS AND ROLES ON THE RECORD (docs/work-specs/obs-scene-operations/spec.md AC-7, AC-8
// "The role", and "Compatibility"): the Shared mark on a scene folder and the role on a scene-owned
// pool graphic are additive optional fields. Marking moves no graphic and touches no copy, a team
// merge keeps both sides' marks and roles, a record from before reads as unshared and all base, and
// the published scene entry carries both while an old reader still reads id, name and graphics.
// Pure, in Node, with the record's own writers over a stand-in localStorage.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { obsScenesOf, sceneRoleOf, sceneSnapshot, separateSceneGraphics, sceneCopyId } = await import('../src/model/obsScenes.ts');
const { loadShows, setFolderObsShared, setGraphicSceneRole, addGraphicToShow, addOscCue, addHttpCue, addPlayoutItems, addShowCue, newGraphicCueIntoRefusal } = await import('../src/model/shows.ts');
const { readObsScenes } = await import('../src/model/obsScenes.ts');
const { mergeTeamShow } = await import('../src/model/teamShowMerge.ts');

const pool = (id, name, extra = {}) => ({ id, name, type: 'lowerThird', savedAt: 't0', template: { name, fields: [] }, layer: 20, ...extra });
const cue = (id, sourceId, folderId) => ({ id, sourceId, label: id, values: { f0: id }, ...(folderId ? { folderId } : {}) });

/** Desk and Score are scenes; the lower third is in Desk and, as its own copy, in Score (an old copy
 *  made before this phase). The production's own picture graphic is in both, never copied. Plain is
 *  no scene. */
function production(over = {}) {
  return {
    id: 'p1',
    name: 'Finals',
    version: 2,
    updatedAt: '2026-12-01T00:00:00.000Z',
    obsScenes: true,
    graphics: [pool('lt', 'Lower third'), pool(sceneCopyId('lt', 'score', 0), 'Lower third · Score', { sceneCopyOf: 'lt' }), pool('clock', 'Clock'), pool('own', 'Pictures', { type: 'picture' })],
    folders: [
      { id: 'desk', name: 'Desk', mode: 'manual', obsScene: true },
      { id: 'score', name: 'Score', mode: 'manual', obsScene: true },
      { id: 'plain', name: 'Plain', mode: 'manual' },
    ],
    cues: [cue('d1', 'lt', 'desk'), cue('dp', 'own', 'desk'), cue('s1', sceneCopyId('lt', 'score', 0), 'score'), cue('s2', 'clock', 'score'), cue('sp', 'own', 'score'), cue('p1', 'lt', 'plain')],
    ...over,
  };
}

function withStore(records, run) {
  const old = globalThis.localStorage;
  const stored = new Map([['spx-gfx-shows', JSON.stringify(records)]]);
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
  try {
    return run(stored);
  } finally {
    globalThis.localStorage = old;
  }
}

const read = () => loadShows().find((s) => s.id === 'p1');

test('AC-7: the Shared mark is one optional field on a scene folder; nothing else of the record moves, and unmarking is the reverse', () =>
  withStore([production()], () => {
    const before = read();
    assert.equal(setFolderObsShared('p1', 'score', true).error, null);
    const marked = read();
    assert.equal(marked.folders.find((f) => f.id === 'score').obsShared, true);
    // Same graphics (the old copy included), same cues and ids, same other folders.
    assert.deepEqual(marked.graphics, before.graphics);
    assert.deepEqual(marked.cues, before.cues);
    assert.deepEqual(marked.folders.filter((f) => f.id !== 'score'), before.folders.filter((f) => f.id !== 'score'));
    assert.deepEqual(obsScenesOf(marked).map((s) => ({ id: s.id, graphics: s.graphics, shared: s.shared })), [
      { id: 'desk', graphics: ['Lower third', 'Pictures'], shared: undefined },
      { id: 'score', graphics: ['Lower third · Score', 'Clock', 'Pictures'], shared: true },
    ]);
    // Separation reads the marked record as it read the unmarked one: no copy is made or undone.
    const again = structuredClone(marked);
    assert.equal(separateSceneGraphics(again, sceneSnapshot(before), { freeLayer: () => 30 }), false);
    // Only a scene can be shared; marking twice writes nothing.
    assert.equal(setFolderObsShared('p1', 'plain', true).error, null);
    assert.equal(read().folders.find((f) => f.id === 'plain').obsShared, undefined);
    setFolderObsShared('p1', 'score', false);
    assert.deepEqual(read().folders, before.folders);
  }));

test('AC-8: a missing role is base; on demand is stored on the pool graphic and base is stored as nothing', () =>
  withStore([production()], () => {
    assert.equal(sceneRoleOf(read().graphics[2]), 'base');
    assert.equal(sceneRoleOf({ sceneRole: 'sometimes' }), 'base', 'a value this build does not know is base');
    setGraphicSceneRole('p1', 'clock', 'on-demand');
    assert.equal(read().graphics[2].sceneRole, 'on-demand');
    assert.deepEqual(obsScenesOf(read()).find((s) => s.id === 'score').onDemand, ['Clock']);
    setGraphicSceneRole('p1', 'clock', 'base');
    assert.equal('sceneRole' in read().graphics[2], false);
    const unstamped = (record) => {
      const copy = { ...record };
      delete copy.updatedAt;
      return copy;
    };
    assert.deepEqual(unstamped(read()), unstamped(production()), 'back to the record as it was');
  }));

test('Compatibility: a record from before reads unshared and all base, and its scenes publish exactly as before', () => {
  const old = production();
  assert.deepEqual(obsScenesOf(old), [
    { id: 'desk', name: 'Desk', graphics: ['Lower third', 'Pictures'] },
    { id: 'score', name: 'Score', graphics: ['Lower third · Score', 'Clock', 'Pictures'] },
  ]);
  assert.equal(JSON.stringify(obsScenesOf(old)), '[{"id":"desk","name":"Desk","graphics":["Lower third","Pictures"]},{"id":"score","name":"Score","graphics":["Lower third · Score","Clock","Pictures"]}]');
});

test('Compatibility: the published scene entry carries the mark and the roles; an old reader still reads id, name and graphics', () => {
  const show = production();
  show.folders[1].obsShared = true;
  show.graphics[2].sceneRole = 'on-demand';
  const published = JSON.parse(JSON.stringify(obsScenesOf(show)));
  assert.deepEqual(readObsScenes(published), [
    { id: 'desk', name: 'Desk', graphics: ['Lower third', 'Pictures'] },
    { id: 'score', name: 'Score', graphics: ['Lower third · Score', 'Clock', 'Pictures'], shared: true, onDemand: ['Clock'] },
  ]);
  // The reader before this phase, word for word (hostedControl.ts at main before phase 3).
  const oldReader = (value) => value.map((s) => ({ id: s.id, name: s.name, graphics: [...s.graphics] }));
  assert.deepEqual(oldReader(published), obsScenesOf(production()));
  // Malformed optional fields are dropped, never the scene.
  assert.deepEqual(readObsScenes([{ id: 'x', name: 'X', graphics: ['A'], shared: 'yes', onDemand: ['A', 'Nope', 3] }]), [{ id: 'x', name: 'X', graphics: ['A'], onDemand: ['A'] }]);
});

test('a team merge keeps one side\'s Shared mark and the other side\'s role', () => {
  const base = production();
  const mine = structuredClone(base);
  mine.folders[1].obsShared = true;
  const theirs = structuredClone(base);
  theirs.graphics[2].sceneRole = 'on-demand';
  const merged = mergeTeamShow(base, mine, theirs, '2026-12-10T00:00:00.000Z');
  assert.deepEqual(merged.lost, []);
  assert.equal(merged.doc.folders.find((f) => f.id === 'score').obsShared, true);
  assert.equal(merged.doc.graphics.find((g) => g.id === 'clock').sceneRole, 'on-demand');
  assert.deepEqual(obsScenesOf(merged.doc).find((s) => s.id === 'score'), { id: 'score', name: 'Score', graphics: ['Lower third · Score', 'Clock', 'Pictures'], shared: true, onDemand: ['Clock'] });
});

test('old copies: a scene copy keeps its own role, and marking a scene with copies leaves them and the own picture graphic as they are', () => {
  const show = production();
  // The original is on demand in Desk; Score's old copy stays base until someone says otherwise.
  show.graphics[0].sceneRole = 'on-demand';
  assert.deepEqual(obsScenesOf(show).map((s) => s.onDemand ?? []), [['Lower third'], []]);
  const before = structuredClone(show);
  show.folders[0].obsShared = true;
  show.folders[1].obsShared = true;
  assert.equal(separateSceneGraphics(show, sceneSnapshot(before), { freeLayer: () => 30 }), false);
  assert.deepEqual(show.graphics, before.graphics);
  assert.deepEqual(show.cues, before.cues);
});

test('AC-8: adding an on-demand graphic to its production again keeps its role, as it keeps its id and layer', () =>
  withStore([production()], () => {
    setGraphicSceneRole('p1', 'clock', 'on-demand');
    const result = addGraphicToShow('p1', { name: 'Clock', type: 'lowerThird', fields: [], html: '<div>new</div>' });
    assert.equal(result.error, null);
    const clock = read().graphics.find((g) => g.name === 'Clock');
    assert.equal(clock.template.html, '<div>new</div>', 'the new design is in');
    assert.deepEqual([clock.id, clock.sceneRole], ['clock', 'on-demand']);
  }));

test('#3394: an add with a folder held lands its cue last in that folder, in the same write, and is refused where a drop is', () =>
  withStore([production({
    folders: [
      ...production().folders,
      { id: 'reel', name: 'Reel', mode: 'through', empty: true },
      { id: 'later', name: 'Later', mode: 'manual', obsScene: true, empty: true },
    ],
  })], (stored) => {
    // A new graphic into a scene: in it, its only user, so no copy; the published scene names it.
    assert.equal(addGraphicToShow('p1', { name: 'Strap', type: 'lowerThird', fields: [] }, { into: 'score' }).error, null);
    const strap = read().graphics.find((g) => g.name === 'Strap');
    assert.deepEqual(read().cues.filter((c) => c.folderId === 'score').map((c) => c.sourceId), [sceneCopyId('lt', 'score', 0), 'clock', 'own', strap.id]);
    assert.equal(read().graphics.some((g) => g.sceneCopyOf === strap.id), false);
    assert.ok(obsScenesOf(read()).find((s) => s.id === 'score').graphics.includes('Strap'));
    // Into a folder made empty: it takes its first cue and loses the mark.
    const osc = addOscCue('p1', '', undefined, 'later');
    assert.equal(osc.error, null);
    assert.equal(read().cues.find((c) => c.id === osc.cueId).folderId, 'later');
    assert.equal(read().folders.find((f) => f.id === 'later').empty, undefined);
    // A Play-through folder refuses a graphic, an OSC and an HTTP cue, as a drop does, and nothing is written.
    const before = stored.get('spx-gfx-shows');
    assert.match(addGraphicToShow('p1', { name: 'Bug', type: 'lowerThird', fields: [] }, { into: 'reel' }).error, /plays clips and audio files only/);
    const refused = addHttpCue('p1', undefined, 'reel');
    assert.match(refused.error, /plays clips and audio files only/);
    // What the page draws from a refused add is the record as it was.
    assert.equal(refused.shows.find((s) => s.id === 'p1').cues.length, read().cues.length);
    assert.match(addOscCue('p1', '', undefined, 'reel').error, /plays clips and audio files only/);
    // A folder gone meanwhile is said as such.
    assert.equal(addHttpCue('p1', undefined, 'gone').error, 'That folder is no longer in the rundown.');
    assert.equal(stored.get('spx-gfx-shows'), before);
    // With no folder held an add appends at the end, in none, as before.
    const http = addHttpCue('p1');
    assert.equal(read().cues.at(-1).id, http.cueId);
    assert.equal(read().cues.at(-1).folderId, undefined);
  }));

test('#3398: every + Add door lands in the held folder - clips and audio last in a Play-through one, in their order - and one a drop would refuse writes nothing', () =>
  withStore([production({
    folders: [...production().folders, { id: 'reel', name: 'Reel', mode: 'through', empty: true }],
  })], (stored) => {
    const clip = (name, mediaKind = 'movie', extra = {}) => ({ adapter: 'casparcg', kind: 'media', channel: 2, name, mediaKind, ...extra });
    const inReel = () => read().cues.filter((c) => c.folderId === 'reel').map((c) => c.label);
    // CasparCG files and Audio / effect: one batch, last in the held folder, in the order picked.
    const first = addPlayoutItems('p1', [clip('OPEN'), clip('STING', 'audio')], { into: 'reel' });
    assert.equal(first.error, null);
    assert.deepEqual(inReel(), ['OPEN', 'STING']);
    assert.equal(read().folders.find((f) => f.id === 'reel').empty, undefined);
    // A second add goes after them; a file already in the pool reuses its entry and still lands.
    assert.equal(addPlayoutItems('p1', [clip('CLOSE'), clip('OPEN')], { into: 'reel' }).error, null);
    assert.deepEqual(inReel(), ['OPEN', 'STING', 'CLOSE', 'OPEN']);
    assert.equal(read().playoutItems.filter((i) => i.name === 'OPEN').length, 1);
    // What the folder refuses as a drop it refuses as an add, in the drop's words, and the whole
    // batch with it: nothing of the record moves.
    const before = stored.get('spx-gfx-shows');
    const refusals = [
      [[clip('OPEN'), clip('LOGO', 'still')], /LOGO is a still, which never ends, and a folder that plays through plays clips and audio files only\./],
      [[{ adapter: 'casparcg', kind: 'template', channel: 2, name: 'STRAP' }], /STRAP is a server template, and a folder that plays through/],
      [[{ adapter: 'vmix', kind: 'media', name: 'Clip.mp4', mediaKind: 'movie' }], /Clip\.mp4 plays on the vMix player NoaCG Clips, and this folder plays on CasparCG\./],
      [[{ adapter: 'obs', kind: 'template', name: 'Cam', obs: { scene: 'Desk', source: 'Cam' } }], /Cam is a server template/],
    ];
    for (const [batch, why] of refusals) {
      const result = addPlayoutItems('p1', batch, { into: 'reel' });
      assert.match(result.error, why);
      assert.deepEqual(result.cueIds, []);
      assert.equal(stored.get('spx-gfx-shows'), before);
    }
    assert.equal(addPlayoutItems('p1', [clip('GONE')], { into: 'nowhere' }).error, 'That folder is no longer in the rundown.');
    assert.equal(addShowCue('p1', 'clock', undefined, undefined, 'reel').error, 'Clock is a graphic, and a folder that plays through plays clips and audio files only.');
    // Upload image asks before its first write, in the words a picture cue's drop would hear.
    assert.equal(newGraphicCueIntoRefusal('p1', 'reel', 'Photo 1'), 'Photo 1 is a graphic, and a folder that plays through plays clips and audio files only.');
    assert.equal(newGraphicCueIntoRefusal('p1', 'score', 'Photo 1'), null);
    assert.equal(stored.get('spx-gfx-shows'), before);
    // From OBS into a held scene folder, and Cue on selected graphic into a plain one: last in each.
    const obs = addPlayoutItems('p1', [{ adapter: 'obs', kind: 'template', name: 'Cam', obs: { scene: 'Score', source: 'Cam' } }], { into: 'score' });
    assert.equal(obs.error, null);
    assert.equal(read().cues.filter((c) => c.folderId === 'score').at(-1).id, obs.cueIds[0]);
    const again = addShowCue('p1', 'lt', undefined, 'd1', 'plain');
    assert.equal(again.error, null);
    assert.equal(read().cues.filter((c) => c.folderId === 'plain').at(-1).id, again.cueId);
    // No folder held: the end of the rundown, in none, as before.
    const loose = addPlayoutItems('p1', [clip('LOOSE')]);
    assert.equal(read().cues.at(-1).id, loose.cueIds[0]);
    assert.equal(read().cues.at(-1).folderId, undefined);
  }));

const { setCueAlsoInScene, setFolderObsScene, alsoInRefusal } = await import('../src/model/shows.ts');

test('obs-overlay-default AC-4, D8: "Also in" is one optional list on the cue that survives save and reload; no copy; unmarking a scene ends it', () =>
  withStore([production()], () => {
    const graphics = read().graphics.map((g) => g.id);
    assert.equal(setCueAlsoInScene('p1', 'd1', 'score', true).error, null);
    const saved = read();
    assert.deepEqual(saved.cues.find((c) => c.id === 'd1').alsoIn, ['score']);
    assert.deepEqual(saved.graphics.map((g) => g.id), graphics, 'no pool graphic is made');
    assert.ok(obsScenesOf(saved).find((s) => s.id === 'score').graphics.includes('Lower third'));
    // Refused: its own home, a plain folder, a cue in no scene.
    assert.match(alsoInRefusal(saved, 'd1', 'desk'), /lives in that scene/);
    assert.match(alsoInRefusal(saved, 'd1', 'plain'), /not an OBS scene/);
    assert.match(alsoInRefusal(saved, 'p1', 'score'), /not in an OBS scene/);
    assert.notEqual(setCueAlsoInScene('p1', 'p1', 'score', true).error, null);
    // Out of it again: the field goes, and the record reads as before.
    setCueAlsoInScene('p1', 'd1', 'score', false);
    assert.equal('alsoIn' in read().cues.find((c) => c.id === 'd1'), false);
    // Unmarking Score ends memberships in it; marking it again brings none back.
    setCueAlsoInScene('p1', 'd1', 'score', true);
    setFolderObsScene('p1', 'score', false);
    setFolderObsScene('p1', 'score', true);
    assert.equal('alsoIn' in read().cues.find((c) => c.id === 'd1'), false);
    // Unmarking its home ends its further ones too.
    setCueAlsoInScene('p1', 'd1', 'score', true);
    setFolderObsScene('p1', 'desk', false);
    assert.equal('alsoIn' in read().cues.find((c) => c.id === 'd1'), false);
  }));

test('obs-overlay-default AC-4: a team merge keeps one side\'s "Also in" beside the other side\'s edit; a record without it reads as before', () => {
  const base = production();
  const mine = structuredClone(base);
  mine.cues.find((c) => c.id === 'd1').alsoIn = ['score'];
  const theirs = structuredClone(base);
  theirs.cues.find((c) => c.id === 's2').label = 'Game clock';
  const merged = mergeTeamShow(base, mine, theirs, '2026-12-15T00:00:00.000Z');
  assert.deepEqual(merged.lost, []);
  assert.deepEqual(merged.doc.cues.find((c) => c.id === 'd1').alsoIn, ['score']);
  assert.equal(merged.doc.cues.find((c) => c.id === 's2').label, 'Game clock');
  assert.deepEqual(obsScenesOf(merged.doc).find((s) => s.id === 'score').graphics, ['Lower third', 'Lower third · Score', 'Clock', 'Pictures']);
});

test('obs-overlay-default AC-6, D7: Ready counts the cue in each of its scenes, names the others it would change, and confirms when any is on Program', async () => {
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const show = production();
  show.cues.find((c) => c.id === 'd1').alsoIn = ['score'];
  const scenes = obsScenesOf(show);
  const views = (positions, liveCue = {}) => sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map(positions), air: { liveCue, tookAt: {} } });
  // Nothing on: Score's Ready takes the lower third, which Desk shows too.
  const off = views([['desk', 'program'], ['score', 'preview']]);
  assert.ok(off.get('score').steps.some((s) => s.graphic === 'Lower third'));
  assert.deepEqual(off.get('score').others, ['Desk']);
  assert.equal(off.get('score').confirm, true, 'Desk is on Program');
  assert.equal(views([['desk', 'hidden'], ['score', 'preview']]).get('score').confirm, false);
  assert.notEqual(views([['desk', 'hidden'], ['score', 'preview']]).get('score').key, off.get('score').key, 'a cut of Desk voids a confirm');
  // On already: Score's Ready leaves it, and names nobody.
  const on = views([['desk', 'program'], ['score', 'preview']], { 'Lower third': 'd1', Clock: 's2', Pictures: 'dp', 'Lower third · Score': 's1' });
  assert.deepEqual(on.get('score').steps, []);
  assert.equal(on.get('score').others, undefined);
  // A record without it: a step of Score's own graphics names nobody, as before.
  const plain = obsScenesOf(production());
  assert.equal(sceneReadyViews({ scenes: plain, published: plain, productionPublished: true, positions: new Map(), air: { liveCue: { Pictures: 'dp' }, tookAt: {} } }).get('score').others, undefined);
});

test('obs-overlay-default AC-4, D8: a scene left with only a cue that is also in it stays, as an empty scene; a cue moved out of its scene loses its further ones for good', async () => {
  const { moveCueIntoFolder } = await import('../src/model/shows.ts');
  const record = {
    ...production(),
    graphics: [pool('lt', 'Lower third'), pool('clock', 'Clock')],
    folders: [
      { id: 'desk', name: 'Desk', mode: 'manual', obsScene: true },
      { id: 'game', name: 'Game', mode: 'manual', obsScene: true },
      { id: 'plain', name: 'Plain', mode: 'manual' },
    ],
    cues: [cue('d1', 'lt', 'desk'), cue('g1', 'clock', 'game'), cue('x', 'clock', 'plain')],
  };
  withStore([record], () => {
    setCueAlsoInScene('p1', 'd1', 'game', true);
    // Game's own cue leaves: the scene stays, holding the Desk cue that is also in it.
    assert.equal(moveCueIntoFolder('p1', 'g1', 'plain').error, null);
    assert.deepEqual(obsScenesOf(read()).map((s) => [s.id, s.graphics]), [['desk', ['Lower third']], ['game', ['Lower third']]]);
    // The cue leaves its scene: its further scene goes with the write, and coming back brings none.
    moveCueIntoFolder('p1', 'd1', 'plain');
    assert.equal('alsoIn' in read().cues.find((c) => c.id === 'd1'), false);
    moveCueIntoFolder('p1', 'd1', 'desk');
    assert.deepEqual(obsScenesOf(read()).find((s) => s.id === 'game').graphics, []);
  });
});

test('obs-overlay-default AC-6, D7: Ready names a scene whose link still carries the graphic, though "Also in" was unticked and not published yet', async () => {
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const show = production();
  show.cues.find((c) => c.id === 'd1').alsoIn = ['score'];
  const published = obsScenesOf(show);
  // Unticked here, not published: Score's link still draws the lower third.
  delete show.cues.find((c) => c.id === 'd1').alsoIn;
  const saved = obsScenesOf(show);
  const view = sceneReadyViews({ scenes: saved, published, productionPublished: true, positions: new Map([['desk', 'preview'], ['score', 'program']]), air: { liveCue: { Pictures: 'dp' }, tookAt: {} } }).get('desk');
  assert.deepEqual(view.steps, [{ action: 'take', graphic: 'Lower third' }]);
  assert.deepEqual(view.others, ['Score']);
  assert.equal(view.confirm, true, 'Score is on Program and its link would show the Take');
});

test('obs-overlay-default AC-4: a team merge in which each side removes one of a scene\'s own cues keeps the scene while another scene\'s cue is also in it', () => {
  const base = {
    ...production(),
    graphics: [pool('lt', 'Lower third'), pool('clock', 'Clock')],
    folders: [
      { id: 'desk', name: 'Desk', mode: 'manual', obsScene: true },
      { id: 'game', name: 'Game', mode: 'manual', obsScene: true },
    ],
    cues: [{ ...cue('d1', 'lt', 'desk'), alsoIn: ['game'] }, cue('g1', 'clock', 'game'), cue('g2', 'clock', 'game')],
  };
  const mine = structuredClone(base);
  mine.cues = mine.cues.filter((c) => c.id !== 'g1');
  const theirs = structuredClone(base);
  theirs.cues = theirs.cues.filter((c) => c.id !== 'g2');
  const merged = mergeTeamShow(base, mine, theirs, '2026-12-15T00:00:00.000Z').doc;
  assert.ok(merged.folders.some((f) => f.id === 'game'), 'the scene stays');
  assert.deepEqual(obsScenesOf(merged).map((s) => [s.id, s.graphics]), [['desk', ['Lower third']], ['game', ['Lower third']]]);
});

test('obs-overlay-default D8: "Also in" added on one side and the scene unmarked on the other merge to no membership; a scene marked again never brings an old one back', () => {
  const base = {
    ...production(),
    graphics: [pool('lt', 'Lower third'), pool('clock', 'Clock')],
    folders: [
      { id: 'desk', name: 'Desk', mode: 'manual', obsScene: true },
      { id: 'game', name: 'Game', mode: 'manual', obsScene: true },
    ],
    cues: [cue('d1', 'lt', 'desk'), cue('g1', 'clock', 'game')],
  };
  const mine = structuredClone(base);
  mine.cues[0].alsoIn = ['game'];
  const theirs = structuredClone(base);
  delete theirs.folders.find((f) => f.id === 'game').obsScene;
  const merged = mergeTeamShow(base, mine, theirs, '2026-12-15T00:00:00.000Z').doc;
  assert.equal('alsoIn' in merged.cues.find((c) => c.id === 'd1'), false, 'Game is no scene: the membership ends with the merge');
  // Still a scene on both sides: the membership stays.
  const kept = mergeTeamShow(base, mine, structuredClone(base), '2026-12-15T00:00:00.000Z').doc;
  assert.deepEqual(kept.cues.find((c) => c.id === 'd1').alsoIn, ['game']);
  // A record that came with a stale one (an older build unmarked Game and kept the field): marking
  // Game again starts it empty of further cues.
  const stale = structuredClone(theirs);
  stale.cues[0].alsoIn = ['game'];
  withStore([stale], () => {
    assert.equal(setFolderObsScene('p1', 'game', true).error, null);
    assert.equal('alsoIn' in read().cues.find((c) => c.id === 'd1'), false);
    assert.deepEqual(obsScenesOf(read()).find((s) => s.id === 'game').graphics, ['Clock']);
  });
});
