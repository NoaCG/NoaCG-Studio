// guards: src/control/actionButtons.ts, src/control/controlModel.ts, src/components/home/CueActions.tsx, src/control/productionControllerHtml.ts, src/control/controlWords.ts
//
// ONE ⚡ BUTTON MODEL (#1727 item 1): the production page (home/CueActions.tsx `actionButtonFor`)
// and the exported controller (productionControllerHtml.ts) draw a graphic's ⚡ buttons and pick
// groups from `createActionButtons`, so an operator using both side by side sees the same hover,
// the same greying and the same pick options. The same cue states run three times over: on the
// module the production page imports, on the source the controller carries
// (`ACTION_BUTTONS_PAGE_JS`, evaluated in a context with nothing but the language's own globals),
// and on that source as the production build emits it (Vite's own rolldown, target es2017,
// minified). The controller's drawing of it is e2e/production-controls.spec.ts (the pinned block
// in the exported controller).

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './lib/tsResolve.mjs';

const mod = await import('../src/control/actionButtons.ts');
const { eventOpeners, openerOf } = await import('../src/control/controlModel.ts');

/** The page script as the controller declares it: the made model, read out of a bare context. */
const fromPageJs = (js) => {
  const context = vm.createContext({});
  vm.runInContext(js, context);
  return context.actionButtons;
};

/** The module as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'action-buttons-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/control/actionButtons.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'action-buttons.mjs' });
    await bundle.close();
    return await import(pathToFileURL(join(out, 'action-buttons.mjs')).href);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const emitted = await built();

const builds = [
  ['the module', mod.actionButtons],
  ['the page script', fromPageJs(mod.ACTION_BUTTONS_PAGE_JS)],
  ['the built page script', fromPageJs(emitted.ACTION_BUTTONS_PAGE_JS)],
];

test('the press a greyed button waits for is read off the graphic, and only when it is one press', () => {
  const pack = (name) => JSON.parse(readFileSync(new URL(`../public/packs/${name}.noacgpack.json`, import.meta.url), 'utf8')).graphics.find((g) => g.name === 'Score and clock').js;
  const soccer = eventOpeners(pack('home-ground'));
  const waits = (event, clock) => openerOf(soccer, event, { groups: { main: 'onair', clock } });
  for (const event of ['halfTime', 'secondHalf', 'fullTime', 'extraTime', 'extraSecond']) assert.equal(waits(event, 'running'), 'clockStop', event);
  // Two presses away, already open, its own opposite, or nothing known yet: none is named.
  assert.equal(waits('halfTime', 'armed'), undefined);
  assert.equal(waits('halfTime', 'stopped'), undefined);
  assert.equal(waits('clockStop', 'stopped'), undefined);
  assert.equal(waits('goal1', 'running'), undefined);
  assert.equal(openerOf(soccer, 'halfTime', null), undefined);
  const basketball = eventOpeners(pack('full-court'));
  assert.equal(openerOf(basketball, 'halfTime', { groups: { clock: 'running' } }), 'clockStop');
  // At the break only Undo break leads on, and it would take HT off the air.
  assert.deepEqual(Object.values(basketball).filter((groups) => 'break' in groups.clock), []);
  assert.deepEqual(eventOpeners(''), {});
});

test('the built module carries the same page script, minified', () => {
  assert.match(emitted.ACTION_BUTTONS_PAGE_JS, /^var actionButtons = \(/);
});

const labels = { f1: 'Score A', f2: 'Score B', f3: 'Guess', f4: 'Letters', f9: 'Answer' };
/** A cue state as a page knows it. */
const state = (over = {}) => ({
  live: true,
  legal: () => true,
  labelOf: (key) => labels[key],
  aired: { f9: 'B' },
  airLabel: 'Final',
  ...over,
});
const goal = { event: 'goalA', label: 'Goal A', adjust: { f1: 1 } };
const pick = { field: 'f9', options: [{ label: 'A', value: 'A' }, { label: 'B', value: 'B' }] };
const select = { event: 'select', label: 'Select', payload: ['f9'], section: 'Quiz' };
/** The fields a test reads off a model: plain data, compared across realms. */
const plain = (m) => JSON.parse(JSON.stringify(m));

