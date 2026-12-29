// A Photoshop file's bytes to layers the page can draw. Runs in worker.ts, which holds the only copy
// of the package (ag-psd). The structure is read first, without a pixel; limits.ts judges it; then one
// layer is opened at a time, made into a WebP no larger than the artboard, and let go.

import { getCompositeImageData, getLayerImageData, getLayerMaskImageData, getLayerRealMaskImageData, initializeCanvas, readPsd, type Color, type Layer, type LayerMaskData, type ParagraphStyle, type PixelData, type Psd, type TextStyle } from 'ag-psd';
import { dress, fades, gradientOf, lookOf, reachOf, type Allowed } from './effects';
import { judgeBitmap, judgeHeader, judgeSide, judgeTotal, openedBytes, plainName, PSD_LIMITS, PsdRefusal } from './limits';
import type { Box, PsdGradient, PsdLayerReport, PsdLook, PsdMask, PsdNode, PsdOutline, PsdRead, PsdStroke, PsdStructure, PsdText } from './types';

initializeCanvas(
  () => { throw new Error('no canvas is needed'); },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData,
);

type Pixels = { width: number; height: number; data: Uint8ClampedArray };
interface Area { left: number; top: number; width: number; height: number; name?: string }

const MODE_NAMES: Record<number, PsdStructure['mode']> = { 1: 'grayscale', 3: 'RGB', 4: 'CMYK' };
/** Tried in turn until the drawing's pictures fit together. */
const QUALITIES = [0.95, 0.85, 0.7];

const sizeOf = (x: { left?: number; top?: number; right?: number; bottom?: number }) => ({
  width: Math.max(0, (x.right ?? 0) - (x.left ?? 0)),
  height: Math.max(0, (x.bottom ?? 0) - (x.top ?? 0)),
});

/** Light as it is measured to light as a screen is told it. */
const toScreen = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function css(color: Color | undefined): string {
  const rgb = (r: number, g: number, b: number) => `rgb(${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(',')})`;
  if (!color) return 'rgb(0,0,0)';
  if ('r' in color) return rgb(color.r, color.g, color.b);
  if ('fr' in color) return rgb(color.fr * 255, color.fg * 255, color.fb * 255);
  if ('c' in color) return rgb(...([color.c, color.m, color.y].map((v) => 255 * (1 - v / 255) * (1 - color.k / 255)) as [number, number, number]));
  if ('k' in color) return rgb(color.k, color.k, color.k);
  if ('h' in color) {
    const { h, s, b } = color;
    const part = (n: number) => { const k = (n + h * 6) % 6; return 255 * b * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))); };
    return rgb(part(5), part(3), part(1));
  }
  if ('l' in color) {
    // Lab as Photoshop keeps it, seen in D50 light, to sRGB.
    const y = (color.l + 16) / 116;
    const [X, Y, Z] = [y + color.a / 500, y, y - color.b / 200].map((v, i) => (v > 6 / 29 ? v ** 3 : (v - 4 / 29) * 3 * (6 / 29) ** 2) * [0.9642, 1, 0.8251][i]);
    return rgb(...([3.1339 * X - 1.6169 * Y - 0.4906 * Z, -0.9788 * X + 1.9161 * Y + 0.0335 * Z, 0.0719 * X - 0.229 * Y + 1.4052 * Z].map((v) => 255 * toScreen(v)) as [number, number, number]));
  }
  return 'rgb(0,0,0)';
}
/** A shape says how much ink a grey has, a text how light it is. */
const shapeCss = (color: Color | undefined) => css(color && 'k' in color && !('c' in color) ? { k: 255 - color.k } : color);
/** A colour of a 32-bit file, where it is measured light too. */
const litUp = (color: string) => color.replace(/\d+/g, (v) => String(Math.round(255 * toScreen(Number(v) / 255))));
/** A colour this file can say as it is; the others are said to be close. */
const exact = (color: Color | undefined) => !!color && ('r' in color || 'fr' in color || 'h' in color);

/** 32-bit colours are measured light. A mask and the see-through part are not. */
function to8(image: PixelData, mask = false): Pixels {
  const { data, width, height } = image;
  if (data instanceof Uint16Array) return { width, height, data: Uint8ClampedArray.from(data, (v) => v >> 8) };
  if (data instanceof Float32Array) return { width, height, data: Uint8ClampedArray.from(data, (v, i) => 255 * (mask || i % 4 === 3 ? v : toScreen(v))) };
  return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
}

/** The layer's painted mask: beside a drawn one it is kept apart, but not how strong and soft it is. */
function paintedMask(layer: Layer): { mask: LayerMaskData; density: number; soft: boolean; open: () => PixelData | undefined } | null {
  const { mask, realMask: real } = layer;
  // A new colour fill comes with an empty mask that is white all over: it hides nothing.
  const own = real ?? mask;
  if (own && !sizeOf(own).width && own.defaultColor === 255) return null;
  const how = { density: mask?.userMaskDensity ?? real?.userMaskDensity ?? 1, soft: (mask?.userMaskFeather ?? real?.userMaskFeather ?? 0) > 0 };
  if (real) return real.disabled ? null : { mask: real, ...how, open: () => getLayerRealMaskImageData(layer) };
  return mask && !mask.disabled && !mask.fromVectorData ? { mask, ...how, open: () => getLayerMaskImageData(layer) } : null;
}

const readOptions = { useRawData: true, skipThumbnail: true, skipLinkedFilesData: true, totalMemoryLimit: 256 * 1024 * 1024, imageResourcesWhitelist: ['versionInfo', 'iccUntaggedProfile', 'iccProfile', 'globalAngle'] as never };

interface Opened { psd: Psd; structure: PsdStructure; boards: Layer[] }

/** Read and judge the structure; nothing is opened. */
export function openStructure(bytes: Uint8Array): Opened {
  if (bytes.byteLength > PSD_LIMITS.fileBytes) throw new PsdRefusal(`This Photoshop file is ${Math.ceil(bytes.byteLength / 1024 / 1024)} MB; the limit is 200 MB.`);
  judgeHeader(bytes);
  let psd: Psd;
  try {
    psd = readPsd(bytes, readOptions);
  } catch (e) {
    throw new PsdRefusal(/memory limit/i.test(String(e)) ? 'This Photoshop file asks for too much memory.' : 'This Photoshop file is broken or was not saved to its end. Open it in Photoshop and save it again.');
  }
  let layers = 0;
  const walk = (list: Layer[], depth: number) => {
    if (depth > PSD_LIMITS.depth) throw new PsdRefusal(`This Photoshop file has groups inside groups, more than ${PSD_LIMITS.depth} deep. Merge some in Photoshop.`);
    for (const layer of list) {
      if (layer.children) walk(layer.children, depth + 1);
      else layers += 1;
    }
  };
  walk(psd.children ?? [], 1);
  if (layers > PSD_LIMITS.layers) throw new PsdRefusal(`This Photoshop file has ${layers} layers; the limit is ${PSD_LIMITS.layers}. Merge the ones that belong together in Photoshop.`);
  if (!layers) throw new PsdRefusal('This Photoshop file holds one flat picture and no layers. Save it as PNG in Photoshop and use that.');
  const boards = (psd.children ?? []).filter((l) => l.artboard?.rect);
  return { psd, boards, structure: { width: psd.width, height: psd.height, mode: MODE_NAMES[psd.colorMode ?? 3], bits: psd.bitsPerChannel ?? 8, artboards: boards.map((b) => b.name ?? ''), layers } };
}

/** The artboard to draw: the one named, the only one, or the whole picture. */
function pickBoard({ psd, boards }: Opened, wanted: string | undefined): { area: Area; list: Layer[]; board?: Layer } {
  const names = boards.map((b) => `"${plainName(b.name ?? '')}"`).join(', ');
  const whole = { area: { left: 0, top: 0, width: psd.width, height: psd.height }, list: psd.children ?? [] };
  if (wanted !== undefined) {
    const found = boards.filter((b) => b.name === wanted);
    if (found.length !== 1) throw new PsdRefusal(found.length ? `Two artboards are named "${plainName(wanted)}". Rename one in Photoshop.` : boards.length ? `There is no artboard "${plainName(wanted)}". This file has: ${names}.` : 'This Photoshop file has no artboards. Leave the artboard out.');
    boards = found;
  } else if (boards.length > 1) throw new PsdRefusal(`This Photoshop file has several artboards. Say which one: ${names}.`);
  const board = boards[0];
  if (!board) return whole;
  const r = board.artboard!.rect;
  const area = { left: r.left, top: r.top, ...sizeOf(r), name: board.name ?? 'Artboard' };
  if (!area.width || !area.height) throw new PsdRefusal('The artboard has no size. Give it one in Photoshop and save again.');
  return { area, list: board.children ?? [], board };
}

