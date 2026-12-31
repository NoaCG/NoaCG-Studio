// guards: src/control/phoneVerbs.ts, src/control/phonePresses.ts
//
// WHAT THE PHONE PAGE'S BUTTONS DO (docs/work-specs/phone-page/spec.md D3, D5, D10): whether a press goes,
// what it came to, and that an older press never hides what a newer one said.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createPhonePresses, phonePressLine } = await import('../src/control/phonePresses.ts');
const { airQuestion, createPhoneVerbs, phoneHeld, phoneOuting, phoneTaking } = await import('../src/control/phoneVerbs.ts');
const { REPLACED_NOTE } = await import('../src/control/graphicVerbs.ts');

const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };
const cue = (id, graphic, extra = {}) => ({ id, label: `${graphic} cue`, sourceId: graphic, values: {}, ...extra });

function rig(over = {}) {
  let now = 1_000_000;
  let online = true;
  const presses = createPhonePresses({ now: () => now, setTimeout: () => 0, clearTimeout: () => {}, stopSending: () => {} });
  const line = { shown: null };
  const asked = { now: null };
  const calls = [];
  const live = {};
  const page = {
    away: false, airKnown: true, airLate: null, cues: [cue('b1', 'Bug'), cue('s1', 'Strap')], graphicOf: (c) => c.sourceId, sameLayer: (g) => [g],
    judge: (c) => ({ held: false, cue: c, blocked: null }), takes: new Map(),
    allOut: () => { const call = pending('all'); return call.answer; }, ...over,
  };
  /** Every verb waits until the test answers it; `say` is the verb's own sentence on the note line. */
  const pending = (verb, graphic, say) => {
    const call = { verb, graphic, say };
    call.answer = new Promise((resolve) => { call.done = async (result) => { resolve(result); await settle(); }; });
    calls.push(call);
    return call;
  };
  let saying;
  const verbs = {
    under: async (limit, press, who, say) => {
      assert.equal(who, '');
      saying = say;
      const before = calls.length;
      const made = press();
      if (calls.length > before) calls.at(-1).limit = limit;
      return made;
    },
    takeGraphic: (c, label, direct) => {
      assert.equal(direct, true);
      return Object.assign(pending('take', c.sourceId, saying), { label }).answer;
    },
    outGraphic: (graphic, say) => pending('out', graphic, say).answer,
  };
  const phone = createPhoneVerbs(presses, {
    verbs: () => verbs, page: () => page, liveCue: () => live, online: () => online, note: (fold) => { line.shown = fold(line.shown); },
    ask: (fold) => { asked.now = fold(asked.now); },
  });
  presses.unlock();
  const bump = (graphic, button = 'goal') => { phone.bump(graphic, () => pending('bump', graphic, saying).answer, 'Goal', button); return calls.at(-1); };
  return {
    presses, phone, page, line, asked, calls, live, bump,
    offline: () => { online = false; },
    pass: (ms) => { now += ms; presses.check(); },
    marks: () => presses.get().marks.map((m) => `${m.graphic ?? 'all'} ${m.state}`),
  };
}

test('nothing leaves a phone that is offline, signed out or locked; an Out still leaves while air is not heard', () => {
  const everything = (r) => { r.phone.play('b1'); r.phone.bump('Bug', () => assert.fail('sent'), 'Goal', 'goal'); r.phone.out('Bug'); r.phone.allOut(); };
  for (const stop of [(r) => r.offline(), (r) => { r.page.away = true; }, (r) => r.presses.lock()]) {
    const r = rig();
    stop(r);
    everything(r);
    assert.deepEqual(r.calls, []);
  }
  const deaf = rig({ airKnown: false });
  everything(deaf);
  assert.deepEqual(deaf.calls.map((c) => c.verb), ['out', 'all']);
});

