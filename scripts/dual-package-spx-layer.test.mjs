// guards: src/export/noacgPackage.ts, src/export/targets/ograf.ts, src/export/targets/ografImport.ts, src/export/targets/spxStarter.ts, src/model/importTemplate.ts, src/export/selfContained.ts, src/model/externalRefs.ts
//
// THE DUAL PACKAGE'S SPX HALF PLAYS ON ITS OWN LAYER, AS THE SPX EXPORT DOES (issue #1048).
//
// The dual NoaCG package (export/noacgPackage.ts, what the CLI and the Bridge API write) is an
// SPX template too. It declared the template's own layer, 7 for Hairline, while the SPX export of
// the same graphic declares `spxLayerFor`'s 2. SPX 1.4 Solo puts anything above 5 on layer 5, so
// every dual package landed there and two of them evicted each other (docs/SPX_ON_A_REAL_SERVER.md
// §9 and §13). The SPX half now declares the SPX layer; the NoaCG half (`v_noacg.playout`) keeps the
// template's own, and the importer restores it while the SPX half still says what was written.
//
// The writer's half (the package declares the SPX layer, the round trip through it) runs in a
// browser, because the OGraf half parses markup: e2e/spx-operator.spec.ts. This file pins the
// importer's rule in Node, on packages whose SPX half is the real SPX export's.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function load(entries) {
  const input = entries.map((e) => path.join(root, e));
  const bundle = await rolldown({ input, platform: 'neutral', external: ['jszip', 'file-saver'], plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: true });
  await bundle.close();
  const dir = mkdtempSync(path.join(tmpdir(), 'dual-package-spx-layer-'));
  for (const chunk of output) {
    let code = chunk.code ?? '';
    code = code.replace(/import \{ saveAs \} from "file-saver";/, 'const saveAs = () => {};');
    code = code.replaceAll('from "jszip"', `from ${JSON.stringify(import.meta.resolve('jszip'))}`);
    writeFileSync(path.join(dir, chunk.fileName), code);
  }
  try {
    return await Promise.all(input.map((e) => import(path.join(dir, output.find((c) => c.isEntry && c.facadeModuleId === e).fileName))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [R, I, D, S] = await load([
  'src/export/registry.ts',
  'src/model/importTemplate.ts',
  'src/model/spxDefinition.ts',
  'src/export/targets/spxStarter.ts',
]);
const spx = R.EXPORT_TARGETS.find((t) => t.id === 'spx');
const { show } = JSON.parse(readFileSync(path.join(root, 'scripts/fixtures/show-saved-before-c1a.json'), 'utf8'));
const hairline = show.graphics.find((g) => g.name === 'Hairline').template;
const written = String(S.spxLayerFor(hairline));

/** A dual-package-shaped zip: the SPX export's files (which declare `written`) plus a manifest
 *  carrying `v_noacg` and `v_spx` as noacgPackage.ts writes them; `edit` changes the html. */
async function dualZip({ playout = { playlayer: '7', webplayout: '7' }, vSpx = { playlayer: written, webplayout: written, out: 'manual' }, edit = (h) => h } = {}) {
  const zip = await spx.build(hairline, {});
  const html = 'hairline/hairline.html';
  zip.file(html, edit(await zip.file(html).async('string')));
  zip.file('hairline/hairline.ograf.json', JSON.stringify({
    name: 'Hairline', main: 'graphic.mjs',
    v_noacg: { format: 'noacg-graphic', version: 1, type: hairline.type, sourceHash: 'x', generator: 'noacg-studio', ...(playout ? { playout } : {}) },
    ...(vSpx ? { v_spx: vSpx } : {}),
  }));
  return zip.generateAsync({ type: 'arraybuffer' });
}
const imported = async (opts) => (await I.importZipTemplate('hairline.zip', await dualZip(opts))).template;
const layerOf = (t) => ({ playlayer: t.settings.playlayer, webplayout: t.settings.webplayout });
const htmlLayerOf = (t) => layerOf(D.parseDefinition(t.html));

test('the fixture is the case the issue measured', () => {
  assert.equal(hairline.settings.playlayer, '7');
  assert.notEqual(written, '7');
});

test('the importer restores the template\'s own layer, in the settings and the html\'s definition', async () => {
  const back = await imported();
  assert.deepEqual(layerOf(back), { playlayer: '7', webplayout: '7' });
  assert.deepEqual(htmlLayerOf(back), { playlayer: '7', webplayout: '7' });
});

test('a layer edited in the SPX half wins over the recorded one', async () => {
  const edit = (h) => {
    const out = h.replace(`"playlayer": "${written}"`, '"playlayer": "4"').replace(`"webplayout": "${written}"`, '"webplayout": "4"');
    assert.notEqual(out, h, 'the edit landed');
    return out;
  };
  assert.deepEqual(layerOf(await imported({ edit })), { playlayer: '4', webplayout: '4' });
});

test('without both records the SPX half\'s layer imports, as before', async () => {
  const before = { playlayer: written, webplayout: written };
  assert.deepEqual(layerOf(await imported({ playout: null })), before, 'a package written before #1048');
  assert.deepEqual(layerOf(await imported({ vSpx: null })), before, 'no record of what was written');
  assert.deepEqual(layerOf(await imported({ playout: { playlayer: 7 } })), before, 'a malformed record');
});

// The graphics of the ready productions hold only their markup. A playout program opens the file
// itself, so without a whole page around it neither the styles nor the code were ever loaded.
test('a graphic that holds only markup exports as a whole page', async () => {
  const pack = JSON.parse(readFileSync(path.join(root, 'public/packs/duel-cup.noacgpack.json'), 'utf8'));
  const { html, css, js, type } = pack.graphics[0];
  assert.doesNotMatch(html, /<head|<body/i, 'the case this is about');
  const { fields, settings } = D.parseDefinition(html);
  const graphic = { ...hairline, name: 'Ångström & <Sons>', type, html, css, js, fields, settings, assets: [] };
  const page = async (id, given) => {
    const zip = await R.EXPORT_TARGETS.find((t) => t.id === id).build(given, {});
    const file = Object.keys(zip.files).find((f) => /\.html$/.test(f) && !/control/.test(f));
    return zip.file(file).async('string');
  };
  const count = (text, part) => text.split(part).length - 1;
  const first = await page('spx', graphic);
  assert.match(first, /^<!DOCTYPE html>\n<html>\n<head>\n {2}<meta charset="UTF-8" \/>\n {2}<title>Ångström &amp; &lt;Sons><\/title>/);
  for (const part of ['href="css/template.css"', 'src="js/gsap.min.js"', 'src="js/template.js"', '<div id="root">', '</html>']) assert.equal(count(first, part), 1, part);
  assert.ok(first.indexOf('<div id="root">') < first.indexOf('src="js/template.js"'), 'the code runs after the markup, as in Studio');
  // Exported again after it was opened, it is the same page.
  assert.equal(await page('spx', { ...graphic, html: I.importHtmlTemplate('a.html', first).template.html }), first);
  // Markup that brings its own link to the code keeps that one, so the code runs once.
  assert.equal(count(await page('spx', { ...graphic, html: `${html}<script src="js/template.js"></script>` }), 'src="js/template.js"'), 1);
  // One file has everything in it, and nothing beside it.
  const single = await page('casparcg', { ...graphic, css: '' });
  assert.match(single, /^<!DOCTYPE html>\n<html>\n<head>\n {2}<meta charset="UTF-8" \/>/);
  assert.doesNotMatch(single, /src="js\/template\.js"/);
  // A page that is whole already keeps its own.
  assert.equal(count(await page('spx', hairline), '<head>'), 1);
});
