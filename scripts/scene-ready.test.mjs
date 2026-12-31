// guards: src/control/sceneReady.ts, src/control/sceneJoin.ts
//
// A SCENE'S READY LOOK (docs/work-specs/obs-scene-operations/spec.md AC-8, D3): the difference
// between a scene's state and its ready look, the words its button says, the second press a scene on
// Program or at an unknown position needs, the confirm any change makes void, and the commands sent
// one by one, each reporting on its own and none retried. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { readyDiff, readyWords, readyNeedsConfirm, readyKey, liveArm, readyPress, readyView, sendReady } = await import('../src/control/sceneReady.ts');
const { airMark } = await import('../src/control/sceneJoin.ts');

const scene = ['Score', 'Clock', 'Sponsor', 'Promo'];
const onDemand = new Set(['Sponsor', 'Promo']);

test('the difference: a Take for each base graphic that is off, an Out for each on-demand one that is on, nothing for one already right', () => {
  // Score on, Clock off; Sponsor on, Promo off.
  assert.deepEqual(readyDiff(scene, onDemand, { Score: 'c1', Sponsor: 'c3', Promo: null }), [
    { action: 'take', graphic: 'Clock' },
    { action: 'out', graphic: 'Sponsor' },
  ]);
  // Already ready: nothing, so no button.
  assert.deepEqual(readyDiff(scene, onDemand, { Score: 'c1', Clock: 'c2' }), []);
  // No role stored (D4): every graphic is base.
  assert.deepEqual(readyDiff(['Score', 'Clock'], new Set(), {}).map((s) => s.action), ['take', 'take']);
  // Graphics of no scene (a server cue's channel, another scene's graphic) are not in the list.
  assert.deepEqual(readyDiff(['Score'], new Set(), { Elsewhere: 'x', Score: 'c1' }), []);
});

test('the button says what it will do', () => {
  assert.equal(readyWords([{ action: 'take', graphic: 'A' }, { action: 'take', graphic: 'B' }, { action: 'out', graphic: 'C' }]), 'Take 2, Out 1');
  assert.equal(readyWords([{ action: 'out', graphic: 'C' }]), 'Out 1');
  assert.equal(readyWords([{ action: 'take', graphic: 'A' }]), 'Take 1');
});

test('D3: Program and an unknown position need a second press; Preview and Hidden do not; unpublished never', () => {
  for (const obs of ['program', 'unknown', null]) assert.equal(readyNeedsConfirm(obs, true), true, String(obs));
  for (const obs of ['preview', 'hidden']) assert.equal(readyNeedsConfirm(obs, true), false, obs);
  assert.equal(readyNeedsConfirm('program', false), false);
});

test('a confirm stands for exactly its list: a change of the scene, its air or its position voids it', () => {
  const steps = readyDiff(scene, onDemand, { Score: 'c1', Sponsor: 'c3' });
  const air = { liveCue: { Score: 'c1', Sponsor: 'c3' }, tookAt: { Score: 1, Sponsor: 2 } };
  const marks = (a) => scene.map((g) => airMark(a, g));
  const key = readyKey('desk', steps, 'program', marks(air));
  // First press arms; the same key confirms and sends.
  assert.equal(readyPress(null, 'desk', key, steps, true), 'arm');
  const arm = { scene: 'desk', key };
  assert.equal(readyPress(arm, 'desk', key, steps, true), 'send');
  // OBS cuts away and back: another position is another key, so the confirm is void.
  assert.equal(liveArm(arm, 'desk', readyKey('desk', steps, 'preview', marks(air))), null);
  // Someone re-takes Score (same cue, same list): its air moved, so the confirm is void.
  const retaken = { ...air, tookAt: { ...air.tookAt, Score: 9 } };
  const voidKey = readyKey('desk', steps, 'program', marks(retaken));
  assert.notEqual(voidKey, key);
  assert.equal(readyPress(arm, 'desk', voidKey, steps, true), 'arm', 'a press on a void confirm asks again with the new list');
  // The scene changed: Promo became base, so the list grew.
  const grown = readyDiff(scene, new Set(['Sponsor']), air.liveCue);
  assert.notEqual(readyKey('desk', grown, 'program', marks(air)), key);
  // Another scene's arm confirms nothing here; no difference offers nothing.
  assert.equal(readyPress({ scene: 'other', key }, 'desk', key, steps, true), 'arm');
  assert.equal(readyPress(arm, 'desk', key, [], true), 'none');
  // Where no confirm is needed, one press sends.
  assert.equal(readyPress(null, 'desk', key, steps, false), 'send');
});

