// `noacg picture <file> <dir>` - copy one picture into a graphic's `images/` folder and answer with
// the relative path to write in the sources.
//
// An agent's own image model saves its pictures outside the project (its home folder, usually).
// Copying one in by shell means leaving the project folder; this verb is the narrow way in: one
// file, only if its bytes are a picture, never over another file. A server held to a folder reads
// it from there or from a `--pictures-from` folder (folderGuard.ts).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { mustBeInside, pictureSource } from '../folderGuard.js';
import { EXIT_OK, refuseStray, UsageError, type Out, type ParsedArgs } from '../output.js';
import { MAX_SET_BYTES } from './save.js';

/** The studio's own ceilings for one graphic (src/validation/templateBench.ts): what its media may
 *  come to as data URLs, and how many files. Over either, `validate` refuses the package. */
export const PACKAGE_LIMITS = { mediaBytes: 12 * 1024 * 1024, files: 24 };

/** Media travels as base64, which adds a third. */
const asFile = (dataUrlBytes: number): number => Math.floor((dataUrlBytes * 3) / 4);
/** What one save leaves for pictures. The code and the two fonts every graphic carries take about
 *  0.3 MB of it (measured on a scaffolded graphic, whose 2.8 MB picture made 4.01 MB). */
const SAVE_PICTURES = asFile(MAX_SET_BYTES - 400_000);
const mb = (bytes: number): string => (bytes < 1e5 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** Whether a JPEG reaches its own end marker, segment by segment: the thumbnail inside a photo has
 *  one too, and a phone may write more after the picture. */
function jpegEnds(b: Buffer): boolean {
  for (let at = 2; at + 1 < b.length; ) {
    // Between segments, and through the coded picture, where FF is followed by 00 or a restart mark.
    const marker = b[at + 1];
    if (b[at] !== 0xff || marker === 0xff || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) at++;
    else if (marker === 0xd9) return true;
    else at += 2 + (at + 3 < b.length ? b.readUInt16BE(at + 2) : b.length);
  }
  return false;
}

/** Whether a GIF reaches its own end marker, block by block: the marker's byte is common inside them. */
function gifEnds(b: Buffer): boolean {
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + colours(b[10]);
  while (at < b.length && b[at] !== 0x3b) {
    if (b[at] === 0x21) at += 2;
    else if (b[at] === 0x2c) at += 11 + colours(b[at + 9]);
    else return false;
    // Its data: runs of a length and that many bytes, up to an empty one.
    while (b[at]) at += 1 + b[at];
    at++;
  }
  return at < b.length;
}

/** The type of a whole picture, read off its bytes, or null. The end counts as well as the start: a
 *  file still being written begins like a picture too. */
export function pictureType(b: Buffer): 'png' | 'jpg' | 'webp' | 'gif' | null {
  const ascii = (from: number, to: number) => b.toString('latin1', from, to);
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return b.includes('IEND\xaeB`\x82', 8, 'latin1') ? 'png' : null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return jpegEnds(b) ? 'jpg' : null;
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return b.length >= b.readUInt32LE(4) + 8 ? 'webp' : null;
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return gifEnds(b) ? 'gif' : null;
  return null;
}

/** A name that is safe in a URL, in CSS and on every file system, with the extension the bytes ask for. */
function safeStem(file: string): string {
  const stem = path.basename(file, path.extname(file)).normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 60);
  return stem || 'picture';
}

/** Write under the first free name; the same picture copied twice keeps its first name. */
async function writeUnderFreeName(images: string, stem: string, ext: string, bytes: Buffer): Promise<string> {
  for (let n = 1; ; n++) {
    const name = `${stem}${n === 1 ? '' : `-${n}`}.${ext}`;
    const target = path.join(images, name);
    await mustBeInside(target);
    // `wx` never replaces a file and never writes through a link.
    const made = await fs.open(target, 'wx').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'EEXIST') return null;
      throw e;
    });
    if (made) {
      try {
        await made.writeFile(bytes);
        await made.close();
        return name;
      } catch (e) {
        // A full disk, say: half a picture under a good name would travel in every save.
        await made.close().catch(() => undefined);
        await fs.rm(target, { force: true });
        throw e;
      }
    }
    const there = await fs.lstat(target);
    if (there.isFile() && there.size === bytes.length && bytes.equals(await fs.readFile(target))) return name;
  }
}

export interface AddedPicture {
  /** The path to write in the html, relative to the package folder. */
  path: string;
  bytes: number;
  /** All files under `images/` now: a save carries them all, used or not. */
  imagesBytes: number;
}

export async function addPicture(file: string, dir: string): Promise<AddedPicture> {
  const source = await pictureSource(file);
  const entries = await fs.readdir(dir).catch(() => null);
  if (!entries?.some((e) => /\.html$|\.ograf\.json$/i.test(e))) throw new UsageError(`${dir} is not a graphic's folder. Name the folder \`noacg scaffold\` made.`);
  const stat = await fs.stat(source).catch(() => null);
  if (!stat?.isFile()) throw new UsageError(`${file}: no such file.`);
  const most = asFile(PACKAGE_LIMITS.mediaBytes);
  if (stat.size > most) throw new UsageError(`${file} is ${mb(stat.size)}; the pictures and fonts of one graphic may come to ${mb(most)}. Make it smaller first.`);
  const bytes = await fs.readFile(source);
  const type = pictureType(bytes);
  if (!type) throw new UsageError(`${file} is not a whole PNG, JPEG, WebP or GIF picture.`);

  const images = path.join(dir, 'images');
  await mustBeInside(images);
  await fs.mkdir(images, { recursive: true });
  const name = await writeUnderFreeName(images, safeStem(file), type, bytes);
  const sizes = await Promise.all((await fs.readdir(images, { recursive: true })).map(async (f) => fs.lstat(path.join(images, f)).then((s) => (s.isFile() ? s.size : 0))));
  return { path: `images/${name}`, bytes: bytes.length, imagesBytes: sizes.reduce((a, b) => a + b, 0) };
}

export function describePicture(p: AddedPicture): string {
  return [
    `${p.path} (from css/template.css: ../${p.path})`,
    `${mb(p.bytes)}; images/ now holds ${mb(p.imagesBytes)}. One save carries about ${mb(SAVE_PICTURES)} of pictures, all its graphics together; one graphic holds at most ${mb(asFile(PACKAGE_LIMITS.mediaBytes))} in ${PACKAGE_LIMITS.files} files.`,
    ...(p.imagesBytes > SAVE_PICTURES ? ['Too large to save as it is: every file in images/ is saved, used or not. Add a smaller picture (JPEG or WebP where nothing is transparent) and delete the one it replaces.'] : []),
  ].join('\n');
}

export async function runPicture(args: ParsedArgs, out: Out): Promise<number> {
  const [verb, file, dir, ...stray] = args._;
  if (!file || !dir) throw new UsageError('Usage: noacg picture <file> <dir>');
  refuseStray(verb, stray, 'a picture and a package folder', 'noacg picture "./My picture.png" ./scorebug');
  const added = await addPicture(file, dir);
  out.result({ ok: true, ...added });
  out.say(describePicture(added));
  return EXIT_OK;
}
