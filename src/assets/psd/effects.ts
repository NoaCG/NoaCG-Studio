// Shadow, stroke, colour and gradient of a Photoshop layer: what the file says about them, and how they
// are painted into a layer that is a picture. A text and a shape keep them live (toSvg.ts).

import type { Color, Layer } from 'ag-psd';
import type { Box, PsdGradient, PsdLine, PsdLook, PsdShadow } from './types';

type Pixels = { width: number; height: number; data: Uint8ClampedArray };
type Effects = NonNullable<Layer['effects']>;
type Units = { units: string; value: number } | undefined;

const NAMES: Record<string, string> = {
  dropShadow: 'drop shadow', innerShadow: 'inner shadow', outerGlow: 'outer glow', innerGlow: 'inner glow', bevel: 'bevel', solidFill: 'colour overlay',
  satin: 'satin', stroke: 'stroke', gradientOverlay: 'gradient overlay', patternOverlay: 'pattern overlay',
};
/** The widest line and softest shadow Photoshop makes. */
const WIDEST = 250;
/** A shadow that falls further than this is not one of the layer any more. */
const FARTHEST = 1000;
/** As many of one kind as Photoshop puts on a layer. */
const EACH = 10;
/** Photoshop's size of a soft edge, in the measure of a blur. */
const SOFT = 0.45;

const px = (v: Units, most: number) => (v?.units === 'Pixels' && v.value >= 0 && v.value <= most ? v.value : NaN);
const share = (v: number | undefined, otherwise = 1) => (v === undefined ? otherwise : v >= 0 && v <= 1 ? v : NaN);
/** A colour of three numbers, not a broken one. */
const whole = (color: string) => /^rgb\(\d+,\d+,\d+\)$/.test(color);
const black = (c: Color | undefined) => !!c && 'r' in c && c.r + c.g + c.b < 3;
/** Black that is multiplied is black that is laid over. */
const plain = (blendMode: string | undefined, color?: Color) => !blendMode || blendMode === 'normal' || (blendMode === 'multiply' && black(color));

