// guards: src/control/tourProduction.ts, src/model/shows.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { sampleTour } = await import('../src/control/tourFeed.ts');
const { tourFields, tourRoles } = await import('../src/control/tour.ts');
const { readTourProduction, planTourStage } = await import('../src/control/tourProduction.ts');
const { stageShowTour, loadShows } = await import('../src/model/shows.ts');
const { commitDurableWrites } = await import('../src/model/durableStore.ts');

function fixture() {
  const roles = { player: 'Player', group: 'Lead card', leaders: 'Leaderboard', hole: 'Hole', ticker: 'Ticker' };
  const state = { version: 1, tour: structuredClone(sampleTour), selected: 'p1', roles };
  const cues = tourRoles.map(role => ({
    id: 'cue-' + role, sourceId: role, label: roles[role], values: tourFields(state, role), note: 'Operator note',
  }));
  const graphics = cues.map(cue => ({
    id: cue.sourceId, name: cue.label,
    template: { fields: Object.keys(cue.values).map(field => ({ field, ftype: 'textfield' })) },
  }));
  return { id: 'local', name: 'Test', data: { noacgTour: state, keep: 7 }, cues, graphics };
}

test('one local production write stages the related cues and scorecard, leaving other values intact', async () => {
  const show = fixture();
  show.cues[0].values.f5 = 'CUSTOM';
  show.cues[0].values.other = 'keep';
  const stored = new Map([['spx-gfx-shows', JSON.stringify([show])]]);
  let writes = 0;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => stored.get(key) ?? null,
    setItem(key, value) { writes++; stored.set(key, value); },
  } });
  try {
    const expected = readTourProduction(loadShows()[0]);
    const next = structuredClone(expected.state);
    next.tour.players[0].score++;
    next.tour.message = 'Updated';
    const stage = () => stageShowTour(show.id, current => planTourStage(current, expected, next));
    assert.equal(stage().error, null);
    assert.equal(await commitDurableWrites(), null);
    const saved = loadShows()[0];
    assert.equal(writes, 1);
    assert.deepEqual(saved.data, { noacgTour: next, keep: 7 });
    assert.equal(saved.cues[0].values.f2, '−11');
    assert.equal(saved.cues[0].values.f5, 'CUSTOM');
    assert.equal(saved.cues[0].values.other, 'keep');
    assert.equal(saved.cues[0].note, 'Operator note');
    assert.equal(saved.cues[1].values.f4, '−11');
    assert.equal(saved.cues[2].values.f3, '−11');
    assert.equal(saved.cues[4].values.f0, 'Updated');
    assert.deepEqual(saved.cues[3], show.cues[3]);
    assert.match(stage().error, /changed/);
    assert.equal(writes, 1);
  } finally { delete globalThis.localStorage; }
});

test('refuse published, bound, ambiguous, unsupported and remapped productions', () => {
  const expected = readTourProduction(fixture());
  for (const change of [
    show => { show.hostedSlug = 'published'; },
    show => { show.outputSlug = 'output'; },
    show => { show.teamId = 'team'; },
    show => { show.bindings = { Player: { f2: 'score' } }; },
    show => { show.cues[0].selection = { v: 1 }; },
    show => { show.cues[0].source = 'control'; },
    show => { show.cues.push({ ...show.cues[0], id: 'copy' }); },
    show => { show.graphics[0].template.fields.pop(); },
    show => { show.data.noacgTour.version = 2; },
  ]) {
    const show = fixture();
    change(show);
    assert.equal(readTourProduction(show), null);
  }
  const changed = fixture();
  changed.cues[0].id = 'replacement';
  assert.equal(typeof planTourStage(changed, expected, expected.state), 'string');
});
