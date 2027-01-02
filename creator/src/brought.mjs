// What a project's folder brings along that a person decides about first: settings for an agent that offers no way to
// leave them out and settings for Git, which agents use to look around, because both can start programs, and links that
// lead out of the folder.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Antigravity looks in each of these, from the project's folder up to the top of its repository. */
const FOLDERS = ['.agents', '.agent', '_agents', '_agent', '.gemini'];
/** OpenCode looks in these up to the top of the disk. All that is in the folder can be a program or name one. */
const OF_OPENCODE = ['.opencode', 'opencode.json', 'opencode.jsonc'];
/** Rules and skills are only words. These can start programs. */
const STARTS = /^(hooks|mcp_config|config|settings|environment|workflow)\.json$|\.py$/i;
const MOST = 2000;

/** The person's own folder, as all others are named here: some systems lead to it through a link. */
const ownFolder = () => { try { return fs.realpathSync.native(os.homedir()); } catch { return os.homedir(); } };

/** The project's folder and every one above it, up to the top of the disk. The person's own folder is not
 *  somebody else's. */
function upwards(real, home = ownFolder()) {
  const all = [real];
  for (let at = all[0]; at !== path.dirname(at);) {
    at = path.dirname(at);
    if (at !== home) all.push(at);
  }
  return all;
}

/** Nothing is there. A folder that is there and does not say what is in it is something else: a program can
 *  still go into it. */
const isNone = ({ code }) => code === 'ENOENT' || code === 'ENOTDIR';

/** Outside a repository only the project's own folder counts. An empty ".git" ends none: Git looks further up. */
function places(project) {
  const all = upwards(fs.realpathSync.native(project));
  return all.slice(0, Math.max(1, all.findLastIndex((at) => kindOf(inBytes(path.join(at, '.git')))) + 1));
}

/** @returns {{ files: string[], mark: string } | null} `mark` changes with every change of these files */
export function brought(project, readsFolder = true) {
  const all = readsFolder === 'opencode';
  const files = [];
  const mark = createHash('sha256');
  const add = (at) => {
    files.push(at);
    mark.update(`${at}\0`).update(fs.readFileSync(at)).update('\0');
  };
  // Packages are thousands of files, which nobody reads one by one. Their sizes and times tell of a change.
  const packages = (dir) => {
    files.push(dir);
    for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
      const { size, mtimeMs } = fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }) ?? {};
      mark.update(`${name}\0${size}\0${mtimeMs}\0`);
    }
  };
  const walk = (dir, inPlugin) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) {
      if (!isNone(error)) { files.push(dir); mark.update(`${dir}\0`); }
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = path.join(dir, entry.name);
      // Followed, because the agent follows it too.
      const stat = fs.statSync(at, { throwIfNoEntry: false });
      if (files.length >= MOST) {
        // Nobody can agree to what was not looked at.
        if (all) mark.update(randomUUID());
        return;
      }
      if (all && entry.name === 'node_modules' && stat?.isDirectory()) { packages(at); continue; }
      if (stat?.isDirectory() && !(entry.isSymbolicLink() && at.startsWith(`${fs.realpathSync.native(at)}${path.sep}`))) walk(at, inPlugin || /^plugins$/i.test(entry.name));
      else if (stat?.isFile() && (inPlugin || STARTS.test(entry.name))) {
        add(at);
      }
    }
  };
  for (const place of all ? upwards(fs.realpathSync.native(project)) : places(project)) {
    for (const name of all ? OF_OPENCODE : FOLDERS) {
      const at = path.join(place, name);
      if (all && fs.statSync(at, { throwIfNoEntry: false })?.isFile()) add(at);
      else walk(at, all);
    }
  }
  return files.length ? { files, mark: mark.digest('hex') } : null;
}

/** What Git itself, and a clone, write into a repository's settings. Any other line can name a program,
 *  and some of them run with a mere look, such as "git status". */
