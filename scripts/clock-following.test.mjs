// guards: src/control/matchClockWire.ts, src/control/airState.ts, src/control/matchClockPageJs.ts, src/assets/settlePress.ts, src/control/localReceiver.ts, src/control/receiverScript.ts, src/blocks/animMigration.ts, packs/home-ice/parts/scorebug.js
//
// A CLOCK THAT ONLY FOLLOWS THE MATCH CLOCK (#5375). A hockey penalty given while the match clock ran
// stood still until the next Start, and came back in full at the Stop. Every case runs on an output's
// fold (rows stamped by the server) and on an exported page, which must agree. The expected times are
// written out, not worked out here. e2e/output-debate-clock.spec.ts has real outputs and real graphics.
//
//   node --test scripts/clock-following.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { programItems } from '../src/control/airState.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { MATCH_CLOCK_PAGE_JS } from '../src/control/matchClockPageJs.ts';
import { needsServerInstantAtZero } from '../src/control/matchClockWire.ts';
import './lib/tsResolve.mjs';

const { applyMessageJs } = await import('../src/control/localReceiver.ts');
const { controlReceiverScript } = await import('../src/control/receiverScript.ts');
const { prepareOutRuntime } = await import('../src/blocks/animMigration.ts');
const page = new Function(`${MATCH_CLOCK_PAGE_JS}\nreturn { clockVerbRows };`)();
const T = 1_800_000_000_000;
const G = 'bug';
const DOWN = { field: 'f5', countsDown: true, seed: '20:00', resetTo: '20:00', resets: ['nextPeriod'] };
const UP = { field: 'f5', countsDown: false, seed: '0:00', resetTo: '0:00', resets: ['nextPeriod'] };
const on = (start, stop, reset = []) => ({ start, stop, reset });
const pen = (field) => ({ field, countsDown: true, seed: '0:00', resetTo: '0:00', on: on(['clockStart'], ['clockStop', 'clockReset', 'nextPeriod']) });
const P1 = pen('f6');
const P2 = pen('f8');
const event = (name, payload) => ({ t: 'event', event: name, ...(payload ? { payload } : {}) });
const update = (data) => ({ t: 'update', data });
const given = (field, time = '2:00') => event('pen', { [field]: time });
const at = (s) => T + s * 1000;
const CUE = { f1: '0', f5: '20:00', f6: '0:00', f8: '0:00' };

/** The clocks through `script` ([message, second]) on an output that hears each row `late` ms after it
 *  was written, and on an exported page. Gives the output's values and the last commands it sent on. */
function play(script, { match = DOWN, declared = [P1, P2], cue = CUE, late = 200, exported = true } = {}) {
  const clocks = [match, ...declared];
  const specs = { clocks: new Map([[G, match]]), pairs: new Map(), declared: new Map([[G, declared]]) };
  let air = NO_AIR;
  let sent = [];
  const state = { ...cue };
  for (const [msg, s] of [[update(cue), -1], ...script]) {
    const done = programItems(air, [{ graphic: G, msg, created_at: new Date(at(s)).toISOString() }], specs, at(s) + late);
    air = done.air;
    sent = done.out.map((i) => i.msg);
    // A page's boxes hold what the button sends before the press is judged, as its own do.
    const before = { ...state };
    Object.assign(state, msg.payload);
    const step = page.clockVerbRows(clocks, msg, (field) => state[field], at(s), (field) => before[field]);
    Object.assign(state, msg.t === 'update' ? msg.data : {}, step.values);
  }
  const held = Object.fromEntries(clocks.map(({ field }) => [field, field === match.field ? air.clocks[G] : air.speaking[G]?.[field]]));
  if (exported) assert.deepEqual(Object.fromEntries(clocks.map(({ field }) => [field, state[field]])), held, 'the exported page decides as the output does');
  return { held, sent };
}
const START = [event('clockStart'), 0];

test('a time given in play runs from its row, and the graphic hears it after its own press', () => {
  const { held, sent } = play([START, [given('f6'), 15]]);
  assert.equal(held.f6, `2:00@${at(15)}/0:00/2:00`);
  assert.deepEqual(sent.at(-1), { t: 'update', data: { f6: held.f6 }, settle: true });
  const later = play([START, [given('f6'), 15], [event('clockStop'), 45]]).held;
  assert.equal(later.f6, '1:30@/0:00/2:00', 'Stop keeps what is left');
});

