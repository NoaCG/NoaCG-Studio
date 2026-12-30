// guards: src/control/selfClear.ts, src/control/sceneJoin.ts, src/control/sessionWire.ts, src/control/airState.ts
//
// A GRAPHIC THAT TAKES ITSELF OFF (#4163): a match event card leaves by its own timer, nothing on
// the log says so, and every page kept it ON AIR, so the next Take was an Out. The rules in
// selfClear.ts, one by one: what clears the marker, and everything that must not.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';
import { claimAndApply, moveLiveCue, seedFromResolve } from '../src/control/airState.ts';
import { withLiveCue } from '../src/control/liveCue.ts';
import { createAppliedOnce } from '../src/control/commandRoads.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { leavesCleared, markerKnown, markersFailed, monitorFresh, monitorSaid, outputsPresent, rowSeen, seedSelfClear, selfClearEpochReset, selfClearStopped } from '../src/control/selfClear.ts';

const { airMark } = await import('../src/control/sceneJoin.ts');

const EPOCH = 'aaaaaaaa';
const SPECS = new Map([['card', { group: 'main', off: 'off' }]]);
const CLOCKS = { clocks: new Map(), pairs: new Map() };

/** One operator page: rows through the wire's own order (seen, heard, seen), and its marker. */
function page(applied = createAppliedOnce()) {
  let air = NO_AIR;
  const p = {
    get air() { return air; },
    on: () => air.liveCue.card ?? null,
    do: (fold) => { air = fold(air); return p; },
    row(row) {
      air = rowSeen(air, row, SPECS);
      air = claimAndApply(air, [row], applied, CLOCKS, 0).air;
      air = rowSeen(air, row, SPECS);
      return p;
    },
    /** A broadcast: the same command before its row. */
    fast(msg, graphic = 'card') { air = claimAndApply(air, [{ graphic, msg }], applied, CLOCKS, 0).air; return p; },
    take: (seq, cue, oid = `t${seq}`) => p.row({ graphic: 'card', seq, msg: { t: 'play', oid: `p${seq}` } }).row({ graphic: 'card', seq: seq + 1, msg: { t: 'cue', cue, oid } }),
    says: (main, at, o = 'A', extra = {}) => p.row({ graphic: 'card', seq: at + 1, msg: { t: 'live', state: { groups: { main }, run: { o, p: at, h: {}, e: EPOCH, ...extra } } } }),
  };
  return p;
}

test('the card clears itself: the marker goes, on every page, and the next Take is a Take', () => {
  for (const p of [page(), page()]) {
    p.take(10, 'goal').says('enter', 11);
    assert.equal(p.on(), 'goal');
    p.says('off', 12);
    assert.equal(p.on(), null);
    p.take(20, 'booking');
    assert.equal(p.on(), 'booking', 'a report from before the new Take does not take it off');
    p.says('off', 21);
    assert.equal(p.on(), null);
  }
});

test('never early: a report from before the newest Take, or with the Take still held, counts for nothing', () => {
  const p = page().take(10, 'goal');
  p.says('off', 9);
  assert.equal(p.on(), 'goal', 'the output had not run the Take');
  p.says('off', 40, 'A', { h: { card: [10, 'loading'] } });
  assert.equal(p.on(), 'goal', 'the Take is held there');
  p.says('off', 40, 'A', { e: 'bbbbbbbb' });
  // The first report named the log followed; another log's position means nothing here.
  assert.equal(p.on(), 'goal');
});

test('a report that does not say what its output has run counts for nothing (an older output)', () => {
  const p = page().take(10, 'goal');
  p.row({ graphic: 'card', seq: 30, msg: { t: 'live', state: { groups: { main: 'off' } } } });
  p.row({ graphic: 'card', seq: 31, msg: { t: 'live', state: null } });
  assert.equal(p.on(), 'goal');
});

test('a graphic with no arrow to its exit is moved by Takes and Outs alone', () => {
  const p = page().do((air) => moveLiveCue(air, { bug: 'c1' }));
  p.row({ graphic: 'bug', seq: 30, msg: { t: 'live', state: { groups: { main: 'off' }, run: { o: 'A', p: 29, h: {}, e: EPOCH } } } });
  assert.equal(p.air.liveCue.bug, 'c1');
});

