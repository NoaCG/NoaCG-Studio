// guards: src/control/sceneJoin.ts, src/model/obsScenes.ts
//
// A GRAPHIC THAT JOINS AN OBS SCENE GOES ON AIR (#2489; docs/work-specs/obs-scenes/spec.md
// Behaviour "Scenes"): which graphics a publish brought into a scene, and the Take that follows
// once the scene's open links hold that publish. Amended by docs/work-specs/obs-scene-operations
// AC-8 and D10 (the last three tests): an on-demand graphic is never joined, and a join into a scene
// on Program is held. A graphic already up is still taken again ("up or not" below): that re-Take
// has a recorded reason, so the spec's "left alone" rule is reopened in its Phase notes. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { joinedScenes, sceneCuesOf, obsScenesOf } = await import('../src/model/obsScenes.ts');
const { takeJoined, sceneLinksHold, airMark, sceneOnProgram, holdJoin, HELD_ON_PROGRAM, JOIN_WAIT_MS } = await import('../src/control/sceneJoin.ts');

const pool = (id, name) => ({ id, name, template: {} });
const cue = (id, sourceId, folderId) => ({ id, sourceId, label: id, values: {}, ...(folderId ? { folderId } : {}) });

function production(over = {}) {
  return {
    obsScenes: true,
    graphics: ['A1', 'A2', 'B1', 'Hand'].map((n) => pool(`p-${n}`, n)),
    folders: [
      { id: 'scA', name: 'Gameplay', mode: 'manual', obsScene: true },
      { id: 'scB', name: 'Desk', mode: 'manual', obsScene: true },
      { id: 'plain', name: 'Plain', mode: 'manual' },
    ],
    cues: [cue('a1', 'p-A1', 'scA'), cue('a1b', 'p-A1', 'scA'), cue('a2', 'p-A2', 'scA'), cue('b1', 'p-B1', 'scB'), cue('h', 'p-Hand', 'plain')],
    ...over,
  };
}

test('a publish joins only the graphics a scene did not name in the row it replaced', () => {
  const show = production();
  const before = [{ id: 'scA', name: 'Gameplay', graphics: ['A1'] }];
  assert.deepEqual(joinedScenes(before, obsScenesOf(show)), [
    { scene: 'scA', graphic: 'A2' },
    { scene: 'scB', graphic: 'B1' },
  ]);
  // Published as it stands: nothing joins at the next publish, so a graphic taken out stays out.
  assert.deepEqual(joinedScenes(obsScenesOf(show), obsScenesOf(show)), []);
  // A graphic that moves to another scene joins that scene.
  const moved = production({ cues: [cue('a1', 'p-A1', 'scB'), cue('a2', 'p-A2', 'scA'), cue('b1', 'p-B1', 'scB')] });
  assert.deepEqual(joinedScenes(obsScenesOf(show), obsScenesOf(moved)), [{ scene: 'scB', graphic: 'A1' }]);
});

test('the first publish of a production with scenes joins every scene graphic; with the switch off none', () => {
  assert.deepEqual(joinedScenes([], obsScenesOf(production())).map((j) => j.graphic), ['A1', 'A2', 'B1']);
  assert.deepEqual(joinedScenes([], obsScenesOf(production({ obsScenes: undefined }))), []);
});

test('the cue a join takes is the scene\'s first cue of the graphic as the record is now', () => {
  const ids = (show, joins) => sceneCuesOf(show, joins).map((c) => c?.id ?? null);
  const joins = [{ scene: 'scA', graphic: 'A1' }, { scene: 'scB', graphic: 'B1' }, { scene: 'scB', graphic: 'A1' }];
  // Moved out of the scene since the publish, or the switch turned off: nothing to take.
  assert.deepEqual(ids(production(), joins), ['a1', 'b1', null]);
  assert.deepEqual(ids(production({ obsScenes: undefined }), joins), [null, null, null]);
});

const link = (scene, ready) => ({ kind: 'output', scene: { id: scene, known: true }, ...(ready ? { ready } : {}) });
const ready = (n, chg) => ({ n: 1, of: 1, v: { n, h: 'h' }, is: [], ...(chg ? { chg: { s: 'preparing', v: { n: chg, h: 'h2' }, of: 1, n: 0 } } : {}) });

test('a scene link holds a publish once it reports that version, or is preparing it', () => {
  const scenes = new Set(['scA']);
  assert.equal(sceneLinksHold([link('scA', ready(4))], scenes, 5), false);
  assert.equal(sceneLinksHold([link('scA')], scenes, 5), false);
  assert.equal(sceneLinksHold([link('scA', ready(5))], scenes, 5), true);
  assert.equal(sceneLinksHold([link('scA', ready(4, 5))], scenes, 5), true);
  // Another scene's link, the ordinary link and an operator never hold it back.
  assert.equal(sceneLinksHold([link('scB', ready(1)), { kind: 'output', ready: ready(1) }, { kind: 'operator' }], scenes, 5), true);
});

