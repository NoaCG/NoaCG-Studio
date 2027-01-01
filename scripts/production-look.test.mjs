// gate: factory
// needs: browser
// guards: src/control/productionLook.ts, src/control/publishedLogoFiles.ts, src/control/cueAdjust.ts, src/control/adjustGeometry.ts, src/control/cueStyle.ts, src/audience/audienceBrand.ts, src/model/shows.ts, src/model/brandSlot.ts, src/export/lookLogo.ts
//
// THE PRODUCTION LOOK AT PLAYOUT (docs/work-specs/playout-adjustments/spec.md, phase 3), in Node:
// the look as the fold's widest scope and `keepStyle` keeping it out (AC-6), what it reaches per
// property over emitted catalog templates, team and severity colours and an imported SVG left alone
// (AC-6), the exceptions and "Clear exceptions", activation, Off, the duplicate and the join page's
// activated-or-captured rule (AC-7). The bulk send's capture and recheck are in
// scripts/graphic-verbs.test.mjs; the journey is e2e/production-controls.spec.ts.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import { emitCatalog } from './catalog-emit.mjs';
import './lib/tsResolve.mjs';

const A = await import('../src/control/cueAdjust.ts');
const G = await import('../src/control/adjustGeometry.ts');
const St = await import('../src/control/cueStyle.ts');
const L = await import('../src/control/productionLook.ts');
const { createPublishedLogoFiles } = await import('../src/control/publishedLogoFiles.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { audienceBrandFor } = await import('../src/audience/audienceBrand.ts');
const { fontById, fontStack } = await import('../src/model/fonts.ts');

const HD = { width: 1920, height: 1080 };
/** A look of Archivo and accent #ff7a00 (the spec's AC-6). */
const LOOK = {
  styleTag: 'clean',
  palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#ff7a00', text: '#ffffff', textDim: '#c8c8c8', panel: '#101820' },
  fontId: 'archivo',
  customFont: null,
};
const OTHER = { ...LOOK, palette: { ...LOOK.palette, accent: '#00a3ff' }, fontId: 'oswald' };
const layer = L.lookLayerOf(LOOK);

describe('the look in the fold', () => {
  test('it is the widest scope: the graphic and the cue win key by key, identity after', () => {
    assert.deepEqual(A.effectiveAdjust(undefined, undefined, layer).vars.accent, '#ff7a00');
    assert.deepEqual(A.effectiveAdjust(undefined, undefined, layer).font, { fontId: 'archivo' });
    const g = { v: 1, vars: { accent: '#00ff00' } };
    const c = { v: 1, font: { fontId: 'oswald' } };
    const eff = A.effectiveAdjust(g, c, layer);
    assert.equal(eff.vars.accent, '#00ff00', 'the graphic over the look');
    assert.equal(eff.vars['panel-bg'], '#101820', 'the look where neither scope sets it');
    assert.deepEqual(eff.font, { fontId: 'oswald' }, 'the cue over the look');
    assert.equal(A.effectiveAdjust(undefined, undefined, undefined).vars, undefined, 'no look, nothing');
  });

  test('keepStyle at either scope keeps the look out, and the scope\'s own style still applies', () => {
    const own = { v: 1, keepStyle: true, vars: { accent: '#00ff00' } };
    const atGraphic = A.effectiveAdjust(own, undefined, layer);
    assert.deepEqual(atGraphic.vars, { accent: '#00ff00' });
    assert.equal(atGraphic.font, undefined);
    const atCue = A.effectiveAdjust({ v: 1, vars: { 'text-color': '#eee' } }, { v: 1, keepStyle: true }, layer);
    assert.deepEqual(atCue.vars, { 'text-color': '#eee' }, 'the graphic\'s own style, never the look');
    assert.equal(A.effectiveAdjust({ v: 2, place: 'tr' }, undefined, layer).vars, undefined, 'a later version\'s record keeps the look out too');
  });

  test('a cue set "As designed" in its Colour row keeps its colours out of the look', () => {
    const reach = { family: true, weight: true, colours: ['accent', 'text-color'] };
    const patch = St.asDesignedPatch('colour', 'cue', undefined, reach);
    const eff = A.effectiveAdjust(undefined, { v: 1, keepStyle: patch.keepStyle }, layer);
    assert.equal(St.resolveStyle(eff, []), null, 'as designed');
  });
});

describe('what the look reaches, over emitted templates (AC-6)', () => {
  let byId;
  before(async () => {
    byId = Object.fromEntries((await emitCatalog({ only: ['lt01', 'sb05', 'al01', 'svg01'] })).map((v) => [v.id, v]));
  });

  test('a lower third takes the face and the accent where it paints them; a scoreboard keeps its team colours; an alert its severities', () => {
    const lt = L.lookLayerFor(layer, byId.lt01);
    assert.equal(lt.vars.accent, '#ff7a00');
    assert.deepEqual(lt.font, { fontId: 'archivo' });
    const style = St.resolveStyle(A.effectiveAdjust(undefined, undefined, lt), []);
    assert.match(style.vars['font-heading'], /Archivo/);
    assert.ok(style.fonts.some((f) => f.family === 'Archivo'));
    for (const id of ['sb05', 'al01']) {
      const on = L.lookLayerFor(layer, byId[id]);
      const vars = St.resolveStyle(A.effectiveAdjust(undefined, undefined, on), [])?.vars ?? {};
      assert.ok(!Object.keys(vars).some((k) => /team|severity|alert|level/.test(k)), `${id} sets none of its exceptions: ${Object.keys(vars)}`);
    }
    assert.match(byId.sb05.js + byId.sb05.css, /--team-a/, 'sb05 lifts its team colours onto its root itself');
    const sbReach = St.styleReach(byId.sb05);
    for (const k of Object.keys(L.lookLayerFor(layer, byId.sb05).vars ?? {})) {
      assert.ok(k === 'display-weight' ? sbReach.weight : sbReach.colours.includes(k), `sb05 takes ${k} only where it paints it`);
    }
  });

  test('an imported SVG takes nothing and sends nothing: it keeps its "as designed" line', () => {
    assert.equal(L.lookLayerFor(layer, byId.svg01), undefined);
    assert.equal(St.reachesAny(St.styleReach(byId.svg01)), false);
    const ctx = St.styleContextFor([byId.svg01], () => L.lookLayerFor(layer, byId.svg01));
    const state = G.cueAdjustState({ id: 'g', savedAt: 't' }, { id: 'c' }, HD, HD, {}, G.NO_GEOMETRY, null, false, ctx);
    assert.equal(state.send, undefined, 'no record, no look on it, no field');
  });

  test('an export resolves the look as air does: the painted graphic takes it, the SVG and a kept cue do not, and the look\'s own face ships', async () => {
    const X = await import('../src/control/exportAppearance.ts');
    const face = { family: 'Brand Sans', format: 'woff2', asset: { path: 'fonts/brand-sans.woff2', data: 'data:font/woff2;base64,AAAA' } };
    const look = { ...LOOK, fontId: null, customFont: face };
    const graphics = [{ id: 'lt' }, { id: 'svg' }];
    const show = { look, lookApplied: true, graphics, cues: [{ id: 'a', sourceId: 'lt' }, { id: 'b', sourceId: 'lt', adjust: { v: 1, keepStyle: true } }, { id: 's', sourceId: 'svg' }] };
    const templates = [{ ...byId.lt01, assets: [] }, { ...byId.svg01, assets: [] }];
    const lookFor = L.lookForOf(show, templates);
    assert.deepEqual(X.adjustedGraphics(graphics, show.cues, lookFor).map((g) => g.id), ['lt'], 'the look reaches the strap, not the artwork');
    assert.deepEqual(X.adjustedGraphics(graphics, show.cues, undefined).map((g) => g.id), ['lt'], 'the kept cue\'s record alone still counts');
    const ctx = L.lookStyleContext(show, templates);
    const out = X.exportAppearances(show, () => HD, { graphics: {}, cues: {} }, ctx.imported, lookFor);
    assert.equal(out.graphics.lt.vars.accent, '#ff7a00');
    assert.match(out.cues.a.vars['font-heading'], /Brand Sans/);
    assert.equal(out.cues.b.vars, undefined, 'the kept cue exports as designed');
    assert.equal(out.graphics.svg, undefined);
    // The face the appearance names ships with the package, from the look's own copy.
    const shipped = St.withAppearanceFaces(templates[0], out.cues.a.fonts, L.withLookAssets(show, templates));
    assert.ok(shipped.assets.some((x) => x.path === L.lookFontRef(look).assetPath && x.data === face.asset.data));
    assert.match(shipped.css, /Brand Sans/);
    // The panel counts the look's own face whether or not it is on.
    assert.equal(L.lookReach([{ name: 'Strap', template: templates[0] }], look, L.lookPanelImported(look, [])).type, 1);
    assert.equal(L.lookReach([{ name: 'Strap', template: templates[0] }], look, []).type, 0, 'without it, nothing resolves');
  });

  test('the reach counts type and accent separately over the pool, and names what it reaches not at all', () => {
    // A graphic painting the accent and not the heading face counts once, for the accent.
    const accentOnly = { css: ':root { --accent: #f00; --font-heading: "Inter"; }\n.bar { background: var(--accent); font-family: Arial; }', js: '' };
    const pool = [
      { name: 'Strap', template: byId.lt01 },
      { name: 'Score', template: byId.sb05 },
      { name: 'Alert', template: byId.al01 },
      { name: 'Quiz art', template: byId.svg01 },
      { name: 'Bar', template: accentOnly },
    ];
    const reach = L.lookReach(pool, LOOK, []);
    const count = (pick) => pool.filter((g) => pick(St.styleReach(g.template))).length;
    assert.equal(reach.pool, 5);
    assert.equal(reach.type, count((r) => r.family));
    assert.equal(reach.accent, count((r) => r.colours.includes('accent')));
    const pair = L.lookReach([pool[0], pool[4]], LOOK, []);
    assert.deepEqual([pair.type, pair.accent], [1, 2], 'counted per property: the bar counts for the accent only');
    assert.deepEqual(reach.untouched, ['Quiz art']);
    // A face no graphic can resolve reaches none of them.
    assert.equal(L.lookReach(pool, { ...LOOK, fontId: null, customFont: { family: 'Mine', format: 'woff2', asset: { path: 'fonts/mine.woff2', data: '' } } }, []).type, 0);
  });
});

describe('the faces a look names reach the document', () => {
  const imported = { ...LOOK, fontId: null, customFont: { family: 'Brand Sans', format: 'woff2', asset: { path: 'fonts/brand-sans.woff2', data: 'data:font/woff2;base64,AAAA' } } };
  // The look's own folder, named by the file's bytes.
  const LOOK_PATH = L.lookFontRef(imported).assetPath;
  const strap = { css: ':root { --font-heading: "Inter"; --accent: #f00; }\n.x { font-family: var(--font-heading); color: var(--accent); }', js: '', assets: [] };

  test('a brand\'s imported typeface resolves from the look\'s own copy, though no pool graphic ships it', () => {
    const show = { look: imported, lookApplied: true, graphics: [{ id: 'g' }] };
    const ctx = L.lookStyleContext(show, [strap]);
    assert.deepEqual(ctx.imported, [{ family: 'Brand Sans', assetPath: LOOK_PATH }]);
    const style = St.resolveStyle(A.effectiveAdjust(undefined, undefined, ctx.lookFor('g')), ctx.imported);
    assert.match(style.vars['font-heading'], /Brand Sans/);
    assert.ok(style.fonts.some((f) => f.family === 'Brand Sans' && f.src === LOOK_PATH));
    // Its bytes are found by path beside the pool, for PREVIEW, the measurer and the export.
    const css = St.facesCss(style.fonts, St.assetDataIn(L.withLookAssets(show, [strap])));
    assert.match(css, /Brand Sans[^}]*data:font\/woff2/);
    // Turned off, what was sent stays on air until the next Take or Update, so its bytes still
    // travel; only the fold stops naming it.
    const off = { ...show, lookApplied: undefined };
    assert.equal(L.withLookAssets(off, [strap]).length, 2, 'the look off: its bytes still beside the pool');
    assert.ok(L.lookImportedFace(off), 'and still carried to air');
    const offCtx = L.lookStyleContext(off, [strap]);
    assert.equal(offCtx.lookFor, undefined, 'but the fold no longer applies the look');
    // A cue that picked the look's face is an exception, so it keeps it once the look is off.
    const picked = St.resolveStyle(A.effectiveAdjust(undefined, { v: 1, font: { family: 'Brand Sans', assetPath: LOOK_PATH } }), offCtx.imported);
    assert.match(picked.vars['font-heading'], /Brand Sans/);
    assert.equal(L.lookImportedFace({ look: LOOK, lookApplied: true }), null, 'a bundled face has no bytes to carry');
    // Published once, with the first graphic, unless a graphic already ships the file.
    const asset = L.lookImportedFace(show).asset;
    const specs = [{ key: 'A', assets: [] }, { key: 'B', assets: [] }];
    const carried = L.withLookFileIn(specs, asset);
    assert.deepEqual(carried.map((g) => g.assets.map((x) => x.path)), [[LOOK_PATH], []]);
    assert.deepEqual(L.withLookFileIn(carried, asset), carried, 'never twice');
    // E3.2a: never into an imported OGraf package, which is not composed; the first NoaCG graphic.
    const behind = L.withLookFileIn([{ key: 'Pkg', assets: [], ograf: { revision: 'r' } }, ...specs], asset);
    assert.deepEqual(behind[0].assets, []);
    assert.ok(behind[1].assets.some((a) => a.path === asset.path));
  });

  test('two brands\' fonts at one file name travel at two paths, so a stage never keeps the first one\'s bytes', () => {
    const other = { ...imported, customFont: { ...imported.customFont, asset: { ...imported.customFont.asset, data: 'data:font/woff2;base64,BBBB' } } };
    assert.match(LOOK_PATH, /^fonts\/look\/[0-9a-f]+\/brand-sans\.woff2$/);
    assert.notEqual(L.lookFontRef(other).assetPath, LOOK_PATH);
    assert.equal(L.lookFontRef(structuredClone(imported)).assetPath, LOOK_PATH, 'the same bytes: the same path');
  });

  test('a scope\'s Type row never offers the look\'s own face, so no record names a path only the current look carries', () => {
    const pool = { family: 'Old Brand', assetPath: 'fonts/old-brand.woff2' };
    const lookFace = { family: 'Brand Sans', assetPath: LOOK_PATH };
    assert.deepEqual(L.pickableFaces([pool, lookFace]), [pool]);
    // While it is the face in effect it stays listed, so the row reads it rather than "As designed".
    assert.deepEqual(L.pickableFaces([pool, lookFace], `i:Brand Sans|${LOOK_PATH}`), [pool, lookFace]);
  });

  test('a pool font at the same file name as the brand\'s never stands in for it', () => {
    // Import paths come from the file name, so two different files can share one.
    const other = { css: '@font-face { font-family: "Old Brand"; src: url("fonts/brand-sans.woff2") format("woff2"); }\n:root { --font-heading: "Old Brand"; }\n.x { font-family: var(--font-heading); }', js: '', assets: [{ path: 'fonts/brand-sans.woff2', data: 'data:font/woff2;base64,OLD0' }] };
    const show = { look: imported, lookApplied: true, graphics: [{ id: 'g' }] };
    const ctx = L.lookStyleContext(show, [other]);
    const style = St.resolveStyle(A.effectiveAdjust(undefined, undefined, ctx.lookFor('g')), ctx.imported);
    const css = St.facesCss(style.fonts, St.assetDataIn(L.withLookAssets(show, [other])));
    assert.match(css, /Brand Sans[^}]*base64,AAAA/, 'the look reads its own bytes');
    assert.doesNotMatch(css, /Brand Sans[^}]*OLD0/);
    const carried = L.withLookFileIn([{ key: 'A', assets: other.assets }], L.lookImportedFace(show).asset);
    assert.deepEqual(carried[0].assets.map((x) => x.data), ['data:font/woff2;base64,OLD0', 'data:font/woff2;base64,AAAA'], 'both files publish');
  });

  test('a label face a look\'s token names is declared with the heading\'s', () => {
    const oswald = fontStack(fontById('oswald'));
    const style = St.resolveStyle(A.effectiveAdjust(undefined, undefined, { vars: { 'font-label': oswald }, font: { fontId: 'archivo' } }), []);
    assert.equal(style.vars['font-label'], oswald);
    assert.ok(style.fonts.some((f) => f.family === 'Oswald'), `the label face ships: ${style.fonts.map((f) => f.family)}`);
  });
});

