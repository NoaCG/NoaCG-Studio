// gate: build
// guards: src/model/googleFontLicence.ts, src/model/fonts.ts, src/model/packets.ts, src/model/brandApplication.ts, cli/src/googleFonts.ts, src/ai/spec/specValidate.ts, src/control/cueStyle.ts, src/control/productionLook.ts, src/export/showExport.ts
//
// A GOOGLE FONT PICKED IN THE STUDIO CARRIES ITS LICENCE (issue #3080). Every export
// redistributes an embedded face, and OFL 1.1 §2 wants each copy to contain the copyright notice
// and the licence. The picker checks the licence against google/fonts before it embeds anything
// (src/model/googleFontLicence.ts), writes it into the face's @font-face rule
// (customFontFaceCss), and the export copies it into fonts/FONT_LICENSES.md (fontLicenseNote).
//
// The check is the one `noacg fonts add` runs (cli/src/googleFonts.ts). Neither side can import
// the other, so the agreement test below runs both against the same fixtures: a change to either
// that is not made to the other fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadWizardModule } from './wizard-load.mjs';

const load = (name) => loadWizardModule(path.resolve(name));
const L = await load('src/model/googleFontLicence.ts');
const F = await load('src/model/fonts.ts');
const P = await load('src/model/packets.ts');
const B = await load('src/model/brandApplication.ts');
const CLI = await load('cli/src/googleFonts.ts');

const COPYRIGHT = 'Copyright 2011 The Montserrat Project Authors (https://github.com/JulietaUla/Montserrat)';
const OFL = `${COPYRIGHT}\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n${'Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software. '.repeat(4)}`;
const meta = (name, license) => `name: "${name}"\nlicense: "${license}"\ncategory: "SANS_SERIF"\nfonts {\n  name: "${name}"\n  style: "normal"\n  weight: 400\n  copyright: "${COPYRIGHT}"\n}\n`;

/** A google/fonts stand-in: `files` maps a repo path to its text. Everything else answers 404. */
const repo = (files) => async (url) => {
  const key = url.replace('https://raw.githubusercontent.com/google/fonts/main/', '');
  const body = files[key];
  return { ok: body !== undefined, status: body === undefined ? 404 : 200, text: async () => body ?? '', arrayBuffer: async () => new ArrayBuffer(0) };
};

const CASES = {
  'an OFL family': { 'ofl/montserrat/METADATA.pb': meta('Montserrat', 'OFL'), 'ofl/montserrat/OFL.txt': OFL },
  'an Apache family': { 'apache/montserrat/METADATA.pb': meta('Montserrat', 'APACHE2'), 'apache/montserrat/LICENSE.txt': OFL },
  'a family whose metadata names another licence': { 'ofl/montserrat/METADATA.pb': meta('Montserrat', 'UFL'), 'ofl/montserrat/OFL.txt': OFL },
  'a family filed under another name': { 'ofl/montserrat/METADATA.pb': meta('Montserrat Alternates', 'OFL'), 'ofl/montserrat/OFL.txt': OFL },
  'a family whose licence file is missing': { 'ofl/montserrat/METADATA.pb': meta('Montserrat', 'OFL') },
  'a family whose licence file is a stub': { 'ofl/montserrat/METADATA.pb': meta('Montserrat', 'OFL'), 'ofl/montserrat/OFL.txt': 'OFL' },
  'a family google/fonts does not have': {},
};

/** Whether the CLI accepted the licence: past it, the stand-in's 404 for the css2 sheet refuses
 *  with "Google Fonts answered", which only a checked licence reaches. */
async function cliAccepts(files) {
  try {
    await CLI.planGoogleFont('Montserrat', repo(files));
    return true;
  } catch (e) {
    return /Google Fonts answered/.test(e.message);
  }
}

async function studioAccepts(files) {
  try {
    await L.fetchGoogleFontLicence('Montserrat', repo(files));
    return true;
  } catch {
    return false;
  }
}

for (const [name, files] of Object.entries(CASES)) {
  test(`the studio and the CLI agree on ${name}`, async () => {
    assert.equal(await studioAccepts(files), await cliAccepts(files));
  });
}

