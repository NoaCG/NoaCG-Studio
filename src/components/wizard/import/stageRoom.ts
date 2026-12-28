// ── THE ROOM THE FIT RUNTIME GIVES EACH LINE, MEASURED ON THE STEP'S OWN RENDER ────────────────
//
// The mapping step shows a reader the room round a line (the preview's dashed inside and its two
// figures). That room has to be the one the graphic AIRS with, so this is `measureSvgRoom`
// (templates/importedDesign/runtime/svgFit.js) rule for rule, for a line that has a box: what is
// drawn beside the line on its rows pens it (`svgFitNeighbour`, `svgIsEndCap`), anything drawn
// under it keeps the whole drawn gap (`svgFitCeiling`), the panel's top padding is mirrored under
// the last line (`svgPanelTopPad`), a middle or bottom block grows about its band
// (`svgOwnBand`), a middle or end line reads its room off the box (`svgReach`), nothing reaches
// past the frame or a clip (`svgFrameOf`), and two lines growing towards each other share the gap.
// A line with NO box reads what it sits on or what is drawn round it (`bareRoom`).
//
// The runtime cannot share code with the app, so `scripts/svg-fit-rungs.test.mjs` compares the
// two on every corpus line (its mirror gate) and a drift fails there. Change a rule here only in
// the same commit as the runtime rule it mirrors.
//
// Like the runtime, the bounds are found in SCREEN px and the room is answered in the LINE's own
// units, through the scale of the line's parent matrix.

import { PANEL_SAFE, SVG_BACKPLATE_SHARE, SVG_LINE_HEIGHT, isSvgFigure } from '../../../templates/importedDesign/svg';
import { SVG_WRAPPED_LINE_ATTR } from '../../../assets/svgImport';
import { transformedBox } from '../../../assets/svgGeometry';

/** Everything that can bound a line - `SVG_DRAWN_RECT` and the rest, as the runtime asks it. */
const DRAWN = 'text, tspan, image, rect:not([data-noacg-area]), path, polygon, ellipse, circle';
/** Everything a line with no box can sit on (`svgUnderOf`); with `text`, all that is drawn (`svgDrawnExtent`). */
const PAINTED = 'image, use, line, polyline, ellipse, circle, rect:not([data-noacg-area]), path, polygon';

interface Rect { left: number; right: number; top: number; bottom: number; width: number; height: number }

/** How one line sits in its box, as `svgAlignOf` reads it, in the line's own units. */
export interface RoomAlign {
  h: 'start' | 'middle' | 'end';
  v: 'top' | 'middle' | 'bottom';
  /** The box, in the line's units. */
  box: { left: number; right: number; top: number; bottom: number };
  /** The band, and whether another line of the stack is drawn nearest over or under the line. */
  band: { top: number; bottom: number; trimmed: boolean; textAbove: boolean; textBelow: boolean };
  /** Where the line grows from sideways, or null for a start line drawn where it stands. */
  anchor: number | null;
  /** Set from the left but standing near the middle, so its left gap is no margin (`align.open`). */
  open: boolean;
  /** The line is a figure, and one turned round to grow away from what stands beside it. */
  figure: boolean;
  away: boolean;
  /** The room the box gives a middle or end line (`align.width`), 0 where it gives none. */
  width: number;
  /** The middle a centred block is put back on. */
  boxCy: number;
  /** Kept where it was drawn and set from the top, though not drawn there (`align.hung`). */
  hung: boolean;
  /** Found by the loose sits-on test rather than held outright (`svgFitLoose`). */
  loose: boolean;
  /** How far a line the author sent to its box's top or bottom stands from where it was drawn. */
  stand: number;
}

/** A figure turned to grow the other way, and the margin it keeps there (`svgFigureTurn`). */
export interface FigureTurn {
  h: 'start' | 'end';
  margin: number;
}

/** What one line is measured as. `el` and `boxEl` are on the step's stage. */
export interface RoomLine {
  el: SVGGraphicsElement;
  boxEl: SVGGraphicsElement;
  align: RoomAlign;
}

/** The runtime's room for a line: width and height in its own units, `top` where it stands. */
export interface Room {
  width: number;
  height: number;
  top: number;
  penned: boolean;
  /** Under another line of its stack, so its block grows downward (`room.held`). */
  held?: boolean;
}

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
};

/** Is this line held by that shape? The runtime's own containment test (`svgLinesInside`,
 *  importedDesign/svg.ts) - the rows the shape spans, entered from inside its left edge - and
 *  the ONE place the step spells it, because two spellings of it is how the shapes offered as
 *  growable and the plates named per layer drift into two different answers. */
export function lineSitsIn(line: { top: number; bottom: number; left: number }, box: { top: number; bottom: number; left: number; right: number }): boolean {
  // The runtime's sitting-on test word for word (`svgSitsOnOf`, runtime/svgFit.js): the shape
  // covers at least half the line's height, and the line starts inside it, within half its own
  // height of its left edge. A shape that only grazes the line is not where it sits.
  const h = line.bottom - line.top;
  const cover = Math.min(line.bottom, box.bottom) - Math.max(line.top, box.top);
  const tol = Math.max(1, h / 2);
  return cover >= h / 2 && line.left >= box.left - tol && line.left < box.right;
}

/** Everything drawn that can bound a line, with where it sits: read once per pass, since nothing
 *  moves while the room is measured. */
type Drawn = { o: Element; r: Rect }[];

function drawnThings(root: SVGSVGElement, skip: (o: Element) => boolean): Drawn {
  return [...root.querySelectorAll(DRAWN)]
    .filter((o) => !skip(o))
    .map((o) => ({ o, r: rectOf(o) }))
    .filter(({ r }) => r.width > 0 && r.height > 0);
}

const isText = (o: Element) => /^(text|tspan)$/i.test(o.tagName);

/** A line's own box, in its own units. */
function ownRect(el: SVGGraphicsElement): Rect {
  const b = el.getBBox();
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height, width: b.width, height: b.height };
}

/** `svgInsidePanel`. */
function insidePanel(r: Rect, panel: Rect, o: Element | null): boolean {
  if (r.left >= panel.left - 1 && r.right <= panel.right + 1 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1) return true;
  if (!o || !isText(o)) return false;
  return r.top < panel.bottom && r.bottom > panel.top && r.left >= panel.left - Math.max(1, r.height / 2) && r.left < panel.right;
}

/** `svgFrameScale`: screen px per unit of the line's own space. */
function frameScale(el: Element): number {
  const parent = el.parentNode as SVGGraphicsElement | null;
  const ctm = parent?.getScreenCTM?.();
  return (ctm ? Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b) : 0) || 1;
}

/** `svgBlockWidth`: a block's widest drawn line, else the run's own advance. */
function blockWidth(el: SVGGraphicsElement): number {
  const text = el as unknown as SVGTextContentElement;
  const kids = [...el.children] as unknown as SVGTextContentElement[];
  if (kids.length && kids[0].hasAttribute(SVG_WRAPPED_LINE_ATTR)) {
    return kids.reduce((w, k) => Math.max(w, k.getComputedTextLength ? k.getComputedTextLength() : 0), 0);
  }
  return text.getComputedTextLength ? text.getComputedTextLength() : el.getBBox().width;
}

/** `svgDigitWidth`: the width one digit more takes on a drawn figure, in its own units. */
function digitWidth(el: SVGGraphicsElement): number {
  const size = parseFloat(getComputedStyle(el).fontSize) || 0;
  return Math.max(blockWidth(el) / (el.textContent ?? '').trim().length, size * 0.6);
}

/** The width a drawn figure takes with one digit more, in its own units. */
export const oneDigitMore = (el: SVGGraphicsElement) => blockWidth(el) + digitWidth(el);

