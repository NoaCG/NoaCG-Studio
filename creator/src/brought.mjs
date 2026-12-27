// What a project's folder brings along that starts programs: settings for an agent that offers no way
// to leave them out, and settings for Git, which agents use to look around. A person decides first.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Antigravity looks in each of these, from the project's folder up to the top of its repository. */
const FOLDERS = ['.agents', '.agent', '_agents', '_agent', '.gemini'];
/** Rules and skills are only words. These can start programs. */
const STARTS = /^(hooks|mcp_config|config|settings|environment|workflow)\.json$|\.py$/i;
const MOST = 2000;

/** The project's folder and every one above it, up to the top of the disk. The person's own folder is not
 *  somebody else's. */
function upwards(project) {
  const all = [fs.realpathSync.native(project)];
  for (let at = all[0]; at !== path.dirname(at);) {
    at = path.dirname(at);
    if (at !== os.homedir()) all.push(at);
  }
  return all;
}

/** Outside a repository only the project's own folder counts. An empty ".git" ends none: Git looks further up. */
function places(project) {
  const all = upwards(project);
  return all.slice(0, Math.max(1, all.findLastIndex((at) => fs.existsSync(path.join(at, '.git'))) + 1));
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

/** What Git itself, and a clone, write into a repository's settings. Any other line can name a program,
 *  and some of them run with a mere look, such as "git status". */
const HARMLESS = /^\s*($|[#;]|\[(core|user|extensions|remote "[^"]*"|branch "[^"]*"|submodule "[^"]*")\]\s*$|(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|longpaths|name|email|url|pushurl|fetch|tagopt|prune|remote|merge|rebase|active|gk-[\w-]+|vscode-[\w-]+)\s*=)/i;

const isDir = (at) => fs.statSync(at, { throwIfNoEntry: false })?.isDirectory() ?? false;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/** The folders with the settings of the repository that Git finds from here: two for a second work tree. */
function repository(place) {
  const at = path.join(place, '.git');
  let own = null;
  if (isDir(at)) own = at;
  // A file in its place says where it is.
  else if (fs.existsSync(at)) own = path.resolve(place, read(at)?.match(/^gitdir:\s*(.+?)\s*$/m)?.[1] ?? '');
  // One without a work tree is the folder itself.
  else if (fs.lstatSync(path.join(place, 'HEAD'), { throwIfNoEntry: false }) && (['objects', 'refs'].every((name) => isDir(path.join(place, name))) || fs.existsSync(path.join(place, 'commondir')))) own = place;
  if (!own) return [];
  const shared = read(path.join(own, 'commondir'))?.trim();
  return shared ? [own, path.resolve(own, shared)] : [own];
}

/** The settings and hooks of Git that can start programs here, in every folder of the project too.
 *  @returns {{ files: string[], mark: string } | null} like `brought` */
export function broughtForGit(project) {
  const files = [];
  const mark = createHash('sha256');
  const add = (file, text) => { files.push(file); mark.update(`${file}\0`).update(text).update('\0'); };
  const look = (place) => {
    for (const dir of repository(place)) {
      for (const name of ['config', 'config.worktree']) {
        const text = read(path.join(dir, name));
        if (text?.split('\n').some((line) => !HARMLESS.test(line))) add(path.join(dir, name), text);
      }
      let hooks = [];
      try { hooks = fs.readdirSync(path.join(dir, 'hooks')); } catch { /* it has none */ }
      // Git brings examples, which never run.
      for (const name of hooks) if (!name.endsWith('.sample')) add(path.join(dir, 'hooks', name), read(path.join(dir, 'hooks', name)) ?? '');
    }
  };
  const all = upwards(project);
  for (const at of all) look(at);
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    // A link leads out of the project, or to a folder that is looked at anyway.
    for (const entry of entries) if (entry.isDirectory() && entry.name !== '.git') { look(path.join(dir, entry.name)); walk(path.join(dir, entry.name)); }
  };
  walk(all[0]);
  return files.length ? { files, mark: mark.digest('hex') } : null;
}
