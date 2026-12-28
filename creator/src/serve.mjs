// Shows a template from elsewhere as it is on the disk. It only reads. What such a template expects around it,
// an SPX server, an OGraf player or CasparCG, is added to the answer and never to a file.
import { createReadStream, watch } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { withFrameClient } from '@noacg/cli/dist/preview/frame.js';
import { FRAME_FEATURES } from '@noacg/cli/dist/preview/page.js';
import { READ } from './elsewhere.mjs';
import { ografPlayer, pageServer, spxServer } from './plays.mjs';

const TYPES = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', map: 'application/json', txt: 'text/plain', csv: 'text/csv', xml: 'text/xml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', ico: 'image/x-icon',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm',
};
const typeOf = (name) => { const type = TYPES[name.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream'; return /^text\/|json$/.test(type) ? `${type}; charset=utf-8` : type; };

/** Where Creator's own pages are. No file of a template is served from a folder with a dot. */
const PLAYER = '/.creator/ograf.html';
/** Goes with every request of the window that looks for the fields of a page. */
export const LISTENS = 'x-creator-listens';
/** So many missing files are named. */
const MOST = 20;

/** The address of a file in a frame. */
export const addressOf = (name) => `/${name.split('/').map(encodeURIComponent).join('/')}`;

/** Templates look for the SPX server in the page around them, and the browser keeps that one from them here. In
 *  the answer they find it in their own page. "self" is often a name of their own, for something with a parent. */
export const besideItself = (text) => text
  .replace(/\b(?:self|globalThis)\s*(?:\?\.|\.)\s*(?:top|parent)(?=\s*(?:\?\.|\.)\s*spx(?:Renderer|Data)\b)/g, 'window')
  .replace(/\bwindow\s*(?:\?\.|\.)\s*(?:top|parent)(?=\s*(?:\?\.|\.|\[\s*['"]|\)|\s*&&))/g, 'window')
  .replace(/(?<![\w$.])(?:top|parent)(?=\s*(?:\?\.|\.)\s*spx(?:Renderer|Data)\b)/g, 'window');

/** Puts a script before all others of a page. Not before its first line, which says how the page is read. */
function before(page, script) {
  const at = /<head\b[^<>]*>/i.exec(page) ?? /<html\b[^<>]*>/i.exec(page) ?? /^\s*<!doctype[^<>]*>/i.exec(page);
  const end = at ? at.index + at[0].length : 0;
  return `${page.slice(0, end)}<script>${script}</script>${page.slice(end)}`;
}

/** The letters that a page says it is written in. */
const lettersOf = (bytes) => /<meta\b[^<>]*\bcharset\s*=\s*["']?([\w-]{1,40})/i.exec(bytes.toString('latin1'))?.[1];
/** The answer is in UTF-8 whatever the file is in. An older one without a word about it is mostly from Windows. */
function inLetters(bytes, letters) {
  for (const [one, fatal] of [['utf-8', true], [letters, false], ['windows-1252', false]]) try { return new TextDecoder(one, { fatal }).decode(bytes); } catch { /* not in these */ }
  return bytes.toString('utf8');
}

/** The size that an OGraf graphic asks for. */
function sizeOf({ renderRequirements }) {
  const wants = (side) => { const { ideal, exact, max, min } = renderRequirements?.[0]?.resolution?.[side] ?? {}; const size = [exact, ideal, max, min].find((one) => Number.isInteger(one) && one >= 16 && one <= 8192); return size; };
  const [width, height] = [wants('width'), wants('height')];
  return width && height ? { width, height } : { width: 1920, height: 1080 };
}

/** The file that an address names, or null for one that is not to be served. A link is not followed. */
async function fileAt(root, address) {
  let parts;
  try { parts = decodeURIComponent(address).split('/').filter(Boolean); } catch { return null; }
  if (!parts.length || parts.some((part) => part.startsWith('.') || /[\\\0]/.test(part))) return null;
  const at = path.join(root, ...parts);
  try { return await fs.realpath(at) === at && (await fs.stat(at)).isFile() ? at : null; } catch { return null; }
}

/** The part of a file that a request asks for, or null for all of it. */
function partOf(range, size) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range ?? '') ?? [];
  if (!from && !to) return null;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

/** What is known of the graphic from its files. */
export async function aboutTemplate(dir, { format, at, title }) {
  if (format !== 'ograf') { await fs.access(path.join(dir, ...at.split('/'))); return { title, width: 1920, height: 1080, manifest: null }; }
  const text = await fs.readFile(path.join(dir, ...at.split('/')), 'utf8');
  let manifest;
  try { manifest = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('Its manifest cannot be read.'); }
  if (typeof manifest?.main !== 'string') throw new Error('Its manifest does not name its script.');
  return { title, ...sizeOf(manifest), manifest };
}

/**
 * @param {{ dir: string, note: { format: string, at: string }, embedIn: string, onChange: () => void }} options
 * @returns {Promise<{ origin: string, page: string, missing: () => string[], close: () => Promise<void> }>}
 *   `page` is the address in it that shows the graphic, `missing` the files that the page asked for last and that are not there
 */
export async function serveTemplate({ dir, note, embedIn, onChange }) {
  const root = await fs.realpath(dir);
  const page = note.format === 'ograf' ? PLAYER : addressOf(note.at);
  let letters; // how the page writes its letters
  const missing = new Set();
  let origin = null;
  const answer = async (request, response) => {
    // Every answer has it: a frame can show one without a file as well.
    response.setHeader('content-security-policy', ["default-src 'self' data: blob:", "script-src 'self' 'unsafe-inline' 'unsafe-eval'", "style-src 'self' 'unsafe-inline'", "connect-src 'self'", "form-action 'none'", "base-uri 'none'", `frame-ancestors ${embedIn}`].join('; '));
    // Another page on this computer can ask by another name for the same address.
    if (`http://${request.headers.host}` !== origin || !['GET', 'HEAD'].includes(request.method)) return void response.writeHead(403).end();
    const [address] = request.url.split('?');
    const first = address === page;
    // What the page wants of a test value is no file of anybody's.
    const listening = request.headers[LISTENS] !== undefined;
    if (first && !listening) missing.clear();
    const file = address === PLAYER ? PLAYER : await fileAt(root, address);
    if (!file) {
      if (!listening && missing.size < MOST && address !== '/favicon.ico') missing.add(address.slice(0, 200));
      return void response.writeHead(404).end();
    }
    const { size } = file === PLAYER ? { size: 0 } : await fs.stat(file);
    const written = file === PLAYER || (note.format !== 'ograf' && /\.(html?|m?js|css)$/i.test(file) && size <= READ);
    // A video goes to a place in it only when that place can be asked for.
    const part = written ? null : partOf(request.headers.range, size);
    response.writeHead(part ? 206 : 200, {
      ...(!written && { 'accept-ranges': 'bytes', 'content-length': part ? part.end - part.start + 1 : size }), ...(part && { 'content-range': `bytes ${part.start}-${part.end}/${size}` }),
      'content-type': file === PLAYER ? 'text/html; charset=utf-8' : typeOf(file), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'permissions-policy': FRAME_FEATURES.map((one) => `${one}=(self)`).join(', '),
    });
    if (request.method === 'HEAD') return void response.end();
    if (file === PLAYER) {
      const { manifest, width, height } = await aboutTemplate(root, note);
      const main = new URL(manifest.main, `${origin}${addressOf(note.at)}`);
      const script = `(${ografPlayer})(${JSON.stringify({ main: main.origin === origin ? main.href : null, width, height }).replaceAll('<', '\\u003c')})`;
      return void response.end(withFrameClient(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}</style></head><body><script type="module">${script}</script></body></html>`, embedIn));
    }
    if (written) {
      const bytes = await fs.readFile(file);
      if (first) letters = lettersOf(bytes);
      const text = note.format === 'spx' && !/\.css$/i.test(file) ? besideItself(inLetters(bytes, letters)) : inLetters(bytes, letters);
      return void response.end(first ? withFrameClient(before(text, `(${note.format === 'spx' ? spxServer : pageServer})()`), embedIn) : text);
    }
    // It may have grown by now.
    if (!size) return void response.end();
    createReadStream(file, part ?? { end: size - 1 }).on('error', () => response.destroy()).pipe(response);
  };
  const server = http.createServer((request, response) => { answer(request, response).catch(() => response.destroy()); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  let look = null;
  // Creator looks by itself after its own work. This one hears of another program.
  let watcher = null;
  try { watcher = watch(root, { recursive: true }, () => { clearTimeout(look); look = setTimeout(onChange, 150); }); watcher.on('error', () => {}); } catch { /* not on every disk */ }
  const closed = new Promise((resolve) => { server.once('close', resolve); });
  return {
    origin, page, missing: () => [...missing],
    close: () => { clearTimeout(look); watcher?.close(); server.close(); server.closeAllConnections(); return closed; },
  };
}
