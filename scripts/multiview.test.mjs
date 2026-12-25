// guards: src/control/multiview.ts
//
// THE GRAPHICS MULTIVIEW (docs/work-specs/obs-scene-operations/spec.md AC-5, AC-6): when it shows,
// which cards there are, what each draws (the PUBLISHED scope, never saved membership), what each
// says, and that a command reaches only the cards that draw its graphic. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { multiviewMode, multiviewCards, cardWords, onWords, routeItems, deliverItems, outdatedPoses, poseClock, PROGRAM_CARD } = await import('../src/control/multiview.ts');

const scene = (id, graphics, name = id) => ({ id, name, graphics });
const base = {
  scenes: [scene('a', ['A1', 'A2'], 'Desk'), scene('b', ['B1'], 'Game')],
  published: [scene('a', ['A1', 'A2'], 'Desk'), scene('b', ['B1'], 'Game')],
  productionPublished: true,
  pool: ['A1', 'A2', 'B1', 'Free'],
  onAir: {},
  rows: [],
  server: false,
};
const card = (cards, id) => cards.find((c) => c.id === id);

test('AC-5 When it shows: off is the monitors, on without a scene the monitors and a line, on with one the grid', () => {
  assert.equal(multiviewMode(false, []), 'monitors');
  assert.equal(multiviewMode(false, [{}]), 'monitors');
  assert.equal(multiviewMode(true, []), 'monitors-no-scene');
  assert.equal(multiviewMode(true, [{}]), 'grid');
});

test('AC-5: one card per scene in rundown order, then a Program card for the graphics no scene owns', () => {
  const cards = multiviewCards(base);
  assert.deepEqual(cards.map((c) => [c.id, c.kind, c.name]), [['a', 'scene', 'Desk'], ['b', 'scene', 'Game'], [PROGRAM_CARD, 'program', 'Program']]);
  assert.deepEqual(card(cards, PROGRAM_CARD).drawn, ['Free']);
  assert.deepEqual(card(cards, 'a').drawn, ['A1', 'A2']);
});

test('AC-5: no Program card when every graphic is a scene\'s and there is no server cue or clip', () => {
  const cards = multiviewCards({ ...base, pool: ['A1', 'A2', 'B1'] });
  assert.equal(card(cards, PROGRAM_CARD), undefined);
  // A server cue or a clip brings it back, with nothing to draw.
  const served = multiviewCards({ ...base, pool: ['A1', 'A2', 'B1'], server: true });
  assert.deepEqual(card(served, PROGRAM_CARD).drawn, []);
  assert.equal(onWords(card(served, PROGRAM_CARD)), 'No graphics');
});

test('AC-5: ownership is by pool graphic, not by where a cue sits', () => {
  // A graphic a scene uses is that scene's even when another of its cues sits outside every folder:
  // the scene's list names it (obs-scenes C5), so the Program card does not draw it.
  const cards = multiviewCards({ ...base, pool: ['A1', 'A2', 'B1'], server: false });
  assert.ok(cards.every((c) => c.kind === 'scene'));
  assert.deepEqual(card(multiviewCards(base), PROGRAM_CARD).drawn, ['Free']);
});

test('AC-5: a scene card draws the PUBLISHED scope, and names saved membership the output has not taken', () => {
  // Saved: A3 joined Desk and A2 left it; published: still A1 and A2.
  const cards = multiviewCards({
    ...base,
    scenes: [scene('a', ['A1', 'A3'], 'Desk'), scene('b', ['B1'], 'Game')],
    pool: ['A1', 'A2', 'A3', 'B1'],
  });
  const desk = card(cards, 'a');
  assert.deepEqual(desk.drawn, ['A1', 'A2'], 'A3 is not drawn as if it were live; A2 is still on the link');
  assert.equal(desk.waiting, 1);
  assert.equal(desk.leaving, 1);
  assert.equal(cardWords(desk), '1 graphic waiting for publish · 1 leaving at the next publish');
  // A2 is no saved scene's now: the Program card draws it, as the whole production does.
  assert.deepEqual(card(cards, PROGRAM_CARD).drawn, ['A2']);
});

