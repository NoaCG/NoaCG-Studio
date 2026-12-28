// THE PRODUCTION LOOK AT PLAYOUT (docs/work-specs/playout-adjustments/spec.md, phase 3).
//
// A production's look (model/shows.ts `look`, a `ProjectBrand`) is captured automatically, so it
// reaches air only once somebody turns it on (`lookApplied`). Then it is the WIDEST scope of every
// graphic's style: a cue's own exception over its graphic's default over the look, key by key
// (control/cueAdjust.ts `effectiveAdjust`), and `keepStyle` at either scope keeps it out. Nothing
// here is written into a template: the look travels as the applied appearance's `:root` variables
// and faces, like any other style, and turning it off removes it on the next Take or Update.
//
// A look reaches a graphic only where its stylesheet paints with the property (`styleReach`,
// `cssPaintsWith`): an imported SVG takes nothing and keeps its "as designed" line, team colours
// (`--team-a`, `--team-b`) and alert severities are not contract variables, so they stay.
//
// THE LOGO (#4758) goes the same way, into the field a design keeps for the organisation's own logo
// (model/brandSlot.ts), and only while its own switch is on (`lookLogo`). It stands in for the
// design's own picture and no other: the document judges that (preview/composeDocument.ts).
//
// Pure and Node-tested (scripts/production-look.test.mjs).

import { readAdjust, readFont, styleValue, STYLE_VARS, type FontRef } from '../model/adjust.ts';
import { cssPaintsWith, parseCssColor, relativeLuminance } from '../model/cssVars.ts';
import type { ProjectBrand } from '../model/brand';
import { customFontFaceCss } from '../model/fonts.ts';
import { COLOUR_VARS, SVG_DESIGN_MARKER, bundledFaceOf, faceOf, styleContextFor, styleReach, type ImportedFace, type StyleContext } from './cueStyle.ts';
import type { AssetFile, SpxTemplate } from '../model/types.ts';
import { isForeignGraphic } from '../model/foreignPackage.ts';
import { canonicalJson } from '../backend/unitPatch.ts';
import { contentHash } from '../model/contentHash.ts';
import { LOOK_FONT_DIR, LOOK_LOGO_DIR, isLogoSrc, type AppliedLooks, type LookLayer } from './cueAdjust.ts';
import { brandSlotField } from '../model/brandSlot.ts';
import { isGraphicCue } from '../model/controlCue.ts';

/** The look a production's graphics take: its `look` while it is on, else none. */
export function productionLookOf(show: { look?: ProjectBrand; lookApplied?: true } | null | undefined): ProjectBrand | null {
  return show?.lookApplied && show.look ? show.look : null;
}

/** The look to turn on: the saved brand `brandId` names (copied, so the production never depends on
 *  the library again), else the captured `look`, else none. */
export function lookToActivate(show: { look?: ProjectBrand; brandId?: string }, saved: readonly { id: string; brand: ProjectBrand }[]): ProjectBrand | null {
  const named = show.brandId ? saved.find((b) => b.id === show.brandId)?.brand : undefined;
  return named ? structuredClone(named) : (show.look ?? null);
}