describe('Send to on-air graphics carries the look beside the place and size held', () => {
  test('the style as the fold gives it now, the frame the graphic holds, and nothing when nothing changes', () => {
    const held = { v: 1, frame: { dx: 10, dy: 0, s: 1, ox: 0, oy: 0 } };
    const style = { vars: { accent: '#ff7a00' } };
    assert.deepEqual(G.lookAppearance({ style }, held), { v: 1, frame: held.frame, vars: { accent: '#ff7a00' } });
    assert.deepEqual(G.lookAppearance({ style: null }, { ...held, vars: { accent: '#ff7a00' } }), held, 'Off takes the look off and keeps the place');
    assert.equal(G.lookAppearance({ style }, { ...held, vars: { accent: '#ff7a00' } }), undefined, 'already applied');
    assert.equal(G.lookAppearance({ style: null }, null), undefined, 'nothing on, nothing held');
    assert.deepEqual(G.lookAppearance({ style: null }, { v: 1, vars: { accent: '#ff7a00' } }), A.IDENTITY, 'the identity when the look was all it held');
  });

  test('its words: all sent, or the partial count first', () => {
    assert.equal(L.lookSentWords({ of: 3, updated: 3, gone: [], changed: [], failed: [] }), 'Look sent to 3 graphics on air.');
    assert.equal(L.lookSentWords({ of: 3, updated: 2, gone: ['Quiz board'], changed: [], failed: [] }), '2 of 3 updated; Quiz board went off air');
    assert.equal(L.lookSentWords({ of: 0, updated: 0, gone: [], changed: [], failed: [] }), 'No graphic is on air, so nothing was sent.');
    // A send carries no font file: a published output lacking the look's face is told so.
    assert.equal(L.lookSentWords({ of: 2, updated: 2, gone: [], changed: [], failed: [] }, ['typeface']), 'Look sent to 2 graphics on air. Publish changes for the published output to show its typeface.');
    assert.equal(L.lookSentWords({ of: 0, updated: 0, gone: [], changed: [], failed: [] }, ['typeface']), 'No graphic is on air, so nothing was sent.', 'nothing sent, nothing to say about it');
    // The face is unpublished only when the graphic that carries it reads differently from what
    // was published; another change since (an accent) says nothing about the face.
    const show = { look: { ...LOOK, fontId: null, customFont: { family: 'Brand Sans', format: 'woff2', asset: { path: 'fonts/brand-sans.woff2', data: 'x' } } }, publishedAt: '2026-10-27T00:00:00Z', graphics: [{ name: 'A' }, { name: 'B' }] };
    assert.equal(L.lookFilesUnpublished(show, { A: '1', B: '9' }, { A: '1', B: '2' }), false, 'the carrier matches: the face is out there');
    assert.equal(L.lookFilesUnpublished(show, { A: '3', B: '2' }, { A: '1', B: '2' }), true);
    assert.equal(L.lookFilesUnpublished({ ...show, publishedAt: undefined }, { A: '3' }, { A: '1' }), false, 'never published: nothing to say');
    assert.equal(L.lookFilesUnpublished(show, { A: '3' }, null), false, 'unknown digests: no claim');
    assert.equal(L.lookFilesUnpublished({ ...show, look: LOOK }, { A: '3' }, { A: '1' }), false, 'a bundled face has no file to miss');
  });
});

