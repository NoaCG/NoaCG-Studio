// guards: src/control/ownPicture.ts
//
// A DROPPED PRESS LEAVES PROGRAM (#5062). What a press moved on this page goes back when nothing of
// it can be on air: the record of what was aired, and the picture a small model of the stage draws.
// The last test runs random presses, answers and other screens' commands against the plain rule:
// the picture is every command that was not dropped, in order.

import test from 'node:test';
import assert from 'node:assert/strict';
import { claimAndApply, placedLook } from '../src/control/airState.ts';
import { createAppliedOnce } from '../src/control/commandRoads.ts';
import { createOwnPicture } from '../src/control/ownPicture.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';

const NO_CLOCKS = { clocks: new Map(), pairs: new Map() };
const T = 1_800_000_000_000;
const small = { v: 1, frame: { dx: 10, dy: 10, s: 0.5, ox: 0, oy: 0 } };

let ids = 0;
const msg = (t, more = {}) => ({ t, oid: `o${(ids += 1)}`, ...more });
const update = (graphic, data, appearance) => ({ graphic, msg: msg('update', { data, ...(appearance ? { appearance } : {}) }) });
const verb = (graphic, t, more) => ({ graphic, msg: msg(t, more) });
const take = (graphic, cue, data, appearance = { v: 1 }) => [update(graphic, data, appearance), verb(graphic, 'cue', { cue }), verb(graphic, 'play')];
const out = (graphic) => [verb(graphic, 'stop'), verb(graphic, 'cue', { cue: null })];

/** The page: its record, its stage, and the wiring ProductionPage gives the fold. */
function page({ specs = NO_CLOCKS, air = NO_AIR } = {}) {
  const own = createOwnPicture();
  const applied = createAppliedOnce();
  const stage = {};
  const poses = {};
  const self = {
    own, stage, poses, air, now: T, sent: [],
    draw(items) {
      self.sent = items;
      for (const { graphic, msg: m } of items) {
        const g = (stage[graphic] ??= { shown: false, data: {}, look: null, step: 0, state: null });
        if (m.t === 'update') {
          Object.assign(g.data, m.data);
          if (m.appearance) g.look = m.appearance.frame ? m.appearance : null;
        }
        if (m.t === 'play') Object.assign(g, { shown: true, step: 0, state: 'on' });
        if (m.t === 'stop') Object.assign(g, { shown: false, step: 0, state: 'off' });
        if (m.t === 'next') g.step += 1;
        if (m.t === 'event') g.state = m.event;
        if (m.t === 'snap') Object.assign(g, { shown: true, state: m.snap.main });
      }
    },
    command(items, press) {
      self.now += 10;
      own.moving(self.air, items.filter((i) => !applied.has(i.msg)), self.now, (g) => ({ pose: poses[g] }), press);
      const run = claimAndApply(self.air, items, applied, specs, self.now);
      self.air = run.air;
      self.draw(run.out);
    },
    /** The marker goes back first, as the sender gives it back. */
    drop(press, liveCue) {
      self.air = { ...self.air, liveCue };
      const back = own.dropped(press, self.air, specs, (self.now += 10));
      self.air = back.air;
      self.draw(back.out);
      return back.clear;
    },
  };
  return self;
}

test('a dropped Take over nothing leaves PROGRAM, and its place goes with it', () => {
  const p = page();
  p.command(take('Strap', 'a', { f0: 'A' }, small), '1:0');
  assert.equal(p.stage.Strap.shown, true);
  assert.equal(p.drop('1:0', {}), true);
  assert.equal(p.stage.Strap.shown, false);
  assert.equal(p.stage.Strap.look, null, 'the next Take of a plain cue must not stay at the dropped one’s place');
  assert.deepEqual(p.air.aired, {});
  assert.deepEqual(p.air.looks ?? {}, {});
  assert.equal(p.sent.some(({ msg: m }) => m.t === 'play'), false);
});

test('what was on air is back with its values, place and state, and its entrance does not run again', () => {
  const p = page();
  p.command(take('Strap', 'a', { f0: 'A' }, small));
  p.command([verb('Strap', 'event', { event: 'open' })]);
  p.poses.Strap = { groups: { main: 'open' } };
  const before = p.air;
  p.command(take('Strap', 'b', { f0: 'B' }), '1:0');
  assert.equal(p.drop('1:0', { Strap: 'a' }), true);
  assert.deepEqual(p.stage.Strap, { shown: true, data: { f0: 'A' }, look: small, step: 0, state: 'open' });
  assert.deepEqual(p.air.aired, before.aired);
  assert.deepEqual(p.air.looks, before.looks);
  assert.equal(p.sent.some(({ msg: m }) => m.t === 'play'), false);
  assert.ok(p.air.commandsBy.Strap > before.commandsBy.Strap, 'the count that guards a read in flight never goes back');
});

