// guards: src/control/removalRun.ts
//
// THE COURSE OF A DELETE: its Outs, its question and its write, in order, while the show moves on under it
// (issue #4924). What goes off air and the words are scripts/removal-air.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { partOut, removalRun, LAST_OUT_MS } = await import('../src/control/removalRun.ts');

const cue = (id, sourceId, label, extra = {}) => ({ id, sourceId, label, values: {}, ...extra });
const casparSlot = { adapter: 'casparcg', channel: 1, layer: 10 };
const obsSlot = { adapter: 'obs', scene: 'Break', source: 'Logo' };

/** A published show: a strap, a bug, a CasparCG clip on air and an OBS source on in a scene that is not on
 *  program. `log` holds what the delete did. `during` runs while an Out or a wait is under way. */
function show({ during = {}, fails = [], hang = false, more = [] } = {}) {
  const log = [];
  const state = {
    cues: [cue('strap-1', 'strap', 'Anna'), cue('bug-1', 'bug', 'Bug'), cue('clip-1', 'clip', 'Intro', { source: 'playout' }), cue('obs-1', 'obs', 'Break logo', { source: 'playout' }), ...more],
    items: [
      { id: 'clip', adapter: 'casparcg', kind: 'media', name: 'INTRO', layer: 10 },
      { id: 'obs', adapter: 'obs', kind: 'source', name: 'LOGO' },
    ],
    graphicNames: new Map([['strap', 'Strap'], ['bug', 'Bug']]),
    liveCue: {},
    onAir: { clip: { cueId: 'clip-1', slot: casparSlot }, obs: { cueId: 'obs-1', slot: obsSlot, offProgram: true } },
    takingGraphic: () => undefined,
    takingCue: () => false,
    known: true,
    published: true,
    practice: false,
  };
  let standing = null;
  const step = async (key) => { await null; during[key]?.(state); };
  const run = removalRun({
    showId: 's',
    air: () => ({ ...state }),
    out: async (l, part) => {
      const key = l.graphic ?? l.cue.id;
      // As the page does (`partOut`): a cue that stays and holds the graphic by now is left on.
      if (part && !part.leaving.includes(state.liveCue[l.graphic])) return log.push(`left on ${state.liveCue[l.graphic]}`) > 0;
      log.push(`out ${key}${part ? ` for ${part.row}` : ''}`);
      if (hang) return new Promise(() => {});
      await step(key);
      if (fails.includes(key)) return false;
      if (l.graphic) state.liveCue = { ...state.liveCue, [l.graphic]: undefined };
      else state.onAir = { ...state.onAir, [l.cue.sourceId]: undefined };
      return true;
    },
    wait: async (ms) => { log.push(`wait ${ms}`); await step('wait'); },
    ask: (next) => { standing = next; if (next) log.push(`ask ${next.leaves.map((l) => l.name)}`); },
    askLater: (next) => { if (standing) return; standing = next; log.push(`ask ${next.leaves.map((l) => l.name)}${next.missed ? ' missed' : ''}`); },
    write: async (removal, may) => {
      await step('write');
      if (!may()) return void log.push('held');
      log.push(`write ${removal.cueIds}`);
      state.cues = state.cues.filter((c) => !removal.cueIds.includes(c.id));
    },
  });
  return { log, state, run, standing: () => standing, stand: (ask) => { standing = ask; }, yes: () => run.confirm(standing) };
}
const both = { cueIds: ['clip-1', 'obs-1'] };

test('nothing on air: the write, and no question', async () => {
  const s = show();
  await s.run.remove({ cueIds: ['bug-1'] });
  assert.deepEqual(s.log, ['write bug-1']);
});

test('asked, answered, off air, then written', async () => {
  const s = show();
  await s.run.remove(both);
  assert.deepEqual(s.log, ['ask Intro'], 'the source no viewer sees is not named');
  await s.yes();
  assert.deepEqual(s.log, ['ask Intro', 'out clip-1', 'out obs-1', 'write clip-1,obs-1']);
  assert.equal(s.standing(), null);
});

