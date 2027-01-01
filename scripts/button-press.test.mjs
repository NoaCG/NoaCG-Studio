// guards: src/control/buttonPress.ts, src/control/dockPress.ts, src/control/takesOut.ts, src/control/markerSender.ts
//
// ONE PRESS OF A DASHBOARD BUTTON (docs/work-specs/dashboard-pages/press-rules.md): what the button
// offers from what is known, that a press sends what the button said or nothing, and that nothing
// follows a turn too soon. The marks, the Takes with no answer and the live marker are the real ones;
// the server is a list of sends that a test answers. The same on the page's own verbs:
// scripts/graphic-verbs.test.mjs, the tests named "a dashboard button".

import test from 'node:test';
import assert from 'node:assert/strict';

const { BUTTON_COLORS, MESSAGE_OUT, STILL_READING, buttonState, createButtonPresses, heardOn, ownColor } = await import('../src/control/buttonPress.ts');
const { createDockPresses, dockRow, REFUSED_SHOW_MS, UNCONFIRMED_MS } = await import('../src/control/dockPress.ts');
const { createTakesOut } = await import('../src/control/takesOut.ts');
const { createMarkerSender } = await import('../src/control/markerSender.ts');

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** One page: cues A and B on Strap, C on Score, D on Bug, which shares a layer with Score. */
function board({ read = true, cues = { A: 'Strap', B: 'Strap', C: 'Score', D: 'Bug' }, layers = [['Score', 'Bug']] } = {}) {
  let now = 10_000;
  let timers = [];
  let n = 0;
  const clock = {
    now: () => now,
    setTimeout: (go, ms) => (timers.push({ id: ++n, at: now + ms, go }), n),
    clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
  };
  const page = { read, known: true, refused: null, ask: () => 'go', names: {}, cues: { ...cues }, auto: true };
  let live = {};
  const mark = (graphic, cue) => { live = { ...live, [graphic]: cue ?? undefined }; };
  const markers = createMarkerSender({ live: () => live, mark, ordered: () => true, mintOid: (i) => `o${i}` });
  const dock = createDockPresses(clock);
  const takes = createTakesOut({ ...clock, mayBeUp: markers.mayBeUp, next: markers.onLayer, ended: dock.over });
  const log = [];
  const sends = [];
  const notes = [];
  /** One press on its way: its commands move the marker at once, and a test answers it. */
  const leave = (what, items) => {
    const { pressed } = markers.stamp([items.map(([graphic, cue]) => ({ graphic, msg: { t: 'cue', cue } }))]);
    markers.press(pressed);
    for (const [graphic, cue] of items) mark(graphic, cue);
    log.push(what);
    let resolve;
    const answer = new Promise((ok) => { resolve = ok; });
    const over = async (outcome, settle) => { settle(); resolve(outcome); await tick(); draw(); };
    sends.push({
      what,
      lands: () => over({ ok: true, note: '' }, () => markers.answer(pressed, () => true)),
      fails: (note = 'the server refused it') => over({ ok: false, note }, () => markers.failed(pressed, 0, [], false)),
      lost: () => over({ ok: false, note: 'may have reached air', uncertain: true }, () => markers.failed(pressed, 0, [], true)),
    });
    return answer;
  };
  const mates = (graphic) => layers.find((l) => l.includes(graphic))?.filter((g) => g !== graphic && markers.onLayer(g)) ?? [];
  let made = 0;
  const verbs = {
    take(cue) {
      const graphic = page.cues[cue];
      const sent = leave(`take ${cue}`, [[graphic, cue], ...mates(graphic).map((g) => [g, null])]);
      takes.follow(graphic, cue, sent, (made += 1));
      return sent;
    },
    out(cue) {
      const graphic = page.cues[cue];
      const up = markers.onLayer(graphic);
      if (up && up !== cue) return Promise.resolve({ ok: false, note: `Out of ${cue} was not sent: ${up} is on ${graphic} now.`, leftOn: up });
      const press = (made += 1);
      return leave(`out ${cue}`, [[graphic, null]]).then((r) => (r.ok && takes.off(graphic, press), r));
    },
    allOut() {
      const press = (made += 1);
      const up = Object.keys(live).filter((g) => live[g]);
      return leave('all out', up.map((g) => [g, null])).then((r) => (r.ok && up.forEach((g) => takes.off(g, press)), r));
    },
  };
  const facts = (id) => ({
    kind: 'graphic', cueId: id, name: page.names[id] ?? id, target: page.cues[id] ?? null, read: page.read, known: page.known,
    live: live[page.cues[id]] ?? null, heardUp: markers.heardUp(page.cues[id]), next: markers.onLayer(page.cues[id]), mayBeUp: markers.mayBeUp(page.cues[id], id), taking: takes.of(id), refused: page.refused,
  });
  const presses = createButtonPresses({ now: clock.now, facts, dock, ask: (id, at) => page.ask(id, at), send: (id, action) => verbs[action](id), note: (text) => notes.push(text) });
  const state = (id) => buttonState(facts(id));
  const all = Object.keys(cues);
  const draw = () => {
    takes.reconcile(live);
    dock.reconcile((id) => (page.cues[id] ? markers.heardUp(page.cues[id]) === id : null));
    if (page.auto) presses.drew(all.map((id) => [id, state(id).offer]));
  };
  draw();
  const wait = async (ms) => {
    const until = now + ms;
    for (;;) {
      const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((t) => t !== next);
      now = next.at;
      next.go();
      await tick();
      draw();
    }
    now = until;
  };
  const press = async (id, button = id, at = now) => {
    presses.down(button, id, at);
    presses.up(button);
    await tick();
    draw();
  };
  return {
    page, presses, press, wait, draw, state, log, sends, notes, verbs, takes, facts, now: () => now,
    last: () => sends[sends.length - 1],
    marks: () => dock.get().size,
    /** What the button says under its name. */
    said: (id) => dockRow(dock.get().get(id), state(id).offer === 'out', now).note,
    /** Another screen's cue row on a graphic. */
    foreign: (graphic, cue) => { markers.withoutOwn([{ graphic, msg: { t: 'cue', cue } }]); mark(graphic, cue); draw(); },
    async up(id) { void verbs.take(id); await sends.at(-1).lands(); log.length = 0; await wait(2000); },
  };
}
const see = (b, id) => { const { offer, look, word } = b.state(id); return [offer, look, word]; };

