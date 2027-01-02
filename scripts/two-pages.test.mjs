// guards: src/control/graphicVerbs.ts, src/control/airCorrections.ts, src/model/rowChoice.ts, src/model/teamShowMerge.ts
//
// TWO COMPUTERS ON ONE SCORE. The verbs, the session, the list and the merge are the real ones: what is on air reaches
// the other page at once, and a saved cue when the test says so. An Update for one field never moves another one back.

import assert from 'node:assert/strict';
import test from 'node:test';

const { createGraphicVerbs } = await import('../src/control/graphicVerbs.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { choiceAired, chosenAgain, chosenRow, listState, rowPress, rowValues, stagedFields } = await import('../src/control/listButton.ts');
const { rowChosen, rowsRead, rowsTurned } = await import('../src/model/rowChoice.ts');
const { answerFromAir, mergeTeamShow } = await import('../src/model/teamShowMerge.ts');

const KEYS = ['name', 'votes', 'rival', 'against'];
const columns = KEYS.map((key) => ({ key, label: key }));
const ROWS = [['Väinö', '67', 'Mia', '52'], ['Aino', '41', 'Tomas', '38'], ['Hugo', '1204', 'Ella', '1198'], ['Lempi', '12', 'Olavi', '52'], ['Eero', '0', 'Pia', '0'], ['Ilta', '0', 'Pia', '0'], ['Oona', '0', 'Sulo', '0']];
const TABLE = { id: 't', name: 'Districts', kind: 'generic', columns, rows: ROWS.map((cells, i) => ({ id: `r${i}`, values: Object.fromEntries(columns.map((c, j) => [c.key, cells[j]])) })) };
const FIELDS = [{ key: 'name', label: 'Name' }, { key: 'votes', label: 'Votes', kind: 'number' }, { key: 'rival', label: 'Rival' }, { key: 'against', label: 'Against', kind: 'number' }];
const GRAPHIC = { id: 'score', name: 'Score', template: { fields: FIELDS.map(({ key, label, kind }) => ({ field: key, ftype: kind === 'number' ? 'number' : 'textfield', title: label, value: '' })) } };
const PAGES = [{ id: 'p', name: 'Board', groups: [{ id: 'g', buttons: [{ id: 'l', kind: 'list', target: 't', cues: ['c1'] }] }] }];
const row = (i) => ({ ...TABLE.rows[i].values });
// The merge asks how long ago a row was chosen here, so one clock runs for everything.
let clock = 1_000_000;
Date.now = () => clock;
const settled = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
let worlds = 0;

/** Two pages, `a` and `b`, on one production whose Score is on air with the first row. */
function world({ list = true, looks = true } = {}) {
  const at = { get now() { return clock; } }, run = (worlds += 1);
  const start = { id: 's', name: 'Show', graphics: [GRAPHIC], datasets: [TABLE], ...(list ? { dashboardPages: PAGES } : {}), cues: [{ id: 'c1', sourceId: 'score', label: 'Score', kind: 'graphic', graphic: 'Score', values: { ...row(0), extra: 'Live' } }], updatedAt: '' };
  const server = { show: start, version: 0 };
  const pages = [];
  const make = (name) => {
    const id = `${name}-${run}`;
    const me = { name, id, show: { ...start, id }, base: { ...start, id }, version: 0, notes: [], sends: [], synced: clock, sameRow: new Map() };
    const session = createPlayoutSession(id);
    const cue = () => me.show.cues[0];
    const apply = (items) => session.apply((parts) => ({ ...parts, air: items.reduce((was, { graphic, msg }) => {
      if (msg.t === 'update' || (msg.t === 'event' && msg.payload)) return { ...was, aired: { ...was.aired, [graphic]: { ...was.aired[graphic], ...(msg.data ?? msg.payload) } } };
      if (msg.t === 'stop') return { ...was, liveCue: { ...was.liveCue, [graphic]: null } };
      return msg.t === 'cue' ? { ...was, liveCue: { ...was.liveCue, [graphic]: msg.cue } } : was;
    }, parts.air) }));
    const sender = {
      published: 'slug', showId: id, here() {}, logSent() {}, leaving() {}, armSpecFor: () => null, applyHere: apply, fastEvent: () => false,
      debts: () => ({ landed: () => (shown) => shown, failed() {}, owed: () => 0, owedTakes: () => ({}), replacedSince: () => false }),
      outputUsable: () => true, sending() {}, owed() {}, loggedAt() {}, noOutput() {}, note: (n) => typeof n === 'string' && me.notes.push(n),
    };
    const aired = () => session.air.get().aired.Score;
    const listCue = () => ({ id: 'c1', label: 'Score', graphic: 'Score', fields: FIELDS, others: {}, figures: new Set(['votes', 'against']), typed: false, values: cue().values, live: true, aired: aired() ?? null, newer: me.verbs.newerOnAir('Score', 'c1'), counted: me.verbs.countedOnAir('Score', 'c1') });
    /** The record changed: what the page does as it is drawn with it. */
    const drawn = (was) => {
      me.verbs.cuesRead(me.show.cues);
      rowsRead(me.show);
      for (const [cueId, fields] of rowsTurned(was, me.show)) me.verbs.rowCame(cueId, fields);
      if (looks) look();
    };
    /** The rundown draws which fields wait, which is how the page learns that a name was put right by hand. It asks only
     *  for a graphic drawn on the page (`looks`). */
    const look = () => void page.stagedFields?.(cue(), aired());
    const put = (values) => {
      const was = me.show;
      me.show = { ...was, cues: [{ ...cue(), values: { ...cue().values, ...values } }] };
      drawn(was);
    };
    const page = {
      graphics: [{ name: 'Score' }], liveCue: {}, liveLayers: [], livePlayoutLayers: [], newRun: () => false, graphicOf: (c) => c.graphic, cueView: (c) => ({ values: { ...c.values } }),
      cueById: () => cue(), showCues: () => me.show.cues, countInto: (_, key, by, _min, from) => { put({ [key]: String(Number(from ?? cue().values[key]) + by) }); return { kept: Promise.resolve(null) }; }, resolvedOf: () => ({}), flush: async () => { await me.holdSave; }, boundFields: () => ({}), voteFigures: () => [], selectionFor: () => ({ status: 'none' }), unreadFor: () => null,
      stepOutputs: () => null, selectionAired: () => ({ landed() {}, undo() {} }), selectionStale() {}, candidateFields: () => [], airedCandidate: () => null, airedCandidateFields: () => [],
      boundNow: () => ({}), boundReady: () => true, savedValues: () => cue().values, writeCue: (_, values) => put(values), writeLive: (_, values) => put(values), clearMisses() {}, noteStep() {}, stopFolders() {},
      ...(list ? { cueAired: (id, values) => choiceAired(me.choice, id, values, cue().values), stagedFields: (c, air) => stagedFields(TABLE, [{ ...listCue(), aired: air ?? null }], undefined, c.id, me.choice, me.sameRow, !me.verbs.sendOut('Score')), rowPress: (c, own, sent, airs) => { const press = rowPress(TABLE, [listCue()], undefined, c.id, own, sent, airs); return press ? [{ ...press, list: 'l' }] : []; } } : {}),
    };
    const io = {
      sendControlVerbs: async (opts) => {
        if (me.holdAnswer) await me.holdAnswer;
        if (me.fail) throw new Error('refused');
        if (me.silent) throw Object.assign(new Error('no answer'), { unanswered: true });
        const items = opts.batches.flat();
        me.sends.push(items);
        if (me.lost) { for (const other of pages) if (other !== me) other.hear(items); throw Object.assign(new Error('no answer'), { unanswered: true }); }
        opts.applyHere?.(items);
        for (const other of pages) if (other !== me) other.hear(items);
        return { skipped: [], superseded: [], pressedAgain: [] };
      },
      verbStale: () => false, verbAired: () => false, verbsLanded: () => 0, verbsSkipped: () => [], verbSentItems: () => null, headsSay: () => null, logMark: () => ({ seq: 0 }), headsStillOn: async () => [],
      adjustedValue: (v, d) => String(Number(v ?? 0) + d), movedKeys: (_, button) => Object.keys(button?.adjust ?? {}), pressSend: ({ adjust }, _, valueOf) => { const fields = Object.fromEntries(Object.entries(adjust).map(([key, by]) => [key, String(Number(valueOf(key)) + by)])); return { payload: fields, fields }; }, nameList: (names) => names.join(' and '),
      now: () => at.now, mintOid: (n) => `${name}${n}`, setTimeout: () => 0, clearTimeout() {},
    };
    me.verbs = createGraphicVerbs(session, io, () => sender, () => page);
    const view = () => ({ editingCue: cue(), airCue: cue(), selectedGraphic: 'Score', editingIsLive: true, selectedLayerLive: true });
    Object.assign(me, {
      session, page, cue: () => cue().values, air: () => Object.fromEntries(KEYS.map((key) => [key, aired()[key]])),
      hear: (items) => { me.verbs.heard(items); apply(items); if (looks) look(); },
      answers: () => answerFromAir(id, me.verbs.airedFirst, me.verbs.countHeard),
      choose: (i) => {
        const [[, values]] = rowValues(TABLE, [listCue()], undefined, `r${i}`), before = me.show.cues, own = listCue();
        const row = new Map([['c1', values]]);
        if (list && !(me.choice && chosenAgain(me.choice, [own], row))) me.choice = chosenRow([own], row, () => !me.verbs.sendOut('Score'));
        rowChosen(id, [['c1', values]], before, at.now);
        put(values);
        me.verbs.cueChosen('c1', values, false);
      },
      updateAll: async () => {
        const now = listState(TABLE, [listCue()], undefined, true, me.choice);
        return now.waits.length ? me.verbs.updateTexts(now.waits, now.beside) : null;
      },
      plus: async (key, by = 1) => { const came = await me.verbs.bump(view(), key, by); await settled(); return came; },
      /** A button of the graphic that counts one. */
      button: async (key) => { await me.verbs.event(view(), { event: 'plus', adjust: { [key]: 1 } }); await settled(); },
      type: (values) => {
        me.verbs.cueTyped('c1', values);
        session.apply((parts) => ({ ...parts, draft: { cueId: 'c1', values } }));
        put(values);
        session.apply((parts) => ({ ...parts, draft: null }));
      },
      /** A plus or minus while the graphic is off air. */
      prepare: async (key, by) => { await me.verbs.count('Score', key, by); await settled(); },
      update: async () => { const came = await me.verbs.update(view()); await settled(); return came; },
      take: async () => { const came = await me.verbs.takeGraphic(cue(), 'Take', true); await settled(); return came; },
      off: async () => { const came = await me.verbs.outGraphic('Score'); await settled(); return came; },
      /** This page's save meets the stored record, and brings what it holds. */
      sync: () => {
        const head = { ...server.show, id };
        const merged = me.version === server.version ? me.show : mergeTeamShow(me.base, me.show, head, '').doc;
        const was = me.show;
        if (JSON.stringify(merged.cues) !== JSON.stringify(head.cues)) { server.show = { ...merged, id: 's' }; server.version += 1; }
        Object.assign(me, { show: merged, base: merged, version: server.version, synced: clock });
        drawn(was);
      },
    });
    apply([{ graphic: 'Score', msg: { t: 'update', data: { ...cue().values } } }, { graphic: 'Score', msg: { t: 'cue', cue: 'c1' } }]);
    me.verbs.cuesRead(me.show.cues);
    me.answers();
    pages.push(me);
    return me;
  };
  const [a, b] = [make('a'), make('b')];
  /** Time in which nothing is saved. */
  const wait = (ms) => void (clock += ms);
  /** Every save reaches everybody. */
  const rest = async () => { for (let i = 0; i < 3; i++) for (const page of [a, b]) { page.sync(); await settled(); } };
  return { a, b, at, wait, rest, server };
}
const same = (d, want, why) => assert.deepEqual([d.a.air(), d.b.air()], [want, want], why);
const saved = (d, want, why) => assert.deepEqual([d.a, d.b].map((p) => Object.fromEntries(KEYS.map((key) => [key, p.cue()[key]]))), [want, want], why);

/** The other computer puts a row on air whose save is not here yet. */
const behind = async ({ next = 2, list = true } = {}) => {
  const d = world({ list });
  d.a.choose(next);
  await (list ? d.a.updateAll() : d.a.update());
  d.wait(300);
  return d;
};
const more = (i, votes, against) => ({ ...row(i), votes: String(Number(row(i).votes) + votes), against: String(Number(row(i).against) + against) });

for (const list of [true, false]) for (const next of [2, 3]) {
  const name = `${list ? 'in a list' : 'without a list'}, ${next === 2 ? 'other figures' : 'the same figure in both rows'}`;
  const counted = async () => {
    const d = await behind({ next, list });
    await d.b.plus('against');
    d.wait(300);
    await d.a.plus('votes');
    d.wait(300);
    await d.b.plus('against');
    d.wait(1500);
    return d;
  };
  test(`votes counted on another computer's new row stand over a corrected name, once it is saved (${name})`, async () => {
    const d = await counted();
    d.a.sync();
    d.b.sync();
    await settled();
    d.wait(20_000);
    saved({ a: d.b, b: d.b }, more(next, 1, 2), 'the cue here has the count');
    d.b.type({ name: 'Put right' });
    await d.b.update();
    await d.rest();
    same(d, { ...more(next, 1, 2), name: 'Put right' });
    saved(d, { ...more(next, 1, 2), name: 'Put right' });
  });
  test(`and before it is saved (${name})`, async () => {
    const d = await counted();
    d.b.type({ name: 'Put right' });
    await d.b.update();
    // In a list the page knows that the name was put right in another row, and asks.
    same(d, { ...more(next, 1, 2), ...(list ? {} : { name: 'Put right' }) });
    if (list) assert.match(d.b.notes.at(-1), /is on air and this cue has Väinö. Nothing was sent/);
    await d.rest();
    await d.b.update();
    assert.deepEqual([d.a.air().votes, d.a.air().against], [more(next, 1, 2).votes, more(next, 1, 2).against]);
  });
}

test('a count that makes the old row\'s figure by chance is still a count of the new one', async () => {
  const d = world();
  d.a.type({ against: '1199' });
  await d.a.update();
  await d.rest();
  d.a.choose(2);
  await d.a.updateAll();
  await d.b.plus('against');
  d.wait(1000);
  d.a.sync();
  d.b.sync();
  await settled();
  d.b.type({ name: 'Put right' });
  await d.b.update();
  same(d, { ...more(2, 0, 1), name: 'Put right' });
});

test('a count of a button of the graphic is kept the same way', async () => {
  const d = await behind();
  await d.b.button('against');
  d.a.sync();
  d.b.sync();
  await settled();
  saved({ a: d.b, b: d.b }, more(2, 0, 1));
  d.b.type({ name: 'Put right' });
  await d.b.update();
  same(d, { ...more(2, 0, 1), name: 'Put right' });
});

test('the row is saved while the press waits for its answer', async () => {
  const d = await behind();
  let answer;
  d.b.holdAnswer = new Promise((resolve) => { answer = resolve; });
  const press = d.b.plus('against');
  await settled();
  d.a.sync();
  d.b.sync();
  answer();
  await press;
  assert.equal(d.b.cue().against, '1199', 'with no other save');
  await d.rest();
  same(d, more(2, 0, 1));
  saved(d, more(2, 0, 1));
});

test('a press that did not go changes no cue, and the row stays as it is on air', async () => {
  const d = await behind();
  d.b.silent = true;
  await d.b.plus('against');
  d.b.silent = false;
  d.b.type({ extra: 'Final' });
  await d.b.update();
  assert.equal(d.a.air().against, '1198');
  await d.rest();
  saved(d, row(2));
});

test('a figure typed after the count stands, here and there', async () => {
  const d = await behind({ list: false });
  await d.b.plus('against');
  d.b.type({ against: '1300' });
  await d.b.update();
  assert.equal(d.a.air().against, '1300');
  const other = await behind();
  await other.b.plus('against');
  other.a.type({ against: '1150' });
  await other.rest();
  assert.equal(other.b.cue().against, '1150', 'a figure that this row never had on air is somebody\'s edit');
});

test('a count never goes into a row that was chosen here and not sent', async () => {
  const d = world();
  d.b.choose(2);
  await d.b.plus('against');
  await d.rest();
  saved(d, row(2));
  await d.b.updateAll();
  same(d, row(2));
});

test('a third row comes before the save of the second: the count is over', async () => {
  const d = await behind();
  await d.b.plus('against');
  d.a.choose(1);
  await d.a.updateAll();
  await d.rest();
  same(d, row(1));
  saved(d, row(1));
});

test('both count the same figure: the last one stands, and nobody writes for ever', async () => {
  const d = await behind();
  for (const page of [d.b, d.a, d.b, d.a]) { await page.plus('against'); d.wait(300); }
  await d.rest();
  const { version } = d.server;
  await d.rest();
  same(d, more(2, 0, 4));
  saved(d, more(2, 0, 4));
  assert.equal(d.server.version, version);
});

test('a row whose save never comes goes after fifteen seconds as before, and never in halves', async () => {
  const d = await behind({ list: false });
  d.wait(14_000);
  await d.b.plus('against');
  d.wait(14_000);
  d.b.type({ extra: 'Final' });
  await d.b.update();
  same(d, more(2, 0, 1), 'the count renews what is held with it');
  const late = await behind();
  late.wait(16_000);
  await late.b.plus('against');
  late.b.type({ extra: 'Final' });
  await late.b.update();
  same(late, row(0), 'nothing renews a hold that is over');
});

test('the first vote of a district where every figure starts at 0, on the page that chose the one before', async () => {
  const d = world();
  d.b.choose(4);
  await d.b.updateAll();
  await d.rest();
  // Update all sends what differs, so the noughts of this row are never sent.
  d.b.choose(6);
  await d.b.updateAll();
  await d.rest();
  d.wait(60_000);
  d.a.choose(4);
  await d.a.updateAll();
  await d.b.plus('votes');
  d.a.sync();
  d.b.sync();
  await settled();
  assert.equal(d.b.cue().votes, '1');
  d.b.type({ name: 'Put right' });
  await d.b.update();
  same(d, { ...more(4, 1, 0), name: 'Put right' });
});

test('the row on air chosen again here, then both count: every vote is in both cues', async () => {
  for (const sent of [true, false]) {
    const d = world({ looks: false });
    d.b.choose(2);
    await d.b.updateAll();
    await d.rest();
    d.wait(5000);
    d.a.choose(2);
    if (sent) await d.a.updateAll();
    await d.b.plus('votes');
    d.wait(800);
    for (const key of ['votes', 'votes', 'against']) await d.a.plus(key);
    assert.deepEqual([d.a.cue().votes, d.a.cue().against], ['1207', '1199'], 'with no save');
    await d.rest();
    same(d, more(2, 3, 1));
    saved(d, more(2, 3, 1));
  }
});
test('the row just sent is chosen once more while the other computer counts: every vote is in both cues', async () => {
  const d = world({ looks: false });
  d.a.choose(2);
  await d.a.updateAll();
  const first = d.a.choice;
  await d.b.plus('votes');
  d.a.choose(2);
  assert.equal(d.a.choice, first, 'Undo goes on taking back what the first press did');
  for (const key of ['votes', 'votes', 'against']) await d.a.plus(key);
  await d.rest();
  same(d, more(2, 3, 1));
  saved(d, more(2, 3, 1));
});
test('figures reset with the row on air and sent, or the next row sent, then the other computer counts first: counts made here are in both cues', async () => {
  for (const [first, then, typed] of [[2, 2, 0], [2, 3, 0], [2, 2, 96], [2, 3, 96]]) {
    const d = world({ looks: false });
    d.b.choose(first);
    await d.b.updateAll();
    await d.b.plus('votes');
    await d.rest();
    d.wait(20_000);
    d.a.choose(then);
    // A figure put right before the Update.
    if (typed) d.a.type({ votes: more(then, typed, 0).votes });
    await d.a.updateAll();
    await d.b.plus('votes');
    d.wait(800);
    for (const key of ['votes', 'votes', 'against']) await d.a.plus(key);
    await d.rest();
    same(d, more(then, typed + 3, 1));
    saved(d, more(then, typed + 3, 1));
  }
});
test('a name put right here while the other computer counts: a count made here after that is kept too', async () => {
  const d = world();
  d.a.choose(4);
  await d.a.updateAll();
  await d.b.plus('votes');
  d.a.type({ name: 'Put right' });
  await d.a.plus('against');
  await d.a.update();
  same(d, { ...more(4, 1, 1), name: 'Put right' });
});

test('a name put right here while the other computer airs the next row: a count is no figure of this one', async () => {
  for (const figures of [{ votes: '90' }, { votes: '90', against: '1' }]) {
    const d = world();
    d.a.choose(4);
    await d.a.updateAll();
    await d.b.plus('votes');
    await d.rest();
    d.b.type({ name: 'Put right' });
    d.a.type({ ...row(5), ...figures });
    await d.a.update();
    assert.equal(d.b.air().votes, '90');
    await d.b.plus('votes');
    assert.equal(d.b.cue().votes, '1');
    await d.b.update();
    assert.notEqual(`${d.b.air().name} ${d.b.air().votes}`, 'Put right 91');
  }
});

test('a next row that was chosen and not sent gets no count, with a text in common and the same figure', async () => {
  for (const list of [true, false]) {
    const d = world({ list });
    d.a.choose(4);
    await (list ? d.a.updateAll() : d.a.update());
    await d.b.plus('votes');
    d.a.choose(5);
    await d.rest();
    saved(d, row(5));
    await (list ? d.a.updateAll() : d.a.update());
    same(d, row(5));
  }
});

test('nor one that is chosen while the count waits to be written', async () => {
  const d = await behind();
  await d.b.plus('against');
  let go;
  d.b.holdSave = new Promise((resolve) => { go = resolve; });
  d.a.sync();
  d.b.sync();
  await settled();
  d.b.choose(4);
  go();
  await settled();
  assert.deepEqual(d.b.cue().against, '0');
});

test('it is written after what this page is saving, and a press made meanwhile is written over it', async () => {
  const d = await behind();
  await d.b.plus('against');
  let go, answer;
  d.b.holdSave = new Promise((resolve) => { go = resolve; });
  d.a.sync();
  d.b.sync();
  await settled();
  assert.equal(d.b.cue().against, '1198');
  go();
  await settled();
  assert.equal(d.b.cue().against, '1199');
  d.b.holdAnswer = new Promise((resolve) => { answer = resolve; });
  const press = d.b.plus('against');
  await settled();
  answer();
  await press;
  assert.equal(d.b.cue().against, '1200');
});

test('a press just after the graphic went off air counts on from it', async () => {
  const d = await behind();
  await d.b.plus('against');
  let go;
  d.b.holdSave = new Promise((resolve) => { go = resolve; });
  d.a.sync();
  d.b.sync();
  d.b.session.apply((parts) => ({ ...parts, air: { ...parts.air, liveCue: {} } }));
  const press = d.b.verbs.count('Score', 'against', 1);
  await settled();
  go();
  assert.equal((await press).outcome, 'accepted');
  await settled();
  assert.equal(d.b.cue().against, '1200');
});

test('a figure typed back on purpose stands, also where the row before had it', async () => {
  const d = world();
  d.a.choose(3);
  await d.a.updateAll();
  await d.rest();
  d.a.choose(2);
  await d.a.updateAll();
  await d.b.plus('votes');
  d.a.type({ votes: '12' });
  await d.rest();
  saved(d, { ...row(2), votes: '12' });
});

test('a press whose answer was lost and that is heard later is in the cue after all', async () => {
  const d = await behind();
  const sent = d.b.sends.length;
  d.b.lost = true;
  await d.b.plus('against');
  d.b.lost = false;
  await d.rest();
  d.b.hear(d.b.sends.at(-1));
  assert.ok(d.b.sends.length > sent);
  await settled();
  await d.rest();
  same(d, more(2, 0, 1));
  saved(d, more(2, 0, 1));
});

test('a name that is never saved is held for five minutes of counting at most, and said once', async () => {
  const d = world();
  d.a.type({ name: 'Somebody' });
  await d.a.update();
  let asked = 0;
  for (let i = 0; i < 60; i++) { d.wait(10_000); await d.b.plus('votes'); }
  d.b.type({ extra: 'Final' });
  await d.b.update();
  assert.equal(d.b.air().name, 'Väinö');
  for (let i = 0; i < 3; i++) { d.wait(16_000); d.b.notes.length = 0; await d.b.update(); asked += d.b.notes.length; }
  assert.equal(asked, 0);
});

test('counts whose save never came stay through an Out and a Take, and the Update after it (#5510)', async () => {
  for (const list of [true, false]) {
    const d = world({ list });
    for (let i = 0; i < 4; i++) await d.b.plus('against');
    d.wait(20_000);
    await d.a.off();
    await d.a.take();
    same(d, more(0, 0, 4));
    await d.b.plus('votes');
    d.wait(20_000);
    d.a.type({ name: 'Put right' });
    await d.a.update();
    same(d, { ...more(0, 1, 4), name: 'Put right' });
  }
});

/** Two votes counted here and saved everywhere, a minute ago. */
const settledCounts = async (list) => {
  const d = world({ list });
  await d.a.plus('votes');
  await d.a.plus('votes');
  await d.rest();
  d.wait(60_000);
  return d;
};
for (const list of [true, false]) {
  const where = list ? 'in a list' : 'without a list';
  test(`a figure that somebody put back on purpose goes out here too, once it is saved (${where})`, async () => {
    const d = await settledCounts(list);
    d.b.type({ votes: '68' });
    await d.rest();
    d.wait(60_000);
    await d.a.update();
    same(d, more(0, 1, 0));
  });
  test(`the next match starts at the score that was typed for it, and not at the last one (${where})`, async () => {
    for (const names of [{}, { name: 'Oona', rival: 'Sulo' }]) {
      const d = world({ list }), start = { name: 'Eero', votes: '0', rival: 'Pia', against: '0' };
      d.a.type(start);
      await d.a.update();
      await d.rest();
      for (const key of ['votes', 'votes', 'against']) await d.a.plus(key);
      await d.rest();
      await d.a.off();
      d.wait(3_600_000);
      d.b.type({ ...names, votes: '0', against: '0' });
      await d.rest();
      await d.a.take();
      same(d, { ...start, ...names });
    }
  });
  test(`a minus pressed while the graphic is off air is in the next Take (${where})`, async () => {
    const d = await settledCounts(list);
    await d.a.off();
    d.wait(60_000);
    await d.a.prepare('votes', -1);
    await d.rest();
    await d.a.take();
    same(d, more(0, 1, 0));
  });
  test(`a refused press leaves the counts before it on air, through an Out and a Take (${where})`, async () => {
    const d = world({ list });
    await d.b.plus('votes');
    await d.b.plus('votes');
    d.a.fail = true;
    await d.a.plus('votes');
    d.a.fail = false;
    d.wait(20_000);
    await d.a.off();
    await d.a.take();
    same(d, more(0, 2, 0));
  });
  test(`counts whose save never came stay when another cue was on the graphic between (${where})`, async () => {
    const d = world({ list });
    await d.b.plus('votes');
    await d.b.plus('votes');
    d.wait(20_000);
    for (const page of [d.a, d.b]) page.hear([{ graphic: 'Score', msg: { t: 'update', data: { name: 'Other', votes: '1' } } }, { graphic: 'Score', msg: { t: 'cue', cue: 'c2' } }]);
    d.wait(20_000);
    await d.a.take();
    same(d, more(0, 2, 0));
  });
}

test('a count made under a name that waits does not stand over a minus or a next match at 0', async () => {
  for (const back of [true, false]) for (const named of [true, false]) {
    const d = world();
    d.a.type({ name: 'Ours' });
    await d.a.update();
    d.b.type({ name: 'Theirs' });
    await d.b.update();
    await d.a.plus('votes');
    await d.a.off();
    await d.rest();
    if (back) await d.a.prepare('votes', -1);
    else d.a.type({ votes: '0' });
    await d.rest();
    // With the name that was on air with the count, the count does not come back either.
    if (named) d.a.type({ name: 'Theirs' });
    await d.rest();
    for (const page of [d.a, d.b]) {
      await page.take();
      assert.equal(d.a.air().votes, back ? '67' : '0', page.name);
      await page.off();
    }
  }
});

test('a save of a minus that comes after two more counts takes none of them back (L13)', async () => {
  for (const off of [false, true]) {
    const d = world();
    await d.a.plus('votes');
    await d.rest();
    await d.a.plus('votes', -1);
    // The save of the minus is on its way while both count on.
    d.a.sync();
    await d.a.plus('votes');
    await d.b.plus('votes');
    if (off) await d.a.off();
    d.b.sync();
    await settled();
    if (off) await d.b.take();
    else await d.b.update();
    same(d, more(0, 2, 0));
    await d.rest();
    d.wait(20_000);
    for (const page of [d.a, d.b]) { await page.update(); same(d, more(0, 2, 0), page.name); }
  }
});

test('a figure put back soon after a plus and a minus goes out from the other page too, a minute later at most (L13)', async () => {
  for (const off of [false, true]) {
    const d = world();
    await d.a.plus('votes');
    await d.a.plus('votes', -1);
    await d.rest();
    if (off) await d.a.off();
    d.wait(3000);
    d.a.type({ votes: '68' });
    await d.rest();
    d.wait(60_000);
    if (off) await d.b.take();
    else await d.b.update();
    same(d, more(0, 1, 0));
  }
});

test('counts stay where only the first of them were saved, however late the Take or the Update is (#5510)', async () => {
  for (const off of [false, true]) {
    const d = world();
    for (let i = 0; i < 2; i++) await d.b.plus('votes');
    d.b.sync();
    await settled();
    for (let i = 0; i < 2; i++) await d.b.plus('votes');
    // B saves nothing more, and its first save reaches A only now.
    d.a.sync();
    await settled();
    assert.equal(d.a.cue().votes, more(0, 2, 0).votes);
    if (off) await d.a.off();
    d.wait(off ? 20_000 : 70_000);
    if (off) await d.a.take();
    else await d.a.update();
    same(d, more(0, 4, 0));
  }
});

test('two saves of a cue that was never on air here meet, each with its own figure', async () => {
  const d = world();
  const cue = (votes) => ({ id: 'c2', sourceId: 'score', label: 'Next', kind: 'graphic', graphic: 'Score', values: { ...row(1), votes } });
  const show = (votes) => ({ ...d.a.show, cues: [d.a.show.cues[0], cue(votes)] });
  const merged = mergeTeamShow(show('0'), show('1'), show('2'), '').doc;
  assert.equal(merged.cues.find(({ id }) => id === 'c2').values.votes, '2');
});

test('a stored value that is no text stops no page', async () => {
  const d = world();
  await d.b.plus('votes');
  assert.doesNotThrow(() => d.a.verbs.cuesRead([{ ...d.a.show.cues[0], values: { ...d.a.cue(), votes: 67, name: null } }]));
});

test('a cue that was sent with its figure held it: one from between is a correction', async () => {
  const d = world(), start = { name: 'Team X', votes: '0', rival: 'Team Y', against: '0' };
  d.a.type(start);
  await d.rest();
  await d.b.update();
  await d.a.plus('votes');
  await d.a.plus('votes', -1);
  await d.rest();
  d.wait(61_000);
  d.a.type({ votes: '1' });
  await d.rest();
  await d.b.update();
  same(d, { ...start, votes: '1' });
});

test('a figure from between, whose later counts were all saved here, is a correction and goes out at once', async () => {
  const d = world();
  for (const by of [1, -1, 1]) { await d.a.plus('votes', by); await d.rest(); }
  d.b.type({ votes: '67' });
  await d.rest();
  await d.a.update();
  same(d, row(0));
});

test('a figure counted away and back on two pages is the one that both cues keep', async () => {
  const d = world();
  await d.b.plus('votes', -1);
  d.b.sync();
  await d.a.plus('votes');
  await d.a.plus('against');
  d.a.sync();
  await settled();
  await d.rest();
  saved(d, more(0, 0, 1));
});

test('a name and a score put back in one save go out from the other page too', async () => {
  const d = world();
  await d.a.plus('votes');
  await d.a.plus('votes');
  await d.rest();
  d.a.type({ name: 'Edited' });
  await d.a.update();
  await d.rest();
  d.wait(60_000);
  d.a.type({ name: 'Väinö', votes: '68' });
  await d.rest();
  await d.b.update();
  same(d, more(0, 1, 0));
});

test('the next guests at 0 get no count of the ones before, whose save never came', async () => {
  const d = world({ list: false });
  d.a.type({ name: 'Eero', votes: '0', rival: 'Pia', against: '0' });
  await d.a.update();
  await d.rest();
  for (const key of ['votes', 'votes', 'votes', 'against']) await d.a.plus(key);
  await d.a.off();
  // No row of the table: nothing but the two new names says it.
  const next = { name: 'Team X', votes: '0', rival: 'Team Y', against: '0' };
  d.a.type(next);
  await d.rest();
  for (const page of [d.b, d.a]) {
    await page.take();
    same(d, next, page.name);
    await page.off();
  }
});

test('a figure that the live tree fills is never kept from air for the cue (L13)', async () => {
  const d = world();
  await d.b.plus('votes');
  d.a.page.boundFields = () => ({ votes: 'feed' });
  d.a.sends.length = 0;
  await d.a.update();
  assert.ok(d.a.sends.flat().every(({ msg }) => msg.data?.votes !== '68'));
});
test('the row on air comes into the cue, and the row before it had the same higher figure', async () => {
  const d = world();
  d.a.choose(4);
  await d.a.updateAll();
  await d.rest();
  await d.b.plus('votes');
  await d.rest();
  d.a.choose(5);
  await d.a.updateAll();
  await d.b.plus('against');
  d.wait(800);
  d.a.sync();
  await d.a.plus('votes');
  d.b.sync();
  await settled();
  d.b.sync();
  await d.b.update();
  same(d, more(5, 1, 1));
});
test('a name put right twice with a count between, where rows share the other texts (#5512)', async () => {
  const d = world();
  d.a.choose(4);
  await d.a.updateAll();
  await d.rest();
  d.a.type({ name: 'Name 1' });
  await d.a.update();
  d.a.type({ name: 'Name 2' });
  await d.a.plus('votes');
  await d.a.update();
  same(d, { ...more(4, 1, 0), name: 'Name 2' });
});

test('a figure typed back here goes out, and one of a row chosen here', async () => {
  const d = world();
  await d.b.plus('votes');
  await d.b.plus('votes');
  d.a.type({ votes: '68' });
  await d.a.update();
  assert.equal(d.b.air().votes, '68');
  const other = world();
  other.a.choose(4);
  await other.a.updateAll();
  await other.b.plus('votes');
  await other.rest();
  other.a.choose(6);
  await other.a.update();
  await other.a.updateAll();
  same(other, row(6));
});

/** Random work on two pages. No figure is typed, so what a field shows is always the last row put on air and every vote
 *  counted on it since. */
const random = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const mixed = async (seed, steps) => {
  const next = random(seed), pick = (items) => items[Math.floor(next() * items.length)];
  const d = world();
  const want = { votes: 67, against: 52 }, told = [];
  let names = 0, at = 0;
  for (let i = 0; i < steps; i++) {
    const page = pick([d.a, d.b]), what = pick(['plus', 'plus', 'plus', 'save', 'save', 'name', 'update', 'row']);
    d.wait(pick([200, 800, 2500]));
    // A save takes some seconds and never the fifteen that a page waits for it.
    if ([d.a, d.b].some((p) => clock - p.synced > 9_000)) {
      await d.rest();
      told.push('(saves)');
    }
    told.push(`${page.name} ${what}`);
    if (what === 'plus') {
      const key = pick(['votes', 'against']);
      await page.plus(key);
      want[key] += 1;
    } else if (what === 'save') page.sync();
    else if (what === 'name') page.type({ name: `Name ${names += 1}` });
    // The same press again is the yes to a question (L11), which is not asked for here.
    else if (what === 'update') { if ((await page.update())?.asks) d.wait(11_000); }
    else {
      // Everybody has read the last one: one person puts a row on air, and the other one goes on counting.
      await d.rest();
      const to = (at + 1 + Math.floor(next() * (ROWS.length - 1))) % ROWS.length;
      at = to;
      page.choose(to);
      const sent = d.a.sends.length + d.b.sends.length;
      await page.updateAll();
      assert.ok(d.a.sends.length + d.b.sends.length > sent || Object.entries(row(to)).every(([key, text]) => page.air()[key] === text), `the row goes, seed ${seed}: ${told.join(', ')}`);
      const { votes, against } = row(to);
      Object.assign(want, { votes: Number(votes), against: Number(against) });
    }
    await settled();
    const shows = d.a.air();
    assert.deepEqual({ votes: shows.votes, against: shows.against }, { votes: String(want.votes), against: String(want.against) }, `seed ${seed}: ${told.join(', ')}`);
  }
};
test('random work on two pages: no Update moves a vote that nobody typed', async () => {
  for (let seed = 1; seed <= 300; seed++) await mixed(seed, 14);
});

/** A plus or minus that goes to PREVIEW on page `a` (waiting-rules.md). */
const toPreview = async (d, key, by = 1) => { const came = await d.a.verbs.countToPreview('Score', key, by, { cue: 'c1' }); await settled(); return came; };

test('a score does not wait on the row before the one that another computer put on air, and does on the new one once its save is here', async () => {
  const d = world();
  d.b.choose(4);
  await d.b.updateAll();
  const before = d.a.cue().votes;
  const early = await toPreview(d, 'votes');
  assert.deepEqual([early.outcome === 'accepted', d.a.cue().votes], [false, before]);
  assert.match(early.note, /still getting the row that is on air/);
  same(d, row(4));
  await d.rest();
  assert.equal((await toPreview(d, 'votes')).outcome, 'accepted');
  same(d, row(4), 'nothing went out');
  await d.a.update();
  same(d, more(4, 1, 0));
});

test('a score that waited before another computer\'s row went on air is asked about with its row, and goes with that row only', async () => {
  const d = world();
  await toPreview(d, 'votes');
  d.b.choose(4);
  await d.b.updateAll();
  const sends = d.a.sends.length;
  const first = await d.a.update();
  assert.deepEqual([first.outcome === 'accepted', first.asks, d.a.sends.length], [false, true, sends]);
  same(d, row(4));
  d.wait(1_500);
  await d.a.update();
  same(d, more(0, 1, 0));
  assert.deepEqual(d.a.verbs.waiting.inCue('c1'), []);
});

test('a minus that waits on a figure this row had on air before is no older copy: Update sends it', async () => {
  const d = world();
  await d.a.plus('votes');
  await d.b.plus('votes');
  await d.rest();
  await toPreview(d, 'votes', -1);
  same(d, more(0, 2, 0));
  d.wait(20_000);
  await d.a.update();
  same(d, more(0, 1, 0));
});

for (const list of [true, false]) test(`a count on air over a figure that waited stays when the other computer's row is saved (${list ? 'in a list' : 'without a list'})`, async () => {
  const d = world({ list });
  await toPreview(d, 'votes');
  d.b.choose(4);
  await (list ? d.b.updateAll() : d.b.update());
  await d.a.plus('votes');
  d.a.notes.length = 0;
  await d.rest();
  same(d, more(4, 1, 0));
  saved(d, more(4, 1, 0), 'the cue has the count');
  for (const note of d.a.notes) assert.doesNotMatch(note, /is 0 now/, 'it names what is on air');
  d.a.type({ name: 'Put right' });
  await d.a.update();
  same(d, { ...more(4, 1, 0), name: 'Put right' });
});

test('a press refused because the row is not here yet changes no later answer', async () => {
  const start = async () => { const d = world(); await toPreview(d, 'votes'); d.b.choose(4); await d.b.updateAll(); await toPreview(d, 'votes'); return d; };
  const d = await start();
  const first = await d.a.update();
  assert.equal(first.asks, true, 'the row is asked about at once');
  d.wait(1_500);
  await d.a.update();
  same(d, more(0, 1, 0));
  const later = await start();
  await later.rest();
  later.b.plus('votes');
  await settled();
  await later.rest();
  assert.equal((await toPreview(later, 'votes')).outcome, 'accepted');
  await later.a.update();
  same(later, more(4, 2, 0));
});

/** One district for a whole evening: counts, names, Updates, an Out and a Take by either one, and up to a minute in
 *  which nothing is saved. Whatever the cues hold, no count is ever lost on air. */
const evening = async (seed, steps, list) => {
  const next = random(seed), pick = (items) => items[Math.floor(next() * items.length)];
  const d = world({ list }), want = { votes: 67, against: 52 }, told = [];
  let names = 0, cut = 0, downAt = -Infinity;
  /** A figure is changed by hand only where both cues hold what is on air: otherwise it says nothing of which is meant. */
  const agree = () => [d.a, d.b].every((page) => ['votes', 'against'].every((key) => page.cue()[key] === String(want[key])));
  for (let i = 0; i < steps; i++) {
    const page = pick([d.a, d.b]), what = pick(['plus', 'plus', 'plus', 'plus', 'save', 'name', 'update', 'update', 'take', 'cut', 'back', 'match', 'minus']);
    d.wait(pick([200, 800, 2500, 6000]));
    // A minus that no save tells of for a minute is taken for a correction by hand (L13).
    if (what === 'cut' && clock - downAt < 15_000) await d.rest();
    if (what === 'cut') cut = Math.max(cut, clock + pick([5000, 20_000, 60_000]));
    if (clock >= cut && [d.a, d.b].some((p) => clock - p.synced > 9_000)) await d.rest();
    told.push(`${page.name} ${what}`);
    if (what === 'plus') {
      const key = pick(['votes', 'against']);
      await page.plus(key);
      want[key] += 1;
    } else if (what === 'minus' && clock >= cut) {
      const key = pick(['votes', 'against']);
      await page.plus(key, -1);
      want[key] -= 1;
      downAt = clock;
    } else if (what === 'save' && clock >= cut) page.sync();
    else if (what === 'name') {
      // From 0 a second name in one cue can be the next guest (L13), and the counts are not his.
      const saves = d.server.show.cues[0].values, other = page === d.a ? d.b : d.a;
      if (other.cue().name === saves.name || (saves.votes !== '0' && saves.against !== '0')) page.type({ name: `Name ${names += 1}` });
    }
    else if (what === 'update') await page.update();
    else if (what === 'take') {
      await page.off();
      d.wait(300);
      // A page with a connection saves within seconds.
      if (clock >= cut) await d.rest();
      d.wait(pick([0, 5000, 20_000]));
      if (clock >= cut && pick([true, false])) {
        const key = pick(['votes', 'against']), by = pick([1, -1]);
        await d.rest();
        // Sooner after a minus on air, a lower figure looks like its late save (L13).
        d.wait(Math.max(0, downAt + 15_000 - clock));
        if (agree()) {
          await page.prepare(key, by);
          want[key] += by;
        }
        await d.rest();
      }
      await pick([d.a, d.b]).take();
    } else if (what === 'back' && clock >= cut) {
      // Put back by hand and saved: whoever sends next sends it.
      const key = pick(['votes', 'against']);
      await d.rest();
      // A minute after a minus on air, for the same reason.
      d.wait(Math.max(0, downAt + 60_000 - clock));
      if (agree()) page.type({ ...pick([{}, { name: `Name ${names += 1}` }]), [key]: String(want[key] -= pick([1, 2])) });
      await d.rest();
      d.wait(pick([300, 20_000]));
      await pick([d.a, d.b]).update();
    } else if (what === 'match' && clock >= cut) {
      await page.off();
      await d.rest();
      d.wait(Math.max(0, downAt + 15_000 - clock));
      if (agree()) Object.assign(want, { votes: 0, against: 0 });
      if (want.votes === 0 && want.against === 0) page.type({ ...pick([{}, { name: `Name ${names += 1}` }]), votes: '0', against: '0' });
      await d.rest();
      await pick([d.a, d.b]).take();
    }
    await settled();
    const { votes, against } = d.a.air();
    assert.deepEqual({ votes, against }, { votes: String(want.votes), against: String(want.against) }, `seed ${seed}: ${told.join(', ')}`);
  }
};
test('random work on one row, with Takes and up to a minute without a save: no count is lost on air', async () => {
  for (let seed = 1; seed <= 200; seed++) for (const list of [true, false]) await evening(seed, 20, list);
});
