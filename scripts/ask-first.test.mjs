// guards: src/model/askFirst.ts, src/control/askFirst.ts, src/control/askHoldPage.ts, src/model/cueClipboard.ts, src/control/productionControllerHtml.ts, src/control/controllerCardsPageJs.ts
//
// A CUE THAT ASKS FIRST (docs/work-specs/dashboard-pages/new-button-rules.md A): the one gate of every
// Take that a person starts, and the exported controller's own copy of the hold. The production page's
// ways in, one by one, are in e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const { asksFirst } = await import('../src/model/askFirst.ts');
const { createFirstAsks, firstKey, firstNames, firstQuestion } = await import('../src/control/askFirst.ts');
const { copyClip, pasteCopies } = await import('../src/model/cueClipboard.ts');

const cue = (id, more = {}) => ({ id, sourceId: `g-${id}`, label: id.toUpperCase(), values: {}, ...more });
const asks = { askFirst: true };
const one = (id, kind = 'take') => ({ kind, id, cueIds: [id] });

/** A page: `keyDown` says that a key is down now, and `full` or `short` ends its hold. */
function rig(cues) {
  const page = { cues: new Map(cues.map((c) => [c.id, c])), up: new Set(), ask: null, notes: [], keyDown: false, hold: null, sent: [] };
  const io = {
    show: 's', cue: (id) => page.cues.get(id), up: (c) => page.up.has(c.id), seen: (c) => c,
    hold: (key, full, short) => page.keyDown && ((page.hold = { key, full, short }), true),
    set: (ask) => { page.ask = ask; }, alone: () => {}, note: (t) => page.notes.push(t),
  };
  const gate = createFirstAsks();
  const take = (target, by = {}) => { const said = gate.press(io, target, { again: () => take(target, by), ...by }); if (said === 'go') page.sent.push(target?.id ?? null); return said; };
  return { page, io, gate, take };
}

test('the mark is read safely: absent, null and false do not ask, a later value does', () => {
  assert.deepEqual([{}, { askFirst: null }, { askFirst: false }, asks, { askFirst: { v: 2 } }].map(asksFirst), [false, false, false, true, true]);
});

test('a cue without the mark goes at once, and so does a press that takes nothing', () => {
  const { page, take } = rig([cue('a')]);
  assert.deepEqual([take(one('a')), take(null)], ['go', 'go']);
  assert.equal(page.ask, null);
});

test('a press that was not held only puts the line there, however often, and Take in it sends once', () => {
  const { page, io, gate, take } = rig([cue('a', asks)]);
  for (let i = 0; i < 3; i += 1) assert.equal(take(one('a')), 'held');
  assert.deepEqual([page.sent, page.ask.short, firstQuestion(page.ask, firstNames(page.ask, io.cue), null)], [[], true, 'Hold for one second to take “A”.']);
  gate.answer(io, page.ask, page.ask, () => take(one('a')));
  assert.deepEqual([page.sent, page.ask], [['a'], null]);
  assert.equal(take(one('a')), 'held', 'the next press asks again');
});

test('a held key sends when its second is full, and an early release asks', () => {
  const { page, take } = rig([cue('a', asks)]);
  page.keyDown = true;
  assert.equal(take(one('a')), 'held');
  assert.equal(page.ask, null, 'nothing is asked while it counts');
  page.hold.short();
  assert.equal(page.ask.short, true);
  take(one('a'));
  page.hold.full();
  assert.deepEqual(page.sent, ['a']);
});

test('what changed while it was held or asked about sends nothing, and says so', () => {
  for (const change of [
    (p) => p.up.add('a'),
    (p) => p.cues.set('a', cue('a', { ...asks, values: { f0: 'New' } })),
    (p) => p.cues.set('a', cue('a')),
    (p) => p.cues.delete('a'),
  ]) {
    const { page, io, gate, take } = rig([cue('a', asks)]);
    page.keyDown = true;
    take(one('a'));
    page.keyDown = false;
    const { hold } = page;
    take(one('a'));
    const { ask } = page;
    change(page);
    hold.full();
    gate.answer(io, ask, ask, () => take(one('a')));
    assert.deepEqual([page.sent, page.notes.length], [[], 2]);
  }
});

test('a held key that would take another cue by now, or take one off, sends nothing', () => {
  for (const later of [one('b'), null]) {
    const { page, io, gate } = rig([cue('a', asks), cue('b')]);
    page.keyDown = true;
    let went = 0;
    const press = (target) => { if (gate.press(io, target, { again: () => press(later) }) === 'go') went += 1; };
    press(one('a'));
    page.hold.full();
    assert.deepEqual([went, page.notes.length], [0, 1]);
  }
});

test('a panel key asks and never holds; a folder asks once and names every cue that asks', () => {
  const { page, io, take } = rig([cue('a', asks), cue('b'), cue('c', asks)]);
  page.keyDown = true;
  assert.equal(take(one('a'), { panel: true }), 'held');
  assert.deepEqual([page.hold, page.ask.short, firstQuestion(page.ask, ['A'], null)], [null, false, 'Take “A”?']);
  const whole = { kind: 'folder', id: 'F', cueIds: ['a', 'b', 'c'] };
  assert.equal(take(whole), 'held');
  assert.equal(firstQuestion(page.ask, firstNames(page.ask, io.cue), 'Break'), '“A”, “C” ask first. Take “Break”?');
  assert.notEqual(firstKey(whole, io), firstKey({ ...whole, cueIds: ['a', 'b'] }, io), 'a cue more or less is another question');
});