test('two outputs: the marker stands while either shows the card, and one that left no longer counts', () => {
  const p = page().do((air) => outputsPresent(air, ['A', 'B'])).take(10, 'goal').says('enter', 11, 'A').says('enter', 12, 'B');
  p.says('off', 13, 'A');
  assert.equal(p.on(), 'goal');
  p.says('off', 14, 'B');
  assert.equal(p.on(), null);
  p.take(20, 'goal').says('enter', 21, 'A').says('enter', 22, 'B').says('off', 23, 'A');
  assert.equal(p.on(), 'goal');
  p.do((air) => outputsPresent(air, ['A']));
  assert.equal(p.on(), null, 'B closed with the card up');
  p.do((air) => outputsPresent(air, ['A', 'B']));
  assert.equal(p.on(), 'goal', 'B only lost the topic for a moment');
});

test('a reload after an output crashed with the card up: the one that is there decides', () => {
  const p = seeded(resolved('enter', 20)).do((air) => outputsPresent(air, ['B']));
  assert.equal(p.on(), 'goal', 'B has said nothing yet');
  p.says('off', 31, 'B');
  assert.equal(p.on(), null);
});

test('published again with a Take on its way: the new log\'s reports still count', () => {
  const p = page().take(10, 'goal').fast({ t: 'cue', cue: 'booking', oid: 'lost' }).do(selfClearEpochReset);
  p.says('off', 3, 'A', { e: 'bbbbbbbb' });
  assert.equal(p.on(), null);
});

test('a graphic taking itself off is nobody\'s press: a scene join is not stopped by it', () => {
  const p = page().take(10, 'goal');
  const mark = airMark(p.air, 'card');
  p.says('off', 11);
  assert.equal(p.on(), null);
  assert.equal(airMark(p.air, 'card'), mark);
  // The page draws from copied parts and presses from the part itself: one mark (sceneReady.ts).
  const { liveCue, tookAt, selfClear } = p.air;
  assert.equal(airMark({ liveCue, tookAt, selfClear: { cleared: selfClear.cleared } }, 'card'), mark);
  p.row({ graphic: 'card', seq: 20, msg: { t: 'cue', cue: null, oid: 'o' } });
  assert.notEqual(airMark(p.air, 'card'), mark);
});

test('an output that shows the card again puts the marker back', () => {
  const p = page().take(10, 'goal').says('off', 11, 'A');
  assert.equal(p.on(), null);
  p.says('enter', 12, 'B');
  assert.equal(p.on(), 'goal', 'a slower output, or one that restarted');
  p.says('off', 13, 'B');
  assert.equal(p.on(), null);
});

test('an Out after it cleared itself is final', () => {
  const p = page().take(10, 'goal').says('enter', 12, 'B').says('off', 13, 'A').says('off', 14, 'B');
  p.row({ graphic: 'card', seq: 20, msg: { t: 'stop' } }).row({ graphic: 'card', seq: 21, msg: { t: 'cue', cue: null, oid: 'o' } });
  p.says('enter', 18, 'B');
  assert.equal(p.on(), null);
});

test('another operator\'s Take heard before its row: an older report cannot take it off', () => {
  const p = page().take(10, 'goal').says('off', 11);
  p.fast({ t: 'play', oid: 'p20' }).fast({ t: 'cue', cue: 'booking', oid: 't20' });
  p.says('off', 12, 'A').says('off', 13, 'B');
  assert.equal(p.on(), 'booking');
  p.take(20, 'booking').says('enter', 21);
  assert.equal(p.on(), 'booking');
  p.says('off', 22);
  assert.equal(p.on(), null, 'nothing is waited for once the row is in');
});

test('this page\'s own Take stands until its row; one that failed gives the marker back to the reports', () => {
  const own = page().take(10, 'goal').says('off', 11);
  const press = (air) => moveLiveCue(markerKnown(air, 'card', 'mine'), (m) => withLiveCue(m, 'card', 'booking'), ['card']);
  own.do(press).says('off', 12);
  assert.equal(own.on(), 'booking');
  // The sender puts the older cue back; the reports say it is long gone.
  own.do((air) => moveLiveCue(air, (m) => withLiveCue(m, 'card', 'goal'), ['card']));
  own.do((air) => markersFailed(air, [{ graphic: 'card', oid: 'mine' }]));
  assert.equal(own.on(), null);
});

