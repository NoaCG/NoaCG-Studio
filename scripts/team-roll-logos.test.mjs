// gate: factory
// needs: browser
// guards: src/templates/endCredits/cr14.ts, src/templates/endCredits/shared.ts, src/components/wizard/draft/core.ts
//
// TEAM ROLL OPENS AND CLOSES ON TWO DIFFERENT PICTURES, and has no year line.
//
// A production's roll starts on the show's logo and ends on the production company's. The first
// version wrote the wizard's one picture into BOTH logo fields, so the operator's dropdown could
// only ever offer that one picture (docs/work-specs/team-roll/spec.md, revision 2026-12-02).
// `variant.create()` parses its html with `DOMParser`, so this runs in one blank Chromium page
// (the catalog-line-gate.test.mjs pattern).
//
//   node --test scripts/team-roll-logos.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { wizardBrowserScript as browserScript } from './wizard-load.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (relative) => path.join(projectRoot, 'src', relative);

test('Team Roll takes a show logo and a closing logo, and no year', async () => {
  const scripts = await Promise.all([
    browserScript(src('templates/catalog.ts'), 'NOACG_CATALOG'),
    browserScript(src('components/wizard/draft/core.ts'), 'NOACG_DRAFT'),
  ]);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const content of scripts) await page.addScriptTag({ content });
    const r = await page.evaluate(() => {
      const { variantById } = window.NOACG_CATALOG;
      const { initialDraft, mergeDraft, draftToOptions } = window.NOACG_DRAFT;
      const SHOW = { path: 'images/show.png', data: 'data:image/png;base64,AA==' };
      const COMPANY = { path: 'images/company.png', data: 'data:image/png;base64,AA==' };
      const fieldsOf = (t) => t.fields.map((f) => [f.field, f.title, f.value]);
      const cr14 = variantById('cr14');
      const cr01 = variantById('cr01');
      // What the wizard's two uploads leave in the draft, through the wizard's own mapping.
      const both = mergeDraft(initialDraft(), {
        importedImages: [SHOW, COMPANY], logoAssetPath: SHOW.path, endLogoAssetPath: COMPANY.path, logoEnabled: true,
      });
      const two = cr14.create(draftToOptions(cr14, both));
      const one = cr14.create(draftToOptions(cr14, mergeDraft(initialDraft(), {
        importedImages: [SHOW], logoAssetPath: SHOW.path, logoEnabled: true,
      })));
      const classic = cr01.create(draftToOptions(cr01, both));
      return {
        two: fieldsOf(two).filter(([id]) => id !== 'f0'),
        twoHolders: [/id="f1"/.test(two.html), (two.html.match(/<div id="f2" class="noacg-data-source">([^<]*)</) ?? [])[1], (two.html.match(/<div id="f3" class="noacg-data-source">([^<]*)</) ?? [])[1]],
        readsYear: two.js.includes("getElementById('f1')"),
        assets: two.assets.map((a) => a.path).sort(),
        oneEnd: fieldsOf(one).find(([id]) => id === 'f2')[2],
        classic: fieldsOf(classic).filter(([id]) => id !== 'f0').map(([id, title, value]) => [id, title, id === 'f1' ? '' : value]),
      };
    });
    assert.deepEqual(r.two, [
      ['f2', 'End logo', 'images/company.png'],
      ['f3', 'Start logo', 'images/show.png'],
      ['f4', 'Scroll speed (%)', '100'],
    ], 'the show logo opens, the company logo closes, no year, and the speed keeps f4');
    assert.deepEqual(r.twoHolders, [false, 'images/company.png', 'images/show.png']);
    assert.equal(r.readsYear, false, 'the runtime never reads a year');
    assert.deepEqual(r.assets, ['images/company.png', 'images/show.png'], 'both pictures travel with the graphic');
    assert.equal(r.oneEnd, '', 'an unpicked closing logo is not taken from the opening one');
    assert.deepEqual(r.classic, [
      ['f1', 'Year / copyright', ''],
      ['f2', 'Logo', 'images/show.png'],
      ['f3', 'Scroll speed (%)', '100'],
    ], 'a single-logo design keeps its year, its one logo and its ids');
  } finally {
    await browser.close();
  }
});