test('an accepted family carries its copyright line and the full licence text', async () => {
  const licence = await L.fetchGoogleFontLicence('Montserrat', repo(CASES['an OFL family']));
  assert.deepEqual(licence, { family: 'Montserrat', name: 'SIL Open Font License 1.1', copyright: COPYRIGHT, text: OFL.trim() });
});

test('the refusals the agreement covers are refusals in the studio too', async () => {
  for (const name of Object.keys(CASES).slice(2)) assert.equal(await studioAccepts(CASES[name]), false, name);
});

test('an Ubuntu Font Licence family is accepted with its own licence, the one place the CLI is stricter', async () => {
  const files = { 'ufl/ubuntu/METADATA.pb': meta('Ubuntu', 'UFL'), 'ufl/ubuntu/UFL.txt': OFL };
  const licence = await L.fetchGoogleFontLicence('Ubuntu', repo(files));
  assert.equal(licence.name, 'Ubuntu Font Licence 1.0');
});

test('a licence text that would end the @font-face rule is refused, not embedded', async () => {
  const files = { 'ofl/montserrat/METADATA.pb': meta('Montserrat', 'OFL'), 'ofl/montserrat/OFL.txt': `${OFL} }` };
  assert.equal(await studioAccepts(files), false);
});

const licence = { family: 'Montserrat', name: 'SIL Open Font License 1.1', copyright: COPYRIGHT, text: OFL.trim() };
const font = { family: 'Montserrat', format: 'woff2', asset: { path: 'fonts/montserrat-400.woff2', data: 'data:font/woff2;base64,AA==' } };

test('a font without a licence writes the rule exactly as before, and the export notice is unchanged', () => {
  assert.equal(
    F.customFontFaceCss(font),
    `/* Imported font (your file — embedded in the template and its export). */
@font-face {
  font-family: "Montserrat";
  src: url("fonts/montserrat-400.woff2") format("woff2");
  font-weight: 100 900;        /* one file, weight unknown: a static file is drawn as it is, a variable one along its axis, never a synthesised bold */
  font-display: swap;          /* show fallback text until the font loads */
  /* Single file: the style controls offer Regular only. Add more @font-face rules with
     their own files and font-weight for true weights. */
}`,
  );
  assert.equal(F.fontLicenseNote(F.customFontFaceCss(font)), F.FONT_LICENSE_NOTE);
  assert.equal(F.fontLicenseNote(''), F.FONT_LICENSE_NOTE);
});

test('a licensed font writes its licence inside its rule, and the export notice gains its section', () => {
  const css = `${F.customFontFaceCss({ ...font, licence })}\n\n:root { --font-heading: "Montserrat", Arial, sans-serif; }`;
  // Inside the rule: the rule ends after the licence.
  const rule = /@font-face\s*\{[^}]*\}/.exec(css)[0];
  assert.ok(rule.includes(COPYRIGHT) && rule.includes('Permission is hereby granted'), 'the rule carries the licence');
  // The face still reads as the imported face it is, and the use-time upgrade leaves it alone.
  assert.deepEqual(F.importedFontFamilies(css), ['Montserrat']);
  assert.equal(F.upgradeFontCss(css), css);
  assert.deepEqual(F.fontLicencesInCss(css), [{ family: 'Montserrat', name: 'SIL Open Font License 1.1', text: OFL.trim() }]);
  const note = F.fontLicenseNote(css);
  assert.ok(note.startsWith('# Font licenses'));
  assert.ok(note.includes('SIL OPEN FONT LICENSE Version 1.1'), 'the bundled licence is still there');
  const section = note.slice(note.indexOf('## Montserrat (SIL Open Font License 1.1)'));
  assert.ok(section.length < note.length, 'a Montserrat section');
  assert.ok(section.includes(COPYRIGHT) && section.includes('Permission is hereby granted'));
  assert.ok(!note.includes('NOT covered by any of this'), 'the notice no longer says no imported font is covered');
});

test('a licence written by `noacg fonts add` is read by the export too', () => {
  const cli = `/* Montserrat: font licence (SIL Open Font License 1.1). It travels with these @font-face rules.\n\n${OFL.trim()}\n*/\n\n/* Imported font (x) */\n@font-face { font-family: "Montserrat"; src: url("../fonts/montserrat-latin.woff2") format("woff2"); }`;
  assert.deepEqual(F.fontLicencesInCss(cli).map((l) => l.family), ['Montserrat']);
});

