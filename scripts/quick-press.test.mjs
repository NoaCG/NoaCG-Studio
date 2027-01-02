// guards: src/control/quickPress.ts
//
// THE FINGERS ON A GRAPHIC'S OWN CONTROLS (docs/work-specs/dashboard-pages/quick-rules.md Q3 and Q4): what
// counts, what is left out, and what a button says of its presses.

import test from 'node:test';
import assert from 'node:assert/strict';

const { ASK_MS, SAID_MS, createQuickPresses } = await import('../src/control/quickPress.ts');
const tick = () => new Promise((done) => setImmediate(done));

/** A board of one graphic: `parts` are its controls as they are now. */
function board(parts) {
  const b = { now: 10_000, sent: [], notes: [], answers: [], timers: new Map(), parts };
  let next = 0;
  b.presses = createQuickPresses({
    now: () => b.now,
    setTimeout: (run, ms) => (b.timers.set((next += 1), { at: b.now + ms, run }), next),
    clearTimeout: (id) => b.timers.delete(id),
    part: (id) => b.parts[id] && { key: id, name: id, about: 'cue', counts: false, refused: null, run: () => (b.sent.push(id), new Promise((ok, fail) => b.answers.push({ ok, fail }))), ...b.parts[id] },
    note: (text) => b.notes.push(text),
    missed: () => { b.missed = (b.missed ?? 0) + 1; },
  });
  b.click = (id, by = 0) => { b.presses.down(id, b.now, by); b.presses.up(id, by); };
  b.answer = async (i, done = { outcome: 'accepted' }) => { b.answers[i].ok(done); await tick(); };
  b.wait = (ms) => { b.now += ms; for (const [id, t] of [...b.timers]) if (t.at <= b.now && b.timers.delete(id)) t.run(); };
  b.mark = (id) => b.presses.marks.get()[id];
  return b;
}

test('case 1: every quick press of a step counts, with every finger, whatever its answers do', async () => {
  const b = board({ plus: { counts: true } });
  for (let i = 0; i < 4; i += 1) { b.click('plus'); b.wait(30); }
  // Three fingers down together, up in another order.
  for (const by of [1, 2, 3]) b.presses.down('plus', b.now, by);
  for (const by of [2, 3, 1]) b.presses.up('plus', by);
  assert.equal(b.sent.length, 7);
  assert.equal(b.mark('plus').state, 'sending');
  for (const i of [6, 0, 3, 2, 1, 5]) await b.answer(i);
  assert.equal(b.mark('plus').state, 'sending', 'one is still out');
  await b.answer(4);
  assert.equal(b.mark('plus'), undefined);
  assert.equal(b.sent.length, 7);
});

test('case 2: the second half of a double click is left out where nothing is counted, without a word', async () => {
  const b = board({ reset: {}, other: {} });
  b.click('reset');
  b.wait(150);
  b.click('reset');
  b.click('other');
  b.wait(400);
  b.click('reset');
  assert.deepEqual(b.sent, ['reset', 'other', 'reset']);
  assert.deepEqual(b.notes, []);
});

test('case 3: another cue, or another control, under the finger: nothing is sent, and it says so', () => {
  const b = board({ plus: { counts: true, name: 'FALCONS' } });
  b.presses.down('plus', b.now);
  b.parts.plus = { ...b.parts.plus, about: 'cue 2' };
  b.presses.up('plus');
  assert.deepEqual([b.sent, b.notes], [[], ['FALCONS changed while you pressed, so nothing was sent.']]);
  b.presses.down('plus', b.now);
  b.parts.plus = { ...b.parts.plus, key: 'minus' };
  b.presses.up('plus');
  b.presses.down('plus', b.now);
  delete b.parts.plus;
  b.presses.up('plus');
  assert.equal(b.sent.length, 0);
  assert.equal(b.notes.length, 3);
});

test('case 11: up elsewhere, a page turn and an unknown finger send nothing and say nothing', () => {
  const b = board({ plus: { counts: true }, minus: { counts: true } });
  b.presses.down('plus', b.now, 1);
  b.presses.up('minus', 1);
  b.presses.down('plus', b.now, 1);
  b.presses.down('minus', b.now, 2);
  b.presses.cancel();
  b.presses.up('plus', 1);
  b.presses.up('minus', 2);
  b.presses.up('plus', 9);
  b.presses.down('plus', b.now, 1);
  b.presses.up(null, 1);
  assert.deepEqual([b.sent, b.notes], [[], []]);
  b.presses.click('plus', b.now);
  assert.deepEqual(b.sent, ['plus'], 'a screen reader makes a click alone');
});

