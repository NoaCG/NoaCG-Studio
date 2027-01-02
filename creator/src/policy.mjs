// What an agent may do without a question: change files inside the project and use the NoaCG tools
// on paths inside the project. Everything else is a question for the person.
import fs from 'node:fs';
import path from 'node:path';
import { touchesForeign } from './elsewhere.mjs';

/** `fonts` can fetch a typeface: only from Google Fonts, with its licence, and only into the graphic. */
const NOACG_VERBS = new Set(['types', 'scaffold', 'picture', 'fonts', 'validate', 'inspect', 'screenshot', 'docs', 'save', 'pack']);
/** These can send work out of the project, so a person decides. `pack` also saves to the library of
 *  a person who is signed in to NoaCG. */
const ASK_VERBS = new Set(['save', 'pack']);

/** The real place of a path, links followed, also when its last parts do not exist yet. */
export function realPlace(file) {
  const rest = [];
  for (let at = file; ; at = path.dirname(at)) {
    let link;
    try {
      return path.join(fs.realpathSync.native(at), ...rest);
    } catch {
      link = fs.lstatSync(at, { throwIfNoEntry: false });
    }
    // A link that leads nowhere yet: a write through it would land at its target.
    if (link?.isSymbolicLink()) return path.join(realPlace(path.resolve(path.dirname(at), fs.readlinkSync(at))), ...rest);
    if (path.dirname(at) === at) return file;
    rest.unshift(path.basename(at));
  }
}

/** A dot folder or file (.git, .claude, .mcp.json), and the folders that Antigravity takes like its dot folders
 *  and the settings of OpenCode
 *  (src/brought.mjs): those can change what an agent is allowed to do. Windows leaves out dots and spaces at the end. */
const SETTINGS = /^(\.|(_agents?|opencode\.jsonc?)[. ]*$)/iu;
/** Often holds keys. */
const SECRET = /\.env(\.[^\\/]*)?[. ]*$/iu;

/** Some models write C:/folder as /C:/folder on Windows, and OpenCode asks with that. No other place can have such a
 *  name there, because a folder is never called "C:". */
export const withDrive = (file, platform = process.platform) => (platform === 'win32' ? file.replace(/^[\\/](?=[a-z]:[\\/])/i, '') : file);

/** Where a file really is that an agent names, from the folder of the project, or null where the system lets nobody look. */
export function placeFrom(root, file) {
  try { return realPlace(path.resolve(root, withDrive(file))); } catch { return null; }
}

/** Where a file is in the project, with "/" between the folders, links included, or null for one that is not in it. */
export function placeInProject(project, file) {
  if (typeof file !== 'string' || !file || file.includes('\0')) return null;
  // Two slashes lead to another computer, whatever follows.
  if (process.platform === 'win32' && /^[\\/]{2,}[a-z]:/i.test(file)) return null;
  const root = fs.realpathSync.native(project);
  const at = placeFrom(root, file);
  if (at === null) return null;
  const relative = path.relative(root, at);
  return path.isAbsolute(relative) || relative.split(path.sep)[0] === '..' ? null : relative.split(path.sep).join('/');
}

/** Inside the project, links included. A place for an agent's settings does not count. An empty file that only keeps
 *  its folder is none. */
export function insideProject(project, file) {
  const parts = placeInProject(project, file)?.split('/');
  if (parts?.at(-1) === '.gitkeep') parts.pop();
  return Boolean(parts) && !parts.some((part) => SETTINGS.test(part) || part.includes(':'));
}

/** Why files that are asked about are no matter of course although all of them lie in the project, or null when one does not. */
const lieInside = (project, files) => {
  const places = files.map((file) => placeInProject(project, file));
  return places.includes(null) ? null : places.some((place) => place.includes(':')) ? HIDDEN : SETS;
};

/** The same for the person to read: what lies elsewhere by its real place, where a link leads to. A name that cannot be
 *  looked up stays as it is. */
export const placeToRead = (project, file) => placeInProject(project, file) ?? (file.includes('\0') ? file : placeFrom(fs.realpathSync.native(project), file) ?? file);

const within = (folder, file) => { if (file === null) return false; const relative = path.relative(folder, file); return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative); };

/** The arguments of a NoaCG tool call, or null when the call is something else. `variant` is the kind of tool as the
 *  session took it from an agent that fills it in itself, and never what a model wrote among its arguments. */