test('each command reports on its own: a refused one stops nothing else and is not sent again, and one with no answer ends the list', async () => {
  const sent = [];
  const steps = [{ action: 'take', graphic: 'A' }, { action: 'take', graphic: 'B' }, { action: 'out', graphic: 'C' }, { action: 'take', graphic: 'D' }];
  const { failed, rest } = await sendReady(
    {
      live: () => true,
      stopped: () => false,
      send: async (step) => {
        sent.push(step.graphic);
        if (step.graphic === 'B') return { ok: false, note: 'B: refused by its gate' };
        if (step.graphic === 'C') throw new Error('the network is gone');
        return { ok: true, note: null };
      },
    },
    steps,
  );
  assert.deepEqual(sent, ['A', 'B', 'C'], 'each sent once, in order, none retried');
  assert.deepEqual(failed.map((f) => `${f.step.graphic}: ${f.note}`), ['B: B: refused by its gate', 'C: the network is gone']);
  assert.deepEqual(rest.map((x) => x.graphic), ['D'], 'nobody knows what became of C');
  // The page goes away: nothing more is sent.
  const after = [];
  let live = true;
  await sendReady({ live: () => live, stopped: () => false, send: async (s) => { after.push(s.graphic); live = false; return { ok: true, note: null }; } }, steps);
  assert.deepEqual(after, ['A']);
});

test('a Ready dropped without a connection, left unanswered or stopped sends nothing more of its list, and names what was not sent (#4830 L11)', async () => {
  const { sendSceneReady } = await import('../src/control/sceneReady.ts');
  const graphics = ['A', 'B', 'C'];
  const record = { obsScenes: true, folders: [{ id: 'desk', name: 'Desk', mode: 'manual', obsScene: true }], graphics: graphics.map((name) => ({ id: name, name })), cues: graphics.map((g) => ({ id: g, sourceId: g, label: g, values: {}, folderId: 'desk' })) };
  const view = readyView('desk', graphics, new Set(['C']), { C: 'C' }, 'hidden', true, []);
  const run = async (answers, stopAfter = Infinity) => {
    const sent = [];
    const note = await sendSceneReady({
      view: () => view,
      record: () => record,
      cueOnAir: (graphic) => record.cues.find((c) => c.id === graphic),
      press: async (cue) => (sent.push(cue.id), answers[cue.id] ?? { ok: true, note: null }),
      live: () => true,
      stops: () => (sent.length >= stopAfter ? 1 : 0),
    }, { id: 'desk', name: 'Desk' }, view.key);
    return [sent.join(''), note];
  };
  const down = { ok: false, note: 'down.', dropped: true };
  assert.deepEqual(await run({}), ['ABC', null]);
  assert.deepEqual(await run({ A: down }), ['A', 'Ready in Desk: Take A (down.). The rest was not sent: Take B, Out C.']);
  assert.deepEqual(await run({ A: { ok: false, note: 'refused' }, B: { ok: false, note: 'may have.', uncertain: true } }), ['AB', 'Ready in Desk: Take A (refused), Take B (may have.). The rest was not sent: Out C.']);
  assert.deepEqual(await run({ C: down }), ['ABC', 'Ready in Desk: Out C (down.)']);
  assert.deepEqual(await run({ A: { ok: true, note: 'Promo may still be up.', dropped: true } }), ['A', 'Ready in Desk: Take A (Promo may still be up.). The rest was not sent: Take B, Out C.']);
  // Stop sending or All out, while a command is out or just after it: Ready adds nothing to their words.
  assert.deepEqual(await run({}, 1), ['A', null]);
  assert.deepEqual(await run({ B: { ok: false, note: 'sending stopped' } }, 2), ['AB', null]);
});