/** `svgFigureTurn`: the anchor and margin of a drawn figure that has no room on the side it was
 *  read to grow to, or null. `skip` names what the built graphic will not draw. */
export function figureTurn(el: SVGGraphicsElement, boxEl: SVGGraphicsElement, read: RoomAlign['h'], loose: boolean, skip: (o: Element) => boolean = () => false): FigureTurn | null {
  if (read === 'middle' || !isSvgFigure(el.textContent ?? '') || turned(el)) return null;
  const drawn = drawnThings(boxEl.ownerSVGElement!, skip);
  const box = rectOf(el);
  const panel = rectOf(boxEl);
  const px = frameScale(el);
  const gap = (parseFloat(getComputedStyle(el).fontSize) || 0) * 0.5 * px;
  const digit = digitWidth(el) * px;
  const dir = read === 'end' ? -1 : 1;
  const ahead = neighbour(drawn, el, panel, dir, loose);
  if (dir < 0 ? ahead.edge <= panel.left + 0.5 : ahead.edge >= panel.right - 0.5) return null;
  const other = ahead.near && isSvgFigure(ahead.near.textContent ?? '') ? rectOf(ahead.near) : null;
  const facing = !!other && (other.left + other.right - panel.left - panel.right) * dir > 0;
  const free = (dir < 0 ? box.left - ahead.edge : ahead.edge - box.right) / (facing ? 2 : 1) - gap;
  const margin = facing ? 0 : gap;
  const back = neighbour(drawn, el, panel, dir < 0 ? 1 : -1, loose);
  const penned = dir < 0 ? back.edge < panel.right - 0.5 : back.edge > panel.left + 0.5;
  const behind = (dir < 0 ? back.edge - box.right : box.left - back.edge) - (penned ? gap : margin);
  if (free >= digit / 2 || behind < free + digit / 4) return null;
  return { h: read === 'end' ? 'start' : 'end', margin: margin / px };
}

/** The leading the designer drew between a block's first two lines (`svgFitStep`), or 0. */
export function drawnStep(el: Element): number {
  const kids = [...el.children];
  if (!kids.length || !kids[0].hasAttribute(SVG_WRAPPED_LINE_ATTR)) return 0;
  const steps: number[] = [];
  let prevY: number | null = null;
  for (let k = 0; k < kids.length; k++) {
    const y = parseFloat(kids[k].getAttribute('y') ?? '');
    const dy = parseFloat(kids[k].getAttribute('dy') ?? '');
    if (Number.isFinite(y) && prevY !== null && y > prevY) steps.push(y - prevY);
    else if (k > 0 && Number.isFinite(dy) && dy > 0) steps.push(dy);
    if (Number.isFinite(y)) prevY = y;
  }
  // Lines that stay lines share the height they were drawn in, as in the runtime.
  if (kids.some((kid) => kid.getAttribute(SVG_WRAPPED_LINE_ATTR) === 'break')) return steps.reduce((sum, step) => sum + step, 0) / (steps.length || 1);
  return steps[0] ?? 0;
}

/** How far a line's box overhangs its EM box at top and bottom, in screen px - the runtime's
 *  `svgEmTrim` (runtime/svgFit.js), spelled for the step's stage. Zero where it cannot be read. */
export function emTrim(el: Element): number {
  if (!(el instanceof SVGTextContentElement)) return 0;
  let run: Element = el;
  while (run.firstElementChild) run = run.firstElementChild;
  const size = parseFloat(getComputedStyle(run).fontSize) || 0;
  const cell = el.getNumberOfChars() > 0 ? el.getExtentOfChar(0).height : 0;
  const ctm = el.getScreenCTM();
  const scale = ctm ? Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b) : 1;
  return Math.max(0, (cell - size) / 2) * (scale || 1);
}

/** `svgStackSide`: whether `o` is drawn over (-1) or under (1) the line `el`, or beside it (0). */
export function stackSide(o: Element, at: { top: number; bottom: number }, el: SVGGraphicsElement, own: DOMRect): -1 | 0 | 1 {
  const ctm = el.getScreenCTM();
  const scale = (ctm && Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b)) || 1;
  const trims = isText(o) ? (emTrim(o) + emTrim(el)) / scale : 0;
  if (at.top >= own.y + own.height - trims - 1) return 1;
  return at.bottom <= own.y + trims + 1 ? -1 : 0;
}

/** `svgIsEndCap`, sideways (the only axis the room asks it on). */
function isEndCap(o: Element, r: Rect, panel: Rect, dir: 1 | -1): boolean {
  if (isText(o)) return false;
  if (r.width > panel.width * 0.25) return false;
  return dir < 0
    ? r.left <= panel.left + Math.max(2, panel.width * 0.02) && r.right < panel.right - 1
    : r.right >= panel.right - Math.max(2, panel.width * 0.02) && r.left > panel.left + 1;
}

/** `svgFitNeighbour`, and with `toText` its search in a turned line's own frame (`svgTurnedBound`). */
function neighbour(drawn: Drawn, el: SVGGraphicsElement, panel: Rect, dir: 1 | -1, loose: boolean, toText: DOMMatrix | null = null) {
  const box = toText ? ownRect(el) : rectOf(el);
  const left = dir < 0;
  let edge = left ? panel.left : panel.right;
  let near: Element | null = null;
  let cap = false;
  for (const { o, r: screen } of drawn) {
    if (o === el || o.contains(el) || el.contains(o)) continue;
    const r = toText ? turnedLocal(o, toText) : screen;
    if (!r || r.width * r.height >= panel.width * panel.height) continue;
    if (!insidePanel(r, panel, loose ? o : null)) continue;
    if (r.bottom < box.top + 1 || r.top > box.bottom - 1) continue;
    if (left ? r.right > box.left + 1 : r.left < box.right - 1) continue;
    if (left ? r.right > edge : r.left < edge) {
      edge = left ? r.right : r.left;
      near = o;
      cap = !toText && isEndCap(o, r, panel, dir);
    }
  }
  return { edge, cap, near: cap ? null : near };
}

/** `svgRowInset`: the inset of the first text before the line on its own row, else the line's own. */
function rowInset(drawn: Drawn, el: SVGGraphicsElement, panel: Rect, inset: number): number {
  const box = rectOf(el);
  const trim = emTrim(el);
  let first = inset;
  for (const { o, r } of drawn) {
    if (o.localName !== 'text' || o === el || o.contains(el)) continue;
    if (!insidePanel(r, panel, null) || r.right > box.left + 1) continue;
    const own = emTrim(o);
    if (r.bottom - own < box.top + trim + 1 || r.top + own > box.bottom - trim - 1) continue;
    first = Math.min(first, r.left - panel.left);
  }
  return first;
}

/** `svgPanelTopPad`: the gap above the first bound line in the panel. */
function panelTopPad(panel: Rect, bound: Element[]): number {
  let first: number | null = null;
  for (const n of bound) {
    const r = rectOf(n);
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.left < panel.left - 1 || r.left >= panel.right) continue;
    if (r.top < panel.top - 1 || r.top >= panel.bottom) continue;
    if (first === null || r.top < first) first = r.top;
  }
  return first === null ? 0 : Math.max(0, first - panel.top);
}

/** The run a block fills across the screen or in its own units, from where it grows: `svgSpanFrom`. */
type Span = { left: number; right: number };
function spanFrom(h: RoomAlign['h'], at: number, w: number, left: number, right: number): Span {
  const lo = h === 'middle' ? at - w / 2 : h === 'end' ? at - w : at;
  return { left: Math.min(lo, left), right: Math.max(lo + w, right) };
}