export function noacgCall(call) {
  const raw = call.rawInput ?? {};
  // OpenCode puts the names of the server and the tool together. A server of the person's can have a name much like ours.
  if (call.noacgTool) return call.title === call.noacgTool && call.kind === 'other' && NOACG_VERBS.has(raw.command) ? raw : null;
  // Antigravity has one tool for every server's tools, reported as a command.
  if (call.name === 'call_mcp_tool') return raw.ServerName === 'noacg' && raw.ToolName === 'noacg' ? raw.Arguments ?? {} : null;
  // Grok too.
  if (call.variant === 'UseTool') return raw.tool_name === 'noacg__noacg' ? raw.tool_input ?? {} : null;
  // Claude Code names the tool in its own field, with the plugin before it when the person has NoaCG's
  // own plugin. Codex names the server and the tool.
  const claude = call._meta?.claudeCode?.toolName;
  if (claude !== undefined) return /^mcp__(plugin_noacg(-mcp)?_)?noacg__noacg$/.test(claude) ? raw : null;
  if (raw.server !== undefined) return raw.server === 'noacg' && raw.tool === 'noacg' ? raw.arguments ?? {} : null;
  const named = [call.name, call.title].some((name) => /^(mcp[_:]*)?noacg\W*_*\W*noacg\b/i.test(name ?? ''));
  const args = raw.arguments ?? raw;
  return named && call.kind !== 'execute' && NOACG_VERBS.has(args.command) ? args : null;
}

/** The command that a call runs, as the agent told it. */
export const commandOf = ({ command, cmd } = {}) => [command, cmd].flat().filter((part) => typeof part === 'string').join(' ');

/** An agent makes a new picture with its own image model, on the person's subscription. Codex reports
 *  this under a fixed title, Antigravity under its tool's name. */
export const makesPicture = (call) => call.name === 'generate_image' || /^Image(Gen|Edit)$/.test(call.variant ?? '')
  || (call.kind === 'other' && call.title === 'Image generation' && !call.name && !call._meta?.claudeCode && !call.rawInput?.server);

/** What an agent does on the web with its own tools, never with those of another server.
 *  @returns {'search'|'page'|null} */
export function webCall(call) {
  const raw = call.rawInput ?? {};
  const tool = call._meta?.claudeCode?.toolName ?? call.name;
  const own = { WebSearch: 'search', WebFetch: 'page', search_web: 'search', read_url_content: 'page' }[tool];
  if (own) return own;
  if (call.kind !== 'fetch' || raw.server || raw.serverName || /^mcp__/.test(tool ?? '')) return null;
  return typeof raw.query === 'string' && !raw.url ? 'search' : 'page';
}

const list = (value) => (Array.isArray(value) ? value : []);

/** OpenCode asks about a folder outside the project apart from what it wants there. */
export const goesOutside = (call) => Boolean(call.noacgTool) && call.kind === 'other' && typeof call.rawInput?.parentDir === 'string';
/** In the project, and still a question. */
export const SETS = 'such a file can hold settings';
export const HIDDEN = 'its name hides a part of a file';
/** Whether the words of a search can lead out of the folder that it names. */
export const leadsOut = (call) => [call.rawInput?.pattern, call.rawInput?.glob].some((pattern) => /\.\.|^([\\/]|\w:)/.test(pattern ?? ''));
/** A command of the NoaCG tools that came after this version of Creator. */
export const UNKNOWN = 'unknown NoaCG command';
/** Its words can lead out of the project, and need not. */
export const SEARCHES = 'it may search outside the project';
export const SECRETS = 'such a file often holds keys';

/** Every file a call names. */
export function pathsOf(call) {
  const raw = call.rawInput ?? {};
  const paths = [
    ...list(call.locations).map((at) => at?.path),
    ...list(call.content).filter((part) => part?.type === 'diff').map((part) => part.path),
    raw.file_path, raw.notebook_path, raw.path,
    ...(raw.changes && !Array.isArray(raw.changes) ? Object.keys(raw.changes) : []),
  ];
  return [...new Set(paths.filter((file) => typeof file === 'string' && file))];
}

/** Whether a NoaCG command is meant for a graphic that was made elsewhere. It would write its own files into it.
 *  A command that names no place works on the whole project. */
function onForeign(args, project, look) {
  if (['types', 'docs'].includes(args.command)) return false;
  const known = look();
  if (!Object.keys(known.elsewhere).length) return false;
  const named = [args.path, args.out, ...list(args.paths)].filter((file) => typeof file === 'string' && file);
  const root = realPlace(project);
  return (named.length ? named : ['.']).some((file) => {
    const at = placeFrom(root, file);
    // It counts as outside the project then, which is asked about.
    if (at === null) return false;
    const place = path.relative(root, at).split(path.sep).join('/');
    // One that holds the project holds all of it.
    return touchesForeign(place === '..' || place.startsWith('../') ? (within(at, root) ? '' : place) : place, known, !fs.existsSync(at));
  });
}

