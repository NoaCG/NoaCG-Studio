// The as-run list (src/control/asRun.ts, #975): one press is one line, in the order the log numbers
// its rows, saying what stayed on air.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AS_RUN_HEADER, asRunLines, asRunTime } from '../src/control/asRun.ts';

const NAMES = {
  cue: (id) => ({ c1: 'Anna', c2: 'Ben' })[id] ?? null,
  layer: (g) => ({ Name: 20 })[g] ?? null,
  field: (_g, f) => ({ f0: 'Name', f1: 'Title' })[f] ?? null,
  event: (_g, e) => (e === 'goal' ? 'Goal' : null),
  selfClearing: (g) => g === 'Card',
};
let seq = 0;
const at = (ms = 0) => new Date(Date.UTC(2026, 11, 24, 20, 0, 0, ms)).toISOString();
const row = (msg, graphic = 'Name', ms = 0) => ({ id: (seq += 1), seq, graphic, created_at: at(ms), msg });
const snd = (n) => ({ snd: { i: 'page', b: 'x', p: 2, at: n } });
const take = (n, cue = 'c1', data = { f0: 'Anna' }, graphic = 'Name') => [
  row({ t: 'update', data, ...snd(n) }, graphic),
  row({ t: 'play', ...snd(n) }, graphic),
  row({ t: 'cue', cue, ...snd(n) }, graphic),
];
const out = (n, graphic = 'Name') => [row({ t: 'stop', ...snd(n) }, graphic), row({ t: 'cue', cue: null, ...snd(n) }, graphic)];
const read = (rows) => asRunLines(rows, NAMES).map((line) => Object.fromEntries(AS_RUN_HEADER.map((h, i) => [h, line[i]])));

test('a Take and an Out are one line each, in the order given', () => {
  const lines = read([...take(1), ...out(2)]);
  assert.deepEqual(lines.map((l) => [l.Action, l.Graphic, l.Layer, l.Cue, l.Values, l.Source]), [
    ['Take', 'Name', '20', 'Anna', 'Name: Anna', 'Operator page'],
    ['Out', 'Name', '20', 'Anna', '', 'Operator page'],
  ]);
});

test('two presses in one second stay two lines, and a feed row between a Take’s rows splits nothing', () => {
  const [a, b, c] = take(1);
  const lines = read([a, row({ t: 'update', data: { f1: 'MP' }, src: 'api' }), b, c, ...take(2, 'c2', { f0: 'Ben' })]);
  assert.deepEqual(lines.map((l) => [l.Action, l.Cue, l.Source]), [['Take', 'Anna', 'Operator page'], ['Update', '', 'Data feed'], ['Take', 'Ben', 'Operator page']]);
});

test('the server’s correction of a Take replaces the value the page sent', () => {
  const [a, b, c] = take(1, 'c1', { f0: 'Old', f1: 'MP' });
  const lines = read([a, row({ t: 'update', data: { f0: 'New' }, src: 'operator' }), b, c]);
  assert.deepEqual(lines.map((l) => l.Values), ['Name: New; Title: MP']);
});

test('a write long after the Take’s data is a line of its own', () => {
  const [a] = take(1);
  assert.equal(read([a, row({ t: 'update', data: { f0: 'New' }, src: 'operator' }, 'Name', 400)]).length, 2);
});

test('an update sent while the graphic is known to be off is left out; before anything is known it stays', () => {
  const update = () => row({ t: 'update', data: { f0: 'x' }, src: 'api' });
  assert.deepEqual(read([update(), ...take(1), update(), ...out(2), update()]).map((l) => l.Action), ['Update', 'Take', 'Update', 'Out']);
});

test('a graphic that takes itself off: its later updates are kept and marked', () => {
  const lines = read([...take(1, 'c1', { f0: 'x' }, 'Card'), row({ t: 'update', data: { f0: 'y' }, src: 'api' }, 'Card')]);
  assert.deepEqual(lines.map((l) => l.Action), ['Take', 'Update (may be off air)']);
});

test('steps, buttons and typed values are there; typing, reports, and pings are not', () => {
  const lines = read([
    ...take(1),
    row({ t: 'next', ...snd(2) }),
    row({ t: 'event', event: 'goal', payload: { f1: '2' }, ...snd(3) }),
    row({ t: 'update', data: {}, typed: { v: 1, kind: 'values', values: { f0: 'A', n: 3 } }, src: 'follow' }),
    row({ t: 'staged', data: { f0: 'z' } }),
    row({ t: 'live' }),
    row({ t: 'ping', id: 'p', at: 1 }, ''),
  ]);
  assert.deepEqual(lines.slice(1).map((l) => [l.Action, l.Values]), [['Next', ''], ['Button', 'Goal; Title: 2'], ['Update', 'Name: A; n: 3']]);
});

test('of a poll’s running counts the last of each round is listed', () => {
  const count = (round, total, n) => row({ t: 'update', data: { f0: String(total) }, vote: { round, total }, ...snd(n) });
  const lines = read([...take(1), count('r@1', 3, 2), count('r@1', 9, 3), count('r@2', 1, 4), count('r@2', 2, 5), ...out(6)]);
  assert.deepEqual(lines.map((l) => [l.Action, l.Values]), [['Take', 'Name: Anna'], ['Update', 'Name: 9'], ['Update', 'Name: 2'], ['Out', '']]);
});

test('a timed cue’s end is named, and holding it is not a line', () => {
  const arm = { cue: 'c1', then: 'out', ms: 0, take: 1, take_at: 1 };
  const lines = read([...take(1), row({ t: 'cue', cue: 'c1', arm: 'hold', then: 'out', auto: arm }), row({ t: 'cue', cue: 'c1', arm: 'fire', then: 'out', auto: arm }), row({ t: 'stop' }), row({ t: 'cue', cue: null })]);
  assert.deepEqual(lines.map((l) => [l.Action, l.Cue, l.Values]), [['Take', 'Anna', 'Name: Anna'], ['Timed end', 'Anna', 'Out'], ['Out', 'Anna', '']]);
});

test('an Out names the cue last taken on its own graphic, and none when the list has no Take of it', () => {
  const lines = read([...out(1), ...take(2), ...take(3, 'c2', { f0: 'Ben' }), ...take(4, 'c1', { f0: 'x' }, 'Card'), ...out(5), ...out(6), ...out(7, 'Card')]);
  assert.deepEqual(lines.filter((l) => l.Action === 'Out').map((l) => [l.Graphic, l.Cue]), [['Name', ''], ['Name', 'Ben'], ['Name', ''], ['Card', 'Anna']]);
});

test('the time carries its offset', () => {
  assert.match(asRunTime(at()), /^2026-12-2[45] \d\d:\d\d:00 [+-]\d\d:\d\d$/);
  assert.equal(asRunTime(undefined), '');
});

test('the Out an All out sends to a graphic that was off is not a line; one that took something off is (#4862)', () => {
  const ends = (n, graphic = 'Name') => [row({ t: 'stop', ends: { of: 'all', id: 'p', idle: true }, ...snd(n) }, graphic), row({ t: 'cue', cue: null, ends: { of: 'all', id: 'p', idle: true }, ...snd(n) }, graphic)];
  assert.deepEqual(read(ends(1)), []);
  assert.deepEqual(read([...take(1), ...ends(2), ...ends(3)]).map((l) => l.Action), ['Take', 'Out']);
});
