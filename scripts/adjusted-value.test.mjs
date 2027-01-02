// guards: src/control/adjustedValue.ts, src/model/figureWithin.ts, cli/src/adjustedValue.ts, src/control/controlPanelHtml.ts, src/control/productionControllerHtml.ts, src/control/productionDataSession.ts, supabase/migrations/0211_two_decimals_kept.sql
//
// THE SUM BEHIND A +1 (#4151). Every surface with a +1, a −1 or a − / + pair moves the figure it
// shows by exactly that much: the module, its source as the two exported pages carry it, that
// source as the production build minifies it, and the CLI's copy, all on one table.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const mod = await import('../src/control/adjustedValue.ts');
const cli = await import('../cli/src/adjustedValue.ts');
const { figureWithin } = await import('../src/model/figureWithin.ts');
const { foldPresses } = await import('../src/control/productionDataSession.ts');

const fromPageJs = (js) => {
  const context = vm.createContext({});
  vm.runInContext(js, context);
  return context;
};

/** The module as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'adjusted-value-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/control/adjustedValue.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'adjusted-value.mjs' });
    await bundle.close();
    return await import(pathToFileURL(join(out, 'adjusted-value.mjs')).href);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const page = fromPageJs(mod.ADJUSTED_VALUE_PAGE_JS);
const builtPage = fromPageJs((await built()).ADJUSTED_VALUE_PAGE_JS);
const builds = [
  ['the module', mod.adjustedValue],
  ['the page script', page.adjustedValue],
  ['the built page script', builtPage.adjustedValue],
  ["the CLI's copy", cli.adjustedValue],
];

const TABLE = [
  // Half points.
  ['2.5', 1, '3.5'], ['7.5', -1, '6.5'], ['0.5', -1, '-0.5'], ['-0.5', 1, '0.5'], ['-2.5', 1, '-1.5'], ['.5', 1, '1.5'], [2.5, 1, '3.5'],
  ['2.5', 0.5, '3'], ['2', 0.5, '2.5'],
  // Decimals, with no noise.
  ['0.1', 0.2, '0.3'], ['1.1', 2.2, '3.3'], ['0.3', -0.1, '0.2'], ['9.95', 0.05, '10.00'], ['1.005', 1, '2.005'],
  // A decimal comma is read, and answered with a point: a number box and a ranking read no comma.
  ['2,5', 1, '3.5'], ['7,25', -1, '6.25'], ['2,5', 0.5, '3'],
  // Written with two decimals, it keeps two (#5378): a price, a result, a time with a dot. No other does.
  ['12.50', 1, '13.50'], ['13.00', -1, '12.00'], ['12.75', 0.25, '13.00'], ['2.50', 0.5, '3.00'], ['22.30', 1, '23.30'], ['0.50', -0.5, '0.00'],
  ['-0.50', 1, '0.50'], ['7,50', 1, '8.50'], ['12.50 EUR', 1, '13.50'], ['12.50', 0.125, '12.625'], ['12.5', 0.25, '12.75'],
  [12.75, 0.25, '13'], ['3.0', 1, '4'], ['1.250', 1, '2.25'], ['1.50e1', 1, '16'], ['1.5e-1', 0.85, '1'],
  // What a number box takes: an exponent, on the figure and on the step.
  ['1e3', 1, '1001'], ['1.5e-1', 0.1, '0.25'], ['0', 1e-7, '1e-7'],
  // Whole numbers, and what never was a number, as before.
  ['0', 1, '1'], ['-1', 1, '0'], ['9', 1, '10'], ['07', 1, '8'], ['+3', 1, '4'], [' 4 ', 1, '5'], ['12 pts', 1, '13'], ['12.', 1, '13'], ['1,250', 1, '2'],
  ['', 1, '1'], [undefined, 1, '1'], [null, -1, '-1'], ['LOVE', 1, '1'], ['-', 1, '1'], ['Infinity', 1, '1'],
];

for (const [name, sum] of builds) {
  test(`${name} moves the figure shown by exactly the press`, () => {
    for (const [from, by, want] of TABLE) assert.equal(sum(from, by), want, `${JSON.stringify(from)} by ${by}`);
  });
}

// A lowering press stops at the graphic's own `min` (#4083), and raises nothing.
const FLOOR = [
  ['0', -1, 0, '0'], ['1', -1, 0, '0'], ['0.5', -1, 0, '0'], ['1.5', -1, 0, '0.5'], ['5', -3, 3, '3'], ['', -1, 0, '0'],
  ['0.50', -1, 0, '0.00'], ['0.50', -1, 0.125, '0.125'], ['12.50', -5, 10, '10.00'], ['-3', -1, 0, '-3'], ['-3', 1, 0, '-2'], ['0', 1, 0, '1'], ['0', -1, undefined, '-1'], ['-1', -1, -2, '-2'], ['-2', -1, -2, '-2'],
];
for (const [name, sum] of builds) {
  test(`${name} stops a lowering press at the lowest figure declared`, () => {
    for (const [from, by, min, want] of FLOOR) assert.equal(sum(from, by, min), want, `${JSON.stringify(from)} by ${by}, min ${min}`);
  });
}

test('a number box keeps two written decimals inside its limits', () => {
  for (const within of [figureWithin, page.figureWithin, builtPage.figureWithin]) {
    for (const [text, min, max, want] of [
      ['12.50', undefined, undefined, '12.50'], ['13.50', 0, 10, '10.00'], ['-1.50', 0, 10, '0.00'], ['12.50', 0, 10.125, '10.125'],
      ['12.5', undefined, undefined, '12.5'], ['3.0', undefined, undefined, '3'], ['11', null, 10, '10'], ['1.250', null, null, '1.25'], ['07', null, null, '7'],
    ]) assert.equal(within(text, min, max), want, `${text} in ${min} to ${max}`);
  }
});

test('a figure typed in a field that airs keeps every decimal typed (#5426)', () => {
  const [plain, counted, time] = [{}, { counted: true }, { time: true }];
  for (const [text, typed, want, min, max] of [
    ['20.0', plain, '20.0'], ['58.320', plain, '58.320'], ['0.1234567890123456789012345', plain, '0.1234567890123456789012345'], ['20.0', plain, '20.0', 0, 20],
    // A limit moved it, so it was not typed.
    ['11.0', plain, '10', 0, 10], ['13.50', plain, '10.00', 0, 10],
    // As before: no decimals, a sign, an exponent, zeros in front.
    ['07', plain, '7'], ['-0', plain, '0'], ['1e3', plain, '1000'], ['1.50e1', plain, '15'], ['5.', plain, '5'],
    ['007.50', plain, '7.50'], ['07.25', plain, '7.25'], ['.50', plain, '0.50'], ['+1.50', plain, '1.50'], ['-0.00', plain, '0.00'], ['-2.0', plain, '-2.0'],
    // A point before three decimals is a thousands mark to a design's own sums.
    ['20.0', counted, '20.0'], ['12.50', counted, '12.50'], ['12.500', counted, '12.5'], ['3.000', counted, '3'], ['12.345', counted, '12.345'],
    // Only a field drawn as a time keeps the zero in front.
    ['09.05', time, '09.05'], ['09.05', plain, '9.05'], ['09.5', time, '9.5'], ['09.75', time, '9.75'], ['-09.05', time, '-9.05'], ['21.10', time, '21.10'],
  ]) assert.equal(figureWithin(text, min, max, typed), want, `${text} typed in ${JSON.stringify(typed)}`);
});

test('a press on shared data stops there too', () => {
  assert.deepEqual(foldPresses({ a: 0, b: '1' }, [{ path: 'a', by: -1, min: 0 }, { path: 'b', by: -1, min: 0 }, { path: 'b', by: -1, min: 0 }]), { a: 0, b: '0' });
});

test('presses add up: ten of 0.1 make 1, and as many back make 0', () => {
  let v = '0';
  for (let i = 0; i < 10; i++) v = mod.adjustedValue(v, 0.1);
  assert.equal(v, '1');
  for (let i = 0; i < 10; i++) v = mod.adjustedValue(v, -0.1);
  assert.equal(v, '0');
});

test('a press on shared data keeps the half point and the type of the value', () => {
  assert.deepEqual(foldPresses({ a: 2.5, b: '2.5', c: '2,5' }, ['a', 'b', 'c'].map((path) => ({ path, by: 1 }))), { a: 3.5, b: '3.5', c: '3.5' });
});

test('a press on shared data is counted as the database counts it', () => {
  // The cases that migration 0211 checks the database's own sum with, before it is applied.
  const sql = readFileSync(join(root, 'supabase/migrations/0211_two_decimals_kept.sql'), 'utf8');
  const rows = [...sql.matchAll(/^ +\('([^']*)'(?:::jsonb)?, +'(\{"by"[^']*\})'(?:::jsonb)?, +'([^']*)'(?:::jsonb)?\),?$/gm)].map((m) => m.slice(1).map((json) => JSON.parse(json)));
  assert.equal(rows.length, 28);
  for (const [from, press, want] of rows) assert.deepEqual(foldPresses({ a: from }, [{ path: 'a', ...press }]), { a: want }, `${JSON.stringify(from)} pressed with ${JSON.stringify(press)}`);
  assert.deepEqual(foldPresses({ a: '12.50' }, [1, 1, -2].map((by) => ({ path: 'a', by }))), { a: '12.50' });
});

test('no surface has a sum of its own', () => {
  for (const file of ['src/control/controlPanelHtml.ts', 'src/control/productionControllerHtml.ts']) {
    const page = readFileSync(join(root, file), 'utf8');
    assert.equal(page.split('${ADJUSTED_VALUE_PAGE_JS}').length, 2, `${file} carries the function once`);
    assert.match(page, /adjustedValue\((state\[ak\]|baseOf\(ak\)|from), adjust\[ak\], \(e\.min \|\| \{\}\)\[ak\]\)/, `${file}: an event's adjust`);
    assert.doesNotMatch(page, /\+ (adjust\[|dir \* )/, `${file}: a sum outside adjustedValue`);
  }
});