/** `svgRunOf`: a drawn thing's reach across the screen, a bound line's part reaching its line's run. */
function runOf(o: Element, r: Rect, spans: Map<Element, Span>, bound: Element[]): Span {
  const line = bound.find((n) => n === o || n.contains(o));
  const s = line ? spans.get(line) : undefined;
  return s ? { left: Math.min(r.left, s.left), right: Math.max(r.right, s.right) } : r;
}

/** `svgFitCeiling`, searched under the run the block fills (#3652). */
function ceiling(drawn: Drawn, el: Element, panel: Rect, pad: number, loose: boolean, spans: Map<Element, Span>, bound: Element[]): number {
  const box = rectOf(el);
  const mine = spans.get(el) ?? box;
  let top = panel.bottom - pad;
  for (const { o, r } of drawn) {
    if (o === el || o.contains(el) || el.contains(o)) continue;
    if (r.width * r.height >= panel.width * panel.height) continue;
    if (!insidePanel(r, panel, loose ? o : null)) continue;
    // Two lines of type are told apart by their em boxes, as the runtime does.
    const text = o.closest('text');
    if (r.top + (text ? emTrim(text) : 0) < box.bottom - (text ? emTrim(el) : 0) - 1) continue;
    const run = runOf(o, r, spans, bound);
    if (run.right < mine.left + 1 || run.left > mine.right - 1) continue;
    if (box.bottom < top) top = box.bottom;
  }
  return top;
}

/** `svgRunBand`: what is drawn nearest over and under the run a block fills, inside its band. */
function runBand(drawn: Drawn, el: SVGGraphicsElement, boxEl: Element, panel: Rect, band: RoomAlign['band'], run: Span): { top: number | null; bottom: number | null } {
  const out: { top: number | null; bottom: number | null } = { top: null, bottom: null };
  const toText = el.getScreenCTM?.();
  if (!toText) return out;
  const own = el.getBBox();
  for (const { o, r } of drawn) {
    if (o === el || o === boxEl || o.contains(el) || el.contains(o)) continue;
    if (r.width * r.height >= panel.width * panel.height || !insidePanel(r, panel, null)) continue;
    const at = turnedLocal(o, toText);
    if (!at || at.right < run.left + 1 || at.left > run.right - 1) continue;
    // Strictly inside the band: an edge the band already stops at keeps the margin it keeps there.
    const side = stackSide(o, at, el, own);
    if (side > 0 && at.top < band.bottom - 1) {
      if (out.bottom === null || at.top < out.bottom) out.bottom = at.top;
    } else if (side < 0 && at.bottom > band.top + 1) {
      if (out.top === null || at.bottom > out.top) out.top = at.bottom;
    }
  }
  return out;
}

/** `svgTurned`: the line's own "down" points more across the screen than down it. */
function turned(el: SVGGraphicsElement): boolean {
  const m = el.getScreenCTM?.();
  return !!m && m.a * m.d - m.b * m.c !== 0 && m.d <= Math.abs(m.c);
}

/** `svgTurnedLocal`: a rendered thing's box in the turned line's own frame, or null. */
function turnedLocal(o: Element, toText: DOMMatrix): Rect | null {
  const g = o as SVGGraphicsElement;
  const r = g.getBoundingClientRect();
  if (!(r.width > 0) || !(r.height > 0)) return null;
  const ctm = g.getScreenCTM?.();
  if (!ctm || !g.getBBox) return null;
  const b = transformedBox(g.getBBox(), toText.inverse().multiply(ctm));
  return b.width > 0 && b.height > 0 ? { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height, width: b.width, height: b.height } : null;
}

/** `svgTurnedRoomHeight`: the top pad mirrored and the ceiling, asked in the line's own frame.
 *  `within` is the line's box, or the screen rectangle drawn round a line with none. */
function turnedRoomHeight(drawn: Drawn, el: SVGGraphicsElement, within: SVGGraphicsElement | Rect, bound: Element[], loose: boolean, span: Span | null, pending: Pending[]): number | null {
  const toText = el.getScreenCTM?.();
  if (!toText) return null;
  const panel = within instanceof Element ? turnedLocal(within, toText) : turnedRect(within, toText);
  if (!panel) return null;
  const own = el.getBBox();
  let first: number | null = null;
  for (const n of bound) {
    const r = turnedLocal(n, toText);
    if (!r || r.left < panel.left - 1 || r.left >= panel.right || r.top < panel.top - 1 || r.top >= panel.bottom) continue;
    if (first === null || r.top < first) first = r.top;
  }
  const bottom = own.y + own.height;
  let floor = panel.bottom - (first === null ? 0 : Math.max(0, first - panel.top));
  for (const { o } of drawn) {
    if (o === el || o.contains(el) || el.contains(o)) continue;
    const b = turnedLocal(o, toText);
    if (!b || b.width * b.height >= panel.width * panel.height) continue;
    if (!insidePanel(b, panel, loose ? o : null)) continue;
    const run = runIn(o, toText, pending, bound);
    if (run) { b.left = Math.min(b.left, run.left); b.right = Math.max(b.right, run.right); }
    if (b.right < (span ? span.left : own.x) + 1 || b.left > (span ? span.right : own.x + own.width) - 1) continue;
    if (b.top < bottom - 1) continue;
    if (bottom < floor) floor = bottom;
  }
  return Math.max(own.height, floor - own.y);
}

/** `svgRunIn`: the run a bound line's block may fill, in another line's own frame, or null. */
function runIn(o: Element, toText: DOMMatrix, pending: Pending[], bound: Element[]): Span | null {
  const q = pending.find((p) => p.run && bound.includes(p.el) && (p.el === o || p.el.contains(o)));
  const from = q?.el.getScreenCTM?.();
  if (!q?.run || !from) return null;
  const r = mapRect(toText.inverse().multiply(from), q.run.left, q.own.y, q.run.right - q.run.left, q.own.height);
  return { left: r.left, right: r.right };
}

/** `svgSameSlope`: a tilted line and its box are drawn on one slope, so the box is square to it. */
function sameSlope(boxEl: SVGGraphicsElement, el: SVGGraphicsElement): boolean {
  const from = boxEl.getScreenCTM?.();
  const to = el.getScreenCTM?.();
  if (!from || !to) return false;
  const m = to.inverse().multiply(from);
  return Math.min(Math.abs(m.a), Math.abs(m.b)) <= Math.max(Math.abs(m.a), Math.abs(m.b)) * 0.001;
}

/** `svgTurnedExit`: how far the line runs along its own length from x before it leaves `r`, the
 *  nearer exit of its top and bottom rows that start inside, else its middle row's. */
function turnedExit(r: Omit<Rect, 'width' | 'height'>, x: number, top: number, bottom: number, m: DOMMatrix): number {
  const eps = 1e-6 * (Math.abs(m.a) + Math.abs(m.b));
  const exit = (y: number) => {
    const px = m.a * x + m.c * y + m.e;
    const py = m.b * x + m.d * y + m.f;
    let t = Infinity;
    if (m.a > eps) t = Math.min(t, (r.right - px) / m.a);
    if (m.a < -eps) t = Math.min(t, (r.left - px) / m.a);
    if (m.b > eps) t = Math.min(t, (r.bottom - py) / m.b);
    if (m.b < -eps) t = Math.min(t, (r.top - py) / m.b);
    const inside = px >= r.left - 1 && px <= r.right + 1 && py >= r.top - 1 && py <= r.bottom + 1;
    return { t: Math.max(0, t), inside };
  };
  const a = exit(top);
  const b = exit(bottom);
  if (a.inside && b.inside) return Math.min(a.t, b.t);
  if (a.inside || b.inside) return a.inside ? a.t : b.t;
  return exit((top + bottom) / 2).t;
}

