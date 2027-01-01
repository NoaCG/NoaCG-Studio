// guards: src/control/deckPages.ts
//
// THE PAGES OF THE DASHBOARD FOR A STREAM DECK (docs/work-specs/dashboard-pages/deck-rules.md): what each key says, what goes
// over the wire when something changed, and that a press is for what its key showed or for nothing.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { BUTTON_GONE, DECK_BUTTONS_MAX, createTaps, deckChanged, deckPages, isDeckPress, judgeDeck, NO_DECK, wireDeck } = await import('../src/control/deckPages.ts');
const { boardVerbState } = await import('../src/control/boardVerbs.ts');
const { buttonState } = await import('../src/control/buttonPress.ts');

const cueFacts = (id, over = {}) => ({ kind: 'graphic', cueId: id, name: `Cue ${id}`, target: 'Strap', refused: null, read: true, known: true, live: null, heardUp: null, next: null, ...over });
const upOf = (id) => ({ live: id, heardUp: id, next: id });
const start = { event: 'start', label: 'Start clock', section: '', order: 2 };
const QUICK = {
  name: 'BUG', buttons: [start], live: 'c1', known: true, held: true, typed: false, cue: 'c1', cues: 1, values: { f1: '3', f5: 'a' }, bound: {}, shared: {},
  fixed: () => false, legal: () => true, showing: () => false, first: () => undefined, settled: true, advances: true,
  list: [
    { kind: 'figure', control: 'step:f1', name: 'FALCONS', field: { key: 'f1', label: 'Score', kind: 'number', defaultValue: 0 } },
    { kind: 'action', control: 'event:start', name: 'Start clock', button: start, counts: false, covered: false },
    { kind: 'action', control: 'event:win', option: 'a', of: 'Winner', name: 'FALCONS', button: { ...start, event: 'win' }, counts: false, covered: false, sets: { field: 'f5', value: 'a' } },
  ],
};
const LIST = { name: 'Regions', gone: false, chosen: { rows: new Set(), name: 'North', word: '' }, air: new Set(), waits: [{ cueId: 'c1' }], beside: [], count: 1, question: null, refused: null, one: false };
const PAGES = [
  { id: 'p1', name: 'Match', groups: [
    { id: 'g1', name: '', size: 'N', buttons: [{ id: 'b1', kind: 'cue', target: 'A', color: 'blue' }, { id: 'b2', kind: 'control', target: 'bug', control: 'step:f1', by: 3 }] },
    { id: 'g2', name: '', size: 'N', buttons: [{ id: 'b3', kind: 'control', target: 'bug', control: 'event:win', option: 'a' }, { id: 'b4', kind: 'list', target: 't1', option: 'home' }] },
  ] },
  { id: 'p2', name: '', groups: [{ id: 'g3', name: '', size: 'N', buttons: [{ id: 'b5', kind: 'cue', target: 'B' }, { id: 'b6', kind: 'control', target: 'gone', control: 'next' }, { id: 'b7', kind: 'light', target: 'x' }] }] },
];
const read = ({ cues = {}, quick = {}, list = {}, live = true, pages = PAGES, preview = null } = {}) => deckPages(pages, {
  facts: ({ kind, target }) => (kind === 'cue' ? cueFacts(target, cues[target]) : { kind: 'newer', cueId: target, name: 'This button', target: null, refused: null }),
  quick: (id) => (id === 'bug' ? { ...QUICK, ...quick } : undefined),
  list: () => ({ ...LIST, ...list }),
  verb: (verb) => boardVerbState(verb, { preview: preview && { id: preview, label: `Cue ${preview}`, state: buttonState(cueFacts(preview, cues[preview])) }, view: { selectedCue: null, editingCue: null, airCue: null, allowed: {}, allOutEnabled: false }, folder: null }),
  preview: preview && { kind: 'cue', target: preview },
  live,
});
const button = (deck, id) => deck.pages.flatMap((p) => p.buttons).find((b) => b.id === id);
const press = (cap, args = {}) => ({ target: 'page:p1', cap, args });