function clockIo(entries, initial = production()) {
  let record = initial;
  let refuseB1 = false;
  const air = {};
  let t = 0;
  const taken = [];
  const failures = [];
  const held = [];
  const io = {
    published: () => true,
    entries: () => entries(t),
    record: () => record,
    setRecord: (next) => {
      record = next;
    },
    take: async (cue) => {
      if (cue.id === 'h') throw new Error('typed data refused');
      if (cue.id === 'b1' && refuseB1) return 'B1: refused by its gate';
      taken.push({ cue: cue.id, at: t });
      return null;
    },
    refuseB1: () => {
      refuseB1 = true;
    },
    airOf: (g) => air[g] ?? '',
    setAir: (g, cue) => {
      air[g] = cue;
    },
    failed: (list) => failures.push(list.map((f) => `${f.join.graphic}: ${f.error.message}`).join('; ')),
    hold: (h) => held.push(h),
    live: () => true,
    now: () => t,
    wait: async (ms) => {
      t += ms;
    },
  };
  return { io, taken, failures, held };
}

test('the Take waits for the scene link to read the publish, then takes each joined graphic, up or not', async () => {
  // The link reads publish 7 after 3 s: before that it would read the Take past (OS1a R6).
  const { io, taken } = clockIo((t) => [link('scA', ready(t >= 3000 ? 7 : 6))]);
  await takeJoined(io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }], 7);
  assert.deepEqual(taken, [{ cue: 'a1', at: 3000 }, { cue: 'a2', at: 3000 }]);
});

test('a link that never reads the publish delays the Take by the bound only', async () => {
  const { io, taken } = clockIo(() => [link('scA', ready(6))]);
  await takeJoined(io, [{ scene: 'scA', graphic: 'A2' }], 7);
  assert.deepEqual(taken, [{ cue: 'a2', at: JOIN_WAIT_MS }]);
});

test('no link open: the Take goes at once; one that throws is said and the others still go; a page gone takes nothing', async () => {
  // Hand is in a scene here, and its Take throws.
  const withHand = production({ cues: [cue('h', 'p-Hand', 'scA'), cue('a2', 'p-A2', 'scA')] });
  const open = clockIo(() => [], withHand);
  await takeJoined(open.io, [{ scene: 'scA', graphic: 'Hand' }, { scene: 'scA', graphic: 'A2' }, { scene: 'scB', graphic: 'Gone' }], 7);
  assert.deepEqual(open.taken, [{ cue: 'a2', at: 0 }]);
  assert.deepEqual(open.failures, ['Hand: typed data refused']);
  const gone = clockIo(() => [link('scA', ready(6))]);
  gone.io.live = () => false;
  await takeJoined(gone.io, [{ scene: 'scA', graphic: 'A2' }], 7);
  assert.deepEqual(gone.taken, []);
});

test('a first publish: the Take waits for the page to send to the published log, and never goes unpublished', async () => {
  // The page renders its new slug 40 ms after the publish lands.
  const late = clockIo(() => []);
  late.io.published = () => late.io.now() >= 40;
  await takeJoined(late.io, [{ scene: 'scA', graphic: 'A2' }], 1);
  assert.deepEqual(late.taken, [{ cue: 'a2', at: 250 }]);
  // It never does: nothing is sent, and the page says so.
  const never = clockIo(() => []);
  never.io.published = () => false;
  await takeJoined(never.io, [{ scene: 'scA', graphic: 'A2' }], 1);
  assert.deepEqual(never.taken, []);
  assert.deepEqual(never.failures, ['A2: the page did not take the publish in time']);
  // Several joins: one note names them all.
  const both = clockIo(() => []);
  both.io.published = () => false;
  await takeJoined(both.io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }], 1);
  assert.deepEqual(both.failures, ['A1: the page did not take the publish in time; A2: the page did not take the publish in time']);
});

test('each Take reads the scenes again: a graphic out of its scene, or the switch off, by then is not taken', async () => {
  const run = clockIo(() => []);
  const take = run.io.take;
  run.io.take = async (cue) => {
    const answer = await take(cue);
    // While the first Take is sent, the operator turns the OBS scenes switch off.
    run.io.setRecord(production({ obsScenes: undefined }));
    return answer;
  };
  await takeJoined(run.io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }], 1);
  assert.deepEqual(run.taken, [{ cue: 'a1', at: 0 }]);
});

