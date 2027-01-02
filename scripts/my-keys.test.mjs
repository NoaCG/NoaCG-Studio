// My keys: the record of this browser, what a set key does on the page, and how the key window gives one.
// guards: src/model/myKeys.ts, src/control/keyOwner.ts, src/control/keyList.ts, src/model/cueShortcuts.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMyKeys, keyTable, readKeys, withKeys } from '../src/model/myKeys.ts';
import { keyOwner } from '../src/control/keyOwner.ts';
import { askKey, backToCues, cueRows, defaultKeys, heard, pageRows } from '../src/control/keyList.ts';
import { actionKeyFromPress, shortcutFromPress } from '../src/model/cueShortcuts.ts';

const VERBS = {
  plain: { ' ': 'take', r: 'retake', 0: 'out', arrowup: 'select-prev', arrowdown: 'select-next', escape: 'select-clear' },
  ctrl: { c: 'copy' },
  find: { plain: '/', ctrl: 'k' },
  shifted: { 'select-prev': 'extend-prev' },
  underMenu: new Set(['select-clear']),
  moves: new Set(['select-prev', 'select-next']),
  once: new Set(['take', 'retake', 'out']),
};
const WORDS = { take: 'Take, or take off', retake: 'Re-take', out: 'Out', 'select-prev': 'Up', 'select-next': 'Down', 'select-clear': 'Clear', copy: 'Copy', 'extend-prev': 'Extend' };
const PAGE = { typing: false, dialog: false, menu: false, textSelected: false, stray: false, cues: {} };
const press = (code, key, more = {}) => ({ code, key, ctrl: false, alt: false, shift: false, meta: false, altGraph: false, numLock: false, repeat: false, composing: false, handled: false, ...more });
const on = (keys, p, page = {}) => keyOwner(p, { ...PAGE, ...page, mine: keyTable(keys) }, VERBS);
const ask = (keys, action, slot, p) => askKey(keys, action, slot, p, on(keys, p), actionKeyFromPress(p), WORDS);
const ENTER = press('NumpadEnter', 'Enter');
const TAKE = { 'verb:take': ['@NumpadEnter:NumEnter'] };

function box(at = {}) {
  return { at, getItem: (k) => at[k] ?? null, setItem(k, v) { if (this.full) throw new Error('full'); at[k] = v; }, removeItem(k) { delete at[k]; } };
}

test('a set key acts, its held repeat does not, and the built-in key is nobody\'s', () => {
  assert.deepEqual(on(TAKE, ENTER), { owner: 'verb', verb: 'take', act: true });
  assert.deepEqual(on(TAKE, { ...ENTER, repeat: true }), { owner: 'verb', verb: 'take', act: false });
  assert.deepEqual(on(TAKE, press('Space', ' ')), { owner: 'free' });
  assert.deepEqual(on(TAKE, press('Space', ' '), { stray: true }), { owner: 'free' });
  const up = { 'verb:select-prev': ['@F2:F2'] };
  assert.equal(on(up, press('F2', 'F2', { repeat: true })).act, true);
  assert.deepEqual(on(up, press('ArrowUp', 'ArrowUp')), { owner: 'free' });
  assert.equal(on(up, press('ArrowUp', 'ArrowUp', { shift: true })).verb, 'extend-prev');
  assert.equal(on({ find: [] }, press('Slash', '/')).owner, 'free');
  assert.equal(on({ find: [] }, press('KeyK', 'k', { ctrl: true })).owner, 'find');
  assert.equal(on({ 'edit:delete': [] }, press('Delete', 'Delete')), null);
});

test('a set key wins over a cue, and a cue saved by a built-in letter stays still', () => {
  const cues = { '@KeyG': 'g', r: 'old' };
  assert.equal(on({ 'verb:out': ['@KeyG:G'] }, press('KeyG', 'g'), { cues }).verb, 'out');
  assert.equal(on({}, press('KeyG', 'g'), { cues }).cue, 'g');
  assert.equal(on({ 'verb:retake': ['@F2:F2'] }, press('KeyR', 'r'), { cues }), null);
  // Another layout: the place wins, and the letter still works where it is printed.
  const dvorak = { 'verb:take': [' ', '@KeyO:R'] };
  assert.equal(on(dvorak, press('KeyO', 'r')).verb, 'take');
  assert.equal(on(dvorak, press('KeyR', 'r')).verb, 'retake');
});