test('a page is its buttons in reading order, each with what its key shows', () => {
  const deck = read({ cues: { B: upOf('B') } });
  assert.deepEqual(deck.pages.map((p) => [p.id, p.name, p.buttons.map((b) => b.id)]), [['p1', 'Match', ['b1', 'b2', 'b3', 'b4']], ['p2', 'Untitled page', ['b5', 'b6', 'b7']]]);
  assert.deepEqual(button(deck, 'b1'), { id: 'b1', kind: 'cue', name: 'Cue A', look: 'off', color: '#1f4f8f', offer: 'take' });
  assert.deepEqual(button(deck, 'b2'), { id: 'b2', kind: 'figure', name: 'FALCONS', of: 'BUG', value: '3', look: 'off', by: 3 });
  assert.equal(button(deck, 'b3').look, 'on', 'the option that is on air');
  assert.deepEqual(button(deck, 'b4'), { id: 'b4', kind: 'list', name: 'Regions home', value: 'North', word: '1 to update', look: 'off' });
  assert.deepEqual([button(deck, 'b5').look, button(deck, 'b5').offer, button(deck, 'b5').word], ['air', 'out', 'On air']);
  for (const id of ['b6', 'b7']) assert.equal(button(deck, id).look, 'gone');
  assert.ok(button(deck, 'b7').refused);
});

test('red is only for what reaches an output', () => {
  assert.equal(button(read({ cues: { A: upOf('A') }, live: false }), 'b1').look, 'up');
});

test('a long page says that it has more', () => {
  const many = [{ id: 'p', name: 'Long', groups: [{ id: 'g', name: '', size: 'N', buttons: Array.from({ length: DECK_BUTTONS_MAX + 1 }, (_, i) => ({ id: `x${i}`, kind: 'cue', target: `c${i}` })) }] }];
  const [page] = read({ pages: many }).pages;
  assert.deepEqual([page.buttons.length, page.more], [DECK_BUTTONS_MAX, true]);
});

test('only the pages that changed are sent, and all of them when asked, in parts that fit', () => {
  const m = { pagesVer: 8, base: 7, page: 'x', claim: 1 };
  const was = read(), now = read({ cues: { A: upOf('A') } });
  const [change, ...rest] = wireDeck(was, now, m);
  assert.equal(rest.length, 0);
  assert.deepEqual([change.base, change.pagesVer, change.order, change.pages.map((p) => p.id)], [7, 8, ['p1', 'p2'], ['p1']]);
  assert.equal('v' in change, false, 'an older module stops at a `v` it does not know');
  assert.doesNotMatch(JSON.stringify(change), /does|targets/);
  assert.deepEqual(wireDeck(null, now, m).map((p) => [p.base, p.pages.length]), [[null, 2]]);
  const wide = Array.from({ length: 40 }, (_, i) => ({ ...PAGES[0], id: `w${i}`, groups: [{ ...PAGES[0].groups[0], buttons: Array.from({ length: 100 }, (_, n) => ({ id: `${i}-${n}`, kind: 'cue', target: 'A' })) }] }));
  const parts = wireDeck(null, read({ pages: wide }), m);
  assert.ok(parts.length > 1);
  assert.deepEqual(parts.map((p) => [p.base, p.part, p.parts]), parts.map((_, i) => [null, i, parts.length]), 'a panel can tell whether it has them all');
  assert.equal('parts' in change, false);
  assert.equal(parts.flatMap((p) => p.pages).length, 40);
  assert.ok(parts.every((p) => JSON.stringify(p.pages).length <= 66_000));
  assert.deepEqual(wireDeck(was, NO_DECK, m).map((p) => [p.order, p.pages]), [[[], []]], 'the dashboard was turned off');
});

test('a change that no key shows is a new version all the same: its press is another one', () => {
  const was = read(), now = read({ quick: { live: 'c2', cue: 'c2' } });
  assert.deepEqual(was.pages, now.pages);
  assert.equal(deckChanged(was, now), true);
  assert.equal(deckChanged(was, read()), false);
});

test('a press is for what the key showed: a Take, one half of a figure, an action, an Update', () => {
  const deck = read();
  assert.deepEqual(judgeDeck(press('event:b1'), deck, deck), { run: { button: 'b1', half: 0, once: 'A', takes: 'A' } });
  assert.deepEqual(judgeDeck(press('step:b2', { delta: -1 }), deck, deck), { run: { button: 'b2', half: -1 } });
  const { once, ...option } = judgeDeck(press('event:b3'), deck, deck).run;
  assert.deepEqual(option, { button: 'b3', half: 0 });
  assert.ok(once, 'an action that does not count');
  const up = read({ cues: { A: upOf('A') } });
  assert.deepEqual(judgeDeck(press('event:b1'), up, up), { run: { button: 'b1', half: 0, once: 'A' } }, 'an Out');
});