test('while air stays unread a press asks, a yes sends it, and one yes is enough for its graphic until air is known again', async () => {
  const r = rig({ airKnown: false });
  // The buttons are grey for the first moment. A press that comes then all the same, as a yes to another
  // question does, is asked about too.
  r.phone.play('b1');
  assert.ok(r.asked.now);
  r.page.airLate = 1;
  r.bump('Bug');
  assert.deepEqual(r.calls, []);
  assert.equal(airQuestion(r.asked.now, false), 'Can’t see what is on air now. Send “Goal”?');
  r.asked.now.yes();
  assert.equal(r.asked.now, null);
  assert.equal(r.calls.length, 1);
  r.pass(500);
  r.bump('Bug');
  assert.equal(r.calls.length, 2);
  // Another graphic asks for itself, and a newer press is the question that stands.
  r.phone.play('s1');
  assert.equal(r.asked.now.label, 'Play Strap cue');
  assert.equal(r.calls.length, 2);
  // Air is known again: the question stands and only asks whether to send.
  Object.assign(r.page, { airKnown: true, airLate: null });
  assert.equal(airQuestion(r.asked.now, true), 'Send “Play Strap cue”?');
  r.asked.now.yes();
  assert.equal(r.calls.at(-1).verb, 'take');
  // The next time it is lost, it asks again.
  r.pass(500);
  Object.assign(r.page, { airKnown: false, airLate: 2 });
  r.bump('Bug');
  assert.equal(r.calls.length, 3);
  assert.ok(r.asked.now);
});

test('a question goes with an Out of its graphic or an All out, not with another graphic\'s Out, and its yes says why a Play cannot go', () => {
  const r = rig({ airKnown: false, airLate: 1 });
  r.phone.play('b1');
  r.phone.out('Strap');
  assert.ok(r.asked.now);
  r.phone.out('Bug');
  assert.equal(r.asked.now, null);
  r.phone.play('s1');
  r.phone.allOut();
  assert.equal(r.asked.now, null);

  const s = rig({ airKnown: false, airLate: 1 });
  s.phone.play('b1');
  s.page.judge = (c) => ({ held: false, cue: c, blocked: 'No output.' });
  s.asked.now.yes();
  assert.deepEqual(s.calls, []);
  assert.equal(s.line.shown, 'Bug cue: No output.');
  // An Out on its layer has no answer yet, or the cue is gone.
  const t = rig({ airKnown: false, airLate: 1, sameLayer: () => ['Bug', 'Strap'] });
  t.live.Strap = 's1';
  t.phone.play('b1');
  t.phone.out('Strap');
  t.asked.now.yes();
  assert.deepEqual(t.calls.map((c) => c.verb), ['out']);
  assert.equal(t.line.shown, 'Bug cue: its graphic still waits for the last press.');
  const gone = rig({ airKnown: false, airLate: 1 });
  gone.phone.play('b1');
  gone.page.cues = [];
  gone.asked.now.yes();
  assert.deepEqual(gone.calls, []);
  assert.equal(gone.line.shown, 'Play: it can no longer be played from here.');
});

test('a yes while the wait has begun anew still sends; a locked phone is not asked', () => {
  const r = rig({ airKnown: false, airLate: 1 });
  r.bump('Bug');
  r.page.airLate = null;
  r.asked.now.yes();
  assert.equal(r.calls.length, 1);
  r.page.airLate = 2;
  r.presses.lock();
  r.phone.play('s1');
  assert.equal(r.asked.now, null);
});

test('a Play goes only for a cue that is prepared, allowed, off air and not being taken', () => {
  const plays = (over, live = {}) => {
    const r = rig(over);
    Object.assign(r.live, live);
    r.phone.play('b1');
    return r.calls.length;
  };
  assert.equal(plays(), 1);
  assert.equal(plays({ cues: [] }), 0);
  assert.equal(plays({ graphicOf: () => null }), 0);
  assert.equal(plays({ cues: [cue('b1', 'Bug', { selection: {} })] }), 0);
  assert.equal(plays({ cues: [cue('b1', 'Bug', { typed: {} })] }), 0);
  assert.equal(plays({ judge: () => ({ held: true }) }), 0);
  assert.equal(plays({ judge: (c) => ({ held: false, cue: c, blocked: 'No output.' }) }), 0);
  assert.equal(plays({}, { Bug: 'b1' }), 0);
  assert.equal(plays({}, { Bug: 'b2' }), 1, 'another cue of the graphic is replaced');
  const twice = rig();
  twice.phone.play('b1');
  twice.phone.play('b1');
  assert.deepEqual(twice.calls.map((c) => c.label), ['Play Bug cue']);
});

