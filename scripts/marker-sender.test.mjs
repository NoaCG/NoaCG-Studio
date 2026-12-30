// guards: src/control/markerSender.ts, src/control/liveCue.ts
//
// One sender's live marker from its answers and the log's rows, as the production page's sender
// drives it: a Take whose send fails gives the marker back (#1713), a row of a press that
// got no answer lands it late, and on protocol 1 the last answer stands (#1721).

import test from 'node:test';
import assert from 'node:assert/strict';
import { withLiveCue } from '../src/control/liveCue.ts';
import { createMarkerSender } from '../src/control/markerSender.ts';

/** A page whose marker starts at `live`; `fast` stands in for the fast road's move at the press. */
function page(live = {}, ordered = true) {
  const state = { live, ordered };
  const sender = createMarkerSender({
    live: () => state.live,
    mark: (graphic, cue) => (state.live = withLiveCue(state.live, graphic, cue)),
    ordered: () => state.ordered,
    mintOid: (n) => `oid-${n}`,
  });
  const take = (graphic, cue) => {
    const { batches, pressed } = sender.stamp([[{ graphic, msg: { t: 'play' } }, { graphic, msg: { t: 'cue', cue } }]]);
    sender.press(pressed);
    state.live = withLiveCue(state.live, graphic, cue);
    return { batches, pressed };
  };
  return { state, sender, take };
}

test('a Take whose send fails gives the marker back to what stood before it (#1713)', () => {
  const { state, sender, take } = page({ Bug: 'c0' });
  const { batches, pressed } = take('Bug', 'c1');
  assert.equal(batches[0][1].msg.oid, 'oid-1', 'the marker leaves with its own id');
  assert.equal(state.live.Bug, 'c1', 'moved at the press');
  sender.answer(pressed, () => false);
  assert.equal(state.live.Bug, 'c0');
  assert.deepEqual(sender.out(), []);
});

test('a Take with no answer whose row is heard later is marked on air after all', () => {
  const { state, sender, take } = page({});
  const { batches, pressed } = take('Bug', 'c1');
  sender.failed(pressed, 0, [], true);
  assert.equal(state.live.Bug, undefined);
  sender.heardOwn(batches[0]);
  assert.equal(state.live.Bug, 'c1');
});

test('own cue rows are left to the answers; another screen\'s are applied and stand over a failure', () => {
  const { state, sender, take } = page({ Bug: 'c0' });
  const { batches, pressed } = take('Bug', 'c1');
  const foreign = { graphic: 'Bug', msg: { t: 'cue', cue: 'x1', oid: 'other' } };
  const heard = [];
  assert.deepEqual(sender.withoutOwn([...batches[0], foreign], undefined, (graphic, cue) => heard.push([graphic, cue])), [batches[0][0], foreign]);
  assert.deepEqual(heard, [['Bug', 'x1']]);
  state.live = { Bug: 'x1' };
  sender.answer(pressed, () => false);
  assert.equal(state.live.Bug, 'x1');
});

test('on protocol 1 the last answer stands, not the newest press (#1721)', () => {
  for (const [ordered, want] of [[false, 'c1'], [true, 'c2']]) {
    const { state, sender, take } = page({}, ordered);
    const first = take('Bug', 'c1');
    const second = take('Bug', 'c2');
    sender.answer(second.pressed, () => true);
    sender.answer(first.pressed, () => true);
    assert.equal(state.live.Bug, want, ordered ? 'protocol 2' : 'protocol 1');
  }
});

// ── Where a press stands beside another screen's command (#4565) ────────────────────────────────

/** `page`, with one press at a time and the log's rows handed over one by one, as the follow does. */
function logPage(live = {}, { ordered = true, fast = true } = {}) {
  const { state, sender } = page(live, ordered);
  let ids = 0;
  const press = (cue, graphic = 'Bug') => {
    const { batches, pressed } = sender.stamp([[{ graphic, msg: { t: 'cue', cue } }]]);
    sender.press(pressed);
    if (fast) state.live = withLiveCue(state.live, graphic, cue);
    return { row: batches[0][0], pressed, answer: (landed) => sender.answer(pressed, () => landed), lose: () => sender.failed(pressed, 0, [], true) };
  };
  const hear = (row, applied) => {
    const late = sender.heardOwn([row]);
    for (const item of sender.withoutOwn([row], applied)) if (!applied?.(item.msg)) state.live = withLiveCue(state.live, item.graphic, item.msg.cue);
    return late;
  };
  const theirs = (cue, graphic = 'Bug') => ({ graphic, msg: { t: 'cue', cue, oid: `theirs-${(ids += 1)}` } });
  /** A timed cue's arm or fire row: the server writes it, with no id. */
  const arm = (cue, graphic = 'Bug') => ({ graphic, msg: { t: 'cue', cue, arm: { state: 'armed' } } });
  return { state, sender, press, hear, theirs, arm, on: (graphic = 'Bug') => state.live[graphic] ?? null };
}

