// Who hears a key on the playout view (src/control/keyOwner.ts), one case for each rule.
// guards: src/control/keyOwner.ts, src/model/cueShortcuts.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyOwner, pressesFocused, updatesBox } from '../src/control/keyOwner.ts';
import { shortcutFromPress } from '../src/model/cueShortcuts.ts';

const VERBS = {
  plain: { ' ': 'take', r: 'retake', 0: 'out', arrowup: 'up', escape: 'clear' },
  ctrl: { c: 'copy' },
  find: { plain: '/', ctrl: 'k' },
  shifted: { up: 'extend' },
  underMenu: new Set(['clear']),
  moves: new Set(['up']),
  once: new Set(['take', 'retake', 'out']),
};
const PAGE = { typing: false, dialog: false, menu: false, textSelected: false, stray: false, cues: {} };
const code = (key) => (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === ' ' ? 'Space' : key);
const ask = (key, press = {}, page = {}) =>
  keyOwner({ code: code(key), key, ctrl: false, alt: false, shift: false, meta: false, altGraph: false, numLock: false, repeat: false, composing: false, handled: false, ...press }, { ...PAGE, ...page }, VERBS);

test('a verb, an edit, a page turn and Find each have their own key', () => {
  assert.deepEqual(ask(' '), { owner: 'verb', verb: 'take', act: true });
  assert.deepEqual(ask('R', { shift: true }), { owner: 'verb', verb: 'retake', act: true });
  assert.deepEqual(ask('ArrowUp', { shift: true }), { owner: 'verb', verb: 'extend', act: true });
  assert.deepEqual(ask('c', { ctrl: true }), { owner: 'verb', verb: 'copy', act: true });
  assert.deepEqual(ask('c', { meta: true }), { owner: 'verb', verb: 'copy', act: true });
  assert.deepEqual(ask('Delete'), { owner: 'edit', edit: 'delete' });
  assert.deepEqual(ask('z', { ctrl: true }), { owner: 'edit', edit: 'undo' });
  assert.deepEqual(ask('Z', { meta: true, shift: true }), { owner: 'edit', edit: 'redo' });
  assert.deepEqual(ask('y', { ctrl: true }), { owner: 'edit', edit: 'redo' });
  assert.deepEqual(ask('PageDown'), { owner: 'turn', step: 1, act: true });
  assert.deepEqual(ask('/', { code: 'Digit7', shift: true }), { owner: 'find', act: true });
  assert.deepEqual(ask('k', { ctrl: true }), { owner: 'find', act: true });
  assert.deepEqual(ask('л', { code: 'KeyK', ctrl: true }), { owner: 'find', act: true }, 'by position on a Cyrillic layout');
  for (const [key, press] of [['q'], ['Enter'], ['Tab'], ['y', { meta: true }], ['Delete', { shift: true }], [' ', { ctrl: true }], ['r', { alt: true }], ['PageUp', { shift: true }]]) assert.equal(ask(key, press), null, key);
});

test('nobody hears a key while somebody types, in a dialog, in a composed letter, or after something took it', () => {
  const cues = { '@KeyG': 'goal', '@F13': 'goal' };
  for (const key of [' ', 'r', 'g', 'F13', 'Delete', 'PageUp', '/']) {
    assert.equal(ask(key, {}, { typing: true, cues }), null);
    assert.equal(ask(key, {}, { dialog: true, cues }), null);
    assert.equal(ask(key, { composing: true }, { cues }), null);
    assert.equal(ask(key, { handled: true }, { cues }), null);
  }
  for (const key of [' ', 'r', 'g', 'Delete', '/']) assert.equal(ask(key, { altGraph: true }, { cues }), null, 'AltGr writes signs');
  assert.deepEqual(ask('c', { ctrl: true }, { textSelected: true }), null, 'the browser copies the text');
  assert.deepEqual(ask(' ', {}, { stray: true }), { owner: 'swallow' });
});

test('with a menu open only the verbs act, and Escape is the menu\'s', () => {
  const page = { menu: true, cues: { '@KeyG': 'goal' } };
  assert.deepEqual(ask('0', { code: 'Digit0' }, page), { owner: 'verb', verb: 'out', act: true });
  for (const key of ['Escape', 'g', 'Delete', 'PageUp', '/']) assert.equal(ask(key, {}, page), null, key);
  assert.equal(ask('z', { ctrl: true }, page), null);
});

