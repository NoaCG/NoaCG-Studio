// guards: src/templates/scoreboards/debateEngineUpgrade.ts, src/templates/scoreboards/debateFloor.ts, src/blocks/animMigration.ts
//
// A DEBATE BOARD SAVED ON AN OLDER ENGINE RUNS THE CURRENT ONE (#2182). The engine is written into
// a board's own code, so a fix used to reach only boards made after it. prepareOutRuntime now swaps
// an engine region that is exactly a released older engine for the current one, with the board's
// own ids, wherever the board is previewed, aired, exported or saved. Anything else is left as it is.
// The fixtures in scripts/fixtures/debate-engine/ are released engines as the built-in board emitted
// them: before-2175 (63fb2db26), before-2914 (b2aad9a5a) and before-wire (5a22e6686, too old to swap).
//
//   node --test scripts/debate-engine-upgrade.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { CURRENT_ENGINE_HASH, OLDER_ENGINE_HASHES, readDebateEngine, upgradeDebateEngine } = await import('../src/templates/scoreboards/debateEngineUpgrade.ts');
const { debateFloorRuntimeJs } = await import('../src/templates/scoreboards/debateFloor.ts');
const { prepareOutRuntime } = await import('../src/blocks/animMigration.ts');

const fixture = (name) => readFileSync(new URL(`./fixtures/debate-engine/${name}.js`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const before2175 = fixture('before-2175');
const before2914 = fixture('before-2914');
const beforeWire = fixture('before-wire');
const current = debateFloorRuntimeJs();

// The board around its engine, as dc01 emits it: code before, and its own lines after.
const BEFORE = 'var NOACG_BOARD = true;\nfunction update(raw) { return raw; }\n';
const AFTER = '// A retyped clock arrives through update().\nfunction boardOffAir() { holdClocks(); }\n';
const board = (engine) => BEFORE + engine + AFTER;

test('the current engine is the one recorded, and no older one is', () => {
  const read = readDebateEngine(current);
  assert.ok(read, 'the current engine reads as an engine');
  assert.equal(
    read.hash,
    CURRENT_ENGINE_HASH,
    `debateFloorRuntimeJs changed: move ${CURRENT_ENGINE_HASH} into OLDER_ENGINE_HASHES and set CURRENT_ENGINE_HASH to ${read.hash} (debateEngineUpgrade.ts), so saved boards get the change too`,
  );
  assert.ok(!OLDER_ENGINE_HASHES.includes(CURRENT_ENGINE_HASH));
  assert.deepEqual(read.parts, { clockA: 'f5', clockB: 'f6', allowance: 'f7', penalty: 'f9', penaltyBadge: '.scoreboard-penalty' });
});

test('a board saved before #2175 or #2914 gets the current engine through prepareOutRuntime, and nothing else changes', () => {
  for (const [name, engine] of [['before-2175', before2175], ['before-2914', before2914]]) {
    assert.ok(OLDER_ENGINE_HASHES.includes(readDebateEngine(engine)?.hash), `${name} is a known older engine`);
    assert.notEqual(engine, current);
    const upgraded = prepareOutRuntime(board(engine));
    assert.equal(upgraded, board(current), name);
    assert.ok(upgraded.includes('var debateMachinePlay = noacgMachinePlay;'), `${name}: the Take keeps the floor (#2175)`);
    assert.ok(upgraded.includes('if (debateWireSince >= debateNow()) {'), `${name}: the wire's dock is not taken twice (#2914)`);
    assert.equal(prepareOutRuntime(upgraded), upgraded, `${name}: a second pass changes nothing`);
  }
});

test('an imported speaking timer saved on an older engine keeps its own ids', () => {
  const parts = { clockA: 'clock-left', clockB: 'clock-right', allowance: 'allowance', penalty: '', penaltyBadge: '' };
  const saved = before2914
    .replaceAll("'f5'", `'${parts.clockA}'`)
    .replaceAll("'f6'", `'${parts.clockB}'`)
    .replaceAll("'f7'", `'${parts.allowance}'`)
    .replaceAll("'f9'", "''")
    .replace("document.querySelector('.scoreboard-penalty')", 'null');
  assert.equal(upgradeDebateEngine(board(saved)), board(debateFloorRuntimeJs(parts)));
});

test('a board saved on Windows keeps its line endings', () => {
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  assert.equal(upgradeDebateEngine(crlf(board(before2175))), crlf(board(current)));
});

test('an engine that is not exactly a released one is left byte for byte', () => {
  const cases = {
    'the current engine': board(current),
    'an engine from before the clocks were on the wire': board(beforeWire),
    'one character changed': board(before2914.replace('var DEBATE_TICK_MS = 250;', 'var DEBATE_TICK_MS = 200;')),
    'only the switch side of a clock id edited': board(before2914.replace("if (key === 'f5') return 'a';", "if (key === 'f1') return 'a';")),
    'a looser badge expression': board(before2914.replace("var badge = document.querySelector('.scoreboard-penalty');", 'var badge = document.querySelector(window.BADGE);')),
    'an empty badge selector': board(before2914.replace("'.scoreboard-penalty'", "''")),
    'the engine twice': board(before2914) + before2914,
    'no closing tail': board(before2914.replace('  paintIdleDebateClocks();\n}\n', '  paintIdleDebateClocks();\n')),
    'no engine at all': BEFORE + AFTER,
  };
  for (const [name, js] of Object.entries(cases)) assert.equal(upgradeDebateEngine(js), js, name);
});
