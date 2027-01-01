// gate: factory
// needs: browser
// guards: src/model/editorOrganization.ts, src/model/cssVars.ts, src/model/packets.ts, src/model/brandApplication.ts, src/blocks/edit.ts, src/blocks/assetOps.ts, src/blocks/editorImages.ts, src/blocks/artworkLayers.ts, src/templates/importedDesign/svg.ts
//
// WHAT SOMEBODY TYPED IS SAVED AS TYPED (issue #5333). `String.replace` reads "$'", "$&", "$`" and
// "$$" in a replacement string as patterns, so a folder named "Prices $$" was saved as "Prices $".
// Each edit below runs with a plain word and then with the text in its place: the word swapped for
// the text must give the second graphic, so the rest of its source is held too.
// The edits parse html with `DOMParser`, so they run in one blank Chromium page.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { wizardBrowserScript } from './wizard-load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = ['model/editorOrganization', 'model/cssVars', 'model/packets', 'model/brandApplication', 'blocks/edit', 'blocks/assetOps', 'blocks/editorImages', 'blocks/artworkLayers', 'templates/importedDesign/svg', 'templates/catalog'];

test('a typed name or value with a dollar sign is saved as typed', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'noacg-as-typed-'));
  let content;
  try {
    const entry = path.join(folder, 'entry.ts');
    writeFileSync(entry, MODULES.map((m, i) => `export * as m${i} from ${JSON.stringify(path.join(root, 'src', `${m}.ts`))};`).join('\n'));
    content = await wizardBrowserScript(entry, 'NOACG_EDITS');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content });
    const { checked, wrong } = await page.evaluate(() => {
      const N = Object.assign({}, ...Object.values(window.NOACG_EDITS));
      const WORD = 'PLAINWORD';
      const TEXTS = ['$$', '$&', "$'", '$`', "$$'", '$1', '$2', 'US$5', '$<name>'];
      const FILE = TEXTS.filter((t) => !/[<'&]/.test(t));
      const html = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const attr = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      const json = (t) => t.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
      const as = (t) => t;
      const pixel = 'data:image/png;base64,cmVk';
      const lower = N.variantById('lt01').create({});
      const art = { ...lower, css: '#a { color: red; }', js: '', fields: [], layers: [], assets: [], html: '<!DOCTYPE html><html><head></head><body><div id="graphic"><img id="a" data-gfx src="images/a.png"><img id="b" data-gfx></div></body></html>' };
      const organized = (name) => ({ version: 1, folders: [{ id: 'folder:1', name, scope: null, parent: null, members: ['#a'] }], bins: [] });
      const layout = [{ el: 'f0', h: 'left', v: 'top' }];
      const brand = (family, tokens) => ({ styleTag: 'minimal', palette: { id: 'custom', name: 'x', accent: '#111111', text: '#222222', textDim: '#333333', panel: '#444444' }, fontId: null, customFont: { family, format: 'woff2', asset: { path: 'fonts/x.woff2', data: pixel } }, tokens });
      const logoDesign = { ...art, fields: [{ field: 'f5', ftype: 'filelist', title: 'Logo', value: '' }], html: art.html.replace('id="b"', 'id="f5" class="x-logo" src="" style="display: none"') };
      const CASES = {
        'folder name': [(t) => N.writeOrganization(N.writeOrganization(art, organized('Before')), organized(t)).html, json],
        'style value': [(t) => N.setCssVariable(':root { --a: 1; --b: 2; }', 'a', t), as],
        'picture, source present': [(t) => { const p = `images/${t}.png`; return N.replaceGraphicImage({ ...art, assets: [{ path: p, data: pixel }] }, '#a', p).html; }, attr],
        'picture, source missing': [(t) => { const p = `images/${t}.png`; return N.replaceGraphicImage({ ...art, assets: [{ path: p, data: pixel }] }, '#b', p).html; }, attr],
        'block markup': [(t) => N.insertGraphicHtml(art.html, `<p>${t}</p>`), as],
        'line of script': [(t) => N.insertIntoFunction('function play() {\n}', 'play', `say("${t}");`), as],
        'new line title': [(t) => { const { template } = N.addCatalogLine(lower, { title: t, ftype: 'textfield' }); return /<span id="f\d+"[^>]*>([^<]*)<\/span>\s*<\/div>(?![\s\S]*-mask)/.exec(template.html)[1]; }, html],
        'renamed file': [(t) => { const { template } = N.moveAsset({ ...art, assets: [{ path: 'images/a.png', data: pixel }] }, 'images/a.png', `images/${t}.png`); return template.html; }, as],
        // A design tool writes the layer's typed name as the id of a shape inside it.
        'layer name in a duplicate': [(t) => { const made = N.changeArtworkLayer({ ...art, css: `#${t} { color: red; }`, html: art.html.replace('<img id="a"', () => `<svg id="s" data-gfx><rect id="${t}"/></svg><img id="a"`) }, '#s', 'duplicate'); return made.template.html + made.template.css; }, as, FILE],
        'aligned line title': [(t) => N.withLayoutLines(N.withLayoutLines('before\nvar NOACG_LAYOUT = {\n  rules: [\n    { el: \'x\' }\n  ]\n};\nafter', layout, () => 'Before'), [{ el: 'f1', h: 'left', v: 'top' }], () => t), as],
        'imported font name': [(t) => N.applyLookToTemplate(lower, brand(t)).css, as],
        'logo file': [(t) => N.withBrandLogo(logoDesign, { path: `images/${t}.png`, data: pixel }).html, as, FILE],
      };
      const wrong = [];
      for (const [name, [edit, written, texts = TEXTS]] of Object.entries(CASES)) {
        try {
          const plain = edit(WORD);
          if (!plain.includes(WORD)) { wrong.push(`${name}: the word is not in the graphic`); continue; }
          for (const text of texts) {
            let got;
            try { got = edit(text); } catch (error) { got = String(error); }
            if (got !== plain.split(WORD).join(written(text))) wrong.push(`${name}: ${text}`);
          }
        } catch (error) { wrong.push(`${name}: ${error}`); }
      }
      return { checked: Object.keys(CASES).length, wrong };
    });
    assert.deepEqual(wrong, []);
    assert.equal(checked, 12);
  } finally {
    await browser.close();
  }
});