const lookPaths = new Map<string, string>();
/** Where one of the look's own files travels (`LOOK_FONT_DIR`, `LOOK_LOGO_DIR`): by its content. */
function lookAssetPath(asset: { path: string; data?: unknown }, dir = LOOK_FONT_DIR): string {
  const file = dir === LOOK_LOGO_DIR ? (asset.path.split('/').pop() ?? '').replace(/[^\w.-]+/g, '-').replace(/\.{2,}/g, '.') : asset.path.replace(/^fonts\//, '');
  if (typeof asset.data !== 'string') return `${dir}${file}`;
  let hash = lookPaths.get(asset.data);
  if (hash === undefined) {
    hash = contentHash(asset.data);
    if (lookPaths.size > 8) lookPaths.clear();
    lookPaths.set(asset.data, hash);
  }
  return `${dir}${hash}/${file}`;
}

/** The imported faces a scope's Type row offers: never the look's own face to pick. The look gives
 *  it already, and a record naming it would keep a path that only the current look carries, so a
 *  replaced look would leave that record pointing at nothing. While it is the face in effect
 *  (`inEffect`, the row's `i:<family>|<path>` key) it stays listed, so the row reads it; choosing
 *  the option already chosen writes nothing. */
export function pickableFaces(imported: readonly ImportedFace[], inEffect?: string): ImportedFace[] {
  return imported.filter((f) => !f.assetPath.startsWith(LOOK_FONT_DIR) || `i:${f.family}|${f.assetPath}` === inEffect);
}

/** The face a look names, as a record reference (model/adjust.ts `readFont`), or undefined. */
export function lookFontRef(look: ProjectBrand): FontRef | undefined {
  if (look.customFont) {
    const ref = readFont({ family: look.customFont.family, assetPath: lookAssetPath(look.customFont.asset) });
    return ref && ref !== 'designed' ? ref : undefined;
  }
  return look.fontId ? { fontId: look.fontId } : undefined;
}

/** Whether the saved brand this production's look was taken from has changed since. */
export function brandIsNewer(show: { look?: ProjectBrand; brandId?: string }, saved: readonly { id: string; brand: ProjectBrand }[]): boolean {
  const named = show.brandId ? saved.find((b) => b.id === show.brandId)?.brand : undefined;
  return !!named && !!show.look && canonicalJson(named) !== canonicalJson(show.look);
}

/** What the look reads of a production. */
type LookShow = { look?: ProjectBrand; lookApplied?: true; lookLogo?: boolean };

/** A look's logo at the path a style names it by, or null for none, and for one no output would
 *  draw: a stored or imported brand can hold any file (packs/graphicsPack.ts). */
export function logoFileOf(look: ProjectBrand | null | undefined): AssetFile | null {
  const logo = look?.logo;
  if (!logo || typeof logo.path !== 'string' || typeof logo.data !== 'string' || !logo.data.startsWith('data:image/')) return null;
  const path = lookAssetPath(logo, LOOK_LOGO_DIR);
  return isLogoSrc(path) ? { ...logo, path } : null;
}

/** THE LOOK'S LOGO FILE, at the path a style names it by, once somebody has chosen it for this
 *  production. On or off, for the reason `lookImportedFace` gives. Null while nobody has: such a
 *  production's publish is what it always was. */
export function lookLogoFile(show: LookShow | null | undefined): AssetFile | null {
  return show?.lookLogo === undefined ? null : logoFileOf(show.look);
}

/** The look's own files, which travel with a production: its imported face and its logo. */
export function lookFiles(show: LookShow | null | undefined): AssetFile[] {
  return [lookImportedFace(show)?.asset, lookLogoFile(show)].filter((a): a is AssetFile => !!a);
}

/** The look as one scope of the fold, before any graphic: the four colours, the shape tokens a
 *  record may set (the heading weight among them), and the face. A value that could leave its
 *  declaration is dropped (`styleValue`), as a record's is. */
export function lookLayerOf(look: ProjectBrand): LookLayer {
  const vars: Record<string, string> = {};
  const set = (k: string, v: unknown) => {
    if (styleValue(v) && v.trim() !== '') vars[k] = v.trim();
  };
  set('accent', look.palette.accent);
  set('text-color', look.palette.text);
  set('text-dim', look.palette.textDim);
  set('panel-bg', look.palette.panel);
  for (const [k, v] of Object.entries(look.tokens ?? {})) if (STYLE_VARS.includes(k)) set(k, v);
  const font = lookFontRef(look);
  return { ...(Object.keys(vars).length > 0 ? { vars } : {}), ...(font ? { font } : {}) };
}

/** What the look reads of a graphic. */
type LookTemplate = { css: string; js: string } & Partial<Pick<SpxTemplate, 'foreign' | 'fields' | 'html'>>;

/** The field a design keeps for the organisation's own logo, or null. */
const logoSlotOf = (t: LookTemplate): string | null => (t.fields && t.html !== undefined ? (brandSlotField({ fields: t.fields, html: t.html })?.field ?? null) : null);

/** THE LOOK ON ONE GRAPHIC: only what its stylesheet paints with, so a graphic that paints none of
 *  it (an imported SVG) takes nothing and sends nothing. Undefined for nothing. */
export function lookLayerFor(
  layer: LookLayer,
  template: LookTemplate,
  /** The logo's path, while it is on. */
  logo?: string,
): LookLayer | undefined {
  const reach = styleReach(template);
  const vars: Record<string, string> = {};
  const artwork = template.js.includes(SVG_DESIGN_MARKER);
  for (const [k, v] of Object.entries(layer.vars ?? {})) {
    const paints =
      k === 'display-weight' ? reach.weight : (COLOUR_VARS as readonly string[]).includes(k) ? (reach.colours as string[]).includes(k) : !artwork && cssPaintsWith(template.css, k);
    if (paints) vars[k] = v;
  }
  const font = reach.family ? layer.font : undefined;
  const slot = logo ? logoSlotOf(template) : null;
  if (Object.keys(vars).length === 0 && !font && !slot) return undefined;
  return { ...(Object.keys(vars).length > 0 ? { vars } : {}), ...(font ? { font } : {}), ...(slot ? { logo: { field: slot, src: logo! } } : {}) };
}

/** THE LOOK ON EACH POOL GRAPHIC of a production while it is on, by pool graphic id (the fold's
 *  `lookFor`), or undefined when it is off. `templates` are the pool's, in pool order. An imported
 *  OGraf package takes none, whatever its stylesheet paints with (playout adjustments AC-10). */
export function lookForOf(
  show: (LookShow & { graphics: readonly { id: string }[] }) | null | undefined,
  templates: readonly LookTemplate[],
): ((graphicId: string) => LookLayer | undefined) | undefined {
  const look = productionLookOf(show);
  if (!look || !show) return undefined;
  const layer = lookLayerOf(look);
  const logo = show.lookLogo ? lookLogoFile(show)?.path : undefined;
  const byId = new Map(show.graphics.map((g, i) => [g.id, templates[i] && !isForeignGraphic(templates[i]) ? lookLayerFor(layer, templates[i], logo) : undefined] as const));
  return (graphicId) => byId.get(graphicId);
}

/** THE LOOK'S IMPORTED FACE, as the fold resolves faces, and the one place its bytes come from: the
 *  look's own copy (`customFont.asset`, at `lookAssetPath`), so a brand's imported typeface reaches
 *  a production whose graphics never shipped it. On or off: a look sent and then turned off stays
 *  on air until the next Take or Update, and a rebuilt monitor or reloaded output still needs its
 *  bytes. Null for a bundled face. */
export function lookImportedFace(show: { look?: ProjectBrand } | null | undefined): { face: ImportedFace; asset: AssetFile } | null {
  const look = show?.look;
  const ref = look && lookFontRef(look);
  if (!look?.customFont || !ref || 'fontId' in ref) return null;
  return { face: { family: ref.family, assetPath: ref.assetPath }, asset: { ...look.customFont.asset, path: ref.assetPath } };
}

/** The faces the Look panel counts and weighs a look with, on or off: the pool's, and the look's
 *  own imported face, so a brand picked while the look is off reads what it will reach. */
export function lookPanelImported(look: ProjectBrand, imported: readonly ImportedFace[]): ImportedFace[] {
  const ref = lookFontRef(look);
  if (!ref || 'fontId' in ref || imported.some((f) => f.family === ref.family && f.assetPath === ref.assetPath)) return [...imported];
  return [...imported, { family: ref.family, assetPath: ref.assetPath }];
}

/** A production's style context: its pool's imported faces, the look's imported face beside them
 *  (on or off: the look layer's face must resolve and its weights be known), and the look on each
 *  graphic while it is on (`lookForOf`). */
export function lookStyleContext(
  show: (LookShow & { graphics: readonly { id: string }[] }) | null | undefined,
  templates: readonly (LookTemplate & { assets: readonly { path: string }[] })[],
): StyleContext {
  const ctx = styleContextFor(templates, lookForOf(show, templates));
  const own = lookImportedFace(show);
  if (!own || ctx.imported.some((f) => f.family === own.face.family && f.assetPath === own.face.assetPath)) return ctx;
  return { ...ctx, imported: [...ctx.imported, own.face] };
}

/** The pool with the look's own files beside it, where a surface reads a file's bytes by path
 *  (`assetDataIn`, `withAppearanceFaces`). */
export function withLookAssets<T extends { assets: readonly AssetFile[] }>(show: LookShow | null | undefined, pool: readonly T[]): (T | { css: string; assets: AssetFile[] })[] {
  const own = lookImportedFace(show);
  const logo = lookLogoFile(show);
  const beside = logo ? [{ css: '', assets: [logo] }] : [];
  // The look's own face with its licence, when it has one, so a copy of it can carry that too.
  // An entry for its licence even when a pool graphic already holds the bytes (that copy may predate it).
  const font = show?.look?.customFont;
  const css = own && font?.licence ? customFontFaceCss({ ...font, family: own.face.family, asset: own.asset }) : '';
  if (!own) return [...pool, ...beside];
  const held = pool.some((t) => t.assets.some((a) => a.path === own.asset.path));
  return [...pool, ...(held ? (css ? [{ css, assets: [] }] : []) : [{ css, assets: [own.asset] }]), ...beside];
}

/** Whether the published output still lacks one of the look's own files: the graphic Publish carries
 *  it with (the first) reads differently now from what was published. Another change since the
 *  last Publish, an accent say, says nothing about them. Unknown digests: unknown, false. */
export function lookFilesUnpublished(
  show: LookShow & { publishedAt?: string; graphics: readonly { name: string }[] },
  local: Readonly<Record<string, string>>,
  published: Readonly<Record<string, string>> | null | undefined,
): boolean {
  const first = show.graphics[0];
  if (!show.publishedAt || lookFiles(show).length === 0 || !first || !published || !(first.name in published) || !(first.name in local)) return false;
  return local[first.name] !== published[first.name];
}

/** THE REPLACED FACES STILL ON AIR (#1777): the families of imported faces a graphic on air holds
 *  applied that the next Publish would not carry, because the look's face was replaced and no pool
 *  graphic ships that file. A reloaded output would draw those graphics in the fallback face until
 *  their next Take or Update, so the Look panel says so before Publish. */
export function replacedFacesOnAir(
  show: { look?: ProjectBrand } | null | undefined,
  pool: readonly { assets: readonly { path: string }[] }[],
  applied: AppliedLooks,
  onAir: readonly string[],
): string[] {
  const carried = new Set(pool.flatMap((t) => t.assets.map((a) => a.path)));
  const own = lookImportedFace(show);
  if (own) carried.add(own.asset.path);
  const out = new Set<string>();
  for (const graphic of onAir) {
    for (const f of applied[graphic]?.fonts ?? []) if (!bundledFaceOf(f) && !carried.has(f.src)) out.add(f.family);
  }
  return [...out];
}

/** THE REPLACED LOGO STILL ON AIR, for the same reason: the look's logo was replaced or removed, and
 *  a reloaded output would show the design's own until the graphic's next Take or Update. */
export function replacedLogoOnAir(show: LookShow | null | undefined, applied: AppliedLooks, onAir: readonly string[]): boolean {
  const carried = lookLogoFile(show)?.path;
  return onAir.some((graphic) => !!applied[graphic]?.logo && applied[graphic].logo!.src !== carried);
}

/** THE LOGO FILES THE OUTPUTS HOLD, as this page knows them (`AirPart.logos`): those of the version
 *  just read or published, after the ones it knew, since a graphic on air may wear a replaced one. */
export function publishedLogos(held: ReadonlyMap<string, string> | undefined, files: readonly { path: string; data?: unknown }[]): ReadonlyMap<string, string> {
  const out = new Map(held);
  for (const f of files) if (isLogoSrc(f.path) && typeof f.data === 'string') out.set(f.path, f.data);
  return out;
}

/** WHERE A PICTURE OF WHAT IS ON AIR FINDS THE LOOK'S FILES: a logo only among those the outputs hold,
 *  once that is known, so PROGRAM never shows one they cannot draw (#4824); every other file, and a
 *  logo while it is not known, in the production's own record. */
export function onAirLookFile(show: LookShow | null | undefined, logos: ReadonlyMap<string, string> | undefined, src: string): string | null {
  if (logos && isLogoSrc(src)) return logos.get(src) ?? null;
  const data = lookFiles(show).find((a) => a.path === src)?.data;
  return typeof data === 'string' ? data : null;
}

/** A published payload's graphics with one of the look's files carried once, by the first
 *  graphic, unless one already ships that file: every stage reads a file's bytes from any graphic
 *  of the production (output/stage.ts `assetData`). */
export function withLookFileIn<G extends { assets: readonly { path: string; data: string }[]; ograf?: unknown }>(graphics: readonly G[], asset: AssetFile): G[] {
  // The first NoaCG graphic: an imported OGraf package is never composed, so a face in its files
  // would reach no document (E3.2a).
  const at = graphics.findIndex((g) => g.ograf === undefined);
  if (at < 0 || typeof asset.data !== 'string' || graphics.some((g) => g.assets.some((a) => a.path === asset.path))) return [...graphics];
  return graphics.map((g, i) => (i === at ? { ...g, assets: [...g.assets, { path: asset.path, data: asset.data }] } : g));
}

/** One pool graphic as the Look panel counts it. */
export interface LookPoolGraphic {
  name: string;
  template: LookTemplate;
}

/** THE REACH, PER PROPERTY, OVER THE POOL: how many graphics the look's typeface reaches (the face
 *  must resolve and the graphic paint with `--font-heading`) and how many its accent reaches,
 *  counted separately, over every graphic of the pool; and the graphics it reaches not at all. */
export interface LookReach {
  pool: number;
  type: number;
  accent: number;
  /** Graphics with a place for the logo, or null while the look has none to give. */
  logo: number | null;
  /** Graphics the look reaches in nothing: their type and colour are the artwork's own. */
  untouched: string[];
}

export function lookReach(pool: readonly LookPoolGraphic[], look: ProjectBrand, imported: readonly ImportedFace[], logoOn = false): LookReach {
  const layer = lookLayerOf(look);
  const faceResolves = !!faceOf(layer.font, imported);
  let type = 0;
  let accent = 0;
  let logo = 0;
  const has = !!logoFileOf(look);
  const untouched: string[] = [];
  for (const g of pool) {
    const on = isForeignGraphic(g.template) ? undefined : lookLayerFor(layer, g.template);
    if (on?.font && faceResolves) type += 1;
    if (on?.vars?.accent) accent += 1;
    const slot = has && !isForeignGraphic(g.template) && logoSlotOf(g.template);
    if (slot) logo += 1;
    if (!on && !(slot && logoOn)) untouched.push(g.name);
  }
  return { pool: pool.length, type, accent, logo: has ? logo : null, untouched };
}

/** A scope that keeps its own style out of the look (`keepStyle`). */
export interface LookException {
  graphic: string;
  /** The cue's label, or null for the graphic's default. */
  cue: string | null;
}

/** Every exception in the production: each pool graphic and each cue whose record keeps its style. */
export function lookExceptions(show: { graphics: readonly { id: string; name: string; adjust?: unknown }[]; cues?: readonly { sourceId?: string; label: string; adjust?: unknown; source?: string }[] }): LookException[] {
  const keeps = (raw: unknown) => {
    const r = readAdjust(raw);
    return r.status === 'ok' && !!r.record.keepStyle;
  };
  const out: LookException[] = [];
  for (const g of show.graphics) if (keeps(g.adjust)) out.push({ graphic: g.name, cue: null });
  for (const c of show.cues ?? []) {
    if (!isGraphicCue(c) || !keeps(c.adjust)) continue;
    const g = show.graphics.find((x) => x.id === c.sourceId);
    if (g) out.push({ graphic: g.name, cue: c.label });
  }
  return out;
}

/** A LIGHT PANEL is a change of tone: allowed, and warned, since most designs are drawn for dark
 *  panels (docs/CATALOG_VARIETY.md §5: a dark-to-light change breaks 148 of 459 designs). */
export function lightPanel(look: ProjectBrand): boolean {
  const panel = parseCssColor(look.palette.panel);
  return !!panel && relativeLuminance(panel) > 0.5;
}

/** What a send to on-air graphics came to, in one line: "Look sent to 3 graphics on air", or the
 *  partial count first, "2 of 3 updated; Quiz board went off air". */
export function lookSentWords(
  r: { of: number; updated: number; gone: readonly string[]; changed: readonly string[]; failed: readonly { graphic: string; note: string }[] },
  /** What the published output does not hold yet of the look's own files ("typeface", "logo"): a
   *  send carries no file, so it draws the fallback there until the next Publish. */
  unpublished: readonly string[] = [],
): string {
  const words = sentWords(r);
  return unpublished.length > 0 && r.updated > 0 ? `${words} Publish changes for the published output to show its ${unpublished.join(' and ')}.` : words;
}

function sentWords(r: Parameters<typeof lookSentWords>[0]): string {
  if (r.of === 0) return 'No graphic is on air, so nothing was sent.';
  if (r.updated === r.of) return r.of === 1 ? 'Look sent to the graphic on air.' : `Look sent to ${r.of} graphics on air.`;
  const why = [
    ...(r.gone.length > 0 ? [`${r.gone.join(', ')} went off air`] : []),
    ...(r.changed.length > 0 ? [`${r.changed.join(', ')} took another cue`] : []),
    ...r.failed.map((f) => `${f.graphic}: ${f.note}`),
  ];
  return `${r.updated} of ${r.of} updated; ${why.join('; ')}`;
}
