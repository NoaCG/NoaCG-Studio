// PLACE AND SIZE, FROM RECORD TO AIR (docs/work-specs/playout-adjustments/spec.md, phase 1).
//
// A cue's adjustment is the fold of two scopes, member by member, narrowest winning: the cue's own
// exception over its pool graphic's default (model/adjust.ts holds the record). Identity (no nudge,
// scale 1) applies after the fold, never before, or a cue that sets only `place` would mask the
// graphic's `x`. The page resolves the fold against the graphic's MEASURED box into one APPLIED
// APPEARANCE, which is what travels on the `update` message (`appearance`, beside `data`) and what
// every surface applies and restores: a `translate(dx, dy) scale(s)` about the pivot (ox, oy), on the
// frame NoaCG owns, in production px. Receivers measure only to resolve a Take's place hint
// (`PlaceHint`, live-publishing W1), before they first show the graphic.
//
// THE WIRE'S FOUR RULES, each a test (scripts/cue-adjust.test.mjs):
//   1. an `update` without `appearance` keeps the one applied (the ± block, a data row);
//   2. Take and a full Update carry the complete effective appearance, an explicit identity when
//      nothing is left of an earlier one, and nothing at all for a graphic nobody adjusted;
//   3. applying an appearance replaces the previous one, never multiplies it;
//   4. recovery restores the last applied appearance, never newer preparation.
//
// Pure and Node-tested; type imports aside, it imports only ./adjust.ts and the floor table.

import { rowsOf, readAdjust, styleValue, NUDGE_MAX, SCALE_MAX, SCALE_MIN, STYLE_VARS, ZONES, type AdjustRecord, type FontRef, type NudgeRange, type Zone9 } from '../model/adjust.ts';
import { typeFloorFor } from '../model/designRules.ts';
import { isColourVar, isPaintVar, plainColour } from '../model/paintNames.ts';

/** A rectangle in a graphic document's px, which is production px: a frame sits at the stage
 *  origin at its own resolution, unscaled. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the graphic's document answered about itself once settled (preview/settleGraphic.ts
 *  `reportGraphicBox`): the information box (its text and pictures), the painted extent (everything
 *  it paints, decoration included), both clipped, and the smallest text it draws. A document whose
 *  motion never parks reports a painted extent and no information box. */
export interface Measurement {
  info: Rect | null;
  paint: Rect | null;
  /** The smallest rendered text, in px, or null when it draws none. */
  minText: number | null;
  /** All it paints is pictures fitted whole into the frame (`object-fit: contain`): an uploaded logo
   *  or photo, no words and nothing behind it. */
  pictures?: true;
}

/** The frame transform that travels. */
export interface AppearanceFrame {
  dx: number;
  dy: number;
  s: number;
  ox: number;
  oy: number;
}

/** A face the document must be able to resolve, by identity: the bytes come from the surface's own
 *  asset road (control/cueStyle.ts `facesCss`), never over the wire. */
export interface FontDeclaration {
  family: string;
  /** `fonts/<file>` for a bundled face, the asset path a pool graphic ships an imported one at. */
  src: string;
  /** The supported range as declared (model/fonts.ts: a static or imported face declares 100-900). */
  weight: [number, number];
  style?: 'normal' | 'italic';
  unicodeRange?: string;
}

/** THE LOOK'S LOGO ON A GRAPHIC (control/productionLook.ts): the field its design keeps for the
 *  organisation's own logo, and the picture by path, named by its content. Never the bytes, and never
 *  a value: the document draws it only where the field holds the design's own picture
 *  (preview/composeDocument.ts), so a cue's or a feed's own picture is always the one shown. */
export interface LogoSlot {
  field: string;
  src: string;
  /** On an output that does not hold `src` yet: the look's logo the graphic drew before, which it goes
   *  on drawing until a publish brings the new file (`standInLogo`). An output writes it and
   *  its report carries it, so a reload draws the same; a page keeps it beside what is on air. No
   *  press sends it. */
  was?: string;
}

/** `look` as an output that holds the files `holds` names takes it over `before`, what the graphic
 *  held: a logo whose file is not here names the one it stands in with, if it drew one. */
export function standInLogo<A extends AppearanceStyle>(look: A, before: AppearanceStyle | null | undefined, holds: (src: string) => boolean): A {
  if (!look.logo) return look;
  const { field, src, was } = look.logo;
  const drawn = holds(src) ? undefined : [before?.logo?.src, before?.logo?.was, was].find((s) => s !== undefined && s !== src && holds(s));
  return drawn === was ? look : { ...look, logo: { field, src, ...(drawn ? { was: drawn } : {}) } };
}

/** What travels on `update.appearance` and what is restored: the frame transform (phase 1) and the
 *  style, `:root` variables by name without dashes plus the faces they name (phase 2). Every member
 *  absent is the identity. A receiver that predates a member ignores it. */
export interface AppliedAppearance {
  v: 1;
  frame?: AppearanceFrame;
  vars?: Record<string, string>;
  fonts?: FontDeclaration[];
  /** The production look's logo in the graphic's own logo slot (`LogoSlot`). */
  logo?: LogoSlot;
  /** What `frame` was resolved from, on a Take's or an Update's appearance whose preset or size is
   *  tied to the graphic's box (`withSource`). An output that restarts on a newer design of the
   *  graphic resolves it again against that design's box (output/main.ts); otherwise it moves
   *  nothing, and an older output ignores it. */
  from?: PlaceHint;
}

export const IDENTITY: AppliedAppearance = { v: 1 };

export interface Size {
  width: number;
  height: number;
}

/** The fold of the two scopes: each member and where it came from. */
export interface EffectiveAdjust {
  place?: Zone9;
  x?: number;
  y?: number;
  scale?: number;
  anchor?: Zone9;
  /** The style variables, folded key by key; an empty value is "as designed" at the scope that won. */
  vars?: Record<string, string>;
  /** The heading face, or 'designed'. */
  font?: FontRef | 'designed';
  /** The production look's logo; no scope of a graphic or cue sets one. */
  logo?: LogoSlot;
  keepStyle?: true;
  /** Which members the cue itself sets (any `vars` key counts as `vars`). */
  own: (keyof Omit<AdjustRecord, 'v'>)[];
  /** A scope holds a record written by a later build: editing it is refused. */
  readOnly: boolean;
  /** Either scope holds anything at all. */
  any: boolean;
}

