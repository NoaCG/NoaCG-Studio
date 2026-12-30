// guards: src/export/targets/ograf.ts
//
// AN OGRAF GRAPHIC SET TO LEAVE BY ITSELF SAYS SO IN ITS MANIFEST (issue #1012). The SPX `out`
// setting is `manual` (wait for Stop), `none` (stay) or a hold in milliseconds. The last one leaves
// by itself in the studio preview, SPX and the HTML overlay, and the OGraf Graphic now runs the
// same timed exit, so its manifest declares the standard's `stepCount: 0` (playAction animates in
// and out by itself), its playAction lasts the entrance, the hold and the exit, and the `v_spx`
// block hands SPX the real out mode instead of `manual`. A graphic that waits or stays keeps its
// steps. A post-production export also carries the clip length DaVinci Resolve starts with. What the Graphic does on a renderer is e2e/ograf-lifecycle.spec.ts.
//
// Run: node --test scripts/ograf-timed-exit.test.mjs

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'ograf-timed-exit-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A source module bundled for node and imported from a file, so its package imports resolve. */
async function load(input, name) {
  const bundle = await rolldown({ input, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, `${name}.mjs`);
  writeFileSync(file, output[0].code);
  return import(pathToFileURL(file).href);
}

const { buildOgrafManifest, validateOgrafManifest } = await load('src/export/targets/ograf.ts', 'ograf');
const { emitAnimRegion } = await load('src/templates/shared/animRuntime.ts', 'animRuntime');
const { parseAnimData } = await load('src/blocks/animData.ts', 'animData');
const { deriveMachine } = await load('src/blocks/animMachine.ts', 'animMachine');

/** A one-box graphic: a 1 s entrance, then a 0.5 s exit, at `speed` 2, so 500 ms and 250 ms. */
const ANIM = emitAnimRegion({
  version: 2, root: '#box', speed: 2,
  steps: [
    { name: 'In', duration: 1, ease: 'none', layers: {} },
    { name: 'Out', duration: 0.5, ease: 'none', layers: {} },
  ],
});

function template(settings) {
  return {
    name: 'Timed Exit', type: 'blank', resolution: { width: 1920, height: 1080 }, fps: 50,
    html: '<div id="box"></div>', css: '', js: ANIM, fields: [], assets: [],
    settings: {
      description: 'Timed Exit', playserver: 'OVERLAY', playchannel: '1', playlayer: '2', webplayout: '2',
      out: 'manual', steps: '1', dataformat: 'json', ...settings,
    },
  };
}

const playDuration = (manifest) => manifest.actionDurations.find((d) => d.type === 'playAction').duration;

test('a graphic set to leave by itself after N ms declares stepCount 0 and hands SPX its out', () => {
  const manifest = buildOgrafManifest(template({ out: '4000' }));
  assert.deepEqual(validateOgrafManifest(manifest), []);
  assert.equal(manifest.stepCount, 0);
  assert.equal(manifest.v_spx.out, '4000');
  assert.equal(playDuration(manifest), 500 + 4000 + 250, 'playAction is the entrance, the hold and the exit');
  assert.equal(manifest.actionDurations.find((d) => d.type === 'playAction').steps, undefined);
});

test('a timed graphic with several steps still leaves by itself, so it offers no steps', () => {
  assert.equal(buildOgrafManifest(template({ out: '2500', steps: '3' })).stepCount, 0);
});

test('a graphic that waits for Stop or stays keeps its steps and its out mode', () => {
  for (const [out, steps, stepCount] of [['manual', '1', 1], ['none', '1', 1], ['manual', '3', 3], ['none', '2', 2]]) {
    const manifest = buildOgrafManifest(template({ out, steps }));
    assert.deepEqual(validateOgrafManifest(manifest), [], `${out}/${steps}`);
    assert.equal(manifest.stepCount, stepCount, `${out}/${steps}`);
    assert.equal(manifest.v_spx.out, out, `${out}/${steps}`);
  }
  assert.equal(playDuration(buildOgrafManifest(template({ out: 'manual' }))), 500, 'playAction is the entrance alone');
});

test('a post-production export says how long a clip DaVinci Resolve should start with (#5122)', () => {
  const clip = (settings, js = ANIM, usage = 'post-production') => {
    const manifest = buildOgrafManifest({ ...template(settings), js }, usage);
    assert.deepEqual(validateOgrafManifest(manifest), []);
    return manifest.v_bmd?.duration;
  };
  const slow = emitAnimRegion({
    version: 2, root: '#box', speed: 1,
    steps: [
      { name: 'In', duration: 4.2, ease: 'none', layers: {} },
      { name: 'Out', duration: 1, ease: 'none', layers: {} },
    ],
  });
  assert.equal(clip({}), 6);
  assert.equal(clip({}, ANIM, 'both'), 6);
  assert.equal(clip({}, slow), 9, '4.2 s in, 3 s to read, 1 s out');
  assert.equal(clip({ out: '1500' }), 3, 'one that leaves by itself: 0.5 s in, 1.5 s, 0.25 s out');
  assert.equal(clip({ out: '20000' }), 21);
  assert.equal(clip({}, ANIM, 'live'), undefined, 'the live manifest is as it was');

  // Its own timer takes it off: 0.5 s in, 14 s at speed 2, 0.25 s out. One that leads elsewhere does not.
  const timed = (to, change = () => {}) => {
    const data = structuredClone(parseAnimData(ANIM));
    data.machine = structuredClone(deriveMachine(data));
    const main = data.machine.groups[0];
    main.transitions.push({ from: main.defaultPath[0], to: to ?? main.defaultPath[1], trigger: 'timer', after: 14 });
    change(data, main);
    return emitAnimRegion(data);
  };
  assert.equal(clip({}, timed()), 8);
  assert.equal(clip({}, timed(parseAnimData(timed()).machine.groups[0].defaultPath[0])), 6, 'a card that replays waits for Stop');
  assert.equal(clip({}, timed(undefined, (data, main) => Object.assign(main.transitions.at(-1), { style: 'fade', duration: 8 }))), 12, 'a slow styled exit');
  const repeats = { layers: { '#part': { x: [{ time: 0.1, value: 0 }, { time: 0.9, value: 20 }] } }, loops: { '#part': { x: { repeat: 9, range: [0.1, 0.9] } } } };
  assert.equal(clip({}, timed(undefined, (data) => Object.assign(data.steps[0], repeats))), 12, 'an entrance that repeats for 8.1 s');

  // A slow style replaces the stored entrance and exit of one that waits for Stop too.
  const styled = structuredClone(parseAnimData(ANIM));
  styled.machine = structuredClone(deriveMachine(styled));
  const [first, last] = styled.machine.groups[0].defaultPath;
  const lifecycle = (event) => styled.machine.groups[0].transitions.find((t) => t.trigger === 'lifecycle' && t.event === event);
  for (const [event, from, to] of [['play', styled.machine.groups[0].initial, first], ['stop', first, last]]) {
    if (!lifecycle(event)) styled.machine.groups[0].transitions.push({ from, to, trigger: 'lifecycle', event });
  }
  Object.assign(lifecycle('play'), { style: 'fade', duration: 20 });
  assert.equal(clip({}, emitAnimRegion(styled)), 14, '10 s in, 3 s to read, 0.25 s out');
  Object.assign(lifecycle('stop'), { style: 'fade', duration: 8 });
  assert.equal(clip({}, emitAnimRegion(styled)), 17, 'and 4 s out');

  // A roll takes as long as its text, which no manifest can know.
  const roll = structuredClone(parseAnimData(ANIM));
  roll.steps[0].dynamics = [{ target: '#box', build: 'buildRoll', time: 0 }];
  const credits = (type) => buildOgrafManifest({ ...template({}), type, js: emitAnimRegion(roll) }, 'post-production').v_bmd.duration;
  assert.equal(credits('end-credits'), 60);
  const timedRoll = parseAnimData(timed(undefined, (data) => { data.steps[0].dynamics = roll.steps[0].dynamics; }));
  assert.equal(buildOgrafManifest({ ...template({}), type: 'end-credits', js: emitAnimRegion(timedRoll) }, 'post-production').v_bmd.duration, 60, 'a timer does not shorten a roll');
  assert.equal(credits('poll'), 6, 'measured motion elsewhere is short');
});

test('an out SPX does not know is sent as manual, never as written', () => {
  for (const out of ['', '4s', '-1', 'manual ']) {
    assert.equal(buildOgrafManifest(template({ out })).v_spx.out, 'manual', JSON.stringify(out));
  }
});

test('a canonical styled Play or Continue declares the style instead of a finite repeat it replaces', () => {
  const ranged = (name) => ({
    name, duration: 1, ease: 'none',
    layers: { '#part': { x: [{ time: 0.1, value: 0 }, { time: 0.9, value: 20 }] } },
    loops: { '#part': { x: { repeat: 1, range: [0.1, 0.9] } } },
  });
  const data = {
    version: 2, root: '#box', speed: 2, steps: [
      ranged('In'), ranged('Reveal'), { name: 'Out', duration: 0.5, ease: 'none', layers: {} },
    ],
  };
  data.machine = structuredClone(deriveMachine(data));
  const main = data.machine.groups[0];
  const play = main.transitions.find((edge) => edge.trigger === 'lifecycle' && edge.event === 'play');
  const advance = main.transitions.find((edge) => edge.trigger === 'operator' && edge.to === main.defaultPath[1]);
  Object.assign(play, { style: 'fade', duration: 1.3 });
  advance.event = 'advance';
  for (const [style, expected] of [['fade', 300], ['cut', 0], [undefined, 850]]) {
    advance.style = style;
    for (const out of ['manual', 'none', '700']) {
      const manifest = buildOgrafManifest({ ...template({ out, steps: '2' }), js: emitAnimRegion(data) });
      assert.deepEqual(validateOgrafManifest(manifest), []);
      const playback = manifest.actionDurations.find((entry) => entry.type === 'playAction');
      assert.equal(playback.duration, out === '700' ? 650 + 700 + 250 : 650);
      assert.deepEqual(playback.steps, out === '700' ? undefined : [{ step: 0, duration: 650 }, { step: 1, duration: expected }]);
      assert.equal(manifest.actionDurations.find((entry) => entry.type === 'stopAction').duration, 250);
      assert.equal(manifest.actionDurations.find((entry) => entry.customActionId === 'advance').duration, -1);
    }
  }
});
