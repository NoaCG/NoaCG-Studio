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

/**
 * One page, other screens and timed cues on one graphic, against a server that keeps the numbered
 * log's rules (migrations 0071, 0130, 0166): a press is refused as stale when another screen moved
 * the graphic after what the page had heard at the press, an All out never is, and an older press of
 * the page is skipped while its own newer one is the head. An arm row names what the head holds and
 * moves no revision. The page hears the log in order, any distance behind, whatever the answers do.
 */
function logWalk(seed, steps) {
  const random = rng(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const p = logPage({}, { fast: random() < 0.5 });
  const log = [];
  const presses = [];
  const trace = [];
  let heard = 0;
  /** Other screens' moves so far, and how many the page knows of. */
  let moves = 0;
  let known = 0;
  let head = { cue: null, mine: 0 };
  const commit = (press) => {
    press.settled = true;
    if (!press.allOut && press.base < moves) press.fate = 'refused';
    else if (head.mine > press.n) press.fate = 'skipped';
    else {
      press.fate = 'landed';
      head = { cue: press.cue, mine: press.n };
      log.push({ row: press.row, press });
    }
  };
  const check = (when) => {
    const out = presses.filter((q) => !q.answered);
    assert.deepEqual(p.sender.out(), out.length ? ['Bug'] : [], `seed ${seed} ${when}`);
    const ownHeard = Math.max(0, ...presses.filter((q) => q.heard).map((q) => q.n));
    const holds = out.filter((q) => !q.heard && q.n > ownHeard).at(-1);
    assert.equal(p.sender.onLayer('Bug'), holds ? holds.cue : p.on(), `seed ${seed} ${when}: onLayer\n${trace.join('\n')}`);
    // Nothing of this page is out, or landed with its row to come: the marker is the last row heard.
    if (out.some((q) => !q.heard) || presses.some((q) => q.answered === 'landed' && !q.heard)) return;
    assert.equal(p.on(), heard ? log[heard - 1].row.msg.cue : null, `seed ${seed} ${when}: marker\n${trace.join('\n')}`);
  };
  const act = {
    press: () => {
      const allOut = random() < 0.25;
      const cue = allOut || random() < 0.2 ? null : pick(['c1', 'c2', 'c3']);
      presses.push({ ...p.press(cue), n: presses.length + 1, cue, allOut, base: known });
      trace.push(`press ${presses.length} ${allOut ? 'all out' : cue}`);
    },
    theirs: () => {
      const cue = pick(['x1', 'x2', null]);
      moves += 1;
      head = { cue, mine: 0 };
      log.push({ row: p.theirs(cue), moves });
      trace.push(`theirs ${cue}`);
    },
    arm: () => {
      log.push({ row: p.arm(head.cue) });
      trace.push(`arm ${head.cue}`);
    },
    commit: (press) => {
      commit(press);
      trace.push(`commit ${press.n} ${press.fate}`);
    },
    answer: (press) => {
      press.answered = press.fate;
      // A refusal says where the head is: the next press is based on it, its rows unheard.
      if (press.fate === 'refused') known = moves;
      press.answer(press.fate === 'landed');
      trace.push(`answer ${press.n} ${press.fate}`);
    },
    lose: (press) => {
      press.answered = 'lost';
      press.lose();
      trace.push(`lose ${press.n}`);
    },
    hear: () => {
      const { row, press, moves: at } = log[heard];
      heard += 1;
      if (press) press.heard = true;
      if (at) known = Math.max(known, at);
      p.hear(row);
      trace.push(`hear ${press ? press.n : 'other'} ${row.msg.cue}`);
    },
  };
  for (let step = 0; step < steps; step += 1) {
    const going = presses.filter((q) => !q.settled);
    const answers = presses.filter((q) => q.settled && !q.answered);
    const open = presses.filter((q) => !q.answered && !q.heard);
    const kind = pick(['press', 'theirs', 'arm', ...(going.length ? ['commit', 'commit'] : []), ...(answers.length ? ['answer', 'answer'] : []), ...(open.length ? ['lose'] : []), ...(heard < log.length ? ['hear', 'hear', 'hear'] : [])]);
    act[kind](kind === 'commit' ? pick(going) : kind === 'answer' ? pick(answers) : kind === 'lose' ? pick(open) : undefined);
    check(`step ${step}`);
  }
  while (heard < log.length || presses.some((q) => !q.answered)) {
    const press = presses.find((q) => !q.answered);
    if (press && (heard === log.length || random() < 0.5)) {
      if (!press.settled) act.commit(press);
      act.answer(press);
    } else act.hear();
    check('at the end');
  }
  assert.equal(p.on(), head.cue, `seed ${seed}: what airs\n${trace.join('\n')}`);
}

test('4000 seeded walks beside other screens and timed cues: all heard and answered, the marker names what airs (#4565)', () => {
  for (let seed = 1; seed <= 4000; seed += 1) logWalk(seed, 40);
});