test('Ready acts on what the link carries: the published scene\'s graphics still saved in it, every saved one unpublished, none while unknown', async () => {
  const { readyGraphics, readyView } = await import('../src/control/sceneReady.ts');
  const saved = { id: 'desk', graphics: ['Score', 'Clock', 'New'] };
  const published = [{ id: 'desk', graphics: ['Gone', 'Score', 'Clock'] }];
  assert.deepEqual(readyGraphics(saved, published, true), ['Score', 'Clock']);
  assert.equal(readyGraphics(saved, null, true), null, 'the published scenes are not known: no Ready on a guess');
  assert.equal(readyGraphics(saved, [], true), null, 'a scene the published output does not carry yet');
  assert.deepEqual(readyGraphics(saved, null, false), ['Score', 'Clock', 'New']);
  const view = readyView('desk', ['Score', 'Clock'], new Set(), { Score: 'c1' }, 'hidden', true, ['c1@1', '@0']);
  assert.deepEqual([view.words, view.confirm, view.steps.length], ['Take 1', false, 1]);
  assert.equal(readyView('desk', ['Score'], new Set(), { Score: 'c1' }, 'program', true, ['c1@1']).words, '', 'ready: nothing to offer');
});

test('every scene\'s Ready from the air part: positions, air marks, unknown scenes left out, and the multiview\'s words', async () => {
  const { sceneReadyViews, notReadyWords } = await import('../src/control/sceneReady.ts');
  const scenes = [
    { id: 'desk', graphics: ['Score', 'Promo'], onDemand: ['Promo'] },
    { id: 'game', graphics: ['Bug'] },
    { id: 'new', graphics: ['Fresh'] },
  ];
  const published = [{ id: 'desk', graphics: ['Score', 'Promo'] }, { id: 'game', graphics: ['Bug'] }];
  const air = { liveCue: { Promo: 'c2', Bug: 'c3' }, tookAt: { Promo: 7, Bug: 9 } };
  const views = sceneReadyViews({ scenes, published, productionPublished: true, positions: new Map([['desk', 'program'], ['game', 'hidden']]), air });
  assert.deepEqual([...views.keys()], ['desk', 'game'], 'a scene not published yet has no Ready');
  const desk = views.get('desk');
  assert.deepEqual([desk.words, desk.confirm], ['Take 1, Out 1', true]);
  assert.equal(desk.key, readyKey('desk', desk.steps, 'program', [airMark(air, 'Score'), airMark(air, 'Promo')]));
  assert.equal(views.get('game').words, '');
  assert.deepEqual([...notReadyWords(views)], [['desk', 'Take 1, Out 1']]);
});

test('sending a scene\'s Ready: refused whole when the scene changed, the join\'s cue for a Take and the cue on air for an Out, and one note naming what failed', async () => {
  const { sendSceneReady, readyView } = await import('../src/control/sceneReady.ts');
  const record = {
    obsScenes: true,
    folders: [{ id: 'desk', name: 'Desk', mode: 'manual', obsScene: true }],
    graphics: [{ id: 'g1', name: 'Score' }, { id: 'g2', name: 'Promo', sceneRole: 'on-demand' }],
    cues: [
      { id: 'c-out', sourceId: 'g1', label: 'Score outside', values: {} },
      { id: 'c-score', sourceId: 'g1', label: 'Score', values: {}, folderId: 'desk' },
      { id: 'c-promo', sourceId: 'g2', label: 'Promo', values: {}, folderId: 'desk' },
    ],
  };
  const view = readyView('desk', ['Score', 'Promo'], new Set(['Promo']), { Promo: 'c-promo' }, 'hidden', true, []);
  const pressed = [];
  let reads = 0;
  const io = (over = {}) => ({
    view: () => view,
    record: () => (reads++, record),
    cueOnAir: (graphic) => record.cues.find((c) => c.id === { Promo: 'c-promo' }[graphic]) ?? null,
    press: async (cue, action, retake) => (pressed.push(`${action} ${cue.id}${retake ? ' again' : ''}`), action === 'out' ? { ok: false, note: 'refused' } : { ok: true, note: null }),
    live: () => true,
    stops: () => 0,
    ...over,
  });
  const scene = { id: 'desk', name: 'Desk' };
  assert.equal(await sendSceneReady(io(), scene, 'an older key'), 'Ready in Desk was not sent: the scene changed. Check the new list and press again.');
  assert.deepEqual(pressed, [], 'nothing is sent when the scene changed');
  assert.equal(await sendSceneReady(io(), scene, view.key), 'Ready in Desk: Out Promo (refused)');
  assert.deepEqual(pressed, ['take c-score', 'out c-promo'], 'the Take is the scene\'s own cue, the Out the cue on air');
  assert.equal(reads, 1, 'the record is read for the Take only');
  pressed.length = 0;
  assert.equal(await sendSceneReady(io({ record: () => undefined }), scene, view.key), 'Ready in Desk: Take Score (its cue is no longer in the scene), Out Promo (refused)');
  assert.deepEqual(pressed, ['out c-promo']);
});