test('a graphic with no state stands on its step again', () => {
  const p = page();
  p.command(take('List', 'a', { f0: 'A' }));
  p.command([verb('List', 'next')]);
  p.command([verb('List', 'next')]);
  p.command([verb('List', 'next')], '1:0');
  assert.equal(p.stage.List.step, 3);
  p.drop('1:0', { List: 'a' });
  assert.equal(p.stage.List.step, 2);
  assert.equal(p.air.steps.List, 2);
});

test('a Take that replaced another graphic gives both back', () => {
  const p = page();
  p.command(take('Old', 'a', { f0: 'A' }));
  p.command([...out('Old'), ...take('New', 'b', { f0: 'B' })], '1:0');
  p.drop('1:0', { Old: 'a' });
  assert.equal(p.stage.Old.shown, true);
  assert.equal(p.stage.New.shown, false);
});

test('another screen’s event while the press is out is kept, on what is on air', () => {
  const p = page();
  p.command(take('Quiz', 'a', { f0: 'A', score: '0' }));
  p.poses.Quiz = { groups: { main: 'on' } };
  p.command(take('Quiz', 'b', { f0: 'B', score: '9' }), '1:0');
  p.command([verb('Quiz', 'event', { event: 'reveal', payload: { score: '1' } })]);
  p.drop('1:0', { Quiz: 'a' });
  assert.equal(p.stage.Quiz.state, 'reveal');
  assert.deepEqual(p.air.aired.Quiz, { f0: 'A', score: '1' });
});

test('another screen’s Take while the press is out stands, and no entrance is run again', () => {
  const p = page();
  p.command(take('Strap', 'a', { f0: 'A' }), '1:0');
  p.command(take('Strap', 'c', { f0: 'C' }));
  p.sent = [];
  assert.equal(p.drop('1:0', { Strap: 'c' }), true);
  assert.deepEqual(p.sent, []);
  assert.equal(p.stage.Strap.data.f0, 'C');
});

test('two Takes that both never left: the second gives back what stood before the first', () => {
  for (const first of ['nothing', 'dropped']) {
    const p = page();
    p.command(take('Strap', 'a', { f0: 'A' }), '1:0');
    p.command(take('Strap', 'b', { f0: 'B' }), '2:0');
    p.sent = [];
    if (first === 'dropped') p.drop('1:0', { Strap: 'b' });
    else p.own.ended('1:0', () => 'nothing');
    assert.deepEqual(p.sent, [], 'the newer Take is the picture');
    p.drop('2:0', {});
    assert.equal(p.stage.Strap.shown, false);
    assert.deepEqual(p.air.aired, {});
  }
});

test('the first Take landed, by its answer or its own row: the dropped second gives the first back', () => {
  for (const by of ['answer', 'row']) {
    const p = page();
    const first = take('Strap', 'a', { f0: 'A' });
    p.command(first, '1:0');
    p.command(take('Strap', 'b', { f0: 'B' }, small), '2:0');
    if (by === 'answer') p.own.ended('1:0', () => 'landed');
    else {
      p.own.heard(first);
      p.command(first);
    }
    p.drop('2:0', { Strap: 'a' });
    assert.deepEqual([p.stage.Strap.shown, p.stage.Strap.data.f0, p.stage.Strap.look], [true, 'A', null]);
    assert.deepEqual(p.air.aired.Strap, { f0: 'A' });
  }
});

test('an Out the server left alone is not folded in', () => {
  const p = page();
  p.command(take('Strap', 'a', { f0: 'A' }));
  p.command(out('Strap'), '1:0');
  p.command([verb('Strap', 'play')]);
  p.command([update('Strap', { f0: 'A2' })], '3:0');
  p.own.ended('1:0', () => 'nothing');
  p.drop('3:0', { Strap: 'a' });
  assert.equal(p.stage.Strap.shown, true);
});

test('an Out before the dropped Take: PROGRAM stays empty', () => {
  const p = page();
  p.command(take('Strap', 'a', { f0: 'A' }));
  p.command(out('Strap'), '1:0');
  p.command(take('Strap', 'b', { f0: 'B' }), '2:0');
  p.drop('2:0', {});
  assert.equal(p.stage.Strap.shown, false);
  assert.deepEqual(p.air.aired, {});
});

