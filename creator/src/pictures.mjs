// Whether an agent received a picture, told from what its program reports. The agent's words, a
// request for a picture and the name of a saved one never count.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makesPicture, noacgCall, pathsOf } from './policy.mjs';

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
const namesImage = (part) => typeof part === 'object' && (part.type === 'image' || IMAGE_TYPE.test(typeOf(part)));
/** What Antigravity answers when its model opened a picture. */
const saysShown = (part) => typeof part === 'string' && /^\s*Showing binary file of type image\//.test(part);

/** The picture that an agent made with its image model, when the result holds it. @returns {Buffer|null} */
export function madePicture(call) {
  let found = null;
  if (makesPicture(call)) find(results(call), (part) => { if (holdsImage(part)) found = [part.data, part.blob, part.source?.data].find((data) => typeof data === 'string' && data); return Boolean(found); });
  return found && Buffer.from(found, 'base64');
}

/** The same picture from the folder where the agent's program keeps it, when the result only speaks of
 *  it. Antigravity names the file after the picture: "<name>_<time>.jpg". @returns {Buffer|null} */
export function savedPicture(call, folder) {
  if (!folder || !makesPicture(call)) return null;
  const name = call.rawInput?.ImageName;
  try {
    const [newest] = fs.readdirSync(folder)
      .filter((file) => IMAGE_FILE.test(file) && (typeof name !== 'string' || file.startsWith(name)))
      .map((file) => ({ file: path.join(folder, file), ...fs.lstatSync(path.join(folder, file)) }))
      .filter(({ mode, size, mtimeMs }) => (mode & fs.constants.S_IFMT) === fs.constants.S_IFREG && size < 50e6 && mtimeMs >= (call.began ?? 0) - 2000)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    return newest ? fs.readFileSync(newest.file) : null;
  } catch { return null; }
}

/** The files a call names, also under a field that only its own program knows. Never its free text. */
const namedFiles = (call) => [...pathsOf(call), ...Object.entries(call.rawInput ?? {}).filter(([name]) => /path|file|uri/i.test(name)).map(([, file]) => file)].filter((file) => typeof file === 'string');

/** The picture file that a call opens, or null. */
export function openedPicture(call) {
  if (call.kind !== 'read' || noacgCall(call)) return null;
  const named = namedFiles(call).find((file) => IMAGE_FILE.test(file) && !/[*?]/.test(file));
  if (!named) return null;
  try { return named.startsWith('file:') ? fileURLToPath(named) : named; } catch { return named; }
}

/** Whether this call gave the agent a picture. Claude Code and Codex get it inside the result.
 *  Antigravity saves the pictures of a tool as files and names them there, so what its
 *  `call_mcp_tool` returns never counts. Its model sees a picture only when it opens the file, and
 *  that result describes the picture without holding it. */
export function gotPicture(call) {
  // A picture it made with an image model shows that picture, not the graphic.
  if (call.name === 'call_mcp_tool' || makesPicture(call)) return false;
  // A failed noacg validate still shows its pictures. A failed read shows nothing.
  if (call.kind === 'read' && call.status !== 'completed') return false;
  if (find(results(call), holdsImage)) return true;
  if (call.kind !== 'read' || noacgCall(call)) return false;
  return find(results(call), saysShown) || (openedPicture(call) !== null && find(results(call), namesImage));
}

/** When the picture was made, or null when that cannot be told. One that is opened from a file can be
 *  older than the last change. The clock of the disk can run a few milliseconds behind. */
export function madeAt(call, project, now) {
  const file = openedPicture(call);
  if (file === null) return now;
  try { return Math.min(now, fs.statSync(path.resolve(project, file)).mtimeMs + 50); } catch { return null; }
}

/**
 * The files an agent changed after it saw its own design, and saw again after the change.
 * @param {{ at: number, own: string[], call: object, made: number|null }[]} log finished calls in order:
 *   when, the files the agent itself changed, and when the picture in it was made
 */
export function corrections(log) {
  const first = log.find((entry) => entry.own.length);
  if (!first) return [];
  const seen = (entry, since) => entry.call.picture && entry.made !== null && entry.made >= since;
  return [...new Set(log
    .filter(({ at }, i) => log.slice(0, i).some((entry) => seen(entry, first.at)) && log.slice(i + 1).some((entry) => seen(entry, at)))
    .flatMap((entry) => entry.own))];
}

/** The only words of a result that go into the receipt. */
const KNOWN_WORD = /^(text|image|media|file|content|diff|terminal|resource|resource_link|base64|url|(image|text|application)\/[\w.+-]{1,20})$/;

/** The form of a value: field names and kinds, never what is in them. */
export function shape(value, depth = 6) {
  if (Array.isArray(value)) return depth ? value.slice(0, 3).map((part) => shape(part, depth - 1)) : 'list';
  if (value === null || typeof value !== 'object') return value === null ? 'null' : typeof value;
  if (!depth) return 'object';
  return Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined).slice(0, 12).map(([name, part]) => [
    /^\w{1,30}$/.test(name) ? name : '(name)',
    typeof part === 'string' && KNOWN_WORD.test(part) ? part : shape(part, depth - 1),
  ]));
}

/** How each call about pictures looked, so that a way this program does not know can be told from
 *  an agent that never looked. Equal ones are counted together. */
export function pictureCalls(log) {
  const found = new Map();
  for (const { call, made } of log) {
    const args = noacgCall(call);
    const { rawInput, content, rawOutput, _meta } = call.raw ?? call;
    const told = JSON.stringify([content, rawOutput]) ?? '';
    const mentionsImage = /\bimage\/|\.(png|jpe?g|webp|gif)\b/i;
    // A read that names no file could be one of a picture too.
    const about = args ? args.command === 'screenshot' || args.screenshots
      : openedPicture(call) || (call.kind === 'read' && !namedFiles(call).length) || mentionsImage.test(JSON.stringify([rawInput, call.locations])) || mentionsImage.test(told);
    if (!about && !call.picture) continue;
    const line = { call: args ? `noacg ${args.command}` : `${call.kind ?? 'unknown'}`, status: call.status, picture: Boolean(call.picture), ...(made === null && { age: 'unknown' }), mentionsImage: mentionsImage.test(told), mentionsError: /error|cannot|can't|unable|not supported|failed/i.test(told), form: shape({ rawInput, content, rawOutput, _meta }) };
    const key = JSON.stringify(line);
    found.set(key, { ...line, count: (found.get(key)?.count ?? 0) + 1 });
  }
  return [...found.values()].slice(0, 20);
}
