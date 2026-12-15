// guards: src/templates/types/livePoll.ts
// guards: src/templates/types/resultBoard.ts
// guards: src/templates/types/ratingBoard.ts
// guards: src/blocks/animMigration.ts
//
// ONLY THE OPERATOR CLOSES A VOTE (issue #2333). The built-in vote boards (House, Volt, Frost,
// Clean and Floor Vote, and the nine result boards) used to carry a 20-second `timer` arrow from
// Voting to Closed, so a board on air dropped its VOTE NOW badge by itself while phones were still
// voting. A timer the graphic fires changes a visible fact no controller can observe
// (docs/OGRAF_STATE_IN_FIELDS.md 4b), so no vote machine may carry one: Close voting, Show result
// and Next are the operator's. The imported vote recipe walks the same machine (vote.ts), and a
// board saved before the fix loses the arrow wherever it is previewed, saved, aired or exported
// (blocks/animMigration.ts `prepareOutRuntime`).
//
//   node --test scripts/vote-board-timer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { LIVE_POLL_MACHINE, livePollType } = await import('../src/templates/types/livePoll.ts');
const { resultBoardType } = await import('../src/templates/types/resultBoard.ts');
const { parseAnimData } = await import('../src/blocks/animData.ts');
const { prepareOutRuntime } = await import('../src/blocks/animMigration.ts');
const { upgradeFieldWriter } = await import('../src/model/fieldWriterUpgrade.ts');

const edges = (machine) => (machine.main?.branches ?? []).flatMap((b) => b.edges).concat(machine.main?.edges ?? []);

test('no vote board closes voting by itself; the operator still can', () => {
  for (const [name, machine] of [['shared vote arc', LIVE_POLL_MACHINE], ['live vote', livePollType.machine], ['vote results', resultBoardType.machine]]) {
    assert.deepEqual(edges(machine).filter((e) => e.trigger === 'timer'), [], `${name} carries a timer arrow`);
    assert.ok(
      edges(machine).some((e) => e.to === 'closed' && e.trigger === 'operator' && e.event === 'close'),
      `${name} lost the operator's Close voting`,
    );
  }
});

// A vote board as saved (the imported vote recipe's compiled machine, the same arc), with the
// catalog's old window written into its stored literal the way a board saved before the fix
// carries it: right after the operator's Close voting, as the catalog compiled it.
const board = JSON.parse(readFileSync(new URL('./fixtures/pre-tl2/vote.json', import.meta.url), 'utf8')).js;
const main = (js) => parseAnimData(js).machine.groups[0];
const close = /\n( *)\{ "from": "voting", "to": "closed", "trigger": "operator", "event": "close" \},?\n/;
assert.match(board, close, 'the fixture stores Close voting on one line');
function withWindow(after) {
  return board.replace(close, (line, pad) => `\n${pad}{ "from": "voting", "to": "closed", "trigger": "timer", "after": ${after} },${line.slice(1)}`);
}

test('a saved imported vote board walks the arc with no window', () => {
  assert.deepEqual(main(board).transitions.filter((t) => t.trigger === 'timer'), []);
  assert.ok(main(board).transitions.some((t) => t.to === 'closed' && t.trigger === 'operator' && t.event === 'close'));
});

test('an off-shape animation block passes through untouched, never a crash', () => {
  // The saved board predates the guarded field writer, which prepareOutRuntime swaps in (#3285):
  // start from the swapped code so everything else must come back byte for byte.
  const current = upgradeFieldWriter(board);
  const at = current.indexOf('var NOACG_ANIM = ') + 'var NOACG_ANIM = '.length;
  const end = current.indexOf('\n};', at) + 2;
  for (const literal of [
    '{"version":2,"machine":{"groups":{}}}',
    '{"version":2,"machine":{"groups":[{"id":"main","states":{},"transitions":[{"to":"closed","trigger":"operator","event":"close"}]}]}}',
  ]) {
    const js = current.slice(0, at) + literal + current.slice(end);
    assert.equal(prepareOutRuntime(js), js, literal);
  }
});

test('a board saved with the old 20-second window loses it; a window drawn by hand stays', () => {
  const saved = withWindow(20);
  assert.equal(main(saved).transitions.filter((t) => t.trigger === 'timer').length, 1);
  const prepared = prepareOutRuntime(saved);
  assert.deepEqual(main(prepared).transitions.filter((t) => t.trigger === 'timer'), []);
  assert.deepEqual(main(prepared).transitions, main(board).transitions);
  assert.equal(prepareOutRuntime(prepared), prepared, 'the upgrade settles in one pass');

  const drawn = main(prepareOutRuntime(withWindow(90))).transitions.filter((t) => t.trigger === 'timer');
  assert.deepEqual(drawn.map((t) => t.after), [90]);
});

// Every board the results picker offers is compiled through a registered type with the vote's
// machine, so it carries Close voting, Show result and Call the winner (audience-question-types
// D5): the catalog replaces a hand-written design by a typed one of the same id, and a design
// no type lists keeps no machine at all.
test('every result board the picker offers is a design of a type with the vote machine and its controls', { timeout: 120_000 }, async () => {
  const { withSsrServer } = await import('./catalogIndexPlugin.mjs');
  await withSsrServer(async (server) => {
    // The registry as the app loads it: it reaches modules plain Node cannot import.
    const { TYPES } = await server.ssrLoadModule('/src/templates/types/registry.ts');
    const { RESULT_BOARDS } = await server.ssrLoadModule('/src/control/resultStaging.ts');
    const live = TYPES.find((t) => t.id === livePollType.id);
    for (const { id } of RESULT_BOARDS) {
      const type = TYPES.find((t) => t.designs.some((d) => d.id === id));
      assert.ok(type, `${id} is a design of a registered type`);
      assert.deepEqual(type.machine, live.machine, `${id} walks the vote machine`);
      assert.deepEqual(type.controls, live.controls, `${id} carries the vote's controls`);
    }
  });
});

