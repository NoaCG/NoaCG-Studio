// guards: src/control/matchClockWire.ts, src/control/airState.ts, src/control/cueItems.ts, src/control/matchClockPageJs.ts, src/templates/shared/matchClock.ts
// needs: browser
//
// A CLOCK FOR ONE COMPETITOR AFTER ANOTHER (#4861). Every cue of a run clock holds 0:00, and a Take of
// the next one showed the last competitor's time: a time equal to the one last sent is a resend, as a
// match needs. A clock that carries `data-new-run` starts over with another cue instead.
//
//   node --test scripts/clock-new-run.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';
import { programItems } from '../src/control/airState.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { takeCueItems, clearCueItems } from '../src/control/cueItems.ts';
import { MATCH_CLOCK_PAGE_JS } from '../src/control/matchClockPageJs.ts';
import { clockValueAfterUpdate, clockValueAt, needsServerInstant, needsServerInstantAtZero, plainClockValue, runOf } from '../src/control/matchClockWire.ts';

const T = 1_800_000_000_000;
const G = 'run';
const RUN = { field: 'f1', countsDown: false, seed: '0:00', resetTo: '0:00', newRun: true };
const MATCH = { ...RUN, newRun: undefined };
const event = (name) => ({ t: 'event', event: name });

/** One graphic's clocks as an output and the PROGRAM monitor fold them. */
function board({ match = RUN, declared, from } = {}) {
  const specs = { clocks: new Map(match ? [[G, match]] : []), pairs: new Map(), declared: new Map(declared ? [[G, declared]] : []) };
  let air = from ?? NO_AIR;
  const marks = !!match?.newRun || !!declared?.some((c) => c.newRun);
  const b = {
    /** `stamp` false: no server time, as on the fast road and on the operator's own monitor. */
    send(msgs, s, stamp = true) {
      const items = [msgs].flat().map((msg) => ({ graphic: G, msg, ...(stamp ? { created_at: new Date(T + s * 1000).toISOString() } : {}) }));
      const done = programItems(air, items, specs, T + s * 1000);
      air = done.air;
      return done.out.map((i) => i.msg);
    },
    take: (id, s, values = { f0: id, f1: '0:00' }, stamp = true) => b.send(takeCueItems({ id, graphic: G, values, newRun: marks }).slice(0, 2).map((i) => i.msg), s, stamp),
    out: (s) => b.send(clearCueItems(G)[0].msg, s),
    air: () => air,
    held: (field = 'f1') => (match && field === match.field ? air.clocks[G] : air.speaking[G]?.[field]),
    reads: (s, field) => clockValueAt(b.held(field), !!match?.countsDown, T + s * 1000, match?.stopsAt),
  };
  return b;
}
/** Nalle's run, started at 0 and stopped at 11.99 s. */
function nalle(over) {
  const b = board(over);
  b.take('nalle', -2);
  b.send(event('clockStart'), 0);
  b.send(event('clockStop'), 11.99);
  return b;
}

test('the next competitor starts from their own cue, with an Out between or not', () => {
  for (const off of [true, false]) {
    const b = nalle();
    assert.equal(b.held(), '0:11@p990/0:00/0:00~nalle');
    if (off) b.out(20);
    const sent = b.take('bella', 30);
    assert.equal(b.held(), '0:00@/0:00/0:00~bella');
    assert.equal(sent[0].data.f1, '0:00@/0:00/0:00~bella', 'the graphic is sent what is held, before its entrance');
    assert.deepEqual(sent.map((m) => m.t), ['update', 'play']);
    b.send(event('clockStart'), 40);
    assert.equal(b.reads(45), '0:05', 'and the part of a second is gone');
  }
});

test('the same cue taken again, twice or after an Out, keeps its time', () => {
  const b = nalle();
  b.take('nalle', 20);
  assert.equal(b.held(), '0:11@p990/0:00/0:00~nalle');
  b.out(21);
  b.take('nalle', 22);
  assert.equal(b.reads(22), '0:11');
  b.take('bella', 30);
  b.take('bella', 30.2);
  assert.equal(b.held(), '0:00@/0:00/0:00~bella');
});

test('a running clock runs on into another cue, and is that cue\'s from then on', () => {
  const b = board();
  b.take('nalle', -2);
  b.send(event('clockStart'), 0);
  b.take('bella', 10);
  assert.equal(b.reads(15), '0:15');
  b.send(event('clockStop'), 20);
  b.take('bella', 25);
  assert.equal(b.reads(25), '0:20');
});