test('what a Play came to: landed, refused with why, or not confirmed', async () => {
  for (const [took, marks, shown] of [
    [{ ok: true, note: '' }, [], null],
    [{ ok: false, note: 'Did not reach the output.' }, [], 'Did not reach the output.'],
    [{ ok: false, note: REPLACED_NOTE, replaced: true }, [], null],
    [{ ok: false, note: 'May have reached air.', uncertain: true }, ['Bug unconfirmed'], null],
    [null, [], null],
  ]) {
    const r = rig();
    r.phone.play('b1');
    assert.deepEqual(r.marks(), ['Bug sending']);
    if (took?.uncertain) r.calls[0].say(took.note);
    await r.calls[0].done(took);
    assert.deepEqual([r.marks(), r.line.shown], [marks, shown]);
  }
});

test('what a card button came to, and one that ran out of time', async () => {
  for (const [done, marks, shown] of [
    [{ outcome: 'accepted' }, [], null],
    [{ outcome: 'refused', note: 'Off air.' }, [], 'Off air.'],
    [{ outcome: 'unknown', note: 'May have reached air.' }, ['Bug unconfirmed'], null],
  ]) {
    const r = rig();
    await r.bump('Bug').done(done);
    assert.deepEqual([r.marks(), r.line.shown], [marks, shown]);
  }
  const late = rig();
  const goal = late.bump('Bug');
  for (let i = 0; i < 10; i += 1) late.pass(1_000);
  assert.equal(goal.limit.aborted, true);
  await goal.done({ outcome: 'failed', note: 'Stopped.' });
  assert.deepEqual([late.marks(), late.line.shown], [['Bug unconfirmed'], null], 'given up is never told as refused');
});

test('an Out names what it takes off, and a phone that slept meanwhile does not know what came of it', async () => {
  const r = rig();
  r.live.Bug = 'b1';
  r.phone.play('s1');
  r.phone.out('Bug');
  assert.deepEqual(r.presses.get().marks.at(-1).up, { Bug: 'b1' });
  r.phone.allOut();
  assert.deepEqual(r.presses.get().marks.at(-1).up, { Bug: 'b1', Strap: 's1' }, 'a Play still going up counts');

  for (const [slept, went, marks, shown] of [
    [false, { ok: true, note: '' }, [], null],
    [false, { ok: false, note: 'Out failed.' }, [], 'Out failed.'],
    [false, { ok: false, note: 'Out failed.', uncertain: true }, ['Bug unconfirmed'], null],
    [true, { ok: false, note: 'Out failed.' }, ['Bug unconfirmed'], null],
  ]) {
    const o = rig();
    o.live.Bug = 'b1';
    o.phone.out('Bug');
    if (slept) o.pass(60_000);
    if (!went.ok) o.calls[0].say(went.note);
    await o.calls[0].done(went);
    assert.deepEqual([o.marks(), o.line.shown], [marks, shown]);
  }
});

