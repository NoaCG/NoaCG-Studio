// gate: factory
// needs: browser
// guards: src/validation/shippedFonts.ts, src/bridge/bridgeApi.ts
//
// A font the graphic names and the package does not carry is drawn in a fallback with nothing said
// (#3885). The reading is the browser's own of the stylesheet, so it runs on a page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const entry = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));
const face = (family, src = 'url("../fonts/a.woff2") format("woff2")') => `@font-face { font-family: "${family}"; src: ${src}; }\n`;
const cases = [
  ['a family with a file', { css: `${face('Brand Sans')}.a { font-family: "Brand Sans", Arial; }` }, []],
  ['a family without one, as written and once', { css: '.a { font-family: "Brand Sans"; } @media screen { .b { font-family: brand sans, Arial; } }' }, ['Brand Sans']],
  ['a face with only a local source', { css: `${face('Brand Sans', 'local("Brand Sans")')}.a { font-family: "Brand Sans"; }` }, ['Brand Sans']],
  ['generic names', { css: '.a { font-family: sans-serif; } .b { font-family: system-ui, Arial; } .c { font-family: inherit; } .d { font: 700 20px/1 ui-monospace; }' }, []],
  ['the font shorthand', { css: '.a { font: 700 20px/1.2 "Brand Sans", serif; }' }, ['Brand Sans']],
  ['a shorthand sized by a variable', { css: '.a { font: 700 calc(20px * var(--scale)) / 1.1 "Brand Sans", serif; } .b { font: 700 var(--size) Other Face; }' }, ['Brand Sans', 'Other Face']],
  ['a variable text is painted with', { css: ':root { --font-label: "Brand Mono", monospace; --scale: 1; } .a { font: 700 calc(20px * var(--scale)) / 1 var(--font-label); }' }, ['Brand Mono']],
  ['a variable through another', { css: ':root { --font-a: var(--font-b); --font-b: "Brand Mono"; } .a { font-family: var(--font-a); }' }, ['Brand Mono']],
  ['a variable nothing paints with', { css: ':root { --font-label: "Brand Mono", monospace; }' }, []],
  ['the fallback of a variable nobody declares', { css: '.a { font-family: var(--none, "Brand Sans"); }' }, ['Brand Sans']],
  ['variables that name each other', { css: ':root { --font-a: var(--font-b); --font-b: var(--font-a); } .a { font-family: var(--font-a); }' }, []],
  ['markup: a style block, a style attribute and an SVG attribute', { css: '', html: '<style>.a{font-family:One}</style><p style="font-family:Two"></p><svg><text font-family="Three, serif">x</text></svg>' }, ['One', 'Two', 'Three']],
];
const svg = (name, role) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><rect id="Panel" x="692" y="870" width="536" height="136" fill="#17191f"/>
  <text id="Name" x="860" y="928" font-family="${name}" font-size="44">Aino</text><text id="Role" x="860" y="968" font-family="${role}" font-size="21">Presenter</text></svg>`;

const seen = await withBundledPage([
  { entry: entry('validation/shippedFonts.ts'), globalName: 'FONTS' },
  { entry: entry('assets/svgImport.ts'), globalName: 'SVG_IMPORT' },
  { entry: entry('components/wizard/import/svgDefault.ts'), globalName: 'SVG_DEFAULT' },
  { entry: entry('templates/importedDesign/svg.ts'), globalName: 'SVG_TEMPLATE' },
], (page) => page.evaluate(async ({ cases, drawings }) => {
  const imported = [];
  for (const drawing of drawings) {
    const { design } = await window.SVG_DEFAULT.svgDefaultImport(window.SVG_IMPORT.importSvgMarkup(drawing), { width: 1920, height: 1080 }, {});
    imported.push(window.FONTS.unshippedFonts(window.SVG_TEMPLATE.IMPORTED_SVG.create({ designSvg: design })));
  }
  return {
    cases: cases.map(([, template]) => window.FONTS.unshippedFonts({ html: '', ...template })),
    warnings: window.FONTS.unshippedFontWarnings({ html: '', css: '.a { font-family: "Brand Sans"; }' }),
    imported,
  };
}, { cases, drawings: [svg('Cormorant Garamond', 'DM Sans'), svg('DM Sans', 'sans-serif')] }));

for (const [i, [name, , expected]] of cases.entries()) test(`fonts not in the package: ${name}`, () => {
  assert.deepEqual(seen.cases[i], expected);
});

test('the warning names the font and how to supply it', () => {
  assert.equal(seen.warnings.length, 1);
  assert.equal(seen.warnings[0].rule, 'font-not-in-package');
  assert.match(seen.warnings[0].message, /^"Brand Sans" has no font file in this package.*noacg fonts add "Brand Sans"/);
});

test('an imported SVG lists the family NoaCG does not carry, not the bundled or the generic one', () => {
  assert.deepEqual(seen.imported, [['Cormorant Garamond'], []]);
});