/** The part of a bitmap inside the artboard, or null when none of it is. */
function crop(pixels: Pixels, at: { left: number; top: number }, area: Area): { pixels: Pixels; box: Box } | null {
  const left = Math.max(at.left, area.left), top = Math.max(at.top, area.top);
  const right = Math.min(at.left + pixels.width, area.left + area.width), bottom = Math.min(at.top + pixels.height, area.top + area.height);
  if (right <= left || bottom <= top) return null;
  const width = right - left, height = bottom - top;
  const box = { left: left - area.left, top: top - area.top, right: right - area.left, bottom: bottom - area.top };
  if (width === pixels.width && height === pixels.height) return { pixels, box };
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y + top - at.top) * pixels.width + (left - at.left)) * 4;
    data.set(pixels.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { pixels: { width, height, data }, box };
}

async function encode(pixels: Pixels, type: 'image/webp' | 'image/png', quality?: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  canvas.getContext('2d')!.putImageData(new ImageData(pixels.data as Uint8ClampedArray<ArrayBuffer>, pixels.width, pixels.height), 0, 0);
  return canvas.convertToBlob({ type, quality });
}

/** Without loss where that costs little, as it does for flat artwork; a photograph with a little. */
async function encodePicture(pixels: Pixels): Promise<Blob> {
  // Over full HD that takes a second a layer.
  if (pixels.width * pixels.height > 2_500_000) return encode(pixels, 'image/webp', QUALITIES[0]);
  const exactly = await encode(pixels, 'image/webp', 1);
  if (exactly.size <= 200_000) return exactly;
  const close = await encode(pixels, 'image/webp', QUALITIES[0]);
  return exactly.size <= close.size * 1.5 ? exactly : close;
}

/** The pixels of one layer with its painted mask on them. */
function layerPixels(layer: Layer, area: Area): { pixels: Pixels; box: Box } | null {
  const { width, height } = sizeOf(layer);
  if (!width || !height) return null;
  const image = getLayerImageData(layer);
  if (!image?.width || !image.height) return null;
  const cut = crop(to8(image), { left: layer.left ?? 0, top: layer.top ?? 0 }, area);
  const painted = cut && paintedMask(layer);
  if (!cut || !painted) return cut;
  const { mask, density } = painted;
  const size = sizeOf(mask);
  const opened = size.width && size.height ? painted.open() : undefined;
  const cover = opened && to8(opened, true).data;
  // Its own copy: the package may hand out the bytes it keeps.
  const data = new Uint8ClampedArray(cut.pixels.data);
  for (let y = 0; y < cut.pixels.height; y++) {
    const my = y + cut.box.top + area.top - (mask.top ?? 0);
    for (let x = 0; x < cut.pixels.width; x++) {
      const mx = x + cut.box.left + area.left - (mask.left ?? 0);
      const inside = cover && mx >= 0 && my >= 0 && mx < size.width && my < size.height;
      const value = inside ? cover[(my * size.width + mx) * 4] : mask.defaultColor ?? 0;
      const at = (y * cut.pixels.width + x) * 4 + 3;
      data[at] = (data[at] * (255 - (255 - value) * density)) / 255;
    }
  }
  return { pixels: { ...cut.pixels, data }, box: cut.box };
}

/** The pixels let through by the layer's drawn mask alone. */
function cutOut({ pixels, box }: { pixels: Pixels; box: Box }, { parts, invert, density }: DrawnMask): { pixels: Pixels; box: Box } {
  const pen = new OffscreenCanvas(pixels.width, pixels.height).getContext('2d', { willReadFrequently: true })!;
  const all = () => pen.fillRect(box.left, box.top, pixels.width, pixels.height);
  pen.translate(-box.left, -box.top);
  pour(pen, parts, all);
  if (invert) { pen.globalCompositeOperation = 'xor'; all(); }
  const cover = pen.getImageData(0, 0, pixels.width, pixels.height).data;
  const data = new Uint8ClampedArray(pixels.data);
  for (let i = 3; i < data.length; i += 4) data[i] = (data[i] * (255 - (255 - cover[i]) * density)) / 255;
  return { pixels: { ...pixels, data }, box };
}

/** The part of the picture that is really drawn, or null when it is empty. A shadow counts from its
 *  faintest pixel; a letter's edge from where a measured one does. */
function inkOf({ pixels, box }: { pixels: Pixels; box: Box }, least: number): Box | null {
  let left = pixels.width, top = pixels.height, right = -1, bottom = -1;
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      if (pixels.data[(y * pixels.width + x) * 4 + 3] < least) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { left: box.left + left, top: box.top + top, right: box.left + right + 1, bottom: box.top + bottom + 1 };
}

interface Outline { at: number[][]; open: boolean }
interface OutlinePart { operation: 'combine' | 'exclude' | 'subtract' | 'intersect'; rule: 'nonzero' | 'evenodd'; outlines: Outline[] }

const turnOf = (at: number[][]) => at.reduce((sum, p, i) => { const q = at[(i + 1) % at.length]; return sum + p[2] * q[3] - q[2] * p[3]; }, 0);
const turned = (at: number[][]) => at.map((p) => [p[4], p[5], p[2], p[3], p[0], p[1]]).reverse();

function pathData(outlines: Outline[]): string {
  const f = (v: number) => +v.toFixed(2);
  return outlines.map(({ at, open }) => {
    let d = `M${f(at[0][2])} ${f(at[0][3])}`;
    for (let i = 0; i < (open ? at.length - 1 : at.length); i++) {
      const a = at[i], b = at[(i + 1) % at.length];
      const straight = Math.hypot(a[4] - a[2], a[5] - a[3]) < 0.01 && Math.hypot(b[0] - b[2], b[1] - b[3]) < 0.01;
      d += straight ? `L${f(b[2])} ${f(b[3])}` : `C${[a[4], a[5], b[0], b[1], b[2], b[3]].map(f).join(' ')}`;
    }
    return open ? d : `${d}Z`;
  }).join('');
}

/** Outlines as Photoshop draws them: added, cut and crossed in turn. */
function pour(pen: OffscreenCanvasRenderingContext2D, parts: OutlinePart[], everywhere: () => void): void {
  // The first one cut out of nothing is cut out of everything.
  if (parts[0].operation === 'subtract' || parts[0].operation === 'intersect') everywhere();
  for (const part of parts) {
    pen.globalCompositeOperation = ({ combine: 'source-over', subtract: 'destination-out', intersect: 'destination-in', exclude: 'xor' } as const)[part.operation];
    pen.fill(new Path2D(pathData(part.outlines)), part.rule);
  }
}

/** Photoshop adds, cuts and crosses outlines in turn; an SVG path fills them all by one rule. The two
 *  ways to write it are drawn beside what Photoshop does, and the one that shows the same is taken.
 *  Where neither does, they are cut out in turn; null when that cannot be said either. */