test('a comment terminator in the licence cannot end the comment early', () => {
  const css = F.customFontFaceCss({ ...font, licence: { ...licence, text: `${OFL.trim()} */ body { color: red }` } });
  assert.equal(css.match(/\*\//g).length, css.match(/\/\*/g).length, 'every comment closes once');
});

test('a look captured from a graphic keeps the licence, and applying it writes the face with it', () => {
  const css = `${F.customFontFaceCss({ ...font, licence })}\n\n:root {\n  --font-heading: "Montserrat", Arial, sans-serif;\n}`;
  const template = { css, html: '', js: '', assets: [font.asset], fields: [] };
  const look = P.captureLookFromTemplate(template);
  assert.deepEqual(look.customFont.licence, licence);
  const applied = P.applyLookToTemplate({ ...template, css: `${F.customFontFaceCss(font)}\n\n:root {\n  --font-heading: "Montserrat", Arial, sans-serif;\n}` }, look);
  assert.deepEqual(F.fontLicencesInCss(applied.css).map((l) => l.family), ['Montserrat']);
});

test('a brand whose face differs only by its licence comment reuses the face, no "Brand" alias', () => {
  // `--font-label` is not the brand's to write, so the graphic's own Montserrat is RETAINED, and
  // a retained face the brand's face does not match gets renamed to a "Brand" alias.
  const css = `${F.customFontFaceCss(font)}\n\n:root {\n  --font-heading: "Montserrat", Arial, sans-serif;\n  --font-label: "Montserrat", Arial, sans-serif;\n}`;
  const template = { css, html: '<div></div>', js: '', assets: [font.asset], fields: [] };
  const look = { id: 'l', name: 'l', updatedAt: '2026-12-07T00:00:00Z', brand: { styleTag: 'minimal', palette: { id: 'c', name: 'c', styleTags: ['minimal'], accent: '#16bb99', text: '#ffffff', textDim: '#aaaabb', panel: '#112233' }, fontId: null, customFont: { ...font, licence } } };
  const out = B.applyDocumentBrand(template, look);
  assert.ok(!/Montserrat Brand/.test(out.css), 'no alias for the same bytes');
});

test('a copyright line with an escaped quote is read whole', async () => {
  const files = {
    'ofl/montserrat/METADATA.pb': meta('Montserrat', 'OFL').replace(`copyright: "${COPYRIGHT}"`, 'copyright: "Copyright 2016 The \\"Foo\\" Project Authors"'),
    'ofl/montserrat/OFL.txt': OFL,
  };
  assert.equal((await L.fetchGoogleFontLicence('Montserrat', repo(files))).copyright, 'Copyright 2016 The "Foo" Project Authors');
});

test('a licence longer than a saved look keeps is refused here rather than dropped there', async () => {
  const files = { 'ofl/montserrat/METADATA.pb': meta('Montserrat', 'OFL'), 'ofl/montserrat/OFL.txt': OFL.padEnd(L.LICENCE_TEXT_MAX + 1, ' x') };
  assert.equal(await studioAccepts(files), false);
});

test('a look captured from a graphic whose font came from `noacg fonts add` keeps its licence', () => {
  const css = `/* Montserrat: font licence (SIL Open Font License 1.1). It travels with these @font-face rules.\n\n${OFL.trim()}\n*/\n\n/* Imported font (Montserrat from Google Fonts) */\n@font-face {\n  font-family: "Montserrat";\n  font-weight: 400;\n  src: url("fonts/montserrat-400.woff2") format("woff2");\n}\n\n:root {\n  --font-heading: "Montserrat", Arial, sans-serif;\n}`;
  const look = P.captureLookFromTemplate({ css, html: '', js: '', assets: [font.asset], fields: [] });
  assert.equal(look.customFont.licence?.family, 'Montserrat');
  assert.equal(look.customFont.licence?.copyright, COPYRIGHT);
});

test('an AI-generated graphic that declares the picked Google face itself still carries its licence', async () => {
  const { ensureSpecFonts } = await load('src/ai/spec/specValidate.ts');
  const { specCustomFonts } = await load('src/model/generationSpec.ts');
  const customFont = { ...font, licence };
  // The spec's own shape for a picked font, whatever it is, read back through its accessor.
  const spec = { fonts: { primary: { customFont } } };
  assert.equal(specCustomFonts(spec).length, 1, 'the fixture spec names the font');
  const css = '@font-face { font-family: "Montserrat"; src: url("fonts/montserrat-400.woff2"); }\nh1 { font-family: "Montserrat", sans-serif; }';
  const out = ensureSpecFonts({ css, html: '', js: '', assets: [], fields: [] }, spec);
  assert.deepEqual(F.fontLicencesInCss(out.css).map((l) => l.family), ['Montserrat']);
  assert.equal(ensureSpecFonts(out, spec).css, out.css, 'idempotent');
});

// A production's cue or look can set a graphic in a face another pool graphic carries; the show
// export then copies that face into the graphic (control/cueStyle.ts withAppearanceFaces). The
// copy carries the source rule's licence (issue #3103).
const St = await load('src/control/cueStyle.ts');
const Look = await load('src/control/productionLook.ts');

test('a face a cue borrows from another pool graphic ships with that graphic\'s licence', () => {
  const source = { css: F.customFontFaceCss({ ...font, licence }), assets: [font.asset] };
  const target = { css: ':root { --font-heading: Arial; }', assets: [] };
  const out = St.withAppearanceFaces(target, [{ family: 'Montserrat', src: font.asset.path, weight: [100, 900] }], [source]);
  assert.deepEqual(F.fontLicencesInCss(out.css).map((l) => l.family), ['Montserrat']);
  assert.ok(F.fontLicenseNote(out.css).includes(COPYRIGHT));
  // A face with no licence anywhere is copied as before.
  const plain = St.withAppearanceFaces(target, [{ family: 'Montserrat', src: font.asset.path, weight: [100, 900] }], [{ assets: [font.asset] }]);
  assert.equal(F.fontLicencesInCss(plain.css).length, 0);
});

test("a production look's own Google face ships with its licence when a cue uses it", () => {
  const show = { lookApplied: true, look: { styleTag: 'minimal', palette: { id: 'c', name: 'c', styleTags: ['minimal'], accent: '#16bb99', text: '#fff', textDim: '#aab', panel: '#123' }, fontId: null, customFont: { ...font, licence } } };
  const own = Look.lookImportedFace(show);
  assert.ok(own, 'the look names an imported face');
  const pool = Look.withLookAssets(show, []);
  const out = St.withAppearanceFaces({ css: '', assets: [] }, [{ family: own.face.family, src: own.asset.path, weight: [100, 900] }], pool);
  assert.deepEqual(F.fontLicencesInCss(out.css).map((l) => l.family), ['Montserrat']);
  // Without a licence the look adds its bytes alone, as before.
  assert.equal(Look.withLookAssets({ ...show, look: { ...show.look, customFont: font } }, [])[0].css, '');
});

test('the licence is found on any pool graphic that holds the face, not only the first', () => {
  const older = { css: F.customFontFaceCss(font), assets: [font.asset] };
  const newer = { css: F.customFontFaceCss({ ...font, licence }), assets: [font.asset] };
  const out = St.withAppearanceFaces({ css: '', assets: [] }, [{ family: 'Montserrat', src: font.asset.path, weight: [100, 900] }], [older, newer]);
  assert.deepEqual(F.fontLicencesInCss(out.css).map((l) => l.family), ['Montserrat']);
});

test("a look's licence counts even when a pool graphic already holds its file without one", () => {
  const show = { lookApplied: true, look: { styleTag: 'minimal', palette: { id: 'c', name: 'c', styleTags: ['minimal'], accent: '#16bb99', text: '#fff', textDim: '#aab', panel: '#123' }, fontId: null, customFont: { ...font, licence } } };
  const own = Look.lookImportedFace(show);
  const holder = { css: F.customFontFaceCss({ ...font, asset: own.asset }), assets: [own.asset] };
  const pool = Look.withLookAssets(show, [holder]);
  const out = St.withAppearanceFaces({ css: '', assets: [] }, [{ family: own.face.family, src: own.asset.path, weight: [100, 900] }], pool);
  assert.deepEqual(F.fontLicencesInCss(out.css).map((l) => l.family), ['Montserrat']);
  // The bytes are not duplicated: the entry that brings the licence brings no file.
  assert.equal(pool.flatMap((t) => t.assets).filter((a) => a.path === own.asset.path).length, 1);
});
