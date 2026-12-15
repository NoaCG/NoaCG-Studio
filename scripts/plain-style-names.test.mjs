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
// list. Their six palettes were renamed later (#3216) and are pinned here, with the 103 design
// names that #3216 brought into the same plain form (family word plus what the graphic is).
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
  // The sticker and showtime palettes, named by accent on panel (#3216).
  tangerine: ['Orange on cream', 'Tangerine'],
  bubblegum: ['Pink on white', 'Bubblegum'],
  marquee: ['Gold on maroon', 'Marquee'],
  'emerald-room': ['Gold on green', 'Emerald Room'],
};

/** The design names renamed in #3216 (owner-approved list), by variant id: [new, old]. */
const DESIGNS = {
  lt63: ['Print Band', 'Broadsheet Band'],
  lt17: ['Sport Handle', 'Volt Handle'],
  lt57: ['Sport Call', 'Volt Call'],
  lt15: ['Glass Strap', 'Frost Strap'],
  lt16: ['Glass Handle', 'Frost Handle'],
  lt56: ['Glass Call', 'Frost Call'],
  ls02: ['Duo Glass', 'Duo Frost'],
  tk02: ['Sport Rail', 'Volt Rail'],
  tk08: ['Glass Rotator', 'Frost Rotator'],
  tk09: ['Sport Rotator', 'Volt Rotator'],
  sb04: ['Glass Score', 'Frost Score'],
  sb06: ['Sport Scorebug', 'Volt Scorebug'],
  sb07: ['Glass Scorebug', 'Frost Scorebug'],
  sb10: ['Sport Match Board', 'Volt Match Board'],
  sb11: ['Glass Match Board', 'Frost Match Board'],
  sb14: ['Sport Status Card', 'Volt Status Card'],
  sb15: ['Glass Status Card', 'Frost Status Card'],
  sb18: ['Sport Event Card', 'Volt Event Card'],
  sb19: ['Glass Event Card', 'Frost Event Card'],
  sb21: ['Sport Podiums', 'Volt Podiums'],
  card09: ['Glass Title', 'Frost Title'],
  card19: ['Glass Now Next', 'Frost Now Next'],
  card20: ['Sport Now Next', 'Volt Now Next'],
  card23: ['Glass Headline', 'Frost Headline'],
  card24: ['Sport Headline', 'Volt Headline'],
  card27: ['Glass Checklist', 'Frost Checklist'],
  card28: ['Sport Process', 'Volt Process'],
  card31: ['Glass Advisory', 'Frost Advisory'],
  card39: ['Glass Product', 'Frost Product'],
  card73: ['Sport Product', 'Volt Product'],
  card40: ['Sport Offer', 'Volt Offer'],
  card75: ['Glass Offer', 'Frost Offer'],
  card76: ['Sport Listing', 'Volt Listing'],
  card77: ['Glass Listing', 'Frost Listing'],
  card78: ['Sport Scan', 'Volt Scan'],
  card79: ['Glass Scan', 'Frost Scan'],
  card46: ['Glass Location', 'Frost Location'],
  card47: ['Sport Location', 'Volt Location'],
  card80: ['Print Title', 'Broadsheet Title'],
  ss02: ['Sport Hold', 'Volt Hold'],
  ss03: ['Glass Hold', 'Frost Hold'],
  ss15: ['Sport Sign-off', 'Volt Sign-off'],
  ss16: ['Glass Sign-off', 'Frost Sign-off'],
  bug06: ['Glass Ident', 'Frost Ident'],
  bug10: ['Glass Live', 'Frost Live'],
  bug11: ['Sport Live', 'Volt Live'],
  bug12: ['Clean Live', 'Signal Live'],
  bug14: ['Glass Tile', 'Frost Mark'],
  bug18: ['Glass Sponsor Strip', 'Frost Sponsor Strip'],
  bug22: ['Glass Sponsor Rotation', 'Frost Sponsor Rotation'],
  bug26: ['Glass Event Bug', 'Frost Event Bug'],
  bug34: ['Glass Location Chip', 'Frost Location Chip'],
  ig09: ['Glass Schedule', 'Frost Schedule'],
  ig10: ['Sport Schedule', 'Volt Schedule'],
  ig12: ['Sport Poll', 'Volt Poll'],
  ig15: ['Glass Facts', 'Frost Facts'],
  ig16: ['Sport Facts', 'Volt Facts'],
  ig19: ['Glass Recap', 'Frost Recap'],
  ig20: ['Sport Recap', 'Volt Recap'],
  ig23: ['Glass Goal', 'Frost Goal'],
  ig31: ['Sport Goal', 'Volt Goal'],
  ig25: ['Sport Milestones', 'Volt Milestones'],
  ig33: ['Glass Milestones', 'Frost Milestones'],
  ig27: ['Sport Fixtures', 'Volt Fixtures'],
  ig28: ['Glass Fixtures', 'Frost Fixtures'],
  gt06: ['Glass Countdown', 'Frost Countdown'],
  fr02: ['Glass Interview', 'Frost Interview'],
  fr03: ['Sport Split', 'Volt Split'],
  tr01: ['Sport Stinger', 'Volt Stinger'],
  tr04: ['Glass Sweep', 'Frost Sweep'],
  es03: ['Glass Series', 'Frost Series'],
  mu03: ['Glass Match-up', 'Frost Match-up'],
  h204: ['Glass Compare', 'Frost Compare'],
  pc03: ['Glass Player', 'Frost Player'],
  rs05: ['Glass Roster', 'Frost Roster'],
  st03: ['Glass Leaderboard', 'Frost Leaderboard'],
  tt03: ['Glass Splits', 'Frost Splits'],
  br04: ['Glass Bracket', 'Frost Bracket'],
  nm02: ['Glass Nominees', 'Frost Nominees'],
  nm04: ['Sport Nominees', 'Volt Nominees'],
  vd04: ['Glass Verdict', 'Frost Verdict'],
  wn03: ['Glass Champion', 'Frost Champion'],
  aw02: ['Glass Award', 'Frost Award'],
  qz03: ['Glass Quiz', 'Frost Quiz'],
  qz09: ['Sport Triple', 'Volt Triple'],
  qz11: ['Glass Triple', 'Frost Triple'],
  qz07: ['Glass Split', 'Frost Split'],
  pl02: ['Sport Vote', 'Volt Vote'],
  pl03: ['Glass Vote', 'Frost Vote'],
  aq02: ['Sport Question', 'Volt Question'],
  aq03: ['Glass Question', 'Frost Question'],
  qa02: ['Sport Q&A', 'Volt Q&A'],
  qa03: ['Glass Q&A', 'Frost Q&A'],
  ch02: ['Sport Comment', 'Volt Comment'],
  ch03: ['Glass Comment', 'Frost Comment'],
  qq02: ['Sport Queue', 'Volt Queue'],
  qq03: ['Glass Queue', 'Frost Queue'],
  rq02: ['Sport Request', 'Volt Request'],
  rq03: ['Glass Request', 'Frost Request'],
  al01: ['Clean Alert', 'Signal Alert'],
  al03: ['Glass Alert', 'Frost Alert'],
  al04: ['Sport Alert', 'Volt Alert'],
  pi12: ['Glass Notice Rotator', 'Frost Notice Rotator'],
};