test('nothing set acts in a text box, a window, a composed letter or with AltGr', () => {
  const keys = { 'verb:out': ['@F13:F13'] };
  for (const page of [{ typing: true }, { dialog: true }]) assert.equal(on(keys, press('F13', 'F13'), page), null);
  for (const more of [{ composing: true }, { altGraph: true }, { meta: true }, { handled: true }]) assert.equal(on(keys, press('F13', 'F13', more)), null);
  assert.equal(on(keys, press('F13', 'F13'), { menu: true }).verb, 'out');
  assert.deepEqual(on({ 'edit:delete': ['@F13:F13'] }, press('F13', 'F13'), { menu: true }), { owner: 'swallow' });
  assert.equal(on({ 'verb:take': ['@Numpad0:Num0'] }, press('Numpad0', 'Insert', { numLock: true })), null);
});

test('the record: only what was changed, and one that cannot be read gives the built-in keys', () => {
  assert.deepEqual(withKeys(TAKE, 'verb:take', [' ']), {});
  for (const raw of ['', '{', '[]', '{"v":1}', '{"v":1,"keys":{"verb:nothing":[]}}', '{"v":1,"keys":{"verb:take":["r"]}}', '{"v":1,"keys":{"verb:take":["@F2:F2"],"verb:out":["@F2:F2"]}}', '{"v":1,"keys":{"verb:take":["@F2:F2","@F3:F3","@F4:F4"]}}', '{"v":1,"keys":{"toString":[]}}'])
    assert.deepEqual(readKeys(raw), { state: 'damaged', keys: {} }, raw);
  assert.equal(readKeys('{"v":2,"keys":{}}').state, 'newer');
  assert.deepEqual(readKeys('{"v":1,"keys":{"verb:take":[" ","@F2:F2"]}}').keys, { 'verb:take': [' ', '@F2:F2'] });
});

test('two windows change different actions, and both stay', () => {
  const at = {}, one = createMyKeys(() => box(at)), two = createMyKeys(() => box(at));
  assert.equal(one.change((keys) => withKeys(keys, 'verb:take', ['@F2:F2'])), null);
  assert.equal(two.change((keys) => withKeys(keys, 'verb:out', ['@F3:F3'])), null);
  one.refresh();
  assert.deepEqual(one.get().keys, { 'verb:take': ['@F2:F2'], 'verb:out': ['@F3:F3'] });
  assert.equal(one.reset(), null);
  assert.deepEqual(at, {});
});

test('a full store changes nothing, a newer record is never written over, a damaged one only by a reset', () => {
  const store = box(), mine = createMyKeys(() => store);
  mine.change((keys) => withKeys(keys, 'verb:take', ['@F2:F2']));
  store.full = true;
  assert.match(mine.change((keys) => withKeys(keys, 'verb:out', [])), /not save/);
  assert.deepEqual(mine.get().keys, { 'verb:take': ['@F2:F2'] });
  store.full = false;
  for (const raw of ['{"v":2}', 'x']) {
    store.at['spx-gfx-keys'] = raw;
    mine.refresh();
    assert.deepEqual(mine.get().keys, { 'verb:take': ['@F2:F2'] }, 'an open window keeps its keys');
    assert.ok(mine.change((keys) => keys));
    assert.equal(store.at['spx-gfx-keys'], raw);
  }
  assert.equal(mine.reset(), null);
  store.at['spx-gfx-keys'] = '{"v":2}';
  assert.ok(mine.reset());
  assert.equal(createMyKeys(() => null).change((keys) => withKeys(keys, 'verb:out', [])), 'This browser did not save the key.');
});

test('giving a key: free, another action\'s, a fixed one, its own again', () => {
  assert.deepEqual(ask({}, 'verb:take', 0, ENTER), { value: '@NumpadEnter:NumEnter', keys: TAKE });
  assert.deepEqual(ask({}, 'verb:take', 1, ENTER).keys, { 'verb:take': [' ', '@NumpadEnter:NumEnter'] });
  assert.deepEqual(ask(TAKE, 'verb:take', 0, press('Space', ' ')).keys, {});
  const moved = ask({}, 'verb:take', 0, press('KeyR', 'r'));
  assert.deepEqual(moved, { value: '@KeyR:R', keys: { 'verb:retake': [], 'verb:take': ['@KeyR:R'] }, from: { action: 'verb:retake', last: true } });
  assert.deepEqual(ask(moved.keys, 'verb:retake', 0, press('KeyR', 'r')).keys, { 'verb:take': [] });
  // The keypad's 0 is its own place, and Out keeps the 0 above the letters.
  assert.deepEqual(ask({}, 'verb:take', 0, press('Numpad0', '0', { numLock: true })), { value: '@Numpad0:Num0', keys: { 'verb:take': ['@Numpad0:Num0'] } });
  assert.match(ask({}, 'verb:take', 0, press('KeyR', 'R', { shift: true })).refused, /Re-take too/);
  assert.match(ask({}, 'verb:take', 0, press('ArrowUp', 'ArrowUp', { shift: true })).refused, /stays/);
  assert.match(ask({}, 'verb:retake', 1, press('KeyR', 'r')).refused, /already/);
  assert.deepEqual(ask({}, 'verb:out', 0, press('Delete', 'Delete')).from, { action: 'edit:delete', last: true });
  assert.deepEqual(ask({}, 'verb:out', 0, press('Digit7', '/', { shift: true })).from, { action: 'find', last: true });
  assert.equal(ask({}, 'verb:take', 0, press('Enter', 'Enter')), null);
  assert.ok(ask({}, 'verb:take', 0, press('', 'g')).refused);
});

