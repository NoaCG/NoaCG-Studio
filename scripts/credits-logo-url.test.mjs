// gate: factory
// needs: browser
// guards: src/templates/endCredits/shared.ts, src/model/graphicSourceContract.ts
//
// A credit roll builds its logo into an HTML string, `<img src="...">`, from the picture fields
// (the closing mark f2 and, on a design that has one, the opening mark). Escaping keeps a quote
// from breaking out of the attribute, but only pictureAddress() keeps a javascript: URL or a data:
// document out of the src. This runs every credits design through the real composer, feeds a
// hostile address into each picture field, and holds the drawn marks to picture addresses only.
// A normal path still draws.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';

const SPECS = [
  { entry: fileURLToPath(new URL('../src/templates/catalog.ts', import.meta.url)), globalName: 'NOACG_CATALOG' },
  { entry: fileURLToPath(new URL('../src/preview/composeDocument.ts', import.meta.url)), globalName: 'NOACG_COMPOSE' },
];

const HOSTILE = 'javascript:alert(1)';
const PICTURE = 'images/logo.png';

const runs = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  return page.evaluate(async ({ hostile, picture }) => {
    const out = [];
    const variants = Object.values(window.NOACG_CATALOG.CATALOG).flat().filter(Boolean);
    for (const v of variants) {
      const template = v.create({});
      if (!/function rebuildCredits\(/.test(template.js)) continue;
      const pictures = (template.fields || []).filter((f) => f.ftype === 'filelist').map((f) => f.field);
      if (!pictures.length) continue;
      const w = await window.__mountDesign(template);
      const marks = () => [...w.document.querySelectorAll('#credits-track img')].map((img) => img.getAttribute('src'));
      const data = {};
      for (const f of template.fields) if (f.field && f.value !== undefined) data[f.field] = String(f.value);
      w.update(JSON.stringify({ ...data, ...Object.fromEntries(pictures.map((p) => [p, hostile])) }));
      const hostileMarks = marks();
      w.update(JSON.stringify({ ...data, ...Object.fromEntries(pictures.map((p) => [p, picture])) }));
      out.push({ id: v.id, pictures, hostileMarks, pictureMarks: marks() });
    }
    document.getElementById('fx')?.remove();
    return out;
  }, { hostile: HOSTILE, picture: PICTURE });
});

test('every credits design with a logo field is swept', () => {
  assert.ok(runs.length >= 10, `only ${runs.length} credits designs with a picture field were found`);
  assert.ok(runs.some((r) => r.pictures.length > 1), 'no design with an opening mark was swept');
});

for (const run of runs) {
  test(`${run.id}: a javascript: logo is not drawn, a picture path is`, () => {
    assert.deepEqual(run.hostileMarks.filter((src) => /script:/i.test(src ?? '')), [], 'a script URL reached an <img src>');
    assert.equal(run.pictureMarks.filter((src) => src === PICTURE).length, run.pictures.length,
      `each of ${run.pictures.join(', ')} draws ${PICTURE}: got ${JSON.stringify(run.pictureMarks)}`);
  });
}
