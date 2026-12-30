// Is the graphic made of a Photoshop file the picture Photoshop drew? The converter's own list of what it
// lost is not enough: it once said "nothing" of a file whose logo was gone. So the graphic itself,
// settled and photographed on black and on white, is laid over the finished picture inside the file.

import { canvasGradient, covers } from './effects';
import type { Box, PsdLook, PsdMask, PsdNode, PsdRead } from './types';

/** Measured with files known to be right and known to be wrong (e2e/psd-import.spec.ts): the share of
 *  pixels that are clearly another colour, of the whole picture and of one layer's own place. */
export const COMPARE_LIMITS = { whole: 0.01, layer: 0.08 } as const;
/** Clearly another colour, in one channel of 255, and nowhere near it within a pixel. */
const CLEARLY = 40;
/** The longer side of what is compared. */
const LONGER = 1920;

export interface PsdComparison {
  result: 'agrees' | 'differs' | 'not compared';
  /** Of the whole picture, 0 to 1. */
  share?: number;
  /** Layers that differ, worst first. */
  layers: Array<{ name: string; share: number }>;
  /** Layers nothing can be said about: hidden, under others, or under a text in another typeface. */
  unchecked: string[];
  /** Texts in a stand-in typeface: left out of the judgment. */
  standIn: string[];
  notes: string[];
}

export interface Shot { png: Blob; /** Where the drawing stands in it, in pixels. */ box: { x: number; y: number; width: number; height: number } }

type Leaf = Exclude<PsdNode, { kind: 'group' }>;

/** `opacity` as it is seen, through all its groups; `by` is every mask and layer that cuts it. */
interface Seen { node: Leaf; hidden: boolean; opacity: number; by: Array<PsdMask | Leaf>; /** The groups it is the top of, with shadows of their own. */ tops?: Array<Extract<PsdNode, { kind: 'group' }>> }
function leaves(nodes: PsdNode[], hidden = false, opacity = 1, by: Seen['by'] = []): Seen[] {
  return nodes.flatMap((n) => {
    const own = { hidden: hidden || n.hidden, opacity: opacity * n.opacity, by: n.masks ? [...by, ...n.masks] : by };
    if (n.kind !== 'group') return [{ node: n, ...own }];
    if (!n.cut) {
      const inner = leaves(n.children, own.hidden, own.opacity, own.by);
      const top = n.look && inner.filter((l) => !l.hidden).pop();
      if (top) top.tops = [...top.tops ?? [], n];
      return inner;
    }
    const [base, ...others] = n.children;
    return [...leaves([base], own.hidden, own.opacity, own.by), ...leaves(others, own.hidden, own.opacity, [...own.by, base as Leaf])];
  });
}

const context = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true })!;
};

/** Pixels that no neighbour in the other picture comes near, both ways. */
function differing(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const off = new Uint8Array(width * height);
  const alone = (one: Uint8ClampedArray, other: Uint8ClampedArray, x: number, y: number) => {
    const p = (y * width + x) * 4;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= width || Y >= height) continue;
      const q = (Y * width + X) * 4;
      if (Math.abs(one[p] - other[q]) <= CLEARLY && Math.abs(one[p + 1] - other[q + 1]) <= CLEARLY && Math.abs(one[p + 2] - other[q + 2]) <= CLEARLY) return false;
    }
    return true;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    if (Math.abs(a[p] - b[p]) <= CLEARLY && Math.abs(a[p + 1] - b[p + 1]) <= CLEARLY && Math.abs(a[p + 2] - b[p + 2]) <= CLEARLY) continue;
    if (alone(a, b, x, y) || alone(b, a, x, y)) off[y * width + x] = 1;
  }
  return off;
}

