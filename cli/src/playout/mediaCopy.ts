// A SERVER FILE COPIED TO A CASPARCG-SAFE NAME (issue #2798). CasparCG fails on file names with
// spaces or letters outside plain ASCII, and the playout picker names a safe one. The Bridge can
// read the server's files through the linked media folder, so on request it writes a copy under
// the safe name beside the file, and the picker lists the new name.
//
// A COPY, never a rename and never a delete: other productions and running cues still name the old
// file. The rules that keep it safe:
//
//   - the new name is a plain file name (ASCII letters, digits, `_`, `-`, `.`), never a path, and
//     never a name Windows reserves; the file keeps its own extension;
//   - nothing is ever overwritten: the copy is refused when any file beside it has that name,
//     ignoring letter case and extension, since CasparCG lists `CLIP` for `clip.mov` and `CLIP.wav`;
//   - the folder it lands in must lie inside the share once links are resolved;
//   - the bytes go to a temporary name first and appear under the new name only when complete, so
//     the server never lists half a file; a failed or interrupted copy removes only its own file;
//   - the source must not change while it is read.
//
// One copy runs at a time: it loads the playout computer's disk while it plays out.

import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { MediaCopyProblem, MediaCopyReply } from './protocol.js';
import { MediaFileError, unchanged, type ResolvedFile } from './audio/mediaFiles.js';

export class MediaCopyError extends Error {
  constructor(readonly code: MediaCopyProblem, message: string) {
    super(message);
  }
}

const SAFE_LEAF = /^[A-Za-z0-9_-](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
/** The suffix of a copy still being written. */
export const PART_SUFFIX = '.noacg-part';
/** A copy still being written: a name that holds no media extension and is never the new name,
 *  so the server never lists it as the clip, and an interrupted copy's part is found again. */
export const partName = (to: string) => `.noacg-copy-${to}${PART_SUFFIX}`;

/** Whether `to` may be a new file's name: one plain name, no folder, nothing Windows refuses. */
export function safeCopyName(to: string): boolean {
  return SAFE_LEAF.test(to) && !to.includes('..') && !RESERVED.test(to.split('.')[0]);
}

const lower = (s: string) => s.toLocaleLowerCase('en-US');
const stem = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
};

function writeProblem(e: unknown, dir: string): MediaCopyError {
  if (e instanceof MediaCopyError) return e;
  const code = (e as NodeJS.ErrnoException | undefined)?.code ?? '';
  if (code === 'EEXIST') return new MediaCopyError('exists', `Another file of that name appeared in ${dir} while copying. Refresh the list and choose again.`);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return new MediaCopyError('write-denied', `Windows refused this user writing to ${dir}. Sign in to the share as a user who may change it, then try again.`);
  if (code === 'ENOSPC') return new MediaCopyError('no-space', `The disk holding ${dir} is full. Free some space, then try again.`);
  return new MediaCopyError('failed', `The copy in ${dir} failed: ${(e as Error)?.message ?? String(e)}`);
}

export interface CopyOptions {
  onProgress?: (fraction: number) => void;
  /** Bytes read at a time; a test makes it small. */
  chunk?: number;
}

/**
 * Copy `source` (found in `folder` by resolveMediaFile) to `to` plus its own extension in the same
 * folder. Answers the new file's path, or throws a MediaCopyError saying why not.
 */
