// Writes interop/font-lower-third/package/fonts/interop-block.ttf: an original TrueType font made
// for the interop matrix (matrix.json), so the embedded-font package ships no third party's font.
// Every printable ASCII character is one glyph, a box one em wide (space is blank, also one em),
// so a line of n characters at size s is exactly n*s pixels wide: a test can tell from a width
// alone whether this font drew the text or a fallback did.
//
//   node e2e/fixtures/ograf-library/interop/make-font.mjs
//
// The output is committed and pinned by hash in matrix.json; run this only to remake it.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const u16 = (v) => [(v >> 8) & 255, v & 255];
const i16 = (v) => u16(v & 0xffff);
const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const bytes = (...parts) => parts.flat(Infinity);

const EM = 1000;
const FAMILY = 'Interop Block';

const head = bytes(u32(0x00010000), u32(0x00010000), u32(0), u32(0x5f0f3cf5), u16(0x000b), u16(EM), u32(0), u32(0), u32(0), u32(0), i16(0), i16(0), i16(EM), i16(800), u16(0), u16(8), i16(2), i16(0), i16(0));
const hhea = bytes(u32(0x00010000), i16(800), i16(-200), i16(0), u16(EM), i16(0), i16(0), i16(EM), i16(1), i16(0), i16(0), i16(0), i16(0), i16(0), i16(0), i16(0), u16(3));
const maxp = bytes(u32(0x00010000), u16(3), u16(4), u16(1), u16(0), u16(0), u16(2), u16(0), u16(0), u16(0), u16(0), u16(0), u16(0), u16(0), u16(0));
// Glyphs: 0 .notdef (blank), 1 the box, 2 space (blank). All one em wide.
const hmtx = bytes(u16(EM), i16(0), u16(EM), i16(100), u16(EM), i16(0));
const box = bytes(i16(1), i16(100), i16(0), i16(900), i16(700), u16(3), u16(0), [1, 1, 1, 1], i16(100), i16(0), i16(800), i16(0), i16(0), i16(700), i16(0), i16(-700), [0, 0]);
const glyf = box;
const loca = bytes(u16(0), u16(0), u16(box.length / 2), u16(box.length / 2));
// cmap: one (3,1) format 4 subtable. Space maps by delta; 0x21-0x7E all map to the box by array.
const glyphIds = Array.from({ length: 0x7e - 0x21 + 1 }, () => 1);
const sub = bytes(u16(4), u16(16 + 6 * 4 + glyphIds.length * 2), u16(0), u16(6), u16(4), u16(1), u16(2), u16(0x20), u16(0x7e), u16(0xffff), u16(0), u16(0x20), u16(0x21), u16(0xffff), i16(2 - 0x20), i16(0), i16(1), u16(0), u16(4), u16(0), glyphIds.map(u16));
const cmap = bytes(u16(0), u16(1), u16(3), u16(1), u32(12), sub);
const os2 = bytes(
  u16(4), i16(EM), u16(400), u16(5), u16(0), i16(650), i16(700), i16(0), i16(140), i16(650), i16(700), i16(0), i16(480), i16(50), i16(250), i16(0),
  Array(10).fill(0), u32(1), u32(0), u32(0), u32(0), [...'NOAC'].map((c) => c.charCodeAt(0)), u16(0x0040), u16(0x20), u16(0x7e),
  i16(800), i16(-200), i16(0), u16(800), u16(200), u32(1), u32(0), i16(700), i16(700), u16(0), u16(0x20), u16(1),
);
const post = bytes(u32(0x00030000), u32(0), i16(-100), i16(50), u32(1), u32(0), u32(0), u32(0), u32(0));
const names = [[1, FAMILY], [2, 'Regular'], [3, `${FAMILY} Regular 1.0`], [4, `${FAMILY} Regular`], [6, 'InteropBlock-Regular']];
const utf16 = (s) => [...s].flatMap((c) => u16(c.charCodeAt(0)));
let strOff = 0;
const recs = [];
const strs = [];
for (const [id, s] of names) {
  const b = utf16(s);
  recs.push(u16(3), u16(1), u16(0x409), u16(id), u16(b.length), u16(strOff));
  strs.push(b);
  strOff += b.length;
}
const name = bytes(u16(0), u16(names.length), u16(6 + names.length * 12), recs, strs);

const tables = { 'OS/2': os2, cmap, glyf, head, hhea, hmtx, loca, maxp, name, post };
const tags = Object.keys(tables).sort();
const checksum = (b) => {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0;
  return sum;
};
const n = tags.length;
const pow = 2 ** Math.floor(Math.log2(n));
const dir = bytes(u32(0x00010000), u16(n), u16(pow * 16), u16(Math.log2(pow)), u16(n * 16 - pow * 16));
let offset = 12 + n * 16;
const records = [];
const body = [];
for (const tag of tags) {
  const t = tables[tag];
  records.push([...tag].map((c) => c.charCodeAt(0)), u32(checksum(t)), u32(offset), u32(t.length));
  const padded = [...t, ...Array((4 - (t.length % 4)) % 4).fill(0)];
  body.push(padded);
  offset += padded.length;
}
const font = Uint8Array.from(bytes(dir, records, body));
// head.checkSumAdjustment, over the whole font with it at zero.
const headAt = 12 + n * 16 + tags.slice(0, tags.indexOf('head')).reduce((a, t) => a + Math.ceil(tables[t].length / 4) * 4, 0);
font.set(u32((0xb1b0afba - checksum(font)) >>> 0), headAt + 8);
writeFileSync(fileURLToPath(new URL('font-lower-third/package/fonts/interop-block.ttf', import.meta.url)), font);
