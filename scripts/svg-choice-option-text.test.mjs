// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/components/wizard/import/draft.ts, src/templates/behaviours/choice.ts, src/templates/behaviours/naming.ts, src/templates/importedDesign/behaviour.ts
//
// LIVE TEXT INSIDE A VISIBLE CHOICE OPTION (issue #2700).
//
// A choice may start on the one option drawn visible, and a designer draws that option's level
// word the obvious way: a plain text with no name of its own. Offered as a field, that text took
// its option group's name, the option arrived renamed ("Advisory 2") and played under a key
// nothing asked for, so the starting level was never stamped on air. Text inside a choice option
// is part of that option's look, kept out of the fields as a hidden option's text always was.
//
//   node --test scripts/svg-choice-option-text.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** An alert level: a headline field; level options each holding an unnamed word, the first drawn
 *  visible with an unnamed picture and a field the designer marked `f:`, and one drawn only as
 *  outlined glyphs; and a visible `show:` layer holding an unnamed text. */
const MARKUP = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 800 200">
  <text inkscape:label="Headline" x="20" y="60" font-size="30" fill="#fff">Strong winds on the coast</text>
  <g inkscape:label="choice:Level/Advisory">
    <rect x="20" y="100" width="200" height="60" fill="#1F5FA8"/>
    <text x="30" y="140" font-size="24" fill="#fff">ADVISORY</text>
    <image x="180" y="110" width="30" height="30" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="/>
    <text inkscape:label="f:Region" x="30" y="190" font-size="20" fill="#fff">Coast</text>
  </g>
  <g inkscape:label="show:Sponsor">
    <text x="600" y="60" font-size="20" fill="#fff">Presented by</text>
  </g>
  <g inkscape:label="choice:Level/Watch" style="display:none">
    <rect x="20" y="100" width="200" height="60" fill="#E0A11A"/>
    <text x="30" y="140" font-size="24" fill="#000">WATCH</text>
  </g>
  <g inkscape:label="choice:Level/Severe" style="display:none">
    <path d="M20 100h10v10h-10z"/><path d="M40 100h10v10h-10z"/><path d="M60 100h10v10h-10z"/>
  </g>
  <g inkscape:label="choice:Level/Warning" style="display:none">
    <rect x="20" y="100" width="200" height="60" fill="#E0621A"/>
    <text x="30" y="140" font-size="24" fill="#000">WARNING</text>
  </g>
</svg>`;

const READ = await withBundledPage(
  [
    ['assets/svgImport.ts', 'NOACG_SVG'],
    ['components/wizard/import/draft.ts', 'NOACG_DRAFT'],
    ['templates/importedDesign/svg.ts', 'NOACG_IMPORTED'],
  ].map(([rel, globalName]) => ({ entry: path.join(root, 'src', rel), globalName })),
  (page) =>
    page.evaluate((markup) => {
      const { NOACG_SVG: R, NOACG_DRAFT: D, NOACG_IMPORTED: I } = window;
      const svg = R.importSvgMarkup(markup);
      const draft = D.svgDraftFromImport(svg, { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      const designSvg = D.svgDesignOptions(draft);
      const template = I.IMPORTED_SVG.create({ designSvg });
      return {
        fields: draft.svgFields.map((f) => ({ title: f.title, sample: f.sample })),
        images: svg.images.map((i) => i.label),
        extras: designSvg.extras ?? [],
        roles: [...template.html.matchAll(/data-noacg-role="([^"]*)"/g)].map((m) => m[1]),
        groups: Object.fromEntries(svg.groups.map((g) => [g.id, g.label])),
      };
    }, MARKUP),
);

test('the word drawn in a choice option is not offered as a field; a field marked in one still is', () => {
  assert.deepEqual(READ.fields, [
    { title: 'Headline', sample: 'Strong winds on the coast' },
    { title: 'Region', sample: 'Coast' },
    { title: 'Presented by', sample: 'Presented by' },
  ]);
});

test('nothing drawn inside a switch or choice layer borrows its name', () => {
  assert.equal(READ.images.length, 1);
  assert.doesNotMatch(READ.images[0], /^(choice|show):/i);
  assert.deepEqual(Object.values(READ.groups).filter((l) => /^(choice|show):/i.test(l)).sort(), [
    'choice:Level/Advisory', 'choice:Level/Severe', 'choice:Level/Warning', 'choice:Level/Watch', 'show:Sponsor',
  ]);
});

test('the choice survives with every option under its own name, starting on the visible one', () => {
  const choices = READ.extras.filter((e) => e.kind === 'choice');
  assert.equal(choices.length, 1);
  const [level] = choices;
  assert.equal(level.name, 'Level');
  assert.deepEqual(level.options.map((o) => o.label), ['Advisory', 'Watch', 'Severe', 'Warning']);
  assert.equal(READ.groups[level.initial], 'choice:Level/Advisory');
  assert.deepEqual(READ.extras.filter((e) => e.kind === 'switch').map((e) => e.name), ['Sponsor']);
});

test('every option is stamped on air under its own key', () => {
  assert.deepEqual(READ.roles.filter((r) => r.startsWith('choice.')), [
    'choice.level.option/ADVISORY', 'choice.level.option/WATCH', 'choice.level.option/SEVERE', 'choice.level.option/WARNING',
  ]);
});