export async function copyMediaFile(folder: string, source: ResolvedFile, to: string, opts: CopyOptions = {}): Promise<string> {
  if (!safeCopyName(to)) throw new MediaCopyError('unsafe-name', `"${to}" cannot be a file name here. Use plain letters, digits, _ and -.`);
  const dir = path.dirname(source.file);
  const real = async (p: string) => fs.realpath(p).catch(() => path.resolve(p));
  const rel = path.relative(await real(folder), await real(dir));
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new MediaCopyError('outside', `${dir} leads outside ${folder}. Nothing was copied.`);
  const target = path.join(dir, to + path.extname(source.file));
  const part = path.join(dir, partName(to));
  const taken = async () => {
    const names = await fs.readdir(dir).catch((e) => {
      throw new MediaCopyError('access-denied', `NoaCG Bridge could not read ${dir}: ${(e as Error).message}. Check that this Windows user may open the share.`);
    });
    const clash = names.find((n) => !n.endsWith(PART_SUFFIX) && (lower(stem(n)) === lower(to) || lower(n) === lower(to)));
    if (clash) throw new MediaCopyError('exists', `${clash} is already in ${dir}, so nothing was copied. Refresh the list: the server may list it.`);
  };
  await taken();

  let wrote = false;
  try {
    // A part left by an interrupted copy is this Bridge's own file: it is written over.
    const out = createWriteStream(part, { flags: 'w' });
    out.on('open', () => { wrote = true; });
    let done = 0;
    let told = -1;
    const count = new Transform({
      transform(piece: Buffer, _enc, next) {
        done += piece.length;
        const fraction = source.bytes ? Math.min(1, done / source.bytes) : 1;
        if (fraction - told >= 0.01 || fraction === 1) {
          told = fraction;
          opts.onProgress?.(fraction);
        }
        next(null, piece);
      },
    });
    await pipeline(createReadStream(source.file, opts.chunk ? { highWaterMark: opts.chunk } : {}), count, out);
    if (!(await unchanged(source))) throw new MediaCopyError('changed', `${path.basename(source.file)} changed while it was copied. Nothing was kept: try again once it is finished.`);
    const written = await fs.stat(part);
    if (written.size !== source.bytes) throw new MediaCopyError('failed', `The copy of ${path.basename(source.file)} came out ${written.size} bytes, not ${source.bytes}. Nothing was kept.`);
    await taken();
    // The finished copy takes its name. A link never replaces a file; where the share cannot link,
    // the name was checked free just above and the rename is of this Bridge's own file.
    let linked = false;
    try {
      await fs.link(part, target);
      linked = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e;
      await fs.rename(part, target);
    }
    // Once linked the copy is whole under its name; the part goes when nothing holds it open.
    if (linked) await fs.unlink(part).catch(() => {});
    wrote = false;
    opts.onProgress?.(1);
    return target;
  } catch (e) {
    if (wrote) await fs.unlink(part).catch(() => {});
    throw e instanceof MediaFileError ? new MediaCopyError(e.code, e.message) : writeProblem(e, dir);
  }
}

/** How long a finished copy waits for the page to collect it. */
const KEEP_MS = 10 * 60_000;

export interface CopyPlan {
  folder: string;
  source: ResolvedFile;
  to: string;
}

export interface MediaCopyDeps {
  /** The new file's name as the server lists it once it does, or undefined. */
  listed: (to: string) => Promise<string | undefined>;
  /** How long to wait for the server to list the new file, and how often to ask. */
  listWaitMs?: number;
  listEveryMs?: number;
  copy?: typeof copyMediaFile;
}

interface Copy {
  reply: MediaCopyReply;
  finishedAt?: number;
}

/** The Bridge's copies, one at a time, each read by its id while it runs. */
export class MediaCopies {
  private readonly copies = new Map<string, Copy>();
  private queue: Promise<void> = Promise.resolve();

  /** `prepare` finds the file when the copy's turn comes. */
  start(prepare: () => Promise<CopyPlan>, deps: MediaCopyDeps): MediaCopyReply {
    const now = Date.now();
    for (const [id, c] of this.copies) if (c.finishedAt && now - c.finishedAt > KEEP_MS) this.copies.delete(id);
    const copy: Copy = { reply: { ok: true, id: randomUUID(), state: 'running', progress: 0 } };
    this.copies.set(copy.reply.id, copy);
    this.queue = this.queue.then(() => this.run(copy, prepare, deps));
    return { ...copy.reply };
  }

  get(id: string): MediaCopyReply | undefined {
    const c = this.copies.get(id);
    return c ? { ...c.reply } : undefined;
  }

  /** Resolves once every copy asked for so far has finished. */
  idle(): Promise<void> {
    return this.queue;
  }

  private async run(copy: Copy, prepare: () => Promise<CopyPlan>, deps: MediaCopyDeps): Promise<void> {
    try {
      const plan = await prepare();
      await (deps.copy ?? copyMediaFile)(plan.folder, plan.source, plan.to, { onProgress: (f) => { copy.reply.progress = f; } });
      // The page refreshes its list next, so the copy is done once the server lists it, or after
      // a few seconds without (its media scanner is behind, and the page says so).
      const until = Date.now() + (deps.listWaitMs ?? 10_000);
      let name: string | undefined;
      for (;;) {
        name = await deps.listed(plan.to).catch(() => undefined);
        if (name || Date.now() >= until) break;
        await new Promise((r) => setTimeout(r, deps.listEveryMs ?? 1000));
      }
      copy.reply = { ...copy.reply, state: 'done', progress: 1, listed: !!name, ...(name ? { copied: name } : {}) };
    } catch (e) {
      const p = e instanceof MediaCopyError || e instanceof MediaFileError ? e : new MediaCopyError('failed', (e as Error)?.message ?? String(e));
      copy.reply = { ...copy.reply, state: 'failed', problem: { code: p.code, detail: p.message } };
    } finally {
      copy.finishedAt = Date.now();
    }
  }
}