for (const [name, model] of builds) {
  test(`${name}: a button's hover and greying follow the cue state, in the operator's words`, () => {
    const at = (button, over, section, label = button.label) => plain(model.buttonFor({ button, label, named: false }, section, state(over)));
    assert.deepEqual(at(goal), {
      event: 'goalA',
      label: 'Goal A',
      title: 'Fires Goal A on the live graphic and moves Score A +1 with it.',
      disabled: false,
      showing: false,
      destructive: false,
      named: false,
      options: null,
    });
    // The button already says how much, and the heading over it names it.
    assert.equal(at(goal, {}, 'Home', '+1').title, 'Fires Home +1 on the live graphic and moves Score A with it.');
    assert.deepEqual(
      [at(goal, { live: false }).title, at(goal, { live: false }).disabled],
      ['The graphic is not on air. Take the cue first.', true],
    );
    assert.deepEqual(
      [at(goal, { legal: () => false }).title, at(goal, { legal: () => false }).disabled],
      ['Goal A does nothing from where the graphic is now, so it is greyed out', true],
    );
    // The one press that opens the way is named (#5023), never on a button that can be pressed.
    const waits = { first: (e) => (e === 'goalA' ? 'Stop clock' : undefined) };
    assert.equal(at(goal, { legal: () => false, ...waits }).title, 'Press Stop clock first. Goal A waits for it.');
    assert.equal(at(select, { legal: () => false, ...waits }).title, 'Select does nothing from where the graphic is now, so it is greyed out');
    assert.equal(at(goal, waits).title, at(goal).title);
    assert.equal(at(goal, { live: false, legal: () => false, ...waits }).title, 'The graphic is not on air. Take the cue first.');
    // Off air but pressable (the controller's editor, #2117): enabled, worded as a press.
    assert.deepEqual([at(goal, { live: false, offAir: true }).disabled, at(goal, { live: false, offAir: true }).title], [false, at(goal).title]);
    const shown = at(select, { showing: (e) => e === 'select' });
    assert.deepEqual([shown.showing, shown.title, shown.disabled], [true, 'Select is on air now', false]);
    assert.equal(at(select, { showing: () => true, live: false }).showing, false, 'nothing is marked off air');
    assert.equal(at(select).title, "Fires Select on the live graphic, carrying this cue's Answer.");
    assert.equal(at({ event: 'x', label: 'X', payload: ['f77'] }).title, "Fires X on the live graphic, carrying this cue's f77.");
    assert.equal(at({ event: 'reset', label: 'Reset', set: { f1: '0', f16: 'x' } }).title, 'Fires Reset on the live graphic and moves Score A to 0 with it.');
    assert.equal(at({ event: 'reveal', label: 'Reveal', set: { f16: 'revealed' } }).title, 'Fires Reveal on the live graphic.');
    assert.equal(
      at({ event: 'r', label: 'Reveal', add: { f4: 'f3' }, remove: { f4: 'f99' } }).title,
      'Fires Reveal on the live graphic and moves Guess into Letters, a line out of Letters with it.',
    );
    assert.equal(
      at({ event: 'go', label: 'Go', typed: true }).title,
      'Fires Go on the live graphic with Final’s arguments. The graphic decides whether it takes it.',
    );
    assert.equal(at({ event: 'go', label: 'Go', typed: true }, { airLabel: undefined }).title, 'Fires Go on the live graphic with its cue’s arguments. The graphic decides whether it takes it.');
    assert.equal(at({ event: 'out', label: 'Out', destructive: true }).destructive, true);
  });

  test(`${name}: a pick's options read the aired option, and each press sets its field`, () => {
    const at = (over) => plain(model.buttonFor({ button: select, label: 'Answer', named: false, options: pick }, 'Quiz', state(over)));
    const live = at();
    assert.deepEqual(live.options, [
      { label: 'A', value: 'A', title: 'Fires Quiz Answer on the live graphic with A.', disabled: false, active: false, button: { event: 'select', label: 'Select', section: 'Quiz', set: { f9: 'A' } } },
      { label: 'B', value: 'B', title: 'Fires Quiz Answer on the live graphic with B.', disabled: false, active: true, button: { event: 'select', label: 'Select', section: 'Quiz', set: { f9: 'B' } } },
    ]);
    const off = at({ live: false, aired: null });
    assert.deepEqual(
      off.options.map((o) => [o.disabled, o.active, o.title]),
      [
        [true, false, 'The graphic is not on air. Take the cue first.'],
        [true, false, 'The graphic is not on air. Take the cue first.'],
      ],
    );
    // A set already on the declaration keeps its place and takes the option.
    assert.deepEqual(Object.keys(model.pickButton({ event: 'e', set: { f1: '0' }, label: 'E' }, pick, 'A')), ['event', 'set', 'label']);
  });

  test(`${name}: the words a press moves, as every hint reads them`, () => {
    assert.equal(model.adjustWords({ adjust: { f1: -1, f2: 2 } }, (k) => labels[k]), 'Score A -1, Score B +2');
    assert.equal(model.adjustWords({ adjust: { f1: 1 } }, (k) => labels[k], { delta: false }), 'Score A');
    assert.equal(model.adjustWords({ set: { f1: '' } }, (k) => labels[k]), 'Score A to (empty)');
    assert.equal(model.adjustWords({ add: { f99: 'f3' } }, (k) => labels[k]), '');
  });
}

test('the exported controller carries the model the production page uses', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/control/productionControllerHtml.ts', import.meta.url)), 'utf8');
  assert.match(source, /\$\{ACTION_BUTTONS_PAGE_JS\}/);
  assert.match(source, /actionButtons\.buttonFor\(/);
});
