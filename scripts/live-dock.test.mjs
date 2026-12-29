// guards: src/control/publicationAsk.ts, src/control/liveDock.ts, src/model/obsScenes.ts
//
// THE LIVE DOCK (docs/work-specs/obs-scenes/spec.md OS6, rules K6, K7; obs-scene-operations AC-3):
// its Program and Preview blocks, its health line, and the break deadline it writes. Pure, in Node.
// The deadline cases run in a zone with summer time, and the random walk checks the blocks against
// an oracle written from AC-3's words.

process.env.TZ = 'Europe/Helsinki';

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { dockBlocks, holdBlocks, holdOrder, lateFirst, sceneHealth, startTimeField, hasCountdownStart, deadlinePaths, deadlineText, deadlineIn, deadlineAtLocal, deadlineOf } = await import('../src/control/liveDock.ts');
const { clockRuntimeJs } = await import('../src/templates/shared/clock.ts');
const { overlayCues, sceneCueMap } = await import('../src/model/obsScenes.ts');

const SCENES = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

const B = (id, mark = null, folded = mark === null) => ({ id, mark, folded });

test('AC-3: Program blocks, then Preview blocks, then the rest folded, each in rundown order', () => {
  assert.equal(dockBlocks([], []), null);
  // Several Program links, out of order in the rows: rundown order. A scene with no row is unmarked.
  assert.deepEqual(dockBlocks(SCENES, [{ id: 'c', obs: 'program' }, { id: 'a', obs: 'program' }, { id: 'b', obs: 'preview' }]), {
    blocks: [B('a', 'program'), B('c', 'program'), B('b', 'preview')],
    positionUnknown: false,
  });
  // Preview before the rest, the rest after it in rundown order.
  assert.deepEqual(dockBlocks(SCENES, [{ id: 'c', obs: 'preview' }, { id: 'b', obs: 'hidden' }]).blocks, [B('c', 'preview'), B('a'), B('b')]);
  // A row for a scene no longer in the list shows nothing of it.
  assert.deepEqual(dockBlocks(SCENES, [{ id: 'gone', obs: 'program' }]).blocks, [B('a'), B('b'), B('c')]);
});

test('AC-3: Studio Mode off has no Preview block', () => {
  // OBS sends no preview event then: every link is Program or hidden.
  const got = dockBlocks(SCENES, [{ id: 'a', obs: 'hidden' }, { id: 'b', obs: 'program' }, { id: 'c', obs: 'hidden' }]);
  assert.equal(got.blocks.filter((b) => b.mark === 'preview').length, 0);
  assert.deepEqual(got.blocks, [B('b', 'program'), B('a'), B('c')]);
  assert.equal(got.positionUnknown, false);
});

test('AC-3: no first event, every scene unmarked and one line says the position is unknown', () => {
  for (const rows of [[], [{ id: 'a', obs: 'unknown' }, { id: 'b', obs: 'unknown' }], [{ id: 'a', obs: null }]]) {
    assert.deepEqual(dockBlocks(SCENES, rows), { blocks: [B('a'), B('b'), B('c')], positionUnknown: true });
  }
});

test('AC-3: all hidden is a known position with no mark', () => {
  assert.deepEqual(dockBlocks(SCENES, SCENES.map(({ id }) => ({ id, obs: 'hidden' }))), { blocks: [B('a'), B('b'), B('c')], positionUnknown: false });
});

test('AC-3: mixed unknown rows: the reported ones are marked, the rest listed unmarked', () => {
  const got = dockBlocks(SCENES, [{ id: 'a', obs: 'unknown' }, { id: 'b', obs: 'preview' }, { id: 'c', obs: null }]);
  assert.deepEqual(got, { blocks: [B('b', 'preview'), B('a'), B('c')], positionUnknown: false });
});