// ── What a button offers (R1) ───────────────────────────────────────────────────────────────────

test('a button offers what the facts say, and its own colour only while the cue is known to be off', () => {
  const base = { kind: 'graphic', cueId: 'A', name: 'A', target: 'Strap', read: true, known: true, live: null, heardUp: null, next: null, refused: null };
  const up = { live: 'A', heardUp: 'A', next: 'A' };
  for (const [why, facts, want] of [
    ['deleted', { ...up, target: null }, [null, 'gone', 'This cue was deleted']],
    ['not read yet', { ...up, read: false }, [null, 'checking', 'Checking']],
    ['not read yet, its own Take out', { read: false, taking: 'sending' }, ['out', 'sending', 'Sending']],
    ['its Take out', { taking: 'sending', live: 'A', next: 'A' }, ['out', 'sending', 'Sending']],
    ['its Take not answered', { taking: 'unanswered' }, ['out', 'sending', 'No reply']],
    ['up, and what takes it off is out', { heardUp: 'A' }, ['out', 'sending', 'Sending']],
    ['the same while the marker still names it', { heardUp: 'A', live: 'A' }, ['out', 'sending', 'Sending']],
    ['on its way without a Take of its own, another cue up', { heardUp: 'B', live: 'A', next: 'A' }, ['out', 'sending', 'Sending']],
    ['another cue on its way there', { heardUp: 'A', live: 'B', next: 'B' }, ['out', 'sending', 'Sending']],
    ['on air', up, ['out', 'air', 'On air']],
    ['last heard on air', { ...up, known: false }, ['out', 'last', 'On air?']],
    ['not published', { ...up, held: 'local' }, ['out', 'up', 'Not live']],
    ['a practice', { ...up, practice: true }, ['out', 'practice', 'On air']],
    ['off', {}, ['take', 'off', 'Off air']],
    ['another cue up', { live: 'B', heardUp: 'B', next: 'B' }, ['take', 'off', 'Off air']],
    ['off as last heard', { known: false }, ['take', 'checking', 'Checking']],
  ]) {
    const state = buttonState({ ...base, ...facts });
    assert.deepEqual([state.offer, state.look, state.word], want, why);
    assert.equal(state.own, state.look === 'off', why);
  }
  assert.equal(buttonState({ ...base, refused: 'no' }).refused, 'no');
  assert.equal(buttonState({ ...base, ...up, refused: 'no' }).refused, null, 'an Out is never greyed');
});

test('a Take that the page asks about waits for the answer; an Out and a refused Take are never asked', async () => {
  const b = board();
  const asked = [];
  let says = 'held';
  b.page.ask = (id, at) => (asked.push([id, at]), says);
  const down = b.now();
  await b.press('A');
  assert.deepEqual([asked, b.log], [[['A', down]], []]);
  assert.deepEqual(see(b, 'A'), ['take', 'off', 'Off air'], 'the button marks nothing while the page asks');
  says = 'yes';
  await b.press('A');
  assert.deepEqual(b.log, ['take A'], 'the same button again is the yes, and no double click of the press that asked');
  await b.last().lands();
  await b.wait(2000);
  await b.press('A');
  assert.equal(asked.length, 2);
  assert.deepEqual(b.log, ['take A', 'out A']);
  b.page.refused = 'no.';
  await b.press('C');
  assert.equal(asked.length, 2);
  assert.equal(b.notes.at(-1), 'C: Take was not sent: no.');
});

test('no colour that could be taken for live is worn, and the six pass', () => {
  for (const color of Object.values(BUTTON_COLORS)) assert.equal(ownColor(color), color);
  for (const color of ['#ff0000', '#ffb300', '#ff4f8b', '#e11d48', '#ffff00', '#b91c1c']) assert.equal(ownColor(color), null, color);
  for (const color of ['#7dd3fc', '#c4b5fd', '#5eead4', '#a5b4fc', '#808080', '#ffffff', '#000000', '#84cc16']) assert.equal(ownColor(color), color, color);
  assert.equal(ownColor('red'), null);
});

