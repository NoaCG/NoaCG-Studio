// WHAT AN OUTPUT SAYS A PUBLISHED FOREIGN OGRAF PACKAGE DID (src/control/ografOutcome.ts; E3.2a,
// AC-2): the report's `state.ograf` read back on the production page, and the words it is shown in.
// Only the output's word counts: anything malformed is no word at all, never a success. The stage
// half (mount, same-layer rule, outcomes) is e2e/foreign-ograf-sandbox.spec.ts; the round trip
// through a real backend is e2e/configured/ograf-rundown.spec.ts.
// guards: src/control/ografOutcome.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { readOgrafOutcome, ografOutcomeWords, confirmedLines, layerPeers, layerScenes, packageLayerPeers, sharedLayerSays, withPeersOff, ografLoadData, ografCheck } = await import('../src/control/ografOutcome.ts');
const { outputReadiness } = await import('../src/control/readiness.ts');

const on = { i: '0a1b2c3d', call: 'play', status: 'done', code: 200, step: 1, on: true, data: { count: 3 } };

test('a report is read for what the Graphic did, and nothing malformed reads as a success', () => {
  assert.deepEqual(readOgrafOutcome({ ograf: on }), { i: '0a1b2c3d', call: 'play', status: 'done', code: 200, step: 1, on: true });
  assert.deepEqual(readOgrafOutcome({ groups: { main: 'in' }, ograf: { ...on, step: 'end' } }).step, 'end');
  assert.deepEqual(readOgrafOutcome({ ograf: { i: null, status: 'unmounted', msg: 'its package could not be reached', on: true } }), { i: null, status: 'unmounted', msg: 'its package could not be reached', on: false });
  for (const bad of [
    null,
    'x',
    { groups: {} },
    { ograf: [] },
    { ograf: { ...on, status: 'ok' } },
    { ograf: { ...on, status: 'unmounted ' } },
    { ograf: { ...on, call: 'eval' } },
    { ograf: { ...on, i: 'not-hex' } },
    { ograf: { ...on, i: 'a'.repeat(33) } },
    { ograf: { ...on, i: 7 } },
  ]) assert.equal(readOgrafOutcome(bad), null, JSON.stringify(bad));
  // A step that is not a whole step is not known; `on` is only ever the boolean true.
  assert.equal(readOgrafOutcome({ ograf: { ...on, step: -1 } }).step, null);
  assert.equal(readOgrafOutcome({ ograf: { ...on, step: 1.5 } }).step, null);
  assert.equal(readOgrafOutcome({ ograf: { ...on, on: 'true' } }).on, false);
  // A stranger's message is cut to its bound.
  assert.equal(readOgrafOutcome({ ograf: { ...on, status: 'rejected', msg: 'x'.repeat(201) } }).msg.length, 200);
  assert.equal(readOgrafOutcome({ ograf: { ...on, status: 'rejected', msg: 'x'.repeat(200) } }).msg.length, 200);
});

test('the words say what the OUTPUT says, never on air for anything but an accepted Take', () => {
  const w = (o) => ografOutcomeWords('Board', o);
  assert.deepEqual(w({ ...on, step: 1 }), { text: 'Board: on air on the output, step 2', tone: 'ok' });
  assert.deepEqual(w({ ...on, step: 'end' }), { text: 'Board: on air on the output, at its end', tone: 'ok' });
  assert.deepEqual(w({ ...on, step: null }), { text: 'Board: on air on the output', tone: 'ok' });
  assert.deepEqual(w({ ...on, call: 'stop', on: false }), { text: 'Board: off air on the output', tone: 'ok' });
  assert.deepEqual(w({ ...on, status: 'rejected', code: 409, msg: 'not now', on: false }), { text: 'Board: the graphic refused the Take (409: not now)', tone: 'bad' });
  assert.deepEqual(w({ ...on, call: 'custom', status: 'rejected', code: 500 }), { text: 'Board: the graphic refused the action (500)', tone: 'bad' });
  assert.deepEqual(w({ ...on, status: 'timeout' }), { text: 'Board: no answer to the Take', tone: 'unknown' });
  assert.deepEqual(w({ ...on, call: 'update', status: 'gone' }), { text: 'Board: replaced before it answered the update', tone: 'unknown' });
  assert.deepEqual(w({ ...on, status: 'refused', msg: 'It is on step 3 of 3; Out ends it.' }), { text: 'Board: the step was not sent: It is on step 3 of 3; Out ends it.', tone: 'bad' });
  assert.deepEqual(w({ i: null, status: 'unmounted', msg: 'its package could not be reached', on: false }), { text: 'Board: the output could not load it (its package could not be reached)', tone: 'bad' });
});

