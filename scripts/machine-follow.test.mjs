// gate: factory
// needs: browser
// guards: src/control/machineFollow.ts, src/control/airState.ts, src/templates/shared/animRuntime.ts, src/templates/shared/matchClock.ts
//
// WHICH PRESSES A GRAPHIC TAKES (#4546). The output and the PROGRAM monitor follow each graphic's
// state machine from the commands alone, and drop a press it refuses from their record. The real
// graphic is the judge here: random commands go through `programItems` into the composed graphic on
// a driven clock, and after each one the state the graphic says it is in must be one the follow
// still thinks possible, and a press judged refused must have moved nothing.
//
//   node --test scripts/machine-follow.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { airAtRequest, programAndRemember, programItems, seedFromResolve, seedOffAirClocks } from '../src/control/airState.ts';
import { atRest, followCommand, machineToFollow } from '../src/control/machineFollow.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { clockRuntimeJs } from '../src/templates/shared/clock.ts';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['preview/composeDocument.ts', 'NOACG_COMPOSE'],
  ['control/airState.ts', 'NOACG_AIR'],
  ['control/matchClockWire.ts', 'NOACG_WIRE'],
  ['control/machineFollow.ts', 'NOACG_FOLLOW'],
  ['control/playoutSession.ts', 'NOACG_SESSION'],
  ['templates/catalog.ts', 'NOACG_CATALOG'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

const pack = (id) => JSON.parse(readFileSync(root(`public/packs/${id}.noacgpack.json`), 'utf8')).graphics;
const HOME_GROUND = pack('home-ground').find((g) => g.js.includes('"secondHalf"'));
const SAVED_SCOREBUG = JSON.parse(readFileSync(root('e2e/fixtures/scorebug-before-3196.json'), 'utf8'));
/** A copy with its machine or its own code changed; the text must be there. */
const changed = (graphic, from, to) => {
  assert.ok(graphic.js.includes(from), `the graphic has no ${from}`);
  return { ...graphic, js: graphic.js.replace(from, to) };
};
/** Home Ground whose clock counts down from 0:20, so it runs out during a walk. */
const COUNTDOWN = { ...HOME_GROUND, html: HOME_GROUND.html.replace(/data-count="up"\s+data-start="0:00"/, 'data-count="down" data-start="0:20"') };
assert.notEqual(COUNTDOWN.html, HOME_GROUND.html);
/** Home Ground whose clock counts up and stops at 0:20 (#4737). */
const STOPS = { ...HOME_GROUND, html: HOME_GROUND.html.replace(/data-count="up"/, 'data-count="up" data-stop-at="0:20"') };
assert.notEqual(STOPS.html, HOME_GROUND.html);
/** …whose board leaves by an arrow, and by a timer. */
const LEAVES = changed(HOME_GROUND, '"transitions": []', `"transitions": [
  { "from": "onair", "to": "out", "trigger": "operator", "event": "leave" },
  { "from": "onair", "to": "off", "trigger": "operator", "event": "hide" }
]`);
const LEAVES_BY_TIMER = changed(HOME_GROUND, '"transitions": []', '"transitions": [ { "from": "onair", "to": "out", "trigger": "timer", "after": 9 } ]');

/** Runs in the browser: `walks` seeded walks of `steps` random commands over one graphic. */
const WALK = async ({ graphic, catalog, walks, steps, waits }) => {
  const { NOACG_AIR: A, NOACG_SESSION: S, NOACG_CATALOG: K } = window;
  const template = catalog ? K.variantById(catalog).create({}) : { fields: [], ...graphic };
  // A set's graphic is saved without a head, which the driven clock goes in front of.
  if (!/<head/i.test(template.html)) template.html = `<head></head>${template.html}`;
  const specs = A.clockSpecsFrom([{ key: 'g', html: template.html, js: template.js }]);
  const machine = specs.machines.get('g');
  const clock = specs.clocks.get('g');
  const tally = { judged: !!machine, presses: 0, refused: 0, missed: 0, steps: 0, wrong: [] };
  if (!machine) return tally;
  const events = [...new Set(machine.groups.flatMap((g) => g.transitions.filter((t) => t.trigger === 'operator').map((t) => t.event)))];
  // What each button of the graphic carries, as its controls say it.
  const carries = Object.fromEntries([...template.js.matchAll(/"event": "(\w+)"[^\n]*?"set": (\{[^}]*\})/g)].map(([, event, set]) => [event, JSON.parse(set)]));
  for (let seed = 1; seed <= walks && tally.wrong.length < 3; seed += 1) {
    let r = seed * 2654435761 % 4294967296;
    const rnd = (n) => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return Math.floor((r / 4294967296) * n); };
    const w = await window.__mountDesign(template);
    let air = S.NO_AIR;
    const trail = [];
    const actual = () => w.noacgMachineState().groups;
    const say = (what) => tally.wrong.push(`${what} | seed ${seed}: ${trail.slice(-24).join(' > ')}`);
    const send = (msg) => {
      const { out, counted, air: next } = A.programItems(air, [{ graphic: 'g', msg }], specs, w.Date.now());
      const before = JSON.stringify(actual());
      const doubt = air.stands?.g?.doubt;
      const takes = msg.t === 'event' && machine.groups.some((g) => g.transitions.some((t) => t.trigger === 'operator' && t.event === msg.event && t.from === actual()[g.id]));
      for (const item of out) {
        const m = item.msg;
        if (m.t === 'update') w.update(JSON.stringify(m.data));
        else if (m.t === 'event') w.noacgDispatch(m.event, m.payload);
        else if (m.t === 'snap') w.noacgSnap(m.snap, { timers: true });
        else w[m.t]();
      }
      if (msg.t === 'event') {
        const refused = counted[0].msg !== msg;
        tally.presses += 1;
        if (refused) tally.refused += 1;
        else if (!takes && !doubt && JSON.parse(before)[machine.groups[0].id] !== machine.groups[0].initial) tally.missed += 1;
        if (refused && takes) say(`a press the graphic took was judged refused (${msg.event} at ${before})`);
      }
      air = { ...next, liveCue: { g: msg.t === 'stop' ? null : msg.t === 'play' ? 'c' : (air.liveCue.g ?? null) } };
    };
    for (let step = 0; step < steps && tally.wrong.length < 1; step += 1) {
      const at = rnd(100);
      let msg;
      if (step === 0 || at < 6) msg = { t: 'play' };
      else if (at < 10) msg = { t: 'stop' };
      else if (at < 13) msg = { t: 'next' };
      else if (at < 17 && clock) msg = { t: 'update', data: { [clock.field]: `${rnd(3)}:0${rnd(10)}` } };
      else if (at < 21) {
        // The snaps there are: a reset, « Back, and the pose a rebuild puts up. One that names a state
        // the clock is not in would move the clock in the graphic alone, which nothing does.
        const g = machine.groups[1 + rnd(machine.groups.length - 1)];
        const back = g.states.some((s) => s.timeline?.calls?.some((c) => /MatchClock|bugHalf/.test(c.call))) ? {} : { [g.id]: g.states[rnd(g.states.length)].id };
        msg = { t: 'snap', snap: [null, { [machine.groups[0].id]: machine.path[0], ...back }, actual()][rnd(3)] };
      } else {
        const event = events[rnd(events.length)];
        msg = { t: 'event', event, ...(carries[event] ? { payload: carries[event] } : {}) };
      }
      tally.steps += 1;
      // A Take sends the cue's values first.
      if (msg.t === 'play' && clock) send({ t: 'update', data: { [clock.field]: clock.seed } });
      trail.push((msg.event ?? msg.t) + (msg.payload || msg.data || msg.snap ? JSON.stringify(msg.payload ?? msg.data ?? msg.snap) : ''));
      send(msg);
      const wait = waits[rnd(waits.length)];
      if (wait) w.__advance(wait);
      trail.push(`+${wait}`);
      const stands = air.stands?.g;
      const now = w.Date.now();
      // What has happened with no command since is added when the next one is judged.
      const reach = window.NOACG_FOLLOW.followCommand(machine, stands, { t: 'update', data: {} }, clock ? { spec: clock, value: air.clocks.g } : null, now).after();
      const real = actual();
      machine.groups.forEach((g, i) => { if (!reach.states[i].includes(real[g.id])) say(`${g.id} is ${real[g.id]}, thought ${reach.states[i]}; held ${air.clocks.g}, shows ${w.formatMatchClock?.(w.matchClockValue())} ${w.matchClockAt}`); });
    }
  }
  return tally;
};