/** `svgTurnedReach`: a start-anchored turned line's neighbour, mirrored margin and frame cut,
 *  asked along its own length. `gap` is half the drawn type in screen px; the frame is cut from
 *  `anchor` where the snap moves the line. */
function turnedReach(drawn: Drawn, el: SVGGraphicsElement, boxEl: SVGGraphicsElement, frame: Omit<Rect, 'width' | 'height'>, gap: number, { loose, anchor, open }: RoomAlign): { width: number; most: number; penned: boolean } | null {
  const toText = el.getScreenCTM?.();
  if (!toText) return null;
  const panel = turnedLocal(boxEl, toText);
  if (!panel) return null;
  const own = el.getBBox();
  const localGap = gap / (Math.sqrt(toText.a * toText.a + toText.b * toText.b) || 1);
  let edge = panel.right;
  let cap = false;
  for (const { o } of drawn) {
    if (o === el || o.contains(el) || el.contains(o)) continue;
    const r = turnedLocal(o, toText);
    if (!r || r.width * r.height >= panel.width * panel.height) continue;
    if (!insidePanel(r, panel, loose ? o : null)) continue;
    if (r.bottom < own.y + 1 || r.top > own.y + own.height - 1) continue;
    if (r.left < own.x + own.width - 1) continue;
    if (r.left < edge) { edge = r.left; cap = isEndCap(o, r, panel, 1); }
  }
  const penned = edge < panel.right - 0.5 && !cap;
  const inset = own.x - panel.left;
  const reach = edge - (penned || inset < 0 || (open && localGap < inset) ? localGap : inset) - own.x;
  const most = turnedExit(frame, anchor ?? own.x, own.y, own.y + own.height, toText);
  return { width: Math.min(reach, most), most, penned };
}

/** `svgTurnedMost`: how far a turned line runs from x, its anchor, along its own length inside the
 *  frame - forwards for a start line, backwards for an end one, twice the nearer for a centred one. */
function turnedMost(el: SVGGraphicsElement, frame: Omit<Rect, 'width' | 'height'>, x: number, h: RoomAlign['h']): number | null {
  const m = el.getScreenCTM?.();
  if (!m) return null;
  const own = el.getBBox();
  const back = new DOMMatrix([-m.a, -m.b, m.c, m.d, m.e, m.f]);
  const ahead = turnedExit(frame, x, own.y, own.y + own.height, m);
  const behind = turnedExit(frame, -x, own.y, own.y + own.height, back);
  return h === 'middle' ? 2 * Math.min(ahead, behind) : h === 'end' ? behind : ahead;
}

/** `svgTilted`: the line is drawn on a slope, short of turned. */
function tilted(el: SVGGraphicsElement): boolean {
  const m = el.getScreenCTM?.();
  return !!m && Math.abs(m.b) > Math.abs(m.a) * 0.001 && !turned(el);
}

type Point = [number, number];
const corners = (left: number, right: number, top: number, bottom: number): Point[][] => [[[left, top], [right, top], [right, bottom], [left, bottom]]];

/** `svgOutline`: a drawn thing's outline in its own units, a compound path's contours kept apart. */
function outline(o: SVGGraphicsElement): Point[][] {
  if (o instanceof SVGPolygonElement && o.points.numberOfItems) return [[...o.points].map((p): Point => [p.x, p.y])];
  if (o instanceof SVGPathElement) {
    const contours: Point[][] = [];
    const count = 64 * Math.min(8, (o.getAttribute('d') ?? '').match(/m/gi)?.length || 1);
    const step = o.getTotalLength() / count;
    let last: DOMPoint | null = null;
    for (let i = 0; i < count; i++) {
      const at = o.getPointAtLength(step * i);
      if (!last || Math.hypot(at.x - last.x, at.y - last.y) > step * 1.01) contours.push([]);
      contours[contours.length - 1].push([at.x, at.y]);
      last = at;
    }
    return contours;
  }
  const bb = o.getBBox();
  return corners(bb.x, bb.x + bb.width, bb.y, bb.y + bb.height);
}

/** `svgOnRows`: how far an outline reaches onto the rows of a line's own frame, or null. */
function onRows(m: DOMMatrix, contours: Point[][], top: number, bottom: number): Span | null {
  const xs: number[] = [];
  const mapped = contours.map((pts) => pts.map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f })));
  for (const pts of mapped) pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    if (p.y >= top && p.y <= bottom) xs.push(p.x);
    for (const row of [top, bottom]) {
      if ((p.y < row) !== (q.y < row)) xs.push(p.x + (q.x - p.x) * (row - p.y) / (q.y - p.y));
    }
  });
  return xs.length ? { left: Math.min(...xs), right: Math.max(...xs) } : null;
}

/** `svgEndsBefore`: does a bent shape's drawing end before the line starts, on the line's rows? */
export function endsBefore(o: Element, box: { top: number; bottom: number; left: number }): boolean {
  if (!/^(path|polygon)$/i.test(o.tagName)) return false;
  const ctm = (o as SVGGraphicsElement).getScreenCTM?.();
  const reach = ctm && onRows(ctm, outline(o as SVGGraphicsElement), box.top, box.bottom);
  return !!reach && box.left >= reach.right + halfStroke(o);
}

/** `svgSlopeStop`: where a line whose drawn end is at `to` must stop ahead of it. */
function slopeStop(hit: Span | null, run: Span | null, to: number): number {
  const drawn = hit && hit.left >= to - 1 ? hit.left : Infinity;
  if (!run || run.right < to) return drawn;
  if (run.left >= to - 1) return Math.min(drawn, run.left);
  return drawn < Infinity ? (to + drawn) / 2 : drawn;
}

/** `svgSlopeRoom`: a tilted line stops half its type short of what its slope runs into (#3667). A
 *  row kept as artwork is met where it is drawn; only a BOUND line fills a run. */
function slopeRoom(drawn: Drawn, p: Pending, pending: Pending[], bound: Set<Element>, textW: number) {
  const { el, own, panel, align, room } = p;
  const toText = el.getScreenCTM?.();
  if (!toText || p.at == null) return;
  const inverse = toText.inverse();
  const localPanel = p.boxEl && turnedLocal(p.boxEl, toText);
  const gap = p.size * 0.5;
  const top = own.y + 1;
  const bottom = own.y + own.height - 1;
  let ahead = Infinity;
  let behind = Infinity;
  let pennedAhead = false;
  let pennedBehind = false;
  const flip = (r: Span | null): Span | null => (r ? { left: -r.right, right: -r.left } : null);
  for (const { o, r } of drawn) {
    if (o === el || o.contains(el) || el.contains(o)) continue;
    if (r.width * r.height >= panel.width * panel.height) continue;
    if (!insidePanel(r, panel, align?.loose ? o : null)) continue;
    const g = o as SVGGraphicsElement;
    const local = turnedLocal(o, toText);
    const from = g.getScreenCTM?.();
    if (!local || !from) continue;
    const m = inverse.multiply(from);
    // The outline is only walked where its box reaches the rows at all.
    const hit = local.bottom < top || local.top > bottom ? null : onRows(m, outline(g), top, bottom);
    const line = bound.has(o) ? pending.find((q) => q.el === o) : undefined;
    const run = line?.run ? onRows(m, corners(line.run.left, line.run.right, line.own.y, line.own.y + line.own.height), top, bottom) : null;
    const cap = (dir: 1 | -1) => !!localPanel && isEndCap(o, local, localPanel, dir);
    const on = slopeStop(hit, run, own.x + own.width);
    if (on < ahead) { ahead = on; pennedAhead = !cap(1); }
    const back = slopeStop(flip(hit), flip(run), -own.x);
    if (back < behind) { behind = back; pennedBehind = !cap(-1); }
  }
  const forth = ahead - gap - p.at;
  const back = behind - gap + p.at;
  const most = Math.max(textW, p.h === 'middle' ? 2 * Math.min(forth, back) : p.h === 'end' ? back : forth);
  if (!(most < room.width)) return;
  room.width = most;
  if (p.h === 'end' ? pennedBehind : pennedAhead || (p.h === 'middle' && pennedBehind)) room.penned = true;
}