test('keys that the browser or the system keeps are refused, for a cue too', () => {
  const kept = [['Digit1', '1', { ctrl: true }], ['KeyQ', 'q', { ctrl: true }], ['KeyN', 'n', { ctrl: true, shift: true }], ['F4', 'F4', { alt: true }], ['ArrowLeft', 'ArrowLeft', { alt: true }], ['F10', 'F10', { shift: true }], ['PrintScreen', 'PrintScreen'], ['ContextMenu', 'ContextMenu'], ['MediaPlayPause', 'MediaPlayPause'], ['F5', 'F5'], ['Delete', 'Delete', { ctrl: true, shift: true }], ['Enter', 'Enter', { ctrl: true }], ['KeyG', '©', { alt: true, mac: true }], ['Space', ' ', { ctrl: true, mac: true }]];
  for (const [code, key, more] of kept) for (const judge of [shortcutFromPress, actionKeyFromPress]) assert.ok(judge(press(code, key, more))?.refused, `${code} ${JSON.stringify(more)}`);
  assert.deepEqual(actionKeyFromPress(press('KeyG', 'g', { alt: true })), { value: 'alt+@KeyG:G' });
});

test('the list says who has a cue\'s key, and what comes back to it', () => {
  const cues = [{ id: 'g', label: 'Goal', hotkey: '@KeyG:G' }, { id: 'r', label: 'Free', hotkey: '@KeyR:R' }];
  const keys = { 'verb:out': ['@KeyG:G'], 'verb:retake': ['@F2:F2'] };
  assert.deepEqual(cueRows(cues, VERBS, WORDS, keys).map((row) => [row.cue, row.wrong ?? null]), [['g', 'Out has this key'], ['r', null]]);
  assert.equal(cueRows([{ id: 'u', label: 'Up', hotkey: '@ArrowUp:ArrowUp' }], VERBS, WORDS)[0].wrong, 'Up has this key');
  assert.equal(backToCues(keyTable(keys), keyTable({}), cues, VERBS, {}), 'G plays Goal again in this show.');
  assert.equal(backToCues(keyTable({}), keyTable(keys), cues, VERBS, keys), null);
  const rows = pageRows(VERBS, WORDS, { command: 'Ctrl', pages: true, mine: { ...keys, find: [], ...TAKE } });
  const of = (id) => rows.find((row) => row.id === id);
  assert.deepEqual([of('verb:take').keys, of('verb:take').own, of('verb:take').changed], [[['NumEnter']], 1, true]);
  assert.deepEqual([of('find').keys, of('find').own], [[['Ctrl', 'K']], 0]);
  assert.deepEqual(heard({ ...ENTER }, on(TAKE, ENTER), null, rows, cues).rows, ['verb:take']);
});

test('a default is taken back from whoever has the key', () => {
  const keys = { 'verb:take': ['@KeyR:R'], 'verb:retake': [] };
  assert.deepEqual(defaultKeys(keys, 'verb:retake'), { keys: { 'verb:take': [] }, from: ['verb:take'] });
  // The sign of Find on a digit, as in Finland.
  const find = ask({}, 'verb:out', 1, press('Digit7', '/', { shift: true })).keys;
  assert.deepEqual(defaultKeys(find, 'find'), { keys: {}, from: ['verb:out'] });
  assert.deepEqual(ask(find, 'find', 0, press('Digit7', '/', { shift: true })).keys, {});
  // And Out's digit, as in France.
  const zero = press('Digit0', '0', { shift: true }), moved = ask({ 'verb:out': ['@F2:F2'] }, 'verb:take', 1, zero).keys;
  assert.equal(on(moved, zero).verb, 'take');
  assert.deepEqual(defaultKeys(moved, 'verb:out'), { keys: {}, from: ['verb:take'] });
  assert.deepEqual(defaultKeys(keys, 'verb:take'), { keys: { 'verb:retake': [] }, from: [] });
});
