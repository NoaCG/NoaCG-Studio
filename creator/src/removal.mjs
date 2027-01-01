// Removing the folder of a graphic. On Windows another program can hold one of its files, and then it must not go by half.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BUSY, NOT_OURS, patiently } from './history.mjs';

/** A virus scanner or the index of Windows lets go by itself after a moment. */
const PATIENCE = 1500;
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** All that is in a folder, by its full place. What a link leads to is not in it. */
async function inside(folder) {
  if (!(await fs.lstat(folder).catch(() => null))?.isDirectory()) return [];
  return (await fs.readdir(folder, { recursive: true, withFileTypes: true })).map((one) => ({ at: path.join(one.parentPath, one.name), file: one.isFile(), folder: one.isDirectory() }));
}

/** Whether another program holds a file in this folder, so that Windows would not remove it. Nothing changes: a file gets
 *  its own name again, and Windows refuses that to a file which it would not remove. Hardly any that is missed here fails
 *  later, and then the history brings all of it back. */
export async function isHeld(folder, patience = PATIENCE) {
  const end = Date.now() + patience;
  for (const { at } of (await inside(folder)).filter(({ file }) => file)) {
    for (;;) {
      try { await fs.rename(at, at); break; } catch (error) {
        if (!BUSY.has(error.code)) break;
        if (Date.now() >= end) return true;
        await later(100);
      }
    }
  }
  return false;
}

/** What the person reads when a graphic could not go. */
export const heldNote = (title) => `“${title}” cannot be removed now, so nothing was removed. Another program may be using one of its files. Close it there and try again.`;

/** Removes a folder, one file after the other, so that nothing goes any more after the first that stays. An empty folder
 *  that a program still looks into may stay: it is no graphic any more.
 *  @param {(name: string) => Promise<void>} still throws for a file that somebody else saved since it was kept, by its name in the folder */
export async function removeFolder(folder, title, still) {
  const unhistoric = ({ at }) => path.relative(folder, at).split(path.sep).some((part) => NOT_OURS.has(part.toLowerCase()));
  const all = await inside(folder);
  // What Undo does not bring back goes last.
  const files = all.filter((one) => !one.folder).sort((a, b) => unhistoric(a) - unhistoric(b));
  try {
    if (!(await fs.lstat(folder).catch(() => null))?.isDirectory()) return void await patiently(() => fs.rm(folder, { force: true }), 15);
    for (const { at } of files) {
      await patiently(async () => {
        try { await still(path.relative(folder, at).split(path.sep).join('/')); } catch (error) { if (await fs.lstat(at).catch(() => null)) throw new Error(heldNote(title), { cause: error }); return; }
        await fs.rm(at, { force: true });
      }, 15);
    }
  } catch (error) { throw BUSY.has(error.code) ? new Error(heldNote(title), { cause: error }) : error; }
  for (const at of [...all.filter((one) => one.folder).map((one) => one.at).sort((a, b) => b.length - a.length), folder]) await patiently(() => fs.rmdir(at), 2).catch(() => {});
  // Somebody saved there in the meantime.
  if ((await inside(folder)).some((one) => !one.folder)) throw new Error(heldNote(title));
}