/** `svgFillSpans`: the run each line's block may fill, on the screen, and each line's own `run`. */
function fillSpans(pending: Pending[]): Map<Element, Span> {
  const spans = new Map<Element, Span>();
  for (const p of pending) {
    const w = p.room.width;
    if (p.at == null && p.ax != null) p.at = p.own.x + (p.ax - p.box.left) * p.scale;
    if (p.at != null) p.run = spanFrom(p.h, p.at, w, p.own.x, p.own.x + p.own.width);
    if (p.lx == null && p.ax != null) spans.set(p.el, spanFrom(p.h, p.ax, w / p.scale, p.box.left, p.box.right));
  }
  return spans;
}

function cut(out: Omit<Rect, 'width' | 'height'>, r: Omit<Rect, 'width' | 'height'>) {
  if (r.left > out.left) out.left = r.left;
  if (r.right < out.right) out.right = r.right;
  if (r.top > out.top) out.top = r.top;
  if (r.bottom < out.bottom) out.bottom = r.bottom;
}

/** A user-space rectangle mapped through a matrix to screen px, as the extent of its corners. */
function mapRect(m: DOMMatrix, x: number, y: number, width: number, height: number): Omit<Rect, 'width' | 'height'> {
  const b = transformedBox({ x, y, width, height }, m);
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
}

/** `svgFrameOf`: the artwork's viewport cut by every nested viewport and clip above the line. */
function frameOf(root: SVGSVGElement, el: Element): Omit<Rect, 'width' | 'height'> {
  const f = root.getBoundingClientRect();
  const out = { left: f.left, right: f.right, top: f.top, bottom: f.bottom };
  for (let a: Element | null = el; a && a !== root; a = a.parentElement) {
    try {
      if (a instanceof SVGSVGElement) {
        const ov = getComputedStyle(a).overflow;
        const m = (a.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.();
        if (ov !== 'visible' && ov !== 'auto' && m) {
          cut(out, mapRect(m, a.x.baseVal.value, a.y.baseVal.value, a.width.baseVal.value, a.height.baseVal.value));
        }
      }
      const id = /url\(\s*["']?#([^"')\s]+)["']?\s*\)/.exec(getComputedStyle(a).clipPath || a.getAttribute('clip-path') || '');
      const cp = id ? root.querySelector(`[id="${CSS.escape(id[1])}"]`) : null;
      if (cp && cp.tagName.toLowerCase() === 'clippath' && (cp.getAttribute('clipPathUnits') || 'userSpaceOnUse') === 'userSpaceOnUse') {
        const ctm = (a as SVGGraphicsElement).getScreenCTM?.();
        let clip: Omit<Rect, 'width' | 'height'> | null = null;
        if (ctm) {
          for (const c of [...cp.children] as SVGGraphicsElement[]) {
            if (!c.getBBox) continue;
            const bb = c.getBBox();
            const own = c.transform?.baseVal?.consolidate?.();
            const r = mapRect(own ? ctm.multiply(own.matrix) : ctm, bb.x, bb.y, bb.width, bb.height);
            clip = clip
              ? { left: Math.min(clip.left, r.left), right: Math.max(clip.right, r.right), top: Math.min(clip.top, r.top), bottom: Math.max(clip.bottom, r.bottom) }
              : r;
          }
        }
        if (clip) cut(out, clip);
      }
    } catch {
      // An engine that cannot measure a node answers "no bound", as the runtime does.
    }
  }
  return out;
}

/** `svgHalfStroke`: how far a shape's stroke reaches past its outline, in screen px. */
function halfStroke(o: Element): number {
  const cs = getComputedStyle(o);
  const stroke = cs.stroke && cs.stroke !== 'none' ? parseFloat(cs.strokeWidth) || 0 : 0;
  const ctm = (o as SVGGraphicsElement).getScreenCTM?.();
  return (stroke * (ctm ? Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b) : 1)) / 2;
}

/** `svgPaintBox`: a drawn thing's painted rectangle, a hairline's stroke added across it. */
function paintRect(o: Element): Rect {
  const r = rectOf(o);
  if (r.width >= 1 && r.height >= 1) return r;
  const half = halfStroke(o);
  const x = r.width < 1 ? half : 0;
  const y = r.height < 1 ? half : 0;
  return sized({ left: r.left - x, right: r.right + x, top: r.top - y, bottom: r.bottom + y });
}

const sized = (r: Omit<Rect, 'width' | 'height'>): Rect =>
  ({ ...r, width: Math.max(0, r.right - r.left), height: Math.max(0, r.bottom - r.top) });

/** `svgTurnedRect`: a screen rectangle in a turned line's own frame. */
const turnedRect = (r: Rect, toText: DOMMatrix): Rect => sized(mapRect(toText.inverse(), r.left, r.top, r.width, r.height));

/** `svgUnderOf`: what a line with no box sits on, the one covering most of it, then the smallest. */
function underOf(painted: Drawn, box: Rect, frameArea: number): Rect | null {
  let best: { r: Rect; cover: number } | null = null;
  for (const { o, r } of painted) {
    const area = r.width * r.height;
    if (isText(o) || !lineSitsIn(box, r) || area <= box.width * box.height) continue;
    if (frameArea > 0 && area >= frameArea * SVG_BACKPLATE_SHARE) continue;
    if (endsBefore(o, box)) continue;
    const cover = Math.min(1, (Math.min(box.bottom, r.bottom) - Math.max(box.top, r.top)) / box.height);
    if (!best || cover > best.cover + 0.01 || (Math.abs(cover - best.cover) <= 0.01 && area < best.r.width * best.r.height)) best = { r, cover };
  }
  return best && best.r;
}

/** `svgDrawnExtent`, and with `toText` its search in a turned line's own frame (`svgTurnedDrawn`):
 *  the line's own box grown by everything drawn but a backdrop. */
function drawnExtent(painted: Drawn, el: SVGGraphicsElement, frame: Rect, toText: DOMMatrix | null): Omit<Rect, 'width' | 'height'> {
  const { left, right, top, bottom } = toText ? ownRect(el) : rectOf(el);
  const out = { left, right, top, bottom };
  const backdrop = frame.width * frame.height * SVG_BACKPLATE_SHARE;
  for (const { o, r: screen } of painted) {
    if (o === el || (toText && (o.contains(el) || el.contains(o))) || (backdrop > 0 && screen.width * screen.height >= backdrop)) continue;
    const from = toText && (o as SVGGraphicsElement).getScreenCTM?.();
    const r = !toText ? screen : from ? boxOf(transformedBox((o as SVGGraphicsElement).getBBox(), toText.inverse().multiply(from))) : null;
    if (!r) continue;
    out.left = Math.min(out.left, r.left);
    out.right = Math.max(out.right, r.right);
    out.top = Math.min(out.top, r.top);
    out.bottom = Math.max(out.bottom, r.bottom);
  }
  return out;
}

const boxOf = (b: { x: number; y: number; width: number; height: number }) =>
  ({ left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height });