test('an older press that ends never hides what a newer one said', async () => {
  const older = {
    'a card button that ran out of time': async (r, start) => { const c = start ?? r.bump('Bug'); if (!start) return c; c.say('Older.'); await c.done({ outcome: 'unknown', note: 'Older.' }); },
    'a card button that failed': async (r, start) => { const c = start ?? r.bump('Bug'); if (!start) return c; c.say('Older.'); await c.done({ outcome: 'failed', note: 'Older.' }); },
    'a Play that failed': async (r, start) => { if (!start) { r.phone.play('b1'); return r.calls.at(-1); } await start.done({ ok: false, note: 'Older.' }); },
    'an Out that failed': async (r, start) => { if (!start) { r.live.Bug = 'b1'; r.phone.out('Bug'); return r.calls.at(-1); } start.say('Older.'); await start.done({ ok: false, note: 'Older.' }); },
    'an Out with no answer': async (r, start) => { if (!start) { r.live.Bug = 'b1'; r.phone.out('Bug'); return r.calls.at(-1); } start.say('Older.'); await start.done({ ok: false, note: 'Older.', uncertain: true }); },
  };
  for (const [name, run] of Object.entries(older)) {
    const r = rig();
    const first = await run(r);
    const second = r.bump('Strap');
    second.say('Newer.');
    await second.done({ outcome: 'failed', note: 'Newer.' });
    await run(r, first);
    assert.equal(r.line.shown, 'Newer.', name);
  }
  // With nothing newer to say, the older one's failure is told.
  const r = rig();
  const first = r.bump('Bug');
  await r.bump('Strap').done({ outcome: 'accepted' });
  await first.done({ outcome: 'failed', note: 'Older.' });
  assert.equal(r.line.shown, 'Older.');
  // The same sentence of both is the newer one's.
  const same = rig();
  const a = same.bump('Bug');
  await same.bump('Strap').done({ outcome: 'failed', note: 'Same.' });
  a.say('Same.');
  await a.done({ outcome: 'unknown', note: 'Same.' });
  assert.equal(same.line.shown, 'Same.');
});

test('an All out that the phone slept through clears its own sentence, never a later press’s', async () => {
  const r = rig();
  r.phone.allOut();
  r.pass(60_000);
  r.line.shown = 'All out may have reached air.';
  await r.calls[0].done();
  assert.deepEqual([r.marks(), r.line.shown], [['all unconfirmed'], null]);

  const newer = rig();
  newer.live.Bug = 'b1';
  newer.phone.allOut();
  newer.pass(60_000);
  await newer.bump('Strap').done({ outcome: 'failed', note: 'Newer.' });
  await newer.calls[0].done();
  assert.equal(newer.line.shown, 'Newer.');
  assert.deepEqual(newer.marks(), ['all unconfirmed']);
});

test('an All out that failed stays told, whatever else ends', async () => {
  const failed = 'All out failed: the server did not answer.';
  const after = {
    'a button pressed meanwhile, not confirmed': { newer: { outcome: 'unknown', note: 'Newer.' } },
    'a button pressed meanwhile, failed': { newer: { outcome: 'failed', note: 'Newer.' } },
    'an older Out that failed': { older: { ok: false, note: 'Older.' } },
    'an older Out with no answer': { older: { ok: false, note: 'Older.', uncertain: true } },
  };
  for (const [name, { newer, older }] of Object.entries(after)) {
    const r = rig();
    r.live.Bug = 'b1';
    if (older) r.phone.out('Bug');
    r.phone.allOut();
    const all = r.calls.at(-1);
    const press = newer ? r.bump('Strap') : r.calls[0];
    r.line.shown = failed;
    await all.done();
    press.say((newer ?? older).note);
    await press.done(newer ?? older);
    assert.equal(r.line.shown, failed, name);
    r.bump('Strap', 'another');
    assert.equal(r.line.shown, null, `${name}: the next press clears it`);
  }
  // A sentence of success is no reason to hide a failure.
  const r = rig();
  r.phone.allOut();
  const goal = r.bump('Strap');
  r.line.shown = '✓ All out';
  await r.calls[0].done();
  await goal.done({ outcome: 'failed', note: 'Newer.' });
  assert.equal(r.line.shown, 'Newer.');
});

test('a press not confirmed leaves nothing of the page in front of its mark, and what a landed one said is told', async () => {
  const r = rig();
  const goal = r.bump('Bug');
  r.line.shown = 'Something the page said.';
  await goal.done({ outcome: 'unknown', note: 'May have reached air.' });
  assert.deepEqual([r.marks(), r.line.shown], [['Bug unconfirmed'], null]);
  const landed = r.bump('Strap');
  landed.say('Still loading, so this press used the values on this page.');
  assert.equal(r.line.shown, null, 'held until it ends');
  await landed.done({ outcome: 'accepted' });
  assert.equal(r.line.shown, 'Still loading, so this press used the values on this page.');
});