/** Runs in the browser: the catalogue's graphics with a clock of their own whose presses are not judged. */
const UNJUDGED = () => {
  const { NOACG_AIR: A, NOACG_CATALOG: K } = window;
  const all = Object.values(K.CATALOG).flat().filter((v) => v.create).map((v) => [v.id, v.create({})]);
  const machines = all.filter(([, t]) => /"machine":/.test(t.js) && (A.graphicClocks(t.html, t.js).clock || A.graphicClocks(t.html, t.js).declared.length > 0));
  return { count: machines.length, unjudged: machines.filter(([, t]) => !A.graphicClocks(t.html, t.js).machine).map(([id]) => id) };
};

/** The shipped packs' graphics with a machine, and which of those with a clock are judged (in the browser too). */
const BOARDS = readdirSync(root('public/packs')).filter((name) => name.endsWith('.noacgpack.json')).map((name) => name.replace('.noacgpack.json', ''))
  .flatMap((id) => pack(id).filter((g) => g.js.includes('"machine":')).map(({ name, html, js }) => [`${id}: ${name}`, html, js]));
const JUDGED = (boards) => boards.map(([name, html, js]) => [name, window.NOACG_AIR.graphicClocks(html, js)])
  .filter(([, clocks]) => clocks.clock || clocks.declared.length > 0).map(([name, clocks]) => [name, !!clocks.machine]);