test('4,000 buttons are judged and drawn in under 5 ms', () => {
  const b = board();
  const facts = Array.from({ length: 4000 }, (_, i) => ({ ...b.facts('A'), cueId: `c${i}` }));
  const drawn = () => b.presses.drew(facts.map((f) => [f.cueId, buttonState(f).offer]));
  for (let i = 0; i < 20; i += 1) drawn();
  const took = Array.from({ length: 9 }, () => { const from = performance.now(); drawn(); return performance.now() - from; }).sort((x, y) => x - y);
  assert.ok(took[0] < 5, `${took[0]} ms`);
});

// ── One press (R2) ──────────────────────────────────────────────────────────────────────────────

test('a press sends what the button said as it went down, or nothing and says why', async () => {
  for (const [why, change] of [
    ['moved to another graphic', (b) => { b.page.cues.A = 'Score'; }],
    ['deleted', (b) => { delete b.page.cues.A; }],
    ['taken by another screen', (b) => b.foreign('Strap', 'A')],
    ['away and back', (b) => { b.foreign('Strap', 'A'); b.foreign('Strap', null); }],
    ['changed and not drawn yet', (b) => { b.page.auto = false; b.foreign('Strap', 'A'); }],
  ]) {
    const b = board();
    b.presses.down('1', 'A', b.now());
    change(b);
    b.presses.up('1');
    await tick();
    assert.deepEqual(b.log, [], why);
    assert.deepEqual(b.notes, ['A changed while you pressed, so nothing was sent.'], why);
    assert.equal(b.said('A'), b.notes[0], why);
    await b.wait(REFUSED_SHOW_MS);
    assert.equal(b.said('A'), null);
  }
  const b = board();
  b.presses.down('1', 'A', b.now());
  b.page.names.A = 'Anna';
  b.presses.up('1');
  assert.deepEqual(b.log, ['take A'], 'a new name is the same cue');
});

test('an Out waits for no other finger, and leaves its press as it was', async () => {
  const b = board();
  b.presses.click('3', 'C', b.now());
  await b.sends[0].lands();
  await b.wait(3000);
  assert.deepEqual(b.log, ['take C']);
  b.presses.down('1', 'A', b.now(), 1);
  b.presses.down('3', 'C', b.now(), 2);
  b.presses.up('3', 2);
  assert.deepEqual(b.log, ['take C', 'out C']);
  b.presses.up('1', 1);
  assert.deepEqual(b.log, ['take C', 'out C', 'take A']);
});

test('a press that ends elsewhere sends nothing and says nothing, and another finger neither replaces it nor ends it', async () => {
  const b = board();
  for (const end of [() => b.presses.up('2'), () => b.presses.up(null), () => { b.presses.cancel(); b.presses.up('1'); }]) {
    b.presses.down('1', 'A', b.now());
    end();
  }
  assert.deepEqual([b.log, b.notes], [[], []]);
  b.presses.down('1', 'A', b.now(), 1);
  b.presses.down('2', 'C', b.now(), 2);
  b.presses.click('2', 'C', b.now());
  b.presses.up('2', 2);
  assert.deepEqual(b.log, []);
  b.presses.up('1', 1);
  assert.deepEqual(b.log, ['take A']);
  // An up that never came: the same finger's next press goes.
  b.presses.down('4', 'B', b.now(), 1);
  b.presses.down('4', 'D', b.now(), 1);
  b.presses.up('4', 1);
  assert.deepEqual(b.log, ['take A', 'take D']);
  await b.wait(1000);
  b.presses.click('3', 'C', b.now());
  assert.deepEqual(b.log, ['take A', 'take D', 'take C'], 'a click with no down');
});

test('a press made while the button still said Checking is held, though the browser hands it over after the page has read', async () => {
  for (const up of [true, false]) {
    const b = board({ read: false });
    const at = b.now();
    await b.wait(100);
    b.page.read = true;
    if (up) b.foreign('Strap', 'A');
    else b.draw();
    await b.press('A', 'A', at);
    assert.deepEqual([b.log, b.notes], [[], ['A changed while you pressed, so nothing was sent.']]);
    await b.wait(10);
    await b.press('A');
    assert.deepEqual(b.log, [up ? 'out A' : 'take A']);
    // Checking once more, as after a publish.
    await b.last()[up ? 'fails' : 'lands']();
    await b.wait(1000);
    const shown = b.state('A').offer;
    b.page.read = false;
    b.draw();
    const again = b.now();
    await b.wait(100);
    b.page.read = true;
    b.draw();
    await b.press('A', 'A', again);
    assert.equal(b.log.length, 1);
    await b.press('A');
    assert.equal(b.log.at(-1), `${shown} A`);
  }
});

test('what cannot be sent says why: a deleted cue, a page still reading, a refused Take', async () => {
  const b = board({ read: false });
  await b.press('A');
  assert.deepEqual([b.log, b.notes, b.said('A')], [[], [STILL_READING], STILL_READING]);
  b.page.read = true;
  b.foreign('Strap', 'A');
  await b.press('A');
  assert.deepEqual(b.log, ['out A'], 'read: what is up can be taken off at once');
  delete b.page.cues.C;
  b.draw();
  await b.press('C');
  assert.equal(b.said('C'), 'This cue was deleted.');
  b.page.refused = 'the outputs do not have it';
  await b.press('D');
  assert.deepEqual(b.log, ['out A']);
  assert.equal(b.notes.at(-1), 'D: Take was not sent: the outputs do not have it');
});

// ── Just after a turn (R3) ──────────────────────────────────────────────────────────────────────

