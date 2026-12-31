// Reads a ZIP from anywhere. Nothing of it is believed before it is looked at: every name first, and every
// file is counted while it unpacks. All of it can be used, or none.
import { promisify } from 'node:util';
import { constants, crc32, inflateRaw } from 'node:zlib';

const unpacked = promisify(inflateRaw);
export const LIMITS = { entries: 5000, bytes: 600e6, name: 240, deep: 16 };
export const OUTSIDE = 'This package names a file outside itself.';
const DAMAGED = 'This ZIP cannot be opened. It may be damaged.';
const TOO_LARGE = 'This ZIP is too large for one project.';
const LINK = 0o120000;
const KIND = 0o170000;

const quoted = (name) => JSON.stringify(name.length > 60 ? `${name.slice(0, 59)}…` : name);

/** Names that Windows cannot hold, or holds as another file: "CLAUDE.md::$DATA" and "CLAUDE.md." are CLAUDE.md there. */
export const NOT_ON_WINDOWS = /[<>:"|?*]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** The letters above 127 of the old computers, which many programs still write into a ZIP. */
const OLD = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
/** A name in a ZIP that does not say how it is written.
 *  @param {Uint8Array} bytes */
export function decoded(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return Array.from(bytes, (one) => (one < 128 ? String.fromCharCode(one) : OLD[one - 128])).join(''); }
}

/** The name in letters of today, which some programs put beside the old one, or null. */
function besides(name, more) {
  for (let at = 0; at + 4 <= more.length;) {
    const size = more.readUInt16LE(at + 2);
    if (more.readUInt16LE(at) === 0x7075 && size > 5 && at + 4 + size <= more.length && more.readUInt32LE(at + 5) === crc32(name)) return more.toString('utf8', at + 9, at + 4 + size);
    at += 4 + size;
  }
  return null;
}

/** What is wrong with a name, or null. */
function fault(name, { name: long, deep }) {
  const parts = name.replace(/\/$/, '').split('/');
  if (/^\/|^[a-z]:/i.test(name) || parts.includes('..')) return OUTSIDE;
  if (/\p{Cc}/u.test(name) || parts.some((part) => part === '' || NOT_ON_WINDOWS.test(part))) return `This ZIP holds a file with a name that cannot be used: ${quoted(name)}.`;
  if (name.length > long || parts.length > deep) return `This ZIP holds a file with a name that is too long: ${quoted(name)}.`;
  return null;
}

/** The list at the end of a ZIP names its files, and says where each one is.
 *  @returns {{ name: string, dir: boolean, link: boolean, how: number, sum: number, packed: number, size: number, at: number }[]} */
function listed(bytes, limits) {
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 22 - 0xffff) && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new Error(DAMAGED);
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  // A list that is somewhere else than it should be can hide another one. The largest numbers mean a form for
  // very large files, which this does not read.
  if (count === 0xffff || at === 0xffffffff) throw new Error(TOO_LARGE);
  if (at + bytes.readUInt32LE(end + 12) !== end) throw new Error(DAMAGED);
  if (count > limits.entries) throw new Error(TOO_LARGE);
  const all = [];
  while (at < end) {
    if (all.length === count || at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) throw new Error(DAMAGED);
    const [length, more, note] = [28, 30, 32].map((place) => bytes.readUInt16LE(at + place));
    const written = bytes.subarray(at + 46, at + 46 + length);
    const name = (bytes.readUInt16LE(at + 8) & 0x800 ? written.toString('utf8') : besides(written, bytes.subarray(at + 46 + length, at + 46 + length + more)) ?? decoded(written)).replaceAll('\\', '/');
    if (bytes.readUInt16LE(at + 8) & 1) throw new Error('This ZIP has a password. Unpack it, and pack it again without one.');
    all.push({
      name, dir: name.endsWith('/'), link: ((bytes.readUInt32LE(at + 38) >>> 16) & KIND) === LINK,
      how: bytes.readUInt16LE(at + 10), sum: bytes.readUInt32LE(at + 16), packed: bytes.readUInt32LE(at + 20), size: bytes.readUInt32LE(at + 24), at: bytes.readUInt32LE(at + 42),
    });
    at += 46 + length + more + note;
  }
  if (all.length !== count) throw new Error(DAMAGED);
  return all;
}

/** @param {Uint8Array} given
 *  @param {Partial<typeof LIMITS>} [limits]
 *  @returns {Promise<Map<string, Buffer>>} its files, by their names with "/" between the folders */
export async function readZip(given, limits = {}) {
  const most = { ...LIMITS, ...limits };
  const bytes = Buffer.from(given.buffer, given.byteOffset, given.byteLength);
  if (bytes.length > most.bytes) throw new Error(TOO_LARGE);
  const entries = listed(bytes, most);
  const known = new Set();
  for (const { name, link } of entries) {
    const wrong = fault(name, most) ?? (link ? `This ZIP holds a link instead of a file: ${quoted(name)}.` : null);
    if (wrong) throw new Error(wrong);
    // On most computers these are one file. Some letters are alike only as capitals.
    const same = name.replace(/\/$/, '').normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
    if (known.has(same)) throw new Error(`This ZIP holds ${quoted(name)} twice.`);
    known.add(same);
  }
  const files = new Map();
  let room = most.bytes;
  for (const { name, dir, how, sum, packed, size, at } of entries) {
    if (dir) continue;
    if (size > room) throw new Error(TOO_LARGE);
    if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== 0x04034b50) throw new Error(DAMAGED);
    const from = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
    const part = bytes.subarray(from, from + packed);
    if (part.length !== packed || ![0, 8].includes(how)) throw new Error(DAMAGED);
    let data;
    try {
      // It stops as soon as there is more than the list says.
      data = how === 0 ? Buffer.from(part) : await unpacked(part, { maxOutputLength: Math.max(1, size), finishFlush: constants.Z_FINISH });
    } catch { throw new Error(DAMAGED); }
    if (data.length !== size || crc32(data) !== sum) throw new Error(DAMAGED);
    room -= size;
    files.set(name, data);
  }
  return files;
}