test('a press that would do nothing says why, on the button for a while and in the status line', () => {
  const b = board({ start: { refused: 'BUG is off air' } });
  b.click('start');
  assert.deepEqual([b.sent, b.notes, b.mark('start').note], [[], ['BUG is off air'], 'BUG is off air']);
  b.wait(SAID_MS);
  assert.equal(b.mark('start'), undefined);
});

test('one that was refused is said though a later one went, and never hides one still out', async () => {
  const b = board({ plus: { counts: true } });
  b.click('plus');
  b.click('plus');
  await b.answer(0, { outcome: 'refused', note: 'Changed by someone else.' });
  assert.equal(b.mark('plus').state, 'said');
  await b.answer(1);
  assert.equal(b.mark('plus').note, 'Changed by someone else.');
  b.wait(SAID_MS);
  b.click('plus');
  assert.equal(b.mark('plus').state, 'sending');
  b.answers[2].fail(new Error('Offline'));
  await tick();
  assert.deepEqual([b.mark('plus').state, b.mark('plus').note, b.notes.at(-1)], ['said', 'Offline', 'Offline']);
});

test('no answer is a question mark until a later press is answered, or nothing of it can land any more', async () => {
  const b = board({ plus: { counts: true } });
  b.click('plus');
  await b.answer(0, { outcome: 'unknown' });
  assert.equal(b.mark('plus').state, 'unknown');
  b.click('plus');
  await b.answer(1);
  assert.equal(b.mark('plus'), undefined);
  b.click('plus');
  await b.answer(2, { outcome: 'unknown' });
  b.wait(29_000);
  assert.equal(b.mark('plus').state, 'unknown');
  b.wait(1000);
  assert.equal(b.mark('plus'), undefined);
  assert.equal(b.sent.length, 3, 'nothing is ever pressed again by itself');
});

test('a board that is gone says nothing of a late answer', async () => {
  const b = board({ plus: { counts: true } });
  b.click('plus');
  b.presses.dispose();
  await b.answer(0, { outcome: 'refused', note: 'late' });
  assert.equal(b.timers.size, 0);
});

test('an unanswered press stays a question after a refusal, and ends with a later press that went', async () => {
  const b = board({ plus: { counts: true, set: 1 } });
  b.click('plus');
  b.click('plus');
  await b.answer(1);
  await b.answer(0, { outcome: 'unknown' });
  assert.equal(b.mark('plus'), undefined, 'a later one went already');
  b.click('plus');
  await b.answer(2, { outcome: 'unknown' });
  b.click('plus');
  await b.answer(3, { outcome: 'refused', note: 'no' });
  b.wait(SAID_MS);
  assert.equal(b.mark('plus').state, 'unknown');
  b.click('plus');
  await b.answer(4, { outcome: 'accepted', note: 'Counted, without its animation.' });
  assert.equal(b.mark('plus'), undefined);
  assert.equal(b.notes.at(-1), 'Counted, without its animation.');
});

test('another step under the finger is another button', () => {
  const b = board({ plus: { counts: true, set: 1 } });
  b.presses.down('plus', b.now);
  b.parts.plus = { counts: true, set: 3 };
  b.presses.up('plus');
  assert.equal(b.sent.length, 0);
});

test('a question stands for ten seconds, and what it asked about is what the second press sends', async () => {
  const b = board({ send: { set: 'South 90' } });
  b.click('send');
  await b.answer(0, { outcome: 'refused', note: 'Press again to send 40.', asks: true });
  assert.deepEqual([b.mark('send').asks, b.mark('send').note], [true, 'Press again to send 40.']);
  b.wait(ASK_MS - 1);
  assert.equal(b.mark('send').asks, true);
  b.wait(1);
  assert.equal(b.mark('send'), undefined);
  // Another row by the up: nothing goes.
  b.presses.down('send', b.now);
  b.parts.send = { set: 'East 7' };
  b.presses.up('send');
  assert.equal(b.sent.length, 1);
});

