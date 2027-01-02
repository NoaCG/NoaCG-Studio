// guards: src/control/graphicVerbs.ts, src/control/airCorrections.ts, src/control/selectionAir.ts, src/control/cueItems.ts, src/control/liveCue.ts, src/control/allOut.ts, src/control/playoutSession.ts, src/control/liveControls.ts, src/model/ografTyped.ts
//
// THE PRODUCTION PAGE'S WEB-GRAPHIC VERBS, run in Node with a scripted page and a scripted wire
// (production-page refactor spec §4.2, phase 12). Every answer here is held until the test releases
// it, so each row is driven with answers that come late, out of order, or after the session's end:
// what a verb captures at the press, what it waits on, what it reads after the wait, and how it
// treats the answer (the marker moves only for a graphic the send left alone, §4.1 R3). The browser
// half - that the page wires them - is e2e/playout-air-contract.spec.ts, e2e/playout-drills.spec.ts
// and the specs listed in the spec's §5.3.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createGraphicVerbs } = await import('../src/control/graphicVerbs.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { withLiveCue } = await import('../src/control/liveCue.ts');
const { OGRAF_STANDARD } = await import('../src/model/ografTyped.ts');
const { beginBootRead, bootCatchingUp, bootOnAir, startSessionWire } = await import('../src/control/sessionWire.ts');
const { heldPressLanded } = await import('../src/control/commandRoads.ts');
const { MIN_ATTEMPT_MS, RESEND_WINDOW_MS } = await import('../src/control/failedSends.ts');
/** A vote follow's mark: its round and vote total (#3467). */
const VOTE = { round: 'r1', total: 3 };

/** A promise the test settles. */
function held() {
  let resolve, reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
/** Let every settled promise run its continuations. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** What was sent, each figure command's own id checked and set aside: an update, an event with a
 *  payload or a stop goes with this page's id, so its row heard back is known for this page's own
 *  (graphicVerbs.ts `heard`). */
function sentAs(sent) {
  if (Array.isArray(sent)) return sent.map(sentAs);
  if (sent && typeof sent === 'object' && 'msg' in sent) return { ...sent, msg: sentAs(sent.msg) };
  if ((sent.t === 'update' && sent.data) || (sent.t === 'event' && sent.payload) || sent.t === 'stop') {
    assert.equal(typeof sent.oid, 'string', `a ${sent.t} goes with this page's id`);
    const rest = { ...sent };
    delete rest.oid;
    return rest;
  }
  return sent;
}

const graphicCue = (id, graphic, values = {}, extra = {}) => ({ id, sourceId: `g-${graphic}`, label: id.toUpperCase(), values, ...extra, graphic });
const serverCue = (id) => ({ id, sourceId: `item-${id}`, source: 'playout', label: id.toUpperCase(), values: {} });
const noneLeft = { skipped: [], superseded: [], pressedAgain: [] };
/** A selection as the verb bar's view draws it. */
const sel = (extra = {}) => ({
  selectedCue: null,
  selectedGraphic: null,
  selectedLayerLive: false,
  selectedPlayoutLive: false,
  editingCue: null,
  editingIsLive: false,
  airCue: null,
  ...extra,
});

/**
 * One session, one verbs module, a scripted page and wire. `wire` answers each send with a held
 * promise; `flushes` holds each save wait. `log` records every call in order.
 */
function rig({ seed = true, fast = false, published = 'slug-1', flushHeld = false, liveCue = {}, aired = {}, bound = {}, tree = {}, selections = {}, unread = {}, typedSends = null, typedActions = null, typedAiring = null, candidates = {}, airedCandidates = {}, airedFields = {}, saved = {}, voteFigures = {}, stepOutputs = null, ioWith = {} } = {}) {
  const session = createPlayoutSession('p1');
  const log = [];
  const sends = [];
  /** What the sender was told is leaving, and how many sends had gone by then. */
  const left = [];
  const flushes = [];
  const draft = {};
  const resolved = {};
  const notes = [];
  const debtCalls = [];
  let sending = 0;
  let owedCount = 0;
  let replacedSince = false;
  let lastRefused;
  let owedTakes = {};
  const inFlight = [];
  const timers = [];
  const debts = {
    landed: (items) => {
      debtCalls.push(['landed', items.length]);
      return (shown) => shown;
    },
    failed: (items, note, _order, nothingHere, refused) => {
      debtCalls.push(['failed', items.map((i) => `${i.graphic}:${i.msg.t}`), note]);
      lastRefused = refused;
      // As the real record does: a failure carrying items is owed (failedSends.ts createSendDebts).
      if (items.length > 0 && !nothingHere) owedCount = Math.max(owedCount, 1);
    },
    owed: () => owedCount,
    owedTakes: () => owedTakes,
    // Nothing in these walks lands a later press before an earlier one fails, unless a test says so.
    replacedSince: () => replacedSince,
  };
  const sender = {
    published,
    showId: 'show-1',
    here: (batch) => log.push(['here', batch.map((i) => i.msg.t).join('+')]),
    logSent: (items) => log.push(['logSent', items.length]),
    leaving: (items) => left.push({ items, before: sends.length }),
    armSpecFor: (cueId) => (cueId === 'timed' ? { auto: { then: 'out', after: 2.5 }, next: null } : null),
    // The fast road: this page's monitor and marker move at the press (airState.ts `claimAndApply`).
    applyHere: (items) =>
      fast &&
      session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: items.reduce((m, i) => (i.msg.t === 'cue' ? withLiveCue(m, i.graphic, i.msg.cue) : m), parts.air.liveCue) } })),
    fastEvent: () => false,
    debts: () => debts,
    outputUsable: () => true,
    sending: (d) => {
      sending += d;
      inFlight.push(sending);
    },
    owed: (o) => log.push(['owed', o]),
    loggedAt: (at) => log.push(['loggedAt', at]),
    noOutput: () => log.push(['noOutput']),
    // A landed send hands the note line a fold over what it shows; only sentences are recorded.
    note: (n) => typeof n === 'string' && notes.push(n),
  };
  const page = {
    graphics: [{ name: 'Strap' }, { name: 'Score' }, { name: 'Clock' }],
    liveCue,
    aired,
    liveLayers: Object.keys(liveCue).map((graphic) => ({ graphic })),
    livePlayoutLayers: [],
    newRun: () => false,
    graphicOf: (cue) => cue.graphic ?? null,
    cueView: (cue) => ({ values: { ...cue.values, ...(draft[cue.id] ?? {}) } }),
    resolvedOf: (graphic) => resolved[graphic] ?? {},
    flush: () => {
      log.push(['flush']);
      if (!flushHeld) return Promise.resolve();
      const h = held();
      flushes.push(h);
      return h.promise;
    },
    boundFields: (graphic) => bound[graphic] ?? {},
    voteFigures: (graphic) => voteFigures[graphic] ?? [],
    // A cue's live candidate as control/selectionAir.ts would answer it (E7.1): none by default.
    selectionFor: (cue) => selections[cue.id] ?? { status: 'none' },
    // Its connected fields with nothing to show yet, as control/unreadFields.ts would answer (#4119).
    unreadFor: (cue) => unread[cue.id] ?? null,
    // What a typed cue sends (model/ografTyped.ts `typedForSend`, E1.2a): a page that sends none
    // has no `typedFor`, unless the test gives it answers.
    ...(typedSends ? { typedFor: (cue) => typedSends[cue.id] ?? { status: 'none' } } : {}),
    stepOutputs: () => stepOutputs,
    ...(typedActions ? { typedActionFor: (cue, graphic, action, args) => (args ? { status: 'ok', typed: { ...typedActions[`${cue.id}:${action}`]?.typed, args } } : typedActions[`${cue.id}:${action}`]) ?? { status: 'refused', reason: 'not declared' } } : {}),
    ...(typedAiring ? { typedAiring: (graphic) => typedAiring.includes(graphic) } : {}),
    selectionAired: (graphic, cueId, take) => {
      log.push(['aired', graphic, cueId, take.status]);
      return { landed: () => log.push(['landed', graphic, cueId]), undo: (failed) => log.push(['unaired', graphic, cueId, ...(failed?.uncertain ? ['uncertain'] : failed?.stale ? ['stale'] : [])]) };
    },
    selectionStale: (graphics) => log.push(['stale', graphics.join(',')]),
    candidateFields: (cue) => candidates[cue.id] ?? [],
    airedCandidate: (graphic, cueId) => airedCandidates[`${graphic}:${cueId}`] ?? null,
    airedCandidateFields: (graphic) => airedFields[graphic] ?? [],
    boundNow: (graphic) => ({ ...(tree[graphic] ?? {}) }),
    boundReady: () => true,
    pressBound: async (presses) => {
      log.push(['press', presses.map((q) => ('add' in q ? `${q.path} add ${q.add}` : 'remove' in q ? `${q.path} remove ${q.remove}` : 'by' in q ? `${q.path}+${q.by}` : `${q.path}=${q.text}`)).join(',')]);
      return true;
    },
    writeCue: (cueId, values) => log.push(['writeCue', cueId, JSON.stringify(values)]),
    savedValues: (cueId) => saved[cueId],
    writeLive: (cueId, values) => log.push(['writeLive', cueId, JSON.stringify(values)]),
    playoutVerb: async (cue, verb, label, options) => {
      log.push(['playoutVerb', cue.id, verb, label, JSON.stringify(options ?? {})]);
      return true;
    },
    clearMisses: (ids) => log.push(['clearMisses', ids.join(',')]),
    noteStep: (cue) => log.push(['noteStep', cue.id]),
    stopFolders: () => { log.push(['stopFolders']); },
    outUnnamed: async () => log.push(['outUnnamed']),
    clearThroughBridge: async (note) => `bridge: ${note}`,
    clearing: (on) => log.push(['clearing', on]),
  };
  const heads = { say: null, stillOn: [] };
  const io = {
    sendControlVerbs: (opts) => {
      opts.applyHere?.(opts.batches.flat());
      const h = held();
      sends.push({ ...opts, answer: h });
      log.push(['send', opts.batches.map((b) => b.map((i) => `${i.graphic}:${i.msg.t}`).join('+')).join(' | ')]);
      return h.promise;
    },
    verbStale: (e) => e.stale === true,
    verbAired: (e) => e.aired === true,
    verbsLanded: (e) => e.landed ?? 0,
    verbsSkipped: (e) => e.skipped ?? [],
    verbSentItems: (e) => e.items ?? null,
    headsSay: (slug) => {
      log.push(['headsSay', slug]);
      return heads.say;
    },
    // The mark names what had happened as it was read.
    logMark: () => ({ seq: log.length }),
    headsStillOn: async (slug, graphics, ms) => {
      log.push(['headsStillOn', slug, graphics.join(','), ms]);
      return heads.stillOn;
    },
    adjustedValue: (current, delta) => String(Number(current ?? 0) + delta),
    movedKeys: (button) => Object.keys(button.adjust ?? {}),
    pressSend: (button, boundMap, valueOf) => {
      const fields = {};
      const treeWrites = [];
      for (const [key, delta] of Object.entries(button.adjust ?? {})) {
        const next = String(Number(valueOf(key) ?? 0) + delta);
        if (boundMap[key]) treeWrites.push({ path: boundMap[key], text: next, verb: 'adjust' });
        else fields[key] = next;
      }
      const payload = button.payload ? Object.fromEntries(button.payload.map((k) => [k, valueOf(k)])) : undefined;
      return { payload, fields, tree: treeWrites };
    },
    nameList: (names) => names.join(' and '),
    now: () => 1234,
    // A marker's id, by its number: rows and lost answers name it.
    mintOid: (n) => `oid-${n}`,
    // The bound presses' fallback timer: held until the test fires it.
    setTimeout: (run, ms) => {
      log.push(['timer', ms]);
      timers.push(run);
      return timers.length;
    },
    clearTimeout: () => {},
  };
  Object.assign(io, ioWith);
  const state = { sender };
  // What this page believes is on air starts as the rig says: the live map and what each graphic
  // was last sent (the `air` part a live press reads its instance and its base from).
  session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { ...liveCue }, aired: { ...aired } } }));
  const created = createGraphicVerbs(session, io, () => state.sender, () => page);
  // A live press is drawn for the cue on air: unless a test says otherwise (`seed: false`), the
  // cue a selection names live is what the session's marker names for its graphic, as on the page.
  const seeded = (press) => (view, ...rest) => {
    const cue = view.airCue ?? (view.editingIsLive ? view.editingCue : null);
    const graphic = view.selectedGraphic;
    if (seed && cue && graphic && !(graphic in session.air.get().liveCue)) {
      session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, graphic, cue.id) } }));
    }
    return press(view, ...rest);
  };
  const verbs = { ...created, event: seeded(created.event), bump: seeded(created.bump), snap: seeded(created.snap) };
  return { setOwedTakes: (takes) => (owedTakes = takes), refused: () => lastRefused, setOwed: (n) => (owedCount = n), setReplacedSince: (v) => (replacedSince = v), timers, inFlight, state, session, verbs, log, sends, left, flushes, draft, saved, resolved, notes, debtCalls, sender, page, heads, liveCue: () => session.air.get().liveCue, moves: () => session.air.get().moves };
}

// ── The sender ──────────────────────────────────────────────────────────────────────────────────

test('unpublished, a send moves PROGRAM batch by batch and logs what went, and nothing leaves the machine', async () => {
  const r = rig({ published: null });
  const sent = await r.verbs.send([[{ graphic: 'Strap', msg: { t: 'play' } }], [{ graphic: 'Score', msg: { t: 'stop' } }]], 'Take');
  assert.deepEqual(sent, { ok: true, skipped: [], superseded: [], pressedAgain: [] });
  assert.deepEqual(r.log, [['here', 'play'], ['here', 'stop'], ['logSent', 2]]);
  assert.equal(r.sends.length, 0);
});

test('a press made as not published stays on no page that knows better: nothing plays, and it says why (#4989)', async () => {
  const r = rig({ published: null, liveCue: { Strap: 'c1' } });
  let why = 'Still checking.';
  r.sender.notHere = () => why;
  const take = await r.verbs.send([[{ graphic: 'Clock', msg: { t: 'play' } }]], 'Take');
  assert.deepEqual([take.ok, take.note], [false, 'Still checking.']);
  assert.deepEqual(r.log, []);
  // What takes a graphic off is never held back, and All out neither.
  assert.equal((await r.verbs.send([[{ graphic: 'Strap', msg: { t: 'stop' } }, { graphic: 'Strap', msg: { t: 'cue', cue: null } }]], 'Out')).ok, true);
  why = null;
  assert.equal((await r.verbs.send([[{ graphic: 'Clock', msg: { t: 'play' } }]], 'Take')).ok, true);
  assert.equal(r.sends.length, 0);
});

test('published, a send counts itself in flight until the answer, then settles its debts and says when the log took it', async () => {
  const r = rig();
  const sending = r.verbs.send([[{ graphic: 'Strap', msg: { t: 'play' } }]], 'Take');
  assert.deepEqual(r.log.at(-1), ['send', 'Strap:play']);
  assert.deepEqual(r.inFlight, [1]);
  r.sends[0].answer.resolve({ ...noneLeft });
  const sent = await sending;
  assert.equal(sent.ok, true);
  assert.deepEqual(r.debtCalls, [['landed', 1]]);
  assert.deepEqual(r.log.slice(-2), [['owed', false], ['loggedAt', 1234]]);
  assert.deepEqual(r.inFlight, [1, 0]);
  assert.equal(r.sends[0].slug, 'slug-1');
  assert.equal(r.sends[0].showId, 'show-1');
  assert.equal(r.sends[0].allOut, false);
});

test('a play sent while nothing reports that could air it says No output; All out never does', async () => {
  const r = rig();
  r.state.sender = { ...r.sender, outputUsable: () => false };
  const a = r.verbs.send([[{ graphic: 'Strap', msg: { t: 'play' } }]], 'Take');
  r.sends[0].answer.resolve({ ...noneLeft });
  await a;
  assert.equal(r.log.filter(([k]) => k === 'noOutput').length, 1);
  const b = r.verbs.send([[{ graphic: 'Strap', msg: { t: 'play' } }]], 'All out', true);
  r.sends[1].answer.resolve({ ...noneLeft });
  await b;
  assert.equal(r.log.filter(([k]) => k === 'noOutput').length, 1);
});

test('a failed send says which failure it was, owes the failed batch and those after it, and still leaves the in-flight count at zero', async () => {
  const r = rig();
  const batches = [[{ graphic: 'A', msg: { t: 'update' } }], [{ graphic: 'B', msg: { t: 'play' } }], [{ graphic: 'C', msg: { t: 'cue' } }]];
  const plain = r.verbs.send(batches, 'Take');
  r.sends[0].answer.reject(Object.assign(new Error('boom'), { landed: 1 }));
  assert.deepEqual(await plain, { ok: false, note: 'Take failed: boom', landed: 1 });
  assert.deepEqual(r.debtCalls.at(-1), ['failed', ['B:play', 'C:cue'], 'Take failed: boom']);
  assert.deepEqual(r.log.at(-1), ['owed', true]);
  assert.deepEqual(r.inFlight, [1, 0]);

  const aired = r.verbs.send(batches, 'Update');
  r.sends[1].answer.reject(Object.assign(new Error('timeout'), { aired: true, items: [{ graphic: 'Z', msg: { t: 'update' } }] }));
  assert.equal((await aired).note, 'Update is on this monitor only. It may not have reached the screens or the log (timeout). Send it again.');
  assert.deepEqual(r.debtCalls.at(-1)[1], ['Z:update', 'B:play', 'C:cue']);

  const stale = r.verbs.send(batches, 'Out');
  r.sends[2].answer.reject(Object.assign(new Error('stale'), { stale: true, reason: 'x' }));
  const staleSent = await stale;
  const staleNote = staleSent.note;
  assert.notEqual(staleNote, 'Out failed: stale');
  assert.ok(!staleNote.includes('on this monitor only'));
  assert.equal(staleSent.stale, true, 'refused because another screen changed a graphic');

  // No answer in time: it may still commit, and says so to the live candidates.
  const unanswered = r.verbs.send(batches, 'Take');
  r.sends[3].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  assert.deepEqual(await unanswered, { ok: false, note: 'Take failed: the server did not answer', uncertain: true });
  assert.equal((await plain).uncertain, undefined, 'a refusal is a definite failure');
});

test('a dropped press is taken back once its marker is, and is not owed; one that may have aired is neither (#5062)', async () => {
  const drop = (more = {}) => Object.assign(new Error('the connection was down'), { dropped: true, aired: true, ...more });
  const cue = graphicCue('goal', 'Strap');
  const walk = async (error, back = true, landed = 0) => {
    const r = rig({ fast: true });
    const said = [];
    Object.assign(r.sender, {
      pressEnded: (press, came) => said.push([press, came('Strap')]),
      takeBack: (press) => (said.push([press, 'back', r.liveCue().Strap ?? null]), back),
    });
    const taking = r.verbs.take(cue);
    await settle();
    r.sends[0].answer.reject(Object.assign(error, { landed }));
    await taking;
    return { said: said.map(([press, ...rest]) => [press.split(':')[1], ...rest]), note: r.notes.at(-1), owed: r.sender.debts().owed(), refused: r.refused() };
  };
  const sure = await walk(drop());
  assert.deepEqual(sure.said, [['0', 'back', null]], 'the marker is back first');
  assert.equal(sure.note, 'Take was not sent: the connection was down. Take it again if you still want it.');
  assert.equal(sure.owed, 0);
  const kept = await walk(drop(), false);
  assert.match(kept.note, /It is on this monitor only/);
  assert.equal(kept.owed, 1);
  const maybe = await walk(drop({ unanswered: true }));
  assert.deepEqual(maybe.said, [['0', 'unknown']]);
  assert.equal(maybe.owed, 1);
  // Not dropped: stopped with a copy out, stopped before any left, refused.
  assert.deepEqual((await walk(Object.assign(new Error('sending stopped'), { stopped: true, unanswered: true, aired: true }))).said, [['0', 'unknown']]);
  assert.deepEqual((await walk(Object.assign(new Error('sending stopped'), { stopped: true, unanswered: true, aired: true, neverSent: true }))).said, [['0', 'nothing']]);
  assert.deepEqual((await walk(Object.assign(new Error('no'), { aired: true }))).said, [['0', 'nothing']]);
  // What a folder's Out may call "may be on air" (#5078): only a Take whose answer is missing.
  const stopped = (more) => walk(Object.assign(new Error('sending stopped'), { stopped: true, aired: true, ...more }));
  assert.equal((await stopped({ unanswered: true })).refused, false);
  assert.equal((await stopped({ unanswered: true, neverSent: true })).refused, true, 'never sent');
  assert.equal((await walk(Object.assign(new Error('no'), { aired: true }))).refused, true, 'the server said no');
});

test('an operator\'s Play or Take asks to be dropped when late and says what became of it; a Take nobody pressed then does not (#4830)', async () => {
  const drop = (more = {}) => Object.assign(new Error('the connection was down'), { dropped: true, ...more });
  const cue = graphicCue('goal', 'Strap');
  for (const [go, label, again] of [
    [(v) => v.pressGraphic(cue, 'Play now GOAL', true), 'Play now GOAL', 'press Play again'],
    [(v) => v.pressGraphic(cue, 'Take of GOAL'), 'Take of GOAL', 'take GOAL on its own'],
    [(v) => v.take(cue), 'Take', 'take it again'],
    [(v) => v.press(cue, 'take', 'button'), 'Take', 'take it again'],
  ]) {
    const r = rig();
    const press = async (error) => {
      const taken = go(r.verbs);
      await settle();
      r.sends.at(-1).answer.reject(error);
      return (await taken)?.note ?? r.notes.at(-1);
    };
    const Again = again[0].toUpperCase() + again.slice(1);
    assert.equal(await press(drop()), `${label} was not sent: the connection was down. ${Again} if you still want it.`);
    assert.equal(r.sends[0].dropLate, 'play', label);
    assert.equal(typeof r.sends[0].pressedAt, 'number', 'late counts from the press');
    assert.equal(r.sends[0].batches.flat().some((i) => i.msg.t === 'cue' && i.msg.direct), label.startsWith('Play'), 'only Play now is a direct Take');
    assert.equal(await press(drop({ aired: true })), `${label} was not sent: the connection was down. It is on this monitor only. ${Again} if you still want it.`, 'PROGRAM could not go back');
    assert.equal(
      await press(Object.assign(drop({ unanswered: true }), { message: 'the connection was lost' })),
      `${label} may have reached air; not confirmed (the connection was lost). Check the output before you ${again}.`,
    );
  }
  // A step's Outs are dropped with its Take.
  const step = rig();
  const outs = step.verbs.stepOuts()([[{ graphic: 'Strap', msg: { t: 'stop' } }]], 'The step to GOAL');
  await settle();
  assert.equal(step.sends[0].dropLate, 'all');
  assert.equal(typeof step.sends[0].pressedAt, 'number');
  step.sends[0].answer.reject(drop());
  assert.equal((await outs).note, 'The step to GOAL was not sent: the connection was down. Take it again if you still want it.');
  // A scene's Ready: its Takes, and its Outs, which are part of one press.
  for (const [action, as] of [['take', 'all'], ['out', 'all']]) {
    const ready = rig();
    const pressing = ready.verbs.press(cue, action, 'ready');
    await settle();
    assert.equal(ready.sends[0].dropLate, as);
    ready.sends[0].answer.reject(drop());
    const word = action === 'take' ? 'Take' : 'Out';
    assert.deepEqual(await pressing, { ok: false, note: `${word} was not sent: the connection was down. Press Ready again if you still want it.`, dropped: true });
  }
  // A Ready's Take whose own call landed while the Outs after it were dropped, or not answered.
  for (const flag of ['dropped', 'uncertain']) {
    const many = rig({ liveCue: { A: 'a', B: 'b', C: 'c' } });
    sharing(many, 'A', 'B', 'C', 'Strap');
    const pressing = many.verbs.press(cue, 'take', 'ready');
    await settle();
    assert.equal(many.sends[0].batches.length, 2);
    many.sends[0].answer.reject(Object.assign(flag === 'dropped' ? drop() : new Error('no answer'), { landed: 1, ...(flag === 'uncertain' ? { unanswered: true } : {}) }));
    const done = await pressing;
    assert.equal(done.ok, true);
    assert.equal(done[flag], true);
  }
  // A timed end's Take, a joining scene, and an operator's Out.
  for (const go of [(v) => v.takeGraphic(cue, 'Next: GOAL', false, Promise.resolve(true)), (v) => v.joinGraphic(cue), (v) => v.outGraphic('Strap'), (v) => v.press(cue, 'out', 'button')]) {
    const r = rig();
    void go(r.verbs);
    await settle();
    assert.equal(r.sends.length, 1);
    assert.equal(r.sends[0].dropLate, undefined);
  }
});

test('a refusal as stale on any send blocks the live candidates on the graphics it names; an answer this page cannot read may have landed (E7.1)', async () => {
  const r = rig();
  const batches = [[{ graphic: 'Strap', msg: { t: 'event', event: 'x' } }], [{ graphic: 'Score', msg: { t: 'update' } }]];
  const named = r.verbs.send(batches, 'Event');
  r.sends[0].answer.reject(Object.assign(new Error('stale'), { stale: true, graphics: ['Score'] }));
  await named;
  const bare = r.verbs.send(batches, 'Event');
  r.sends[1].answer.reject(Object.assign(new Error('stale'), { stale: true }));
  await bare;
  assert.deepEqual(r.log.filter(([k]) => k === 'stale'), [['stale', 'Score'], ['stale', 'Strap,Score']], 'the graphics it names, else every graphic it carried');
  const unread = r.verbs.send(batches, 'Event');
  r.sends[2].answer.reject(Object.assign(new Error('the server answered in a way this page cannot read'), { unread: true }));
  assert.equal((await unread).uncertain, true);
});

test('an All out with no answer tells each layer it may still have landed (E7.1)', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  const clearing = r.verbs.allOut();
  await settle();
  r.sends[0].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await clearing;
  assert.deepEqual(r.log.filter(([k]) => k === 'unaired'), [['unaired', 'Strap', '', 'uncertain']]);
});

test('Take and Out tell the layer they move the marker; Out is a press on the layer, settled by its answer (E7.1)', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  const presses = [];
  r.page.selectionAired = (graphic, cueId, take, moves) => {
    presses.push([graphic, cueId, take.status, moves]);
    return { landed: () => presses.push(['landed', graphic]), undo: (failed) => presses.push(['undo', graphic, failed?.uncertain ?? false]) };
  };
  const taking = r.verbs.take(graphicCue('c2', 'Strap'));
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  const out = r.verbs.takeOff('Strap');
  await settle();
  assert.deepEqual(presses.at(-1), ['Strap', '', 'none', true], 'registered before the Out goes');
  r.sends[1].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await out;
  assert.deepEqual(presses, [['Strap', 'c2', 'none', true], ['landed', 'Strap'], ['Strap', '', 'none', true], ['undo', 'Strap', true]]);
  assert.deepEqual(r.notes.at(-1), 'Out failed: the server did not answer');
});

test('a Take on an imported OGraf package\'s layer takes off what else is up there in the same batch, its marker with it (E3.2a)', async () => {
  const r = rig({ liveCue: { Bug: 'b1', Strap: 's1' } });
  r.page.graphics = [{ name: 'Strap' }, { name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug', 'Card'] : graphic === 'Bug' ? ['Board'] : []);
  const taking = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  // Bug is up and shares Board's layer; Card shares it but is not up; Strap is another layer.
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue']);
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  assert.equal(r.liveCue().Bug, undefined, 'its marker went with it');
  assert.equal(r.liveCue().Board, 'k1');
  assert.equal(r.liveCue().Strap, 's1', 'another layer is untouched');
  // Peers past one command call follow in batches of their own; none is left on air.
  r.page.layerPeers = () => ['A', 'B', 'C'];
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { ...parts.air.liveCue, A: 'a', B: 'b', C: 'c' } } }));
  const many = r.verbs.take(graphicCue('k2', 'Board'));
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'A:stop+A:cue+B:stop+B:cue+Board:update+Board:play+Board:cue | C:stop+C:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await many;
  for (const g of ['A', 'B', 'C']) assert.equal(r.liveCue()[g], undefined, `${g} went off`);
  // With no rule given, a Take replaces nothing, as before.
  delete r.page.layerPeers;
  const again = r.verbs.take(graphicCue('s2', 'Strap'));
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Strap:update+Strap:play+Strap:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await again;
});

// #4554: a layer holds one graphic, whoever made it.
const sharing = (r, ...names) => {
  r.page.graphics = names.map((name) => ({ name }));
  r.page.layerPeers = (graphic, joined) => (joined ? [] : names.filter((n) => n !== graphic));
};
const lastSend = (r) => r.log.filter((e) => e[0] === 'send').at(-1)[1];

test('quick Takes on one layer: each takes off the one before it, though that one has no answer yet (#4554)', async () => {
  const r = rig({ liveCue: {} });
  sharing(r, 'A', 'B', 'C');
  const takes = [r.verbs.take(graphicCue('a', 'A'))];
  await settle();
  assert.equal(lastSend(r), 'A:update+A:play+A:cue', 'nothing up: the plain Take, byte for byte');
  assert.equal(r.liveCue().A, undefined, 'the live map does not say so yet');
  takes.push(r.verbs.take(graphicCue('b', 'B')));
  await settle();
  assert.equal(lastSend(r), 'A:stop+A:cue+B:update+B:play+B:cue');
  takes.push(r.verbs.take(graphicCue('c', 'C')));
  await settle();
  assert.equal(lastSend(r), 'B:stop+B:cue+C:update+C:play+C:cue', 'A is on its way off already');
  for (const send of r.sends) send.answer.resolve({ ...noneLeft });
  await Promise.all(takes);
  assert.deepEqual(r.liveCue(), { C: 'c' });
  // Taken again while it is up, alone on its layer: the plain Take.
  const again = r.verbs.take(graphicCue('c', 'C'));
  await settle();
  assert.equal(lastSend(r), 'C:update+C:play+C:cue');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await again;
  // Out of it brings nothing back.
  const out = r.verbs.outGraphic('C');
  await settle();
  assert.equal(lastSend(r), 'C:stop+C:cue');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await out;
  assert.deepEqual(r.liveCue(), {});
});

test('a replacing Take that fails, or is refused because another screen changed the old graphic, leaves that one marked on air (#4554)', async () => {
  for (const error of [new Error('boom'), Object.assign(new Error('stale'), { stale: true, reason: 'x' })]) {
    const r = rig({ liveCue: { A: 'a' } });
    sharing(r, 'A', 'B');
    const taking = r.verbs.take(graphicCue('b', 'B'));
    await settle();
    r.sends[0].answer.reject(error);
    await taking;
    assert.deepEqual(r.liveCue(), { A: 'a' });
    assert.equal(r.notes.length, 1);
  }
});

test('more graphics up on the layer than one call takes: the Take counts once its own call landed, and what may still be up is named (#4554)', async () => {
  const r = rig({ liveCue: { A: 'a', B: 'b', C: 'c' } });
  sharing(r, 'A', 'B', 'C', 'K');
  const taking = r.verbs.press(graphicCue('k', 'K'), 'take', 'button');
  await settle();
  r.sends[0].answer.reject(Object.assign(new Error('boom'), { landed: 1 }));
  const came = await taking;
  assert.equal(came.ok, true);
  assert.equal(came.note, 'K was taken, but C may still be up on its layer. Take it off.');
  assert.deepEqual(r.liveCue(), { C: 'c', K: 'k' });
  assert.ok(r.log.some(([k, id]) => k === 'noteStep' && id === 'k'));
});

test('an Out pressed while a Take\'s last Outs were on their way stands when those Outs fail (#4554)', async () => {
  const r = rig({ liveCue: { A: 'a', B: 'b', C: 'c' } });
  sharing(r, 'A', 'B', 'C', 'K');
  const taking = r.verbs.press(graphicCue('k', 'K'), 'take', 'button');
  await settle();
  const off = r.verbs.outGraphic('K');
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await off;
  r.sends[0].answer.reject(Object.assign(new Error('boom'), { landed: 1, skipped: ['K'] }));
  await taking;
  assert.deepEqual(r.liveCue(), { C: 'c' }, 'K stays off');
  const took = r.log.filter(([, graphic, id]) => graphic === 'K' && id === 'k').map(([kind]) => kind);
  assert.equal(took.includes('landed'), false, JSON.stringify(took));
});

test('a graphic that joins an OBS scene by a publish takes nothing off its layer (#4554)', async () => {
  const r = rig({ liveCue: { A: 'a' } });
  sharing(r, 'A', 'B');
  const joining = r.verbs.joinGraphic(graphicCue('b', 'B'));
  await settle();
  assert.equal(lastSend(r), 'B:update+B:play+B:cue');
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await joining).ok, true);
  assert.deepEqual(r.liveCue(), { A: 'a', B: 'b' });
  // The operator's next Take on that layer takes the other off.
  const taking = r.verbs.take(graphicCue('b', 'B'));
  await settle();
  assert.equal(lastSend(r), 'A:stop+A:cue+B:update+B:play+B:cue');
  r.sends[1].answer.resolve({ ...noneLeft });
  await taking;
  assert.deepEqual(r.liveCue(), { B: 'b' });
});

test('a Take of a scene graphic that would out a graphic of another OBS scene, or of none, is refused whole and sends nothing; inside one scene it replaces as before (obs-scene-operations AC-2)', async () => {
  const scenes = { Pkg: 'desk', 'Strap · Desk': 'desk', 'Strap · Wide': 'wide' };
  for (const [up, refused] of [['Strap · Wide', true], ['Ticker', true], ['Strap · Desk', false]]) {
    const r = rig({ liveCue: { [up]: 'u1' } });
    r.page.graphics = [{ name: 'Pkg' }, { name: up }];
    r.page.layerPeers = (graphic) => (graphic === 'Pkg' ? [up] : ['Pkg']);
    r.page.sceneOf = (graphic) => scenes[graphic] ?? null;
    r.page.layerOf = () => 4;
    const taking = r.verbs.take(graphicCue('k1', 'Pkg'));
    await settle();
    if (refused) {
      await taking;
      assert.equal(r.sends.length, 0, `nothing is sent over ${up}`);
      assert.equal(r.liveCue()[up], 'u1', `${up} stays on air`);
      assert.equal(r.liveCue().Pkg, undefined);
      assert.equal(r.notes.length, 1);
      assert.match(r.notes[0], new RegExp(`would take ${up} off layer 4`));
      assert.ok(!r.log.some(([k]) => k === 'noteStep'), 'no step is noted');
    } else {
      assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', `${up}:stop+${up}:cue+Pkg:update+Pkg:play+Pkg:cue`]);
      r.sends[0].answer.resolve({ ...noneLeft });
      await taking;
      assert.equal(r.liveCue()[up], undefined, 'a graphic of its own scene is replaced');
      assert.equal(r.liveCue().Pkg, 'k1');
    }
  }
});

test('a bound press runs exactly its action and says what it came to: a Take never becomes an Out (obs-scene-operations AC-2)', async () => {
  // A Take of a cue already on air re-takes it: it is never taken off.
  const r = rig({ liveCue: { Strap: 'c1' } });
  const taking = r.verbs.press(graphicCue('c1', 'Strap'), 'take', 'button');
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Strap:update+Strap:play+Strap:cue']);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await taking, { ok: true, note: '✓ Take: C1' });
  assert.ok(r.log.some(([k, id]) => k === 'noteStep' && id === 'c1'));
  // An Out sends the graphic's Out, whatever the cue's state.
  const out = r.verbs.press(graphicCue('c1', 'Strap'), 'out', 'button');
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Strap:stop+Strap:cue']);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.deepEqual(await out, { ok: true, note: '' });
  assert.equal(r.liveCue().Strap, undefined);
  // No answer: the outcome says it may still commit, for Take and Out alike.
  for (const action of ['take', 'out']) {
    const u = rig({ liveCue: action === 'out' ? { Strap: 'c1' } : {} });
    const pressing = u.verbs.press(graphicCue('c1', 'Strap'), action, 'button');
    await settle();
    u.sends[0].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
    const came = await pressing;
    assert.equal(came.ok, false);
    assert.equal(came.uncertain, true, `${action}: no answer is uncertain`);
  }
  // Refused as stale: not uncertain, with the server's sentence.
  const st = rig();
  const stale = st.verbs.press(graphicCue('c1', 'Strap'), 'take', 'button');
  await settle();
  st.sends[0].answer.reject(Object.assign(new Error('stale'), { stale: true, reason: 'x' }));
  const refused = await stale;
  assert.equal(refused.ok, false);
  assert.equal(refused.uncertain, undefined);
  // A cue whose graphic is gone sends nothing.
  const gone = rig();
  gone.page.graphicOf = () => null;
  assert.equal((await gone.verbs.press(graphicCue('c1', 'Strap'), 'take', 'button')).ok, false);
  assert.equal(gone.sends.length, 0);
});

test('the page is told of a Take as it is pressed, the pressed one and a folder\'s, and of no Out; an unanswered one can be outed though nothing marks it (#4685)', async () => {
  const r = rig();
  const told = [];
  r.page.takeOut = (graphic, cueId, sent) => { told.push([graphic, cueId]); void sent.then((a) => told.push([cueId, a.ok, a.uncertain ?? false])); };
  const pressing = r.verbs.press(graphicCue('c1', 'Strap'), 'take', 'button');
  assert.deepEqual(told, [['Strap', 'c1']]);
  await settle();
  r.sends[0].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await pressing;
  await settle();
  assert.deepEqual(told, [['Strap', 'c1'], ['c1', false, true]]);
  assert.equal(r.liveCue().Strap, undefined);
  // The card's Out after it, though the page marks nothing on air.
  const out = r.verbs.outGraphic('Strap');
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Strap:stop+Strap:cue']);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await out).ok, true);
  assert.equal(told.length, 2);
  void r.verbs.takeGraphic(graphicCue('c2', 'Strap'));
  assert.deepEqual(told.at(-1), ['Strap', 'c2']);
});

// #2223: a reloaded page's marker is seeded only once the rows after the reports are read. A Take on
// a shared layer meanwhile takes off what the server's resolve said is up there.
test('a Take on a shared layer while a reloaded page boots takes off what the resolve said is up there, and waits only for that answer (#2223)', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Strap' }, { name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : graphic === 'Bug' ? ['Board'] : []);
  const sends = () => r.log.filter((e) => e[0] === 'send');
  const boot = beginBootRead(r.session);
  // The resolve is still out: a Take with no layer peers goes at once…
  const strap = r.verbs.take(graphicCue('s1', 'Strap'));
  await settle();
  assert.deepEqual(sends().at(-1), ['send', 'Strap:update+Strap:play+Strap:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await strap;
  // …and one that shares a layer waits for the answer, within its press's window (#1697's bound).
  const count = sends().length;
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  assert.equal(sends().length, count, 'nothing goes before the resolve answers');
  assert.deepEqual(r.log.filter((e) => e[0] === 'timer').at(-1), ['timer', RESEND_WINDOW_MS - MIN_ATTEMPT_MS]);
  // The answer: Bug is up on the server, though this page's marker does not hold it yet.
  boot.answer({ Bug: 'b1' });
  await settle();
  assert.deepEqual(sends().at(-1), ['send', 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue'], 'Bug goes off with the Take');
  assert.equal(r.sends.at(-1).pressedAt, 1234, 'its window still runs from the press');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await board;
  assert.equal(r.liveCue().Board, 'k1');
  // While the rows are read, the answer is in hand: the next Take on the layer does not wait.
  const timers = r.log.filter((e) => e[0] === 'timer').length;
  const bug = r.verbs.take(graphicCue('b2', 'Bug'));
  await settle();
  assert.deepEqual(sends().at(-1), ['send', 'Board:stop+Board:cue+Bug:update+Bug:play+Bug:cue']);
  assert.equal(r.log.filter((e) => e[0] === 'timer').length, timers, 'no wait once the resolve answered');
  assert.equal(typeof r.sends.at(-1).pressedAt, 'number', 'every Take an operator presses carries the time of its press');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await bug;
  // Seeded: the marker alone decides again.
  boot.end();
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: {} } }));
  const after = r.verbs.take(graphicCue('k2', 'Board'));
  await settle();
  assert.deepEqual(sends().at(-1), ['send', 'Board:update+Board:play+Board:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await after;
});

test('a Take pressed while a reloaded page boots judges its OBS scene pair by the scenes that read brought (#4554)', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerOf = () => 5;
  // The published scenes are not read yet: the pair would stay up.
  r.page.layerPeers = () => [];
  const boot = beginBootRead(r.session);
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  assert.equal(r.sends.length, 0, 'it waits: something shares its layer');
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  boot.answer({ Bug: 'b1' });
  await settle();
  assert.equal(lastSend(r), 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await board;
  boot.end();
});

test('two Takes on a shared layer held for a reloaded page\'s resolve go in press order, the later taking the earlier off (#2223)', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const boot = beginBootRead(r.session);
  const inFlight = r.inFlight.length;
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  assert.deepEqual(r.inFlight.slice(inFlight), [1], 'the page shows the held Take as sending');
  const bug = r.verbs.take(graphicCue('b1', 'Bug'));
  await settle();
  assert.equal(r.sends.length, 0);
  boot.answer({});
  await settle();
  const sent = r.log.filter((e) => e[0] === 'send').map((e) => e[1]);
  assert.deepEqual(sent, ['Board:update+Board:play+Board:cue', 'Board:stop+Board:cue+Bug:update+Bug:play+Bug:cue'], 'Bug, pressed last, takes Board off');
  for (const one of r.sends) one.answer.resolve({ ...noneLeft });
  await Promise.all([board, bug]);
  assert.equal(r.liveCue().Board, undefined);
  assert.equal(r.liveCue().Bug, 'b1');
  boot.end();
});

test('a Take held for a reloaded page\'s resolve is not sent over an Out of it pressed meanwhile (#2223)', async () => {
  const r = rig({ liveCue: { Board: 'k0' } });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const boot = beginBootRead(r.session);
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  const out = r.verbs.takeOff('Board');
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').map((e) => e[1]), ['Board:stop+Board:cue'], 'the Out goes at once');
  r.sends[0].answer.resolve({ ...noneLeft });
  await out;
  boot.answer({ Board: 'k0' });
  await board;
  assert.equal(r.sends.length, 1, 'the earlier Take does not follow the Out');
  assert.equal(r.liveCue().Board, undefined, 'the Out stands');
  boot.end();
});

test('a Take on a shared layer whose wait for a reloaded page\'s resolve runs out is not sent (#2223)', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const boot = beginBootRead(r.session);
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  r.timers.at(-1)();
  await board;
  assert.equal(r.sends.length, 0, 'a Take whose Outs are not known never leaves');
  assert.equal(r.liveCue().Board, undefined, 'nor is it marked on air');
  assert.equal(r.notes.at(-1), 'K1: this page is still reading what is on air, so the Take was not sent. Take it again.');
  // A scene's Ready ends its list on it (#4830 L11).
  const ready = r.verbs.press(graphicCue('k1', 'Board'), 'take', 'ready');
  await settle();
  r.timers.at(-1)();
  assert.equal((await ready).dropped, true);
  assert.equal(r.sends.length, 0);
  // A boot that ends without an answer (the wire stopped) leaves the marker to decide, at once.
  boot.end();
  const again = r.verbs.take(graphicCue('k2', 'Board'));
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Board:update+Board:play+Board:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await again;
});

// #3132: another screen's Take after the resolve answered is in no answer and not on this page until
// its follow joins. A Take on a shared layer reads the rows after the resolve into the page first.
test('a Take on a shared layer after a reloaded page\'s resolve takes off what another screen took since (#3132)', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const boot = beginBootRead(r.session);
  const read = [];
  // The wire's read of the rows after the resolve: the other screen's Take of Bug, heard into the
  // page's marker as the page's own door would (./sessionWire.ts `bootOnAir`).
  boot.answer({}, () => {
    read.push('rows');
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, 'Bug', 'b1') } }));
    return Promise.resolve({});
  });
  boot.end();
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  assert.deepEqual(read, ['rows'], 'the Take reads the rows after the resolve');
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue'], 'Bug goes off with the Take');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await board;
  assert.equal(r.liveCue().Board, 'k1');
  // A row with no command id is only told back, as a move: it counts too.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: {} } }));
  const boot2 = beginBootRead(r.session);
  boot2.answer({}, () => Promise.resolve({ Bug: 'b2' }));
  boot2.end();
  const again = r.verbs.take(graphicCue('k2', 'Board'));
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await again;
  // Caught up: the marker alone decides, and a Take with no layer peers never read the rows.
  boot2.caughtUp();
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: {} } }));
  const after = r.verbs.take(graphicCue('k3', 'Board'));
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Board:update+Board:play+Board:cue']);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await after;
});

test('a Take whose read of the rows after a reloaded page\'s resolve runs out goes with the resolve\'s answer (#3132)', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const boot = beginBootRead(r.session);
  boot.answer({ Bug: 'b0' }, () => new Promise(() => {}));
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  assert.equal(r.sends.length, 0, 'it waits for the seed and the rows');
  r.timers.at(-1)();
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue'], 'never refused once the resolve answered');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await board;
  boot.end();
  boot.caughtUp();
});

test('a Take of an imported OGraf package says it was sent, never a ✓ from the send alone (E3.2a)', async () => {
  const r = rig();
  r.page.graphics = [{ name: 'Strap' }, { name: 'Board' }];
  r.page.answersOnOutput = (graphic) => graphic === 'Board';
  const taking = r.verbs.takeGraphic(graphicCue('k1', 'Board'), 'Take');
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await taking, { ok: true, unconfirmed: true, note: 'Take: K1 sent to the outputs' });
  const native = r.verbs.takeGraphic(graphicCue('s1', 'Strap'), 'Take');
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  assert.deepEqual(await native, { ok: true, note: '✓ Take: S1' });
});

test('a live candidate\'s correction says why it failed once, and answers how', async () => {
  const r = rig();
  const correcting = r.verbs.runSent([[{ graphic: 'Strap', msg: { t: 'update', data: { f1: '2' } } }]], 'Live candidate');
  r.sends[0].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  assert.deepEqual(await correcting, { ok: false, note: 'Live candidate failed: the server did not answer', uncertain: true });
  assert.deepEqual(r.notes, ['Live candidate failed: the server did not answer']);
});

test('a Take or an Update that failed tells its live candidate how: with no answer it may still commit; refused as stale, another screen changed it (E7.1)', async () => {
  for (const [error, kind] of [
    [Object.assign(new Error('the server did not answer'), { unanswered: true }), ['uncertain']],
    [Object.assign(new Error('stale'), { stale: true, reason: 'x' }), ['stale']],
    [new Error('refused'), []],
  ]) {
    const r = rig({ selections: { c1: { status: 'ok', selection: {}, scope: 's', entity: 'e', revision: 1, values: { f1: '1' } } } });
    const taking = r.verbs.take(graphicCue('c1', 'Strap'));
    await settle();
    r.sends[0].answer.reject(error);
    await taking;
    assert.deepEqual(r.log.find(([k]) => k === 'unaired'), ['unaired', 'Strap', 'c1', ...kind], `Take: ${error.message}`);
    const u = rig({ liveCue: { Strap: 'c1' }, selections: { c1: { status: 'ok', selection: {}, scope: 's', entity: 'e', revision: 1, values: { f1: '1' } } } });
    const updating = u.verbs.update(sel({ editingCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', editingIsLive: true }));
    await settle();
    u.sends[0].answer.reject(error);
    await updating;
    assert.deepEqual(u.log.find(([k]) => k === 'unaired'), ['unaired', 'Strap', 'c1', ...kind], `Update: ${error.message}`);
    assert.equal(u.notes.length, 1, 'the Update says why once');
  }
});

test("a timed cue's Take marker carries what it arms, published only; a marker that already arms or a direct one is left alone", async () => {
  const r = rig();
  const marker = (cue, extra = {}) => [{ graphic: 'Strap', msg: { t: 'cue', cue, ...extra } }];
  void r.verbs.send([marker('timed'), marker('plain'), marker('timed', { direct: true }), marker('timed', { auto: { then: 'out', ms: 1 } })], 'Take');
  const msgs = r.sends[0].batches.map((b) => b[0].msg);
  assert.deepEqual(msgs[0].auto, { then: 'out', ms: 2500 });
  assert.equal(msgs[1].auto, undefined);
  assert.equal(msgs[2].auto, undefined);
  assert.deepEqual(msgs[3].auto, { then: 'out', ms: 1 });
});

test('after the session ends nothing more is sent, local or published, and the press is told why', async () => {
  for (const published of [null, 'slug-1']) {
    const r = rig({ published });
    r.session.dispose();
    const sent = await r.verbs.send([[{ graphic: 'Strap', msg: { t: 'play' } }]], 'Take');
    assert.deepEqual(sent, { ok: false, note: 'This production is closed, so nothing was sent.' });
    assert.equal(r.sends.length, 0);
    assert.deepEqual(r.log, []);
  }
});

// ── Take graphic, and Re-take (§4.2 rows 1 and 3) ─────────────────────────────────────────────

test('W1: a Take sends at once with the draft and the bound values from memory, and saves once its send is answered', async () => {
  const r = rig({ flushHeld: true });
  const cue = graphicCue('c1', 'Strap', { f0: 'stored', f1: 'kept' });
  r.draft.c1 = { f0: 'typed, not saved' };
  r.resolved.Strap = { f2: '3-2' };
  const taking = r.verbs.take(cue);
  await settle();
  // Sent with no save landed: the save is the page's own work, and a Take never waits on it.
  assert.deepEqual(sentAs(r.sends[0].batches), [
    [
      { graphic: 'Strap', msg: { t: 'update', data: { f0: 'typed, not saved', f1: 'kept', f2: '3-2' } } },
      { graphic: 'Strap', msg: { t: 'play' } },
      { graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: 'oid-1' } },
    ],
  ]);
  assert.equal(r.flushes.length, 0, 'the save has not started while the send is out');
  // The marker moves on the answer, not before it.
  assert.deepEqual(r.liveCue(), {});
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  assert.equal(r.flushes.length, 1, 'then it saves, and a save still held holds nothing');
  assert.deepEqual(r.log.filter(([k]) => k === 'clearMisses' || k === 'noteStep'), [['clearMisses', 'c1'], ['noteStep', 'c1']]);
});

test('W1: a Take whose send fails still saves the draft afterwards', async () => {
  const r = rig({ flushHeld: true });
  const taking = r.verbs.take(graphicCue('c1', 'Strap'));
  await settle();
  r.sends[0].answer.reject(new Error('offline'));
  await taking;
  assert.equal(r.flushes.length, 1);
});

test('Take marks nothing for a graphic the send left alone: skipped or superseded', async () => {
  for (const left of ['skipped', 'superseded']) {
    const r = rig();
    const taking = r.verbs.take(graphicCue('c1', 'Strap'));
    await settle();
    r.sends[0].answer.resolve({ ...noneLeft, [left]: ['Strap'] });
    await taking;
    assert.deepEqual(r.liveCue(), {}, left);
    assert.equal(r.moves(), 0, left);
    // The Take still landed: its misses are forgotten and its step noted.
    assert.deepEqual(r.log.filter(([k]) => k === 'clearMisses').length, 1, left);
  }
});

test('a Take pressed again by a Next marks its cue: a Next names no cue (#1696)', async () => {
  const r = rig();
  const taking = r.verbs.take(graphicCue('c1', 'Strap'));
  await settle();
  const nexting = r.verbs.next(sel({ selectedGraphic: 'Strap', selectedLayerLive: true }));
  r.sends[0].answer.resolve({ ...noneLeft, pressedAgain: ['Strap'] });
  await taking;
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await nexting;
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
});

test('two Takes on one layer answered out of order: the later press stands', async () => {
  const r = rig();
  const first = r.verbs.take(graphicCue('c1', 'Strap'));
  await settle();
  const second = r.verbs.take(graphicCue('c2', 'Strap'));
  await settle();
  // The later press lands first; the earlier one comes back saying it was pressed again since.
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
  assert.deepEqual(r.liveCue(), { Strap: 'c2' });
  r.sends[0].answer.resolve({ ...noneLeft, pressedAgain: ['Strap'] });
  await first;
  assert.deepEqual(r.liveCue(), { Strap: 'c2' });
});

test('a Take of a graphic the outputs do not have yet is not sent, marks nothing and says so (#4120)', async () => {
  const r = rig({ fast: true });
  const reads = [];
  r.sender.offOutputs = (graphic) => {
    if (graphic !== 'Score') return null;
    reads.push(held());
    return reads.at(-1).promise;
  };
  const taking = r.verbs.take(graphicCue('j1', 'Score'));
  await settle();
  assert.equal(r.sends.length, 0, 'nothing leaves before the outputs are asked about');
  reads[0].resolve('It is being added now.');
  await taking;
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.liveCue(), {}, 'it never reads as on air');
  assert.equal(r.log.filter(([k]) => k === 'clearMisses' || k === 'noteStep' || k === 'aired').length, 0);
  assert.deepEqual(r.notes, ['J1 was not taken: it is not on the outputs yet. It is being added now.']);

  // The page was behind: the server says the outputs have it, so the press goes.
  const again = r.verbs.take(graphicCue('j1', 'Score'));
  await settle();
  reads[1].resolve(null);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await again;
  assert.deepEqual(r.liveCue(), { Score: 'j1' });

  // A graphic they have never waits.
  void r.verbs.take(graphicCue('s1', 'Strap'));
  await settle();
  assert.equal(r.sends.length, 2);
  assert.equal(r.notes.length, 1);

  // Unpublished, PROGRAM is the only air: nothing is asked.
  const local = rig({ published: null });
  local.sender.offOutputs = () => Promise.resolve('Publish changes to play it.');
  await local.verbs.take(graphicCue('j1', 'Score'));
  assert.deepEqual(local.notes, []);
  assert.deepEqual(local.liveCue(), { Score: 'j1' });
});

test('an Out pressed while a Take asks what the outputs have stands: the Take does not follow it', async () => {
  const r = rig({ liveCue: { Score: 'old' } });
  const read = held();
  r.sender.offOutputs = () => read.promise;
  const taking = r.verbs.take(graphicCue('j1', 'Score'));
  await settle();
  void r.verbs.outGraphic('Score');
  await settle();
  read.resolve(null);
  await taking;
  assert.deepEqual(r.sends.map((s) => s.batches.flat().map((i) => i.msg.t).join('+')), ['stop+cue']);
});

test('a Take that asked what the outputs have never follows a later one of its graphic or its layer', async () => {
  for (const later of ['Score', 'Strap']) {
    const r = rig();
    r.page.layerPeers = (graphic) => ['Score', 'Strap'].filter((g) => g !== graphic);
    const read = held();
    let asked = 0;
    r.sender.offOutputs = (graphic) => (graphic === 'Score' && (asked += 1) === 1 ? read.promise : null);
    const first = r.verbs.take(graphicCue('j1', 'Score'));
    await settle();
    void r.verbs.take(graphicCue('j2', later));
    await settle();
    read.resolve(null);
    await first;
    assert.deepEqual(r.sends.map((s) => s.batches.flat().filter((i) => i.msg.t === 'cue' && i.msg.cue).map((i) => i.msg.cue).join()), ['j2'], later);
    assert.deepEqual(r.notes, []);
  }
});

test('a later Take the outputs could not play does not cancel the one still asking', async () => {
  for (const order of [['Strap', 'Score'], ['Score', 'Strap']]) {
    const r = rig();
    r.page.layerPeers = (graphic) => ['Score', 'Strap'].filter((g) => g !== graphic);
    const reads = { Score: held(), Strap: held() };
    r.sender.offOutputs = (graphic) => reads[graphic].promise;
    void r.verbs.take(graphicCue('j1', 'Score'));
    await settle();
    void r.verbs.take(graphicCue('j2', 'Strap'));
    await settle();
    for (const g of order) {
      reads[g].resolve(g === 'Score' ? null : 'It is being added now.');
      await settle();
    }
    await settle();
    assert.deepEqual(r.sends.map((s) => s.batches.flat().filter((i) => i.msg.t === 'cue' && i.msg.cue).map((i) => i.msg.cue).join()), ['j1'], order.join());
  }
});

test('a later Take refused by its own checks does not cancel the one still asking', async () => {
  const r = rig({ selections: { j2: { status: 'refused', reason: 'no such entry' } } });
  r.page.layerPeers = (graphic) => ['Score', 'Strap'].filter((g) => g !== graphic);
  const read = held();
  r.sender.offOutputs = (graphic) => (graphic === 'Score' ? read.promise : null);
  void r.verbs.take(graphicCue('j1', 'Score'));
  await settle();
  await r.verbs.take(graphicCue('j2', 'Strap'));
  read.resolve(null);
  await settle();
  assert.deepEqual(r.sends.map((s) => s.batches.flat().filter((i) => i.msg.t === 'cue' && i.msg.cue).map((i) => i.msg.cue).join()), ['j1']);
});

test('a Take pressed to follow an Out carries its own press: All out, or a later Take on its layer, stands over it', async () => {
  let generation = 1;
  for (const [between, sent] of [
    [() => {}, ['j1:1']],
    // The real sender refuses what was made before an All out (`madeIn`).
    [() => (generation = 2), ['j1:1']],
    [(r) => void r.verbs.take(graphicCue('j2', 'Strap')), ['j2:1']],
  ]) {
    generation = 1;
    const r = rig({ ioWith: { stopGeneration: () => generation } });
    r.page.layerPeers = (graphic) => ['Score', 'Strap'].filter((g) => g !== graphic);
    const out = held();
    void r.verbs.takeGraphic(graphicCue('j1', 'Score'), 'Auto Next cue', false, out.promise);
    await settle();
    assert.deepEqual(r.sends, [], 'nothing before the Out has landed');
    between(r);
    await settle();
    out.resolve(true);
    await settle();
    assert.deepEqual(r.sends.map((s) => `${s.batches.flat().find((i) => i.msg.t === 'cue' && i.msg.cue).msg.cue}:${s.madeIn}`), sent);
  }
  const failed = rig();
  const taken = await failed.verbs.takeGraphic(graphicCue('j1', 'Score'), 'Auto Next cue', false, Promise.resolve(false));
  assert.deepEqual([taken.ok, taken.replaced], [false, true], 'the failed Out has already said why');
  assert.deepEqual(failed.sends, []);
});

test('a failed Take marks nothing, forgets no misses, notes no step and says why once', async () => {
  const r = rig();
  const taking = r.verbs.take(graphicCue('c1', 'Strap'));
  await settle();
  r.sends[0].answer.reject(new Error('refused'));
  await taking;
  assert.deepEqual(r.liveCue(), {});
  assert.deepEqual(r.notes, ['Take failed: refused']);
  assert.equal(r.log.filter(([k]) => k === 'clearMisses' || k === 'noteStep').length, 0);
});

test('a Take whose answer comes after the session ended changes nothing here; one pressed after it is never sent', async () => {
  const r = rig();
  const taking = r.verbs.take(graphicCue('c1', 'Strap'));
  await settle();
  r.session.dispose();
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  assert.deepEqual(r.liveCue(), {});
  assert.equal(r.moves(), 0);
  // A press after the end: the send refuses (W1: there is no save wait for it to end during).
  const r2 = rig({ flushHeld: true });
  r2.session.dispose();
  await r2.verbs.take(graphicCue('c1', 'Strap'));
  assert.equal(r2.sends.length, 0);
  assert.deepEqual(r2.notes, ['This production is closed, so nothing was sent.']);
});

test('Re-take sends a live cue whole again and keeps its marker', async () => {
  const r = rig();
  const cue = graphicCue('c1', 'Strap', { f0: 'A' });
  const one = r.verbs.take(cue);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await one;
  const again = r.verbs.take(cue);
  await settle();
  assert.deepEqual(r.sends[1].batches[0].map((i) => i.msg.t), ['update', 'play', 'cue']);
  r.sends[1].answer.resolve({ ...noneLeft });
  await again;
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  assert.equal(r.moves(), 2);
});

test('a success note names the cue once: after a label that already ends in its name, and after one that only ends in its letters', async () => {
  const r = rig();
  const named = r.verbs.takeGraphic(graphicCue('c1', 'Strap', {}, { label: 'Anna' }), 'Take of Anna');
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await named).note, '✓ Take of Anna');
  const letters = r.verbs.takeGraphic(graphicCue('c2', 'Strap', {}, { label: 'e' }), 'Take');
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await letters).note, '✓ Take: e');
});

test('a direct trigger of a cue that would start the next one says so to no page: an Out stays, a next cue does not', async () => {
  for (const [then, told] of [['out', { then: 'out', ms: 3000 }], ['out-next', { then: 'out', ms: 3000 }], ['next', undefined]]) {
    for (const [name, press] of [['an agent', (v, cue) => v.takeGraphic(cue, 'Take', true)], ['a pin or a shortcut', (v, cue) => v.pressGraphic(cue, 'Play now C1', true)]]) {
      const r = rig();
      void press(r.verbs, graphicCue('c1', 'Strap', {}, { auto: { then, after: 3 } }));
      await settle();
      const marker = r.sends[0].batches[0].find((item) => item.msg.t === 'cue').msg;
      assert.deepEqual([marker.direct, marker.auto], [true, told], `${then} from ${name}`);
    }
    // The operator's own Take still says what comes next.
    const r = rig();
    const auto = { then, after: 3 };
    r.sender.armSpecFor = () => ({ auto, next: 'c2' });
    void r.verbs.takeGraphic(graphicCue('c1', 'Strap', {}, { auto }), 'Take');
    await settle();
    const own = r.sends[0].batches[0].find((item) => item.msg.t === 'cue').msg;
    assert.deepEqual([own.direct, own.auto?.then], [undefined, then]);
  }
});

test('a direct trigger carries `direct` and arms only its own timed end; a cue whose graphic is gone sends nothing', async () => {
  const r = rig();
  const cue = graphicCue('c1', 'Strap', {}, { auto: { then: 'out', after: 3 } });
  const taking = r.verbs.takeGraphic(cue, 'Play now C1', true);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][2].msg, { t: 'cue', cue: 'c1', direct: true, auto: { then: 'out', ms: 3000 }, oid: 'oid-1' });
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await taking, { ok: true, note: '✓ Play now C1' });
  assert.equal(await r.verbs.takeGraphic({ id: 'x', label: 'X', values: {} }, 'Take'), null);
  assert.equal(r.sends.length, 1);
});

test("a server cue's Take goes to the server verb, and forgets its misses and notes its step only when it went", async () => {
  const r = rig();
  await r.verbs.take(serverCue('v1'));
  assert.deepEqual(r.log, [['playoutVerb', 'v1', 'take', 'Take', '{}'], ['clearMisses', 'v1'], ['noteStep', 'v1']]);
  const r2 = rig();
  r2.page.playoutVerb = async () => false;
  await r2.verbs.take(serverCue('v1'));
  assert.deepEqual(r2.log, []);
  assert.equal(r2.sends.length, 0);
  // Sent and not answered in time: not taken, but said as may still air, for a folder's Out (#2811).
  const r3 = rig();
  r3.page.playoutVerb = async () => 'uncertain';
  assert.equal(await r3.verbs.take(serverCue('v1')), 'uncertain');
  assert.deepEqual(r3.log, []);
});

// ── Out, and taking a removed graphic off (§4.2 row 4) ─────────────────────────────────────────

test('Out sends at once, with no save wait, and clears the marker on the answer unless a later press stands', async () => {
  const r = rig({ flushHeld: true });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1', Score: 's1' } } }));
  const live = sel({ selectedCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', selectedLayerLive: true });
  const out = r.verbs.out(live);
  assert.equal(r.flushes.length, 0);
  assert.deepEqual(r.log.at(-1), ['send', 'Strap:stop+Strap:cue']);
  assert.deepEqual(r.liveCue(), { Strap: 'c1', Score: 's1' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await out;
  assert.deepEqual(r.liveCue(), { Score: 's1' });

  const again = r.verbs.out(sel({ selectedGraphic: 'Score', selectedLayerLive: true }));
  r.sends[1].answer.resolve({ ...noneLeft, skipped: ['Score'] });
  await again;
  assert.deepEqual(r.liveCue(), { Score: 's1' });
});

test('Out of a layer that is not up sends nothing; a server cue goes off through the server verb only while it is up', async () => {
  const r = rig();
  await r.verbs.out(sel({ selectedGraphic: 'Strap', selectedLayerLive: false }));
  await r.verbs.out(sel({ selectedCue: serverCue('v1'), selectedPlayoutLive: false, selectedLayerLive: true, selectedGraphic: 'Strap' }));
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.log, []);
  await r.verbs.out(sel({ selectedCue: serverCue('v1'), selectedPlayoutLive: true }));
  assert.deepEqual(r.log, [['playoutVerb', 'v1', 'out', 'Out', '{}']]);
});

test('a failed Out keeps the marker and says why; an Out answered after the end changes nothing', async () => {
  const r = rig();
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  const live = sel({ selectedGraphic: 'Strap', selectedLayerLive: true });
  const failing = r.verbs.out(live);
  r.sends[0].answer.reject(new Error('down'));
  await failing;
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  assert.deepEqual(r.notes, ['Out failed: down']);
  const late = r.verbs.out(live);
  r.session.dispose();
  r.sends[1].answer.resolve({ ...noneLeft });
  await late;
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
});

test('taking a graphic off before removing it goes only when the render had it up', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  await r.verbs.takeOff('Score');
  assert.equal(r.sends.length, 0);
  const off = r.verbs.takeOff('Strap');
  r.sends[0].answer.resolve({ ...noneLeft });
  await off;
  assert.deepEqual(r.liveCue(), {});
});

// ── All out (§4.2 row 5) ──────────────────────────────────────────────────────────────────────

test('All out stops the folders first, cuts each server cue in turn, clears the unnamed slots, then sends one clear and waits for the heads', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1', Score: 's1' } } }));
  r.page.livePlayoutLayers = [{ cue: serverCue('v1') }, { cue: serverCue('v2') }];
  const outs = [];
  r.page.playoutVerb = (cue, verb, label, options) => {
    r.log.push(['playoutVerb', cue.id, verb, label, JSON.stringify(options)]);
    const h = held();
    outs.push(h);
    return h.promise;
  };
  r.heads.say = new Map([['Score', true], ['Clock', false]]);
  r.heads.stillOn = ['Score'];
  const clearing = r.verbs.allOut();
  // The folders stop before anything is awaited.
  assert.deepEqual(r.log, [['stopFolders'], ['playoutVerb', 'v1', 'out', 'All out', '{"cut":true}']]);
  // Held: the second server cue waits for the first.
  await settle();
  assert.equal(outs.length, 1);
  outs[0].resolve(true);
  await settle();
  assert.deepEqual(r.log.at(-1), ['playoutVerb', 'v2', 'out', 'All out', '{"cut":true}']);
  r.log.length = 0;
  outs[1].resolve(true);
  await settle();
  // What the heads say is read after the server cues went, not at the press.
  // Each Out is a press on its layer before it goes (E7.1).
  assert.deepEqual(r.log, [['outUnnamed'], ['headsSay', 'slug-1'], ['clearing', true], ['aired', 'Strap', '', 'none'], ['aired', 'Score', '', 'none'], ['send', 'Strap:stop+Strap:cue+Score:stop+Score:cue']]);
  assert.equal(r.sends[0].allOut, true);
  assert.deepEqual(r.sends[0].mark, { seq: 0 }, 'where the log stood is read at the press, not as the graphics are sent (#5092)');
  // A clear sounds nothing.
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'stop', sound: false });
  // Clearing… holds until the answer; the marker moves only on it.
  assert.deepEqual(r.liveCue(), { Strap: 'c1', Score: 's1' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await clearing;
  assert.deepEqual(r.liveCue(), {});
  assert.deepEqual(r.log.filter(([k]) => k === 'landed'), [['landed', 'Strap', ''], ['landed', 'Score', '']], 'each Out settles its press');
  assert.deepEqual(r.log.filter(([k]) => k === 'headsStillOn' || k === 'clearing').slice(-2), [['headsStillOn', 'slug-1', 'Strap,Score', 5000], ['clearing', false]]);
  assert.deepEqual(r.notes, ['bridge: All out did not clear Score']);
});

test('All out clears the OGraf places at once and never waits for them; one that does not clear is said when it answers (#790)', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  r.page.livePlayoutLayers = [{ cue: serverCue('v1') }];
  const out = held();
  r.page.playoutVerb = (cue) => {
    r.log.push(['playoutVerb', cue.id]);
    return out.promise;
  };
  const places = held();
  r.page.clearOgraf = () => {
    r.log.push(['clearOgraf']);
    return places.promise;
  };
  const clearing = r.verbs.allOut();
  assert.deepEqual(r.log, [['stopFolders'], ['clearOgraf'], ['playoutVerb', 'v1']], 'both go in the press itself');
  out.resolve(true);
  await settle();
  assert.equal(r.sends[0].allOut, true, 'the NoaCG graphics clear with the OGraf server still silent');
  r.sends[0].answer.resolve({ ...noneLeft });
  await clearing;
  assert.deepEqual(r.liveCue(), {});
  assert.deepEqual(r.notes, []);
  places.resolve(['Studio A · Layer 1 did not clear: No answer.']);
  await settle();
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /Studio A · Layer 1 did not clear: No answer/);
});

test('All out answered with a graphic pressed again keeps that graphic up; a failed All out says it through the Bridge and stops Clearing…', async () => {
  const r = rig({ liveCue: { Strap: 'c1', Score: 's1' } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1', Score: 's1' } } }));
  const a = r.verbs.allOut();
  await settle();
  // Score is taken again while the All out is on its way.
  const retake = r.verbs.take(graphicCue('s2', 'Score'));
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft, pressedAgain: ['Score'] });
  await a;
  assert.deepEqual(r.liveCue(), { Score: 's1' });
  assert.deepEqual(r.log.find(([k]) => k === 'headsStillOn'), ['headsStillOn', 'slug-1', 'Strap', 5000]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await retake;
  assert.deepEqual(r.liveCue(), { Score: 's2' });

  const r2 = rig({ liveCue: { Strap: 'c1' } });
  r2.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  const b = r2.verbs.allOut();
  await settle();
  r2.sends[0].answer.reject(new Error('down'));
  await b;
  assert.deepEqual(r2.liveCue(), { Strap: 'c1' });
  assert.deepEqual(r2.notes, ['bridge: All out failed: down']);
  assert.deepEqual(r2.log.at(-1), ['clearing', false]);
  assert.equal(r2.log.filter(([k]) => k === 'headsStillOn').length, 0);
});

// #2656: All out is sent until it lands, but the offline clear (offline-clear O1) and the panic
// button do not wait for that: past the old 4 s window it clears through the Bridge once, All out
// can be pressed again, and the sentence the unload asks the operator to act on stays said.
test('an All out still being sent past the old window clears through the Bridge once, frees the button and keeps its sentence (#2656)', async () => {
  const stops = [];
  const r = rig({ liveCue: { Strap: 'c1' }, ioWith: { stopSending: (opts) => stops.push(opts) } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  const a = r.verbs.allOut();
  await settle();
  assert.deepEqual(stops, [{ keepAllOuts: true }], 'an earlier All out still being sent goes on');
  // Each batch still out says so; the first says it for the press.
  r.sends[0].stillSending();
  r.sends[0].stillSending();
  await settle();
  assert.deepEqual(r.log.filter(([k]) => k === 'clearing'), [['clearing', true], ['clearing', false]], 'All out can be pressed again');
  assert.deepEqual(r.notes, ['bridge: All out did not reach the cloud in time.']);
  // It lands later: the heads are asked as always, and the unload's sentence is not lost.
  r.sends[0].answer.resolve({ ...noneLeft });
  await a;
  assert.equal(r.log.filter(([k]) => k === 'headsStillOn').length, 1);
  assert.equal(r.log.filter(([k]) => k === 'clearing').length, 2, 'a later All out clearing now is left alone');
  assert.deepEqual(r.notes.at(-1), 'bridge: All out did not reach the cloud in time.');

  // Stopped after the unload: the stop is said, and so is what the unload asks for.
  const r2 = rig({ liveCue: { Strap: 'c1' } });
  r2.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  const b = r2.verbs.allOut();
  await settle();
  r2.sends[0].stillSending();
  await settle();
  r2.sends[0].answer.reject(new Error('sending stopped'));
  await b;
  assert.deepEqual(r2.notes.at(-1), 'bridge: All out failed: sending stopped. bridge: All out did not reach the cloud in time.');

  // Nothing of this production on CasparCG: nothing is said until the send ends.
  const r3 = rig({ liveCue: { Strap: 'c1' } });
  r3.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  r3.page.clearThroughBridge = async (note) => note;
  const c = r3.verbs.allOut();
  await settle();
  r3.sends[0].stillSending();
  await settle();
  assert.deepEqual(r3.notes, []);
  r3.sends[0].answer.resolve({ ...noneLeft });
  await c;
  assert.deepEqual(r3.notes, []);
});

test('guarded All out keeps a failed player cut through a second success and a graphic failure', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  r.page.livePlayoutLayers = [{ cue: serverCue('audio') }, { cue: serverCue('clips') }];
  const seen = [];
  const clearing = r.verbs.allOut({
    cut: async cue => {
      seen.push(cue.id);
      return cue.id === 'audio'
        ? { ok: false, note: 'All out: Audio did not answer before its deadline.', accepted: [] }
        : { ok: true, note: 'Clips stopped.', accepted: [] };
    },
    report: r.sender.note,
  });
  await settle();
  assert.deepEqual(seen, ['audio', 'clips']);
  r.sends[0].answer.reject(new Error('down'));
  await clearing;
  assert.deepEqual(r.notes, ['All out: Audio did not answer before its deadline. bridge: All out failed: down']);
});

test('All out leaves alone what its Takes\' cuts cover, waits for none of them, and says what they could not do (#4694)', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  r.page.livePlayoutLayers = ['covered', 'waits', 'plain'].map((id) => ({ cue: serverCue(id) }));
  r.page.outUnnamed = async (cut) => { r.log.push(['outUnnamed', ...cut]); };
  r.page.clearThroughBridge = async (note) => note;
  const waits = Promise.withResolvers();
  const failed = Promise.withResolvers();
  const seen = [];
  const clearing = r.verbs.allOut({
    cut: async (cue) => { seen.push(cue.id); return cue.id === 'waits' ? waits.promise : { ok: true, note: 'off', accepted: [] }; },
    report: r.sender.note,
  }, { slots: new Set(['2-10']), of: (cue) => ({ covered: 'cut', waits: 'beside' })[cue.id], failed: failed.promise });
  await settle();
  assert.deepEqual(seen, ['waits', 'plain'], 'one cut in all for what is covered');
  assert.deepEqual(r.log.find(([k]) => k === 'outUnnamed'), ['outUnnamed', '2-10']);
  assert.equal(r.sends.length, 1, 'the graphics clear waited for neither');
  r.sends[0].answer.resolve({ ...noneLeft });
  await clearing;
  failed.resolve(['All out: the cut on 2-10 failed.']);
  await settle();
  waits.resolve({ ok: false, note: 'Clips did not stop.', accepted: [] });
  await settle();
  assert.equal(r.notes.at(-1), 'Clips did not stop. All out: the cut on 2-10 failed.');
});

test('All out with nothing to clear sends nothing; unpublished it asks no heads and waits for none', async () => {
  const r = rig({ liveCue: {} });
  r.heads.say = new Map([['Strap', false], ['Score', false], ['Clock', false]]);
  await r.verbs.allOut();
  assert.equal(r.sends.length, 0);
  assert.equal(r.log.filter(([k]) => k === 'clearing').length, 0);

  const r2 = rig({ published: null, liveCue: { Strap: 'c1' } });
  r2.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  await r2.verbs.allOut();
  assert.equal(r2.log.filter(([k]) => k === 'headsSay' || k === 'headsStillOn').length, 0);
  assert.deepEqual(r2.liveCue(), {});
});

test("a late All out names what it left to another page's Take, and does not wait for it to go off (#5092)", async () => {
  const r = rig({ liveCue: { Strap: 'c1', Score: 's1' } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1', Score: 's1' } } }));
  r.heads.say = new Map([['Strap', true], ['Score', true]]);
  const clearing = r.verbs.allOut();
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft, skipped: ['Strap'], newer: ['Strap'] });
  await clearing;
  assert.deepEqual(r.log.filter(([k]) => k === 'headsStillOn').map((l) => l[2]), ['Score']);
  assert.deepEqual(r.notes, ['All out did not take Strap off: another page put it on air meanwhile.']);
  assert.deepEqual(r.liveCue(), { Strap: 'c1' }, 'the mark stays with the Take that is up');
});

test('All out clears the graphics without waiting for the On Out messages, then says their failures', async () => {
  const r = rig({ liveCue: {} });
  r.heads.say = new Map([['Clock', false]]);
  let failOsc;
  r.page.stopFolders = () => new Promise((resolve) => (failOsc = resolve));
  const a = r.verbs.allOut();
  await settle();
  assert.equal(r.sends.length, 1, 'the clear is sent while the On Out messages are still on their way');
  r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  failOsc(['Lights, On Out was not sent: refused']);
  await a;
  assert.ok(r.notes.some((n) => n.includes('Lights, On Out was not sent: refused')));
});

test('an OSC cue\'s Take that left or may have left owes its On Out; only a sent one moves the step', async () => {
  const r = rig();
  const lights = { id: 'l1', label: 'Lights', source: 'control', sourceId: '', values: {}, control: { v: 1, kind: 'osc', destinationId: 'd', address: '/go', args: [] } };
  const marks = () => r.log.filter(([k]) => k === 'noteStep' || k === 'oweOut');
  r.page.controlSend = async () => 'uncertain';
  r.page.oweOut = (cue) => r.log.push(['oweOut', cue.id]);
  await r.verbs.take(lights);
  assert.deepEqual(marks(), [['oweOut', 'l1']]);
  r.page.controlSend = async () => true;
  await r.verbs.take(lights);
  assert.deepEqual(marks(), [['oweOut', 'l1'], ['noteStep', 'l1'], ['oweOut', 'l1']]);
  r.page.controlSend = async () => false;
  await r.verbs.take(lights);
  assert.equal(marks().length, 3, 'a refused Take owes nothing');
});

test('an OSC cue\'s Take reads the All out count before it sends, so a late answer can tell', async () => {
  const r = rig();
  const lights = { id: 'l1', label: 'Lights', source: 'control', sourceId: '', values: {}, control: { v: 1, kind: 'osc', destinationId: 'd', address: '/go', args: [] } };
  let outs = 3;
  const owed = [];
  r.page.allOuts = () => outs;
  r.page.oweOut = (cue, since) => owed.push([cue.id, since]);
  r.page.controlSend = async () => {
    outs += 1; // All out pressed while the send was on its way
    return true;
  };
  await r.verbs.take(lights);
  assert.deepEqual(owed, [['l1', 3]]);
});

test('Out on a selected OSC cue sends the On Out it owes, and touches no layer (owner request 2026-11-23)', async () => {
  const r = rig();
  const lights = { id: 'l1', label: 'Lights', source: 'control', sourceId: '', values: {}, control: { v: 1, kind: 'osc', destinationId: 'd', address: '/go', args: [] } };
  const outs = [];
  r.page.outControl = async (cue) => void outs.push(cue.id);
  const before = r.sends.length;
  await r.verbs.out({ selectedCue: lights, selectedGraphic: null, selectedLayerLive: false, selectedPlayoutLive: false, editingCue: lights, editingIsLive: false, airCue: null });
  assert.deepEqual(outs, ['l1']);
  assert.equal(r.sends.length, before, 'nothing goes to the outputs');
});

test('All out names an On Out message that did not go (osc-control-cues follow-up)', async () => {
  const r = rig({ liveCue: {} });
  r.heads.say = new Map([['Strap', false], ['Score', false], ['Clock', false]]);
  r.page.stopFolders = () => Promise.resolve(['Lights, On Out was not sent: refused']);
  await r.verbs.allOut();
  assert.equal(r.notes.at(-1), 'Lights, On Out was not sent: refused');
});

test('a published All out that knows of nothing clears every graphic the heads have no word on', async () => {
  const r = rig({ liveCue: {} });
  r.heads.say = new Map([['Clock', false]]);
  const a = r.verbs.allOut();
  await settle();
  assert.deepEqual(r.log.find(([k]) => k === 'send'), ['send', 'Strap:stop+Strap:cue+Score:stop+Score:cue']);
  r.sends[0].answer.resolve({ ...noneLeft });
  await a;
});

// ── Update (§4.2 row 6) ───────────────────────────────────────────────────────────────────────

test('Update waits for the save and sends the full set, bound values over the draft, as they stand after the wait', async () => {
  const r = rig({ flushHeld: true });
  const cue = graphicCue('c1', 'Strap', { f0: 'A', f1: 'B' });
  const updating = r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true }));
  await settle();
  assert.equal(r.sends.length, 0);
  r.draft.c1 = { f1: 'typed' };
  r.resolved.Strap = { f0: 'tree' };
  r.flushes[0].resolve();
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches), [[{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'tree', f1: 'typed' } } }]]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  // Update never moves the marker.
  assert.equal(r.moves(), 0);
});

test('a Take carries the place and size read from memory at the press, with a place hint when the page gives one; an Update reads them after its wait (playout adjustments, W1)', async () => {
  const before = { v: 1, frame: { dx: 10, dy: 0, s: 1, ox: 0, oy: 0 } };
  const after = { v: 1, frame: { dx: 20, dy: 0, s: 0.95, ox: 120, oy: 961 } };
  const hint = { v: 1, place: 'br', frame: { width: 1920, height: 1080 }, stage: { width: 1920, height: 1080 } };
  const r = rig({ flushHeld: true });
  let look = before;
  let place;
  r.page.takeAppearanceOf = (cue, graphic) => (cue.id === 'c1' && graphic === 'Strap' ? { appearance: look, ...(place ? { place } : {}) } : {});
  r.page.appearanceOf = (cue, graphic) => (cue.id === 'c1' && graphic === 'Strap' ? look : undefined);
  const cue = graphicCue('c1', 'Strap', { f0: 'A' });
  const taking = r.verbs.take(cue);
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0]), { graphic: 'Strap', msg: { t: 'update', data: { f0: 'A' }, appearance: before } }, 'at the press, no save waited for');
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  r.flushes[0].resolve();
  // A box for other values: the Take carries the hint beside the place the last box gives.
  place = hint;
  const placed = [];
  const latest = [];
  r.page.placeTaken = (c, graphic, sent, values, hinted, isLatest) => { placed.push([c.id, graphic, sent, values, hinted]); latest.push(isLatest); };
  // Typed and not saved: the page settles the place from the values the Take sent, not the record.
  r.draft.c1 = { f0: 'Typed longer, not saved' };
  const hinted = r.verbs.take(cue);
  await settle();
  assert.deepEqual(sentAs(r.sends[1].batches[0][0]), { graphic: 'Strap', msg: { t: 'update', data: { f0: 'Typed longer, not saved' }, appearance: before, place: hint } });
  r.sends[1].answer.resolve({ ...noneLeft });
  await hinted;
  assert.deepEqual(placed, [['c1', 'Strap', before, { f0: 'Typed longer, not saved' }, hint]], 'once it reached the output, the page settles what the outputs resolved, from the values sent');
  assert.equal(latest[0](), true);
  // A second hinted Take of the same graphic, sending the same stale look with other values: only
  // its measurement is what the outputs show, so the first one's may no longer settle the look.
  r.draft.c1 = { f0: 'Other' };
  const again = r.verbs.take(cue);
  await settle();
  r.sends[2].answer.resolve({ ...noneLeft });
  await again;
  assert.deepEqual(latest.map((l) => l()), [false, true], 'the newer hinted Take is the one that settles the look');
  delete r.draft.c1;
  r.flushes[1].resolve();
  r.flushes[2].resolve();
  place = undefined;
  // A send that sets no look (a figure, a +1) leaves the measurement standing.
  const figure = r.verbs.send([[{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'B' } } }]], 'Update');
  await settle();
  r.sends[3].answer.resolve({ ...noneLeft });
  await figure;
  assert.equal(latest[1](), true, 'a send that sets no look leaves the measurement standing');
  // An Update is not a Take path: it waits for its save, then reads what is newest.
  const updating = r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true }));
  await settle();
  assert.equal(r.sends.length, 4, 'nothing goes while the Update waits for its save');
  look = after;
  r.flushes[3].resolve();
  await settle();
  assert.deepEqual(sentAs(r.sends[4].batches), [[{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'A' }, appearance: after } }]]);
  // Any later send that sets the graphic's look, hinted or not, stands over a pending measurement.
  assert.equal(latest[1](), false, 'a later Update that sets the look stands over the measurement');
  r.sends[4].answer.resolve({ ...noneLeft });
  await updating;
  // A cue the page has nothing for: the update carries no field at all.
  look = undefined;
  place = undefined;
  const plain = r.verbs.take(cue);
  await settle();
  assert.equal('appearance' in r.sends[5].batches[0][0].msg, false);
  assert.equal('place' in r.sends[5].batches[0][0].msg, false);
  r.sends[5].answer.resolve({ ...noneLeft });
  await plain;
});

test('a Take, and a Re-take, name the cue for a clock that starts over with each; an Update never does (#4861)', async () => {
  const r = rig();
  r.page.newRun = (graphic) => graphic === 'Strap';
  const runs = async (press) => {
    const n = r.sends.length;
    const pressing = press();
    await settle();
    r.sends[n].answer.resolve({ ...noneLeft });
    await pressing;
    return r.sends[n].batches.flat().find((i) => i.msg.t === 'update').msg.run;
  };
  const cue = graphicCue('c1', 'Strap', { f0: 'A' });
  assert.equal(await runs(() => r.verbs.take(cue)), 'c1');
  assert.equal(await runs(() => r.verbs.take(cue)), 'c1');
  assert.equal(await runs(() => r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true }))), undefined);
  assert.equal(await runs(() => r.verbs.take(graphicCue('c2', 'Score', { f0: 'B' }))), undefined);
});

test('W1: a Take that takes a package off its layer carries no place hint, so the layer is never left blank while an output measures', async () => {
  const look = { v: 1, frame: { dx: 10, dy: 0, s: 1, ox: 0, oy: 0 } };
  const hint = { v: 1, place: 'br', frame: { width: 1920, height: 1080 }, stage: { width: 1920, height: 1080 } };
  const r = rig({ liveCue: { Pkg: 'p1' } });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Pkg: 'p1' } } }));
  r.page.layerPeers = () => ['Pkg'];
  r.page.takeAppearanceOf = () => ({ appearance: look, place: hint });
  const taking = r.verbs.take(graphicCue('c1', 'Strap', { f0: 'A' }));
  await settle();
  const update = r.sends[0].batches.flat().find((i) => i.graphic === 'Strap' && i.msg.t === 'update');
  assert.deepEqual(sentAs(update).msg.appearance, look, 'the place sent');
  assert.equal('place' in update.msg, false);
  assert.ok(r.sends[0].batches.flat().some((i) => i.graphic === 'Pkg' && i.msg.t === 'stop'), 'the package goes off');
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
});

test('a Take waits for a box still being measured, then carries the placement it gives', async () => {
  const placed = { v: 1, frame: { dx: 1270, dy: 0, s: 1, ox: 530, oy: 961 } };
  const r = rig();
  let measuredNow;
  r.page.appearanceOf = () => new Promise((resolve) => (measuredNow = () => resolve(placed)));
  const taking = r.verbs.take(graphicCue('c1', 'Strap', { f0: 'A' }));
  await settle();
  assert.equal(r.sends.length, 0, 'nothing goes while the box is measured');
  measuredNow();
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0]).msg.appearance, placed);
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
});

// ── Send to on-air graphics (playout adjustments, phase 3) ──────────────────────────────────────

/** A rig with two cues on air, the look the page answers for each, and the cues by id. */
function lookRig(extra = {}) {
  const cues = [graphicCue('c1', 'Strap', { f0: 'Ann' }), graphicCue('c2', 'Score', { f0: '1' }), graphicCue('c3', 'Strap', { f0: 'Bo' })];
  const r = rig({ liveCue: { Strap: 'c1', Score: 'c2' }, ...extra });
  const look = { v: 1, vars: { accent: '#ff7a00' } };
  r.page.cueById = (id) => cues.find((c) => c.id === id);
  r.page.lookAppearanceOf = () => look;
  return { r, look, cues };
}
const offAir = (r, graphic) => r.session.apply((parts) => {
  const liveCue = { ...parts.air.liveCue };
  delete liveCue[graphic];
  return { ...parts, air: { ...parts.air, liveCue } };
});
const onLayer = (r, graphic, cueId) => r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { ...parts.air.liveCue, [graphic]: cueId } } }));

test('a send to on-air graphics sends each graphic on air one appearance-only update, never what is typed', async () => {
  const { r, look } = lookRig();
  // A half-typed name in the editor: it must not air with the look.
  r.draft.c1 = { f0: 'Ann Half' };
  const sending = r.verbs.sendLook();
  await settle();
  assert.deepEqual(r.sends.map((x) => x.batches.map((b) => b.map((i) => ({ graphic: i.graphic, msg: { t: i.msg.t, data: i.msg.data, appearance: i.msg.appearance } })))), [
    [[{ graphic: 'Strap', msg: { t: 'update', data: {}, appearance: look } }]],
    [[{ graphic: 'Score', msg: { t: 'update', data: {}, appearance: look } }]],
  ]);
  for (const x of r.sends) x.answer.resolve({ ...noneLeft });
  assert.deepEqual(await sending, { of: 2, updated: 2, gone: [], changed: [], failed: [] });
});

test('a send to on-air graphics captures what is on air at the press and asks again after every wait: one gone during the press is reported, never sent', async () => {
  const { r, look } = lookRig({ flushHeld: true });
  const read = [];
  r.page.lookAppearanceOf = (cue) => (read.push(cue.id), look);
  const sending = r.verbs.sendLook();
  await settle();
  // Both wait for the save; Score is taken off meanwhile, and a Take of a third graphic after the
  // press is not part of it.
  assert.equal(r.flushes.length, 2);
  offAir(r, 'Score');
  onLayer(r, 'Clock', 'c9');
  for (const f of r.flushes) f.resolve();
  await settle();
  assert.deepEqual(r.sends.map((x) => x.batches[0][0].graphic), ['Strap']);
  assert.deepEqual(read, ['c1'], 'asked again after the save: the look is never read for a graphic gone');
  assert.deepEqual(r.sends[0].batches[0][0].msg.appearance, look);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await sending, { of: 2, updated: 1, gone: ['Score'], changed: [], failed: [] });
});

test('a send to on-air graphics waits behind a live press on its graphic and asks again after it', async () => {
  const { r, look, cues } = lookRig();
  const read = [];
  r.page.lookAppearanceOf = (cue) => (read.push(cue.id), look);
  // A ± press on the strap is out when the look is sent: the send waits for it.
  const bumping = r.verbs.bump(sel({ editingCue: cues[0], selectedGraphic: 'Strap', editingIsLive: true }), 'f3', 1);
  await settle();
  assert.equal(r.sends.length, 1, 'the bump is out');
  const sending = r.verbs.sendLook();
  await settle();
  // The strap's layer takes another cue while the send waits behind the bump.
  onLayer(r, 'Strap', 'c3');
  r.sends[0].answer.resolve({ ...noneLeft });
  await bumping;
  await settle();
  assert.deepEqual(read, ['c2'], 'the strap is asked again behind the press, and its look is never read');
  assert.deepEqual(r.sends.slice(1).map((x) => x.batches[0][0].graphic), ['Score']);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.deepEqual(await sending, { of: 2, updated: 1, gone: [], changed: ['Strap'], failed: [] });
});

test('a send to on-air graphics asks again after the look is read: a layer that took another cue meanwhile is sent nothing', async () => {
  const { r } = lookRig();
  const reads = [];
  r.page.lookAppearanceOf = (cue) => new Promise((resolve) => reads.push({ cue: cue.id, resolve }));
  const sending = r.verbs.sendLook();
  await settle();
  assert.deepEqual(reads.map((x) => x.cue), ['c1', 'c2']);
  onLayer(r, 'Strap', 'c3');
  for (const x of reads) x.resolve({ v: 1, vars: { accent: '#00ff00' } });
  await settle();
  assert.deepEqual(r.sends.map((x) => x.batches[0][0].graphic), ['Score']);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await sending, { of: 2, updated: 1, gone: [], changed: ['Strap'], failed: [] });
});

test('a send to on-air graphics sends nothing where nothing would change, nor to a graphic airing typed data, and reports a failed send', async () => {
  const { r } = lookRig({ typedAiring: ['Score'] });
  r.page.lookAppearanceOf = () => undefined;
  assert.deepEqual(await r.verbs.sendLook(), { of: 2, updated: 1, gone: [], changed: [], failed: [{ graphic: 'Score', note: 'Live controls do not reach typed data yet.' }] });
  assert.equal(r.sends.length, 0);
  const { r: r2 } = lookRig();
  const sending = r2.verbs.sendLook();
  await settle();
  r2.sends[0].answer.resolve({ ...noneLeft });
  r2.sends[1].answer.reject(new Error('network down'));
  const result = await sending;
  assert.equal(result.updated, 1);
  assert.deepEqual(result.failed.map((f) => f.graphic), ['Score']);
  // A page that sends no look sends nothing.
  const { r: r3 } = lookRig();
  delete r3.page.lookAppearanceOf;
  assert.deepEqual(await r3.verbs.sendLook(), { of: 0, updated: 0, gone: [], changed: [], failed: [] });
});

test('Update of a cue not on air sends nothing; a server cue updates through the server verb while it is up', async () => {
  const r = rig();
  await r.verbs.update(sel({ editingCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', editingIsLive: false }));
  await r.verbs.update(sel({ editingCue: serverCue('v1'), selectedPlayoutLive: false }));
  assert.deepEqual(r.log, []);
  await r.verbs.update(sel({ editingCue: serverCue('v1'), selectedPlayoutLive: true }));
  assert.deepEqual(r.log, [['playoutVerb', 'v1', 'update', 'Update', '{}']]);
});

// ── ± bump (§4.2 row 7) ───────────────────────────────────────────────────────────────────────

test('an unbound bump counts from what air was sent, sends that one field at once, saves after it, and writes the cue once accepted and saved (W1)', async () => {
  const r = rig({ flushHeld: true, aired: { Strap: { f3: '7' } } });
  const cue = graphicCue('c1', 'Strap', { f3: '1', f0: 'Name' });
  const bumping = r.verbs.bump(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true }), 'f3', 1);
  await settle();
  // The send goes first; the save waits for its answer.
  assert.deepEqual(r.log, [['send', 'Strap:update']]);
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'update', data: { f3: '8' } });
  r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  assert.deepEqual(r.log.filter(([k]) => k === 'flush' || k === 'send'), [['send', 'Strap:update'], ['flush']]);
  // The press is done at its answer (the next press waits for no save); its figure is written only
  // once its own save has landed, as before W1.
  await bumping;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue'), []);
  r.flushes[0].resolve();
  await settle();
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue'), [['writeCue', 'c1', '{"f3":"8"}']]);
});

test('W1: two fast unbound +1s with every save held: the second goes once the first is answered, never waiting for its save, and both count', async () => {
  const r = rig({ flushHeld: true, aired: { Strap: { f3: '7' } } });
  const cue = graphicCue('c1', 'Strap', { f3: '7' });
  const view = sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true });
  const first = r.verbs.bump(view, 'f3', 1);
  const second = r.verbs.bump(view, 'f3', 1);
  await settle();
  assert.equal(r.sends.length, 1, 'the second waits for the first press (kept order)');
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  await settle();
  assert.equal(r.sends.length, 2, 'and goes at its answer, the first press\'s save still held');
  assert.deepEqual(r.sends.map((x) => x.batches[0][0].msg.data), [{ f3: '8' }, { f3: '9' }], 'both count');
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
  for (const f of r.flushes) f.resolve();
  await settle();
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue').at(-1), ['writeCue', 'c1', '{"f3":"9"}'], 'the cue ends at the second figure');
});

// ── AN UPDATE AFTER A COUNT (#5362): the cue holds the new figure only once the press is answered and saved.
for (const [name, flushHeld] of [['answered', false], ['saved', true]]) {
  test(`an Update pressed before a plus is ${name} waits for it, so the old figure never goes back on air`, async () => {
    const r = rig({ flushHeld, aired: { Strap: { f3: '7', f0: 'Name' } }, liveCue: { Strap: 'c1' } });
    const cue = graphicCue('c1', 'Strap', { f3: '7', f0: 'Name' });
    const view = sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true });
    // The page's cue takes the figure as it is written.
    const draft = r.page.cueView;
    r.page.cueView = (c) => {
      const wrote = r.log.filter(([k]) => k === 'writeCue').at(-1);
      const text = draft(c);
      return wrote ? { ...text, values: { ...text.values, ...JSON.parse(wrote[2]) } } : text;
    };
    const plus = r.verbs.bump(view, 'f3', 1);
    await settle();
    if (flushHeld) {
      r.sends[0].answer.resolve({ ...noneLeft });
      await plus;
      await settle();
    }
    const updating = r.verbs.update(view);
    await settle();
    assert.equal(r.sends.length, 1, 'the Update waits');
    // A plus pressed after it goes after it.
    const later = r.verbs.bump(view, 'f3', 1);
    if (flushHeld) r.flushes[0].resolve();
    else r.sends[0].answer.resolve({ ...noneLeft });
    await settle();
    for (const f of r.flushes) f.resolve();
    await settle();
    assert.deepEqual(r.sends.map((x) => x.batches[0][0].msg.data), [{ f3: '8' }, { f3: '8', f0: 'Name' }]);
    r.sends[1].answer.resolve({ ...noneLeft });
    assert.equal((await updating).outcome, 'accepted');
    await settle();
    assert.deepEqual(r.sends[2].batches[0][0].msg.data, { f3: '9' });
    r.sends[2].answer.resolve({ ...noneLeft });
    for (const f of r.flushes) f.resolve();
    await later;
  });
}

test('an Update that waits for a plus: an Out pressed meanwhile ends it, and a plus with no answer holds it four seconds at most', async () => {
  const start = async () => {
    const r = rig({ aired: { Strap: { f3: '7' } }, liveCue: { Strap: 'c1' } });
    const view = sel({ editingCue: graphicCue('c1', 'Strap', { f3: '7', f0: 'Name' }), selectedCue: graphicCue('c1', 'Strap', { f3: '7', f0: 'Name' }), selectedGraphic: 'Strap', editingIsLive: true, selectedLayerLive: true });
    void r.verbs.bump(view, 'f3', 1);
    await settle();
    const updating = r.verbs.update(view);
    await settle();
    return { r, view, updating };
  };
  const out = await start();
  void out.r.verbs.out(out.view);
  await settle();
  for (const s of out.r.sends) s.answer.resolve({ ...noneLeft });
  assert.equal((await out.updating).outcome, 'refused');
  assert.ok(!out.r.sends.some((x) => x.batches.flat().some(({ msg }) => msg.t === 'update' && Object.keys(msg.data).length > 0 && !('f3' in msg.data && msg.data.f3 === '8'))), 'the Update sent nothing');

  const slow = await start();
  assert.equal(slow.r.sends.length, 1);
  await unheldUpdate(slow.r);
  await settle();
  assert.equal(slow.r.sends.length, 2, 'it goes once the wait ends');
  assert.deepEqual(slow.r.sends[1].batches[0][0].msg.data, { f0: 'Name' }, 'without the figure the plus moved');
});

test('an unbound bump with nothing aired counts from the cue as stored, never a draft staged in PREP, then from 0', async () => {
  const r = rig();
  const cue = graphicCue('c1', 'Strap', { f3: '4' });
  r.draft.c1 = { f3: '50' };
  const one = r.verbs.bump(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true }), 'f3', -1);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg.data, { f3: '3' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await one;
  const two = r.verbs.bump(sel({ editingCue: graphicCue('c2', 'Score'), selectedGraphic: 'Score', editingIsLive: true }), 'f9', 2);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { f9: '2' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await two;
});

test('a bound bump is queued at once as +1 on its path, whatever the tree reads, saves after it, and writes nothing into the cue (W1, #2617)', async () => {
  const tree = { Score: { home: '2' } };
  const r = rig({ flushHeld: true, bound: { Score: { home: 'match.home' } }, tree });
  const bumping = r.verbs.bump(sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true }), 'home', 1);
  assert.deepEqual(await bumping, { outcome: 'accepted' });
  assert.deepEqual(r.log, [['press', 'match.home+1'], ['flush']]);
  assert.equal(r.sends.length, 0);
});

test('a bound bump refused while the tree is unread moves nothing', async () => {
  const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
  r.page.boundReady = () => false;
  await r.verbs.bump(sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true }), 'home', 1);
  assert.equal(r.log.filter(([k]) => k === 'patch' || k === 'press').length, 0);
});

test('a second bound press on a graphic is queued as soon as the first is, never waiting for it to land, and both count (S1, #2617)', async () => {
  const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
  const landings = [];
  r.page.pressBound = (presses) => {
    r.log.push(['press', presses.map((q) => `${q.path}+${q.by}`).join(',')]);
    const h = held();
    landings.push(h);
    return h.promise;
  };
  const view = sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true });
  const first = r.verbs.bump(view, 'home', 1);
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  // Both queued while neither has landed: the second waited only for the first's turn.
  assert.deepEqual(r.log.filter(([k]) => k === 'press'), [['press', 'match.home+1'], ['press', 'match.home+1']]);
  landings[1].resolve(true);
  landings[0].resolve(true);
  assert.deepEqual(await first, { outcome: 'accepted' });
  assert.deepEqual(await second, { outcome: 'accepted' });
});

test('a bound press whose landing never answers does not hold the next, and one refused or dropped answers failed (#2617)', async () => {
  const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
  let calls = 0;
  r.page.pressBound = () => {
    calls += 1;
    return calls === 1 ? new Promise(() => {}) : Promise.resolve(false);
  };
  const view = sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true });
  void r.verbs.bump(view, 'home', 1);
  const second = r.verbs.bump(view, 'home', 1);
  assert.deepEqual(await second, { outcome: 'failed', note: 'The shared value did not move' });
  assert.equal(calls, 2);
});

// ── The Live dock's Update (obs-scene-operations AC-12) ───────────────────────────────────────

const dockUpdate = (more = {}) => {
  const r = rig({ liveCue: { Strap: 'c1' }, aired: { Strap: { name: 'An', home: '0' } }, ...more });
  const cue = graphicCue('c1', 'Strap', { name: 'Anna Berg', home: '0' });
  const cues = { c1: cue };
  r.page.cueById = (id) => cues[id];
  r.page.cueView = (c) => ({ values: { ...(cues[c.id] ?? c).values } });
  const view = sel({ editingCue: cue, airCue: cue, selectedGraphic: 'Strap', editingIsLive: true, selectedLayerLive: true });
  return { ...r, view, save: (values) => { cues.c1 = { ...cues.c1, values: { ...cues.c1.values, ...values } }; }, data: () => r.sends.map((x) => x.batches[0][0].msg.data) };
};

test('the dock\'s Update right after a goal waits for it and sends only its text, so the goal stands', async () => {
  const r = dockUpdate();
  const goal = r.verbs.bump(r.view, 'home', 1);
  const update = r.verbs.updateText(r.view, { name: 'Anna Berg' });
  await settle();
  assert.deepEqual(r.data(), [{ home: '1' }]);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await goal).outcome, 'accepted');
  await settle();
  assert.deepEqual(r.data(), [{ home: '1' }, { name: 'Anna Berg' }]);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await update).outcome, 'accepted');
});

test('the dock\'s Update sends nothing when the text was saved again, the cue was replaced or the place changed while it waited', async () => {
  const meanwhile = {
    'saved again': (r) => r.save({ name: 'Eri' }),
    'another cue on air': (r) => r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c2' } } })),
    'fed by data by now': (r) => { r.resolved.Strap = { name: 'From the sheet' }; },
    'placed elsewhere': (r) => { r.placed = { v: 1, frame: { dx: 90, dy: 0, s: 1, ox: 0, oy: 0 } }; },
  };
  for (const [what, change] of Object.entries(meanwhile)) {
    const r = dockUpdate();
    const pulled = held();
    r.page.shared = () => pulled.promise;
    r.page.appearanceOf = () => r.placed;
    const update = r.verbs.updateText(r.view, { name: 'Anna Berg' });
    await settle();
    change(r);
    pulled.resolve(true);
    for (let i = 0; i < 5; i++) await settle();
    assert.deepEqual(r.data(), [], what);
    const done = await update;
    assert.equal(done.outcome, 'refused', what);
    assert.ok(done.note, what);
  }
});

test('the dock\'s Update that waits behind an unanswered goal sends nothing after this page\'s own Out, All out or Take', async () => {
  const meanwhile = {
    Out: (r) => r.verbs.outGraphic('Strap'),
    'All out': (r) => r.verbs.allOut(),
    Take: (r) => r.verbs.takeGraphic(graphicCue('c2', 'Strap', { name: 'Eri' }), 'Take'),
  };
  for (const [what, press] of Object.entries(meanwhile)) {
    const r = dockUpdate();
    void r.verbs.bump(r.view, 'home', 1);
    await settle();
    const update = r.verbs.updateText(r.view, { name: 'Anna Berg' });
    await settle();
    void press(r);
    for (let i = 0; i < 5; i++) await settle();
    r.sends[0].answer.resolve({ ...noneLeft });
    for (let i = 0; i < 5; i++) await settle();
    const texts = r.sends.flatMap((x) => x.batches.flat()).filter(({ msg }) => msg.data?.name === 'Anna Berg');
    assert.deepEqual(texts, [], what);
    assert.ok(r.sends.length > 1, `${what} was sent`);
    const done = await update;
    assert.equal(done.outcome, 'refused', what);
    assert.ok(done.note, what);
  }
});

test('the dock\'s Update sends no text to a field where the layer follows a live candidate (E7.1)', async () => {
  const r = dockUpdate({ airedFields: { Strap: ['name'] } });
  const done = await r.verbs.updateText(r.view, { name: 'Anna Berg' });
  assert.deepEqual([done.outcome, r.data()], ['refused', []]);
});

test('the dock\'s Update leaves a figure saved elsewhere alone, and fits a graphic placed by its own box again', async () => {
  const r = dockUpdate();
  const from = { place: 'br', x: 0, y: 0, scale: 1, frame: { width: 1920, height: 1080 }, stage: { width: 1920, height: 1080 } };
  const look = (dx) => ({ v: 1, frame: { dx, dy: 0, s: 1, ox: 0, oy: 0 }, from });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, looks: { Strap: look(-40) } } }));
  r.page.appearanceOf = async () => look(-90);
  r.save({ home: '4' });
  const update = r.verbs.updateText(r.view, { name: 'Anna Berg' });
  await settle();
  await settle();
  assert.deepEqual(r.data(), [{ name: 'Anna Berg' }]);
  assert.equal(r.sends[0].batches[0][0].msg.appearance.frame.dx, -90);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await update).outcome, 'accepted');
});

test('a bump on a cue not on air does nothing', async () => {
  const r = rig({ bound: { Score: { home: 'match.home' } } });
  await r.verbs.bump(sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: false }), 'home', 1);
  assert.deepEqual(r.log, []);
});

// ── Next (§4.2 row 8) ────────────────────────────────────────────────────────────────────────

test('Next sends at once on a live layer and moves no marker; a server cue goes through the server verb', async () => {
  const r = rig({ flushHeld: true });
  const going = r.verbs.next(sel({ selectedGraphic: 'Strap', selectedLayerLive: true }));
  assert.equal(r.flushes.length, 0);
  assert.deepEqual(r.sends[0].batches, [[{ graphic: 'Strap', msg: { t: 'next' } }]]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await going;
  assert.equal(r.moves(), 0);
  await r.verbs.next(sel({ selectedGraphic: 'Strap', selectedLayerLive: false }));
  assert.equal(r.sends.length, 1);
  await r.verbs.next(sel({ selectedCue: serverCue('v1'), selectedPlayoutLive: true }));
  assert.deepEqual(r.log.at(-1), ['playoutVerb', 'v1', 'next', 'Next', '{}']);
});

test('a step of an imported package sends its operation as asked, only while every output takes steps, and says when the server does not yet', async () => {
  const live = sel({ selectedGraphic: 'Board', selectedLayerLive: true });
  const r = rig({});
  const going = r.verbs.step(live, { delta: -1, skipAnimation: true });
  assert.deepEqual(r.sends[0].batches, [[{ graphic: 'Board', msg: { t: 'step', step: { delta: -1, skipAnimation: true } } }]]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await going;
  assert.equal(r.moves(), 0);
  await r.verbs.step(sel({ selectedGraphic: 'Board', selectedLayerLive: false }), { goto: 1 });
  assert.equal(r.sends.length, 1, 'off air, nothing goes');
  const early = r.verbs.step(live, { goto: 1 });
  r.sends[1].answer.reject(new Error('not a control command'));
  await early;
  assert.equal(r.notes.at(-1), 'Step controls are not available yet: the server has not been updated.');
  const old = rig({ stepOutputs: 'Reload A: it cannot read step controls yet.' });
  await old.verbs.step(live, { goto: 1 });
  assert.equal(old.sends.length, 0);
  assert.equal(old.notes.at(-1), 'Reload A: it cannot read step controls yet.');
});

// ── ⚡ event (§4.2 row 9) ─────────────────────────────────────────────────────────────────────

const goal = { event: 'goal', adjust: { home: 1 } };
const reveal = { event: 'reveal', payload: ['answer'] };

test('an event goes at once with the ON-AIR cue as typed, moves an adjusted figure from air, and saves after its send (W1)', async () => {
  const airCue = graphicCue('a1', 'Score', { answer: 'stored', home: '0' });
  const r = rig({ flushHeld: true, aired: { Score: { home: '4' } } });
  r.draft.a1 = { answer: 'typed' };
  const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue });
  const pressing = r.verbs.event(view, { event: 'both', adjust: { home: 1 }, payload: ['answer'] });
  await settle();
  assert.deepEqual(r.log, [['send', 'Score:event']]);
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'event', event: 'both', payload: { answer: 'typed' } });
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await pressing, { outcome: 'accepted', sent: { answer: 'typed' } }, 'and says what it sent');
  assert.equal(r.flushes.length, 1, 'the save starts once the send is answered');
  assert.deepEqual(r.log.filter(([k]) => k === 'writeLive'), [], 'the figure waits for the press\'s own save');
  r.flushes[0].resolve();
  await settle();
  // Nothing bound moved, so nothing is written to the tree (#2617: no empty write either).
  assert.deepEqual(r.log.filter(([k]) => k === 'writeLive' || k === 'patch' || k === 'press'), [['writeLive', 'a1', '{"home":"5"}']]);
});

test('an event with no payload sends the bare event, and nothing on a layer that is not up', async () => {
  const r = rig();
  const going = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), { event: 'go' });
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg, { t: 'event', event: 'go' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await going;
  await r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: false }), { event: 'go' });
  assert.equal(r.sends.length, 1);
});

test("a vote board press sends the on-air cue's figures as an update ahead of its event, Continue too; a bound figure stays the tree's (#2725)", async () => {
  const airCue = graphicCue('v1', 'Score', { f0: 'Encore?', f1: 'Yes | 4\nNo | 2', f2: '6 votes · voting closed', f3: 'closed' });
  const r = rig({ voteFigures: { Score: ['f1', 'f2', 'f3'] }, bound: { Score: { f3: 'vote/status' } } });
  const view = sel({ selectedCue: airCue, selectedGraphic: 'Score', selectedLayerLive: true, airCue });
  const closing = r.verbs.event(view, { event: 'close' });
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches), [
    [
      { graphic: 'Score', msg: { t: 'update', data: { f1: 'Yes | 4\nNo | 2', f2: '6 votes · voting closed' } } },
      { graphic: 'Score', msg: { t: 'event', event: 'close' } },
    ],
  ]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await closing;
  const going = r.verbs.next(view);
  await settle();
  assert.deepEqual(r.sends[1].batches[0].map((i) => i.msg.t), ['update', 'next']);
  r.sends[1].answer.resolve({ ...noneLeft });
  await going;
  // A board that is no vote sends the bare event, as before.
  const plain = rig();
  const pressing = plain.verbs.event(view, { event: 'close' });
  await settle();
  assert.deepEqual(plain.sends[0].batches, [[{ graphic: 'Score', msg: { t: 'event', event: 'close' } }]]);
  plain.sends[0].answer.resolve({ ...noneLeft });
  await pressing;
});

test("Continue on a vote board waits for a Take still out on its layer, and sends no figures once another cue took it (#2725 review)", async () => {
  const a = graphicCue('a1', 'Score', { f1: 'Yes | 4\nNo | 2', f2: '6 votes · voting closed' });
  const b = graphicCue('b1', 'Score', { f1: 'Red | 0\nBlue | 0', f2: '0 votes · voting open' });
  const r = rig({ liveCue: { Score: 'a1' }, voteFigures: { Score: ['f1', 'f2'] } });
  const taking = r.verbs.take(b);
  await settle();
  const going = r.verbs.next(sel({ selectedCue: a, selectedGraphic: 'Score', selectedLayerLive: true, airCue: a }));
  await settle();
  assert.equal(r.sends.length, 1, 'Continue waits for the Take before it');
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  await going;
  await settle();
  assert.equal(r.sends.length, 1, "nothing of A's vote goes onto B");
  assert.ok(r.notes.some((n) => n.includes('changed')));
});

test('a bound event moves the tree once it went or its outcome is unknown, and not when refused, failed with an answer, skipped or superseded (fix-2617 R8a)', async () => {
  const unanswered = () => Object.assign(new Error('the server did not answer'), { unanswered: true });
  for (const [answer, pressed, outcome] of [
    [{ ...noneLeft }, true, 'accepted'],
    [{ ...noneLeft, pressedAgain: ['Score'] }, true, 'accepted'],
    [{ ...noneLeft, skipped: ['Score'] }, false, 'refused'],
    [{ ...noneLeft, superseded: ['Score'] }, false, 'refused'],
    // Failed with an answer: nothing moves.
    [new Error('down'), false, 'failed'],
    // Unknown: no answer, so the event may still commit; its +1 is queued all the same.
    [unanswered(), true, 'unknown'],
  ]) {
    const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
    const pressing = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), goal);
    await settle();
    // Not before the answer.
    assert.equal(r.log.filter(([k]) => k === 'patch' || k === 'press').length, 0);
    if (answer instanceof Error) r.sends[0].answer.reject(answer);
    else r.sends[0].answer.resolve(answer);
    assert.equal((await pressing).outcome, outcome, JSON.stringify(answer));
    assert.deepEqual(r.log.filter(([k]) => k === 'press'), pressed ? [['press', 'match.home+1']] : [], JSON.stringify(answer));
    assert.equal(r.log.filter(([k]) => k === 'patch').length, 0, 'an adjust is never an absolute write');
    // A bound field is not a cue value: nothing is written into the cue.
    assert.equal(r.log.filter(([k]) => k === 'writeLive').length, 0);
  }
});

test('a bound add or remove goes after the event as the list operation with its source line, never a list counted here; an empty source moves nothing (#2631)', async () => {
  const tree = { Board: { called: 'A1', guess: ' B2 ' } };
  const r = rig({ bound: { Board: { called: 'board.called', guess: 'board.guess' } }, tree });
  const at = sel({ selectedGraphic: 'Board', selectedLayerLive: true });
  const call = { event: 'call', add: { called: 'guess' } };
  const undo = { event: 'undo', remove: { called: 'guess' } };
  const pressing = r.verbs.event(at, call);
  await settle();
  assert.equal(r.log.filter(([k]) => k === 'press').length, 0, 'not before the event went');
  r.sends[0].answer.resolve({ ...noneLeft });
  const done = await pressing;
  assert.equal(done.outcome ?? done.done?.outcome, 'accepted');
  // A line this page does not see on the list is still sent: the server decides on the stored list.
  tree.Board.guess = 'Z9';
  const removing = r.verbs.event(at, undo);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await removing;
  tree.Board.guess = '  ';
  const empty = r.verbs.event(at, call);
  await settle();
  r.sends[2].answer.resolve({ ...noneLeft });
  await empty;
  assert.deepEqual(r.log.filter(([k]) => k === 'press'), [['press', 'board.called add B2'], ['press', 'board.called remove Z9']]);
  assert.equal(r.log.filter(([k]) => k === 'writeLive').length, 0, 'a bound field is not a cue value');
});

test('a bound add reads its source as the press showed it, before the send books a figure the same button moves (#2631, Codex on #3172)', async () => {
  const airCue = graphicCue('b1', 'Board', { guess: '0' });
  const r = rig({ aired: { Board: { guess: '7' } }, bound: { Board: { called: 'board.called' } }, tree: { Board: { called: 'A1' } } });
  const pressing = r.verbs.event(sel({ selectedGraphic: 'Board', selectedLayerLive: true, airCue }), { event: 'call', adjust: { guess: 1 }, add: { called: 'guess' } });
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await pressing;
  assert.deepEqual(r.log.filter(([k]) => k === 'press'), [['press', 'board.called add 7']]);
});

test('every live press on a graphic waits for the one before it on that graphic, bound or not; another graphic does not wait (F2)', async () => {
  const tree = { Score: { home: '2' } };
  const r = rig({ bound: { Score: { home: 'match.home' } }, tree });
  const first = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), goal);
  const second = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), goal);
  const third = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), reveal);
  const other = r.verbs.event(sel({ selectedGraphic: 'Clock', selectedLayerLive: true }), { event: 'pause' });
  await settle();
  // The first goal and the other graphic's press are out; the rest of Score's wait, in order.
  assert.deepEqual(r.sends.map((s) => s.batches[0][0].msg.event), ['goal', 'pause']);
  tree.Score.home = '3';
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  await settle();
  assert.equal(r.sends.length, 3);
  assert.equal(r.sends[2].batches[0][0].msg.event, 'goal');
  r.sends[2].answer.resolve({ ...noneLeft });
  await second;
  await settle();
  assert.deepEqual(r.log.filter(([k]) => k === 'press'), [['press', 'match.home+1'], ['press', 'match.home+1']]);
  assert.equal(r.sends[3].batches[0][0].msg.event, 'reveal');
  r.sends[3].answer.resolve({ ...noneLeft });
  r.sends[1].answer.resolve({ ...noneLeft });
  await third;
  await other;
});

test('a bound event refused while the tree is unread sends nothing at all', async () => {
  const r = rig({ bound: { Score: { home: 'match.home' } } });
  r.page.boundReady = () => false;
  await r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), goal);
  assert.equal(r.sends.length, 0);
});

// ── Snap (§4.2 row 10) ────────────────────────────────────────────────────────────────────────

test('Snap waits for the save, then sends the snap and the ON-AIR values in one batch, snap first', async () => {
  const airCue = graphicCue('a1', 'Quiz', { q: 'stored' });
  const r = rig({ flushHeld: true });
  const view = sel({ selectedGraphic: 'Quiz', selectedLayerLive: true, airCue });
  const snapping = r.verbs.snap(view, { reveal: 'shown' });
  await settle();
  assert.equal(r.sends.length, 0);
  r.draft.a1 = { q: 'typed' };
  r.flushes[0].resolve();
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches), [
    [
      { graphic: 'Quiz', msg: { t: 'snap', snap: { reveal: 'shown' } } },
      { graphic: 'Quiz', msg: { t: 'update', data: { q: 'typed' } } },
    ],
  ]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await snapping;
  // A null group resets every group; with no cue on air the update carries nothing.
  const reset = r.verbs.snap(sel({ selectedGraphic: 'Quiz', selectedLayerLive: true }), null);
  await settle();
  r.flushes[1].resolve();
  await settle();
  assert.deepEqual(sentAs(r.sends[1].batches[0]), [
    { graphic: 'Quiz', msg: { t: 'snap', snap: null } },
    { graphic: 'Quiz', msg: { t: 'update', data: {} } },
  ]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await reset;
  await r.verbs.snap(sel({ selectedGraphic: 'Quiz', selectedLayerLive: false }), null);
  assert.equal(r.sends.length, 2);
});

test('no live press sends from a layer airing a cue with typed data, a pinned block\'s included, and each says why (E1.1, L1)', async () => {
  const typed = { v: 1, kind: 'values', standard: OGRAF_STANDARD.commit, schema: 'x', values: { score: 3 } };
  const cue = graphicCue('t1', 'Score', { score: '3' }, { typed });
  const r = rig({ liveCue: { Score: 't1' } });
  // The selection a pinned block presses with: the cue live on its graphic's layer.
  const pinned = liveSelection('Score', [cue], { Score: 't1' });
  assert.equal(pinned.airCue, cue);
  await r.verbs.event(pinned, { event: 'goal', adjust: { score: 1 }, payload: ['score'] });
  await r.verbs.bump(pinned, 'score', 1);
  await r.verbs.snap(pinned, { reveal: 'shown' });
  await settle();
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.notes, Array(3).fill('T1: Live controls do not reach typed data yet.'));
  // A layer still airing typed data after its cue's switch went off presses nothing either (E1.2a).
  const off = graphicCue('t1', 'Score', { score: '3' });
  const airing = rig({ liveCue: { Score: 't1' }, typedAiring: ['Score'] });
  const stillTyped = liveSelection('Score', [off], { Score: 't1' });
  await airing.verbs.event(stillTyped, { event: 'goal', adjust: { score: 1 }, payload: ['score'] });
  await airing.verbs.bump(stillTyped, 'score', 1);
  await airing.verbs.snap(stillTyped, { reveal: 'shown' });
  await settle();
  assert.equal(airing.sends.length, 0);
  assert.deepEqual(airing.notes, Array(3).fill('T1: Live controls do not reach typed data yet.'));
  // A native cue on the same block presses as before.
  const native = graphicCue('n1', 'Score', { score: '3' });
  const plain = rig({ liveCue: { Score: 'n1' } });
  void plain.verbs.event(liveSelection('Score', [native], { Score: 'n1' }), { event: 'go' });
  await settle();
  assert.equal(plain.sends.length, 1);
});

test('E1.2a: Take and Update of a typed cue send its envelope beside empty native data; refused, nothing goes', async () => {
  const typed = { v: 1, kind: 'values', standard: OGRAF_STANDARD.commit, schema: 'x', values: { score: 3, teams: [{ name: 'H' }] } };
  const cue = graphicCue('t1', 'Score', { score: '3' }, { typed });
  const r = rig({ typedSends: { t1: { status: 'ok', typed } } });
  r.resolved.Score = { score: '9' };
  void r.verbs.take(cue);
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0]).slice(0, 2), [
    { graphic: 'Score', msg: { t: 'update', data: {}, typed } },
    { graphic: 'Score', msg: { t: 'play' } },
  ]);
  // Told to the page before the send, with the id it travels with (#4021: the tab keeps it).
  const oid = r.sends[0].batches[0][0].msg.oid;
  assert.equal(typeof oid, 'string');
  assert.deepEqual(r.left.map(({ items, before }) => [items[0].msg.oid, before]), [[oid, 0]]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  const live = sel({ selectedCue: cue, selectedGraphic: 'Score', selectedLayerLive: true, editingCue: cue, editingIsLive: true });
  void r.verbs.update(live);
  await settle();
  assert.deepEqual(sentAs(r.sends[1].batches[0]), [{ graphic: 'Score', msg: { t: 'update', data: {}, typed } }]);
  // Refused (invalid data, an output that cannot read it): nothing is sent, and the note says why.
  const no = rig({ typedSends: { t1: { status: 'refused', reason: 'score: above the maximum 9.' } } });
  await no.verbs.take(cue);
  void no.verbs.update(live);
  await settle();
  assert.equal(no.sends.length, 0);
  assert.deepEqual(no.notes, ['T1: score: above the maximum 9.', 'T1: score: above the maximum 9.']);
  // A page that sends no typed data refuses a typed cue rather than air its native strings.
  const old = rig();
  await old.verbs.take(cue);
  await settle();
  assert.equal(old.sends.length, 0);
  assert.deepEqual(old.notes, ['T1: Typed data does not go on air from here.']);
  // A native cue is sent exactly as before: no `typed` member.
  const plain = rig({ typedSends: {} });
  void plain.verbs.take(graphicCue('n1', 'Score', { score: '3' }));
  await settle();
  assert.deepEqual(sentAs(plain.sends[0].batches[0])[0], { graphic: 'Score', msg: { t: 'update', data: { score: '3' } } });
});

// ── One sender (§4.1 R4) ─────────────────────────────────────────────────────────────────────

test('every verb reaches the wire only through the one sender, with the page of its press', async () => {
  const r = rig();
  const live = sel({ selectedCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', selectedLayerLive: true, editingCue: graphicCue('c1', 'Strap'), editingIsLive: true });
  void r.verbs.take(graphicCue('c1', 'Strap'));
  void r.verbs.update(live);
  await settle();
  // A press made after a later render reads that render: a press keeps the page it was made with.
  r.state.sender = { ...r.sender, published: 'slug-2' };
  void r.verbs.next(live);
  await settle();
  assert.deepEqual(r.sends.map((s) => s.slug), ['slug-1', 'slug-1', 'slug-2']);
});

test('a press sends with the page of its press, even when a later render changed it during the save wait', async () => {
  const r = rig({ flushHeld: true });
  const live = sel({ editingCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', editingIsLive: true });
  const updating = r.verbs.update(live);
  await settle();
  // The first publish lands while the save is still going.
  r.state.sender = { ...r.sender, published: 'slug-2' };
  r.flushes[0].resolve();
  await settle();
  assert.equal(r.sends[0].slug, 'slug-1');
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
});

test('a press answered, or pressed, after the production closed moves nothing here; only All out still clears what it named (W1)', async () => {
  // An unbound bump answered after the end: the cue is not written.
  const a = rig({ flushHeld: true });
  const bumping = a.verbs.bump(sel({ editingCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', editingIsLive: true }), 'f3', 1);
  await settle();
  a.session.dispose();
  a.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  a.flushes[0].resolve();
  await bumping;
  assert.equal(a.log.filter(([k]) => k === 'writeCue').length, 0);
  // A bound bump pressed after the end: the tree is not written.
  const b = rig({ flushHeld: true, bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
  b.session.dispose();
  await b.verbs.bump(sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true }), 'home', 1);
  assert.equal(b.log.filter(([k]) => k === 'patch').length, 0);
  // An adjust event answered after the end: the moved figure is not written into the cue.
  const c = rig({ flushHeld: true, aired: { Score: { home: '4' } } });
  const pressing = c.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue: graphicCue('a1', 'Score') }), goal);
  await settle();
  c.session.dispose();
  c.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  c.flushes[0].resolve();
  await pressing;
  assert.equal(c.log.filter(([k]) => k === 'writeLive').length, 0);
  // All out pressed before the end still clears what it named, and its answer moves nothing here.
  const d = rig({ liveCue: { Strap: 'c1' } });
  d.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  const outs = [];
  d.page.livePlayoutLayers = [{ cue: serverCue('v1') }];
  d.page.playoutVerb = () => {
    const h = held();
    outs.push(h);
    return h.promise;
  };
  const clearing = d.verbs.allOut();
  d.session.dispose();
  outs[0].resolve(true);
  await settle();
  assert.deepEqual(d.sends.map((x) => x.allOut), [true]);
  // A failed clear after the end does not go on to clear through the Bridge.
  d.sends[0].answer.reject(new Error('down'));
  await clearing;
  assert.ok(!d.notes.some((n) => n.startsWith('bridge:')));
  assert.deepEqual(d.liveCue(), { Strap: 'c1' });
});

test('the gaps the assessment found: what each press keeps, counts and says', async (t) => {
  await t.test('a Take sends with the page of its press, whatever the page becomes after it (W1: no save wait before it)', async () => {
    const r = rig({ flushHeld: true });
    const taking = r.verbs.take(graphicCue('c1', 'Strap'));
    r.state.sender = { ...r.sender, published: 'slug-2' };
    await settle();
    assert.equal(r.sends[0].slug, 'slug-1');
    r.sends[0].answer.resolve({ ...noneLeft });
    await taking;
  });
  await t.test('three bound presses are each sent as +1, all queued before any lands (#2617)', async () => {
    const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
    const landings = [];
    r.page.pressBound = (presses) => {
      r.log.push(['press', presses.map((q) => `${q.path}+${q.by}`).join(',')]);
      const h = held();
      landings.push(h);
      return h.promise;
    };
    const v = sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true });
    const presses = [r.verbs.bump(v, 'home', 1), r.verbs.bump(v, 'home', 1), r.verbs.bump(v, 'home', 1)];
    await settle();
    assert.equal(landings.length, 3);
    assert.deepEqual(r.log.filter(([k]) => k === 'press').map(([, w]) => w), ['match.home+1', 'match.home+1', 'match.home+1']);
    for (const h of landings) h.resolve(true);
    assert.deepEqual(await Promise.all(presses), [{ outcome: 'accepted' }, { outcome: 'accepted' }, { outcome: 'accepted' }]);
  });
  await t.test('a press made while earlier ones are still landing is queued at once', async () => {
    const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
    const landings = [];
    r.page.pressBound = () => {
      const h = held();
      landings.push(h);
      return h.promise;
    };
    const v = sel({ editingCue: graphicCue('s1', 'Score'), selectedGraphic: 'Score', editingIsLive: true });
    const first = r.verbs.bump(v, 'home', 1);
    const second = r.verbs.bump(v, 'home', 1);
    await settle();
    landings[0].resolve(true);
    await first;
    const third = r.verbs.bump(v, 'home', 1);
    await settle();
    // The second has not landed; the third is queued all the same.
    assert.equal(landings.length, 3);
    landings[1].resolve(true);
    landings[2].resolve(true);
    await second;
    await third;
  });
  await t.test('a bound key an event moves is sent as +1, whatever air or the tree shows', async () => {
    const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '7' } }, aired: { Score: { home: '1' } } });
    const pressing = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), goal);
    await settle();
    r.sends[0].answer.resolve({ ...noneLeft });
    await pressing;
    assert.deepEqual(r.log.filter(([k]) => k === 'press'), [['press', 'match.home+1']]);
  });
  await t.test('an event that moves no bound field never waits on the tree being read', async () => {
    const r = rig();
    r.page.boundReady = () => false;
    const pressing = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), reveal);
    await settle();
    assert.equal(r.sends.length, 1);
    r.sends[0].answer.resolve({ ...noneLeft });
    await pressing;
  });
  await t.test('a landed send that leaves a debt keeps the owed mark; No output needs a play', async () => {
    const r = rig();
    r.setOwed(1);
    r.state.sender = { ...r.sender, outputUsable: () => false };
    const a = r.verbs.send([[{ graphic: 'Strap', msg: { t: 'update', data: {} } }]], 'Update');
    r.sends[0].answer.resolve({ ...noneLeft });
    await a;
    assert.deepEqual(r.log.filter(([k]) => k === 'owed'), [['owed', true]]);
    assert.equal(r.log.filter(([k]) => k === 'noOutput').length, 0);
  });
  await t.test('a server Next goes only while the server cue is up', async () => {
    const r = rig();
    await r.verbs.next(sel({ selectedCue: serverCue('v1'), selectedPlayoutLive: false, selectedGraphic: 'Strap', selectedLayerLive: true }));
    assert.deepEqual(r.log, []);
    assert.equal(r.sends.length, 0);
  });
  await t.test('taking a graphic off reads the render the removal was pressed in, not the part', async () => {
    const r = rig({ liveCue: {} });
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
    await r.verbs.takeOff('Strap');
    assert.equal(r.sends.length, 0);
  });
  await t.test('a failed Update or event says which press failed', async () => {
    const r = rig();
    const live = sel({ editingCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', editingIsLive: true, selectedLayerLive: true });
    const u = r.verbs.update(live);
    await settle();
    r.sends[0].answer.reject(new Error('x'));
    await u;
    const e = r.verbs.event(live, { event: 'go' });
    await settle();
    r.sends[1].answer.reject(new Error('y'));
    await e;
    assert.deepEqual(r.notes, ['Update failed: x', 'Event go failed: y']);
  });
  await t.test('an adjust event writes the moved figure into the on-air cue once its send is accepted', async () => {
    const r = rig({ aired: { Score: { home: '4' } } });
    const pressing = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue: graphicCue('a1', 'Score') }), goal);
    await settle();
    assert.equal(r.log.find(([k]) => k === 'writeLive'), undefined);
    r.sends[0].answer.resolve({ ...noneLeft });
    await pressing;
    assert.deepEqual(r.log.find(([k]) => k === 'writeLive'), ['writeLive', 'a1', '{"home":"5"}']);
  });
});

// ── Live candidates (E7.1, docs/work-specs/playout-election-package/spec.md) ───────────────────

const candidate = (values, revision = 4) => ({ status: 'ok', selection: { v: 1, recipe: 'r1', key: ['D1', 7] }, entity: '["D1",7]', revision, values });

test('a Take of a live candidate airs its resolved values over the cue and the tree, and captures it at the press', async () => {
  const r = rig({ selections: { a: candidate({ f0: 'Aino Aalto', f1: '1200' }) } });
  r.resolved.Strap = { f1: 'bound', f2: 'tree' };
  const taking = r.verbs.take(graphicCue('a', 'Strap', { f0: 'prepared', f1: 'prepared', f3: 'own' }));
  await settle();
  assert.deepEqual(r.log.find(([k]) => k === 'aired'), ['aired', 'Strap', 'a', 'ok'], 'captured before the answer');
  assert.deepEqual(r.sends[0].batches[0][0].msg.data, { f0: 'Aino Aalto', f1: '1200', f2: 'tree', f3: 'own' });
  assert.equal(r.log.some(([k]) => k === 'landed'), false, 'pending until the answer');
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  assert.equal(r.log.some(([k]) => k === 'unaired'), false);
  const marked = r.log.findIndex(([k]) => k === 'landed');
  assert.ok(marked > 0, 'landed once answered');
  assert.equal(r.liveCue().Strap, 'a', 'the marker moved by then');
});

test('a cue whose connected field would air the graphic\'s sample is not taken, and an Update leaves that field as air has it (#4119)', async () => {
  const unread = { a: { reason: 'Not ready: “Headline” has nothing from headlines.csv yet.', fields: ['f0'] } };
  const r = rig({ unread });
  await r.verbs.take(graphicCue('a', 'Strap', { f0: 'Sample headline', f1: 'typed' }));
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.notes, ['A: Not ready: “Headline” has nothing from headlines.csv yet.']);

  const u = rig({ unread, liveCue: { Strap: 'a' } });
  const cue = graphicCue('a', 'Strap', { f0: 'Sample headline', f1: 'typed' });
  void u.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true }));
  await settle();
  assert.deepEqual(u.sends[0].batches.flat().find((i) => i.msg.t === 'update').msg.data, { f1: 'typed' });
});

test('a Take of a candidate that is not ready sends nothing and says why; a failed send gives the capture back', async () => {
  const r = rig({ selections: { b: { status: 'refused', reason: 'Not ready: revision 4 has no district "D2", candidate 7.' } } });
  await r.verbs.take(graphicCue('b', 'Strap', { f0: 'prepared' }));
  assert.equal(r.sends.length, 0);
  assert.equal(r.log.some(([k]) => k === 'aired'), false);
  assert.deepEqual(r.notes, ['B: Not ready: revision 4 has no district "D2", candidate 7.']);

  const f = rig({ selections: { a: candidate({ f0: 'Aino Aalto' }) } });
  const taking = f.verbs.take(graphicCue('a', 'Strap', {}));
  await settle();
  f.sends[0].answer.reject(new Error('boom'));
  await taking;
  assert.deepEqual(f.log.find(([k]) => k === 'unaired'), ['unaired', 'Strap', 'a']);
});

test('Update moves an aired cue to its new selection only once the whole replacement resolves', async () => {
  const live = { liveCue: { Strap: 'a' } };
  const r = rig({ ...live, selections: { a: candidate({ f0: 'Bertta Berg' }, 5) } });
  const updating = r.verbs.update(sel({ editingCue: graphicCue('a', 'Strap', { f0: 'prepared' }), selectedGraphic: 'Strap', editingIsLive: true }));
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'update', data: { f0: 'Bertta Berg' } });
  assert.deepEqual(r.log.find(([k]) => k === 'aired'), ['aired', 'Strap', 'a', 'ok']);
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  assert.deepEqual(r.log.find(([k]) => k === 'landed'), ['landed', 'Strap', 'a']);

  const failed = rig({ ...live, selections: { a: candidate({ f0: 'Bertta Berg' }, 5) } });
  const failing = failed.verbs.update(sel({ editingCue: graphicCue('a', 'Strap', {}), selectedGraphic: 'Strap', editingIsLive: true }));
  await settle();
  failed.sends[0].answer.reject(new Error('boom'));
  await failing;
  assert.deepEqual(failed.log.find(([k]) => k === 'unaired'), ['unaired', 'Strap', 'a'], 'a failed Update gives its capture back');
  assert.equal(failed.log.some(([k]) => k === 'landed'), false);

  const refused = rig({ ...live, selections: { a: { status: 'refused', reason: 'Not ready: the collection is not JSON.' } } });
  await refused.verbs.update(sel({ editingCue: graphicCue('a', 'Strap', { f0: 'prepared' }), selectedGraphic: 'Strap', editingIsLive: true }));
  assert.equal(refused.sends.length, 0, 'the aired cue keeps what it airs');
  assert.equal(refused.log.some(([k]) => k === 'aired'), false);
  assert.deepEqual(refused.notes, ['A: Not ready: the collection is not JSON.']);
});

test('a candidate Take or Update a later press overtook (skipped or superseded) gives its capture back; one pressed again after it lands', async () => {
  const live = { liveCue: { Strap: 'a' } };
  for (const [left, lands] of [['skipped', false], ['superseded', false], ['pressedAgain', true]]) {
    const t = rig({ selections: { a: candidate({ f0: 'Aino Aalto' }) } });
    const taking = t.verbs.take(graphicCue('a', 'Strap', {}));
    await settle();
    t.sends[0].answer.resolve({ ...noneLeft, [left]: ['Strap'] });
    await taking;
    assert.equal(t.log.some(([k]) => k === (lands ? 'landed' : 'unaired')), true, `Take, ${left}`);
    assert.equal(t.log.some(([k]) => k === (lands ? 'unaired' : 'landed')), false, `Take, ${left}`);

    const u = rig({ ...live, selections: { a: candidate({ f0: 'Bertta Berg' }, 5) } });
    const updating = u.verbs.update(sel({ editingCue: graphicCue('a', 'Strap', {}), selectedGraphic: 'Strap', editingIsLive: true }));
    await settle();
    u.sends[0].answer.resolve({ ...noneLeft, [left]: ['Strap'] });
    await updating;
    assert.equal(u.log.some(([k]) => k === (lands ? 'landed' : 'unaired')), true, `Update, ${left}`);
    assert.equal(u.log.some(([k]) => k === (lands ? 'unaired' : 'landed')), false, `Update, ${left}`);
  }
});

test('Snap and an event on an aired candidate send what its instance shows, never the prepared text; without an instance they leave those fields alone', async () => {
  const airCue = graphicCue('a', 'Strap', { f0: 'prepared', f1: 'prepared', f2: 'own' });
  const view = sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue });
  const r = rig({ liveCue: { Strap: 'a' }, candidates: { a: ['f0', 'f1'] }, airedCandidates: { 'Strap:a': { f0: 'Aino Aalto', f1: '1200' } } });
  const snapping = r.verbs.snap(view, null);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][1].msg.data, { f0: 'Aino Aalto', f1: '1200', f2: 'own' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await snapping;

  const bare = rig({ liveCue: { Strap: 'a' }, candidates: { a: ['f0', 'f1'] } });
  const again = bare.verbs.snap(view, null);
  await settle();
  assert.deepEqual(bare.sends[0].batches[0][1].msg.data, { f2: 'own' });
  bare.sends[0].answer.resolve({ ...noneLeft });
  await again;
});

test('Snap sends a connected field from the production data, and leaves one with nothing there as air has it (#4119)', async () => {
  const airCue = graphicCue('a', 'Strap', { f0: 'Sample headline', f1: 'Sample name', f2: 'own' });
  const r = rig({ liveCue: { Strap: 'a' }, bound: { Strap: { f0: 'file.s.f0', f1: 'file.s.f1' } }, tree: { Strap: { f0: 'Real headline' } } });
  void r.verbs.snap(sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue }), null);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][1].msg.data, { f0: 'Real headline', f2: 'own' });
});

test('Snap and an event on an ordinary cue leave alone the fields of a candidate whose Take is out on the layer (E7.1)', async () => {
  const airCue = graphicCue('plain', 'Strap', { f0: 'prepared', f1: 'prepared', f2: 'own' });
  const view = sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue });
  const r = rig({ liveCue: { Strap: 'plain' }, airedFields: { Strap: ['f0', 'f1'] } });
  const snapping = r.verbs.snap(view, null);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][1].msg.data, { f2: 'own' }, 'the candidate that may have aired keeps its fields');
  r.sends[0].answer.resolve({ ...noneLeft });
  await snapping;
  const e = rig({ liveCue: { Strap: 'plain' }, airedFields: { Strap: ['f0', 'f1'] } });
  const pressing = e.verbs.event(view, { event: 'flash', payload: ['f0', 'f2'] });
  await settle();
  assert.equal(JSON.stringify(e.sends[0]?.batches ?? []).includes('prepared'), false, 'nor does an event that reads them');
  e.sends[0]?.answer.resolve({ ...noneLeft });
  await pressing;
});

test('± on a live candidate\'s field sends nothing and writes nothing: it comes from its source', async () => {
  const r = rig({ liveCue: { Strap: 'a' }, candidates: { a: ['f1'] } });
  await r.verbs.bump(sel({ editingCue: graphicCue('a', 'Strap', { f1: '5' }), selectedGraphic: 'Strap', editingIsLive: true }), 'f1', 1);
  assert.equal(r.sends.length, 0);
  assert.equal(r.log.some(([k]) => k === 'writeCue'), false);
  assert.deepEqual(r.notes, ['F1 shows a live candidate, so it comes from its source.']);
});

test('± on a field of the candidate the layer airs sends nothing, and a candidate landing while the press waits behind the one before it is asked about again (E7.1)', async () => {
  // Not awaited: a send would wait on its answer, so the test reads what left after a tick.
  const r = rig({ liveCue: { Strap: 'plain' }, airedFields: { Strap: ['f1'] } });
  void r.verbs.bump(sel({ editingCue: graphicCue('plain', 'Strap', { f1: '5' }), selectedGraphic: 'Strap', editingIsLive: true }), 'f1', 1);
  await settle();
  assert.deepEqual([r.sends.length, r.notes], [0, ['F1 shows a live candidate, so it comes from its source.']]);
  // W1 left no save wait before a send; the wait for the press before it on the graphic stays.
  const fields = {};
  const w = rig({ liveCue: { Strap: 'plain' }, airedFields: fields });
  const v = sel({ editingCue: graphicCue('plain', 'Strap', { f1: '5', f2: '1' }), selectedGraphic: 'Strap', editingIsLive: true });
  const before = w.verbs.bump(v, 'f2', 1);
  await settle();
  const bumping = w.verbs.bump(v, 'f1', 1);
  await settle();
  fields.Strap = ['f1'];
  w.sends[0].answer.resolve({ ...noneLeft });
  await before;
  await bumping;
  assert.deepEqual([w.sends.length, w.log.filter(([k]) => k === 'writeCue').length], [1, 1], 'the second sends and writes nothing');
  const eventFields = {};
  const e = rig({ liveCue: { Strap: 'plain' }, airedFields: eventFields });
  const view = sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue: graphicCue('plain', 'Strap', { f1: '5' }) });
  const first = e.verbs.event(view, { event: 'go' });
  await settle();
  const pressing = e.verbs.event(view, { event: 'bump', adjust: { f1: 1 } });
  await settle();
  eventFields.Strap = ['f1'];
  e.sends[0].answer.resolve({ ...noneLeft });
  await first;
  await pressing;
  assert.deepEqual([e.sends.length, e.notes], [1, ['F1 shows a live candidate, so it comes from its source.']], 'nor an event');
});

test('an event that moves a live candidate\'s field sends nothing; one that only reads it goes (E7.1)', async () => {
  const airCue = graphicCue('a', 'Strap', { f1: '1200' });
  const view = sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue });
  const r = rig({ liveCue: { Strap: 'a' }, candidates: { a: ['f1'] }, airedCandidates: { 'Strap:a': { f1: '1200' } } });
  await r.verbs.event(view, { event: 'bump', adjust: { f1: 1 } });
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.notes, ['F1 shows a live candidate, so it comes from its source.']);
  const reading = r.verbs.event(view, { event: 'show', payload: ['f1'] });
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'event', event: 'show', payload: { f1: '1200' } });
  r.sends[0].answer.resolve({ ...noneLeft });
  await reading;
});

test('an event cannot move the aired candidate\'s field even when its cue is gone and a sibling is selected (E7.1)', async () => {
  const r = rig({ liveCue: { Strap: 'gone' }, airedFields: { Strap: ['f1'] } });
  await r.verbs.event(sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue: null }), { event: 'bump', adjust: { f1: 1 } });
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.notes, ['F1 shows a live candidate, so it comes from its source.']);
});

test('a minute press goes without its length where a candidate gives it, the cue on air is unknown or the shared one is empty, and with it otherwise (#5185)', async () => {
  const add = { event: 'addMinute', adjust: { f1: 1 }, countLength: 'f1' };
  // As controlModel.ts `pressSend` says it: a moved figure rides in the payload, and nothing moved sends none.
  const pressSend = (button, bound, valueOf) => {
    const fields = Object.fromEntries(Object.entries(button.adjust ?? {}).filter(([key]) => !bound[key]).map(([key, delta]) => [key, String(Number(valueOf(key) ?? 0) + delta)]));
    return { payload: Object.keys(fields).length > 0 ? fields : undefined, fields, tree: [] };
  };
  const cases = [
    [{ liveCue: { Strap: 'gone' }, airedFields: { Strap: ['f1'] } }, null, undefined],
    [{ liveCue: { Strap: 'gone' } }, null, undefined],
    [{ liveCue: { Strap: 'a' }, bound: { Strap: { f1: 'len' } } }, graphicCue('a', 'Strap'), undefined, []],
    [{ liveCue: { Strap: 'a' }, bound: { Strap: { f1: 'len' } }, tree: { Strap: { f1: '5' } } }, graphicCue('a', 'Strap'), undefined, ['len']],
    [{ liveCue: { Strap: 'gone' }, aired: { Strap: { f1: '5' } } }, null, { f1: '6' }],
    [{ liveCue: { Strap: 'a' }, aired: { Strap: { f1: '5' } } }, graphicCue('a', 'Strap'), { f1: '6' }],
  ];
  for (const [setup, airCue, payload, moved = []] of cases) {
    const r = rig({ ...setup, ioWith: { pressSend } });
    const shared = [];
    r.page.pressBound = async (presses) => {
      shared.push(...presses.map((p) => p.path));
      return true;
    };
    const pressing = r.verbs.event(sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue }), add);
    await settle();
    assert.equal(r.sends.length, 1, JSON.stringify(setup));
    const { event, payload: sent } = r.sends[0].batches.flat().at(-1).msg;
    assert.deepEqual([event, sent], ['addMinute', payload], JSON.stringify(setup));
    r.sends[0].answer.resolve({ ...noneLeft });
    await pressing;
    assert.deepEqual(shared, moved, JSON.stringify(setup));
    assert.deepEqual(r.notes, []);
  }
});

// ── The live marker after presses that overtake and fail (#1696) ───────────────────────────────

/** Take then answer later: the held send, by its press order. */
const pressTake = async (r, id, graphic = 'Strap') => {
  const taking = r.verbs.take(graphicCue(id, graphic));
  await settle();
  const send = r.sends.at(-1);
  return { taking, send, oid: send.batches.flat().find((i) => i.msg.t === 'cue').msg.oid };
};

test('an earlier Take lands, a later one overtakes it and fails: the marker names the earlier cue, in either answer order (#1696)', async () => {
  for (const fast of [true, false]) {
    for (const laterFirst of [false, true]) {
      const r = rig({ fast });
      const a = await pressTake(r, 'c1');
      const b = await pressTake(r, 'c2');
      if (fast) assert.deepEqual(r.liveCue(), { Strap: 'c2' }, 'the fast road moved it at the press');
      const answers = [() => a.send.answer.resolve({ ...noneLeft, pressedAgain: ['Strap'] }), () => b.send.answer.reject(new Error('refused'))];
      for (const answer of laterFirst ? answers.reverse() : answers) {
        answer();
        await settle();
        // Landed first, the earlier Take does not mark under the later press still out.
        if (!laterFirst && fast && answer === answers[0]) assert.deepEqual(r.liveCue(), { Strap: 'c2' });
      }
      await Promise.all([a.taking, b.taking]);
      assert.deepEqual(r.liveCue(), { Strap: 'c1' }, `fast ${fast}, later answered first ${laterFirst}`);
      assert.deepEqual(r.verbs.markersOut(), []);
    }
  }
});

test('a late older answer never marks over a newer landed one, landed or failed (#1696)', async () => {
  for (const older of ['landed', 'failed']) {
    const r = rig({ fast: true });
    const a = await pressTake(r, 'c1');
    const b = await pressTake(r, 'c2');
    b.send.answer.resolve({ ...noneLeft });
    await b.taking;
    assert.deepEqual(r.liveCue(), { Strap: 'c2' });
    if (older === 'landed') a.send.answer.resolve({ ...noneLeft, skipped: ['Strap'] });
    else a.send.answer.reject(new Error('refused'));
    await a.taking;
    assert.deepEqual(r.liveCue(), { Strap: 'c2' }, older);
  }
});

test('a failed Take or Out puts back what was on air before it; another screen\'s marker since stays (#1696)', async () => {
  const r = rig({ fast: true });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const a = await pressTake(r, 'c1');
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  assert.deepEqual(r.verbs.markersOut(), ['Strap']);
  a.send.answer.reject(new Error('refused'));
  await a.taking;
  assert.deepEqual(r.liveCue(), { Strap: 'c0' });
  const out = r.verbs.out(sel({ selectedGraphic: 'Strap', selectedLayerLive: true }));
  assert.deepEqual(r.liveCue(), {});
  r.sends[1].answer.reject(new Error('down'));
  await out;
  assert.deepEqual(r.liveCue(), { Strap: 'c0' });

  // Another screen took x1 while this page's Take was out: its failure leaves x1.
  const b = await pressTake(r, 'c2');
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'x1' } } }));
  b.send.answer.reject(new Error('refused'));
  await b.taking;
  assert.deepEqual(r.liveCue(), { Strap: 'x1' });
  // Another screen takes a cue a press of this page still out also names (Codex review): heard,
  // it stands when this page's presses are refused.
  const q = rig({ fast: true });
  q.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const one = await pressTake(q, 'c1');
  const two = await pressTake(q, 'c2');
  const theirs = [{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: 'theirs' } }];
  for (const item of q.verbs.heard(theirs)) q.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
  assert.deepEqual(q.liveCue(), { Strap: 'c1' });
  one.send.answer.reject(new Error('refused'));
  two.send.answer.reject(new Error('refused'));
  await Promise.all([one.taking, two.taking]);
  assert.deepEqual(q.liveCue(), { Strap: 'c1' });
  // Another screen's x1 heard, then a later press of this page over it; both fail: x1 again.
  const z = rig({ fast: true });
  z.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const first = await pressTake(z, 'c1');
  for (const item of z.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'x1', oid: 'theirs' } }])) z.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
  const second = await pressTake(z, 'c2');
  assert.deepEqual(z.liveCue(), { Strap: 'c2' });
  first.send.answer.reject(new Error('refused'));
  second.send.answer.reject(new Error('refused'));
  await Promise.all([first.taking, second.taking]);
  assert.deepEqual(z.liveCue(), { Strap: 'x1' });

  // A press that got no answer committed after another screen's x1 (an All out is never refused;
  // a Take can be based on a head learned from a refusal): rows come in log order, so its row after
  // x1's is the newer, and marks.
  const noAnswer = () => Object.assign(new Error('the server did not answer'), { unanswered: true });
  const heardRows = (rig_, rows) => {
    for (const item of rig_.verbs.heard(rows, () => false)) rig_.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
  };
  const allOut = rig({ fast: true });
  allOut.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const { clearCueItems } = await import('../src/control/cueItems.ts');
  const clearing = allOut.verbs.send([clearCueItems('Strap')], 'All out', true);
  await settle();
  const outOid = allOut.sends[0].batches.flat().find((i) => i.msg.t === 'cue').msg.oid;
  allOut.sends[0].answer.reject(noAnswer());
  await clearing;
  heardRows(allOut, [{ graphic: 'Strap', msg: { t: 'cue', cue: 'x1', oid: 'theirs' } }]);
  heardRows(allOut, [{ graphic: 'Strap', msg: { t: 'cue', cue: null, oid: outOid } }]);
  assert.deepEqual(allOut.liveCue(), {}, 'All out committed after x1');
  const based = rig({ fast: true });
  const refused = await pressTake(based, 'c1');
  refused.send.answer.reject(Object.assign(new Error('stale'), { stale: true }));
  await refused.taking;
  const lost = await pressTake(based, 'c2');
  lost.send.answer.reject(noAnswer());
  await lost.taking;
  heardRows(based, [{ graphic: 'Strap', msg: { t: 'cue', cue: 'x1', oid: 'theirs' } }]);
  heardRows(based, [{ graphic: 'Strap', msg: { t: 'cue', cue: 'c2', oid: lost.oid } }]);
  assert.deepEqual(based.liveCue(), { Strap: 'c2' }, 'a Take based on the learned head');

  // The second arrival of another screen's marker the page already applied moves nothing: this
  // page's refused press still gives back what stood.
  const d = rig({ fast: true });
  d.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const take = await pressTake(d, 'c1');
  const echo = [{ graphic: 'Strap', msg: { t: 'cue', cue: 'c0', oid: 'theirs' } }];
  assert.deepEqual(d.verbs.heard(echo, () => true), echo);
  take.send.answer.reject(new Error('refused'));
  await take.taking;
  assert.deepEqual(d.liveCue(), { Strap: 'c0' });
});

test('a Take that got no answer goes back off the marker, and its row heard later marks it while it is still the newest press (#1696)', async () => {
  const noAnswer = () => Object.assign(new Error('the server did not answer'), { unanswered: true });
  const r = rig({ fast: true });
  const a = await pressTake(r, 'c1');
  a.send.answer.reject(noAnswer());
  await a.taking;
  assert.deepEqual(r.liveCue(), {});
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'cue', cue: 'c1', oid: a.oid } }, { graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: 'other' } }], () => true);
  assert.deepEqual(r.liveCue(), {}, 'only its own row, on its own graphic');
  r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: a.oid } }], () => true);
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });

  // A newer press since: the older row heard late moves nothing.
  const r2 = rig({ fast: true });
  const b = await pressTake(r2, 'c1');
  b.send.answer.reject(noAnswer());
  await b.taking;
  const c = await pressTake(r2, 'c2');
  c.send.answer.resolve({ ...noneLeft });
  await c.taking;
  r2.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: b.oid } }], () => true);
  assert.deepEqual(r2.liveCue(), { Strap: 'c2' });
});

test('a late row of an older press never marks over a newer one that landed; with every newer press failed, it marks (#1696)', async () => {
  const noAnswer = () => Object.assign(new Error('the server did not answer'), { unanswered: true });
  // The first press of each rig below is the Take of c1, so its row carries the first marker's id.
  const row = [{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: 'oid-1' } }];
  // Committed, answer lost; a newer Take lands before its row arrives.
  const r = rig({ fast: true });
  const a = await pressTake(r, 'c1');
  const b = await pressTake(r, 'c2');
  a.send.answer.reject(noAnswer());
  b.send.answer.resolve({ ...noneLeft });
  await Promise.all([a.taking, b.taking]);
  r.verbs.heard(row, () => true);
  assert.deepEqual(r.liveCue(), { Strap: 'c2' });

  // No answer, then a newer Take is refused: the row heard later marks the older cue.
  for (const order of ['answered first', 'pressed while out']) {
    const q = rig({ fast: true });
    const one = await pressTake(q, 'c1');
    if (order === 'answered first') one.send.answer.reject(noAnswer());
    const two = await pressTake(q, 'c2');
    if (order !== 'answered first') one.send.answer.reject(noAnswer());
    two.send.answer.reject(new Error('refused'));
    await Promise.all([one.taking, two.taking]);
    assert.deepEqual(q.liveCue(), {}, order);
    q.verbs.heard(row, () => true);
    assert.deepEqual(q.liveCue(), { Strap: 'c1' }, order);
  }

  // Heard while a newer Take is out: that Take's answer decides, and its failure leaves this one.
  const t = rig({ fast: true });
  const older = await pressTake(t, 'c1');
  older.send.answer.reject(noAnswer());
  await older.taking;
  const newer = await pressTake(t, 'c2');
  t.verbs.heard(row, () => true);
  assert.deepEqual(t.liveCue(), { Strap: 'c2' }, 'not under the newer press still out');
  newer.send.answer.reject(new Error('refused'));
  await newer.taking;
  assert.deepEqual(t.liveCue(), { Strap: 'c1' });
});

test('a Take with no answer whose row is heard later: its live candidate is followed again, unless a later press stood since (#1714)', async () => {
  // selectionAir.ts imports without extensions, as Vite does.
  await import('./lib/tsResolve.mjs');
  const air = await import('../src/control/selectionAir.ts');
  const { storePart } = await import('../src/control/storePart.ts');
  const noAnswer = () => Object.assign(new Error('the server did not answer'), { unanswered: true });
  const candidate = { status: 'ok', selection: { v: 1, collection: 'cands', key: ['D1', 7] }, scope: 'cands', entity: '["D1",7]', revision: 5, values: { f1: '1200' } };
  const withLayers = (r) => {
    const part = storePart({});
    const io = { part, keep: (a) => part.set(a), now: () => 1000 };
    r.page.selectionAired = (graphic, cueId, take, moves) => air.pressSelection(io, graphic, cueId, take, moves);
    return part;
  };
  const r = rig({ fast: true, selections: { c1: candidate } });
  const part = withLayers(r);
  const a = await pressTake(r, 'c1');
  a.send.answer.reject(noAnswer());
  await a.taking;
  assert.deepEqual(r.liveCue(), {});
  assert.equal(air.airedOf(part.get(), 'Strap').known, false, 'not known whether it airs');
  r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: a.oid } }], () => true);
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  const card = air.airedOf(part.get(), 'Strap');
  assert.deepEqual([card.cueId, card.known, card.held], ['c1', true, undefined], 'following it again');
  assert.deepEqual(air.airedValues(part.get(), 'Strap', 'c1'), { f1: '1200' });

  // A later Take landed before the row arrives: the row takes neither the marker nor the layer back.
  const r2 = rig({ fast: true, selections: { c1: candidate } });
  const part2 = withLayers(r2);
  const b = await pressTake(r2, 'c1');
  b.send.answer.reject(noAnswer());
  await b.taking;
  const c = await pressTake(r2, 'c2');
  c.send.answer.resolve({ ...noneLeft });
  await c.taking;
  const after = part2.get();
  r2.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: b.oid } }], () => true);
  assert.deepEqual(r2.liveCue(), { Strap: 'c2' });
  assert.equal(part2.get(), after);
  assert.equal(air.airedOf(part2.get(), 'Strap'), null, 'c2 has no candidate to follow');
});

test('a send of two batches on one graphic books each: the first lands, the second fails, the marker shows the first (#1696)', async () => {
  const { clearCueItems, takeCueItems } = await import('../src/control/cueItems.ts');
  const r = rig({ fast: true });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const sending = r.verbs.send([clearCueItems('Strap'), takeCueItems({ id: 'c1', graphic: 'Strap', values: {} })], 'Out, then Next');
  await settle();
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  r.sends[0].answer.reject(Object.assign(new Error('refused'), { landed: 1 }));
  await sending;
  assert.deepEqual(r.liveCue(), {});
});

test("this page's own cue markers heard back are the sender's on a graphic it pressed; a marker from an earlier mount of the page is applied (#1696)", async () => {
  const r = rig({ fast: true });
  const a = await pressTake(r, 'c1');
  a.send.answer.resolve({ ...noneLeft });
  await a.taking;
  const rows = [
    { graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: a.oid } },
    { graphic: 'Strap', msg: { t: 'play', oid: a.oid } },
    { graphic: 'Strap', msg: { t: 'cue', cue: 'x1', oid: 'theirs' } },
    { graphic: 'Score', msg: { t: 'cue', cue: 's0', oid: 'earlier' } },
  ];
  assert.deepEqual(r.verbs.heard(rows), rows.slice(1));
  // Reopened: the new sender sent none of them, so the page applies them all.
  assert.deepEqual(rig().verbs.heard(rows), rows);

  // Reopened, a Take of the new sender on the graphic refused, or still out and then refused: the
  // earlier mount's committed Take, heard late, is applied, and stays.
  for (const when of ['after', 'while out']) {
    const n = rig({ fast: true });
    n.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
    const take = await pressTake(n, 'c2');
    const earlier = [{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: 'earlier' } }];
    const hearIt = () => {
      for (const item of n.verbs.heard(earlier)) n.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
    };
    if (when === 'while out') hearIt();
    take.send.answer.reject(new Error('refused'));
    await take.taking;
    if (when === 'after') hearIt();
    assert.deepEqual(n.liveCue(), { Strap: 'c1' }, when);
  }

  // Reopened, the new sender takes the same cue again while the earlier mount's Take of it is still
  // out; the earlier one's row is heard, then the new Take is refused: c1 airs, and stays marked.
  const same = rig({ fast: true });
  same.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c0' } } }));
  const retake = await pressTake(same, 'c1');
  for (const item of same.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1', oid: 'earlier' } }], () => false)) same.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
  retake.send.answer.reject(new Error('refused'));
  await retake.taking;
  assert.deepEqual(same.liveCue(), { Strap: 'c1' }, 'same cue retaken');
});

test('a batch that landed but left a graphic alone, then a later batch failing: that graphic keeps its marker (#1696)', async () => {
  const { clearCueItems } = await import('../src/control/cueItems.ts');
  const r = rig();
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1', Score: 's1' } } }));
  const sending = r.verbs.send([clearCueItems('Strap'), clearCueItems('Score')], 'All out', true);
  await settle();
  // The first batch landed with Strap skipped (a newer press of this page stood there); the second
  // failed.
  r.sends[0].answer.reject(Object.assign(new Error('refused'), { landed: 1, skipped: ['Strap'] }));
  await sending;
  assert.deepEqual(r.liveCue(), { Strap: 'c1', Score: 's1' });
});

test('a send that throws before it goes leaves no marker press out (#1696)', async () => {
  const r = rig();
  r.sender.armSpecFor = () => {
    throw new Error('bad spec');
  };
  await assert.rejects(r.verbs.take(graphicCue('c1', 'Strap')), /bad spec/);
  assert.deepEqual(r.verbs.markersOut(), []);
});

/** A seeded generator (mulberry32), so a failing walk can be replayed by its seed. */
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const MARKER_WALKS = Number(process.env.MARKER_WALKS ?? 2000);

/**
 * One walk: Takes and Outs on two graphics, each committed by a model server (protocol 2: a press
 * older than one it applied is skipped), answered late and out of order, refused, or never answered
 * (committed or not, and then perhaps committed late, its row heard whenever it comes). Whenever no
 * marker press is out on a graphic, the marker names what its output shows, which is the cue of
 * this page's newest press that landed there.
 */
async function markerWalk(seed, steps) {
  const random = rng(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const r = rig({ fast: random() < 0.5 });
  const graphics = ['Strap', 'Score'];
  const applied = {};
  const output = {};
  const presses = [];
  const trace = [];
  /** Per graphic, another screen's newest Take: the cue, and how many presses of this page came before it. */
  const foreign = {};
  let foreignRows = 0;
  const check = (when) => {
    for (const g of graphics) {
      const open = presses.some((p) => p.graphic === g && !p.answered);
      assert.equal(r.verbs.markersOut().includes(g), open, `seed ${seed} ${when}: markersOut ${g}\n${trace.join('\n')}`);
      // Out, or landed with its answer lost and its row not heard yet: nothing here can know.
      if (open || presses.some((p) => p.graphic === g && p.lost && p.reached && !p.heard)) continue;
      const landed = presses.filter((p) => p.graphic === g && p.reached).at(-1);
      const theirs = foreign[g] && (!landed || landed.n <= foreign[g].after) ? foreign[g] : null;
      assert.equal(theirs ? theirs.cue : landed ? landed.cue : null, output[g] ?? null, `seed ${seed}: the model`);
      assert.equal(r.liveCue()[g] ?? null, output[g] ?? null, `seed ${seed} ${when}: marker on ${g}\n${trace.join('\n')}`);
    }
  };
  // The page applies what the sender hands back, as `claimAndApply` would a row never claimed (a
  // slow-road press of this page is claimed only by its row).
  // Rows arrive in commit order (the durable road): hearing one hears every earlier one first.
  const hear = (p) => {
    for (const q of presses.filter((o) => o !== p && o.graphic === p.graphic && o.reached && !o.heard && o.order < p.order).sort((a, b) => a.order - b.order)) {
      q.heard = true;
      hearOne(q);
    }
    hearOne(p);
  };
  const hearOne = (p) => {
    const rest = r.verbs.heard([{ graphic: p.graphic, msg: { t: 'cue', cue: p.cue, oid: `oid-${p.n}` } }], () => false);
    for (const item of rest) r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
  };
  let commits = 0;
  const commit = (p) => {
    p.committed = true;
    p.order = commits += 1;
    p.reached = p.n > (applied[p.graphic] ?? 0);
    if (p.reached) {
      applied[p.graphic] = p.n;
      output[p.graphic] = p.cue;
    }
  };
  for (let step = 0; step < steps; step++) {
    const open = presses.filter((p) => !p.answered);
    const uncommitted = open.filter((p) => !p.committed);
    // A row still to come: of a press whose answer was lost, or of any press that landed.
    const late = presses.filter((p) => !p.heard && (p.lost || p.reached));
    // Another screen's Take, on a graphic where no press of this page has committed with its answer
    // still to come. The orders this leaves out are scripts/marker-sender.test.mjs's log walk (#4565).
    const calm = graphics.filter((g) => !presses.some((p) => p.graphic === g && p.committed && p.reached && !p.answered));
    const kinds = ['press', 'press', ...(uncommitted.length ? ['commit', 'commit', 'refuse'] : []), ...(open.length ? ['lose'] : []), ...(open.some((p) => p.committed) ? ['answer', 'answer'] : []), ...(late.length ? ['late', 'late'] : []), ...(calm.length ? ['foreign'] : [])];
    const kind = pick(kinds);
    let acted;
    if (kind === 'press') {
      const graphic = pick(graphics);
      const cue = random() < 0.25 ? null : pick(['c1', 'c2', 'c3']);
      const done = cue ? r.verbs.take(graphicCue(cue, graphic)) : r.verbs.out(sel({ selectedGraphic: graphic, selectedLayerLive: true }));
      await settle();
      presses.push((acted = { n: presses.length + 1, graphic, cue, send: r.sends[presses.length], done }));
    } else if (kind === 'commit') {
      commit((acted = pick(uncommitted)));
    } else if (kind === 'answer') {
      const p = (acted = pick(open.filter((q) => q.committed)));
      p.answered = true;
      p.send.answer.resolve({ ...noneLeft, skipped: p.reached ? [] : [p.graphic] });
    } else if (kind === 'refuse') {
      const p = (acted = pick(uncommitted));
      p.answered = true;
      p.send.answer.reject(new Error('refused'));
    } else if (kind === 'lose') {
      // Committed or not, its answer is lost. Its row already heard, the send that gave up landed
      // (hostedControl.ts `heard`); otherwise its row, if any, comes later.
      const p = (acted = pick(open));
      p.answered = true;
      if (p.heard) p.send.answer.resolve({ ...noneLeft, skipped: p.reached ? [] : [p.graphic] });
      else {
        p.lost = true;
        p.send.answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true, items: [{ graphic: p.graphic, msg: { t: 'cue', cue: p.cue, oid: `oid-${p.n}` } }] }));
      }
    } else if (kind === 'foreign') {
      // It applies at once: every press of this page before it on that graphic is then older than
      // the head (refused stale, or skipped), and its row is heard.
      const g = pick(calm);
      // The log is in commit order: rows of this page's presses there that committed come first.
      for (const p of presses.filter((q) => q.graphic === g && q.reached && !q.heard).sort((a, b) => a.order - b.order)) {
        p.heard = true;
        hearOne(p);
      }
      const cue = pick(['x1', 'x2', null]);
      applied[g] = presses.length;
      output[g] = cue;
      foreign[g] = { cue, after: presses.length };
      acted = { n: `x${(foreignRows += 1)}`, graphic: g, cue };
      const rest = r.verbs.heard([{ graphic: g, msg: { t: 'cue', cue, oid: `theirs-${foreignRows}` } }], () => false);
      for (const item of rest) r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
    } else {
      const p = (acted = pick(late));
      p.heard = true;
      if (!p.committed) commit(p);
      if (p.reached) hear(p);
    }
    trace.push(`${kind} ${JSON.stringify([acted.n, acted.graphic, acted.cue, !!acted.reached])} marker ${JSON.stringify(r.liveCue())}`);
    await settle();
    await settle();
    check(`step ${step} ${kind}`);
  }
  // Every press answered, in a random order: the marker names what airs.
  for (const p of presses.filter((q) => !q.answered).sort(() => random() - 0.5)) {
    p.answered = true;
    if (random() < 0.5 || p.committed) {
      if (!p.committed) commit(p);
      p.send.answer.resolve({ ...noneLeft, skipped: p.reached ? [] : [p.graphic] });
    } else p.send.answer.reject(new Error('refused'));
    await settle();
  }
  await Promise.all(presses.map((p) => p.done));
  // Every row still to come arrives, in a random order.
  for (const p of presses.filter((q) => q.reached && !q.heard).sort((a, b) => a.order - b.order)) {
    p.heard = true;
    hear(p);
  }
  check('at the end');
}

test(`${MARKER_WALKS} seeded walks of presses and answers on two graphics: the marker names this page's newest landed press (#1696)`, async () => {
  for (let seed = 1; seed <= MARKER_WALKS; seed++) await markerWalk(seed, 30);
});

/**
 * The same against sends of one or two batches, each carrying one or two graphics of three (an Out
 * of several graphics, All out's waves, a timed cue's Out and Next): each batch commits on its own,
 * the send is refused or loses its answer at the batch it reached, and the batches after it never
 * go (hostedControl.ts `sendControlVerbs`). Rows come after the answers, in the order they
 * committed on their graphic, as the numbered log is heard.
 */
async function batchWalk(seed, steps) {
  const { clearCueItems, takeCueItems } = await import('../src/control/cueItems.ts');
  const random = rng(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const r = rig({ fast: random() < 0.5 });
  const graphics = ['Strap', 'Score', 'Clock'];
  const applied = {};
  const output = {};
  const sends = [];
  const recs = [];
  const trace = [];
  let commits = 0;
  const commit = (rec) => {
    rec.committed = true;
    rec.order = commits += 1;
    rec.reached = rec.n > (applied[rec.graphic] ?? 0);
    if (rec.reached) {
      applied[rec.graphic] = rec.n;
      output[rec.graphic] = rec.cue;
    }
  };
  /** The rows before this one on its graphic that have not been heard. */
  const earlier = (rec) => recs.filter((o) => o !== rec && o.graphic === rec.graphic && o.reached && !o.heard && (!rec.committed || o.order < rec.order)).sort((a, b) => a.order - b.order);
  const hear = (rec) => {
    for (const o of earlier(rec)) hearOne(o);
    hearOne(rec);
  };
  const hearOne = (rec) => {
    rec.heard = true;
    const rest = r.verbs.heard([{ graphic: rec.graphic, msg: { t: 'cue', cue: rec.cue, oid: `oid-${rec.n}` } }], () => false);
    for (const item of rest) r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, item.graphic, item.msg.cue) } }));
  };
  const check = (when) => {
    for (const g of graphics) {
      const out = sends.some((s) => !s.answered && s.recs.some((rec) => rec.graphic === g));
      assert.equal(r.verbs.markersOut().includes(g), out, `seed ${seed} ${when}: markersOut ${g}\n${trace.join('\n')}`);
      if (out || recs.some((rec) => rec.graphic === g && rec.lost && rec.reached && !rec.heard)) continue;
      assert.equal(r.liveCue()[g] ?? null, output[g] ?? null, `seed ${seed} ${when}: marker on ${g}\n${trace.join('\n')}`);
    }
  };
  /** The graphics the batches before `k` left alone: the server skipped them under a newer press. */
  const before = (s, k) => s.recs.filter((rec) => rec.batch < k && !rec.reached).map((rec) => rec.graphic);
  /** Answer a send: `fate` landed (every batch committed), refused or lost at the batch it reached. */
  const answer = (s, fate) => {
    s.answered = true;
    const k = s.done;
    if (fate === 'landed') {
      const skipped = s.recs.filter((rec) => !rec.reached).map((rec) => rec.graphic);
      s.answer.resolve({ ...noneLeft, skipped });
    } else if (fate === 'refused') s.answer.reject(Object.assign(new Error('refused'), { landed: k, skipped: before(s, k) }));
    else {
      const lost = s.recs.filter((rec) => rec.batch === k);
      for (const rec of lost) rec.lost = true;
      if (random() < 0.5) lost.forEach(commit);
      s.answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true, landed: k, skipped: before(s, k), items: lost.map((rec) => ({ graphic: rec.graphic, msg: { t: 'cue', cue: rec.cue, oid: `oid-${rec.n}` } })) }));
    }
  };
  for (let step = 0; step < steps; step++) {
    const open = sends.filter((s) => !s.answered);
    const committing = open.filter((s) => s.done < s.batches);
    const rows = recs.filter((rec) => !rec.heard && rec.send.answered && (rec.lost || rec.reached) && earlier(rec).every((o) => o.send.answered));
    const kinds = ['press', 'press', ...(committing.length ? ['commit', 'commit'] : []), ...(open.some((s) => s.done === s.batches) ? ['answer', 'answer'] : []), ...(committing.length ? ['refuse', 'lose'] : []), ...(rows.length ? ['row', 'row'] : [])];
    const kind = pick(kinds);
    if (kind === 'press') {
      const free = [...graphics].sort(() => random() - 0.5);
      const shape = pick([[1], [2], [1, 1], [1, 2], [2, 1]]);
      const batches = shape.map((size) => free.splice(0, size).map((graphic) => ({ graphic, cue: random() < 0.3 ? null : pick(['c1', 'c2', 'c3']) })));
      const s = { batches: batches.length, done: 0, recs: [] };
      for (const [batch, list] of batches.entries()) for (const { graphic, cue } of list) s.recs.push({ n: recs.length + s.recs.length + 1, graphic, cue, batch, send: s });
      recs.push(...s.recs);
      s.sending = r.verbs.send(batches.map((list) => list.flatMap(({ graphic, cue }) => (cue ? takeCueItems({ id: cue, graphic, values: {} }) : clearCueItems(graphic)))), 'Walk');
      await settle();
      s.answer = r.sends.at(-1).answer;
      sends.push(s);
      trace.push(`press ${JSON.stringify(batches)}`);
    } else if (kind === 'commit') {
      const s = pick(committing);
      s.recs.filter((rec) => rec.batch === s.done).forEach(commit);
      s.done += 1;
      trace.push(`commit batch ${s.done - 1} of send ${sends.indexOf(s)}`);
    } else if (kind === 'answer') {
      const s = pick(open.filter((one) => one.done === one.batches));
      answer(s, 'landed');
      trace.push(`answer send ${sends.indexOf(s)}`);
    } else if (kind === 'refuse' || kind === 'lose') {
      const s = pick(committing);
      answer(s, kind === 'refuse' ? 'refused' : 'lost');
      trace.push(`${kind} send ${sends.indexOf(s)} at batch ${s.done}`);
    } else {
      const rec = pick(rows);
      if (!rec.committed) commit(rec);
      if (rec.reached) hear(rec);
      else rec.heard = true;
      trace.push(`row ${rec.n} ${rec.graphic} ${rec.cue} reached ${!!rec.reached}`);
    }
    trace.push(`  marker ${JSON.stringify(r.liveCue())} output ${JSON.stringify(output)}`);
    await settle();
    await settle();
    check(`step ${step} ${kind}`);
  }
  for (const s of sends.filter((one) => !one.answered)) {
    if (random() < 0.5) {
      while (s.done < s.batches) s.recs.filter((rec) => rec.batch === s.done++).forEach(commit);
      answer(s, 'landed');
    } else answer(s, 'refused');
    await settle();
  }
  await Promise.all(sends.map((s) => s.sending));
  for (const rec of recs.filter((one) => one.reached)) if (!rec.heard) hear(rec);
  check('at the end');
}

test(`${MARKER_WALKS} seeded walks of sends of several batches and graphics: the marker names this page's newest landed press on each (#1696)`, async () => {
  for (let seed = 1; seed <= MARKER_WALKS; seed++) await batchWalk(seed, 30);
});

// ── Pinned live controls: what a live press does (docs/work-specs/pinned-live-controls/spec.md
// "What a press does", F1 and F2; AC-2). A pinned block hands the verbs a selection built for its
// own graphic (control/liveControls.ts `liveSelection`); these rows hold every wait. ─────────────

const { liveSelection } = await import('../src/control/liveControls.ts');

test('a press on a pinned graphic acts on that graphic\'s on-air cue, never on the selected one (AC-2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7', name: 'Alex' });
  const quiz = graphicCue('q1', 'Strap', { f3: '2' });
  const r = rig({ seed: false, liveCue: { Score: 'b1', Strap: 'q1' }, aired: { Score: { home: '7' }, Strap: { f3: '2' } } });
  const pinned = liveSelection('Score', [quiz, banner], r.liveCue());
  const bumping = r.verbs.bump(pinned, 'home', 1);
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches), [[{ graphic: 'Score', msg: { t: 'update', data: { home: '8' } } }]]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await bumping;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue'), [['writeCue', 'b1', '{"home":"8"}']]);
  const firing = r.verbs.event(pinned, { event: 'show', payload: ['name'] });
  await settle();
  assert.deepEqual(sentAs(r.sends[1].batches), [[{ graphic: 'Score', msg: { t: 'event', event: 'show', payload: { name: 'Alex' } } }]]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await firing;
});

test('a pinned graphic that is off air sends nothing, whatever is pressed', async () => {
  const r = rig({ seed: false });
  const off = liveSelection('Score', [graphicCue('b1', 'Score')], r.liveCue());
  assert.equal(off.selectedLayerLive, false);
  await r.verbs.bump(off, 'home', 1);
  await r.verbs.event(off, goal);
  await r.verbs.snap(off, null);
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.log, []);
});

test('a Take of another cue of the graphic while a press waits refuses it, which sends and writes nothing (F1): a snap waits on its save, a bump or an event on the press before it (W1)', async () => {
  for (const press of ['bump', 'event', 'snap']) {
    const banner = graphicCue('b1', 'Score', { home: '7' });
    const r = rig({ seed: false, flushHeld: true, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
    const view = liveSelection('Score', [banner], r.liveCue());
    // A bump or an event waits for no save (W1): it waits behind an earlier press on the graphic.
    const earlier = press === 'snap' ? null : r.verbs.event(view, { event: 'go' });
    if (earlier) await settle();
    const sentBefore = r.sends.length;
    const pressing = press === 'bump' ? r.verbs.bump(view, 'home', 1) : press === 'event' ? r.verbs.event(view, goal) : r.verbs.snap(view, null);
    await settle();
    // Another cue of the banner is taken while the press waits.
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Score: 'b2' } } }));
    if (earlier) {
      r.sends[0].answer.resolve({ ...noneLeft });
      await settle();
      for (const f of r.flushes) f.resolve();
      await earlier;
    } else r.flushes[0].resolve();
    await pressing;
    assert.equal(r.sends.length, sentBefore, press);
    // The earlier event moves no shared value: its empty tree write is not this press's.
    assert.deepEqual(r.log.filter(([k, v]) => k === 'writeCue' || k === 'writeLive' || (k === 'patch' && v !== '')), [], press);
    assert.deepEqual(r.notes, ['Nothing sent: the cue on Score changed.'], press);
  }
});

test('a press refuses a cue this page\'s own Take is still taking off the layer (F1)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const taking = r.verbs.take(graphicCue('b2', 'Score', { home: '0' }));
  await settle();
  // The Take of b2 is out, unanswered; the marker still names b1.
  assert.equal(r.liveCue().Score, 'b1');
  await r.verbs.bump(view, 'home', 1);
  assert.equal(r.sends.length, 1);
  assert.deepEqual(r.notes, ['Nothing sent: the cue on Score changed.']);
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
});

test('a press drawn for a cue the layer no longer holds is refused at the press (F1)', async () => {
  const r = rig({ seed: false, liveCue: { Score: 'b2' } });
  const stale = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue: graphicCue('b1', 'Score'), editingCue: graphicCue('b1', 'Score'), editingIsLive: true });
  await r.verbs.event(stale, goal);
  await r.verbs.bump(stale, 'home', 1);
  assert.equal(r.sends.length, 0);
  assert.equal(r.notes.length, 2);
});

test('two +1 presses inside one held round trip write 8 then 9, never 8 twice (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view, 'home', 1);
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.equal(r.sends.length, 1);
  assert.deepEqual(r.sends[0].batches[0][0].msg.data, { home: '8' });
  // Air's record moves as the page's own monitor applied the first (published: `applyHere`).
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Score: { home: '8' } } } }));
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue').map((w) => w[2]), ['{"home":"8"}', '{"home":"9"}']);
});

test('a press released by the fallback while the one before is still out counts from the figure this page sent (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  void r.verbs.bump(view, 'home', 1);
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  // The first never answers and air's record never moved; the queue's fallback lets the second go.
  r.timers[0]();
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
  // An adjust event counts from the same sent figure.
  const r2 = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const v2 = liveSelection('Score', [banner], r2.liveCue());
  void r2.verbs.event(v2, goal);
  const goal2 = r2.verbs.event(v2, goal);
  await settle();
  r2.timers[0]();
  await settle();
  assert.equal(r2.sends.length, 2);
  r2.sends[1].answer.resolve({ ...noneLeft });
  await goal2;
  assert.deepEqual(r2.log.filter(([k]) => k === 'writeLive'), [['writeLive', 'b1', '{"home":"9"}']]);
});

test('a refused or failed send writes nothing into the cue and says why (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const failing = r.verbs.bump(view, 'home', 1);
  await settle();
  r.sends[0].answer.reject(new Error('down'));
  await failing;
  const goalFailing = r.verbs.event(view, goal);
  await settle();
  r.sends[1].answer.reject(Object.assign(new Error('refused'), { stale: true }));
  await goalFailing;
  // Skipped by the server: not on the output, so not written either.
  const skipped = r.verbs.bump(view, 'home', 1);
  await settle();
  r.sends[2].answer.resolve({ ...noneLeft, skipped: ['Score'] });
  await skipped;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue' || k === 'writeLive' || k === 'patch'), []);
  assert.equal(r.notes.length, 2);
  // After the failures, the next press counts from air again, not from the figure that failed.
  const again = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[3].batches[0][0].msg.data, { home: '8' });
  r.sends[3].answer.resolve({ ...noneLeft });
  await again;
});

test('a correction typed into the on-air cue but not yet aired is never the next bump\'s base (AC-2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  // Typed (and saved) in PREP, not yet Updated: the cue says 20, air still shows 7.
  r.draft.b1 = { home: '20' };
  const view = liveSelection('Score', [{ ...banner, values: { home: '20' } }], r.liveCue());
  const bumping = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg.data, { home: '8' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await bumping;
});

test('a press after one that landed on the slow road counts from that figure until air\'s record moves (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view, 'home', 1);
  await settle();
  // Landed, but its row is not back: air's record still says 7.
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
  // Another screen moved it to 15 since: air's record is the base again.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Score: { home: '15' } } } }));
  const third = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '16' });
  r.sends[2].answer.resolve({ ...noneLeft });
  await third;
});

test('a landed figure is not the base on the next cue, nor after air\'s record moved back to it (F2)', async () => {
  const a = graphicCue('a1', 'Score', { home: '0' });
  const b = graphicCue('b1', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 'a1' }, aired: { Score: { home: '0' } } });
  const one = r.verbs.bump(liveSelection('Score', [a, b], r.liveCue()), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await one;
  // Cue B is taken with home 0: a new cue and a new record of what air was sent.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Score: 'b1' }, aired: { Score: { home: '0' } } } }));
  const two = r.verbs.bump(liveSelection('Score', [a, b], r.liveCue()), 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '1' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await two;
  // On B, this page's Update puts the figure back to what the cue holds: air's record is the base.
  const updating = r.verbs.update(liveSelection('Score', [a, b], r.liveCue()));
  await settle();
  assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '0' });
  r.sends[2].answer.resolve({ ...noneLeft });
  await updating;
  const three = r.verbs.bump(liveSelection('Score', [a, b], r.liveCue()), 'home', 1);
  await settle();
  assert.deepEqual(r.sends[3].batches[0][0].msg.data, { home: '1' });
  r.sends[3].answer.resolve({ ...noneLeft });
  await three;
});

test('a landed figure survives an update of another field arriving before its row (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7', name: 'Alex' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7', name: 'Alex' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view, 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  // Another page's name-only update arrives; the +1's own row has not.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Score: { home: '7', name: 'K.' } } } }));
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
});

test('an unrelated write to air\'s record during a slow send does not lose the figure that landed (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7', name: 'Alex' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7', name: 'Alex' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view, 'home', 1);
  await settle();
  // Another page's name Update lands while the +1 is out; its own row is not back.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Score: { home: '7', name: 'K.' } } } }));
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
});

test('a correction heard while a +1 is out stands over it: the next press counts from the correction (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view, 'home', 1);
  await settle();
  // Another screen corrects the score to 0 while the +1 is out.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Score: { home: '0' } } } }));
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  const second = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '1' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
});

test('a landed figure stays the base when the send that would replace it fails (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view, 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  const failing = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  r.sends[1].answer.reject(new Error('down'));
  await failing;
  const third = r.verbs.bump(view, 'home', 1);
  await settle();
  assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '9' });
  r.sends[2].answer.resolve({ ...noneLeft });
  await third;
});

/** An Update waits four seconds for a live press still out (#5362); this ends that wait, so the Update overtakes it. */
const unheldUpdate = async (r) => {
  await settle();
  const [, ms] = r.log.filter(([k]) => k === 'timer').at(-1);
  assert.equal(ms, 4000);
  r.timers.at(-1)();
};

test('a failed older send gives back no landed figure a newer send replaced (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const first = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await first;
  const failing = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '9' });
  // The cue, staged at 0, is sent again and lands while the +1 is still out.
  const updating = r.verbs.update(view());
  await unheldUpdate(r);
  await settle();
  assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '0' });
  r.sends[2].answer.resolve({ ...noneLeft });
  await updating;
  r.sends[1].answer.reject(new Error('down'));
  await failing;
  const third = r.verbs.bump(view(), 'home', 1);
  await settle();
  // The Update's 0 landed after the 8: the +1 counts from 0, never from the 8 the failure parked.
  assert.deepEqual(r.sends[3].batches[0][0].msg.data, { home: '1' });
  r.sends[3].answer.resolve({ ...noneLeft });
  await third;
});

test('a late older answer that landed books nothing over a figure a newer send landed (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const older = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg.data, { home: '8' });
  // The cue, staged at 0, is sent again and lands while the +1 is still out.
  const updating = r.verbs.update(view());
  await unheldUpdate(r);
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '0' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await updating;
  r.sends[0].answer.resolve({ ...noneLeft, pressedAgain: ['Score'] });
  await older;
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '1' });
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
});

test('a late older answer writes nothing into the cue over a figure a newer send landed (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '0' });
  for (const press of ['bump', 'event']) {
    const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
    const view = () => liveSelection('Score', [banner], r.liveCue());
    const older = press === 'bump' ? r.verbs.bump(view(), 'home', 1) : r.verbs.event(view(), goal);
    await settle();
    // The cue, staged at 0, is sent again and lands while the older press is still out.
    const updating = r.verbs.update(view());
    await unheldUpdate(r);
    await settle();
    assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '0' }, press);
    r.sends[1].answer.resolve({ ...noneLeft });
    await updating;
    r.sends[0].answer.resolve({ ...noneLeft, pressedAgain: ['Score'] });
    await older;
    assert.deepEqual(r.log.filter(([k]) => k === 'writeCue' || k === 'writeLive'), [], press);
  }
});

test('an accepted press writes nothing over an edit to its field saved while it was out (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  for (const press of ['bump', 'event']) {
    const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } }, saved: { b1: { home: '7' } } });
    const view = () => liveSelection('Score', [banner], r.liveCue());
    const pressing = press === 'bump' ? r.verbs.bump(view(), 'home', 1) : r.verbs.event(view(), goal);
    await settle();
    // A correction to 20 is typed and its debounce saves it while the press is out.
    r.saved.b1 = { home: '20' };
    r.sends[0].answer.resolve({ ...noneLeft });
    await pressing;
    assert.deepEqual(r.log.filter(([k]) => k === 'writeCue' || k === 'writeLive'), [], press);
  }
  // A second press released before the first one wrote still writes its figure after it.
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } }, saved: { b1: { home: '7' } } });
  r.page.writeCue = (cueId, values) => {
    r.log.push(['writeCue', cueId, JSON.stringify(values)]);
    r.saved[cueId] = { ...r.saved[cueId], ...values };
  };
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const one = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await one;
  const two = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await two;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue'), [['writeCue', 'b1', '{"home":"8"}'], ['writeCue', 'b1', '{"home":"9"}']]);
});

// ── THE SENT-FIGURE BASE ON THE SLOW ROAD (pinned-live-controls "What a press does", repair of
// row 32a). This page's air record moves only when a row is heard back, so a row of an OLDER own
// send can arrive while a newer one is out: it is no newer command, and the newer send's figure is
// still the next press's base once it lands. A Take or an Update still out is a sent figure too. ──

const { airedAfter } = await import('../src/control/outputRecovery.ts');
/** Rows heard back, taken as the page takes them (ProductionPage `hearCommand`): the sender sees
 *  them first, then air's record and the marker move for what it leaves to the page. */
function hearRows(r, items) {
  const rest = r.verbs.heard(items, () => false);
  r.session.apply((parts) => ({
    ...parts,
    air: {
      ...parts.air,
      aired: rest.reduce((aired, item) => airedAfter(aired, item.graphic, item.msg), parts.air.aired),
      liveCue: rest.reduce((map, item) => (item.msg.t === 'cue' ? withLiveCue(map, item.graphic, item.msg.cue ?? null) : map), parts.air.liveCue),
    },
  }));
}
const homeSent = (r, n) => r.sends[n].batches[0].find((item) => item.msg.t === 'update').msg.data.home;

test('three quick +1 presses on the slow road send 8, 9, 10 when the first row is heard while the second is out', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const a = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await a;
  const b = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 1), '9');
  // The first press's row is heard while the second is out: air's record says 8.
  hearRows(r, r.sends[0].batches[0]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await b;
  const c = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 2), '10');
  r.sends[2].answer.resolve({ ...noneLeft });
  await c;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue').map(([, , v]) => v), ['{"home":"8"}', '{"home":"9"}', '{"home":"10"}']);
});

test('the Take of a new round is the base once it lands, though an older +1\'s row is heard while it is out', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [s1, s2], r.liveCue());
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  const taking = r.verbs.take(s2);
  await settle();
  // The +1's row (8) is heard while the Take is out.
  hearRows(r, r.sends[0].batches[0]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await taking;
  assert.equal(r.liveCue().Score, 's2');
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 2), '1');
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue').at(-1), ['writeCue', 's2', '{"home":"1"}']);
});

test('a +1 pressed while a Re-take is out counts from the Re-take\'s figure, not the round before', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [s1, s2], r.liveCue());
  const taking = r.verbs.take(s2);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  // Its row is not heard: air's record still says s1's 7. Re-take s2 goes out.
  const retaking = r.verbs.take(s2);
  await settle();
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  // The press waits behind this page's own Re-take; the fallback lets it go while that is still out.
  assert.equal(r.sends.length, 2);
  r.timers.at(-1)();
  await settle();
  assert.equal(homeSent(r, 2), '1');
  r.sends[1].answer.resolve({ ...noneLeft });
  await retaking;
  r.sends[2].answer.resolve({ ...noneLeft });
  await plus;
  // And the next press counts from that +1.
  const again = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 3), '2');
  r.sends[3].answer.resolve({ ...noneLeft });
  await again;
});

test('a correction from another screen heard while a +1 is out stands over it, though it carries the same figure as an older row', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const a = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await a;
  const b = r.verbs.bump(view(), 'home', 1);
  await settle();
  // Another screen's row puts 8 on air (no id this page sent): a newer command, whatever it says.
  hearRows(r, [{ graphic: 'Score', msg: { t: 'update', data: { home: '8' }, oid: 'other-screen' } }]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await b;
  const c = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 2), '9');
  r.sends[2].answer.resolve({ ...noneLeft });
  await c;
});

const BASE_WALKS = Number(process.env.BASE_WALKS ?? 3000);

/**
 * One walk on the slow road: +1 presses, Takes, Re-takes and Updates of three cues on one graphic,
 * another screen's corrections and Takes, answers landed, failed or refused in press order (one
 * send in flight per graphic; a model server refuses a press made before it heard another screen's
 * command committed ahead of it, as protocol 2 does), and rows heard back one at a time, in the
 * log's order, whenever. Every +1 that
 * goes is checked against the base rule: the newest of air's record and this page's landed or
 * pending sent figures. An own figure still out is the newest; one that landed is, until another
 * screen's command is heard after its press; otherwise air's record.
 */
async function baseWalk(seed, steps) {
  const random = rng(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const cues = ['s1', 's2', 's3'].map((id, i) => graphicCue(id, 'Score', { home: String([7, 0, 3][i]), name: id }));
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7', name: 's1' } } });
  const trace = [];
  /** What the page knows, in the order it learned it: its own sends at their press, and the rows of
   *  other screens when heard. */
  const known = [{ kind: 'initial' }];
  const log = [];
  let heardUpTo = 0;
  let airedHome = '7';
  const open = [];
  const wrong = [];
  const pushed = r.sends.push.bind(r.sends);
  r.sends.push = (send) => {
    const index = r.sends.length;
    const items = send.batches.flat();
    const update = items.find((item) => item.msg.t === 'update');
    const isBump = items.length === 1 && update && Object.keys(update.msg.data).join() === 'home';
    if (isBump) {
      const own = known.filter((e) => e.kind === 'own' && e.state !== 'dropped');
      const pending = own.filter((e) => e.state === 'pending').at(-1);
      const newest = known.filter((e) => e.kind !== 'own' || e.state === 'landed').at(-1);
      const base = newest.kind === 'own' ? (pending && known.indexOf(pending) > known.indexOf(newest) ? pending.home : newest.home) : (pending ? pending.home : airedHome);
      // Recorded, not thrown: the send runs inside the verb, which would read a throw as a failure.
      if (update.msg.data.home !== String(Number(base) + 1)) wrong.push(`seed ${seed}: send ${index} sent ${update.msg.data.home}, counting from ${base}\n${trace.join('\n')}`);
    }
    trace.push(`send ${index}: ${items.map((i) => `${i.msg.t}${i.msg.data ? JSON.stringify(i.msg.data) : i.msg.cue !== undefined ? `:${i.msg.cue}` : ''}`).join('+')}`);
    known.push({ kind: 'own', index, state: 'pending', home: update?.msg.data.home, seen: heardUpTo });
    open.push(index);
    return pushed(send);
  };
  const entry = (index) => known.find((e) => e.kind === 'own' && e.index === index);
  const answer = (index, fate) => {
    open.splice(open.indexOf(index), 1);
    const send = r.sends[index];
    // Protocol 2: a press based on less than another screen committed before it is refused.
    if (fate === 'landed' && log.slice(entry(index).seen).some((row) => !row.own)) {
      entry(index).state = 'dropped';
      trace.push(`answer ${index}: stale`);
      send.answer.reject(Object.assign(new Error('changed'), { stale: true }));
    } else if (fate === 'landed') {
      entry(index).state = 'landed';
      log.push(...send.batches.flat().map((item) => ({ ...item, own: true })));
      trace.push(`answer ${index}: landed`);
      send.answer.resolve({ ...noneLeft });
    } else {
      entry(index).state = 'dropped';
      trace.push(`answer ${index}: failed`);
      send.answer.reject(new Error('down'));
    }
  };
  let foreign = 0;
  for (let step = 0; step < steps; step++) {
    const roll = random();
    if (roll < 0.3) {
      trace.push('press +1');
      void r.verbs.bump(liveSelection('Score', cues, r.liveCue()), 'home', 1);
    } else if (roll < 0.4) {
      const cue = pick(cues);
      if (random() < 0.5) r.draft[cue.id] = { home: String(Math.floor(random() * 20)) };
      trace.push(`take ${cue.id} ${JSON.stringify(r.draft[cue.id] ?? {})}`);
      void r.verbs.take(cue);
    } else if (roll < 0.47) {
      const view = liveSelection('Score', cues, r.liveCue());
      if (view.editingCue && random() < 0.5) r.draft[view.editingCue.id] = { home: String(Math.floor(random() * 20)) };
      trace.push('update');
      void r.verbs.update(view);
    } else if (roll < 0.72 && open.length > 0) {
      // One send in flight per page and graphic (seqSend.ts `createGraphicFifo`): answers come in
      // press order.
      answer(open[0], random() < 0.85 ? 'landed' : 'failed');
    } else if (roll < 0.8) {
      foreign += 1;
      const home = String(Math.floor(random() * 20));
      trace.push(`another screen: ${random() < 0.7 ? 'correction' : 'take s3'} home ${home}`);
      const take = trace.at(-1).includes('take');
      log.push({ graphic: 'Score', msg: { t: 'update', data: take ? { home, name: 's3' } : { home }, oid: `other-${foreign}` } });
      if (take) log.push({ graphic: 'Score', msg: { t: 'play', oid: `other-play-${foreign}` } }, { graphic: 'Score', msg: { t: 'cue', cue: 's3', oid: `other-cue-${foreign}` } });
    } else if (heardUpTo < log.length) {
      const row = log[heardUpTo++];
      trace.push(`hear ${row.own ? 'own' : 'other'} ${row.msg.t}${row.msg.data ? JSON.stringify(row.msg.data) : ''}`);
      if (row.msg.t === 'update' && 'home' in row.msg.data) {
        airedHome = row.msg.data.home;
        if (!row.own) known.push({ kind: 'foreign', home: row.msg.data.home });
      }
      hearRows(r, [{ graphic: row.graphic, msg: row.msg }]);
    }
    await settle();
    assert.deepEqual(wrong, []);
  }
  // Settle what is still out, so nothing is left held.
  while (open.length > 0) {
    answer(open[0], 'landed');
    await settle();
  }
  assert.deepEqual(wrong, []);
}

test('on the slow road every +1 counts from the newest of air\'s record and this page\'s landed or pending figures (walk)', async () => {
  for (let seed = 1; seed <= BASE_WALKS; seed++) await baseWalk(seed, 40);
});

test('a Take that throws before it is sent leaves no figure held as sent', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const timed = graphicCue('timed', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } } });
  r.sender.armSpecFor = () => {
    throw new Error('bad spec');
  };
  await assert.rejects(r.verbs.take(timed), /bad spec/);
  const plus = r.verbs.bump(liveSelection('Score', [s1, timed], r.liveCue()), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 0), '8');
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
});

test('the hockey scorebug: a ⚡ goal, then +1 twice, counts on when the goal\'s slow row is heard while the first +1 is out', async () => {
  // As controlModel.ts `pressSend` says it: the moved figure rides in the event's payload, which is
  // what air's record takes from the row (outputRecovery.ts `airedAfter`).
  const pressSend = (button, boundMap, valueOf) => {
    const fields = Object.fromEntries(Object.entries(button.adjust ?? {}).map(([key, delta]) => [key, String(Number(valueOf(key) ?? 0) + delta)]));
    return { payload: fields, fields, tree: [] };
  };
  const scorebug = graphicCue('h1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'h1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend } });
  const view = () => liveSelection('Score', [scorebug], r.liveCue());
  const goal = r.verbs.event(view(), { event: 'goalA', adjust: { home: 1 } });
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg.payload, { home: '8' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await goal;
  const one = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 1), '9');
  // The goal's row comes back on the slow road (a graphic with a clock) while the +1 is out.
  hearRows(r, r.sends[0].batches[0]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await one;
  const two = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 2), '10');
  r.sends[2].answer.resolve({ ...noneLeft });
  await two;
});

test('a send whose first batch landed and second failed keeps the first batch\'s figures as the base', async () => {
  const { takeCueItems } = await import('../src/control/cueItems.ts');
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [s1, s2], r.liveCue());
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  // A folder's Take: Score's batch commits, Strap's fails; no row is heard yet.
  const taking = r.verbs.send([takeCueItems({ id: 's2', graphic: 'Score', values: { home: '0' } }), takeCueItems({ id: 'x1', graphic: 'Strap', values: {} })], 'Take');
  await settle();
  r.sends[1].answer.reject(Object.assign(new Error('down'), { landed: 1 }));
  await taking;
  assert.equal(r.liveCue().Score, 's2');
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 2), '1');
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
});

test('a landed Take\'s figure stands again once the newer Re-take and a +1 on it both fail', async () => {
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const s3 = graphicCue('s3', 'Score', { home: '3' });
  const r = rig({ seed: false, liveCue: { Score: 's2' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [s2, s3], r.liveCue());
  const taking = r.verbs.take(s3);
  await settle();
  const retaking = r.verbs.take(s2);
  await settle();
  // s3's Take lands; the marker stays on s2, whose Re-take is newer and still out.
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  // The press waits behind this page's own Re-take; the fallback lets it go while that is still out.
  assert.equal(r.sends.length, 2);
  r.timers.at(-1)();
  await settle();
  assert.equal(homeSent(r, 2), '1');
  // A blip: the Re-take and the +1 both fail. s3 is what airs.
  r.sends[1].answer.reject(new Error('down'));
  await retaking;
  r.sends[2].answer.reject(new Error('down'));
  await plus;
  assert.equal(r.liveCue().Score, 's3');
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 3), '4');
  r.sends[3].answer.resolve({ ...noneLeft });
  await next;
});

test('an Update sent while a failed Take was out counts on the cue an older landed Take left', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [s1, s2], r.liveCue());
  const takeTwo = r.verbs.take(s2);
  await settle();
  const takeOne = r.verbs.take(s1);
  await settle();
  // s2's Take lands while the newer Take of s1 is still out: the marker waits on s1's answer.
  r.sends[0].answer.resolve({ ...noneLeft });
  await takeTwo;
  r.draft.s1 = { home: '14' };
  const updating = r.verbs.update(view());
  await settle();
  assert.equal(homeSent(r, 2), '14');
  // s1's Take fails: s2 is what airs, and the Update's 14 went onto it.
  r.sends[1].answer.reject(new Error('down'));
  await takeOne;
  r.sends[2].answer.resolve({ ...noneLeft });
  await updating;
  assert.equal(r.liveCue().Score, 's2');
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(homeSent(r, 3), '15');
  r.sends[3].answer.resolve({ ...noneLeft });
  await plus;
});

// ── THE LEDGER (row 32a's last repair, check 2 F1 to F4). One ledger of this page's own sends,
// by press number, is the only source of an unbound field's base: pending, landed until air's
// record takes it past, or gone when it did not reach the output. A live press also waits behind
// this page's own Take, Re-take, Update and Out of its graphic, and goes only while the live
// marker and this page's newest marker press both name its cue. ──

/** As controlModel.ts `pressSend` says it: an event's moved figure rides in its payload. */
const paysMoved = (button, boundMap, valueOf) => {
  const fields = Object.fromEntries(Object.entries(button.adjust ?? {}).map(([key, delta]) => [key, String(Number(valueOf(key) ?? 0) + delta)]));
  return { payload: fields, fields, tree: [] };
};
const goalA = { event: 'goalA', adjust: { home: 1 } };
/** The fast road, switched by the test: this page's monitor and air's record take the page's own
 *  commands at the press (airState.ts `claimAndApply`). */
function roads(r) {
  const road = { fast: false };
  r.state.sender = {
    ...r.sender,
    applyHere: (items) =>
      road.fast &&
      r.session.apply((parts) => ({
        ...parts,
        air: {
          ...parts.air,
          aired: items.reduce((aired, item) => airedAfter(aired, item.graphic, item.msg), parts.air.aired),
          liveCue: items.reduce((map, item) => (item.msg.t === 'cue' ? withLiveCue(map, item.graphic, item.msg.cue ?? null) : map), parts.air.liveCue),
        },
      })),
  };
  return road;
}
const homeAired = (r) => r.session.air.get().aired.Score?.home;
const sentHomes = (r) => r.sends.map((send) => send.batches[0].find((item) => item.msg.t === 'update' || item.msg.t === 'event')?.msg).map((msg) => msg?.data?.home ?? msg?.payload?.home);

/** A plus from 7 with a text that waits too; the page's clock is the test's. `fast`: this page shows the 8 at the press. */
const NO_ANSWER = () => Object.assign(new Error('the server did not answer'), { unanswered: true });
const plusThenUpdate = async ({ fast = false, event = false, io = {} } = {}) => {
  const clock = { now: 1_000 };
  const r = rig({ aired: { Strap: { f3: '7', f0: 'Name' } }, liveCue: { Strap: 'c1' }, ioWith: { now: () => clock.now, ...(event ? { pressSend: paysMoved } : {}), ...io } });
  r.page.fieldLabel = (_graphic, key) => ({ f3: 'Home' })[key];
  roads(r).fast = fast;
  const values = { f3: '7', f0: 'New name' };
  r.page.savedValues = () => ({ ...values });
  r.page.cueView = () => ({ values: { ...values } });
  r.page.cueById = (id) => (id === 'c1' ? graphicCue('c1', 'Strap', { ...values }) : undefined);
  for (const write of ['writeCue', 'writeLive']) r.page[write] = (_id, wrote) => { r.log.push(['wrote', wrote]); Object.assign(values, wrote); };
  const view = () => {
    const cue = graphicCue('c1', 'Strap', { ...values });
    return sel({ editingCue: cue, airCue: cue, selectedGraphic: 'Strap', editingIsLive: true, selectedLayerLive: true });
  };
  const press = async (answer) => {
    const plus = event ? r.verbs.event(view(), { event: 'goal', adjust: { f3: 1 } }) : r.verbs.bump(view(), 'f3', 1);
    await settle();
    if (answer) r.sends.at(-1).answer.reject(answer);
    return answer ? plus : undefined;
  };
  const sent = () => r.sends.at(-1).batches[0][0].msg.data;
  /** Press Update, answer it, and say what it sent. */
  const update = async ({ wait = false, answer = (send) => send.resolve({ ...noneLeft }) } = {}) => {
    const updating = r.verbs.update(view());
    if (wait) await unheldUpdate(r);
    await settle();
    const data = sent();
    answer(r.sends.at(-1).answer);
    return { ...(await updating), data };
  };
  /** Take the cue again, answer it, and say what its text was. */
  const take = async (answer = (send) => send.resolve({ ...noneLeft })) => {
    const taking = r.verbs.take(view().editingCue);
    await settle();
    answer(r.sends.at(-1).answer);
    await taking;
    for (let i = 0; i < 5; i += 1) await settle();
    return Object.assign({}, ...r.sends.at(-1).batches.flat().map(({ msg }) => msg.data));
  };
  return { r, clock, values, view, press, update, take, sent };
};
const ASKS = 'Home stays as it is on air: the last press is not confirmed. Update again to send 7.';
const TEXT = { f0: 'New name' };
const WHOLE = { f3: '7', f0: 'New name' };

for (const [name, how] of Object.entries({ 'a plus': {}, 'a plus this page showed at once': { fast: true }, 'a goal': { event: true }, 'a goal this page showed at once': { event: true, fast: true } })) {
  test(`an Update after ${name} that got no answer leaves the figure as it is on air and says so; pressed again it sends it (#5445)`, async () => {
    const { r, clock, press, update } = await plusThenUpdate(how);
    assert.equal((await press(NO_ANSWER())).outcome, 'unknown');
    const first = await update();
    assert.deepEqual(first.data, TEXT, 'the text goes, and the old figure does not');
    assert.deepEqual([first.outcome, first.note, r.notes.at(-1)], ['accepted', ASKS, ASKS]);
    clock.now += 200;
    assert.deepEqual((await update()).data, TEXT, 'a double click is no answer');
    clock.now += 700;
    assert.deepEqual((await update()).data, WHOLE, 'the operator decides');
    clock.now += 100;
    assert.deepEqual((await update()).data, WHOLE, 'and is asked once');
  });
}

test('an Update that waited four seconds for a plus sends its text without the old figure; a figure typed since goes', async () => {
  const { r, values, press, update } = await plusThenUpdate({ fast: true });
  await press();
  assert.deepEqual((await update({ wait: true })).data, TEXT);
  // It ends with no answer at all: still not known.
  r.sends[0].answer.reject(NO_ANSWER());
  await settle();
  assert.deepEqual((await update()).data, TEXT);
  values.f3 = '12';
  assert.deepEqual((await update()).data, { f3: '12', f0: 'New name' });
  values.f3 = '7';
  assert.deepEqual((await update()).data, WHOLE, 'air is known again, so a figure typed back to 7 goes');
});

test('an Update that waited for a plus says nothing of its figure when the plus turns out to have landed', async () => {
  const { r, press, update } = await plusThenUpdate({ fast: true });
  await press();
  const done = await update({ wait: true, answer: (send) => {
    r.sends[0].answer.resolve({ ...noneLeft });
    void settle().then(() => send.resolve({ ...noneLeft }));
  } });
  assert.deepEqual([done.data, done.note], [TEXT, undefined]);
  assert.ok(!r.notes.includes(ASKS));
});

test('a press heard while an Update waits, or answered and still being saved: the old figure stays back (#5445)', async () => {
  const hangs = new Promise(() => {});
  const heard = await plusThenUpdate({ fast: true });
  heard.r.page.flush = () => hangs;
  await heard.press(NO_ANSWER());
  heard.r.page.flush = async () => hearRows(heard.r, heard.r.sends[0].batches[0]);
  assert.deepEqual((await heard.update()).data, TEXT);

  const only = await plusThenUpdate({ fast: true });
  delete only.values.f0;
  const view = () => sel({ editingCue: graphicCue('c1', 'Strap', { f3: '7' }), selectedGraphic: 'Strap', editingIsLive: true });
  only.r.page.flush = () => hangs;
  await only.press();
  only.r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  only.r.page.flush = async () => {};
  const updating = only.r.verbs.update(view());
  await unheldUpdate(only.r);
  assert.deepEqual(await updating, { outcome: 'refused', note: 'Home is still being saved, so nothing was sent.' });
  assert.equal(only.r.sends.length, 1);
});

test('an Update asks nothing when a later press replaced it, and a running vote makes it no other question', async () => {
  const skipped = await plusThenUpdate({ fast: true });
  await skipped.press(NO_ANSWER());
  await skipped.update({ answer: (send) => send.resolve({ ...noneLeft, superseded: ['Strap'] }) });
  assert.ok(!skipped.r.notes.includes(ASKS));

  const vote = await plusThenUpdate({ fast: true });
  vote.r.page.voteFigures = () => ['f0'];
  await vote.press(NO_ANSWER());
  await vote.update();
  vote.clock.now += 1_000;
  vote.values.f0 = '41 %';
  assert.deepEqual((await vote.update()).data, { f3: '7', f0: '41 %' });
});

test('the second Update sends the figure only when the same question was asked: not after a failed or unanswered first one, another text or a new press', async () => {
  const failed = await plusThenUpdate({ fast: true });
  await failed.press(NO_ANSWER());
  await failed.update({ answer: (send) => send.reject(new Error('down')) });
  failed.clock.now += 1_000;
  assert.deepEqual((await failed.update()).data, TEXT, 'the first one failed, so nothing was said of the figure');

  const slow = await plusThenUpdate({ fast: true });
  await slow.press(NO_ANSWER());
  const first = slow.r.verbs.update(slow.view());
  await settle();
  slow.clock.now += 1_000;
  const second = slow.r.verbs.update(slow.view());
  await settle();
  assert.ok(slow.r.sends.slice(1).every((send) => !('f3' in send.batches[0][0].msg.data)));
  for (const send of slow.r.sends.slice(1)) send.answer.resolve({ ...noneLeft });
  await settle();
  for (const send of slow.r.sends.slice(1)) send.answer.resolve({ ...noneLeft });
  await Promise.all([first, second]);

  const text = await plusThenUpdate({ fast: true });
  await text.press(NO_ANSWER());
  await text.update();
  text.clock.now += 180_000;
  text.values.f0 = 'The next name';
  assert.deepEqual((await text.update()).data, { f0: 'The next name' });

  const pressed = await plusThenUpdate({ fast: true });
  await pressed.press(NO_ANSWER());
  await pressed.update();
  pressed.clock.now += 1_000;
  await pressed.press(NO_ANSWER());
  assert.deepEqual((await pressed.update()).data, TEXT);
});

const COUNTED = { f3: '8', f0: 'New name' };
const WENT = 'Home went out as 8: the last press was not confirmed.';

for (const [name, how] of Object.entries({ 'a plus': {}, 'a plus this page showed at once': { fast: true }, 'a goal this page showed at once': { event: true, fast: true } })) {
  test(`a Re-take after ${name} that got no answer airs the figure the press made, and the cue has it (#5452)`, async () => {
    const { r, values, press, take, update } = await plusThenUpdate(how);
    await press(NO_ANSWER());
    assert.deepEqual(await take(), COUNTED);
    assert.equal(r.notes.at(-1), WENT);
    assert.equal(values.f3, '8');
    const next = await update();
    assert.deepEqual([next.data, next.note], [COUNTED, undefined], 'nothing is left to ask');
  });
}

test('a Re-take right after a plus, before its answer or its save, airs the new figure and says nothing (#5452)', async () => {
  const { r, values, press, take } = await plusThenUpdate({ fast: true });
  await press();
  const data = await take((send) => { r.sends[0].answer.resolve({ ...noneLeft }); void settle().then(() => send.resolve({ ...noneLeft })); });
  assert.deepEqual([data, values.f3], [COUNTED, '8']);
  assert.ok(!r.notes.includes(WENT));

  const saving = await plusThenUpdate({ fast: true });
  saving.r.page.flush = () => new Promise(() => {});
  await saving.press();
  saving.r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  assert.deepEqual(await saving.take(), COUNTED);
  assert.ok(!saving.r.notes.includes(WENT));
});

test('two presses without an answer count twice in a Re-take; a figure put in the cue on purpose stands; a refused press counts nothing', async () => {
  const two = await plusThenUpdate({ fast: true });
  await two.press(NO_ANSWER());
  await two.press(NO_ANSWER());
  assert.equal((await two.take()).f3, '9');

  const typed = await plusThenUpdate({ fast: true });
  await typed.press(NO_ANSWER());
  typed.values.f3 = '12';
  assert.equal((await typed.take()).f3, '12');
  assert.equal(typed.values.f3, '12');

  const refused = await plusThenUpdate({ fast: true });
  await refused.press(new Error('down'));
  assert.equal((await refused.take()).f3, '7');
});

/** Answered presses whose save never ends: the cue stays at 7, and every later send finds it so. */
const saveIsOut = async (answers, how = { fast: true }) => {
  const t = await plusThenUpdate(how);
  t.r.page.flush = () => new Promise(() => {});
  for (const answer of answers) {
    await t.press(answer);
    if (!answer) t.r.sends.at(-1).answer.resolve({ ...noneLeft });
    await settle();
  }
  /** What an Update sends that gave up waiting for the presses' saves. Its own save goes through. */
  const updateSends = async () => {
    t.r.page.flush = async () => {};
    void t.r.verbs.update(t.view());
    await unheldUpdate(t.r);
    await settle();
    return t.sent();
  };
  return { ...t, updateSends };
};

test('two goals in a row, then a Re-take before the cue is saved, air both, with the first answered or not (#5452)', async () => {
  for (const how of [{ fast: true }, { event: true, fast: true }]) {
    assert.equal((await (await saveIsOut([null, null], how)).take()).f3, '9');
    assert.equal((await (await saveIsOut([NO_ANSWER(), null], how)).take()).f3, '9');
  }
});

test('a second Re-take before the cue is saved airs the press too, and an Update then leaves the figure as it is on air (#5452)', async () => {
  for (const answer of [null, NO_ANSWER()]) {
    const t = await saveIsOut([answer]);
    assert.equal((await t.take()).f3, '8');
    assert.equal((await t.take()).f3, '8');
    assert.equal(t.values.f3, '7', 'not saved yet');
    assert.deepEqual(await t.updateSends(), TEXT);
  }
});

test('an Update while two answered presses are still being saved leaves the figure as it is on air (#5452)', async () => {
  const t = await saveIsOut([null, null]);
  assert.deepEqual(await t.updateSends(), TEXT);
});

test('a middle figure put in the cue on purpose stands, also after two presses without an answer', async () => {
  const t = await plusThenUpdate({ fast: true });
  await t.press(NO_ANSWER());
  await t.press(NO_ANSWER());
  t.values.f3 = '8';
  assert.equal((await t.take()).f3, '8');
  assert.equal(t.values.f3, '8');
});

test('a figure put in the cue between two presses does not lose the second one (#5452)', async () => {
  const asks = await plusThenUpdate({ fast: true });
  await asks.press(NO_ANSWER());
  asks.values.f3 = '8';
  await asks.press(NO_ANSWER());
  const updated = await asks.update();
  assert.deepEqual(updated.data, TEXT);
  assert.match(asks.r.notes.at(-1), /^Home stays as it is on air/);
  assert.equal((await asks.take()).f3, '9');
  assert.equal(asks.values.f3, '9');

  const t = await saveIsOut([NO_ANSWER()]);
  t.values.f3 = '8';
  await t.press();
  t.r.sends.at(-1).answer.resolve({ ...noneLeft });
  await settle();
  assert.equal((await t.take()).f3, '9');
  assert.equal((await t.take()).f3, '9');
});

test('a figure put in the cue on purpose stands, also when a press wrote that same figure long ago', async () => {
  const t = await plusThenUpdate({ fast: true });
  const plus = t.r.verbs.bump(t.view(), 'f3', 1);
  await settle();
  t.r.sends.at(-1).answer.resolve({ ...noneLeft });
  await plus;
  for (let i = 0; i < 5; i += 1) await settle();
  assert.equal(t.values.f3, '8');
  t.values.f3 = '5';
  await t.update();
  for (let i = 0; i < 5; i += 1) await settle();
  await t.press(NO_ANSWER());
  assert.equal(t.sent().f3, '6');
  t.values.f3 = '8';
  assert.equal((await t.take()).f3, '8');
  assert.equal(t.values.f3, '8');
});

test('the next row of a list, a source and a live candidate never get a press of the cue on air (#5452)', async () => {
  for (const set of [(page) => { page.stagedFields = () => ['f3']; }, (page) => { page.boundFields = () => ({ f3: 'home.score' }); page.resolvedOf = () => ({ f3: '7' }); }, (page) => { page.candidateFields = () => ['f3']; }]) {
    const t = await plusThenUpdate({ fast: true });
    await t.press(NO_ANSWER());
    set(t.r.page);
    assert.equal((await t.take()).f3, '7');
    assert.equal(t.values.f3, '7');
  }
});

test('a next row goes out whole with an Update, whatever a press of the row before it came to', async () => {
  const t = await plusThenUpdate({ fast: true });
  await t.press(NO_ANSWER());
  t.r.page.stagedFields = () => ['f3', 'f0'];
  assert.deepEqual((await t.update()).data, WHOLE);
});

test('a plus and a minus without an answer leave the figure where it was', async () => {
  const t = await plusThenUpdate({ fast: true });
  await t.press(NO_ANSWER());
  const minus = t.r.verbs.bump(t.view(), 'f3', -1);
  await settle();
  t.r.sends.at(-1).answer.reject(NO_ANSWER());
  await minus;
  assert.equal((await t.take()).f3, '7');
});

test('a New game after a plus, both answered and still being saved, goes out with a Re-take (#5452)', async () => {
  const t = await saveIsOut([null], { fast: true, io: { movedKeys: () => ['f3'], pressSend: (button) => ({ payload: button.set, fields: button.set }) } });
  const reset = t.r.verbs.event(t.view(), { event: 'newGame', set: { f3: '0' } });
  await settle();
  t.r.sends.at(-1).answer.resolve({ ...noneLeft });
  await reset;
  assert.equal((await t.take()).f3, '0');
});

test('a Take that failed leaves the press open and the cue as it was; typed while the Take was out, the typed figure stays in the cue', async () => {
  const failed = await plusThenUpdate({ fast: true });
  await failed.press(NO_ANSWER());
  await failed.take((send) => send.reject(new Error('down')));
  assert.equal(failed.values.f3, '7');
  assert.deepEqual((await failed.update()).data, TEXT);

  const typed = await plusThenUpdate({ fast: true });
  await typed.press(NO_ANSWER());
  await typed.take((send) => { typed.values.f3 = '20'; send.resolve({ ...noneLeft }); });
  assert.equal(typed.values.f3, '20');
});

test('Back and Reset after a press without an answer send the figure it made (#5452)', async () => {
  const { r, values, view, press } = await plusThenUpdate({ fast: true });
  await press(NO_ANSWER());
  const going = r.verbs.snap(view(), null);
  for (let i = 0; i < 5; i += 1) await settle();
  assert.deepEqual(r.sends.at(-1).batches[0].find(({ msg }) => msg.t === 'update').msg.data, COUNTED);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await going;
  for (let i = 0; i < 5; i += 1) await settle();
  assert.deepEqual([r.notes.at(-1), values.f3], [WENT, '8']);
});

test('a Take that lands settles the presses before it, also one that ends without an answer after it; a failed second Update does not', async () => {
  const late = await plusThenUpdate({ fast: true });
  await late.press();
  await late.take();
  late.r.sends[0].answer.reject(NO_ANSWER());
  for (let i = 0; i < 5; i += 1) await settle();
  assert.deepEqual((await late.update()).data, COUNTED);

  const heard = await plusThenUpdate({ fast: true });
  await heard.press(NO_ANSWER());
  await heard.update();
  heard.clock.now += 1_000;
  await heard.update({ answer: (send) => send.reject(new Error('down')) });
  hearRows(heard.r, heard.r.sends[0].batches[0]);
  for (let i = 0; i < 5; i += 1) await settle();
  assert.equal(heard.values.f3, '8', 'the press is heard, so the cue has its figure');
});

test('an Update with nothing but a figure nobody is sure of sends nothing the first time', async () => {
  const { r, clock, values, press } = await plusThenUpdate({ fast: true });
  delete values.f0;
  const view = () => sel({ editingCue: graphicCue('c1', 'Strap', { f3: '7' }), selectedGraphic: 'Strap', editingIsLive: true });
  await press(NO_ANSWER());
  assert.deepEqual(await r.verbs.update(view()), { outcome: 'refused', note: ASKS });
  assert.equal(r.sends.length, 1);
  clock.now += 1_000;
  const again = r.verbs.update(view());
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { f3: '7' });
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await again).outcome, 'accepted');
});

test('a +1 that failed on the fast road is never the base, though an older slow row is heard after it (F1)', async () => {
  const scorebug = graphicCue('h1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'h1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend: paysMoved } });
  const road = roads(r);
  const view = () => liveSelection('Score', [scorebug], r.liveCue());
  // A ⚡ goal on a graphic with a clock rides the slow road: it lands, its row is not heard yet.
  const goal = r.verbs.event(view(), goalA);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await goal;
  // Past the slow window the +1 rides the fast road: this monitor shows its 9 at the press. It fails.
  road.fast = true;
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9']);
  assert.equal(homeAired(r), '9');
  r.sends[1].answer.reject(Object.assign(new Error('down'), { aired: true }));
  await plus;
  // The goal's row is heard: air's record, and this monitor, show 8.
  hearRows(r, r.sends[0].batches[0]);
  assert.equal(homeAired(r), '8');
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(sentHomes(r)[2], '9');
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
});

test('a fast-road +1 applied here and then failed never becomes the base: the landed figure before it stands (R14)', async () => {
  const scorebug = graphicCue('h1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'h1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend: paysMoved } });
  const road = roads(r);
  const view = () => liveSelection('Score', [scorebug], r.liveCue());
  const goal = r.verbs.event(view(), goalA);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await goal;
  road.fast = true;
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[1].answer.reject(new Error('down'));
  await plus;
  // No row heard: the goal's 8 landed, the 9 did not.
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(sentHomes(r)[2], '9');
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
  // And a fast +1 that lands counts on: its own apply here took no figure past.
  const again = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9', '9', '10']);
  r.sends[3].answer.resolve({ ...noneLeft });
  await again;
});

test('the hockey scorebug on the fast road: the goal\'s slow row heard after a fast +1 landed leaves that +1 the base', async () => {
  const scorebug = graphicCue('h1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'h1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend: paysMoved } });
  const road = roads(r);
  const view = () => liveSelection('Score', [scorebug], r.liveCue());
  const goal = r.verbs.event(view(), goalA);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await goal;
  road.fast = true;
  const one = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await one;
  // The goal's slow row arrives after the fast +1 applied here: this monitor goes back to 8.
  hearRows(r, r.sends[0].batches[0]);
  const two = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9', '10']);
  r.sends[2].answer.resolve({ ...noneLeft });
  await two;
});

test('two overlapping sends that both fail around a landed ⚡ goal lose no figure (F2)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend: paysMoved } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  const goal = r.verbs.event(view(), goalA);
  await settle();
  // An Update goes out while the goal is out; the goal lands; a second Update goes out.
  const first = r.verbs.update(view());
  await unheldUpdate(r);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await goal;
  const second = r.verbs.update(view());
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9', '7', '7']);
  // Both Updates fail: air shows the goal's 9.
  r.sends[2].answer.reject(new Error('down'));
  await first;
  r.sends[3].answer.reject(new Error('down'));
  await second;
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(sentHomes(r)[4], '10');
  r.sends[4].answer.resolve({ ...noneLeft });
  await next;
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue' || k === 'writeLive').map(([, , v]) => v), ['{"home":"8"}', '{"home":"9"}', '{"home":"10"}']);
});

test('a press is refused when another screen takes another cue while this page\'s Re-take is out (F3)', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '3' });
  const r = rig({ seed: false, flushHeld: true, liveCue: { Score: 's2' }, aired: { Score: { home: '3' } } });
  const view = () => liveSelection('Score', [s1, s2], r.liveCue());
  const retake = r.verbs.take(s2);
  await settle();
  assert.equal(r.sends.length, 1, 'the Re-take is out at once, its save after its answer (W1)');
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  // Another screen takes s1 (Alex's 7), and its rows are heard: the live marker names s1.
  hearRows(r, [
    { graphic: 'Score', msg: { t: 'update', data: { home: '7' }, oid: 'other-u' } },
    { graphic: 'Score', msg: { t: 'play', oid: 'other-p' } },
    { graphic: 'Score', msg: { t: 'cue', cue: 's1', oid: 'other-c' } },
  ]);
  assert.equal(r.liveCue().Score, 's1');
  // Whatever the press waits on, the Re-take or its save, it ends.
  for (const fire of r.timers) fire();
  await settle();
  for (const flush of r.flushes) flush.resolve();
  await settle();
  assert.equal(r.sends.length, 1);
  assert.deepEqual(r.notes, ['Nothing sent: the cue on Score changed.']);
  assert.deepEqual(r.log.filter(([k]) => k === 'writeCue' || k === 'writeLive'), []);
  r.sends[0].answer.reject(Object.assign(new Error('changed'), { stale: true }));
  await retake;
  await plus;
});

test('a press is refused when this page\'s own Take of another cue goes out while it waits behind the press before it (W1: no save wait)', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } } });
  const view = liveSelection('Score', [s1, s2], r.liveCue());
  const earlier = r.verbs.event(view, { event: 'go' });
  await settle();
  const plus = r.verbs.bump(view, 'home', 1);
  await settle();
  const taking = r.verbs.take(s2);
  await settle();
  // The Take goes; the live marker still names s1 until its answer.
  assert.equal(r.sends.length, 2);
  assert.equal(r.liveCue().Score, 's1');
  r.sends[0].answer.resolve({ ...noneLeft });
  await earlier;
  await plus;
  assert.equal(r.sends.length, 2);
  assert.deepEqual(r.notes, ['Nothing sent: the cue on Score changed.']);
  r.sends[1].answer.resolve({ ...noneLeft });
  await taking;
});

test('a live press waits behind this page\'s own Update of its graphic, then counts from what it sent', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  r.draft.b1 = { home: '20' };
  const updating = r.verbs.update(view());
  await settle();
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(r.sends.length, 1);
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  await settle();
  assert.deepEqual(sentHomes(r), ['20', '21']);
  r.sends[1].answer.resolve({ ...noneLeft });
  await plus;
});

test('a Re-take that stalls past the fallback: the +1 it let go lands, and no figure is sent twice (R7)', async () => {
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's2' }, aired: { Score: { home: '0' } } });
  const view = () => liveSelection('Score', [s2], r.liveCue());
  const retake = r.verbs.take(s2);
  await settle();
  const one = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.timers.at(-1)?.();
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await one;
  // The Re-take is still out: this press waits for it too, until its own fallback.
  const two = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(r.sends.length, 2);
  r.timers.at(-1)?.();
  await settle();
  r.sends[2].answer.resolve({ ...noneLeft });
  await two;
  r.sends[0].answer.resolve({ ...noneLeft });
  await retake;
  const three = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[3].answer.resolve({ ...noneLeft });
  await three;
  assert.deepEqual(sentHomes(r), ['0', '1', '2', '3']);
});

test('a +1 that got no answer and whose row is heard later stands over the older landed figure', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const a = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await a;
  const b = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[1].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await b;
  // It committed after all: both rows are heard, in the log's order.
  hearRows(r, r.sends[0].batches[0]);
  hearRows(r, r.sends[1].batches[0]);
  assert.equal(homeAired(r), '9');
  const c = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9', '10']);
  r.sends[2].answer.resolve({ ...noneLeft });
  await c;
});

test('a +1 pressed between the rows of another screen\'s Take stays the base once that Take\'s cue row is heard', async () => {
  const s1 = graphicCue('s1', 'Score', { home: '7' });
  const s2 = graphicCue('s2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend: paysMoved } });
  const view = () => liveSelection('Score', [s1, s2], r.liveCue());
  // Another screen takes s2: its update row is heard, its play and cue rows not yet.
  hearRows(r, [{ graphic: 'Score', msg: { t: 'update', data: { home: '0' }, oid: 'other-u' } }]);
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  hearRows(r, [
    { graphic: 'Score', msg: { t: 'play', oid: 'other-p' } },
    { graphic: 'Score', msg: { t: 'cue', cue: 's2', oid: 'other-c' } },
  ]);
  assert.equal(r.liveCue().Score, 's2');
  const goal = r.verbs.event(view(), goalA);
  await settle();
  assert.deepEqual(sentHomes(r), ['1', '2']);
  r.sends[1].answer.resolve({ ...noneLeft });
  await goal;
});

test('an Update applied here that got no answer, whose row arrives already applied, committed: older figures stand no more', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } }, ioWith: { pressSend: paysMoved } });
  const road = roads(r);
  road.fast = true;
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  // The cue as stored (7) is sent again; this monitor shows it at once; the server does not answer.
  const updating = r.verbs.update(view());
  await settle();
  r.sends[1].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await updating;
  assert.equal(homeAired(r), '7');
  // Both rows arrive, each already applied here: the Update committed after the +1.
  r.verbs.heard(r.sends[0].batches[0], () => true);
  r.verbs.heard(r.sends[1].batches[0], () => true);
  const goal = r.verbs.event(view(), goalA);
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '7', '8']);
  r.sends[2].answer.resolve({ ...noneLeft });
  await goal;
});

test('two of this page\'s rows heard in one call take only their own sends past, not a newer one that landed', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  for (let n = 0; n < 3; n++) {
    const plus = r.verbs.bump(view(), 'home', 1);
    await settle();
    r.sends[n].answer.resolve({ ...noneLeft });
    await plus;
  }
  // A broadcast carries the first two rows together; the third's is not heard yet.
  hearRows(r, [...r.sends[0].batches[0], ...r.sends[1].batches[0]]);
  assert.equal(homeAired(r), '9');
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9', '10', '11']);
  r.sends[3].answer.resolve({ ...noneLeft });
  await next;
});

test('a send still out stays the base however many sends follow it on its graphic', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const stuck = r.verbs.bump(view(), 'home', 1);
  await settle();
  // Seventy sends of another field land meanwhile.
  for (let n = 1; n <= 70; n++) {
    const sent = r.verbs.send([[{ graphic: 'Score', msg: { t: 'update', data: { name: `n${n}` } } }]], 'Update');
    r.sends[n].answer.resolve({ ...noneLeft });
    await sent;
  }
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.timers.at(-1)?.();
  await settle();
  assert.equal(sentHomes(r).at(-1), '9');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  r.sends[0].answer.resolve({ ...noneLeft });
  await stuck;
  await next;
});

test('a landed figure stays the base however many sends of other fields follow it unheard', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  for (let n = 1; n <= 70; n++) {
    const sent = r.verbs.send([[{ graphic: 'Score', msg: { t: 'update', data: { name: `n${n}` } } }]], 'Update');
    r.sends[n].answer.resolve({ ...noneLeft });
    await sent;
  }
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.equal(sentHomes(r).at(-1), '9');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await next;
});

test('a Re-take that got no answer, heard back whole with its marker later, takes no newer landed figure past', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  r.draft.b1 = { home: '5' };
  const retake = r.verbs.take(banner);
  await settle();
  r.sends[0].answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await retake;
  delete r.draft.b1;
  const plus = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await plus;
  // The Re-take did commit, before the +1: its rows, marker included, arrive in one broadcast.
  hearRows(r, r.sends[0].batches[0]);
  const next = r.verbs.bump(view(), 'home', 1);
  await settle();
  assert.deepEqual(sentHomes(r), ['5', '8', '9']);
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
});

test('a landed figure heard back is not dropped while an older send is still out, so that send never comes back as the base', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  const view = () => liveSelection('Score', [banner], r.liveCue());
  void r.verbs.bump(view(), 'home', 1);
  await settle();
  // The first never answers; the fallback lets the second go, counting from it.
  const second = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.timers.at(-1)();
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await second;
  hearRows(r, r.sends[1].batches[0]);
  assert.equal(homeAired(r), '9');
  // A send of another field goes and lands meanwhile.
  const name = r.verbs.send([[{ graphic: 'Score', msg: { t: 'update', data: { name: 'K.' } } }]], 'Update');
  r.sends[2].answer.resolve({ ...noneLeft });
  await name;
  const third = r.verbs.bump(view(), 'home', 1);
  await settle();
  r.timers.at(-1)?.();
  await settle();
  assert.deepEqual(sentHomes(r), ['8', '9', undefined, '10']);
  r.sends[3].answer.resolve({ ...noneLeft });
  r.sends[0].answer.resolve({ ...noneLeft });
  await third;
});

test('after this page\'s Out lands, a Take of a cue without a field leaves the round before no base for it, on either road', async () => {
  for (const fast of [true, false]) {
    const s1 = graphicCue('s1', 'Score', { home: '7', away: '4' });
    const s2 = graphicCue('s2', 'Score', { home: '0' });
    const r = rig({ seed: false, liveCue: { Score: 's1' }, aired: { Score: { home: '7', away: '4' } } });
    const road = roads(r);
    road.fast = fast;
    const view = () => liveSelection('Score', [s1, s2], r.liveCue());
    const plus = r.verbs.bump(view(), 'away', 1);
    await settle();
    r.sends[0].answer.resolve({ ...noneLeft });
    await plus;
    const off = r.verbs.out(view());
    await settle();
    r.sends[1].answer.resolve({ ...noneLeft });
    await off;
    const taking = r.verbs.take(s2);
    await settle();
    r.sends[2].answer.resolve({ ...noneLeft });
    await taking;
    assert.equal(r.liveCue().Score, 's2');
    // On the slow road this page's record still holds s1's 4 until the rows come back; heard, the
    // Out empties it.
    if (!fast) for (const n of [0, 1, 2]) hearRows(r, r.sends[n].batches[0]);
    const next = r.verbs.bump(view(), 'away', 1);
    await settle();
    assert.equal(r.sends[3].batches[0][0].msg.data.away, '1', fast ? 'fast' : 'slow');
    r.sends[3].answer.resolve({ ...noneLeft });
    await next;
  }
});

test('a live press answers what it came to, for a panel key: accepted, overtaken, refused stale, unanswered or failed (E6.1)', async () => {
  const cases = [
    [(h) => h.resolve({ ...noneLeft }), { outcome: 'accepted' }],
    [(h) => h.resolve({ ...noneLeft, superseded: ['Score'] }), { outcome: 'refused', note: 'A later press replaced it.' }],
    [(h) => h.reject(Object.assign(new Error('another screen moved it'), { stale: true })), 'refused'],
    [(h) => h.reject(Object.assign(new Error('no answer'), { unanswered: true })), 'unknown'],
    [(h) => h.reject(new Error('down')), 'failed'],
  ];
  for (const press of ['event', 'bump']) {
    for (const [answer, want] of cases) {
      const banner = graphicCue('b1', 'Score', { home: '7' });
      const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
      const view = liveSelection('Score', [banner], r.liveCue());
      const pressing = press === 'bump' ? r.verbs.bump(view, 'home', 1) : r.verbs.event(view, goal);
      await settle();
      answer(r.sends[0].answer);
      const done = await pressing;
      if (typeof want === 'string') {
        assert.equal(done.outcome, want, press);
        // The reason is the note line's own sentence.
        assert.equal(done.note, r.notes.at(-1), press);
      } else assert.deepEqual(done, want, press);
    }
  }
});

test('a live press that sends nothing answers refused with the reason: off air, or another cue took the layer (E6.1)', async () => {
  for (const press of ['event', 'bump']) {
    const banner = graphicCue('b1', 'Score', { home: '7' });
    const off = rig({ seed: false });
    const offView = liveSelection('Score', [banner], {});
    assert.deepEqual(await (press === 'bump' ? off.verbs.bump(offView, 'home', 1) : off.verbs.event(offView, goal)), { outcome: 'refused', note: 'Score is off air' }, press);
    // Another cue takes the layer while the press waits behind the one before it (W1: a live
    // press waits for no save).
    const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
    const view = liveSelection('Score', [banner], r.liveCue());
    const earlier = r.verbs.event(view, { event: 'go' });
    await settle();
    const pressing = press === 'bump' ? r.verbs.bump(view, 'home', 1) : r.verbs.event(view, goal);
    await settle();
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Score: 'b2' } } }));
    r.sends[0].answer.resolve({ ...noneLeft });
    await earlier;
    assert.deepEqual(await pressing, { outcome: 'refused', note: 'Nothing sent: the cue on Score changed.' }, press);
    assert.equal(r.sends.length, 1, press);
  }
});

test('a bound press whose shared value did not move answers failed, not accepted (E6.1)', async () => {
  for (const press of ['event', 'bump']) {
    const r = rig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '2' } } });
    r.page.pressBound = async () => false;
    const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true, editingCue: graphicCue('s1', 'Score'), editingIsLive: true, airCue: graphicCue('s1', 'Score') });
    const pressing = press === 'bump' ? r.verbs.bump(view, 'home', 1) : r.verbs.event(view, goal);
    await settle();
    r.sends[0]?.answer.resolve({ ...noneLeft });
    assert.deepEqual(await pressing, { outcome: 'failed', note: 'The shared value did not move' }, press);
  }
});

test('a step on a layer airing a cue this page does not hold says so, not off air (E6.1)', async () => {
  const r = rig({ seed: false, liveCue: { Score: 'elsewhere' } });
  const view = liveSelection('Score', [], r.liveCue());
  assert.deepEqual(await r.verbs.bump(view, 'home', 1), { outcome: 'refused', note: 'The cue on Score is not one this page holds' });
});

test('a panel press on a layer airing a cue this page cannot see is held to the cue its key named (E6.1, L1 AC-8)', async () => {
  // The key was drawn while `unseen` aired; another cue this page cannot see took the layer since.
  const r = rig({ seed: false, liveCue: { Score: 'other' } });
  const view = liveSelection('Score', [], r.liveCue());
  assert.equal(view.airCue, null);
  assert.deepEqual(await r.verbs.event(view, { event: 'go' }, 'unseen'), { outcome: 'refused', note: 'Nothing sent: the cue on Score changed.' });
  assert.equal(r.sends.length, 0);
  // The cue it named is the one on the layer: the press goes.
  const going = r.verbs.event(view, { event: 'go' }, 'other');
  await settle();
  assert.equal(r.sends.length, 1);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await going, { outcome: 'accepted' });
  // Named, and replaced while it waits behind the press before it: refused after the wait.
  const held = rig({ seed: false, liveCue: { Score: 'other' } });
  const before = held.verbs.event(liveSelection('Score', [], held.liveCue()), { event: 'go' }, 'other');
  await settle();
  const waiting = held.verbs.event(liveSelection('Score', [], held.liveCue()), { event: 'go' }, 'other');
  await settle();
  held.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Score: 'third' } } }));
  held.sends[0].answer.resolve({ ...noneLeft });
  await before;
  assert.deepEqual(await waiting, { outcome: 'refused', note: 'Nothing sent: the cue on Score changed.' });
  assert.equal(held.sends.length, 1);
});

test('a press whose selection and key name different cues goes nowhere, whichever is on the layer (E6.1)', async () => {
  for (const [drawn, named, onLayer] of [['b2', 'b1', 'b2'], ['b1', 'b2', 'b2']]) {
    const cue = graphicCue(drawn, 'Score', { home: '7' });
    const r = rig({ seed: false, liveCue: { Score: onLayer } });
    const view = { ...liveSelection('Score', [cue], { Score: drawn }), selectedLayerLive: true };
    assert.deepEqual(await r.verbs.event(view, { event: 'go' }, named), { outcome: 'refused', note: 'Nothing sent: the cue on Score changed.' }, `${drawn}/${named}`);
    assert.equal(r.sends.length, 0, `${drawn}/${named}`);
  }
});

// ── Typed actions (E2.1) ─────────────────────────────────────────────────────────────────────────

test('a foreign action press carries the live cue\'s typed arguments in the action envelope, after the wait; refused, nothing goes', async () => {
  const typed = { v: 1, kind: 'action', standard: OGRAF_STANDARD.commit, schema: 'h', action: 'highlight', args: { team: 2, pulse: { fast: true } } };
  const cue = graphicCue('t1', 'Score', { f0: 'text' }, { typed: { v: 1, kind: 'values', standard: OGRAF_STANDARD.commit, schema: 's', values: {} } });
  const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue: cue });
  const r = rig({ typedActions: { 't1:highlight': { status: 'ok', typed } }, typedAiring: ['Score'] });
  // A native press on a layer airing typed data still sends nothing; the declared action goes.
  await r.verbs.event(view, { event: 'goal' });
  assert.equal(r.sends.length, 0);
  const pressing = r.verbs.event(view, { event: 'highlight', label: 'Highlight a team', typed: true });
  await settle();
  assert.deepEqual(r.log.filter(([k]) => k === 'flush' || k === 'send'), [['flush'], ['send', 'Score:event']]);
  assert.deepEqual(r.sends[0].batches[0][0].msg, { t: 'event', event: 'highlight', typed });
  assert.equal(typeof r.sends[0].batches[0][0].msg.typed.args.team, 'number');
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await pressing, { outcome: 'accepted' });
  // Arguments that do not fit: nothing is sent, and the note says where.
  const no = rig({ typedActions: { 't1:highlight': { status: 'refused', reason: 'Highlight a team: colour not a #rrggbbaa colour.' } } });
  const done = await no.verbs.event(view, { event: 'highlight', label: 'Highlight a team', typed: true });
  assert.equal(no.sends.length, 0);
  assert.equal(done.outcome, 'refused');
  assert.deepEqual(no.notes, ['T1: Highlight a team: colour not a #rrggbbaa colour.']);
  // A page that sends no typed action refuses it rather than sending a native event in its place.
  const plain = rig();
  assert.equal((await plain.verbs.event(view, { event: 'highlight', typed: true })).outcome, 'refused');
  assert.equal(plain.sends.length, 0);
  // Off air or with no cue this page holds, nothing goes.
  assert.equal((await r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: false, airCue: cue }), { event: 'highlight', typed: true })).outcome, 'refused');
  assert.equal(r.sends.length, 1);
  // A panel key's own arguments (E6.2) reach the page's send in place of the cue's, on the same
  // instance and through the same wait; a native event never takes them.
  const keyed = r.verbs.event(view, { event: 'highlight', label: 'Highlight a team', typed: true }, 't1', { team: 7 });
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.typed.args, { team: 7 });
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.deepEqual(await keyed, { outcome: 'accepted' });
  assert.equal((await r.verbs.event(view, { event: 'highlight', typed: true }, 't0', { team: 7 })).outcome, 'refused');
  assert.equal(r.sends.length, 2);
});

// ── Typed actions on the program instance (E2.2, L1) ────────────────────────────────────────────

test('a pinned block\'s declared action sends the on-air cue\'s arguments while another cue of the graphic is edited, and is refused when that instance is replaced mid-wait', async () => {
  const typed = (n) => ({ v: 1, kind: 'action', standard: OGRAF_STANDARD.commit, schema: 'h', action: 'highlight', args: { team: n } });
  const live = graphicCue('t1', 'Score');
  const staged = graphicCue('t2', 'Score');
  const button = { event: 'highlight', label: 'Highlight a team', typed: true };
  const r = rig({ seed: false, flushHeld: true, liveCue: { Score: 't1' }, typedActions: { 't1:highlight': { status: 'ok', typed: typed(1) }, 't2:highlight': { status: 'ok', typed: typed(2) } } });
  // The pinned block's selection is the graphic's on-air cue, never the cue being edited.
  const pinned = liveSelection('Score', [live, staged], r.liveCue());
  assert.equal(pinned.airCue.id, 't1');
  const pressing = r.verbs.event(pinned, button);
  await settle();
  r.flushes[0].resolve();
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg, { t: 'event', event: 'highlight', typed: typed(1) }, 'the on-air cue\'s arguments, never the staged cue\'s');
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await pressing, { outcome: 'accepted' });

  // The instance is replaced (a Take of t2) while the press waits for the save: nothing goes,
  // neither cue's arguments, and the press says so.
  const again = r.verbs.event(liveSelection('Score', [live, staged], r.liveCue()), button);
  await settle();
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Score: 't2' } } }));
  r.flushes[1].resolve();
  assert.deepEqual(await again, { outcome: 'refused', note: 'Nothing sent: the cue on Score changed.' });
  assert.equal(r.sends.length, 1);

  // Pressed on the new instance, its own arguments go.
  const third = r.verbs.event(liveSelection('Score', [live, staged], r.liveCue()), button);
  await settle();
  r.flushes[2].resolve();
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.typed, typed(2));
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.deepEqual(await third, { outcome: 'accepted' });
});

test('a declared action whose send is taken by a later press, refused as stale, or unanswered never reads as accepted (E2.2, AC-3)', async () => {
  const typed = { v: 1, kind: 'action', standard: OGRAF_STANDARD.commit, schema: 'h', action: 'highlight', args: {} };
  const cue = graphicCue('t1', 'Score');
  const button = { event: 'highlight', typed: true };
  const outcomes = [];
  for (const answer of [{ resolve: { ...noneLeft, superseded: ['Score'] } }, { reject: { stale: true } }, { reject: { unread: true } }, { reject: new Error('network') }]) {
    const r = rig({ seed: false, liveCue: { Score: 't1' }, typedActions: { 't1:highlight': { status: 'ok', typed } } });
    const pressing = r.verbs.event(liveSelection('Score', [cue], r.liveCue()), button);
    await settle();
    if (answer.resolve) r.sends[0].answer.resolve(answer.resolve);
    else r.sends[0].answer.reject(answer.reject);
    outcomes.push((await pressing).outcome);
  }
  assert.deepEqual(outcomes, ['refused', 'refused', 'unknown', 'failed']);
});

// ── Cross-feature cases (docs/work-specs/playout-expanded-acceptance/spec.md E8.1a, AC-2) ───────
// Features that each have their own rows above, pressed together as a show uses them: a pinned
// block (L1) on an imported OGraf package (E3) and on a graphic bound to a source (C1), a source
// moving an adjusted cue (L2.1), a pinned press on an adjusted graphic, and a production look sent
// over a pinned press (L2.3). The fold half of the look and typeface cases is in
// scripts/cue-adjust.test.mjs's section of the same name.

const { createProductionDataSession } = await import('../src/control/productionDataSession.ts');
const { resolveBindings } = await import('../src/model/productionData.ts');
const { rememberAired } = await import('../src/control/airState.ts');
const { takeCueItems: takeItems } = await import('../src/control/cueItems.ts');

/** The page's own copy of what landed (airState.ts `claimAndApply` remembers every program item). */
const landedHere = (r, sent) => r.session.apply((parts) => ({ ...parts, air: rememberAired(parts.air, sent.batches.flat()) }));
/** A local production's tree on the rig's session, its changes dispatched through the verbs as the
 *  page dispatches them (ProductionPage.tsx `dataSession.dispatch(…, runVerb)`). */
function treeOn(r, local, bindings) {
  const data = createProductionDataSession(r.session, {
    backendConfigured: false,
    loadLiveData: () => local,
    saveLiveData: () => {},
    onStorage: () => () => {},
    note: () => {},
  });
  data.published(null);
  const resolved = () => resolveBindings(r.session.data.get().liveData, bindings);
  r.page.boundFields = (graphic) => bindings[graphic] ?? {};
  r.page.boundNow = (graphic) => ({ ...(resolved()[graphic] ?? {}) });
  r.page.resolvedOf = (graphic) => resolved()[graphic] ?? {};
  r.page.pressBound = async (presses) => {
    r.log.push(['press', presses.map((q) => ('by' in q ? `${q.path}+${q.by}` : `${q.path}=${q.text}`)).join(',')]);
    return data.pressBound(presses);
  };
  const dispatch = () => data.dispatch(resolved(), r.session.data.get().liveData, r.verbs.run);
  return { data, dispatch };
}

test('a pinned imported OGraf package: its block\'s action goes to the program instance with that cue\'s arguments while another cue of it is edited, its ± and native events send nothing, and its Take reads sent (E3 with L1)', async () => {
  const typed = (n) => ({ v: 1, kind: 'action', standard: OGRAF_STANDARD.commit, schema: 'h', action: 'mark', args: { n } });
  const onAir = graphicCue('k1', 'Board');
  const edited = graphicCue('k2', 'Board');
  const r = rig({ seed: false, liveCue: { Board: 'k1', Bug: 'b1' }, typedActions: { 'k1:mark': { status: 'ok', typed: typed(1) }, 'k2:mark': { status: 'ok', typed: typed(2) } }, typedAiring: ['Board'] });
  r.page.graphics = [{ name: 'Board' }, { name: 'Bug' }];
  r.page.answersOnOutput = (graphic) => graphic === 'Board';
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : []);
  const mark = { event: 'mark', label: 'Mark', typed: true };
  const pinned = () => liveSelection('Board', [edited, onAir], r.liveCue());
  const pressing = r.verbs.event(pinned(), mark);
  await settle();
  assert.deepEqual(r.sends[0].batches, [[{ graphic: 'Board', msg: { t: 'event', event: 'mark', typed: typed(1) } }]], 'the program instance\'s arguments, never the edited cue\'s');
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await pressing, { outcome: 'accepted' });
  // A package takes no native press: nothing goes for a ± or a machine event.
  await r.verbs.bump(pinned(), 'f0', 1);
  await r.verbs.event(pinned(), { event: 'goal' });
  assert.equal(r.sends.length, 1);
  assert.deepEqual(r.notes.filter((n) => /typed data/.test(n)), ['K1: Live controls do not reach typed data yet.', 'K1: Live controls do not reach typed data yet.']);
  // Taking the edited cue replaces the instance and the layer's other graphic, and says it was sent.
  const taking = r.verbs.takeGraphic(edited, 'Take');
  await settle();
  assert.deepEqual(r.log.filter((e) => e[0] === 'send').at(-1), ['send', 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue']);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.deepEqual(await taking, { ok: true, unconfirmed: true, note: 'Take: K2 sent to the outputs' });
  assert.deepEqual(r.liveCue(), { Board: 'k2' });
  const again = r.verbs.event(pinned(), mark);
  await settle();
  assert.deepEqual(r.sends[2].batches[0][0].msg.typed, typed(2), 'the block follows the new instance');
  r.sends[2].answer.resolve({ ...noneLeft });
  await again;
});

test('a pinned graphic bound to a source: the source moves air with an update alone, never a Take, and the block\'s ± counts from the source\'s figure into the tree (C1 with L1)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '0' });
  const staged = graphicCue('b2', 'Score', { home: '0' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '2' } } });
  const tree = treeOn(r, { match: { home: 2 } }, { Score: { home: 'match.home' } });
  tree.dispatch();
  assert.equal(r.sends.length, 1, 'the first dispatch sets the baseline on air');
  r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  // The source reads 5.
  assert.equal(await tree.data.applySourcePatch({ match: { home: 5 } }), true);
  tree.dispatch();
  assert.deepEqual(sentAs(r.sends[1].batches), [[{ graphic: 'Score', msg: { t: 'update', data: { home: '5' } } }]], 'an update, no cue marker, entrance or event');
  r.sends[1].answer.resolve({ ...noneLeft });
  await settle();
  assert.deepEqual(r.liveCue(), { Score: 'b1' });
  assert.equal(r.moves(), 0, 'data arrival never moves the marker');
  // The pinned block's +1 while another cue of the banner is edited: the tree, from 5.
  await r.verbs.bump(liveSelection('Score', [staged, banner], r.liveCue()), 'home', 1);
  assert.deepEqual(r.log.filter(([k]) => k === 'patch' || k === 'press' || k === 'writeCue' || k === 'writeLive'), [['press', 'match.home+1']]);
  assert.equal(r.session.data.get().liveData.match.home, 6, 'counted from the source\'s figure');
  assert.equal(r.sends.length, 2, 'nothing sent from the cue');
});

test('a source moving an adjusted cue on air keeps its place and size: the update carries no appearance, and the next Update sends the whole one again (L2.1 with C1)', async () => {
  const placed = { v: 1, frame: { dx: 1270, dy: 0, s: 0.95, ox: 530, oy: 961 } };
  const cue = graphicCue('c1', 'Score', { home: '0' });
  const r = rig({ seed: false });
  r.page.appearanceOf = (c, graphic) => (c.id === 'c1' && graphic === 'Score' ? placed : undefined);
  const tree = treeOn(r, { match: { home: 2 } }, { Score: { home: 'match.home' } });
  const taking = r.verbs.take(cue);
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0]), { graphic: 'Score', msg: { t: 'update', data: { home: '2' }, appearance: placed } });
  r.sends[0].answer.resolve({ ...noneLeft });
  await taking;
  landedHere(r, r.sends[0]);
  tree.dispatch();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await settle();
  const before = r.sends.length;
  await tree.data.applySourcePatch({ match: { home: 3 } });
  tree.dispatch();
  assert.equal(r.sends.length, before + 1);
  const update = r.sends.at(-1);
  assert.deepEqual(sentAs(update.batches), [[{ graphic: 'Score', msg: { t: 'update', data: { home: '3' } } }]]);
  update.answer.resolve({ ...noneLeft });
  await settle();
  landedHere(r, update);
  assert.deepEqual(r.session.air.get().looks.Score, placed, 'the applied place and size stand');
  assert.equal(r.session.air.get().aired.Score.home, '3');
  const updating = r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Score', editingIsLive: true }));
  await settle();
  assert.deepEqual(sentAs(r.sends.at(-1).batches), [[{ graphic: 'Score', msg: { t: 'update', data: { home: '3' }, appearance: placed } }]]);
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await updating;
});

test('a pinned press on an adjusted graphic keeps the on-air cue\'s place and size and never sends the edited cue\'s (L1 with L2.1)', async () => {
  const left = { v: 1, frame: { dx: 0, dy: 0, s: 0.95, ox: 120, oy: 961 } };
  const right = { v: 1, frame: { dx: 1270, dy: 0, s: 1, ox: 530, oy: 961 } };
  const onAir = graphicCue('b1', 'Score', { home: '7', name: 'Alex' });
  const edited = graphicCue('b2', 'Score', { home: '0', name: 'Aino' });
  const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } } });
  r.page.appearanceOf = (c) => (c.id === 'b1' ? left : c.id === 'b2' ? right : undefined);
  landedHere(r, { batches: [takeItems({ id: 'b1', graphic: 'Score', values: { home: '7' }, appearance: left })] });
  const pinned = () => liveSelection('Score', [edited, onAir], r.liveCue());
  const bumping = r.verbs.bump(pinned(), 'home', 1);
  await settle();
  const firing = r.verbs.event(pinned(), { event: 'show', payload: ['name'] });
  r.sends[0].answer.resolve({ ...noneLeft });
  await bumping;
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await firing;
  assert.deepEqual(sentAs(r.sends.map((s) => s.batches)), [
    [[{ graphic: 'Score', msg: { t: 'update', data: { home: '8' } } }]],
    [[{ graphic: 'Score', msg: { t: 'event', event: 'show', payload: { name: 'Alex' } } }]],
  ]);
  for (const s of r.sends) landedHere(r, s);
  assert.deepEqual(r.session.air.get().looks.Score, left);
});

test('a production look sent over a pinned press waits behind it, goes to that graphic\'s on-air cue, and stays applied through the block\'s next press (L2.3 with L1)', async () => {
  const look = { v: 1, vars: { accent: '#ff7a00' } };
  const cues = [graphicCue('c1', 'Strap', { f0: 'Ann' }), graphicCue('c2', 'Score', { home: '1' }), graphicCue('c3', 'Score', { home: '0' })];
  const r = rig({ seed: false, liveCue: { Strap: 'c1', Score: 'c2' }, aired: { Score: { home: '1' } } });
  const read = [];
  r.page.cueById = (id) => cues.find((c) => c.id === id);
  r.page.lookAppearanceOf = (cue) => (read.push(cue.id), look);
  // The operator edits c3 while the Score block's +1 is out.
  const pinned = () => liveSelection('Score', [cues[2], cues[1]], r.liveCue());
  const bumping = r.verbs.bump(pinned(), 'home', 1);
  await settle();
  const sending = r.verbs.sendLook();
  await settle();
  assert.deepEqual(r.sends.map((s) => s.batches[0][0].graphic), ['Score', 'Strap'], 'the strap goes; the score waits behind its press');
  r.sends[0].answer.resolve({ ...noneLeft });
  await bumping;
  await settle();
  assert.deepEqual(read, ['c1', 'c2'], 'the on-air cue\'s look, never the edited cue\'s');
  assert.deepEqual(sentAs(r.sends[2].batches), [[{ graphic: 'Score', msg: { t: 'update', data: {}, appearance: look } }]]);
  r.sends[1].answer.resolve({ ...noneLeft });
  r.sends[2].answer.resolve({ ...noneLeft });
  assert.deepEqual(await sending, { of: 2, updated: 2, gone: [], changed: [], failed: [] });
  for (const s of r.sends) landedHere(r, s);
  const next = r.verbs.bump(pinned(), 'home', 1);
  await settle();
  assert.deepEqual(sentAs(r.sends[3].batches), [[{ graphic: 'Score', msg: { t: 'update', data: { home: '3' } } }]]);
  r.sends[3].answer.resolve({ ...noneLeft });
  await next;
  landedHere(r, r.sends[3]);
  assert.deepEqual(r.session.air.get().looks, { Strap: look, Score: look });
});

test('an event moving two fields bound to one path queues each field\'s own delta, and a declared set as its text (review of #2617)', async () => {
  const r = rig({ bound: { Score: { home: 'match.home', bonus: 'match.home', reset: 'match.away' } }, tree: { Score: { home: '2', bonus: '2', reset: '1' } } });
  const pressing = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true }), { event: 'big', adjust: { home: 1, bonus: 3 }, set: { reset: '0' } });
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await pressing, { outcome: 'accepted' });
  assert.deepEqual(r.log.filter(([k]) => k === 'press'), [['press', 'match.home+1,match.home+3,match.away=0']]);
});

// #2655: a press stopped before it ever left owes nothing, so PROGRAM is not left "not confirmed"
// by something no row can ever settle.
test('a press stopped before it left owes nothing and leaves nothing unconfirmed', async () => {
  const r = rig();
  const take = r.verbs.send([[{ graphic: 'A', msg: { t: 'play' } }]], 'Take');
  r.sends[0].answer.reject(Object.assign(new Error('sending stopped'), { stopped: true, items: [] }));
  assert.deepEqual(await take, { ok: false, note: 'Take failed: sending stopped' });
  assert.deepEqual(r.debtCalls.at(-1), ['failed', [], 'Take failed: sending stopped']);
  assert.deepEqual(r.log.at(-1), ['owed', false]);
});

test('a press stopped before it left that already moved this monitor is owed, with no ids a row could match', async () => {
  const r = rig();
  const take = r.verbs.send([[{ graphic: 'A', msg: { t: 'play' } }]], 'Take');
  r.sends[0].answer.reject(Object.assign(new Error('sending stopped'), { stopped: true, items: [], aired: true }));
  assert.match((await take).note, /^Take is on this monitor only/);
  assert.deepEqual(r.debtCalls.at(-1), ['failed', ['A:play'], (await take).note]);
  assert.deepEqual(r.log.at(-1), ['owed', true]);
});

// #2655 R7: an Out of this page landed while the Take before it was still ending. The Take's
// failure is already paid, so it ends quietly: no "Send it again" for what was just taken off.
test('a press a later landed press already replaced ends with no notice and owes nothing', async () => {
  const r = rig();
  r.setReplacedSince(true);
  const sent = r.verbs.send([[{ graphic: 'A', msg: { t: 'play' } }]], 'Take');
  r.sends.at(-1).answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true, aired: true }));
  assert.deepEqual(await sent, { ok: false, note: 'A later press replaced it.', replaced: true, mayHaveLanded: true });
  assert.ok(!r.debtCalls.some((c) => c[0] === 'failed'), 'nothing booked');
  // Through a verb that writes the note line: nothing is written.
  const notes = r.notes.length;
  const ran = r.verbs.run([[{ graphic: 'A', msg: { t: 'play' } }]], 'Take');
  r.sends.at(-1).answer.reject(Object.assign(new Error('the server did not answer'), { unanswered: true, aired: true }));
  assert.equal(await ran, null);
  assert.equal(r.notes.length, notes, 'the note line is left as it was');
});

test('a key another production page saved is what Reveal sends: the press waits for the pull it announced (#783)', async () => {
  const { createCueShare } = await import('../src/control/cueShare.ts');
  const airCue = graphicCue('q1', 'Score', { correctAnswer: 'B', question: 'Red planet?' });
  const r = rig();
  // The other page's save is in the server; this page holds the old key until it pulls.
  const pulled = held();
  const share = createCueShare('dashboard', {
    stage: () => null,
    pull: () => pulled.promise.then(() => { r.draft.q1 = { correctAnswer: 'C' }; return 'read'; }),
    readSince: () => false,
    mayLookAgain: () => false,
    unsaid: () => {},
    rendered: () => Promise.resolve(),
    hash: () => (r.draft.q1 ? 'with-C' : 'with-B'),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h),
    now: () => Date.now(),
  });
  r.page.shared = share.settled;
  share.heard('@share', { t: 'staged', data: { '@by': 'phone', '@rev': 'phone:1' } });
  const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue });
  const pressing = r.verbs.event(view, { event: 'judge', payload: ['correctAnswer'] });
  await settle();
  assert.equal(r.sends.length, 0, 'Reveal waits for the pull another page announced');
  pulled.resolve();
  await settle();
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'event', event: 'judge', payload: { correctAnswer: 'C' } });
  r.sends[0].answer.resolve({ ...noneLeft });
  await pressing;
  // Its own echo and a replay of a row already heard owe nothing: the next press goes at once.
  share.heard('@share', { t: 'staged', data: { '@by': 'dashboard', '@rev': 'dashboard:1' } });
  share.heard('@share', { t: 'staged', data: { '@by': 'phone', '@rev': 'phone:1' } });
  const again = r.verbs.event(view, { event: 'judge', payload: ['correctAnswer'] });
  await settle();
  assert.equal(r.sends.length, 2);
  r.sends[1].answer.resolve({ ...noneLeft });
  await again;
  share.dispose();
});

test('presses wait for another page\'s save in press order, Snap too, and the next press\'s window counts from the end of that wait (#783)', async () => {
  const airCue = graphicCue('q1', 'Score', { correctAnswer: 'B' });
  const r = rig();
  const gate = held();
  let gates = 0;
  r.page.shared = () => (gates++, gate.promise);
  const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue });
  const reveal = r.verbs.event(view, { event: 'judge', payload: ['correctAnswer'] });
  const next = r.verbs.event(view, { event: 'continue' });
  await settle();
  assert.equal(gates, 2, 'each press asks');
  assert.equal(r.sends.length, 0, 'neither goes while the pull is owed');
  // The second press's window for the first has not started: the first has not sent yet.
  assert.deepEqual(r.log.filter(([k]) => k === 'timer'), []);
  r.draft.q1 = { correctAnswer: 'C' };
  gate.resolve(true);
  await settle();
  await settle();
  assert.equal(r.sends.length, 1, 'Reveal first');
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'event', event: 'judge', payload: { correctAnswer: 'C' } });
  r.sends[0].answer.resolve({ ...noneLeft });
  await reveal;
  await settle();
  assert.equal(r.sends.length, 2, 'then the press after it');
  assert.deepEqual(r.sends[1].batches[0][0].msg, { t: 'event', event: 'continue' });
  r.sends[1].answer.resolve({ ...noneLeft });
  await next;
  assert.deepEqual(r.notes, [], 'a pull that came in time says nothing');
});

test('a press whose wait for another page\'s save gave up goes with what the page holds, and says so (#783)', async () => {
  const airCue = graphicCue('q1', 'Score', { correctAnswer: 'B' });
  const r = rig();
  r.page.shared = () => Promise.resolve(false);
  const going = r.verbs.event(sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue }), { event: 'judge', payload: ['correctAnswer'] });
  await settle();
  assert.deepEqual(sentAs(r.sends[0].batches[0][0].msg), { t: 'event', event: 'judge', payload: { correctAnswer: 'B' } });
  assert.deepEqual(r.notes, ['Score: a change saved on another page may not have arrived here, so this press used the values on this page.']);
  r.sends[0].answer.resolve({ ...noneLeft });
  await going;
});

/** A page whose Strap airs c1 as "Older", and its Update. */
function correctedRig(extra = {}) {
  const cue = graphicCue('c1', 'Strap', { f0: 'Older', f1: 'Host' });
  const r = rig({ liveCue: { Strap: 'c1' }, aired: { Strap: { f0: 'Older', f1: 'Host' } }, ...extra });
  r.page.cueById = (id) => (id === 'c1' ? cue : undefined);
  /** Another page's commands, heard and then applied, as the page does. */
  const hear = (items) => {
    r.verbs.heard(items);
    for (const { graphic, msg } of items) {
      if (msg.t === 'cue') r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { ...parts.air.liveCue, [graphic]: msg.cue } } }));
      if (msg.t === 'update') r.session.apply((parts) => ({ ...parts, air: {
        ...parts.air,
        aired: { ...parts.air.aired, [graphic]: { ...parts.air.aired[graphic], ...msg.data } },
        ...(msg.appearance ? { looks: { ...parts.air.looks, [graphic]: msg.appearance } } : {}),
        ...(msg.typed ? { typedAired: { ...parts.air.typedAired, [graphic]: msg.typed } } : {}),
      } }));
    }
  };
  return { ...r, cue, hear, update: () => r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Strap', editingIsLive: true })) };
}
const figuresSent = (r) => r.sends.map((s) => s.batches[0][0].msg.data);

test('an Update pressed after another page corrected the cue on air, before its save arrived, sends the corrected text and says so (#3990)', async () => {
  const r = correctedRig();
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' } } }]);
  r.draft.c1 = { f1: 'Guest' };
  const updating = r.update();
  await settle();
  assert.deepEqual(figuresSent(r), [{ f0: 'Corrected', f1: 'Guest' }], 'this page\'s own edit goes with it');
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  assert.deepEqual(r.notes, ['Strap: another page just corrected this cue, so the correction was kept. To change it, edit the cue here.']);
});

test('what an Update keeps is a correction of the cue on air: not a Take of another cue, a vote\'s counts, or a bound field (#3990)', async () => {
  const other = correctedRig();
  other.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Someone else' } } }, { graphic: 'Strap', msg: { t: 'play' } }, { graphic: 'Strap', msg: { t: 'cue', cue: 'c2' } }]);
  const vote = correctedRig();
  vote.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'A | 3' }, vote: VOTE } }]);
  const bound = correctedRig({ bound: { Strap: { f0: 'name' } } });
  bound.resolved.Strap = { f0: 'From the tree' };
  bound.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected' } } }]);
  for (const [r, f0] of [[other, 'Older'], [vote, 'Older'], [bound, 'From the tree']]) {
    const updating = r.update();
    await settle();
    assert.deepEqual(figuresSent(r), [{ f0, f1: 'Host' }]);
    r.sends[0].answer.resolve({ ...noneLeft });
    await updating;
    assert.deepEqual(r.notes, []);
  }
});

test('a Re-take of older text on another page is not a correction: Update puts this page\'s text back (#3990)', async () => {
  const r = correctedRig();
  const press = async () => {
    const updating = r.update();
    await settle();
    r.sends.at(-1).answer.resolve({ ...noneLeft });
    await updating;
  };
  r.draft.c1 = { f0: 'Mine' };
  await press();
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Strap: { f0: 'Mine', f1: 'Host' } } } }));
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Older', f1: 'Host' } } }, { graphic: 'Strap', msg: { t: 'play' } }, { graphic: 'Strap', msg: { t: 'cue', cue: 'c1' } }]);
  await press();
  assert.deepEqual(figuresSent(r).map((d) => d.f0), ['Mine', 'Mine']);
  assert.deepEqual(r.notes, []);
});

test('a live button\'s figure from another page is kept, back to an earlier one too; what its event only read is not (#4168)', async () => {
  const goal = correctedRig();
  goal.page.eventMoves = (graphic, event) => (graphic === 'Strap' && event === 'goalA' ? ['f1'] : []);
  const air = (values) => goal.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Strap: { ...parts.air.aired.Strap, ...values } } } }));
  // Another page scores, takes the goal back, and both of its saves arrive here.
  goal.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f1: '1' } } }]);
  goal.cue.values = { f0: 'Older', f1: '1' };
  goal.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f1: '0' } } }]);
  goal.cue.values = { f0: 'Older', f1: '0' };
  // Scored again, with a field its event only reads: that page's older copy of this cue's text.
  goal.draft.c1 = { f0: 'Mine' };
  let updating = goal.update();
  await settle();
  goal.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  goal.cue.values = { f0: 'Mine', f1: '0' };
  air({ f0: 'Mine' });
  goal.hear([{ graphic: 'Strap', msg: { t: 'event', event: 'goalA', payload: { f1: '1', f0: 'Older' } } }]);
  air({ f0: 'Older', f1: '1' });
  updating = goal.update();
  await settle();
  assert.deepEqual(figuresSent(goal)[1], { f0: 'Mine', f1: '1' });
  goal.sends[1].answer.resolve({ ...noneLeft });
  await updating;
});

test('a Reset on another page is kept over an earlier figure; a vote\'s own figure, an unknown event and a field typed here are not (#4168)', async () => {
  const pressed = async ({ typed, event = 'reset', votes = [] } = {}) => {
    const r = correctedRig({ aired: { Strap: { f0: 'Older', f1: '0' } }, voteFigures: { Strap: votes } });
    r.page.eventMoves = (_graphic, name) => (name === 'reset' ? ['f1'] : []);
    r.cue.values = { f0: 'Older', f1: '0' };
    r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f1: '3' } } }]);
    r.cue.values = { f0: 'Older', f1: '3' };
    if (typed) {
      r.page.savedValues = () => r.cue.values;
      r.draft.c1 = { f1: typed };
      r.session.apply((parts) => ({ ...parts, draft: { cueId: 'c1', label: 'C1', note: '', values: { f0: 'Older', f1: typed } } }));
    }
    r.verbs.heard([{ graphic: 'Strap', msg: { t: 'event', event, payload: { f1: '0' } } }]);
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Strap: { f0: 'Older', f1: '0' } } } }));
    const updating = r.update();
    await settle();
    r.sends[0].answer.resolve({ ...noneLeft });
    await updating;
    return figuresSent(r)[0].f1;
  };
  assert.equal(await pressed(), '0');
  assert.equal(await pressed({ votes: ['f1'] }), '3');
  assert.equal(await pressed({ event: 'elsewhere' }), '3');
  assert.equal(await pressed({ typed: '7' }), '7');
});

test('two goals for one team: the merge keeps the later one, and no other field of the cue answers from air (#4187)', async () => {
  const { answerFromAir, mergeTeamShow } = await import('../src/model/teamShowMerge.ts');
  const scored = ({ bound = {}, votes = [] } = {}) => {
    const r = correctedRig({ aired: { Strap: { f0: 'Guest', f1: '6' } }, voteFigures: { Strap: votes }, bound });
    r.page.eventMoves = (_graphic, name) => (name === 'goal' ? ['f1'] : []);
    r.cue.values = { f0: 'Guest', f1: '6' };
    const air = (values) => r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Strap: { ...parts.air.aired.Strap, ...values } } } }));
    for (const f1 of ['7', '8']) {
      r.verbs.heard([{ graphic: 'Strap', msg: { t: 'event', event: 'goal', payload: { f1 } } }]);
      air({ f1 });
    }
    return { r, air };
  };
  const rundown = (values) => ({ id: 'show', name: 'Show', graphics: [], cues: [{ id: 'c1', sourceId: 'g1', label: 'C1', values }] });
  const base = rundown({ f0: 'Guest', f1: '6' });
  const merged = (r, ours, theirs) => {
    const stop = answerFromAir('show', r.verbs.airedFirst);
    try {
      const { doc, lost } = mergeTeamShow(base, rundown(ours), rundown(theirs), '2026-12-24T00:00:00.000Z');
      return [doc.cues[0].values, lost.length];
    } finally {
      stop();
    }
  };
  const { r, air } = scored();
  const [seven, eight] = [{ f0: 'Guest', f1: '7' }, { f0: 'Guest', f1: '8' }];
  assert.deepEqual(merged(r, eight, seven), [eight, 0]);
  assert.deepEqual(merged(r, seven, eight), [eight, 0]);
  // A vote's figures and the live tree's are not the cue's to settle: theirs stands, and is named.
  assert.deepEqual(merged(scored({ votes: ['f1'] }).r, eight, seven), [seven, 1]);
  assert.deepEqual(merged(scored({ bound: { Strap: { f1: 'match.home' } } }).r, eight, seven), [seven, 1]);
  // Two guests aired by Updates: one person's whole text stands, never a name over another's title.
  for (const f0 of ['Ann', 'Bob']) {
    r.verbs.heard([{ graphic: 'Strap', msg: { t: 'update', data: { f0, f1: '8' } } }]);
    air({ f0 });
  }
  assert.deepEqual(merged(r, { f0: 'Bob', f1: '6' }, { f0: 'Ann', f1: '9' }), [{ f0: 'Ann', f1: '9' }, 1]);
});

test('this page\'s own ± press and Goal count beside the other page\'s, in either order (#4187)', async () => {
  const base = { f0: 'Guest', f1: '6' };
  for (const own of ['bump', 'goal']) for (const first of ['own', 'other']) {
    const r = correctedRig({ aired: { Strap: { ...base } } });
    r.page.eventMoves = (_graphic, name) => (name === 'goal' ? ['f1'] : []);
    r.cue.values = { ...base };
    const air = (f1) => r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Strap: { ...base, f1 } } } }));
    const mine = async (f1) => {
      const pressing = own === 'bump'
        ? r.verbs.bump(sel({ editingCue: r.cue, selectedGraphic: 'Strap', editingIsLive: true }), 'f1', 1)
        : r.verbs.event(sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue: r.cue }), { event: 'goal', adjust: { f1: 1 } });
      await settle();
      air(f1);
      r.sends[0].answer.resolve({ ...noneLeft });
      await pressing;
    };
    const other = (f1) => {
      r.verbs.heard([{ graphic: 'Strap', msg: { t: 'update', data: { f1 } } }]);
      air(f1);
    };
    if (first === 'own') {
      await mine('7');
      other('8');
    } else {
      other('7');
      await mine('8');
    }
    assert.equal(r.verbs.airedFirst('c1', 'f1', '6', '8', '7'), 'ours', `${own}, ${first} first`);
    assert.equal(r.verbs.airedFirst('c1', 'f1', '6', '7', '8'), 'theirs', `${own}, ${first} first`);
  }
});

test('typing goes through the draft: a refused Update keeps its claim on what was typed, over a correction heard since (#3990)', async () => {
  const r = correctedRig();
  r.page.savedValues = () => ({ f0: 'Older', f1: 'Host' });
  r.draft.c1 = { f0: 'Mine' };
  r.session.apply((parts) => ({ ...parts, draft: { cueId: 'c1', label: 'C1', note: '', values: { f0: 'Mine', f1: 'Host' } } }));
  const refused = r.update();
  await settle();
  // The page applies its own press at once, before the answer.
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Strap: { f0: 'Mine', f1: 'Host' } } } }));
  r.sends[0].answer.reject(Object.assign(new Error('stale'), { stale: true, graphics: ['Strap'] }));
  await refused;
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected' } } }]);
  const again = r.update();
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await again;
  assert.deepEqual(figuresSent(r).map((d) => d.f0), ['Mine', 'Mine']);
});

test('an Update after a correction whose save never came sends this page\'s text and says so (#3990)', async () => {
  let clock = 0;
  const r = correctedRig({ ioWith: { now: () => clock } });
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected' } } }]);
  clock = 60_000;
  const updating = r.update();
  await settle();
  assert.deepEqual(figuresSent(r), [{ f0: 'Older', f1: 'Host' }]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  assert.deepEqual(r.notes, ["Strap: another page's correction was never saved to this page, so what is shown here was sent."]);
});

const KEPT_NOTE = 'Strap: another page just corrected this cue, so the correction was kept. To change it, edit the cue here.';
/** A press answered by the server: the update it sent. */
async function pressSent(r, press) {
  const going = press();
  await settle();
  const send = r.sends.at(-1);
  send.answer.resolve({ ...noneLeft });
  await going;
  return send.batches.flat().map((item) => item.msg).find((msg) => msg.t === 'update');
}

test('a Re-take right after another page\'s correction sends the corrected text at once and says so; without one it sends this page\'s (#3998)', async () => {
  const r = correctedRig();
  r.page.shared = () => new Promise(() => {});
  assert.deepEqual((await pressSent(r, () => r.verbs.take(r.cue))).data, { f0: 'Older', f1: 'Host' });
  assert.deepEqual(r.notes.filter((n) => n === KEPT_NOTE), []);
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' } } }]);
  assert.deepEqual((await pressSent(r, () => r.verbs.take(r.cue))).data, { f0: 'Corrected', f1: 'Host' });
  assert.ok(r.notes.includes(KEPT_NOTE));
});

test('a Snap and a live button read the corrected text; a vote\'s own figures go as this page holds them (#3998)', async () => {
  const view = (r) => sel({ selectedGraphic: 'Strap', selectedLayerLive: true, airCue: r.cue });
  const correct = (r) => r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' } } }]);
  const snap = correctedRig();
  correct(snap);
  assert.deepEqual((await pressSent(snap, () => snap.verbs.snap(view(snap), null))).data, { f0: 'Corrected', f1: 'Host' });
  assert.deepEqual(snap.notes, [KEPT_NOTE]);

  const button = correctedRig({ voteFigures: { Strap: ['f1'] } });
  button.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: '3' } } }]);
  const pressing = button.verbs.event(view(button), { event: 'reveal', payload: ['f0'] });
  await settle();
  const sent = button.sends[0].batches.flat().map((item) => item.msg);
  assert.deepEqual(sent.find((msg) => msg.t === 'event').payload, { f0: 'Corrected' });
  assert.deepEqual(sent.find((msg) => msg.t === 'update').data, { f1: 'Host' }, 'the final count this page holds');
  button.sends[0].answer.resolve({ ...noneLeft });
  await pressing;
});

test('a place, size or style another page just corrected stays on air, until it is changed here (#3998)', async () => {
  const theirs = { v: 1, frame: { dx: 0, dy: -20, s: 1, ox: 100, oy: 50 } };
  const mine = { v: 1, frame: { dx: 30, dy: 0, s: 1, ox: 0, oy: 0 } };
  const looked = () => {
    const r = correctedRig();
    r.look = { v: 1 };
    r.page.takeAppearanceOf = () => ({ appearance: r.look });
    r.page.appearanceOf = () => r.look;
    r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Older', f1: 'Host' }, appearance: theirs } }]);
    return r;
  };
  for (const press of [(r) => r.update(), (r) => r.verbs.take(r.cue)]) {
    const r = looked();
    assert.deepEqual((await pressSent(r, () => press(r))).appearance, theirs);
    assert.ok(r.notes.includes(KEPT_NOTE));
  }
  const edited = looked();
  edited.look = mine;
  const cue = (adjust) => ({ cues: [{ ...edited.cue, adjust }], graphics: [] });
  edited.verbs.cuesEdited(cue(undefined), cue({ v: 1, x: 30 }));
  assert.deepEqual((await pressSent(edited, () => edited.verbs.take(edited.cue))).appearance, mine);
  // A style changed here leaves the place another page corrected, and a graphic's default its own cues do not follow.
  const styled = looked();
  styled.look = { v: 1, vars: { accent: '#f00' } };
  styled.verbs.looksEdited([styled.cue]);
  assert.deepEqual((await pressSent(styled, () => styled.update())).appearance, { ...theirs, vars: { accent: '#f00' } });
  // The look's logo is part of its style (#4758).
  const marked = looked();
  marked.look = { v: 1, logo: { field: 'f1', src: 'images/look/a/mark.png' } };
  marked.verbs.looksEdited([marked.cue]);
  assert.deepEqual((await pressSent(marked, () => marked.update())).appearance.logo, marked.look.logo);
  // An output's own word for the logo it stands in with is never sent (#4824).
  const waiting = looked();
  waiting.look = { v: 1, vars: { accent: '#f00' }, logo: marked.look.logo };
  waiting.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Older', f1: 'Host' }, appearance: { ...theirs, logo: { ...marked.look.logo, was: 'images/look/b/mark.png' } } } }]);
  const kept = (await pressSent(waiting, () => waiting.update())).appearance;
  assert.deepEqual(kept.logo, marked.look.logo);
  const exception = looked();
  const record = (x) => ({ cues: [{ ...exception.cue, adjust: { v: 1, x: 5 } }], graphics: [{ id: 'g-Strap', adjust: { v: 1, x } }] });
  exception.verbs.cuesEdited(record(1), record(2));
  assert.deepEqual((await pressSent(exception, () => exception.update())).appearance, theirs);
});

test('a preset placed against text this page does not hold yet goes as it is on air (#3998)', async () => {
  const from = { place: 'top', x: 0, y: 0, scale: 1, anchor: null, frame: { width: 1920, height: 1080 }, stage: { width: 1920, height: 1080 } };
  const at = (dx, extra = {}) => ({ v: 1, frame: { dx, dy: 0, s: 1, ox: 0, oy: 0 }, from: { ...from, ...extra } });
  const r = correctedRig();
  r.page.takeAppearanceOf = () => ({ appearance: at(5) });
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'A much longer name', f1: 'Host' }, appearance: at(-40, { design: 'd1' }) } }]);
  const sent = await pressSent(r, () => r.verbs.take(r.cue));
  assert.equal(sent.data.f0, 'A much longer name');
  assert.equal(sent.appearance.frame.dx, -40);
  assert.equal(sent.place, undefined, 'the place on air is of this very text: no output holds the Take to measure it');

  // A text of this page's own beside the corrected one: the place on air is not of these values.
  const wider = correctedRig();
  wider.page.takeAppearanceOf = () => ({ appearance: at(5) });
  wider.page.appearanceOf = () => at(9);
  wider.draft.c1 = { f1: 'A much longer title' };
  wider.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' }, appearance: at(-40) } }]);
  const taken = await pressSent(wider, () => wider.verbs.take(wider.cue));
  assert.equal(taken.appearance.frame.dx, 5);
  assert.deepEqual(taken.place, from);
  // Another preset picked here, for the corrected text: never as measured for the older one.
  const moved = correctedRig();
  moved.page.takeAppearanceOf = () => ({ appearance: at(5, { place: 'bottom' }) });
  moved.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'A much longer name', f1: 'Host' }, appearance: at(-40) } }]);
  moved.verbs.cuesEdited({ cues: [moved.cue], graphics: [] }, { cues: [{ ...moved.cue, adjust: { v: 1, place: 'bc' } }], graphics: [] });
  assert.deepEqual((await pressSent(moved, () => moved.verbs.take(moved.cue))).place, { ...from, place: 'bottom' });
  const updated = correctedRig();
  updated.page.takeAppearanceOf = () => ({ appearance: at(5) });
  updated.page.appearanceOf = () => at(9);
  updated.draft.c1 = { f1: 'A much longer title' };
  updated.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' }, appearance: at(-40) } }]);
  assert.equal((await pressSent(updated, () => updated.update())).appearance.frame.dx, 9, 'as this page measured it');
});

test('a typed OGraf value another page just corrected stays on air, beside this page\'s own other values (#3998)', async () => {
  const typed = (values, schema = 's1') => ({ v: 1, kind: 'values', standard: OGRAF_STANDARD.commit, schema, values });
  const typedRig = () => {
    const own = typed({ name: 'Anna', score: 2 });
    const r = correctedRig({ typedSends: { c1: { status: 'ok', typed: own } } });
    r.cue.typed = own;
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, typedAired: { Strap: own } } }));
    return r;
  };
  for (const press of [(r) => r.update(), (r) => r.verbs.take(r.cue)]) {
    const r = typedRig();
    r.hear([{ graphic: 'Strap', msg: { t: 'update', data: {}, typed: typed({ name: 'Anna', score: 7 }) } }]);
    assert.deepEqual((await pressSent(r, () => press(r))).typed.values, { name: 'Anna', score: 7 });
    assert.ok(r.notes.includes(KEPT_NOTE));
  }
  const cleared = typedRig();
  cleared.hear([{ graphic: 'Strap', msg: { t: 'update', data: {}, typed: typed({ name: 'Bea', note: 'new' }) } }]);
  assert.deepEqual((await pressSent(cleared, () => cleared.verbs.take(cleared.cue))).typed.values, { name: 'Bea', note: 'new' }, 'one cleared and one added');
  const emptied = typedRig();
  emptied.hear([{ graphic: 'Strap', msg: { t: 'update', data: {}, typed: typed({}) } }]);
  assert.deepEqual((await pressSent(emptied, () => emptied.verbs.take(emptied.cue))).typed.values, {}, 'every value cleared');
  const other = typedRig();
  other.hear([{ graphic: 'Strap', msg: { t: 'update', data: {}, typed: typed({ name: 'Anna', score: 7 }, 's2') } }]);
  assert.deepEqual((await pressSent(other, () => other.update())).typed.values, { name: 'Anna', score: 2 }, 'another schema\'s value is not this cue\'s');
});

test('another page\'s fresh Take of a corrected cue is kept, and so is a correction through an Out and a Take here (#3998)', async () => {
  const fresh = correctedRig({ liveCue: {}, aired: {} });
  fresh.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' } } }, { graphic: 'Strap', msg: { t: 'play' } }, { graphic: 'Strap', msg: { t: 'cue', cue: 'c1' } }]);
  assert.equal((await pressSent(fresh, () => fresh.update())).data.f0, 'Corrected');
  const byRow = correctedRig({ liveCue: {}, aired: {} });
  for (const msg of [{ t: 'update', data: { f0: 'Corrected', f1: 'Host' } }, { t: 'play' }, { t: 'cue', cue: 'c1' }]) byRow.hear([{ graphic: 'Strap', msg }]);
  assert.equal((await pressSent(byRow, () => byRow.update())).data.f0, 'Corrected', 'as the log hands it over');
  const off = correctedRig();
  off.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' } } }]);
  const out = off.verbs.takeOff('Strap');
  await settle();
  off.sends.at(-1).answer.resolve({ ...noneLeft });
  await out;
  assert.equal((await pressSent(off, () => off.verbs.take(off.cue))).data.f0, 'Corrected');
});

test('a figure another page moved by itself is kept, back to an earlier one too (#3998)', async () => {
  const r = correctedRig();
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: '1' } } }]);
  r.draft.c1 = { f0: '1' };
  r.verbs.cuesRead([r.cue]);
  r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Older' } } }]);
  assert.equal((await pressSent(r, () => r.verbs.take(r.cue))).data.f0, 'Older');
});

test('an Update waits for a save another page announced, and goes without it, saying so, when the wait gives up (#3990)', async () => {
  const r = correctedRig();
  const gate = held();
  r.page.shared = () => gate.promise;
  const updating = r.update();
  await settle();
  assert.equal(r.sends.length, 0);
  r.draft.c1 = { f0: 'Saved elsewhere' };
  gate.resolve(true);
  await settle();
  assert.deepEqual(figuresSent(r), [{ f0: 'Saved elsewhere', f1: 'Host' }]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await updating;
  assert.deepEqual(r.notes, []);

  const gone = correctedRig();
  gone.page.shared = () => Promise.resolve(false);
  const going = gone.update();
  await settle();
  assert.deepEqual(figuresSent(gone), [{ f0: 'Older', f1: 'Host' }]);
  assert.deepEqual(gone.notes, ['Strap: a change saved on another page may not have arrived here, so this press used the values on this page.']);
  gone.sends[0].answer.resolve({ ...noneLeft });
  await going;
});

test('an Out pressed while an Update waits for another page\'s save goes at once, and the Update sends nothing after it (#3990)', async () => {
  const r = correctedRig();
  const gate = held();
  r.page.shared = () => gate.promise;
  const updating = r.update();
  const out = r.verbs.takeOff('Strap');
  await settle();
  assert.deepEqual(r.sends.map((s) => s.batches[0].map((i) => i.msg.t)), [['stop', 'cue']]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await out;
  gate.resolve(true);
  await updating;
  assert.equal(r.sends.length, 1);
  assert.deepEqual(r.notes, ['Nothing sent: the cue on Strap changed.']);
});

test("a running vote's counts go to the layer holding its cue as one fields-only update, until the board is moved, and never inside a step (#3423)", async () => {
  let clock = 10_000;
  const cue = graphicCue('v1', 'Score', { f0: 'Encore?', f1: 'Yes | 0\nNo | 0', f2: '0 votes · voting open', f3: 'open' });
  const r = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1', 'f2', 'f3'] }, bound: { Score: { f2: 'vote/count' } }, ioWith: { now: () => clock } });
  r.page.cueById = (id) => (id === 'v1' ? cue : undefined);
  const going = r.verbs.followFigures('v1', { f0: 'Not a figure', f1: 'Yes | 2\nNo | 1', f2: '3 votes · voting open' }, VOTE);
  await settle();
  // Only the board's figures, and never a bound one; no event goes with it.
  assert.deepEqual(sentAs(r.sends[0].batches), [[{ graphic: 'Score', msg: { t: 'update', data: { f1: 'Yes | 2\nNo | 1' }, vote: VOTE } }]]);
  // While it is out, another reading does not queue behind it.
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 3\nNo | 1' }, VOTE), false);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal(await going, true);
  assert.deepEqual(r.notes, [], 'quiet');

  // Not on air here, or another cue on its layer: nothing is sent.
  assert.equal(await r.verbs.followFigures('v2', { f1: 'Yes | 9' }, VOTE), false);
  assert.equal(r.sends.length, 1);

  // A failed send says so to the follow, which tries again.
  const failing = r.verbs.followFigures('v1', { f1: 'Yes | 3\nNo | 1' }, VOTE);
  await settle();
  r.sends[1].answer.reject(new Error('down'));
  assert.equal(await failing, false);

  // The operator moves the board (Close voting): from then on its figures are the operator's.
  const pressing = r.verbs.event(sel({ selectedCue: cue, selectedGraphic: 'Score', selectedLayerLive: true, airCue: cue }), { event: 'close' });
  await settle();
  r.sends[2].answer.resolve({ ...noneLeft });
  await pressing;
  clock += 60_000;
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 4\nNo | 1' }, VOTE), false);
  assert.equal(r.sends.length, 3);

  // A new Take hands the figures back to the vote, once its entrance has played.
  const taking = r.verbs.take(cue);
  await settle();
  r.sends[3].answer.resolve({ ...noneLeft });
  await taking;
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 4\nNo | 1' }, VOTE), false, 'inside the entrance');
  clock += 2_000;
  const after = r.verbs.followFigures('v1', { f1: 'Yes | 4\nNo | 1' }, VOTE);
  await settle();
  assert.equal(r.sends.length, 5);
  r.sends[4].answer.resolve({ ...noneLeft });
  assert.equal(await after, true);

  // A cue with typed data is never sent native figures.
  const typed = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1'] }, typedAiring: ['Score'] });
  typed.page.cueById = () => cue;
  assert.equal(await typed.verbs.followFigures('v1', { f1: 'Yes | 1' }, VOTE), false);
  assert.equal(typed.sends.length, 0);
});

test("a page that starts sending a vote's counts never sends fewer votes than the layer was sent, by it or another screen (#3467)", async () => {
  const cue = graphicCue('v1', 'Score', { f1: 'Yes | 0\nNo | 0' });
  const r = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1'] } });
  r.page.cueById = () => cue;
  // Another operator's page sent 8 votes; its row is heard here.
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { f1: 'Yes | 5\nNo | 3' }, vote: { round: 'r1', total: 8 } } }], () => false);
  // This page takes over with a reading that started before the 8: it is not sent.
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 4\nNo | 3' }, { round: 'r1', total: 7 }), false);
  assert.equal(r.sends.length, 0);
  // The same count, or more, goes; and so does a new round's first count.
  const same = r.verbs.followFigures('v1', { f1: 'Yes | 5\nNo | 3' }, { round: 'r1', total: 8 });
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal(await same, true);
  const fresh = r.verbs.followFigures('v1', { f1: 'Yes | 1\nNo | 0' }, { round: 'r2', total: 1 });
  await settle();
  // Its own row heard back changes nothing.
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { f1: 'Yes | 1\nNo | 0' }, vote: { round: 'r2', total: 1 } } }], () => false);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal(await fresh, true);
  // Its own landed send counts too: an older reading of r2 after it is not sent.
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 0\nNo | 0' }, { round: 'r2', total: 0 }), false);
  assert.equal(r.sends.length, 2);
});

test("a vote's counts that another screen's Take replaced while they were out did not land (#4281)", async () => {
  const cue = graphicCue('v1', 'Score', { f1: 'Yes | 0\nNo | 0' });
  const r = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1'] } });
  r.page.cueById = () => cue;
  const going = r.verbs.followFigures('v1', { f1: 'Yes | 6\nNo | 0' }, { round: 'r1', total: 6 });
  await settle();
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { f0: 'Encore?', f1: 'Yes | 5\nNo | 0' } } }], () => false);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal(await going, false, 'so the next reading sends them again');
});

test("an output's own report after a Take leaves the vote's counts running, and does not delay them", async () => {
  let clock = 10_000;
  const cue = graphicCue('v1', 'Score', { f1: 'Yes | 0\nNo | 0' });
  const r = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1'] }, ioWith: { now: () => clock } });
  r.page.cueById = () => cue;
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'play' } }], () => false);
  clock += 2_000;
  // What the log carries besides presses: the output's report, typing, a ping.
  r.verbs.heard([
    { graphic: 'Score', msg: { t: 'live', data: { f1: 'Yes | 0\nNo | 0' }, state: null } },
    { graphic: 'Score', msg: { t: 'staged', data: { f1: 'Yes | 0\nNo | 0' } } },
    { graphic: 'Score', msg: { t: 'ping', id: 'p1', at: 1 } },
  ], () => false);
  const going = r.verbs.followFigures('v1', { f1: 'Yes | 1\nNo | 0' }, VOTE);
  await settle();
  assert.equal(r.sends.length, 1);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal(await going, true);
  // Continue pressed on another screen still hands the figures to the operator.
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'next' } }], () => false);
  clock += 60_000;
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 2\nNo | 0' }, VOTE), false);
});

test("a page opened after the board was moved leaves its figures to the operator, read from the log, and one that cannot read it waits (#4096)", async () => {
  const cue = graphicCue('v1', 'Score', { f1: 'Yes | 0\nNo | 0' });
  const reads = [];
  /** A page just opened onto a production on air: its own memory holds no press. */
  const opened = () => {
    let clock = 10_000;
    const r = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1'] }, ioWith: { now: () => clock, graphicLog: (...of) => { const h = held(); reads.push({ of, answer: h }); return h.promise; } } });
    r.page.cueById = () => cue;
    const follow = async () => {
      clock += 2_000;
      const going = r.verbs.followFigures('v1', { f1: 'Yes | 2\nNo | 0' }, VOTE);
      await settle();
      r.sends.at(-1)?.answer.resolve({ ...noneLeft });
      return going;
    };
    return { ...r, follow };
  };
  const row = (t) => ({ graphic: 'Score', msg: { t } });

  // Show result was pressed since the Take: asked once, held meanwhile, and nothing sent after.
  const moved = opened();
  assert.equal(await moved.follow(), false, 'held while the log is read');
  assert.equal(await moved.follow(), false);
  assert.deepEqual(reads.map((q) => q.of), [['slug-1', 'Score']], 'one read at a time');
  reads[0].answer.resolve([row('play'), row('cue'), row('event'), row('live'), row('update')]);
  await settle();
  assert.equal(await moved.follow(), false);
  assert.equal(moved.sends.length, 0);
  // The next Take hands them back, with nothing read again.
  moved.verbs.heard([row('play')], () => false);
  assert.equal(await moved.follow(), true);
  assert.equal(reads.length, 1);

  // Taken again after the result, the figures are the vote's.
  const taken = opened();
  await taken.follow();
  reads[1].answer.resolve([row('event'), row('play'), row('cue')]);
  await settle();
  assert.equal(await taken.follow(), true);

  // A read that failed says nothing of the board: held, and asked again.
  const failed = opened();
  await failed.follow();
  reads[2].answer.resolve(null);
  await settle();
  assert.equal(await failed.follow(), false);
  assert.equal(reads.length, 4);
  // A press heard while that read is out is newer than what it answers.
  failed.verbs.heard([row('next')], () => false);
  reads[3].answer.resolve([row('play')]);
  await settle();
  assert.equal(await failed.follow(), false);
  assert.equal(failed.sends.length, 0);

  // A full page holds no press: the vote's own counts in it say they were following; other rows
  // alone leave the press before them unknown, so the figures stay the operator's until a Take.
  const counts = { graphic: 'Score', msg: { t: 'update', data: { f1: 'Yes | 1\nNo | 0' }, vote: { round: 'r1', total: 1 } } };
  const long = opened();
  await long.follow();
  reads[4].answer.resolve([counts, ...Array.from({ length: 499 }, () => row('update'))]);
  await settle();
  assert.equal(await long.follow(), true);
  const busy = opened();
  await busy.follow();
  reads[5].answer.resolve(Array.from({ length: 500 }, () => row('update')));
  await settle();
  assert.equal(await busy.follow(), false);
  busy.verbs.heard([row('play')], () => false);
  assert.equal(await busy.follow(), true);
  // A short page with no press is the whole log: nothing was moved.
  const fresh = opened();
  await fresh.follow();
  reads[6].answer.resolve([row('update')]);
  await settle();
  assert.equal(await fresh.follow(), true);
});

test("a board moved or taken on another screen stops or restarts a vote's counts here, as this page's own press does (#3423 review)", async () => {
  let clock = 10_000;
  const cue = graphicCue('v1', 'Score', { f1: 'Yes | 0\nNo | 0' });
  const r = rig({ liveCue: { Score: 'v1' }, voteFigures: { Score: ['f1'] }, ioWith: { now: () => clock } });
  r.page.cueById = () => cue;
  // Show result pressed in another tab, heard here: the counts stop.
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'event', event: 'result' } }], () => false);
  clock += 60_000;
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 1\nNo | 0' }, VOTE), false);
  // One already applied here (this page's own echo) is not folded twice.
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'play' } }], () => true);
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 1\nNo | 0' }, VOTE), false);
  // A Take heard from another screen hands the figures back, after its entrance.
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'play' } }], () => false);
  assert.equal(await r.verbs.followFigures('v1', { f1: 'Yes | 1\nNo | 0' }, VOTE), false, 'inside the entrance');
  clock += 2_000;
  const going = r.verbs.followFigures('v1', { f1: 'Yes | 1\nNo | 0' }, VOTE);
  await settle();
  assert.equal(r.sends.length, 1);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal(await going, true);
});

test('unpublished, a card taken again after it cleared itself, or after an Out, stands until PROGRAM says otherwise (#4163)', async () => {
  const { monitorSaid, outputsPresent } = await import('../src/control/selfClear.ts');
  const r = rig({ published: null });
  const specs = new Map([['Strap', { group: 'main', off: 'off' }]]);
  const says = (main) => r.session.apply((parts) => ({ ...parts, air: monitorSaid(parts.air, 'Strap', { groups: { main } }, specs) }));
  r.session.apply((parts) => ({ ...parts, air: outputsPresent(parts.air, []) }));
  await r.verbs.take(graphicCue('c1', 'Strap'));
  says('enter');
  says('off');
  assert.deepEqual(r.liveCue(), {});
  await r.verbs.take(graphicCue('c1', 'Strap'));
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
  says('enter');
  says('off');
  assert.deepEqual(r.liveCue(), {});
});

// ── UNDO OF A RESET (#4201): New game puts every score to its declared figure, and Undo puts them
// back, on air and in the cue, unless something changed them since. ──
{
  const NEW_GAME = { event: 'newGame', label: 'New game', set: { home: '0', away: '0' } };
  const setIo = {
    movedKeys: (button) => [...Object.keys(button.adjust ?? {}), ...Object.keys(button.set ?? {})],
    pressSend: (button, boundMap, valueOf) => {
      const moved = { ...Object.fromEntries(Object.entries(button.adjust ?? {}).map(([k, d]) => [k, String(Number(valueOf(k) ?? 0) + d)])), ...button.set };
      return { payload: moved, fields: Object.fromEntries(Object.entries(moved).filter(([k]) => !boundMap[k])) };
    },
  };
  const cue = graphicCue('a1', 'Score', { home: '3', away: '2' });
  const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue: cue });
  const board = (over = {}) => rig({ aired: { Score: { home: '3', away: '2' } }, saved: { a1: { home: '3', away: '2' } }, ioWith: setIo, ...over });
  const press = async (r, button, answer = { ...noneLeft }) => {
    const going = r.verbs.event(view, button);
    await settle();
    r.sends.at(-1).answer.resolve(answer);
    await going;
    await settle();
  };
  const lives = (r) => r.log.filter(([k]) => k === 'writeLive').map((row) => row[2]);

  test('an Update pressed while an Undo of New game is out waits for it, and sends the scores it put back (#5362)', async () => {
    const values = { home: '3', away: '2' };
    const r = board({ liveCue: { Score: 'a1' } });
    r.page.savedValues = () => ({ ...values });
    r.page.cueView = () => ({ values: { ...values } });
    r.page.writeLive = (_id, wrote) => Object.assign(values, wrote);
    await press(r, NEW_GAME);
    assert.deepEqual(values, { home: '0', away: '0' });
    const undoing = r.verbs.undoReset();
    for (let i = 0; i < 5; i++) await settle();
    const updating = r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Score', editingIsLive: true }));
    for (let i = 0; i < 5; i++) await settle();
    assert.equal(r.sends.length, 2, 'the Update waits');
    r.sends[1].answer.resolve({ ...noneLeft });
    await undoing;
    for (let i = 0; i < 5; i++) await settle();
    assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '3', away: '2' });
    r.sends[2].answer.resolve({ ...noneLeft });
    assert.equal((await updating).outcome, 'accepted');
  });
  test('an Update after an Undo of New game that got no answer leaves the scores as they are on air (#5445)', async () => {
    const values = { home: '3', away: '2', name: 'Cup' };
    const r = board({ liveCue: { Score: 'a1' } });
    roads(r).fast = true;
    r.page.savedValues = () => ({ ...values });
    r.page.cueView = () => ({ values: { ...values } });
    r.page.writeLive = (_id, wrote) => Object.assign(values, wrote);
    await press(r, NEW_GAME);
    const undoing = r.verbs.undoReset();
    for (let i = 0; i < 5; i++) await settle();
    r.sends[1].answer.reject(NO_ANSWER());
    await undoing;
    const updating = r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Score', editingIsLive: true }));
    for (let i = 0; i < 5; i++) await settle();
    assert.deepEqual(r.sends[2].batches[0][0].msg.data, { name: 'Cup' });
    r.sends[2].answer.resolve({ ...noneLeft });
    await updating;
    // Its row is heard: the Undo did land, so the cue follows.
    hearRows(r, r.sends[1].batches[0]);
    for (let i = 0; i < 5; i++) await settle();
    assert.deepEqual(values, { home: '3', away: '2', name: 'Cup' });
  });
  test('New game, its Undo and an Update pressed before the first is answered: none waits for another\'s time limit (#5362)', async () => {
    const r = board({ liveCue: { Score: 'a1' } });
    const going = r.verbs.event(view, NEW_GAME);
    await settle();
    const undoing = r.verbs.undoReset();
    const updating = r.verbs.update(sel({ editingCue: cue, selectedGraphic: 'Score', editingIsLive: true }));
    r.sends[0].answer.resolve({ ...noneLeft });
    await going;
    for (let i = 0; i < 5; i++) await settle();
    assert.equal(r.sends.length, 2, 'the Update goes at the answer');
    r.sends[1].answer.resolve({ ...noneLeft });
    assert.equal((await updating).outcome, 'accepted');
    for (let i = 0; i < 5; i++) await settle();
    r.sends[2]?.answer.resolve({ ...noneLeft });
    await undoing;
  });

  test('Undo after New game sends the scores back and writes them into the cue, once', async () => {
    const r = board();
    assert.equal(r.verbs.undoReset(), null, 'nothing to undo before a reset');
    await press(r, NEW_GAME);
    const undoing = r.verbs.undoReset();
    await settle();
    assert.deepEqual(sentAs(r.sends[1].batches), [[{ graphic: 'Score', msg: { t: 'update', data: { home: '3', away: '2' } } }]]);
    r.sends[1].answer.resolve({ ...noneLeft });
    assert.equal((await undoing).outcome, 'accepted');
    await settle();
    assert.equal(lives(r).at(-1), '{"home":"3","away":"2"}');
    assert.equal(r.notes.at(-1), '✓ Undid: New game');
    assert.equal(r.verbs.undoReset(), null);
  });

  test('a second New game that changes nothing keeps the scores the first one replaced', async () => {
    const r = board();
    await press(r, NEW_GAME);
    await press(r, NEW_GAME);
    const undoing = r.verbs.undoReset();
    await settle();
    assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '3', away: '2' });
    r.sends[2].answer.resolve({ ...noneLeft });
    await undoing;
  });

  test('Undo leaves a score given since New game alone, and says so', async () => {
    const r = board();
    await press(r, NEW_GAME);
    await press(r, { event: 'score1', label: '+1', adjust: { home: 1 } });
    assert.equal((await r.verbs.undoReset()).outcome, 'refused');
    assert.equal(r.sends.length, 2, 'nothing is sent');
    assert.match(r.notes.at(-1), /has changed since New game/);
    assert.equal(r.verbs.undoReset(), null, 'the next Undo is the rundown\'s');
  });

  test('an Undo whose send failed can be pressed again; a refused New game leaves nothing to undo', async () => {
    const r = board();
    await press(r, NEW_GAME);
    const undoing = r.verbs.undoReset();
    await settle();
    r.sends[1].answer.reject(new Error('not a control command'));
    assert.notEqual((await undoing).outcome, 'accepted');
    assert.notEqual(r.verbs.resetAt(), null);
    const other = board();
    await press(other, NEW_GAME, { ...noneLeft, skipped: ['Score'] });
    assert.equal(other.verbs.undoReset(), null);
  });

  test('scores bound to production data go back there, and nothing is sent or written into the cue for them', async () => {
    const tree = { Score: { home: '3', away: '2' } };
    const r = board({ bound: { Score: { home: 'match.home', away: 'match.away' } }, tree });
    await press(r, NEW_GAME);
    Object.assign(tree.Score, { home: '0', away: '0' });
    const undoing = r.verbs.undoReset();
    await settle();
    assert.equal(r.sends.length, 1);
    assert.deepEqual(r.log.filter(([k]) => k === 'press').at(-1), ['press', 'match.home=3,match.away=2']);
    assert.deepEqual(lives(r), []);
    void undoing;
  });

  /** A page whose presses of the production data land when the test says, on the tree the rig reads. */
  const boundBoard = (home) => {
    const tree = { Score: { home, away: '2' } };
    const r = board({ bound: { Score: { home: 'match.home', away: 'match.away' } }, tree });
    const out = [];
    r.page.pressBound = (presses) => {
      r.log.push(['press', presses.map((q) => ('by' in q ? `${q.path}+${q.by}` : `${q.path}=${q.text}`)).join(',')]);
      const h = held();
      out.push(() => {
        for (const q of presses) {
          const key = q.path.slice('match.'.length);
          tree.Score[key] = 'by' in q ? String(Number(tree.Score[key]) + q.by) : q.text;
        }
        h.resolve(true);
      });
      return h.promise;
    };
    const land = async () => {
      out.shift()();
      await settle();
    };
    /** Press without waiting for the shared values to land. */
    const go = async (button) => {
      void r.verbs.event(view, button);
      await settle();
      r.sends.at(-1).answer.resolve({ ...noneLeft });
      await settle();
    };
    return { r, tree, land, go, pressed: () => r.log.filter(([k]) => k === 'press').map(([, what]) => what) };
  };
  const PLUS = { event: 'score1', label: '+1', adjust: { home: 1 } };

  test('Undo puts shared scores back once New game has landed in the production data', async () => {
    const { r, tree, land, go, pressed } = boundBoard('3');
    await go(NEW_GAME);
    const undoing = r.verbs.undoReset();
    await settle();
    assert.equal(pressed().length, 1, 'nothing goes while it is out');
    await land();
    assert.equal(pressed().at(-1), 'match.home=3,match.away=2');
    await land();
    assert.equal((await undoing).outcome, 'accepted');
    assert.deepEqual(tree.Score, { home: '3', away: '2' });
    assert.equal(r.notes.at(-1), '✓ Undid: New game');
  });

  test('New game pressed while a shared +1 is still out cannot be undone, whether the tree holds it or not, and Undo says so once', async () => {
    for (const heardFirst of [false, true]) {
      const { r, tree, land, go, pressed } = boundBoard('2');
      await go(PLUS);
      if (heardFirst) tree.Score.home = '3';
      await go(NEW_GAME);
      await land();
      await land();
      assert.equal((await r.verbs.undoReset()).outcome, 'refused');
      assert.match(r.notes.at(-1), /cannot be undone/);
      assert.equal(pressed().length, 2);
      assert.equal(r.verbs.undoReset(), null);
    }
  });

  test('two refused New games leave Undo to the rundown', async () => {
    const r = board();
    const going = [r.verbs.event(view, NEW_GAME), r.verbs.event(view, NEW_GAME)];
    for (const n of [0, 1]) {
      await settle();
      r.sends[n].answer.resolve({ ...noneLeft, skipped: ['Score'] });
      await going[n];
    }
    await settle();
    assert.equal(r.verbs.resetAt(), null);
  });

  test('New game, Undo, New game on a slow link ends at the zeros, and Undo still has the first scores', async () => {
    const r = board();
    const one = r.verbs.event(view, NEW_GAME);
    await settle();
    const undoing = r.verbs.undoReset();
    const two = r.verbs.event(view, NEW_GAME);
    await settle();
    r.sends[0].answer.resolve({ ...noneLeft });
    await one;
    await settle();
    r.sends[1].answer.resolve({ ...noneLeft });
    await two;
    assert.equal((await undoing).outcome, 'refused');
    assert.deepEqual(r.sends.map((send) => send.batches[0].at(-1).msg.t), ['event', 'event']);
    const later = r.verbs.undoReset();
    await settle();
    assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '3', away: '2' });
    r.sends[2].answer.resolve({ ...noneLeft });
    assert.equal((await later).outcome, 'accepted');
  });

  test('a shared +1 after New game, not landed when Undo is pressed, is never written over', async () => {
    const { r, tree, land, go } = boundBoard('3');
    await go(NEW_GAME);
    await go(PLUS);
    const undoing = r.verbs.undoReset();
    await land();
    await land();
    assert.equal((await undoing).outcome, 'refused');
    assert.deepEqual(tree.Score, { home: '1', away: '0' });
  });

  test('an Undo pressed for a refused New game never puts another graphic\'s scores on it', async () => {
    const r = board({ aired: { Score: { home: '3', away: '2' }, Second: { home: '0', away: '0' } }, saved: { a1: { home: '3', away: '2' }, b1: { home: '0', away: '0' } } });
    await press(r, NEW_GAME);
    const second = sel({ selectedGraphic: 'Second', selectedLayerLive: true, airCue: graphicCue('b1', 'Second', { home: '0', away: '0' }) });
    const written = lives(r).length;
    const going = r.verbs.event(second, NEW_GAME);
    await settle();
    const undoing = r.verbs.undoReset();
    await settle();
    r.sends[1].answer.resolve({ ...noneLeft, skipped: ['Second'] });
    await going;
    await settle();
    assert.equal(r.sends.length, 2, 'nothing goes to the second graphic');
    assert.equal((await undoing).outcome, 'refused');
    assert.equal(lives(r).length, written);
    const next = r.verbs.undoReset();
    await settle();
    assert.equal(r.sends[2].batches[0][0].graphic, 'Score');
    r.sends[2].answer.resolve({ ...noneLeft });
    assert.equal((await next).outcome, 'accepted');
  });

  test('Undo pressed before New game is answered belongs to New game, and a refused New game leaves nothing', async () => {
    for (const skipped of [[], ['Score']]) {
      const r = board();
      const going = r.verbs.event(view, NEW_GAME);
      await settle();
      assert.notEqual(r.verbs.resetAt(), null, 'known from the press on');
      const undoing = r.verbs.undoReset();
      await settle();
      assert.equal(r.sends.length, 1);
      r.sends[0].answer.resolve({ ...noneLeft, skipped });
      await going;
      await settle();
      if (skipped.length > 0) {
        assert.equal((await undoing).outcome, 'refused');
        assert.equal(r.sends.length, 1);
        assert.equal(r.verbs.resetAt(), null);
        continue;
      }
      assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '3', away: '2' });
      r.sends[1].answer.resolve({ ...noneLeft });
      assert.equal((await undoing).outcome, 'accepted');
    }
  });

  test('a score saved in the cue since New game, not aired yet, is never written over', async () => {
    const r = board();
    await press(r, NEW_GAME);
    r.page.savedValues = () => ({ home: '5', away: '0' });
    assert.equal((await r.verbs.undoReset()).outcome, 'refused');
    assert.equal(r.sends.length, 1);
  });

  test('a correction saved after New game reached the cue is never written over, even one that reads as the cue did before', async () => {
    for (const read of [false, true]) {
      const r = board({ saved: { a1: { home: '8', away: '2' } } });
      await press(r, NEW_GAME);
      if (read) r.verbs.cuesRead([graphicCue('a1', 'Score', { home: '0', away: '0' })]);
      const undoing = r.verbs.undoReset();
      await settle();
      assert.equal(r.sends.length, read ? 1 : 2);
      if (!read) r.sends[1].answer.resolve({ ...noneLeft });
      assert.equal((await undoing).outcome, read ? 'refused' : 'accepted');
    }
  });

  test('an Undo that got no answer can be pressed again though this page already shows its scores', async () => {
    const r = board();
    await press(r, NEW_GAME);
    const undoing = r.verbs.undoReset();
    await settle();
    r.sends[1].answer.reject(Object.assign(new Error('down'), { aired: true }));
    await undoing;
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { Score: { home: '3', away: '2' } } } }));
    const again = r.verbs.undoReset();
    await settle();
    assert.deepEqual(r.sends[2].batches[0][0].msg.data, { home: '3', away: '2' });
    r.sends[2].answer.resolve({ ...noneLeft });
    assert.equal((await again).outcome, 'accepted');
    await settle();
    assert.equal(lives(r).at(-1), '{"home":"3","away":"2"}');
  });

  test('Undo after the graphic went off writes only the cue, and an old New game is not undone', async () => {
    let now = 1000;
    const r = board({ saved: { a1: { home: '0', away: '0' } }, ioWith: { ...setIo, now: () => now } });
    await press(r, NEW_GAME);
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: {} } }));
    now += 5 * 60_000 + 1;
    assert.equal(r.verbs.undoReset(), null);
    now -= 2;
    assert.equal((await r.verbs.undoReset()).outcome, 'accepted');
    assert.equal(r.sends.length, 1, 'nothing is sent');
    assert.equal(lives(r).at(-1), '{"home":"3","away":"2"}');
  });
}

// ── An agent's press (docs/work-specs/agent-operation/spec.md R20, R23) ─────────────────────────

test('AC-9: a press made under a limit is sent with its own stop, never shown before its row, and is nobody else\'s move', async () => {
  const cue = graphicCue('c1', 'Strap');
  const r = rig({ fast: true });
  const page = new AbortController();
  r.sender.stop = page.signal;
  const seen = r.verbs.movedBy('Strap');
  const limit = new AbortController();
  const taking = r.verbs.under(limit.signal, () => r.verbs.takeGraphic(cue, 'Take', true));
  // A person's press beside it, while the agent's still waits for the save.
  const other = r.verbs.takeGraphic(graphicCue('s1', 'Score'), 'Take');
  await settle();
  const [mine, theirs] = ['Strap', 'Score'].map((g) => r.sends.find((s) => s.batches[0][0].graphic === g));
  assert.equal(mine.applyHere, undefined);
  assert.equal(typeof theirs.applyHere, 'function');
  assert.equal(theirs.stop, page.signal);
  assert.equal(r.liveCue().Strap, undefined, 'PROGRAM waits for the row');
  limit.abort();
  assert.deepEqual([mine.stop.aborted, mine.stop.reason.stopped, theirs.stop.aborted], [true, true, false]);
  assert.equal(r.verbs.movedBy('Strap'), seen);
  assert.notEqual(r.verbs.movedBy('Score'), seen);
  mine.answer.resolve({ ...noneLeft });
  theirs.answer.resolve({ ...noneLeft });
  await Promise.all([taking, other]);
  // The page's own end stops an agent's press as well.
  void r.verbs.under(new AbortController().signal, () => r.verbs.outGraphic('Strap'));
  await settle();
  page.abort();
  assert.equal(r.sends.at(-1).stop.aborted, true);
});

test('AC-9: every verb an agent presses goes under its limit, whatever it waits for first', async () => {
  const cue = graphicCue('c1', 'Strap', { f0: 'A' });
  const view = sel({ selectedCue: cue, selectedGraphic: 'Strap', selectedLayerLive: true, editingCue: cue, editingIsLive: true, airCue: cue });
  for (const [name, make] of Object.entries({
    take: (v) => v.takeGraphic(cue, 'Take', true), out: (v) => v.outGraphic('Strap'), next: (v) => v.next(view),
    update: (v) => v.update(view), event: (v) => v.event(view, { event: 'go' }),
  })) {
    const r = rig({ fast: true, flushHeld: true, liveCue: { Strap: 'c1' }, aired: { Strap: { f0: 'B' } } });
    const limit = new AbortController();
    void r.verbs.under(limit.signal, () => make(r.verbs));
    await settle();
    r.flushes.forEach((f) => f.resolve());
    await settle();
    assert.equal(r.sends.length, 1, name);
    assert.equal(r.sends[0].applyHere, undefined, name);
    limit.abort();
    assert.equal(r.sends[0].stop.aborted, true, name);
  }
});

test('a press given its own ear says its sentence there, and never on the note line', async () => {
  const cue = graphicCue('c1', 'Strap', { f0: 'A' });
  const view = sel({ selectedCue: cue, selectedGraphic: 'Strap', selectedLayerLive: true, editingCue: cue, editingIsLive: true, airCue: cue });
  const refused = { ok: false, uncertain: false, message: 'Refused.' };
  for (const [name, make] of Object.entries({
    next: (v, say) => v.under(new AbortController().signal, () => v.next(view), '', say),
    out: (v, say) => v.outGraphic('Strap', say),
  })) {
    const r = rig({ liveCue: { Strap: 'c1' }, aired: { Strap: { f0: 'A' } } });
    const said = [];
    const pressing = make(r.verbs, (note) => said.push(note));
    await settle();
    r.sends[0].answer.reject(new Error(refused.message));
    await pressing;
    assert.equal(said.length, 1, name);
    assert.ok(!r.notes.includes(said[0]), name);
  }
  // Also what is said after a wait: a save of another page that did not come in time.
  const r = rig({ liveCue: { Strap: 'c1' }, aired: { Strap: { f0: '1' } } });
  r.page.shared = async () => false;
  const said = [];
  void r.verbs.under(new AbortController().signal, () => r.verbs.bump(view, 'f0', 1), '', (note) => said.push(note));
  await settle();
  assert.match(said[0], /may not have arrived here/);
  assert.deepEqual(r.notes, []);
});

test('AC-9: an agent\'s press given up without an answer moves no shared value', async () => {
  const view = sel({ selectedGraphic: 'Score', selectedLayerLive: true });
  for (const gaveUp of [true, false]) {
    const r = rig({ liveCue: { Score: 'a1' }, bound: { Score: { home: 'home' } } });
    const limit = new AbortController();
    const pressing = r.verbs.under(limit.signal, () => r.verbs.event(view, { event: 'goal', adjust: { home: 1 } }));
    await settle();
    if (gaveUp) limit.abort();
    r.sends[0].answer.reject(Object.assign(new Error('no answer'), { unread: true }));
    await pressing;
    await settle();
    assert.equal(r.log.some((l) => l[0] === 'press'), !gaveUp, JSON.stringify(r.log));
    if (gaveUp) assert.match(r.debtCalls.at(-1)[2], /^The agent’s .* may have reached air; not confirmed/);
  }
});

test('AC-9: a move heard from another screen counts, this page\'s own row and a text do not', () => {
  const own = { t: 'next' };
  const r = rig({ ioWith: { sentHere: (msg) => msg === own } });
  const seen = r.verbs.movedBy('Strap');
  r.verbs.heard([{ graphic: 'Strap', msg: own }, { graphic: 'Strap', msg: { t: 'update', data: {} } }, { graphic: 'Strap', msg: { t: 'cue', cue: 'c1' } }]);
  assert.equal(r.verbs.movedBy('Strap'), seen);
  r.verbs.heard([{ graphic: 'Strap', msg: { t: 'next' } }]);
  assert.notEqual(r.verbs.movedBy('Strap'), seen);
});

test('a press is out from its send until its figure is in the cue, or will not be (#4592)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  for (const press of ['bump', 'event']) {
    for (const answer of [noneLeft, null]) {
      const r = rig({ flushHeld: true, seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } }, saved: { b1: { home: '7' } } });
      r.page.pressOut = () => { r.log.push(['out']); return () => r.log.push(['in']); };
      const view = liveSelection('Score', [banner], r.liveCue());
      const pressing = press === 'bump' ? r.verbs.bump(view, 'home', 1) : r.verbs.event(view, goal);
      const order = () => r.log.map(([k]) => k).filter((k) => ['out', 'in', 'send', 'writeCue', 'writeLive'].includes(k));
      await settle();
      assert.deepEqual(order(), ['out', 'send']);
      if (answer) r.sends[0].answer.resolve({ ...answer });
      else r.sends[0].answer.reject(new Error('down'));
      await settle();
      if (answer) assert.deepEqual(order(), ['out', 'send'], 'its save is still on its way');
      for (const flush of r.flushes) flush.resolve();
      await pressing; await settle();
      assert.deepEqual(order(), answer ? ['out', 'send', press === 'bump' ? 'writeCue' : 'writeLive', 'in'] : ['out', 'send', 'in']);
    }
  }
});

test('a figure this page\'s own Undo put back while a press was out is no newer edit; a typed one is (#4592)', async () => {
  const banner = graphicCue('b1', 'Score', { home: '7' });
  for (const undone of [true, false]) {
    const r = rig({ seed: false, liveCue: { Score: 'b1' }, aired: { Score: { home: '7' } }, saved: { b1: { home: '7' } } });
    r.page.restores = { count: () => 0, since: () => (undone ? { value: '3' } : undefined) };
    const pressing = r.verbs.event(liveSelection('Score', [banner], r.liveCue()), goal);
    await settle();
    r.saved.b1 = { home: '3' };
    r.sends[0].answer.resolve({ ...noneLeft });
    await pressing; await settle();
    assert.deepEqual(r.log.filter(([k]) => k === 'writeLive'), undone ? [['writeLive', 'b1', '{"home":"8"}']] : []);
  }
});

// ── All out also takes off what a Take of this page may have put up (#5089) ─────────────────────

/** Each send's graphics, in order. */
const cleared = (r) => r.sends.filter((s) => s.allOut).map((s) => [...new Set(s.batches.flat().map((i) => i.graphic))]);

test('#5089: All out also clears a graphic whose Take is owed, once each, and waits for the heads to say it is off', async () => {
  const r = rig({ liveCue: { Strap: 'c1' } });
  r.setOwedTakes({ Clock: { cue: 'c2', refused: false }, Strap: { cue: 'c1', refused: true } });
  const out = r.verbs.allOut();
  await settle();
  assert.deepEqual(cleared(r), [['Strap', 'Clock']]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await out;
  assert.deepEqual(r.log.filter(([k]) => k === 'headsStillOn').map((l) => l[2]), ['Strap,Clock']);
});

test('#5089: a Take still on its way counts, also with an Out of it out behind; one pressed after All out does not', async () => {
  for (const outToo of [false, true]) {
    const r = rig({ liveCue: { Strap: 'c1' }, fast: true });
    void r.verbs.take(graphicCue('c2', 'Clock'));
    await settle();
    if (outToo) void r.verbs.outGraphic('Clock');
    await settle();
    // The page's own server cuts are still running when the next Take is pressed.
    let cut;
    r.page.outUnnamed = () => new Promise((resolve) => (cut = resolve));
    const before = r.sends.length;
    const out = r.verbs.allOut();
    await settle();
    void r.verbs.take(graphicCue('c3', 'Score'));
    await settle();
    cut();
    await settle();
    assert.deepEqual(cleared(r), [['Strap', 'Clock']], outToo ? 'Take and Out unanswered' : 'Take unanswered');
    assert.ok(before > 0);
    r.sends.find((s) => s.allOut).answer.resolve({ ...noneLeft });
    await out;
  }
});

test('#5089: a graphic in doubt turns off nothing that All out clears today: with nothing known to be on, every graphic the heads have no word on goes too', async () => {
  const r = rig({ liveCue: {} });
  r.heads.say = new Map([['Clock', false]]);
  r.setOwedTakes({ Clock: { cue: 'c2', refused: false } });
  const out = r.verbs.allOut();
  await settle();
  assert.deepEqual(cleared(r), [['Clock', 'Strap', 'Score']]);
  r.sends[0].answer.resolve({ ...noneLeft });
  await out;
});

test('#5089: unpublished, a Take owed from before adds nothing', () => {
  const r = rig({ liveCue: {}, published: null });
  r.setOwedTakes({ Clock: { cue: 'c2', refused: false } });
  assert.deepEqual(r.verbs.takesUnanswered(), []);
});

// ── All out also ends the folders of every page (#4862, evidence/fix-4862.md F2, F8, F9) ─────────

const ENDS = { of: 'all', id: 'press-1' };
/** All out over Strap, with a folder that could still send Clock. */
const endingRig = (more = {}) => {
  const r = rig({ liveCue: { Strap: 'c1' }, ...more });
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'c1' } } }));
  r.page.endFolders = (clears) => (r.log.push(['endFolders', clears.join(',')]), { graphics: ['Clock'], ends: ENDS, missed: () => r.log.push(['missed']) });
  return r;
};

test('#4862: All out clears first and ends the folders last, in one press, and waits only for the clears', async () => {
  const r = endingRig();
  const clearing = r.verbs.allOut();
  await settle();
  assert.equal(r.sends.length, 1, 'one press');
  const [send] = r.sends;
  assert.deepEqual(send.batches.map((b) => b.map((i) => [i.graphic, i.msg.t, i.msg.ends])), [
    [['Strap', 'stop', ENDS], ['Strap', 'cue', ENDS]],
    [['Clock', 'stop', { ...ENDS, idle: true }], ['Clock', 'cue', { ...ENDS, idle: true }]],
  ]);
  assert.equal(send.allOut, true);
  assert.equal(send.batches[1][0].msg.sound, false);
  send.onLanded(1, { ...noneLeft });
  await clearing;
  assert.deepEqual(r.liveCue(), {}, 'the marker of what was up is answered by its own batch');
  assert.deepEqual(r.log.filter(([k]) => k === 'headsStillOn').map((l) => l[2]), ['Strap'], 'only what was up is judged');
  assert.deepEqual(r.log.filter(([k]) => k === 'clearing'), [['clearing', true], ['clearing', false]]);
  assert.deepEqual(r.notes, []);
  // The rest failing says so, and takes nothing off CasparCG.
  send.stillSending?.();
  send.answer.reject(Object.assign(new Error('offline'), { landed: 1 }));
  await settle();
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /^What a folder was still to send may go on air/);
  assert.ok(r.log.some(([k]) => k === 'missed'), 'the next All out sends them again');
  assert.deepEqual(r.liveCue(), {});
});

test('#4862: an agent\'s All out is the same one press, what is up first, and a failed one is sent whole again', async () => {
  const r = endingRig();
  const ending = r.page.endFolders(['Strap']);
  const out = r.verbs.outAll(['Strap'], ending);
  await settle();
  assert.deepEqual(r.sends.map((s) => [s.allOut, s.batches.map((b) => `${b[0].graphic}:${b[0].msg.ends.idle}`)]), [[true, ['Strap:undefined', 'Clock:true']]]);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await out).ok, true);
  assert.deepEqual(r.liveCue(), {});
  const failing = r.verbs.outAll([], ending);
  await settle();
  r.sends[1].answer.reject(new Error('offline'));
  assert.equal((await failing).ok, false);
  assert.ok(r.log.some(([k]) => k === 'missed'));
});

test('#4862: an All out whose clears fail says it as before, though it also ended folders', async () => {
  const r = endingRig();
  const clearing = r.verbs.allOut();
  await settle();
  r.sends[0].answer.reject(new Error('offline'));
  await clearing;
  assert.deepEqual(r.notes, ['bridge: All out failed: offline']);
  assert.deepEqual(r.liveCue(), { Strap: 'c1' });
});

test('#4862: with nothing up, All out sends only the message, without Clearing…; with no folder to end, exactly today\'s rows', async () => {
  const r = rig();
  r.heads.say = new Map([['Strap', false], ['Score', false], ['Clock', false]]);
  r.page.endFolders = () => ({ graphics: ['Clock'], ends: ENDS, missed() {} });
  await r.verbs.allOut();
  assert.deepEqual(r.sends.map((s) => [s.allOut, s.batches.flat().map((i) => `${i.graphic}:${i.msg.t}`).join()]), [[true, 'Clock:stop,Clock:cue']]);
  assert.ok(!r.log.some(([k]) => k === 'clearing'));
  const plain = endingRig();
  plain.page.endFolders = () => null;
  void plain.verbs.allOut();
  await settle();
  assert.equal(plain.sends[0].batches.length, 1);
  assert.ok(plain.sends[0].batches[0].every((i) => !('ends' in i.msg)));
  const unpublished = endingRig({ published: null });
  await unpublished.verbs.allOut();
  assert.ok(!unpublished.log.some(([k]) => k === 'endFolders'));
});

test('#4862: a Take names the ending presses this page knows, an Out and a page that knows none do not; sends are counted per graphic', async () => {
  let known = [];
  const r = rig({ ioWith: { seenEnds: () => known } });
  const marker = () => r.sends.at(-1).batches.flat().find((i) => i.msg.t === 'cue').msg;
  void r.verbs.send([[{ graphic: 'Strap', msg: { t: 'cue', cue: 'c1' } }]], 'Take');
  assert.ok(!('seen' in marker()));
  known = ['p1', 'p2'];
  void r.verbs.send([[{ graphic: 'Strap', msg: { t: 'cue', cue: 'timed' } }]], 'Take');
  assert.deepEqual([marker().seen, marker().auto?.then], [['p1', 'p2'], 'out']);
  void r.verbs.send([[{ graphic: 'Strap', msg: { t: 'cue', cue: null } }]], 'Out');
  assert.ok(!('seen' in marker()));
  assert.deepEqual([r.verbs.sendsOf('Strap'), r.verbs.sendsOf('Clock')], [3, 0]);
});

// ── An Out made for one cue leaves another cue on (#4864, evidence/fix-4863.md G1, G2) ───────────

const A1 = { id: 'c1', sourceId: 'g', label: 'ANNA', values: {}, graphic: 'Strap' };
const B1 = { ...A1, id: 'c2', label: 'BEN' };
const C1 = { ...A1, id: 'c3', label: 'CID' };
const upIn = (r, cue) => r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: cue ? { Strap: cue } : {} } }));
const outRig = (up) => {
  const r = rig();
  r.page.cueById = (id) => [A1, B1, C1].find((c) => c.id === id);
  upIn(r, up);
  return r;
};
const stopsOf = (r) => r.sends.filter((s) => s.batches.flat().some((i) => i.msg.t === 'stop')).length;

test('#4864: an Out made for one cue is not sent while another cue is known to be up, and says which; its own, none or an unknown one goes', async () => {
  const r = outRig('c2');
  assert.deepEqual(await r.verbs.press(A1, 'out', 'button'), { ok: false, note: 'Out of ANNA was not sent: BEN is on Strap now.', leftOn: 'c2' });
  assert.equal(r.sends.length, 0);
  for (const up of ['c1', null]) {
    const own = outRig(up);
    void own.verbs.press(A1, 'out', 'button');
    await settle();
    assert.equal(stopsOf(own), 1, String(up));
  }
  // The rundown's Out and a scene's Ready act on the graphic.
  const ready = outRig('c2');
  void ready.verbs.press(A1, 'out', 'ready');
  void ready.verbs.outGraphic('Strap');
  await settle();
  assert.equal(stopsOf(ready), 2);
});

test('#4864: the Out of a cue whose own Take is unanswered goes at once', async () => {
  const r = outRig(null);
  void r.verbs.press(A1, 'take', 'button');
  await settle();
  void r.verbs.press(A1, 'out', 'button');
  await settle();
  assert.equal(stopsOf(r), 1);
});

test('#4864: with this page\'s Take of another cue unanswered the Out waits for it, and never past a press\'s window', async () => {
  for (const how of ['lands', 'fails', 'silent']) {
    const r = outRig('c1');
    void r.verbs.press(B1, 'take', 'button');
    await settle();
    const out = r.verbs.press(A1, 'out', 'button');
    await settle();
    assert.equal(stopsOf(r), 0, 'it waits');
    if (how === 'lands') r.sends[0].answer.resolve({ ...noneLeft });
    else if (how === 'fails') r.sends[0].answer.reject(new Error('offline'));
    else r.timers.splice(0).forEach((t) => t());
    await settle();
    assert.equal(stopsOf(r), how === 'lands' ? 0 : 1, how);
    if (how === 'lands') assert.equal((await out).leftOn, 'c2');
    if (how === 'silent') assert.match(r.notes.at(-1), /^Out went without an answer to the Take of BEN/);
  }
});

test('#4864: a Take of a third cue pressed while the Out waits is waited for too: failed, the Out goes; landed or unanswered, that cue stays', async () => {
  for (const how of ['fails', 'lands', 'silent', 'fails first', 'lands first']) {
    const r = outRig('c1');
    const first = how.endsWith('first');
    void r.verbs.press(B1, 'take', 'button');
    await settle();
    const out = r.verbs.press(A1, 'out', 'button');
    await settle();
    void r.verbs.press(C1, 'take', 'button');
    await settle();
    if (!first) r.sends[0].answer.reject(new Error('offline'));
    await settle();
    assert.equal(stopsOf(r), 0, 'it waits for the second Take');
    if (how.startsWith('fails')) r.sends.slice(1).forEach((s) => s.answer.reject(new Error('offline')));
    else if (how.startsWith('lands')) r.sends.slice(1).forEach((s) => s.answer.resolve({ ...noneLeft }));
    await settle();
    // The first Take never gets its answer.
    if (first || how === 'silent') r.timers.splice(0).forEach((t) => t());
    await settle();
    assert.equal(stopsOf(r), how.startsWith('fails') ? 1 : 0, how);
    if (how === 'lands') assert.deepEqual(await out, { ok: false, note: 'Out of ANNA was not sent: CID is on Strap now.', leftOn: 'c3' });
    if (how === 'silent') assert.deepEqual(await out, { ok: false, note: 'Out of ANNA was not sent: CID was taken on Strap after it.', leftOn: 'c3' });
  }
});

test('#4864: this page\'s Take landed and another person\'s cue was heard since: that cue stays, and the first cue\'s own Out goes when it came back', async () => {
  const r = outRig(null);
  void r.verbs.press(A1, 'take', 'button');
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await settle();
  upIn(r, 'c3');
  assert.equal((await r.verbs.press(A1, 'out', 'button')).leftOn, 'c3');
  assert.equal(stopsOf(r), 0);
  upIn(r, 'c1');
  void r.verbs.press(A1, 'out', 'button');
  await settle();
  assert.equal(stopsOf(r), 1);
});

test('#4864: a Take of the cue pressed after a waiting Out stands', async () => {
  const r = outRig('c1');
  void r.verbs.press(B1, 'take', 'button');
  await settle();
  const out = r.verbs.press(A1, 'out', 'button');
  void r.verbs.press(A1, 'take', 'button');
  await settle();
  for (const s of r.sends) s.answer.resolve({ ...noneLeft });
  assert.deepEqual(await out, { ok: false, note: '' });
  assert.equal(stopsOf(r), 0);
});

// ── A Take that waited never follows a later Out (#4878, evidence/fix-4878.md T1 to T8) ─────────

const TYPED = { schemaId: 's', values: {} };
/** Cues whose save is waited for before their Take is sent. */
const slowCue = (id, graphic) => graphicCue(id, graphic, {}, { typed: TYPED });
const slowRig = (more = {}) => rig({ flushHeld: true, typedSends: {}, liveCue: { Strap: 'c0' }, ...more });
const sentOf = (r) => r.log.filter(([k]) => k === 'send' || k === 'here').map(([, what]) => what);
const plays = (r) => sentOf(r).filter((what) => what.includes('play'));
const release = async (r) => {
  for (const f of r.flushes) f.resolve();
  await settle();
};

const OUTS = {
  'a card or the phone': (r) => r.verbs.outGraphic('Strap'),
  'the cue\'s own button': (r, cue) => r.verbs.press(cue, 'out', 'button'),
  'a scene\'s Ready': (r, cue) => r.verbs.press(cue, 'out', 'ready'),
  'the rundown': (r, cue) => r.verbs.out(sel({ selectedCue: cue, selectedGraphic: 'Strap', selectedLayerLive: true })),
  'the rundown, with nothing up': (r, cue) => r.verbs.out(sel({ selectedCue: cue, selectedGraphic: 'Strap' })),
  'a removal': (r) => r.verbs.takeOff('Strap'),
  'a folder': (r, cue) => r.verbs.outOf([cue.id]),
  'All out': (r) => r.verbs.allOut(),
  'an agent\'s All out': (r) => r.verbs.allOutPressed(),
};

test('#4878: a Take that waits for its save is not sent after an Out pressed meanwhile, wherever it was pressed, and says nothing', async () => {
  for (const published of ['slug-1', null]) {
    for (const [where, out] of Object.entries(OUTS)) {
      for (const up of [{ Strap: 'c0' }, {}]) {
        const r = slowRig({ published, liveCue: up });
        const cue = slowCue('c1', 'Strap');
        const take = r.verbs.takeGraphic(cue, 'Take');
        await settle();
        assert.equal(plays(r).length, 0, 'it waits');
        void out(r, cue);
        await settle();
        const notes = r.notes.length;
        await release(r);
        assert.deepEqual(plays(r), [], `${where}, ${published}, ${JSON.stringify(up)}`);
        assert.equal((await take).replaced, true, where);
        assert.equal(r.notes.length, notes, where);
      }
    }
  }
});

test('#4878: a Take waiting for its place and size is not sent after an Out either', async () => {
  const r = rig({ liveCue: { Strap: 'c0' } });
  const size = held();
  r.page.appearanceOf = () => size.promise;
  const take = r.verbs.takeGraphic(graphicCue('c1', 'Strap'), 'Take');
  await settle();
  void r.verbs.outGraphic('Strap');
  size.resolve(undefined);
  await settle();
  assert.deepEqual(plays(r), []);
  assert.equal((await take).replaced, true);
});

test('#4878: a Take pressed again after the Out goes, once and after it', async () => {
  const r = slowRig();
  const cue = slowCue('c1', 'Strap');
  void r.verbs.takeGraphic(cue, 'Take');
  await settle();
  void r.verbs.outGraphic('Strap');
  void r.verbs.takeGraphic(cue, 'Take');
  await settle();
  await release(r);
  assert.deepEqual(sentOf(r), ['Strap:stop+Strap:cue', 'Strap:update+Strap:play+Strap:cue']);
});

test('#4878: an Out that is itself still waiting counts from its press: the Take before it ends, the one after it goes', async () => {
  const r = slowRig({ liveCue: { Strap: 'c1' } });
  const a = slowCue('c1', 'Strap');
  const again = r.verbs.takeGraphic(a, 'Take');
  await settle();
  void r.verbs.takeGraphic(graphicCue('c2', 'Strap'), 'Take');
  await settle();
  void r.verbs.press(a, 'out', 'button');
  await settle();
  const last = r.verbs.takeGraphic(a, 'Take');
  await settle();
  assert.equal(plays(r).length, 1, 'only the Take of the other cue is out');
  await release(r);
  assert.equal((await again).replaced, true);
  assert.equal(plays(r).length, 2);
  for (const s of r.sends) s.answer.resolve({ ...noneLeft });
  assert.equal((await last).ok, true);
});

test('#4878: an Out made for one cue leaves the waiting Take of another cue on its graphic, and an Out of another graphic every Take', async () => {
  for (const out of [(r) => r.verbs.press(graphicCue('c0', 'Strap'), 'out', 'button'), (r) => r.verbs.outOf(['c0']), (r) => r.verbs.outGraphic('Score')]) {
    const r = slowRig();
    void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
    await settle();
    void out(r);
    await settle();
    await release(r);
    assert.equal(plays(r).length, 1);
  }
});

test('#4878: of two waiting Takes on one layer the later one ends up on air, whichever save ends first', async () => {
  for (const first of [0, 1]) {
    const r = slowRig({ liveCue: { Bug: 'b0', Board: 'k0' } });
    r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
    r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
    void r.verbs.takeGraphic(slowCue('b1', 'Bug'), 'Take');
    void r.verbs.takeGraphic(slowCue('k1', 'Board'), 'Take');
    await settle();
    for (const i of [first, 1 - first]) {
      r.flushes[i].resolve();
      await settle();
    }
    // The earlier Take carries an Out of Board, which must not end the Take of Board pressed after it.
    assert.ok(sentOf(r).at(-1).includes('Bug:stop') && sentOf(r).at(-1).includes('Board:play'), sentOf(r).join(' / '));
    assert.equal(plays(r).length, first === 0 ? 2 : 1);
  }
});

test('#4878: a later Take of the same graphic that was sent ends the one still waiting', async () => {
  const r = slowRig();
  const slow = r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
  await settle();
  void r.verbs.takeGraphic(graphicCue('c2', 'Strap'), 'Take');
  await release(r);
  assert.equal((await slow).replaced, true);
  assert.equal(plays(r).length, 1);
});

test('#4878: an Out nobody pressed, as a timed cue\'s, does not end a waiting Take', async () => {
  const r = slowRig();
  void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
  await settle();
  void r.verbs.send([[{ graphic: 'Strap', msg: { t: 'stop' } }, { graphic: 'Strap', msg: { t: 'cue', cue: null } }]], 'Out');
  await release(r);
  assert.equal(plays(r).length, 1);
});

test('#4878: another screen\'s Out heard while a Take waits ends it and says why; an own row, one heard before, a folder\'s ending stop and a reload\'s old rows do not', async () => {
  const stop = (more = {}) => [{ graphic: 'Strap', msg: { t: 'stop', oid: 'x', ...more } }];
  const run = async (hear, more = {}) => {
    const r = slowRig(more);
    const take = r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
    await settle();
    hear(r);
    await release(r);
    r.sends.at(-1)?.answer.resolve({ ...noneLeft });
    return { r, took: await take };
  };
  const { r, took } = await run((x) => x.verbs.heard(stop()));
  assert.deepEqual(plays(r), []);
  assert.deepEqual(took, { ok: false, note: 'Strap was changed from another screen, so air did not change. Press again if you still want it.', stale: true });
  for (const [why, hear, more] of [
    ['its own row', (x) => x.verbs.heard(stop()), { ioWith: { sentHere: () => true } }],
    ['heard on the other road already', (x) => x.verbs.heard(stop(), () => true)],
    ['a folder ending', (x) => x.verbs.heard(stop({ ends: { id: 'p', of: 'f', idle: true } }))],
    ['another graphic', (x) => x.verbs.heard([{ graphic: 'Score', msg: { t: 'stop' } }])],
  ]) assert.equal((await run(hear, more)).took.ok, true, why);
  const booting = await run((x) => { const boot = beginBootRead(x.session); x.verbs.heard(stop()); boot.answer({}); boot.end(); });
  assert.equal(booting.took.ok, true, 'rows read while a reloaded page catches up');
  const again = await run((x) => { x.verbs.heard(stop()); void x.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take'); });
  assert.deepEqual([again.took.replaced, plays(again.r).length], [true, 1], 'taken again since: that press answers');
  const before = slowRig();
  before.verbs.heard(stop());
  void before.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
  await settle();
  await release(before);
  assert.equal(plays(before).length, 1);
});

test('#4878: a Take nobody pressed, a timed cue\'s or a publish\'s, ends no waiting Take', async () => {
  for (const auto of [(r) => r.verbs.takeGraphic(graphicCue('c2', 'Strap'), 'Auto', false, Promise.resolve(true)), (r) => r.verbs.joinGraphic(graphicCue('c2', 'Strap'))]) {
    const r = slowRig();
    void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
    await settle();
    void auto(r);
    await settle();
    await release(r);
    assert.equal(plays(r).length, 2);
  }
});

test('#4878: a step\'s Take keeps the place of its press: an Out pressed before it is made ends it, the step\'s own Outs do not', async () => {
  for (const ended of [false, true]) {
    const r = rig();
    const press = r.verbs.pressed();
    r.verbs.outOf(['c0'], press);
    if (ended) void r.verbs.outGraphic('Strap');
    void r.verbs.take(graphicCue('c1', 'Strap'), press);
    await settle();
    assert.equal(plays(r).length, ended ? 0 : 1);
  }
});

test('#4878: a Ready pressed before a Take ends nothing of it, and one of its Takes pressed over by an Out is not sent', async () => {
  for (const action of ['take', 'out']) {
    const r = slowRig();
    const made = r.verbs.pressed();
    void r.verbs.takeGraphic(slowCue('c2', 'Strap'), 'Take');
    await settle();
    void r.verbs.press(graphicCue('c1', 'Strap'), action, 'ready', made);
    await settle();
    const before = plays(r).length;
    await release(r);
    assert.equal(plays(r).length, before + 1, `the Take goes after the Ready's ${action}`);
  }
  const r = rig({ liveCue: { Strap: 'c0' } });
  const made = r.verbs.pressed();
  void r.verbs.outGraphic('Strap');
  const ended = await r.verbs.press(graphicCue('c1', 'Strap'), 'take', 'ready', made);
  assert.deepEqual([ended.ok, ended.replaced, plays(r).length], [false, true, 0]);
});

test('#4878: an All-together member sent after its delay ends no Take pressed since, and one pressed before its folder ends', async () => {
  for (const before of [false, true]) {
    const r = slowRig();
    if (before) void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
    const folder = r.verbs.pressed();
    if (!before) void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
    await settle();
    void r.verbs.pressGraphic(graphicCue('m1', 'Strap'), 'Take of m1', false, folder);
    await settle();
    assert.equal(plays(r).length, 1, 'the member goes');
    await release(r);
    assert.equal(plays(r).length, before ? 1 : 2);
  }
  // An Out of its graphic while it waited for its time leaves it, as before (#4862).
  const r = rig();
  const folder = r.verbs.pressed();
  void r.verbs.outGraphic('Strap');
  void r.verbs.pressGraphic(graphicCue('m1', 'Strap'), 'Take of m1', false, folder);
  await settle();
  assert.equal(plays(r).length, 1);
});

test('#4878: an agent\'s Out sent in a later wave of its All out ends no Take pressed meanwhile', async () => {
  const r = slowRig();
  const made = r.verbs.allOutPressed();
  void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
  await settle();
  void r.verbs.outGraphic('Strap', undefined, made);
  await release(r);
  assert.equal(plays(r).length, 1);
});

test('#4878: of two timed Takes that wait the later one airs last', async () => {
  const r = slowRig();
  const yes = Promise.resolve(true);
  void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Auto', false, yes);
  await settle();
  void r.verbs.takeGraphic(graphicCue('c2', 'Strap'), 'Auto', false, yes);
  await settle();
  await release(r);
  assert.equal(plays(r).length, 1);
});

test('#4878: a late Out of a Ready or of an agent\'s All out leaves a graphic taken since, unless that Take fails, before or after', async () => {
  for (const out of [(r, made) => r.verbs.press(graphicCue('c0', 'Strap'), 'out', 'ready', made), (r, made) => r.verbs.outGraphic('Strap', undefined, made)]) {
    for (const again of ['c2', 'c0']) {
      for (const answer of ['lands', 'fails', 'failed before', 'none']) {
        const r = rig({ liveCue: { Strap: 'c0' } });
        const made = r.verbs.pressed();
        const take = r.verbs.takeGraphic(graphicCue(again, 'Strap'), 'Take');
        await settle();
        const fail = () => r.sends[0].answer.reject(new Error('refused'));
        if (answer === 'failed before') { fail(); await take; }
        const done = out(r, made);
        await settle();
        const stops = () => sentOf(r).filter((what) => what.includes('stop')).length;
        if (answer !== 'failed before') assert.equal(stops(), 0, 'it waits for the answer');
        if (answer === 'lands') r.sends[0].answer.resolve({ ...noneLeft });
        if (answer === 'fails') fail();
        if (answer === 'none') r.timers.at(-1)();
        await settle();
        assert.equal(stops(), answer === 'lands' ? 0 : 1, `${again} ${answer}`);
        if (answer === 'lands') assert.equal((await done).replaced, true);
      }
    }
  }
});

test('#4878: a pressed Take that follows a timed one is the cue an older Out is judged by', async () => {
  const r = slowRig({ liveCue: { Strap: 'b0' } });
  void r.verbs.takeGraphic(graphicCue('b', 'Strap'), 'Take');
  await settle();
  const x = slowCue('x', 'Strap');
  void r.verbs.press(x, 'out', 'button');
  await settle();
  void r.verbs.takeGraphic(x, 'Take');
  await settle();
  void r.verbs.takeGraphic(graphicCue('t', 'Strap'), 'Auto', false, Promise.resolve(true));
  await settle();
  await release(r);
  for (const s of r.sends) s.answer.resolve({ ...noneLeft });
  await settle();
  assert.equal(plays(r).length, 3);
  assert.equal(sentOf(r).filter((what) => what.startsWith('Strap:stop')).length, 0);
});

// ── A dashboard button on these verbs (docs/work-specs/dashboard-pages/press-rules.md) ──────────

/** The buttons of some cues over the rig's verbs, wired as a page wires them. */
async function buttonsOn(r, cues) {
  const { buttonState, createButtonPresses } = await import('../src/control/buttonPress.ts');
  const { createDockPresses } = await import('../src/control/dockPress.ts');
  const { createTakesOut } = await import('../src/control/takesOut.ts');
  let now = 1000;
  const timers = { now: () => now, setTimeout: () => 0, clearTimeout: () => {} };
  const { verbs } = r;
  const dock = createDockPresses(timers);
  const takes = createTakesOut({ ...timers, mayBeUp: verbs.mayBeUp, next: verbs.onLayer, ended: dock.over });
  r.page.takeOut = takes.follow;
  r.page.tookOff = takes.off;
  r.page.cueById = (id) => cues.find((c) => c.id === id);
  const said = [];
  const facts = (id) => {
    const cue = cues.find((c) => c.id === id);
    return { kind: 'graphic', cueId: id, name: cue.label ?? id, target: cue.graphic, read: true, known: true, live: r.liveCue()[cue.graphic] ?? null, heardUp: verbs.heardUp(cue.graphic), next: verbs.onLayer(cue.graphic), mayBeUp: verbs.mayBeUp(cue.graphic, id), taking: takes.of(id), refused: null };
  };
  const send = async (id, action) => {
    const cue = cues.find((c) => c.id === id);
    if (action === 'take') return verbs.pressGraphic(cue, cue.label ?? id, true);
    return verbs.press(cue, 'out', takes.of(id) === 'unanswered' ? 'lost' : 'button');
  };
  const presses = createButtonPresses({ now: timers.now, facts, dock, ask: () => 'go', send, note: (text) => said.push(text) });
  const draw = () => { takes.reconcile(r.liveCue()); presses.drew(cues.map((c) => [c.id, buttonState(facts(c.id)).offer])); };
  draw();
  return {
    said, state: (id) => buttonState(facts(id)),
    /** The 30 seconds of a Take with no answer are over. */
    late: (graphic) => { takes.before(graphic)(); draw(); }, leftOn: (id) => dock.get().get(id)?.leftOn,
    async press(id, after = 1000) {
      now += after;
      draw();
      presses.click(id, id, now);
      await settle();
      draw();
    },
    async answer(i, outcome) {
      if (outcome) r.sends[i].answer.reject(outcome);
      else r.sends[i].answer.resolve({ ...noneLeft });
      await settle();
      draw();
    },
  };
}
test('a dashboard button starts no next cue, and its marker tells no page to count down to one', async () => {
  for (const [then, told] of [['out', { then: 'out', ms: 2000 }], ['out-next', { then: 'out', ms: 2000 }], ['next', undefined]]) {
    const r = slowRig({ fast: true, liveCue: {} });
    const b = await buttonsOn(r, [graphicCue('c1', 'Strap', {}, { auto: { then, after: 2 } })]);
    await b.press('c1');
    await release(r);
    assert.deepEqual(r.sends[0].batches[0].find((item) => item.msg.t === 'cue').msg.auto, told, then);
  }
});

const BUTTON_CUES = () => [graphicCue('c1', 'Strap'), graphicCue('c2', 'Strap')];

test('a dashboard button: another screen\'s cue ends a Take given up only if it was heard after that Take left the page', async () => {
  for (const [before, word] of [[true, 'No reply'], [false, 'Off air']]) {
    const r = slowRig({ fast: true, liveCue: {} });
    const b = await buttonsOn(r, [slowCue('c1', 'Strap'), graphicCue('x', 'Strap')]);
    await b.press('c1');
    if (!before) await release(r);
    r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'x', oid: 'theirs' } }]);
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'x' } } }));
    if (before) await release(r);
    assert.equal(plays(r).length, 1);
    await b.answer(0, Object.assign(new Error('no answer'), { unanswered: true, dropped: true, items: r.sends[0].batches[0] }));
    assert.equal(b.state('c1').word, word);
  }
});

test('a dashboard button: Out during the save of its own Take, and the Take is never sent', async () => {
  const r = slowRig({ fast: true, liveCue: {} });
  const cue = slowCue('c1', 'Strap');
  const b = await buttonsOn(r, [cue]);
  await b.press('c1');
  assert.deepEqual([b.state('c1').offer, plays(r).length], ['out', 0]);
  await b.press('c1', 500);
  assert.deepEqual(sentOf(r), ['Strap:stop+Strap:cue']);
  await release(r);
  await b.answer(0);
  assert.deepEqual([plays(r).length, b.state('c1').word, b.said], [0, 'Off air', []]);
});

test('a dashboard button: its Out waits for another cue\'s Take, then leaves that cue up and names it', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'c1' } });
  const b = await buttonsOn(r, BUTTON_CUES());
  await b.press('c2');
  assert.deepEqual([b.state('c1').word, b.state('c1').offer], ['Sending', 'out']);
  // Long after the turn that the press of c2 made.
  await b.press('c1', 1000);
  assert.equal(r.sends.length, 1, 'it waits');
  await b.answer(0);
  assert.equal(r.sends.length, 1);
  assert.deepEqual([b.leftOn('c1'), b.said.length, b.state('c2').word], ['c2', 1, 'On air']);
  assert.match(b.said[0], /is on Strap now/);
});

/** c1 is up, and c2's Take over it was given up with no answer. */
const lostOver = async (cues = BUTTON_CUES()) => {
  const r = rig({ fast: true, liveCue: { Strap: 'c1' } });
  const b = await buttonsOn(r, cues);
  await b.press('c2');
  await b.answer(0, Object.assign(new Error('no answer'), { unanswered: true, dropped: true, items: r.sends[0].batches[0] }));
  assert.deepEqual([r.liveCue().Strap, b.state('c2').word, b.state('c2').offer], ['c1', 'No reply', 'out']);
  return { r, b, outs: () => sentOf(r).filter((what) => what.startsWith('Strap:stop')).length };
};

test('a dashboard button: Out of a Take that was never answered goes though another cue was up before it, and says so', async () => {
  const { r, b, outs } = await lostOver();
  await b.press('c2');
  assert.equal(outs(), 1);
  assert.match(r.notes.at(-1), /C2 went.* another cue on Strap may have gone off instead/);
  await b.answer(1);
  assert.deepEqual([r.liveCue().Strap ?? null, b.state('c1').word, b.state('c2').word], [null, 'Off air', 'Off air']);
});

test('a dashboard button: a Take with no answer keeps its Out after 30 seconds, one the server refused does not', async () => {
  const r = rig({ fast: true, liveCue: {} });
  const b = await buttonsOn(r, BUTTON_CUES());
  await b.press('c1');
  await b.answer(0, Object.assign(new Error('the server did not answer'), { unanswered: true }));
  b.late('Strap');
  assert.deepEqual([b.state('c1').offer, b.state('c1').word], ['out', 'No reply'], 'it may be on air');
  assert.equal(b.state('c2').offer, 'take');
  await b.press('c1');
  assert.equal(r.sends.length, 2);
  assert.match(sentOf(r)[1], /Strap:stop/, 'the press takes it off and never plays it again');
  await b.answer(1);
  assert.deepEqual([b.state('c1').offer, b.state('c1').word], ['take', 'Off air']);
  const no = rig({ fast: true, liveCue: {} });
  const c = await buttonsOn(no, BUTTON_CUES());
  await c.press('c1');
  await c.answer(0, new Error('no'));
  assert.equal(c.state('c1').offer, 'take');
});

test('a dashboard button: a row heard while the reloaded page still catches up may be older than its Take, so it does not end it', async () => {
  for (const [booting, offer, word] of [[true, 'out', 'No reply'], [false, 'take', 'Off air']]) {
    const r = slowRig({ fast: true, liveCue: {} });
    const b = await buttonsOn(r, [...BUTTON_CUES(), graphicCue('x', 'Strap')]);
    const boot = booting ? beginBootRead(r.session) : null;
    await b.press('c1');
    r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'x', oid: 'older' } }]);
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'x' } } }));
    await b.answer(0, Object.assign(new Error('no answer'), { unanswered: true, items: r.sends[0].batches[0] }));
    assert.deepEqual([b.state('c1').offer, b.state('c1').word], [offer, word]);
    boot?.end();
    if (!booting) continue;
    // Which of the two airs is not known: the Out goes, and says that the other may have gone off.
    await b.press('c1');
    assert.match(sentOf(r).at(-1), /Strap:stop/);
    assert.match(r.notes.at(-1), /another cue on Strap may have gone off instead/);
  }
});

test('a dashboard button: that Out leaves alone a cue heard or taken there since the Take', async () => {
  // Another screen's, heard before the page drew it.
  const theirs = await lostOver([...BUTTON_CUES(), graphicCue('x', 'Strap')]);
  theirs.r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'x', oid: 'theirs' } }]);
  theirs.r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'x' } } }));
  assert.deepEqual([(await theirs.r.verbs.press(graphicCue('c2', 'Strap'), 'out', 'lost')).leftOn, theirs.outs()], ['x', 0]);
  // This page's own, still out when the Out is pressed: answered it stays, refused the Out goes.
  for (const [refused, went] of [[undefined, 0], [Object.assign(new Error('refused'), { items: [] }), 1]]) {
    const own = await lostOver([...BUTTON_CUES(), graphicCue('c3', 'Strap')]);
    await own.b.press('c3');
    await own.b.press('c2');
    assert.equal(own.outs(), 0, 'it waits');
    await own.b.answer(1, refused);
    assert.equal(own.outs(), went);
  }
  // The cue that was up before, taken again: it is newer too, answered before the Out or while it waits.
  for (const before of [true, false]) {
    const again = await lostOver();
    const back = again.r.verbs.pressGraphic(graphicCue('c1', 'Strap'), 'C1', true);
    await settle();
    if (before) { await again.b.answer(1); await back; assert.equal(again.b.state('c2').offer, 'take', 'the older Take is over'); }
    const off = again.r.verbs.press(graphicCue('c2', 'Strap'), 'out', 'lost');
    await settle();
    if (!before) await again.b.answer(1);
    assert.deepEqual([(await off).leftOn, again.outs()], ['c1', 0], `answered ${before ? 'before' : 'after'} the Out`);
  }
  // Another cue taken here and answered, before the page has looked at what that ends.
  const quick = await lostOver([...BUTTON_CUES(), graphicCue('c3', 'Strap')]);
  const third = quick.r.verbs.pressGraphic(graphicCue('c3', 'Strap'), 'C3', true);
  await settle();
  quick.r.sends[1].answer.resolve({ ...noneLeft });
  await third;
  assert.deepEqual([(await quick.r.verbs.press(graphicCue('c2', 'Strap'), 'out', 'lost')).leftOn, quick.outs()], ['c3', 0]);
  // The dock's own press asks as before.
  const dock = await lostOver();
  assert.deepEqual([(await dock.r.verbs.press(graphicCue('c2', 'Strap'), 'out', 'button')).leftOn, dock.outs()], ['c1', 0]);
});

test('a dashboard button: with no answer to the other cue\'s Take in 4 seconds its Out goes', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'c1' } });
  const b = await buttonsOn(r, BUTTON_CUES());
  await b.press('c2');
  await b.press('c1');
  r.timers.at(-1)();
  await settle();
  assert.deepEqual(sentOf(r).at(-1), 'Strap:stop+Strap:cue');
});

test('a dashboard button: an Out the server refused as out of date says why and goes again', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'c1' } });
  const b = await buttonsOn(r, BUTTON_CUES());
  await b.press('c1');
  await b.answer(0, Object.assign(new Error('Strap was changed from another screen'), { stale: true }));
  assert.equal(b.state('c1').offer, 'out');
  assert.equal(b.said.length, 1);
  await b.press('c1', 500);
  assert.equal(r.sends.length, 2);
});

test('a dashboard button: every way to take a graphic off ends the unanswered Takes pressed there before it, once it landed', async () => {
  const lost = (r, i) => Object.assign(new Error('no answer'), { unanswered: true, dropped: true, items: r.sends[i].batches[0] });
  const ways = {
    out: (r) => r.verbs.press(graphicCue('c1', 'Strap'), 'out', 'button'),
    selected: (r) => r.verbs.out({ selectedCue: graphicCue('c1', 'Strap'), selectedGraphic: 'Strap', selectedLayerLive: true }),
    card: (r) => r.verbs.outGraphic('Strap'),
    delete: (r) => r.verbs.takeOff('Strap'),
    all: (r) => r.verbs.allOut(),
    agent: (r) => r.verbs.outAll(['Strap'], { graphics: [], ends: null, missed() {} }),
  };
  for (const [name, off] of Object.entries(ways)) {
    for (const lands of [true, false]) {
      const r = rig({ fast: true, liveCue: { Strap: 'x' } });
      const cues = [graphicCue('c1', 'Strap'), graphicCue('x', 'Strap')];
      const b = await buttonsOn(r, cues);
      await b.press('c1');
      await b.answer(0, lost(r, 0));
      assert.equal(b.state('c1').word, 'No reply', name);
      if (name === 'out') r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: {} } }));
      void off(r);
      await settle();
      assert.equal(r.sends.length, 2, name);
      await b.answer(1, lands ? undefined : new Error('refused'));
      assert.equal(b.state('c1').word, lands ? 'Off air' : 'No reply', `${name} ${lands}`);
    }
  }
});

test('a dashboard button: an Out ends no Take pressed after it, and All out none of a graphic it leaves on', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'c1' } });
  const b = await buttonsOn(r, BUTTON_CUES());
  void r.verbs.outGraphic('Strap');
  await settle();
  await b.press('c2');
  await b.answer(0);
  assert.equal(b.state('c2').word, 'Sending');
  const kept = rig({ fast: true, liveCue: { Strap: 'x', Score: 'y' } });
  kept.page.sceneGraphics = () => new Set(['Strap']);
  const k = await buttonsOn(kept, BUTTON_CUES());
  await k.press('c1');
  await k.answer(0, Object.assign(new Error('no answer'), { unanswered: true, dropped: true, items: kept.sends[0].batches[0] }));
  void kept.verbs.allOut();
  await settle();
  await k.answer(1);
  assert.equal(k.state('c1').word, 'No reply');
});

// ── Whether the page still catches up is asked without reading (#5181, evidence/fix-5181.md) ─────

/** A real wire (./sessionWire.ts) booting for this rig, whose page hears rows through the real `heard`
 *  and then moves its marker, on a numbered log the test writes. `reads`: every read of the log. */
function bootingWire(r) {
  const rows = [];
  const reads = [];
  const answers = { resolve: held(), reports: held(), history: held() };
  const follows = [];
  let gates = null;
  const wirePage = new Proxy(
    {
      cues: () => [],
      clocks: () => ({ clocks: new Map(), pairs: new Map() }),
      selfClearing: () => new Map(),
      describe: () => null,
      hear: (items) => {
        r.verbs.heard(items);
        for (const { graphic, msg } of items) if (msg.t === 'cue') r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: withLiveCue(parts.air.liveCue, graphic, msg.cue) } }));
      },
    },
    { get: (own, key) => own[key] ?? (() => undefined) },
  );
  const io = {
    controlShowBySlug: () => answers.resolve.promise,
    untilAnswered: (attempt) => attempt(),
    bootMonitorReplay: () => answers.reports.promise,
    hostedControlHistory: () => answers.history.promise,
    followControlLog: (opts) => {
      follows.push(opts);
      return Promise.resolve(() => {});
    },
    controlPingSeq: async () => ({ ok: true, at: 0 }),
    controlOutputSeenAt: async () => null,
    createCueArmWire: () => ({ start: () => {}, row: () => {}, reset: () => {}, stop: () => {} }),
    serverClock: { heard: () => {} },
    appendLog: (now) => now,
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
  };
  const tail = async (after, epoch) => {
    reads.push(after);
    if (gates) await gates[reads.length - 1].promise;
    return { epoch, rows: rows.filter((row) => row.seq > after) };
  };
  const stop = startSessionWire(r.session, io, { slug: 'slug-1', showId: 'show-1', page: () => wirePage });
  return {
    reads,
    stop,
    hear: (items) => wirePage.hear(items),
    /** The first `count` reads answer when the test says so. */
    hold: (count) => (gates = Array.from({ length: count }, held)),
    commit: (graphic, msg) => rows.push({ id: 100 + rows.length, seq: 1 + rows.length, graphic, msg: { oid: `row-${rows.length}`, ...msg } }),
    resolved: async (liveCue = {}) => {
      answers.resolve.resolve({ ok: true, value: { id: 'show-1', liveCue, live: {}, lastEventId: 0, output: null, outputSeenAt: null, seq: { epoch: 'e1', from: 0, tail } } });
      await settle();
    },
    unanswered: async () => {
      answers.resolve.resolve({ ok: true, value: null });
      await settle();
    },
    seeded: async () => {
      answers.reports.resolve([]);
      await settle();
    },
    // The wire leaves this error to the browser's console; here it would fail the test.
    failed: async () => {
      const listeners = process.listeners('unhandledRejection');
      process.removeAllListeners('unhandledRejection');
      const said = new Promise((resolve) => process.once('unhandledRejection', resolve));
      const error = new Error('the reports could not be read');
      answers.reports.reject(error);
      assert.equal(await said, error);
      for (const listener of listeners) process.on('unhandledRejection', listener);
    },
    follows: async () => {
      answers.history.resolve([]);
      await settle();
      follows[0].onStatus({ status: 'SUBSCRIBED', everJoined: true });
      return follows[0];
    },
  };
}
const caughtUp = (follow) => {
  follow.onBusy(true);
  follow.onLevel();
  follow.onBusy(false);
};

test('#5181: hearing rows while the page catches up reads nothing; each landed send and each Take on a shared layer still reads once', async () => {
  // Half of the rows are this page's own.
  const r = rig({ liveCue: {}, ioWith: { sentHere: (msg) => Number(msg.oid.slice(4)) % 2 === 0 } });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const w = bootingWire(r);
  for (let n = 0; n < 12; n += 1) for (const msg of [{ t: 'update', data: {} }, { t: 'play' }, { t: 'cue', cue: `c${n}` }]) w.commit(`Strap ${n}`, msg);
  await w.resolved();
  await w.seeded();
  assert.deepEqual(w.reads, [], 'nothing asked yet');
  heldPressLanded('show-1');
  await settle();
  assert.equal(w.reads.length, 1, 'the 36 rows it brought start no other');
  assert.equal(Object.keys(r.liveCue()).length, 12, 'and they were heard');
  // Another screen's Take of Bug: the Take on its layer reads for itself and takes it off.
  w.commit('Bug', { t: 'play' });
  w.commit('Bug', { t: 'cue', cue: 'b1' });
  const board = r.verbs.take(graphicCue('k1', 'Board'));
  await settle();
  assert.equal(w.reads.length, 2, 'one read for the Take');
  assert.equal(r.log.filter(([k]) => k === 'send').at(-1)[1], 'Bug:stop+Bug:cue+Board:update+Board:play+Board:cue');
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await board;
  w.stop();
});

test('#5181: two Takes on one layer while the page catches up read once each and leave in press order, rows heard between them or not', async () => {
  const r = rig({ liveCue: {} });
  r.page.graphics = [{ name: 'Bug' }, { name: 'Board' }];
  r.page.layerPeers = (graphic) => (graphic === 'Board' ? ['Bug'] : ['Board']);
  const w = bootingWire(r);
  await w.resolved();
  await w.seeded();
  const [first, second] = w.hold(2);
  const takes = [r.verbs.take(graphicCue('k1', 'Board'))];
  await settle();
  w.hear([{ graphic: 'Strap', msg: { t: 'play', oid: 'between-1' } }]);
  w.hear([{ graphic: 'Strap', msg: { t: 'cue', cue: 's1', oid: 'between-2' } }]);
  takes.push(r.verbs.take(graphicCue('k2', 'Board')));
  await settle();
  assert.equal(w.reads.length, 2, 'one read for each Take, none for the rows');
  second.resolve();
  await settle();
  assert.equal(r.sends.length, 0, 'the later Take has its rows and waits for the earlier one');
  first.resolve();
  await settle();
  const cues = r.sends.map((send) => send.batches.flat().find(({ graphic, msg }) => graphic === 'Board' && msg.t === 'cue').msg.cue);
  assert.deepEqual(cues, ['k1', 'k2']);
  for (const send of r.sends) send.answer.resolve({ ...noneLeft });
  await Promise.all(takes);
  assert.equal(r.liveCue().Board, 'k2');
  w.stop();
});

test('#5181: All out while the page catches up takes off what another screen took and a read brought in', async () => {
  const r = rig({ liveCue: {} });
  const w = bootingWire(r);
  w.commit('Strap', { t: 'play' });
  w.commit('Strap', { t: 'cue', cue: 's1' });
  await w.resolved();
  await w.seeded();
  heldPressLanded('show-1');
  await settle();
  // As the page draws its live layers from the marker.
  r.page.liveLayers = Object.keys(r.liveCue()).map((graphic) => ({ graphic }));
  void r.verbs.allOut();
  await settle();
  assert.match(r.log.filter(([k]) => k === 'send').at(-1)[1], /Strap:stop/);
  w.stop();
});

test('#5181: another screen\'s Out counts from the end of the catch-up and not before, at every moment of the boot', async () => {
  const stop = () => [{ graphic: 'Strap', msg: { t: 'stop', oid: 'x' } }];
  const steps = {
    'the resolve is out': [async () => {}, true],
    'the resolve answered': [(w) => w.resolved(), true],
    'the seed is in': [async (w) => { await w.resolved(); await w.seeded(); }, true],
    'the follow joined and reads': [async (w) => { await w.resolved(); await w.seeded(); (await w.follows()).onBusy(true); }, true],
    'the follow\'s read failed': [async (w) => { await w.resolved(); await w.seeded(); const f = await w.follows(); f.onBusy(true); f.onBusy(false); }, true],
    'the follow caught up': [async (w) => { await w.resolved(); await w.seeded(); caughtUp(await w.follows()); }, false],
    'no such production': [(w) => w.unanswered(), false],
    'the wire stopped midway': [async (w) => { await w.resolved(); w.stop(); }, false],
    'the start failed after the answer': [async (w) => { await w.resolved(); await w.failed(); }, false],
  };
  for (const [when, [reach, behind]] of Object.entries(steps)) {
    const r = slowRig();
    const w = bootingWire(r);
    await reach(w);
    assert.equal(bootCatchingUp(r.session), behind, when);
    const take = r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
    await settle();
    const reads = w.reads.length;
    r.verbs.heard(stop());
    await settle();
    assert.equal(w.reads.length, reads, `${when}: hearing it reads nothing`);
    assert.equal(bootOnAir(r.session) !== null, behind, `${when}: as a Take is told`);
    await release(r);
    r.sends.at(-1)?.answer.resolve({ ...noneLeft });
    const took = await take;
    assert.deepEqual([took.ok, took.stale === true, plays(r).length], behind ? [true, false, 1] : [false, true, 0], when);
    w.stop();
  }
});

test('#5181: this page\'s later Out ends a waiting Take while the page catches up too', async () => {
  const r = slowRig();
  const w = bootingWire(r);
  await w.resolved({ Strap: 'c0' });
  await w.seeded();
  void r.verbs.takeGraphic(slowCue('c1', 'Strap'), 'Take');
  await settle();
  void r.verbs.outGraphic('Strap');
  await release(r);
  assert.deepEqual(plays(r), []);
  w.stop();
});

// ── A PLUS OR MINUS THAT ALSO COUNTS OFF AIR (docs/work-specs/dashboard-pages/quick-rules.md Q2, Q5) ──

/** A rig with one stored cue per entry, counted into as the page does. */
function countRig({ cues = [graphicCue('c1', 'Score', { home: '3' })], ...options } = {}) {
  const saved = Object.fromEntries(cues.map((c) => [c.id, c.values]));
  const r = rig({ saved, ...options });
  r.page.showCues = () => cues;
  r.page.writeCue = (cueId, values) => { saved[cueId] = { ...saved[cueId], ...values }; };
  r.page.writeLive = r.page.writeCue;
  r.page.countInto = (cueId, field, delta, _min, from) => {
    saved[cueId] = { ...saved[cueId], [field]: String(Number(from ?? saved[cueId][field] ?? 0) + delta) };
    return { kept: Promise.resolve(null) };
  };
  return { ...r, saved, home: () => saved.c1.home };
}
const scoreUp = { liveCue: { Score: 'c1' }, aired: { Score: { home: '3' } } };
const outOf = (r) => r.verbs.outGraphic('Score');
const lost = () => Object.assign(new Error('no answer'), { unanswered: true });

test('count off air: ten presses at once are ten more in the graphic\'s one cue, and nothing is sent', async () => {
  const r = countRig();
  const done = await Promise.all(Array.from({ length: 10 }, () => r.verbs.count('Score', 'home', 1)));
  assert.ok(done.every((d) => d.outcome === 'accepted'));
  assert.equal(r.home(), '13');
  assert.equal(r.sends.length, 0);
});

test('count off air says why it does not: several cues, no cue, not read yet, typed data, a live candidate, a refused save', async () => {
  const said = async (r) => { const d = await r.verbs.count('Score', 'home', 1); assert.notEqual(d.outcome, 'accepted'); return d.note; };
  assert.match(await said(countRig({ cues: [graphicCue('c1', 'Score'), graphicCue('c2', 'Score')] })), /Several cues use Score/);
  assert.match(await said(countRig({ cues: [] })), /No cue uses Score/);
  const unread = countRig();
  unread.page.airKnown = () => false;
  assert.match(await said(unread), /has not read yet/);
  assert.match(await said(countRig({ candidates: { c1: ['home'] } })), /live candidate/);
  const typed = countRig({ typedAiring: ['Score'] });
  assert.match(await said(typed), /typed data/);
  const draft = countRig();
  draft.page.saveTyped = async () => false;
  assert.match(await said(draft), /What is typed in C1 is not saved/);
  assert.equal(draft.home(), '3');
  const full = countRig();
  const into = full.page.countInto;
  full.page.countInto = (...args) => ({ ...into(...args), kept: Promise.resolve('the disk is full') });
  assert.deepEqual(await full.verbs.count('Score', 'home', 1), { outcome: 'accepted', note: 'Counted on this page, but not saved: the disk is full' });
});

test('plus on air, Out, plus off air, each before the answer of the one before: two more (Q5)', async () => {
  const r = countRig({ ...scoreUp, flushHeld: true });
  const one = r.verbs.count('Score', 'home', 1);
  await settle();
  const out = outOf(r);
  await settle();
  const two = r.verbs.count('Score', 'home', 1);
  await settle();
  assert.equal(r.home(), '3', 'neither figure is in the cue yet');
  for (const send of r.sends) send.answer.resolve({ ...noneLeft });
  await one;
  await out;
  await settle();
  assert.equal(r.home(), '3', 'the second waits for the first one\'s save');
  for (const f of r.flushes) f.resolve();
  assert.equal((await two).outcome, 'accepted');
  assert.equal(r.home(), '5');
});

test('Out, then plus, and the Out fails: the plus goes on air', async () => {
  const r = countRig(scoreUp);
  const out = outOf(r);
  await settle();
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  r.sends[0].answer.reject(new Error('refused'));
  await out;
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '4' });
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await plus).outcome, 'accepted');
});

test('a plus on air with no answer leaves its figure in doubt: said once off air, then counted from the cue', async () => {
  const r = countRig(scoreUp);
  const one = r.verbs.count('Score', 'home', 1);
  await settle();
  r.sends[0].answer.reject(lost());
  assert.equal((await one).outcome, 'unknown');
  const out = outOf(r);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await out;
  const asked = await r.verbs.count('Score', 'home', 1);
  assert.equal(asked.outcome, 'refused');
  assert.match(asked.note, /The figure is now 3\. Press again/);
  assert.equal(r.home(), '3');
  assert.equal((await r.verbs.count('Score', 'home', 1)).outcome, 'accepted');
  assert.equal(r.home(), '4');
});

test('and when its row is heard, the figure goes into the cue and the next plus counts from it', async () => {
  const r = countRig(scoreUp);
  const one = r.verbs.count('Score', 'home', 1);
  await settle();
  const row = r.sends[0].batches[0][0];
  r.sends[0].answer.reject(lost());
  await one;
  r.verbs.heard([row], () => true);
  await settle();
  assert.equal(r.home(), '4');
  const out = outOf(r);
  await settle();
  r.sends[1].answer.resolve({ ...noneLeft });
  await out;
  assert.equal((await r.verbs.count('Score', 'home', 1)).outcome, 'accepted');
  assert.equal(r.home(), '5');
});

test('a shared figure counts once whatever its own action comes to, on air or off, read or not (Q2)', async () => {
  const goal = { event: 'goal', label: 'Goal', adjust: { home: 1 } };
  const presses = (r) => r.log.filter(([k]) => k === 'press').map(([, what]) => what);
  const shared = { bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '3' } } };
  for (const [name, answer] of [
    ['went', (a) => a.resolve({ ...noneLeft })],
    ['failed', (a) => a.reject(new Error('boom'))],
    ['stale', (a) => a.reject(Object.assign(new Error('stale'), { stale: true }))],
    ['no answer', (a) => a.reject(lost())],
  ]) {
    const r = countRig({ ...scoreUp, ...shared });
    const plus = r.verbs.count('Score', 'home', 1, { own: () => goal });
    await settle();
    answer(r.sends[0].answer);
    await plus;
    assert.deepEqual(presses(r), ['match.home+1'], name);
  }
  const off = countRig(shared);
  off.page.boundReady = () => false;
  off.page.airKnown = () => false;
  assert.equal((await off.verbs.count('Score', 'home', 1, { own: () => goal })).outcome, 'accepted');
  assert.deepEqual([presses(off), off.sends.length], [['match.home+1'], 0]);
});

test('Take, then plus before the Take\'s answer: the plus follows it on air', async () => {
  const cue = graphicCue('c1', 'Score', { home: '3' });
  const r = countRig({ cues: [cue] });
  const take = r.verbs.press(cue, 'take', 'button');
  await settle();
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  assert.equal(r.sends.length, 1);
  r.sends[0].answer.resolve({ ...noneLeft });
  await take;
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '4' });
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await plus).outcome, 'accepted');
});

test('a Take pressed while the typed text is being saved airs the old figure, and the plus follows it on air', async () => {
  const cue = graphicCue('c1', 'Score', { home: '3' });
  const r = countRig({ cues: [cue] });
  const typed = held();
  r.page.saveTyped = () => typed.promise;
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  const take = r.verbs.press(cue, 'take', 'button');
  await settle();
  typed.resolve(true);
  await settle();
  assert.equal(r.home(), '3', 'not written under the Take');
  r.sends[0].answer.resolve({ ...noneLeft });
  await take;
  await settle();
  assert.deepEqual(r.sends[1].batches[0][0].msg.data, { home: '4' });
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await plus).outcome, 'accepted');
});

test('after a Take with no answer nobody knows that it is off, so a plus does not count', async () => {
  const cue = graphicCue('c1', 'Score', { home: '3' });
  const r = countRig({ cues: [cue] });
  const take = r.verbs.press(cue, 'take', 'button');
  await settle();
  r.sends[0].answer.reject(lost());
  await take;
  const plus = await r.verbs.count('Score', 'home', 1);
  assert.match(plus.note, /The last Take of C1 got no answer/);
  assert.equal(r.home(), '3');
});

test('a save that hangs does not hold the graphic: the plus gives up and says so', async () => {
  const r = countRig();
  r.page.saveTyped = () => new Promise(() => {});
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  r.timers.at(-1)();
  assert.match((await plus).note, /is not saved, so this did not count/);
  r.page.saveTyped = async () => true;
  assert.equal((await r.verbs.count('Score', 'home', 1)).outcome, 'accepted');
});

test('a plus whose row is heard before its own save landed goes into the cue after the save, before the lost answer or after it', async () => {
  for (const heardFirst of [true, false]) {
    const r = countRig({ ...scoreUp, flushHeld: true });
    // Typed and not saved yet: the press counts from what is on air, and saves the text after its send.
    r.page.unsavedValues = () => ({ home: '7' });
    const one = r.verbs.count('Score', 'home', 1);
    await settle();
    const row = r.sends[0].batches[0][0];
    if (heardFirst) r.verbs.heard([row], () => true);
    r.sends[0].answer.reject(lost());
    assert.equal((await one).outcome, heardFirst ? 'accepted' : 'unknown');
    if (!heardFirst) r.verbs.heard([row], () => true);
    await settle();
    assert.equal(r.home(), '3', 'not before the save');
    r.saved.c1 = { home: '7' };
    for (const f of r.flushes) f.resolve();
    await settle();
    assert.equal(r.home(), '4', 'the figure that is on air');
  }
});

test('two pluses heard after their answers were lost leave the newer figure, whichever is heard or saved first', async () => {
  for (const order of [[0, 1], [1, 0]]) for (const saves of [[0, 1], [1, 0]]) {
    const r = countRig({ ...scoreUp, flushHeld: true });
    const rows = await lostPluses(r, 2);
    for (const i of order) r.verbs.heard([rows[i]], () => true);
    for (const i of saves) { r.flushes[i].resolve(); await settle(); }
    assert.equal(r.home(), '5', `heard ${order}, saved ${saves}`);
  }
});

test('a plus off air that waits for the typed text also waits for a press heard meanwhile', async () => {
  const r = countRig({ ...scoreUp, flushHeld: true });
  const [row] = await lostPluses(r, 1);
  await outLands(r);
  const typed = held();
  r.page.saveTyped = () => typed.promise;
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  r.verbs.heard([row], () => true);
  typed.resolve(true);
  await settle();
  assert.equal(r.home(), '3');
  for (const f of r.flushes) f.resolve();
  assert.equal((await plus).outcome, 'accepted');
  assert.equal(r.home(), '5');
});

test('a plus off air that waited for a save writes nothing once its production is closed', async () => {
  const r = countRig();
  const typed = held();
  r.page.saveTyped = () => typed.promise;
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  r.session.dispose();
  typed.resolve(true);
  assert.equal((await plus).outcome, 'refused');
  assert.equal(r.home(), '3');
});

/** Pluses on air whose answers are lost, and an Out that lands. */
async function lostPluses(r, n) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const plus = r.verbs.count('Score', 'home', 1);
    await settle();
    // Sent, as the fast road applies it here at the press.
    const row = r.sends.at(-1).batches[0][0];
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { ...parts.air.aired, Score: { ...row.msg.data } } } }));
    rows.push(row);
    r.sends.at(-1).answer.reject(lost());
    await plus;
  }
  return rows;
}
async function outLands(r) {
  const out = outOf(r);
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await out;
}

test('several pluses with no answer ask once, and an older row heard after a newer one writes nothing', async () => {
  const asks = countRig(scoreUp);
  await lostPluses(asks, 2);
  await outLands(asks);
  assert.equal((await asks.verbs.count('Score', 'home', 1)).outcome, 'refused');
  assert.equal((await asks.verbs.count('Score', 'home', 1)).outcome, 'accepted');

  const late = countRig(scoreUp);
  const [first, second] = await lostPluses(late, 2);
  assert.deepEqual([first.msg.data.home, second.msg.data.home], ['4', '5']);
  late.verbs.heard([second], () => true);
  late.verbs.heard([first], () => true);
  await settle();
  assert.equal(late.home(), '5');
});

test('a plus whose row was here before its answer was given up did land: it counts', async () => {
  const r = countRig(scoreUp);
  const plus = r.verbs.count('Score', 'home', 1);
  await settle();
  r.verbs.heard([r.sends[0].batches[0][0]], () => true);
  r.setReplacedSince(true);
  r.sends[0].answer.reject(lost());
  assert.equal((await plus).outcome, 'accepted');
  assert.equal(r.home(), '4');
});

test('the graphic\'s own action is asked again once the one before it is answered', async () => {
  const goal = { event: 'goal', label: 'Goal', adjust: { home: 1 } };
  const r = countRig(scoreUp);
  let takes = true;
  const one = r.verbs.count('Score', 'home', 1, { own: () => (takes ? goal : null) });
  const two = r.verbs.count('Score', 'home', 1, { own: () => (takes ? goal : null) });
  await settle();
  assert.deepEqual(r.sends.map((x) => x.batches[0][0].msg.t), ['event']);
  takes = false;
  r.sends[0].answer.resolve({ ...noneLeft });
  await one;
  await settle();
  assert.deepEqual([r.sends[1].batches[0][0].msg.t, r.sends[1].batches[0][0].msg.data], ['update', { home: '5' }]);
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await two).outcome, 'accepted');
});

test('a shared point given up at its limit says that it may not have counted', async () => {
  const r = countRig({ bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '3' } } });
  r.page.pressBound = (_presses, limit) => new Promise((resolve) => limit.addEventListener('abort', () => resolve(false)));
  const stop = new AbortController();
  const plus = r.verbs.count('Score', 'home', 1, { limit: stop.signal });
  await settle();
  stop.abort();
  assert.equal((await plus).outcome, 'unknown');
});

test('a point waiting for the one before it never goes to a cue taken meanwhile, and still counts after a Take of its own', async () => {
  const goal = { event: 'goal', label: 'Goal', adjust: { home: 1 } };
  const [a, b] = [graphicCue('c1', 'Score', { home: '3' }), graphicCue('c2', 'Score', { home: '0' })];
  const r = countRig({ cues: [a, b], ...scoreUp });
  const how = { own: () => goal, cue: 'c1' };
  const one = r.verbs.count('Score', 'home', 1, how);
  const two = r.verbs.count('Score', 'home', 1, how);
  await settle();
  const take = r.verbs.press(b, 'take', 'button');
  // Pressed while the button still draws the cue before it.
  const three = r.verbs.count('Score', 'home', 1, { cue: 'c1' });
  await settle();
  for (let i = 0; i < 6; i += 1) {
    for (const send of r.sends) send.answer.resolve({ ...noneLeft });
    await settle();
  }
  await take;
  assert.equal((await one).outcome, 'accepted');
  for (const late of [await two, await three]) assert.deepEqual([late.outcome, late.note], ['refused', 'Nothing sent: the cue on Score changed.']);
  assert.equal(r.saved.c2.home, '0');
  assert.equal(r.sends.length, 2, 'the goal and the Take');

  const alone = countRig({ cues: [a] });
  const again = alone.verbs.press(a, 'take', 'button');
  await settle();
  const plus = alone.verbs.count('Score', 'home', 1, { cue: null });
  alone.sends[0].answer.resolve({ ...noneLeft });
  await again;
  await settle();
  alone.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await plus).outcome, 'accepted');
});

test('the limit of a point holds when the graphic\'s own action counts it, and for an action pressed by itself', async () => {
  const goal = { event: 'goal', label: 'Goal', adjust: { home: 1 } };
  for (const press of [
    (r, limit) => r.verbs.count('Score', 'home', 1, { own: () => goal, limit, cue: 'c1' }),
    (r, limit) => r.verbs.event(r.sel, goal, undefined, undefined, limit),
  ]) {
    const r = countRig({ ...scoreUp, bound: { Score: { home: 'match.home' } }, tree: { Score: { home: '3' } } });
    r.sel = sel({ selectedGraphic: 'Score', selectedLayerLive: true, airCue: graphicCue('c1', 'Score', { home: '3' }) });
    const limits = [];
    r.page.pressBound = (_presses, limit) => { limits.push(limit); return new Promise((resolve) => limit?.addEventListener('abort', () => resolve(false))); };
    const stop = new AbortController();
    const plus = press(r, stop.signal);
    await settle();
    r.sends[0].answer.resolve({ ...noneLeft });
    await settle();
    assert.deepEqual(limits, [stop.signal]);
    stop.abort();
    assert.equal((await plus).outcome, 'unknown');
    assert.equal(limits.length, 1, 'not counted a second time');
  }
});

test('a figure that a source gives does not count, and nor does one whose cue is gone', async () => {
  const sheet = countRig({ ...scoreUp, bound: { Score: { home: 'sheet.s1.home' } }, tree: { Score: { home: '3' } } });
  assert.equal((await sheet.verbs.count('Score', 'home', 1)).note, 'This figure comes from its source.');
  assert.deepEqual([sheet.sends.length, sheet.log.filter(([k]) => k === 'press').length], [0, 0]);
  const gone = countRig();
  gone.page.countInto = () => ({ note: 'The cue is no longer in this production.' });
  assert.deepEqual(await gone.verbs.count('Score', 'home', 1), { outcome: 'failed', note: 'The cue is no longer in this production.' });
});

test('a point never goes to another cue: a Take with no answer, a deleted cue, a new one, a figure connected meanwhile', async () => {
  const [a, b] = [graphicCue('c1', 'Score', { home: '3' }), graphicCue('c2', 'Score', { home: '10' })];
  const changed = 'Nothing sent: the cue on Score changed.';
  // The Take of B may have reached air, though this page still shows A.
  const r = countRig({ cues: [a, b], ...scoreUp });
  const take = r.verbs.press(b, 'take', 'button');
  await settle();
  r.sends[0].answer.reject(lost());
  await take;
  assert.match((await r.verbs.count('Score', 'home', 1, { cue: 'c1' })).note, /The last Take of C2 got no answer/);
  assert.equal(r.sends.length, 1);

  // Out of A, A deleted before the answer: B is the only cue left.
  const cues = [a, b];
  const d = countRig({ cues, ...scoreUp });
  const out = outOf(d);
  await settle();
  const late = d.verbs.count('Score', 'home', 1, { cue: 'c1' });
  cues.shift();
  d.sends[0].answer.resolve({ ...noneLeft });
  await out;
  assert.equal((await late).note, changed);
  assert.equal(d.saved.c2.home, '10');

  // Drawn off air on A; B is added and taken before the next drawing.
  const added = [a];
  const n = countRig({ cues: added });
  added.push(b);
  const up = n.verbs.press(b, 'take', 'button');
  await settle();
  n.sends[0].answer.resolve({ ...noneLeft });
  await up;
  assert.equal((await n.verbs.count('Score', 'home', 1, { cue: 'c1' })).note, changed);
  assert.equal(n.sends.length, 1);

  // Its own action before it is still out when the field is connected to the shared data.
  const bound = { Score: {} };
  const c = countRig({ ...scoreUp, bound });
  const goal = { event: 'goal', label: 'Goal', adjust: { home: 1 } };
  const one = c.verbs.count('Score', 'home', 1, { own: () => goal, cue: 'c1' });
  const two = c.verbs.count('Score', 'home', 1, { own: () => goal, cue: 'c1' });
  await settle();
  bound.Score.home = 'match.home';
  c.sends[0].answer.resolve({ ...noneLeft });
  await one;
  assert.equal((await two).note, changed);
  assert.equal(c.sends.length, 1);
});

// ── A list of the dashboard (docs/work-specs/dashboard-pages/list-rules.md) ─────────────────────────

const { choiceBack, stagedFields: stagedOfList } = await import('../src/control/listButton.ts');
const district = (id, name, votes) => ({ id, values: { name, votes } });
const DISTRICTS = { id: 't', name: 'Districts', kind: 'generic', columns: [{ key: 'name', label: 'Name' }, { key: 'votes', label: 'Votes' }], rows: [district('a', 'North', '40'), district('b', 'South', '90')] };
const NORTH = { name: 'North', votes: '40' };
const SOUTH = { name: 'South', votes: '90' };
/** A strap (c1) and a board (c2) that one list fills, both on air with North unless a test says otherwise. */
function listRig({ holds = [NORTH, NORTH], airs = { Strap: NORTH, Board: NORTH }, looks, ...options } = {}) {
  const graphics = ['Strap', 'Board'];
  const cues = graphics.map((graphic, i) => graphicCue(`c${i + 1}`, graphic, holds[i]));
  const r = countRig({ cues, liveCue: { Strap: 'c1', Board: 'c2' }, aired: airs, ...options });
  const now = (id) => { const cue = cues.find((c) => c.id === id); return cue && { ...cue, values: r.saved[id] }; };
  r.page.cueById = now;
  r.page.cueView = (cue) => ({ values: { ...(r.saved[cue.id] ?? cue.values) } });
  r.page.stagedFields = (cue, aired) => stagedOfList(DISTRICTS, cues.map((c) => ({
    id: c.id, label: c.label, graphic: c.graphic, fields: [{ key: 'name', label: 'Name' }, { key: 'votes', label: 'Votes' }], others: {}, figures: new Set(['votes']), typed: false,
    values: r.saved[c.id], live: true, aired: c.id === cue.id ? aired ?? null : null,
  })), undefined, cue.id);
  if (looks) r.session.apply((parts) => ({ ...parts, air: { ...parts.air, looks } }));
  const asked = (values = SOUTH) => cues.map((c) => ({ graphic: c.graphic, cueId: c.id, label: c.label, texts: values, same: ['name', 'votes'].filter((key) => !(key in values)) }));
  const sentData = (i) => r.sends[i].batches.flat().map((item) => [item.graphic, item.msg.t, item.msg.data]);
  const on = (graphic) => { const cue = now(graphic === 'Strap' ? 'c1' : 'c2'); return sel({ selectedGraphic: graphic, selectedLayerLive: true, airCue: cue, editingCue: cue, editingIsLive: true }); };
  const choose = (values = SOUTH) => { for (const c of cues) { r.saved[c.id] = { ...r.saved[c.id], ...values }; r.verbs.cueChosen(c.id, values); } };
  return { ...r, cues, asked, sentData, on, choose };
}

test('Update all is one send of exactly the asked fields, on every graphic', async () => {
  const r = listRig({ holds: [{ ...SOUTH, note: 'typed' }, SOUTH] });
  const press = r.verbs.updateTexts(r.asked());
  await settle();
  assert.equal(r.sends.length, 1);
  assert.deepEqual(r.sentData(0), [['Strap', 'update', SOUTH], ['Board', 'update', SOUTH]]);
  assert.ok(r.sends[0].batches.flat().every((item) => !('appearance' in item.msg)));
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.deepEqual(await press, { outcome: 'accepted' });
  assert.equal((await r.verbs.updateTexts([])).note, 'Nothing waits to be sent.');
});

test('a row chosen after another computer\'s count is kept by the merge with that count\'s save, and its Take airs the row (#5305)', async () => {
  const { answerFromAir, mergeTeamShow } = await import('../src/model/teamShowMerge.ts');
  const AT = '2027-01-01T00:00:00.000Z';
  const record = (values) => ({ id: 'show', name: 'Show', graphics: [], cues: [{ id: 'c1', sourceId: 'g1', label: 'C1', values }] });
  const merged = (r, theirs, base = NORTH) => {
    const stop = answerFromAir('show', r.verbs.airedFirst, r.verbs.countHeard);
    try {
      const { doc, lost } = mergeTeamShow(record(base), record(r.saved.c1), record(theirs), AT);
      return [doc.cues[0].values, lost.length];
    } finally {
      stop();
    }
  };
  const hears = (r, msg, graphic = 'Strap') => {
    r.verbs.heard([{ graphic, msg }]);
    const data = msg.data ?? msg.payload;
    if (data) r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { ...parts.air.aired, [graphic]: { ...parts.air.aired[graphic], ...data } } } }));
  };
  const counts = (r, votes) => hears(r, { t: 'update', data: { votes } });
  const counted = { ...NORTH, votes: '41' };

  const r = listRig();
  counts(r, '41');
  r.choose();
  assert.deepEqual(merged(r, counted), [SOUTH, 0]);
  const off = r.verbs.outGraphic('Strap');
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await off;
  assert.ok(!r.session.air.get().liveCue.Strap);
  assert.deepEqual(merged(r, counted), [SOUTH, 0], 'off air by then');
  r.saved.c1 = merged(r, counted)[0];
  const take = r.verbs.take(r.on('Strap').editingCue);
  await settle();
  assert.deepEqual(r.sentData(1).find(([, t]) => t === 'update')[2], SOUTH);
  r.sends[1].answer.resolve({ ...noneLeft });
  await take;

  const event = listRig();
  event.page.eventMoves = () => ['votes'];
  hears(event, { t: 'event', event: 'vote', payload: { votes: '41' } });
  event.choose();
  assert.deepEqual(merged(event, counted), [SOUTH, 0], 'a graphic\'s own action counts too');

  const sentFirst = listRig();
  counts(sentFirst, '41');
  sentFirst.choose();
  const update = sentFirst.verbs.updateTexts(sentFirst.asked());
  await settle();
  sentFirst.sends[0].answer.resolve({ ...noneLeft });
  await update;
  assert.deepEqual(merged(sentFirst, counted), [SOUTH, 0], 'sent from here before the merge');

  // None of these proves that the row is the newer.
  const older = {
    'chosen first': (x) => { x.choose(); counts(x, '41'); },
    'put back': (x) => { counts(x, '41'); x.choose(); counts(x, '41'); },
    'a row\'s fields in one update': (x) => { hears(x, { t: 'update', data: { name: 'North', votes: '41' } }); x.choose(); },
    'an Undo': (x) => { counts(x, '41'); x.saved.c1 = { ...SOUTH }; x.verbs.cueChosen('c1', SOUTH, true); },
    'this page\'s own command': (x) => { x.sentHere = true; counts(x, '41'); x.choose(); },
  };
  for (const [what, steps] of Object.entries(older)) {
    const own = { here: false };
    const x = listRig({ ioWith: { sentHere: () => own.here } });
    Object.defineProperty(x, 'sentHere', { set: (v) => { own.here = v; } });
    steps(x);
    assert.deepEqual(merged(x, counted), [counted, 1], what);
  }
  // A choice taken back is no edit, also of the figure that the row had the same and the Undo did not write.
  const same = { ...SOUTH, votes: NORTH.votes };
  const back = (undo, presses = 1) => {
    const x = listRig();
    counts(x, '41');
    for (let i = 0; i < presses; i += 1) x.choose(same);
    if (undo) {
      const put = choiceBack({ was: new Map([['c1', NORTH]]), wrote: new Map([['c1', same]]), aired: new Map() }, [{ id: 'c1', values: x.saved.c1, figures: new Set(['votes']) }]).get('c1');
      assert.deepEqual(put, { name: NORTH.name });
      x.saved.c1 = { ...x.saved.c1, ...put };
      x.verbs.cueChosen('c1', put, true);
    }
    x.verbs.cueTyped('c1', { name: 'Northern' });
    x.saved.c1 = { ...x.saved.c1, name: 'Northern' };
    return merged(x, counted);
  };
  assert.deepEqual(back(true), [{ ...counted, name: 'Northern' }, 0]);
  assert.deepEqual(back(true, 2), [{ ...counted, name: 'Northern' }, 0], 'the row pressed twice');
  assert.deepEqual(back(false), [{ ...same, name: 'Northern' }, 0], 'the choice itself stands whole');
  // A row filled in the editor is whole as a chosen one is; an Undo of its Clear, which nobody tells, is no edit.
  const filled = listRig();
  counts(filled, '41');
  filled.verbs.cueTyped('c1', same, true);
  filled.saved.c1 = { ...same };
  assert.deepEqual(merged(filled, counted), [same, 0]);
  filled.verbs.cueTyped('c1', { name: 'Typed' });
  filled.saved.c1 = { ...same, name: 'Typed' };
  assert.deepEqual(merged(filled, counted), [filled.saved.c1, 0], 'typed over the row');
  filled.saved.c1 = { ...same };
  assert.deepEqual(merged(filled, counted), [same, 0], 'and that undone in the rundown');
  filled.saved.c1 = { ...NORTH };
  filled.verbs.cueTyped('c1', { name: 'Northern' });
  filled.saved.c1 = { ...NORTH, name: 'Northern' };
  assert.deepEqual(merged(filled, counted), [{ ...counted, name: 'Northern' }, 0], 'the row undone there');
  // Taken back, and then a row that fills less: what the first one left the same is no edit by then.
  for (const fill of [false, true]) {
    const x = listRig();
    const now = (values) => { x.saved.c1 = values; x.verbs.cuesRead([{ ...x.cues[0], values }]); };
    const row = (values) => (fill ? (x.verbs.cueTyped('c1', values, true), now({ ...x.saved.c1, ...values })) : (now({ ...x.saved.c1, ...values }), x.verbs.cueChosen('c1', values)));
    now({ ...NORTH });
    counts(x, '41');
    row(same);
    now({ ...NORTH });
    row({ name: 'East' });
    assert.deepEqual(merged(x, counted), [{ ...counted, name: 'East' }, 0], fill ? 'filled' : 'chosen');
  }
  const cleared = listRig();
  counts(cleared, '41');
  cleared.verbs.cueTyped('c1', { votes: '' });
  cleared.saved.c1 = { ...NORTH, name: 'Northern' };
  assert.deepEqual(merged(cleared, counted), [{ ...counted, name: 'Northern' }, 0]);
  const named = listRig();
  hears(named, { t: 'update', data: { name: 'Norths' } });
  named.choose();
  assert.deepEqual(merged(named, { ...NORTH, name: 'Norths' }), [{ ...NORTH, name: 'Norths' }, 1], 'a name put right on air is no count');
  for (const options of [{ bound: { Strap: { votes: 'data.votes' } } }, { voteFigures: { Strap: ['votes'] } }, { candidates: { c1: ['votes'] } }]) {
    const x = listRig();
    counts(x, '41');
    x.choose();
    // The field got another owner after the count.
    if (options.bound) x.page.boundFields = (graphic) => options.bound[graphic] ?? {};
    if (options.voteFigures) x.page.voteFigures = (graphic) => options.voteFigures[graphic] ?? [];
    if (options.candidates) x.page.candidateFields = (cue) => options.candidates[cue.id] ?? [];
    assert.deepEqual(merged(x, counted), [counted, 1], JSON.stringify(options));
  }
});

test('Update all waits for the presses before it on each graphic, and the next press there waits for it', async () => {
  const r = listRig({ holds: [SOUTH, SOUTH] });
  const off = r.verbs.outGraphic('Board');
  await settle();
  const press = r.verbs.updateTexts(r.asked());
  await settle();
  assert.equal(r.sends.length, 1, 'the Out is still out');
  r.sends[0].answer.resolve({ ...noneLeft });
  await off;
  await settle();
  assert.deepEqual(r.sentData(1), [['Strap', 'update', SOUTH]], 'the one that went off is left out');
  const next = r.verbs.bump(r.on('Strap'), 'votes', 1);
  await settle();
  assert.equal(r.sends.length, 2, 'a plus waits for it');
  r.sends[1].answer.resolve({ ...noneLeft });
  assert.deepEqual(await press, { outcome: 'accepted', note: 'C2 is no longer on air, so it was not updated.' });
  await settle();
  r.sends[2].answer.resolve({ ...noneLeft });
  await next;
  const gone = r.verbs.outGraphic('Strap');
  await settle();
  r.sends[3].answer.resolve({ ...noneLeft });
  await gone;
  assert.equal((await r.verbs.updateTexts(r.asked())).outcome, 'refused', 'none is left on air');
  assert.equal(r.sends.length, 4);
});

test('Update all sends nothing at all when a text changed while it waited, a field got another source, or its cue is gone', async () => {
  const cases = {
    changed: (r) => { r.saved.c2 = NORTH; },
    connected: (r) => { r.page.boundFields = (graphic) => (graphic === 'Board' ? { votes: 'votes.n' } : {}); },
    candidate: (r) => { r.page.airedCandidateFields = (graphic) => (graphic === 'Board' ? ['name'] : []); },
    typed: (r) => { r.page.typedAiring = (graphic) => graphic === 'Board'; },
    gone: (r) => { const { cueById } = r.page; r.page.cueById = (id) => (id === 'c2' ? undefined : cueById(id)); },
  };
  for (const [name, change] of Object.entries(cases)) {
    const r = listRig({ holds: [SOUTH, SOUTH] });
    change(r);
    assert.deepEqual(await r.verbs.updateTexts(r.asked()), { outcome: 'refused', note: 'The text changed while this waited. Press again.' }, name);
    assert.equal(r.sends.length, 0, name);
  }
});

test('Update all after a plus that was still out: a figure the two rows shared is not left behind with the new name', async () => {
  const EVEN = { name: 'South', votes: '40' };
  const r = listRig();
  const plus = r.verbs.bump(r.on('Strap'), 'votes', 1);
  await settle();
  r.choose(EVEN);
  const press = r.verbs.updateTexts(r.asked({ name: 'South' }));
  await settle();
  assert.equal(r.sends.length, 1, 'the plus is still out');
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  assert.deepEqual(await press, { outcome: 'refused', note: 'The text changed while this waited. Press again.' });
  assert.equal(r.sends.length, 1);
  // Also on a graphic of the list that nothing would be sent of.
  const board = listRig();
  const far = board.verbs.bump(board.on('Board'), 'votes', 1);
  await settle();
  board.choose(EVEN);
  const [strap, beside] = [board.asked({ name: 'South' })[0], { ...board.asked({})[1], same: ['votes'] }];
  const both = board.verbs.updateTexts([strap], [beside]);
  await settle();
  assert.equal(board.sends.length, 1, 'it waits for the plus there');
  board.sends[0].answer.resolve({ ...noneLeft });
  await far;
  assert.equal((await both).outcome, 'refused');
  assert.equal(board.sends.length, 1);
  // Nothing of it goes, and one that shows another cue by now is no matter.
  for (const at of [beside, { ...beside, cueId: 'c9' }]) {
    const calm = listRig({ holds: [EVEN, EVEN] });
    const only = calm.verbs.updateTexts([strap], [at]);
    await settle();
    assert.deepEqual(calm.sentData(0), [['Strap', 'update', { name: 'South' }]]);
    calm.sends[0].answer.resolve({ ...noneLeft });
    assert.equal((await only).outcome, 'accepted');
  }
  // The same row, counted on air and in its cue: nothing is mixed, so the text goes.
  const own = listRig();
  own.saved.c1 = own.saved.c2 = { name: 'Nord', votes: '40' };
  const counted = own.verbs.bump(own.on('Strap'), 'votes', 1);
  await settle();
  const goes = own.verbs.updateTexts(own.asked({ name: 'Nord' }));
  await settle();
  own.sends[0].answer.resolve({ ...noneLeft });
  await counted;
  await settle();
  assert.equal(own.sends.length, 2);
  own.sends[1].answer.resolve({ ...noneLeft });
  assert.equal((await goes).outcome, 'accepted');
});

test('Update all: a look that waits goes on waiting, and the one on air goes with the texts', async () => {
  const at = (dx, place) => ({ v: 1, frame: { dx, dy: 0, s: 1, ox: 0, oy: 0 }, from: { place, frame: { width: 100, height: 50 }, stage: { width: 1920, height: 1080 } } });
  const airs = at(0, 'left');
  const r = listRig({ holds: [SOUTH, SOUTH], looks: { Strap: airs } });
  r.page.appearanceOf = async (_cue, graphic) => (graphic === 'Strap' ? at(900, 'right') : undefined);
  const press = r.verbs.updateTexts(r.asked());
  await settle();
  assert.deepEqual(r.sends[0].batches.flat().map((item) => item.msg.appearance), [airs, undefined]);
  r.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await press).outcome, 'accepted');
});

test('Update all: refused, no answer, and one graphic that the output left out', async () => {
  const failing = listRig({ holds: [SOUTH, SOUTH] });
  const failed = failing.verbs.updateTexts(failing.asked());
  await settle();
  failing.sends[0].answer.reject(new Error('boom'));
  assert.deepEqual([(await failed).outcome, (await failed).note], ['failed', 'Update failed: boom']);

  const silent = listRig({ holds: [SOUTH, SOUTH] });
  const unknown = silent.verbs.updateTexts(silent.asked());
  await settle();
  silent.sends[0].answer.reject(lost());
  assert.equal((await unknown).outcome, 'unknown');
  assert.equal(silent.sends.length, 1, 'never repeated by itself');

  const part = listRig({ holds: [SOUTH, SOUTH] });
  const missed = part.verbs.updateTexts(part.asked());
  await settle();
  part.sends[0].answer.resolve({ ...noneLeft, skipped: ['Board'] });
  assert.deepEqual(await missed, { outcome: 'accepted', note: 'C2 did not take it. Press again.' });
});

test('a row chosen, then plus and a goal on the row on air: the cue keeps the chosen row’s own figure', async () => {
  const goal = { event: 'goal', label: 'Goal', adjust: { votes: 1 }, payload: ['name'] };
  // As a real button does: an action carries the figure it moved.
  const pressSend = (_button, _bound, valueOf) => { const votes = String(Number(valueOf('votes')) + 1); return { payload: { name: valueOf('name'), votes }, fields: { votes } }; };
  for (const press of [(r) => r.verbs.bump(r.on('Strap'), 'votes', 1), (r) => r.verbs.event(r.on('Strap'), goal)]) {
    const r = listRig({ ioWith: { pressSend } });
    r.choose();
    const done = press(r);
    await settle();
    const data = JSON.stringify(r.sends[0].batches);
    assert.ok(data.includes('"votes":"41"'), `counted from air: ${data}`);
    assert.ok(!data.includes('South'), 'an action carries the row on air');
    r.sends[0].answer.resolve({ ...noneLeft });
    await done;
    await settle();
    assert.deepEqual(r.saved.c1, SOUTH);
  }
});

test('a name put right by hand, then plus, a goal and Reset: the cue takes the figure, and the name waits for its Update (#5407)', async () => {
  const goal = { event: 'goal', label: 'Goal', adjust: { votes: 1 }, payload: ['name'] };
  const pressSend = (_button, _bound, valueOf) => { const votes = String(Number(valueOf('votes')) + 1); return { payload: { name: valueOf('name'), votes }, fields: { votes } }; };
  for (const press of [(r) => r.verbs.bump(r.on('Strap'), 'votes', 1), (r) => r.verbs.event(r.on('Strap'), goal), (r) => r.verbs.snap(r.on('Strap'), null)]) {
    const r = listRig({ holds: [{ ...NORTH, name: 'Norths' }, NORTH], ioWith: { pressSend } });
    r.page.stagedFields = () => ['name'];
    const done = press(r);
    await settle();
    const data = JSON.stringify(r.sends[0].batches);
    assert.ok(!data.includes('Norths'), data);
    r.sends[0].answer.resolve({ ...noneLeft });
    await done;
    await settle();
    assert.deepEqual(r.saved.c1, { name: 'Norths', votes: data.includes('"votes":"41"') ? '41' : '40' });
  }
});

test('another computer counts and then chooses the next row: Update and Take here air that row whole (#5468)', async () => {
  const hears = (r, votes) => {
    r.verbs.heard([{ graphic: 'Strap', msg: { t: 'update', data: { votes } } }]);
    r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { ...parts.air.aired, Strap: { ...parts.air.aired.Strap, votes } } } }));
  };
  const last = (r) => r.sends.at(-1).batches.flat().find((item) => item.msg.t === 'update').msg.data;
  const presses = {
    update: (r) => r.verbs.update(r.on('Strap')),
    take: (r) => r.verbs.take(r.on('Strap').editingCue),
    'take after an Out': async (r) => {
      const off = r.verbs.outGraphic('Strap');
      await settle();
      r.sends[0].answer.resolve({ ...noneLeft });
      await off;
      return r.verbs.take(r.on('Strap').editingCue);
    },
  };
  for (const [name, press] of Object.entries(presses)) for (const chose of [true, false]) {
    const r = listRig();
    hears(r, '41');
    if (chose) {
      r.saved.c1 = SOUTH;
      r.verbs.rowCame('c1', ['name', 'votes']);
    }
    assert.deepEqual([...r.verbs.newerOnAir('Strap', 'c1')], chose ? [] : ['votes'], name);
    const done = press(r);
    for (let i = 0; i < 4; i += 1) await settle();
    assert.deepEqual(last(r), chose ? SOUTH : { ...NORTH, votes: '41' }, name);
    r.sends.at(-1).answer.resolve({ ...noneLeft });
    await done;
  }
});

test('a figure that another computer counted since the press stops the whole Update all (#5463)', async () => {
  for (const counted of [false, true]) {
    const late = { ...NORTH, votes: '38' };
    const r = listRig({ holds: [late, late] });
    const look = Promise.withResolvers();
    r.page.appearanceOf = () => look.promise;
    const press = r.verbs.updateTexts(r.asked({ votes: '38' }));
    await settle();
    if (counted) {
      r.verbs.heard([{ graphic: 'Board', msg: { t: 'update', data: { votes: '41' } } }]);
      r.session.apply((parts) => ({ ...parts, air: { ...parts.air, aired: { ...parts.air.aired, Board: { ...NORTH, votes: '41' } } } }));
    }
    look.resolve(undefined);
    await settle();
    assert.equal(r.sends.length, counted ? 0 : 1);
    r.sends[0]?.answer.resolve({ ...noneLeft });
    assert.deepEqual(await press, counted ? { outcome: 'refused', note: 'The text changed while this waited. Press again.' } : { outcome: 'accepted' });
  }
});

test('a plus pressed before the row was chosen, answered after it, is not written over the row', async () => {
  const r = listRig();
  const plus = r.verbs.bump(r.on('Strap'), 'votes', 1);
  await settle();
  r.choose();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  await settle();
  assert.deepEqual(r.saved.c1, SOUTH);
});

test('without a list’s other row a plus is written into the cue as before', async () => {
  const r = listRig();
  const plus = r.verbs.bump(r.on('Strap'), 'votes', 1);
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await plus;
  await settle();
  assert.equal(r.saved.c1.votes, '41');
});

test('an action where nobody knows what is on air leaves the list’s fields out', async () => {
  const r = listRig({ airs: {} });
  r.choose();
  const done = r.verbs.event(r.on('Strap'), { event: 'flash', label: 'Flash', payload: ['name', 'votes'] });
  await settle();
  const said = JSON.stringify({ ...r.sends[0].batches[0][0].msg, oid: null });
  assert.ok(!/South|90/.test(said), said);
  r.sends[0].answer.resolve({ ...noneLeft });
  await done;
});

test('the Live dock does not send a new name with the old row’s figures', async () => {
  const r = listRig();
  r.choose();
  const said = await r.verbs.updateText(r.on('Strap'), { name: 'South' });
  assert.deepEqual([said.outcome, said.note], ['refused', 'C1: Another row is chosen. Use Update all on the dashboard.']);
  assert.equal(r.sends.length, 0);
  // The figure is the same in both rows: the name alone is all there is to send.
  const same = listRig();
  same.choose({ name: 'South' });
  const press = same.verbs.updateText(same.on('Strap'), { name: 'South' });
  await settle();
  assert.equal(same.sends.length, 1);
  same.sends[0].answer.resolve({ ...noneLeft });
  assert.equal((await press).outcome, 'accepted');
});

test('Back and Reset after a row was chosen keep the row on air', async () => {
  for (const to of [{ reveal: 'shown' }, null]) {
    const r = listRig();
    r.choose();
    const back = r.verbs.snap(r.on('Strap'), to);
    await settle();
    const sent = JSON.stringify(r.sends[0].batches.flat().map(({ msg }) => ({ ...msg, oid: null })));
    assert.ok(!/South|90/.test(sent) && sent.includes('North'), sent);
    r.sends[0].answer.resolve({ ...noneLeft });
    await back;
    assert.deepEqual(r.saved.c1, SOUTH);
  }
});

test('Undo of a New game after a row was chosen puts the figure back on air, and not into the cue', async () => {
  const r = listRig({ ioWith: {
    movedKeys: (button) => Object.keys(button.set ?? {}),
    pressSend: (button) => ({ payload: { ...button.set }, fields: { ...button.set } }),
  } });
  const reset = r.verbs.event(r.on('Strap'), { event: 'new', label: 'New game', set: { votes: '0' } });
  await settle();
  r.sends[0].answer.resolve({ ...noneLeft });
  await reset;
  await settle();
  r.choose();
  const undoing = r.verbs.undoReset();
  await settle();
  assert.deepEqual(r.sentData(1), [['Strap', 'update', { votes: '40' }]]);
  r.sends[1].answer.resolve({ ...noneLeft });
  await undoing;
  await settle();
  assert.deepEqual(r.saved.c1, SOUTH);
});

test('a row chosen ends another page’s figure that was still held for the cue', async () => {
  for (const chosen of [true, false]) {
    const r = correctedRig();
    r.hear([{ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Corrected', f1: 'Host' } } }]);
    if (chosen) r.verbs.cueChosen('c1', { f0: 'South' });
    r.draft.c1 = { f0: 'South' };
    const updating = r.update();
    await settle();
    const { f0 } = figuresSent(r)[0];
    assert.equal(f0, chosen ? 'South' : 'Corrected');
    r.sends[0].answer.resolve({ ...noneLeft });
    await updating;
  }
});

test('a list’s Update ends when a turn before it cannot be taken, and holds nothing up', async () => {
  const r = listRig({ holds: [SOUTH, SOUTH] });
  const shared = r.page.shared;
  r.page.shared = () => Promise.reject(new Error('no share'));
  await Promise.race([r.verbs.updateTexts(r.asked()).catch(() => {}), new Promise((_, fail) => setTimeout(() => fail(new Error('hangs')), 500))]);
  r.page.shared = shared;
  const again = r.verbs.updateTexts(r.asked());
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  assert.equal((await again).outcome, 'accepted');
});

test('a graphic’s send is out until it is answered, whatever the answer', async () => {
  const r = listRig({ holds: [SOUTH, SOUTH] });
  for (const answer of ['resolve', 'reject']) {
    const press = r.verbs.updateTexts(r.asked());
    await settle();
    assert.deepEqual(['Strap', 'Board', 'Clock'].map(r.verbs.sendOut), [true, true, false]);
    r.sends.at(-1).answer[answer](answer === 'resolve' ? { ...noneLeft } : new Error('boom'));
    await press;
    assert.equal(r.verbs.sendOut('Strap'), false);
  }
});

// ── A folder's late Out over these verbs (#4934, evidence/fix-4934.md) ──────────────────────────

const { createFolderPlayout } = await import('../src/control/folderPlayout.ts');

/** A folder of graphic cues, with a clip whose Out waits for the test, on the rig's real verbs. */
function folderOver(r, { mode = 'together', clip = false, ids = ['a'], template = false, inOrder = r.verbs.inOrder, places = {} } = {}) {
  const folder = { id: 'F', name: 'Opening', mode };
  const at = { a: 'Strap', b: 'Score', z: 'Strap', ...places };
  const graphics = ids.map((id) => graphicCue(id, at[id], {}, { folderId: 'F' }));
  const vt = { id: 'vt', sourceId: 'vt', source: 'playout', label: 'vt', values: {}, folderId: 'F' };
  const item = { id: 'vt', adapter: 'casparcg', kind: template ? 'template' : 'media', name: 'VT', channel: 2, layer: 10 };
  const members = clip ? [vt, ...graphics] : graphics;
  const cues = [...members, graphicCue('z', 'Strap')];
  const clipOut = held();
  const said = [];
  const outputs = { why: null };
  let owed = {};
  // The page reads the marker it last drew, one turn of the loop behind the session.
  let drawn = r.liveCue();
  r.session.air.subscribe(() => setImmediate(() => { drawn = r.liveCue(); }));
  let onAir = clip ? { vt: { cueId: 'vt', slot: { adapter: 'casparcg', channel: 2, layer: 10 } } } : {};
  const { verbs } = r;
  const page = {
    cues, folders: new Map([['F', folder]]), members: new Map([['F', members]]), items: [item],
    itemOf: (c) => (c.source === 'playout' ? item : null),
    graphicOf: (c) => c.graphic ?? null,
    get folderSteps() { return r.session.folders.get().folderSteps; },
    stepMembers: () => members.map((c) => ({ id: c.id, graphic: true, replaces: c.id })),
    folderName: (f) => f.name, takeBlocker: () => null, stepBlocker: () => null,
    offOutputs: () => outputs.why,
    together: { items: [item], addressOf: () => '2-10', graphicOf: (c) => (c.graphic ? { name: c.graphic, layer: c.graphic === 'Strap' ? 20 : 30 } : null), ability: () => null, blockerOf: () => null, controlBlockerOf: () => null },
    ownership: () => ({ onAir, unidentified: [] }),
    openTakes: () => [], unmarked: () => [], airsAt: () => null, owedTakes: () => owed,
    liveCueOf: () => drawn, liveCueNow: r.liveCue,
    setLiveCue: (fold) => r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: fold(parts.air.liveCue) } })),
    serverVerb: async (c, verb) => {
      if (verb !== 'out') return null;
      await clipOut.promise;
      onAir = {};
      return { ok: true, note: '', accepted: [] };
    },
    takeGraphic: (c, label, press) => verbs.pressGraphic(c, label, false, press),
    takeCue: verbs.take,
    stepOuts: verbs.stepOuts, isUp: verbs.isUp, onLayer: verbs.onLayer, judgeOut: verbs.judgeOut,
    pressed: verbs.pressed, takenAfter: verbs.takenAfter, outOver: verbs.outOver, answered: verbs.answered, inOrder, outOf: verbs.outOf,
    send: verbs.send, flush: async () => {}, note: (text) => said.push(text), noteOver: () => {},
  };
  const fp = createFolderPlayout(r.session, { now: () => 1000 }, () => page);
  const cueOf = (id) => cues.find((c) => c.id === id);
  return { fp, page, folder, said, clipOut, outputs, cueOf, owes: (map) => { owed = map; }, take: (id) => void verbs.takeGraphic(cueOf(id), 'Take') };
}
/** The commands that left, in order: `take` or `out` with the graphic. */
const wentOut = (r) => r.sends.map((s) => { const items = s.batches.flat(); return `${items.some((i) => i.msg.t === 'play') ? 'take' : 'out'} ${[...new Set(items.map((i) => i.graphic))].join('+')}`; });
const lands = async (r, i) => { r.sends[i].answer.resolve({ ...noneLeft }); await settle(); };
const fails = async (r, i, more = {}) => { r.sends[i].answer.reject(Object.assign(new Error('refused'), more)); await settle(); };

for (const fast of [true, false]) {
  const marks = fast ? 'marked at the press' : 'marked by its answer';

  test(`#5274: a graphic with a press still out as a folder's Out is pressed is judged once that is answered (${marks})`, async () => {
    // An outside cue's Take, or this page's own Out, is out there.
    for (const clip of [true, false]) for (const [first, answer, outs] of [['z', fails, 1], ['z', lands, 0], ['out', fails, 1], ['out', lands, 0]]) {
      const r = rig({ fast, liveCue: { Strap: 'a' } });
      const f = folderOver(r, { clip });
      if (first === 'out') void r.verbs.outGraphic('Strap');
      else f.take(first);
      await settle();
      const done = f.fp.out(f.folder);
      await settle();
      assert.equal(r.sends.length, 1, 'nothing is known to be the folder\'s there yet');
      await answer(r, 0);
      // It does not wait for the clip.
      assert.equal(r.sends.length - 1, outs, `${first} ${answer.name}`);
      f.clipOut.resolve();
      if (outs) await lands(r, 1);
      await done;
      assert.equal(r.liveCue().Strap, outs || first === 'out' ? undefined : 'z');
    }
  });

  test(`#4934: a late Out waits for the Take pressed since, and goes only when that failed or never answered (${marks})`, async () => {
    for (const [what, stays] of [['lands', true], ['fails', false], ['none', false], ['another cue', true]]) {
      const r = rig({ fast, liveCue: { Strap: 'a' } });
      const f = folderOver(r, { clip: true });
      f.take('z');
      await settle();
      const done = f.fp.out(f.folder);
      f.take('a');
      await settle();
      await fails(r, 0);
      f.clipOut.resolve();
      await settle();
      assert.deepEqual(wentOut(r), ['take Strap', 'take Strap'], 'it waits');
      if (what === 'lands') await lands(r, 1);
      if (what === 'none') { r.timers.at(-1)(); await settle(); }
      // Another screen's cue is there now, which is why the new Take was refused.
      if (what === 'another cue') {
        const items = [{ graphic: 'Strap', msg: { t: 'cue', cue: 'other', oid: 'theirs' } }];
        r.verbs.heard(items);
        r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'other' } } }));
      }
      if (what === 'fails' || what === 'another cue') await fails(r, 1, what === 'fails' ? {} : { stale: true });
      assert.deepEqual(wentOut(r).slice(2), stays ? [] : ['out Strap'], what);
      if (!stays) await lands(r, 2);
      await done;
    }
  });

  for (const mode of ['together', 'manual']) {
    test(`#4934: a graphic a stopped ${mode === 'manual' ? 'step' : 'Take'} put up late comes off, unless taken since the newest press that stopped it (${marks})`, async () => {
      for (const stop of ['out', 'all-out']) {
        for (const [what, stays] of [['nothing', false], ['lands', true], ['fails', false], ['none', false], ['out again', false], ['another cue', true], ['refused for another screen', true]]) {
          const r = rig({ fast });
          // Sends with no order: the Out behind the Take may have landed before it, so the late one still goes.
          const f = folderOver(r, { mode, inOrder: () => false });
          const run = mode === 'manual' ? f.fp.step(f.folder) : f.fp.take(f.folder);
          await settle();
          assert.deepEqual(wentOut(r), ['take Strap']);
          const press = () => void (stop === 'out' ? f.fp.out(f.folder) : f.fp.stopAll('all-out'));
          press();
          await settle();
          // Its own Out, where the page marked the Take at the press.
          for (let i = 1; i < r.sends.length; i += 1) await lands(r, i);
          if (what !== 'nothing') f.take(what === 'another cue' ? 'z' : 'a');
          await settle();
          const again = r.sends.length - 1;
          if (what === 'out again') { await lands(r, again); press(); await settle(); for (let i = again + 1; i < r.sends.length; i += 1) await lands(r, i); }
          const before = r.sends.length;
          await lands(r, 0);
          if (what === 'lands' || what === 'another cue') await lands(r, again);
          if (what === 'fails') await fails(r, again);
          if (what === 'refused for another screen') {
            r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue: 'other', oid: 'theirs' } }]);
            r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { Strap: 'other' } } }));
            await fails(r, again, { stale: true });
          }
          if (what === 'none') { assert.equal(r.sends.length, before, 'it waits'); r.timers.at(-1)(); await settle(); }
          const name = `${stop}, ${what}`;
          assert.deepEqual(wentOut(r).slice(before), stays ? [] : ['out Strap'], name);
          if (!stays) await lands(r, before);
          await run;
          if (what === 'another cue') assert.ok(f.said.some((n) => /\bZ\b/.test(n)), `${name}: said`);
        }
      }
    });
  }

  test(`#4934: a step that waited leaves a graphic taken since its press on, and takes nothing (${marks})`, async () => {
    for (const waits of ['template', 'outputs']) {
      for (const again of [false, true]) {
        const r = rig({ fast, liveCue: { Strap: 'a' } });
        const f = folderOver(r, { mode: 'manual', ids: ['a', 'b'], clip: waits === 'template', template: true });
        const outputs = held();
        if (waits === 'outputs') f.outputs.why = outputs.promise;
        r.session.apply((parts) => ({ ...parts, folders: { ...parts.folders, folderSteps: { F: 'a' } } }));
        const step = f.fp.step(f.folder);
        await settle();
        if (again) f.take('a');
        await settle();
        if (again) await lands(r, 0);
        f.clipOut.resolve();
        outputs.resolve(null);
        await settle();
        if (again) {
          assert.deepEqual(wentOut(r), ['take Strap']);
          assert.deepEqual(f.said, ['B was not taken: what it replaces was pressed again.']);
        } else {
          assert.deepEqual(wentOut(r), ['out Strap']);
          await lands(r, 0);
          assert.deepEqual(wentOut(r), ['out Strap', 'take Score']);
          await lands(r, 1);
        }
        await step;
      }
    }
  });
}

test('#4934: a graphic whose Take is not answered goes off in a send of its own, so its refusal keeps no other on', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const f = folderOver(r, { ids: ['a', 'b'] });
  f.take('b');
  await settle();
  const done = f.fp.out(f.folder);
  await settle();
  assert.deepEqual(wentOut(r), ['take Score', 'out Score', 'out Strap']);
  await lands(r, 0);
  await fails(r, 1, { stale: true });
  await lands(r, 2);
  await done;
  assert.equal(r.liveCue().Strap, undefined);
  assert.match(f.said.at(-1), /^Out: Opening did not take all of it off\./);
});

test('#4934: a Take pressed once more while a late Out waits for the one before it stays on air', async () => {
  for (const fast of [true, false]) {
    for (const where of ['Out', 'stopped Take', 'step']) {
      for (const first of ['fails', 'none']) {
        const r = rig({ fast, liveCue: where === 'stopped Take' ? {} : { Strap: 'a' } });
        const f = folderOver(r, { mode: where === 'step' ? 'manual' : 'together', ids: ['a', 'b'].slice(0, where === 'step' ? 2 : 1), clip: where !== 'stopped Take', template: where === 'step', ...(where === 'stopped Take' ? { inOrder: () => false } : {}) });
        let waits;
        if (where === 'step') {
          r.session.apply((parts) => ({ ...parts, folders: { ...parts.folders, folderSteps: { F: 'a' } } }));
          waits = f.fp.step(f.folder);
        } else {
          if (where === 'Out') f.take('z');
          else waits = f.fp.take(f.folder);
          await settle();
          const out = f.fp.out(f.folder);
          waits ??= out;
          await settle();
          for (let i = 1; i < r.sends.length; i += 1) await lands(r, i);
        }
        await settle();
        f.take('a');
        await settle();
        const one = r.sends.length - 1;
        if (where === 'stopped Take') await lands(r, 0);
        else if (where === 'Out') await fails(r, 0);
        f.clipOut.resolve();
        await settle();
        f.take('a');
        await settle();
        const two = r.sends.length - 1;
        if (first === 'fails') await fails(r, one);
        else { r.timers.at(-1)(); await settle(); }
        const name = `${where}, ${first}, ${fast}`;
        assert.equal(r.sends.length - 1, two, `${name}: it waits for the newer one`);
        await lands(r, two);
        if (first === 'none') await lands(r, one);
        await waits;
        assert.equal(r.sends.length - 1, two, `${name}: and leaves it on`);
        assert.equal(r.liveCue().Strap, 'a', name);
      }
    }
  }
});

test('#4934: a late Out behind another cue\'s Take waits for it once', async () => {
  const r = rig();
  const f = folderOver(r, { inOrder: () => false });
  const run = f.fp.take(f.folder);
  await settle();
  void f.fp.out(f.folder);
  await settle();
  f.take('z');
  await settle();
  const timers = r.timers.length;
  await lands(r, 0);
  assert.equal(r.timers.length, timers + 1);
  r.timers.at(-1)();
  await settle();
  assert.equal(r.timers.length, timers + 1);
  await lands(r, r.sends.length - 1);
  await run;
});

test('#4934: a second Out of the folder, or All out, pressed while a late Out waits speaks for the graphic', async () => {
  for (const next of ['out', 'all-out']) {
    const r = rig({ fast: true, liveCue: { Strap: 'a' } });
    const f = folderOver(r, { clip: true });
    f.take('z');
    await settle();
    const first = f.fp.out(f.folder);
    f.take('a');
    await settle();
    await fails(r, 0);
    f.clipOut.resolve();
    await settle();
    const before = r.sends.length;
    const second = next === 'out' ? f.fp.out(f.folder) : f.fp.stopAll('all-out');
    await settle();
    const mine = r.sends.length;
    assert.equal(mine - before, next === 'out' ? 1 : 0);
    await fails(r, 1);
    assert.equal(r.sends.length, mine, `${next}: the first Out sends nothing more`);
    for (let i = before; i < mine; i += 1) await lands(r, i);
    await Promise.all([first, second]);
  }
});

test('#4934: a One-by-one folder\'s last press leaves a graphic taken since on, and ends as before', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const f = folderOver(r, { mode: 'manual', clip: true, template: true });
  r.session.apply((parts) => ({ ...parts, folders: { ...parts.folders, folderSteps: { F: 'a' } } }));
  const step = f.fp.step(f.folder);
  await settle();
  f.take('a');
  await settle();
  await lands(r, 0);
  f.clipOut.resolve();
  await step;
  assert.deepEqual(wentOut(r), ['take Strap']);
  assert.deepEqual([f.said, r.session.folders.get().folderSteps], [['✓ Opening: back to its first cue'], { F: null }]);
});

test('#4934: another cue taken while a stopped Take\'s late Out waits stays, and is named', async () => {
  const r = rig();
  const f = folderOver(r, { inOrder: () => false });
  const run = f.fp.take(f.folder);
  await settle();
  void f.fp.out(f.folder);
  await settle();
  await lands(r, 1);
  f.take('a');
  await settle();
  await lands(r, 0);
  f.take('z');
  await settle();
  const all = r.sends.length;
  await lands(r, all - 2);
  await lands(r, all - 1);
  await run;
  assert.equal(r.sends.length, all);
  assert.match(f.said.at(-1), /\bZ is on Strap now/);
});

test('#4934: a graphic taken since stays when another cue pressed on it after that is refused', async () => {
  for (const fast of [true, false]) {
    for (const where of ['Out', 'stopped Take']) {
      for (const pressed of ['before the late look', 'while it waits']) {
        const r = rig({ fast, liveCue: where === 'Out' ? { Strap: 'a' } : {} });
        const f = folderOver(r, where === 'Out' ? {} : { inOrder: () => false });
        let run;
        if (where === 'Out') f.take('z');
        else run = f.fp.take(f.folder);
        await settle();
        const out = f.fp.out(f.folder);
        await settle();
        for (let i = 1; i < r.sends.length; i += 1) await lands(r, i);
        const late = () => (where === 'Out' ? fails(r, 0) : lands(r, 0));
        f.take('a');
        await settle();
        const again = r.sends.length - 1;
        if (pressed === 'while it waits') await late();
        else await lands(r, again);
        f.take('z');
        await settle();
        const other = r.sends.length - 1;
        if (pressed === 'while it waits') await lands(r, again);
        else await late();
        await fails(r, other);
        await (run ?? out);
        const name = `${where}, ${pressed}, ${fast}`;
        assert.equal(r.sends.length - 1, other, `${name}: no Out follows`);
        assert.equal(r.liveCue().Strap, 'a', name);
      }
    }
  }
});

/** A folder's Out that waited for an outside Take, refused now, and whose graphic, taken again since, has no answer yet. */
async function lateOutWaits(more) {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const f = folderOver(r, { clip: true, ...more });
  f.take('z');
  await settle();
  const out = f.fp.out(f.folder);
  f.take('a');
  await settle();
  await fails(r, 0);
  f.clipOut.resolve();
  await settle();
  assert.deepEqual(wentOut(r), ['take Strap', 'take Strap'], 'it waits');
  return { r, f, out };
}

test('#4934: All out that leaves an OBS scene on does not end that scene\'s late Out', async () => {
  for (const [keep, outs] of [[new Set(['F']), 1], [undefined, 0]]) {
    const { r, f, out } = await lateOutWaits();
    await f.fp.stopAll('all-out', keep);
    await fails(r, 1);
    assert.equal(r.sends.length - 2, outs);
    if (outs) await lands(r, 2);
    await out;
    assert.equal(f.said.at(-1), outs ? '✓ Out: Opening' : undefined);
  }
});

test('#4934: an Out that a second one replaced says nothing over what the second one said', async () => {
  const { r, f, out } = await lateOutWaits();
  const second = f.fp.out(f.folder);
  await settle();
  await fails(r, 2);
  await second;
  await fails(r, 1);
  await out;
  assert.equal(r.sends.length, 3);
  assert.equal(f.said.length, 1);
  assert.match(f.said.at(-1), /^Out: Opening did not take all of it off\./);
});

test('#4934: a step stopped while it waits for a new Take sends no Out of its own', async () => {
  const r = rig({ liveCue: { Strap: 'a' } });
  const f = folderOver(r, { mode: 'manual', ids: ['a', 'b'], clip: true, template: true });
  r.session.apply((parts) => ({ ...parts, folders: { ...parts.folders, folderSteps: { F: 'a' } } }));
  const step = f.fp.step(f.folder);
  await settle();
  f.take('a');
  f.clipOut.resolve();
  await settle();
  await f.fp.stopAll('all-out');
  await fails(r, 0);
  await step;
  assert.deepEqual(wentOut(r), ['take Strap']);
  assert.deepEqual(f.said, []);
});

test('#4934: a graphic taken since with no answer, and heard later by its row, stays on air', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const f = folderOver(r, { clip: true });
  f.take('z');
  await settle();
  const out = f.fp.out(f.folder);
  f.take('a');
  await settle();
  await fails(r, 1, { unanswered: true });
  r.verbs.heard(r.sends[1].batches.flat());
  await fails(r, 0);
  assert.equal(r.liveCue().Strap, 'a');
  f.clipOut.resolve();
  await out;
  assert.equal(r.sends.length, 2);
  assert.equal(r.liveCue().Strap, 'a');
});

// ── A folder's Out over presses with no answer (#5274, evidence/fix-5274.md) ─────────────────────

/** Another screen's Take, as the log brings it. */
const elsewhere = (r, cue) => {
  r.verbs.heard([{ graphic: 'Strap', msg: { t: 'cue', cue, oid: `theirs-${cue}` } }]);
  r.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: { ...parts.air.liveCue, Strap: cue } } }));
};

for (const fast of [true, false]) {
  const marks = fast ? 'marked at the press' : 'marked by its answer';

  test(`#5274: a folder's Out goes at the press behind a Take of its cue, and that is its only one (${marks})`, async () => {
    for (const by of ['the cue', 'the folder', 'a step']) for (const clip of by === 'the cue' ? [true, false] : [false]) {
      for (const [out, again] of [[lands, false], [lands, true], [fails, false]]) {
        const r = rig({ fast });
        const f = folderOver(r, { clip, mode: by === 'a step' ? 'manual' : 'together' });
        const run = by === 'the cue' ? f.take('a') : by === 'a step' ? f.fp.step(f.folder) : f.fp.take(f.folder);
        await settle();
        const done = f.fp.out(f.folder);
        await settle();
        const name = `${by}, ${clip}, ${out.name}, ${again}`;
        assert.deepEqual(wentOut(r), ['take Strap', 'out Strap'], name);
        f.clipOut.resolve();
        await out(r, 1);
        if (again) elsewhere(r, 'a');
        await lands(r, 0);
        const late = by !== 'the cue' && out === fails;
        assert.equal(r.sends.length, late ? 3 : 2, name);
        if (late) await lands(r, 2);
        await Promise.all([run, done]);
        if (again) assert.equal(r.liveCue().Strap, 'a', name);
      }
    }
  });

  test(`#5274: an outside cue under the folder's refused Take stays on (${marks})`, async () => {
    for (const under of ['landed', 'out']) for (const answer of [lands, fails]) {
      const r = rig({ fast, liveCue: under === 'landed' ? { Strap: 'z' } : {} });
      const f = folderOver(r);
      if (under === 'out') f.take('z');
      await settle();
      f.take('a');
      await settle();
      const mine = r.sends.length - 1;
      const done = f.fp.out(f.folder);
      await settle();
      assert.equal(r.sends.length, mine + 1, 'it waits');
      if (under === 'out') await lands(r, 0);
      await answer(r, mine);
      const outs = answer === lands ? 1 : 0;
      assert.equal(r.sends.length - mine - 1, outs, `${under}, ${answer.name}`);
      if (outs) await lands(r, mine + 1);
      await done;
      assert.equal(r.liveCue().Strap, outs ? undefined : 'z');
    }
  });

  test(`#5274: what another screen or a timed cue takes while a folder's Out waits stays on (${marks})`, async () => {
    for (const [who, cue] of [['screen', 'a'], ['screen', 'other'], ['timed', 'a']]) {
      const r = rig({ fast, liveCue: { Strap: 'a' } });
      const f = folderOver(r);
      f.take('z');
      await settle();
      const done = f.fp.out(f.folder);
      await settle();
      if (who === 'screen') elsewhere(r, cue);
      else {
        void r.verbs.takeGraphic(f.cueOf('a'), 'Take', false, Promise.resolve(true));
        await settle();
      }
      const before = r.sends.length;
      await fails(r, 0, who === 'screen' ? { stale: true } : {});
      if (who === 'timed') await lands(r, 1);
      await done;
      assert.equal(r.sends.length, before, `${who}, ${cue}: no Out`);
      assert.equal(r.liveCue().Strap, cue);
      assert.equal(f.said.at(-1), who === 'screen' && cue === 'a' ? 'Out: Opening did not take all of it off. A was taken on another screen, so it stays on.' : '✓ Out: Opening');
    }
  });
}

test('#5274: with no answer in 4 s a folder\'s Out judges what is marked then', async () => {
  for (const [fast, outs] of [[true, 0], [false, 1]]) {
    const r = rig({ fast, liveCue: { Strap: 'a' } });
    const f = folderOver(r);
    f.take('z');
    await settle();
    const done = f.fp.out(f.folder);
    await settle();
    assert.equal(r.sends.length, 1);
    r.timers.at(-1)();
    await settle();
    assert.equal(r.sends.length - 1, outs);
    if (outs) await lands(r, 1);
    await done;
  }
});

test('#5274: a settled graphic leaves at the press while another one of the folder waits', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a', Score: 'b' } });
  const f = folderOver(r, { ids: ['a', 'b'] });
  f.take('z');
  await settle();
  const done = f.fp.out(f.folder);
  await settle();
  assert.deepEqual(wentOut(r), ['take Strap', 'out Score']);
  await fails(r, 0);
  assert.deepEqual(wentOut(r), ['take Strap', 'out Score', 'out Strap']);
  await lands(r, 1);
  await lands(r, 2);
  await done;
  assert.deepEqual(f.said, ['✓ Out: Opening']);
});

test('#5274: a Take in doubt under a pending outside Take is judged once that is answered', async () => {
  for (const up of [true, false]) {
    const r = rig({ fast: true, liveCue: up ? { Strap: 'a' } : {} });
    const f = folderOver(r);
    f.owes({ Strap: { cue: 'a' } });
    f.take('z');
    await settle();
    const done = f.fp.out(f.folder);
    await settle();
    assert.equal(r.sends.length, 1);
    await fails(r, 0);
    assert.deepEqual(wentOut(r), ['take Strap', 'out Strap'], up ? 'up again' : 'in doubt');
    await lands(r, 1);
    await done;
    assert.deepEqual(f.said, ['✓ Out: Opening']);
  }
});

test('#5274: the dashboard\'s folder button, which sends a cue\'s own Out, sends one for the graphic', async () => {
  for (const by of ['the cue', 'the folder']) {
    const r = rig();
    const f = folderOver(r);
    const run = by === 'the cue' ? f.take('a') : f.fp.take(f.folder);
    await settle();
    const done = f.fp.out(f.folder, [{ cue: f.cueOf('a'), send: () => r.verbs.press(f.cueOf('a'), 'out', 'button') }]);
    await settle();
    await lands(r, 1);
    await lands(r, 0);
    await Promise.all([run, done]);
    assert.deepEqual(wentOut(r), ['take Strap', 'out Strap'], by);
  }
});

test('#5274: the Out of a Take in doubt is the folder\'s only one for that graphic too', async () => {
  for (const [answer, outs] of [[lands, 2], [fails, 3]]) {
    const r = rig();
    const f = folderOver(r);
    f.owes({ Strap: { cue: 'a' } });
    const run = f.fp.take(f.folder);
    await settle();
    const done = f.fp.out(f.folder);
    await settle();
    await answer(r, 1);
    await lands(r, 0);
    assert.equal(r.sends.length, outs);
    if (outs === 3) await lands(r, 2);
    await Promise.all([run, done]);
  }
});

test('#5274: a folder\'s Out waits for the Outs of a step and of a Take on the same layer too', async () => {
  for (const answer of [fails, lands]) {
    const r = rig({ fast: true, liveCue: { Strap: 'a' } });
    const f = folderOver(r);
    void r.verbs.send([[{ graphic: 'Strap', msg: { t: 'stop' } }, { graphic: 'Strap', msg: { t: 'cue', cue: null } }]], 'Out');
    await settle();
    const done = f.fp.out(f.folder);
    await settle();
    assert.equal(r.sends.length, 1, 'it waits');
    await answer(r, 0);
    const outs = answer === fails ? 1 : 0;
    assert.equal(r.sends.length - 1, outs);
    if (outs) await lands(r, 1);
    await done;
    assert.equal(r.liveCue().Strap, undefined);
  }
});

test('#5274: a stopped Take sends no Out of its own where the folder\'s Out waited and settled it', async () => {
  for (const fast of [true, false]) for (const theirs of [false, true]) {
    const r = rig({ fast, liveCue: { Strap: 'z' } });
    const f = folderOver(r);
    const run = f.fp.take(f.folder);
    await settle();
    const done = f.fp.out(f.folder);
    await settle();
    if (theirs) elsewhere(r, 'a');
    await lands(r, 0);
    assert.equal(r.sends.length, theirs ? 1 : 2);
    if (!theirs) await lands(r, 1);
    await Promise.all([run, done]);
    assert.equal(r.sends.length, theirs ? 1 : 2);
    assert.equal(r.liveCue().Strap, theirs ? 'a' : undefined);
  }
});

test('#5274: the dashboard\'s folder button takes off whichever of two cues on one graphic landed', async () => {
  const r = rig();
  const f = folderOver(r, { ids: ['a', 'b'], places: { b: 'Strap' } });
  f.take('a');
  await settle();
  f.take('b');
  await settle();
  const own = ['a', 'b'].map((id) => ({ cue: f.cueOf(id), send: () => r.verbs.press(f.cueOf(id), 'out', 'button') }));
  const done = f.fp.out(f.folder, own);
  await settle();
  const sent = r.sends.length;
  for (let i = 0; i < sent; i += 1) await lands(r, i);
  await done;
  assert.deepEqual(wentOut(r), ['take Strap', 'take Strap', 'out Strap']);
  assert.equal(r.liveCue().Strap, undefined);
});

test('#5274: a Take replayed while a reloaded page catches up is not another screen\'s newer one', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const w = bootingWire(r);
  await w.resolved({ Strap: 'a' });
  const f = folderOver(r);
  f.take('z');
  await settle();
  const done = f.fp.out(f.folder);
  await settle();
  w.hear([{ graphic: 'Strap', msg: { t: 'cue', cue: 'a', oid: 'older' } }]);
  await fails(r, 0);
  assert.equal(r.sends.length, 2);
  await lands(r, 1);
  await done;
  w.stop();
});

test('#5274: a folder\'s Out tells the other pages that it is over where its graphic only waits', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const f = folderOver(r, { clip: true });
  f.page.others = { graphics: ['Strap'], readLog: () => {}, sendsOf: r.verbs.sendsOf };
  void r.verbs.outGraphic('Strap');
  await settle();
  const done = f.fp.out(f.folder);
  await settle();
  assert.equal(r.sends[1].batches.flat()[0].msg.ends?.of, 'F');
  await lands(r, 0);
  await lands(r, 1);
  f.clipOut.resolve();
  await done;
  assert.equal(r.sends.length, 2);
});

test('#5274: a folder\'s Out says what stayed of a graphic it waited for', async () => {
  const said = [];
  for (const [owed, first, answers] of [[{}, 'out', [fails, fails]], [{ Strap: { cue: 'a' } }, 'z', [lands]]]) {
    const r = rig({ fast: true, liveCue: owed.Strap ? {} : { Strap: 'a' } });
    const f = folderOver(r);
    f.owes(owed);
    if (first === 'out') void r.verbs.outGraphic('Strap');
    else f.take(first);
    await settle();
    const done = f.fp.out(f.folder);
    await settle();
    for (const [i, answer] of answers.entries()) await answer(r, i);
    await done;
    assert.equal(r.sends.length, answers.length);
    said.push(f.said.at(-1));
  }
  assert.deepEqual(said, [
    'Out: Opening did not take all of it off. Out failed: refused',
    'Out: Opening did not take all of it off. A may be on air. Out of A was not sent: Z is on Strap now.',
  ]);
});

test('#5274: a Take that a publish makes while a folder\'s Out waits is not a newer press, so the cue goes off', async () => {
  const r = rig({ fast: true, liveCue: { Strap: 'a' } });
  const f = folderOver(r);
  void r.verbs.outGraphic('Strap');
  await settle();
  const done = f.fp.out(f.folder);
  await settle();
  void r.verbs.joinGraphic(f.cueOf('a'));
  await settle();
  await lands(r, 1);
  await fails(r, 0);
  assert.deepEqual(wentOut(r), ['out Strap', 'take Strap', 'out Strap']);
  await lands(r, 2);
  await done;
  assert.equal(r.liveCue().Strap, undefined);
});

// ── A PLUS OR MINUS THAT GOES TO PREVIEW (docs/work-specs/dashboard-pages/waiting-rules.md) ──

/** What an action's press moves and sends, as the page works it out. */
const actionIo = {
  movedKeys: (button) => [...Object.keys(button.adjust ?? {}), ...Object.keys(button.set ?? {})],
  pressSend: (button, _bound, valueOf) => {
    const moved = { ...Object.fromEntries(Object.entries(button.adjust ?? {}).map(([k, d]) => [k, String(Number(valueOf(k) ?? 0) + d)])), ...button.set };
    return { payload: moved, fields: moved };
  },
};
/** Score's cue c1 on air at 3, and its page: `toPreview` and `toAir` press a figure, `update` sends the cue. */
function waitRig(options = {}) {
  const clock = { now: 1_000 };
  const cues = options.cues ?? [graphicCue('c1', 'Score', { home: '3', away: '1', name: 'HIFK' })];
  const r = countRig({ liveCue: { Score: 'c1' }, aired: { Score: { home: '3', away: '1', name: 'HIFK' } }, cues, ...options, ioWith: { now: () => clock.now, ...actionIo, ...options.ioWith } });
  const cueOf = (id) => (r.saved[id] ? graphicCue(id, 'Score', { ...r.saved[id] }) : undefined);
  r.page.savedValues = (id) => r.saved[id];
  r.page.cueView = (cue) => ({ values: { ...(r.saved[cue.id] ?? cue.values) } });
  r.page.cueById = cueOf;
  r.page.fieldLabel = (_graphic, key) => ({ home: 'NPI', away: 'KPK' })[key];
  const view = () => sel({ editingCue: cueOf('c1'), airCue: cueOf('c1'), selectedGraphic: 'Score', editingIsLive: true, selectedLayerLive: true });
  const reads = () => r.verbs.cuesRead(cues.map((c) => cueOf(c.id)));
  const answerLast = async (answer) => { if (answer) r.sends.at(-1).answer.reject(answer); else r.sends.at(-1).answer.resolve({ ...noneLeft }); await settle(); };
  const toPreview = async (delta = 1, field = 'home') => { const done = await r.verbs.countToPreview('Score', field, delta, { cue: 'c1' }); reads(); return done; };
  const toAir = async (delta = 1, answer) => { const done = r.verbs.count('Score', 'home', delta, { cue: 'c1' }); await settle(); await answerLast(answer); const d = await done; if (!answer) hearRows(r, r.sends.at(-1).batches[0]); await settle(); reads(); return d; };
  const update = async (answer) => {
    const count = r.sends.length;
    const done = r.verbs.update(view());
    for (let i = 0; i < 4; i += 1) await settle();
    if (r.sends.length > count) await answerLast(answer);
    const d = await done;
    return { ...d, data: r.sends.length > count ? r.sends.at(-1).batches[0][0].msg.data : null };
  };
  /** A colleague's figure, as the log brings it. */
  const colleague = (home) => hearRows(r, [{ graphic: 'Score', msg: { t: 'update', data: { home }, oid: 'other-screen' } }]);
  return { ...r, clock, view, reads, toPreview, toAir, update, colleague };
}

test('To Preview: presses change the cue and send nothing, and one Update sends the sum', async () => {
  const r = waitRig();
  for (const delta of [1, 1, 1, -1]) assert.equal((await r.toPreview(delta)).outcome, 'accepted');
  assert.deepEqual([r.home(), r.sends.length, r.session.air.get().aired.Score.home], ['5', 0, '3']);
  assert.deepEqual(r.verbs.waiting.inCue('c1').map((w) => w.figure), ['5']);
  const sent = await r.update();
  assert.deepEqual([sent.outcome, sent.data.home], ['accepted', '5']);
  assert.deepEqual(r.verbs.waiting.inCue('c1'), []);
});

test('To Preview: presses at once are all counted, and an Update pressed right after them waits for them', async () => {
  const r = waitRig();
  const presses = Promise.all([1, 1, 1].map((delta) => r.verbs.countToPreview('Score', 'home', delta, { cue: 'c1' })));
  const sent = await r.update();
  assert.ok((await presses).every((d) => d.outcome === 'accepted'));
  assert.equal(sent.data.home, '6');
});

test('To Preview: a minus that brings back the figure on air leaves nothing waiting', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(-1);
  assert.deepEqual([r.home(), r.verbs.waiting.inCue('c1')], ['3', []]);
});

test('To Preview never goes on air by itself: shared, source, typed, not read, another cue, a Take with no answer', async () => {
  const cases = {
    shared: [{ bound: { Score: { home: 'match.home' } } }, /shared data/],
    source: [{ candidates: { c1: ['home'] } }, /source/],
    typed: [{ typedAiring: ['Score'] }, /typed data/],
  };
  for (const [name, [options, says]] of Object.entries(cases)) {
    const r = waitRig(options);
    const done = await r.toPreview();
    assert.match(done.note, says, name);
    assert.deepEqual([done.outcome === 'accepted', r.sends.length, r.home()], [false, 0, '3'], name);
  }
  const unread = waitRig();
  unread.page.airKnown = () => false;
  assert.match((await unread.toPreview()).note, /has not read yet/);
  const other = waitRig();
  const done = await other.verbs.countToPreview('Score', 'home', 1, { cue: 'c9' });
  assert.deepEqual([done.outcome === 'accepted', other.sends.length, other.home()], [false, 0, '3']);
  const lostTake = waitRig({ cues: [graphicCue('c1', 'Score', { home: '3' }), graphicCue('c2', 'Score', { home: '0' })] });
  const taking = lostTake.verbs.take(graphicCue('c2', 'Score', { home: '0' }));
  await settle();
  lostTake.sends[0].answer.reject(lost());
  await taking;
  const sends = lostTake.sends.length;
  assert.notEqual((await lostTake.toPreview()).outcome, 'accepted');
  assert.equal(lostTake.sends.length, sends);
});

test('To Preview off air counts in the cue, and where the graphic comes on air before its turn it still sends nothing', async () => {
  const off = countRig();
  assert.equal((await off.verbs.countToPreview('Score', 'home', 1)).outcome, 'accepted');
  assert.deepEqual([off.home(), off.sends.length], ['4', 0]);
  const r = countRig({ flushHeld: true });
  r.page.savedValues = (id) => r.saved[id];
  r.page.cueById = (id) => (id === 'c1' ? graphicCue('c1', 'Score', { ...r.saved.c1 }) : undefined);
  const taking = r.verbs.take(graphicCue('c1', 'Score', { home: '3' }));
  await settle();
  const plus = r.verbs.countToPreview('Score', 'home', 1);
  for (const f of r.flushes) f.resolve();
  await settle();
  for (const send of r.sends) send.answer.resolve({ ...noneLeft });
  await taking;
  await plus;
  assert.equal(r.sends.length, 1, 'only the Take went out');
});

test('home waits while away goes straight to air: the straight one does not send the waiting one', async () => {
  const r = waitRig();
  await r.toPreview(1);
  const away = r.verbs.count('Score', 'away', 1, { cue: 'c1' });
  await settle();
  assert.deepEqual(r.sends[0].batches[0][0].msg.data, { away: '2' });
  r.sends[0].answer.resolve({ ...noneLeft });
  await away;
  assert.equal(r.verbs.waiting.inCue('c1')[0].figure, '4');
});

test('a straight plus over a waiting figure counts on air, replaces it and says so', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(1);
  await r.toAir(1);
  assert.equal(r.session.air.get().aired.Score.home, '4');
  assert.deepEqual([r.home(), r.verbs.waiting.inCue('c1')], ['4', []]);
  assert.match(r.notes.at(-1), /NPI is 4 now\. 5 was waiting and is not sent\./);
});

test('a colleague\'s point on air before its save arrives: Update leaves the waiting figure out, and pressed again sends it', async () => {
  const r = waitRig();
  await r.toPreview(1);
  r.saved.c1 = { ...r.saved.c1, name: 'HIFK Helsinki' };
  r.colleague('0');
  const first = await r.update();
  assert.deepEqual([first.data.home, first.data.name], [undefined, 'HIFK Helsinki']);
  assert.match(first.note, /NPI is 0 now\. 4 was waiting and is not sent\. Update again to send 4\./);
  r.clock.now += 200;
  assert.equal((await r.update()).data?.home, undefined, 'a double click is no answer');
  r.clock.now += 2_000;
  assert.equal((await r.update()).data.home, '4');
});

test('a colleague\'s figure saved over the waiting one: it waits no more', async () => {
  const r = waitRig();
  await r.toPreview(1);
  r.saved.c1 = { ...r.saved.c1, home: '9' };
  r.reads();
  assert.match(r.notes.at(-1), /NPI is 9 now\. 4 was waiting/);
  assert.deepEqual(r.verbs.waiting.inCue('c1'), []);
});

test('a straight plus with no answer, then To Preview: it asks once, then counts from the figure it named', async () => {
  const r = waitRig();
  await r.toAir(1, lost());
  const first = await r.toPreview(1);
  assert.notEqual(first.outcome, 'accepted');
  const named = /The last press on air is not confirmed\. The figure is now (\d+)\. Press again to count from it\./.exec(first.note)?.[1];
  assert.ok(named, first.note);
  assert.equal((await r.toPreview(1)).outcome, 'accepted');
  assert.equal(r.home(), String(Number(named) + 1));
  assert.equal((await r.update()).data.home, String(Number(named) + 1), 'counted on from it knowingly, so Update sends it');
});

test('a straight plus with no answer after a waiting figure: Update does not send the waiting one unasked', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(1);
  await r.toAir(1, lost());
  r.saved.c1 = { ...r.saved.c1, name: 'HIFK Helsinki' };
  assert.notEqual((await r.update()).data?.home, '5');
});

test('a press that could not count: the Update right after it sends nothing of that figure', async () => {
  const r = waitRig();
  await r.toPreview(1);
  r.saved.c1 = { ...r.saved.c1, name: 'HIFK Helsinki' };
  r.page.saveTyped = async () => false;
  assert.notEqual((await r.toPreview(1)).outcome, 'accepted');
  r.page.saveTyped = undefined;
  const sent = await r.update();
  assert.deepEqual([sent.data.home, sent.data.name], [undefined, 'HIFK Helsinki']);
  assert.match(sent.note, /The last press of NPI did not count/);
});

test('an Update that fails keeps the figure waiting; one with no answer marks it unsure, and the next one sends it again', async () => {
  const refusedOnce = waitRig();
  await refusedOnce.toPreview(1);
  await refusedOnce.update(new Error('refused'));
  assert.deepEqual(refusedOnce.verbs.waiting.inCue('c1').map((w) => [w.figure, w.unsure]), [['4', undefined]]);
  const r = waitRig();
  await r.toPreview(1);
  await r.update(lost());
  assert.equal(r.verbs.waiting.inCue('c1')[0].figure, '4');
  assert.notEqual(r.verbs.waiting.inCue('c1')[0].unsure, undefined);
  r.clock.now += 2_000;
  assert.equal((await r.update()).data.home, '4');
  assert.deepEqual(r.verbs.waiting.inCue('c1'), []);
});

test('a cue that will not take the figure leaves nothing waiting', async () => {
  const r = waitRig();
  r.page.countInto = () => ({ note: 'The cue is no longer in this production.' });
  assert.deepEqual(await r.toPreview(1), { outcome: 'failed', note: 'The cue is no longer in this production.' });
  assert.deepEqual(r.verbs.waiting.inCue('c1'), []);
});

test('a new Take sends the waiting figure, and leaves one behind that a point on air overtook', async () => {
  const take = async (r) => {
    const taking = r.verbs.take(r.view().editingCue);
    await settle();
    r.sends.at(-1).answer.resolve({ ...noneLeft });
    await taking;
    return Object.assign({}, ...r.sends.at(-1).batches.flat().map(({ msg }) => msg.data)).home;
  };
  const r = waitRig();
  await r.toPreview(1);
  assert.equal(await take(r), '4');
  const late = waitRig();
  await late.toPreview(1);
  late.colleague('0');
  assert.equal(await take(late), '0');
  assert.match(late.notes.at(-1), /NPI is 0 now\. 4 was waiting and is not sent\./);
});

test('Undo of a count to PREVIEW goes back to the press before it, and Update sends that', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(1);
  r.saved.c1 = { ...r.saved.c1, home: '4' };
  r.reads();
  assert.equal((await r.update()).data.home, '4');
});

test('Back, Reset to the first step and an action send the figure on air, not the one that waits (S6)', async () => {
  const r = waitRig();
  await r.toPreview(1);
  const snapping = r.verbs.snap(r.view(), { reveal: 'shown' });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await snapping;
  assert.equal(r.sends.at(-1).batches[0].find(({ msg }) => msg.t === 'update').msg.data.home, '3');
  const acting = r.verbs.event(r.view(), { event: 'flash' });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await acting;
  assert.notEqual(r.sends.at(-1).batches[0][0].msg.payload?.home, '4');
  assert.deepEqual([r.home(), r.verbs.waiting.inCue('c1')[0].figure], ['4', '4'], 'and it goes on waiting');
});

for (const [name, answer] of Object.entries({ 'that landed': undefined, 'with no answer': () => lost() })) {
  test(`a new game ${name}, over a point that waits: no Update puts the point into it unasked (S5)`, async () => {
    const r = waitRig();
    await r.toPreview(1);
    r.saved.c1 = { ...r.saved.c1, name: 'HIFK Helsinki' };
    const reset = r.verbs.event(r.view(), { event: 'newGame', set: { home: '0' } });
    await settle();
    if (answer) r.sends.at(-1).answer.reject(answer());
    else r.sends.at(-1).answer.resolve({ ...noneLeft });
    await reset;
    if (!answer) hearRows(r, r.sends.at(-1).batches[0]);
    await settle();
    r.reads();
    const sent = await r.update();
    assert.ok([undefined, '0'].includes(sent.data.home), `sent ${sent.data.home}`);
    assert.equal(sent.data.name, 'HIFK Helsinki');
  });
}

test('Goal over a waiting point: its animation plays on the figure on air, and the waiting one is told', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(1);
  const goal = r.verbs.event(r.view(), { event: 'goal', adjust: { home: 1 } });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await goal;
  hearRows(r, r.sends.at(-1).batches[0]);
  await settle();
  r.reads();
  assert.equal(r.home(), '4');
  assert.match(r.notes.at(-1), /NPI is 4 now\. 5 was waiting and is not sent\./);
  assert.equal((await r.update()).data.home, '4');
});

test('a correction still on its way: a press to PREVIEW counts from the corrected figure on air, not from the cue\'s old one (S2)', async () => {
  const r = waitRig();
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { home: '7' }, oid: 'dock-1' } }], () => false);
  r.colleague('7');
  await r.toPreview(1);
  assert.equal(r.home(), '8');
});

test('a waiting figure that another page sent: the next count starts from it, one Update sends it, and a correction after it is asked about (S5)', async () => {
  const r = waitRig();
  await r.toPreview(1);
  const sentThere = () => hearRows(r, [{ graphic: 'Score', msg: { t: 'update', data: { home: '4', away: '1', name: 'HIFK' }, oid: 'other-screen' } }]);
  sentThere();
  assert.deepEqual(r.verbs.waiting.inCue('c1'), []);
  await r.toPreview(1);
  assert.equal((await r.update()).data.home, '5');

  const corrected = waitRig();
  await corrected.toPreview(1);
  hearRows(corrected, [{ graphic: 'Score', msg: { t: 'update', data: { home: '4', away: '1', name: 'HIFK' }, oid: 'other-screen' } }]);
  await corrected.toPreview(1);
  corrected.colleague('3');
  assert.equal((await corrected.update()).data?.home, undefined);
});

test('a straight point that makes the very figure that waits is told, here and from a colleague, and an Update that sends it is not (S5)', async () => {
  const same = /NPI is 4 now\. 4 was waiting and is not sent\./;
  const own = waitRig();
  await own.toPreview(1);
  await own.toAir(1);
  assert.match(own.notes.at(-1), same);
  const theirs = waitRig();
  await theirs.toPreview(1);
  theirs.colleague('4');
  const check = /NPI is 4 on air now\. Check that your point is in it\./;
  assert.match(theirs.notes.at(-1), check, 'a point, or the Update of a dock that sends this field alone');
  const savedFirst = waitRig();
  await savedFirst.toPreview(1);
  await savedFirst.toPreview(1);
  savedFirst.saved.c1 = { ...savedFirst.saved.c1, home: '4' };
  savedFirst.reads();
  savedFirst.colleague('4');
  assert.match(savedFirst.notes.at(-1), check);
  const sent = waitRig();
  await sent.toPreview(1);
  await sent.update();
  assert.deepEqual(sent.notes.filter((note) => /waiting/.test(note ?? '')), []);
});

test('a correction whose save never came: a count to PREVIEW still starts from air after its hold is over (S2)', async () => {
  const r = waitRig();
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { home: '6' }, oid: 'dock-1' } }], () => false);
  r.colleague('6');
  r.clock.now += 20_000;
  await r.toPreview(1);
  assert.equal(r.home(), '7');
});

test('Undo of a count made over an older copy: Update asks before it puts that copy on air', async () => {
  const r = waitRig();
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { home: '7' }, oid: 'dock-1' } }], () => false);
  r.colleague('7');
  await r.toPreview(1);
  r.saved.c1 = { ...r.saved.c1, home: '3', name: 'HIFK Helsinki' };
  r.reads();
  assert.deepEqual(r.verbs.waiting.inCue('c1'), [], 'nothing that a press made waits');
  assert.equal((await r.update()).data.home, undefined);
  await r.toPreview(1);
  assert.equal(r.home(), '8', 'and the next count is from air');
});

for (const [name, button, airs] of [['New game', { event: 'newGame', set: { home: '0' } }, '0'], ['a Goal', { event: 'goal', adjust: { home: 1 } }, '4']]) {
  test(`${name} over a figure that waits, landed and not saved yet: a Re-take sends ${airs}, and an Update asks (S5)`, async () => {
    for (const verb of ['take', 'update']) {
      const r = waitRig();
      await r.toPreview(1);
      await r.toPreview(1);
      r.page.flush = () => new Promise(() => {});
      const pressing = r.verbs.event(r.view(), button);
      await settle();
      r.sends.at(-1).answer.resolve({ ...noneLeft });
      await settle();
      hearRows(r, r.sends.at(-1).batches[0]);
      assert.equal(r.home(), '5', 'not in the cue yet');
      const count = r.sends.length;
      const next = verb === 'take' ? r.verbs.take(r.view().editingCue) : r.verbs.update(r.view());
      if (verb === 'update') { await settle(); r.page.flush = async () => {}; r.timers.at(-1)(); }
      for (let i = 0; i < 6; i += 1) await settle();
      if (r.sends.length > count) {
        r.sends.at(-1).answer.resolve({ ...noneLeft });
        const data = Object.assign({}, ...r.sends.at(-1).batches.flat().map(({ msg }) => msg.data));
        assert.ok(data.home === airs || (verb === 'update' && data.home === undefined), `${verb} sent ${data.home}`);
      } else assert.equal(verb, 'update', 'the Re-take went');
      void pressing;
      void next;
    }
  });
}

test('Back after a straight press with no answer sends the figure it made, also where a button counts to PREVIEW (#5452)', async () => {
  const r = waitRig();
  r.page.waitsFor = () => ['home'];
  await r.toAir(1, lost());
  const snapping = r.verbs.snap(r.view(), { reveal: 'shown' });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await snapping;
  assert.equal(r.sends.at(-1).batches[0].find(({ msg }) => msg.t === 'update').msg.data.home, '4');
});

test('a colleague\'s point on air, then one counted to PREVIEW there: the cue is ahead of air, and a count here goes on from the cue', async () => {
  const r = waitRig();
  r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { home: '4' }, oid: 'other' } }], () => false);
  r.colleague('4');
  r.saved.c1 = { ...r.saved.c1, home: '5' };
  r.reads();
  await r.toPreview(1);
  assert.equal(r.home(), '6');
});

test('Back sends the figure on air also where another page counted the one that waits (S6)', async () => {
  const r = waitRig();
  r.page.waitsFor = () => ['home'];
  r.saved.c1 = { ...r.saved.c1, home: '5', away: '2' };
  const snapping = r.verbs.snap(r.view(), { reveal: 'shown' });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await snapping;
  const { data } = r.sends.at(-1).batches[0].find(({ msg }) => msg.t === 'update').msg;
  assert.deepEqual([data.home, data.away], ['3', '2']);
});

test('a press that did not count holds back no later figure: one that went, or one typed since', async () => {
  const missed = async () => { const r = waitRig(); r.page.saveTyped = async () => false; await r.toPreview(1); r.page.saveTyped = undefined; return r; };
  const counted = await missed();
  await counted.toAir(1);
  counted.saved.c1 = { ...counted.saved.c1, home: '9' };
  assert.equal((await counted.update()).data.home, '9');
  const typed = await missed();
  typed.verbs.cueTyped('c1', { home: '9' });
  typed.saved.c1 = { ...typed.saved.c1, home: '9' };
  assert.equal((await typed.update()).data.home, '9');
});

test('taken off air while a figure waits, it counts on in the cue without a word of a lost one; a new game at 0 tells the one it cleared', async () => {
  const off = waitRig();
  await off.toPreview(1);
  const out = outOf(off);
  await settle();
  off.sends.at(-1).answer.resolve({ ...noneLeft });
  await out;
  const notes = off.notes.length;
  await off.verbs.count('Score', 'home', 1);
  off.reads();
  assert.equal(off.home(), '5');
  assert.deepEqual(off.notes.slice(notes).filter((note) => /waiting/.test(note ?? '')), []);

  const fresh = waitRig({ aired: { Score: { home: '0' } }, cues: [graphicCue('c1', 'Score', { home: '0' })] });
  await fresh.toPreview(1);
  const reset = fresh.verbs.event(fresh.view(), { event: 'newGame', set: { home: '0' } });
  await settle();
  fresh.sends.at(-1).answer.resolve({ ...noneLeft });
  await reset;
  fresh.reads();
  assert.match(fresh.notes.at(-1), /NPI is 0 now\. 1 was waiting and is not sent\./);
});

test('Back long after a press with no answer: a colleague\'s newer score on air stays (S6)', async () => {
  const r = waitRig();
  r.page.waitsFor = () => ['home'];
  await r.toAir(1, lost());
  r.clock.now += 3_600_000;
  r.colleague('0');
  r.saved.c1 = { ...r.saved.c1, home: '0' };
  r.reads();
  const snapping = r.verbs.snap(r.view(), { reveal: 'shown' });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await snapping;
  assert.equal(r.sends.at(-1).batches[0].find(({ msg }) => msg.t === 'update').msg.data.home, '0');
});

test('a new game whose figure never got into the cue: the next count starts from air, and nothing blocks TAKE', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(1);
  let saved = () => {};
  const saving = new Promise((done) => { saved = done; });
  r.page.flush = () => saving;
  const game = r.verbs.event(r.view(), { event: 'newGame', set: { home: '0' } });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await settle();
  hearRows(r, r.sends.at(-1).batches[0]);
  // A Re-take carries the figure before the save ends, so the press writes nothing into the cue.
  const take = r.verbs.take(r.view().editingCue);
  for (let i = 0; i < 4; i += 1) await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  for (let i = 0; i < 4; i += 1) await settle();
  saved();
  await game;
  await take;
  assert.deepEqual(r.verbs.waiting.inCue('c1'), []);
  await r.toPreview(1);
  assert.equal(r.home(), '1');
});

test('a count to PREVIEW right after a straight press, before the page has read the cue again: one Update sends it', async () => {
  const r = waitRig();
  await r.toPreview(1);
  await r.toPreview(1);
  const plus = r.verbs.count('Score', 'home', 1, { cue: 'c1' });
  await settle();
  r.sends.at(-1).answer.resolve({ ...noneLeft });
  await plus;
  await settle();
  hearRows(r, r.sends.at(-1).batches[0]);
  assert.equal(r.home(), '4');
  await r.toPreview(1);
  assert.equal((await r.update()).data.home, '5');
});

test('after an Undo back to an older copy, a Redo or a typed figure is counted on from', async () => {
  const undone = async () => {
    const r = waitRig();
    r.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { home: '7' }, oid: 'dock-1' } }], () => false);
    r.colleague('7');
    await r.toPreview(1);
    r.saved.c1 = { ...r.saved.c1, home: '3' };
    r.reads();
    return r;
  };
  const redo = await undone();
  redo.saved.c1 = { ...redo.saved.c1, home: '8' };
  redo.reads();
  await redo.toPreview(1);
  assert.equal(redo.home(), '9');
  const typed = await undone();
  typed.page.saveTyped = async () => { typed.saved.c1 = { ...typed.saved.c1, home: '9' }; return true; };
  await typed.toPreview(1);
  assert.equal(typed.home(), '10');
});

test('a chosen row that waits, counted on, and a straight point for the row on air: a Re-take and an Update send the row with its own figure', async () => {
  for (const verb of ['take', 'update']) {
    const r = waitRig();
    r.page.stagedFields = () => ['home', 'name'];
    r.saved.c1 = { ...r.saved.c1, home: '7', name: 'Ilves' };
    await r.toPreview(1);
    r.colleague('4');
    const count = r.sends.length;
    const going = verb === 'take' ? r.verbs.take(r.view().editingCue) : r.verbs.update(r.view());
    for (let i = 0; i < 4; i += 1) await settle();
    assert.ok(r.sends.length > count);
    r.sends.at(-1).answer.resolve({ ...noneLeft });
    await going;
    const data = Object.assign({}, ...r.sends.at(-1).batches.flat().map(({ msg }) => msg.data));
    assert.deepEqual([data.name, data.home], ['Ilves', '8'], verb);
  }
});

test('a chosen row that waits is counted on from its own figure, whatever is pressed for the row on air, and whoever chose it', async () => {
  for (const button of [{ event: 'goal', adjust: { home: 1 } }, { event: 'newGame', set: { home: '0' } }]) {
    const r = waitRig();
    r.page.stagedFields = () => ['home', 'name'];
    r.saved.c1 = { ...r.saved.c1, home: '7', name: 'Ilves' };
    await r.toPreview(1);
    const pressing = r.verbs.event(r.view(), button);
    await settle();
    r.sends.at(-1).answer.resolve({ ...noneLeft });
    await pressing;
    hearRows(r, r.sends.at(-1).batches[0]);
    await r.toPreview(1);
    assert.equal(r.home(), '9', button.event);
    const sent = await r.update();
    assert.deepEqual([sent.data.name, sent.data.home], ['Ilves', '9']);
  }
  const there = waitRig();
  there.page.stagedFields = () => ['home', 'name'];
  there.saved.c1 = { ...there.saved.c1, home: '7', name: 'Ilves' };
  there.verbs.heard([{ graphic: 'Score', msg: { t: 'update', data: { home: '4' }, oid: 'other' } }], () => false);
  there.colleague('4');
  await there.toPreview(1);
  assert.equal(there.home(), '8');
});

test('a figure that another page counted To Preview, or from before a reload, waits here too; an older copy does not (S7)', async () => {
  const r = waitRig();
  r.page.waitsFor = () => ['home'];
  assert.deepEqual(r.verbs.waiting.figures('c1'), []);
  r.saved.c1 = { ...r.saved.c1, home: '5', away: '9' };
  r.reads();
  assert.deepEqual([r.verbs.waiting.inCue('c1'), r.verbs.waiting.figures('c1')], [[], ['5']], 'only the field that a button counts To Preview');
  await r.toPreview(1);
  assert.deepEqual(r.verbs.waiting.figures('c1'), ['6'], 'once');
  await r.update();
  assert.deepEqual(r.verbs.waiting.figures('c1'), []);
  const behind = waitRig();
  behind.page.waitsFor = () => ['home'];
  behind.colleague('4');
  assert.deepEqual(behind.verbs.waiting.figures('c1'), [], 'their count is on air, and only its save is missing here');
  const putBack = waitRig();
  putBack.page.waitsFor = () => ['home'];
  const theirs = (home) => hearRows(putBack, [{ graphic: 'Score', msg: { t: 'update', data: { home, away: '1', name: 'HIFK' }, oid: `o${home}` } }]);
  theirs('9');
  putBack.saved.c1 = { ...putBack.saved.c1, home: '9' };
  putBack.reads();
  theirs('3');
  assert.deepEqual(putBack.verbs.waiting.figures('c1'), [], 'their older text, put right on air');
  theirs('12');
  putBack.clock.now += 20_000;
  assert.deepEqual(putBack.verbs.waiting.figures('c1'), [], 'also where no save came for long');
  const mine = waitRig();
  mine.page.waitsFor = () => ['home'];
  const press = mine.verbs.count('Score', 'home', 1, { cue: 'c1' });
  await settle();
  assert.deepEqual(mine.verbs.waiting.figures('c1'), [], 'a straight press on its way');
  mine.sends[0].answer.resolve({ ...noneLeft });
  await press;
  const shared = waitRig({ bound: { Score: { home: 'match.home' } } });
  shared.page.waitsFor = () => ['home'];
  shared.saved.c1 = { ...shared.saved.c1, home: '5' };
  assert.deepEqual(shared.verbs.waiting.figures('c1'), []);
});