test('AC-3: a link in both positions is shown once, as Program', () => {
  // A row reads the instance furthest on air (obs-scenes OS3 M4): one source in both positions
  // reads program, and it is listed once.
  const got = dockBlocks(SCENES, [{ id: 'b', obs: 'program' }]);
  assert.deepEqual(got.blocks.filter((b) => b.id === 'b'), [B('b', 'program')]);
  assert.equal(got.blocks.length, 3);
});

test('AC-3: a disconnect drops the marks rather than keeping them', () => {
  const before = dockBlocks(SCENES, [{ id: 'a', obs: 'program' }, { id: 'b', obs: 'preview' }]);
  assert.deepEqual(before.blocks.map((b) => b.mark), ['program', 'preview', null]);
  // Presence lost: every row reads no position (obs-scenes OS3 M3 "Not known").
  const after = dockBlocks(SCENES, SCENES.map(({ id }) => ({ id, obs: null })));
  assert.deepEqual(after, { blocks: [B('a'), B('b'), B('c')], positionUnknown: true });
});

test('AC-3: an opened scene stays open through reorders; a marked scene is never folded', () => {
  const open = new Set(['c']);
  assert.deepEqual(dockBlocks(SCENES, [], open).blocks, [B('a'), B('b'), B('c', null, false)]);
  assert.deepEqual(dockBlocks(SCENES, [{ id: 'c', obs: 'program' }], new Set()).blocks[0], B('c', 'program', false));
});

test('AC-3: a random walk against the rule as written', () => {
  const positions = ['program', 'preview', 'hidden', 'unknown', null];
  let seed = 7;
  const rand = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  for (let i = 0; i < 2000; i++) {
    const scenes = SCENES.slice(0, 1 + rand(3));
    const rows = ['a', 'b', 'c', 'x'].filter(() => rand(2)).map((id) => ({ id, obs: positions[rand(positions.length)] }));
    const open = new Set(['a', 'b', 'c'].filter(() => rand(2)));
    const got = dockBlocks(scenes, rows, open);
    const listed = scenes.map((s) => s.id);
    const at = (id) => rows.find((r) => r.id === id)?.obs ?? null;
    const program = listed.filter((id) => at(id) === 'program');
    const preview = listed.filter((id) => at(id) === 'preview');
    const rest = listed.filter((id) => !program.includes(id) && !preview.includes(id));
    assert.deepEqual(got.blocks, [...program.map((id) => B(id, 'program')), ...preview.map((id) => B(id, 'preview')), ...rest.map((id) => B(id, null, !open.has(id)))]);
    assert.equal(got.positionUnknown, !listed.some((id) => ['program', 'preview', 'hidden'].includes(at(id))));
    // Every scene once.
    assert.equal(new Set(got.blocks.map((b) => b.id)).size, listed.length);
  }
});

test('AC-3 (#3365): while held, a cut moves and folds nothing; the marks follow OBS; released, the latest positions show', () => {
  // Drawn: a on Program and open, b and c folded.
  const drawn = dockBlocks(SCENES, [{ id: 'a', obs: 'program' }, { id: 'b', obs: 'hidden' }, { id: 'c', obs: 'hidden' }]);
  // OBS cuts to c: fresh, c goes first and opens, a folds.
  const fresh = dockBlocks(SCENES, [{ id: 'a', obs: 'hidden' }, { id: 'b', obs: 'hidden' }, { id: 'c', obs: 'program' }]);
  assert.deepEqual(fresh.blocks, [B('c', 'program'), B('a'), B('b')]);
  const held = holdBlocks(fresh, drawn);
  // Same places and folding as drawn: the button under the pointer and the focused one stay put.
  assert.deepEqual(held.blocks.map((b) => [b.id, b.folded]), [['a', false], ['b', true], ['c', true]]);
  // The marks are OBS's latest.
  assert.deepEqual(held.blocks.map((b) => b.mark), [null, null, 'program']);
  // A second cut while still held changes nothing that moves.
  const again = holdBlocks(dockBlocks(SCENES, [{ id: 'b', obs: 'program' }]), held);
  assert.deepEqual(again.blocks.map((b) => [b.id, b.folded, b.mark]), [['a', false, null], ['b', true, 'program'], ['c', true, null]]);
  // Released: no held layout, the fresh one shows.
  assert.equal(holdBlocks(fresh, null), fresh);
  // The "position unknown" line above the blocks is held too: it coming or going would move them.
  const lost = dockBlocks(SCENES, SCENES.map(({ id }) => ({ id, obs: null })));
  assert.equal(holdBlocks(lost, drawn).positionUnknown, false);
  assert.equal(holdBlocks(fresh, dockBlocks(SCENES, [])).positionUnknown, true);
});