test('the confirmed lines: one per package an output reported on, in pool order, nothing for the rest', () => {
  const reported = { Poll: { ...on, status: 'rejected', code: 409, on: false }, Board: on, Native: on };
  assert.deepEqual(confirmedLines(['Board', 'Poll', 'Quiet'], reported).map((l) => [l.name, l.tone]), [['Board', 'ok'], ['Poll', 'bad']]);
  assert.deepEqual(confirmedLines([], reported), []);
});

test('the same-layer rule: a package replaces what shares its layer and is replaced there; NoaCG graphics stack as before', () => {
  const pool = [
    { name: 'Strap', layer: 20, foreign: false },
    { name: 'Bug', layer: 21, foreign: false },
    { name: 'Board', layer: 21, foreign: true },
    { name: 'Poll', layer: 22, foreign: true },
    { name: 'Ticker', layer: 20, foreign: false },
  ];
  assert.deepEqual(packageLayerPeers(pool, 'Board'), ['Bug']);
  assert.deepEqual(packageLayerPeers(pool, 'Bug'), ['Board']);
  assert.deepEqual(packageLayerPeers(pool, 'Strap'), [], 'two NoaCG graphics on one layer: unchanged');
  assert.deepEqual(packageLayerPeers(pool, 'Poll'), []);
  assert.deepEqual(packageLayerPeers(pool, 'Gone'), []);
  assert.deepEqual(packageLayerPeers([...pool, { name: 'Card', layer: 21, foreign: true }], 'Board'), ['Bug', 'Card']);
});

test('a Take replaces every graphic on its layer, NoaCG or package, and only within what one link shows (#4554)', () => {
  const g = (name, layer, foreign = false) => ({ name, layer, foreign });
  const pool = [g('A', 5), g('B', 5), g('Pkg', 5, true), g('Other', 6)];
  assert.deepEqual(layerPeers(pool, 'A'), ['B', 'Pkg']);
  assert.deepEqual(layerPeers(pool, 'Other'), []);
  assert.deepEqual(layerPeers(pool, 'Gone'), []);
  // One answer per record: a graphic's OBS scenes.
  const of = (a, b) => (n) => (n === 'A' ? a : n === 'B' ? b : []);
  const replaces = (...records) => layerPeers(pool, 'A', records).includes('B');
  assert.equal(replaces(of([], [])), true, 'both outside every scene');
  assert.equal(replaces(of(['s'], ['s'])), true, 'one scene');
  assert.equal(replaces(of(['s'], ['t'])), false, 'different scenes');
  assert.equal(replaces(of(['s'], [])), false, 'the other is outside');
  assert.equal(replaces(of([], ['s'])), false, 'it is outside');
  assert.equal(replaces(of(['s', 't'], ['s'])), true, 'it airs everywhere the other does');
  assert.equal(replaces(of(['s'], ['s', 't'])), false, 'the other would go off in t too');
  // Saved and published scenes must agree.
  assert.equal(replaces(of(['s'], ['s']), of(['s'], [])), false);
  assert.equal(replaces(of(['s'], ['s']), of(['s'], ['s'])), true);
  // As the page asks: the saved scenes and those the outputs carry.
  const page = (saved, published, isPublished = true) => layerPeers(pool, 'A', layerScenes(new Map(Object.entries(saved)), published && new Map(Object.entries(published)), isPublished)).includes('B');
  assert.equal(page({}, {}), true, 'no scenes');
  assert.equal(page({}, null), true, 'no scenes, not read yet');
  assert.equal(page({ A: ['s'], B: ['s'] }, null), false, 'a scene pair waits for the read');
  assert.equal(page({ A: ['s'], B: ['s'] }, null, false), true, 'not published: the saved scenes alone');
  assert.equal(page({ A: ['s'], B: ['s'] }, { A: ['s'], B: ['s'] }), true);
  assert.equal(page({ A: ['s'], B: ['s'] }, { A: ['s'], B: ['s', 't'] }), false, 'the outputs still show B in t');
  assert.equal(page({}, { A: ['s'], B: ['t'] }), false, 'scenes switched off, not published yet');
  assert.equal(page({ A: ['s'], B: ['t'] }, {}), false, 'scenes made, not published yet');
  // A package's rule is the whole production's, scenes or not (the sender refuses across scenes).
  assert.deepEqual(layerPeers(pool, 'A', [of(['s'], ['t'])]), ['Pkg']);
});