const { unjudged, packs, ...results } = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  const walk = (args) => page.evaluate(WALK, { walks: 40, steps: 120, waits: [0, 40, 200, 1500, 4000], ...args });
  return {
    unjudged: await page.evaluate(UNJUDGED),
    packs: await page.evaluate(JUDGED, BOARDS),
    'Home Ground': await walk({ graphic: HOME_GROUND }),
    'Home Ground, counting down': await walk({ graphic: COUNTDOWN }),
    'Home Ground, stopping at 0:20': await walk({ graphic: STOPS }),
    'a board that leaves by an arrow': await walk({ graphic: LEAVES }),
    'a board that leaves by a timer': await walk({ graphic: LEAVES_BY_TIMER }),
    'a scorebug saved before #3196': await walk({ graphic: SAVED_SCOREBUG }),
    'Home Ice': await walk({ graphic: pack('home-ice').find((g) => g.name === 'Score and clock') }),
    'the house scorebug': await walk({ catalog: 'sb05' }),
  };
});
for (const [name, tally] of Object.entries(results)) {
  test(`${name}: the graphic always stands where it may, and takes no press judged refused`, () => {
    assert.ok(tally.judged, 'its presses are judged');
    assert.deepEqual(tally.wrong, []);
    assert.ok(tally.steps > 900 && tally.refused > 200, `the walk went far enough: ${JSON.stringify(tally)}`);
  });
}

test('every press the soccer scorebug refuses on air is judged refused, unless its clock is in doubt', () => {
  assert.equal(results['Home Ground'].missed, 0);
});

test('the catalogue graphics with a clock have their presses judged', () => {
  assert.ok(unjudged.count > 10, `${unjudged.count} graphics`);
  // A ticker with a clock readout and code of its own beside it: every press of it counts.
  assert.deepEqual(unjudged.unjudged, ['tk07']);
});

// ── The scenarios of the issue, on the monitor's own fold. The output page's are in
//    e2e/output-debate-clock.spec.ts. ──

const T = 1_800_000_000_000;
const G = 'Score and clock';
const CLOCK = { field: 'f5', countsDown: false, seed: '0:00', resetTo: '0:00', holds: ['fullTime', 'halfTime'] };
const MACHINE = machineToFollow(HOME_GROUND.js);
const SPECS_OF = { clocks: new Map([[G, CLOCK]]), pairs: new Map(), declared: new Map(), machines: new Map([[G, MACHINE]]) };
const CUE = { f4: '1', f5: '0:00', f8: '0' };
const row = (seconds, msg) => ({ graphic: G, msg, created_at: new Date(T + seconds * 1000).toISOString() });
const event = (seconds, name, payload) => row(seconds, { t: 'event', event: name, ...(payload ? { payload } : {}) });
const SECOND_HALF = { f4: '2', f5: '45:00', f8: '0' };
/** Rows one by one, as they arrive. */
const run = (air, ...rows) => rows.reduce((part, r) => programAndRemember(part, [r], SPECS_OF, Date.parse(r.created_at)).air, air);
const time = (air) => air.clocks[G]?.split('@')[0];
const take = (seconds) => [row(seconds, { t: 'update', data: CUE }), row(seconds, { t: 'play' })];

