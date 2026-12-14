// gate: factory
// needs: browser
// guards: src/model/fieldWriterUpgrade.ts, src/model/graphicSourceContract.ts, src/templates/**
//
// THE GUARDED-WRITER SWAP LEAVES A GRAPHIC MADE TODAY EXACTLY AS IT IS (issue #3285).
// upgradeFieldWriter runs in prepareOutRuntime, so it runs on every preview, save and export.
// Every catalog design already ships the guarded writer, so the swap must hand back its code
// unchanged, and every export of it is then the same bytes it was before the swap existed.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const catalogUntouched = await withBundledPage([
  { entry: path.join(root, 'src/templates/catalog.ts'), globalName: 'NOACG_CATALOG' },
  { entry: path.join(root, 'src/model/fieldWriterUpgrade.ts'), globalName: 'NOACG_UPGRADE' },
], (page) => page.evaluate(() => {
  const changed = [];
  let count = 0;
  for (const v of Object.values(window.NOACG_CATALOG.CATALOG).flat().filter(Boolean)) {
    const js = v.create({}).js;
    count++;
    if (window.NOACG_UPGRADE.upgradeFieldWriter(js) !== js) changed.push(v.id);
  }
  return { count, changed };
}));

test('the swap leaves every catalog design made today exactly as it is', () => {
  assert.ok(catalogUntouched.count > 400, `only ${catalogUntouched.count} designs were swept`);
  assert.deepEqual(catalogUntouched.changed, []);
});

