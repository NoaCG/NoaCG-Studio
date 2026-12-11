// `noacg preview`'s local server: the page a person watches a graphic on while it is being made
// (docs/work-specs/graphic-creator-in-claude-code/spec.md).
//
// Unlike every other verb it drives no bridge: no headless browser, no deployment, no key. It
// serves the package folder as it is on disk, so it starts in a second and works offline.
//
// TWO PORTS ON PURPOSE. The page (and, from phase 2, the route that writes a tuned value) lives
// on one loopback origin; the graphic and its generated control panel are served read-only from a
// second. A graphic is code an agent just wrote, and nothing has validated it yet: on its own
// origin it cannot reach the page, its token or any route that writes. The two frames still talk
// to each other, as they do on air, because the panel and the graphic share that second origin
// and a BroadcastChannel.

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, promises as fs, statSync, watch, type FSWatcher } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { cliVersion, configDir } from '../config.js';
import { UsageError } from '../output.js';
import { isLoopbackHostHeader } from '../playout/loopback.js';
import { secretMatches } from '../playout/token.js';
import { FRAMES_MARKER, isGeneratedFile } from '../workspace.js';
import { FRAME_FEATURES, previewPage } from './page.js';

/** The ports tried first, so a person's browser meets the same address again tomorrow. Clear of
 *  the dev-port block, the Bridge (8899) and the exported relay's range. Busy means any free port. */
const DEFAULT_PREVIEW_PORT = 4310;
/** With no page open and no request for this long, the server stops by itself. */
export const DEFAULT_IDLE_MS = 30 * 60_000;
const PANEL = 'controlpanel.html';
const MANIFEST = /\.ograf\.json$/i;
const BASE_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
/** Scaffold writes sources and manifest together; a source this much newer was edited after. */
const EDIT_TOLERANCE_MS = 2_000;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

export interface PreviewPackage {
  /** The package folder, symlinks resolved. */
  root: string;
  /** The graphic's HTML, relative to the root. */
  entry: string;
  name: string;
  width: number;
  height: number;
}