test('a double tap goes once, unless every press of the button counts', () => {
  const deck = read({ quick: { list: QUICK.list.map((c) => (c.option ? { ...c, counts: true } : c)) } });
  assert.equal(button(deck, 'b3').counts, true);
  const run = (cap, args) => judgeDeck(press(cap, args), deck, deck).run;
  const taps = createTaps();
  for (const [cap, args] of [['step:b2', { delta: 1 }], ['event:b3']]) {
    taps.sent(run(cap, args).once, 0);
    assert.equal(taps.twice(run(cap, args).once, 1), false, cap);
  }
  for (const cap of ['event:b1', 'event:b4']) {
    assert.equal(taps.twice(run(cap).once, 0), false, cap);
    taps.sent(run(cap).once, 0);
    assert.equal(taps.twice(run(cap).once, 399), true, cap);
    assert.equal(taps.twice(run(cap).once, 400), false, cap);
  }
});

test('anything that changed since sends nothing', () => {
  const was = read();
  const note = (now, cap = 'event:b1', args) => { const j = judgeDeck(press(cap, args), now, was); return [j.refused, j.note]; };
  assert.deepEqual(note(read({ cues: { A: upOf('A') } })), ['stale', 'Cue A changed since the key was drawn']);
  assert.deepEqual(note(read({ cues: { A: { target: 'Other' } } })), ['stale', 'Cue A changed since the key was drawn']);
  const plus = ['step:b2', { delta: 1 }];
  assert.equal(note(read({ quick: { live: 'c2', cue: 'c2' } }), ...plus)[0], 'stale', 'another cue on air there');
  const by = structuredClone(PAGES);
  by[0].groups[0].buttons[1].by = 1;
  assert.equal(note(read({ pages: by }), ...plus)[0], 'stale', 'another step');
  assert.equal(judgeDeck(press(...plus), read({ quick: { values: { f1: '4' } } }), was).run.half, 1, 'a new figure is the same button');
  assert.equal(note(read({ list: { waits: [{ cueId: 'c2' }] } }), 'event:b4')[0], 'stale', 'another text waits');
  assert.deepEqual(note(read({ pages: [PAGES[1]] })), ['stale', BUTTON_GONE]);
  assert.equal(judgeDeck(press('event:b1'), was, undefined).refused, 'stale');
  const moved = [{ ...PAGES[0], groups: [...PAGES[0].groups].reverse() }, PAGES[1]];
  assert.ok(judgeDeck(press('event:b1'), read({ pages: moved }), was).run, 'moved, it is still the button that the key showed');
});

test('a press of the wrong shape, and one that the page would refuse', () => {
  const deck = read({ cues: { A: { refused: 'Type its text first.' } } });
  for (const [cap, args] of [['event:b2'], ['step:b2', { delta: 2 }], ['step:b1', { delta: 1 }], ['foreign:b1']]) assert.equal(judgeDeck(press(cap, args), deck, deck).refused, 'invalid', cap);
  assert.deepEqual(judgeDeck(press('event:b1'), deck, deck), { refused: 'not-allowed', note: 'Type its text first.' });
});

test('a graphic with such a name keeps its own presses', () => {
  const deck = read();
  assert.equal(isDeckPress({ target: 'page:p1' }, deck, undefined), true);
  assert.equal(isDeckPress({ target: 'page:other' }, deck, deck), false);
  assert.equal(isDeckPress({ target: 'page:p1' }, NO_DECK, deck), true, 'removed since the key was drawn');
});

test('a warning of a device is on its key, and its changing words are not', () => {
  const says = (over, more) => button(deckPages([{ id: 'p', name: '', ...more, groups: [{ id: 'g', name: '', size: 'N', buttons: [{ id: 'b', kind: 'cue', target: 'L' }] }] }], {
    facts: () => ({ kind: 'device', cueId: 'L', name: 'Wide', target: 'L', owed: false, refused: null, ...over }), quick: () => undefined, list: () => LIST, live: true,
  }), 'b').word;
  assert.equal(says({ warns: { word: 'Renamed', title: 'Now “Tight”.' } }), 'Renamed');
  assert.equal(says({ shows: '00:12' }), undefined);
  assert.equal(says({ warns: { word: 'Renamed', title: 'Now “Tight”.' } }, { press: 'preview' }), 'Renamed', 'also where a press goes to Preview');
});