const MEMBERS = ['place', 'x', 'y', 'scale', 'anchor', 'font', 'keepStyle'] as const;

/** The production look's style as the fold's widest scope (phase 3, control/productionLook.ts
 *  `lookLayerFor`): the variables and the face an activated look sets on this graphic, already
 *  limited to what its stylesheet paints with. */
export type LookLayer = Pick<AdjustRecord, 'vars' | 'font'> & { logo?: LogoSlot };

/** Fold the cue's exception over the graphic's default, member by member, over the production
 *  look's style when one is on (`look`). `keepStyle` at either scope keeps the look out; the
 *  scope's own style still applies. A later version's record applies nothing (rollback: an unknown
 *  record is ignored on read). */
export function effectiveAdjust(graphicRaw: unknown, cueRaw: unknown, look?: LookLayer | null): EffectiveAdjust {
  const g = readAdjust(graphicRaw);
  const c = readAdjust(cueRaw);
  const out: EffectiveAdjust = { own: [], readOnly: g.status === 'read-only' || c.status === 'read-only', any: false };
  // The cue's pivot counts only beside a place or size of its own (issue #3442): earlier builds
  // stamped one on a cue's first colour too, and a cue that moves with its graphic pivots with it.
  const cuePlaces = rowsOf(c).place;
  for (const key of MEMBERS) {
    const fromCue = c.status === 'ok' && (key !== 'anchor' || cuePlaces) ? c.record[key] : undefined;
    const fromGraphic = g.status === 'ok' ? g.record[key] : undefined;
    const value = fromCue ?? fromGraphic;
    if (value === undefined) continue;
    (out as unknown as Record<string, unknown>)[key] = value;
    if (fromCue !== undefined) out.own.push(key);
  }
  // Style variables fold KEY BY KEY: a cue that sets its accent alone still takes the graphic's face.
  const gv = g.status === 'ok' ? g.record.vars : undefined;
  const cv = c.status === 'ok' ? c.record.vars : undefined;
  // The look sits under both scopes, and a later version's record at either keeps it out too: what
  // that build meant there is unknown, so nothing is laid over it.
  const lookOn = !!look && !out.keepStyle && !out.readOnly;
  const lv = lookOn ? look!.vars : undefined;
  if (gv || cv || lv) {
    out.vars = { ...lv, ...gv, ...cv };
    if (cv) out.own.push('vars');
  }
  if (lookOn && out.font === undefined && look!.font !== undefined) out.font = look!.font;
  if (lookOn && look!.logo) out.logo = look!.logo;
  out.any = graphicRaw !== undefined || cueRaw !== undefined;
  return out;
}

/** The safe area at 1080p (src/templates/shared/base.ts `zoneDecls`), scaled to the stage. */
export function safeInsets(stage: Size): { left: number; right: number; top: number; bottom: number } {
  const sx = stage.width / 1920;
  const sy = stage.height / 1080;
  return { left: 120 * sx, right: 120 * sx, top: 86 * sy, bottom: 119 * sy };
}

const col = (z: Zone9) => z[1] as 'l' | 'c' | 'r';
const row = (z: Zone9) => z[0] as 't' | 'm' | 'b';

/** The zone a box's centre falls in, by thirds of the frame. */
export function zoneOf(box: Rect, frame: Size): Zone9 {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const c = cx < frame.width / 3 ? 'l' : cx > (2 * frame.width) / 3 ? 'r' : 'c';
  const r = cy < frame.height / 3 ? 't' : cy > (2 * frame.height) / 3 ? 'b' : 'm';
  return (r + c) as Zone9;
}

/** A box's point for a zone: its corner, edge midpoint or centre. */
export function pointOf(box: Rect, zone: Zone9): { x: number; y: number } {
  const x = col(zone) === 'l' ? box.x : col(zone) === 'r' ? box.x + box.w : box.x + box.w / 2;
  const y = row(zone) === 't' ? box.y : row(zone) === 'b' ? box.y + box.h : box.y + box.h / 2;
  return { x, y };
}

/** Where a preset puts that point of the box: on the stage's safe area, or its centre line. */
export function presetPoint(place: Zone9, stage: Size): { x: number; y: number } {
  const inset = safeInsets(stage);
  const x = col(place) === 'l' ? inset.left : col(place) === 'r' ? stage.width - inset.right : stage.width / 2;
  const y = row(place) === 't' ? inset.top : row(place) === 'b' ? stage.height - inset.bottom : stage.height / 2;
  return { x, y };
}

/** The translate a preset needs for this box (before nudges). */
export function presetOffset(place: Zone9, box: Rect, stage: Size): { dx: number; dy: number } {
  const from = pointOf(box, place);
  const to = presetPoint(place, stage);
  return { dx: to.x - from.x, dy: to.y - from.y };
}

/** A painted extent that touches both horizontal edges of its frame within 1 px: a band. A picture
 *  alone is one only where it fills the whole frame: a wide logo is as wide as the frame because it
 *  was fitted into it, and has no edges to keep there (issue #5423). */
export function spansFrame(m: Measurement | null, frame: Size): boolean {
  const p = m?.paint;
  if (!p || p.x > 1 || p.x + p.w < frame.width - 1) return false;
  return !m.pictures || (p.y <= 1 && p.y + p.h >= frame.height - 1);
}

/** Why a part of the block cannot act, or null when everything can. */
export type GeometryLimit = 'none' | 'spans' | 'no-presets' | null;

/** What the measurement allows: presets need an information box; a band moves vertically only. */
export function geometryLimit(m: Measurement | null, frame: Size): GeometryLimit {
  if (!m || (!m.info && !m.paint)) return 'none';
  if (spansFrame(m, frame)) return 'spans';
  if (!m.info) return 'no-presets';
  return null;
}