/** A layer as it covers what is under it. The letters of a text cover only what is cut to them. */
async function lay(pen: CanvasRenderingContext2D, node: Leaf, letters = false): Promise<void> {
  if (node.kind === 'picture') {
    const bitmap = await createImageBitmap(node.blob);
    pen.drawImage(bitmap, node.box.left, node.box.top);
    bitmap.close();
  } else if (node.kind === 'shape' && node.cuts) {
    const own = context(pen.canvas.width, pen.canvas.height);
    const t = pen.getTransform();
    own.setTransform(t);
    for (const c of node.cuts) {
      own.globalCompositeOperation = c.out ? 'destination-out' : 'source-over';
      own.fill(new Path2D(c.d), c.rule);
    }
    pen.drawImage(own.canvas, 0, 0, pen.canvas.width / t.a, pen.canvas.height / t.d);
  } else if (node.kind === 'shape' && (letters || node.fill !== 'none') && !(node.look && !letters && !covers(node.look, node.fill))) {
    pen.save();
    // One that fades hides as much as there is of it.
    if (!letters && typeof node.fill !== 'string') pen.fillStyle = canvasGradient(pen, node.fill);
    pen.fill(new Path2D(node.d), node.rule);
    pen.restore();
  }
  else if (node.kind === 'text' && letters && node.ink) {
    pen.font = node.ink.font;
    (pen as unknown as { letterSpacing: string }).letterSpacing = `${node.ink.tracking}px`;
    for (const { text, x, y } of node.ink.lines) pen.fillText(text, x, y);
  }
}

/** A line along the edge of a shape or a text. */
function trace(pen: CanvasRenderingContext2D, node: Leaf, width: number): void {
  pen.lineWidth = width;
  pen.lineJoin = 'round';
  if (node.kind === 'shape') pen.stroke(new Path2D(node.d));
  if (node.kind !== 'text' || !node.ink) return;
  pen.font = node.ink.font;
  (pen as unknown as { letterSpacing: string }).letterSpacing = `${node.ink.tracking}px`;
  for (const { text, x, y } of node.ink.lines) pen.strokeText(text, x, y);
}

/** Where each effect of a layer shows alone, on canvases like `like`. */
async function apartOf(like: CanvasRenderingContext2D, look: PsdLook, layers: Leaf[]): Promise<Array<{ what: string; cover: CanvasRenderingContext2D }>> {
  const sheet = () => { const pen = context(like.canvas.width, like.canvas.height); pen.setTransform(like.getTransform()); return pen; };
  const own = sheet(), round = sheet();
  const put = (pen: CanvasRenderingContext2D, from: CanvasRenderingContext2D, how: GlobalCompositeOperation, x = 0, y = 0) => {
    pen.save();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = how;
    pen.drawImage(from.canvas, x, y);
    pen.restore();
  };
  for (const node of layers) {
    const { side, width = 0 } = (node.kind === 'shape' && node.stroke) || {};
    const line = sheet(), hollow = node.kind === 'shape' && node.fill === 'none';
    if (!hollow) await lay(own, node, true);
    if (width && (hollow || side !== 'inside')) trace(line, node, width * (side ? 2 : 1));
    if (hollow && side) { line.globalCompositeOperation = side === 'inside' ? 'destination-in' : 'destination-out'; await lay(line, node, true); }
    put(own, line, 'source-over');
  }
  const scale = like.getTransform().a;
  const out = look.lines.map((l) => {
    const cover = sheet();
    trace(cover, layers[0], l.side === 'center' ? l.width : l.width * 2);
    if (l.side === 'outside') put(round, cover, 'source-over');
    if (l.side !== 'center') put(cover, own, l.side === 'outside' ? 'destination-out' : 'destination-in');
    return { what: 'stroke', cover };
  });
  return [...out, ...look.shadows.map((s) => {
    const cover = sheet();
    cover.filter = `blur(${s.blur * scale}px)`;
    cover.globalAlpha = s.opacity;
    put(cover, own, 'source-over', s.dx * scale, s.dy * scale);
    cover.filter = 'none';
    cover.globalAlpha = 1;
    put(cover, own, 'destination-out');
    put(cover, round, 'destination-out');
    return { what: 'drop shadow', cover };
  })];
}

