// The list of the page's keys (src/control/keyList.ts): a row for every key that acts, and the row of a press.
// guards: src/control/keyList.ts, src/control/keyOwner.ts, src/model/cueShortcuts.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueRows, heard, pageRows, rowMatches, rowOf } from '../src/control/keyList.ts';
import { keyOwner } from '../src/control/keyOwner.ts';
import { cueShortcutBindings, shortcutFromPress } from '../src/model/cueShortcuts.ts';

const VERBS = {
  plain: { ' ': 'take', r: 'retake', 0: 'out', arrowup: 'up', escape: 'clear' },
  ctrl: { c: 'copy' },
  find: { plain: '/', ctrl: 'k' },
  shifted: { up: 'extend' },
  underMenu: new Set(['clear']),
  moves: new Set(['up']),
  once: new Set(['take']),
};
const WORDS = { take: 'Take', retake: 'Re-take', out: 'Out', up: 'Up', clear: 'Clear', copy: 'Copy', extend: 'Extend' };
const PAGE = { typing: false, dialog: false, menu: false, textSelected: false, stray: false };
const press = (code, key, more = {}) => ({ code, key, ctrl: false, alt: false, shift: false, meta: false, altGraph: false, numLock: false, repeat: false, composing: false, handled: false, ...more });
const CUES = [{ id: 'a', label: 'Anna' }, { id: 'b', label: 'Goal', hotkey: '@KeyG:G' }, { id: 'c', label: 'Old', hotkey: 'r' }, { id: 'd', label: 'One', hotkey: '@F2:F2' }, { id: 'e', label: 'Two', hotkey: '@F2:F2' }, { id: 'f', label: 'Letter', hotkey: 'v' }, { id: 'g', label: 'Place', hotkey: '@KeyR:R' }];

test('whatever key acts on the page has its row', () => {
  const rows = new Set([...pageRows(VERBS, WORDS, { command: 'Ctrl', pages: true }), ...cueRows(CUES, VERBS, WORDS)].map((row) => row.id));
  const cues = cueShortcutBindings(CUES).bindings;
  const keys = [...'abcdefghijklmnopqrstuvwxyz'].map((k) => [`Key${k.toUpperCase()}`, k]).concat([...'0123456789'].map((k) => [`Digit${k}`, k]),
    ['Space', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'PageUp', 'PageDown', 'Home', 'End', 'Escape', 'Insert', 'F1', 'F2', 'F13'].map((k) => [k, k === 'Space' ? ' ' : k]), [['Slash', '/'], ['Digit7', '/']]);
  let acted = 0;
  for (const [code, key] of keys) for (let bits = 0; bits < 16; bits++) {
    const owner = keyOwner(press(code, key, { ctrl: !!(bits & 1), alt: !!(bits & 2), shift: !!(bits & 4), meta: !!(bits & 8) }), { ...PAGE, cues }, VERBS);
    if (!owner) continue;
    acted++;
    assert.ok(rows.has(rowOf(owner)), `${code} ${bits}: ${JSON.stringify(owner)}`);
  }
  assert.ok(acted > 30);
  for (const row of pageRows(VERBS, WORDS, { command: 'Ctrl', pages: true })) assert.ok(row.does && row.keys.every((k) => k.every(Boolean)), row.id);
});

test('a row shows every way to press it, and the page turn only where there are pages', () => {
  const rows = pageRows(VERBS, WORDS, { command: '⌘', pages: false });
  const keys = (id) => rows.find((row) => row.id === id)?.keys;
  assert.deepEqual(keys('verb:take'), [['Space']]);
  assert.deepEqual(keys('verb:extend'), [['Shift', '↑']]);
  assert.deepEqual(keys('verb:copy'), [['⌘', 'C']]);
  assert.deepEqual(keys('find'), [['/'], ['⌘', 'K']]);
  assert.equal(keys('turn:1'), undefined);
});

test('a cue whose key does nothing comes first and says why, and a cue without one comes last', () => {
  const rows = cueRows(CUES, VERBS, WORDS);
  assert.deepEqual(rows.map((row) => [row.cue, row.wrong ?? null]), [
    ['c', 'Re-take has this key'],
    ['d', 'Also on Two, so neither plays'],
    ['e', 'Also on One, so neither plays'],
    ['g', 'Re-take has this key'],
    ['b', null],
    ['f', null],
    ['a', null],
  ]);
});

test('a search finds a row by its words and by its key', () => {
  const [goal] = cueRows([CUES[1]], VERBS, WORDS);
  for (const search of ['goal', 'GO', 'g']) assert.ok(rowMatches(goal, search), search);
  assert.ok(!rowMatches(goal, 'anna'));
  assert.ok(rowMatches(pageRows(VERBS, WORDS, { command: 'Ctrl', pages: true }).find((row) => row.id === 'edit:undo'), 'ctrl+z'));
});

test('a pressed key names its rows, its holders where two cues share it, why it cannot be used, or that it is free', () => {
  const ask = (code, key, { pages = true, cues = CUES, ...more } = {}) => {
    const p = press(code, key, more), rows = [...cueRows(cues, VERBS, WORDS), ...pageRows(VERBS, WORDS, { command: 'Ctrl', pages })];
    return heard(p, keyOwner(p, { ...PAGE, cues: cueShortcutBindings(cues).bindings }, VERBS), shortcutFromPress(p), rows, cues);
  };
  assert.deepEqual(ask('Space', ' '), { rows: ['verb:take'], said: 'Take' });
  assert.deepEqual(ask('KeyG', 'g'), { rows: ['cue:b'], said: 'Goal' });
  assert.deepEqual(ask('F2', 'F2'), { rows: ['cue:d', 'cue:e'], said: 'One, Two' });
  assert.deepEqual(ask('KeyV', 'v', { cues: [...CUES, { id: 'h', label: 'Here', hotkey: '@KeyV:V' }] }), { rows: ['cue:f', 'cue:h'], said: 'Letter, Here' });
  assert.deepEqual(ask('KeyJ', 'j'), { rows: [], said: 'J is free', free: true });
  assert.deepEqual(ask('F5', 'F5'), { rows: [], said: 'F5, F11 and F12 belong to the browser.' });
  assert.deepEqual(ask('Enter', 'Enter'), { rows: ['enter'], said: 'Press the button in focus' });
  assert.deepEqual(ask('Enter', 'Enter', { ctrl: true }).rows, ['box']);
  assert.deepEqual(ask('PageDown', 'PageDown').rows, ['turn:1']);
  assert.deepEqual(ask('PageDown', 'PageDown', { pages: false }).rows, []);
  assert.equal(ask('ShiftLeft', 'Shift', { shift: true }), null);
});