function outlineOf(parts: OutlinePart[], box: Box, lined: boolean): PsdOutline | null {
  const all = parts.flatMap((p) => p.outlines);
  const simple = parts.length === 1 && parts[0].operation === 'combine' ? { d: pathData(all), rule: parts[0].rule } : null;
  if (simple && (!lined || all.length === 1)) return simple;
  const scale = Math.min(1, 1024 / Math.max(box.right - box.left, box.bottom - box.top));
  const width = Math.ceil((box.right - box.left) * scale) + 2, height = Math.ceil((box.bottom - box.top) * scale) + 2;
  const alpha = (draw: (pen: OffscreenCanvasRenderingContext2D) => void) => {
    const pen = new OffscreenCanvas(width, height).getContext('2d')!;
    pen.setTransform(scale, 0, 0, scale, 1 - box.left * scale, 1 - box.top * scale);
    draw(pen);
    return pen.getImageData(0, 0, width, height).data;
  };
  const right = alpha((pen) => pour(pen, parts, () => pen.fillRect(box.left - 2 / scale, box.top - 2 / scale, width / scale + 4 / scale, height / scale + 4 / scale)));
  // Photoshop draws a line round all of it together, not through it where two of its outlines meet.
  if (lined) {
    const line = alpha((pen) => { pen.lineWidth = 1.5 / scale; pen.stroke(new Path2D(pathData(all))); });
    const near = [-3, 0, 3].flatMap((y) => [-3, 0, 3].map((x) => 4 * (y * width + x)));
    let through = 0;
    for (let i = 3; i < line.length; i += 4) if (line[i] > 127 && near.every((by) => right[i + by] > 127)) through += 1;
    if (through > 8) return null;
  }
  if (simple) return simple;
  // Every outline that adds runs one way round, every one that cuts the other way.
  const inside = (a: Outline, b: Outline) => a !== b && ['min', 'max'].every((side) => [2, 3].every((i) => {
    const edge = (o: Outline) => Math[side as 'min' | 'max'](...o.at.map((p) => p[i]));
    return side === 'min' ? edge(a) >= edge(b) : edge(a) <= edge(b);
  }));
  const directed = parts.flatMap((part) => part.outlines.map((o) => {
    const hole = part.outlines.filter((other) => inside(o, other)).length % 2 === 1;
    const wanted = hole !== (part.operation === 'subtract' || part.operation === 'exclude') ? -1 : 1;
    return Math.sign(turnOf(o.at)) === -wanted ? { ...o, at: turned(o.at) } : o;
  }));
  for (const way of [{ d: pathData(directed), rule: 'nonzero' as const }, { d: pathData(all), rule: 'evenodd' as const }]) {
    const got = alpha((pen) => pen.fill(new Path2D(way.d), way.rule));
    let ink = 0, off = 0;
    for (let i = 3; i < right.length; i += 4) {
      if (right[i] > 127) ink += 1;
      if (Math.abs(right[i] - got[i]) > 127) off += 1;
    }
    if (off <= Math.max(2, ink * 0.002)) return way;
  }
  if (lined || parts[0].operation !== 'combine' || parts.some((p) => p.operation === 'exclude' || p.operation === 'intersect')) return null;
  return { d: pathData(all), rule: 'nonzero', cuts: parts.map((p) => ({ d: pathData(p.outlines), rule: p.rule, out: p.operation === 'subtract' })) };
}