/** How much a mask or a layer lets through of what it cuts, 0 to 255, on a canvas like `like`. */
async function letThrough(like: CanvasRenderingContext2D, by: PsdMask | Leaf): Promise<Uint8ClampedArray> {
  const own = context(like.canvas.width, like.canvas.height);
  own.setTransform(like.getTransform());
  let channel = 3;
  if ('kind' in by) await lay(own, by, true);
  else if ('grey' in by) {
    channel = 0;
    const t = own.getTransform();
    own.fillStyle = `rgb(${by.outside},${by.outside},${by.outside})`;
    own.fillRect(0, 0, own.canvas.width / t.a, own.canvas.height / t.d);
    if (by.grey) {
      const bitmap = await createImageBitmap(by.grey);
      own.drawImage(bitmap, by.box.left, by.box.top);
      bitmap.close();
    }
  } else if (by.cuts) for (const c of by.cuts) {
    own.globalCompositeOperation = c.out ? 'destination-out' : 'source-over';
    own.fill(new Path2D(c.d), c.rule);
  } else own.fill(new Path2D(by.d), by.rule);
  const { data } = own.getImageData(0, 0, own.canvas.width, own.canvas.height);
  const least = 'kind' in by || 'grey' in by ? 0 : by.outside;
  return new Uint8ClampedArray(own.canvas.width * own.canvas.height).map((_, i) => least + (data[i * 4 + channel] * (255 - least)) / 255);
}

