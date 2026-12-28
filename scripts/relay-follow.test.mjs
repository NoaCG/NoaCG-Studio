// gate: factory
// needs: browser
// guards: src/control/relayFollow.ts, src/control/machineFollow.ts, src/control/matchClockPageJs.ts, src/templates/shared/animRuntime.ts, src/templates/shared/matchClock.ts
//
// WHICH PRESSES AN EXPORTED PAGE JUDGES REFUSED (#4570). The pages follow a graphic from the relay's
// log and mark a press it refuses, which then moves nothing. Judging a press the graphic takes would
// lose a real one, so the real graphic is the judge: random presses go through the page's own script
// into it, as the relay's receiver applies them, with a reload of the output at any moment. The same
// cases run on the page script as the source gives it and as the production build emits it. The pages'
// wiring is e2e/local-relay.spec.ts.
//
//   node --test scripts/relay-follow.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MATCH_CLOCK_PAGE_JS } from '../src/control/matchClockPageJs.ts';
import { machineToFollow } from '../src/control/machineFollow.ts';
import { machineForPage, RELAY_FOLLOW_PAGE_JS } from '../src/control/relayFollow.ts';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const pack = (id) => JSON.parse(readFileSync(root(`public/packs/${id}.noacgpack.json`), 'utf8')).graphics;
const HOME_GROUND = pack('home-ground').find((g) => g.js.includes('"secondHalf"'));
const SAVED_SCOREBUG = JSON.parse(readFileSync(root('e2e/fixtures/scorebug-before-3196.json'), 'utf8'));
const COUNTDOWN = { ...HOME_GROUND, html: HOME_GROUND.html.replace(/data-count="up"\s+data-start="0:00"/, 'data-count="down" data-start="0:20"') };
/** Home Ground whose clock counts up and stops at 0:20 (#4737). */
const STOPS = { ...HOME_GROUND, html: HOME_GROUND.html.replace(/data-count="up"/, 'data-count="up" data-stop-at="0:20"') };

