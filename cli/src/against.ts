// `noacg screenshot --against <picture>` - the frame beside the picture it was made from: the same
// size, one above the other, and where the two differ most. An eye finds them alike long before a
// bar is as long as it was drawn.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launchBrowser } from './browser.js';
import { mustBeInside } from './folderGuard.js';
import { UsageError } from './output.js';
import { mimeTypeOf } from './screenshot.js';

const PICTURES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml' };

export interface Against {
  /** The whole frame was compared, each pixel in its place; otherwise only what is drawn. */
  wholeFrame: boolean;
  /** What is drawn in the frame, in its px. */
  box: { x: number; y: number; width: number; height: number };
  /** Our px for one px of the picture, across and down. */
  scale: { x: number; y: number };
  /** The picture is see-through somewhere. */
  seeThrough: boolean;
  /** The share of the drawn pixels that differ clearly. */
  share: number;
  /** Where most of them are, in px of the frame, the largest first. */
  places: Array<{ x: number; y: number; width: number; height: number }>;
}

/** The file named to compare with, read before a browser starts. */
export async function readPicture(named: string, arg = '--against'): Promise<string> {
  const file = named.trim();
  const type = PICTURES[path.extname(file).toLowerCase()];
  if (!type) throw new UsageError(`${arg} takes a picture (${Object.keys(PICTURES).join(', ')}); got "${file}".`);
  await mustBeInside(file);
  const bytes = await fs.readFile(path.resolve(file)).catch(() => null);
  if (!bytes) throw new UsageError(`${arg}: no picture at ${path.resolve(file)}.`);
  return `data:${type};base64,${bytes.toString('base64')}`;
}

