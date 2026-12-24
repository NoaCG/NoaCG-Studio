// What a project's folder brings along for an agent that offers no way to leave it out. Such settings
// can name commands that run on this computer as soon as the agent starts, so a person decides first.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Antigravity looks in each of these, from the project's folder up to the top of its repository. */
const FOLDERS = ['.agents', '.agent', '_agents', '_agent', '.gemini'];
/** Rules and skills are only words. These can start programs. */
const STARTS = /^(hooks|mcp_config|config|settings|environment|workflow)\.json$|\.py$/i;
const MOST = 2000;

function places(project) {
  const all = [];
  for (let at = fs.realpathSync.native(project); ; at = path.dirname(at)) {
    all.push(at);
    if (fs.existsSync(path.join(at, '.git'))) return all;
    // Outside a repository only the project's own folder counts.
    if (path.dirname(at) === at) return all.slice(0, 1);
  }
}

/** @returns {{ files: string[], mark: string } | null} `mark` changes with every change of these files */
export function brought(project) {
  const files = [];
  const mark = createHash('sha256');
  const walk = (dir, inPlugin) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = path.join(dir, entry.name);
      // Followed, because the agent follows it too.
      const stat = fs.statSync(at, { throwIfNoEntry: false });
      if (files.length >= MOST) return;
      if (stat?.isDirectory() && !(entry.isSymbolicLink() && at.startsWith(`${fs.realpathSync.native(at)}${path.sep}`))) walk(at, inPlugin || /^plugins$/i.test(entry.name));
      else if (stat?.isFile() && (inPlugin || STARTS.test(entry.name))) {
        files.push(at);
        mark.update(`${at}\0`).update(fs.readFileSync(at)).update('\0');
      }
    }
  };
  for (const place of places(project)) for (const name of FOLDERS) walk(path.join(place, name), false);
  return files.length ? { files, mark: mark.digest('hex') } : null;
}