test('an OBS scene that comes on program while the first Out is on its way is asked about, not taken off', async () => {
  const s = show({ during: { 'clip-1': (state) => { state.onAir = { ...state.onAir, obs: { cueId: 'obs-1', slot: obsSlot } }; } } });
  await s.run.remove(both);
  await s.yes();
  assert.deepEqual(s.log, ['ask Intro', 'out clip-1', 'wait 100', 'ask Break logo']);
  assert.equal(s.state.cues.length, 4, 'every cue stays until it is answered');
  await s.yes();
  assert.deepEqual(s.log.slice(4), ['out obs-1', 'write clip-1,obs-1']);
});

test('on program and off again before it was asked about: its Out still goes before the write', async () => {
  const s = show({ during: {
    'clip-1': (state) => { state.onAir = { ...state.onAir, obs: { cueId: 'obs-1', slot: obsSlot } }; },
    wait: (state) => { state.onAir = { ...state.onAir, obs: { cueId: 'obs-1', slot: obsSlot, offProgram: true } }; },
  } });
  await s.run.remove(both);
  await s.yes();
  assert.deepEqual(s.log, ['ask Intro', 'out clip-1', 'wait 100', 'out obs-1', 'write clip-1,obs-1']);
});

test('an Out that did not go through keeps the cue; "remove anyway" sends it once more and has a bound', async () => {
  const s = show({ fails: ['clip-1'] });
  await s.run.remove({ cueIds: ['clip-1'] });
  await s.yes();
  assert.deepEqual(s.log, ['ask Intro', 'out clip-1', 'ask Intro missed']);
  await s.yes();
  assert.deepEqual(s.log.slice(3, 4), ['out clip-1']);
  assert.equal(s.log.at(-1), 'write clip-1');

  const stuck = show({ hang: true });
  stuck.stand({ cueIds: ['clip-1'], showId: 's', leaves: [{ how: 'air', name: 'Intro', cue: stuck.state.cues[2] }], missed: true });
  await stuck.yes();
  assert.deepEqual(stuck.log, ['out clip-1', `wait ${LAST_OUT_MS}`, 'write clip-1']);
});

test('a Take while the write waited is asked about before anything is removed', async () => {
  let once = true;
  const s = show({ during: { write: (state) => { if (once) state.liveCue = { Bug: 'bug-1' }; once = false; } } });
  await s.run.remove({ cueIds: ['bug-1'] });
  assert.deepEqual(s.log, ['held', 'ask Bug']);
  await s.yes();
  assert.deepEqual(s.log.slice(2), ['out Bug', 'write bug-1']);
});

test('a question that comes after a wait never replaces another delete\'s', async () => {
  const other = { cueIds: ['strap-1'], showId: 's', leaves: [{ how: 'air', name: 'Anna', graphic: 'Strap' }] };
  const s = show({ during: { 'clip-1': () => s.stand(other) }, fails: ['clip-1'] });
  await s.run.remove({ cueIds: ['clip-1'] });
  await s.yes();
  assert.equal(s.standing(), other);
  assert.ok(s.state.cues.some((c) => c.id === 'clip-1'));
});

test('a cue added to a graphic while its delete waits is not taken with it unasked', async () => {
  const added = cue('strap-2', 'strap', 'Ben');
  const whole = { cueIds: [], sourceId: 'strap' };
  const add = (state) => { if (!state.cues.includes(added)) state.cues = [...state.cues, added]; };
  // During the Out the question was answered for, and while the write waits with nothing on air at all.
  for (const [during, before] of [[{ Strap: add }, ['ask Anna', 'out Strap']], [{ write: add }, []]]) {
    const s = show({ during });
    if (before.length) s.state.liveCue = { Strap: 'strap-1' };
    await s.run.remove(whole);
    if (before.length) await s.yes();
    assert.deepEqual(s.log, [...before, 'held', 'ask ']);
    assert.deepEqual(s.standing().cueIds, ['strap-1', 'strap-2']);
    await s.yes();
    assert.equal(s.log.at(-1), 'write strap-1,strap-2');
  }
  // While the question stands, with the graphic gone off by itself.
  const s = show();
  s.state.liveCue = { Strap: 'strap-1' };
  await s.run.remove(whole);
  add(s.state);
  s.state.liveCue = {};
  await s.yes();
  assert.deepEqual(s.log, ['ask Anna', 'ask ']);
});

