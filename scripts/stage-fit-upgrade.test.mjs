// guards: src/blocks/stageFitUpgrade.ts, src/templates/shared/stageFit.ts, src/blocks/animMigration.ts
//
// A STAGED GRAPHIC SAVED BEFORE ITS FIT WAITED FOR THE PAGE GETS THE WAIT, AND NOTHING ELSE. The fit
// is code inside the graphic, so without this a saved countdown keeps its digits at the top of the
// ring in Preview and on Program (e2e/stage-fit-determinism.spec.ts measures the picture itself).
//
//   node --test scripts/stage-fit-upgrade.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { STAGE_FIT_HEAD_V1, STAGE_FIT_HEAD_V2, STAGE_READY_V1, STAGE_READY_V2, stageFitRuntimeJs } = await import('../src/templates/shared/stageFit.ts');
const { upgradeStageFit } = await import('../src/blocks/stageFitUpgrade.ts');
const { prepareOutRuntime } = await import('../src/blocks/animMigration.ts');

const back = (js) => js.split(STAGE_FIT_HEAD_V2).join(STAGE_FIT_HEAD_V1).split(STAGE_READY_V2).join(STAGE_READY_V1);
const current = stageFitRuntimeJs('game-timer');
const saved = back(current);

test('a graphic saved with the runtime just before the wait becomes the current one, once', () => {
  assert.notEqual(saved, current, 'the runtime carries both openings');
  assert.ok(!saved.includes('stageHeld'), 'nothing of the wait is left outside the two openings');
  assert.equal(prepareOutRuntime(saved), current);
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

test('a graphic inserted into another gets the wait in both copies, a mixed pair in the old one', () => {
  const other = stageFitRuntimeJs('scoreboard');
  assert.equal(upgradeStageFit(`${saved}\n${back(other)}`), `${current}\n${other}`);
  assert.equal(upgradeStageFit(`${current}\n${back(other)}`), `${current}\n${other}`);
});

test('Windows line breaks survive, and a rewritten runtime is left as written', () => {
  const windows = (js) => js.replace(/\n/g, '\r\n');
  assert.equal(upgradeStageFit(windows(saved)), windows(current));
  for (const edited of [
    saved.replace('  var lines = stagedLines();\n', '  var lines = stagedLines().slice(1);\n'),
    saved.replace('// Re-measure from scratch', '// Measure again from scratch'),
    'function fitStagedText() {}',
  ]) assert.equal(upgradeStageFit(edited), edited);
});
