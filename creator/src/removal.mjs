// Removing the folder of a graphic. On Windows another program can hold one of its files, and then it must not go by half.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BUSY } from './history.mjs';

/** A virus scanner or the index of Windows lets go by itself after a moment. */
const PATIENCE = 1500;
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The files in a folder. A link is none: what it leads to stays. */
async function filesIn(folder) {
  if (!(await fs.lstat(folder).catch(() => null))?.isDirectory()) return [];
  return (await fs.readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name));
}

/** Whether another program holds a file in this folder, so that Windows would not remove it. Nothing changes: a file gets
 *  its own name again, and Windows refuses that to a file which it would not remove. Hardly any that is missed here fails
 *  later, and then the history brings all of it back. */
export async function isHeld(folder, patience = PATIENCE) {
  const end = Date.now() + patience;
  for (const file of await filesIn(folder)) {
    for (;;) {
      try { await fs.rename(file, file); break; } catch (error) {
        if (!BUSY.has(error.code)) break;
        if (Date.now() >= end) return true;
        await later(100);
      }
    }
  }
  return false;
}

/** What the person reads when a graphic could not go. */
export const heldNote = (title, left = 'nothing was removed') => `“${title}” cannot be removed now, so ${left}. Another program may be using one of its files. Close it there and try again.`;

/** Removes a folder. An empty one that a program still looks into may stay: it is no graphic any more. */
export async function removeFolder(folder, title) {
  try { await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 }); } catch (error) {
    if (!BUSY.has(error.code) || (await filesIn(folder)).length) throw BUSY.has(error.code) ? new Error(heldNote(title), { cause: error }) : error;
  }
}