test('AC-3 (#3365): a held list drops a gone item and puts a new one last', () => {
  const held = [{ id: 'a', v: 1 }, { id: 'b', v: 1 }, { id: 'c', v: 1 }];
  const fresh = [{ id: 'd', v: 2 }, { id: 'c', v: 2 }, { id: 'a', v: 2 }];
  assert.deepEqual(holdOrder(fresh, held), [{ id: 'a', v: 2 }, { id: 'c', v: 2 }, { id: 'd', v: 2 }]);
  assert.deepEqual(holdOrder(fresh, held, (f, h) => ({ ...f, v: h.v })), [{ id: 'a', v: 1 }, { id: 'c', v: 1 }, { id: 'd', v: 2 }]);
  assert.deepEqual(holdOrder(fresh, null), fresh);
});

test('K6: one line toned as the worst row', () => {
  // Late presses come first, unless a scene link has another fault of its own (AC-13).
  const link = (tone, state) => ({ tone, state });
  assert.equal(lateFirst([]), true);
  assert.equal(lateFirst([link('ok', 'Ready, connected'), link('idle', 'Not loaded'), link('warn', 'Commands may arrive up to 30 s late')]), true);
  assert.equal(lateFirst([link('ok', 'Ready, connected'), link('warn', 'Not ready: Scorebug')]), false);
  assert.equal(lateFirst([link('bad', 'Not answering')]), false);
  assert.equal(sceneHealth([]), null);
  const ok = (name) => ({ name, tone: 'ok', state: 'Ready, connected' });
  assert.deepEqual(sceneHealth([ok('Desk')]), { tone: 'ok', words: 'The scene is ready', title: 'Desk: Ready, connected' });
  assert.equal(sceneHealth([ok('Desk'), ok('Game')]).words, 'All 2 scenes ready');
  const mixed = sceneHealth([ok('Desk'), { name: 'Game', tone: 'warn', state: 'Loaded twice' }, { name: 'Break', tone: 'bad', state: 'Not answering (40 s)' }, { name: 'End', tone: 'bad', state: 'Not answering (50 s)' }]);
  assert.equal(mixed.tone, 'bad');
  assert.equal(mixed.words, '1 of 4 ready · Break: Not answering (40 s)');
  assert.equal(mixed.title.split('\n').length, 4);
  assert.equal(sceneHealth([{ name: 'Desk', tone: 'idle', state: 'Not loaded' }]).words, '0 of 1 ready · Desk: Not loaded');
});

test('K6, #3378: a scene that reads Not ready is never counted ready, whatever its link says', () => {
  const ok = (id, name) => ({ id, name, tone: 'ok', state: 'Ready, connected' });
  const rows = [ok('desk', 'Desk'), ok('game', 'Game')];
  // Every link connected, every scene ready: the line says so.
  assert.equal(sceneHealth(rows, new Map()).words, 'All 2 scenes ready');
  // Links connected, Desk's graphics not in its ready look: the line counts it, as the row reads.
  const one = sceneHealth(rows, new Map([['desk', 'Take 1, Out 1']]));
  assert.equal(one.tone, 'warn');
  assert.equal(one.words, '1 of 2 ready · Desk: Not ready');
  assert.deepEqual(one.title.split('\n'), ['Desk: Not ready (Take 1, Out 1)', 'Game: Ready, connected']);
  // While its Ready is sending the row still reads Not ready, with no list: so does the line.
  const sending = sceneHealth(rows, new Map([['game', '']]));
  assert.equal(sending.words, '1 of 2 ready · Game: Not ready');
  assert.equal(sending.title.split('\n')[1], 'Game: Not ready');
  assert.equal(sceneHealth(rows, new Map([['desk', 'Take 1'], ['game', 'Take 2']])).words, '0 of 2 ready · Desk: Not ready');
  // A link problem is worse than Not ready and is named first; a scene with both says both.
  const both = sceneHealth([ok('desk', 'Desk'), { id: 'game', name: 'Game', tone: 'bad', state: 'Not answering (40 s)' }], new Map([['desk', 'Take 1'], ['game', 'Take 1']]));
  assert.equal(both.tone, 'bad');
  assert.equal(both.words, '0 of 2 ready · Game: Not answering (40 s) · Not ready');
  assert.equal(both.title.split('\n')[1], 'Game: Not answering (40 s) · Not ready (Take 1)');
});