/** `svgAnchorWord`. */
function anchorWord(el: Element): RoomAlign['h'] {
  const said = el.getAttribute('text-anchor');
  const word = said === 'middle' || said === 'end' || said === 'start' ? said : getComputedStyle(el).textAnchor;
  return word === 'middle' || word === 'end' ? word : 'start';
}

/** `svgUnboxedBound` and `svgTurnedBound`: where a line with no box stops on one side of `ext`. A
 *  bound line growing towards it shares the gap (`svgSharedBound`), a turned one only where both
 *  run the same way. */
function bareBound(drawn: Drawn, el: SVGGraphicsElement, line: Rect, ext: Rect, dir: 1 | -1, toText: DOMMatrix | null, bound: Element[]) {
  const { edge, near } = neighbour(drawn, el, ext, dir, false, toText);
  const penned = dir > 0 ? edge < ext.right - 0.5 : edge > ext.left + 0.5;
  const other = near && bound.find((n) => isText(n) && (n.contains(near) || near.contains(n)));
  if (!other || other === el || anchorWord(other) === (dir > 0 ? 'start' : 'end')) return { edge, penned };
  if (toText) {
    const m = (other as SVGGraphicsElement).getScreenCTM?.();
    const along = m ? (m.a * toText.a + m.b * toText.b) / (Math.hypot(m.a, m.b) * Math.hypot(toText.a, toText.b) || 1) : 0;
    if (!(along > 0.99)) return { edge, penned };
  }
  return { edge: ((dir > 0 ? line.right : line.left) + edge) / 2, penned };
}

/** THE ROOM OF A LINE NO SHAPE HOLDS, `measureSvgRoom`'s no-panel half: sideways it fills the
 *  picture or stroke it sits on, else what is drawn past it, else the frame, and stops at what is
 *  drawn on its rows. Its height is measured with the others', into drawn room only, so a lone
 *  caption keeps to one line. */
function bareRoom(root: SVGSVGElement, painted: Drawn, drawn: Drawn, el: SVGGraphicsElement, bound: Element[]): Pending {
  const box = rectOf(el);
  const scale = 1 / frameScale(el);
  const own = el.getBBox();
  const size = parseFloat(getComputedStyle(el).fontSize) || 0;
  const textW = blockWidth(el);
  const h = anchorWord(el);
  const frame = sized(frameOf(root, el));
  const screenGap = (size * 0.5) / scale;
  const art = rectOf(root);
  const under = underOf(painted, box, art.width * art.height);
  /** The drawn extent where it runs past the line on that side, else the frame. */
  const openTo = (d: Omit<Rect, 'width' | 'height'>, line: Rect, f: Rect, gap: number): Rect => sized({
    left: d.left < line.left - gap ? d.left : f.left,
    right: d.right > line.right + gap ? d.right : f.right,
    top: f.top,
    bottom: f.bottom,
  });
  const extent = under ? { ...under } : drawnExtent(painted, el, frame, null);
  cut(extent, frame);
  const drawnRoom = sized(extent);
  const panel = under ? drawnRoom : openTo(drawnRoom, box, frame, screenGap);
  // Sideways is along the line, so a turned one is read in its own frame (`svgTurnedSpan`).
  const toText = turned(el) ? el.getScreenCTM() : null;
  const line = toText ? ownRect(el) : box;
  const edges = toText ? turnedRect(frame, toText) : frame;
  const gap = toText ? screenGap / (Math.hypot(toText.a, toText.b) || 1) : screenGap;
  const ext = !toText ? panel : under ? turnedRect(drawnRoom, toText) : openTo(drawnExtent(painted, el, frame, toText), line, edges, gap);
  const safe = PANEL_SAFE * (edges.right - edges.left);
  const leftDrawn = ext.left > edges.left + 0.5;
  const rightDrawn = ext.right < edges.right - 0.5;
  /** The margin kept off an open edge: the drawn inset mirrored on a picture, else within the safe margin. */
  const openPad = (inset: number, nearDrawn: boolean, farDrawn: boolean) => {
    if (under) return inset > 0 ? inset : gap;
    if (farDrawn && !nearDrawn) return gap;
    return Math.max(gap, Math.min(Math.max(0, inset), safe));
  };
  const leftIn = line.left - ext.left;
  const rightIn = ext.right - line.right;
  const boundAt = (dir: 1 | -1) => bareBound(drawn, el, line, ext, dir, toText, bound);
  const room: Room = { width: textW, height: 0, top: 0, penned: false };
  let reach: number;
  if (h === 'middle') {
    const [l, r] = [boundAt(-1), boundAt(1)];
    const cx = (line.left + line.right) / 2;
    const open = under ? openPad(Math.min(leftIn, rightIn), true, true) : gap;
    reach = 2 * Math.min(cx - (l.edge + (l.penned ? gap : open)), r.edge - (r.penned ? gap : open) - cx);
    room.penned = l.penned || r.penned;
  } else if (h === 'end') {
    const l = boundAt(-1);
    reach = line.right - (l.penned ? gap : openPad(rightIn, rightDrawn, leftDrawn)) - l.edge;
    room.penned = l.penned;
  } else {
    const r = boundAt(1);
    reach = r.edge - (r.penned ? gap : openPad(leftIn, leftDrawn, rightDrawn)) - line.left;
    room.penned = r.penned;
  }
  room.width = Math.max(textW, reach * (toText ? 1 : scale));
  const entry: Pending = { el, boxEl: null, align: null, box, scale, panel, drawnRoom, own, size, room, h, ax: null, lx: null, at: null };
  settle(entry, null, frame, textW, false);
  return entry;
}

/** Where a line's block grows from, for the room below it (`svgFillSpans`), and its width cut to the
 *  frame. `anchor` is where its box puts it. A turned start line in a box was `reached`: cut along
 *  its own length already; any other turned line is cut that way here (`svgTurnedMost`). */
function settle(entry: Pending, anchor: number | null, fr: Omit<Rect, 'width' | 'height'>, textW: number, reached: boolean) {
  const { el, box, own, scale, room, h } = entry;
  const lx = anchor ?? (h === 'middle' ? own.x + own.width / 2 : h === 'end' ? own.x + own.width : own.x);
  // A turned or tilted line's anchor is never read back off the screen.
  if (turned(el) || tilted(el)) entry.at = lx;
  if (turned(el)) {
    entry.lx = lx;
    const most = reached ? null : turnedMost(el, fr, lx, h);
    if (most != null && most < room.width) room.width = Math.max(textW, most);
  } else {
    let ax = h === 'middle' ? (box.left + box.right) / 2 : h === 'end' ? box.right : box.left;
    if (anchor != null) ax = box.left + (anchor - own.x) / scale;
    entry.ax = ax;
    const most = h === 'middle' ? 2 * Math.min(ax - fr.left, fr.right - ax) : h === 'end' ? ax - fr.left : fr.right - ax;
    if (most * scale < room.width) room.width = Math.max(textW, most * scale);
  }
}

/**
 * THE ROOM OF EVERY GIVEN LINE, as `measureSvgRoom` measures it at rest.
 *
 * `bound` is every bound line on the stage (what the runtime's `svgFitNodes` walks), the lines
 * whose top padding the panel keeps and whose parts stand for them beside a neighbour. `skip`
 * names what the built graphic will not draw (a row taken off), so it bounds nothing here either.
 * `bare` are the lines with no box, measured beside the others (`bareRoom`).
 */