test('the shared-layer mark says what a Take really does to each graphic on the layer', () => {
  const list = (names) => names.join(' and ');
  assert.equal(sharedLayerSays(['Bug'], [], list), 'They stay on air together, one over the other.');
  assert.equal(sharedLayerSays(['Card'], ['Card'], list), 'A Take of it takes Card off air.');
  assert.equal(sharedLayerSays(['Bug', 'Card'], ['Card', 'Bug', 'Other'], list), 'A Take of it takes Bug and Card off air.');
  assert.equal(sharedLayerSays(['Bug', 'Card'], ['Card'], list), 'A Take of it takes Card off air. Bug stays up with it, one over the other.');
});

test('a Take with the Outs it replaces: one command call when they fit, else the rest of the Outs after it, none left out', () => {
  const take = [{ graphic: 'K', msg: { t: 'update', data: {} } }, { graphic: 'K', msg: { t: 'play' } }, { graphic: 'K', msg: { t: 'cue', cue: 'k' } }];
  const shape = (batches) => batches.map((b) => b.map((i) => `${i.graphic}:${i.msg.t}`).join('+'));
  assert.deepEqual(shape(withPeersOff([], take)), ['K:update+K:play+K:cue']);
  assert.deepEqual(shape(withPeersOff(['A', 'B'], take)), ['A:stop+A:cue+B:stop+B:cue+K:update+K:play+K:cue'], '7 items: one call');
  assert.deepEqual(shape(withPeersOff(['A', 'B', 'C'], take)), ['A:stop+A:cue+B:stop+B:cue+K:update+K:play+K:cue', 'C:stop+C:cue']);
  const five = withPeersOff(['A', 'B', 'C', 'D', 'E', 'F', 'G'], take);
  assert.deepEqual(five.map((b) => b.length), [7, 8, 2], 'no call past 8 items, every peer cleared');
});

test('a package loads with the defaults its schema declares, typed as declared, and nothing else', () => {
  const manifest = {
    id: 'x', main: 'graphic.mjs', supportsRealTime: true, supportsNonRealTime: false,
    schema: { type: 'object', properties: { teams: { type: 'array', items: { type: 'string' }, default: ['Home', 'Away'] }, score: { type: 'integer', default: 0 }, title: { type: 'string' } } },
  };
  assert.deepEqual(ografLoadData(manifest), { teams: ['Home', 'Away'], score: 0 });
  assert.deepEqual(ografLoadData({ id: 'x', main: 'graphic.mjs' }), {});
  assert.deepEqual(ografLoadData(null), {});
});

