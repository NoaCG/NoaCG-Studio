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
import { withFrameClient, type Live, type Selected } from './frame.js';
import { FRAME_FEATURES, previewPage, type TuneState } from './page.js';
import { controlOf, type Placement, readPlacement, readRootSelector, readRootVars, readSpeed, SPEED_RANGE, writePlacement, writeRootVar, writeSpeed } from './tune.js';

/** The ports tried first, so a person's browser meets the same address again tomorrow. Clear of
 *  the dev-port block, the Bridge (8899) and the exported relay's range. Busy means any free port. */
const DEFAULT_PREVIEW_PORT = 4310;
/** With no page open and no request for this long, the server stops by itself. */
export const DEFAULT_IDLE_MS = 30 * 60_000;
const PANEL = 'controlpanel.html';
const MANIFEST = /\.ograf\.json$/i;
/** Where the values a person tunes live: the style contract and the animation data. */
const STYLE = 'css/template.css';
const SCRIPT = 'js/template.js';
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

async function hello(port: number, patienceMs = 800): Promise<{ dir?: string; open?: number } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/hello`, { signal: AbortSignal.timeout(patienceMs) });
    return res.ok ? ((await res.json()) as { dir?: string; open?: number }) : null;
  } catch {
    return null;
  }
}

/** How many pages show a running preview right now. Asking changes nothing, unlike a status read. */
export async function previewPagesOpen(record: PreviewRecord): Promise<number> {
  return (await hello(record.port, 2_000))?.open ?? 0;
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
  // A closed port refuses at once, so the second, patient ask costs nothing when the server is
  // gone. It is for a server that is alive and busy: forgetting that one would start a second
  // preview of the same folder and leave the first with no way to be stopped.
  const answer = (await hello(record.port)) ?? (await hello(record.port, 4_000));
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

/** What `noacg preview status` prints: what the person did on the page since the agent last looked. */
export interface PreviewStatus {
  ok: true;
  url: string;
  dir: string;
  name: string;
  /** Pages showing this preview right now. With none, nothing below the line is known. */
  open: number;
  /** A source changed after the last `noacg validate`. */
  edited: boolean;
  /** The element the person clicked, or null, with how long ago they clicked it. */
  selected: (Selected & { secondsAgo: number }) | null;
  /** Values changed on the Tune tab since the last status read, one entry per value. */
  tuned: Array<{ name: string; file: string; from: string; to: string }>;
  onAir: boolean | null;
  state: Record<string, string> | null;
  /** Field id to the value the graphic shows. */
  fields: Record<string, string | null> | null;
}

/** Ask a running preview what its page has seen. Null when it does not answer. */
export async function previewStatus(record: PreviewRecord): Promise<PreviewStatus | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${record.port}/status`, { headers: { 'x-noacg-preview-token': record.token }, signal: AbortSignal.timeout(2_000) });
    return res.ok ? ((await res.json()) as PreviewStatus) : null;
  } catch {
    return null;
  }
}

const NOTHING_SHOWN: Live = { onAir: null, state: null, fields: null };

/** Text from a page, held to a length and to one line: what a graphic's frame reports is its own
 *  content, and the status prints it in a terminal. */
const short = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\p{Cc}+/gu, ' ').slice(0, max) : '');
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0);
const entries = (value: unknown, max: number): Array<[string, unknown]> | null => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).slice(0, max) : null);