test('Second half pressed twice puts the half at 45:00 both times', () => {
  const second = run(NO_AIR, ...take(0), event(1, 'clockStart'), event(61, 'clockStop'), event(62, 'secondHalf', SECOND_HALF), event(63, 'clockStart'), event(183, 'clockStop'));
  assert.equal(time(second), '47:00');
  assert.equal(time(run(second, event(184, 'secondHalf', SECOND_HALF))), '45:00');
});

test('a press refused while the clock runs changes no time, no half and no score, and the next Stop banks the true time', () => {
  const running = run(NO_AIR, ...take(0), event(1, 'clockStart'));
  const pressed = run(running, event(61, 'secondHalf', SECOND_HALF), event(62, 'halfTime', { f4: 'HT', f8: '0' }));
  assert.equal(pressed.clocks[G], running.clocks[G]);
  assert.deepEqual(pressed.aired, running.aired);
  assert.equal(pressed.carried?.[G]?.f4, running.carried?.[G]?.f4);
  assert.equal(time(run(pressed, event(121, 'clockStop'))), '2:00');
});

test('a refused press still reaches the stage as it came, and nothing is sent beside it', () => {
  const running = run(NO_AIR, ...take(0), event(1, 'clockStart'));
  const press = event(61, 'halfTime', { f4: 'HT', f8: '0' });
  const { out, counted } = programItems(running, [press], SPECS_OF, T + 61_000);
  assert.deepEqual(out, [press]);
  assert.deepEqual(counted[0].msg, { t: 'event', event: 'halfTime' });
});

test('a clock that runs on through an Out and a Take refuses Second half after them too', () => {
  const back = run(NO_AIR, ...take(0), event(1, 'clockStart'), row(60, { t: 'stop' }), ...take(70));
  assert.equal(run(back, event(80, 'secondHalf', SECOND_HALF)).clocks[G], back.clocks[G]);
  const held = run(back, event(81, 'clockStop'), row(90, { t: 'stop' }), ...take(91));
  assert.equal(time(run(held, event(92, 'secondHalf', SECOND_HALF))), '45:00', 'held away from its start, it is taken');
});

test('a snap that names one group leaves the clock where it stood', () => {
  const running = run(NO_AIR, ...take(0), event(1, 'clockStart'), row(5, { t: 'snap', snap: { goal1: 'off' } }));
  assert.equal(run(running, event(9, 'secondHalf', SECOND_HALF)).clocks[G], running.clocks[G]);
});

const REPORT = { data: { ...CUE, f5: `0:00@${T}/0:00/0:00` }, state: { groups: { main: 'onair', clock: 'running', goal1: 'off', goal2: 'off', fix: 'off' } } };

test('a page that opens reads the rows after a report from the pose in the report', () => {
  const resolved = { liveCue: { [G]: 'c1' }, live: { [G]: REPORT } };
  const air = seedFromResolve(NO_AIR, resolved, [event(60, 'secondHalf', SECOND_HALF)], airAtRequest(NO_AIR), [], SPECS_OF, T + 61_000);
  assert.equal(air.aired[G].f4, '1', 'the half is not the refused one');
  assert.equal(time(run(air, event(120, 'clockStop'))), '2:00');
  // Off air, from the report and never from what this page thought.
  const off = seedOffAirClocks({ ...NO_AIR, stands: { [G]: atRest(MACHINE) } }, { live: { [G]: REPORT } }, { graphics: [G], rows: [event(60, 'secondHalf', SECOND_HALF), event(120, 'clockStop'), row(130, { t: 'stop' })] }, airAtRequest(NO_AIR), SPECS_OF, T + 131_000);
  assert.equal(time(off), '2:00');
});