/** The module as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const fromVite = createRequire(createRequire(root('package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'relay-follow-'));
  try {
    const bundle = await rolldown({ input: root('src/control/relayFollow.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'relay-follow.mjs' });
    await bundle.close();
    return (await import(pathToFileURL(join(out, 'relay-follow.mjs')).href)).RELAY_FOLLOW_PAGE_JS;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const BUILT_JS = await built();

// ── The real graphic, over the page's own script ─────────────────────────────────────────────

/** Runs in the browser: one operator page and one output on one relay log. */
const WALK = async ({ graphic, catalog, pageJs, walks, steps, waits }) => {
  const { NOACG_AIR: A, NOACG_CATALOG: K, NOACG_FOLLOW: F, NOACG_RELAY: R } = window;
  const template = catalog ? K.variantById(catalog).create({}) : { fields: [], ...graphic };
  if (!/<head/i.test(template.html)) template.html = `<head></head>${template.html}`;
  const { clock } = A.graphicClocks(template.html, template.js);
  const machine = R.machineForPage(F.machineToFollow(template.js));
  const tally = { judged: !!machine, presses: 0, refused: 0, missed: 0, reloads: 0, wrong: [] };
  if (!machine) return tally;
  const events = [...new Set(machine.groups.flatMap((g) => g.transitions.filter((t) => t.trigger === 'operator').map((t) => t.event)))];
  const carries = Object.fromEntries([...template.js.matchAll(/"event": "(\w+)"[^\n]*?"set": (\{[^}]*\})/g)].map(([, event, set]) => [event, JSON.parse(set)]));
  for (let seed = 1; seed <= walks && tally.wrong.length < 3; seed += 1) {
    let r = seed * 2654435761 % 4294967296;
    const rnd = (n) => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return Math.floor((r / 4294967296) * n); };
    let w = await window.__mountDesign(template);
    let now = w.Date.now();
    const log = [];
    const fetch = async (url) => {
      const after = Number(url.split('=')[1]);
      return { ok: true, json: async () => ({ rows: log.filter((row) => row.id > after).slice(0, 500), head: log.length, log: log[0]?.at ?? 0 }) };
    };
    const page = new Function('fetch', `${pageJs}\nreturn { relayFollowers, clockVerbRows, clocksInFields };`)(fetch);
    const g = { name: 'g', clock, machine };
    const follow = page.relayFollowers([g]);
    const fields = page.clocksInFields(g);
    // The page's values and the output's record, as localReceiver.ts keeps it.
    const cue = { [clock.field]: clock.seed };
    let merged = {};
    let airing = null;
    const trail = [];
    const say = (what) => tally.wrong.push(`${what} | seed ${seed}: ${trail.slice(-30).join(' > ')}`);
    const stood = () => w.noacgMachineState().groups;
    const takes = (event) => machine.groups.some((group) => group.transitions.some((t) => t.trigger === 'operator' && t.event === event && t.from === stood()[group.id]));
    const apply = (m) => {
      if (m.t === 'update') w.update(JSON.stringify(m.data));
      else if (m.t === 'event') w.noacgDispatch(m.event, m.payload);
      else w[m.t]();
    };
    const send = (msgs) => msgs.forEach((msg) => {
      const row = { id: log.length + 1, at: now, graphic: 'g', stream: 'program', msg };
      log.push(row);
      if (msg.t === 'update') Object.assign(merged, msg.data);
      else if (msg.t === 'event' && msg.payload && (!msg.refused || takes(msg.event))) Object.assign(merged, msg.payload);
      if (msg.t === 'play') airing = [];
      if (msg.t === 'stop') airing = null;
      if (airing && !msg.refused) airing.push(msg);
      apply(msg);
    });
    const command = (msg) => {
      const step = page.clockVerbRows(fields, msg, (field) => cue[field], now);
      if (msg.payload) Object.assign(cue, msg.payload);
      if (msg.t === 'update') Object.assign(cue, msg.data);
      Object.assign(cue, step.values);
      send(step.rows);
    };
    for (let step = 0; step < steps && tally.wrong.length < 1; step += 1) {
      const at = rnd(100);
      if (step === 0 || at < 8) {
        trail.push('play');
        command({ t: 'update', data: { ...cue } });
        send([{ t: 'play' }]);
      } else if (at < 13) { trail.push('stop'); send([{ t: 'stop' }]); }
      else if (at < 15) { trail.push('next'); send([{ t: 'next' }]); }
      else if (at < 20) {
        const data = { [clock.field]: `${rnd(3)}:0${rnd(10)}` };
        trail.push(JSON.stringify(data));
        command({ t: 'update', data });
      } else if (at < 28) {
        // The output reloads: its newest values, the airing again, and its values once more.
        trail.push('RELOAD');
        tally.reloads += 1;
        w = await window.__mountDesign(template);
        w.__advance(now - w.Date.now());
        if (airing) {
          w.update(JSON.stringify(merged));
          airing.forEach(apply);
          w.update(JSON.stringify(merged));
        }
      } else {
        const event = events[rnd(events.length)];
        const payload = carries[event];
        await follow.look();
        const refusal = follow.refusal('g', { t: 'event', event }, now);
        const real = takes(event);
        tally.presses += 1;
        trail.push(`${event}${refusal ? '(refused)' : ''}`);
        if (refusal) {
          tally.refused += 1;
          if (real) say(`a press the graphic takes was judged refused (${event} at ${JSON.stringify(stood())})`);
          send([{ t: 'event', event, ...(payload ? { payload } : {}), refused: true }]);
          if (refusal.press) command({ t: 'event', event: refusal.press });
        } else {
          if (!real && airing) tally.missed += 1;
          command({ t: 'event', event, ...(payload ? { payload } : {}) });
        }
      }
      const wait = waits[rnd(waits.length)];
      if (wait) w.__advance(wait);
      now += wait;
      trail.push(`+${wait}`);
    }
  }
  return tally;
};