test('an Update compares with the time alone, running or held, and keeps whose clock it is', () => {
  const b = board();
  b.take('nalle', -2);
  b.send(event('clockStart'), 0);
  b.send({ t: 'update', data: { f0: 'Nalle K', f1: '0:00' } }, 5);
  assert.equal(b.reads(8), '0:08');
  b.send({ t: 'update', data: { f1: '0:30' } }, 10);
  assert.equal(b.reads(12), '0:32');
  b.send(event('clockStop'), 12);
  b.send({ t: 'update', data: { f1: '0:30' } }, 13);
  assert.equal(b.held(), '0:32@/0:00/0:30~nalle');
  b.send({ t: 'update', data: { f1: '38.42' } }, 14);
  assert.equal(b.held(), '38.42@/0:00/38.42~nalle');
  b.out(15);
  b.take('nalle', 16, { f1: '38.42' });
  assert.equal(plainClockValue(b.held()), '38.42');
  b.take('bella', 17);
  assert.equal(b.held(), '0:00@/0:00/0:00~bella');
});

test('the id survives Reset, a report and a replay of the log', () => {
  const b = nalle();
  const later = board({ from: { ...NO_AIR, clocks: { [G]: b.held() } } });
  later.take('nalle', 30);
  assert.equal(later.reads(30), '0:11');
  later.take('bella', 31);
  assert.equal(later.reads(31), '0:00');
  b.send(event('clockReset'), 40);
  assert.equal(b.held(), '0:00@/0:00/0:00~nalle');
});

test('a time measured before its own cue is taken is not that cue\'s: take the cue first', () => {
  const b = nalle();
  b.send(event('clockReset'), 20);
  b.send(event('clockStart'), 21);
  b.send(event('clockStop'), 30);
  b.take('bella', 31);
  assert.equal(b.reads(31), '0:00');
});

test('without the attribute nothing moves and nothing is added', () => {
  const b = nalle({ match: MATCH });
  assert.equal(b.held(), '0:11@p990/0:00/0:00');
  b.out(20);
  b.take('bella', 30);
  assert.equal(b.held(), '0:11@p990/0:00/0:00');
  assert.deepEqual(takeCueItems({ id: 'x', graphic: G, values: {} })[0].msg, { t: 'update', data: {} });
  // A mark from a page that reads another version of the graphic than the output does.
  b.send({ t: 'update', data: { f1: '0:00' }, run: 'bella' }, 31);
  assert.equal(b.held(), '0:11@p990/0:00/0:00');
});

// ── A clock that ended by itself (#4872): no row says so, and its value still holds a start time. ──

const UP = { ...RUN, stopsAt: 10 };
const DOWN = { ...RUN, countsDown: true, seed: '0:10', resetTo: '0:10' };
/** Nalle's run, started at 0 and ended by itself at 10 s. */
function ranOut(match, over = {}) {
  const b = board({ match, ...over });
  const cue = { f1: match.seed, ...over.cue };
  const start = match.on ? match.on.start[0] : 'clockStart';
  b.next = (id, s, more, stamp) => b.take(id, s, { f0: id, ...cue, ...more }, stamp);
  b.next('nalle', -2);
  b.send(event(start), 0);
  return b;
}

test('a clock that ended by itself starts over with another cue, stamped by the server or not', () => {
  for (const match of [UP, DOWN]) {
    for (const off of [true, false]) {
      for (const stamp of [true, false]) {
        const b = ranOut(match);
        if (off) b.out(20);
        b.next('nalle', 25, {}, stamp);
        assert.equal(b.reads(25), match.countsDown ? '0:00' : '0:10', 'the same cue keeps the end');
        const sent = b.next('bella', 30, {}, stamp);
        const held = `${match.seed}@/${match.resetTo}/${match.seed}~bella`;
        assert.equal(b.held(), held);
        assert.deepEqual(sent.map((m) => m.event ?? m.data?.f1 ?? m.t), [`${match.seed}@0z${T + 10_000}/${match.resetTo}/${match.seed}~bella`, 'clockStop', held, 'play'],
          'the graphic gets its Stop, as with a time typed after the end');
        assert.deepEqual(b.next('bella', 30.2, {}, stamp).map((m) => m.t), ['update', 'play'], 'a double press moves nothing');
        assert.equal(b.held(), held);
        b.send(event('clockStart'), 40);
        assert.equal(b.reads(43), match.countsDown ? '0:07' : '0:03');
      }
    }
  }
});

