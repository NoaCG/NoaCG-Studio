// A copy of the site's /bridge page, for when the site cannot be reached.
//
// Only a program that keeps such copies sets NOACG_KEPT_PAGE; NoaCG Creator does. Without it nothing
// here runs. The folder holds one folder for each kept page, named by its commit, with `kept.json`
// (`from`, the address it was fetched from, and `list`, that site's /bridge-files.json) beside its
// files, and for each site one `site-….json`, this command's own note of the page it had last.
//
// An old page is wrong about new graphics: it refuses parts it does not know and writes the generated
// files without them. So a kept page is used only when it is the page noted last or a newer one, and
// only when every file of it is whole (docs/work-specs/creator-offline-check/spec.md, R1 and R2).

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SUPPORTED_BRIDGE_V } from './config.js';

/** Which build of the site a page is. */
export interface PageBuild {
  commit: string;
  /** When it was built, as an ISO date. */
  made: string;
}
export interface KeptPage extends PageBuild {
  /** What each address answers: these and no others. */
  files: Map<string, { headers: Record<string, string>; body: Buffer }>;
}
interface FileList extends PageBuild {
  v: number;
  bridge: number;
  files: Array<{ path: string; bytes: number; sha256: string; headers: Record<string, string> }>;
}

const PATH = /^(?:\/[\w-][\w.-]*)+$/;
const isBuild = (b: Partial<PageBuild> | null | undefined): b is PageBuild => typeof b?.commit === 'string' && !Number.isNaN(Date.parse(b.made ?? ''));
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

/** One file for each address, so commands that work with two of them never write over each other's note. */
const noteFile = (folder: string, site: string) => path.join(folder, `site-${createHash('sha256').update(site).digest('hex').slice(0, 12)}.json`);

/** The page noted for `site`: null when none was ever noted, `unreadable` when that cannot be told. */
export function noted(folder: string, site: string): PageBuild | 'unreadable' | null {
  try {
    const note = readJson(noteFile(folder, site)) as Partial<PageBuild> | null;
    return isBuild(note) ? note : 'unreadable';
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable';
  }
}

/** Remember which page `site` has now. `build` null (the site does not say) lets no kept page fit. */
export function noteSite(folder: string, site: string, build: PageBuild | null): void {
  const last = noted(folder, site);
  if (build && last !== null && last !== 'unreadable' && last.commit === build.commit) return;
  const file = noteFile(folder, site);
  const text = JSON.stringify({ from: site, commit: build?.commit ?? null, made: build?.made ?? null });
  const fresh = `${file}.${process.pid}`;
  try {
    mkdirSync(folder, { recursive: true });
    try {
      writeFileSync(fresh, text);
      renameSync(fresh, file);
    } catch {
      // Windows refuses to replace a file that another command is reading.
      rmSync(fresh, { force: true });
      writeFileSync(file, text);
    }
  } catch (e) {
    process.stderr.write(`noacg: could not write ${file} (${e instanceof Error ? e.message : String(e)})\n`);
  }
}

/** The files of the page in `dir`, or null when one is missing or is not what the list says. */
function whole(dir: string, list: FileList): KeptPage | null {
  const files: KeptPage['files'] = new Map();
  try {
    for (const { path: name, bytes, sha256, headers } of list.files) {
      if (!PATH.test(name)) return null;
      const body = readFileSync(path.join(dir, name));
      if (body.length !== bytes || createHash('sha256').update(body).digest('hex') !== sha256) return null;
      files.set(name, { headers, body });
    }
  } catch {
    return null;
  }
  return files.has('/bridge') ? { commit: list.commit, made: list.made, files } : null;
}

/** The kept page of `site` that may be used now, or null: the noted one, else the newest after it. */
export function findKeptPage(folder: string, site: string): KeptPage | null {
  const last = noted(folder, site);
  if (last === 'unreadable') return null;
  let names: string[];
  try {
    names = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return null;
  }
  const isLast = (list: FileList) => list.commit === last?.commit;
  const pages: Array<{ dir: string; list: FileList }> = [];
  for (const name of names) {
    const dir = path.join(folder, name);
    try {
      const { from, list } = readJson(path.join(dir, 'kept.json')) as { from: string; list: FileList };
      if (from !== site || list.v !== 1 || !SUPPORTED_BRIDGE_V.includes(list.bridge) || !isBuild(list) || !Array.isArray(list.files)) continue;
      if (!last || isLast(list) || Date.parse(list.made) > Date.parse(last.made)) pages.push({ dir, list });
    } catch {
      /* a folder that holds no page, or not all of one yet */
    }
  }
  pages.sort((a, b) => Number(isLast(b.list)) - Number(isLast(a.list)) || Date.parse(b.list.made) - Date.parse(a.list.made));
  for (const { dir, list } of pages) {
    const page = whole(dir, list);
    if (page) return page;
  }
  return null;
}