test('AC-5: a card appears as soon as the mark is saved, before any publish, with no picture', () => {
  const marked = multiviewCards({ ...base, scenes: [...base.scenes, scene('c', ['Free'], 'New')] });
  const fresh = card(marked, 'c');
  assert.equal(fresh.published, false);
  assert.deepEqual(fresh.drawn, []);
  assert.equal(fresh.waiting, 1);
  assert.equal(cardWords(fresh), 'Not in the published production yet · 1 graphic waiting for publish');
  // Before the production's first publish every scene card says so, and nothing is waiting.
  const unpublished = multiviewCards({ ...base, published: null, productionPublished: false });
  for (const c of unpublished.filter((c) => c.kind === 'scene')) {
    assert.deepEqual(c.drawn, []);
    assert.equal(c.published, false);
    assert.equal(cardWords(c), 'Not published');
  }
  // Published, its scenes not read yet: nothing is drawn and nothing is said to wait.
  const reading = card(multiviewCards({ ...base, published: null }), 'a');
  assert.deepEqual(reading.drawn, []);
  assert.equal(reading.waiting, 0);
  assert.equal(cardWords(reading), 'Reading the published production');
});

test('AC-5: a published card copies its link; one the output does not carry yet does not', () => {
  const cards = multiviewCards({ ...base, published: [scene('a', ['A1', 'A2'], 'Desk')] });
  assert.equal(card(cards, 'a').published, true);
  assert.equal(card(cards, 'b').published, false);
});

test('AC-5: how many of its graphics are on, counted from air, over what the card draws', () => {
  const cards = multiviewCards({ ...base, onAir: { A1: 'cue-1', B1: null, Free: 'cue-9' } });
  assert.equal(card(cards, 'a').on, 1);
  assert.equal(onWords(card(cards, 'a')), '1 of 2 on');
  assert.equal(onWords(card(cards, 'b')), 'Nothing on');
  assert.equal(card(cards, PROGRAM_CARD).on, 1);
  // A saved, unpublished graphic on air (a Take before the publish) is not counted on the card.
  const waiting = multiviewCards({ ...base, scenes: [scene('a', ['A1', 'A2', 'Free'], 'Desk'), base.scenes[1]], onAir: { Free: 'cue-9' } });
  assert.equal(card(waiting, 'a').on, 0);
});

test('AC-5: each scene card carries its reported OBS position and load state; none without a row', () => {
  const cards = multiviewCards({ ...base, rows: [{ id: 'b', obs: 'program', state: 'Ready', tone: 'ok' }, { id: 'a', obs: null, state: 'Not loaded', tone: 'bad' }] });
  assert.deepEqual([card(cards, 'a').obs, card(cards, 'a').state, card(cards, 'a').tone], [null, 'Not loaded', 'bad']);
  assert.deepEqual([card(cards, 'b').obs, card(cards, 'b').state], ['program', 'Ready']);
  const bare = multiviewCards(base);
  assert.equal(card(bare, 'a').obs, null);
  assert.equal(card(bare, 'a').state, null);
  // The order never follows the position: a cut moves no card.
  assert.deepEqual(cards.map((c) => c.id), ['a', 'b', PROGRAM_CARD]);
});

test('AC-5: a command reaches only the cards that draw its graphic', () => {
  const cards = multiviewCards(base);
  const items = [{ graphic: 'A1', msg: { t: 'play' } }, { graphic: 'Free', msg: { t: 'stop' } }, { graphic: 'Nobody', msg: { t: 'play' } }];
  const routed = routeItems(cards, items);
  assert.deepEqual([...routed.keys()], ['a', PROGRAM_CARD]);
  assert.deepEqual(routed.get('a'), [items[0]]);
  assert.deepEqual(routed.get(PROGRAM_CARD), [items[1]]);
  assert.equal(routed.has('b'), false);
});