const HARMLESS = /^\s*($|[#;]|\[(core|user|extensions|remote "[^"]*"|branch "[^"]*"|submodule "[^"]*")\]\s*$|(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|longpaths|name|email|url|pushurl|fetch|tagopt|prune|remote|merge|rebase|active|gk-[\w-]+|vscode-[\w-]+)\s*=)/i;

// Git takes a path as the bytes that it has, whatever language they are in, and follows it step by step. So
// here a path is a text with one letter for each byte, and it is never made shorter.
const bytes = (at) => Buffer.from(at, 'latin1');
const inBytes = (at) => Buffer.from(at, 'utf8').toString('latin1');
const inWords = (at) => bytes(at).toString('utf8');
const isDir = (at) => fs.statSync(bytes(at), { throwIfNoEntry: false })?.isDirectory() ?? false;
const leadsToDir = (at) => { try { return isDir(at); } catch { return false; } };
/** What stands at this place itself, also when it is a link to nothing. */
const kindOf = (at) => { try { return fs.lstatSync(bytes(at)); } catch (error) { return isNone(error) ? null : { isDirectory: () => false, isSymbolicLink: () => false }; } };
const read = (file) => { try { return fs.readFileSync(bytes(file), 'latin1'); } catch { return null; } };
/** The names in a folder, or null when it does not tell them. The kinds are asked for one by one, because some disks
 *  leave them out here. */
const namesIn = (dir) => { try { return fs.readdirSync(bytes(dir), { encoding: 'buffer' }).map((name) => name.toString('latin1')); } catch (error) { return isNone(error) ? [] : null; } };
/** Where a file of Git leads. It ends at a zero byte, or before the new lines at its end. */
const leads = (from, file, label = '') => {
  const said = read(file)?.split('\0')[0].replace(/[\r\n]+$/, '');
  const to = said?.startsWith(label) ? said.slice(label.length) : said;
  return to ? [path.isAbsolute(to) ? to : `${from}/${to}`] : [];
};

/** Every folder that can hold the settings of a repository at this place. Git tries them one after the
 *  other, by rules of its own, so none is left out here: one too many costs a needless question at most. */
function repository(place) {
  const at = `${place}/.git`;
  return [at, place, ...leadsToDir(at) ? [] : leads(place, at, 'gitdir: ')]
    // A second work tree shares the settings of the first.
    .flatMap((own) => [own, ...leads(own, `${own}/commondir`)])
    // Git takes no folder without these. A branch can be called "config" or "hooks/x" too, and lies in none.
    .filter((own) => kindOf(`${own}/commondir`) || (kindOf(`${own}/objects`) && kindOf(`${own}/refs`)));
}

/** The settings and hooks of Git that can start programs here, in every folder of the project too.
 *  @returns {{ files: string[], mark: string } | null} like `brought` */
export function broughtForGit(project) {
  const files = [];
  const mark = createHash('sha256');
  const add = (at, text) => {
    const file = path.resolve(inWords(at));
    // Found in two ways it is named once.
    if (!files.includes(file)) files.push(file);
    mark.update(`${at}\0`).update(text, 'latin1').update('\0');
  };
  const looked = new Set();
  const look = (place) => {
    if (looked.has(place)) return;
    looked.add(place);
    for (const dir of repository(place)) {
      for (const name of ['config', 'config.worktree']) {
        const text = read(`${dir}/${name}`)?.replace(/^\xef\xbb\xbf/, '');
        if (text?.split('\n').some((line) => !HARMLESS.test(line))) add(`${dir}/${name}`, text);
      }
      // Git brings examples, which never run.
      const hooks = namesIn(`${dir}/hooks`);
      if (!hooks) add(`${dir}/hooks`, '');
      for (const name of hooks ?? []) if (!name.endsWith('.sample')) add(`${dir}/hooks/${name}`, read(`${dir}/hooks/${name}`) ?? '');
    }
  };
  const top = inBytes(fs.realpathSync.native(project));
  const home = inBytes(ownFolder());
  for (const at of upwards(top, home)) look(at);
  // Also what lies inside ".git": a link or a pointer can lead there.
  const walk = (dir) => {
    const names = namesIn(dir);
    if (!names) add(dir, '');
    for (const name of names ?? []) {
      const at = `${dir}/${name}`;
      const kind = kindOf(at);
      if (kind?.isDirectory()) { look(at); walk(at); }
      // Who goes through a link stands in the place that it leads to, and Git looks upwards from there.
      else if (kind?.isSymbolicLink() && leadsToDir(at)) for (const up of upwards(fs.realpathSync.native(bytes(at), 'latin1'), home)) look(up);
    }
  };
  walk(top);
  return files.length ? { files, mark: mark.digest('hex') } : null;
}

/** On Windows two slashes lead to another computer, except in the long way to write a drive. Windows has a way of its own
 *  for the same. */
export const leadsToAnother = (text, platform = process.platform) => platform === 'win32' && /^([\\/]{2}(?![?][\\/][a-z]:)|[\\/]\?\?[\\/])/i.test(text);

/** So many names are looked at, for a project that lies in a large repository. */
const ENOUGH = 200_000;
const isIn = (folder, at) => { const way = path.relative(folder, at); return !path.isAbsolute(way) && way.split(path.sep)[0] !== '..'; };

/** Whether the text of a link alone counts as leading out of a folder. */
const saysOut = ({ at, text, folder }) => text === null || leadsToAnother(text)
  || (!path.isAbsolute(text) && (/(^|[\\/])(?!\.\.?[\\/])[^\\/]+[\\/](.*[\\/])?\.\.([\\/]|$)/.test(text) || !isIn(folder, path.join(path.dirname(at), text))));

/** Where a link really leads, all others on its way followed. One that leads to nothing yet stays in when it only goes
 *  further in. */
function leadsOut({ at, text, folder }) {
  try { return !isIn(folder, fs.realpathSync.native(bytes(at), 'latin1')); } catch { return path.isAbsolute(text) || text.split(/[\\/]/).includes('..'); }
}

/** Agents look for a folder "skills" in these, up to the top of the disk. */
const OF_SKILLS = ['.agents', '.claude'];

/** One side of a link in a question: on one line, and never longer than a line. */
function inShort(text) {
  const one = text.replaceAll(/[\p{Cc}\p{Cf}]/gu, ' ');
  return one.length > 100 ? `${one.slice(0, 60)}…${one.slice(-39)}` : one;
}

/** The links in the project that lead out of it, and the folders in it that do not tell what they hold. An agent can take a
 *  whole repository for its folder, so what lies beside the project in one is looked at too, and there a link may lead
 *  anywhere in that repository.
 *  @returns {{ files: string[], mark: string } | null} like `brought`, each link with what it says about where it leads */
export function linksOut(project, enough = ENOUGH) {
  const root = inBytes(fs.realpathSync.native(project));
  const top = inBytes(places(project).at(-1));
  const links = [];
  let left = enough;
  const walk = (dir, folder) => {
    const names = namesIn(dir);
    if (!names) links.push({ at: dir, text: null, folder });
    for (const name of names ?? []) look(path.join(dir, name), folder);
  };
  const look = (at, folder) => {
    left -= 1;
    if (left < 0) return;
    const kind = kindOf(at);
    if (kind?.isSymbolicLink()) {
      let text = null;
      try { text = fs.readlinkSync(bytes(at), 'latin1'); } catch { /* it does not say */ }
      links.push({ at, text, folder });
    } else if (kind?.isDirectory() && at !== root) walk(at, folder);
  };
  walk(root, root);
  if (top !== root) walk(top, top);
  for (const above of upwards(top, inBytes(ownFolder())).slice(1)) {
    for (const name of OF_SKILLS) {
      const at = path.join(above, name);
      const skills = path.join(at, 'skills');
      // Nothing beside it is looked at, so a link that leads there counts as well.
      look(kindOf(at)?.isSymbolicLink() ? at : skills, skills);
    }
  }
  const out = links.filter(saysOut);
  // On Windows no other is followed then: what comes next on its way can lead to another computer.
  const blind = process.platform === 'win32' && (out.length > 0 || left < 0);
  out.push(...links.filter((link) => !out.includes(link) && (blind || leadsOut(link))));
  if (!out.length && left >= 0) return null;
  const files = out.map(({ at, text }) => `${inShort(inWords(path.relative(root, at)) || '.')} → ${text === null ? '?' : inShort(inWords(text))}`);
  // Packages have many, and the question shows the first ones.
  files.sort((a, b) => a.includes('node_modules') - b.includes('node_modules'));
  if (left < 0) files.push('This folder holds more than Creator looked through');
  const mark = createHash('sha256').update(`links\0${left < 0}\0${out.map(({ at, text }) => `${at}\0${text}`).sort().join('\0')}`, 'latin1');
  return { files, mark: mark.digest('hex') };
}