test("a late answer never marks over another screen's newer Out or Take (#4565)", () => {
  for (const ordered of [true, false]) {
    for (const fast of [true, false]) {
      for (const cue of [null, 'x1']) {
        for (const end of ['landed', 'skipped', 'lost']) {
          const p = logPage({}, { ordered, fast });
          const mine = p.press('c1');
          p.hear(mine.row);
          p.hear(p.theirs(cue));
          assert.equal(p.sender.onLayer('Bug'), cue, 'a live press acts on what is there');
          assert.deepEqual(p.sender.out(), ['Bug'], 'unanswered until its answer');
          if (end === 'lost') mine.lose();
          else mine.answer(end === 'landed');
          assert.equal(p.on(), cue, JSON.stringify({ ordered, fast, end }));
          assert.deepEqual(p.sender.out(), []);
          if (!ordered) continue;
          assert.deepEqual(p.hear(mine.row), [], 'its row again, from the boot and the follow');
          assert.equal(p.on(), cue, 'moves nothing');
        }
      }
    }
  }
});

test("a press that landed after another screen's row is marked, whenever its row and answer come (#4565)", () => {
  for (const ordered of [true, false]) {
    for (const answerFirst of [true, false]) {
      const p = logPage({}, { ordered });
      const mine = p.press('c1');
      p.hear(p.theirs('x1'));
      assert.equal(p.on(), 'x1');
      if (answerFirst) mine.answer(true);
      p.hear(mine.row);
      if (!answerFirst) mine.answer(true);
      assert.equal(p.on(), 'c1');
    }
  }
});

test("an Out or a Take answered before the older row of somebody else is heard: its own row puts it right (#4565)", () => {
  for (const cue of [null, 'c1']) {
    for (const lost of [false, true]) {
      for (const kind of ['theirs', 'arm']) {
        const p = logPage({ Bug: 'c0' });
        const mine = p.press(cue);
        if (lost) mine.lose();
        else mine.answer(true);
        p.hear(p[kind]('c0'));
        assert.equal(p.on(), 'c0', 'a row is never held back');
        assert.equal(p.hear(mine.row).length, lost ? 1 : 0, 'only a press with no answer landed after all');
        assert.equal(p.on(), cue, `${kind}, answer lost ${lost}`);
      }
    }
  }
});

test('an All out that stalls and commits last is off, though a newer Take of this page landed before it (#4565)', () => {
  for (const when of ['answered', 'lost', 'out']) {
    const p = logPage({ Bug: 'c0' });
    const allOut = p.press(null);
    const take = p.press('c2');
    take.answer(true);
    p.hear(take.row);
    p.hear(p.theirs('x1'));
    if (when === 'answered') allOut.answer(true);
    if (when === 'lost') allOut.lose();
    p.hear(allOut.row);
    assert.equal(p.on(), null, when);
    if (when === 'out') allOut.answer(true);
    assert.equal(p.on(), null, when);
  }
});

test("a landed press whose row never comes holds back no row after another screen's (#4565)", () => {
  const p = logPage({ Bug: 'c0' });
  const allOut = p.press(null);
  p.press('c2').answer(true);
  p.hear(p.theirs('x1'));
  p.hear(allOut.row);
  assert.equal(p.on(), null);
});

test('with a newer press out: what its failure gives back, and what it lands on (#4565)', () => {
  for (const ordered of [true, false]) {
    for (const landed of [true, false]) {
      const p = logPage({ Bug: 'c0' }, { ordered });
      const older = p.press('c1');
      p.hear(older.row);
      p.hear(p.theirs('x1'));
      const newer = p.press('c2');
      older.answer(true);
      assert.equal(p.on(), 'c2', 'the newer press stands meanwhile');
      newer.answer(landed);
      assert.equal(p.on(), landed ? 'c2' : 'x1');
    }
  }
  // Three out: the second landed, its row still to come, when the first one's is heard.
  for (const late of [false, true]) {
    const p = logPage({ Bug: 'c0' });
    const one = p.press('c1');
    const two = p.press('c2');
    if (late) two.answer(true);
    if (late) one.answer(true);
    const three = p.press('c3');
    if (!late) two.answer(true);
    p.hear(one.row);
    assert.equal(p.on(), 'c3');
    three.answer(false);
    assert.equal(p.on(), 'c2', 'the second is on air');
    p.hear(two.row);
    assert.equal(p.on(), 'c2');
  }
});

