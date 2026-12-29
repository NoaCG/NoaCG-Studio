// What a Photoshop file may ask of the computer that reads it. The file comes from anyone, and a small
// one can claim any size, so everything here is judged before a pixel is opened. The package that reads
// it (ag-psd) has a memory limit of its own, which does not cover one layer opened at a time.

export const PSD_LIMITS = {
  fileBytes: 200 * 1024 * 1024,
  layers: 300,
  depth: 30,
  side: 8192,
  /** One layer or mask, opened. */
  bitmapBytes: 256 * 1024 * 1024,
  /** Everything opened, one after the other. */
  totalBytes: 1600 * 1024 * 1024,
  /** Of the drawing, which goes on to one graphic (src/validation/templateBench.ts holds 24 files and
   *  12 MiB as text; typefaces need a place too). */
  pictures: 20,
  /** Drawn masks on groups: each is drawn over the whole picture, and the comparison opens it. */
  groupMasks: 60,
  pictureBytes: 8 * 1024 * 1024,
} as const;

/** A refusal worded for the person who has the file. */
export class PsdRefusal extends Error {}

/** A name from the file, for a sentence: on one line, without control or direction characters, and short. */
export const plainName = (name: string) => [...name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim()].slice(0, 80).join('');

const mb = (bytes: number) => `${Math.ceil(bytes / 1024 / 1024)} MB`;

/** What one bitmap takes in memory: four values a pixel, in the file's depth, and the print colours
 *  beside the converted ones. */
export function openedBytes(size: { width: number; height: number }, bits: number, cmyk: boolean): number {
  return size.width * size.height * 4 * Math.max(1, bits / 8) * (cmyk ? 2.25 : 1);
}

export function judgeBitmap(name: string, what: string, bytes: number): void {
  if (bytes > PSD_LIMITS.bitmapBytes) {
    throw new PsdRefusal(`The ${what} "${plainName(name)}" needs ${mb(bytes)} of memory when opened; the limit is ${mb(PSD_LIMITS.bitmapBytes)}. Make it smaller in Photoshop and save again.`);
  }
}

export function judgeTotal(bytes: number): void {
  if (bytes > PSD_LIMITS.totalBytes) {
    throw new PsdRefusal(`The layers need ${mb(bytes)} of memory when opened; the limit is ${mb(PSD_LIMITS.totalBytes)}. Merge or delete layers, or make the picture smaller in Photoshop.`);
  }
}

const MODES: Record<number, string> = { 0: 'bitmap', 2: 'indexed colour', 7: 'multichannel', 8: 'duotone', 9: 'Lab' };

/** The first 26 bytes, before the package sees the file. */
export function judgeHeader(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = String.fromCharCode(...bytes.subarray(0, 4));
  const version = bytes.byteLength >= 26 ? view.getUint16(4) : 0;
  if (signature !== '8BPS' || (version !== 1 && version !== 2)) throw new PsdRefusal('This is not a Photoshop file (PSD or PSB).');
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  const mode = view.getUint16(24);
  if (MODES[mode]) throw new PsdRefusal(`This Photoshop file is in ${MODES[mode]} mode. Change it to RGB in Photoshop (Image, Mode, RGB Color) and save again.`);
  if (![1, 3, 4].includes(mode)) throw new PsdRefusal('This Photoshop file is in a colour mode that cannot be read. Change it to RGB in Photoshop and save again.');
  if (![8, 16, 32].includes(view.getUint16(22))) throw new PsdRefusal('This Photoshop file has a colour depth that cannot be read. Change it to 8 bits in Photoshop and save again.');
  if (!width || !height || width > 300_000 || height > 300_000) throw new PsdRefusal('This Photoshop file is broken: its size makes no sense.');
}

export function judgeSide(width: number, height: number, what: string): void {
  if (width > PSD_LIMITS.side || height > PSD_LIMITS.side) {
    throw new PsdRefusal(`The ${what} is ${width} x ${height} pixels; the limit is ${PSD_LIMITS.side} on a side. Make it smaller in Photoshop (a full HD show is 1920 x 1080).`);
  }
}