test('a press whose outcome is not known ends taking back until none is out', () => {
  const p = page();
  p.command(take('Strap', 'a', { f0: 'A' }), '1:0');
  p.command([update('Strap', { f0: 'A2' })], '2:0');
  p.own.ended('1:0', () => 'unknown');
  p.sent = [];
  assert.equal(p.drop('2:0', { Strap: 'a' }), false);
  assert.deepEqual(p.sent, []);
  assert.equal(p.stage.Strap.data.f0, 'A2');
  p.command([update('Strap', { f0: 'A3' })], '3:0');
  assert.equal(p.drop('3:0', { Strap: 'a' }), true);
  assert.equal(p.stage.Strap.data.f0, 'A2');
});

test('a press in doubt whose own row is heard has landed: the dropped one after it gives it back', () => {
  const p = page();
  const first = take('Strap', 'a', { f0: 'A' });
  p.command(first, '1:0');
  p.command(take('Strap', 'b', { f0: 'B' }), '2:0');
  p.own.ended('1:0', () => 'unknown');
  p.own.heard(first);
  p.command(first);
  assert.equal(p.drop('2:0', { Strap: 'a' }), true);
  assert.equal(p.stage.Strap.data.f0, 'A');
  assert.deepEqual(p.air.aired.Strap, { f0: 'A' });
});

test('a press sent in parts, the first landed and the rest dropped: only the rest leaves', () => {
  const p = page();
  p.command(take('One', 'a', { f0: '1' }), '1:0');
  p.command(take('Two', 'b', { f0: '2' }), '1:1');
  p.command(take('Three', 'c', { f0: '3' }), '1:2');
  p.own.ended('1:0', () => 'landed');
  for (const rest of ['1:1', '1:2']) assert.equal(p.drop(rest, { One: 'a' }), true);
  assert.deepEqual(['One', 'Two', 'Three'].map((g) => p.stage[g].shown), [true, false, false]);
  assert.deepEqual(p.air.aired, { One: { f0: '1' } });
});

test('typed data and a held list are back as they were, on the step they stood on', () => {
  const typed = (a) => ({ v: 1, kind: 'values', standard: 'c821671195a077be13bbb96989d4220eea157b99', schema: 's', values: { a } });
  const p = page();
  p.command([{ graphic: 'Typed', msg: msg('update', { data: {}, typed: typed('A') }) }, verb('Typed', 'cue', { cue: 'a' }), verb('Typed', 'play')]);
  p.command([verb('Typed', 'next')]);
  const before = p.air;
  p.command([{ graphic: 'Typed', msg: msg('update', { data: {}, typed: typed('B') }) }, verb('Typed', 'cue', { cue: 'b' }), verb('Typed', 'play')], '1:0');
  assert.notDeepEqual(p.air.typedAired, before.typedAired);
  assert.equal(p.drop('1:0', { Typed: 'a' }), true);
  for (const kept of ['typedAired', 'typedSteps', 'steps']) assert.deepEqual(p.air[kept], before[kept], kept);
  assert.deepEqual(p.sent.filter(({ msg: m }) => m.typed).map(({ msg: m }) => m.typed.values.a).at(-1), 'A', 'and the stage is given it');

  const list = page();
  list.command(take('Credits', 'a', { f0: 'A' }));
  list.poses.Credits = { groups: { main: 'on' }, held: { f0: 'one, two' } };
  list.command(take('Credits', 'b', { f0: 'B' }), '1:0');
  list.drop('1:0', { Credits: 'a' });
  assert.match(JSON.stringify(list.sent), /one, two/, 'the list as it was held, not as the cue has it now');
});

test('a wire that answered anew meanwhile, or a graphic held for data this build cannot read: nothing is taken back', () => {
  const anew = page();
  anew.command(take('Strap', 'a', { f0: 'A' }), '1:0');
  anew.air = { ...anew.air, bootLive: { Strap: 'z' } };
  assert.equal(anew.drop('1:0', { Strap: 'z' }), false);
  const held = page({ air: { ...NO_AIR, holdBy: { Strap: { at: 1, held: true } } } });
  held.command([verb('Strap', 'next')], '1:0');
  assert.equal(held.drop('1:0', { Strap: 'a' }), false);
});