export function roomsOf(
  stage: HTMLElement,
  lines: RoomLine[],
  bound: Element[],
  skip: (o: Element) => boolean = () => false,
  bare: SVGGraphicsElement[] = [],
): Map<Element, Room> {
  const out = new Map<Element, Room>();
  const root = stage.querySelector('svg');
  if (!root) return out;
  const penNear = new Map<Element, Element | null>();
  const measured = new Map<Element, { box: Rect; scale: number; gap: number; at: number | null }>();
  const facing: { near: Element | null; right: Element; at: number; centred: boolean; reach: number }[] = [];
  const widths = new Map<Element, number>();
  const drawn = drawnThings(root, skip);
  const topPads = new Map<Element, number>();
  const boundSet = new Set(bound);
  const pending: Pending[] = [];
  for (const { el, boxEl, align } of lines) {
    const box = rectOf(el);
    if (!(box.width > 0)) continue;
    // An OUTLINED row airs as a placed line, whose room is its own slot: one line, the width it
    // was drawn at (`svgFitSlot`), never wrapping.
    if (!(el instanceof SVGTextContentElement)) {
      const own = el.getBBox();
      out.set(el, { width: own.width, height: own.height, top: own.y, penned: false });
      continue;
    }
    const scale = 1 / frameScale(el);
    const panel = rectOf(boxEl);
    const own = el.getBBox();
    const size = parseFloat(getComputedStyle(el).fontSize) || 0;
    const textW = blockWidth(el);
    widths.set(el, textW);
    const room: Room = { width: textW, height: 0, top: 0, penned: false };
    const inset = box.left - panel.left;
    const bnd = neighbour(drawn, el, panel, 1, align.loose);
    room.penned = bnd.edge < panel.right - 0.5 && !bnd.cap;
    const gap = (size * 0.5) / scale;
    const margin = align.h === 'start' && !room.penned ? rowInset(drawn, el, panel, inset) : inset;
    const pad = room.penned || inset < 0 || (align.open && gap < inset) ? gap : Math.min(inset, Math.max(gap, margin));
    room.width = Math.max(textW, (bnd.edge - pad - box.left) * scale);
    // A START-anchored TURNED line runs along its own length (`svgTurnedReach`).
    const fr = frameOf(root, el);
    const reach = align.h === 'start' && turned(el) ? turnedReach(drawn, el, boxEl, fr, gap, align) : null;
    if (reach) {
      room.width = Math.max(textW, reach.width);
      room.penned = reach.penned;
    }
    if (room.penned && !reach) penNear.set(el, bnd.near);
    const centre = align.h === 'middle'
      ? (box.left + box.right) / 2 + (align.anchor != null ? (align.anchor - (own.x + own.width / 2)) / scale : 0)
      : null;
    measured.set(el, { box, scale, gap, at: centre });
    if (align.width > 0 && !room.penned) room.width = Math.max(textW, align.width);
    // Beside another line a figure takes one digit more, whatever is drawn after an END-anchored one.
    else if (align.h === 'end' && align.figure) room.width = Math.max(room.width, Math.min(align.width, oneDigitMore(el)));
    else if (align.away) room.width = Math.min(room.width, oneDigitMore(el));
    // A turned start line is cut to the frame along its own length, the box's room included.
    if (reach) room.width = Math.max(textW, Math.min(room.width, reach.most));
    if (align.h === 'end' || align.h === 'middle') {
      const centred = align.h === 'middle';
      const before = neighbour(drawn, el, panel, -1, align.loose);
      if (before.edge > panel.left + 0.5) {
        const shift = align.anchor != null ? (align.anchor - (own.x + (centred ? own.width / 2 : own.width))) / scale : 0;
        const at = (centred ? (box.left + box.right) / 2 : box.right) + shift;
        const keep = before.cap && !centred ? Math.max(0, panel.right - box.right - shift) : gap;
        const reach = Math.max(textW, (at - keep - before.edge) * (centred ? 2 : 1) * scale);
        room.width = Math.min(room.width, reach);
        if (!before.cap) {
          // Only BOUND lines share a gap, as the runtime pairs only what `svgFitNodes` walks: a
          // row kept as artwork is never a line of its own, so it pens like any drawn thing.
          if (boundSet.has(el)) facing.push({ near: before.near, right: el, at, centred, reach: at - room.width / scale / (centred ? 2 : 1) });
          room.penned = true;
        }
      }
    }
    const entry: Pending = { el, boxEl, align, box, scale, panel, own, size, room, h: align.h, ax: null, lx: null, at: null };
    pending.push(entry);
    settle(entry, align.anchor, fr, textW, !!reach);
    out.set(el, room);
  }
  if (bare.length) {
    const painted: Drawn = [...root.querySelectorAll(`${PAINTED}, text`)]
      .filter((o) => !skip(o))
      .map((o) => ({ o, r: paintRect(o) }))
      .filter(({ r }) => r.width > 0 && r.height > 0);
    for (const el of bare) {
      if (!(rectOf(el).width > 0)) continue;
      const entry = bareRoom(root, painted, drawn, el, bound);
      pending.push(entry);
      out.set(el, entry.room);
    }
  }
  // Two lines growing towards each other share the gap between them.
  for (const pair of facing) {
    const left = bound.find((n) => !!pair.near && n.contains(pair.near)) ?? null;
    const leftRoom = left ? out.get(left) : undefined;
    const leftLine = left ? lines.find((l) => l.el === left) : undefined;
    const l = left ? measured.get(left) : undefined;
    const r = measured.get(pair.right);
    const penned = left ? penNear.get(left) : null;
    if (!left || !leftRoom || !leftLine || !l || !r || leftLine.align.h === 'end' || !penned || !pair.right.contains(penned)) continue;
    const half = (l.box.right + pair.at - (pair.centred ? r.box.width / 2 : r.box.width)) / 2;
    // A figure that takes one digit more stops there, and the line facing it has the rest.
    const stop = leftLine.align.away ? l.box.left + leftRoom.width / l.scale : half;
    const middle = Math.min(half, stop);
    const meet = Math.max(middle, pair.reach);
    const leftReach = l.at != null ? 2 * (meet - l.gap - l.at) : meet - l.gap - l.box.left;
    if (stop >= half) leftRoom.width = Math.max(widths.get(left) ?? 0, Math.min(leftRoom.width, leftReach * l.scale));
    const rightRoom = out.get(pair.right);
    if (pair.reach < middle && rightRoom) {
      rightRoom.width = Math.max(widths.get(pair.right) ?? 0, Math.min(rightRoom.width, (pair.at - r.gap - middle) * (pair.centred ? 2 : 1) * r.scale));
    }
  }
  // THE ROOM BELOW EACH LINE, once every width is settled (#3652): `svgFillSpans`, then the
  // heights `svgRoomHeight` measures, searched under the run each block fills.
  let spans = fillSpans(pending);
  // A tilted line's width is settled last, against the runs the others fill (#3667).
  const sloped = pending.filter((p) => p.run && tilted(p.el));
  for (const p of sloped) slopeRoom(drawn, p, pending, boundSet, widths.get(p.el) ?? 0);
  if (sloped.length) spans = fillSpans(pending);
  for (const { el, boxEl, align, box, scale, panel, drawnRoom, own, size, room, run } of pending) {
    if (!boxEl || !align) {
      if (!drawnRoom) continue;
      room.height = (turned(el) ? turnedRoomHeight(drawn, el, drawnRoom, bound, false, run ?? null, pending) : null)
        ?? Math.max(box.height, ceiling(drawn, el, drawnRoom, panelTopPad(drawnRoom, bound), false, spans, bound) - box.top) * scale;
      room.top = own.y;
      continue;
    }
    if (!topPads.has(boxEl)) topPads.set(boxEl, panelTopPad(panel, bound));
    // A TURNED line, or one tilted with its box, is measured in its own frame (`svgSameSlope`).
    const turnedHeight = turned(el) || (tilted(el) && sameSlope(boxEl, el)) ? turnedRoomHeight(drawn, el, boxEl, bound, align.loose, run ?? null, pending) : null;
    const ownHeight = turnedHeight != null ? own.height : box.height * scale;
    room.height = turnedHeight ?? Math.max(ownHeight, (ceiling(drawn, el, panel, topPads.get(boxEl) ?? 0, align.loose, spans, bound) - box.top) * scale);
    // Under another line of its stack the block is held: painted downward from where it stands.
    room.held = align.band.textAbove && align.v !== 'top';
    // A line the author sent to an edge stands the snap away from where it was drawn.
    room.height = Math.max(ownHeight, room.height - align.stand);
    room.top = own.y + align.stand;
    const band = align.band;
    if (align.v !== 'top') {
      const half = (drawnStep(el) || size * SVG_LINE_HEIGHT) / 2;
      const drawnGap = band.bottom - (own.y + own.height);
      const farPad = align.v === 'bottom' && band.trimmed ? Math.min(half, Math.max(0, drawnGap)) : half;
      const inside = { top: band.top + farPad, bottom: band.bottom - half };
      // Another line of the stack in the band keeps the whole drawn gap (#3641).
      if (band.textBelow) inside.bottom = Math.min(inside.bottom, own.y + own.height);
      // What is drawn over or under the run the block fills trims its room (`svgRunBand`, #3652).
      const near = run ? runBand(drawn, el, boxEl, panel, band, run) : { top: null, bottom: null };
      if (near.top != null) inside.top = Math.max(inside.top, near.top + half);
      if (near.bottom != null) inside.bottom = Math.min(inside.bottom, near.bottom - half);
      const mid = align.v === 'middle' ? align.boxCy : room.top + own.height / 2;
      const symmetric = align.v === 'middle'
        ? 2 * Math.min(mid - inside.top, inside.bottom - mid)
        : mid + own.height / 2 - inside.top;
      if (symmetric > room.height && !room.held) room.height = symmetric;
    }
    if (align.hung && !band.textBelow) {
      const stop = run ? runBand(drawn, el, boxEl, panel, band, run).bottom : null;
      room.height = Math.max(room.height, Math.min(stop ?? band.bottom, band.bottom) - (drawnStep(el) || size * SVG_LINE_HEIGHT) / 2 - room.top);
    }
  }
  return out;
}