test('the instant of the Take decides: before the end it runs on, at the end it has ended', () => {
  for (const match of [UP, DOWN]) {
    const before = ranOut(match);
    before.next('bella', 9.9);
    assert.equal(before.reads(9.9), match.countsDown ? '0:01' : '0:09');
    assert.equal(before.reads(60), match.countsDown ? '0:00' : '0:10');
    before.next('bella', 61);
    assert.equal(before.reads(61), match.countsDown ? '0:00' : '0:10', 'it ran out under this cue');
    const at = ranOut(match);
    at.next('bella', 10);
    assert.equal(at.reads(60), match.seed);
  }
});

test('another time than the last: after the end it waits, in a running clock it corrects', () => {
  const ended = ranOut(DOWN);
  ended.next('bella', 30, { f1: '0:45' });
  assert.equal(ended.held(), '0:45@/0:10/0:45~bella');
  const running = ranOut(DOWN);
  running.next('bella', 4, { f1: '0:45' });
  assert.equal(running.reads(9), '0:40');
});

test('Start pressed again at the end starts nothing, and the next cue starts over', () => {
  for (const match of [UP, DOWN]) {
    const b = ranOut(match);
    b.send(event('clockStart'), 20);
    b.next('bella', 30);
    assert.equal(b.held(), `${match.seed}@/${match.resetTo}/${match.seed}~bella`);
  }
});

test('the end and the next cue survive a report, and an Update alone moves nothing', () => {
  const b = ranOut(DOWN);
  b.send({ t: 'update', data: { f0: 'Nalle K', f1: '0:10' } }, 15);
  assert.equal(b.reads(15), '0:00');
  const later = board({ match: DOWN, from: { ...NO_AIR, clocks: { [G]: b.held() } } });
  later.take('bella', 30, { f1: '0:10' });
  assert.equal(later.held(), '0:10@/0:10/0:10~bella');
});

test('a clock with no end, or without the attribute, is as it was', () => {
  const on = ranOut(RUN);
  on.next('bella', 60);
  assert.equal(on.reads(60), '1:00');
  for (const match of [{ ...UP, newRun: undefined }, { ...DOWN, newRun: undefined }]) {
    const b = ranOut(match);
    const was = b.held();
    b.next('bella', 60);
    assert.equal(b.held(), was);
  }
});

const STOPS_WITH = { start: ['clockStart'], stop: ['clockStop'], reset: [] };

test('a declared clock that ended starts over, and gets no press that is another clock\'s', () => {
  const on = { start: ['go'], stop: ['halt'], reset: [] };
  const b = ranOut({ ...DOWN, on }, { match: null, declared: [{ ...DOWN, on }] });
  const sent = b.next('bella', 30);
  assert.equal(b.held(), '0:10@/0:10/0:10~bella');
  assert.ok(!sent.some((m) => m.t === 'event'));
});

test('a clock the match clock\'s end stopped is held there first, then follows its own rule', () => {
  const pen = { ...DOWN, field: 'f6', seed: '2:00', resetTo: '2:00', on: STOPS_WITH };
  for (const stamp of [true, false]) {
    for (const s of [10, 11, 60]) {
      // The penalty starts over, the match clock does not.
      const one = ranOut({ ...DOWN, newRun: undefined }, { declared: [pen], cue: { f6: '2:00' } });
      one.next('bella', s, {}, stamp);
      assert.equal(one.held('f6'), '2:00@/2:00/2:00~bella', `${s} ${stamp}`);
      // The match clock starts over, which takes its end away; the penalty stands where it stood then.
      const two = ranOut(DOWN, { declared: [{ ...pen, newRun: undefined }], cue: { f6: '2:00' } });
      two.next('bella', s, {}, stamp);
      assert.equal(two.held('f1'), '0:10@/0:10/0:10~bella');
      assert.equal(two.held('f6'), '1:50@/2:00/2:00', `${s} ${stamp}`);
    }
  }
});

