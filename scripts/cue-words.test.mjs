// guards: src/control/cueWords.ts
//
// The grey words after a cue in the rundown (#4953): cues of one graphic that would read alike show
// what differs between them.

import test from 'node:test';
import assert from 'node:assert/strict';

const { cueWords, keptCueWords, wordFieldsOf } = await import('../src/control/cueWords.ts');

const field = (key, kind = 'text', extra = {}) => ({ key, label: key, kind, defaultValue: '', ...extra });
const spots = ['Quarter-final 1, upper', 'Final, upper player', 'Final, lower player'].map((label, i) => ({ label, value: String(i) }));
const tournament = wordFieldsOf([field('p1'), field('p2'), field('s1', 'number'), field('final'), field('spot', 'select', { options: spots }), field('dark', 'toggle')]);
const strap = wordFieldsOf([field('name'), field('title'), field('style', 'select', { options: [{ label: 'Blue', value: 'b' }, { label: 'Red', value: 'r' }] })]);
const words = (fields, ...values) => [...cueWords(fields, values.map((v, i) => ({ id: `c${i}`, values: v }))).values()].map((w) => w.row);

test('cues that differ in their first texts read as they always did', () => {
  assert.deepEqual(words(strap, { name: 'Anna', title: 'Host', style: 'b' }, { name: 'Bo', title: 'Host', style: 'r' }), ['Anna · Host', 'Bo · Host']);
  assert.deepEqual(words(strap, { name: 'Anna', title: 'Host' }, { name: 'Anna', title: 'Editor' }), ['Anna · Host', 'Anna · Editor']);
});

test('the first texts stay known to the find when the row reads something else', () => {
  const all = { p1: 'Vantar', p2: 'Mirelle' };
  const got = cueWords(tournament, [{ id: 'a', values: { ...all, spot: '1' } }, { id: 'b', values: { ...all, spot: '2' } }]);
  assert.deepEqual(got.get('b'), { row: 'Final, lower player', first: 'Vantar · Mirelle' });
});

test('a graphic with one cue reads its first texts', () => {
  assert.deepEqual(words(tournament, { p1: 'Vantar', p2: 'Mirelle', spot: '2' }), ['Vantar · Mirelle']);
});

test('cues that would read alike show the choice they differ in, by its label', () => {
  const all = { p1: 'Vantar', p2: 'Mirelle', s1: '2' };
  assert.deepEqual(words(tournament, { ...all, spot: '0' }, { ...all, spot: '1' }, { ...all, spot: '2' }), spots.map((s) => s.label));
});

test('values filled in later in the show do not push out the field that tells the cues apart', () => {
  const all = { p1: 'Vantar', p2: 'Mirelle' };
  assert.deepEqual(
    words(tournament, { ...all, s1: '0', final: '', spot: '0' }, { ...all, s1: '2', final: 'Tessera', spot: '1' }, { ...all, s1: '2', final: 'Tessera', spot: '2' }),
    spots.map((s) => s.label),
  );
});

test('one cue with other first texts leaves the rest telling themselves apart', () => {
  const all = { p1: 'Vantar', p2: 'Mirelle' };
  assert.deepEqual(words(tournament, { p1: 'Vantar', p2: 'Tessera', spot: '0' }, { ...all, spot: '1' }, { ...all, spot: '2' }), ['Vantar · Tessera', 'Final, upper player', 'Final, lower player']);
});

test('a second value is added only when one does not tell all of them apart', () => {
  const all = { p1: 'A', p2: 'B' };
  assert.deepEqual(words(tournament, { ...all, s1: '1', spot: '1' }, { ...all, s1: '2', spot: '1' }, { ...all, s1: '1', spot: '2' }), [
    'Final, upper player · 1',
    'Final, upper player · 2',
    'Final, lower player · 1',
  ]);
});

test('a score never takes the place of words that tell the cues apart', () => {
  const at = wordFieldsOf([field('score', 'number'), field('round', 'select'), field('side', 'select')]);
  assert.deepEqual(
    words(at, { score: '0', round: 'Semi', side: 'Home' }, { score: '1', round: 'Semi', side: 'Away' }, { score: '2', round: 'Final', side: 'Home' }, { score: '3', round: 'Final', side: 'Away' }),
    ['Semi · Home', 'Semi · Away', 'Final · Home', 'Final · Away'],
  );
});

test('values are compared as the row reads them, and a blank telling value reads the graphic by name', () => {
  const at = wordFieldsOf([field('a', 'select'), field('b', 'select')]);
  assert.deepEqual(words(at, { a: 'x' }, { b: 'x' }), ['x', '']);
  assert.deepEqual(words(at, { a: 'Late' }, { a: '' }), ['Late', '']);
});

test('cues that differ in nothing have no words, so the row reads the graphic by name', () => {
  assert.deepEqual(words(strap, { name: 'Anna', title: 'Host', style: 'b' }, { name: 'Anna', title: 'Host', style: 'b' }), ['', '']);
  // A switch reads as no word, so it does not count as a difference.
  assert.deepEqual(words(tournament, { p1: 'A', dark: 'true' }, { p1: 'A', dark: 'false' }), ['', '']);
});

test('an unset value reads as the default, a choice outside its list as itself, text by its first line', () => {
  const fields = wordFieldsOf([field('t', 'lines', { defaultValue: 'One\nTwo' }), field('n', 'number'), field('c', 'select', { options: spots, defaultValue: '1' })]);
  assert.deepEqual(words(fields, {}), ['One']);
  assert.deepEqual(words(fields, {}, { c: 'gone' }), ['Final, upper player', 'gone']);
});

test('kept words are read again when a value, a cue or the fields change, and only then', () => {
  const kept = keptCueWords();
  const values = { name: 'Anna', title: 'Host' };
  const cues = [{ id: 'a', values }, { id: 'b', values: { name: 'Bo', title: 'Host' } }];
  const first = kept('g', strap, cues);
  assert.deepEqual(first, cueWords(strap, cues));
  assert.equal(kept('g', strap, cues.map((c) => ({ id: c.id, values: { ...c.values } }))), first);
  // Another graphic with the same cues has its own.
  assert.notEqual(kept('h', tournament, cues), first);
  // A value written into the caller's own object, a value gone, a cue gone, a new order, new fields.
  values.name = 'Annika';
  assert.equal(kept('g', strap, cues).get('a').row, 'Annika · Host');
  const gone = [{ id: 'a', values: { name: 'Annika', style: undefined } }, cues[1]];
  assert.deepEqual(kept('g', strap, gone), cueWords(strap, gone));
  assert.deepEqual([...kept('g', strap, [cues[1]]).keys()], ['b']);
  assert.deepEqual([...kept('g', strap, [cues[1], cues[0]]).keys()], ['b', 'a']);
  assert.equal(kept('g', [...strap], cues).get('a').row, 'Annika · Host');
});