/** One line whose room below is measured once every width is known. */
interface Pending {
  el: SVGGraphicsElement;
  /** Its box and how it sits there, null for a line with no box (`bareRoom`). */
  boxEl: SVGGraphicsElement | null;
  align: RoomAlign | null;
  box: Rect;
  scale: number;
  /** The box, or what a line with no box is bounded by sideways. */
  panel: Rect;
  /** What a line with no box may wrap into. */
  drawnRoom?: Rect;
  own: DOMRect;
  size: number;
  room: Room;
  h: RoomAlign['h'];
  /** Where the block grows from: on the screen, or in its own units for a turned line. */
  ax: number | null;
  lx: number | null;
  /** The same, always in its own units. */
  at: number | null;
  /** The run the block fills, in the line's own units. */
  run?: Span;
}

/** What the author said about a line (`NOACG_LAYOUT.lines`, `svgSaidAlign`), or nothing. */
export interface SaidAlign {
  h?: RoomAlign['h'];
  v?: RoomAlign['v'];
  nudge?: boolean;
}

/**
 * HOW THE RUNTIME ALIGNS ONE LINE IN ITS BOX (`svgAlignOf`), in the line's own units: the anchor
 * a longer value grows from, the room the box gives it sideways, the middle a centred block is put
 * on, and how far a line the author sent to an edge stands from where it was drawn. `stated` is
 * the file's own text-anchor, `placed` and `placedV` where the line was drawn in its box and band,
 * `shared` that another line starts on its left edge (`svgStartsWithAnother`), `turn` how a
 * figure was turned (`figureTurn`), and `oneMore` its width with one digit more.
 */
export function roomAlignOf(p: {
  stated: RoomAlign['h'] | null;
  placed: RoomAlign['h'];
  shared: boolean;
  turn: FigureTurn | null;
  oneMore: number;
  placedV: RoomAlign['v'];
  own: DOMRect;
  box: RoomAlign['box'];
  band: RoomAlign['band'];
  type: number;
  value: string;
  loose: boolean;
  step: number;
  said?: SaidAlign;
}): RoomAlign {
  const { own, box, band, type, said } = p;
  const read = p.turn?.h ?? p.stated ?? (p.shared ? 'start' : p.placed);
  const away = !!p.turn;
  const figure = isSvgFigure(p.value);
  const h = said?.h ?? read;
  const v = said?.v ?? p.placedV;
  const keepNudge = !!said?.nudge;
  const landmark = !!said?.h && said.h !== read;
  const halfType = type * 0.5;
  const pad = Math.min(own.x - box.left, box.right - (own.x + own.width));
  const cx = own.x + own.width / 2;
  const cy = own.y + own.height / 2;
  const boxCx = (box.left + box.right) / 2;
  const reach = (anchor: number, m: number) =>
    h === 'middle' ? 2 * Math.min(anchor - (box.left + m), (box.right - m) - anchor) : h === 'end' ? anchor - (box.left + m) : (box.right - m) - anchor;
  let anchor: number | null = null;
  if (landmark) {
    const side = p.placed === 'middle' ? halfType : Math.max(0, pad);
    anchor = h === 'middle' ? boxCx : h === 'end' ? box.right - side : box.left + side;
  } else if (h !== 'start') {
    anchor = h === 'end' ? own.x + own.width : h === p.placed ? boxCx : cx;
  } else if (away) {
    anchor = own.x;
  }
  let width = 0;
  if (anchor != null) {
    const nudge = own.x + (h === 'middle' ? own.width / 2 : h === 'end' ? own.width : 0) - anchor;
    if (keepNudge) anchor += nudge;
    if (pad > 0) width = reach(anchor, pad);
    if (h === 'middle' || (landmark && p.placed === 'middle')) width = Math.max(width, reach(anchor, figure ? 0 : halfType));
    // A figure that fills leftwards has room for one digit more, whatever gap is on its right.
    if (p.turn) width = Math.max(width, reach(anchor, p.turn.margin));
    else if (figure && h === 'end') width = Math.max(width, Math.min(reach(anchor, halfType), p.oneMore));
  }
  // Where the block's centre goes: the band's middle for a middle line, the other edge for a line
  // the author sent there, else where it was drawn.
  let target: number | null = null;
  if (v === 'middle') target = (band.top + band.bottom) / 2;
  else if (v !== p.placedV) {
    const gap = p.placedV === 'middle'
      ? (p.step || type * SVG_LINE_HEIGHT) / 2
      : Math.max(0, Math.min(own.y - band.top, band.bottom - (own.y + own.height)));
    target = v === 'top' ? band.top + gap + own.height / 2 : band.bottom - gap - own.height / 2;
  }
  // A line hanging over its bar's edge stays at the height it was drawn, as a kept nudge does.
  const keepY = keepNudge || (p.loose && !said?.v);
  const snapY = target == null || keepY ? 0 : target - cy;
  return {
    h,
    v,
    box,
    band,
    anchor,
    open: p.shared && !p.stated && h === 'start',
    figure,
    away,
    width,
    boxCy: keepY ? cy : (band.top + band.bottom) / 2,
    hung: keepNudge && v === 'top' && p.placedV !== 'top',
    loose: p.loose,
    // A held line (under another line of its stack) stands its snap away, a middle one too.
    stand: v !== 'middle' || band.textAbove ? snapY : 0,
  };
}