test('K7: the start-time field is found in the clock the design emits, never in a duration clock', () => {
  assert.equal(startTimeField(clockRuntimeJs('starting-soon', 'f2', 'f3')), 'f3');
  assert.equal(startTimeField(clockRuntimeJs('starting-soon', 'f2')), null);
  assert.equal(startTimeField(clockRuntimeJs('game-timer', 'f1')), null);
  const withStart = { name: 'Break', template: { js: clockRuntimeJs('starting-soon', 'f2', 'f3') } };
  const copy = { name: 'Break · Desk', template: { js: withStart.template.js } };
  const duration = { name: 'Timer', template: { js: clockRuntimeJs('game-timer', 'f1') } };
  const bindings = { Break: { f3: 'break.deadline', f0: 'title' }, 'Break · Desk': { f3: 'break.deadline' }, Timer: { f1: 'break.minutes' } };
  assert.deepEqual(deadlinePaths([withStart, duration, copy], bindings), [{ path: 'break.deadline', graphics: ['Break', 'Break · Desk'] }]);
  assert.deepEqual(deadlinePaths([withStart], undefined), []);
  assert.deepEqual(deadlinePaths([withStart], { Break: { f0: 'x' } }), []);
});

test('K7: the deadline line is only for a production with a countdown start time', () => {
  assert.equal(hasCountdownStart([]), false);
  assert.equal(hasCountdownStart([{ template: { js: '' } }, { template: { js: clockRuntimeJs('game-timer', 'f1') } }]), false);
  assert.equal(hasCountdownStart([{ template: { js: '' } }, { template: { js: clockRuntimeJs('starting-soon', 'f2', 'f3') } }]), true);
});

test('K7: an absolute deadline with this computer offset, never added twice', () => {
  // 2026-11-14 17:00:00.750 UTC; Helsinki is +02:00 in winter.
  const now = Date.UTC(2026, 10, 14, 17, 0, 0, 750);
  assert.equal(deadlineText(now, 120), '2026-11-14T19:00:00+02:00');
  assert.equal(deadlineText(now, -330), '2026-11-14T11:30:00-05:30');
  assert.equal(deadlineText(now, 0), '2026-11-14T17:00:00+00:00');
  assert.equal(deadlineIn(now, 2), '2026-11-14T19:02:00+02:00');
  assert.equal(deadlineIn(now, 5), '2026-11-14T19:05:00+02:00');
  // A second press a little later is a new value from that moment, not the first plus two.
  assert.equal(deadlineIn(now + 30_000, 2), '2026-11-14T19:02:30+02:00');
  assert.equal(deadlineOf(deadlineIn(now, 2)), now - 750 + 2 * 60_000);
  // Summer time: the offset is the one at the deadline's own instant.
  assert.equal(deadlineIn(Date.UTC(2026, 6, 1, 9, 0, 0), 5), '2026-07-01T12:05:00+03:00');
});