test('a second one beside the first counts from its own press', () => {
  const { held } = play([START, [given('f6'), 15], [given('f8'), 18], [event('clockStop'), 45]]);
  assert.deepEqual([held.f6, held.f8], ['1:30@/0:00/2:00', '1:33@/0:00/2:00']);
});

test('given while the match clock stands, never started, or after its end, it waits for Start', () => {
  for (const script of [[[given('f6'), 5]], [START, [event('clockStop'), 3], [given('f6'), 5]]]) {
    assert.equal(play(script).held.f6.split('@')[0], '2:00');
    assert.match(play(script).held.f6, /^2:00(@\/|$)/);
    assert.equal(play([...script, [event('clockStart'), 20]]).held.f6, `2:00@${at(20)}/0:00/2:00`);
  }
  const short = { cue: { ...CUE, f5: '0:12' } };
  assert.equal(play([START, [given('f6'), 14]], short).held.f6, '2:00@/0:00/2:00');
  assert.equal(play([START, [given('f6'), 12]], short).held.f6, '2:00@/0:00/2:00', 'at the very end too');
});

test('given in the last seconds it keeps what was left at the end of the period', () => {
  const short = { cue: { ...CUE, f5: '0:12' } };
  assert.equal(play([START, [given('f6'), 10.5], [event('nextPeriod'), 60]], short).held.f6, '1:59@p500/0:00/2:00');
});

