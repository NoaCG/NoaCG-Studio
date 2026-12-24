// guards: src/templates/shared/matchClockUpgrade.ts, src/templates/shared/matchClock.ts, src/blocks/animMigration.ts
//
// A GRAPHIC SAVED ON AN OLDER MATCH CLOCK RUNS THE CURRENT ONE (#4112), as a debate board does
// (debate-engine-upgrade.test.mjs). The fixtures in scripts/fixtures/match-clock/ are released clocks
// as `matchClockJs('scoreboard')` emitted them: first (c000e8ff8), first-on-the-wire (bc7cc1182), before-4112 and
// before-4112-target (4cee560f6), before-4164 (e456025dc).
//
//   node --test scripts/match-clock-upgrade.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { CURRENT_CLOCK_HASHES, OLDER_CLOCK_HASHES, readMatchClock, upgradeMatchClock } = await import('../src/templates/shared/matchClockUpgrade.ts');
const { matchClockJs } = await import('../src/templates/shared/matchClock.ts');
const { prepareOutRuntime } = await import('../src/blocks/animMigration.ts');

const root = (path) => new URL(`../${path}`, import.meta.url);
const fixture = (name) => readFileSync(root(`scripts/fixtures/match-clock/${name}.js`), 'utf8').replace(/\r\n/g, '\n');
const before = fixture('before-4112');
const current = matchClockJs('scoreboard');
const graphic = (clock) => `var BEFORE = 1;\n${clock}\n\nfunction after() { stopMatchClock(); }\n`;

test('the current clocks are the ones recorded, and no older one is', () => {
  const hashes = [false, true].map((target) => readMatchClock(matchClockJs('scoreboard', { target })).hash);
  assert.deepEqual(
    hashes,
    CURRENT_CLOCK_HASHES,
    `matchClockJs changed: move ${CURRENT_CLOCK_HASHES} into OLDER_CLOCK_HASHES and set CURRENT_CLOCK_HASHES to ${hashes} (matchClockUpgrade.ts), so saved graphics get the change too`,
  );
  assert.ok(!OLDER_CLOCK_HASHES.some((hash) => CURRENT_CLOCK_HASHES.includes(hash)));
  assert.equal(readMatchClock(matchClockJs('imported-design')).hash, hashes[0], 'the prefix is not part of it');
});

test('a graphic saved on an older clock gets the current one through prepareOutRuntime, and nothing else changes', () => {
  for (const name of ['first', 'first-on-the-wire', 'before-4112', 'before-4164']) {
    assert.equal(prepareOutRuntime(graphic(fixture(name))), graphic(current), name);
  }
  assert.equal(prepareOutRuntime(graphic(current)), graphic(current), 'a second pass changes nothing');
  assert.equal(upgradeMatchClock(graphic(fixture('before-4112-target'))), graphic(matchClockJs('scoreboard', { target: true })), 'a fixed instant stays one');
});

test('the clock keeps its design\'s prefix and its file\'s line endings', () => {
  const imported = before.split('scoreboard-').join('imported-design-').split("'.scoreboard'").join("'.imported-design'");
  assert.equal(upgradeMatchClock(graphic(imported)), graphic(matchClockJs('imported-design')));
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  assert.equal(upgradeMatchClock(crlf(graphic(before))), crlf(graphic(current)));
});

test('the scorebug saved before #3196 carries a released clock', () => {
  const { js } = JSON.parse(readFileSync(root('e2e/fixtures/scorebug-before-3196.json'), 'utf8'));
  assert.ok(upgradeMatchClock(js).includes(current));
});

test('a clock that is not exactly a released one is left byte for byte', () => {
  const cases = {
    'one character changed': before.replace('tickMatchClock, 1000', 'tickMatchClock, 1001'),
    'one of its classes changed': before.replace("classList.add('scoreboard-expired')", "classList.add('board-expired')"),
    'the clock twice': `${before}\n${before}`,
    'no closing tail': before.slice(0, -2),
  };
  for (const [name, js] of Object.entries(cases)) assert.equal(upgradeMatchClock(graphic(js)), graphic(js), name);
});
