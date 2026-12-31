// guards: src/control/heldEnter.ts
//
// ENTER HELD ON A BUTTON IS ONE PRESS (#4988), from the module and as the production build emits it for the
// exported pages, in a bare context. The presses themselves are e2e/production-controls.spec.ts,
// e2e/local-relay.spec.ts and e2e/control.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url);
const file = fileURLToPath(new URL('src/control/heldEnter.ts', root));

/** The module as the production build emits it: Vite's own rolldown, minified. */
async function built() {
  const fromVite = createRequire(createRequire(fileURLToPath(new URL('package.json', root))).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const bundle = await rolldown({ input: file, transform: { target: 'es2017' } });
  const { output } = await bundle.generate({ format: 'es', minify: true });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
}

for (const [name, js] of [['the page script', await import('../src/control/heldEnter.ts')], ['the built page script', await built()]]) {
  test(`${name}: cancels only a repeat of Enter on a button that may not run on`, () => {
    let listener = null;
    const window = { addEventListener: (type, run, capture) => { listener = { type, run, capture }; } };
    vm.runInContext(js.HELD_ENTER_PAGE_JS, vm.createContext({ window }));
    assert.equal(listener.type, 'keydown');
    assert.equal(listener.capture, true);
    /** What a key on an element inside `inside` (selectors) comes to. Only preventDefault may be called. */
    const cancelled = (key, repeat, ...inside) => {
      let did = false;
      listener.run({ key, repeat, target: inside.length === 0 ? {} : { closest: (sel) => (inside.includes(sel) ? {} : null) }, preventDefault: () => { did = true; } });
      return did;
    };
    assert.equal(cancelled('Enter', true, 'button'), true);
    assert.equal(cancelled('Enter', false, 'button'), false, 'a new press counts');
    assert.equal(cancelled(' ', true, 'button'), false, 'SPACE has its own rule');
    assert.equal(cancelled('Enter', true, 'input'), false, 'a text box keeps its repeats');
    assert.equal(cancelled('Enter', true), false, 'the document itself');
    assert.equal(cancelled('Enter', true, 'button', '[data-held-runs]'), false, 'a stepper of a value being set runs on');
  });
}

test('it goes with the page that installed it', async () => {
  const { dropHeldEnter } = await import('../src/control/heldEnter.ts');
  const on = new Set();
  const stop = dropHeldEnter({ addEventListener: (_, run) => on.add(run), removeEventListener: (_, run, capture) => capture && on.delete(run) });
  assert.equal(on.size, 1);
  stop();
  assert.equal(on.size, 0);
});