describe('a replaced imported face on air is warned before Publish (#1777)', () => {
  const brand = (family, path) => ({ ...LOOK, fontId: null, customFont: { family, format: 'woff2', asset: { path, data: 'x' } } });
  const holds = (family, src) => ({ v: 1, fonts: [{ family, src, weight: [100, 900] }] });
  const pool = [{ assets: [{ path: 'fonts/pool-face.woff2' }] }];
  const now = L.lookImportedFace({ look: brand('New Sans', 'fonts/new.woff2') }).asset.path;
  const show = { look: brand('New Sans', 'fonts/new.woff2') };

  test('only while a graphic on air holds an imported face the next Publish would not carry', () => {
    const applied = { Strap: holds('Old Sans', 'fonts/look/old-1234.woff2'), Bug: holds('Old Sans', 'fonts/look/old-1234.woff2') };
    assert.deepEqual(L.replacedFacesOnAir(show, pool, applied, ['Strap']), ['Old Sans']);
    assert.deepEqual(L.replacedFacesOnAir(show, pool, applied, []), [], 'off air: a Take sends the new face');
    assert.deepEqual(L.replacedFacesOnAir(show, pool, {}, ['Strap']), [], 'nothing held');
  });

  test('never for the current look face, a face a pool graphic ships, or a bundled face', () => {
    assert.deepEqual(L.replacedFacesOnAir(show, pool, { Strap: holds('New Sans', now) }, ['Strap']), []);
    assert.deepEqual(L.replacedFacesOnAir(show, pool, { Strap: holds('Pool Face', 'fonts/pool-face.woff2') }, ['Strap']), []);
    assert.deepEqual(L.replacedFacesOnAir(show, pool, { Strap: holds('Inter', 'fonts/inter.woff2') }, ['Strap']), []);
    assert.deepEqual(L.replacedFacesOnAir({ look: LOOK }, pool, { Strap: holds('Old Sans', 'fonts/look/old-1234.woff2') }, ['Strap']), ['Old Sans'], 'replaced by a bundled face');
  });
});