export async function comparePsd(read: PsdRead, standIns: ReadonlySet<string>, shots: { black: Shot; white: Shot }): Promise<PsdComparison> {
  const all = leaves(read.nodes);
  const label = (n: Leaf) => [...read.report[n.report].path, n.name].join(' / ');
  const through = new Map(all.map((l) => [l.node, l.opacity]));
  const cutBy = new Map(all.map((l) => [l.node, l.by]));
  const hidden = all.filter((l) => l.hidden).map((l) => label(l.node));
  const seen = all.filter((l) => !l.hidden).map((l) => l.node);
  const notes = [read.storedNote, read.colourNote].filter((n): n is string => !!n);
  if (!read.stored) return { result: 'not compared', layers: [], unchecked: hidden, standIn: [], notes };

  const scale = Math.min(1, LONGER / Math.max(read.width, read.height));
  const width = Math.max(1, Math.round(read.width * scale)), height = Math.max(1, Math.round(read.height * scale));
  const place = (b: Box, margin = 0): Box => ({
    left: Math.max(0, Math.floor(b.left * scale - margin)), top: Math.max(0, Math.floor(b.top * scale - margin)),
    right: Math.min(width, Math.ceil(b.right * scale + margin)), bottom: Math.min(height, Math.ceil(b.bottom * scale + margin)),
  });
  const area = (b: Box) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);

  const stored = await createImageBitmap(read.stored);
  let off = new Uint8Array(width * height);
  for (const ground of ['black', 'white'] as const) {
    const shot = await createImageBitmap(shots[ground].png);
    const { x, y, width: w, height: h } = shots[ground].box;
    const [wanted, got] = [context(width, height), context(width, height)];
    for (const pen of [wanted, got]) { pen.fillStyle = ground; pen.fillRect(0, 0, width, height); pen.imageSmoothingQuality = 'high'; }
    wanted.drawImage(stored, 0, 0, width, height);
    got.drawImage(shot, x, y, w, h, 0, 0, width, height);
    shot.close();
    const found = differing(wanted.getImageData(0, 0, width, height).data, got.getImageData(0, 0, width, height).data, width, height);
    off = off.map((v, i) => v | found[i]);
  }
  stored.close();

  // A text in another typeface differs, and is said to be that.
  const standIn = seen.filter((n) => n.kind === 'text' && standIns.has(n.text.font));
  // Only where its letters are, there and here, and not far from where Photoshop has them: what stands
  // round it is judged all the same.
  const veiled = new Uint8Array(width * height);
  for (const n of standIn) {
    const { box, drawn = box } = n as Extract<Leaf, { kind: 'text' }>;
    const [w, h] = [(box.right - box.left) / 2, (box.bottom - box.top) / 2];
    const b = place({
      left: Math.max(box.left - w, Math.min(box.left, drawn.left)), top: Math.max(box.top - h, Math.min(box.top, drawn.top)),
      right: Math.min(box.right + w, Math.max(box.right, drawn.right)), bottom: Math.min(box.bottom + h, Math.max(box.bottom, drawn.bottom)),
    }, 2);
    for (let y = b.top; y < b.bottom; y++) {
      off.fill(0, y * width + b.left, y * width + b.right);
      veiled.fill(1, y * width + b.left, y * width + b.right);
    }
  }

  /** What differs in a place, of what of it can be judged: not under a text in another typeface, and `open`. */
  const count = (b: Box, open: (x: number, y: number) => boolean = () => true) => {
    let sum = 0, of = 0;
    for (let y = b.top; y < b.bottom; y++) for (let x = b.left; x < b.right; x++) {
      if (veiled[y * width + x] || !open(x, y)) continue;
      of += 1;
      sum += off[y * width + x];
    }
    return { sum, of };
  };

  // From the top down: what lies over a layer hides it.
  const over = context(Math.max(1, width >> 1), Math.max(1, height >> 1));
  over.scale(scale / 2, scale / 2);
  const layers: PsdComparison['layers'] = [];
  const covered: string[] = [];
  /** The masks round the last layer, outermost first, each with what it and those round it let through. */
  const round: Array<{ by: PsdMask | Leaf; all: Uint8ClampedArray }> = [];
  /** What all of them let through together; null where nothing cuts. */
  const passes = async (by: Array<PsdMask | Leaf>): Promise<Uint8ClampedArray | null> => {
    const same = round.findIndex((r, i) => r.by !== by[i]);
    if (same >= 0) round.length = same;
    for (const one of by.slice(round.length)) {
      const own = await letThrough(over, one), last = round[round.length - 1]?.all;
      if (last) for (let i = 0; i < own.length; i++) own[i] = (own[i] * last[i]) / 255;
      round.push({ by: one, all: own });
    }
    return round.length ? round[round.length - 1].all : null;
  };
  /** Each effect on what only it covers: beside a large layer a wrong shadow would not count. */
  const judge = (name: string, what: string, cover: CanvasRenderingContext2D, open: Uint8ClampedArray | null) => {
    const [wide, high] = [over.canvas.width, over.canvas.height];
    const own = cover.getImageData(0, 0, wide, high).data, lid = over.getImageData(0, 0, wide, high).data;
    const { sum, of } = count({ left: 0, top: 0, right: width, bottom: height }, (X, Y) => {
      const i = Math.min(high - 1, Y >> 1) * wide + Math.min(wide - 1, X >> 1);
      return own[i * 4 + 3] > 32 && lid[i * 4 + 3] < 250 && (!open || open[i] > 32);
    });
    if (of > 20 && sum / of > COMPARE_LIMITS.layer) layers.push({ name: `${name} (${what})`, share: sum / of });
  };
  /** What lay over a see-through picture before what is cut to it, which hides no more than the picture does. */
  const before = new Map<Leaf, ImageData>();
  for (const { node, tops } of all.filter((l) => !l.hidden).reverse()) {
    const b = place((node.kind === 'picture' && node.own) || node.box);
    const open = await passes(cutBy.get(node) ?? []);
    for (const group of tops ?? []) {
      const inner = leaves(group.children).filter((l) => !l.hidden).map((l) => l.node);
      for (const { what, cover } of await apartOf(over, group.look!, inner)) judge(group.name, what, cover, null);
    }
    if (!standIn.includes(node) && node.look) for (const { what, cover } of await apartOf(over, node.look, [node])) judge(label(node), what, cover, open);
    if (node.kind === 'picture') for (const { what, report, box, cover } of node.apart ?? []) {
      const pen = context(over.canvas.width, over.canvas.height);
      pen.setTransform(over.getTransform());
      const bitmap = await createImageBitmap(cover);
      pen.drawImage(bitmap, box.left, box.top);
      bitmap.close();
      judge([...read.report[report].path, read.report[report].name].join(' / '), what, pen, open);
    }
    if (area(b) && !standIn.includes(node)) {
      const [x, y, w, h] = [b.left >> 1, b.top >> 1, Math.max(1, (b.right - b.left) >> 1), Math.max(1, (b.bottom - b.top) >> 1)];
      const lid = over.getImageData(x, y, w, h).data;
      const free = (X: number, Y: number) => lid[(Math.min(h - 1, (Y >> 1) - y) * w + Math.min(w - 1, (X >> 1) - x)) * 4 + 3] < 250;
      const wide = over.canvas.width, high = over.canvas.height;
      const lets = (X: number, Y: number) => (open ? open[Math.min(high - 1, Y >> 1) * wide + Math.min(wide - 1, X >> 1)] : 255);
      // Where it shows, and where it is cut off and must not.
      const shown = count(b, (X, Y) => free(X, Y) && lets(X, Y) > 32);
      const cutOff = open ? count(b, (X, Y) => free(X, Y) && lets(X, Y) <= 32) : { sum: 0, of: 0 };
      const least = area(b) * 0.02;
      const all = open ? count(b, (X, Y) => lets(X, Y) > 32).of : area(b);
      const judged = shown.of > 0 && shown.of >= all * 0.02;
      if (!judged) covered.push(label(node));
      const share = Math.max(judged ? shown.sum / shown.of : 0, cutOff.of > least ? cutOff.sum / cutOff.of : 0);
      if (share > COMPARE_LIMITS.layer) layers.push({ name: label(node), share });
    }
    const base = cutBy.get(node)?.slice(-1)[0];
    if (base && 'kind' in base && base.kind === 'picture' && base.soft && !before.has(base)) before.set(base, over.getImageData(0, 0, over.canvas.width, over.canvas.height));
    if (before.has(node)) over.putImageData(before.get(node)!, 0, 0);
    over.globalAlpha = through.get(node) ?? 1;
    if (open) {
      const own = context(over.canvas.width, over.canvas.height);
      own.setTransform(over.getTransform());
      await lay(own, node);
      const cut = own.getImageData(0, 0, own.canvas.width, own.canvas.height);
      for (let i = 0; i < open.length; i++) cut.data[i * 4 + 3] = (cut.data[i * 4 + 3] * open[i]) / 255;
      own.putImageData(cut, 0, 0);
      over.drawImage(own.canvas, 0, 0, over.canvas.width / (scale / 2), over.canvas.height / (scale / 2));
    } else await lay(over, node);
  }
  // What is not kept is missed where it was.
  for (const { report, box } of read.lost) {
    const b = place(box);
    const { sum, of } = count(b);
    const name = [...read.report[report].path, read.report[report].name].join(' / ');
    if (of < area(b) * 0.02) covered.push(name);
    else if (of && sum / of > COMPARE_LIMITS.layer) layers.push({ name, share: sum / of });
  }
  const share = count({ left: 0, top: 0, right: width, bottom: height }).sum / (width * height);
  layers.sort((a, b) => b.share - a.share);
  return { result: share > COMPARE_LIMITS.whole || layers.length ? 'differs' : 'agrees', share, layers, unchecked: [...hidden, ...covered], standIn: standIn.map(label), notes };
}
