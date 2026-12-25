// guards: src/templates/shared/plainFigure.ts, src/templates/poll/pollMotion.ts, src/templates/competition/matchup/shared.ts, src/templates/scoreboards/duelShared.ts
// A decimal comma in what an operator types ("45,5") is a decimal, and a comma that groups
// thousands still groups them (issue #4186). Each board's own emitted code runs here, over a
// stand-in page that holds just the elements the rebuild reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function load(rel) {
  const bundle = await rolldown({ input: path.join(root, rel), platform: 'neutral', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);
}

const { PLAIN_FIGURE_JS } = await load('src/templates/shared/plainFigure.ts');
const { POLL_MOTION_JS } = await load('src/templates/poll/pollMotion.ts');
const { H2H_RUNTIME_JS } = await load('src/templates/competition/matchup/shared.ts');
const { duelRuntimeJs } = await load('src/templates/scoreboards/duelShared.ts');

/** The globals one board's code declares, with `elements` as its page. */
function run(js, elements, found = {}) {
  const context = vm.createContext({
    document: { readyState: 'loading', getElementById: (id) => elements[id] ?? null, querySelector: (s) => found[s] ?? null, querySelectorAll: () => [], addEventListener() {} },
  });
  vm.runInContext(js, context);
  return context;
}

test('one comma before one or two digits is a decimal comma, any other groups thousands', () => {
  const { plainFigure } = run(PLAIN_FIGURE_JS, {});
  const cases = [
    ['45,5', 45.5], ['1,85', 1.85], ['45,5 %', 45.5], [',5', 0.5], ['1.250,50', 1250.5],
    ['45.5', 45.5], ['54', 54], ['1,250', 1250], ['1,250.50', 1250.5], ['1,250,000', 1250000], ['12,50,000', 1250000], ['7,', 7], ['-1,5', -1.5],
    ['', NaN], ['soon', NaN],
  ];
  for (const [typed, read] of cases) assert.equal(parseFloat(plainFigure(typed)), read, JSON.stringify(typed));
});

test('a vote board shares its bars by the counts as typed', () => {
  const board = run(POLL_MOTION_JS, { f1: { textContent: 'Yes | 45,5\nNo | 54\nMaybe | 1,250\nOther | 1 250,5\nNone' } });
  assert.deepEqual(Array.from(board.pollRows(), (r) => r.count), [45.5, 54, 1250, 1250.5, 0]);
});

test('a head-to-head row splits its bars and marks its leader by the figures as typed', () => {
  const host = {};
  const board = run(H2H_RUNTIME_JS, { 'matchup-rows': host, f3: { textContent: 'Possession | 45,5 | 54,5%\nxG | 1,85 | 2\nPasses | 1,250 | 750' } });
  board.compRebuild();
  assert.deepEqual([...host.innerHTML.matchAll(/data-value="(\d+)"/g)].map((m) => Number(m[1])), [46, 54, 48, 52, 63, 37]);
  assert.deepEqual([...host.innerHTML.matchAll(/matchup-row-([ab]) matchup-row-lead/g)].map((m) => m[1]), ['b', 'b', 'a']);
  assert.match(host.innerHTML, />45,5</, 'the figure airs as typed');
});

test('a duel board marks the leader by half points', () => {
  const lead = (a, b) => {
    const on = [];
    const root = { classList: { toggle: (name, yes) => yes && on.push(name) } };
    run(duelRuntimeJs(), { f1: { textContent: a }, f3: { textContent: b } }, { '.scoreboard': root }).rebuildScoreboard();
    return on;
  };
  assert.deepEqual(lead('2,5', '2'), ['scoreboard-lead-a']);
  assert.deepEqual(lead('2', '2.5'), ['scoreboard-lead-b']);
  assert.deepEqual(lead('2,5', '2.5'), []);
  assert.deepEqual(lead('1,250', '900'), ['scoreboard-lead-a']);
});