// ── The brand's logo (#4758): one more thing the look carries, laid over the design's own picture ──
const MARK = { path: 'images/Our mark.png', data: 'data:image/png;base64,AAAA' };
const BRANDED = { ...LOOK, logo: MARK };
/** A design with a place for the organisation's logo, holding a picture of its own. */
const slotted = (over = {}) => ({
  name: 'Bug', html: '<div id="root"><img id="f1" class="lt-logo" src="images/own.png"></div>', css: '', js: '',
  fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }, { field: 'f1', ftype: 'filelist', title: 'Logo', value: 'images/own.png' }],
  settings: {}, assets: [{ path: 'images/own.png', data: 'data:image/png;base64,OWN0' }], ...over,
});
const withLogo = (over = {}) => ({ look: BRANDED, lookApplied: true, lookLogo: true, graphics: [{ id: 'g', name: 'Bug' }], ...over });
const styleOn = (show, template, graphicAdjust, cueAdjust) => {
  const ctx = L.lookStyleContext(show, [template]);
  return St.resolveStyle(A.effectiveAdjust(graphicAdjust, cueAdjust, ctx.lookFor?.('g')), ctx.imported);
};

describe('the look carries the brand\'s logo (#4758)', () => {
  const LOGO_PATH = L.lookLogoFile(withLogo()).path;

  test('into the design\'s own logo slot only, and a graphic that takes nothing else still sends, compares and clears it', () => {
    assert.match(LOGO_PATH, /^images\/look\/[0-9a-f]+\/Our-mark\.png$/);
    const style = styleOn(withLogo(), slotted());
    assert.deepEqual(style, { logo: { field: 'f1', src: LOGO_PATH } }, 'nothing but the logo');
    const sent = A.appearanceOf(null, style);
    assert.deepEqual(sent, { v: 1, logo: { field: 'f1', src: LOGO_PATH } });
    assert.deepEqual(A.readAppearance(JSON.parse(JSON.stringify(sent))), sent, 'reported, stored and read back the same');
    assert.equal(A.isIdentity(sent), false);
    assert.notEqual(A.styleKey(sent), '');
    assert.notEqual(A.measureStyleKey(sent), A.measureStyleKey(null), 'another picture is measured again');
    assert.deepEqual(G.lookAppearance({ style: null }, sent), A.IDENTITY, 'Off, sent, clears it');
    assert.equal(G.lookAppearance({ style }, sent), undefined, 'already on air');
    // Somebody else's mark, a portrait, a design with no slot, an imported package.
    for (const title of ['Sponsor 1', 'Team A logo', 'Photo']) {
      assert.equal(styleOn(withLogo(), slotted({ fields: [{ field: 'f1', ftype: 'filelist', title, value: '' }] })), null, title);
    }
    assert.equal(styleOn(withLogo(), slotted({ html: '<div></div>' })), null, 'the slot is gone from the design');
  });

  test('keepStyle keeps it out at either scope, and its switch or the look\'s own turns it off', () => {
    assert.equal(styleOn(withLogo(), slotted(), { v: 1, keepStyle: true }), null);
    assert.equal(styleOn(withLogo(), slotted(), undefined, { v: 1, keepStyle: true }), null);
    for (const over of [{ lookLogo: false }, { lookLogo: undefined }, { lookApplied: undefined }, { look: LOOK }]) {
      assert.equal(styleOn(withLogo(over), slotted()), null, JSON.stringify(Object.keys(over)));
    }
  });

  test('a style without a logo reads and compares exactly as before there was one', () => {
    const a = { v: 1, vars: { accent: '#ff7a00' }, fonts: [{ family: 'Archivo', src: 'fonts/archivo.woff2', weight: [100, 900] }] };
    assert.equal(A.styleKey(a), JSON.stringify([[['accent', '#ff7a00']], [['Archivo', 'fonts/archivo.woff2', [100, 900], '', '']]]));
    assert.deepEqual(A.readAppearance(a), a);
  });

  test('a logo this build cannot read is dropped, and the rest of the look applies', () => {
    for (const logo of [null, 'x', {}, { field: 'f1' }, { field: 'f1"]', src: LOGO_PATH }, { field: '__proto__', src: LOGO_PATH }, { field: 'f1', src: 'https://elsewhere.example/a.png' }, { field: 'f1', src: 'images/look/../own.png' }, { field: 'f1', src: 'data:image/png;base64,AAAA' }, { field: 'f1', src: 'images/look/a.html' }]) {
      assert.deepEqual(A.readAppearance({ v: 1, vars: { accent: '#fff' }, logo }), { v: 1, vars: { accent: '#fff' } }, JSON.stringify(logo));
    }
  });

  test('a stored brand whose logo no output could draw is a look without one', () => {
    for (const logo of [{ data: MARK.data }, { path: 7, data: MARK.data }, { path: 'images/a.png' }, { path: 'images/a.png', data: new Uint8Array(1) }, { path: 'images/a.html', data: 'data:text/html,x' }, { path: 'images/a.html', data: MARK.data }, { path: 'images/a', data: MARK.data }]) {
      const show = withLogo({ look: { ...LOOK, logo } });
      assert.deepEqual(L.lookFiles(show), []);
      assert.equal(styleOn(show, slotted()), null);
      assert.equal(L.lookReach([{ name: 'Bug', template: slotted() }], show.look, [], true).logo, null);
      assert.equal(L.replacedLogoOnAir(show, {}, ['Bug']), false);
    }
  });

  test('a surface that lacks the file is told no logo, so the design\'s own stays', () => {
    const style = styleOn(withLogo(), slotted());
    assert.deepEqual(St.documentStyle(style, () => null), { vars: null, faces: '' });
    assert.deepEqual(St.documentStyle(style, St.assetDataIn(L.withLookAssets(withLogo(), [slotted()]))).logo, { field: 'f1', data: MARK.data });
  });

  test('its file travels on or off once somebody has chosen it, and never before', () => {
    for (const on of [true, false]) {
      assert.deepEqual(L.lookFiles(withLogo({ lookLogo: on })).map((f) => f.path), [LOGO_PATH]);
      assert.deepEqual(L.lookFiles(withLogo({ lookLogo: on, lookApplied: undefined })).map((f) => f.path), [LOGO_PATH], 'the look off, still on air until it is sent');
    }
    assert.deepEqual(L.lookFiles(withLogo({ lookLogo: undefined })), [], 'a production from before the logo publishes what it always did');
    const show = withLogo({ publishedAt: '2026-12-28T00:00:00Z' });
    assert.equal(L.lookFilesUnpublished(show, { Bug: '2' }, { Bug: '1' }), true);
    assert.equal(L.lookFilesUnpublished({ ...show, lookLogo: undefined }, { Bug: '2' }, { Bug: '1' }), false);
    assert.match(L.lookSentWords({ of: 1, updated: 1, gone: [], changed: [], failed: [] }, ['typeface', 'logo']), /to show its typeface and logo\.$/);
  });

  test('a logo on air that the next Publish would not carry is named', () => {
    const applied = { Bug: { v: 1, logo: { field: 'f1', src: LOGO_PATH } } };
    assert.equal(L.replacedLogoOnAir(withLogo(), applied, ['Bug']), false);
    assert.equal(L.replacedLogoOnAir(withLogo({ lookLogo: false }), applied, ['Bug']), false, 'turned off: still carried');
    assert.equal(L.replacedLogoOnAir(withLogo({ look: { ...LOOK, logo: { ...MARK, data: 'data:image/png;base64,BBBB' } } }), applied, ['Bug']), true, 'replaced');
    assert.equal(L.replacedLogoOnAir(withLogo({ look: LOOK }), applied, ['Bug']), true, 'removed');
    assert.equal(L.replacedLogoOnAir(withLogo({ look: LOOK }), applied, []), false, 'off air');
  });

  test('a picture of what is on air finds a logo only among those the outputs hold (#4824)', () => {
    const face = { path: 'fonts/a.woff2', data: 'data:,face' };
    const next = 'images/look/b/m.png';
    const first = L.publishedLogos(undefined, [{ path: LOGO_PATH, data: MARK.data }, face, { path: next }]);
    assert.deepEqual([...first], [[LOGO_PATH, MARK.data]], 'only a logo, and only with its bytes');
    assert.deepEqual([...L.publishedLogos(first, [{ path: next, data: 'data:,b' }]).keys()], [LOGO_PATH, next], 'a graphic on air may wear the replaced one');
    assert.equal(L.onAirLookFile(withLogo(), new Map(), LOGO_PATH), null, 'chosen here, not published');
    assert.equal(L.onAirLookFile(withLogo(), first, LOGO_PATH), MARK.data);
    assert.equal(L.onAirLookFile(withLogo(), undefined, LOGO_PATH), MARK.data, 'no outputs, or not known');
  });

  test('a saved brand that changed is offered; an equal, deleted or unnamed one is not', () => {
    const show = withLogo({ brandId: 'b' });
    const shuffled = { logo: { data: MARK.data, path: MARK.path }, ...LOOK };
    assert.equal(L.brandIsNewer(show, [{ id: 'b', brand: shuffled }]), false, 'the order of its keys is no change');
    assert.equal(L.brandIsNewer(show, [{ id: 'b', brand: LOOK }]), true, 'its logo was removed');
    assert.equal(L.brandIsNewer(show, []), false, 'deleted: the production keeps its copy');
    assert.equal(L.brandIsNewer({ look: BRANDED }, [{ id: 'b', brand: OTHER }]), false);
  });

  test('the panel counts the places it reaches, and a graphic it alone reaches is not "as designed"', () => {
    const pool = [{ name: 'Bug', template: slotted() }, { name: 'Art', template: { css: '', js: '', html: '', fields: [] } }];
    assert.deepEqual(L.lookReach(pool, BRANDED, [], true), { pool: 2, type: 0, accent: 0, logo: 1, untouched: ['Art'] });
    assert.deepEqual(L.lookReach(pool, BRANDED, [], false).untouched, ['Bug', 'Art']);
    assert.equal(L.lookReach(pool, LOOK, [], true).logo, null);
  });
});