test('a Take or Out of a graphic after the publish is the operator\'s word: its join is not sent over it', async () => {
  // A link reads the publish at 3 s; meanwhile the operator takes A1 out (it was up elsewhere) and
  // takes A2 by hand. Only B1, which nobody touched, is taken by the join.
  const show = production();
  const run = clockIo((t) => [link('scA', ready(t >= 3000 ? 7 : 6))], show);
  run.io.setAir('A1', 'a1');
  const wait = run.io.wait;
  run.io.wait = async (ms) => {
    await wait(ms);
    if (run.io.now() === 1000) {
      run.io.setAir('A1', null);
      run.io.setAir('A2', 'a2');
    }
  };
  await takeJoined(run.io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }, { scene: 'scB', graphic: 'B1' }], 7);
  assert.deepEqual(run.taken, [{ cue: 'b1', at: 3000 }]);
});

test('a refused Take is a failure like a thrown one, and one note names them all', async () => {
  const run = clockIo(() => [], production({ cues: [cue('h', 'p-Hand', 'scA'), cue('a2', 'p-A2', 'scA'), cue('b1', 'p-B1', 'scB')] }));
  run.io.refuseB1();
  await takeJoined(run.io, [{ scene: 'scA', graphic: 'Hand' }, { scene: 'scA', graphic: 'A2' }, { scene: 'scB', graphic: 'B1' }], 1);
  assert.deepEqual(run.taken, [{ cue: 'a2', at: 0 }]);
  assert.deepEqual(run.failures, ['Hand: typed data refused; B1: B1: refused by its gate']);
});

test('the air mark moves with every Take or Out of the graphic, a re-Take of the same cue included, and not with others', () => {
  const at = (liveCue, tookAt) => ({ liveCue, tookAt });
  const up = at({ A1: 'a1' }, { A1: 4 });
  assert.notEqual(airMark(up, 'A1'), airMark(at({ A1: 'a1' }, { A1: 9 }), 'A1'), 'a re-Take of the same cue');
  assert.notEqual(airMark(up, 'A1'), airMark(at({}, { A1: 4 }), 'A1'), 'an Out');
  assert.notEqual(airMark(up, 'A1'), airMark(at({ A1: 'a1' }, { A1: 6 }), 'A1'), 'an Out and a Take back to it');
  assert.equal(airMark(up, 'A1'), airMark(at({ A1: 'a1', B1: 'b1' }, { A1: 4, B1: 7 }), 'A1'), 'another graphic taken');
  assert.equal(airMark(at({}, undefined), 'A1'), airMark(at({}, {}), 'A1'), 'never taken');
});

// ── obs-scene-operations AC-8 and D10: the amended join ──────────────────────────────────────────

const at = (scene, obs, n = 7) => ({ kind: 'output', scene: { id: scene, known: true, ...(obs ? { obs } : {}) }, ready: ready(n) });

test('AC-8: an on-demand graphic is never joined; its role is read when the Take would go', async () => {
  const show = production();
  show.graphics.find((g) => g.name === 'A2').sceneRole = 'on-demand';
  const run = clockIo((t) => [link('scA', ready(t >= 1000 ? 7 : 6))], show);
  // While the join waits, the operator makes B1 on demand too.
  const wait = run.io.wait;
  run.io.wait = async (ms) => {
    await wait(ms);
    if (run.io.now() === 500) {
      const next = structuredClone(show);
      next.graphics.find((g) => g.name === 'B1').sceneRole = 'on-demand';
      run.io.setRecord(next);
    }
  };
  await takeJoined(run.io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }, { scene: 'scB', graphic: 'B1' }], 7);
  assert.deepEqual(run.taken, [{ cue: 'a1', at: 1000 }]);
  assert.deepEqual(run.failures, [], 'not joining an on-demand graphic is no failure');
});

test('D10: a join into a scene whose link reports Program when it would go is held and said; other scenes still join', async () => {
  // Desk is on Preview as the publish lands and OBS cuts it to Program while the link reads it.
  const run = clockIo((t) => [at('scA', 'hidden', t >= 2000 ? 7 : 6), at('scB', t >= 1000 ? 'program' : 'preview', t >= 2000 ? 7 : 6)]);
  await takeJoined(run.io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scB', graphic: 'B1' }], 7);
  assert.deepEqual(run.taken, [{ cue: 'a1', at: 2000 }]);
  assert.deepEqual(run.failures, [`B1: ${HELD_ON_PROGRAM}`]);
  run.io.setAir('B1', 'x');
  assert.deepEqual(run.held, [{ scene: 'scB', graphic: 'B1', mark: '' }], 'held with its air then, for the scene Ready');
  // Preview or hidden, or no link at all, holds nothing.
  const quiet = clockIo(() => [at('scB', 'preview')]);
  await takeJoined(quiet.io, [{ scene: 'scB', graphic: 'B1' }], 7);
  assert.deepEqual(quiet.taken, [{ cue: 'b1', at: 0 }]);
});

test('D10: Program is read at each Take: a cut to the scene between two joins holds the second', async () => {
  let program = false;
  const run = clockIo(() => [at('scA', program ? 'program' : 'preview')]);
  const take = run.io.take;
  run.io.take = async (cue) => {
    const answer = await take(cue);
    program = true;
    return answer;
  };
  await takeJoined(run.io, [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }], 7);
  assert.deepEqual(run.taken, [{ cue: 'a1', at: 0 }]);
  assert.deepEqual(run.failures, [`A2: ${HELD_ON_PROGRAM}`]);
  assert.equal(sceneOnProgram([at('scA', 'program'), { kind: 'operator' }], 'scB'), false, 'another scene on Program holds nothing');
});