test('where nothing is known, and for code that moves its own machine, a press counts', () => {
  assert.equal(time(run(NO_AIR, event(0, 'secondHalf', SECOND_HALF))), '45:00');
  const code = (own) => machineToFollow(changed(HOME_GROUND, '/* == ANIMATION', `${own}\n/* == ANIMATION`).js);
  assert.ok(code('// noacgDispatch(\'x\') in a comment, and tl.stop() on a timeline\nvar x = tl.stop();'));
  assert.equal(code("setTimeout(function () { noacgDispatch('clockStop'); }, 9);"), null);
  for (const own of ['function late() { window.stop(); }', 'gsap.delayedCall(9, stop);', 'setTimeout(window.stop, 9);', "window['stop']();",
    'setTimeout(function () { buildOutTimeline(); }, 9);', "globalThis.noacgDispatch('clockStop');"]) assert.equal(code(own), null, own);
  // The clock's own code has a `stop` of its own, and is read for a design's edits all the same.
  for (const name of ['matchClockStopAt', 'matchClockOver', 'matchClockValue']) {
    const edited = (line) => machineToFollow(HOME_GROUND.js.replace(new RegExp(`(function ${name}\\([^{]*\\{)`), `$1\n${line}`));
    assert.ok(edited('var x = 1;'), name);
    for (const line of ["noacgDispatch('clockStop');", 'window.stop();']) assert.equal(edited(line), null, `${name}: ${line}`);
  }
  // A countdown runs its minute presses at once and moves nothing else.
  assert.ok(code(clockRuntimeJs('clock', 'f2')));
  assert.equal(code(`${clockRuntimeJs('clock', 'f2')}\nnoacgDispatch('clockStop');`), null);
  assert.equal(machineToFollow('function play() {}'), null);
  assert.deepEqual(followCommand(null, undefined, { t: 'event', event: 'x' }, null, T).msg, { t: 'event', event: 'x' });
});

test('a graphic edited while the page is open starts from nothing known', () => {
  const press = { t: 'event', event: 'secondHalf', payload: SECOND_HALF };
  const told = (stands) => followCommand(MACHINE, stands, press, { spec: CLOCK, value: '0:00' }, T).msg;
  assert.equal(told(atRest(MACHINE)), null);
  assert.equal(told({ states: [['onair']], doubt: false }), press, 'fewer groups');
  assert.equal(told({ states: [['onair'], ['gone'], ['off'], ['off'], ['off']], doubt: false }), press, 'a state it no longer has');
});

test('a clock in doubt is not concluded from: a press the graphic takes after the next Take counts', () => {
  // Off air the state is not known, so the Reset counts though the graphic, still running, refused it.
  const reset = (s) => event(s, 'clockReset', { f4: '1', f5: '0:00', f8: '0' });
  const doubted = run(NO_AIR, ...take(0), event(1, 'clockStart'), row(5, { t: 'stop' }),
    row(6, { t: 'snap', snap: { main: 'off', clock: 'armed' } }), event(7, 'clockStart'), row(8, { t: 'stop' }), reset(9));
  assert.equal(doubted.stands[G].doubt, true);
  const second = run(doubted, ...take(10), event(13, 'clockStop'), event(14, 'secondHalf', SECOND_HALF), event(15, 'clockStart'));
  assert.equal(time(run(second, event(17, 'clockStop'))), '45:02');
  // A Reset it surely takes ends the doubt.
  assert.equal(run(second, event(17, 'clockStop'), reset(18)).stands[G].doubt, false);
});

test('a version with another start time is followed by its own clock', () => {
  const held = (resetTo) => ({ spec: { ...CLOCK, countsDown: true, resetTo }, value: '20:00' });
  const state = (resetTo) => followCommand(MACHINE, atRest(MACHINE), { t: 'play' }, held(resetTo), T).after(undefined, '20:00').states[1];
  assert.deepEqual([state('20:00'), state('15:00')], [['armed'], ['stopped']]);
});

test('the shipped packs with a clock have their presses judged', () => {
  assert.deepEqual(packs, [
    ['baseline-basketball: Baseline Scorebug', true],
    ['full-court: Score and clock', true],
    ['home-ground: Score and clock', true],
    ['home-ice: Score and clock', true],
    ['home-ice: Score and clock, counting up', true],
  ]);
});

test('a goal in the same frame as Start clock leaves the clock certain, a Stop there does not', () => {
  const doubt = (name) => run(NO_AIR, ...take(0), event(1, 'clockStart'), event(1, name)).stands[G].doubt;
  assert.deepEqual([doubt('goal1'), doubt('clockStop')], [false, true]);
});