describe('a light panel is a change of tone', () => {
  test('warned for a light panel, translucent or not, never for a dark one or a colour it cannot read', () => {
    assert.equal(L.lightPanel(LOOK), false);
    assert.equal(L.lightPanel({ ...LOOK, palette: { ...LOOK.palette, panel: '#f4f4f4' } }), true);
    assert.equal(L.lightPanel({ ...LOOK, palette: { ...LOOK.palette, panel: 'rgba(12, 14, 18, 0.92)' } }), false, 'the captured default, translucent and dark');
    assert.equal(L.lightPanel({ ...LOOK, palette: { ...LOOK.palette, panel: 'rgba(250, 250, 250, 0.9)' } }), true, 'translucent and light');
    assert.equal(L.lightPanel({ ...LOOK, palette: { ...LOOK.palette, panel: 'not a colour' } }), false);
  });
});

// ── The doors on the production (model/shows.ts), bundled for Node as cue-adjust.test.mjs does ──
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'production-look-'));
after(() => rmSync(dir, { recursive: true, force: true }));

async function loadModule(source) {
  const bundle = await rolldown({ input: path.join(root, source), platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, `${path.basename(source, '.ts')}.mjs`);
  writeFileSync(file, output[0].code);
  return import(pathToFileURL(file).href);
}

test('activation, Off, exceptions, "Clear exceptions", the duplicate and the join page (AC-6, AC-7)', async () => {
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: (k) => stored.delete(k),
    key: (i) => [...stored.keys()][i] ?? null,
    get length() {
      return stored.size;
    },
  };
  try {
    const shows = await loadModule('src/model/shows.ts');
    const template = { name: 'Strap', type: 'lowerThird', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: '<div></div>', css: ':root { --accent: #fa0; --font-heading: "Inter"; }\n.x { color: var(--accent); font-family: var(--font-heading); }', js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }], settings: {}, assets: [], layers: [] };
    const show = shows.createShowNamed('Look');
    shows.addGraphicToShow(show.id, template);
    const read = (id = show.id) => shows.loadShows().find((s) => s.id === id);
    const g = read().graphics[0];
    shows.addShowCue(show.id, g.id);
    const [c1, c2] = read().cues;
    // An old production: a captured look, never turned on. Its graphics change nothing.
    shows.setShowLook(show.id, LOOK);
    assert.equal(L.productionLookOf(read()), null);
    const fold = (record, cue) => {
      const look = L.productionLookOf(record);
      return A.effectiveAdjust(record.graphics[0].adjust, cue.adjust, look ? L.lookLayerFor(L.lookLayerOf(look), template) : undefined);
    };
    assert.equal(St.resolveStyle(fold(read(), read().cues[0]), []), null, 'a captured look styles nothing');
    assert.equal(audienceBrandFor(read().look).accent, '#ff7a00', 'and its join page keeps it');

    // One cue keeps its own style; another graphic-wide exception would count too.
    shows.setCueAdjust(show.id, c2.id, { keepStyle: true, x: 4 });
    assert.deepEqual(L.lookExceptions(read()), [{ graphic: 'Strap', cue: c2.label }]);

    // Duplicate, then turn another brand on in the copy: every cue previews it, the exception
    // survives, the original is unchanged.
    const copy = shows.duplicateShowChecked(show.id).show;
    const saved = [{ id: 'b-autumn', brand: OTHER }];
    const activating = L.lookToActivate({ ...read(copy.id), brandId: 'b-autumn' }, saved);
    assert.notEqual(activating, OTHER, 'copied at activation, never the library\'s object');
    assert.equal(shows.setShowLookApplied(copy.id, true, activating).error, null);
    const dup = read(copy.id);
    assert.equal(dup.lookApplied, true);
    assert.equal(St.resolveStyle(fold(dup, dup.cues[0]), []).vars.accent, '#00a3ff');
    assert.equal(St.resolveStyle(fold(dup, dup.cues[1]), []), null, 'the cue exception survived the duplicate');
    assert.deepEqual(dup.cues[1].adjust, { v: 1, keepStyle: true, x: 4 });
    assert.equal(read().lookApplied, undefined, 'the original is not turned on');
    assert.equal(read().look.palette.accent, '#ff7a00', 'nor restyled');
    assert.equal(audienceBrandFor(dup.look).accent, '#00a3ff', 'the activated look on the copy\'s join page');

    // "Clear exceptions" removes every keepStyle and nothing else of any record.
    const cleared = shows.clearStyleExceptions(copy.id);
    assert.equal(cleared.cleared, 1);
    assert.deepEqual(read(copy.id).cues[1].adjust, { v: 1, x: 4 });
    assert.equal(St.resolveStyle(fold(read(copy.id), read(copy.id).cues[1]), []).vars.accent, '#00a3ff');
    assert.equal(shows.clearStyleExceptions(copy.id).cleared, 0, 'nothing left: no write');

    // Off restores: the activation goes, the look stays for the join page and the wizard.
    assert.equal(shows.setShowLookApplied(copy.id, false).error, null);
    assert.equal(read(copy.id).lookApplied, undefined);
    assert.equal(St.resolveStyle(fold(read(copy.id), read(copy.id).cues[0]), []), null);
    assert.equal(read(copy.id).look.palette.accent, '#00a3ff');

    // On with no look at all is refused; a hand edit names no brand any more.
    const bare = shows.createShowNamed('Bare');
    assert.match(shows.setShowLookApplied(bare.id, true).error, /Choose/);
    shows.editShowLook(copy.id, LOOK, 'b-autumn');
    assert.equal(read(copy.id).brandId, 'b-autumn');
    shows.editShowLook(copy.id, { ...LOOK, fontId: 'inter' }, null);
    assert.equal(read(copy.id).brandId, undefined);

    // A record a later build wrote is kept as it is by "Clear exceptions".
    const all = JSON.parse(stored.get('spx-gfx-shows'));
    all.find((s) => s.id === show.id).cues[0].adjust = { v: 2, keepStyle: true };
    stored.set('spx-gfx-shows', JSON.stringify(all));
    const kept = shows.clearStyleExceptions(show.id);
    assert.equal(kept.unread, 1);
    assert.deepEqual(read().cues[0].adjust, { v: 2, keepStyle: true });
    assert.deepEqual(read().cues[1].adjust, { v: 1, x: 4 }, 'the other exception cleared');
    void c1;
  } finally {
    globalThis.localStorage = previous;
  }
});