test('AC-5: a card rebuilt after a command it never drew does not snap to the pose from before it', () => {
  const poses = poseClock();
  const states = { Hand: { groups: { main: 'out' } }, Score: { groups: { main: 'in' } } };
  // Both reported, then Hand taken while its card had no stage.
  poses.reported('Hand');
  poses.reported('Score');
  poses.missed(['Hand']);
  assert.deepEqual(poses.fresh(states), { Score: states.Score });
  // Its renderer answers after the command: the pose is the current one again.
  poses.reported('Hand');
  assert.deepEqual(poses.fresh(states), states);
  // A graphic no renderer reported and no command reached keeps what it has (the boot's reports).
  assert.deepEqual(poseClock().fresh(states), states);
});

test('AC-5: only a command no card\'s stage took drops a pose; an Update a drawn card took keeps it', () => {
  const cards = [
    { id: 'a', drawn: ['Hand', 'Both'] },
    { id: 'b', drawn: ['Score', 'Both'] },
  ];
  const got = [];
  // Card a is in view (has a stage), card b is scrolled away.
  const stageOf = (id) => (id === 'a' ? { apply: (items) => got.push(...items.map((i) => `${i.graphic}:${i.msg.t}`)) } : undefined);
  const items = [
    { graphic: 'Hand', msg: { t: 'update', data: { f0: 'new' } } },
    { graphic: 'Score', msg: { t: 'play' } },
    { graphic: 'Both', msg: { t: 'next' } },
  ];
  // Hand's Update reached its stage, and Both reached card a's: only Score, drawn by b alone, missed.
  assert.deepEqual(deliverItems(cards, items, stageOf), ['Score']);
  assert.deepEqual(got, ['Hand:update', 'Both:next']);
  // So Hand's pose, which an Update that moved nothing never re-reports, is still the one to snap to.
  const poses = poseClock();
  const states = { Hand: { groups: { main: 'step3' } }, Score: { groups: { main: 'out' } }, Both: { groups: { main: 'in' } } };
  for (const graphic of Object.keys(states)) poses.reported(graphic);
  poses.missed(deliverItems(cards, items, stageOf));
  assert.deepEqual(poses.fresh(states), { Hand: states.Hand, Both: states.Both });
});

test('obs-scene-operations AC-7, AC-8: a shared card says its history and its instances; a card says Not ready with what Ready would do', async () => {
  const { seenWords, instanceWords } = await import('../src/control/multiview.ts');
  const cards = multiviewCards({
    ...base,
    scenes: [{ ...scene('a', ['A1', 'A2'], 'Desk'), shared: true }, scene('b', ['B1'], 'Game')],
    rows: [{ id: 'a', obs: 'program', state: 'Ready, connected · 2 instances reporting', tone: 'ok', seen: ['Desk', 'Game'], loaded: 2 }],
    notReady: new Map([['b', 'Take 1']]),
  });
  const a = card(cards, 'a');
  assert.deepEqual([a.shared, a.seen, a.instances, a.notReady], [true, ['Desk', 'Game'], 2, null]);
  assert.equal(seenWords(a), 'Seen on Program in: Desk, Game (history)');
  assert.equal(cardWords(a), null);
  const b = card(cards, 'b');
  assert.equal(seenWords(b), null, 'only a shared collection shows its history');
  assert.equal(cardWords(b), 'Not ready (Take 1)');
  assert.equal(instanceWords(1), null);
  assert.equal(instanceWords(2), '2 instances reporting');
  // The Program card is never "not ready": it has no ready look.
  assert.equal(card(cards, PROGRAM_CARD).notReady, null);
});