test('a slow answer that writes the marker after the card cleared does not put it back on', () => {
  const p = page().take(10, 'goal').says('off', 11);
  p.do((air) => moveLiveCue(air, (m) => withLiveCue(m, 'card', 'goal')));
  assert.equal(p.on(), null);
});

const resolved = (main, at, extra = {}) => ({
  liveCue: { card: 'goal' },
  live: { card: { data: { f0: 'A' }, state: { groups: { main }, run: { o: 'A', p: at, h: {}, e: EPOCH } } } },
  seq: { epoch: `${EPOCH}-1111`, from: 30 },
  ...extra,
});
const seeded = (answer, since = []) =>
  page().do((air) => seedSelfClear(seedFromResolve(air, answer, since, { moves: 0 }, [], CLOCKS), answer, since, SPECS));

test('a reload: the last report says it cleared, unless a Take came after that report', () => {
  assert.equal(seeded(resolved('off', 20)).on(), null);
  assert.equal(seeded(resolved('enter', 20)).on(), 'goal');
  const taken = seeded(resolved('off', 20), [{ graphic: 'card', msg: { t: 'play' } }]);
  assert.equal(taken.on(), 'goal');
  taken.says('off', 29, 'B');
  assert.equal(taken.on(), 'goal', 'a late report from before the page opened');
  taken.says('off', 31);
  assert.equal(taken.on(), null);
  const unread = seeded(resolved('off', 20, { live: {} }));
  assert.equal(unread.on(), 'goal', 'nobody reported');
  assert.equal(seeded(resolved('off', 20, { seq: { epoch: 'cccccccc-1', from: 30 } })).on(), 'goal', 'published again since');
  assert.equal(seeded(resolved('off', 20, { seq: undefined })).on(), 'goal', 'no numbered log');
});

test('a lost network: the marker stands, and the rows read on the way back settle it', () => {
  const p = page().take(10, 'goal').says('enter', 11);
  assert.equal(p.on(), 'goal');
  p.says('off', 12).take(20, 'booking').says('enter', 21).says('off', 22);
  assert.equal(p.on(), null);
});

test('published again: the old log\'s reports count for nothing, the new log\'s do', () => {
  const p = page().take(100, 'goal').says('enter', 101).do(selfClearEpochReset);
  p.says('off', 102);
  assert.equal(p.on(), 'goal');
  p.says('off', 3, 'A', { e: 'bbbbbbbb' });
  assert.equal(p.on(), null);
});

test('unpublished: what the outputs said before is forgotten', () => {
  const p = page().take(10, 'goal').says('off', 50).do(selfClearStopped);
  p.do((air) => moveLiveCue(air, { card: 'booking' }, ['card']));
  assert.equal(p.on(), 'booking');
});

test('no output to report: PROGRAM\'s own move off clears it, never a stage that has not shown it', () => {
  const says = (main) => (air) => monitorSaid(air, 'card', { groups: { main } }, SPECS);
  const p = page().do((air) => outputsPresent(air, [])).do((air) => moveLiveCue(air, { card: 'goal' }, ['card']));
  p.do(says('off'));
  assert.equal(p.on(), 'goal', 'not drawn yet');
  p.do(says('enter')).do(monitorFresh).do(says('off'));
  assert.equal(p.on(), 'goal', 'a new stage');
  p.do(says('enter')).do(says('off'));
  assert.equal(p.on(), null);
  p.do(says('enter'));
  assert.equal(p.on(), 'goal');
  p.do((air) => outputsPresent(air, ['A'])).do(says('off'));
  assert.equal(p.on(), 'goal', 'an output is open: its report decides');
  p.do((air) => outputsPresent(air, []));
  assert.equal(p.on(), null, 'it closed');
});

test('no output to report, and the row slower than the card: it clears when the row is in', () => {
  const says = (main) => (air) => monitorSaid(air, 'card', { groups: { main } }, SPECS);
  const p = page().do((air) => outputsPresent(air, []));
  p.fast({ t: 'cue', cue: 'goal', oid: 't10' }).do(says('enter')).do(says('off'));
  assert.equal(p.on(), 'goal');
  p.take(10, 'goal');
  assert.equal(p.on(), null);
  p.fast({ t: 'cue', cue: 'booking', oid: 't20' }).take(20, 'booking');
  assert.equal(p.on(), 'booking', 'the last showing\'s end says nothing of this one');
});