test('the same button again starts over, "end" ends it, and a resend moves nothing', () => {
  assert.equal(play([START, [given('f6'), 15], [given('f6'), 40]]).held.f6, `2:00@${at(40)}/0:00/2:00`);
  const ended = play([START, [given('f6'), 15], [given('f6', '0:00'), 40]]).held.f6;
  assert.match(ended, /^0:00@\//);
  const resent = play([START, [given('f6'), 15], [update({ ...CUE, f1: '3', f6: '2:00' }), 40]]);
  assert.equal(resent.held.f6, `2:00@${at(15)}/0:00/2:00`);
  assert.equal(resent.sent.length, 1, 'one command, as before');
});

test('a time typed in play runs: in a box never used, after "end", and after the last one ran out', () => {
  const typed = (time, s) => [update({ ...CUE, f6: time }), s];
  assert.equal(play([START, typed('5:00', 30)]).held.f6, `5:00@${at(30)}/0:00/5:00`);
  assert.equal(play([START, [given('f6'), 5], [given('f6', '0:00'), 20], typed('5:00', 30), [event('clockStop'), 40]]).held.f6, '4:50@/0:00/5:00');
  assert.equal(play([START, [given('f6'), 5], typed('1:00', 200)]).held.f6, `1:00@${at(200)}/0:00/1:00`);
  assert.equal(play([START, [given('f6'), 5], typed('1:00', 30)]).held.f6, `1:00@${at(30)}/0:00/1:00`, 'a correction runs on, as before');
  assert.match(play([START, [given('f6'), 5], typed('0:00', 30)]).held.f6, /^0:00@\//);
});

test('a new match time in the same Update decides', () => {
  const both = (f5) => update({ ...CUE, f5, f6: '5:00' });
  assert.equal(play([START, [both('10:00'), 30]]).held.f6, `5:00@${at(30)}/0:00/5:00`);
  assert.equal(play([START, [both('0:00'), 30]]).held.f6, '5:00@/0:00/5:00', 'it ends the period');
  assert.equal(play([START, [both('10:00'), 30]], { cue: { ...CUE, f5: '0:12' } }).held.f6, '5:00@/0:00/5:00', 'the period was over');
});

test('beside a match clock that counts up it is the same', () => {
  const up = { match: UP, cue: { ...CUE, f5: '0:00' } };
  assert.equal(play([START, [given('f6'), 1500], [event('clockStop'), 1530]], up).held.f6, '1:30@/0:00/2:00');
});

test('two outputs that hear a row two seconds apart hold the same', () => {
  const script = [START, [given('f6'), 15], [update({ ...CUE, f6: '2:00', f8: '5:00' }), 20]];
  assert.deepEqual(play(script, { late: 2000 }).held, play(script, { late: 0 }).held);
});

test('unchanged: a clock with a start, a newRun or no clockStop of its own, and one its own event holds', () => {
  const shot = { ...P1, on: on(['shotStart', 'clockStart'], ['clockStop']) };
  const free = { ...P1, on: on(['clockStart'], ['penStop']) };
  const run = { ...P1, newRun: true };
  for (const clock of [shot, free, run]) {
    const { held, sent } = play([START, [given('f6'), 15]], { declared: [clock], exported: false });
    assert.equal(held.f6, '2:00');
    assert.deepEqual(sent, [given('f6')]);
  }
  const own = { ...P1, resetTo: '0:24', on: on(['clockStart'], ['clockStop'], ['shotReset']) };
  assert.match(play([START, [event('shotReset'), 15]], { declared: [own] }).held.f6, /^0:24@\//);
  assert.match(play([START, [event('shotReset', { f6: '0:14' }), 15]], { declared: [own] }).held.f6, /^0:24@\//);
  const imported = { ...DOWN, events: { start: 'clockStart', stop: 'clockStop', reset: 'clockReset' }, startsOnTake: true };
  assert.equal(play([START, [given('f6'), 15]], { match: imported, exported: false }).held.f6, '2:00');
});

test('one button that sets the match time and gives a penalty reads the time it sets', () => {
  const both = (f5) => event('pen', { f5, f6: '2:00' });
  assert.match(play([START, [both('10:00'), 30]]).held.f6, /^2:00(@\/|$)/);
});

test('every receiver runs the press first, then the value, in any group, whatever one of them throws', () => {
  const receiver = controlReceiverScript('Bug', 'bug');
  const exported = `var channel, window = {}, location = { search: '' }, setInterval = function () {};
    function BroadcastChannel() { channel = this; this.postMessage = function () {}; }
    ${receiver.slice(receiver.indexOf('>') + 1, receiver.lastIndexOf('</'))}
    function apply(m) { channel.onmessage({ data: m }); }`;
  for (const js of [applyMessageJs(false), exported]) {
    const ran = [];
    const timeline = (name, { time = 0, paused = false } = {}) => ({ time: (to) => (to === undefined ? time : (ran.push(name), name === 'broken' && assert.fail('its own code'))), paused: () => paused });
    const noacgGroupTl = { main: timeline('main'), bad: timeline('broken'), pen: timeline('pen'), begun: timeline('begun', { time: 0.4 }), held: timeline('held', { paused: true }) };
    const noacgMachine = { groups: [...Object.keys(noacgGroupTl), 'never'].map((id) => ({ id })) };
    const thrown = [];
    const apply = new Function('noacgMachine', 'noacgGroupTl', 'update', 'setTimeout', `${js}\nreturn apply;`)(noacgMachine, noacgGroupTl, () => ran.push('value'), (run) => thrown.push(run));
    apply({ t: 'update', data: {}, settle: true });
    assert.deepEqual(ran, ['main', 'broken', 'pen', 'value']);
    assert.equal(thrown.length, 1, 'and it is reported');
    ran.length = 0;
    apply({ t: 'update', data: {} });
    assert.deepEqual(ran, ['value'], 'any other update as before');
  }
});

test('a changed time takes the slow road, a resend and the first Take do not', () => {
  const slow = (f6, held) => needsServerInstantAtZero(DOWN, P1, update({ ...CUE, f6 }), undefined, held, at(5));
  assert.deepEqual([slow('5:00', '0:00'), slow('2:00', `2:00@${T}/0:00/2:00`), slow('0:00', undefined)], [true, false, false]);
});

test('a saved Home Ice gets the press of today, and only where it is exactly the released one', () => {
  const now = readFileSync(new URL('../packs/home-ice/parts/scorebug.js', import.meta.url), 'utf8');
  const press = /function penPress\(i\) \{[\s\S]*?\n\}/.exec(now)[0];
  const old = 'function penPress(i) {\n  var p = pens[i];\n  p.sent = trim(el(PENALTY[i]).textContent);\n  p.left = penSeconds(p.sent);\n  p.at = null;\n  paintBug();\n}';
  const saved = now.replace(press, old);
  assert.notEqual(saved, now);
  assert.equal(prepareOutRuntime(saved), now);
  assert.equal(prepareOutRuntime(now), now, 'twice is once');
  const edited = saved.replace('p.at = null;\n  paintBug();', 'p.at = null;\n  blink();\n  paintBug();');
  assert.equal(prepareOutRuntime(edited), edited);
});