test('another question between the press and the yes: what asked first goes on as it was, and a mark made meanwhile asks', () => {
  const { page, io, gate, take } = rig([cue('a', asks), cue('b')]);
  const goOn = (key, id) => gate.resume(io, key, one(id), () => page.sent.push(id));
  take(one('a'));
  const { key } = page.ask;
  goOn(key, 'a');
  assert.deepEqual(page.sent.splice(0), ['a']);
  page.up.add('a');
  goOn(key, 'a');
  assert.deepEqual([page.sent, page.notes.length], [[], 1], 'it went up meanwhile');
  goOn(null, 'b');
  assert.deepEqual(page.sent.splice(0), ['b']);
  page.cues.set('b', cue('b', asks));
  goOn(null, 'b');
  assert.deepEqual([page.sent, page.ask.id], [[], 'b']);
});

test('a copy keeps the mark', () => {
  const show = { id: 's', graphics: [{ id: 'g-a' }], cues: [cue('a', asks)], folders: [] };
  const pasted = pasteCopies(show, copyClip(show, ['a']), { end: true }, () => 'new');
  assert.deepEqual(pasted.cues.map((c) => [c.id, c.askFirst]), [['a', true], ['new', true]]);
});

// ── The exported controller ──

const bundle = await rolldown({ input: fileURLToPath(new URL('../src/control/askHoldPage.ts', import.meta.url)), platform: 'neutral', logLevel: 'silent', transform: { target: 'es2017' } });
const built = (await bundle.generate({ format: 'esm', minify: true })).output[0].code;
const sources = { source: (await import('../src/control/askHoldPage.ts')).ASK_HOLD_PAGE_JS, built: (await import(`data:text/javascript;base64,${Buffer.from(built).toString('base64')}`)).ASK_HOLD_PAGE_JS };

for (const [name, js] of Object.entries(sources)) {
  test(`exported controller, ${name}: held it goes once, short it asks, changed it sends nothing`, () => {
    const on = {};
    const timers = new Map();
    let clock = 0, next = 1;
    const page = {
      addEventListener: (type, run) => { on[type] = run; },
      setTimeout: (run, ms) => { timers.set(next, { run, at: clock + ms }); return next++; },
      clearTimeout: (t) => timers.delete(t),
    };
    const wait = (ms) => { clock += ms; for (const [t, { run, at }] of [...timers]) if (at <= clock) { timers.delete(t); run(); } };
    const context = vm.createContext({});
    vm.runInContext(js, context);
    let state = 'off';
    const sent = [], lines = [];
    let changed = 0;
    const holds = context.pageHold({
      page, doc: { addEventListener() {}, elementFromPoint: () => button }, now: () => clock, ms: 1000,
      stateOf: (id) => (id === 'a' ? state : null), line: (id, yes) => lines.push(yes), clear() {}, changed: () => { changed += 1; },
    });
    const take = (id = 'a') => { if (holds.goes(id, () => take(id))) sent.push(id); };
    const attrs = { 'data-takes': 'a' };
    const button = { closest: () => button, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; }, click: () => take() };
    const finger = { target: button, isPrimary: true, button: 0, pointerId: 1 };
    const click = () => { let stopped = false; on.click({ isTrusted: true, preventDefault() {}, stopImmediatePropagation: () => { stopped = true; } }); if (!stopped) take(); };
    const release = () => { on.pointerup(finger); click(); };

    take('b');
    assert.deepEqual(sent.splice(0), ['b'], 'a cue without the mark goes');
    on.pointerdown(finger); wait(900); release();
    assert.deepEqual([sent.length, lines.length], [0, 1]);
    on.pointerdown(finger); wait(1000);
    assert.deepEqual(sent.splice(0), ['a'], 'while the finger is still down');
    release();
    assert.equal(sent.length, 0, 'the release is no press');
    // `wait` is a busy page: a timer that came due runs late, once.
    on.pointerdown(finger); wait(1000); on.pointerup(finger); wait(900); wait(900); click();
    assert.deepEqual([sent.splice(0), lines.length], [['a'], 1], 'nor is one that a busy page hears late');
    on.pointerdown(finger); wait(1000); on.pointerup(finger); on.pointerdown(finger); wait(600); wait(400); wait(100); release();
    assert.deepEqual([sent.splice(0), lines.length], [['a', 'a'], 1], 'the wait of one hold does not end the next');
    on.pointerdown(finger); wait(1000); on.pointerup(finger);
    for (let n = 0; n < 10; n++) wait(50);
    click();
    assert.deepEqual([sent.splice(0), lines.splice(0, 1).length], [['a'], 1], 'released off the button: the next click is a press');
    // A key, as the page's own key handler runs it.
    page.event = { type: 'keydown', code: 'Space' };
    take(); page.event = undefined; wait(500); on.keyup({ code: 'Space' });
    assert.deepEqual([sent.length, lines.length], [0, 2]);
    lines[1]();
    assert.deepEqual(sent.splice(0), ['a'], 'Take in the line');
    on.pointerdown(finger); state = 'on'; wait(1000); release();
    assert.deepEqual([sent.length, changed], [0, 1]);
    on.pointerdown(finger); on.blur(); wait(1000);
    assert.equal(sent.length, 0);
  });
}
