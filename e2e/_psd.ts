// Photoshop files for the tests, written by ag-psd, the package that also reads them (src/assets/psd).
// Their pixels, the finished picture too, are drawn by the test's browser, apart from the code under
// test, so that what the converter gets wrong shows as a difference.

import type { Page } from '@playwright/test';
import { initializeCanvas, writePsdUint8Array, type Layer, type PixelData, type Psd } from 'ag-psd';

export const PSD_SIZE = { width: 960, height: 540 };

initializeCanvas(
  () => { throw new Error('no canvas in Node'); },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData,
);

/** One thing on the canvas: an outline (`out` cuts it), or a line of text in Inter. */
export type Ink = (
  | { d: string; fill?: string; rule?: 'nonzero' | 'evenodd'; alpha?: number; out?: boolean; line?: { color: string; width: number }; /** Only what of it is inside this. */ within?: Ink; /** Clipped to what is there already, which stays as see-through as it is. */ on?: true }
  | { text: string; x: number; y: number; size: number; weight?: number; fill?: string; align?: 'left' | 'center' | 'right' }
) & {
  /** Colours from one place to another, or out from a place as far as the other. */
  wash?: { from: [number, number]; to: [number, number]; round?: boolean; stops: Array<[number, string]> };
  /** Blurred by so much, faint, and moved: a shadow. */
  soft?: { by: number; alpha: number; dx: number; dy: number };
  /** Its edge alone, with round corners, this far to both sides. */
  edge?: number;
  /** Without what of it is inside this. */
  without?: Ink;
};

type Placed = { left: number; top: number; right: number; bottom: number; imageData: PixelData };

/** The pixels of `ink`, cut to what is drawn; `whole` leaves the canvas as it is. */
export async function paint(page: Page, ink: Ink[], { whole = false, size = PSD_SIZE } = {}): Promise<Placed> {
  const got = await page.evaluate(async ({ ink, whole, size }) => {
    const face = new FontFace('PsdInter', 'url(/fonts/inter.woff2)', { weight: '100 900' });
    if (![...document.fonts].some((f) => f.family === 'PsdInter')) document.fonts.add(await face.load());
    const sheet = () => Object.assign(document.createElement('canvas'), size).getContext('2d')!;
    const pen = sheet();
    const lay = (pen: CanvasRenderingContext2D, one: Ink): void => {
      if (one.soft || one.without) {
        const [whole, hole] = [sheet(), sheet()];
        lay(whole, { ...one, soft: undefined, without: undefined });
        if (one.without) { lay(hole, one.without); whole.globalCompositeOperation = 'destination-out'; whole.drawImage(hole.canvas, 0, 0); }
        pen.save();
        if (one.soft) { pen.filter = `blur(${one.soft.by}px)`; pen.globalAlpha = one.soft.alpha; }
        pen.drawImage(whole.canvas, one.soft?.dx ?? 0, one.soft?.dy ?? 0);
        pen.restore();
        return;
      }
      pen.fillStyle = one.fill ?? '#ffffff';
      if (one.wash) {
        const { from, to, round, stops } = one.wash;
        const made = round ? pen.createRadialGradient(...from, 0, ...from, Math.hypot(to[0] - from[0], to[1] - from[1])) : pen.createLinearGradient(...from, ...to);
        for (const [at, color] of stops) made.addColorStop(at, color);
        pen.fillStyle = made;
      }
      pen.strokeStyle = pen.fillStyle;
      pen.lineWidth = 2 * (one.edge ?? 0);
      pen.lineJoin = one.edge ? 'round' : 'miter';
      if ('text' in one) {
        pen.font = `${one.weight ?? 700} ${one.size}px PsdInter`;
        pen.textAlign = one.align ?? 'left';
        if (one.edge) pen.strokeText(one.text, one.x, one.y); else pen.fillText(one.text, one.x, one.y);
        return;
      }
      if (one.within) {
        const [whole, inside] = [sheet(), sheet()];
        lay(whole, { ...one, within: undefined });
        lay(inside, one.within);
        whole.globalCompositeOperation = 'destination-in';
        whole.drawImage(inside.canvas, 0, 0);
        pen.drawImage(whole.canvas, 0, 0);
        return;
      }
      pen.globalAlpha = one.alpha ?? 1;
      pen.globalCompositeOperation = one.out ? 'destination-out' : one.on ? 'source-atop' : 'source-over';
      if (one.edge) pen.stroke(new Path2D(one.d)); else pen.fill(new Path2D(one.d), one.rule ?? 'nonzero');
      if (one.line) { pen.strokeStyle = one.line.color; pen.lineWidth = one.line.width; pen.stroke(new Path2D(one.d)); }
      pen.globalAlpha = 1;
      pen.globalCompositeOperation = 'source-over';
    };
    for (const one of ink) lay(pen, one);
    const all = pen.getImageData(0, 0, size.width, size.height).data;
    let [left, top, right, bottom] = whole ? [0, 0, size.width, size.height] : [size.width, size.height, 0, 0];
    if (!whole) for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      if (!all[(y * size.width + x) * 4 + 3]) continue;
      left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1;
    }
    const cut = pen.getImageData(left, top, Math.max(1, right - left), Math.max(1, bottom - top)).data;
    let text = '';
    for (let i = 0; i < cut.length; i += 32768) text += String.fromCharCode(...cut.subarray(i, i + 32768));
    return { left, top, right, bottom, pixels: btoa(text) };
  }, { ink, whole, size });
  const { pixels, ...box } = got;
  return { ...box, imageData: { width: box.right - box.left, height: box.bottom - box.top, data: new Uint8ClampedArray(Buffer.from(pixels, 'base64')) } };
}

const rgb = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });

/** One straight-sided outline: its corners, what it does to those before it, or nothing when it goes on
 *  with the one before. */
export interface Outline { at: Array<[number, number]>; does?: 'combine' | 'subtract' | 'intersect' | 'exclude' }
export const box = (x: number, y: number, w: number, h: number): Array<[number, number]> => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
export const outlineOf = (at: Array<[number, number]>) => `M${at.map((p) => p.join(' ')).join('L')}Z`;

export const shape = (name: string, fill: string, outlines: Outline[], pixels: Partial<Placed>, more: Partial<Layer> = {}): Layer => ({
  name, ...pixels, ...more,
  vectorFill: { type: 'color', color: rgb(fill) },
  vectorMask: { paths: outlines.map(({ at, does }) => ({ open: false, fillRule: 'even-odd', ...(does ? { operation: does } : {}), knots: at.map(([x, y]) => ({ linked: true, points: [x, y, x, y, x, y] })) }) as never) },
});

export const text = (name: string, said: string, at: { x: number; y: number; size: number; fill: string; font?: string; align?: 'left' | 'center' | 'right' }, pixels: Partial<Placed>, more: Partial<Layer> = {}, style: object = {}): Layer => ({
  name, ...pixels, ...more,
  text: { text: said, transform: [1, 0, 0, 1, at.x, at.y], style: { font: { name: at.font ?? 'Inter-Bold' }, fontSize: at.size, fillColor: rgb(at.fill), autoLeading: true, ...style }, paragraphStyle: { justification: at.align ?? 'left' } },
});

export const psd = (children: Layer[], finished: Placed | null, more: Partial<Psd> = {}): Uint8Array =>
  writePsdUint8Array({ ...PSD_SIZE, children, ...(finished ? { imageData: finished.imageData } : {}), ...more }, { invalidateTextLayers: false });