/** The pivot's zone for the fold: the preset's, else the anchor, else the box's own zone. */
export function pivotZone(eff: Pick<EffectiveAdjust, 'place' | 'anchor'>, box: Rect | null, frame: Size): Zone9 {
  return eff.place ?? eff.anchor ?? (box ? zoneOf(box, frame) : 'mc');
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** How far a frame's translate reaches each way on the stage: 8 px of it always stay on. */
const travel = (stage: Size) => ({ x: Math.min(NUDGE_MAX, stage.width - 8), y: Math.min(NUDGE_MAX, stage.height - 8) });

/** The nudges that still move this cue: past either end the translate `resolveFrame` answers stays
 *  where it is. A preset with no measurement yet has no known end, so nothing narrows it. */
export function nudgeRange(eff: Pick<EffectiveAdjust, 'place'>, m: Measurement | null, frame: Size, stage: Size): NudgeRange {
  const limit = geometryLimit(m, frame);
  if (limit === 'none' && eff.place) return { x: [-NUDGE_MAX, NUDGE_MAX], y: [-NUDGE_MAX, NUDGE_MAX] };
  const preset = limit === null && eff.place ? presetOffset(eff.place, m!.info!, stage) : { dx: 0, dy: 0 };
  const max = travel(stage);
  return { x: [Math.ceil(-max.x - preset.dx), Math.floor(max.x - preset.dx)], y: [Math.ceil(-max.y - preset.dy), Math.floor(max.y - preset.dy)] };
}

/**
 * Resolve the fold against the measurement into the frame transform, or null for the identity.
 * `frame` is the graphic's own resolution, `stage` the production's. With no measurement the preset
 * waits and the nudge and size act about the anchor's point of the whole frame; a band ignores
 * the preset, the horizontal nudge and the size; a document with no information box ignores the
 * preset.
 */
export function resolveFrame(eff: EffectiveAdjust, m: Measurement | null, frame: Size, stage: Size): AppearanceFrame | null {
  const limit = geometryLimit(m, frame);
  let s = eff.scale ?? 1;
  let nx = eff.x ?? 0;
  const ny = eff.y ?? 0;
  let box: Rect;
  let zone: Zone9;
  let place: Zone9 | undefined = eff.place;
  if (limit === 'none') {
    box = { x: 0, y: 0, w: frame.width, h: frame.height };
    zone = eff.anchor ?? 'mc';
    place = undefined;
  } else if (limit === 'spans') {
    const p = m!.paint!;
    box = p;
    const anchored = eff.anchor ?? zoneOf(m!.info ?? p, frame);
    zone = (row(anchored) + 'c') as Zone9;
    s = 1;
    nx = 0;
    place = undefined;
  } else {
    box = (m!.info ?? m!.paint)!;
    if (limit === 'no-presets') place = undefined;
    zone = pivotZone({ place, anchor: eff.anchor }, box, frame);
  }
  const pivot = pointOf(box, zone);
  const preset = place ? presetOffset(place, box, stage) : { dx: 0, dy: 0 };
  const clamp = (n: number, max: number) => Math.min(max, Math.max(-max, n));
  const max = travel(stage);
  const dx = r2(clamp(preset.dx + nx, max.x));
  const dy = r2(clamp(preset.dy + ny, max.y));
  if (dx === 0 && dy === 0 && s === 1) return null;
  return { dx, dy, s, ox: r2(pivot.x), oy: r2(pivot.y) };
}

/** The style half of an appearance. */
export type AppearanceStyle = Pick<AppliedAppearance, 'vars' | 'fonts' | 'logo'>;

/** The applied appearance of a resolved frame and style. */
export function appearanceOf(frame: AppearanceFrame | null, style?: AppearanceStyle | null): AppliedAppearance {
  const vars = style?.vars && Object.keys(style.vars).length > 0 ? style.vars : undefined;
  const fonts = style?.fonts && style.fonts.length > 0 ? style.fonts : undefined;
  const logo = style?.logo;
  if (!frame && !vars && !fonts && !logo) return IDENTITY;
  return { v: 1, ...(frame ? { frame } : {}), ...(vars ? { vars } : {}), ...(fonts ? { fonts } : {}), ...(logo ? { logo } : {}) };
}

/** The names an appearance may set on `:root`: the record's, plus the two the face derives. */
const APPLIED_VARS = new Set([...STYLE_VARS, 'font-heading', 'font-numeric']);
const FONT_SRC = /^fonts\/[\w./-]+\.(?:woff2|woff|ttf|otf)$/i;

/** An appearance's variables, checked: undefined for none, null for a value that could leave its
 *  declaration. A name this build does not know is dropped, never the appearance (rule 4: a
 *  reader keeps what it knows), so a later build's new variable still airs its place and size. */
function readVarsOf(raw: unknown): Record<string, string> | undefined | null {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object') return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (isPaintVar(k)) {
      // A drawn color that is no color is dropped by itself: the rest still airs.
      const colour = typeof v === 'string' ? plainColour(v) : null;
      if (colour) out[k] = colour;
      continue;
    }
    if (!APPLIED_VARS.has(k)) continue;
    if (!styleValue(v) || v.trim() === '') return null;
    out[k] = v.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** An appearance's faces, checked the same way. */
function readFontsOf(raw: unknown): FontDeclaration[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  const out: FontDeclaration[] = [];
  for (const f of raw) {
    if (!f || typeof f !== 'object') return null;
    const d = f as Record<string, unknown>;
    const w = d.weight;
    if (typeof d.family !== 'string' || !/^[^"'\\;{}<>]{1,80}$/.test(d.family)) return null;
    if (typeof d.src !== 'string' || !FONT_SRC.test(d.src) || d.src.includes('..')) return null;
    if (!Array.isArray(w) || w.length !== 2 || !w.every((n) => typeof n === 'number' && n >= 1 && n <= 1000)) return null;
    if (d.unicodeRange !== undefined && (typeof d.unicodeRange !== 'string' || !/^[U+0-9A-Fa-f?,\s-]{1,400}$/.test(d.unicodeRange))) return null;
    if (d.style !== undefined && d.style !== 'normal' && d.style !== 'italic') return null;
    out.push({
      family: d.family,
      src: d.src,
      weight: [w[0] as number, w[1] as number],
      ...(d.style ? { style: d.style as 'normal' | 'italic' } : {}),
      ...(d.unicodeRange ? { unicodeRange: d.unicodeRange as string } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Where the look's own files travel: each under its own folder, never at a pool graphic's path, and
 *  named by its bytes. Import paths come from the file name (model/fonts.ts `fontAssetPath`), so a
 *  brand's font and a different pool font, or two brands' fonts, can share one; at one path a stage
 *  keeps the first bytes it read, and the other font would stand in. */
export const LOOK_FONT_DIR = 'fonts/look/';
export const LOOK_LOGO_DIR = 'images/look/';
export const isLookFile = (path: string): boolean => path.startsWith(LOOK_FONT_DIR) || path.startsWith(LOOK_LOGO_DIR);
/** A path an appearance may name a logo by (`readLogoOf`). */
export const isLogoSrc = (src: unknown): src is string => typeof src === 'string' && src.length <= 300 && LOGO_SRC.test(src) && !src.includes('..');
const LOGO_SRC = /^images\/look\/[\w./-]+\.(?:png|jpe?g|gif|webp|svg|avif)$/i;

/** An appearance's logo, checked: one this build cannot read is dropped and the rest applies, so the
 *  design's own logo shows, which is what an output that does not know the member draws. */
function readLogoOf(raw: unknown): LogoSlot | undefined {
  const l = raw as { field?: unknown; src?: unknown; was?: unknown } | null | undefined;
  if (!l || typeof l !== 'object') return undefined;
  if (typeof l.field !== 'string' || !/^\w{1,40}$/.test(l.field) || l.field === '__proto__') return undefined;
  if (!isLogoSrc(l.src)) return undefined;
  return { field: l.field, src: l.src, ...(isLogoSrc(l.was) ? { was: l.was } : {}) };
}

/** A received appearance, checked: null for anything this build cannot apply (a later `v`, a
 *  malformed frame), which a receiver then ignores (rule 1 holds what was applied). */
export function readAppearance(raw: unknown): AppliedAppearance | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as { v?: unknown; frame?: unknown; vars?: unknown; fonts?: unknown; logo?: unknown; from?: unknown };
  if (a.v !== 1) return null;
  const vars = readVarsOf(a.vars);
  const fonts = readFontsOf(a.fonts);
  if (vars === null || fonts === null) return null;
  const style = { vars, fonts, logo: readLogoOf(a.logo) };
  // One this build cannot read is dropped, as any member it does not know.
  const from = a.from === undefined ? null : readPlaceHint(a.from);
  if (a.frame === undefined) return withSource(appearanceOf(null, style), from);
  const f = a.frame as Record<string, unknown>;
  const ok = ['dx', 'dy', 's', 'ox', 'oy'].every((k) => typeof f?.[k] === 'number' && Number.isFinite(f[k] as number));
  if (!ok || (f.s as number) <= 0) return null;
  return withSource(appearanceOf({ dx: f.dx as number, dy: f.dy as number, s: f.s as number, ox: f.ox as number, oy: f.oy as number }, style), from);
}

/** An appearance with what its frame was resolved from beside it; the same one when nothing is. */
export function withSource(a: AppliedAppearance, from: PlaceHint | null | undefined): AppliedAppearance {
  return from ? { ...a, from } : a;
}

/**
 * A PRESET STILL TO RESOLVE (live-publishing spec W1, phase 3). A Take never waits for the page to
 * measure the values it airs: when the box the page holds is for other values (`pressWaitsForBox`)
 * the Take's `update` carries, beside `appearance` (the place and size that last box gives, which an
 * older output applies as it is), the fold's place and size and the two sizes, and an output that
 * reads it resolves them against its own measurement of the values before it first shows the
 * graphic (output/placeOnOutput.ts). Absent: the update is exactly what it always was.
 */
export interface PlaceHint {
  v: 1;
  place?: Zone9;
  x?: number;
  y?: number;
  scale?: number;
  anchor?: Zone9;
  /** The graphic's own resolution, and the production's. */
  frame: Size;
  stage: Size;
  /** On an appearance's `from`: the digest of the design its frame is for (`placedDesign`). An
   *  output running another design resolves it against that design's published box
   *  (`placeOnDesign`). Absent from an older page. */
  design?: string;
}

/** Longer than any digest a stamp holds. */
const DESIGN_MAX = 64;

/** The hint a Take carries for the fold `eff` (nudge, size and pivot members only). */
export function placeHintOf(eff: Pick<EffectiveAdjust, 'place' | 'x' | 'y' | 'scale' | 'anchor'>, frame: Size, stage: Size): PlaceHint {
  return {
    v: 1,
    ...(eff.place ? { place: eff.place } : {}),
    ...(eff.x !== undefined ? { x: eff.x } : {}),
    ...(eff.y !== undefined ? { y: eff.y } : {}),
    ...(eff.scale !== undefined ? { scale: eff.scale } : {}),
    ...(eff.anchor ? { anchor: eff.anchor } : {}),
    frame: { width: frame.width, height: frame.height },
    stage: { width: stage.width, height: stage.height },
  };
}

/** A hint off the wire, checked whole: null when any member is not what a page writes. */
export function readPlaceHint(raw: unknown): PlaceHint | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Record<string, unknown>;
  if (h.v !== 1) return null;
  const zone = (z: unknown) => z === undefined || (typeof z === 'string' && (ZONES as readonly string[]).includes(z));
  const num = (n: unknown, max: number) => n === undefined || (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= max);
  const size = (z: unknown) => {
    const o = z as { width?: unknown; height?: unknown } | null;
    return !!o && typeof o === 'object' && [o.width, o.height].every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 16384);
  };
  if (!zone(h.place) || !zone(h.anchor) || !num(h.x, NUDGE_MAX) || !num(h.y, NUDGE_MAX) || !size(h.frame) || !size(h.stage)) return null;
  if (h.scale !== undefined && !(typeof h.scale === 'number' && h.scale >= SCALE_MIN && h.scale <= SCALE_MAX)) return null;
  const f = h.frame as Size, st = h.stage as Size;
  return {
    v: 1,
    ...(h.place ? { place: h.place as Zone9 } : {}),
    ...(h.x !== undefined ? { x: h.x as number } : {}),
    ...(h.y !== undefined ? { y: h.y as number } : {}),
    ...(h.scale !== undefined ? { scale: h.scale as number } : {}),
    ...(h.anchor ? { anchor: h.anchor as Zone9 } : {}),
    ...(typeof h.design === 'string' && h.design && h.design.length <= DESIGN_MAX ? { design: h.design } : {}),
    frame: { width: f.width, height: f.height },
    stage: { width: st.width, height: st.height },
  };
}

/** The appearance an output applies once it has measured the values itself: `sent` with its frame
 *  resolved from the hint and `m`, its style kept. No measurement keeps `sent` as it came. */
export function placedAppearance(sent: AppliedAppearance | null, hint: PlaceHint, m: Measurement | null, design?: string): AppliedAppearance | null {
  if (!m) return sent;
  const eff: EffectiveAdjust = { place: hint.place, x: hint.x, y: hint.y, scale: hint.scale, anchor: hint.anchor, own: [], readOnly: false, any: true };
  const from = design && sent?.from?.design ? { ...sent.from, design } : sent?.from;
  return withSource(appearanceOf(resolveFrame(eff, m, hint.frame, hint.stage), sent), from);
}

export function isIdentity(a: AppliedAppearance | null | undefined): boolean {
  return !a || (!a.frame && !a.vars && !a.fonts && !a.logo);
}

/** The style an appearance applies, as one comparable string ('' for none). */
export function styleKey(a: AppliedAppearance | null | undefined): string {
  if (!a?.vars && !a?.fonts && !a?.logo) return '';
  const vars = Object.entries(a.vars ?? {}).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return JSON.stringify([vars, (a.fonts ?? []).map((f) => [f.family, f.src, f.weight, f.style ?? '', f.unicodeRange ?? '']), ...(a.logo ? [[a.logo.field, a.logo.src]] : [])]);
}

/** The part of a style a measured box depends on: the faces and every variable that can move
 *  text, never a colour. The logo counts: its picture has a width of its own. A box measured in one accent holds for another, so a colour pick never
 *  holds a Take for a new measurement. */
export function measureStyleKey(a: AppliedAppearance | null | undefined): string {
  const vars = Object.fromEntries(Object.entries(a?.vars ?? {}).filter(([k]) => !isColourVar(k)));
  return styleKey({ v: 1, ...(Object.keys(vars).length > 0 ? { vars } : {}), ...(a?.fonts ? { fonts: a.fonts } : {}), ...(a?.logo ? { logo: a.logo } : {}) });
}

/** Whether `next` differs from `before` in colors alone, and in at least one: nothing the graphic measures
 *  has changed, so nothing in it has to run again. */
export function onlyColours(next: AppliedAppearance | null | undefined, before: AppliedAppearance | null | undefined): boolean {
  return samePlace(next, before) && measureStyleKey(next) === measureStyleKey(before) && styleKey(next) !== styleKey(before);
}

/** Two appearances apply the same transform (to a hundredth of a px) and the same style. */
export function appearanceEquals(a: AppliedAppearance | null | undefined, b: AppliedAppearance | null | undefined): boolean {
  if (styleKey(a) !== styleKey(b)) return false;
  const fa = a?.frame;
  const fb = b?.frame;
  if (!fa || !fb) return !fa && !fb;
  return (['dx', 'dy', 's', 'ox', 'oy'] as const).every((k) => r2(fa[k]) === r2(fb[k]));
}

/** The place and size an appearance asks for, as one text to compare between pages: its preset and
 *  size where the graphic's box decides the place (each page measures its own box), else its move.
 *  Member by member, since the command log does not keep the order they were written in. */
export function askedPlace(a: AppliedAppearance | null | undefined): string {
  const from = a?.from;
  if (from) return JSON.stringify([from.place ?? null, from.x ?? 0, from.y ?? 0, from.scale ?? 1, from.anchor ?? null, from.frame.width, from.frame.height, from.stage.width, from.stage.height]);
  const f = a?.frame;
  if (!f || (!f.dx && !f.dy && f.s === 1)) return '';
  // At full size the point it scales about moves nothing.
  return JSON.stringify([r2(f.dx), r2(f.dy), f.s, ...(f.s === 1 ? [] : [r2(f.ox), r2(f.oy)])]);
}

/** Whether a look asks for another place, size or style than `applied`: more than the same preset
 *  fitted again to a longer text. One that comes out where the graphic stands asks for nothing, also a
 *  preset that moves nothing, which air holds as no look at all (`lookAfter`). */
export function asksOtherwise(own: AppliedAppearance, applied: AppliedAppearance | null | undefined): boolean {
  if (styleKey(own) !== styleKey(applied)) return true;
  return askedPlace(own) !== askedPlace(applied) && !appearanceEquals({ v: 1, frame: own.frame }, { v: 1, frame: applied?.frame });
}

/** Whether two appearances put a graphic at the same place and size, resolved from the same thing. */
export function samePlace(a: AppliedAppearance | null | undefined, b: AppliedAppearance | null | undefined): boolean {
  return appearanceEquals({ v: 1, frame: a?.frame }, { v: 1, frame: b?.frame }) && JSON.stringify(a?.from) === JSON.stringify(b?.from);
}

/**
 * RULE 2: what a Take or a full Update carries. The resolved appearance when it moves anything; an
 * explicit identity when it does not but something might still hold an older one (a record at
 * either scope, or a non-identity appearance this page believes is applied); and nothing at all
 * for a graphic nobody adjusted, so such a production's commands are what they always were.
 */
export function appearanceToSend(
  resolved: AppearanceFrame | null,
  eff: Pick<EffectiveAdjust, 'any'>,
  applied: AppliedAppearance | null | undefined,
  adjustedElsewhere = false,
  style: AppearanceStyle | null = null,
): AppliedAppearance | undefined {
  if (resolved || style) return appearanceOf(resolved, style);
  if (eff.any || adjustedElsewhere || !isIdentity(applied)) return IDENTITY;
  return undefined;
}

/** What each graphic holds applied, by graphic name. */
export type AppliedLooks = Readonly<Record<string, AppliedAppearance>>;

/** RULES 1 AND 3 over a command: an `update` carrying an appearance replaces the one held (the
 *  identity clears it); anything else, a stop included, keeps it, as the renderer's frame keeps
 *  its transform while the graphic is off air. `logos`: the logo files the outputs hold, when known
 *  (`standInLogo`). */
export function lookAfter(looks: AppliedLooks, graphic: string, msg: { t: string; appearance?: unknown }, logos?: ReadonlyMap<string, string>): AppliedLooks {
  if (msg.t !== 'update' || msg.appearance === undefined) return looks;
  const sent = readAppearance(msg.appearance);
  if (!sent) return looks;
  const read = logos ? standInLogo(sent, looks[graphic], (src) => logos.has(src)) : sent;
  if (isIdentity(read)) {
    if (!(graphic in looks)) return looks;
    const next = { ...looks };
    delete next[graphic];
    return next;
  }
  if (appearanceEquals(looks[graphic], read) && samePlace(looks[graphic], read)) return looks;
  return { ...looks, [graphic]: read };
}

/** The place and size a graphic's report says it holds applied (the renderer keeps it beside the
 *  machine state, src/output/main.ts), or null for none. */
export function reportedLook(report: { state?: unknown } | null | undefined): AppliedAppearance | null {
  const look = readAppearance((report?.state as { appearance?: unknown } | null | undefined)?.appearance);
  return look && !isIdentity(look) ? look : null;
}

/** The appearance a report holds that was resolved for another design of its graphic than the one
 *  published now (`digest`), and can be resolved again (`AppliedAppearance.from`); else null: a
 *  publish while the graphic was on air left it in its old design here, and a restart takes the new. */
export function lookOfOlderDesign(report: { state?: unknown } | null | undefined, digest: string | undefined): (AppliedAppearance & { from: PlaceHint }) | null {
  const design = (report?.state as { design?: unknown } | null | undefined)?.design;
  if (typeof design !== 'string' || !design || !digest || design === digest) return null;
  const look = reportedLook(report);
  return look?.from ? { ...look, from: look.from } : null;
}

/** The design a page's frame is for when that design is not the published one: no output holds it. */
export const UNPUBLISHED_DESIGN = '-';

/** The design a page resolves `graphic` against, as its place names it (`PlaceHint.design`): the
 *  digest in the published stamp while the page's copy is the one published, else
 *  `UNPUBLISHED_DESIGN`. Undefined when the stamp does not say. */
export function placedDesign(stamp: { g: Record<string, string>; t?: Record<string, string> } | null | undefined, graphic: string, editedAt: string): string | undefined {
  const published = stamp?.t?.[graphic];
  if (!published || !stamp?.g[graphic]) return undefined;
  return Date.parse(published) === Date.parse(editedAt) ? stamp.g[graphic] : UNPUBLISHED_DESIGN;
}

/** A box as a publish carries it: `exact` when it was measured for this cue's own `values`, in the
 *  type of its `appearance`. A publish also carries a box of older values or of another cue of the
 *  graphic (./adjustGeometry.ts `geometryOf`), a start for a page that adjusts it and nothing more. */
export type PublishedMeasurement = Measurement & { exact?: true };

/** A published cue as a place reads it (./hostedControl.ts `OutputCue`). */
export interface BoxedCue {
  graphic: string;
  values: Record<string, string>;
  appearance?: AppliedAppearance;
  adjust?: { box?: PublishedMeasurement; frame: Size; stage: Size };
}

/**
 * THE PLACE A LOOK TAKES ON ANOTHER DESIGN THAN IT WAS RESOLVED FOR. A page resolves a Take against
 * the design it holds, and an output may still run an older one (a publish it has not taken yet, or
 * whose design failed to load). `cues` are the graphic's cues as published with `design`: the one of
 * exactly these values, in this type, says what box they have on it, so the preset and size resolve
 * at once, with no measurement. `clocks` are fields that run on their own: the time on air is not
 * the cue's, and does not decide. Null when no cue says; the look then stays as sent.
 */
export function placeOnDesign(
  look: AppliedAppearance,
  design: string,
  values: Readonly<Record<string, string>>,
  cues: readonly BoxedCue[],
  clocks: readonly string[] = [],
): AppliedAppearance | null {
  if (!look.from) return null;
  const said = (v: Readonly<Record<string, string>>) => Object.keys(v).filter((k) => !clocks.includes(k));
  const keys = said(values);
  const style = measureStyleKey(look);
  const cue = cues.find((c) => c.adjust?.box?.exact && said(c.values).length === keys.length && keys.every((k) => c.values[k] === values[k]) && measureStyleKey(c.appearance) === style);
  if (!cue?.adjust?.box) return null;
  const from = { ...look.from, design, frame: cue.adjust.frame, stage: cue.adjust.stage };
  return placedAppearance({ ...look, from }, from, cue.adjust.box);
}

/** Where a box lands once the frame transform applies (production px). */
export function composeRect(box: Rect, frame: AppearanceFrame | null | undefined): Rect {
  if (!frame) return box;
  const map = (x: number, y: number) => ({ x: frame.ox + frame.dx + frame.s * (x - frame.ox), y: frame.oy + frame.dy + frame.s * (y - frame.oy) });
  const a = map(box.x, box.y);
  return { x: a.x, y: a.y, w: box.w * frame.s, h: box.h * frame.s };
}

/** The CSS a frame takes for an appearance: '' for the identity. */
export function frameCss(a: AppliedAppearance | null | undefined): { transform: string; origin: string } {
  const f = a?.frame;
  if (!f) return { transform: '', origin: '' };
  return { transform: `translate(${f.dx}px, ${f.dy}px) scale(${f.s})`, origin: `${f.ox}px ${f.oy}px` };
}

// ── The readability estimate (AC-3) ──────────────────────────────────────────────────────────────

/** Below this the line is red and names the remedy, whatever the category. */
export const RED_FLOOR_PX = 16;

export interface FloorEstimate {
  /** The smallest text after the scale, in px. */
  px: number;
  tone: 'ok' | 'amber' | 'red';
  floor: number;
}

/** The measured smallest text times the scale, against the category's floor (model/designRules.ts):
 *  amber under it, red under 16 px. Null when the document draws no text. */
export function floorEstimate(minText: number | null | undefined, scale: number, category: string | null | undefined): FloorEstimate | null {
  if (!minText || minText <= 0) return null;
  const px = Math.round(minText * scale * 10) / 10;
  const floor = typeFloorFor(category);
  return { px, floor, tone: px < RED_FLOOR_PX ? 'red' : px < floor ? 'amber' : 'ok' };
}

// ── Measurements: identified and qualified ───────────────────────────────────────────────────────

/** WHAT A MEASUREMENT WAS TAKEN FOR: the graphic's document (its copy's edit time), the cue, the
 *  values the document settled, the stage and the style it was drawn in (`styleKey`, '' for none:
 *  another face reflows the box). A reply for any other identity is not this cue's geometry:
 *  typing a longer name, a new copy on Publish, another stage or another face each make a new one. */
export function measureId(graphicId: string, savedAt: string, cueId: string, values: Readonly<Record<string, string>>, stage: Size, style = ''): string {
  const sorted = Object.keys(values).sort().map((k) => [k, values[k]]);
  return JSON.stringify([graphicId, savedAt, cueId, sorted, stage.width, stage.height, ...(style ? [style] : [])]);
}

const near = (a: Rect | null, b: Rect | null) =>
  !!a && !!b && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;

/** Two answers 250 ms apart, qualified: each rectangle only where both agree within 1 px. A pose
 *  that never parks keeps neither box from its moving text. */
export function qualify(a: Measurement, b: Measurement): Measurement {
  return {
    info: near(a.info, b.info) ? b.info : null,
    paint: near(a.paint, b.paint) ? b.paint : null,
    minText: a.minText !== null && b.minText !== null && Math.abs(a.minText - b.minText) <= 1 ? b.minText : null,
    ...(a.pictures && b.pictures ? { pictures: true as const } : {}),
  };
}

/** The gap between two answers that must agree. */
export const QUALIFY_GAP_MS = 250;
/** How many comparisons a measurement gets before the cue has none. */
export const QUALIFY_TRIES = 3;

/** ONE RULE FOR BOTH MEASURERS (PREVIEW's and the hidden one): an answer after `first` either
 *  qualifies, asks for one more 250 ms later, or gives up once `tries` comparisons have failed. */
export function qualifyStep(first: Measurement | null, m: Measurement, tries: number): { done: Measurement } | { again: Measurement; tries: number } | { giveUp: true } {
  if (!first) return { again: m, tries };
  const q = qualify(first, m);
  if (q.info || q.paint) return { done: q };
  return tries + 1 >= QUALIFY_TRIES ? { giveUp: true } : { again: m, tries: tries + 1 };
}

/** A measurement as the document's report carries it (preview/settleGraphic.ts), checked. */
export function readMeasurement(raw: unknown): Measurement | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rect = (v: unknown): Rect | null => {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    return ['x', 'y', 'w', 'h'].every((k) => typeof o[k] === 'number' && Number.isFinite(o[k] as number)) && (o.w as number) > 0 && (o.h as number) > 0
      ? { x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number }
      : null;
  };
  if (!('info' in r) && !('paint' in r)) return null;
  return { info: rect(r.info), paint: rect(r.paint), minText: typeof r.minText === 'number' && r.minText > 0 ? r.minText : null, ...(r.pictures === true ? { pictures: true as const } : {}) };
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────

const ZONE_WORDS: Record<Zone9, string> = {
  tl: 'top-left',
  tc: 'top',
  tr: 'top-right',
  ml: 'left',
  mc: 'centre',
  mr: 'right',
  bl: 'bottom-left',
  bc: 'bottom',
  br: 'bottom-right',
};

export const zoneWords = (z: Zone9) => ZONE_WORDS[z];

/** What of the graphic's place and size a cue's own record keeps (issue #3421): each member folds on
 *  its own, so a cue with only its own size still follows a new place. A colour or a face of its own
 *  keeps none of them; a later version's record holds whatever it holds, so it keeps all three. */
export function ownGeometry(raw: unknown): ('place' | 'position' | 'size')[] {
  const read = readAdjust(raw);
  if (read.status === 'read-only') return ['place', 'position', 'size'];
  if (read.status !== 'ok') return [];
  const r = read.record;
  const out: ('place' | 'position' | 'size')[] = [];
  if (r.place !== undefined) out.push('place');
  if (r.x !== undefined || r.y !== undefined) out.push('position');
  if (r.scale !== undefined) out.push('size');
  return out;
}

/** WHAT EACH ROW OF THE BLOCK WRITES (issue #3442): the cue's own record for a row the cue holds,
 *  or that the operator set to "Only this cue" on this page, else the graphic's default. Place and
 *  size and type and colour decide apart, so a cue with only its own colour still moves with its
 *  graphic, and a cue with only its own place still restyles with it. */
export interface AdjustScopes {
  place: 'cue' | 'graphic';
  style: 'cue' | 'graphic';
  /** The rows the cue's own record holds. */
  own: { place: boolean; style: boolean };
}

export function adjustScopes(cueRaw: unknown, onlyThisCue: { place: boolean; style: boolean }): AdjustScopes {
  const own = rowsOf(readAdjust(cueRaw));
  return { place: own.place || onlyThisCue.place ? 'cue' : 'graphic', style: own.style || onlyThisCue.style ? 'cue' : 'graphic', own };
}

/** The other cues that keep some of their own place and size, in words for the block: "1 cue keeps
 *  its own size", "1 cue keeps its own place and size", "2 cues keep their own place or size", or '' when none does. */
export function keptWords(others: readonly unknown[]): string {
  return keptIn(others.map(ownGeometry), ['place', 'position', 'size']);
}

/** What of the graphic's type and colour a cue's own record keeps (issue #3496), as {@link ownGeometry}
 *  does for place and size, counting only what the block's type and colour rows write: a face or a
 *  heading weight of its own keeps the typeface, a contract colour (an "as designed" mask included)
 *  the colour. A later version's record keeps both. */
export function ownStyle(raw: unknown): ('typeface' | 'colour')[] {
  const read = readAdjust(raw);
  if (read.status === 'read-only') return ['typeface', 'colour'];
  if (read.status !== 'ok') return [];
  const vars = read.record.vars ?? {};
  const out: ('typeface' | 'colour')[] = [];
  if (read.record.font !== undefined || vars['display-weight'] !== undefined) out.push('typeface');
  if (Object.keys(vars).some(isColourVar)) out.push('colour');
  return out;
}

/** {@link keptWords} for type and colour: "1 cue keeps its own colour", "2 cues keep their own
 *  typeface or colour", or '' when none does. */
export function keptStyleWords(others: readonly unknown[]): string {
  return keptIn(others.map(ownStyle), ['typeface', 'colour']);
}

function keptIn<M extends string>(kept: M[][], order: readonly M[]): string {
  kept = kept.filter((m) => m.length > 0);
  if (!kept.length) return '';
  const what = order.filter((m) => kept.some((k) => k.includes(m))).join(kept.length === 1 ? ' and ' : ' or ');
  return kept.length === 1 ? `1 cue keeps its own ${what}` : `${kept.length} cues keep their own ${what}`;
}

/** The state of a fold in a few words: "bottom-right, 95 %, x −12", or '' when it is as designed. */
export function adjustWords(eff: Pick<EffectiveAdjust, 'place' | 'x' | 'y' | 'scale'>): string {
  const parts: string[] = [];
  if (eff.place) parts.push(zoneWords(eff.place));
  if (eff.scale !== undefined && eff.scale !== 1) parts.push(`${Math.round(eff.scale * 100)} %`);
  const signed = (n: number) => (n < 0 ? `−${-n}` : String(n));
  if (eff.x) parts.push(`x ${signed(eff.x)}`);
  if (eff.y) parts.push(`y ${signed(eff.y)}`);
  return parts.join(', ');
}

/** The rundown row's mark for an adjusted cue: what its fold changes, the graphic's default included,
 *  or '' for a cue that airs as designed. */
export function adjustedSays(graphicRaw: unknown, cueRaw: unknown): string {
  if (graphicRaw === undefined && cueRaw === undefined) return '';
  const eff = effectiveAdjust(graphicRaw, cueRaw);
  if (eff.readOnly) return 'Adjusted by a later version of NoaCG';
  const typeface = (eff.font && eff.font !== 'designed') || eff.vars?.['display-weight'];
  const colour = Object.entries(eff.vars ?? {}).some(([k, v]) => v && isColourVar(k));
  const words = [adjustWords(eff), typeface && 'typeface', colour && 'colour'].filter(Boolean).join(', ');
  return words && `Adjusted: ${words}`;
}

/** A first write at a scope with no anchor yet takes the box's zone as its anchor, once, so a longer
 *  name typed later never moves the pivot (the anchor is the graphic's authored zone). */
export function withAnchor<P extends { anchor?: Zone9 | null }>(eff: Pick<EffectiveAdjust, 'anchor'>, m: Measurement | null, frame: Size, patch: P): P {
  if (eff.anchor || patch.anchor !== undefined) return patch;
  const box = m?.info ?? m?.paint;
  return box ? { ...patch, anchor: zoneOf(box, frame) } : patch;
}

/** RULE 2 ON THE HOSTED PAGE, which applies and never edits: the cue's published appearance; an
 *  explicit identity when it has none but its graphic holds one or another of its cues has one;
 *  else nothing. */
export function publishedAppearance(
  cue: { graphic: string; appearance?: AppliedAppearance },
  cues: readonly { graphic: string; appearance?: AppliedAppearance }[],
  applied: AppliedAppearance | null | undefined,
): AppliedAppearance | undefined {
  const own = readAppearance(cue.appearance);
  if (own) return own;
  return !isIdentity(applied) || cues.some((c) => c.graphic === cue.graphic && c.appearance) ? IDENTITY : undefined;
}

/** When a measuring frame reads once more between the two answers: words that swing stand in one
 *  place twice, just before a turn and just after it, and not three times unless they shake fast or
 *  hardly move (#5246). Not half the gap, which all that repeats every 125 ms would pass. */
export const QUALIFY_MIDDLE_MS = 90;

/** The qualification a measuring frame applies (preview/measureDocument.ts `Qualify`). `hold` keeps
 *  of the first answer what the middle one agrees with, so that all three must agree. */
export const MEASURE_QUALIFY = {
  read: readMeasurement,
  step: qualifyStep,
  hold: (first: Measurement, middle: Measurement) => qualify(middle, first),
  gapMs: QUALIFY_GAP_MS,
  middleMs: QUALIFY_MIDDLE_MS,
};

/** How many comparisons a frame that nobody waits for gets to find the words at rest. */
export const PATIENT_TRIES = 12;
/** The same with patience, for a page that shows no PREVIEW and so never measures the cue again: a
 *  design whose words move for a second or two is asked until they rest. Then what did rest counts. */
export const MEASURE_PATIENTLY = {
  ...MEASURE_QUALIFY,
  step: (first: Measurement | null, m: Measurement, tries: number): ReturnType<typeof qualifyStep> => {
    const step = qualifyStep(first, m, 0);
    if (tries + 1 >= PATIENT_TRIES) return 'done' in step ? step : { giveUp: true };
    return 'done' in step && step.done.info ? step : { again: m, tries: first ? tries + 1 : tries };
  },
};
/** A page's own measurements and an export's: patience only for a graphic that settled by playing,
 *  since no picture is held by them. An output keeps `MEASURE_QUALIFY`: a Take waits behind it. */
export const MEASURE_ON_PAGE = { ...MEASURE_QUALIFY, played: MEASURE_PATIENTLY.step };