test('near an end a Take of another cue waits for the server\'s instant, and no other Take does', () => {
  const b = ranOut(DOWN);
  const take = (run) => ({ t: 'update', data: { f1: '0:10' }, ...(run ? { run } : {}) });
  const slow = (msg, s, clock = DOWN, held = b.held()) => needsServerInstant(clock, msg, held, T + s * 1000);
  for (const [s, is] of [[-1, false], [1, true], [10, true], [19, true], [21, false]]) assert.equal(slow(take('bella'), s), is, String(s));
  assert.equal(slow(take('nalle'), 10), false);
  assert.equal(slow(take(), 10), false);
  assert.equal(slow(take('bella'), 10, { ...DOWN, newRun: undefined }), false);
  assert.equal(slow(take('bella'), 10, DOWN, '0:10@/0:10/0:10~nalle'), false, 'held');
  assert.equal(slow(take('bella'), 10, RUN, `0:00@${T}/0:00/0:00~nalle`), false, 'no end');
  const pen = { ...DOWN, field: 'f6', seed: '2:00', on: STOPS_WITH };
  const linked = (run, s) => needsServerInstantAtZero(DOWN, pen, { t: 'update', data: { f6: '2:00' }, run }, b.held(), `2:00@${T}/2:00/2:00~nalle`, T + s * 1000);
  assert.deepEqual([linked('bella', 10), linked('nalle', 10), linked('bella', 30)], [true, false, false]);
});

test('only the declared clock that carries it starts over', () => {
  const on = { start: ['go'], stop: ['halt'], reset: [] };
  const b = board({ match: { ...MATCH, field: 'f5' }, declared: [{ ...RUN, on }, { ...MATCH, field: 'f2', on }] });
  const cue = { f1: '0:00', f2: '0:00', f5: '0:00' };
  b.take('nalle', -2, cue);
  b.send([event('go'), event('clockStart')], 0);
  b.send([event('halt'), event('clockStop')], 7);
  b.take('bella', 20, cue);
  assert.deepEqual(['f1', 'f2', 'f5'].map((f) => b.reads(20, f)), ['0:00', '0:07', '0:07']);
});

test('an id that could break the value is none', () => {
  for (const run of ['a/b', 'a~b', 'a@1', '', 7, 'x'.repeat(65)]) assert.equal(runOf(RUN, { t: 'update', data: {}, run }), undefined, String(run));
  assert.equal(clockValueAfterUpdate(undefined, '0:00', undefined, 'b'), '0:00@/0:00/0:00~b');
});

test('an exported page reads such a value without the cue', () => {
  const page = new Function(`${MATCH_CLOCK_PAGE_JS}\nreturn { clockSlots, clockAfterUpdate };`)();
  assert.equal(page.clockSlots('0:11@p990/0:00/0:00~bella').sent, '0:00');
  assert.equal(page.clockAfterUpdate('0:11@p990/0:00/0:00~bella', '0:00'), '0:11@p990/0:00/0:00~bella');
});

// ── A real graphic: the attribute read off its markup, and what the picture shows. ──

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['preview/composeDocument.ts', 'NOACG_COMPOSE'],
  ['control/airState.ts', 'NOACG_AIR'],
  ['control/matchClockWire.ts', 'NOACG_WIRE'],
  ['control/playoutSession.ts', 'NOACG_SESSION'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));
const BOARD = JSON.parse(readFileSync(root('public/packs/home-ground.noacgpack.json'), 'utf8')).graphics.find((g) => g.js.includes('"secondHalf"'));