/** How far a curve goes between two corners, on one side: its ends and where it turns. */
function reaches(a: number, b: number, c: number, d: number): number[] {
  const at = (t: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
  const [x, y, z] = [d - 3 * c + 3 * b - a, 2 * (c - 2 * b + a), b - a];
  const root = Math.sqrt(y * y - 4 * x * z);
  return [a, d, ...[(-y + root) / (2 * x), (-y - root) / (2 * x), -z / y].filter((t) => t > 0 && t < 1).map(at)];
}

type Paths = NonNullable<Layer['vectorMask']>['paths'];
/** The outlines of a shape or a drawn mask in the order Photoshop puts them together, or what is wrong with them. */
function partsOf(paths: Paths, area: Area): { parts: OutlinePart[]; box: Box } | string {
  const box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  // An outline that says nothing goes on with the one before it: a hole in it, or an island.
  const parts: OutlinePart[] = [];
  for (const path of paths) {
    const at = path.knots.map(({ points }) => points.map((v, i) => v - (i % 2 ? area.top : area.left)));
    if (!at.length) continue;
    if (!at.flat().every(Number.isFinite)) return 'its outline is broken';
    for (const [i, p] of at.entries()) {
      const next = path.open && i === at.length - 1 ? p : at[(i + 1) % at.length];
      const [xs, ys] = [0, 1].map((n) => (next === p && at.length > 1 ? [p[2 + n]] : reaches(p[2 + n], p[4 + n], next[n], next[2 + n])));
      box.left = Math.min(box.left, ...xs); box.right = Math.max(box.right, ...xs);
      box.top = Math.min(box.top, ...ys); box.bottom = Math.max(box.bottom, ...ys);
    }
    if (path.operation || !parts.length) parts.push({ operation: path.operation ?? 'combine', rule: path.fillRule === 'non-zero' ? 'nonzero' : 'evenodd', outlines: [] });
    parts[parts.length - 1].outlines.push({ at, open: path.open });
  }
  if (!parts.length) return 'it has no outline';
  return { parts, box };
}

interface DrawnMask { parts: OutlinePart[]; box: Box; invert: boolean; density: number; soft: boolean }
/** The layer's drawn mask, null without one, or why it is not kept. */
function drawnMask(layer: Layer, area: Area): DrawnMask | string | null {
  const drawn = layer.vectorMask;
  // Without an outline it hides nothing.
  if (!drawn || drawn.disable || (!drawn.paths.length && !drawn.invert)) return null;
  const found = partsOf(drawn.paths, area);
  if (typeof found === 'string') return found;
  const { vectorMaskDensity: density = 1, vectorMaskFeather: feather = 0 } = layer.mask ?? {};
  return { ...found, invert: !!drawn.invert, density, soft: feather > 0 };
}

/** That mask for a text or a group, which stay as they are under it. */
function maskAsOutline({ parts, box, invert, density }: DrawnMask, area: Area): PsdMask | null {
  const drawn = outlineOf(parts, box, false);
  if (!drawn) return null;
  const outside = Math.round(255 * (1 - density));
  if (!invert) return { ...drawn, outside };
  if (drawn.cuts) return null;
  const all = `M0 0L${area.width} 0L${area.width} ${area.height}L0 ${area.height}Z`;
  return { d: all, rule: 'nonzero', outside, cuts: [{ d: all, rule: 'nonzero', out: false }, { d: drawn.d, rule: drawn.rule, out: true }] };
}

/** A painted mask on a group, as a grey picture. */
async function maskAsPicture({ mask, density, open }: NonNullable<ReturnType<typeof paintedMask>>, area: Area): Promise<PsdMask> {
  const grey = (v: number) => Math.round(255 - (255 - v) * density);
  const { width, height } = sizeOf(mask);
  const opened = width && height ? open() : undefined;
  const cut = opened && crop(to8(opened, true), { left: mask.left ?? 0, top: mask.top ?? 0 }, area);
  const outside = grey(mask.defaultColor ?? 0);
  if (!cut) return { grey: null, box: { left: 0, top: 0, right: 0, bottom: 0 }, outside };
  const data = new Uint8ClampedArray(cut.pixels.data);
  for (let i = 0; i < data.length; i += 4) { data.fill(grey(data[i]), i, i + 3); data[i + 3] = 255; }
  return { grey: await encodePicture({ ...cut.pixels, data }), box: cut.box, outside };
}

/** Whether a line along these outlines would run through what they fill, or not all the way round it. */
const linesRun = (parts: OutlinePart[], box: Box): Allowed['lines'] =>
  (parts.some((p) => p.outlines.some((o) => o.open)) ? false : parts.length + parts[0].outlines.length > 2 && !outlineOf(parts, box, true) ? 'outside' : true);

/** A drawn shape in one colour as a path, or why it is not one. */
function shapeOf(layer: Layer, area: Area, measured: boolean): { outline: PsdOutline; fill: string | PsdGradient; stroke?: PsdStroke; box: Box; /** The lines round it that can be drawn. */ lines: Allowed['lines']; notes: string[] } | string {
  const { vectorFill } = layer;
  const color = vectorFill?.type === 'color' ? vectorFill.color : undefined;
  const paint = measured ? (c: Color | undefined) => litUp(shapeCss(c)) : shapeCss;
  // Colours that are only close would run apart from each other.
  const gradient = (box: Box) => (vectorFill?.type === 'solid' && vectorFill.colorStops.every((s) => exact(s.color)) ? gradientOf({ angle: 0, ...vectorFill, gradient: vectorFill, ...(measured ? { interpolationMethod: 'linear' } : {}) }, box, paint) : null);
  const near = 'its colour is close, not exact';
  // A colour that fills the whole picture has no outline.
  if (!layer.vectorMask || layer.vectorMask.disable || (!layer.vectorMask.paths.length && layer.vectorMask.fillStartsWithAllPixels && !layer.vectorMask.invert)) {
    const { width, height } = area;
    const box = { left: 0, top: 0, right: width, bottom: height };
    const fill = color ? paint(color) : gradient(box);
    if (fill) return { outline: { d: `M0 0L${width} 0L${width} ${height}L0 ${height}Z`, rule: 'nonzero' }, fill, box, lines: true, notes: !color || exact(color) ? [] : [near] };
  }
  const paths = layer.vectorMask?.paths;
  if (!paths?.length || layer.vectorMask!.invert) return 'its outline is not a plain one';
  const line = layer.vectorStroke;
  const filled = line?.fillEnabled !== false;
  const lined = line?.strokeEnabled === true;
  if (lined && line?.content?.type !== 'color') return 'its line is not in one colour';
  const found = partsOf(paths, area);
  if (typeof found === 'string') return found;
  const { parts, box } = found;
  const fill = !filled ? 'none' : color ? paint(color) : gradient(box);
  if (!fill) return `it is filled with a ${vectorFill?.type === 'pattern' ? 'pattern' : 'gradient'}`;
  const drawn = outlineOf(parts, box, lined);
  if (!drawn) return 'its outlines cut each other';
  // A line can be measured in points, which the file says the size of; its dashes in widths of the line.
  const px = (v: { units: string; value: number } | undefined) => (!v ? 0 : v.units === 'Points' ? (v.value * (line?.resolution || 72)) / 72 : v.units === 'Pixels' ? v.value : NaN);
  const width = line?.lineWidth ? px(line.lineWidth) : 1;
  const dash = lined ? (line?.lineDashSet ?? []).map((v) => (v.units === 'None' ? v.value * width : px(v))) : [];
  const offset = dash.length ? px(line?.lineDashOffset) : 0;
  if (lined && ![width, offset, ...dash].every((v) => Number.isFinite(v))) return 'the width of its line is not in pixels or points';
  const lineColor = lined && line?.content?.type === 'color' ? line.content.color : undefined;
  const { vectorMaskDensity: density = 1, vectorMaskFeather: feather = 0 } = layer.mask ?? {};
  const notes = [
    ...(feather > 0 ? ['its edge is not softened'] : []),
    ...(density < 1 ? ['its colour does not show faintly round its outline'] : []),
    ...((filled && color && !exact(color)) || (lined && !exact(lineColor)) ? [near] : []),
    ...(lined && line?.blendMode && line.blendMode !== 'normal' ? [`its line is blended as "normal", not "${line.blendMode}"`] : []),
  ];
  const stroke = { color: paint(lineColor), width, ...(line?.lineAlignment && line.lineAlignment !== 'center' ? { side: line.lineAlignment } : {}), ...((line?.opacity ?? 1) < 1 ? { opacity: line!.opacity } : {}), ...(dash.some(Boolean) ? { dash, offset } : {}), cap: line?.lineCapType ?? 'butt', join: line?.lineJoinType ?? 'miter' };
  return { outline: drawn, fill, ...(lined ? { stroke } : {}), box, lines: !lined && !drawn.cuts && layer.effects?.stroke?.length ? linesRun(parts, box) : false, notes };
}

/** A text in one style, or why it is not one. */
function textOf(layer: Layer, area: Area): (PsdText & { notes: string[] }) | string {
  const t = layer.text!;
  const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = t.transform ?? [];
  if (t.warp?.style && t.warp.style !== 'none') return 'the text is bent';
  // Every text has a `textPath`; only type 2 is one it runs along.
  if ((t.textPath?.data as { type?: number } | undefined)?.type === 2) return 'the text runs along a line';
  if (t.orientation === 'vertical') return 'the text runs downwards';
  if (Math.abs(b) > 0.001 || Math.abs(c) > 0.001 || a <= 0 || d <= 0) return 'the text is turned';
  // One style for every letter that is drawn. A run ends at a count of characters.
  const styles: TextStyle[] = [];
  const runs: Array<{ from: number; to: number; style: TextStyle }> = [];
  let at = 0;
  for (const run of t.styleRuns?.length ? t.styleRuns : [{ length: t.text.length, style: {} }]) {
    const style = { ...t.style, ...run.style };
    if (t.text.slice(at, at + run.length).trim()) styles.push(style);
    runs.push({ from: at, to: at + run.length, style });
    at += run.length;
  }
  if (!styles.length) return 'the text is empty';
  const look = (s: TextStyle) => JSON.stringify([s.font?.name, s.fontSize, s.fillColor, s.fauxBold ?? false, s.fauxItalic ?? false, s.fontCaps ?? 0, s.baselineShift ?? 0, s.underline ?? false, s.strikethrough ?? false, s.horizontalScale ?? 1, s.verticalScale ?? 1, s.tracking ?? 0, s.strokeFlag ?? false, s.fillFlag ?? true, s.fontBaseline ?? 0]);
  if (new Set(styles.map(look)).size > 1) return 'the text has several styles';
  const s = styles[0];
  if (!s.fontSize || !(s.fontSize > 0) || !s.font?.name) return 'the file does not say the size or typeface of the text';
  const wide = ((s.horizontalScale ?? 1) * a) / ((s.verticalScale ?? 1) * d);
  if (Math.abs(wide - 1) > 0.01) return 'the letters are stretched';
  if (s.strokeFlag || s.fillFlag === false) return 'the letters have an outline';
  if (s.fontCaps === 1 || s.fontBaseline || s.baselineShift) return 'the text has small capitals or raised letters';
  if (s.strikethrough) return 'the text is struck through';
  const scale = d * (s.verticalScale ?? 1);
  const size = s.fontSize * scale;

  const paragraphs = t.text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const looks: Array<{ to: number; style: ParagraphStyle }> = [];
  at = 0;
  for (const run of t.paragraphStyleRuns?.length ? t.paragraphStyleRuns : [{ length: t.text.length, style: {} }]) {
    looks.push({ to: (at += run.length), style: { ...t.paragraphStyle, ...run.style } });
  }
  at = 0;
  const styleAt = paragraphs.map((p) => {
    const style = (looks.find((l) => at < l.to) ?? looks[looks.length - 1]).style;
    at += p.length + 1;
    return style;
  });
  const said = styleAt.map((p) => p.justification ?? 'left');
  if (new Set(said).size > 1) return 'its paragraphs are set to different sides';
  const align = said[0].startsWith('center') || said[0] === 'justify-center' ? 'middle' : said[0] === 'right' || said[0] === 'justify-right' ? 'end' : 'start';
  const upper = s.fontCaps === 2;
  // The largest letter spacing in a line, up and down, is the line's.
  const leadingOf = (from: number, length: number, auto: number) => Math.max(...runs.filter((r) => r.from < from + Math.max(1, length) && r.to > from).map(({ style }) => (style.autoLeading === false && style.leading ? style.leading * d : size * auto)));
  at = 0;
  const lines = paragraphs.flatMap((p, i) => p.split('\u0003').map((line, n) => {
    const auto = styleAt[i].autoLeading ?? 1.2;
    const own = leadingOf(at, line.length, auto);
    at += line.length + 1;
    return {
      leading: Number.isFinite(own) ? own : size * auto,
      // Control characters are not allowed in an SVG.
      // eslint-disable-next-line no-control-regex
      text: (upper ? line.toUpperCase() : line).replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, ' ').trimEnd(),
      gap: i && !n ? ((styleAt[i - 1].spaceAfter ?? 0) + (styleAt[i].spaceBefore ?? 0)) * d : 0,
    };
  }));
  const boxed = t.shapeType === 'box' && t.boxBounds?.length === 4 ? t.boxBounds : null;
  const edges = boxed && { left: tx + boxed[0] * a, right: tx + boxed[2] * a };
  const x = edges ? (align === 'start' ? edges.left : align === 'end' ? edges.right : (edges.left + edges.right) / 2) : tx;
  return {
    lines, font: s.font.name, size, color: css(s.fillColor), align,
    tracking: ((s.tracking ?? 0) / 1000) * size, bold: !!s.fauxBold, italic: !!s.fauxItalic, underline: !!s.underline,
    x: x - area.left,
    ...(edges ? { width: edges.right - edges.left } : { baseline: ty - area.top }),
    notes: [
      ...(said[0].startsWith('justify') ? ['its lines are not stretched to both edges'] : []),
      ...(exact(s.fillColor) ? [] : ['its colour is close, not exact']),
      ...(styleAt.some((p) => p.startIndent || p.firstLineIndent) ? ['its indent is not kept'] : []),
    ],
  };
}