test('#3379: the cards take the space there is, sized by how many there are', async () => {
  const { fitGrid } = await import('../src/control/multiview.ts');
  // The tab at 1920x1080: a 16:9 stage, a name line and a foot, 12 px gaps, 220 px the narrowest.
  const tab = { width: 1888, height: 960, aspect: 16 / 9, chrome: 40, gap: 12, min: 220 };
  const at = (count, space = tab) => fitGrid({ ...space, count });
  // One scene fills the height (its width is what the height allows), two sit side by side, large.
  assert.equal(at(1).columns, 1);
  assert.equal(at(1).width, Math.floor((960 - 40) * (16 / 9)));
  assert.equal(at(2).columns, 2);
  assert.ok(at(2).width > 900, `two scenes are large: ${at(2).width}`);
  // More scenes, smaller cards, never a fixed size; every count still fits the window.
  const widths = [1, 2, 4, 12].map((n) => at(n).width);
  assert.deepEqual([...widths].sort((a, b) => b - a), widths);
  assert.equal(new Set(widths).size, widths.length, 'a different count gives a different size');
  for (const n of [1, 2, 4, 12]) {
    const { columns, width } = at(n);
    const rows = Math.ceil(n / columns);
    assert.ok(columns * width + (columns - 1) * tab.gap <= tab.width, `${n} cards fit the width`);
    assert.ok(rows * (width / tab.aspect + tab.chrome) + (rows - 1) * tab.gap <= tab.height + 1, `${n} cards fit the height`);
  }
  // Twelve at 1280x720 still read: at least the narrowest readable card.
  assert.ok(at(12, { ...tab, width: 1248, height: 600 }).width >= 220);
  // Too many for the space: cards of at least the readable width, as many columns as hold them,
  // and the grid scrolls.
  const narrow = at(12, { ...tab, width: 868, height: 700 });
  assert.equal(narrow.columns, 3);
  assert.ok(narrow.width >= 220);
  // One column when even one readable card is wider than the space.
  assert.equal(at(3, { ...tab, width: 200, height: 100 }).columns, 1);
});

test('the tab reads the published output again when the topic says the stored version moved (#3389)', async () => {
  const { publishedMoved } = await import('../src/control/multiview.ts');
  const held = { n: 5, h: 'a' };
  // The topic as the tab hears it: every entry an output here; the operator pages apart below.
  const topic = (peers) => ({ peers, operators: [] });
  // Nothing newer said: no read.
  assert.deepEqual(publishedMoved(topic([]), held), []);
  assert.deepEqual(publishedMoved(topic([{ ready: { v: { n: 5, h: 'a' } } }, { pub: { n: 4, h: 'z' } }]), held), [], 'the same or an older version');
  // A page's prepare request or newest known version, or an output's READY or the one it prepares.
  assert.deepEqual(publishedMoved(topic([{ prep: { id: 'r', n: 6, h: 'b' } }]), held), ['6:b']);
  assert.deepEqual(publishedMoved(topic([{ pub: { n: 6, h: 'b' } }, { ready: { v: { n: 6, h: 'b' } } }]), held), ['6:b'], 'one key per version');
  assert.deepEqual(publishedMoved(topic([{ ready: { v: { n: 5, h: 'a' }, chg: { s: 'preparing', v: { n: 7, h: 'c' } } } }, { ready: { v: { n: 6, h: 'b' } } }]), held), ['6:b', '7:c'], 'every version said');
  // Numbers start again after an unpublish: the same number of another publication is newer, and a
  // stale entry of the old publication (n 9) does not hide a later publish (n 3) once read for.
  assert.deepEqual(publishedMoved(topic([{ ready: { v: { n: 5, h: 'x' } } }]), held), ['5:x']);
  assert.deepEqual(publishedMoved(topic([{ pub: { n: 9, h: 'old' } }, { prep: { id: 'r', n: 3, h: 'new' } }]), { n: 2, h: 'now' }), ['3:new', '9:old']);
  // Nothing held (a payload without a stamp): any version said.
  assert.deepEqual(publishedMoved(topic([{ ready: { v: { n: 1, h: 'q' } } }]), null), ['1:q']);
  assert.deepEqual(publishedMoved(topic([{ ready: { v: null } }, {}]), held), []);
  // No output open: the operator page that wrote the publish says it, and that alone moves the tab
  // (the configured journey of #3389 has no output open).
  assert.deepEqual(publishedMoved({ peers: [], operators: [{ pub: { n: 6, h: 'b' } }] }, held), ['6:b']);
  assert.deepEqual(publishedMoved({ peers: [{ ready: { v: { n: 5, h: 'a' } } }], operators: [{ pub: { n: 5, h: 'a' } }] }, held), []);
});

