// gate: factory
// needs: browser
// guards: cli/src/motionHint.ts, cli/src/preview/motion.ts, src/templates/**
//
// THE HINT ABOUT CHEAP-LOOKING MOVEMENT DOES NOT NAG ABOUT OUR OWN DESIGNS.
// `noacg validate` gives an agent one line when an entrance only fades, arrives as one block or
// moves at one even speed. Every catalog design was judged by eye before it was published, so a
// hint about one of them is a hint that is wrong. The one it names is the plain fade an imported
// drawing starts with, which really is only that.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const swept = await withBundledPage([
  { entry: path.join(root, 'src/templates/catalog.ts'), globalName: 'NOACG_CATALOG' },
  { entry: path.join(root, 'cli/src/motionHint.ts'), globalName: 'NOACG_HINT' },
], (page) => page.evaluate(() => Object.values(window.NOACG_CATALOG.CATALOG).flat().filter(Boolean)
  .map((v) => ({ id: v.id, hint: window.NOACG_HINT.motionHint(v.create({})) }))));

test('only the imported drawing\'s starting fade gets the hint', () => {
  assert.ok(swept.length > 400, `only ${swept.length} designs were swept`);
  assert.deepEqual(swept.filter(({ hint }) => hint).map(({ id }) => id), ['imp01']);
});