test('a double click is one press, on Take and on Out, whenever the answer comes and whether or not the page drew', async () => {
  for (const drawn of [true, false]) {
    const b = board();
    b.page.auto = drawn;
    await b.press('A');
    await b.wait(120);
    await b.press('A');
    assert.deepEqual([b.log, b.notes], [['take A'], []]);
    b.page.auto = true;
    b.draw();
  }
  for (const answer of [20, 300]) {
    const b = board();
    await b.up('A');
    await b.press('A');
    const out = b.last();
    if (answer < 120) { await b.wait(answer); await out.lands(); }
    await b.wait(120);
    await b.press('A');
    if (answer > 120) { await b.wait(answer - 120); await out.lands(); }
    await b.wait(200);
    await b.press('A');
    assert.deepEqual([b.log, b.notes], [['out A'], []], `answered after ${answer} ms`);
    await b.wait(750);
    await b.press('A');
    assert.deepEqual(b.log, ['out A', 'take A']);
  }
});

test('a press just after another screen turned the button is held and explained; after it the press goes', async () => {
  for (const [ms, goes] of [[10, false], [300, false], [690, false], [710, true]]) {
    const b = board();
    b.foreign('Strap', 'A');
    const drawn = b.now();
    await b.wait(ms);
    await b.press('A');
    assert.deepEqual(b.log, goes ? ['out A'] : [], `${ms} ms`);
    assert.equal(b.notes.length, goes ? 0 : 1);
    if (goes) continue;
    assert.match(b.notes[0], /^A had just gone on air/);
    // A needed Out is never put off by pressing for it.
    await b.wait(705 - ms);
    assert.ok(b.now() - drawn >= 700);
    await b.press('A');
    assert.deepEqual(b.log, ['out A']);
  }
  const b = board();
  b.foreign('Strap', 'A');
  await b.wait(5000);
  const before = b.now() - 40;
  await b.wait(800);
  b.foreign('Strap', null);
  await b.press('A', 'A', before);
  assert.deepEqual(b.log, [], 'pressed before the turn was drawn, delivered after it');
});

test('a run of clicks never ends in a Take', async () => {
  for (const [every, answer] of [[450, 950], [450, 3000], [410, 100], [450, 100], [600, 100], [300, 100], [300, 950], [650, 3000]]) {
    const b = board();
    await b.up('A');
    await b.press('A');
    const outs = [b.last()];
    let answered = false;
    for (let t = every; t < 9000; t += every) {
      await b.wait(every);
      if (!answered && t >= answer) { answered = true; for (const s of b.sends.slice(1)) await s.lands(); }
      await b.press('A');
    }
    assert.ok(outs.length && answered);
    assert.ok(b.log.every((x) => x === 'out A'), `every ${every} ms, answered at ${answer}: ${b.log}`);
    await b.wait(800);
    await b.press('A');
    assert.equal(b.log.at(-1), 'take A', 'and after a pause the cue can be taken');
  }
});

test('a Take 0.4 to 0.7 s after the own Out turned the button is held, and says so', async () => {
  for (const [ms, goes, words] of [[390, false, 0], [410, false, 1], [690, false, 1], [710, true, 0]]) {
    const b = board();
    await b.up('A');
    await b.press('A');
    await b.wait(100);
    await b.last().lands();
    await b.wait(ms);
    await b.press('A');
    assert.deepEqual([b.log.includes('take A'), b.notes.length], [goes, words], `${ms} ms`);
  }
});

test('an Out that was refused goes again at once, however fast it is pressed', async () => {
  const b = board();
  await b.up('A');
  await b.press('A');
  await b.wait(100);
  await b.last().fails();
  await b.wait(200);
  await b.press('A');
  assert.equal(b.log.length, 1, 'the second half of a double click');
  await b.wait(150);
  await b.press('A');
  assert.deepEqual(b.log, ['out A', 'out A']);
});

test('after a press that was refused, another screen\'s turn is not taken for its own', async () => {
  const b = board();
  await b.up('A');
  await b.press('A');
  await b.wait(100);
  await b.last().fails();
  await b.wait(400);
  b.foreign('Strap', null);
  await b.wait(450);
  await b.press('A');
  assert.deepEqual(b.log, ['out A']);
  assert.match(b.notes.at(-1), /for A had just changed/);
});

test('an Out pressed again after one with no answer turns the button as its own', async () => {
  const b = board();
  await b.up('A');
  await b.press('A');
  await b.wait(3000);
  await b.last().lost();
  await b.wait(500);
  await b.press('A');
  await b.wait(200);
  await b.last().lands();
  const said = b.notes.length;
  await b.press('A');
  await b.wait(750);
  assert.equal(b.notes.length, said, 'the second half of a double click, not a turn by another');
  await b.press('A');
  assert.deepEqual(b.log, ['out A', 'out A', 'take A']);
});

test('an answer to an Out that was pressed twice is a turn like another screen\'s', async () => {
  const b = board();
  await b.up('A');
  await b.press('A');
  await b.wait(450);
  await b.press('A');
  await b.wait(150);
  for (const s of b.sends.slice(1)) await s.lands();
  await b.wait(450);
  await b.press('A');
  assert.deepEqual([b.log, b.notes.length], [['out A', 'out A'], 1]);
});