test('K7: Set takes the next time the local HH:MM comes round', () => {
  const now = Date.UTC(2026, 10, 14, 17, 0, 0); // 19:00 in Helsinki
  assert.equal(deadlineAtLocal('19:30', now), '2026-11-14T19:30:00+02:00');
  assert.equal(deadlineAtLocal('7:05', now), '2026-11-15T07:05:00+02:00');
  // The time it is now is not ahead: tomorrow.
  assert.equal(deadlineAtLocal('19:00', now), '2026-11-15T19:00:00+02:00');
  // Across the change to winter time (25 October 2026), the offset is the day's.
  assert.equal(deadlineAtLocal('12:00', Date.UTC(2026, 9, 24, 20, 0, 0)), '2026-10-25T12:00:00+02:00');
  // The repeated hour that night: its next occurrence, the first while both are ahead.
  assert.equal(deadlineAtLocal('03:30', Date.UTC(2026, 9, 24, 20, 0, 0)), '2026-10-25T03:30:00+03:00');
  // The skipped hour of 29 March 2026 has no instant: nothing is written, never an hour later.
  assert.equal(deadlineAtLocal('03:30', Date.UTC(2026, 2, 28, 20, 0, 0)), null);
  // Another zone, given: the same HH:MM is that zone's.
  assert.equal(deadlineAtLocal('19:30', now, 'America/New_York'), '2026-11-14T19:30:00-05:00');
  for (const bad of ['', '24:00', '7', '19:60', '7pm', 'x:10']) assert.equal(deadlineAtLocal(bad, now), null, bad);
});

test('K7: a held value reads back only as a whole deadline with its offset', () => {
  assert.equal(deadlineOf('2026-11-14T19:00:00+02:00'), Date.UTC(2026, 10, 14, 17));
  assert.equal(deadlineOf('2026-11-14T17:00Z'), Date.UTC(2026, 10, 14, 17));
  // As the clock reads it: an impossible date or hour is no deadline.
  for (const v of ['19:00', '2026-11-14T19:00:00', '', null, 5, '2026-11-14 19:00+02:00', '2026-11-31T19:00:00+02:00', '2026-02-29T10:00Z', '2026-11-14T24:00:00Z', '2026-13-01T10:00Z']) assert.equal(deadlineOf(v), null, String(v));
  assert.equal(deadlineOf('2028-02-29T10:00Z'), Date.UTC(2028, 1, 29, 10));
});

test('K7: a path a source writes is never offered', () => {
  const g = { name: 'Break', template: { js: clockRuntimeJs('starting-soon', 'f2', 'f3') } };
  assert.deepEqual(deadlinePaths([g], { Break: { f3: 'feed.s1.deadline' } }, ['s1']), []);
  assert.deepEqual(deadlinePaths([g], { Break: { f3: 'sheet.s1.a' } }, ['s1']), []);
  assert.deepEqual(deadlinePaths([g], { Break: { f3: 'feed.s1.deadline' } }, ['s2']), [{ path: 'feed.s1.deadline', graphics: ['Break'] }]);
});

test('obs-scene-operations AC-7: a shared collection is its own block, first, always shown and never folded, with its mark', () => {
  const scenes = [{ id: 'a' }, { id: 's', shared: true }, { id: 'b' }];
  // No report yet: the ordinary scenes fold, the shared one does not.
  assert.deepEqual(dockBlocks(scenes, []).blocks, [B('s', null, false), B('a'), B('b')]);
  // A cut that puts b on Program and the shared collection on Program too: it stays first.
  assert.deepEqual(dockBlocks(scenes, [{ id: 'b', obs: 'program' }, { id: 's', obs: 'program' }]).blocks, [B('s', 'program'), B('b', 'program'), B('a')]);
  // Hidden (its OBS scenes are all off air): still shown, still first.
  assert.deepEqual(dockBlocks(scenes, [{ id: 'a', obs: 'program' }, { id: 's', obs: 'hidden' }]).blocks, [B('s', null, false), B('a', 'program'), B('b')]);
  // Held still while the operator is at the dock (#3365): nothing moves or folds.
  const drawn = dockBlocks(scenes, [{ id: 'a', obs: 'program' }]);
  assert.deepEqual(holdBlocks(dockBlocks(scenes, [{ id: 'b', obs: 'program' }]), drawn).blocks.map((b) => [b.id, b.folded]), [['s', false], ['a', false], ['b', true]]);
});