test('the held joins: one per scene and graphic, the newest kept, and those whose graphic air moved since dropped', () => {
  const air = { A1: 'c1@3', A2: 'c2@4' };
  const airOf = (g) => air[g] ?? '';
  let held = holdJoin([], { scene: 'scA', graphic: 'A1', mark: 'c1@3' }, airOf);
  held = holdJoin(held, { scene: 'scA', graphic: 'A2', mark: 'c2@4' }, airOf);
  held = holdJoin(held, { scene: 'scA', graphic: 'A1', mark: 'c1@3' }, airOf);
  assert.deepEqual(held.map((h) => h.graphic), ['A2', 'A1'], 'one entry per scene and graphic');
  air.A2 = 'c2@5';
  held = holdJoin(held, { scene: 'scB', graphic: 'A1', mark: 'c1@3' }, airOf);
  assert.deepEqual(held.map((h) => `${h.scene}/${h.graphic}`), ['scA/A1', 'scB/A1'], 'A2 was taken again by someone: nothing left to hold');
});

test('obs-overlay-default AC-6, D7: a cue in two scenes joins once, and is held while any of its scenes is on Program', async () => {
  // A1's cue lives in Gameplay and is also in Desk: put in Desk, the publish joins Desk only.
  const also = production({ cues: [cue('a1', 'p-A1', 'scA'), cue('b1', 'p-B1', 'scB')].map((c) => (c.id === 'a1' ? { ...c, alsoIn: ['scB'] } : c)) });
  assert.deepEqual(joinedScenes(obsScenesOf(production({ cues: [cue('a1', 'p-A1', 'scA'), cue('b1', 'p-B1', 'scB')] })), obsScenesOf(also)), [{ scene: 'scB', graphic: 'A1' }]);
  assert.equal(sceneCuesOf(also, [{ scene: 'scB', graphic: 'A1' }])[0].id, 'a1', 'the same cue in both scenes');
  // Gameplay, its home, is on Program: the Take would show there too, so it is held for Desk's Ready.
  const held = clockIo(() => [at('scA', 'program'), at('scB', 'preview')], also);
  await takeJoined(held.io, [{ scene: 'scB', graphic: 'A1' }], 7);
  assert.deepEqual(held.taken, []);
  assert.deepEqual(held.held, [{ scene: 'scB', graphic: 'A1', mark: '' }]);
  // Neither on Program: one Take, even when the publish joined it to two scenes at once.
  const three = production({
    folders: [...production().folders, { id: 'scC', name: 'Wide', mode: 'manual', obsScene: true }],
    cues: [{ ...cue('a1', 'p-A1', 'scA'), alsoIn: ['scB', 'scC'] }, cue('b1', 'p-B1', 'scB'), cue('c1', 'p-B1', 'scC')],
  });
  const once = clockIo(() => [at('scB', 'preview'), at('scC', 'hidden')], three);
  once.io.take = async (c) => {
    once.taken.push({ cue: c.id });
    once.io.setAir('A1', `${c.id}@1`);
    return null;
  };
  await takeJoined(once.io, [{ scene: 'scB', graphic: 'A1' }, { scene: 'scC', graphic: 'A1' }], 7);
  assert.deepEqual(once.taken, [{ cue: 'a1' }]);
});

test('a cue only for a press is never what a join takes: the next one is, and with only such cues none', async () => {
  const marked = (id, of) => ({ ...cue(id, of, 'scA'), onlyPressed: true });
  const show = production({ cues: [marked('a1', 'p-A1'), cue('a1b', 'p-A1', 'scA'), marked('a2', 'p-A2')] });
  const joins = [{ scene: 'scA', graphic: 'A1' }, { scene: 'scA', graphic: 'A2' }];
  assert.deepEqual(sceneCuesOf(show, joins).map((c) => c?.id ?? null), ['a1b', null]);
  assert.deepEqual(obsScenesOf(show)[0].onlyPressed, ['A2']);
  assert.equal(obsScenesOf(production())[0].onlyPressed, undefined, 'a scene without one is written as before');
  const { io, taken, failures } = clockIo(() => [], show);
  await takeJoined(io, joins, 7);
  assert.deepEqual([taken.map((t) => t.cue), failures.filter(Boolean)], [['a1b'], []]);
});
