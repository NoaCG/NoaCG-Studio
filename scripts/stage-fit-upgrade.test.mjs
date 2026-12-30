// guards: src/blocks/stageFitUpgrade.ts, src/templates/shared/stageFit.ts, src/blocks/animMigration.ts
//
// A SAVED STAGED GRAPHIC MEASURES ITS ROOM FROM ITS OWN WORDS TOO, AND NOTHING ELSE OF IT CHANGES. The
// fit is code inside the graphic, in one of three published openings: the first, and two that waited
// for the page (e2e/stage-fit-determinism.spec.ts measures the picture itself).
//
//   node --test scripts/stage-fit-upgrade.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { STAGE_FIT_HEAD, STAGE_FIT_HEAD_V1, STAGE_READY, STAGE_READY_V1, stageFitRuntimeJs } = await import('../src/templates/shared/stageFit.ts');
const { upgradeStageFit } = await import('../src/blocks/stageFitUpgrade.ts');
const { prepareOutRuntime } = await import('../src/blocks/animMigration.ts');

const READY_V2 = STAGE_READY_V1.replace('then(function () {\n', 'then(function stageCalibrate() {\n    if (stageHoldForPage(stageCalibrate)) return;\n');
const published = [
  [STAGE_FIT_HEAD_V1, STAGE_READY_V1],
  ...['2026-12-23', '2026-12-24'].map((day) => [readFileSync(new URL(`./fixtures/stage-fit/head-${day}.txt`, import.meta.url), 'utf8'), READY_V2]),
];
const as = (js, [head, ready]) => js.split(STAGE_FIT_HEAD).join(head).split(STAGE_READY).join(ready);
const back = (js) => as(js, published[0]);
const current = stageFitRuntimeJs('game-timer');
const saved = back(current);

test('a graphic saved with any published opening becomes the current one, once', () => {
  assert.ok(!saved.includes('stageHeld') && !saved.includes('stageWhenReady'), 'nothing of it is left outside the two openings');
  for (const opening of published) {
    const old = as(current, opening);
    assert.notEqual(old, current);
    assert.equal(prepareOutRuntime(old), current);
  }
  assert.equal(prepareOutRuntime(current), current);
});

test('real saved boards with older runtimes keep their own measuring', () => {
  for (const file of ['pre-671/sb26', 'pre-671/qz01', 'scorebug-before-3196']) {
    const { js } = JSON.parse(readFileSync(new URL(`../e2e/fixtures/${file}.json`, import.meta.url), 'utf8'));
    const upgraded = upgradeStageFit(js);
    assert.notEqual(upgraded, js, `${file} is upgraded`);
    assert.equal(back(upgraded), js, `${file}: only the two openings changed`);
    assert.equal(upgradeStageFit(upgraded), upgraded, `${file}: a second pass changes nothing`);
  }
});

test('a graphic inserted into another gets it in both copies, whatever pair they are', () => {
  const other = stageFitRuntimeJs('scoreboard');
  const every = [...published, [STAGE_FIT_HEAD, STAGE_READY]];
  for (const one of every) for (const two of every) {
    assert.equal(upgradeStageFit(`${as(current, one)}\n${as(other, two)}`), `${current}\n${other}`);
  }
});

test('Windows line breaks survive, and a rewritten runtime is left as written', () => {
  const windows = (js) => js.replace(/\n/g, '\r\n');
  for (const opening of published) assert.equal(upgradeStageFit(windows(as(current, opening))), windows(current));
  for (const edited of [
    saved.replace('  var lines = stagedLines();\n', '  var lines = stagedLines().slice(1);\n'),
    saved.replace('// Re-measure from scratch', '// Measure again from scratch'),
    as(current, published[2]).replace('watch.disconnect()', 'watch.unobserve(document.documentElement)'),
    `${saved}\n${saved.replace('// Re-measure from scratch', '// Measure again from scratch')}`,
    'function fitStagedText() {}',
  ]) assert.equal(upgradeStageFit(edited), edited);
});
