// guards: src/control/graphicVerbs.ts, src/control/listButton.ts, src/control/airCorrections.ts
//
// A press never puts half of one row of a table on air with half of another (#5473, list-rules.md L11). The verbs, the
// session and the list are the real ones: two computers hold one cue, and the other one just put another row on air.

import assert from 'node:assert/strict';
import test from 'node:test';

const { createGraphicVerbs } = await import('../src/control/graphicVerbs.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { beginBootRead } = await import('../src/control/sessionWire.ts');
const { rowPress, stagedFields } = await import('../src/control/listButton.ts');

const columns = ['name', 'votes', 'area'].map((key) => ({ key, label: key }));
const TABLE = { id: 't', name: 'Districts', kind: 'generic', columns, rows: [['North', '12', 'Hills'], ['South', '0', 'Coast'], ['East', '50', 'Coast']].map((cells, i) => ({ id: `r${i}`, values: Object.fromEntries(columns.map((c, j) => [c.key, cells[j]])) })) };
const FIELDS = [{ key: 'name', label: 'Name' }, { key: 'votes', label: 'Votes', kind: 'number' }, { key: 'area', label: 'Area' }];
const NORTH = { name: 'North', votes: '12', area: 'Hills' };
const SOUTH = { name: 'South', votes: '0', area: 'Coast' };
const ASKS = (again = 'Update again') => `Score: South is on air and this cue has North. Nothing was sent. ${again} to put North on air.`;

/** One computer with the Score cue, which holds North. `air`: what the graphic showed before the other computer's press. */
function desk({ air = NORTH, up = true, list = true, fields = FIELDS, lists = [['l', TABLE, (cue) => [cue]]] } = {}) {
  const session = createPlayoutSession('p1');
  const at = { now: 100_000 };
  const cue = { id: 'c1', label: 'Score', kind: 'graphic', graphic: 'Score', values: { ...air, extra: 'Live' } };
  const notes = [], sends = [];
  const apply = (items) => session.apply((parts) => ({ ...parts, air: items.reduce((was, { graphic, msg }) => {
    if (msg.t === 'update') return { ...was, aired: { ...was.aired, [graphic]: { ...was.aired[graphic], ...msg.data } } };
    if (msg.t === 'stop') { const aired = { ...was.aired }; delete aired[graphic]; return { ...was, aired, liveCue: { ...was.liveCue, [graphic]: null } }; }
    return msg.t === 'cue' ? { ...was, liveCue: { ...was.liveCue, [graphic]: msg.cue } } : was;
  }, parts.air) }));
  const sender = {
    published: 'slug', showId: 's', here() {}, logSent() {}, leaving() {}, armSpecFor: () => null, applyHere: apply, fastEvent: () => false,
    debts: () => ({ landed: () => (shown) => shown, failed() {}, owed: () => 0, owedTakes: () => ({}), replacedSince: () => false }),
    outputUsable: () => true, sending() {}, owed() {}, loggedAt() {}, noOutput() {}, note: (n) => typeof n === 'string' && notes.push(n),
  };
  const listCue = () => ({ id: cue.id, label: cue.label, graphic: 'Score', fields, others: {}, figures: new Set(fields.filter((f) => f.kind === 'number').map((f) => f.key)), typed: false, values: cue.values, live: true, aired: null });
  const page = {
    graphics: [{ name: 'Score' }], liveCue: {}, liveLayers: [], livePlayoutLayers: [], newRun: () => false, graphicOf: (c) => c.graphic, cueView: (c) => ({ values: { ...c.values } }),
    cueById: () => cue, resolvedOf: () => ({}), flush: async () => {}, boundFields: () => ({}), voteFigures: () => [], selectionFor: () => ({ status: 'none' }), unreadFor: () => null,
    stepOutputs: () => null, selectionAired: () => ({ landed() {}, undo() {} }), selectionStale() {}, candidateFields: () => [], airedCandidate: () => null, airedCandidateFields: () => [],
    boundNow: () => ({}), boundReady: () => true, savedValues: () => cue.values, writeCue() {}, writeLive() {}, clearMisses() {}, noteStep() {}, stopFolders() {},
    ...(list ? { stagedFields: (c, aired) => stagedFields(TABLE, [{ ...listCue(), aired: aired ?? null }], undefined, c.id, undefined), rowPress: (c, own, sent, airs) => lists.flatMap(([id, table, cues]) => { const row = rowPress(table, cues(listCue()), undefined, c.id, own, sent, airs); return row ? [{ ...row, list: id }] : []; }) } : {}),
  };
  const io = {
    sendControlVerbs: async (opts) => { if (at.silent) throw Object.assign(new Error('no answer'), { unanswered: true }); sends.push(opts.batches.flat()); opts.applyHere?.(opts.batches.flat()); return { skipped: [], superseded: [], pressedAgain: [] }; },
    verbStale: () => false, verbAired: () => false, verbsLanded: () => 0, verbsSkipped: () => [], verbSentItems: () => null, headsSay: () => null, logMark: () => ({ seq: 0 }), headsStillOn: async () => [],
    adjustedValue: (v, d) => String(Number(v ?? 0) + d), movedKeys: () => [], pressSend: () => ({ fields: {}, tree: [] }), nameList: (names) => names.join(' and '),
    now: () => at.now, mintOid: (n) => `o${n}`, setTimeout: () => 0, clearTimeout() {},
  };
  const verbs = createGraphicVerbs(session, io, () => sender, () => page);
  apply([{ graphic: 'Score', msg: { t: 'update', data: { ...air, extra: 'Live' } } }, { graphic: 'Score', msg: { t: 'cue', cue: up ? 'c1' : null } }]);
  verbs.cuesRead([cue]);
  const hear = (...msgs) => { const items = msgs.map((msg) => ({ graphic: 'Score', msg })); verbs.heard(items); apply(items); };
  /** The other computer's Update, with the whole cue. */
  const theirs = (row, extra = 'Live') => hear({ t: 'update', data: { ...row, extra } });
  const type = (values) => {
    verbs.cueTyped('c1', values);
    session.apply((parts) => ({ ...parts, draft: { cueId: 'c1', values } }));
    cue.values = { ...cue.values, ...values };
    session.apply((parts) => ({ ...parts, draft: null }));
    verbs.cuesRead([cue]);
  };
  /** A save of the other computer arrives. */
  const save = (values) => { cue.values = { ...cue.values, ...values }; verbs.cuesRead([cue]); };
  const view = () => ({ editingCue: cue, airCue: cue, selectedGraphic: 'Score', editingIsLive: true, selectedLayerLive: true });
  const data = () => sends.at(-1)?.find(({ msg }) => msg.t === 'update')?.msg.data ?? null;
  const press = async (run, later = 1000) => { at.now += later; const before = sends.length; const came = await run(); return { came, sent: sends.length > before ? data() : null, said: notes.splice(0) }; };
  const update = (later) => press(() => verbs.update(view()), later);
  const take = (later) => press(() => verbs.takeGraphic(cue, 'Take', true), later);
  return { session, verbs, cue, at, page, sender, hear, theirs, type, save, view, press, update, take, sends };
}
/** The case of the issue: 45 was typed for North here, and the other computer then put South on air. */
const issue = (opts) => { const d = desk(opts); d.type({ votes: '45' }); d.theirs(SOUTH); return d; };
const mine = { ...NORTH, votes: '45', extra: 'Live' };

test('an Update sends nothing and names both rows; the same press again sends this cue\'s row whole', async () => {
  const d = issue();
  const first = await d.update();
  assert.deepEqual([first.sent, first.said, first.came.outcome, first.came.asks], [null, [ASKS()], 'refused', true]);
  const again = await d.update();
  assert.deepEqual([again.sent, again.said, again.came.outcome], [mine, [], 'accepted']);
});

test('a Take of the cue that is up asks the same, and either press answers', async () => {
  const d = issue();
  const first = await d.take();
  assert.deepEqual([first.sent, first.came], [null, { ok: false, note: ASKS('Press again'), asks: true }]);
  assert.deepEqual((await d.take()).sent, mine);
  const other = issue();
  await other.take();
  assert.deepEqual((await other.update()).sent, mine);
});

test('a double click is one press, and an answer ends after ten seconds', async () => {
  const d = issue();
  await d.update();
  assert.equal((await d.update(200)).sent, null);
  assert.deepEqual((await d.update(700)).sent, mine);
  const late = issue();
  await late.update();
  assert.deepEqual((await late.update(11_000)).said, [ASKS()]);
});

test('nothing typed here: a figure that was on air before is not held, and no half row goes', async () => {
  // South's 0 was on air earlier, so the page reads it as an older copy and would send its own 12.
  const d = desk({ air: { ...NORTH, votes: '0' } });
  await d.update();
  d.type({ votes: '12' });
  await d.update();
  d.theirs(SOUTH);
  assert.deepEqual((await d.update()).sent, null);
  const calm = desk();
  calm.theirs(SOUTH);
  const sent = await calm.update();
  assert.deepEqual([sent.sent, sent.came.outcome], [{ ...SOUTH, extra: 'Live' }, 'accepted'], 'nothing would change: South stays whole');
});

test('a name put right, a counted figure and a text of no row are kept as before', async () => {
  const d = desk();
  d.type({ votes: '45' });
  d.theirs({ ...NORTH, name: 'Northern' });
  assert.deepEqual((await d.update()).sent, { ...mine, name: 'Northern' });
  const counted = desk();
  counted.type({ area: 'Lakes' });
  counted.hear({ t: 'update', data: { votes: '13' } });
  assert.deepEqual((await counted.update()).sent, { ...NORTH, area: 'Lakes', votes: '13', extra: 'Live' });
  const none = issue({ list: false });
  assert.deepEqual((await none.update()).sent, { ...SOUTH, votes: '45', extra: 'Live' }, 'without a list nobody knows that these are rows');
});

/** A board of an election without the district on it: the topic has that, and every party can be the same one. */
const BOARD = [{ key: 'party', label: 'Party' }, { key: 'name', label: 'Name' }, { key: 'votes', label: 'Votes', kind: 'number' }, { key: 'state', label: 'State' }];
const boardTable = { id: 'b', name: 'Board', kind: 'generic', columns: ['district', 'party', 'name', 'votes', 'state'].map((key) => ({ key, label: key })), rows: [['Hills', 'Reds', 'Aino', '12', 'Counting'], ['Coast', 'Reds', 'Hugo', '0', 'Counting'], ['Lakes', 'Blues', 'Ella', '7', 'Final']].map(([district, party, name, votes, state], i) => ({ id: `b${i}`, values: { district, party, name, votes, state } })) };
const topic = { id: 'topic', label: 'Topic', graphic: 'Topic', fields: [{ key: 'district', label: 'District' }], others: {}, figures: new Set(), typed: false, values: {}, live: true, aired: null };
const AINO = { party: 'Reds', name: 'Aino', votes: '12', state: 'Counting' };
const HUGO = { party: 'Reds', name: 'Hugo', votes: '0', state: 'Counting' };
const board = () => desk({ air: AINO, fields: BOARD, lists: [['b', boardTable, (cue) => [topic, cue]]] });

test('a board without the name of the row is told by its other texts, one that is the same in every row among them', async () => {
  const d = board();
  d.type({ votes: '45' });
  d.theirs(HUGO);
  const first = await d.update();
  assert.deepEqual([first.sent, first.said], [null, ['Score: Coast is on air and this cue has Hills. Nothing was sent. Update again to put Hills on air.']]);
  assert.deepEqual((await d.update()).sent, { ...AINO, votes: '45', extra: 'Live' });
});

test('one text put right is no other row, here or there', async () => {
  const d = board();
  d.type({ votes: '45' });
  // The other computer says that the count is over, and another row has that text.
  d.theirs({ ...AINO, state: 'Final' });
  assert.deepEqual((await d.update()).sent, { ...AINO, state: 'Final', votes: '45', extra: 'Live' });
  const named = board();
  named.type({ state: 'Recount', votes: '45' });
  named.theirs(HUGO);
  assert.equal((await named.update()).sent, null, 'its candidate still tells the row');
});

test('a figure tells no row, and neither do texts that several rows have', () => {
  const cue = { ...topic, id: 'score', fields: FIELDS, figures: new Set(['votes']) };
  const press = (table, cues, own, airs) => rowPress(table, cues, undefined, 'score', own, { ...airs, votes: own.votes }, airs);
  for (const figures of [new Set(['votes']), new Set()]) assert.equal(press(TABLE, [{ ...cue, fields: [FIELDS[1]], figures }], { votes: '12' }, { votes: '0' }), null);
  const [north, south] = TABLE.rows;
  const row = (id, values) => ({ id, values: { ...north.values, ...values } });
  const twins = { ...TABLE, rows: [north, row('same', {}), south] };
  assert.equal(press(twins, [cue], { ...NORTH, votes: '45' }, SOUTH), null);
  // By the name, where another text of the cue is one that only another row has.
  assert.equal(press(TABLE, [cue], { ...NORTH, area: 'Hills' }, { ...NORTH, area: 'Coast' }).half, false);
  assert.equal(press(TABLE, [cue], { ...NORTH, votes: '45' }, { ...SOUTH, area: 'Hills' }).half, true);
  // Two rows of one name are told apart by the area.
  const named = { ...TABLE, rows: [north, row('lakes', { area: 'Lakes', votes: '3' }), south] };
  assert.deepEqual(press(named, [cue], { ...NORTH, votes: '45' }, { name: 'North', votes: '3', area: 'Lakes' }), { holds: { id: 'r0', name: 'North' }, airs: { id: 'lakes', name: 'North' }, fields: ['name', 'votes', 'area'], half: true });
});

/** One score that two lists fill: the home team and the away team. */
const team = (id, name, votes) => ({ id, name: id, kind: 'generic', columns: [name, votes].map((key) => ({ key, label: key })), rows: [1, 2].map((n) => ({ id: `${id}${n}`, values: { [name]: `${id}${n}`, [votes]: '0' } })) });
const SIDES = [{ key: 'home', label: 'Home' }, { key: 'hv', label: 'hv', kind: 'number' }, { key: 'away', label: 'Away' }, { key: 'av', label: 'av', kind: 'number' }];
const match = () => desk({ air: { home: 'H1', hv: '3', away: 'A1', av: '4' }, fields: SIDES, lists: [['home', team('H', 'home', 'hv'), (cue) => [cue]], ['away', team('A', 'away', 'av'), (cue) => [cue]]] });

test('two lists that fill one cue are asked about together, and go whole together', async () => {
  const d = match();
  d.type({ hv: '7', av: '8' });
  d.theirs({ home: 'H2', hv: '0', away: 'A2', av: '0' });
  const first = await d.update();
  assert.deepEqual([first.sent, first.said], [null, ['Score: H2 and A2 are on air and this cue has H1 and A1. Nothing was sent. Update again to put H1 and A1 on air.']]);
  assert.deepEqual((await d.update()).sent, { home: 'H1', hv: '7', away: 'A1', av: '8', extra: 'Live' });
});

test('each list has its own answer', async () => {
  const d = match();
  d.type({ av: '8' });
  d.theirs({ home: 'H1', hv: '3', away: 'A2', av: '0' });
  assert.deepEqual((await d.update()).said, ['Score: A2 is on air and this cue has A1. Nothing was sent. Update again to put A1 on air.']);
  // The home team is another one now too, and nobody was asked about that.
  d.type({ hv: '7' });
  await d.update();
  d.theirs({ home: 'H2', hv: '0', away: 'A2', av: '0' });
  assert.equal((await d.update()).sent, null);
  // The save of one list between the presses is said, also where the other list is still half.
  const saved = match();
  saved.type({ hv: '7', av: '8' });
  saved.theirs({ home: 'H2', hv: '0', away: 'A2', av: '0' });
  await saved.update();
  saved.save({ home: 'H2', hv: '0' });
  assert.deepEqual((await saved.update()).said, ['Score: this cue now has H2. Nothing was sent. Update again to send it.']);
  // The hold ends before the second press: nothing is half any more, and the cue goes as it is.
  const late = match();
  late.type({ av: '8' });
  late.theirs({ home: 'H1', hv: '3', away: 'A2', av: '0' });
  await late.update(14_500);
  const again = await late.update(700);
  assert.deepEqual([again.sent?.away, again.sent?.av], ['A1', '8']);
});

test('only the fields of the list are this cue\'s then', async () => {
  const d = desk();
  d.type({ votes: '45' });
  d.theirs(SOUTH, 'Recount');
  await d.update();
  const again = await d.update();
  assert.deepEqual(again.sent, { ...mine, extra: 'Recount' });
  assert.deepEqual(again.said, ['Score: another page just corrected this cue, so the correction was kept. To change it, edit the cue here.']);
});

test('a row that changed between the two presses is asked about again', async () => {
  const d = issue();
  await d.update();
  d.theirs({ name: 'East', votes: '50', area: 'Coast' });
  const now = await d.update();
  assert.deepEqual([now.sent, now.said], [null, ['Score: East is on air and this cue has North. Nothing was sent. Update again to put North on air.']]);
  // Another point for the row that was named is no other row.
  d.hear({ t: 'update', data: { votes: '51' } });
  assert.deepEqual((await d.update()).sent, mine);
});

test('the other computer\'s save between the two presses is said before it goes', async () => {
  const d = issue();
  await d.update();
  d.save(SOUTH);
  const second = await d.update();
  assert.deepEqual([second.sent, second.said], [null, ['Score: this cue now has South. Nothing was sent. Update again to send it.']]);
  assert.deepEqual((await d.update()).sent, { ...SOUTH, extra: 'Live' });
  const chosen = issue();
  await chosen.update();
  chosen.verbs.cueChosen('c1', SOUTH);
  chosen.save(SOUTH);
  assert.deepEqual((await chosen.update()).sent, { ...SOUTH, extra: 'Live' }, 'chosen here: no question');
  const typed = issue();
  await typed.update();
  typed.type(SOUTH);
  assert.deepEqual((await typed.update()).sent, { ...SOUTH, extra: 'Live' }, 'typed here');
  const undone = issue();
  await undone.update();
  const before = { cues: [{ id: 'c1', values: undone.cue.values }], graphics: [] };
  undone.save(SOUTH);
  undone.verbs.cuesEdited(before, { cues: [{ id: 'c1', values: undone.cue.values }], graphics: [] });
  assert.deepEqual((await undone.update()).sent, { ...SOUTH, extra: 'Live' }, 'an Undo here');
});

test('the other page does not keep half of it either', async () => {
  // Here South was sent; the other computer then put North with 45 back.
  const d = desk({ air: SOUTH });
  await d.update();
  d.type({ votes: '3' });
  d.theirs({ ...NORTH, votes: '45' });
  const { sent, said } = await d.update();
  assert.deepEqual([sent, said], [null, ['Score: North is on air and this cue has South. Nothing was sent. Update again to put South on air.']]);
});

test('a plus without an answer: what goes is a whole row of the cue', async () => {
  const plus = async () => {
    const d = desk();
    d.at.silent = true;
    await d.press(() => d.verbs.bump(d.view(), 'votes', 1));
    d.at.silent = false;
    return d;
  };
  for (const press of ['update', 'take']) {
    const d = await plus();
    d.type({ area: 'Lakes' });
    d.theirs(SOUTH);
    assert.equal((await d[press]()).sent, null);
    const again = await d[press]();
    assert.deepEqual(again.sent, { ...NORTH, area: 'Lakes', extra: 'Live' }, press);
    assert.doesNotMatch(again.said.join(' '), /went out as/, press);
  }
  const off = await plus();
  off.type({ area: 'Lakes' });
  off.theirs(SOUTH);
  off.hear({ t: 'stop' }, { t: 'cue', cue: null });
  const sent = await off.take();
  assert.deepEqual([sent.sent, sent.said], [{ ...NORTH, area: 'Lakes', extra: 'Live' }, ['Score: North was sent, not South from another computer.']]);
  // A figure that no list fills keeps its press, and the send says so.
  const wide = desk({ fields: [...FIELDS, { key: 'goals', label: 'goals', kind: 'number' }] });
  wide.cue.values.goals = '3';
  wide.hear({ t: 'update', data: { goals: '3' } });
  wide.at.silent = true;
  await wide.press(() => wide.verbs.bump(wide.view(), 'goals', 1));
  wide.at.silent = false;
  wide.type({ votes: '45' });
  wide.theirs(SOUTH);
  await wide.take();
  const other = await wide.take();
  assert.deepEqual([other.sent, other.said], [{ ...mine, goals: '4' }, ['goals went out as 4: the last press was not confirmed.']]);
  // The next row chosen after such a plus is no half row: its figure is its own.
  const next = await plus();
  next.type({ name: 'East', area: 'Coast' });
  assert.deepEqual((await next.update()).sent, { name: 'East', area: 'Coast', votes: '12', extra: 'Live' });
});

test('off air the cue goes whole at once, and says so', async () => {
  const d = issue();
  d.hear({ t: 'stop' }, { t: 'cue', cue: null });
  const { sent, said } = await d.take();
  assert.deepEqual([sent, said], [mine, ['Score: North was sent, not South from another computer.']]);
  // What was typed since is told from what the graphic showed last, also where nothing holds that.
  const row = desk();
  row.theirs({ ...SOUTH, votes: '77' });
  row.hear({ t: 'stop' }, { t: 'cue', cue: null });
  row.type({ name: 'East', area: 'Coast' });
  assert.deepEqual((await row.take()).sent, { name: 'East', area: 'Coast', votes: '12', extra: 'Live' });
  const calm = desk();
  calm.theirs(SOUTH);
  calm.hear({ t: 'stop' }, { t: 'cue', cue: null });
  const kept = await calm.take();
  assert.equal(kept.sent.name, 'South', 'with nothing of this cue beside it South stays whole');
  assert.equal(kept.sent.votes, '0');
});

test('a folder\'s Take does not stop for it, and one that nobody pressed leaves the row on air', async () => {
  const d = issue();
  const folder = await d.press(() => d.verbs.pressGraphic(d.cue, 'Take of Score', false, d.verbs.pressed()));
  assert.deepEqual([folder.sent, folder.said], [mine, ['Score: North was sent, not South from another computer.']]);
  const step = issue();
  assert.deepEqual((await step.press(() => step.verbs.take(step.cue, step.verbs.pressed()))).sent, mine, 'a step');
  for (const run of [(t) => t.verbs.joinGraphic(t.cue), (t) => t.verbs.takeGraphic(t.cue, 'Take', false, Promise.resolve(true))]) {
    const t = issue();
    assert.deepEqual((await t.press(() => run(t))).sent, { ...SOUTH, extra: 'Live' });
  }
});

test('an agent\'s press is never the answer, and its refusal names no row', async () => {
  const d = issue();
  const agent = (run) => d.press(() => d.verbs.under(new AbortController().signal, run));
  for (const run of [() => d.verbs.update(d.view()), () => d.verbs.update(d.view()), () => d.verbs.takeGraphic(d.cue, 'Re-take', true)]) {
    const { sent, came } = await agent(run);
    assert.equal(sent, null);
    assert.equal(came.note, 'Another row is on air than this cue has. A person sends this cue.');
  }
  // Nor does it use up, or use, what a person was asked.
  await d.update();
  assert.equal((await agent(() => d.verbs.update(d.view()))).sent, null);
  assert.deepEqual((await d.update()).sent, mine);
});

test('a yes to the question about two rows is a yes to this one', async () => {
  const d = issue();
  d.verbs.rowMeant(d.cue);
  assert.equal(d.verbs.rowAsks(d.cue), false);
  assert.deepEqual((await d.update(0)).sent, mine);
  const moved = issue();
  moved.verbs.rowMeant(moved.cue);
  moved.theirs({ name: 'East', votes: '50', area: 'Coast' });
  assert.equal((await moved.update(0)).sent, null, 'it was about South');
});

test('a panel\'s key is told before the press goes, and only then', async () => {
  const d = issue();
  assert.equal(d.verbs.rowAsks(d.cue), true);
  d.at.now += 1000;
  assert.equal(d.verbs.rowAsks(d.cue), true, 'looking asks nothing');
  await d.update();
  d.at.now += 1000;
  assert.equal(d.verbs.rowAsks(d.cue), false, 'the next press is the answer');
  assert.equal(desk().verbs.rowAsks(d.cue), false);
});

test('a row that comes on air while the Update waits for a save is judged as it goes', async () => {
  const d = desk();
  d.type({ votes: '45' });
  let goes;
  d.page.flush = () => new Promise((done) => { goes = done; });
  const pressed = d.press(() => d.verbs.update(d.view()));
  await new Promise((r) => setImmediate(r));
  d.theirs(SOUTH);
  goes();
  const { sent, said } = await pressed;
  assert.deepEqual([sent, said], [null, [ASKS()]]);
});

test('a Take that waits for what is on air is judged after the wait', async () => {
  const d = desk();
  d.type({ votes: '45' });
  d.page.layerPeers = () => ['Other'];
  const boot = beginBootRead(d.session);
  const pressed = d.take();
  await new Promise((r) => setImmediate(r));
  d.theirs(SOUTH);
  boot.answer({});
  const { sent, came } = await pressed;
  assert.deepEqual([sent, came.note], [null, ASKS('Press again')]);
});

test('a Take that waits still counts a plus without an answer', async () => {
  const d = desk();
  d.at.silent = true;
  await d.press(() => d.verbs.bump(d.view(), 'votes', 1));
  d.at.silent = false;
  d.page.layerPeers = () => ['Other'];
  const boot = beginBootRead(d.session);
  const pressed = d.take();
  await new Promise((r) => setImmediate(r));
  boot.answer({});
  const { sent, said } = await pressed;
  assert.deepEqual([sent.votes, said], ['13', ['votes went out as 13: the last press was not confirmed.']]);
});

test('Snap and Next send no half row', async () => {
  const d = issue();
  const snap = await d.press(() => d.verbs.snap(d.view(), null));
  assert.deepEqual(snap.sent, { ...SOUTH, extra: 'Live' });
  const next = await d.press(() => d.verbs.next(d.view()));
  assert.equal(next.sent, null, 'it carries no values');
});
