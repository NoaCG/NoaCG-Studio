// guards: src/control/boardVerbs.ts
//
// TAKE, OUT AND THE OTHER VERBS ON A PAGE OF BUTTONS (docs/work-specs/dashboard-pages/preview-rules.md V).

import test from 'node:test';
import assert from 'node:assert/strict';

const { boardVerbState, verbDone } = await import('../src/control/boardVerbs.ts');
const { buttonState } = await import('../src/control/buttonPress.ts');

const anna = { id: 'anna', label: 'Anna' };
const ben = { id: 'ben', label: 'Ben' };
const graphic = (of, over = {}) => ({ ...of, state: buttonState({ kind: 'graphic', cueId: of.id, name: of.label, target: 'Lower third', refused: null, read: true, known: true, live: null, heardUp: null, next: null, ...over }) });
const nothing = { retake: false, update: false, next: false, out: false, pause: false, resume: false };
const view = (over = {}) => ({ selectedCue: anna, editingCue: anna, editingIsLive: false, airCue: null, selectedLayerLive: false, selectedPlayoutLive: false, allowed: nothing, allOutEnabled: false, ...over });
const says = (verb, facts = {}) => boardVerbState(verb, { preview: graphic(anna), view: view(), folder: null, ...facts });

test('case 2 and 5: Take airs what is on PREVIEW and never takes anything off', () => {
  assert.deepEqual(says('take'), { text: 'Take', name: 'Anna', about: 'anna', refused: null });
  const up = { live: 'anna', heardUp: 'anna', next: 'anna' };
  assert.match(says('take', { preview: graphic(anna, up) }).refused, /^Anna is up already\. Press Out/);
  assert.match(says('take', { preview: graphic(anna, { taking: 'sending' }) }).refused, /still being sent/);
  assert.match(says('take', { preview: graphic(anna, { ...up, next: null }) }).refused, /still being sent/, 'its Out has no answer yet');
  assert.equal(says('take', { preview: null }).refused, 'Nothing in preview.');
  assert.match(says('take', { preview: graphic(anna, { read: false }) }).refused, /Still reading/);
  assert.match(says('take', { preview: graphic(anna, { refused: 'the Bridge is not connected.' }) }).refused, /^Take was not sent: the Bridge/);
  assert.match(says('take', { preview: graphic(anna, { target: null }) }).refused, /deleted/);
});

test('case 8: a folder that is partly on air is no Take', () => {
  const members = ['a', 'b', 'c'].map((id) => ({ kind: 'graphic', cueId: id, name: id, target: id, refused: null, read: true, known: true, live: id === 'c' ? null : id, heardUp: id === 'c' ? null : id, next: id === 'c' ? null : id }));
  const state = buttonState({ kind: 'folder', cueId: 'f', name: 'Opening', target: 'together a b c', refused: null, members, running: false, owed: false, outs: false, missed: false });
  assert.match(says('take', { preview: { id: 'f', label: 'Opening', state } }).refused, /^Opening is up already/);
  const folder = { id: 'f', label: 'Opening' };
  assert.equal(says('out', { folder, view: view({ allowed: { ...nothing, out: true } }) }).refused, null);
  assert.equal(says('out', { folder, view: view({ allowed: { ...nothing, out: true } }) }).about, 'f');
  for (const verb of ['update', 'next', 'retake']) assert.match(says(verb, { folder }).refused, /is a folder/);
});

test('case 2: with another cue of the graphic on air, Out and Next name that one, Update and Re-take the selected', () => {
  const facts = { preview: graphic(ben, { live: 'anna', heardUp: 'anna', next: 'anna' }), view: view({ selectedCue: ben, editingCue: ben, airCue: anna, selectedLayerLive: true, allowed: { ...nothing, next: true, out: true } }) };
  assert.equal(says('take', facts).about, 'ben');
  assert.equal(says('take', facts).refused, null);
  assert.equal(says('out', facts).about, 'anna');
  assert.equal(says('next', facts).about, 'anna');
  assert.deepEqual([says('update', facts).about, says('update', facts).refused], ['ben', 'Ben is not on air.']);
  assert.equal(says('retake', facts).refused, 'Ben is not on air.');
});

test('case 17: with nothing to act on every verb is grey and says why', () => {
  const none = { preview: null, view: view({ selectedCue: null, editingCue: null }) };
  for (const verb of ['take', 'update', 'next', 'out', 'retake', 'all-out']) assert.ok(says(verb, none).refused, verb);
  assert.match(says('next', { view: view({ airCue: anna, selectedLayerLive: true }) }).refused, /last step/);
  assert.equal(says('all-out', { view: view({ allOutEnabled: true }) }).refused, null);
  assert.match(boardVerbState('later', { ...none, folder: null }).refused, /Reload the page/);
});

test('a panel is told what a verb came to, and never "done" where the page cannot say', () => {
  assert.deepEqual(verbDone('update', { outcome: 'refused', note: 'Off air.' }), { outcome: 'refused', note: 'Off air.' });
  assert.deepEqual(verbDone('out', { ok: true, note: '' }), { outcome: 'accepted' });
  assert.deepEqual(verbDone('out', { ok: false, note: 'No answer.', uncertain: true }), { outcome: 'unknown', note: 'No answer.' });
  assert.deepEqual(verbDone('out', { ok: false, note: '', replaced: true }), { outcome: 'refused', note: 'A later press took its place.' });
  assert.deepEqual(['uncertain', 'failed', undefined].map((came) => verbDone('retake', came).outcome), ['unknown', 'failed', 'accepted']);
  for (const verb of ['out', 'next', 'all-out']) assert.equal(verbDone(verb, undefined).outcome, 'unknown', verb);
});