test('the logo joins the look when somebody first asks for a brand that has one, and their own Off stays (#4758)', async () => {
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k), key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; } };
  try {
    const shows = await loadModule('src/model/shows.ts');
    const read = (id) => shows.loadShows().find((s) => s.id === id);
    const { id } = shows.createShowNamed('Logo');
    // Captured, and even turned on before there was a logo switch: nobody chose, nothing changes.
    shows.setShowLook(id, BRANDED);
    assert.equal(read(id).lookLogo, undefined);
    shows.editShowLook(id, { ...BRANDED, fontId: 'inter' }, null);
    assert.equal(read(id).lookLogo, undefined, 'a hand edit of the look is not a brand pick');
    shows.editShowLook(id, BRANDED, 'b');
    assert.equal(read(id).lookLogo, true, 'picking the brand is');
    shows.setShowLookLogo(id, false);
    shows.setShowLookApplied(id, true);
    shows.editShowLook(id, { ...BRANDED, fontId: 'oswald' }, 'b');
    assert.equal(read(id).lookLogo, false, 'the newest version, or turning the look on, never turns it back on');
    const plain = shows.createShowNamed('Plain').id;
    shows.setShowLookApplied(plain, true, LOOK);
    assert.equal(read(plain).lookLogo, undefined, 'a look with no logo chooses none');
    shows.setShowLookApplied(plain, true, BRANDED);
    assert.equal(read(plain).lookLogo, true);
  } finally {
    globalThis.localStorage = previous;
  }
});

