// A frame as a 32-bit TARGA file, for mixers that take a stinger as a sequence of pictures.
//
// Uncompressed and stored from the bottom row up, the oldest form there is, because the mixers that
// ask for TARGA are the ones that read nothing newer: Panasonic's AV-HS410 refuses a compressed one.

import { readPixels } from './alpha.js';

/** `premultiplied`: the colours over black, as Photoshop writes them and as ATEM's "Pre Multiplied
 *  Key" expects. Otherwise the colours as they are, whatever the alpha. */
export function tga(png: Uint8Array, premultiplied: boolean): Buffer {
  const { width, height, rgba } = readPixels(png);
  const out = Buffer.alloc(18 + rgba.length);
  out[2] = 2;
  out.writeUInt16LE(width, 12);
  out.writeUInt16LE(height, 14);
  out[16] = 32;
  // Eight bits of alpha; the first row in the file is the bottom one.
  out[17] = 8;
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    let at = 18 + (height - 1 - y) * row;
    for (let from = y * row, end = from + row; from < end; from += 4, at += 4) {
      const alpha = rgba[from + 3];
      for (let c = 0; c < 3; c++) {
        const value = rgba[from + 2 - c];
        out[at + c] = premultiplied ? Math.round((value * alpha) / 255) : value;
      }
      out[at + 3] = alpha;
    }
  }
  return out;
}