test('a join its scene held on Program: Ready takes the graphic again though it is on air, until anyone moves its air', async () => {
  const { sceneReadyViews, sendSceneReady } = await import('../src/control/sceneReady.ts');
  const scenes = [{ id: 'desk', graphics: ['Score', 'Clock'] }, { id: 'game', graphics: ['Score'] }];
  const air = { liveCue: { Score: 'c-score', Clock: 'c-clock' }, tookAt: { Score: 4, Clock: 2 } };
  const held = [{ scene: 'desk', graphic: 'Score', mark: airMark(air, 'Score') }];
  const views = (a) => sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map([['desk', 'program']]), air: a, held });
  const desk = views(air).get('desk');
  assert.deepEqual(desk.steps, [{ action: 'take', graphic: 'Score', retake: true }]);
  assert.deepEqual([desk.words, desk.confirm], ['Take 1', true], 'on Program: a confirm first');
  assert.equal(views(air).get('game').words, '', 'only the scene that held it');
  // The operator, or anyone, takes it again: the scene is ready.
  assert.equal(views({ ...air, tookAt: { ...air.tookAt, Score: 5 } }).get('desk').words, '');
  // Sent as a meant re-Take of the scene's own cue.
  const record = {
    obsScenes: true,
    folders: [{ id: 'desk', name: 'Desk', mode: 'manual', obsScene: true }],
    graphics: [{ id: 'g1', name: 'Score' }],
    cues: [{ id: 'c-score', sourceId: 'g1', label: 'Score', values: {}, folderId: 'desk' }],
  };
  const pressed = [];
  const note = await sendSceneReady(
    {
      view: () => desk,
      record: () => record,
      cueOnAir: () => null,
      press: async (cue, action, retake) => (pressed.push(`${action} ${cue.id}${retake ? ' again' : ''}`), { ok: true, note: null }),
      live: () => true,
      stops: () => 0,
    },
    { id: 'desk', name: 'Desk' },
    desk.key,
  );
  assert.equal(note, null);
  assert.deepEqual(pressed, ['take c-score again']);
});

