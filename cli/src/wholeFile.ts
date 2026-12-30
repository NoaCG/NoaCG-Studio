// A file that a person keeps, such as a package or a picture, never stands there half written. It is
// written whole beside the earlier one and only then takes its place, so a full disk, a stop in the
// middle or a program that holds the earlier file open costs nobody that file.

import { constants, promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? '';
/** Some network disks have no flush. */
const NO_FLUSH = ['EINVAL', 'ENOTSUP', 'ENOSYS'];
/** A virus scanner opens a new file for a moment, and Windows then refuses to rename it. */
const BUSY = ['EBUSY', 'EPERM', 'EACCES'];
const TRIES = 10;

/** Puts what `write` makes in the place of `file`, or leaves everything as it was.
 *  @param write makes the whole file under the name it is given, where nothing is yet */
export async function replaceWhole(file: string, write: (name: string) => Promise<void>): Promise<void> {
  const known = await fs.stat(file).catch((e: unknown) => {
    if (codeOf(e) !== 'ENOENT') throw e;
    return null;
  });
  // A terminal or a pipe has nothing to lose. A link to nowhere makes its file, as before. A folder says so.
  if (known ? !known.isFile() : await fs.lstat(file).then(() => true, () => false)) return write(file);
  // Through a link, to the file that is read by its name.
  const to = known ? await fs.realpath(file) : file;
  if (known) await fs.access(to, constants.W_OK);
  // Short: the longest name that a file can have leaves no room for an ending.
  const next = path.join(path.dirname(to), `.noacg-${randomBytes(6).toString('hex')}.tmp`);
  try {
    await write(next);
    const handle = await fs.open(next, 'r+');
    try {
      // A disk without permissions of its own refuses this, and has none to keep.
      if (known) await handle.chmod(known.mode).catch(() => undefined);
      await handle.sync().catch((e: unknown) => {
        if (!NO_FLUSH.includes(codeOf(e))) throw e;
      });
    } finally {
      await handle.close();
    }
    for (let tries = 1; ; tries++) {
      try {
        await fs.rename(next, to);
        return;
      } catch (e) {
        if (tries === TRIES || !BUSY.includes(codeOf(e))) throw e;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  } catch (e) {
    await fs.rm(next, { force: true }).catch(() => undefined);
    throw e;
  }
}

export const writeWholeFile = (file: string, data: string | Uint8Array): Promise<void> => replaceWhole(file, (name) => fs.writeFile(name, data));
