// Files on this computer that a production reads its data from
// (docs/work-specs/file-and-excel-sources D6 to D8).
//
// A page can never name a path. It asks, somebody at this computer picks the file in Windows' own
// window, and the path is kept here by production and source. So a paired page reads only what was
// chosen here, and nothing it is sent, and no line in the log, says which folder that is: every
// failure below is worded here, because Node's own errors carry the path.
//
// The Bridge hands over bytes and knows nothing about their format. It never writes to a file.

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { DataFileProblem, DataFileRef, DataFileStamp } from './protocol.js';
import { windowsDialog } from './powershell.js';

/** What the window offers, and all a read will open. */
export const DATA_FILE_KINDS = ['xlsx', 'csv', 'tsv', 'txt', 'json'] as const;
export const DATA_FILE_MAX_BYTES = 1_000_000;
/** The page gives up on a read soon after this. */
const READ_MS = 4000;
/** Reads that may be waiting for a disk at once, and only one for each disk or share. A share that has
 *  gone holds its thread for as long as Windows keeps trying, and Node has four for every file and name
 *  lookup the Bridge makes: two are always left for playout, and one dead share leaves one for the rest. */
const MAX_READS = 2;
/** More than any computer needs. The oldest choice goes first. */
const MAX_CHOICES = 500;

class DataFileError extends Error {
  constructor(readonly code: DataFileProblem, message: string) {
    super(message);
  }
}

export interface DataFiles {
  /** Open the file window and keep what is picked. `signal` closes it. */
  choose(ref: DataFileRef, want: { name?: string; kinds?: readonly string[] }, signal?: AbortSignal): Promise<{ file?: DataFileStamp; cancelled?: true; problem?: { code: DataFileProblem; detail: string } }>;
  read(ref: DataFileRef, known?: { size: number; modified: number }): Promise<{ file?: DataFileStamp; bytes?: string; problem?: { code: DataFileProblem; detail: string } }>;
  forget(ref: DataFileRef): Promise<void>;
  /** The Bridge is stopping: close an open file window. */
  close(): void;
  /** A read is still waiting for its disk. Node cannot exit until it ends. */
  waiting(): boolean;
}

interface Choice extends DataFileRef {
  path: string;
}

const kindOf = (file: string) => path.extname(file).slice(1).toLowerCase();
const taken = (file: string) => (DATA_FILE_KINDS as readonly string[]).includes(kindOf(file));
const same = (a: DataFileRef, b: DataFileRef) => a.production === b.production && a.source === b.source;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
const isChoice = (v: unknown): v is Choice => {
  const c = v as Choice | null;
  return !!c && typeof c === 'object' && isId(c.production) && isId(c.source) && typeof c.path === 'string' && path.isAbsolute(c.path);
};

/** The source a request names, or null. */
export function readDataFileRef(body: Record<string, unknown>): DataFileRef | null {
  return isId(body.production) && isId(body.source) ? { production: body.production, source: body.source } : null;
}

function problemOf(error: unknown): { code: DataFileProblem; detail: string } {
  if (error instanceof DataFileError) return { code: error.code, detail: error.message };
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') return { code: 'missing', detail: 'The file is not where it was.' };
  if (code === 'EBUSY') return { code: 'busy', detail: 'Another program is using the file.' };
  return { code: 'unreadable', detail: 'NoaCG Bridge could not read the file.' };
}

async function windowsFilePicker(kinds: readonly string[], signal: AbortSignal): Promise<string | undefined> {
  const pattern = kinds.map((kind) => `*.${kind}`).join(';');
  return windowsDialog('NoaCG Bridge data file', [
    '$picker = [Windows.Forms.OpenFileDialog]::new()',
    "$picker.Title = 'Choose the file NoaCG reads'",
    '$picker.Filter = $env:NOACG_DATA_FILE_FILTER',
  ], '$picker.FileName', { env: { NOACG_DATA_FILE_FILTER: `Data files (${pattern})|${pattern}` }, signal });
}

/** The bytes, whole: a file that changed while it was read is read again. */
async function readWhole(file: string, known?: { size: number; modified: number }): Promise<{ stamp: DataFileStamp; bytes?: Buffer }> {
  if (!taken(file)) throw new DataFileError('kind', 'NoaCG reads .xlsx, .csv, .tsv, .txt and .json files.');
  // An unchanged file is never opened, so the Bridge is not in the way of the program that writes it.
  const seen = await fs.stat(file);
  if (!seen.isFile()) throw new DataFileError('unreadable', 'That is not a file.');
  if (known && known.size === seen.size && known.modified === seen.mtimeMs) return { stamp: { name: path.basename(file), size: seen.size, modified: seen.mtimeMs } };
  const handle = await fs.open(file, 'r');
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = await handle.stat();
      if (before.size > DATA_FILE_MAX_BYTES) throw new DataFileError('too-large', 'The file is larger than 1 MB.');
      const stamp = { name: path.basename(file), size: before.size, modified: before.mtimeMs };
      const bytes = Buffer.alloc(before.size);
      let filled = 0;
      while (filled < bytes.length) {
        const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled);
        if (!bytesRead) break;
        filled += bytesRead;
      }
      const after = await handle.stat();
      if (filled === before.size && after.size === before.size && after.mtimeMs === before.mtimeMs) return { stamp, bytes };
    }
  } finally {
    await handle.close();
  }
  throw new DataFileError('busy', 'The file is being written.');
}

