// guards: src/control/phonePage.ts
//
// WHAT THE PHONE PAGE DRAWS (docs/work-specs/dashboard-pages/phone-rules.md T1, T2, T4): the pins, or a page of the
// dashboard read as pins. What a press does there is scripts/phone-presses.test.mjs and
// e2e/configured/phone-page.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { PINS, phonePage, phonePages, phonePins, readPhonePick, writePhonePick } = await import('../src/control/phonePage.ts');

const b = (kind, target, more = {}) => ({ id: `${kind}-${target}`, kind, target, ...more });
const page = (id, ...buttons) => ({ id, name: id, groups: [{ id: `${id}-g`, name: '', size: 'm', buttons }] });
const cues = [
  { id: 'c1', sourceId: 'g1', label: 'Score', values: {} },
  { id: 'c2', sourceId: 'g2', label: 'Goal', values: {} },
  { id: 'clip', sourceId: 'p1', source: 'playout', label: 'Opener', values: {} },
  { id: 'osc', sourceId: '', source: 'control', label: 'Lights', values: {} },
];
const graphics = [{ id: 'g1', name: 'Scorebug' }, { id: 'g2', name: 'Goal card' }];
const pinned = { v: 1, arrange: {}, pinnedItems: [{ kind: 'cue', id: 'c2' }] };
const show = (more = {}) => ({ cues, graphics, dashboard: true, dashboardPages: [page('empty'), page('first', b('cue', 'c1')), page('second', b('cue', 'c2'))], ...more });

test('only pages with a button can be drawn, and none while the dashboard is off', () => {
  assert.deepEqual(phonePages(show()).map((p) => p.id), ['first', 'second']);
  assert.deepEqual(phonePages(show({ dashboard: undefined })), []);
  assert.deepEqual(phonePages({}), []);
});

test('with something pinned the phone starts on the pins, with nothing pinned on the first page', () => {
  assert.equal(phonePage(show({ profile: pinned }), null), null);
  assert.equal(phonePage(show(), null).id, 'first');
  assert.equal(phonePage(show(), PINS), null, 'the pins picked on purpose, though there are none');
  assert.equal(phonePage(show({ profile: pinned }), 'second').id, 'second');
});

test('a page that is gone, and a dashboard that is turned off, bring the pins back', () => {
  assert.equal(phonePage(show({ profile: pinned }), 'gone'), null);
  assert.equal(phonePage(show({ profile: pinned, dashboard: undefined }), 'second'), null);
});

test('a graphic\'s controls are its card once, a cue is a pinned cue once, and the rest is on the computer', () => {
  const all = page('p', b('control', 'g1', { control: 'goal' }), b('control', 'g1', { control: 'minus' }), b('cue', 'c2'), b('cue', 'c2', { id: 'again' }), b('cue', 'c1'));
  assert.deepEqual(phonePins(show(), all), { graphics: ['Scorebug'], items: [{ kind: 'cue', id: 'c2' }, { kind: 'cue', id: 'c1' }], more: false });
  for (const button of [b('folder', 'F'), b('list', 'l'), b('cue', 'clip'), b('cue', 'osc'), b('later', 'x')]) {
    assert.deepEqual(phonePins(show(), page('p', button)), { graphics: [], items: [], more: true }, button.kind);
  }
  for (const button of [b('cue', 'removed'), b('control', 'removed')]) assert.equal(phonePins(show(), page('p', button)).more, false, 'a removed one is nothing more');
});

test('the pins are drawn as they were', () => {
  assert.deepEqual(phonePins(show({ profile: pinned }), null), { graphics: [], items: [{ kind: 'cue', id: 'c2' }], more: false });
});

test('the choice is kept for each show, and a browser without storage goes on', () => {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  try {
    writePhonePick('s1', 'second');
    assert.deepEqual([readPhonePick('s1'), readPhonePick('s2')], ['second', null]);
    globalThis.localStorage = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } };
    writePhonePick('s1', 'first');
    assert.equal(readPhonePick('s1'), null);
  } finally {
    delete globalThis.localStorage;
  }
});
