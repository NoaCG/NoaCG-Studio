// `noacg picture <file> <dir>` - copy one picture into a graphic's `images/` folder and answer with
// the relative path to write in the sources.
//
// An agent's own image model saves its pictures outside the project (its home folder, usually).
// Copying one in by shell means leaving the project folder; this verb is the narrow way in: one
// file, only if its bytes are a picture, never over another file. A server held to a folder reads
// it from there or from a `--pictures-from` folder (folderGuard.ts).
//
// A large one is written as WebP: an image model answers with a PNG of 2 to 8 MB, so a handful of
// topics would fill the one graphic that shows them.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launchBrowser, withTimeout } from '../browser.js';
import { mustBeInside, pictureSource } from '../folderGuard.js';
import { EXIT_OK, refuseStray, UsageError, type Out, type ParsedArgs } from '../output.js';

/** The studio's own ceilings for one graphic (src/validation/templateBench.ts): what its media may
 *  come to as data URLs, and how many files. Over either, `validate` refuses the package. */
export const PACKAGE_LIMITS = { mediaBytes: 12 * 1024 * 1024, files: 24 };

/** The same ceiling as file bytes: a data URL is base64, which adds a third. */
const MOST = Math.floor((PACKAGE_LIMITS.mediaBytes * 3) / 4);
/** More than this is not opened to be made smaller. */
const READS = 60_000_000;
/** A picture below this stays as it is, to the byte. */
const LARGE = 500_000;
/** The shorter side of a 4K program. The longer one may be longer: a strip that scrolls is. */
const SHORTER = 2160;
/** An agent's program ends a call after 60 s. A picture that takes longer than this goes in as it is. */
const PATIENCE_MS = 20_000;
/** The first keeps a smooth sky smooth, which shows bands at 0.9. A picture with so much detail that it
 *  stays above FITS takes the second, where nobody sees them. */
const QUALITIES = [0.98, 0.9];
const FITS = 1_000_000;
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

