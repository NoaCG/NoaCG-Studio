// The window that reads an Illustrator or PDF file. The file can come from anybody and the program that opens it is
// large, so it runs in a process of its own without any rights: it gets that one file and Creator's own few scripts,
// reaches nothing else, and hands back three things that src/pages.mjs looks at like a stranger's. A process that
// takes too long, or too much memory, is ended.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, session } from 'electron';
import { LARGEST, Unread } from '../src/pages.mjs';

export const SCHEME = 'noacg-pages';
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pdf');
const LIBRARY = path.join(HERE, '..', '..', 'node_modules', 'pdfjs-dist', 'build');
const SCRIPT = 'text/javascript';
const FILES = {
  'index.html': [path.join(HERE, 'index.html'), 'text/html'],
  'read.mjs': [path.join(HERE, 'read.mjs'), SCRIPT],
  'layers.mjs': [path.join(HERE, 'layers.mjs'), SCRIPT],
  'pdf.mjs': [path.join(LIBRARY, 'pdf.min.mjs'), SCRIPT],
  'worker.mjs': [path.join(LIBRARY, 'pdf.worker.min.mjs'), SCRIPT],
};
const POLICY = "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src blob: data:; font-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const ALL = `${SCHEME}://reader/`;
/** How long one page may take, and how much memory, in KB. */
const LIMITS = { patience: 60_000, memory: 1_500_000 };
/** What Creator's own process may grow by meanwhile, in KB: what the window makes can be kept there. */
const GROWS = 1_000_000;

let count = 0;

/** Reads one page.
 *  @param {string} file
 *  @param {{ page: number|null, signal: AbortSignal, patience?: number, memory?: number }} how `page` from 0, or null for the only one
 *  @returns {Promise<{ pages: string[] } | { drawing: string, picture: Buffer, report: string }>} `pages` when one has to be chosen */
export async function readPage(file, { page, signal, patience = LIMITS.patience, memory = LIMITS.memory }) {
  if ((await fs.stat(file)).size > LARGEST.file) throw new Unread('large');
  const bytes = await fs.readFile(file);
  signal.throwIfAborted();
  // New each time: what one file leaves in it never meets another one.
  const own = session.fromPartition(`creator-pages-${count += 1}`);
  const got = {};
  let window;
  let timer;
  let watch;
  let stop;
  let finished = false;
  try {
    return await new Promise((done, failed) => {
      const fail = (why) => failed(new Unread(why));
      stop = () => fail('stopped');
      signal.addEventListener('abort', stop, { once: true });
      /** What the window hands over, counted while it comes. */
      const take = async (request, most) => {
        if (Number(request.headers.get('content-length')) > most) { fail('large'); throw new Error('Too large'); }
        const parts = [];
        let size = 0;
        for await (const part of request.body ?? []) {
          size += part.length;
          if (size > most) { fail('large'); throw new Error('Too large'); }
          parts.push(part);
        }
        return Buffer.concat(parts);
      };
      own.protocol.handle(SCHEME, async (request) => {
        const what = request.url.startsWith(ALL) ? request.url.slice(ALL.length) : '';
        const answer = (body, type) => new Response(body, { headers: { 'content-type': type, 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
        if (request.method === 'GET') {
          if (Object.hasOwn(FILES, what)) return answer(await fs.readFile(FILES[what][0]), FILES[what][1]);
          if (what === 'file') return answer(bytes, 'application/octet-stream');
          if (what === 'ask') return answer(JSON.stringify({ page }), 'application/json');
        } else if (request.method === 'POST') {
          const [, kind] = /^give\/(\w+)$/.exec(what) ?? [];
          if (['drawing', 'picture', 'report', 'pages', 'failed'].includes(kind) && !(kind in got)) {
            got[kind] = null;
            got[kind] = await take(request, LARGEST[kind] ?? LARGEST.report);
            if (kind === 'failed') { finished = true; fail(whyOf(got.failed)); }
            return answer('', 'text/plain');
          }
          if (kind === 'done') {
            finished = true;
            if (got.pages) { try { done({ pages: pagesIn(got.pages) }); } catch { fail('other'); } }
            else if (got.drawing && got.picture && got.report) done({ drawing: got.drawing.toString('utf8'), picture: got.picture, report: got.report.toString('utf8') });
            else fail('other');
            return answer('', 'text/plain');
          }
        }
        return new Response('', { status: 404 });
      });
      // Nothing but that, whatever a file brings it to ask for.
      const known = new Set([...Object.keys(FILES), 'file', 'ask', ...['drawing', 'picture', 'report', 'pages', 'failed', 'done'].map((kind) => `give/${kind}`)].map((one) => ALL + one));
      own.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !known.has(url) && !url.startsWith(`blob:${SCHEME}://`) && !url.startsWith('data:') }));
      void own.setProxy({ proxyRules: 'http://0.0.0.0:1', proxyBypassRules: '<-loopback>' });
      own.setSpellCheckerEnabled(false);
      own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
      own.setPermissionCheckHandler(() => false);
      own.on('will-download', (event) => event.preventDefault());
      window = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, disableDialogs: true, backgroundThrottling: false, spellcheck: false } });
      const { webContents } = window;
      webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      webContents.setAudioMuted(true);
      webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      webContents.on('will-navigate', (event) => event.preventDefault());
      webContents.on('render-process-gone', () => fail('gone'));
      webContents.on('did-fail-load', () => fail('other'));
      window.on('closed', () => fail('gone'));
      timer = setTimeout(() => fail('slow'), patience);
      const before = sizeIn(app.getAppMetrics(), process.pid);
      let [without, patient] = [0, 40];
      watch = setInterval(() => {
        const pid = webContents.isDestroyed() ? 0 : webContents.getOSProcessId();
        const all = app.getAppMetrics();
        // One that ends while its page still loads is not always told of. Its first start can take a while on a slow computer.
        if (sizeIn(all, pid) && !webContents.isCrashed()) [without, patient] = [0, 8];
        else if ((without += 1) > patient) fail('gone');
        if (pid && (sizeIn(all, pid) > memory || sizeIn(all, process.pid) > before + GROWS)) fail('memory');
      }, 250);
      window.loadURL(`${ALL}index.html`).catch(() => fail('other'));
    });
  } finally {
    clearTimeout(timer);
    clearInterval(watch);
    signal.removeEventListener('abort', stop);
    if (window && !window.isDestroyed()) {
      // One that is busy for ever hears nothing else.
      if (!finished) window.webContents.forcefullyCrashRenderer();
      window.destroy();
    }
    own.protocol.unhandle(SCHEME);
  }
}

const sizeIn = (all, pid) => all.find((one) => one.pid === pid)?.memory.workingSetSize ?? 0;
const whyOf = (bytes) => { try { return String(JSON.parse(bytes).why).slice(0, 80); } catch { return 'other'; } };
function pagesIn(bytes) {
  const all = JSON.parse(bytes);
  if (!Array.isArray(all) || all.length < 2 || all.length > 50) throw new Unread('other');
  return all.map((one) => String(one).slice(0, 80));
}
