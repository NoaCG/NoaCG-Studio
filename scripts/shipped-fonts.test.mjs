// gate: factory
// needs: browser
// guards: src/validation/shippedFonts.ts, src/bridge/bridgeApi.ts, src/templates/**, src/model/fonts.ts, src/model/themeTokens.ts, src/model/packets.ts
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
  ['a family whose file the package does not hold', { css: `${face('Brand Sans')}.a { font-family: "Brand Sans"; }`, assets: [] }, ['Brand Sans']],
  ['a family whose file the package holds', { css: `${face('Brand Sans')}.a { font-family: "Brand Sans"; }`, assets: [{ path: 'fonts/a.woff2' }] }, []],
  ['a file name with a space, written %20', { css: `${face('Brand Sans', 'url("../fonts/Brand%20Sans.woff2")')}.a { font-family: "Brand Sans"; }`, assets: [{ path: 'fonts/Brand Sans.woff2' }] }, []],
  ['a bundled face, whose file the export adds', { css: `${face('Inter', 'url("../fonts/inter.woff2")')}.a { font-family: Inter; }`, assets: [] }, []],
  ['a family without one, as written and once', { css: '.a { font-family: "Brand Sans"; } @media screen { .b { font-family: brand  sans, Arial; } }' }, ['Brand Sans']],
  ['a face with only a local source', { css: `${face('Brand Sans', 'local("Brand Sans")')}.a { font-family: "Brand Sans"; }` }, ['Brand Sans']],
  ['a stylesheet import whose address holds a semicolon', { css: `@import "https://probe.invalid/a?wght@400;700"; .a { font-family: One; } @page :first { font-family: Two; }` }, ['One']],
  ['generic names', { css: '.a { font-family: sans-serif; } .b { font-family: system-ui, Arial; } .c { font-family: inherit; } .d { font: 700 20px/1 ui-monospace; }' }, []],
  ['the font shorthand', { css: '.a { font: 700 20px/1.2 "Brand Sans", serif; }' }, ['Brand Sans']],
  ['a shorthand sized by a variable', { css: ':root { --scale: 1; --size: 20px; } .a { font: 700 calc(20px * var(--scale)) / 1.1 "Brand Sans", serif; } .b { font: 700 var(--size) Other Face; }' }, ['Brand Sans', 'Other Face']],
  ['a variable text is painted with', { css: ':root { --font-label: "Brand Mono", monospace; --scale: 1; } .a { font: 700 calc(20px * var(--scale)) / 1 var(--font-label); }' }, ['Brand Mono']],
  ['a variable through another', { css: ':root { --font-a: var(--font-b); --font-b: "Brand Mono"; } .a { font-family: var(--font-a); }' }, ['Brand Mono']],
  ['a variable nothing paints with', { css: ':root { --font-label: "Brand Mono", monospace; }' }, []],
  ['the fallback of a variable nobody declares', { css: '.a { font-family: var(--none, "Brand Sans"); }' }, ['Brand Sans']],
  ['variables that name each other', { css: ':root { --font-a: var(--font-b); --font-b: var(--font-a); } .a { font-family: var(--font-a); }' }, []],
  ['a whole shorthand kept in a variable', { css: `${face('Brand Sans')}:root { --type: 700 20px/1 "Brand Sans", serif; } .a { font: var(--type); }` }, []],
  ['a declaration in a nested block', { css: '.a { @media screen { font-family: "Brand Sans"; } }' }, ['Brand Sans']],
  ['a family another rule overrides', { css: `${face('Brand Sans')}text { font-family: Brand\\ Sans; }`, html: '<svg><text font-family="Old">x</text></svg>' }, []],
  ['text that only inherits the page font', { css: 'body { font-family: "Brand Sans"; }', html: '<p>x</p>' }, ['Brand Sans']],
  ['a page font no text inherits', { css: `${face('Brand Sans')}body { font-family: Arial; } p { font-family: "Brand Sans"; }`, html: '<p>x</p><div class="bar"></div>' }, []],
  ['an empty field a value is written into', { css: '#f0 { font-family: "Brand Sans"; }', html: '<span id="f0"></span>' }, ['Brand Sans']],
  ['a value the graphic reads and never draws', { css: 'body { font-family: "Brand Sans"; }', html: '<div class="noacg-data-source"><span id="f0">x</span></div>' }, []],
  ['markup: a style block, a style attribute and an SVG attribute', { css: '', html: '<style>.a{font-family:One}</style><p style="font-family:Two">x</p><svg><text font-family="Three, serif">x</text></svg>' }, ['Two', 'Three', 'One']],
];
const svg = (name, role) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><rect id="Panel" x="692" y="870" width="536" height="136" fill="#17191f"/>
  <text id="Name" x="860" y="928" font-family="${name}" font-size="44">Aino</text><text id="Role" x="860" y="968" font-family="${role}" font-size="21">Presenter</text></svg>`;

const seen = await withBundledPage([
  { entry: entry('validation/shippedFonts.ts'), globalName: 'FONTS' },
  { entry: entry('assets/svgImport.ts'), globalName: 'SVG_IMPORT' },
  { entry: entry('components/wizard/import/svgDefault.ts'), globalName: 'SVG_DEFAULT' },
  { entry: entry('templates/importedDesign/svg.ts'), globalName: 'SVG_TEMPLATE' },
  { entry: entry('templates/catalog.ts'), globalName: 'NOACG_CATALOG' },
  { entry: entry('model/packets.ts'), globalName: 'PACKETS' },
], async (page) => {
  const requested = [];
  await page.route('**/*', (route) => { requested.push(route.request().url()); return route.abort(); });
  const answers = await page.evaluate(async ({ cases, drawings }) => {
  const imported = [];
  for (const drawing of drawings) {
    const { design } = await window.SVG_DEFAULT.svgDefaultImport(window.SVG_IMPORT.importSvgMarkup(drawing), { width: 1920, height: 1080 }, {});
    imported.push(window.FONTS.unshippedFonts(window.SVG_TEMPLATE.IMPORTED_SVG.create({ designSvg: design })));
  }
  const designs = Object.values(window.NOACG_CATALOG.CATALOG).flat().map((variant) => ({ id: variant.id, template: variant.create({}) }));
  return {
    designs: designs.length,
    unshipped: designs.flatMap(({ id, template }) => window.FONTS.unshippedFonts(template).map((family) => `${id}: ${family}`)),
    looks: designs.filter(({ id }) => ['card21', 'lt51'].includes(id)).map(({ template }) => window.PACKETS.captureLookFromTemplate(template).fontId),
    cases: cases.map(([, template]) => window.FONTS.unshippedFonts({ html: '', ...template })),
    warnings: window.FONTS.unshippedFontWarnings({ html: '', css: '.a { font-family: "Brand Sans"; }' }),
    hostile: window.FONTS.unshippedFontWarnings({ html: '', css: `.a { font-family: "$(id)\`x"; }` }),
    remote: window.FONTS.unshippedFonts({
      css: '@import "https://probe.invalid/a.css"; p { background: url(https://probe.invalid/a.png); }',
      html: '<img src="https://probe.invalid/b.png" onerror="window.ran = 1"><p onclick="1">x</p><script>parent.ran = 1</script>',
    }),
    ran: window.ran,
    frames: document.querySelectorAll('iframe').length,
    imported,
  };
}, { cases, drawings: [svg('Cormorant Garamond', 'DM Sans'), svg('DM Sans', 'sans-serif')] });
  return { ...answers, requested };
});

for (const [i, [name, , expected]] of cases.entries()) test(`fonts not in the package: ${name}`, () => {
  assert.deepEqual(seen.cases[i], expected);
});

// card04 sets one ornament, its opening quote mark, in the Georgia that Windows and macOS carry.
test('a catalog design ships every font it names', () => {
  assert.ok(seen.designs > 500);
  assert.deepEqual(seen.unshipped, ['card04: Georgia']);
});

test('a look taken from a graphic keeps its heading font, wherever the label font is declared', () => {
  assert.deepEqual(seen.looks, ['space-grotesk', 'space-grotesk']);
});

test('the warning names the font and how to supply it', () => {
  assert.equal(seen.warnings.length, 1);
  assert.equal(seen.warnings[0].rule, 'font-not-in-package');
  assert.match(seen.warnings[0].message, /^"Brand Sans" has no font file in this package.*noacg fonts add "Brand Sans"/);
});

test('an imported SVG lists the family NoaCG does not carry, not the bundled or the generic one', () => {
  assert.deepEqual(seen.imported, [['Cormorant Garamond'], []]);
});

test('a name that could run as a command is not put into one', () => {
  assert.equal(seen.hostile.length, 1);
  assert.match(seen.hostile[0].message, /noacg fonts add "<family>" <dir>/);
  assert.equal(seen.hostile[0].message.match(/`/g).length, 2);
});

test('reading a package runs nothing, requests nothing and leaves nothing behind', () => {
  assert.deepEqual([seen.requested, seen.ran, seen.frames], [[], undefined, 0]);
});