/** Runs in the browser: the attribute on a native, a declared, an imported clock and none. */
const READ = () => {
  const W = window.NOACG_WIRE;
  const native = (attrs, cls = 'x-clock') => W.clockSpecFromHtml(`<b id="f5" class="${cls}" ${attrs}>0:00</b>`).newRun ?? null;
  return [native('data-new-run'), native('data-new-run=""'), W.declaredClocksFromHtml('<b id="f7" data-start-on="a" data-new-run>0:00</b>')[0].newRun,
    native(''), native('data-new-run data-count="down"', 'imported-design-clock')];
};
/** Runs in the browser: two competitors on one graphic; the picture after each step. */
const TWO_RUNS = async ({ graphic, script, states }) => {
  const { NOACG_AIR: A, NOACG_SESSION: S } = window;
  const template = { fields: [], ...graphic, html: `<head></head>${graphic.html}` };
  const specs = A.clockSpecsFrom([{ key: 'g', html: template.html, js: template.js }]);
  const w = await window.__mountDesign(template);
  let air = S.NO_AIR;
  const seen = [];
  for (const step of script) {
    if (typeof step === 'number') w.__advance(step);
    else {
      // `ago`: how long before now a row was written, for an output that hears them all at once.
      const run = A.programItems(air, step.map(({ ago, ...msg }) => ({ graphic: 'g', msg, ...(ago === undefined ? {} : { created_at: new Date(w.Date.now() - ago).toISOString() }) })), specs, w.Date.now());
      air = run.air;
      for (const { msg } of run.out) {
        if (msg.t === 'update') w.update(JSON.stringify(msg.data).replace('@now', `@${w.Date.now()}`));
        else if (msg.t === 'event') w.noacgDispatch(msg.event, msg.payload);
        else w[msg.t]();
      }
      w.__advance(1500);
    }
    seen.push(w.document.getElementById(specs.clocks.get('g').field).textContent);
  }
  if (states) seen.push(w.noacgMachineState().groups.clock);
  if (A.startsOver(specs, 'g') !== graphic.html.includes('data-new-run') || A.startsOver(specs, 'other')) seen.push('startsOver is wrong');
  return seen;
};
const taken = (run) => takeCueItems({ id: run, graphic: 'g', values: { f5: '0:00' }, newRun: true }).slice(0, 2).map((i) => i.msg);
const { read, pictures, atOnce } = await withBundledPage(SPECS, async (browser) => {
  await installDrivenPage(browser);
  const marked = { ...BOARD, html: BOARD.html.replace('data-count="up"', 'data-count="up" data-new-run') };
  assert.notEqual(marked.html, BOARD.html);
  const runs = (off) => [taken('nalle'), [event('clockStart')], 5000, [event('clockStop')], ...(off ? [[{ t: 'stop' }]] : []), taken('nalle'), taken('bella'), 3000, [event('clockStart')], 5000, [event('clockStop')], taken('nalle')];
  const pictures = [];
  for (const [graphic, off] of [[marked, false], [marked, true], [BOARD, false]]) pictures.push(await browser.evaluate(TWO_RUNS, { graphic, script: runs(off) }));
  // Everything in one frame, the clock's end behind it: a reload, or a page that was hidden.
  const ends = { ...marked, html: marked.html.replace('data-new-run', 'data-new-run data-stop-at="0:10"') };
  const match = { ...ends, html: ends.html.replace(' data-new-run', '') };
  const ago = (ms, msgs) => msgs.map((msg) => ({ ...msg, ago: ms }));
  const ran = [...ago(60_000, taken('nalle')), ...ago(50_000, [event('clockStart')])];
  const typed = { t: 'update', data: { f5: '0:05' } };
  const wait = [3000, [event('clockStart')], 2000];
  const atOnce = [];
  for (const [graphic, script] of [
    [ends, [[...ran, ...ago(1000, taken('bella'))], ...wait]],
    [ends, [[...ran, ...ago(2000, [{ t: 'stop' }]), ...ago(1000, taken('bella'))], ...wait]],
    [match, [[...ran, ...ago(1000, [typed])], ...wait]],
    [match, [[...ran, ...ago(1000, [event('clockReset')])], 3000]],
    // A time that runs, right behind one that waits: the end's own Stop must not hold it a frame later.
    [match, [[...ran, ...ago(1000, ['0:05@/0:00/0:05', '0:05@now/0:00/0:05'].map((f5) => ({ t: 'update', data: { f5 } })))], 2000]],
  ]) atOnce.push(await browser.evaluate(TWO_RUNS, { graphic, script, states: true }));
  return { read: await browser.evaluate(READ), pictures, atOnce };
});

test('the attribute counts on a native and a declared clock, never on an imported one', () => {
  assert.deepEqual(read, [true, true, true, null, null]);
});

test('the picture of the next competitor stands at their own time, and only with the attribute', () => {
  const [straight, off, plain] = pictures;
  assert.deepEqual(pictures.map((seen) => seen.length), [11, 12, 11], 'the page asks startsOver whether a Take names its cue');
  assert.deepEqual([straight[4], straight[5], straight[6], straight[8]], ['0:06', '0:00', '0:00', '0:06'], JSON.stringify(straight));
  assert.deepEqual([off[5], off[6], off[7], off[9]], ['0:06', '0:00', '0:00', '0:06'], JSON.stringify(off));
  assert.equal(straight[10], '0:00', 'going back to the first competitor starts over too');
  assert.deepEqual([plain[4], plain[5], plain[6]], ['0:06', '0:06', '0:06'], JSON.stringify(plain));
});

test('a run, its end and what follows, heard in one frame: the picture waits and Start is offered (#4872)', () => {
  assert.deepEqual(atOnce, [
    ['0:00', '0:00', '0:01', '0:03', 'running'],
    ['0:00', '0:00', '0:01', '0:03', 'running'],
    ['0:05', '0:05', '0:06', '0:08', 'running'],
    ['0:00', '0:00', 'armed'],
    ['0:06', '0:08', 'stopped'],
  ]);
});
