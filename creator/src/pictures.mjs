// Whether an agent received a picture, told from what its program reports. The agent's words, a
// request for a picture and the name of a saved one never count.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { noacgCall, pathsOf } from './policy.mjs';

const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;
const IMAGE_TYPE = /^image\//i;
const typeOf = (part) => [part.mimeType, part.mime_type, part.media_type].find((type) => typeof type === 'string') ?? '';
const results = (call) => [call.content, call.rawOutput, call._meta];

/** Whether something in a result fits, however deep the agent put it. */
function find(value, fits, depth = 9) {
  if (value === null || value === undefined || depth === 0) return false;
  if (fits(value)) return true;
  return typeof value === 'object' && Object.values(value).some((part) => find(part, fits, depth - 1));
}

/** The picture itself, inside the result. */
const holdsImage = (part) => typeof part === 'object'
  && (part.type === 'image' || IMAGE_TYPE.test(typeOf(part)))
  && [part.data, part.blob, part.source?.data].some((data) => typeof data === 'string' && data !== '');
/** A picture that is named in a result. Only the result of opening that picture may use this. */
const namesImage = (part) => typeof part === 'object' && (part.type === 'image' || IMAGE_TYPE.test(typeOf(part)) || (part.type === 'resource_link' && IMAGE_FILE.test(part.uri ?? '')));
/** What Antigravity answers when its model opened a picture. */
const saysShown = (part) => typeof part === 'string' && /^\s*Showing binary file of type image\//.test(part);

/** The picture file that a call opens, or null. */
export function openedPicture(call) {
  if (call.kind !== 'read' || noacgCall(call)) return null;
  const named = [...pathsOf(call), ...Object.values(call.rawInput ?? {})].find((file) => typeof file === 'string' && IMAGE_FILE.test(file));
  if (!named) return null;
  try { return named.startsWith('file:') ? fileURLToPath(named) : named; } catch { return named; }
}

/** Whether this call gave the agent a picture. Claude Code and Codex get it inside the result.
 *  Antigravity saves the pictures of a tool as files and names them there. Its model sees one only
 *  when it opens the file, and that result describes the picture without holding it. */
export function gotPicture(call) {
  if (find(results(call), holdsImage)) return true;
  if (call.status !== 'completed' || call.kind !== 'read' || noacgCall(call)) return false;
  return find(results(call), saysShown) || (openedPicture(call) !== null && find(results(call), namesImage));
}

/** When the picture was made. One that is opened from a file can be older than the last change. The
 *  clock of the disk can run a few milliseconds behind. */
export function madeAt(call, project, now) {
  try { return Math.min(now, fs.statSync(path.resolve(project, openedPicture(call))).mtimeMs + 50); } catch { return now; }
}

/**
 * The files an agent changed after it saw its own design, and saw again after the change.
 * @param {{ at: number, own: string[], call: object, made: number }[]} log finished calls in order:
 *   when, the files the agent itself changed, and when the picture in it was made
 */
export function corrections(log) {
  const first = log.find((entry) => entry.own.length);
  const seen = (entry, since) => entry.call.picture && entry.made >= since;
  return [...new Set(log
    .filter(({ at }, i) => log.slice(0, i).some((entry) => seen(entry, first.at)) && log.slice(i + 1).some((entry) => seen(entry, at)))
    .flatMap((entry) => entry.own))];
}

/** The form of a value: field names and kinds, never what is in them. */
export function shape(value, depth = 6) {
  if (Array.isArray(value)) return depth ? value.slice(0, 3).map((part) => shape(part, depth - 1)) : 'list';
  if (value === null || typeof value !== 'object') return value === null ? 'null' : typeof value;
  if (!depth) return 'object';
  return Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined).slice(0, 12).map(([name, part]) => [
    /^\w{1,30}$/.test(name) ? name : '(name)',
    /^(type|kind|status|mime_?type|media_type)$/i.test(name) && typeof part === 'string' && /^[\w/+.-]{1,40}$/.test(part) ? part : shape(part, depth - 1),
  ]));
}

/** How each call about pictures looked, so that a way this program does not know can be told from
 *  an agent that never looked. Equal ones are counted together. */
export function pictureCalls(log) {
  const found = new Map();
  for (const { call } of log) {
    const args = noacgCall(call);
    const about = args ? args.command === 'screenshot' || args.screenshots : openedPicture(call);
    if (!about && !call.picture) continue;
    const line = { call: args ? `noacg ${args.command}` : `${call.kind ?? 'unknown'}`, status: call.status, picture: Boolean(call.picture), form: shape((({ rawInput, content, rawOutput, _meta }) => ({ rawInput, content, rawOutput, _meta }))(call.raw ?? call)) };
    const key = JSON.stringify(line);
    found.set(key, { ...line, count: (found.get(key)?.count ?? 0) + 1 });
  }
  return [...found.values()].slice(0, 20);
}
