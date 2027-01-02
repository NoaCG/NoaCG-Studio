// A permission question in plain words, for a person who does not read scripts. The agent's own title
// is never repeated as if it were true. The whole call stays one click away.
import { describe, plain } from './ask.mjs';
import { openedPicture } from './pictures.mjs';
import { commandOf, goesOutside, HIDDEN, leadsOut, makesPicture, noacgCall, pathsOf, placeToRead, SEARCHES, SECRETS, SETS, UNKNOWN, webCall } from './policy.mjs';

/** What a command is known to do. Only a help: a command that fits none can still do anything. */
const EFFECTS = [
  [/\b(rm|rmdir|del|erase|rd|unlink|Remove-Item)\b/i, 'delete files'],
  [/\b(npm|pnpm|yarn|pip3?|winget|choco|scoop|brew|apt(-get)?)\s+(i|install|add|ci)\b|\b(npx|uvx)\b|Install-(Module|Package)/i, 'install or fetch programs'],
  [/\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|ssh|scp|ftp)\b|https?:\/\//i, 'use the internet'],
  [/\bgit\s+push\b|\bgh\s/i, 'send work to GitHub'],
  [/noacg[^;&|]*\s(save|pack)\b/i, 'send work to a NoaCG library'],
  [/noacg[^;&|]*\slogin\b/i, 'sign in to NoaCG'],
  [/noacg[^;&|]*\soperate\b/i, 'run a show'],
  [/\b(sudo|runas|Set-ExecutionPolicy|reg(\.exe)?\s+(add|delete))\b/i, 'change settings of this computer'],
];

/**
 * @param {string} name the agent, as the person knows it
 * @param {object} request from the session: what kind of call it is
 * @param {object} call everything the agent told about it
 * @param {string} [project] its folder: a file in it is told by its place there
 * @returns {{ text: string, may: string[], places: string[], details: string, command?: string, web?: boolean }}
 */
export function explain(name, request, call, project) {
  const details = describe(request, call);
  const args = noacgCall(call);
  // Of a NoaCG command those that the question is about: it can name others in the project.
  const places = (request.places ?? pathsOf(call)).map((file) => (project && placeToRead(project, file)) || file);
  const raw = call.rawInput ?? {};
  const say = (text, may = []) => ({ text: `${name} wants to ${text}`, may, places, details });
  const where = { [SETS]: 'a settings file of this project', [HIDDEN]: 'a hidden part of a file of this project' }[request.why] ?? 'a file outside this project';
  if (args?.command === 'save') return say('save a graphic to your NoaCG library');
  if (args?.command === 'pack') return say('pack the graphics together. This can also send them to your NoaCG library');
  if (args && request.why === UNKNOWN) return say('use the NoaCG tools for a step that Creator does not know');
  if (args) return say(`use the NoaCG tools on ${{ [SETS]: 'a settings folder of this project', [HIDDEN]: where }[request.why] ?? 'a place outside this project'}`);
  // Codex names the server and the tool, but not when it asks while several such steps wait.
  if (call.title === 'MCP tool call approval' && typeof raw.serverName === 'string') {
    return raw.serverName === 'noacg' ? say('use the NoaCG tools, and does not say for which step') : { ...say('use a tool that is not part of Creator'), command: plain(raw.description ?? raw.serverName) };
  }
  if (typeof raw.server === 'string' && !call._meta?.claudeCode) return { ...say('use a tool that is not part of Creator'), command: plain([raw.server, raw.tool].filter(Boolean).join(': ')) };
  if (request.what === 'edit') return places.length ? say(`change ${where}`) : say('change a file, and does not say which one');
  if (call.noacgTool && call.title === 'doom_loop') return say('take the same step again. It may be stuck');
  if (goesOutside(call)) return say('go to a folder outside this project');
  const beyond = leadsOut(call) ? ', and maybe search outside this project' : '';
  if (request.why === SEARCHES) return say('search for files, maybe outside this project');
  if (request.why === SECRETS) return say(`read a file that can hold keys or passwords${beyond}`);
  if (request.what === 'read') return places.length ? say(`read ${where}${where.endsWith('of this project') ? beyond : ''}`) : say('read a file, and does not say which one');
  if (request.what === 'command') {
    const command = commandOf(raw) || call.title || '';
    if (!command) return say('take a step that it does not describe');
    return {
      ...say('run a command on this computer', EFFECTS.filter(([sign]) => sign.test(command)).map(([, effect]) => effect)),
      command: command.split(/\r?\n/).map((line) => plain(line).replace(/\\(["\\])/g, '$1')).join('\n'),
    };
  }
  if (request.what === 'web') {
    const { url, Url, query, Query } = raw;
    const where = webCall(call) === 'search' ? query ?? Query : url ?? Url;
    return { ...say(webCall(call) === 'search' ? 'search the web' : 'open a web page'), command: typeof where === 'string' ? plain(where) : '', web: true };
  }
  if (request.what === 'picture') return say(`make a picture from ${[SETS, HIDDEN].includes(request.why) ? where : 'one outside this project'}`);
  return say('use a tool that Creator does not know');
}

const DOING = { scaffold: 'Starting a graphic', picture: 'Putting a picture in', fonts: 'Getting a typeface', validate: 'Checking the graphic', screenshot: 'Checking the graphic', inspect: 'Checking the graphic', docs: 'Reading', types: 'Reading' };

/** What an agent is doing now, in a few words, or null when only it knows. */
export function doing(call) {
  if (call.args) return DOING[call.args.command] ?? null;
  if (makesPicture(call)) return 'Making a picture';
  if (webCall(call)) return 'Looking on the web';
  if (openedPicture(call)) return 'Looking at a picture';
  return { edit: 'Changing files', delete: 'Changing files', move: 'Changing files', read: 'Reading', search: 'Reading' }[call.kind] ?? null;
}