/** Read what the page needs from a package folder, or say why it is not one. */
export async function readPreviewPackage(dir: string): Promise<PreviewPackage> {
  let root: string;
  try {
    root = await fs.realpath(path.resolve(dir));
    if (!(await fs.stat(root)).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new UsageError(`preview takes a package folder, and "${dir}" is not one. A zip has to be unzipped first.`);
  }
  const names = (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
  const pages = names.filter((n) => /\.html?$/i.test(n) && n !== PANEL && !n.startsWith('.'));
  // A package is named by its manifest; a folder with a stray second page still has one graphic.
  const manifest = names.find((n) => MANIFEST.test(n));
  const named = manifest && pages.find((p) => p.replace(/\.html?$/i, '') === manifest.replace(MANIFEST, ''));
  const entry = named ?? (pages.length === 1 ? pages[0] : undefined);
  if (!entry) {
    throw new UsageError(
      pages.length === 0
        ? `"${dir}" has no graphic in it (no .html at its top). Make one with: noacg scaffold ... --out ${dir}`
        : `"${dir}" has ${pages.length} pages at its top (${pages.join(', ')}) and no manifest naming one. Run noacg validate on it first.`,
    );
  }
  const html = await fs.readFile(path.join(root, entry), 'utf8');
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1].trim();
  const format = /name=["']noacg-project-format["'][^>]*content=["'][^"']*?width=(\d+);\s*height=(\d+)/i.exec(html);
  return {
    root,
    entry,
    name: title || path.basename(root),
    width: format ? Number(format[1]) : 1920,
    height: format ? Number(format[2]) : 1080,
  };
}

/**
 * Is this file part of the graphic as a person edits it? The one rule the watcher and the edit
 * check share. Not: hidden files and folders, dependencies, an editor's temp files, and anything
 * under a folder of frames this tool wrote into the package (workspace.ts FRAMES_MARKER).
 * `rel` is relative to the root, with forward slashes. Generated files are the caller's question.
 */
function watched(root: string, rel: string): boolean {
  const parts = rel.split('/');
  if (parts.some((p) => p.startsWith('.') || p === 'node_modules') || /~$|\.tmp$|\.swp$/.test(rel)) return false;
  for (let depth = 1; depth < parts.length; depth++) {
    if (existsSync(path.join(root, ...parts.slice(0, depth), FRAMES_MARKER))) return false;
  }
  return true;
}

async function newestSource(root: string, under = ''): Promise<number> {
  let newest = 0;
  for (const entry of await fs.readdir(path.join(root, under), { withFileTypes: true })) {
    const rel = under ? `${under}/${entry.name}` : entry.name;
    // Asked of a folder as if it were a file in it, so a skipped folder is never walked.
    if (!watched(root, entry.isDirectory() ? `${rel}/x` : rel)) continue;
    if (entry.isDirectory()) newest = Math.max(newest, await newestSource(root, rel));
    else if (entry.isFile() && !isGeneratedFile(rel)) newest = Math.max(newest, (await fs.stat(path.join(root, rel))).mtimeMs);
  }
  return newest;
}

/**
 * Were the sources edited after the last `noacg validate`? Validate rewrites the generated half
 * every time, so the manifest's own time is the time of the last check. It matters to the page
 * because the control panel is part of that generated half: after an edit to the fields or the
 * buttons it is the old panel until the next check. The source digest cannot answer this here,
 * since it is taken over the template a bridge normalizes (digest.ts).
 */
export async function editedSinceCheck(pkg: PreviewPackage): Promise<boolean> {
  try {
    const names = await fs.readdir(pkg.root);
    const manifest = names.find((n) => MANIFEST.test(n));
    if (!manifest) return true;
    const checked = (await fs.stat(path.join(pkg.root, manifest))).mtimeMs;
    return (await newestSource(pkg.root)) > checked + EDIT_TOLERANCE_MS;
  } catch {
    return false;
  }
}

// ── The registry: one small file per previewed folder ─────────────────────────
//
// `noacg preview ./g` run a second time has to find the server the first run left behind, and
// `noacg preview stop ./g` has to be allowed to stop it. Both read this file. It sits in the
// per-user config folder with the scoped key and the Bridge's token, readable by that user only.

export interface PreviewRecord {
  url: string;
  port: number;
  contentPort: number;
  pid: number;
  dir: string;
  token: string;
}

function recordFile(root: string, stateDir: string): string {
  const key = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 16);
  return path.join(stateDir, `${key}.json`);
}

export function previewStateDir(): string {
  return path.join(configDir(), 'preview');
}

async function hello(port: number): Promise<{ dir?: string } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/hello`, { signal: AbortSignal.timeout(800) });
    return res.ok ? ((await res.json()) as { dir?: string }) : null;
  } catch {
    return null;
  }
}

/** A folder as the registry names it: symlinks resolved. Null when it is not there. */
export async function previewRoot(dir: string): Promise<string | null> {
  try {
    return await fs.realpath(path.resolve(dir));
  } catch {
    return null;
  }
}

/** The preview already serving this folder, or null. A record nothing answers for is removed. */
export async function findRunningPreview(root: string, stateDir = previewStateDir()): Promise<PreviewRecord | null> {
  const file = recordFile(root, stateDir);
  let record: PreviewRecord;
  try {
    record = JSON.parse(await fs.readFile(file, 'utf8')) as PreviewRecord;
  } catch {
    return null;
  }
  const answer = await hello(record.port);
  if (answer?.dir === root) return record;
  await fs.rm(file, { force: true });
  return null;
}

/** Ask a running preview to stop. True when it did. */
export async function stopPreview(record: PreviewRecord): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${record.port}/stop`, {
      method: 'POST',
      headers: { 'x-noacg-preview-token': record.token },
      signal: AbortSignal.timeout(2_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── The servers ────────────────────────────────────────────────────────────────

/** A browser names the page a cross-origin request came from; only this server's own page may ask. */
function originOk(req: IncomingMessage, own: string): boolean {
  const origin = req.headers.origin;
  return !origin || origin === own;
}

function send(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': type, ...BASE_HEADERS, ...extra });
  res.end(body);
}

/**
 * The file a request path names inside the package, or null when it must not be served: a path
 * that climbs out, a hidden file or folder, or anything reached through a symlink. The last is
 * checked by resolving the real path and requiring it to be the very path that was asked for.
 */
async function packageFile(root: string, pathname: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const parts = decoded.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '..' || p.startsWith('.') || p.includes('\\') || p.includes('\0'))) return null;
  const wanted = path.join(root, ...parts);
  try {
    if ((await fs.realpath(wanted)) !== wanted) return null;
    return (await fs.stat(wanted)).isFile() ? wanted : null;
  } catch {
    return null;
  }
}

async function listen(server: http.Server, preferred: number | undefined): Promise<number> {
  const attempt = (port: number) =>
    new Promise<number>((resolve, reject) => {
      const failed = (e: Error) => reject(e);
      server.once('error', failed);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', failed);
        resolve((server.address() as AddressInfo).port);
      });
    });
  if (preferred === undefined) return attempt(0);
  try {
    return await attempt(preferred);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    return attempt(0);
  }
}