/** Whether a PNG reaches its end chunk, chunk by chunk. */
function pngEnds(b: Buffer): boolean {
  // A length, a name, that many bytes and a checksum.
  for (let at = 8; at + 12 <= b.length; at += 12 + b.readUInt32BE(at)) if (b.toString('latin1', at + 4, at + 8) === 'IEND') return true;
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

/** Whether an AVIF holds all of its boxes: a length, a name and what is in it. */
function avifEnds(b: Buffer): boolean {
  let at = 0;
  // A length of 0 means up to the end of the file, and 1 that the real one follows, for files over 4 GB.
  while (at + 8 <= b.length) {
    const length = b.readUInt32BE(at);
    if (length === 0) return true;
    if (length < 8) return false;
    at += length;
  }
  return at === b.length;
}

/** The type of a whole picture, read off its bytes, or null. The end counts as well as the start: a
 *  file still being written begins like a picture too. */
export function pictureType(b: Buffer): 'png' | 'jpg' | 'webp' | 'gif' | 'avif' | null {
  const ascii = (from: number, to: number) => b.toString('latin1', from, to);
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return pngEnds(b) ? 'png' : null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return jpegEnds(b) ? 'jpg' : null;
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return b.length >= b.readUInt32LE(4) + 8 ? 'webp' : null;
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return gifEnds(b) ? 'gif' : null;
  if (/^ftypavi[fs]$/.test(ascii(4, 12))) return avifEnds(b) ? 'avif' : null;
  return null;
}

/** The same picture as WebP, transparency kept, or null when it cannot be made or saves nothing. An AVIF
 *  always becomes one: the package has no place for it, and older playout browsers cannot show it. */
async function asWebp(bytes: Buffer, type: string): Promise<{ webp: Buffer; scaledTo?: string } | null> {
  // An animated PNG or AVIF would keep only its first frame.
  if (!['png', 'jpg', 'avif'].includes(type) || (type === 'png' && bytes.includes('acTL')) || bytes.subarray(4, 12).equals(Buffer.from('ftypavis'))) return null;
  const context = await launchBrowser().then((b) => b.newContext({ offline: true, serviceWorkers: 'block' })).catch(() => null);
  if (!context) return null;
  try {
    const { made, scaledTo } = await withTimeout((async () => {
      const page = await context.newPage();
      return page.evaluate(async ({ src, shorter, qualities, fits, size }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const scale = Math.min(1, shorter / Math.min(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let made = '';
        for (const quality of qualities) if (!made || (made.length * 3) / 4 > Math.min(fits, size)) made = canvas.toDataURL('image/webp', quality);
        return { made, scaledTo: scale < 1 ? `${canvas.width} x ${canvas.height}` : undefined };
      }, { src: `data:image/${type === 'jpg' ? 'jpeg' : type};base64,${bytes.toString('base64')}`, shorter: SHORTER, qualities: QUALITIES, fits: FITS, size: bytes.length });
    })(), PATIENCE_MS, 'Making the picture smaller');
    // A browser that cannot write WebP answers with a PNG.
    const webp = made.startsWith('data:image/webp;base64,') ? Buffer.from(made.slice(made.indexOf(',') + 1), 'base64') : null;
    return webp && (type === 'avif' || webp.length < bytes.length) && pictureType(webp) ? { webp, scaledTo } : null;
  } catch {
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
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
  /** What the file held, when the graphic got it smaller. */
  madeFrom?: number;
  /** Its size in pixels, when it had more of them than a program can show. */
  scaledTo?: string;
  /** All files under `images/` now: they all count and are all saved, used or not. */
  imagesBytes: number;
  imagesFiles: number;
}

export async function addPicture(file: string, dir: string): Promise<AddedPicture> {
  const source = await pictureSource(file);
  const entries = await fs.readdir(dir).catch(() => null);
  if (!entries?.some((e) => /\.html$|\.ograf\.json$/i.test(e))) throw new UsageError(`${dir} is not a graphic's folder. Name the folder \`noacg scaffold\` made.`);
  const stat = await fs.stat(source).catch(() => null);
  if (!stat?.isFile()) throw new UsageError(`${file}: no such file.`);
  const tooLarge = () => new UsageError(`${file} is ${mb(stat.size)}; the pictures, fonts and video of one graphic may come to ${mb(MOST)}. Make it smaller first.`);
  if (stat.size > READS) throw tooLarge();
  const original = await fs.readFile(source);
  const kind = pictureType(original);
  if (!kind) throw new UsageError(`${file} is not a whole PNG, JPEG, WebP, GIF or AVIF picture. Save it as PNG first.`);
  const smaller = original.length > LARGE || kind === 'avif' ? await asWebp(original, kind) : null;
  if (kind === 'avif' && !smaller) throw new UsageError(`${file} is an AVIF picture that cannot be turned into WebP here. Save it as PNG first.`);
  const bytes = smaller?.webp ?? original;
  if (bytes.length > MOST) throw tooLarge();

  const images = path.join(dir, 'images');
  await mustBeInside(images);
  await fs.mkdir(images, { recursive: true });
  const name = await writeUnderFreeName(images, safeStem(file), smaller ? 'webp' : kind, bytes);
  const sizes = await Promise.all((await fs.readdir(images, { recursive: true })).map(async (f) => fs.lstat(path.join(images, f)).then((s) => (s.isFile() ? [s.size] : []))));
  const all = sizes.flat();
  return { path: `images/${name}`, bytes: bytes.length, ...(smaller && { madeFrom: original.length }), ...(smaller?.scaledTo && { scaledTo: smaller.scaledTo }), imagesBytes: all.reduce((a, b) => a + b, 0), imagesFiles: all.length };
}

export function describePicture(p: AddedPicture): string {
  return [
    `${p.path} (from css/template.css: ../${p.path})`,
    `${mb(p.bytes)}; images/ now holds ${mb(p.imagesBytes)}. The pictures, fonts and video of one graphic may come to ${mb(MOST)}, in ${PACKAGE_LIMITS.files} files.`,
    ...(p.madeFrom ? [`Written as WebP: the file was ${mb(p.madeFrom)}.${p.scaledTo ? ` It is ${p.scaledTo} pixels now.` : ''} In a picture field, "extension": "" lets SPX offer it.`] : []),
    ...(p.imagesBytes > MOST ? ['Too large as it is: every file in images/ counts, used or not, and validate refuses the graphic. Add a smaller picture and delete the one it replaces.'] : []),
    ...(p.imagesFiles > PACKAGE_LIMITS.files ? [`Too many files as it is: images/ alone holds ${p.imagesFiles}, and validate refuses the graphic. Delete the ones it does not use.`] : []),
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