test("the layer holds the newer Take heard, not an older one that stalls, when a timed cue's own row follows (#4565)", () => {
  const p = logPage({});
  const older = p.press('c1');
  const newer = p.press('c2');
  p.hear(newer.row);
  p.hear(p.arm('c2'));
  assert.equal(p.sender.onLayer('Bug'), 'c2');
  assert.deepEqual(p.sender.out(), ['Bug']);
  older.answer(false);
  newer.answer(true);
  assert.equal(p.on(), 'c2');
});

test('a send of two graphics with one replaced keeps the other (#4565)', () => {
  const { state, sender } = page({});
  const { batches, pressed } = sender.stamp([[{ graphic: 'Bug', msg: { t: 'cue', cue: 'c1' } }, { graphic: 'Lower', msg: { t: 'cue', cue: 'l1' } }]]);
  sender.press(pressed);
  for (const row of batches[0]) sender.heardOwn([row]);
  sender.withoutOwn([{ graphic: 'Bug', msg: { t: 'cue', cue: null, oid: 'theirs' } }]);
  state.live = withLiveCue(state.live, 'Bug', null);
  sender.answer(pressed, () => true);
  assert.deepEqual(state.live, { Lower: 'l1' });
});

test("a row another screen's is heard twice, or one that changes nothing, moves nothing (#4565)", () => {
  let marks = 0;
  const live = { Bug: 'c1' };
  const sender = createMarkerSender({ live: () => live, mark: () => (marks += 1), ordered: () => true, mintOid: (n) => `oid-${n}` });
  const { batches, pressed } = sender.stamp([[{ graphic: 'Bug', msg: { t: 'cue', cue: 'c1' } }]]);
  sender.press(pressed);
  sender.heardOwn(batches[0]);
  assert.equal(marks, 0, 'a write that changes nothing would still drop a page\'s seed');
  const p = logPage({ Bug: 'c0' });
  const mine = p.press('c1');
  const seen = p.theirs('x1');
  p.hear(seen, () => true);
  mine.answer(false);
  assert.equal(p.on(), 'c0', 'already applied: it was not heard after this press');
});

/** mulberry32: the same seed walks the same way. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("an older press that fails after a newer row was heard gives back the last row heard (#4565)", () => {
  const p = logPage({});
  const allOut = p.press(null);
  const second = p.press('c2');
  const third = p.press('c3');
  p.hear(third.row);
  third.answer(true);
  p.hear(p.theirs('x1'));
  p.hear(allOut.row);
  second.answer(false);
  assert.equal(p.on(), null, 'the All out is the last row heard');
});

/** The page above sends one All out of two graphics; the server takes only `Lower` off, because its
 *  own newer Take on `Bug` committed first. The answer is lost, and `Lower`'s row makes it a landing
 *  for the whole send (hostedControl.ts `sendControlVerbOnce`). */
test("a lost All out heard landing on one graphic never marks over a newer Take's row on another (#4565)", () => {
  for (const answerFirst of [true, false]) {
    const { state, sender } = page({ Bug: 'c0', Lower: 'l0' });
    const send = (...items) => {
      const { batches, pressed } = sender.stamp([items.map(([graphic, cue]) => ({ graphic, msg: { t: 'cue', cue } }))]);
      sender.press(pressed);
      for (const [graphic, cue] of items) state.live = withLiveCue(state.live, graphic, cue);
      return { rows: batches[0], pressed };
    };
    const allOut = send(['Bug', null], ['Lower', null]);
    const take = send(['Bug', 'c2']);
    if (answerFirst) sender.answer(take.pressed, () => true);
    sender.heardOwn([take.rows[0]]);
    if (!answerFirst) sender.answer(take.pressed, () => true);
    sender.heardOwn([allOut.rows[1]]);
    sender.answer(allOut.pressed, () => true);
    assert.deepEqual(state.live, { Bug: 'c2' }, `answer first: ${answerFirst}`);
  }
});

/**
 * One page, other screens and timed cues on two graphics, against a server that keeps the numbered
 * log's rules (migrations 0071, 0130, 0166). A press leaves alone a graphic whose head is the page's
 * own newer press. It is refused whole as stale when another screen moved one of its graphics after
 * what the page knew at the press (never while the head is the page's own, and never an All out), and
 * as superseded when an All out pressed after it has landed. An arm row names what the head holds and
 * moves no revision. The page hears the log in order, any distance behind, whatever the answers do. A
 * lost answer ends as a landing of the whole send once one of its rows was heard, else as a failure.
 */