test('All out, a failed Take and an own Out answered late are turns like another screen\'s', async () => {
  const b = board();
  await b.up('A');
  void b.verbs.allOut();
  b.draw();
  await b.wait(50);
  await b.last().lands();
  await b.wait(450);
  await b.press('A');
  assert.deepEqual([b.log, b.notes.length], [['all out'], 1]);

  const failed = board();
  await failed.press('A');
  await failed.wait(500);
  await failed.last().fails();
  assert.equal(failed.said('A'), 'the server refused it');
  await failed.wait(100);
  await failed.press('A');
  assert.deepEqual(failed.log, ['take A']);

  const late = board();
  await late.up('A');
  await late.press('A');
  await late.wait(1100);
  await late.last().lands();
  await late.wait(500);
  await late.press('A');
  assert.deepEqual(late.log, ['out A'], 'past the double click, and still held');
});

test('the wait is one per cue: two buttons of it share it, and other buttons in between do not end it', async () => {
  const b = board();
  await b.press('A', 'one');
  await b.wait(100);
  await b.press('A', 'two');
  await b.press('C');
  assert.deepEqual(b.log, ['take A', 'take C']);
});

// ── Take and Out while there is no answer (R4, R5) ──────────────────────────────────────────────

test('Out works half a second after a Take that nobody answered, its late answer changes nothing, and the cue can be taken again', async () => {
  for (const end of ['out', 'all out']) {
    const b = board();
    await b.press('A');
    const take = b.last();
    await b.wait(500);
    if (end === 'out') await b.press('A');
    else { void b.verbs.allOut(); b.draw(); }
    assert.equal(b.log.at(-1), end === 'out' ? 'out A' : 'all out');
    await take.lost();
    assert.equal(b.state('A').offer, 'out', 'until the Out is answered');
    await b.last().lands();
    assert.deepEqual(see(b, 'A'), ['take', 'off', 'Off air']);
    assert.equal(b.said('A'), null, 'nothing is left to say of the Take');
    await b.wait(1500);
    await b.press('A');
    assert.equal(b.log.at(-1), 'take A');
  }
});

test('a Take never answered reads No reply until something settles it, and says after 30 seconds that it was not confirmed', async () => {
  const b = board();
  await b.press('A');
  await b.last().lost();
  assert.deepEqual(see(b, 'A'), ['out', 'sending', 'No reply']);
  await b.wait(UNCONFIRMED_MS + 10);
  assert.deepEqual(see(b, 'A'), ['out', 'sending', 'No reply'], 'it may be on air');
  assert.match(b.said('A'), /was not confirmed/);
  await b.press('A');
  assert.equal(b.log.at(-1), 'out A');
  await b.last().lands();
  assert.deepEqual(see(b, 'A'), ['take', 'off', 'Off air']);
  // With another cue marked there, the air's state counts again after the 30 seconds.
  const two = board();
  await two.up('B');
  await two.press('A');
  await two.last().lost();
  await two.wait(UNCONFIRMED_MS + 10);
  assert.deepEqual([see(two, 'A'), two.state('B').word], [['take', 'off', 'Off air'], 'On air']);
});

test('another cue heard since ends an unanswered Take, and neither what was up before it nor an earlier press does', async () => {
  const b = board();
  await b.up('B');
  await b.press('A');
  await b.last().lost();
  assert.equal(b.state('A').word, 'No reply', 'B was up before');
  b.foreign('Strap', 'X');
  assert.deepEqual([see(b, 'A'), b.said('A')], [['take', 'off', 'Off air'], null]);
  await b.wait(800);
  await b.press('A');
  assert.equal(b.log.at(-1), 'take A');

  const two = board();
  await two.press('B');
  const first = two.last();
  await two.press('A');
  await first.lands();
  assert.deepEqual(see(two, 'A'), ['out', 'sending', 'Sending'], "B's answer is of an earlier press");
});

test('another screen\'s cue heard while the Take was still being sent ends it as soon as it is given up, this page\'s own does not', async () => {
  const b = board();
  // The page may draw between the Take's answer and the press's own.
  b.takes.subscribe(b.draw);
  await b.press('A');
  await b.wait(1000);
  b.foreign('Strap', 'X');
  assert.equal(b.state('A').word, 'Sending');
  await b.wait(3000);
  await b.last().lost();
  b.draw();
  assert.deepEqual([see(b, 'A'), b.said('A')], [['take', 'off', 'Off air'], null]);
  await b.wait(800);
  await b.press('A');
  assert.equal(b.log.at(-1), 'take A');

  const two = board();
  await two.press('B');
  await two.press('A');
  two.foreign('Strap', null);
  await two.sends[0].lands();
  await two.sends[1].lost();
  assert.equal(two.state('A').word, 'No reply');
});

test('an Out ends the Takes of its own graphic only', async () => {
  const b = board();
  await b.up('A');
  await b.press('C');
  await b.last().lost();
  await b.press('A');
  await b.last().lands();
  assert.deepEqual([b.state('A').word, b.state('C').word], ['Off air', 'No reply']);
});

test('a Take whose row is heard after all says nothing more', async () => {
  const b = board();
  await b.press('A');
  await b.last().lost();
  await b.wait(5000);
  b.foreign('Strap', 'A');
  await b.wait(UNCONFIRMED_MS);
  assert.deepEqual([b.state('A').word, b.said('A')], ['On air', null]);
});