/** Where a colour without pixels stands: in its outline, else where its mask lets it through, else everywhere. */
function placeOfFill(layer: Layer, area: Area): Box {
  const corners = (layer.vectorMask?.disable ? undefined : layer.vectorMask)?.paths.flatMap((p) => p.knots.map((k) => k.points)) ?? [];
  if (corners.length) {
    const [xs, ys] = [corners.map((p) => p[2] - area.left), corners.map((p) => p[3] - area.top)];
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  }
  const everywhere = { left: 0, top: 0, right: area.width, bottom: area.height };
  const painted = paintedMask(layer);
  if (!painted || painted.density < 1 || painted.mask.defaultColor) return everywhere;
  const cover = sizeOf(painted.mask).width ? painted.open() : undefined;
  if (!cover) return everywhere;
  const light = to8(cover, true);
  for (let i = 0; i < light.data.length; i += 4) light.data[i + 3] = light.data[i];
  const cut = crop(light, { left: painted.mask.left ?? 0, top: painted.mask.top ?? 0 }, area);
  return (cut && inkOf(cut, 32)) ?? everywhere;
}

/** A plain upright rectangle, or null for any other outline. */
function rectangleOf({ d, cuts }: PsdOutline): Box | null {
  // Photoshop's own ends where it began; the one for a whole picture is closed without that.
  const n = !cuts && /^M[-\d. ]+(?:L[-\d. ]+){3,4}Z$/.test(d) ? (d.match(/-?[\d.]+/g) ?? []).map(Number) : [];
  const [x1, y1, x2, y2, x3, y3, x4, y4, x5 = x1, y5 = y1] = n;
  const upright = n.length >= 8 && x5 === x1 && y5 === y1 && ((y1 === y2 && x2 === x3 && y3 === y4 && x4 === x1) || (x1 === x2 && y2 === y3 && x3 === x4 && y4 === y1));
  return upright ? { left: Math.min(x1, x3), top: Math.min(y1, y3), right: Math.max(x1, x3), bottom: Math.max(y1, y3) } : null;
}
const rectangle = (box: Box) => {
  const [left, top, right, bottom] = [box.left, box.top, box.right, box.bottom].map((v) => +v.toFixed(2));
  return `M${left} ${top}L${right} ${top}L${right} ${bottom}L${left} ${bottom}Z`;
};
/** Where both are, or null. */
const both = (a: Box, b: Box): Box | null => {
  const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return box.right > box.left && box.bottom > box.top ? box : null;
};
/** Drawn past both ends of the other, or right up to them. */
const across = (a: Box, b: Box) => a.left <= b.left + 1 && a.right >= b.right - 1;

/** The part of a layer that can be seen or cast into the picture, with `by` round it. */
const roomOf = (box: Box, area: Area, by: number): Box | null => {
  const part = both(box, { left: -by, top: -by, right: area.width + by, bottom: area.height + by });
  return part && { left: part.left - by, top: part.top - by, right: part.right + by, bottom: part.bottom + by };
};

/** Drawn while the graphic is on air: more of them would slow it down. */
const LIVE_SHADOWS = 24;
/** Pixels that the effects of one layer may be painted on, all sheets together. */
const DRESSED = 48_000_000;
const NONE: Allowed = { shadows: 0, paints: false, lines: false }, ALL: Allowed = { shadows: 100, paints: true, lines: true };
const EMPTY = 'it is empty', OUTSIDE = 'nothing of it is inside the picture';
/** The layer that others are cut to, and whether a text stands on it, so that it grows. */
interface Base { node: Exclude<PsdNode, { kind: 'group' }>; plate: boolean }