const SPECS = [
  ['preview/composeDocument.ts', 'NOACG_COMPOSE'],
  ['control/airState.ts', 'NOACG_AIR'],
  ['control/machineFollow.ts', 'NOACG_FOLLOW'],
  ['control/relayFollow.ts', 'NOACG_RELAY'],
  ['templates/catalog.ts', 'NOACG_CATALOG'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

const results = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  const walk = (args) => page.evaluate(WALK, { walks: 30, steps: 100, waits: [0, 40, 700, 1500, 4000], pageJs: `${MATCH_CLOCK_PAGE_JS}\n${BUILT_JS}`, ...args });
  return {
    'Home Ground': await walk({ graphic: HOME_GROUND }),
    'Home Ground, counting down': await walk({ graphic: COUNTDOWN }),
    'Home Ground, stopping at 0:20': await walk({ graphic: STOPS }),
    'a scorebug saved before #3196': await walk({ graphic: SAVED_SCOREBUG }),
    'Home Ice': await walk({ graphic: pack('home-ice').find((g) => g.name === 'Score and clock') }),
    'the house scorebug': await walk({ catalog: 'sb05' }),
  };
});
for (const [name, tally] of Object.entries(results)) {
  test(`${name}: no press the graphic takes is judged refused, reloads and all`, () => {
    assert.ok(tally.judged, 'its presses are judged');
    assert.deepEqual(tally.wrong, []);
    assert.ok(tally.presses > 900 && tally.refused > 100 && tally.reloads > 100, `the walk went far enough: ${JSON.stringify(tally)}`);
  });
}

// ── The scenarios, on the page's script as written and as built ───────────────────────────────

const CLOCK = { field: 'f5', countsDown: false, seed: '0:00', resetTo: '0:00', holds: ['fullTime', 'halfTime'] };
const GRAPHIC = { name: 'Score', clock: CLOCK, machine: machineForPage(machineToFollow(HOME_GROUND.js)) };
const T = 1_800_000_000_000;
const SECOND_HALF = { f4: '2', f5: '45:00', f8: '0' };

