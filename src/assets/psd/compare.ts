// Is the graphic made of a Photoshop file the picture Photoshop drew? The converter's own list of what it
// lost is not enough: it once said "nothing" of a file whose logo was gone. So the graphic itself,
// settled and photographed on black and on white, is laid over the finished picture inside the file.

import type { Box, PsdNode, PsdRead } from './types';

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

/** `opacity` as it is seen, through all its groups. */
function leaves(nodes: PsdNode[], hidden = false, opacity = 1): Array<{ node: Leaf; hidden: boolean; opacity: number }> {
  return nodes.flatMap((n) => (n.kind === 'group' ? leaves(n.children, hidden || n.hidden, opacity * n.opacity) : [{ node: n, hidden: hidden || n.hidden, opacity: opacity * n.opacity }]));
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

export async function comparePsd(read: PsdRead, standIns: ReadonlySet<string>, shots: { black: Shot; white: Shot }): Promise<PsdComparison> {
  const all = leaves(read.nodes);
  const label = (n: Leaf) => [...read.report[n.report].path, n.name].join(' / ');
  const through = new Map(all.map((l) => [l.node, l.opacity]));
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
  for (const node of [...seen].reverse()) {
    const b = place(node.box);
    if (area(b) && !standIn.includes(node)) {
      const [x, y, w, h] = [b.left >> 1, b.top >> 1, Math.max(1, (b.right - b.left) >> 1), Math.max(1, (b.bottom - b.top) >> 1)];
      const lid = over.getImageData(x, y, w, h).data;
      const { sum, of } = count(b, (X, Y) => lid[(Math.min(h - 1, (Y >> 1) - y) * w + Math.min(w - 1, (X >> 1) - x)) * 4 + 3] < 250);
      if (of < area(b) * 0.02) covered.push(label(node));
      else {
        const share = sum / of;
        if (share > COMPARE_LIMITS.layer) layers.push({ name: label(node), share });
      }
    }
    over.globalAlpha = through.get(node) ?? 1;
    if (node.kind === 'picture') {
      const bitmap = await createImageBitmap(node.blob);
      over.drawImage(bitmap, node.box.left, node.box.top);
      bitmap.close();
    } else if (node.kind === 'shape' && node.cuts) {
      const own = context(over.canvas.width, over.canvas.height);
      own.scale(scale / 2, scale / 2);
      for (const c of node.cuts) {
        own.globalCompositeOperation = c.out ? 'destination-out' : 'source-over';
        own.fill(new Path2D(c.d), c.rule);
      }
      over.drawImage(own.canvas, 0, 0, over.canvas.width / (scale / 2), over.canvas.height / (scale / 2));
    } else if (node.kind === 'shape' && node.fill !== 'none') over.fill(new Path2D(node.d), node.rule);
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