test('an Out answered after a Take pressed since leaves that Take alone, and a cue known to have landed is Sending while the next is on its way', async () => {
  const b = board();
  await b.up('A');
  await b.press('A');
  const out = b.last();
  void b.verbs.take('A');
  const again = b.last();
  await again.lost();
  await out.lands();
  assert.equal(b.state('A').word, 'No reply');

  const two = board();
  await two.press('A');
  const first = two.last();
  void two.verbs.take('B');
  await first.lands();
  assert.deepEqual(see(two, 'A'), ['out', 'sending', 'Sending']);
});

test('a press that a later one took the place of says nothing, nor does an Out with nothing left to take off', async () => {
  for (const outcome of [{ ok: false, note: 'A later press replaced it.', replaced: true }, { ok: false, note: '' }]) {
    const b = board();
    b.verbs.take = () => Promise.resolve(outcome);
    await b.press('A');
    assert.deepEqual([b.notes, b.said('A'), b.marks()], [[], null, 0]);
  }
});

test('an Out with no answer never reads Off air, and can be pressed again', async () => {
  const b = board();
  await b.up('A');
  await b.press('A');
  for (let i = 0; i < 5; i += 1) {
    await b.wait(2000);
    assert.deepEqual(see(b, 'A'), ['out', 'sending', 'Sending']);
  }
  await b.press('A');
  assert.deepEqual(b.log, ['out A', 'out A']);
});

test('an Out left out because another cue is up says whose graphic it is', async () => {
  const b = board();
  await b.press('A');
  await b.wait(500);
  void b.verbs.take('B');
  // Its own Take has no answer, so it still offers Out.
  b.draw();
  await b.press('A');
  assert.deepEqual(b.log, ['take A', 'take B']);
  assert.equal(b.said('A'), 'Out of A was not sent: B is on Strap now.');
});

test('one graphic pressed A, B, A within 0.4 seconds holds the last, and half a second on it is an Out', async () => {
  const b = board();
  await b.press('A');
  await b.last().lands();
  await b.wait(150);
  await b.press('B');
  await b.wait(150);
  await b.press('A');
  assert.deepEqual([b.log, b.notes], [['take A', 'take B'], []]);
  await b.last().fails();
  await b.wait(500);
  await b.press('A');
  assert.equal(b.log.at(-1), 'out A');
});

test('a press on the old drawing after a sleep is held, and one the server refused as out of date can be made again at once', async () => {
  const b = board();
  await b.up('A');
  b.page.auto = false;
  b.foreign('Strap', null);
  b.presses.down('A', 'A', b.now());
  b.page.auto = true;
  b.draw();
  b.presses.up('A');
  assert.equal(b.log.length, 0);
  b.foreign('Strap', 'A');
  await b.wait(1000);
  await b.press('A');
  await b.wait(500);
  await b.last().fails('Strap was changed from another screen');
  assert.equal(b.said('A'), 'Strap was changed from another screen');
  await b.press('A');
  assert.deepEqual(b.log, ['out A', 'out A']);
});

test('a graphic replaced on its layer reads Sending until the answer, then off', async () => {
  const b = board();
  await b.up('C');
  await b.press('D');
  assert.deepEqual(see(b, 'C'), ['out', 'sending', 'Sending']);
  await b.last().lands();
  assert.deepEqual([see(b, 'C'), see(b, 'D')], [['take', 'off', 'Off air'], ['out', 'air', 'On air']]);
});

test('connection lost: what was up keeps its Out, and what was off is never drawn as off', async () => {
  const b = board();
  await b.up('A');
  b.page.known = false;
  assert.deepEqual([see(b, 'A'), see(b, 'C')], [['out', 'last', 'On air?'], ['take', 'checking', 'Checking']]);
  await b.press('A');
  assert.deepEqual(b.log, ['out A']);
});

// ── A whole folder (folder-rules.md) ────────────────────────────────────────────────────────────

const cueOff = { kind: 'graphic', cueId: 'A', name: 'A', target: 'Strap', read: true, known: true, live: null, heardUp: null, next: null, refused: null };
const cueUp = { ...cueOff, live: 'A', heardUp: 'A', next: 'A' };
const clipOff = { kind: 'server', cueId: 'V', name: 'V', target: 'i', up: false, known: true, read: true, refused: null };
const lightOf = (over = {}) => ({ kind: 'device', cueId: 'L', name: 'L', target: 'L', owed: false, refused: null, ...over });
const folderOf = (members, over = {}) => {
  const holds = members.filter((m) => m.kind !== 'device').length;
  return { kind: 'folder', cueId: 'F', name: 'Opening', target: 'together A B', refused: null, air: { mode: 'together', total: members.length, holds, onAir: [], lit: 'off', following: 0, looping: false, stopped: false }, members, running: false, owed: false, outs: false, missed: false, ...over };
};

