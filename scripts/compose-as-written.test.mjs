// guards: src/preview/composeDocument.ts, src/render/composeRenderDocument.ts, src/export/selfContained.ts, src/video/hyperframes/compose.ts, src/assets/assetUtils.ts
//
// A GRAPHIC'S TEXT REACHES THE COMPOSED PAGE AS WRITTEN (issue #5328). `String.replace` reads
// "$'", "$&", "$`" and "$$" in a replacement string as patterns, so a script with '$' + n got
// the rest of the page put in its middle and never ran. Each page below is composed twice: with a plain
// word, and with the text in its place. The word swapped for the text must give the second page,
// which also holds the place of every insertion.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadWizardModule } from './wizard-load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (entry) => loadWizardModule(path.join(root, entry));
const { composeDocument } = await load('src/preview/composeDocument.ts');
const { composeRenderDocument } = await load('src/render/composeRenderDocument.ts');
const { composeSelfContainedHtml } = await load('src/export/selfContained.ts');
const { composeHyperframesDocument } = await load('src/video/hyperframes/compose.ts');
const { inlineAssetRefs } = await load('src/assets/assetUtils.ts');
const { createBlankTemplate } = await load('src/templates/blank.ts');

const WORD = 'PLAINWORD';
const TEXTS = ["$'", '$&', '$`', '$$', '$&$&', "$$'", '$1', '$5', '$<name>'];
const SCRIPT_TAG = '<script src="js/template.js"></script>';
const box = '<div id="f0">Text</div>';
const PAGES = {
  'script in the head': `<!DOCTYPE html><html><head><title>A</title>${SCRIPT_TAG}</head><body>${box}</body></html>`,
  'script at the end': `<!DOCTYPE html><html><head><title>A</title></head><body>${box}${SCRIPT_TAG}</body></html>`,
  'no head or body tags': box,
};
const graphic = (html, { js = '', css = '' }) => ({
  ...createBlankTemplate(), html, assets: [],
  js: `function play() {}\nvar said = ${JSON.stringify(js)};`,
  css: `#f0 { color: red; } /* ${css} */`,
});

/** compose(text) must be compose(WORD) with the word swapped. */
async function asWritten(label, compose, encode = (t) => t, texts = TEXTS) {
  const plain = await compose(WORD);
  assert.ok(plain.includes(WORD), `${label}: the text is in the page`);
  for (const text of texts) assert.equal(await compose(text) === plain.split(WORD).join(encode(text)), true, `${label}: ${text}`);
}
const inString = (t) => JSON.stringify(t).slice(1, -1);

for (const [name, html] of Object.entries(PAGES)) {
  test(`preview, output page and bench: ${name}`, async () => {
    for (const [mode, options] of Object.entries({ output: { sound: 'program' }, live: { liveControl: true }, settled: { settleWithData: '{"f0":"x"}' }, bench: { scriptInPlace: true } })) {
      await asWritten(`${mode} script`, (t) => composeDocument(graphic(html, { js: t }), options), inString, [...TEXTS, '</body></head>']);
      await asWritten(`${mode} stylesheet`, (t) => composeDocument(graphic(html, { css: t }), options));
    }
    await asWritten('sample values', (t) => composeDocument(graphic(html, {}), { settleWithData: t }), inString);
  });

  test(`video render and single file: ${name}`, async () => {
    for (const compose of [composeRenderDocument, composeSelfContainedHtml]) {
      await asWritten(`${compose.name} script`, (t) => compose(graphic(html, { js: t })), inString);
      await asWritten(`${compose.name} stylesheet`, (t) => compose(graphic(html, { css: t })));
    }
  });
}

test('the video editor\'s values, in the preview and in the final render', async (t) => {
  const before = globalThis.DOMParser;
  t.after(() => { globalThis.DOMParser = before; });
  globalThis.DOMParser = class { parseFromString() { throw new Error('no DOM in Node'); } };
  const settings = { fps: 50, durationInFrames: 100 };
  for (const mode of ['preview', 'render']) {
    await asWritten(mode, (v) => composeHyperframesDocument(PAGES['script at the end'], { mode, assets: [], settings, values: { title: v } }), (v) => inString(v).replace(/</g, '\\u003c'));
  }
});

test('file data', async () => {
  await asWritten('a data URL', (v) => inlineAssetRefs('a { background: url("images/a.png"); }', [{ path: 'images/a.png', data: `data:image/png;base64,${v}` }]));
});