/** @param frame the graphic's frame with nothing behind it */
export async function compareWith(frame: Uint8Array, picture: string): Promise<{ result: Against; image: Uint8Array }> {
  const context = await (await launchBrowser()).newContext();
  try {
    const page = await context.newPage();
    await context.route('**/*', (route) => route.abort('blockedbyclient'));
    const made = await page.evaluate(
      async ({ frame, picture }) => {
        type Box = { x: number; y: number; width: number; height: number };
        const load = async (src: string) => {
          const img = new Image();
          img.src = src;
          await img.decode().catch(() => { throw new Error('UNREADABLE'); });
          return img;
        };
        const canvas = (width: number, height: number) => {
          const c = document.createElement('canvas');
          [c.width, c.height] = [width, height];
          return { c, g: c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D };
        };
        const drawn = (g: CanvasRenderingContext2D, width: number, height: number): { box: Box | null; seeThrough: boolean } => {
          const { data } = g.getImageData(0, 0, width, height);
          let [l, t, r, b, clear] = [width, height, -1, -1, 0];
          for (let y = 0, i = 3; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
            if (data[i] < 250) clear++;
            if (data[i] <= 8) continue;
            if (x < l) l = x;
            if (x > r) r = x;
            if (y < t) t = y;
            if (y > b) b = y;
          }
          return { box: r < 0 ? null : { x: l, y: t, width: r - l + 1, height: b - t + 1 }, seeThrough: clear > 0 };
        };
        const [ours, theirs] = await Promise.all([load(frame), load(picture)]);
        const W = ours.naturalWidth, H = ours.naturalHeight;
        const mine = canvas(W, H);
        mine.g.drawImage(ours, 0, 0);
        const own = drawn(mine.g, W, H).box;
        if (!own) throw new Error('EMPTY');
        // An 8K picture is measured at a size that a canvas and this loop take easily.
        const w = theirs.naturalWidth || W, h = theirs.naturalHeight || H;
        const small = Math.min(1, 1920 / Math.max(w, h));
        const seen = canvas(Math.max(1, Math.round(w * small)), Math.max(1, Math.round(h * small)));
        seen.g.drawImage(theirs, 0, 0, seen.c.width, seen.c.height);
        const they = drawn(seen.g, seen.c.width, seen.c.height);
        if (!they.box) throw new Error('BLANK');
        const wholeFrame = w >= Math.min(W / 1.5, W > H ? 1280 : 720) && Math.abs((w * H) / (h * W) - 1) < 0.005;
        const from: Box = wholeFrame ? { x: 0, y: 0, width: w, height: h } : { x: they.box.x / small, y: they.box.y / small, width: they.box.width / small, height: they.box.height / small };
        const to: Box = wholeFrame ? { x: 0, y: 0, width: W, height: H } : own;

        // Both over the same quiet ground, the picture brought to the frame's size.
        const over = (paint: (g: CanvasRenderingContext2D) => void) => {
          const one = canvas(to.width, to.height);
          one.g.imageSmoothingQuality = 'high';
          paint(one.g);
          const { data } = one.g.getImageData(0, 0, to.width, to.height);
          one.g.globalCompositeOperation = 'destination-over';
          one.g.fillStyle = '#556476';
          one.g.fillRect(0, 0, to.width, to.height);
          return { ...one, own: data };
        };
        const a = over((g) => g.drawImage(theirs, from.x, from.y, from.width, from.height, 0, 0, to.width, to.height));
        const b = over((g) => g.drawImage(ours, -to.x, -to.y));
        const [p, q] = [a, b].map(({ g }) => g.getImageData(0, 0, to.width, to.height).data);
        const cell = Math.max(8, Math.round(Math.max(to.width, to.height) / 60));
        const cols = Math.ceil(to.width / cell), rows = Math.ceil(to.height / cell);
        const counts = new Uint32Array(cols * rows);
        let [changed, painted] = [0, 0];
        for (let y = 0, i = 0; y < to.height; y++) for (let x = 0; x < to.width; x++, i += 4) {
          if (a.own[i + 3] > 8 || b.own[i + 3] > 8) painted++;
          if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) <= 32) continue;
          changed++;
          counts[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
        }
        // Cells side by side that differ in more than a letter's edge are one place.
        const open = new Set<number>();
        counts.forEach((n, i) => { if (n > cell * cell * 0.25) open.add(i); });
        const places: Array<Box & { weight: number }> = [];
        for (const start of [...open]) {
          if (!open.delete(start)) continue;
          const group = [start];
          for (let k = 0; k < group.length; k++) {
            const cx = group[k] % cols, cy = Math.floor(group[k] / cols);
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const n = (cy + dy) * cols + cx + dx;
              if (cx + dx >= 0 && cx + dx < cols && open.delete(n)) group.push(n);
            }
          }
          const xs = group.map((n) => n % cols), ys = group.map((n) => Math.floor(n / cols));
          const x = Math.min(...xs) * cell, y = Math.min(...ys) * cell;
          places.push({ x: to.x + x, y: to.y + y, width: Math.min(to.width, (Math.max(...xs) + 1) * cell) - x, height: Math.min(to.height, (Math.max(...ys) + 1) * cell) - y, weight: group.reduce((sum, n) => sum + counts[n], 0) });
        }
        places.sort((m, n) => n.weight - m.weight);

        const head = 26;
        const sheet = canvas(to.width, 2 * (to.height + head));
        sheet.g.fillStyle = '#111';
        sheet.g.fillRect(0, 0, sheet.c.width, sheet.c.height);
        sheet.g.font = '16px sans-serif';
        [['The picture', a], ['The graphic', b]].forEach(([name, one], i) => {
          const top = i * (to.height + head);
          sheet.g.fillStyle = '#fff';
          sheet.g.fillText(name as string, 4, top + 18);
          sheet.g.drawImage((one as typeof a).c, 0, top + head);
        });
        sheet.g.strokeStyle = '#ff2bd6';
        sheet.g.lineWidth = 2;
        for (const one of places.slice(0, 5)) sheet.g.strokeRect(one.x - to.x + 1, to.height + 2 * head + one.y - to.y + 1, one.width - 2, one.height - 2);
        return {
          result: { wholeFrame, box: own, scale: { x: to.width / from.width, y: to.height / from.height }, seeThrough: they.seeThrough, share: changed / painted, places: places.slice(0, 5).map(({ x, y, width, height }) => ({ x, y, width, height })) },
          png: sheet.c.toDataURL('image/png'),
        };
      },
      { frame: `data:${mimeTypeOf(frame)};base64,${Buffer.from(frame).toString('base64')}`, picture },
    ).catch((error: Error) => {
      if (/UNREADABLE/.test(error.message)) throw new UsageError('The picture to compare with cannot be read.');
      if (/BLANK/.test(error.message)) throw new UsageError('The picture to compare with shows nothing: it is see-through everywhere.');
      if (/EMPTY/.test(error.message)) throw new UsageError('The graphic shows nothing in this frame, so there is nothing to compare.');
      throw error;
    });
    return { result: made.result, image: Buffer.from(made.png.slice(made.png.indexOf(',') + 1), 'base64') };
  } finally {
    await context.close();
  }
}

const percent = (share: number) => (share < 0.001 ? 'under 0.1 %' : `${(share * 100).toFixed(1)} %`);

export function describeAgainst({ wholeFrame, box, scale, seeThrough, share, places }: Against): string[] {
  return [
    `Against the picture: ${percent(share)} of the pixels differ clearly${places.length ? `, most at ${places.map((p) => `x ${p.x} to ${p.x + p.width}, y ${p.y} to ${p.y + p.height}`).join('; ')} (framed in the lower picture)` : ', and no place stands out'}.`,
    wholeFrame
      ? 'The picture is a whole frame, so each part was compared in its place.'
      : `The graphic covers x ${box.x} to ${box.x + box.width}, y ${box.y} to ${box.y + box.height}, which is ${(scale.x * 100).toFixed(0)} % of the picture's size in px.`,
    ...(Math.abs(scale.x / scale.y - 1) > 0.02 ? [`Its shape is another one: ${(scale.x * 100).toFixed(0)} % across and ${(scale.y * 100).toFixed(0)} % down.`] : []),
    ...(seeThrough ? [] : ['The picture is see-through nowhere. What is only its ground counts as a difference here; leave it out of the graphic.']),
    'Letters in another typeface always differ a little. Shapes, lengths, colours and places should not.',
  ];
}