export async function readLayers(bytes: Uint8Array, wanted: string | undefined): Promise<PsdRead> {
  const opened = openStructure(bytes);
  const { psd, structure, boards } = opened;
  const { area, list, board } = pickBoard(opened, wanted);
  judgeSide(area.width, area.height, board ? 'artboard' : 'picture');
  const cmyk = structure.mode === 'CMYK';

  // Every size is judged before the first one is opened.
  let total = 0;
  const judge = (layers: Layer[]) => {
    for (const layer of layers) {
      const name = layer.name || 'Layer';
      const own = layer.children ? 0 : openedBytes(sizeOf(layer), structure.bits, cmyk);
      judgeBitmap(name, 'layer', own);
      const mask = paintedMask(layer)?.mask;
      const cover = mask ? openedBytes(sizeOf(mask), structure.bits, false) : 0;
      judgeBitmap(name, 'mask of the layer', cover);
      total += own + cover;
      if (layer.children) judge(layer.children);
    }
  };
  judge(list);
  judgeTotal(total);

  const report: PsdLayerReport[] = [];
  const lost: PsdRead['lost'] = [];

  const written: Box[] = [];
  const findTexts = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.hidden) continue;
      if (l.children) findTexts(l.children);
      else if (l.text) written.push({ left: (l.left ?? 0) - area.left, top: (l.top ?? 0) - area.top, right: (l.right ?? 0) - area.left, bottom: (l.bottom ?? 0) - area.top });
    }
  };
  findTexts(list);

  const light = (psd.imageResources as { globalAngle?: number } | undefined)?.globalAngle;
  let live = 0, groupMasks = 0, painting = 0;
  const measured = psd.bitsPerChannel === 32;
  const one = async (layer: Layer, path: string[], hiddenAbove: boolean, base?: Base | null, cuts = false): Promise<PsdNode[]> => {
    const name = layer.name?.trim() || 'Layer';
    const hidden = !!layer.hidden;
    const opacity = (layer.opacity ?? 1) * (layer.fillOpacity ?? 1);
    /** Its effects that can be drawn; the others are named. */
    const lookAs = (allowed: Allowed, box: Box, notes: string[], kept = false): PsdLook | undefined => {
      const { look, lost } = lookOf(layer, { ...allowed, shadows: kept ? allowed.shadows : Math.min(allowed.shadows, LIVE_SHADOWS - live) }, box, light, measured ? (c) => litUp(css(c)) : css, measured);
      if (look && !kept && !hidden && !hiddenAbove) live += look.shadows.length;
      if (lost.length) notes.unshift(`without its ${lost.join(', ')}`);
      const said = look ? [layer.effects!.dropShadow, layer.effects!.solidFill, layer.effects!.stroke, layer.effects!.gradientOverlay].flat().filter((e) => e && e.enabled !== false) : [];
      if (said.some((e) => [('color' in e! && e.color) || [], ('gradient' in e! && e.gradient && 'colorStops' in e.gradient && e.gradient.colorStops.map((s) => s.color)) || []].flat().some((c) => !exact(c)))) notes.push('the colours of its effects are close, not exact');
      return look ?? undefined;
    };
    /** Where a layer and its effects are, inside the picture. */
    const within = (box: Box, look: PsdLook | undefined): Box => {
      const by = look ? reachOf(look) : 0;
      return look ? { left: Math.max(0, box.left - by), top: Math.max(0, box.top - by), right: Math.min(area.width, box.right + by), bottom: Math.min(area.height, box.bottom + by) } : box;
    };
    const { ranges = [], compositeGrayBlendSource, compositeGraphBlendDestinationRange } = layer.blendingRanges ?? {};
    const blendIf = [compositeGrayBlendSource, compositeGraphBlendDestinationRange, ...ranges.flatMap((r) => [r.sourceRange, r.destRange])].some((r) => r && r.join() !== '0,0,255,255') ? ['without the "Blend If"'] : [];
    const blended = layer.blendMode && layer.blendMode !== 'normal' && layer.blendMode !== 'pass through' && `blended as "normal", not "${layer.blendMode}"`;
    if (layer.children) {
      const first = report.length;
      const [painted, drawn] = [paintedMask(layer), drawnMask(layer, area)];
      const outline = drawn && typeof drawn !== 'string' && groupMasks < PSD_LIMITS.groupMasks ? maskAsOutline(drawn, area) : null;
      if (outline) groupMasks += 1;
      const masks = [...(outline ? [outline] : []), ...(painted ? [await maskAsPicture(painted, area)] : [])];
      const children = await each(layer.children, [...path, name], hiddenAbove || hidden);
      const unlike: string[] = [];
      const look = lookAs(masks.length || blended || (layer.fillOpacity ?? 1) < 1 ? NONE : { ...NONE, shadows: 100 }, { left: 0, top: 0, right: area.width, bottom: area.height }, unlike);
      // A group has no line of its own, so what it loses is said of each layer in it.
      const lost = [
        ...(drawn && !outline ? ['without the drawn mask of its group'] : []),
        ...(painted?.soft || (outline && (drawn as DrawnMask).soft) ? ['the edge of the mask of its group is not softened'] : []),
        ...unlike.map((what) => `${what.replace('its', 'the')} of its group`),
        ...(blended ? [`its group is ${blended}`] : []),
        ...blendIf.map((what) => `${what} of its group`),
        ...(layer.clipping && base === undefined ? ['its group is not cut to the layer under it'] : []),
      ].map((what) => `${what} ("${plainName(name)}")`);
      for (const line of report.slice(first)) line.notes.push(...lost);
      if (masks.length) for (const at of textsIn(children)) report[at].notes.push(`a longer text is cut at the mask of its group ("${plainName(name)}")`);
      return children.length ? [{ kind: 'group', name, hidden, opacity, children, ...(masks.length ? { masks } : {}), ...(look ? { look } : {}) }] : [];
    }
    const notes: string[] = [];
    const line: PsdLayerReport = { name, path, state: 'not kept', notes, ...(hidden || hiddenAbove ? { hidden: true } : {}) };
    const index = report.push(line) - 1;
    const common = { name, hidden, opacity, report: index };
    /** With effects, which its fill opacity does not touch. */
    const dressed = (look: PsdLook | undefined) => (look ? { look, opacity: layer.opacity ?? 1 } : {});
    if (layer.adjustment) { notes.push('an adjustment layer: it changes the layers under it'); return []; }
    if (blended) notes.push(blended);
    if (blendIf.length) notes.push('without its "Blend If", which hides parts of it by how light they are');
    if (layer.clipping && base === undefined) notes.push('not cut to the layer under it');
    const painted = paintedMask(layer);
    const drawn = layer.vectorFill && !layer.text ? null : drawnMask(layer, area);

    if (layer.text && !painted) {
      const text = textOf(layer, area);
      if (typeof text !== 'string') {
        const { notes: said, ...rest } = text;
        // Measured whole, also what stands outside the picture: its line hangs from its top.
        const [left, top] = [(layer.left ?? 0) - area.left, (layer.top ?? 0) - area.top];
        const own = layerPixels(layer, { left: layer.left ?? 0, top: layer.top ?? 0, ...sizeOf(layer) });
        const ink = own && inkOf(own, 32);
        const box = ink ? { left: ink.left + left, top: ink.top + top, right: ink.right + left, bottom: ink.bottom + top } : { left, top, right: (layer.right ?? 0) - area.left, bottom: (layer.bottom ?? 0) - area.top };
        const seen = box.right > box.left && box.bottom > box.top;
        if (seen ? box.right <= 0 || box.bottom <= 0 || box.left >= area.width || box.top >= area.height : rest.baseline === undefined) { line.notes = [OUTSIDE]; return []; }
        const outline = drawn && typeof drawn !== 'string' ? maskAsOutline(drawn, area) : null;
        notes.push(...said, ...(drawn && !outline ? ['without its drawn mask'] : []));
        if (outline && typeof drawn === 'object') notes.push('a longer text is cut at its drawn mask', ...(drawn!.soft ? ['the edge of its drawn mask is not softened'] : []));
        if (base) notes.push('a longer text is cut at the layer it is cut to');
        // The letters of a typeface are drawn over each other, and a line inside them would show where.
        const look = lookAs(outline ? NONE : { ...ALL, lines: 'outside' }, box, notes);
        Object.assign(line, { state: 'editable', box: within(box, look) });
        return [{ ...common, kind: 'text', text: rest, box, ...(outline ? { masks: [outline] } : {}), ...dressed(look) }];
      }
      notes.push(`a picture, because ${text}`);
    } else if (layer.text) notes.push('a picture, because the text has a mask');

    /** A colour that is not drawn is looked for where it was. */
    const missed = () => { if (!hidden && !hiddenAbove) lost.push({ report: index, box: placeOfFill(layer, area) }); };
    // Without the layer under it or its way of blending, such a colour would be one opaque sheet over all.
    if (layer.vectorFill && !layer.text && !(layer.vectorMask && !layer.vectorMask.disable) && ((layer.clipping && !base) || blended)) {
      line.notes = [`a colour ${layer.clipping && !base ? 'cut to the layer under it' : `blended as "${layer.blendMode}"`}, which cannot be drawn yet`];
      missed();
      return [];
    }
    if (layer.vectorFill && !layer.text) {
      const shape = painted ? 'it has a painted mask' : shapeOf(layer, area, measured);
      // What is cut to a shape, and its shadow take its outline and not how it fades.
      const faded = typeof shape !== 'string' && fades(shape.fill) && (cuts || (!layer.effects?.disabled && layer.effects?.dropShadow?.some((e) => e.enabled !== false)));
      if (typeof shape !== 'string' && !faded) {
        notes.push(...shape.notes);
        const { fill } = shape;
        let { outline, box, stroke } = shape;
        // Wider than the plate it is cut to and with its own outline, it would be taken for the plate.
        const own = base?.node.kind === 'shape' && base.plate ? rectangleOf(outline) : null, on = base?.node.box;
        const wider = !!own && !!on && across(own, on) && (own.left < on.left - 1 || own.right > on.right + 1 || own.top < on.top - 1 || own.bottom > on.bottom + 1);
        if (wider && stroke && fill !== 'none') { stroke = undefined; notes.push('without its line'); }
        const alone = layer.vectorMaskAsGlobalMask || wider;
        const look = lookAs({ shadows: alone ? 0 : 100, paints: !stroke, lines: !alone && shape.lines }, box, notes);
        if (base?.node.kind === 'shape') {
          // A plate grows by its outline, and what is as wide as it would be taken for the plate.
          const whole = base.node.box;
          const plain = stroke || look?.lines.length || look?.shadows.length ? null : rectangleOf(outline);
          const inside = both(box, whole);
          if (!inside) { line.notes = ['nothing of it is inside the layer it is cut to']; return []; }
          if (plain) box = across(box, whole) && box.top <= whole.top + 1 && box.bottom >= whole.bottom - 1 ? { left: 0, top: 0, right: area.width, bottom: area.height } : inside;
          else if (base.plate && across(box, whole)) notes.push('it does not get wider with the layer it is cut to');
          if (plain) outline = { d: rectangle(box), rule: 'nonzero' };
        }
        Object.assign(line, { state: 'editable', box: within(box, look) });
        return [{ ...common, kind: 'shape', ...outline, fill, ...(stroke ? { stroke } : {}), box, ...dressed(look) }];
      }
      notes.push(`a picture, because ${typeof shape === 'string' ? shape : 'its colours fade out'}`);
    } else if (typeof drawn === 'string') notes.push('without its drawn mask');

    const { width, height } = sizeOf(layer);
    const place = { left: (layer.left ?? 0) - area.left, top: (layer.top ?? 0) - area.top, right: (layer.right ?? 0) - area.left, bottom: (layer.bottom ?? 0) - area.top };
    const allowed = cuts || !width || !height || (painted && layer.layerMaskAsGlobalMask) || ((drawn || layer.vectorFill) && layer.vectorMaskAsGlobalMask) ? NONE : { ...ALL, lines: !layer.vectorFill || !!layer.text };
    // The room they are painted in is judged first.
    const most = lookAs(allowed, place, [], true);
    const need = most ? ((r) => r ? (r.right - r.left) * (r.bottom - r.top) * (2 + most.shadows.length + most.paints.length + most.lines.length) : 0)(roomOf(place, area, reachOf(most))) : 0;
    const fits = need <= DRESSED && painting + need * 4 <= PSD_LIMITS.totalBytes;
    if (fits) painting += need * 4;
    const look = lookAs(fits ? allowed : NONE, place, notes, true);
    const by = look ? reachOf(look) : 0;
    // What stands outside the picture has its effects inside it.
    const wide = { left: area.left - by, top: area.top - by, width: area.width + 2 * by, height: area.height + 2 * by };
    const whole = layerPixels(layer, wide);
    if (whole && by) whole.box = { left: whole.box.left - by, top: whole.box.top - by, right: whole.box.right - by, bottom: whole.box.bottom - by };
    let got = whole && drawn && typeof drawn !== 'string' ? cutOut(whole, drawn) : whole;
    let ink = got && inkOf(got, 1);
    const own = ink && both(ink, { left: 0, top: 0, right: area.width, bottom: area.height });
    let apart: ReturnType<typeof dress>['apart'] = [];
    if (look && got && ink) {
      const room = { left: ink.left - by, top: ink.top - by, width: ink.right - ink.left + 2 * by, height: ink.bottom - ink.top + 2 * by };
      const pen = new OffscreenCanvas(room.width, room.height).getContext('2d', { willReadFrequently: true })!;
      pen.putImageData(new ImageData(got.pixels.data as Uint8ClampedArray<ArrayBuffer>, got.pixels.width, got.pixels.height), got.box.left - room.left, got.box.top - room.top);
      const made = dress(pen.getImageData(0, 0, room.width, room.height), room, look);
      const cut = crop(made.pixels, room, { left: 0, top: 0, width: area.width, height: area.height });
      apart = made.apart.flatMap(({ what, cover }) => { const c = crop(cover, room, { left: 0, top: 0, width: area.width, height: area.height }); return c ? [{ what, cover: c.pixels }] : []; });
      got = cut;
      ink = cut && inkOf(cut, 1);
    }
    if (!got || !ink) {
      line.notes = [layer.vectorFill && !width ? `${notes[notes.length - 1]?.replace('a picture, because ', '') ?? 'a fill'}, and the file holds no pixels of it` : got ? EMPTY : width ? OUTSIDE : EMPTY];
      if (layer.vectorFill && !width) missed();
      return [];
    }
    if (painted?.soft) notes.push('the edge of its mask is not softened');
    if (drawn && typeof drawn !== 'string' && drawn.soft) notes.push('the edge of its drawn mask is not softened');
    // Cropped to a plate it goes with the end that it stands at; what covers the plate shows more of itself.
    if (base && (base.node.kind === 'text' || (base.plate && across(ink, base.node.box)))) notes.push('it does not get wider with the layer it is cut to');
    else if (base) {
      const { left, top, right, bottom } = base.node.box;
      ink = both(ink, { left: Math.floor(left), top: Math.floor(top), right: Math.ceil(right), bottom: Math.ceil(bottom) });
      if (!ink) { line.notes = ['nothing of it is inside the layer it is cut to']; return []; }
    }
    // Only the part that is drawn travels on.
    const part = { left: ink.left, top: ink.top, width: ink.right - ink.left, height: ink.bottom - ink.top };
    const cut = crop(got.pixels, { left: got.box.left, top: got.box.top }, part)!;
    Object.assign(line, { state: 'picture', box: ink });
    const box = ink;
    let soft = false;
    for (let i = 3; i < cut.pixels.data.length && !soft; i += 4) soft = cut.pixels.data[i] > 2 && cut.pixels.data[i] < 253;
    const covers = await Promise.all(apart.map(async ({ what, cover }) => ({ what, report: index, box, cover: await encode(crop(cover, { left: got.box.left, top: got.box.top }, part)!.pixels, 'image/png') })));
    return [{ ...common, ...(look ? { opacity: layer.opacity ?? 1, own: own ? both(own, box) ?? undefined : undefined, apart: covers } : {}), kind: 'picture', blob: await encodePicture(cut.pixels), box, ...(soft ? { soft } : {}) }];
  };
  const each = async (layers: Layer[], path: string[], hidden: boolean): Promise<PsdNode[]> => {
    const nodes: PsdNode[] = [];
    for (let at = 0; at < layers.length; at++) {
      const layer = layers[at];
      const line = report.length;
      let next = at + 1;
      while (!layer.clipping && layers[next]?.clipping) next += 1;
      const own = await one(layer, path, hidden, undefined, next > at + 1);
      const cut = layers.slice(at + 1, next);
      if (!cut.length) { nodes.push(...own); continue; }
      at = next - 1;
      const [node] = own;
      if (!layer.children && !node && [EMPTY, OUTSIDE].includes(report[line].notes[0])) {
        for (const l of cut) unseen(l, path, hidden || !!layer.hidden);
      } else if (!node || node.kind === 'group' || layer.transparencyShapesLayer === false) {
        nodes.push(...own);
        // A base whose see-through part shapes nothing cuts nothing in Photoshop either.
        for (const l of cut) nodes.push(...await one(l, path, hidden, layer.transparencyShapesLayer === false ? null : undefined));
      } else {
        const { left, top, right, bottom } = node.box;
        const plate = node.kind === 'shape' && written.some((t) => { const [x, y] = [(t.left + t.right) / 2, (t.top + t.bottom) / 2]; return x > left && x < right && y > top && y < bottom; });
        const inner: PsdNode[] = [];
        for (const l of cut) inner.push(...await one(l, path, hidden || node.hidden, { node, plate }));
        if (!inner.length) { nodes.push(node); continue; }
        // Its fill opacity is of the whole unless the file keeps the layers apart.
        const apart = layer.blendClippendElements === false;
        const { look } = node;
        nodes.push({ kind: 'group', cut: true, name: '', hidden: node.hidden, opacity: apart || look ? layer.opacity ?? 1 : node.opacity, ...(node.masks ? { masks: node.masks } : {}), children: [{ ...node, masks: undefined, hidden: false, opacity: apart && !look ? layer.fillOpacity ?? 1 : 1, ...(look ? { look: { ...look, together: !apart } } : {}) }, ...inner] });
      }
    }
    return nodes;
  };
  /** What is cut to a layer that shows nothing shows nothing. */
  const unseen = (layer: Layer, path: string[], hidden: boolean): void => {
    const name = layer.name?.trim() || 'Layer';
    if (layer.children) for (const l of layer.children) unseen(l, [...path, name], hidden || !!layer.hidden);
    else report.push({ name, path, state: 'not kept', notes: ['it is cut to a layer that shows nothing'], ...(hidden || layer.hidden ? { hidden: true } : {}) });
  };
  const nodes = await each(list, [], false);
  // An artboard has a ground of its own: 1 white, 2 black, 3 none, 4 another colour.
  const { backgroundType: ground = 3, color: paper } = board?.artboard ?? {};
  if (ground !== 3) {
    const box = { left: 0, top: 0, right: area.width, bottom: area.height };
    const name = 'Artboard background';
    const at = report.push({ name, path: [], state: 'editable', notes: ['it covers the whole picture; delete it when the graphic goes over video'], box }) - 1;
    nodes.unshift({ kind: 'shape', name, hidden: false, opacity: 1, report: at, d: `M0 0L${area.width} 0L${area.width} ${area.height}L0 ${area.height}Z`, rule: 'nonzero', fill: ground === 1 ? css({ r: 255, g: 255, b: 255 }) : ground === 2 ? css(undefined) : css(paper), box });
  }
  // Beside the artboards there can be layers that belong to none.
  const outside = (layers: Layer[], path: string[]): void => {
    for (const layer of layers) {
      const name = layer.name?.trim() || 'Layer';
      if (layer.children) outside(layer.children, [...path, name]);
      else {
        const at = report.push({ name, path, state: 'not kept', notes: ['it stands outside the artboards'], ...(layer.hidden ? { hidden: true } : {}) }) - 1;
        if (!layer.hidden) lost.push({ report: at, box: { left: (layer.left ?? 0) - area.left, top: (layer.top ?? 0) - area.top, right: (layer.right ?? 0) - area.left, bottom: (layer.bottom ?? 0) - area.top } });
      }
    }
  };
  if (board) outside((psd.children ?? []).filter((l) => !l.artboard?.rect), []);
  await fitPictures(nodes, report);

  const stored = board?.hidden ? { stored: null, storedNote: 'The artboard is hidden in the file, so its finished picture is not in it and nothing could be compared.' } : await storedPicture(psd, structure, area);
  const profile = (psd.imageResources as { iccProfile?: Uint8Array } | undefined)?.iccProfile;
  const colour = cmyk ? 'print colours (CMYK)' : structure.bits === 32 ? '32-bit colours' : profile && !isSrgb(profile) ? 'a colour profile other than sRGB' : null;
  return {
    ...structure, artboards: boards.map((b) => b.name ?? ''), width: area.width, height: area.height, ...(area.name ? { artboard: area.name } : {}),
    nodes, report, lost, ...stored, ...(colour ? { colourNote: `The file has ${colour}, so its colours are close, not exact, and may count as a difference.` } : {}),
  };
}

