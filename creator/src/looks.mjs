// Whether the agent looked at a graphic after its last change of it. Only a picture counts that the NoaCG
// tool made of this very graphic: one from the web, of another graphic or by an image model does not.
import fs from 'node:fs';
import path from 'node:path';
import { formsOf, namedFiles, openedPicture } from './pictures.mjs';
import { commandOf, makesPicture, noacgCall, placeFrom } from './policy.mjs';

/** The commands of the NoaCG tool that can show a graphic. */
export const SHOWS = new Set(['validate', 'inspect', 'screenshot']);
/** A picture file that a result names, with up to three folders before it: an agent's program can call
 *  every picture the same and tell them apart by their folders only. */
const NAMED = /(?:[\\/]+[^\\/\r\n"'<>|:*?]+){1,4}\.(?:png|jpe?g|webp|gif)/gi;
const partsOf = (file) => file.toLowerCase().split(/[\\/]+/).filter(Boolean).slice(-4);
/** How many parts two places have in common, counted from the file's name. */
const alike = (a, b) => { let n = 0; while (n < a.length && n < b.length && a.at(-1 - n) === b.at(-1 - n)) n += 1; return n; };
const PICTURE_OUT = /^--(out|screenshots)$/;

/** One form for a file's name, however an agent writes it. */
export const placeOf = (project, file) => { const at = placeFrom(project, file) ?? path.resolve(project, file); return process.platform === 'win32' ? at.toLowerCase() : at; };
/** The same for a folder that a tool is given. */
export const folderOf = (project, file) => { const all = formsOf(file).map((form) => placeOf(project, form)); return all.find((one) => fs.existsSync(one)) ?? all[0]; };
export const within = (folder, file) => file === folder || file.startsWith(folder + path.sep);
const nameOf = (file) => file.split(/[\\/]/).at(-1).toLowerCase();

/** A picture from a browser of the agent's own. It can be of this graphic or of any page. */
const byBrowser = (call) => /screenshot/i.test([call.rawInput?.tool, call._meta?.claudeCode?.toolName, call.name, call.title].find((name) => typeof name === 'string') ?? '');

/** Every text in a result, however deep the agent put it. */
function texts(value, depth = 9) {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' && depth ? Object.values(value).flatMap((part) => texts(part, depth - 1)) : [];
}

/** What a shell was told to run. Codex names the shell and puts the command in quotes behind it. */
function insideShell(command) {
  const [, program, told] = /^\s*("[^"]+"|'[^']+'|\S+)(?:\s+[-/][\w-]+)*?\s+(?:-[a-z]*c|-command|\/c)\s+([\s\S]+)$/i.exec(command) ?? [];
  if (!program || !/(^|[\\/])(bash|sh|zsh|dash|powershell|pwsh|cmd)(\.exe)?$/i.test(program.replace(/^["']|["']$/g, ''))) return command;
  const text = told.trim();
  if (/^'[\s\S]*'$/.test(text)) return text.slice(1, -1).replace(/'(?:\\'|"'")'/g, "'");
  return /^"[\s\S]*"$/.test(text) ? text.slice(1, -1).replace(/\\(["\\$`])/g, '$1') : text;
}

/** The pictures that a shell writes with the noacg command: where, and of which graphic.
 *  @param {string} from the folder where the command runs */
function shotsInShell(command, from) {
  let here = from;
  // An absolute one stays as it was written: there are more ways to write it.
  const at = (place) => (path.isAbsolute(place) ? place : path.resolve(here, place));
  return insideShell(command).split(/&&|\|\||[;|\r\n]/).flatMap((part) => {
    const words = [...part.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c);
    if (/^(cd|chdir|set-location|push-location|pushd)$/i.test(words[0] ?? '')) {
      const to = words.slice(1).find((word) => !/^(-\w+|\/d)$/i.test(word));
      if (to) here = path.resolve(here, to);
      return [];
    }
    const verb = words.findIndex((word) => word === 'validate' || word === 'screenshot');
    if (verb < 1 || !/(^|[\\/])(noacg(\.cmd|\.ps1)?|cli(@\S+)?)$/i.test(words.slice(0, verb).findLast((word) => !word.startsWith('-')) ?? '')) return [];
    const rest = words.slice(verb + 1);
    const into = rest.flatMap((word, i) => (PICTURE_OUT.test(word) && rest[i + 1] ? [rest[i + 1]] : []));
    const of = rest.find((word, i) => !word.startsWith('-') && !rest[i - 1]?.startsWith('--'));
    return of ? into.map((file) => ({ file: at(file), of: at(of) })) : [];
  });
}

/**
 * Whether the agent looked at its work: 'after' its last change, only 'before' it, or 'never'. 'unsure'
 * when it looked, and nobody can tell how old that picture was.
 * @param {{ at: number, changed: boolean, picture: boolean, made: number|null }[]} log finished calls in order
 */
export function looked(log) {
  const seen = log.filter(({ picture }) => picture);
  if (!seen.length) return 'never';
  const last = log.findLastIndex(({ changed }) => changed);
  const since = last < 0 ? 0 : log[last].at;
  const later = log.slice(last + 1).filter(({ picture }) => picture);
  if (later.some(({ made }) => made !== null && made >= since)) return 'after';
  return later.some(({ made }) => made === null) ? 'unsure' : 'before';
}

/** What an agent changed and saw while it worked on one message. */
export class Looks {
  #log = [];
  /** By the end of a picture's place: the graphic that a NoaCG tool made it of. */
  #named = new Map();
  #shell = [];
  /** The graphics whose pictures the agent's program saved as files, without a word about their names. */
  #saved = new Set();
  #painted = [];
  /** A shell made pictures with the NoaCG tool, and its command does not tell where. */
  #vague = false;

  /** What was heard before this message, so that a picture from then can still be opened. */
  #earlier = [];

  /** @param {Looks|null} [before] those of the message before this one */
  constructor(project, before = null) {
    this.project = project;
    if (!before) return;
    this.#named = new Map(before.#named);
    this.#shell = [...before.#shell];
    this.#earlier = [...before.#earlier, ...before.#log].slice(-1000);
  }

  /** @param {object} call one that ended
   *  @param {{ at: number, changed: string[], made: number|null, own: string|null, assets?: string[] }} about `changed`: the
   *   places of the files that it changed, `own`: where the agent's program keeps its pictures, `assets`: the
   *   files of the project, whose names in a result are no pictures of a graphic */
  hear(call, { at, changed, made, own, assets = [] }) {
    const raw = call.raw ?? call;
    const args = call.args ?? noacgCall(raw);
    const of = args && SHOWS.has(args.command) && typeof args.path === 'string' ? folderOf(this.project, args.path) : undefined;
    const opened = call.picture && !of ? this.#opened(raw, own, assets) : of;
    const shows = !call.picture ? undefined : opened === undefined && !args && byBrowser(raw) ? null : opened;
    // The names as the agent wrote them: without them a wrong answer could not be explained.
    this.#log.push({ at, kind: call.kind ?? null, name: call.name ?? null, byNoacg: Boolean(args), changed, picture: shows !== undefined, shows, made: shows === null ? null : made, files: namedFiles(call).slice(0, 3) });
    if (makesPicture(raw)) this.#painted.push(String(raw.rawInput?.ImageName ?? '').toLowerCase());
    if (of) {
      const ours = new Set(assets.map(nameOf));
      for (const text of texts([raw.content, raw.rawOutput])) for (const [name] of text.matchAll(NAMED)) if (!ours.has(nameOf(name))) this.#named.set(partsOf(name).join('/'), of);
      if (call.name === 'call_mcp_tool' && (args.screenshots || args.command === 'screenshot')) this.#saved.add(of);
    }
    if (call.kind === 'execute' && !args) {
      const command = commandOf(call.rawInput);
      const shots = shotsInShell(command, path.resolve(this.project, typeof call.rawInput?.cwd === 'string' ? call.rawInput.cwd : '.'));
      this.#shell.push(...shots.map((one) => ({ file: placeOf(this.project, one.file), of: folderOf(this.project, one.of) })));
      if (!shots.some(({ file, of }) => !/\$/.test(file + of)) && /\bnoacg\b[\s\S]*\b(screenshot|--screenshots)\b/i.test(command)) this.#vague = true;
    }
  }

  /** A tool of the agent's program can still run while its pictures are opened. */
  began(call) {
    const args = call.args ?? noacgCall(call);
    if (call.name === 'call_mcp_tool' && args && typeof args.path === 'string' && (args.screenshots || args.command === 'screenshot')) this.#saved.add(folderOf(this.project, args.path));
  }

  /** The place of the graphic on a picture that was opened from a file. Null when it is one of the
   *  NoaCG tool and nobody can tell of which graphic. Undefined when it is another picture. */
  #opened(raw, own, assets) {
    const file = openedPicture(raw);
    if (file === null) return undefined;
    const places = formsOf(file).map((form) => placeOf(this.project, form));
    const shot = this.#shell.findLast((one) => places.some((place) => within(one.file, place)));
    if (shot) return shot.of;
    const named = this.#namedLike(formsOf(file).map(partsOf));
    if (named !== undefined) return named;
    if (this.#vague && !assets.some((asset) => places.includes(placeOf(this.project, asset)))) return null;
    if (!own || !this.#saved.size || !places.some((place) => within(placeOf(this.project, own), place))) return undefined;
    if (this.#painted.some((painted) => painted && nameOf(file).startsWith(painted))) return undefined;
    return this.#saved.size === 1 ? [...this.#saved][0] : null;
  }

  /** The graphic of the named picture whose place is most like this one. Null when two fit as well. */
  #namedLike(forms) {
    let best = 0;
    let of = new Set();
    for (const [end, graphic] of this.#named) {
      const n = Math.max(...forms.map((form) => alike(form, end.split('/'))));
      if (n > best) [best, of] = [n, new Set()];
      if (n && n === best) of.add(graphic);
    }
    return of.size > 1 ? null : [...of][0];
  }

  /** The place of the graphic that a call shows, as it begins. Null and undefined mean what they mean in `#opened`.
   *  @param {string|null} own where the agent's program keeps its pictures @param {string[]} assets the files of the project */
  shows(call, own, assets) {
    const args = call.args ?? noacgCall(call);
    if (!args) return this.#opened(call.raw ?? call, own, assets);
    return SHOWS.has(args.command) && typeof args.path === 'string' ? folderOf(this.project, args.path) : undefined;
  }

  /** Whether it looked at one graphic. @param {string[]} graphics all of them, by their folders in the project
   *  @param {boolean} [ever] counts the messages before this one too */
  at(graphic, graphics, ever = false) {
    const own = placeOf(this.project, graphic);
    const inner = graphics.filter((one) => one !== graphic).map((one) => placeOf(this.project, one)).filter((place) => within(own, place));
    const is = (file) => within(own, file) && !inner.some((place) => within(place, file));
    return looked([...(ever ? this.#earlier : []), ...this.#log].map(({ at, changed, picture, shows, made }) => ({ at, made, changed: changed.some(is), picture: picture && (shows === null || is(shows)) })));
  }

  get pictures() { return this.#log.filter(({ picture }) => picture).length; }

  /** The last calls in their order, to find out why when an answer is wrong. */
  get order() {
    const short = (file) => (file ? path.relative(placeOf(this.project, '.'), file) || '.' : file);
    return this.#log.slice(-40).map((one) => ({ ...one, changed: one.changed.slice(0, 5).map(short), shows: short(one.shows) }));
  }
}