function logWalk(seed, steps) {
  const random = rng(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const graphics = ['Bug', 'Lower'];
  const fast = random() < 0.5;
  const { state, sender } = page({});
  const on = (graphic) => state.live[graphic] ?? null;
  const log = [];
  const presses = [];
  const trace = [];
  let heard = 0;
  let rows = 0;
  const head = { Bug: { cue: null, mine: 0, moves: 0 }, Lower: { cue: null, mine: 0, moves: 0 } };
  const known = { Bug: 0, Lower: 0 };
  const lastHeard = { Bug: null, Lower: null };
  const commit = (press) => {
    press.settled = true;
    press.landed = [];
    const over = presses.some((q) => q.allOut && q.n > press.n && q.took);
    const mine = press.graphics.filter((g) => head[g].mine <= press.n);
    const stale = !press.allOut && mine.some((g) => head[g].mine === 0 && head[g].moves > press.base[g]);
    if (!over && !stale) press.landed = mine;
    press.took = !over && !stale;
    press.stale = stale;
    for (const g of press.landed) {
      Object.assign(head[g], { cue: press.cue, mine: press.n });
      log.push({ graphic: g, row: press.rows.find((row) => row.graphic === g), press });
    }
  };
  const check = (when) => {
    const why = () => `seed ${seed} ${when}\n${trace.join('\n')}`;
    const open = presses.filter((q) => !q.answered);
    assert.deepEqual([...sender.out()].sort(), graphics.filter((g) => open.some((q) => q.graphics.includes(g))), why());
    for (const g of graphics) {
      const here = presses.filter((q) => q.graphics.includes(g));
      const out = here.filter((q) => !q.answered && !q.heard.has(g));
      const ownHeard = Math.max(0, ...here.filter((q) => q.heard.has(g)).map((q) => q.n));
      const holds = out.filter((q) => q.n > ownHeard).at(-1);
      assert.equal(sender.onLayer(g), holds ? holds.cue : on(g), `onLayer ${g} ${why()}`);
      // Nothing of this page is out there, or landed with its row to come: the last row heard.
      const toCome = here.some((q) => q.landed?.includes(g) && !q.heard.has(g));
      const told = here.some((q) => q.answered === 'landed' && !q.heard.has(g));
      if (out.length === 0 && !(toCome && told)) assert.equal(on(g), lastHeard[g], `marker ${g} ${why()}`);
    }
  };
  const act = {
    press: () => {
      const allOut = random() < 0.25;
      const n = presses.length + 1;
      const to = allOut || random() < 0.2 ? graphics : [pick(graphics)];
      const cue = allOut || random() < 0.2 ? null : `c${n}`;
      const { batches, pressed } = sender.stamp([to.map((graphic) => ({ graphic, msg: { t: 'cue', cue } }))]);
      sender.press(pressed);
      if (fast) for (const g of to) state.live = withLiveCue(state.live, g, cue);
      presses.push({ n, allOut, cue, graphics: to, rows: batches[0], pressed, base: { ...known }, heard: new Set() });
      trace.push(`press ${n} ${allOut ? 'all out' : cue} on ${to}`);
    },
    theirs: () => {
      const graphic = pick(graphics);
      const cue = pick(['x1', 'x2', null]);
      const moves = head[graphic].moves + 1;
      head[graphic] = { cue, mine: 0, moves };
      log.push({ graphic, moves, row: { graphic, msg: { t: 'cue', cue, oid: `theirs-${(rows += 1)}` } } });
      trace.push(`theirs ${cue} on ${graphic}`);
    },
    arm: () => {
      const graphic = pick(graphics);
      log.push({ graphic, row: { graphic, msg: { t: 'cue', cue: head[graphic].cue, arm: { state: 'armed' } } } });
      trace.push(`arm ${head[graphic].cue} on ${graphic}`);
    },
    commit: (press) => {
      commit(press);
      trace.push(`commit ${press.n} on ${press.landed}`);
    },
    answer: (press) => {
      press.answered = press.landed.length ? 'landed' : 'refused';
      // Kinder than the page, which learns another screen's move from its row alone: more orders walked.
      if (press.stale) for (const g of press.graphics) known[g] = head[g].moves;
      sender.answer(press.pressed, (m) => press.landed.includes(m.graphic));
      trace.push(`answer ${press.n} ${press.answered}`);
    },
    lose: (press) => {
      press.answered = press.heard.size ? 'landed' : 'lost';
      if (press.heard.size) sender.answer(press.pressed, () => true);
      else sender.failed(press.pressed, 0, [], true);
      trace.push(`no answer ${press.n} ${press.answered}`);
    },
    hear: () => {
      const { graphic, row, press, moves } = log[heard];
      heard += 1;
      press?.heard.add(graphic);
      if (moves) known[graphic] = Math.max(known[graphic], moves);
      lastHeard[graphic] = row.msg.cue;
      sender.heardOwn([row]);
      for (const item of sender.withoutOwn([row])) state.live = withLiveCue(state.live, item.graphic, item.msg.cue);
      trace.push(`hear ${press ? press.n : 'other'} ${row.msg.cue} on ${graphic}`);
    },
  };
  for (let step = 0; step < steps; step += 1) {
    const going = presses.filter((q) => !q.settled);
    const answers = presses.filter((q) => q.settled && !q.answered);
    const open = presses.filter((q) => !q.answered);
    const kind = pick(['press', 'theirs', 'arm', ...(going.length ? ['commit', 'commit'] : []), ...(answers.length ? ['answer', 'answer'] : []), ...(open.length ? ['lose'] : []), ...(heard < log.length ? ['hear', 'hear', 'hear'] : [])]);
    act[kind](kind === 'commit' ? pick(going) : kind === 'answer' ? pick(answers) : kind === 'lose' ? pick(open) : undefined);
    check(`step ${step}`);
  }
  for (;;) {
    const going = presses.find((q) => !q.settled);
    const press = presses.find((q) => q.settled && !q.answered);
    if (going) act.commit(going);
    else if (press && (heard === log.length || random() < 0.5)) act.answer(press);
    else if (heard < log.length) act.hear();
    else break;
    check('at the end');
  }
  for (const g of graphics) assert.equal(on(g), head[g].cue, `seed ${seed}: what airs on ${g}\n${trace.join('\n')}`);
}

test('4000 seeded walks beside other screens and timed cues: all heard and answered, the marker names what airs (#4565)', () => {
  for (let seed = 1; seed <= 4000; seed += 1) logWalk(seed, 40);
});

test('a Take with no answer may be up until something newer is known to be there', () => {
  for (const [after, want] of [
    [() => {}, true],
    [(s, take) => s.answer(take('b'), () => true), false],
    [(s, take) => s.failed(take('b'), 0, [], false), true],
    [(s) => s.withoutOwn([{ graphic: 'Strap', msg: { t: 'cue', cue: 'x', oid: 'theirs' } }]), false],
    [(s) => s.withoutOwn([{ graphic: 'Strap', msg: { t: 'cue', cue: null, oid: 'theirs' } }]), true],
  ]) {
    const s = createMarkerSender({ live: () => ({ Strap: 'b' }), mark: () => {}, ordered: () => true, mintOid: (n) => `m${n}` });
    const take = (cue) => { const { pressed } = s.stamp([[{ graphic: 'Strap', msg: { t: 'cue', cue } }]]); s.press(pressed); return pressed; };
    s.failed(take('a'), 0, [], true);
    after(s, take);
    assert.equal(s.mayBeUp('Strap', 'a'), want, String(after));
  }
  // A newer press known by its row alone, before the older one is given up.
  const s = createMarkerSender({ live: () => ({}), mark: () => {}, ordered: () => true, mintOid: (n) => `m${n}` });
  const take = (cue) => { const { pressed } = s.stamp([[{ graphic: 'Strap', msg: { t: 'cue', cue } }]]); s.press(pressed); return pressed; };
  const a = take('a');
  const [c] = take('c');
  s.heardOwn([{ graphic: 'Strap', msg: { t: 'cue', cue: 'c', oid: c.oid } }]);
  s.failed(a, 0, [], true);
  assert.equal(s.mayBeUp('Strap', 'a'), false);
});

test('a Take not answered yet is named until its own answer, with or without an Out behind it; an Out alone never is (#5089)', () => {
  const { sender, take } = page({});
  const taken = take('Bug', 'c1');
  assert.deepEqual(sender.takesOut(), ['Bug']);
  const out = sender.stamp([[{ graphic: 'Bug', msg: { t: 'stop' } }, { graphic: 'Bug', msg: { t: 'cue', cue: null } }]]);
  sender.press(out.pressed);
  assert.deepEqual(sender.takesOut(), ['Bug']);
  sender.failed(taken.pressed, 0, [], true);
  assert.deepEqual(sender.takesOut(), []);
  assert.deepEqual(sender.out(), ['Bug']);
});