const isSrgb = (profile: Uint8Array) => /sRGB/.test(String.fromCharCode(...profile.subarray(0, 4096)).replace(/\0/g, ''));

const opaque = ({ data }: Pixels) => { for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return false; return true; };

async function storedPicture(psd: Psd, structure: PsdStructure, area: Area): Promise<{ stored: Blob | null; storedOpaque?: boolean; storedNote?: string }> {
  const none = (storedNote: string) => ({ stored: null, storedNote });
  if ((psd.imageResources as { versionInfo?: { hasRealMergedData?: boolean } } | undefined)?.versionInfo?.hasRealMergedData === false) {
    return none('The file was saved without its finished picture, so nothing could be compared. In Photoshop, switch on "Maximize PSD and PSB File Compatibility" and save again.');
  }
  if (openedBytes(psd, structure.bits, structure.mode === 'CMYK') > PSD_LIMITS.bitmapBytes) return none('The finished picture in the file is too large to open, so nothing could be compared.');
  try {
    const image = getCompositeImageData(psd);
    const cut = image && crop(to8(image), { left: 0, top: 0 }, area);
    return cut ? { stored: await encode(cut.pixels, 'image/png'), storedOpaque: opaque(cut.pixels) } : none('The file holds no finished picture, so nothing could be compared.');
  } catch {
    return none('The finished picture in the file is broken, so nothing could be compared.');
  }
}