export interface PreviewOptions {
  dir: string;
  /** The page's port. Unset: DEFAULT_PREVIEW_PORT, or any free port when that one is taken. */
  port?: number;
  idleMs?: number;
  /** Where the registry file goes (a test's own folder). */
  stateDir?: string;
}

export interface RunningPreview {
  url: string;
  contentUrl: string;
  record: PreviewRecord;
  /** The package as it was read at the start. */
  pkg: PreviewPackage;
  /** Stop serving and remove the registry file. */
  close(): Promise<void>;
  /** Resolves when the server has stopped, however that came about. */
  closed: Promise<void>;
}

export async function startPreview(options: PreviewOptions): Promise<RunningPreview> {
  const started = await readPreviewPackage(options.dir);
  // What the page is built from is read again whenever the folder changes: an edit can change the
  // graphic's size, its name, or which file it is. The folder itself stays the one it was.
  let pkg = started;
  const reread = async (): Promise<boolean> => {
    const now = await readPreviewPackage(pkg.root).catch(() => pkg); // Mid-rename: keep the last good read.
    const moved = now.entry !== pkg.entry || now.width !== pkg.width || now.height !== pkg.height || now.name !== pkg.name;
    pkg = now;
    return moved;
  };
  const stateDir = options.stateDir ?? previewStateDir();
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const token = randomBytes(24).toString('hex');
  const streams = new Set<ServerResponse>();
  let lastActive = Date.now();
  let pageOrigin = '';
  let contentOrigin = '';

  // The graphic and its panel: package files, read-only, with a policy that keeps their requests
  // on this origin and lets only the preview page frame them.
  const content = http.createServer((req, res) => {
    void (async () => {
      lastActive = Date.now();
      if (!isLoopbackHostHeader(req.headers.host) || !originOk(req, contentOrigin)) return send(res, 403, 'Refused.');
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Read-only.');
      const { pathname } = new URL(req.url ?? '/', contentOrigin);
      // The generated panel asks whether the exported package's relay is serving it. Answering
      // "no" keeps the console free of a 404 that reads like a fault in the graphic.
      if (pathname === '/relay/ping') return send(res, 200, '{"ok":false}', 'application/json; charset=utf-8');
      const file = await packageFile(pkg.root, pathname);
      if (!file) return send(res, 404, 'Not in this package.');
      res.writeHead(200, {
        'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        ...BASE_HEADERS,
        // The other half of the frame's `allow` (page.ts FRAME_FEATURES): the document agrees to it.
        'permissions-policy': FRAME_FEATURES.map((f) => `${f}=(self)`).join(', '),
        'content-security-policy': [
          "default-src 'self' data: blob:",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline'",
          "connect-src 'self'",
          "form-action 'none'",
          "base-uri 'none'",
          `frame-ancestors ${pageOrigin}`,
        ].join('; '),
      });
      if (req.method === 'HEAD') return void res.end();
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
    })().catch(() => res.destroy());
  });

  let finish: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => (finish = resolve));
  let closing: Promise<void> | null = null;

  const page = http.createServer((req, res) => {
    void (async () => {
      lastActive = Date.now();
      if (!isLoopbackHostHeader(req.headers.host) || !originOk(req, pageOrigin)) return send(res, 403, 'Refused.');
      const { pathname } = new URL(req.url ?? '/', pageOrigin);
      if (req.method === 'POST' && pathname === '/stop') {
        const presented = req.headers['x-noacg-preview-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, token)) return send(res, 403, 'Refused.');
        // Closing drops every connection, this one included: let the answer leave first.
        res.once('finish', () => void close());
        return send(res, 200, '{"ok":true}', 'application/json; charset=utf-8');
      }
      if (req.method !== 'GET') return send(res, 405, 'Not allowed.');
      if (pathname === '/') {
        await reread();
        // The frames may be framed by this address only, so `localhost` has to become it.
        if (req.headers.host !== new URL(pageOrigin).host) return send(res, 302, '', 'text/plain; charset=utf-8', { location: `${pageOrigin}/` });
        const html = previewPage({
          name: pkg.name,
          width: pkg.width,
          height: pkg.height,
          graphicUrl: `${contentOrigin}/${encodeURIComponent(pkg.entry)}`,
          panelUrl: existsSync(path.join(pkg.root, PANEL)) ? `${contentOrigin}/${PANEL}` : null,
          edited: await editedSinceCheck(pkg),
        });
        // The page frames the second origin and nothing else, and loads nothing from anywhere.
        return send(res, 200, html, 'text/html; charset=utf-8', {
          // A page hands a frame only what it holds itself (page.ts FRAME_FEATURES).
          'permissions-policy': FRAME_FEATURES.map((f) => `${f}=(self "${contentOrigin}")`).join(', '),
          'content-security-policy': `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src ${contentOrigin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
        });
      }
      if (pathname === '/hello') {
        return send(res, 200, JSON.stringify({ ok: true, app: 'noacg-preview', version: cliVersion(), dir: pkg.root, url: `${pageOrigin}/`, pid: process.pid }), 'application/json; charset=utf-8');
      }
      if (pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        res.write(': connected\n\n');
        streams.add(res);
        req.on('close', () => {
          streams.delete(res);
          lastActive = Date.now();
        });
        return;
      }
      return send(res, 404, 'Not found.');
    })().catch(() => res.destroy());
  });

  const port = await listen(page, options.port ?? DEFAULT_PREVIEW_PORT);
  // Next to the page's port when that is free, so the pair reads as one thing in a browser's history.
  const contentPort = await listen(content, port < 65535 ? port + 1 : undefined);
  pageOrigin = `http://127.0.0.1:${port}`;
  contentOrigin = `http://127.0.0.1:${contentPort}`;

  // ── Follow the folder ──
  let pending: NodeJS.Timeout | null = null;
  let graphicChanged = false;
  let panelChanged = false;
  const announce = () => {
    pending = null;
    const change = { graphic: graphicChanged, panel: panelChanged };
    graphicChanged = panelChanged = false;
    if (streams.size === 0) return;
    // `page`: the frame's size, name or address changed, so the page around it has to be built again.
    void Promise.all([reread(), editedSinceCheck(pkg)]).then(([page, edited]) => {
      const line = `data: ${JSON.stringify({ ...change, edited, page })}\n\n`;
      for (const stream of streams) stream.write(line);
    });
  };
  // One write reaches a watcher as several events, some of them late and some naming the folder
  // the file is in. A file is announced when its size or time is not what was last announced.
  const seen = new Map<string, string>();
  const changed = (rel: string): boolean => {
    let signature = 'gone';
    try {
      const stat = statSync(path.join(pkg.root, ...rel.split('/')));
      if (stat.isDirectory()) return false;
      signature = `${stat.size}:${stat.mtimeMs}`;
    } catch {
      // Removed: that is a change too, once.
    }
    if (seen.get(rel) === signature) return false;
    seen.set(rel, signature);
    return true;
  };
  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(pkg.root, { recursive: true }, (_event, file) => {
      if (!file) return;
      const rel = file.toString().split(path.sep).join('/');
      // Of the generated half only the panel and the manifest matter here: the panel is a frame,
      // and the manifest's time is the time of the last check. The docs change nothing shown.
      const generated = isGeneratedFile(rel);
      if (generated ? rel !== PANEL && !MANIFEST.test(rel) : !watched(pkg.root, rel)) return;
      if (!changed(rel)) return;
      if (rel === PANEL) panelChanged = true;
      else if (!generated) graphicChanged = true;
      // An agent's edit and a validate both write several files in a burst: one reload for it.
      if (pending) clearTimeout(pending);
      pending = setTimeout(announce, 120);
    });
    watcher.on('error', () => void close());
  } catch {
    // No watcher on this filesystem: the page still plays, and a browser reload shows an edit.
  }

  const heartbeat = setInterval(() => {
    for (const stream of streams) stream.write(': still here\n\n');
    if (!existsSync(pkg.root)) return void close();
    if (streams.size === 0 && Date.now() - lastActive > idleMs) void close();
  }, Math.min(20_000, Math.max(250, idleMs / 2)));
  heartbeat.unref();

  const record: PreviewRecord = { url: `${pageOrigin}/`, port, contentPort, pid: process.pid, dir: pkg.root, token };
  const file = recordFile(pkg.root, stateDir);
  await fs.mkdir(stateDir, { recursive: true });
  // Written whole or not at all: the command that started this is already polling for it.
  await fs.writeFile(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(`${file}.tmp`, file);

  function close(): Promise<void> {
    closing ??= (async () => {
      clearInterval(heartbeat);
      if (pending) clearTimeout(pending);
      watcher?.close();
      for (const stream of streams) stream.end();
      await fs.rm(file, { force: true });
      await Promise.all(
        [page, content].map(
          (server) =>
            new Promise<void>((resolve) => {
              server.close(() => resolve());
              server.closeAllConnections();
            }),
        ),
      );
      finish();
    })();
    return closing;
  }

  return { url: record.url, contentUrl: `${contentOrigin}/`, record, pkg: started, close, closed };
}
