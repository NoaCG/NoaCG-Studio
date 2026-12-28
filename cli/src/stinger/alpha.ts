// One drawn frame, read for what a stinger must prove: how much of the picture it covers.
//
// The browser hands every frame over as a PNG, and that PNG is what the movie holds, so nothing is
// re-encoded. Only the alpha channel is decoded here: PNG filters each channel on its own.
// The limits are those of scripts/lib/stingerAlpha.mjs, which judges bought stingers with ffmpeg.

import { deflateSync, inflateSync } from 'node:zlib';

/** Alpha at or above this is opaque, at or below CLEAR is empty. */
const OPAQUE = 254;
const CLEAR = 1;
/** A soft hairline on the outer edge of the picture is not seen on air; the same inside it is a hole. */
const BORDER_PX = 2;

export interface FrameAlpha {
  /** Nothing is drawn. */
  clear: boolean;
  /** The picture behind cannot be seen: every pixel opaque, but for a hairline on the outer edge. */
  covered: boolean;
  /** Share of opaque pixels. */
  opaque: number;
  /** The weakest alpha anywhere inside that edge, 0 to 1. */
  weakest: number;
  /** The box around the see-through pixels inside the border, when nearly all is covered. */
  hole: { x: number; y: number; width: number; height: number } | null;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Png {
  width: number;
  height: number;
  channels: 3 | 4;
  /** Filtered rows, each led by its filter byte. */
  rows: Buffer;
}

function readPng(bytes: Uint8Array): Png {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!b.subarray(0, 8).equals(SIGNATURE)) throw new Error('The browser did not return a PNG frame.');
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  const [depth, colour, , , interlace] = b.subarray(24, 29);
  if (depth !== 8 || interlace || (colour !== 2 && colour !== 6)) throw new Error(`The browser returned an unexpected kind of PNG (depth ${depth}, colour type ${colour}).`);
  const data: Buffer[] = [];
  for (let at = 8; at + 8 <= b.length; ) {
    const length = b.readUInt32BE(at);
    if (b.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(b.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  return { width, height, channels: colour === 6 ? 4 : 3, rows: inflateSync(Buffer.concat(data)) };
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** The alpha channel alone, one byte per pixel. */
function alphaPlane({ width, height, rows }: Png): Uint8Array {
  const plane = new Uint8Array(width * height);
  const stride = width * 4 + 1;
  for (let y = 0; y < height; y++) {
    const filter = rows[y * stride];
    const row = y * width;
    for (let x = 0, at = y * stride + 4; x < width; x++, at += 4) {
      const left = x ? plane[row + x - 1] : 0;
      const up = y ? plane[row + x - width] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) guess = paeth(left, up, x && y ? plane[row + x - width - 1] : 0);
      plane[row + x] = rows[at] + guess;
    }
  }
  return plane;
}

function measure(plane: Uint8Array, width: number, height: number): FrameAlpha {
  let opaque = 0;
  let clear = 0;
  for (const v of plane) {
    if (v >= OPAQUE) opaque++;
    else if (v <= CLEAR) clear++;
  }
  const share = opaque / plane.length;
  let weakest = 255;
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = BORDER_PX; y < height - BORDER_PX; y++) {
    for (let x = BORDER_PX; x < width - BORDER_PX; x++) {
      const v = plane[y * width + x];
      if (v < weakest) weakest = v;
      if (share <= 0.99 || v >= OPAQUE) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  const hole = x1 >= 0 ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } : null;
  return { clear: clear === plane.length, covered: share > 0.99 && !hole, opaque: share, weakest: weakest / 255, hole };
}

/** Every pixel as red, green, blue and alpha, for the formats that hold no PNG. */
export function readPixels(bytes: Uint8Array): { width: number; height: number; rgba: Buffer } {
  const { width, height, channels, rows } = readPng(bytes);
  if (channels !== 4) throw new Error('A stinger frame has an alpha channel.');
  const row = width * 4;
  const rgba = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (row + 1)];
    const from = y * (row + 1) + 1;
    const to = y * row;
    for (let i = 0; i < row; i++) {
      const left = i >= 4 ? rgba[to + i - 4] : 0;
      const up = y ? rgba[to + i - row] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) guess = paeth(left, up, i >= 4 && y ? rgba[to + i - row - 4] : 0);
      rgba[to + i] = rows[from + i] + guess;
    }
  }
  return { width, height, rgba };
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
/** Node's own is newer than the oldest Node the CLI runs on. */
const crc32 = (b: Buffer): number => {
  let c = 0xffffffff;
  for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}

/** `rows`: filtered, eight bits of red, green, blue and alpha a pixel. */
function writePng(width: number, height: number, rows: Buffer): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** A frame at a third of its size, each pixel the mean of nine. A design drawn at 1280x720 has its
 *  panels meet between two pixels, and the live picture shows through that seam; three times larger,
 *  the seams fall on whole pixels. */
export function third(bytes: Uint8Array): Buffer {
  const from = readPixels(bytes);
  const [width, height] = [from.width / 3, from.height / 3];
  const out = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0, at = 0; y < height; y++) {
    out[at++] = 0;
    for (let x = 0; x < width; x++, at += 4) {
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let dy = 0; dy < 3; dy++) {
        for (let p = ((y * 3 + dy) * from.width + x * 3) * 4, end = p + 12; p < end; p += 4) {
          const alpha = from.rgba[p + 3];
          r += from.rgba[p] * alpha;
          g += from.rgba[p + 1] * alpha;
          b += from.rgba[p + 2] * alpha;
          a += alpha;
        }
      }
      if (a) out.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / 9)], at);
    }
  }
  return writePng(width, height, out);
}

/** The same picture with a full alpha channel. Every colour byte stays as filtered; the alpha of a
 *  covered picture is 255 throughout, and only its first row and column differ from the guess. */
function withAlpha({ width, height, rows }: Png): Buffer {
  const from = width * 3 + 1;
  const to = width * 4 + 1;
  const out = Buffer.alloc(to * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * from];
    out[y * to] = filter;
    for (let x = 0; x < width; x++) {
      const at = y * to + 1 + x * 4;
      rows.copy(out, at, y * from + 1 + x * 3, y * from + 4 + x * 3);
      const left = x ? 255 : 0;
      const up = y ? 255 : 0;
      const guess = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, x && y ? 255 : 0) : 0;
      out[at + 3] = 255 - guess;
    }
  }
  return writePng(width, height, out);
}

/** Read a frame, and return it ready for the movie. The browser drops the alpha channel of a frame
 *  with nothing see-through, and a player that meets another kind of picture half way through a
 *  file stops or restarts its decoder there: exactly on the frames that hide the cut. */
export function readFrame(bytes: Uint8Array): { png: Buffer; alpha: FrameAlpha } {
  const png = readPng(bytes);
  if (png.channels === 3) return { png: withAlpha(png), alpha: { clear: false, covered: true, opaque: 1, weakest: 1, hole: null } };
  return { png: Buffer.from(bytes), alpha: measure(alphaPlane(png), png.width, png.height) };
}
