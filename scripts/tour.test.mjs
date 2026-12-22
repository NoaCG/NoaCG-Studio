// guards: src/control/tour.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';
const { sampleTour } = await import('../src/control/tourFeed.ts');
const { tourFields, tourChanges, rankedPlayers, readTourState } = await import('../src/control/tour.ts');
const roles = {
  player: 'Player',
  group: 'Lead card',
  leaders: 'Leaderboard',
  hole: 'Hole',
  ticker: 'Ticker',
};
const card = () => ({ version: 1, tour: structuredClone(sampleTour), selected: 'p2', roles });

test('Competition ranks, card order and stable selection across a correction', () => {
  const first = card();
  const sorted = rankedPlayers(first.tour);
  assert.deepEqual(
    sorted.map((r) => r.rank),
    ['1', 'T2', 'T2', '4', '5', '6', '7', '8'],
  );
  assert.deepEqual(
    sorted.slice(-2).map((p) => p.total),
    ['E', '+2'],
  );
  const next = card();
  next.tour.players[1].score = -13;
  assert.equal(tourFields(next, 'player').f3, '1');
  assert.equal(tourFields(next, 'group').f7, 'Mika Laine');
  assert.equal(tourFields(next, 'leaders').f2, 'Mika Laine');
  assert.deepEqual(tourChanges(first, next, 'player'), { f2: '−13', f3: '1' });
  assert.deepEqual(tourChanges(first, next, 'ticker'), {});
  assert.equal(tourFields({ ...next, selected: 'p7' }, 'group').f3, 'Kerttu Heikkilä');
});
test('Avoid leaking a cue override to a player on the same score', () => {
  const next = { ...card(), selected: 'p3' };
  assert.deepEqual(tourChanges(card(), next, 'player'), {
    f0: 'Sofia Virtanen',
    f1: 'FIN',
    f2: '−10',
    f3: 'T2',
    f4: '13',
  });
  assert.deepEqual(tourChanges(card(), next, 'group'), {});
  next.tour.players = next.tour.players.slice(0, 4);
  assert.equal(tourFields(next, 'leaders').f18, '');
});
test('State strips local connections, rejects missing IDs and ambiguous roles', () => {
  assert.deepEqual(readTourState({ ...card(), url: 'local', roles: { ...roles, file: 'test' } }), card());
  assert.equal(readTourState({ ...card(), selected: 'deleted' }), null);
  assert.equal(readTourState({ ...card(), roles: { ...roles, group: 'Player' } }), null);
  assert.equal(readTourState({ ...card(), version: 2 }), null);
});