const FIRST = [{ id: 'p1', name: 'Match', press: 'preview', groups: [{ id: 'g', name: '', size: 'N', buttons: [{ id: 'a', kind: 'cue', target: 'A' }, { id: 'b', kind: 'cue', target: 'B' }, { id: 't', kind: 'verb', target: 'take' }, { id: 'n', kind: 'verb', target: 'next' }] }] }];

test('preview-rules.md O2: a key of a Preview first page puts its cue in Preview, on air and off, and Take says what is there', () => {
  const deck = read({ pages: FIRST, preview: 'A', cues: { B: { ...upOf('B'), refused: 'No' } } });
  assert.deepEqual(button(deck, 'a'), { id: 'a', kind: 'cue', name: 'Cue A', word: 'In preview', look: 'off', picks: 'A', goes: 'preview', preview: true });
  assert.deepEqual(button(deck, 'b'), { id: 'b', kind: 'cue', name: 'Cue B', word: 'On air', look: 'air', picks: 'B', goes: 'preview' }, 'no Out, and no refusal');
  assert.deepEqual(button(deck, 't'), { id: 't', kind: 'verb', name: 'Take', value: 'Cue A', look: 'off', verb: 'take', about: 'A' });
  assert.equal(button(deck, 'n').counts, true);
  assert.deepEqual(judgeDeck(press('event:b'), deck, read({ pages: FIRST })), { run: { button: 'b', half: 0 } }, 'on air or not is no change');
  assert.deepEqual(judgeDeck(press('event:t', { about: 'A' }), deck, deck).run.takes, 'A', 'another panel waits for it, as for the cue itself');
});

test('preview-rules.md O2: each key follows its own button, says so, and a changed choice refuses the press', () => {
  const both = structuredClone(FIRST);
  both[0].groups[0].buttons[1].press = 'air';
  const deck = read({ pages: both, preview: 'B' });
  assert.deepEqual(button(deck, 'b'), { id: 'b', kind: 'cue', name: 'Cue B', word: 'In preview', look: 'off', offer: 'take', goes: 'air', preview: true });
  assert.equal(button(deck, 'a').goes, 'preview');
  assert.ok(!('goes' in button(deck, 't')));
  for (const [now, then] of [[deck, read({ pages: FIRST })], [read({ pages: FIRST }), deck]]) assert.equal(judgeDeck(press('event:b'), now, then).refused, 'stale');
  assert.ok(!('goes' in button(read(), 'b1')), 'nothing of the show goes to PREVIEW');
});

test('preview-rules.md O2: Take goes for what the press says it is for, whatever is in Preview', () => {
  const at = (preview, cues) => read({ pages: FIRST, preview, cues });
  const take = (now, then, about) => { const j = judgeDeck(press('event:t', about ? { about } : {}), now, then); return j.run ? j.run.takes : j.refused; };
  assert.equal(take(at('A'), at('A'), 'A'), 'A');
  assert.equal(take(at('B'), at('A'), 'A'), 'stale', 'somebody else moved Preview');
  assert.equal(take(at('B'), at('A'), 'B'), 'B', 'this deck did');
  assert.equal(take(at('B'), at(null), 'B'), 'B', 'the first pick of all');
  assert.equal(take(at('A'), at('A'), 'B'), 'stale', 'its cue B was refused, is late, or somebody put A back');
  assert.equal(take(at('A'), at('A')), 'stale', 'it does not say');
  assert.equal(take(at(null), at('A'), 'A'), 'stale', 'it was removed');
  assert.equal(take(at('A', { A: upOf('A') }), at('A'), 'A'), 'not-allowed', 'on air it takes nothing off');
  assert.equal(take(at('A'), at('A', { A: upOf('A') }), 'A'), 'stale', 'grey as it was drawn');
  assert.equal(deckChanged(at('A'), at('B')), true);
  const other = at('A', { A: { target: 'another graphic' } });
  assert.equal(take(other, at('A'), 'A'), 'stale', 'what it plays, or what is in its folder, changed since');
  assert.equal(deckChanged(at('A'), other), true);
});

test('a page that turns to Preview first makes other buttons of its cues', () => {
  const straight = [{ ...FIRST[0], press: undefined }];
  assert.equal(judgeDeck(press('event:a'), read({ pages: straight }), read({ pages: FIRST })).refused, 'stale');
  assert.equal(judgeDeck(press('event:a'), read({ pages: FIRST }), read({ pages: straight })).refused, 'stale');
});