/** @param {string|null} [pictures] the only folder outside the project that `noacg picture` may read without a
 *   question, for an agent that keeps the pictures of all its conversations beside each other
 *  @param {() => { names: string[], elsewhere: Record<string, object> }} [known] the graphics, and those of them that were made elsewhere
 *  @param {string|null} [shown] a picture that Creator made for the agent, outside the project
 *  @returns {{ allow: boolean, never?: boolean, what: 'noacg'|'picture'|'web'|'edit'|'read'|'command'|'other', why: string }} `never`: the person is not asked about it either */
export function decide(call, project, pictures = null, known = () => ({ names: [], elsewhere: {} }), shown = null) {
  const args = noacgCall(call);
  if (args) {
    const what = 'noacg';
    // Two words in one, as "docs skill", are no command in any version: the tool says so, and the agent tries again.
    if (/^[a-z]+ [\w -]+$/.test(args.command)) return { allow: true, what, why: 'no NoaCG command' };
    if (!NOACG_VERBS.has(args.command)) return { allow: false, what, why: UNKNOWN };
    if (onForeign(args, project, known)) return { allow: false, never: true, what, why: 'this graphic was made elsewhere, and NoaCG commands would change its files' };
    if (ASK_VERBS.has(args.command)) return { allow: false, what, why: `noacg ${args.command} can send work out of the project` };
    // The tool server itself reads pictures only from the project and from the folder where the agent's
    // own image model puts them (src/connect.mjs). `file` is looked at when that folder is wider.
    // `background` is a word or a colour, or an image file.
    const picture = /[\\/.]/.test(args.background ?? '') ? [args.background] : [];
    const own = pictures && typeof args.file === 'string' && within(realPlace(pictures), placeFrom(project, args.file));
    // The person's own NoaCG plugin has a server without those limits.
    const free = /^mcp__plugin_/.test(call._meta?.claudeCode?.toolName ?? '');
    const file = (pictures || free) && !own ? args.file : undefined;
    // Only these write to `out`. Named with another command, the tool refuses it or leaves it out.
    const out = ['scaffold', 'psd', 'pack'].includes(args.command) ? args.out : undefined;
    const outside = [args.path, file, out, args.svg, ...(args.paths ?? []), ...picture].filter((file) => file !== undefined && !insideProject(project, file));
    return outside.length ? { allow: false, what, places: outside.filter((one) => typeof one === 'string'), why: lieInside(project, outside) ?? 'a NoaCG command names a place outside the project' } : { allow: true, what, why: `noacg ${args.command}` };
  }
  if (makesPicture(call)) {
    const from = [...list(call.rawInput?.ImagePaths), ...[call.rawInput?.image].flat().filter(Boolean)];
    return from.every((file) => insideProject(project, file))
      ? { allow: true, what: 'picture', why: 'a new picture' }
      : { allow: false, what: 'picture', why: lieInside(project, from.filter((file) => !insideProject(project, file))) ?? 'it uses a picture outside the project' };
  }
  if (webCall(call)) return { allow: false, what: 'web', why: 'it uses the web' };
  // OpenCode asks this before it reads or changes the file itself.
  if (goesOutside(call)) return pathsOf(call).length && shown && path.resolve(project, call.rawInput.filepath ?? '') === shown ? { allow: true, what: 'read', why: 'a picture from Creator' } : { allow: false, what: 'read', why: 'outside the project' };
  const what = { edit: 'edit', delete: 'edit', move: 'edit', read: 'read', search: 'read', execute: 'command' }[call.kind] ?? 'other';
  if (what !== 'edit' && what !== 'read') return { allow: false, what, why: what === 'command' ? 'a command' : 'something else than a file' };
  const paths = pathsOf(call);
  if (what === 'read' && paths.some((file) => SECRET.test(file))) return { allow: false, what, why: SECRETS };
  const asked = paths.filter((file) => !insideProject(project, file) && !(what === 'read' && shown && path.resolve(project, file) === shown));
  if (asked.length) return { allow: false, what, why: lieInside(project, asked) ?? 'outside the project' };
  if (leadsOut(call)) return { allow: false, what, why: SEARCHES };
  return paths.length ? { allow: true, what, why: 'inside the project' } : { allow: false, what, why: 'it does not say which file' };
}