test('what a Play waits for, and what the card says of it', () => {
  const taking = [{ kind: 'play', graphic: 'Bug', cueId: 'b1', label: 'Bug', state: 'sending' }];
  const unsure = [{ ...taking[0], state: 'unconfirmed' }];
  const outing = [{ kind: 'out', graphic: 'Bug', up: { Bug: 'b1' }, label: 'Bug', state: 'sending' }];
  const takes = new Map([['Bug', 'unanswered']]);
  assert.equal(phoneTaking(taking, takes, 'Bug'), 'sending');
  assert.equal(phoneTaking(unsure, takes, 'Bug'), 'unanswered');
  assert.equal(phoneTaking(unsure, new Map(), 'Bug'), undefined);
  assert.equal(phoneTaking([], takes, 'Bug'), undefined, 'one an Out replaced holds nothing');
  assert.equal(phoneHeld(outing, takes, 'Strap', ['Strap', 'Bug']), 'sending');
  assert.equal(phoneHeld(outing, takes, 'Strap', ['Strap']), undefined);
  assert.equal(phoneHeld([{ ...outing[0], state: 'unconfirmed' }], takes, 'Strap', ['Strap', 'Bug']), undefined);
  assert.equal(phoneOuting(outing, 'Bug'), 'sending');
  assert.equal(phoneOuting([{ ...outing[0], state: 'unconfirmed' }], 'Bug'), 'unanswered');
  assert.equal(phoneOuting(taking, 'Bug'), undefined);
});

// ── "Show the new values" (docs/work-specs/type-on-graphic/spec.md Part 6, rule 15) ──

/** A hold on the button; its request waits for the test. */
function letGo(r, source = 's1') {
  const call = {};
  let gone = false;
  r.phone.values(source, (limit) => { gone = true; call.limit = limit; return new Promise((resolve) => { call.done = async (came) => { resolve(came); await settle(); }; }); });
  return gone ? call : null;
}

test('a press for the new values goes once, unlocked and with air heard, and leaves other presses alone', async () => {
  const r = rig();
  const goal = r.bump('Bug');
  const first = letGo(r);
  assert.ok(first);
  assert.equal(letGo(r), null, 'the first has no answer yet');
  assert.ok(letGo(r, 's2'), 'another sheet has its own');
  r.phone.out('Bug');
  assert.equal(goal.limit.aborted, true);
  assert.equal(first.limit.aborted, false, 'an Out of the graphic is no answer to it');
  r.phone.allOut();
  assert.equal(first.limit.aborted, false, 'nor is an All out');
  await first.done({ sure: true });
  assert.ok(!r.marks().includes('source s1 sending'));
  assert.equal(r.line.shown, null);

  r.presses.lock();
  assert.equal(letGo(r), null);
  const deaf = rig({ airKnown: false });
  assert.equal(letGo(deaf), null);
  const off = rig();
  off.offline();
  assert.equal(letGo(off), null);
});

test('over its ten seconds, or locked, the press is ended and not confirmed until what waits is heard anew', async () => {
  const r = rig();
  const slow = letGo(r);
  r.pass(10_000);
  assert.equal(slow.limit.aborted, true);
  await slow.done({ sure: false });
  assert.equal(phonePressLine(r.presses.get().marks), 'Not confirmed: Show the new values. Look at the output.');
  r.presses.reconcile({});
  assert.deepEqual(r.marks(), ['source s1 unconfirmed'], 'air says nothing about it');
  r.presses.valuesHeard();
  assert.deepEqual(r.marks(), []);

  const cut = letGo(r);
  r.presses.lock();
  assert.equal(cut.limit.aborted, true);
  assert.deepEqual(r.marks(), ['source s1 unconfirmed']);
});

test('a refusal of the new values is said each time', async () => {
  const r = rig();
  for (let i = 0; i < 2; i += 1) {
    const press = letGo(r);
    assert.equal(r.line.shown, null);
    await press.done({ sure: true, note: 'The new values were not shown: no' });
    assert.equal(r.line.shown, 'The new values were not shown: no');
  }
});