test('the output holds a published package\'s version with its graphics, so a publish that changes it is a change, not an addition', async () => {
  const main = readFileSync(new URL('../src/output/main.ts', import.meta.url), 'utf8');
  assert.match(main, /for \(const spec of payload\.graphics\) if \(spec\.ograf\) bootDigests\[spec\.key\] = payload\.ver\?\.g\[spec\.key\] \?\? '';/);
  // READY counts its packages beside its composed graphics, each by its load's check.
  assert.match(main, /outputReadiness\(\{ graphics: \[\.\.\.stage\.graphics, \.\.\.packages\]/);
  assert.match(main, /const check = checks\.has\(graphic\) \? null : ografCheck\(outcome\);/);
  // A package a publish ADDS counts as preparing from the add, before its load answers.
  assert.match(main, /onAdded: \(spec, next\) => \{[^}]*if \(spec\.ograf\) packages\.add\(spec\.key\);/);
  const { planPublish } = await import('../src/output/swapPlan.ts');
  // Held at boot, a changed package is built again (and the stage refuses to swap it: READY says
  // it changes at the next reload), never added over the instance already mounted.
  assert.deepEqual(planPublish({ held: { Strap: 's', Board: 'b1' }, ready: {} }, { Strap: 's', Board: 'b2' }, ['Strap', 'Board']), { build: ['Board'], add: [], remove: [], drop: [] });
});

test('READY counts a package by its load: prepared when load() answered, failed in its own words, preparing until then', () => {
  const mount = (status, extra = {}) => ({ i: '0a1b2c3d', call: 'mount', status, step: null, on: false, ...extra });
  assert.equal(ografCheck(undefined), null, 'no word yet: still preparing');
  assert.equal(ografCheck({ ...on, call: 'play' }), null, 'only the load decides it');
  assert.deepEqual(ografCheck(mount('done')), { done: true, error: null, silent: false, fontsFailed: [], fontsLoading: [], imagesBroken: [] });
  assert.equal(ografCheck(mount('rejected', { code: 500, msg: 'no data' })).error, 'its load() refused: no data');
  assert.equal(ografCheck(mount('timeout')).silent, true);
  assert.equal(ografCheck({ i: null, status: 'unmounted', msg: 'its package could not be reached', on: false }).error, 'not loaded: its package could not be reached');
  // A package-only output whose package never mounted is NOT ready; one whose load answered is.
  const ready = (check) => outputReadiness({ graphics: ['Board'], checks: new Map(check ? [['Board', check]] : []), version: null });
  assert.notEqual(JSON.stringify(ready(ografCheck({ i: null, status: 'unmounted', msg: 'x', on: false }))), JSON.stringify(ready(ografCheck(mount('done')))));
  assert.equal(ready(ografCheck(mount('done'))).n, 1);
  assert.equal(ready(null).n, 0, 'preparing: not counted as prepared');
  assert.ok(JSON.stringify(ready(ografCheck({ i: null, status: 'unmounted', msg: 'x', on: false }))).includes('not loaded: x'));
});

test('reading a hostile report stays linear', () => {
  // Sixteen times the input: a linear reader takes about 16x as long, a quadratic one about 256x.
  // The bound is their geometric middle, 64x. Each size keeps its fastest of several passes, since
  // runner load only ever adds time, and the small one counts as at least FLOOR_MS so a pass too
  // quick to measure cannot set an unreachable bound. A slow large pass stops as soon as it is over
  // and the next pass runs, so one scheduling pause cannot decide the verdict; only when every pass
  // overruns does the shortest overrun stand as the measurement.
  const SMALL = 2_000, RATIO = 16, BOUND = 64, FLOOR_MS = 1, CALLS = 20, PASSES = 7;
  const hostile = (n) => ({ ograf: { ...on, msg: 'm'.repeat(n), unknown: 'u'.repeat(n), data: { big: 'x'.repeat(n) } } });
  const fastest = (state, stopAfter = Infinity) => {
    let best = Infinity;
    let overrun = Infinity;
    for (let p = 0; p < PASSES; p += 1) {
      const t = process.hrtime.bigint();
      let ms = 0;
      for (let k = 0; k < CALLS && ms <= stopAfter; k += 1) {
        readOgrafOutcome(state);
        ms = Number(process.hrtime.bigint() - t) / 1e6;
      }
      if (ms > stopAfter) overrun = Math.min(overrun, ms);
      else best = Math.min(best, ms);
    }
    return best === Infinity ? overrun : best;
  };
  const smallState = hostile(SMALL);
  fastest(smallState);
  const small = Math.max(fastest(smallState), FLOOR_MS);
  const large = fastest(hostile(SMALL * RATIO), small * BOUND);
  assert.ok(large < small * BOUND, `${small} ms then ${large} ms for ${RATIO}x the input`);
});