test('a card has one row per graphic it draws, in pool order, whatever is on air', async () => {
  const { outRows, outMoved, outRoom } = await import('../src/control/multiview.ts');
  const room = (scenes, program) => outRoom([...scenes.map((rows) => ({ program: false, rows })), { program: true, rows: program }]);
  assert.deepEqual([room([1, 2], 9), room([1], 1), room([], 9), room([7], 0)], [2, 1, 2, 4], 'the scenes decide the room, up to four');
  const labels = { anna: 'Anna Nurminen', ben: 'Ben' };
  const labelOf = (id) => labels[id] ?? null;
  const published = [scene('a', ['A1', 'A2'], 'Desk'), scene('b', ['B1', 'A2'], 'Game')];
  const rowsWith = (onAir) => outRows(card(multiviewCards({ ...base, published, onAir }), 'a'), { published, onAir, labelOf });
  const idle = rowsWith({});
  const up = rowsWith({ A2: 'anna' });
  assert.deepEqual(idle.map((r) => r.graphic), up.map((r) => r.graphic), 'a Take moves no row');
  assert.deepEqual(up.map((r) => [r.graphic, r.cueId, r.label]), [['A1', null, 'A1'], ['A2', 'anna', 'Anna Nurminen']]);
  // The other scenes the graphic is in: its Out takes it off there too.
  assert.deepEqual(up.map((r) => r.also), [[], ['Game']]);
  // A cue gone from the rundown while on air still has a named Out.
  assert.equal(rowsWith({ A1: 'deleted' })[0].label, 'A1');
  // The Program card's graphics, which no scene has, have rows too.
  assert.deepEqual(outRows(card(multiviewCards({ ...base, published }), PROGRAM_CARD), { published, onAir: {}, labelOf }).map((r) => r.graphic), ['Free']);
  // Saved into a scene but not published there yet: on Operate it keeps its row on the Program card,
  // in the same place, until a scene's link has it. One the output does not carry has nothing to take off.
  const moved = { ...base, scenes: [scene('a', ['A1', 'A2', 'Free', 'New'], 'Desk')], pool: ['A1', 'A2', 'Free', 'New', 'Other'], carried: new Set(['A1', 'A2', 'Free', 'Other']) };
  assert.deepEqual(card(multiviewCards({ ...moved, published }), PROGRAM_CARD).drawn, ['Free', 'Other']);
  assert.deepEqual(card(multiviewCards({ ...moved, published: [scene('a', ['A1', 'A2', 'Free'], 'Desk')] }), PROGRAM_CARD).drawn, ['Other']);
  assert.deepEqual(card(multiviewCards({ ...moved, carried: undefined, published }), PROGRAM_CARD).drawn, ['Other'], 'the production page as before');

  // A press made on one cue never takes off another that went up as it was made.
  assert.equal(outMoved('anna', 'anna', labelOf), null);
  assert.equal(outMoved('anna', null, labelOf), null, 'already off: judged by the press itself');
  assert.equal(outMoved('anna', 'ben', labelOf), 'Out was not sent: Ben went on air as you pressed.');
});

