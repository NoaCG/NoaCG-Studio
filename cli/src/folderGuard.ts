// `noacg mcp --root <dir>`: this process reads and writes packages in one folder only.
//
// An MCP server runs OUTSIDE the sandbox a coding agent puts around its own shell and file tools,
// so a path the agent itself could not touch is one it could reach through `noacg`. With a root
// set, a path that leaves the folder is refused, however it leaves: `..`, an absolute path, or a
// link (a Windows junction too) anywhere along it or inside the package it names.
//
// The root belongs to the process, not to a call: the places that open or write a file ask here
// again just before they do, so a link made while a verb was running is caught as well. What this
// cannot stop is a program on the same machine that swaps a folder for a link between that check
// and the write, and a hard link, which looks like any file. Without a root nothing here does
// anything; the terminal commands never set one.

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageError } from './output.js';

/** The folder as it was named, and where it really is; a path may be written from either. */
let root: Folder | null = null;
interface Folder {
  named: string;
  real: string;
}

/** Folders outside the root that `noacg picture` may read a picture from (`--pictures-from`). */
let pictureFolders: Folder[] = [];

/** Hold this process to `dir`, which must exist. Returns the folder's real path. */
export async function stayInside(dir: string): Promise<string> {
  const named = path.resolve(dir);
  const real = await fs.realpath(named).catch(() => null);
  if (!real || !(await fs.stat(real)).isDirectory()) throw new UsageError(`--root ${dir}: no such folder.`);
  root = { named, real };
  return real;
}

const holds = (folder: string, target: string): boolean => {
  const rel = path.relative(folder, target);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** The real path of `named`, or what it will be: the real path of the nearest part that exists, and the rest. */
async function realOrPlanned(named: string): Promise<string> {
  for (let at = named; ; at = path.dirname(at)) {
    const real = await fs.realpath(at).catch(() => null);
    if (real) return path.join(real, path.relative(at, named));
    if (at === path.dirname(at)) return named;
  }
}

/** Let `noacg picture` read from `dirs` too. One that is not there yet is fine, since an image tool
 *  may make its folder with its first picture: where it will be is settled now, so a link put in
 *  its place later leads nowhere. A mistyped one looks the same, so `note` says it is missing. `~` is
 *  the home folder, which a program that starts this server without a shell leaves as it is. */
export async function picturesFrom(dirs: string[], note: (line: string) => void): Promise<string[]> {
  // One by one, so the notes come in the order the folders were named.
  pictureFolders = [];
  for (const dir of dirs) {
    const named = path.resolve(dir.replace(/^~(?=$|[\\/])/, () => os.homedir()));
    const stat = await fs.stat(named).catch(() => null);
    if (stat && !stat.isDirectory()) throw new UsageError(`--pictures-from ${dir}: not a folder.`);
    if (!stat) note(`--pictures-from ${dir}: ${named} is not there yet; pictures are read from it once it is.`);
    pictureFolders.push({ named, real: await realOrPlanned(named) });
  }
  return pictureFolders.map((f) => f.real);
}

/** Where the picture `named` really is, links followed, when this process may read it: anywhere
 *  without a root; with one, inside it or a `--pictures-from` folder. */
export async function pictureSource(named: string): Promise<string> {
  if (!root) return path.resolve(named);
  const abs = path.resolve(root.real, named);
  const folders = [root, ...pictureFolders];
  const refusal = () => new UsageError(`${named} is, or leads, outside the folders this server reads pictures from: ${folders.map((f) => f.real).join(', ')}.`);
  if (!folders.some((f) => holds(f.named, abs) || holds(f.real, abs))) throw refusal();
  const real = await fs.realpath(abs).catch(() => null);
  if (!real) throw new UsageError(`${named}: no such file.`);
  if (!folders.some((f) => holds(f.real, real))) throw refusal();
  return real;
}

/** Refuse `target` when it is, or leads, outside the root. It need not exist yet. */
export async function mustBeInside(target: string): Promise<void> {
  if (!root) return;
  const abs = path.resolve(target);
  // By its spelling first, so a path outside is refused without touching the disk (or, for a
  // Windows network path, another machine).
  if (!holds(root.named, abs) && !holds(root.real, abs)) {
    throw new UsageError(`${target} is outside ${root.real}, the only folder this server works in. Use a path inside it.`);
  }
  const leaves = () => new UsageError(`${target} goes through a link that leaves ${root?.real}, the only folder this server works in, or leads nowhere. Use real files and folders inside it.`);
  // Then where it really is: the real path of the nearest part that exists.
  for (let at = abs; ; at = path.dirname(at)) {
    let real = await fs.realpath(at).catch((e: NodeJS.ErrnoException) => e);
    const entry = typeof real === 'string' ? null : await fs.lstat(at).catch(() => null);
    // Not there a moment ago and there now: another call made it.
    if (entry && !entry.isSymbolicLink()) real = await fs.realpath(at).catch((e: NodeJS.ErrnoException) => e);
    if (typeof real === 'string') {
      if (holds(root.real, real)) return;
      throw leaves();
    }
    // Not there yet is fine. A link whose target is missing is not: writing to it creates the target.
    const missing = real.code === 'ENOENT' || real.code === 'ENOTDIR';
    if (!missing || entry || at === path.dirname(at)) throw leaves();
  }
}

/** `named`, as a path argument was given, as an absolute path that stays inside the root: a
 *  relative one starts at the root. A folder is searched for links that leave it, since a package
 *  is read, and written back, file by file. */
export async function insideRoot(named: string): Promise<string> {
  if (!root) return named;
  const abs = path.resolve(root.real, named);
  await mustBeInside(abs);
  await noLinksOut(abs, new Set());
  return abs;
}

async function noLinksOut(dir: string, seen: Set<string>): Promise<void> {
  const real = await fs.realpath(dir).catch(() => null);
  if (!real || seen.has(real)) return;
  seen.add(real);
  const entries = await fs.readdir(real, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    // The two folders the packager never enters either (workspace.ts `walk`).
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) await mustBeInside(full);
    if (entry.isDirectory() || entry.isSymbolicLink()) await noLinksOut(full, seen);
  }
}
