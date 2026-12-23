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
const mb = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;

/** The type of a whole picture, read off its bytes, or null. The end counts as well as the start: a
 *  file still being written begins like a picture too. */
export function pictureType(b: Buffer): 'png' | 'jpg' | 'webp' | 'gif' | null {
  const ascii = (from: number, to: number) => b.toString('latin1', from, to);
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return b.includes('IEND', 8, 'latin1') ? 'png' : null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return b.lastIndexOf(Buffer.from([0xff, 0xd9])) > 2 ? 'jpg' : null;
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return b.length >= b.readUInt32LE(4) + 8 ? 'webp' : null;
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return b.lastIndexOf(0x3b) > 6 ? 'gif' : null;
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
    const taken = await fs.writeFile(target, bytes, { flag: 'wx' }).then(() => false, (e: NodeJS.ErrnoException) => {
      if (e.code === 'EEXIST') return true;
      throw e;
    });
    if (!taken) return name;
    const there = await fs.lstat(target);
    if (there.isFile() && there.size === bytes.length && bytes.equals(await fs.readFile(target))) return name;
  }
}

export interface AddedPicture {
  /** The path to write in the html, relative to the package folder. */
  path: string;
  bytes: number;
  /** All files in `images/` now. */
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
  const sizes = await Promise.all((await fs.readdir(images)).map(async (f) => fs.lstat(path.join(images, f)).then((s) => (s.isFile() ? s.size : 0))));
  return { path: `images/${name}`, bytes: bytes.length, imagesBytes: sizes.reduce((a, b) => a + b, 0) };
}

export function describePicture(p: AddedPicture): string {
  return [
    `${p.path} (from css/template.css: ../${p.path})`,
    `${mb(p.bytes)}; images/ now holds ${mb(p.imagesBytes)}. One save carries about ${mb(SAVE_PICTURES)} of pictures, all its graphics together; one graphic holds at most ${mb(asFile(PACKAGE_LIMITS.mediaBytes))} in ${PACKAGE_LIMITS.files} files.`,
    ...(p.imagesBytes > SAVE_PICTURES ? ['Too large to save as it is: use a smaller picture, as JPEG or WebP where nothing is transparent.'] : []),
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