const ben = cue('strap-2', 'strap', 'Ben');
const benUp = (state) => { state.liveCue = { ...state.liveCue, Strap: 'strap-2' }; };

test('the cue that is up goes with an Out of its own, though its graphic keeps another (#5007)', async () => {
  const s = show({ more: [ben] });
  s.state.liveCue = { Strap: 'strap-1' };
  await s.run.remove({ cueIds: ['strap-2'] });
  assert.deepEqual(s.log, ['write strap-2'], 'the other one goes unasked');
  s.state.cues = [...s.state.cues, ben];
  await s.run.remove({ cueIds: ['strap-1'] });
  await s.yes();
  assert.deepEqual(s.log.slice(1), ['ask Anna', 'out Strap for strap-1', 'write strap-1']);
  // Both of them: the whole graphic leaves, whichever is up.
  const all = show({ more: [ben] });
  all.state.liveCue = { Strap: 'strap-1' };
  await all.run.remove({ cueIds: ['strap-1', 'strap-2'] });
  await all.yes();
  assert.deepEqual(all.log, ['ask Anna', 'out Strap', 'write strap-1,strap-2']);
});

test('a cue that stays and was taken meanwhile is never taken off (#5007)', async () => {
  // While the question is open.
  const s = show({ more: [ben] });
  s.state.liveCue = { Strap: 'strap-1' };
  await s.run.remove({ cueIds: ['strap-1'] });
  benUp(s.state);
  await s.yes();
  assert.deepEqual(s.log, ['ask Anna', 'write strap-1']);
  // While an Out before it is on its way.
  const later = show({ more: [ben], during: { Bug: benUp } });
  later.state.cues.sort((a, b) => a.id.localeCompare(b.id));
  later.state.liveCue = { Bug: 'bug-1', Strap: 'strap-1' };
  await later.run.remove({ cueIds: ['bug-1', 'strap-1'] });
  await later.yes();
  assert.deepEqual(later.log, ['ask Bug,Anna', 'out Bug', 'left on strap-2', 'write bug-1,strap-1']);
  // Between an Out that did not go through and "remove anyway".
  const missed = show({ more: [ben], fails: ['Strap'] });
  missed.state.liveCue = { Strap: 'strap-1' };
  await missed.run.remove({ cueIds: ['strap-1'] });
  await missed.yes();
  benUp(missed.state);
  await missed.yes();
  assert.deepEqual(missed.log.filter((l) => l !== `wait ${LAST_OUT_MS}`), ['ask Anna', 'out Strap for strap-1', 'ask Anna missed', 'left on strap-2', 'write strap-1']);
});

test('the Out of some of a graphic\'s cues never takes off one that stays (#5007)', async () => {
  // Anna is up, or was taken; Ben stays unless he is among those that go.
  const judged = (answer, newest, leaving = ['anna']) => partOut({ row: 'anna', leaving }, { judge: async () => answer, newest: () => newest });
  assert.equal(await judged({ goes: true }), 'out', 'Anna alone, or the Take of Ben failed');
  assert.equal(await judged({ goes: true }, 'anna'), 'out', 'her own Take was not answered');
  assert.equal(await judged({ goes: false, up: 'ben' }), 'leave', 'Ben landed');
  assert.equal(await judged({ goes: false }), 'leave', 'she was taken again meanwhile');
  assert.equal(await judged({ goes: true, up: 'ben' }, 'ben'), 'unsure', 'the Take of Ben has no answer');
  assert.equal(await judged({ goes: true }, 'ben'), 'unsure');
  assert.equal(await judged({ goes: false, up: 'ben', later: true }, 'ben'), 'unsure', 'pressed while it waited');
  // Both go and a third stays: whichever of them is up, the Out is right.
  for (const [answer, newest] of [[{ goes: true }, 'ben'], [{ goes: false, up: 'ben' }], [{ goes: false, up: 'ben', later: true }, 'ben']]) {
    assert.equal(await judged(answer, newest, ['anna', 'ben']), 'out');
  }
});