export function createDataFiles(options: {
  /** Where the choices are kept. */
  file: string;
  /** The file window. A test hands in its own. */
  picker?: (kinds: readonly string[], signal: AbortSignal) => Promise<string | undefined>;
  /** Reads a chosen path. A test hands in one that never answers. */
  open?: typeof readWhole;
  readMs?: number;
  /** The disk or share a path is on. A test names its own. */
  diskOf?: (file: string) => string;
}): DataFiles {
  const open = options.open ?? readWhole;
  const readMs = options.readMs ?? READ_MS;
  const diskOf = options.diskOf ?? ((file: string) => path.parse(file).root.toLowerCase());

  const choices = async (): Promise<Choice[]> => {
    let text: string;
    try {
      text = await fs.readFile(options.file, 'utf8');
    } catch (error) {
      // Any other failure must not read as "nothing chosen": the next choice would drop the rest.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    try {
      const saved = (JSON.parse(text) as { files?: unknown } | null)?.files;
      return Array.isArray(saved) ? saved.filter(isChoice) : [];
    } catch {
      return [];
    }
  };
  let writing: Promise<unknown> = Promise.resolve();
  const change = (next: (list: Choice[]) => Choice[]): Promise<void> => {
    const done = writing.then(async () => {
      const before = await choices();
      const after = next(before);
      if (after === before) return;
      await fs.mkdir(path.dirname(options.file), { recursive: true });
      const temp = `${options.file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, `${JSON.stringify({ v: 1, files: after }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        await fs.rename(temp, options.file);
      } catch (error) {
        await fs.rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
    });
    writing = done.catch(() => undefined);
    return done;
  };

  const reading = new Set<string>();
  const queue: { disk: string; start: () => void }[] = [];
  const next = () => {
    const at = reading.size < MAX_READS ? queue.findIndex((q) => !reading.has(q.disk)) : -1;
    if (at >= 0) queue.splice(at, 1)[0].start();
  };
  /** One disk read, answered in time whatever the disk does. Its place is free only once it ended. */
  const timed = <T>(file: string, work: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    const disk = diskOf(file);
    const asked = {
      disk,
      start: () => {
        reading.add(disk);
        void work().then(resolve, reject).finally(() => {
          clearTimeout(timer);
          reading.delete(disk);
          next();
        });
      },
    };
    const timer = setTimeout(() => {
      const at = queue.indexOf(asked);
      if (at >= 0) queue.splice(at, 1);
      reject(new DataFileError('slow', 'The disk or network folder did not answer in time.'));
    }, readMs);
    queue.push(asked);
    next();
  });

  let picking: AbortController | null = null;
  return {
    async choose(ref, want, signal) {
      if (picking) return { problem: { code: 'busy', detail: 'A file window is already open on this computer.' } };
      const window = picking = new AbortController();
      const leave = () => window.abort();
      signal?.addEventListener('abort', leave, { once: true });
      if (signal?.aborted) leave();
      try {
        const asked = DATA_FILE_KINDS.filter((kind) => want.kinds?.includes(kind));
        const chosen = await (options.picker ?? windowsFilePicker)(asked.length ? asked : DATA_FILE_KINDS, window.signal)
          .catch(() => { throw new DataFileError('no-window', 'NoaCG Bridge could not open the file window.'); });
        if (chosen === undefined || window.signal.aborted) return { cancelled: true };
        if (!path.isAbsolute(chosen)) throw new DataFileError('unreadable', 'NoaCG Bridge could not use that file.');
        const name = path.basename(chosen);
        if (want.name !== undefined && name.toLowerCase() !== want.name.toLowerCase()) {
          throw new DataFileError('other-name', `That is ${name}. This source reads ${want.name}.`);
        }
        const { stamp } = await timed(chosen, () => open(chosen));
        // The page that asked has gone: nothing would ever forget this file.
        if (window.signal.aborted) return { cancelled: true };
        await change((list) => [{ ...ref, path: chosen }, ...list.filter((c) => !same(c, ref))].slice(0, MAX_CHOICES));
        return { file: stamp };
      } catch (error) {
        if (window.signal.aborted) return { cancelled: true };
        return { problem: problemOf(error) };
      } finally {
        signal?.removeEventListener('abort', leave);
        picking = null;
      }
    },
    async read(ref, known) {
      try {
        const chosen = (await choices()).find((c) => same(c, ref));
        if (!chosen) throw new DataFileError('not-chosen', 'No file was chosen for this source on this computer.');
        const { stamp, bytes } = await timed(chosen.path, () => open(chosen.path, known));
        return { file: stamp, ...(bytes ? { bytes: bytes.toString('base64') } : {}) };
      } catch (error) {
        return { problem: problemOf(error) };
      }
    },
    async forget(ref) {
      try {
        await change((list) => (list.some((c) => same(c, ref)) ? list.filter((c) => !same(c, ref)) : list));
      } catch {
        throw new Error('NoaCG Bridge could not forget the file. Try again.');
      }
    },
    close() {
      picking?.abort();
    },
    waiting: () => reading.size > 0,
  };
}