/** What a page says it saw, kept to the shape and sizes status promises and nothing more. */
function readSeen(body: Record<string, unknown>): { selected: Selected | null; live: Live } {
  const s = body.selected as Record<string, unknown> | null | undefined;
  const field = s && (s.field as Record<string, unknown> | null | undefined);
  const box = (s && (s.box as Record<string, unknown> | null | undefined)) || {};
  const selected: Selected | null =
    s && typeof s === 'object' && short(s.selector, 400)
      ? {
          selector: short(s.selector, 400),
          tag: short(s.tag, 40),
          text: short(s.text, 200),
          field: field && typeof field === 'object' && short(field.id, 80) ? { id: short(field.id, 80), title: short(field.title, 160) } : null,
          html: short(s.html, 300),
          box: { x: whole(box.x), y: whole(box.y), width: whole(box.width), height: whole(box.height) },
        }
      : null;
  const l = (body.live as Record<string, unknown> | null | undefined) ?? {};
  const state = entries(l.state, 24)?.map(([k, v]) => [k.slice(0, 80), short(v, 80)]);
  const fields = entries(l.fields, 80)?.map(([k, v]) => [k.slice(0, 80), typeof v === 'string' ? v.slice(0, 300) : null]);
  return {
    selected,
    live: {
      onAir: typeof l.onAir === 'boolean' ? l.onAir : null,
      state: state ? Object.fromEntries(state) : null,
      fields: fields ? Object.fromEntries(fields) : null,
    },
  };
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

/** A small JSON object from a request body, or null: too big, not JSON, or not an object. */
async function jsonBody(req: IncomingMessage, cap = 2048): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return null;
  let text = '';
  for await (const chunk of req) {
    text += String(chunk);
    if (text.length > cap) return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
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
  // A second secret, for the page alone: it is in the page's own HTML, which the graphic's
  // origin cannot read. The registry's token stops the server; this one writes a tuned value.
  const tuneToken = randomBytes(24).toString('hex');
  /** Each open page's event stream, with the name that page gave itself. */
  const streams = new Map<ServerResponse, string>();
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
      // A service worker would outlive this run and sit in front of the next preview on this port.
      if (req.headers['service-worker']) return send(res, 403, 'No service worker in a preview.');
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
      // The graphic's own page carries the preview's few lines (./frame.ts); the file does not.
      if (path.relative(pkg.root, file) === pkg.entry) return void res.end(withFrameClient(await fs.readFile(file, 'utf8'), pageOrigin));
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
      if (req.method === 'POST' && (pathname === '/tune' || pathname === '/tune/undo')) {
        const presented = req.headers['x-noacg-tune-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, tuneToken)) return send(res, 403, 'Refused.');
        const body = await jsonBody(req);
        if (!body) return send(res, 400, 'Expected a small JSON object.');
        const done = await inTurn(() => (pathname === '/tune' ? tune(body) : undoTune()));
        return send(res, done.ok ? 200 : 400, JSON.stringify(done), 'application/json; charset=utf-8');
      }
      if (req.method === 'POST' && pathname === '/seen') {
        const presented = req.headers['x-noacg-tune-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, tuneToken)) return send(res, 403, 'Refused.');
        const body = await jsonBody(req, 16_384);
        if (!body) return send(res, 400, 'Expected a small JSON object.');
        const said = readSeen(body);
        const from = short(body.page, 40);
        showing.delete(from); // So the page that spoke last is the last one in the list.
        showing.set(from, said.live);
        const was = selection?.selected.selector ?? null;
        const now = said.selected?.selector ?? null;
        if (body.acted === true) {
          // The person clicked in that page, or the element they had selected is gone from it.
          front = from;
          selection = said.selected ? { selected: said.selected, at: now === was && selection ? selection.at : Date.now() } : null;
          // Every other page draws the same selection: there is one, not one per window.
          if (now !== was) for (const [stream, name] of streams) if (name !== from) stream.write(`event: selected\ndata: ${JSON.stringify({ selector: now })}\n\n`);
        } else if (said.selected && selection && now === was) {
          // The same element as it looks now (its text changes with the field's value).
          selection = { ...selection, selected: said.selected };
        }
        return send(res, 200, '{"ok":true}', 'application/json; charset=utf-8');
      }
      if (req.method !== 'GET') return send(res, 405, 'Not allowed.');
      if (pathname === '/status') {
        // The command's secret, from the registry: field values are what a person typed.
        const presented = req.headers['x-noacg-preview-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, token)) return send(res, 403, 'Refused.');
        const open = streams.size;
        // The graphic as the page the person last clicked in shows it; when that page has closed,
        // as any open page shows it. With no page open nobody is looking: nothing is known.
        const names = new Set(streams.values());
        for (const name of showing.keys()) if (!names.has(name)) showing.delete(name);
        const live = (front !== null && showing.get(front)) || [...showing.values()].pop() || NOTHING_SHOWN;
        const status: PreviewStatus = {
          ok: true,
          url: `${pageOrigin}/`,
          dir: pkg.root,
          name: pkg.name,
          open,
          edited: await edited(),
          selected: selection ? { ...selection.selected, secondsAgo: Math.max(0, Math.round((Date.now() - selection.at) / 1000)) } : null,
          tuned: takeTuned(),
          onAir: live.onAir,
          state: live.state,
          fields: live.fields,
        };
        return send(res, 200, JSON.stringify(status), 'application/json; charset=utf-8');
      }
      if (pathname === '/tune') return send(res, 200, JSON.stringify(await tuneState()), 'application/json; charset=utf-8');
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
          edited: await edited(),
          contentOrigin,
          tuneToken,
          selected: selection?.selected.selector ?? null,
        });
        // The page frames the second origin and nothing else, and loads nothing from anywhere.
        return send(res, 200, html, 'text/html; charset=utf-8', {
          // A page hands a frame only what it holds itself (page.ts FRAME_FEATURES).
          'permissions-policy': FRAME_FEATURES.map((f) => `${f}=(self "${contentOrigin}")`).join(', '),
          'content-security-policy': `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src ${contentOrigin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
        });
      }
      if (pathname === '/hello') {
        return send(res, 200, JSON.stringify({ ok: true, app: 'noacg-preview', version: cliVersion(), dir: pkg.root, url: `${pageOrigin}/`, pid: process.pid, open: streams.size }), 'application/json; charset=utf-8');
      }
      if (pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        res.write(': connected\n\n');
        streams.set(res, short(new URL(req.url ?? '/', pageOrigin).searchParams.get('page'), 40));
        req.on('close', () => {
          streams.delete(res);
          lastActive = Date.now();
        });
        return;
      }
      return send(res, 404, 'Not found.');
    })().catch(() => res.destroy());
  });

  // ── Tune: a value written from the page into the package's own files ──
  //
  // The one place this server writes into the package, and all it can write is the value of a
  // `:root` variable that is already declared, the animation data's speed, or the number in one
  // of the root rule's placing declarations (./tune.ts holds the grammar). It never creates a file: both targets are read first, through the same check that
  // refuses a symlink or a path out of the package.
  const writing = new Set<string>();
  // What the open pages say they see (./frame.ts). The selection is one thing for the whole
  // preview, changed only by a click; what the graphic shows is kept per page, because two
  // browsers can hold different field values and the last one to speak is not the one in use.
  let selection: { selected: Selected; at: number } | null = null;
  const showing = new Map<string, Live>();
  /** The page the person last clicked in. */
  let front: string | null = null;
  /** Every tuned change since the last status read. Undo has its own list: a read empties this. */
  let tunedLog: Array<{ name: string; file: string; from: string; to: string }> = [];
  /** One line per value: where it started and where it is now, dropped when those are the same. */
  const takeTuned = () => {
    const byValue = new Map<string, { name: string; file: string; from: string; to: string }>();
    for (const change of tunedLog) {
      const key = `${change.file}:${change.name}`;
      const first = byValue.get(key);
      byValue.set(key, first ? { ...first, to: change.to } : { ...change });
    }
    tunedLog = [];
    return [...byValue.values()].filter((change) => change.from !== change.to);
  };
  /** One write at a time: each reads the file, changes a value and writes it back whole. */
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = turn.then(work, work);
    turn = mine.catch(() => undefined);
    return mine;
  };
  /** A value was written from a page after the last check; the manifest's time cannot say so. */
  let tunedSinceCheck = false;
  /** One value the page may change: a `:root` variable, the motion speed, or one axis of the
   *  root's position. Named by the page; where it sits is read from the file on every write. */
  type Target = { kind: 'var'; name: string } | { kind: 'speed' } | { kind: 'place'; axis: 'x' | 'y' };
  /** Changes Undo can step back through, oldest first: what the file must still hold (`check`,
   *  as `current` reads it) and the value that puts the change back (`back`). */
  const history: Array<{ target: Target; check: string; back: string }> = [];
  const edited = async () => tunedSinceCheck || (await editedSinceCheck(pkg));
  /** A source this server may rewrite: in the package, and UTF-8. A file in another encoding
   *  would come back changed in every byte that is not ASCII, so it gets no controls at all. */
  const source = async (rel: string): Promise<{ file: string; text: string } | null> => {
    const file = await packageFile(pkg.root, `/${rel}`);
    if (!file) return null;
    try {
      return { file, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await fs.readFile(file)) };
    } catch {
      return null;
    }
  };
  const frame = () => ({ width: pkg.width, height: pkg.height });
  const placement = (style: string | undefined, script: string | undefined) => {
    const selector = script ? readRootSelector(script) : null;
    return { selector, places: style && selector ? readPlacement(style, selector, frame()) : [] };
  };
  const tuneState = async (): Promise<TuneState> => {
    const [style, script] = await Promise.all([source(STYLE), source(SCRIPT)]);
    const speed = script ? readSpeed(script.text) : null;
    const { selector, places } = placement(style?.text, script?.text);
    return {
      vars: style ? readRootVars(style.text).map((v) => ({ name: v.name, value: v.value, label: v.label, control: controlOf(v), ...(v.again ? { note: 'Set more than once in the stylesheet, so it has no control here.' } : {}) })) : [],
      speed: speed === null ? null : { value: speed, ...SPEED_RANGE },
      place: places.map((p) => {
        const size = p.axis === 'x' ? pkg.width : pkg.height;
        const [min, max] = p.from === 'centre' ? [-Math.round(size / 2), Math.round(size / 2)] : [0, size];
        return { axis: p.axis, prop: p.prop, from: p.from, selector: selector as string, value: p.value, prefix: p.prefix, suffix: p.suffix, min: Math.min(min, Math.floor(p.value)), max: Math.max(max, Math.ceil(p.value)), step: 1 };
      }),
      undo: history.length,
    };
  };
  /** What a target holds in the file now, as text, or null when it has no control. A position is
   *  its whole declaration, so one re-anchored since (left to right, edge to centre) differs. */
  const current = async (target: Target): Promise<string | null> => {
    const state = await tuneState();
    if (target.kind === 'speed') return state.speed ? String(state.speed.value) : null;
    if (target.kind === 'place') {
      const p = state.place.find((q) => q.axis === target.axis);
      return p ? `${p.prop}: ${p.prefix}${p.value}${p.suffix}` : null;
    }
    return state.vars.find((v) => v.name === target.name)?.value ?? null;
  };
  /** Replace one value in one file. The watcher is told to look away for the length of the write. */
  /** `from` and `to` are as the file writes them; for a position, the declaration's whole value
   *  (`120px`, `calc(50% + 40px)`), so an offset from the centre never reads as an inset. */
  const put = async (target: Target, value: string): Promise<{ ok: true; name: string; from: string; to: string; check: string; back: string } | { ok: false; error: string }> => {
    // By the target, not the name: a stylesheet may well declare a `--speed` of its own.
    const rel = target.kind === 'speed' ? SCRIPT : STYLE;
    const found = await source(rel);
    if (!found) return { ok: false, error: `This package has no ${rel}.` };
    let text: string;
    let done: { ok: true; name: string; from: string; to: string; check: string; back: string };
    if (target.kind === 'speed') {
      const next = writeSpeed(found.text, Number(value));
      if (!next) return { ok: false, error: 'Not a speed this graphic can take.' };
      text = next.js;
      const to = String(readSpeed(text));
      done = { ok: true, name: 'speed', from: String(next.from), to, check: to, back: String(next.from) };
    } else if (target.kind === 'place') {
      const script = await source(SCRIPT);
      const { selector, places } = placement(found.text, script?.text);
      const next = selector ? writePlacement(found.text, selector, frame(), target.axis, Number(value)) : null;
      if (!selector || !next) return { ok: false, error: 'This graphic has no position control on that axis, or that is not a number of pixels.' };
      text = next.css;
      const was = places.find((p) => p.axis === target.axis);
      const now = placement(text, script?.text).places.find((p) => p.axis === target.axis);
      if (!was || !now) return { ok: false, error: 'This graphic has no position control on that axis.' };
      const at = (p: Placement) => `${p.prefix}${p.value}${p.suffix}`;
      done = { ok: true, name: now.prop, from: at(was), to: at(now), check: `${now.prop}: ${at(now)}`, back: String(was.value) };
    } else {
      const next = writeRootVar(found.text, target.name, value);
      if (!next) return { ok: false, error: `--${target.name} is not declared in :root, or "${value}" is not a value of its kind.` };
      text = next.css;
      done = { ok: true, name: target.name, from: next.from, to: value.trim(), check: value.trim(), back: next.from };
    }
    if (text === found.text) return done;
    writing.add(rel);
    try {
      await fs.writeFile(found.file, text, 'utf8');
      // Events for this write that arrive late compare equal to this and are dropped.
      const now = signature(rel);
      if (now) seen.set(rel, now);
    } finally {
      writing.delete(rel);
    }
    tunedSinceCheck = true;
    tunedLog.push({ name: target.kind === 'var' ? `--${target.name}` : done.name, file: rel, from: done.from, to: done.to });
    say({ graphic: false, panel: false, edited: true, page: false, tuned: true });
    return done;
  };
  /** What a page is told of a write: without the undo bookkeeping. */
  const answer = ({ ok, name, from, to }: { ok: true; name: string; from: string; to: string }) => ({ ok, name, from, to });
  /** What a page asked to change, or null. It names one kind of value, never two at once. */
  const targetOf = (body: Record<string, unknown>): { target: Target; value: string } | null => {
    if (['speed', 'axis', 'name'].filter((key) => key in body).length !== 1) return null;
    if (typeof body.speed === 'number') return { target: { kind: 'speed' }, value: String(body.speed) };
    if ((body.axis === 'x' || body.axis === 'y') && typeof body.value === 'number') return { target: { kind: 'place', axis: body.axis }, value: String(body.value) };
    if (typeof body.name === 'string' && typeof body.value === 'string') return { target: { kind: 'var', name: body.name }, value: body.value };
    return null;
  };
  const tune = async (body: Record<string, unknown>) => {
    const asked = targetOf(body);
    if (!asked) return { ok: false as const, error: 'Expected { name, value }, { speed } or { axis, value }.' };
    const done = await put(asked.target, asked.value);
    if (!done.ok) return done;
    if (done.from !== done.to) history.push({ target: asked.target, check: done.check, back: done.back });
    return answer(done);
  };
  const undoTune = async () => {
    const last = history.pop();
    if (!last) return { ok: false as const, error: 'Nothing to undo.' };
    // Stepped back only while the file still holds what this preview wrote: an edit made since
    // (the agent's, or a hand's) is not this preview's to overwrite.
    if ((await current(last.target)) !== last.check) {
      say({ graphic: false, panel: false, edited: await edited(), page: false, tuned: true });
      const what = last.target.kind === 'speed' ? 'The speed' : last.target.kind === 'place' ? 'The position' : `--${last.target.name}`;
      return { ok: false as const, error: `${what} was changed since, so it was left as it is.` };
    }
    const done = await put(last.target, last.back);
    return done.ok ? answer(done) : done;
  };

  const port = await listen(page, options.port ?? DEFAULT_PREVIEW_PORT);
  // Next to the page's port when that is free, so the pair reads as one thing in a browser's history.
  const contentPort = await listen(content, port < 65535 ? port + 1 : undefined);
  pageOrigin = `http://127.0.0.1:${port}`;
  contentOrigin = `http://127.0.0.1:${contentPort}`;

  // ── Follow the folder ──
  /** What every open page is told. `tuned`: a value was written from a page, and the graphic
   *  already shows it, so nothing reloads. */
  const say = (change: { graphic: boolean; panel: boolean; edited: boolean; page: boolean; tuned: boolean }) => {
    const line = `data: ${JSON.stringify(change)}\n\n`;
    for (const stream of streams.keys()) stream.write(line);
  };
  let pending: NodeJS.Timeout | null = null;
  let graphicChanged = false;
  let panelChanged = false;
  const announce = () => {
    pending = null;
    const change = { graphic: graphicChanged, panel: panelChanged };
    graphicChanged = panelChanged = false;
    if (streams.size === 0) return;
    // `page`: the frame's size, name or address changed, so the page around it has to be built again.
    void Promise.all([reread(), edited()]).then(([page, isEdited]) => say({ ...change, edited: isEdited, page, tuned: false }));
  };
  // One write reaches a watcher as several events, some of them late and some naming the folder
  // the file is in. A file is announced when its size or time is not what was last announced.
  const seen = new Map<string, string>();
  const signature = (rel: string): string | null => {
    try {
      const stat = statSync(path.join(pkg.root, ...rel.split('/')));
      return stat.isDirectory() ? null : `${stat.size}:${stat.mtimeMs}`;
    } catch {
      return 'gone'; // Removed: that is a change too, once.
    }
  };
  const changed = (rel: string): boolean => {
    const now = signature(rel);
    if (now === null || seen.get(rel) === now) return false;
    seen.set(rel, now);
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
      // A value this server is writing right now: the page that asked already shows it.
      if (writing.has(rel) || !changed(rel)) return;
      if (MANIFEST.test(rel)) tunedSinceCheck = false;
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
    for (const stream of streams.keys()) stream.write(': still here\n\n');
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
      for (const stream of streams.keys()) stream.end();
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