export type Paint = (color: Color | undefined) => string;

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const screen = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const LAB = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]];
const toLab = (c: number[]) => {
  const [l, m, s] = LAB.map((row) => Math.cbrt(row.reduce((sum, v, i) => sum + v * linear(c[i]), 0)));
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromLab = ([L, a, b]: number[]) => {
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(screen);
};

interface GradientSaid { gradient?: unknown; style?: string; angle?: number; scale?: number; reverse?: boolean; align?: boolean; offset?: { x: number; y: number }; interpolationMethod?: string }

/** A gradient as it lies in `box`, or null for one that cannot be drawn. */
export function gradientOf(said: GradientSaid, box: Box, css: Paint): PsdGradient | null {
  const { colorStops: colors, opacityStops: opacities, type } = (said.gradient ?? {}) as { type?: string; colorStops?: Array<{ color: Color; location: number; midpoint: number }>; opacityStops?: Array<{ opacity: number; location: number; midpoint: number }> };
  const { style = 'linear', angle = 90, scale = 1, offset = { x: 0, y: 0 } } = said;
  const [w, h] = [box.right - box.left, box.bottom - box.top];
  if (type !== 'solid' || !colors?.length || !opacities?.length || colors.length + opacities.length > 100 || !['linear', 'reflected', 'radial'].includes(style) || said.align === false) return null;
  const spots = [...colors, ...opacities].flatMap((s) => [s.location, s.midpoint]);
  if (![angle, offset.x, offset.y, ...spots].every(Number.isFinite) || spots.some((v) => v < 0 || v > 1) || Math.abs(offset.x) + Math.abs(offset.y) > 100 || !(scale > 0 && scale <= 100) || !(w > 0 && h > 0)) return null;
  if (!colors.every((s) => whole(css(s.color)))) return null;
  const rgb = colors.map((s) => (css(s.color).match(/\d+/g) ?? []).map((v) => Number(v) / 255));
  const order = <T extends { location: number }>(list: T[]) => list.map((stop, i) => ({ stop, i })).sort((a, b) => a.stop.location - b.stop.location);
  const [byColor, byOpacity] = [order(colors), order(opacities)];
  /** The two stops round `at`, and how far it is between them. */
  const between = <T extends { location: number; midpoint: number }>(list: Array<{ stop: T; i: number }>, at: number): [number, number, number] => {
    const next = list.findIndex((s) => s.stop.location > at);
    if (next <= 0) { const end = next ? list[list.length - 1].i : list[0].i; return [end, end, 0]; }
    const [a, b] = [list[next - 1], list[next]];
    const t = (at - a.stop.location) / (b.stop.location - a.stop.location);
    const mid = Math.min(0.99, Math.max(0.01, b.stop.midpoint));
    return [a.i, b.i, t < mid ? (0.5 * t) / mid : 0.5 + (0.5 * (t - mid)) / (1 - mid)];
  };
  const [into, out] = said.interpolationMethod === 'linear' ? [(c: number[]) => c.map(linear), (c: number[]) => c.map(screen)] : said.interpolationMethod === 'perceptual' || said.interpolationMethod === 'smooth' ? [toLab, fromLab] : [(c: number[]) => c, (c: number[]) => c];
  const lookAt = (at: number) => {
    const [a, b, t] = between(byColor, at), [c, d, u] = between(byOpacity, at);
    const [from, to] = [into(rgb[a]), into(rgb[b])];
    return { color: `rgb(${out(from.map((v, i) => v + (to[i] - v) * t)).map((v) => Math.round(255 * Math.min(1, Math.max(0, v)))).join(',')})`, opacity: opacities[c].opacity + (opacities[d].opacity - opacities[c].opacity) * u };
  };
  // Every stop from both sides, and enough between them that the way it goes there shows.
  const straight = !['linear', 'perceptual', 'smooth'].includes(said.interpolationMethod ?? '') && [...colors, ...opacities].every((s) => Math.abs(s.midpoint - 0.5) < 0.01);
  const at = [...new Set([0, 1, ...[...colors, ...opacities].map((s) => s.location), ...(straight ? [] : Array.from({ length: 31 }, (_, i) => (i + 1) / 32))])].sort((a, b) => a - b);
  let stops = at.flatMap((v) => (v > 0 ? [lookAt(v - 1e-6), lookAt(v)] : [lookAt(v)]).map((s) => ({ at: v, ...s }))).filter((s, i, all) => !i || JSON.stringify(s) !== JSON.stringify(all[i - 1]));
  if (stops.some((s) => !Number.isFinite(s.opacity) || s.opacity < 0 || s.opacity > 1)) return null;
  if (said.reverse) stops = stops.map((s) => ({ ...s, at: 1 - s.at })).reverse();
  // Through the middle, from edge to edge.
  const turn = (angle * Math.PI) / 180, [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const half = (Math.min(Math.abs(cos) > 1e-6 ? w / Math.abs(cos) : Infinity, Math.abs(sin) > 1e-6 ? h / Math.abs(sin) : Infinity) / 2) * scale;
  const [x, y] = [w / 2 + offset.x * w, h / 2 + offset.y * h];
  const end: [number, number] = [x + cos * half, y - sin * half];
  if (style === 'radial') return { kind: 'radial', from: [x, y], to: end, stops, box };
  if (style === 'reflected') stops = [...stops.map((s) => ({ ...s, at: (1 - s.at) / 2 })).reverse(), ...stops.map((s) => ({ ...s, at: (1 + s.at) / 2 }))];
  return { kind: 'linear', from: [x - cos * half, y + sin * half], to: end, stops, box };
}

/** What can be drawn on a layer: so many shadows, a colour or gradient over it, lines round it. */
export interface Allowed { shadows: number; paints: boolean; lines: boolean | 'outside' }

/** The effects of a layer that can be drawn, and the names of those that cannot. */
export function lookOf(layer: Layer, allowed: Allowed, box: Box, light: number | undefined, css: Paint, measured = false): { look: PsdLook | null; lost: string[] } {
  const { effects } = layer;
  const look: PsdLook = { fill: layer.fillOpacity ?? 1, ...(layer.blendInteriorElements && (layer.fillOpacity ?? 1) < 1 ? { interior: true } : {}), shadows: [], paints: [], lines: [] };
  const lost = new Set<string>();
  if (!effects || effects.disabled) return { look: null, lost: [] };
  const each = <K extends keyof Effects>(kind: K, draw: (e: Extract<NonNullable<Effects[K]>, readonly unknown[]>[number]) => boolean) => {
    // The first in the file lies on top.
    let count = 0;
    for (const e of ([effects[kind]].flat() as unknown[]).reverse()) {
      if (typeof e !== 'object' || e === null || (e as { enabled?: boolean }).enabled === false) continue;
      if (++count > EACH || !draw(e as never)) lost.add(NAMES[kind] ?? kind);
    }
  };
  each('dropShadow', (e) => {
    const [size, distance, opacity] = [px(e.size, WIDEST), px(e.distance ?? { units: 'Pixels', value: 0 }, FARTHEST), share(e.opacity)];
    const angle = ((e.useGlobalLight ? light : undefined) ?? e.angle ?? 120) * (Math.PI / 180);
    const curve = e.contour?.curve;
    const even = !curve?.length || (curve.length === 2 && curve[0].x === 0 && curve[0].y === 0 && curve[1].x === 255 && curve[1].y === 255);
    const shadow: PsdShadow = { color: css(e.color), opacity, dx: -Math.cos(angle) * distance, dy: Math.sin(angle) * distance, blur: size * SOFT, under: e.layerConceals !== false };
    if (look.shadows.length >= allowed.shadows || !whole(shadow.color) || !even || e.choke?.value || (e as { noise?: number }).noise || !plain(e.blendMode, e.color) || ![shadow.dx, shadow.dy, shadow.blur, opacity].every(Number.isFinite)) return false;
    look.shadows.push(shadow);
    return true;
  });
  each('gradientOverlay', (e) => {
    const paint = allowed.paints && plain(e.blendMode) ? gradientOf({ ...e, style: e.type, ...(measured ? { interpolationMethod: 'linear' } : {}) }, box, css) : null;
    const opacity = share(e.opacity);
    if (!paint || Number.isNaN(opacity)) return false;
    look.paints.push({ paint, opacity });
    return true;
  });
  each('solidFill', (e) => {
    const opacity = share(e.opacity);
    if (!allowed.paints || !plain(e.blendMode) || Number.isNaN(opacity) || !whole(css(e.color))) return false;
    look.paints.push({ paint: css(e.color), opacity });
    return true;
  });
  each('stroke', (e) => {
    const line: PsdLine = { color: css(e.color), opacity: share(e.opacity), width: px(e.size, WIDEST), side: e.position ?? 'outside' };
    if (!allowed.lines || !whole(line.color) || (allowed.lines === 'outside' && line.side !== 'outside') || (e.fillType ?? 'color') !== 'color' || !plain(e.blendMode, e.color) || !Number.isFinite(line.width + line.opacity)) return false;
    look.lines.push(line);
    return true;
  });
  for (const kind of Object.keys(effects) as Array<keyof Effects>) {
    if (kind !== 'disabled' && kind !== 'scale' && !['dropShadow', 'gradientOverlay', 'solidFill', 'stroke'].includes(kind)) each(kind, () => false);
  }
  return { look: look.shadows.length + look.paints.length + look.lines.length ? look : null, lost: [...lost] };
}

/** Whether a gradient is see-through somewhere. */
export const fades = (paint: string | PsdGradient): boolean => typeof paint !== 'string' && paint.stops.some((s) => s.opacity < 1);

/** Whether nothing of what is under a layer shows through its paint. */
export const covers = (look: PsdLook, fill: string | PsdGradient = '#000'): boolean =>
  !look.interior && [{ paint: fill, opacity: look.fill }, ...look.paints].some(({ paint, opacity }) => opacity === 1 && paint !== 'none' && !fades(paint));

/** How far a layer's effects reach beside it. */
export const reachOf = (look: PsdLook): number =>
  Math.ceil(Math.max(0, ...look.lines.map((l) => (l.side === 'inside' ? 0 : l.side === 'center' ? l.width / 2 : l.width) + 1), ...look.shadows.map((s) => Math.max(Math.abs(s.dx), Math.abs(s.dy)) + s.blur * 3 + 1)));

/** A gradient on a canvas whose left top is `left`, `top`. */
export function canvasGradient(pen: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, { kind, from, to, stops, box }: PsdGradient, left = 0, top = 0): CanvasGradient {
  const [x1, y1, x2, y2] = [from[0] + box.left - left, from[1] + box.top - top, to[0] + box.left - left, to[1] + box.top - top];
  const made = kind === 'linear' ? pen.createLinearGradient(x1, y1, x2, y2) : pen.createRadialGradient(x1, y1, 0, x1, y1, Math.hypot(x2 - x1, y2 - y1));
  for (const s of stops) made.addColorStop(s.at, s.color.replace(')', `,${s.opacity})`).replace('rgb', 'rgba'));
  return made;
}

/** How far the middle of each pixel is from the edge of what is drawn, below zero inside. A pixel that
 *  is covered in part holds the edge. */
function distances({ width, height, data }: Pixels): Float32Array {
  const size = width * height, long = Math.max(width, height);
  const [f, z, v] = [new Float64Array(long), new Float64Array(long + 1), new Int32Array(long)];
  /** To the nearest pixel that counts, less where in that one the edge is. */
  const to = (counts: (a: number) => boolean, edge: (a: number) => number) => {
    const far = new Float32Array(size).fill(1e10), nearest = new Int32Array(size).fill(-1);
    for (let p = 0; p < size; p++) if (counts(data[p * 4 + 3])) { far[p] = 0; nearest[p] = p; }
    const n1 = new Int32Array(long);
    const run = (from: number, step: number, n: number) => {
      for (let i = 0; i < n; i++) { f[i] = far[from + i * step]; n1[i] = nearest[from + i * step]; }
      let k = 0;
      v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
      for (let q = 1; q < n; q++) {
        let at: number;
        do { const r = v[k]; at = (f[q] - f[r] + q * q - r * r) / (q - r) / 2; } while (at <= z[k] && --k > -1);
        v[++k] = q; z[k] = at; z[k + 1] = Infinity;
      }
      k = 0;
      for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const r = v[k]; far[from + q * step] = f[r] + (q - r) ** 2; nearest[from + q * step] = n1[r]; }
    };
    for (let x = 0; x < width; x++) run(x, width, height);
    for (let y = 0; y < height; y++) run(y * width, 1, width);
    return far.map((d, p) => (nearest[p] < 0 ? 1e5 : Math.sqrt(d) - edge(data[nearest[p] * 4 + 3] / 255)));
  };
  const out = to((a) => a > 2, (a) => a - 0.5);
  const inner = to((a) => a < 253, (a) => 0.5 - a);
  return out.map((d, p) => { const a = data[p * 4 + 3]; return a <= 2 ? d : a >= 253 ? -inner[p] : 0.5 - a / 255; });
}

/** A picture with its effects on it. `pixels` has room for them on every side; `at` is its left top. */
export function dress(pixels: Pixels, at: { left: number; top: number }, look: PsdLook): { pixels: Pixels; apart: Array<{ what: string; cover: Pixels }> } {
  const { width, height, data: own } = pixels;
  const size = width * height;
  const sheet = () => new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  const alone = sheet();
  alone.putImageData(new ImageData(own as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  const all = new Float32Array(size * 4); // colours times what they cover, and what they cover
  const over = (i: number, r: number, g: number, b: number, a: number) => {
    const rest = 1 - a;
    all[i] = r * a + all[i] * rest; all[i + 1] = g * a + all[i + 1] * rest; all[i + 2] = b * a + all[i + 2] * rest; all[i + 3] = a + all[i + 3] * rest;
  };
  const apart: Array<{ what: string; cover: Pixels }> = [];
  const cover = (what: string, value: (p: number) => number) => {
    const data = new Uint8ClampedArray(size * 4);
    for (let p = 0; p < size; p++) data[p * 4 + 3] = 255 * value(p);
    apart.push({ what, cover: { width, height, data } });
  };
  const rgb = (color: string) => (color.match(/\d+/g) ?? []).map(Number);

  const far = look.lines.length ? distances(pixels) : null;
  /** How much of a pixel a line covers. */
  const lineAt = (line: PsdLine, p: number) => {
    const d = far![p], w = line.width;
    const [from, to] = line.side === 'outside' ? [-Infinity, w] : line.side === 'inside' ? [-w, Infinity] : [-w / 2, w / 2];
    return Math.max(0, Math.min(1, d - from + 0.5) - Math.max(0, d - to + 0.5)) * line.opacity;
  };
  const beside = look.lines.filter((l) => l.side === 'outside');

  for (const shadow of look.shadows) {
    const pen = sheet();
    pen.filter = `blur(${shadow.blur}px)`;
    pen.drawImage(alone.canvas, shadow.dx, shadow.dy);
    const soft = pen.getImageData(0, 0, width, height).data;
    const [r, g, b] = rgb(shadow.color);
    const strong = (p: number) => (soft[p * 4 + 3] / 255) * shadow.opacity * (shadow.under ? (look.fill < 1 ? 1 - own[p * 4 + 3] / 255 : 1) * beside.reduce((rest, l) => rest * (1 - lineAt(l, p) / (l.opacity || 1)), 1) : 1);
    for (let p = 0; p < size; p++) over(p * 4, r, g, b, strong(p));
    cover('drop shadow', (p) => strong(p) * (1 - own[p * 4 + 3] / 255) * beside.reduce((rest, l) => rest * (1 - lineAt(l, p) / (l.opacity || 1)), 1));
  }
  for (const line of beside) {
    const [r, g, b] = rgb(line.color);
    // Beside the layer, not under it.
    for (let p = 0; p < size; p++) over(p * 4, r, g, b, lineAt(line, p) * (far![p] < -0.5 ? 0 : 1 - (own[p * 4 + 3] / 255) * (1 - look.fill)));
    cover('stroke', (p) => (far![p] < 0.5 ? 0 : lineAt(line, p)));
  }
  const within = look.lines.filter((l) => l.side === 'inside').map((line) => ({ line, color: rgb(line.color) }));
  for (const { line } of within) cover('stroke', (p) => (own[p * 4 + 3] / 255) * lineAt(line, p));
  const paints = look.paints.map(({ paint, opacity }) => {
    const pen = sheet();
    pen.fillStyle = typeof paint === 'string' ? paint : canvasGradient(pen, paint, at.left, at.top);
    pen.fillRect(0, 0, width, height);
    return { opacity, data: pen.getImageData(0, 0, width, height).data };
  });
  for (let p = 0; p < size; p++) {
    const i = p * 4, a = own[i + 3] / 255;
    if (!a) continue;
    const some = look.interior ? 1 : look.fill;
    let [r, g, b, solid] = [own[i] * some, own[i + 1] * some, own[i + 2] * some, some];
    const lay = (R: number, G: number, B: number, o: number) => { r = R * o + r * (1 - o); g = G * o + g * (1 - o); b = B * o + b * (1 - o); solid = o + solid * (1 - o); };
    for (const { opacity, data } of paints) lay(data[i], data[i + 1], data[i + 2], (data[i + 3] / 255) * opacity);
    if (look.interior) [r, g, b, solid] = [r * look.fill, g * look.fill, b * look.fill, look.fill];
    for (const { line, color } of within) lay(color[0], color[1], color[2], lineAt(line, p));
    if (solid) over(i, r / solid, g / solid, b / solid, a * solid);
  }
  for (const line of look.lines.filter((l) => l.side === 'center')) {
    const [r, g, b] = rgb(line.color);
    for (let p = 0; p < size; p++) over(p * 4, r, g, b, lineAt(line, p));
    cover('stroke', (p) => lineAt(line, p));
  }
  const data = new Uint8ClampedArray(size * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = all[i + 3];
    if (!a) continue;
    data[i] = all[i] / a; data[i + 1] = all[i + 1] / a; data[i + 2] = all[i + 2] / a; data[i + 3] = 255 * a;
  }
  return { pixels: { width, height, data }, apart };
}