test('a cue has its key after the verbs and before Find, the page turn and the keypad\'s Delete', () => {
  const cues = { '@KeyG': 'goal', g: 'old', '@Slash': 'slash', '@PageUp': 'pages', '@NumpadDecimal': 'decimal', '@KeyR': 'never', r: 'never', 'ctrl+@KeyK': 'k' };
  assert.deepEqual(ask('g', {}, { cues }), { owner: 'cue', cue: 'goal', act: true });
  assert.deepEqual(ask('g', { code: 'KeyH' }, { cues }), { owner: 'cue', cue: 'old', act: true }, 'by character where no position has it');
  assert.deepEqual(ask('/', { code: 'Slash' }, { cues }), { owner: 'cue', cue: 'slash', act: true });
  assert.deepEqual(ask('k', { ctrl: true }, { cues }), { owner: 'cue', cue: 'k', act: true });
  assert.deepEqual(ask('PageUp', {}, { cues }), { owner: 'cue', cue: 'pages', act: true });
  assert.deepEqual(ask('Delete', { code: 'NumpadDecimal' }, { cues }), { owner: 'cue', cue: 'decimal', act: true });
  assert.deepEqual(ask('Delete', { code: 'NumpadDecimal' }), { owner: 'edit', edit: 'delete' });
  assert.deepEqual(ask('r', {}, { cues }), { owner: 'verb', verb: 'retake', act: true });
  assert.equal(ask('g', { meta: true }, { cues }), null);
});

test('a keypad arrow yields to the cue that has the key, unless Windows hid its Shift', () => {
  const cues = { '@Numpad8': 'eight' };
  assert.deepEqual(ask('ArrowUp', { code: 'Numpad8' }, { cues }), { owner: 'cue', cue: 'eight', act: true });
  assert.deepEqual(ask('ArrowUp', { code: 'Numpad8', numLock: true }, { cues }), { owner: 'verb', verb: 'up', act: true });
  assert.deepEqual(ask('ArrowUp', {}, { cues }), { owner: 'verb', verb: 'up', act: true });
});

test('a held key acts once, except a move', () => {
  const held = { repeat: true };
  assert.equal(ask(' ', held).act, false);
  assert.equal(ask('ArrowUp', held).act, true);
  assert.equal(ask('PageUp', held).act, false);
  assert.equal(ask('g', held, { cues: { '@KeyG': 'goal' } }).act, false);
  assert.equal(ask('Delete', held), null);
});

test('Ctrl+Enter updates from a box, and Enter or the board\'s Space presses what has the focus', () => {
  const enter = { code: 'Enter', key: 'Enter', ctrl: true, alt: false, shift: false, meta: false, altGraph: false, numLock: false, repeat: false, composing: false, handled: false };
  assert.equal(updatesBox(enter, { dialog: false }), true);
  for (const but of [{ ctrl: false }, { shift: true }, { repeat: true }, { handled: true }, { composing: true }]) assert.equal(updatesBox({ ...enter, ...but }, { dialog: false }), false);
  assert.equal(updatesBox(enter, { dialog: true }), false);
  const press = (key, ctrlKey = false) => ({ key, ctrlKey, metaKey: false, altKey: false });
  assert.deepEqual([press('Enter'), press(' '), press('Enter', true), press('g')].map((p) => [pressesFocused(p, true), pressesFocused(p, false)]), [[true, true], [true, false], [false, false], [false, false]]);
});

test('a press that names its key but not its place is a cue\'s key by character, and fires it (#5374)', () => {
  const named = (key, more = {}) => shortcutFromPress({ code: '', key, ctrl: false, alt: false, shift: false, ...more });
  assert.deepEqual(named('g'), { value: 'g' });
  assert.deepEqual(named('G', { shift: true }), { value: 'shift+g' });
  assert.deepEqual(named('7'), { value: '7' });
  for (const [key, more] of [['r'], ['R', { shift: true }], [' '], ['0'], ['/'], ['ArrowUp'], ['!'], ['å'], ['F2'], ['Delete'], ['g', { ctrl: true }], ['g', { alt: true }], ['!', { shift: true }]]) assert.ok(named(key, more).refused, key);
  for (const key of ['Shift', 'Control', 'Tab', 'Enter', 'Escape', 'Process', 'Unidentified']) assert.equal(named(key), null, key);
  assert.equal(named('g', { meta: true }), null);
  assert.deepEqual(ask('g', { code: '' }, { cues: { g: 'goal' } }), { owner: 'cue', cue: 'goal', act: true });
  assert.deepEqual(ask('g', {}, { cues: { g: 'goal' } }), { owner: 'cue', cue: 'goal', act: true }, 'and a real key does too');
});