test('clearing is not a press: the resolve\'s seed still lands', () => {
  const p = page().take(10, 'goal');
  const { moves } = p.air;
  p.says('off', 11);
  assert.equal(p.air.moves, moves);
});

// ── A hand-written graphic that says so itself, and timed ends (#4860) ──

/** A report of `goal`, a graphic no spec names. */
const says = (p, state, at, o = 'A') => p.row({ graphic: 'goal', seq: at + 1, msg: { t: 'live', state: { ...state, run: { o, p: at, h: {}, e: EPOCH } } } });
const takeGoal = (p, seq) => p.row({ graphic: 'goal', seq, msg: { t: 'play', oid: `p${seq}` } }).row({ graphic: 'goal', seq: seq + 1, msg: { t: 'cue', cue: 'c1', oid: `t${seq}` } });

test('a graphic with no state machine that says it has left clears its marker; one that says nothing keeps it', () => {
  const p = takeGoal(page(), 10);
  says(p, { shown: false, steps: 0 }, 9);
  assert.equal(p.air.liveCue.goal, 'c1', 'the output had not run the Take');
  says(p, { shown: true, steps: 0 }, 11);
  assert.equal(p.air.liveCue.goal, 'c1');
  says(p, { shown: false, steps: 0 }, 13);
  assert.equal(p.air.liveCue.goal, undefined);
  says(p, { shown: true, steps: 0 }, 14);
  assert.equal(p.air.liveCue.goal, 'c1', 'shown again');
  const plain = takeGoal(page(), 10);
  for (const state of [{ steps: 0 }, {}, { shown: 'no' }, { stepsPlayed: 1 }, { groups: { main: 'off' }, shown: false }]) {
    says(plain, state, 20);
    assert.equal(plain.air.liveCue.goal, 'c1', JSON.stringify(state));
  }
});

test('two outputs: the marker stands while one says shown', () => {
  const p = takeGoal(page().do((air) => outputsPresent(air, ['A', 'B'])), 10);
  says(p, { shown: true }, 11, 'A');
  says(p, { shown: false }, 12, 'B');
  assert.equal(p.air.liveCue.goal, 'c1');
  says(p, { shown: false }, 13, 'A');
  assert.equal(p.air.liveCue.goal, undefined);
});

test('a page that opens after the card left: not on air, and the late row of its timed end does not put it back', () => {
  for (const [graphic, state] of [['goal', { shown: false, steps: 0 }], ['card', { groups: { main: 'off' } }]]) {
    const live = { [graphic]: { data: {}, state: { ...state, run: { o: 'A', p: 12, h: {}, e: EPOCH } } } };
    const air = seedSelfClear({ ...NO_AIR, liveCue: { [graphic]: 'c1' } }, { liveCue: { [graphic]: 'c1' }, live, seq: { epoch: EPOCH, from: 13 } }, [], SPECS);
    assert.equal(air.liveCue[graphic], undefined);
    const late = { graphic, seq: 14, msg: { t: 'cue', cue: 'c1', arm: 'late', then: 'out' } };
    assert.ok(leavesCleared(air, late), 'the page does not hear it as a Take');
    assert.equal(rowSeen(air, late, SPECS).liveCue[graphic], undefined);
    // A real Take of the same cue is heard.
    assert.equal(leavesCleared(air, { graphic, msg: { t: 'cue', cue: 'c1' } }), false);
  }
  const up = { ...NO_AIR, liveCue: { card: 'c1' } };
  assert.equal(leavesCleared(up, { graphic: 'card', msg: { t: 'cue', cue: 'c1', arm: 'hold' } }), false, 'a card still up hears its timed end as before');
});

test('a timed end that moves makes no report too old: the card that left before it is still off', () => {
  const p = page().take(10, 'goal');
  p.row({ graphic: 'card', seq: 14, msg: { t: 'cue', cue: 'goal', arm: 'aired', then: 'out' } });
  p.says('off', 13);
  assert.equal(p.on(), null);
});