for (const [name, js] of [['the page script', RELAY_FOLLOW_PAGE_JS], ['the built page script', BUILT_JS]]) {
  /** A page over a relay whose log the test writes. `relay.answer` false: the relay does not answer. */
  const page = (graphics = [GRAPHIC]) => {
    const relay = { rows: [], answer: true, asked: 0 };
    const context = vm.createContext({
      setTimeout, clearTimeout,
      fetch: async (url) => {
        relay.asked += 1;
        if (relay.answer === 'never') return new Promise(() => {});
        if (!relay.answer) throw new Error('no relay');
        const after = Number(url.split('=')[1]);
        return { ok: true, json: async () => ({ rows: relay.rows.filter((r) => r.id > after).slice(0, 500), head: relay.rows.at(-1)?.id ?? 0, log: relay.rows[0]?.at ?? 0 }) };
      },
    });
    vm.runInContext(`${MATCH_CLOCK_PAGE_JS}\n${js}`, context);
    const follow = context.relayFollowers(graphics);
    const put = (seconds, ...msgs) => msgs.forEach((msg) => relay.rows.push({ id: relay.rows.length + 1, at: T + seconds * 1000, graphic: 'Score', msg }));
    const refused = async (seconds, event = 'secondHalf') => (await follow.look()) && follow.refusal('Score', { t: 'event', event }, T + seconds * 1000) !== null;
    return { relay, follow, put, refused };
  };
  const event = (event, payload) => ({ t: 'event', event, ...(payload ? { payload } : {}) });
  const clock = (value) => ({ t: 'update', data: { f5: value } });
  const take = [clock('0:00'), { t: 'play' }, { t: 'cue', cue: 'c1' }];
  const start = [clock(`0:00@${T + 10_000}/0:00/0:00`), event('clockStart')];
  const stop = (at) => [event('clockStop'), clock(`${at}@/0:00/0:00`)];

  test(`${name}: Second half is refused before kick-off and while the clock runs, and taken once it is stopped`, async () => {
    const { put, refused } = page();
    put(0, ...take);
    assert.equal(await refused(5), true);
    put(10, ...start);
    assert.equal(await refused(20), true);
    put(30, ...stop('0:20'));
    assert.equal(await refused(31), false);
    put(32, event('secondHalf', SECOND_HALF));
    put(40, clock(`45:00@${T + 40_000}/0:00/45:00`), event('clockStart'));
    assert.equal(await refused(50), true);
  });

  test(`${name}: a time typed before kick-off lets it through, as a reloaded output would`, async () => {
    const { put, refused } = page();
    put(0, ...take);
    put(5, clock('12:00'));
    assert.equal(await refused(6), false);
  });

  test(`${name}: a Stop the page sent beside an Interval leaves the clock certain`, async () => {
    const { put, refused } = page();
    put(0, ...take);
    put(10, ...start);
    put(60, event('halfTime', { f4: 'HT' }), ...stop('0:50'));
    put(70, { t: 'stop' }, { t: 'cue', cue: null });
    put(80, event('clockReset'), clock('0:00'));
    put(90, ...take);
    assert.equal(await refused(95), true, 'at its start again');
  });

  test(`${name}: another log leaves the state unknown, the first row of an empty one does not`, async () => {
    const { relay, put, refused } = page();
    await refused(0);
    put(1, ...take);
    assert.equal(await refused(5), true);
    relay.rows = [];
    put(100, ...take);
    assert.equal(await refused(105), false, 'an open output may still run the last show');
    // The Reset leaves the clock at its start, or running where the graphic refused it.
    put(110, event('clockReset'), clock('0:00'));
    assert.equal(await refused(115), true);
  });

  test(`${name}: a log that cannot be read says nothing, and the next read goes on where it ended`, async () => {
    const { relay, put, follow, refused } = page();
    put(0, ...take);
    relay.answer = false;
    assert.equal(await follow.look(), false);
    relay.answer = 'never';
    const from = Date.now();
    assert.equal(await follow.look(), false);
    assert.ok(Date.now() - from < 3000);
    relay.answer = true;
    // The read that hangs is given up after 5 s; a press meanwhile counts.
    assert.equal(await refused(5), false);
  });

  test(`${name}: a long log is read once, page by page`, async () => {
    const { relay, put, refused } = page();
    put(0, ...take);
    for (let i = 0; i < 6000; i += 1) put(1 + i / 100, { t: 'update', data: { f1: String(i) } });
    const from = Date.now();
    assert.equal(await refused(100), true);
    assert.ok(Date.now() - from < 1000, `${Date.now() - from} ms`);
    const asked = relay.asked;
    await refused(101);
    assert.equal(relay.asked, asked + 1);
  });

  test(`${name}: a row with no time, and rows of another graphic, stream or machine`, async () => {
    const { relay, put, follow, refused } = page([GRAPHIC, { name: 'Board', clock: null }]);
    put(0, ...take);
    relay.rows.push({ id: relay.rows.length + 1, at: T, graphic: 'Board', msg: event('clockStop') }, { id: relay.rows.length + 2, at: T, graphic: 'Score', stream: 'preview', msg: event('clockStart') });
    assert.equal(await refused(5), true);
    assert.equal(follow.follows('Board'), false);
    assert.equal(follow.refusal('Board', event('secondHalf'), T), null);
    relay.rows.push({ id: relay.rows.length + 1, graphic: 'Score', msg: event('goal1') });
    assert.equal(await refused(6), false);
  });
}