test('a layer holds one graphic: Ready asks for one base graphic per layer, and never swaps them (#4554)', async () => {
  const layers = { A: 5, B: 5, Promo: 5, Clock: 12 };
  const diff = (onAir, retake = []) => readyDiff(['A', 'B', 'Promo', 'Clock'], new Set(['Promo']), onAir, new Set(retake), (g) => layers[g] ?? null).map((s) => `${s.action} ${s.graphic}${s.retake ? ' again' : ''}`);
  assert.deepEqual(diff({}), ['take A', 'take Clock'], 'the first of the two');
  assert.deepEqual(diff({ B: 'b', Clock: 'c' }), [], 'either of them is enough');
  assert.deepEqual(diff({ A: 'a', B: 'b', Clock: 'c' }), [], 'both up from before: left alone');
  assert.deepEqual(diff({ A: 'a', B: 'b', Clock: 'c' }, ['A', 'B']), ['take A again'], 'held joins: one Take per layer');
  assert.deepEqual(diff({ A: 'a', Clock: 'c' }, ['B']), ['take B'], 'a held join that is not up replaces what is');
  assert.deepEqual(diff({ Promo: 'p', Clock: 'c' }), ['take A', 'out Promo']);
  // That Take replaces the on-demand graphic, so the Out left in the list is done, not failed.
  const { sceneReadyViews, sendSceneReady } = await import('../src/control/sceneReady.ts');
  const scenes = [{ id: 'desk', graphics: ['A', 'Promo'], onDemand: ['Promo'] }];
  const air = { liveCue: { Promo: 'c-promo' }, tookAt: {} };
  const view = () => sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map(), air, layerOf: (g) => layers[g] }).get('desk');
  const pressed = [];
  const record = { obsScenes: true, folders: [{ id: 'desk', name: 'Desk', mode: 'manual', obsScene: true }], graphics: [{ id: 'g1', name: 'A' }], cues: [{ id: 'c-a', sourceId: 'g1', label: 'A', values: {}, folderId: 'desk' }] };
  const note = await sendSceneReady({
    view,
    record: () => record,
    cueOnAir: (graphic) => (air.liveCue[graphic] ? { id: air.liveCue[graphic], label: graphic } : null),
    press: async (cue, action) => { pressed.push(`${action} ${cue.id}`); air.liveCue = { A: 'c-a' }; return { ok: true, note: null }; },
    live: () => true,
    stops: () => 0,
  }, { id: 'desk', name: 'Desk' }, view().key);
  assert.deepEqual([note, pressed, view().words], [null, ['take c-a'], '']);
});

test('two joins one publish put on one layer, both held: one Ready settles the scene, and a hand Take since stands over a held join (#4554)', async () => {
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const scenes = [{ id: 'desk', graphics: ['A', 'B'] }];
  const off = { liveCue: {}, tookAt: {} };
  const held = ['A', 'B'].map((graphic) => ({ scene: 'desk', graphic, mark: airMark(off, graphic), mates: [{ graphic: graphic === 'A' ? 'B' : 'A', mark: airMark(off, graphic === 'A' ? 'B' : 'A') }] }));
  const steps = (air, joins = held) => sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map(), air, held: joins, layerOf: () => 5 }).get('desk').steps.map((s) => `${s.action} ${s.graphic}`);
  assert.deepEqual(steps(off), ['take A']);
  assert.deepEqual(steps({ liveCue: { A: 'a' }, tookAt: { A: 1 } }), [], 'Ready took A: settled');
  assert.deepEqual(steps({ liveCue: {}, tookAt: { A: 2 } }), ['take B'], 'A taken and off again: the held join is still owed');
  // A was up already when B was held: Ready still puts B over it, as the hold said.
  const up = { liveCue: { A: 'a' }, tookAt: { A: 1 } };
  const one = [{ scene: 'desk', graphic: 'B', mark: airMark(up, 'B'), mates: [{ graphic: 'A', mark: airMark(up, 'A') }] }];
  assert.deepEqual(steps(up, one), ['take B']);
  assert.deepEqual(steps({ liveCue: { A: 'a' }, tookAt: { A: 5 } }, one), [], 'A taken by hand since');
});

test('a Take on the same layer number in another OBS scene leaves a held join owed (#4554)', async () => {
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const scenes = [{ id: 'desk', graphics: ['B', 'D'], onDemand: ['D'] }, { id: 'wide', graphics: ['C'] }];
  const up = { liveCue: { B: 'b' }, tookAt: { B: 1 } };
  const held = [{ scene: 'desk', graphic: 'B', mark: airMark(up, 'B'), mates: ['C', 'D', 'E'].map((graphic) => ({ graphic, mark: airMark(up, graphic) })) }];
  const steps = (air) => sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map(), air, held, layerOf: () => 5 }).get('desk').steps.map((s) => `${s.action} ${s.graphic}`);
  assert.deepEqual(steps(up), ['take B']);
  assert.deepEqual(steps({ liveCue: { B: 'b', C: 'c' }, tookAt: { B: 1, C: 2 } }), ['take B'], 'C is in scene wide');
  assert.deepEqual(steps({ liveCue: { B: 'b', E: 'e' }, tookAt: { B: 1, E: 2 } }), ['take B'], 'E is in no scene');
  assert.ok(steps({ liveCue: { B: 'b', D: 'd' }, tookAt: { B: 1, D: 2 } }).includes('take B'), 'D is on demand');
});