test('PROGRAM\'s next stage never snaps to a pose from before an entrance it has not answered for (#4124)', () => {
  const item = (graphic, t) => ({ graphic, msg: { t } });
  const take = [item('Bug', 'cue'), item('Bug', 'update'), item('Bug', 'play'), item('Score', 'next'), item('Clock', 'update')];
  assert.deepEqual(outdatedPoses(take, true), ['Bug'], 'a step answered by the stage leaves the others standing');
  assert.deepEqual(outdatedPoses(take, false), ['Bug', 'Score'], 'with no stage up a step is missed too, an update is not');
  const poses = poseClock();
  for (const g of ['Bug', 'Score', 'Clock']) poses.reported(g);
  poses.missed(outdatedPoses(take, false));
  assert.deepEqual(Object.keys(poses.fresh({ Bug: 'off', Score: 'on', Clock: 'on' })), ['Clock']);
  poses.reported('Bug');
  assert.deepEqual(Object.keys(poses.fresh({ Bug: 'on', Score: 'on', Clock: 'on' })), ['Bug', 'Clock'], 'its answer stands again');
});

test('a stage still being built takes nothing: its commands count as missed, and a missed Next is played after the pose (#4135)', () => {
  const item = (graphic, t) => ({ graphic, msg: { t } });
  const state = { Bug: { groups: { main: 'line3' } } };
  const cards = [{ id: 'a', drawn: ['Bug'] }];
  assert.deepEqual(deliverItems(cards, [item('Bug', 'next')], () => ({ apply: () => false })), ['Bug'], 'mounted, but nothing took it');
  assert.deepEqual(deliverItems(cards, [item('Bug', 'next')], () => ({ apply: () => true })), []);

  const poses = poseClock();
  const send = (...items) => poses.missed(outdatedPoses(items, false), items);
  const steps = () => (poses.steps().get('Bug') ?? []).map((i) => i.msg.t);
  poses.reported('Bug');
  send(item('Bug', 'next'), item('Bug', 'update'), item('Other', 'next'));
  send(item('Bug', 'next'));
  assert.deepEqual(poses.fresh(state), state, 'the pose still says where the steps start');
  assert.deepEqual(steps(), ['next', 'next']);
  // A rebuild's own commands are no news: they leave the steps as they are.
  poses.missed(['Bug']);
  assert.deepEqual(poses.fresh(state), {});
  assert.deepEqual(steps(), ['next', 'next']);
  poses.reported('Bug');
  assert.deepEqual([poses.fresh(state), steps()], [state, []], 'an answer has them all');
  // A new entrance starts over: it plays in, then takes the steps after it.
  send(item('Bug', 'next'));
  send(item('Bug', 'cue'), item('Bug', 'update'), item('Bug', 'play'), item('Bug', 'next'));
  assert.deepEqual([poses.fresh(state), steps()], [{}, ['next']]);
  send(item('Bug', 'event'));
  assert.deepEqual([poses.fresh(state), steps()], [{}, []], 'an event is not a step: the graphic plays in');
});

test('the answer to what is on air ends the steps missed before the question, and only those (#4135)', () => {
  const item = (graphic, t) => ({ graphic, msg: { t } });
  const state = { Bug: { groups: { main: 'line3' } } };
  const poses = poseClock();
  const send = (...items) => poses.missed(outdatedPoses(items, false), items);
  const steps = () => (poses.steps().get('Bug') ?? []).map((i) => i.msg.t);
  // Another publication: what was missed under the last one is over, and the answer's pose stands.
  send(item('Bug', 'play'), item('Bug', 'next'));
  poses.asked();
  assert.deepEqual(steps(), []);
  poses.reported('Bug', true);
  assert.deepEqual(poses.fresh(state), state);
  // A Next heard while the answer was on its way comes after the pose in it.
  poses.asked();
  send(item('Bug', 'next'));
  poses.reported('Bug', true);
  assert.deepEqual([poses.fresh(state), steps()], [state, ['next']]);
  // An entrance heard meanwhile leaves the answer's pose the older one.
  poses.asked();
  send(item('Bug', 'play'));
  poses.reported('Bug', true);
  assert.deepEqual(poses.fresh(state), {});
  // The monitor's own word is the newest there is.
  poses.reported('Bug');
  assert.deepEqual(poses.fresh(state), state);
});