test('obs-overlay-default AC-8: without scenes the Overlay block is every graphic cue of the rundown, in rundown order, whatever its folder', () => {
  const show = {
    graphics: [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }],
    folders: [{ id: 'f1', name: 'Desk' }],
    cues: [
      { id: 'a', sourceId: 'g2', label: 'Score', values: {} },
      { id: 'srv', source: 'playout', sourceId: 'g3', label: 'Clip', values: {} },
      { id: 'b', sourceId: 'g1', label: 'Lower third', values: {}, folderId: 'f1' },
      { id: 'gone', sourceId: 'g-not-in-pool', label: 'Gone', values: {} },
      { id: 'c', sourceId: 'g1', label: 'Lower third again', values: {}, folderId: 'f1' },
    ],
  };
  // A server cue and a cue over a graphic the pool does not hold are not drawn by the overlay link.
  assert.deepEqual(overlayCues(show).map((c) => c.id), ['a', 'b', 'c']);
  // Scenes off: no scene blocks, so the dock draws this one block instead.
  assert.equal(sceneCueMap(show).size, 0);
  assert.equal(dockBlocks([], []), null);
  assert.deepEqual(overlayCues({ graphics: [] }), []);
});

test('obs-overlay-default AC-6: a cue in two scenes is in both scene blocks, as the same cue; out of one, it leaves that block only', () => {
  const pool = (id) => ({ id, name: id, template: {} });
  const show = {
    obsScenes: true,
    graphics: [pool('Score'), pool('Strap')],
    folders: [{ id: 'desk', name: 'Desk', mode: 'manual', obsScene: true }, { id: 'wide', name: 'Wide', mode: 'manual', obsScene: true }],
    cues: [
      { id: 's', sourceId: 'Score', label: 'Score', values: {}, folderId: 'desk', alsoIn: ['wide'] },
      { id: 'w', sourceId: 'Strap', label: 'Strap', values: {}, folderId: 'wide' },
    ],
  };
  const map = sceneCueMap(show);
  assert.deepEqual(map.get('desk').map((c) => c.id), ['s']);
  assert.deepEqual(map.get('wide').map((c) => c.id), ['s', 'w']);
  assert.equal(map.get('desk')[0], map.get('wide')[0], 'one cue, so one Take and one air state');
  show.cues[0].alsoIn = [];
  assert.deepEqual(sceneCueMap(show).get('wide').map((c) => c.id), ['w']);
});

test('a show the record does not call published: shut while the server is asked, open again without an answer, never shut for good (#4989)', async () => {
  const { publicationState, publicationWords } = await import('../src/control/publicationAsk.ts');
  const at = (over) => publicationState({ asks: true, heard: null, online: true, late: false, openingLate: false, ...over });
  assert.equal(at({}), 'asking');
  assert.equal(at({ heard: 'none' }), 'known');
  assert.equal(at({ asks: false }), 'known');
  // Eight seconds, a failed read, or no network: open, and said.
  for (const over of [{ late: true }, { heard: 'failed' }, { online: false }]) assert.equal(at(over), 'unanswered');
  // The server has said that a press here reaches nobody: shut, with the reason after a while.
  assert.equal(at({ heard: 'held', late: true, online: false }), 'opening');
  assert.equal(at({ heard: 'held', openingLate: true }), 'stuck');
  assert.equal(at({ heard: 'none', late: true, openingLate: true }), 'known');
  const shut = (state) => !!publicationWords(state).refusal;
  assert.deepEqual(['known', 'asking', 'opening', 'stuck', 'unanswered'].map(shut), [false, true, true, true, false]);
  for (const state of ['stuck', 'unanswered']) assert.ok(publicationWords(state).note, `${state} says why`);
});