test('a board that is mounted again after it was put away shows its marks', async () => {
  const b = board({ send: {} });
  b.presses.dispose();
  b.presses.start();
  b.click('send');
  await b.answer(0, { outcome: 'refused', note: 'no' });
  assert.equal(b.mark('send').note, 'no');
});

test('preview-rules.md V5: a Take while a finger is still on a cue sends nothing, and after it goes', () => {
  const b = board({ anna: { picks: true, counts: true }, take: { takes: true, about: 'ben' } });
  assert.ok(!b.presses.picking());
  b.presses.down('anna', b.now, 1);
  assert.ok(b.presses.picking(), 'so SPACE waits too (P8)');
  b.click('take', 2);
  assert.deepEqual(b.sent, []);
  assert.match(b.notes[0], /still down/);
  b.presses.up('anna', 1);
  assert.ok(!b.presses.picking());
  b.parts.take = { ...b.parts.take, about: 'anna' };
  b.click('take', 2);
  assert.deepEqual(b.sent, ['anna', 'take']);
});

test('preview-rules.md V5: a press that was to go to PREVIEW and did nothing is told', () => {
  const b = board({ anna: { picks: true, counts: true, refused: 'This cue was deleted.' }, ben: { picks: true, counts: true }, plus: { refused: 'No' } });
  b.click('plus');
  b.click('ben');
  b.presses.down('ben', b.now);
  b.presses.up(null);
  assert.equal(b.missed, undefined, 'it went, or the finger slid off');
  b.click('anna');
  assert.equal(b.missed, 1);
  b.presses.down('ben', b.now);
  b.parts.ben = { ...b.parts.ben, about: 'other' };
  b.presses.up('ben');
  assert.equal(b.missed, 2);
  b.presses.down('ben', b.now);
  b.presses.cancel();
  b.presses.cancel();
  assert.equal(b.missed, 3, 'the page turned under it');
  b.presses.down('ben', b.now);
  b.presses.up('other', 0, true);
  assert.equal(b.missed, 4, 'the button went from under the finger');
  assert.match(b.notes.at(-1), /ben changed while you pressed/);
  b.presses.down('ben', b.now);
  delete b.parts.ben;
  b.presses.up(null);
  assert.equal(b.missed, 5, 'deleted, and the finger rolled');
});

test('preview-rules.md V5: what Take is about moves under the finger: nothing is sent', () => {
  const b = board({ take: { takes: true, about: 'ben' } });
  b.presses.down('take', b.now);
  b.parts.take = { ...b.parts.take, about: 'anna' };
  b.presses.up('take');
  assert.deepEqual(b.sent, []);
  assert.match(b.notes[0], /changed while you pressed/);
});

test('preview-rules.md V5: Take of another cue at once after a Take is no second click of it, and a control that is no verb leaves it out', () => {
  const b = board({ take: { takes: true, verb: true, about: 'anna' }, flash: { about: 'anna' } });
  b.click('flash');
  b.parts.flash = { about: 'ben' };
  b.click('flash');
  assert.deepEqual(b.sent.splice(0), ['flash']);
  b.click('take');
  b.wait(100);
  b.click('take');
  assert.equal(b.sent.length, 1);
  b.parts.take = { ...b.parts.take, about: 'ben' };
  b.wait(100);
  b.click('take');
  assert.equal(b.sent.length, 2);
});

test('preview-rules.md V5: a Take that was grey as the finger went down sends nothing when it no longer is', () => {
  const b = board({ take: { takes: true, about: 'ben', refused: 'Ben is up already.' } });
  b.presses.down('take', b.now);
  b.parts.take = { ...b.parts.take, refused: null };
  b.presses.up('take');
  assert.deepEqual(b.sent, []);
  assert.match(b.notes[0], /changed while you pressed/);
  b.click('take');
  assert.equal(b.sent.length, 1);
});

test('waiting-rules.md S4: a second Update so soon goes too where a figure changed in between, and a double click of it does not', () => {
  const b = board({ update: { key: 'verb update', verb: true, sends: '4' } });
  b.click('update');
  b.now += 100;
  b.click('update');
  assert.equal(b.sent.length, 1);
  b.parts.update.sends = '5';
  b.click('update');
  assert.equal(b.sent.length, 2);
});