const textsIn = (nodes: PsdNode[]): number[] => nodes.flatMap((n) => (n.kind === 'group' ? textsIn(n.children) : n.kind === 'text' ? [n.report] : []));

const leavesIn = (nodes: PsdNode[]): number[] => nodes.flatMap((n) => (n.kind === 'group' ? leavesIn(n.children) : [n.report]));

type PictureNode = Extract<PsdNode, { kind: 'picture' }>;

/** Join neighbours until there are few enough pictures, then make them lighter until they fit. */
async function fitPictures(nodes: PsdNode[], report: PsdLayerReport[]): Promise<void> {
  const lists: PsdNode[][] = [];
  const bases = new Set<PsdNode>();
  let covers = 0, coverBytes = 0;
  const collect = (list: PsdNode[]) => {
    lists.push(list);
    for (const n of list) {
      for (const m of n.masks ?? []) if ('grey' in m && m.grey) { covers += 1; coverBytes += m.grey.size; }
      if (n.kind !== 'group') continue;
      if (n.cut) bases.add(n.children[0]);
      collect(n.children);
    }
  };
  collect(nodes);
  const pictures = () => lists.flatMap((l) => l.filter((n): n is PictureNode => n.kind === 'picture'));
  const plain = (n: PsdNode | undefined): n is PictureNode => n?.kind === 'picture' && !bases.has(n) && !n.hidden && n.opacity === 1 && !/^f:/i.test(n.name);
  const around = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
  const size = (b: Box) => (b.right - b.left) * (b.bottom - b.top);
  const joined = new Map<PictureNode, PictureNode[]>();
  /** A picture and the pictures cut to it as one. */
  const flatten = async (): Promise<boolean> => {
    for (const list of lists) for (const [at, n] of list.entries()) {
      if (n.kind !== 'group' || !n.cut || n.opacity < 1 || !n.children.every((c): c is PictureNode => c.kind === 'picture' && !c.hidden && c.opacity === 1)) continue;
      const [base, ...others] = n.children as PictureNode[];
      const { left, top, right, bottom } = base.box;
      // One that was joined stands for all its own pictures, which are not one yet.
      const cuts = others.flatMap((c) => joined.get(c) ?? [c]);
      const pen = new OffscreenCanvas(right - left, bottom - top).getContext('2d', { willReadFrequently: true })!;
      for (const c of [base, ...cuts]) {
        const bitmap = await createImageBitmap(c.blob);
        pen.drawImage(bitmap, c.box.left - left, c.box.top - top);
        bitmap.close();
        pen.globalCompositeOperation = 'source-atop';
      }
      list[at] = { ...base, hidden: n.hidden, blob: await encodePicture(pen.getImageData(0, 0, right - left, bottom - top)) };
      lists.splice(lists.indexOf(n.children), 1);
      for (const c of cuts) report[c.report].notes.push(`joined into "${plainName(base.name)}"`);
      return true;
    }
    return false;
  };
  /** One painted mask of a group less, which is said. */
  const unmask = (): boolean => {
    for (const n of lists.flat()) {
      const grey = n.kind === 'group' && n.masks?.find((m) => 'grey' in m && m.grey);
      if (!grey || n.kind !== 'group') continue;
      n.masks = n.masks!.filter((m) => m !== grey);
      covers -= 1;
      coverBytes -= ('grey' in grey && grey.grey?.size) || 0;
      const name = `("${plainName(n.name)}")`;
      for (const at of leavesIn(n.children)) {
        const { notes } = report[at];
        report[at].notes = notes.filter((what) => what !== `the edge of the mask of its group is not softened ${name}` && (n.masks!.length || what !== `a longer text is cut at the mask of its group ${name}`));
      }
      for (const at of leavesIn(n.children)) report[at].notes.push(`without the painted mask of its group ${name}, because a graphic takes ${PSD_LIMITS.pictures} pictures`);
      return true;
    }
    return false;
  };
  // First which ones, then each group once from its own pictures: joined pair by pair they would lose a little each time.
  while (pictures().length + covers > PSD_LIMITS.pictures) {
    let best: { list: PsdNode[]; at: number; box: Box } | null = null;
    for (const list of lists) {
      for (let at = 0; at + 1 < list.length; at++) {
        const [a, b] = [list[at], list[at + 1]];
        if (!plain(a) || !plain(b)) continue;
        const box = around(a.box, b.box);
        if (!best || size(box) < size(best.box)) best = { list, at, box };
      }
    }
    if (!best) {
      if (await flatten() || unmask()) continue;
      throw new PsdRefusal(`This Photoshop file needs ${pictures().length + covers} pictures; one graphic takes ${PSD_LIMITS.pictures}. Merge the ones that belong together in Photoshop.`);
    }
    const [a, b] = best.list.slice(best.at, best.at + 2) as PictureNode[];
    const whole = { ...a, box: best.box, own: undefined, apart: [...a.apart ?? [], ...b.apart ?? []] };
    joined.set(whole, [a, b].flatMap((n) => joined.get(n) ?? [n]));
    best.list.splice(best.at, 2, whole);
  }
  for (const whole of pictures()) {
    const parts = joined.get(whole);
    if (!parts) continue;
    const { left, top, right, bottom } = whole.box;
    const pen = new OffscreenCanvas(right - left, bottom - top).getContext('2d', { willReadFrequently: true })!;
    for (const n of parts) {
      const bitmap = await createImageBitmap(n.blob);
      pen.drawImage(bitmap, n.box.left - left, n.box.top - top);
      bitmap.close();
    }
    whole.blob = await encodePicture(pen.getImageData(0, 0, right - left, bottom - top));
    Object.assign(report[whole.report], { box: whole.box, joined: parts.map((n) => n.name) });
    for (const n of parts.slice(1)) report[n.report].notes.push(`joined into "${plainName(whole.name)}"`);
  }
  const weight = () => pictures().reduce((sum, p) => sum + p.blob.size, coverBytes);
  for (const quality of QUALITIES.slice(1)) {
    if (weight() <= PSD_LIMITS.pictureBytes) return;
    for (const p of pictures()) {
      const bitmap = await createImageBitmap(p.blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      bitmap.close();
      const lighter = await canvas.convertToBlob({ type: 'image/webp', quality });
      if (lighter.size < p.blob.size) p.blob = lighter;
    }
  }
  if (weight() > PSD_LIMITS.pictureBytes) throw new PsdRefusal(`The pictures in this Photoshop file come to ${Math.ceil(weight() / 1024 / 1024)} MB; one graphic takes ${PSD_LIMITS.pictureBytes / 1024 / 1024} MB. Make them smaller in Photoshop.`);
}