test('a place measured after the Take is kept', () => {
  const p = page();
  const sent = { ...small };
  const placed = { v: 1, frame: { dx: 12, dy: 10, s: 0.5, ox: 0, oy: 0 } };
  p.command(take('Strap', 'a', { f0: 'A' }, sent), '1:0');
  p.command(take('Strap', 'b', { f0: 'B' }), '2:0');
  p.own.corrected('Other', (air) => air);
  p.own.ended('1:0', () => 'landed');
  p.drop('2:0', { Strap: 'a' });
  assert.deepEqual(p.air.looks.Strap, small);
  const q = page();
  q.command(take('Strap', 'a', { f0: 'A' }, sent), '1:0');
  q.air = placedLook(q.air, 'Strap', sent, placed);
  q.own.corrected('Strap', (air) => placedLook(air, 'Strap', sent, placed));
  q.command(take('Strap', 'b', { f0: 'B' }), '2:0');
  q.own.ended('1:0', () => 'landed');
  q.drop('2:0', { Strap: 'a' });
  assert.deepEqual(q.air.looks.Strap, placed);
});

test('a match clock on air goes on from its own start, not from the dropped cue’s time', () => {
  const specs = { clocks: new Map([['score', { field: 'f5', countsDown: true, seed: '10:00', resetTo: '10:00' }]]), pairs: new Map() };
  const p = page({ specs });
  p.command(take('score', 'a', { f5: '10:00' }));
  p.command([verb('score', 'event', { event: 'startClock' })]);
  p.poses.score = { groups: { main: 'on' } };
  const running = p.air.clocks.score;
  p.command(take('score', 'b', { f5: '05:00' }), '1:0');
  assert.notEqual(p.air.clocks.score, running);
  p.drop('1:0', { score: 'a' });
  assert.equal(p.air.clocks.score, running);
  assert.equal(p.stage.score.data.f5, running);
});

test('random presses, answers and other screens’ commands: the picture is every command that was not dropped', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  let redraws = 0;
  for (let round = 0; round < 3000; round += 1) {
    const p = page();
    /** Every command so far, in order, with the press it is still out with. */
    let all = [];
    let presses = 0;
    const truth = () => {
      const g = { shown: false, f0: undefined, look: null, step: 0 };
      for (const { items } of all) for (const { msg: m } of items) {
        if (m.t === 'update') {
          g.f0 = m.data.f0;
          if (m.appearance) g.look = m.appearance.frame ? m.appearance : null;
        }
        if (m.t === 'play') Object.assign(g, { shown: true, step: 0 });
        if (m.t === 'stop') Object.assign(g, { shown: false, step: 0 });
        if (m.t === 'next') g.step += 1;
      }
      return g;
    };
    for (let i = 0; i < 14; i += 1) {
      const waiting = [...new Set(all.map((c) => c.press).filter(Boolean))];
      const value = `v${round}.${i}`;
      if (waiting.length > 0 && random(3) === 0) {
        const press = waiting[random(waiting.length)];
        if (random(2)) {
          all = all.map((c) => (c.press === press ? { ...c, press: null } : c));
          p.own.ended(press, () => 'landed');
        } else {
          all = all.filter((c) => c.press !== press);
          p.drop(press, truth().shown ? { G: 'c' } : {});
          if (p.sent.length) redraws += 1;
        }
      } else {
        const on = truth().shown;
        const items = !on ? take('G', 'c', { f0: value }, random(2) ? small : { v: 1 })
          : [() => take('G', 'c', { f0: value }, random(2) ? small : { v: 1 }), () => out('G'), () => [update('G', { f0: value })], () => [verb('G', 'next')]][random(4)]();
        const press = random(3) ? `${(presses += 1)}:0` : null;
        all.push({ items, press });
        p.command(items, press ?? undefined);
      }
      const want = truth();
      const stage = p.stage.G ?? { shown: false, look: null };
      const where = `round ${round}, step ${i}`;
      assert.equal(stage.shown, want.shown, where);
      if (want.shown) assert.deepEqual([stage.data.f0, stage.look, stage.step], [want.f0, want.look, want.step], where);
      assert.deepEqual(p.air.looks?.G ?? null, stage.look, `${where}: the record is what the stage holds`);
      if (want.shown) assert.equal(p.air.aired.G.f0, want.f0, where);
      if (want.shown) assert.equal(p.air.steps?.G ?? 0, want.step, where);
    }
  }
  assert.ok(redraws > 1000, `${redraws} pictures taken back`);
});
