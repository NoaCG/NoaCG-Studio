// gate: factory
// needs: browser
// guards: src/templates/contract.ts, src/model/taxonomy.ts, src/components/wizard/draft/template.ts
//
// The plain style and palette names (#777). The owner ratified one list of display labels on
// 2026-08-28: the style families Print and Film (was Editorial and Cinematic), and every curated
// palette named after the colour it shows (Lime, not Volt). Labels only: the ids are what saved
// graphics, saved looks and exports carry, so they never move.
//
// Three things are held here:
//   1. the labels match the ratified list, word for word;
//   2. the ids under them are the ones that were there before the rename;
//   3. a graphic built from a palette carrying the OLD label renders byte for byte the same as
//      one built from the new, and a saved look that still stores the old label resolves to the
//      same catalog palette. That is what "a production saved before the rename opens and
//      renders exactly as before" comes down to: the label never reaches the output.
//
// Families added after the ruling (Sticker, Showtime, Arcade) and their palettes were not on the
// list, so they are not pinned here, except the two arcade palettes renamed later (#3216).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const entry = (rel) => fileURLToPath(new URL(rel, import.meta.url));

/** The ratified family labels, by stored id. */
const FAMILIES = {
  minimal: 'Minimal',
  editorial: 'Print',
  cinematic: 'Film',
  sport: 'Sport',
  glass: 'Glass',
  noacg: 'NoaCG',
};

/** The ratified palette labels, by stored id, with the label each one carried before. */
const PALETTES = {
  noacg: ['Amber', 'NoaCG Amber'],
  ivory: ['Gold', 'Ivory'],
  porcelain: ['Paper', 'Porcelain'],
  signal: ['Red', 'Signal Red'],
  volt: ['Lime', 'Volt'],
  inferno: ['Orange', 'Inferno'],
  royal: ['Blue', 'Royal'],
  vermilion: ['Brick', 'Vermilion'],
  broadsheet: ['Navy on paper', 'Broadsheet'],
  noir: ['Bone', 'Noir'],
  ember: ['Warm gold', 'Ember'],
  frost: ['Sky', 'Frost'],
  orchid: ['Purple', 'Orchid'],
  mint: ['Green', 'Mint'],
  // Renamed later (#3216): the two arcade palettes read as gaming tags.
  'neon-cyan': ['Cyan', 'Neon Cyan'],
  'insert-coin': ['Hot pink', 'Insert Coin'],
};

const gathered = withBundledPage(
  [
    { entry: entry('../src/templates/contract.ts'), globalName: 'NOACG_CONTRACT' },
    { entry: entry('../src/model/taxonomy.ts'), globalName: 'NOACG_TAXONOMY' },
    { entry: entry('../src/templates/templateMeta.ts'), globalName: 'NOACG_META' },
    { entry: entry('../src/components/wizard/draft/template.ts'), globalName: 'NOACG_DRAFT' },
  ],
  (page) =>
    page.evaluate((old) => {
      const { PALETTES: palettes } = window.NOACG_CONTRACT;
      const { STYLE_FAMILY_LABELS } = window.NOACG_TAXONOMY;
      const { allTemplateMeta } = window.NOACG_META;
      const { brandPatch } = window.NOACG_DRAFT;
      const variants = allTemplateMeta().map(({ variant }) => variant);
      const code = (t) => JSON.stringify([t.html, t.css, t.js]);
      const renders = {};
      const looks = {};
      for (const [id, [, before]] of Object.entries(old)) {
        const now = palettes.find((p) => p.id === id);
        if (!now) continue;
        const stored = { ...now, name: before };
        const variant = variants.find((v) => v.defaultPalette.id === id) ?? variants[0];
        renders[id] = {
          variant: variant.id,
          same: code(variant.create({ palette: stored })) === code(variant.create({ palette: now })),
        };
        const patch = brandPatch({ palette: stored, fontId: variant.defaultFontId, customFont: null });
        looks[id] = { paletteId: patch.paletteId, custom: patch.customPalette !== null };
      }
      return {
        families: STYLE_FAMILY_LABELS,
        palettes: palettes.map((p) => ({ id: p.id, name: p.name })),
        renders,
        looks,
      };
    }, PALETTES),
);

test('the style family labels are the ratified list', async () => {
  const { families } = await gathered;
  for (const [id, label] of Object.entries(FAMILIES)) {
    assert.equal(families[id], label, `family ${id}`);
  }
});

test('the palette labels are the ratified list and every ratified id is still there', async () => {
  const { palettes } = await gathered;
  const byId = Object.fromEntries(palettes.map((p) => [p.id, p.name]));
  for (const [id, [label]] of Object.entries(PALETTES)) {
    assert.ok(id in byId, `palette id ${id} must not move`);
    assert.equal(byId[id], label, `palette ${id}`);
  }
  const names = palettes.map((p) => p.name);
  assert.equal(new Set(names).size, names.length, 'two palettes share a label');
});

test('a palette stored with its old label renders exactly as the renamed one', async () => {
  const { renders } = await gathered;
  assert.equal(Object.keys(renders).length, Object.keys(PALETTES).length);
  for (const [id, r] of Object.entries(renders)) {
    assert.ok(r.same, `${r.variant} with palette ${id}: the label reached the output`);
  }
});

test('a saved look that stores an old label still resolves to its catalog palette', async () => {
  const { looks } = await gathered;
  for (const [id, look] of Object.entries(looks)) {
    assert.equal(look.paletteId, id, `look with palette ${id}`);
    assert.equal(look.custom, false, `look with palette ${id} fell back to a custom palette`);
  }
});