test('#4878: a command a later press took the place of is no failure, and the rest of the Ready goes', async () => {
  const steps = [{ action: 'take', graphic: 'A' }, { action: 'take', graphic: 'B' }];
  const sent = [];
  const done = await sendReady({ live: () => true, stopped: () => false, send: async (s) => (sent.push(s.graphic), s.graphic === 'A' ? { ok: false, note: 'A later press replaced it.', replaced: true } : { ok: true, note: null }) }, steps);
  assert.deepEqual([sent, done], [['A', 'B'], { failed: [], rest: [] }]);
});

test('a Ready that would take our own sample name asks for its confirm, bound to the names (#5073)', async () => {
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const scenes = [{ id: 'desk', graphics: ['Strap'] }];
  const views = (name) => sceneReadyViews({
    scenes, published: scenes, productionPublished: true, positions: new Map([['desk', 'hidden']]), air: { liveCue: {}, tookAt: {} },
    sampleOf: () => (name ? { cueId: 'a', name } : null),
  }).get('desk');
  assert.equal(views(null).confirm, false);
  assert.equal(views(null).samples, undefined);
  assert.equal(views('Alexandra Riva').confirm, true);
  assert.deepEqual(views('Alexandra Riva').samples, [{ cueId: 'a', name: 'Alexandra Riva' }]);
  assert.notEqual(views('Alexandra Riva').key, views('Marcus Chen').key);
  assert.notEqual(views('Alexandra Riva').key, views(null).key);
});

test('a Ready that would take a cue that asks first asks for its confirm, which names it', async () => {
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const scenes = [{ id: 'desk', graphics: ['Strap'] }];
  const view = (name) => sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map([['desk', 'hidden']]), air: { liveCue: {}, tookAt: {} }, asksOf: () => name }).get('desk');
  assert.deepEqual([view(null).confirm, view(null).asks], [false, undefined]);
  assert.deepEqual([view('Closing').confirm, view('Closing').asks], [true, ['Closing']]);
  assert.notEqual(view('Closing').key, view(null).key);
});

test('a graphic whose cues go only when pressed: Ready neither takes it nor clears it, and it holds no layer', async () => {
  const pressed = new Set(['Goal']);
  assert.deepEqual(readyDiff(['Goal', 'Score'], new Set(), {}, new Set(), () => 20, pressed), [{ action: 'take', graphic: 'Score' }]);
  assert.deepEqual(readyDiff(['Goal', 'Score'], new Set(['Goal']), { Goal: 'c1', Score: 'c2' }, new Set(), undefined, pressed), []);
  // A press put it up on a layer that a base graphic uses: nothing is taken over it, not even a held join.
  const sharing = (up, layer) => readyDiff(['Goal', 'Score'], new Set(), up, new Set(['Score']), layer, pressed).map((s) => s.graphic);
  assert.deepEqual([sharing({ Goal: 'c1' }, () => 20), sharing({ Goal: 'c1' }, (g) => (g === 'Goal' ? 21 : 20)), sharing({ Goal: 'c1' }, () => null)], [[], ['Score'], ['Score']]);
  const { sceneReadyViews } = await import('../src/control/sceneReady.ts');
  const { readObsScenes } = await import('../src/model/obsScenes.ts');
  // The multiview reads it from the published scenes; a name the scene does not hold is dropped.
  const scenes = readObsScenes([{ id: 'desk', name: 'Desk', graphics: ['Goal'], onlyPressed: ['Goal', 'Other'] }]);
  assert.deepEqual(scenes[0].onlyPressed, ['Goal']);
  assert.equal(sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map(), air: { liveCue: {}, tookAt: {} } }).get('desk').words, '');
});
