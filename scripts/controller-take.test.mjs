// guards: src/control/takeTurned.ts, src/control/takeBounce.ts
//
// THE EXPORTED CONTROLLER CARRIES THE TAKE BUTTON'S RULES AS SOURCE (#4915): `takeTurned`, `turnedNote`,
// `endsCard` and `takeBounce` must run in a bare context, from the module and from what the production
// build emits, where a constant outside them has another name or is gone. The rules themselves are
// scripts/verb-dispatch.test.mjs; the page's presses are e2e/local-relay.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url);
const turnedModule = await import('../src/control/takeTurned.ts');
const bounceModule = await import('../src/control/takeBounce.ts');

/** One module as the production build emits it: Vite's own rolldown, minified. */
async function built(file) {
  const fromVite = createRequire(createRequire(fileURLToPath(new URL('package.json', root))).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const bundle = await rolldown({ input: fileURLToPath(new URL(file, root)), transform: { target: 'es2017' } });
  const { output } = await bundle.generate({ format: 'es', minify: true });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
}
const page = (...sources) => {
  const context = vm.createContext({});
  for (const source of sources) vm.runInContext(source, context);
  return context;
};
const pages = [
  ['the page script', page(turnedModule.TAKE_TURNED_PAGE_JS, bounceModule.TAKE_BOUNCE_PAGE_JS)],
  ['the built page script', page((await built('src/control/takeTurned.ts')).TAKE_TURNED_PAGE_JS, (await built('src/control/takeBounce.ts')).TAKE_BOUNCE_PAGE_JS)],
];

for (const [name, js] of pages) {
  test(`${name}: holds, explains and lets own presses through`, () => {
    let now = 1000;
    const turned = js.takeTurned(() => now, { hold: 700, own: 1000, ownEnd: 4000 });
    turned.drew('c1', 'off');
    turned.drew('c1', 'on');
    assert.equal(turned.held('c1', 1699), 'on');
    assert.equal(turned.held('c1', 1700), null);
    assert.match(js.turnedNote('Guest', 'on'), /^Guest had just gone on air/);
    turned.asked('off');
    now = 1500;
    turned.drew('c1', 'off');
    assert.equal(turned.held('c1', 1500), null);
    turned.asked('on');
    turned.drew('c1', 'on');
    turned.ended();
    now = 4000;
    turned.drew('c1', 'off');
    assert.equal(turned.held('c1', 4000), null);
    turned.drew('F', '{"kind":"take","cueId":"a","off":["b"]}');
    turned.drew('F', '{"kind":"take","cueId":"a","off":[]}');
    assert.equal(turned.held('F', 4000), null);
  });

  test(`${name}: the second click of a double click`, () => {
    let now = 0;
    const bounce = js.takeBounce(() => now, 400);
    bounce.took('c1');
    now = 399;
    assert.deepEqual([bounce.justTook('c1'), bounce.justTook('c2')], [true, false]);
    now = 400;
    assert.equal(bounce.justTook('c1'), false);
  });

  test(`${name}: which press ends a card`, () => {
    const arrow = (from, to, event, trigger = 'operator') => ({ from, to, event, trigger });
    const main = {
      initial: 'off',
      defaultPath: ['off', 'in', 'out'],
      transitions: [arrow('in', 'out', 'clear'), arrow('in', 'aside', 'more'), arrow('aside', 'off', 'next'), arrow('in', 'out', 'late', 'timer'), arrow('aside', 'in', 'back')],
    };
    const ends = (cur, event) => js.endsCard(main, cur, event);
    assert.deepEqual([ends('in', 'clear'), ends('in', null), ends('aside', null)], [true, true, true]);
    assert.deepEqual([ends('in', 'more'), ends('in', 'late'), ends('aside', 'back'), ends('off', 'clear'), ends(undefined, 'clear')], [false, false, false, false, false]);
    // Next walks to the next step, whatever arrow to the exit another press has.
    const steps = { ...main, defaultPath: ['off', 'in', 'more', 'out'] };
    assert.equal(js.endsCard(steps, 'in', null), false);
  });
}