const gathered = withBundledPage(
  [
    { entry: entry('../src/templates/contract.ts'), globalName: 'NOACG_CONTRACT' },
    { entry: entry('../src/model/taxonomy.ts'), globalName: 'NOACG_TAXONOMY' },
    { entry: entry('../src/templates/templateMeta.ts'), globalName: 'NOACG_META' },
    { entry: entry('../src/components/wizard/draft/template.ts'), globalName: 'NOACG_DRAFT' },
  ],
  (page) =>
    page.evaluate(([old, designs]) => {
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
      const designNames = {};
      for (const id of Object.keys(designs)) {
        const v = variants.find((x) => x.id === id);
        if (v) designNames[id] = { variant: v.name, created: v.create().name };
      }
      return {
        designNames,
        catalogNames: variants.map((v) => v.name),
        families: STYLE_FAMILY_LABELS,
        palettes: palettes.map((p) => ({ id: p.id, name: p.name })),
        renders,
        looks,
      };
    }, [PALETTES, DESIGNS]),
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

test('the #3216 design names are the approved list, under the same ids', async () => {
  const { designNames, catalogNames } = await gathered;
  assert.equal(Object.keys(DESIGNS).length, 103);
  for (const [id, [label]] of Object.entries(DESIGNS)) {
    assert.ok(id in designNames, `design id ${id} must not move`);
    assert.equal(designNames[id].variant, label, `design ${id}`);
    assert.equal(designNames[id].created, label, `created template name of ${id}`);
  }
  const old = new Set(Object.values(DESIGNS).map(([, before]) => before));
  for (const name of catalogNames) assert.ok(!old.has(name), `old design name still shown: ${name}`);
  assert.equal(new Set(catalogNames).size, catalogNames.length, 'two designs share a name');
});
