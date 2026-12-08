// guards: src/templates/types/graphicType.ts, src/templates/types/commerce.ts, src/model/spxDefinition.ts, src/model/graphicSourceContract.ts, src/export/targets/ograf.ts
//
// A scaffolded picture field offers the photos people have (#3200). SPX lists a file when its
// extension CONTAINS the field's `extension`, so "png" hid every JPG head-shot from the operator,
// and a list ("png,jpg") would hide everything. The empty string offers every file in the folder
// (SPX cannot name only pictures); the OGraf manifest, which takes a list, names the picture
// formats. A mark (a logo, a crest) stays PNG.
//
// Run: node --test scripts/scaffold-image-field.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** One module of the app, importable in Node; jszip resolves to the installed package. */
async function load(entry) {
  const bundle = await rolldown({ input: path.join(root, entry), platform: 'neutral', external: ['jszip'], plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const code = output[0].code.replaceAll('from "jszip"', `from ${JSON.stringify(import.meta.resolve('jszip'))}`);
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}
const [{ typeFieldsToSpx }, { buildOgrafManifest }, { setFieldValueJs }] = await Promise.all([
  'src/templates/types/graphicType.ts',
  'src/export/targets/ograf.ts',
  'src/model/graphicSourceContract.ts',
].map(load));

// The typeless scaffold itself (`neutralSpineFor`) needs a DOM: e2e/bridge.spec.ts pins its
// empty extension and comment.
test('an empty extension reaches OGraf as the picture formats, and SPX unchanged', () => {
  const template = {
    name: 'Guest', type: 'blank', resolution: { width: 1920, height: 1080 }, fps: 50, html: '', css: '', js: '', assets: [], settings: {},
    fields: [
      { field: 'f0', ftype: 'filelist', title: 'Photo', value: '', assetfolder: './images/', extension: '' },
      { field: 'f1', ftype: 'filelist', title: 'Logo', value: '', assetfolder: './images/', extension: 'png' },
    ],
  };
  const { properties } = buildOgrafManifest(template).schema;
  assert.deepEqual(properties.f0.gddOptions.extensions, ['png', 'jpg', 'jpeg', 'webp']);
  assert.equal(properties.f0.v_spx.extension, '', 'SPX reading the OGraf package gets the same filter');
  assert.deepEqual(properties.f1.gddOptions.extensions, ['png']);
  assert.equal(properties.f1.v_spx.extension, 'png');
});

test('a typed photo offers every file, a typed mark stays PNG', () => {
  const [photo, crest, logo] = typeFieldsToSpx([
    { key: 'photo', label: 'Photo', kind: 'image', value: '', role: 'data', photo: true },
    { key: 'crest', label: 'Team A logo', kind: 'image', value: '', role: 'data' },
    { key: 'logo', label: 'Logo', kind: 'image', value: '', role: 'logo' },
  ]);
  assert.equal(photo.extension, '');
  assert.equal(crest.extension, 'png', 'a mark in a data role keeps its transparency');
  assert.equal(logo.extension, 'png');
});

test('the runtime comment says what an empty image does', () => {
  assert.doesNotMatch(setFieldValueJs, /show the design's placeholder/);
  assert.match(setFieldValueJs, /empty hides the image/);
});