test('case 14: a folder offers Out as long as any of it may be up, in the words of its row, and is never drawn as off in doubt', () => {
  for (const [why, members, over, want] of [
    ['removed', [cueUp], { target: null }, [null, 'gone', 'This folder was removed']],
    ['off', [cueOff, clipOff], {}, ['take', 'off', 'Off air']],
    ['one of three', [cueUp, cueOff, clipOff], {}, ['out', 'air', '1 of 3 on air']],
    ['all of it, beside a light', [cueUp, cueUp, lightOf()], {}, ['out', 'air', 'On air']],
    ['one heard, the others still on their way', [cueUp, { ...cueOff, live: 'A', next: 'A', taking: 'sending' }], { running: true }, ['out', 'air', '1 of 2 on air']],
    ['none heard yet', [{ ...cueOff, live: 'A', next: 'A' }, cueOff], {}, ['out', 'sending', 'Sending']],
    ['during its delays, nothing up', [cueOff, cueOff], { running: true }, ['out', 'sending', 'Sending']],
    ['one a second clip follows', [{ ...clipOff, up: true }, clipOff], { air: { mode: 'through', total: 2, holds: 2, onAir: ['V'] } }, ['out', 'air', 'On air']],
    ['connection lost, part of it up', [{ ...cueUp, known: false }, { ...cueOff, known: false }], {}, ['out', 'last', '1 of 2 on air?']],
    ['connection lost, off', [{ ...cueOff, known: false }, clipOff], { missed: true }, ['take', 'checking', 'Checking']],
    ['a clip on a computer without the Bridge', [cueOff, { ...clipOff, known: false, unheard: true }], {}, ['take', 'checking', 'Unknown']],
    ['a graphic no longer in the show', [cueOff, { ...cueOff, target: null }], {}, ['take', 'checking', 'Unknown']],
    ['not published', [{ ...cueUp, held: 'local' }, cueOff], {}, ['out', 'up', 'Not live']],
    ['a file nobody claims', [{ ...clipOff, up: true, held: 'unsure' }, { ...cueUp, held: 'local' }], {}, ['out', 'up', 'On air?']],
    ['a Take with no answer', [cueOff, { ...cueOff, taking: 'unanswered' }], {}, ['out', 'sending', 'No reply']],
    ['not read yet', [cueOff, { ...clipOff, known: false, read: false }], {}, [null, 'checking', 'Checking']],
    // A cue outside the folder's order is up as well: counted by the row, never by the folder's own button.
    ['one of two, beside a cue that only a press takes', [cueUp, cueOff], { air: { mode: 'together', total: 3, holds: 3, onAir: ['A', 'P'], extra: 1 } }, ['out', 'air', '1 of 2 on air']],
    ['only that cue is up', [cueOff, cueOff], { air: { mode: 'together', total: 3, holds: 3, onAir: ['P'], extra: 1 } }, ['take', 'off', 'Off air']],
    ['a light is owed', [cueOff, lightOf({ owed: true })], { owed: true }, ['out', 'owed', 'Out owed']],
    ['owed by the light itself, not by the folder', [cueOff, lightOf({ owed: true })], {}, ['take', 'off', 'Off air']],
    ['its Out messages are going', [lightOf()], { outs: true }, [null, 'sending', 'Sending']],
    ['the last Take put nothing up', [cueOff, cueOff], { missed: true }, ['take', 'missed', 'Not taken']],
    ['practice', [cueUp, cueOff], { practice: true }, ['out', 'practice', '1 of 2 on air']],
  ]) {
    const drawn = folderOf(members.map((m) => ({ ...m, practice: over.practice })), over);
    const { offer, look, word, own } = buttonState({ ...drawn, refused: 'no' });
    assert.deepEqual([offer, look, word], want, why);
    assert.equal(own, look === 'off', `${why}: its own colour`);
    assert.equal(buttonState({ ...drawn, refused: 'no' }).refused, offer === 'take' ? 'no' : null, why);
  }
});

test('a press on a folder sends one folder Take or Out, holds its cues, and a double click is one press', async () => {
  let now = 10_000;
  let facts = folderOf([cueOff, cueOff]);
  const sent = [];
  const notes = [];
  const dock = createDockPresses({ now: () => now, setTimeout: () => 0, clearTimeout: () => {} });
  let answer = () => {};
  const presses = createButtonPresses({ now: () => now, facts: () => facts, dock, ask: () => 'go', send: (id, action) => (sent.push(`${action} ${id}`), new Promise((ok) => { answer = ok; })), note: (text) => notes.push(text) });
  const draw = () => presses.drew([['F', buttonState(facts).offer]]);
  const click = async () => { presses.down('b', 'F', now); presses.up('b'); await tick(); draw(); };
  draw();
  now += 2000;
  await click();
  facts = { ...facts, running: true };
  draw();
  now += 150;
  await click();
  assert.deepEqual(sent, ['take F']);
  // Out in the middle of its delays; the Take's own late answer then says nothing.
  now += 500;
  const late = answer;
  await click();
  assert.deepEqual(sent, ['take F', 'out F']);
  late({ ok: false, note: '' });
  answer({ ok: false, note: 'Out: Opening did not take all of it off. LOGO stayed.' });
  await tick();
  assert.equal(notes.at(-1), 'Out: Opening did not take all of it off. LOGO stayed.');
  assert.match(dock.get().get('F').note, /LOGO stayed/);
  facts = { ...facts, running: false };
  draw();
  now += 2000;
  // Somebody moves a cue out of it, or makes it One by one, under the finger.
  presses.down('b', 'F', now);
  facts = { ...facts, target: 'together A' };
  presses.up('b');
  await tick();
  assert.equal(sent.length, 2);
  assert.equal(notes.at(-1), 'Opening changed while you pressed, so nothing was sent.');
  // Nothing to offer: the press says why.
  facts = folderOf([lightOf()], { outs: true });
  draw();
  now += 2000;
  await click();
  assert.equal(notes.at(-1), MESSAGE_OUT);
  facts = folderOf([cueOff], { target: null });
  draw();
  await click();
  assert.equal(notes.at(-1), 'This folder was removed.');
  assert.equal(sent.length, 2);
});