test('an export bakes the logo where a cue still has the design\'s picture, and nothing it was given changes (#4758)', async () => {
  const { withLookLogoBaked } = await loadModule('src/export/lookLogo.ts');
  const template = slotted({ type: 'bug', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, layers: [] });
  const cue = (id, f1, adjust) => ({ id, sourceId: 'g', label: id, values: f1 === undefined ? {} : { f1 }, ...(adjust ? { adjust } : {}) });
  const keep = { v: 1, keepStyle: true };
  const show = {
    ...withLogo(), id: 's', name: 'S',
    graphics: [{ id: 'g', graphicId: 'lib', name: 'Bug', template }, { id: 'k', name: 'Kept', template, adjust: keep }, { id: 'n', name: 'None', template: { ...template, html: '<div></div>' } }],
    cues: [cue('same', 'images/own.png'), cue('own', 'images/guest.png'), cue('empty', ''), cue('unset'), cue('dotted', './images/own.png'), cue('kept', 'images/own.png', keep), cue('keptUnset', undefined, keep), { ...cue('other', 'images/own.png'), sourceId: 'k' }],
  };
  const library = [{ id: 'lib', name: 'Bug', template, entries: [{ id: 'e', label: 'E', values: { f1: 'images/own.png' } }, { id: 'o', label: 'O', values: { f1: 'images/guest.png' } }] }];
  const before = structuredClone({ show, library });
  const out = withLookLogoBaked(show, library);
  assert.deepEqual({ show, library }, before, 'copies only');
  const LOGO_PATH = L.lookLogoFile(show).path.replace(/^images\/look\/(\w+)\//, 'images/$1-');
  assert.match(LOGO_PATH, /^images\/[^/]+$/, 'where a playout system offers its files');
  const [g, k, n] = out.show.graphics;
  assert.equal(g.template.fields[1].value, LOGO_PATH);
  assert.ok(g.template.html.includes(`src="${LOGO_PATH}"`));
  assert.deepEqual(g.template.assets.map((a) => a.path), ['images/own.png', LOGO_PATH], 'its own file stays for a cue that keeps it');
  assert.equal(k, show.graphics[1], 'a graphic that keeps its style');
  assert.equal(n, show.graphics[2], 'a graphic with no place for one');
  assert.deepEqual(out.show.cues.map((c) => c.values.f1), [LOGO_PATH, 'images/guest.png', '', undefined, LOGO_PATH, 'images/own.png', 'images/own.png', 'images/own.png']);
  const doc = out.library.find((d) => d.id === g.graphicId);
  assert.deepEqual(doc.entries.map((e) => e.values.f1), [LOGO_PATH, 'images/guest.png']);
  assert.equal(out.show.lookLogo, undefined);
  // Connected data that names the design's picture, as on air; a cue that keeps its style keeps it.
  assert.deepEqual(out.baked('g', undefined, { f1: 'images/own.png' }), { f1: LOGO_PATH });
  assert.deepEqual(out.baked('g', { adjust: keep }, { f1: 'images/own.png' }), { f1: 'images/own.png' });
  assert.deepEqual(out.baked('g', undefined, { f1: 'images/guest.png' }), { f1: 'images/guest.png' });
  assert.equal(withLookLogoBaked(out.show, out.library).show, out.show, 'baked once');
  for (const over of [{ lookLogo: false }, { lookLogo: undefined }, { lookApplied: undefined }]) {
    const off = { ...show, ...over };
    assert.equal(withLookLogoBaked(off, library).show, off, 'off: the export it always was');
  }
});

test('a scene file saved for no network keeps the design\'s logo under a cue that keeps its style (#4758)', async () => {
  const { settledLoads } = await loadModule('src/export/showExport.ts');
  const template = slotted({ type: 'bug', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, layers: [] });
  const graphic = { id: 'g', graphicId: 'lib', name: 'Bug', template };
  const saved = (f1) => [{ id: 'lib', name: 'Bug', template, activeEntryId: 'e', entries: [{ id: 'e', label: 'E', values: { f1 } }] }];
  const load = (cue, library, bound) => settledLoads({
    ...withLogo(), id: 's', name: 'S', graphics: [graphic], obsScenes: true, folders: [{ id: 'sc', name: 'Desk', obsScene: true }],
    cues: [{ id: 'c', sourceId: 'g', label: 'C', values: {}, folderId: 'sc', ...cue }],
  }, library, bound).get('g').values.f1;
  const keep = { adjust: { v: 1, keepStyle: true } };
  // What it airs is a live choice, so its own values are not loaded.
  const live = { selection: { v: 1 }, values: { f1: 'images/guest.png' } };
  for (const cue of [keep, { ...live, ...keep }]) {
    assert.equal(load(cue, []), 'images/own.png');
    assert.equal(load(cue, saved('images/own.png')), 'images/own.png');
    assert.equal(load(cue, saved('images/sponsor.png')), 'images/sponsor.png');
    assert.equal(load(cue, [], { Bug: { f1: 'images/feed.png' } }), 'images/feed.png');
  }
  const LOGO_PATH = load({}, saved('images/own.png'));
  assert.match(LOGO_PATH, /^images\/[^/]+-/);
  assert.equal(load(live, saved('images/own.png')), LOGO_PATH);
  assert.equal(load({}, [], { Bug: { f1: 'images/own.png' } }), LOGO_PATH);
  assert.equal(load({ values: { f1: 'images/guest.png' } }, saved('images/own.png')), 'images/guest.png');
});

test('a settled scene file loads the first cue that is not only for a press', async () => {
  const { settledLoads } = await loadModule('src/export/showExport.ts');
  const template = slotted({ type: 'bug', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, layers: [] });
  const cue = (id, extra) => ({ id, sourceId: 'g', label: id, values: {}, folderId: 'sc', ...extra });
  const first = (cues) => settledLoads({ id: 's', name: 'S', graphics: [{ id: 'g', graphicId: 'lib', name: 'Bug', template }], obsScenes: true, folders: [{ id: 'sc', name: 'Desk', obsScene: true }], cues }, []).get('g').cue.id;
  assert.equal(first([cue('goal', { onlyPressed: true }), cue('score')]), 'score');
  assert.equal(first([cue('goal', { onlyPressed: true })]), 'goal', 'its own words, in a file that starts off');
});

describe('the logo files the outputs hold (#4824)', () => {
  const file = (path) => ({ path, data: `data:${path}` });
  const page = (reads, hasLogo = true) => {
    const session = createPlayoutSession('p1');
    const waits = [];
    const files = createPublishedLogoFiles(session, {
      hasLogo: () => hasLogo,
      read: async () => { asked.n += 1; return reads.shift() ?? null; },
      wait: (run) => waits.push(run),
    });
    const asked = { n: 0 };
    const next = async () => { waits.shift()?.(); await new Promise((r) => setImmediate(r)); };
    return { session, files, waits, asked, next, held: () => session.air.get().logos && [...session.air.get().logos.keys()] };
  };
  const [ONE, TWO] = ['images/look/logo-1.png', 'images/look/logo-2.png'];

  test('a failed read keeps the known files, and a later try adds the new one', async () => {
    const p = page([null, [file(TWO), file('fonts/a.woff2')]]);
    p.files.carried([file(ONE)]);
    await p.files.readAgain();
    assert.deepEqual(p.held(), [ONE]);
    await p.next();
    assert.deepEqual(p.held(), [ONE, TWO]);
    assert.equal(p.waits.length, 0);
  });

  test('it gives up after five reads', async () => {
    const p = page([]);
    p.files.carried([file(ONE)]);
    await p.files.readAgain();
    for (let i = 0; i < 8; i += 1) await p.next();
    assert.equal(p.asked.n, 5);
    assert.deepEqual(p.held(), [ONE]);
  });

  test('an ended session reads no more', async () => {
    const p = page([null, [file(TWO)]]);
    p.files.carried([file(ONE)]);
    await p.files.readAgain();
    p.session.dispose();
    await p.next();
    assert.equal(p.asked.n, 1);
  });

  test('without a logo anywhere nothing is read', async () => {
    const p = page([[file(TWO)]], false);
    await p.files.readAgain();
    assert.equal(p.asked.n, 0);
    assert.equal(p.held(), undefined);
  });
});