test('a button of a kind that a newer version made is grey, says to reload, and sends nothing', async () => {
  const newer = { kind: 'newer', cueId: 'g1', name: 'This button', target: null, refused: null };
  assert.deepEqual(buttonState(newer), { offer: null, look: 'gone', word: 'Reload the page to use this button', refused: null, own: false });
  assert.equal(heardOn(newer), null);
  const notes = [];
  const dock = createDockPresses({ now: () => 0, setTimeout: () => 0, clearTimeout: () => {} });
  const presses = createButtonPresses({ now: () => 5000, facts: () => newer, dock, ask: () => assert.fail('asked'), send: () => assert.fail('sent'), note: (text) => notes.push(text) });
  presses.drew([['g1', null]]);
  presses.down('b', 'g1', 5000);
  presses.up('b');
  await tick();
  assert.deepEqual(notes, ['Reload the page to use this button.']);
});

// ── A random walk ───────────────────────────────────────────────────────────────────────────────

test('a random walk: a press sends what was drawn at its down, a double click sends once, and Off air is never said of a cue that may be up', async () => {
  const seeds = Number(process.env.BUTTON_WALKS ?? 60);
  for (let seed = 1; seed <= seeds; seed += 1) {
    let s = seed * 7919;
    const random = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const pick = (list) => list[Math.floor(random() * list.length)];
    const b = board();
    const why = [`seed ${seed}`];
    for (let i = 0; i < 80; i += 1) {
      const id = pick(['A', 'B', 'C', 'D']);
      const drawn = b.state(id).offer;
      const before = b.log.length;
      const open = b.sends.filter((x) => !x.done);
      const step = pick(['press', 'press', 'double', 'answer', 'answer', 'wait', 'wait', 'foreign', 'all']);
      why.push(`${step} ${id}`);
      if (step === 'press' || step === 'double') {
        await b.press(id);
        if (step === 'double') { await b.wait(80 + random() * 150); await b.press(id); }
        const sent = b.log.slice(before);
        assert.ok(sent.length <= 1, `${why.join(', ')}: ${sent}`);
        if (sent.length) assert.equal(sent[0], `${drawn} ${id}`, why.join(', '));
      } else if (step === 'answer' && open.length) {
        const one = open[0];
        one.done = true;
        await one[one.what === 'all out' ? 'lands' : pick(['lands', 'lands', 'fails', 'lost'])]();
      } else if (step === 'wait') await b.wait(pick([50, 200, 450, 800, 3000]));
      else if (step === 'foreign') b.foreign(b.page.cues[id], pick([id, null]));
      else if (step === 'all') { void b.verbs.allOut(); b.draw(); }
      for (const cue of ['A', 'B', 'C', 'D']) {
        const { offer, look } = b.state(cue);
        assert.ok(offer, `${why.join(', ')}: ${cue} offers nothing`);
        if (b.facts(cue).heardUp === cue) assert.notEqual(look, 'off', `${why.join(', ')}: ${cue}`);
      }
    }
  }
});

test('under a device\'s name: a warning before its own words, never instead of a press that says something', () => {
  const warns = { word: 'Renamed', title: 'The button is now “Tight”.' };
  const mark = (state, which = 'take') => ({ state, which, at: 0 });
  const of = (over) => { const s = buttonState(lightOf(over)); return [s.look, s.offer, s.under?.word ?? s.word]; };
  assert.deepEqual(of({ shows: '00:12' }), ['off', 'take', '00:12']);
  assert.deepEqual(of({ shows: '00:12', warns }), ['off', 'take', 'Renamed']);
  assert.deepEqual(of({ warns, mark: mark('sent') }), ['off', 'take', 'Renamed']);
  assert.equal(of({ shows: '00:12', alters: true, mark: { ...mark('sent'), fresh: true } })[0], 'sent');
  assert.equal(of({ mark: mark('sent') })[0], 'sent');
  assert.equal(of({ shows: 'Wide', mark: mark('sent') })[0], 'sent', 'another name is no reason to forget the press');
  assert.deepEqual(of({ shows: '00:12', alters: true, mark: mark('sent') }), ['off', 'take', '00:12'], 'a clock goes on being seen');
  assert.deepEqual(of({ shows: '00:12', mark: mark('failed') }).slice(0, 1), ['sent']);
  const fault = buttonState(lightOf({ warns: { word: 'Device fault', title: 'Broken.', goes: true }, mark: mark('sent') }));
  assert.deepEqual([fault.look, fault.word.slice(0, 4), fault.under.title], ['sent', 'Sent', 'Broken.'], 'the press went, and the button says so');
  assert.deepEqual(of({ warns: { word: 'Device fault', title: 'Broken.', goes: true } }), ['off', 'take', 'Device fault']);
  assert.deepEqual(of({ warns, mark: mark('uncertain') }), ['sent', 'take', 'No reply']);
  assert.deepEqual(of({ warns, mark: mark('refused') }), ['sent', 'take', 'Not sent']);
  assert.deepEqual(of({ warns, mark: mark('sending') }), ['sending', null, 'Sending']);
  assert.deepEqual(of({ warns, owed: true }), ['owed', 'out', 'Out owed']);
});
