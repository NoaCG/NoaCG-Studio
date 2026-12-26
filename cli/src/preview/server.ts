// `noacg preview`'s local server: the page a person watches a graphic on while it is being made
// (docs/work-specs/graphic-creator-in-claude-code/spec.md).
//
// Unlike every other verb it drives no bridge: no headless browser, no deployment, no key. It
// serves the package folder as it is on disk, so it starts in a second and works offline.
//
// TWO PORTS ON PURPOSE. The page (and, from phase 2, the route that writes a tuned value) lives
// on one loopback origin; the graphic and its generated control panel are served read-only from a
// second (one more for each further graphic when a preview shows several). A graphic is code an agent just wrote, and nothing has validated it yet: on its own
// origin it cannot reach the page, its token or any route that writes. The two frames still talk
// to each other, as they do on air, because the panel and the graphic share that second origin
// and a BroadcastChannel.

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, promises as fs, statSync, watch, type FSWatcher } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { cliVersion, configDir } from '../config.js';
import { titleText } from '../htmlText.js';
import { UsageError } from '../output.js';
import { isLoopbackHostHeader } from '../playout/loopback.js';
import { secretMatches } from '../playout/token.js';
import { FRAMES_MARKER, isGeneratedFile } from '../workspace.js';
import { withFrameClient, withPanelClient, type Live, type Selected } from './frame.js';
import { FRAME_FEATURES, previewPage, type PageGraphic, type TuneState } from './page.js';
import { controlOf, placementRange, placementValue, readPlacement, readRootSelector, readRootVars, readSpeed, SPEED_RANGE, writePlacement, writeRootVar, writeSpeed } from './tune.js';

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
  const title = titleText(/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '');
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
  /** Several graphics in one preview: their folders, back to front. */
  dirs?: string[];
  token: string;
}

/** Folders as one name, whatever order they are given in: the order is only how they stack. */
const setKey = (roots: string[]): string => [...roots].sort().join('\n');

function recordFile(roots: string[], stateDir: string): string {
  const name = setKey(roots);
  const key = createHash('sha256').update(process.platform === 'win32' ? name.toLowerCase() : name).digest('hex').slice(0, 16);
  return path.join(stateDir, `${key}.json`);
}

export function previewStateDir(): string {
  return path.join(configDir(), 'preview');
}

async function hello(port: number, patienceMs = 800): Promise<{ dir?: string; dirs?: string[]; open?: number } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/hello`, { signal: AbortSignal.timeout(patienceMs) });
    return res.ok ? ((await res.json()) as { dir?: string; dirs?: string[]; open?: number }) : null;
  } catch {
    return null;
  }
}

/** How many pages show a running preview right now. Asking changes nothing, unlike a status read. */
export async function previewPagesOpen(record: PreviewRecord): Promise<number> {
  return (await hello(record.port, 2_000))?.open ?? 0;
}

/** A folder as the registry names it: symlinks resolved. One that is gone keeps the name it had,
 *  so a preview can still be read and stopped after a graphic of it was removed. */
export async function previewRoot(dir: string): Promise<string> {
  const named = path.resolve(dir);
  const real = (p: string) => fs.realpath(p).catch(() => null);
  return (await real(named)) ?? path.join((await real(path.dirname(named))) ?? path.dirname(named), path.basename(named));
}

/** The preview already serving this folder, or exactly these folders, or null. A record nothing
 *  answers for is removed. */
export async function findRunningPreview(root: string | string[], stateDir = previewStateDir()): Promise<PreviewRecord | null> {
  const roots = [root].flat();
  const file = recordFile(roots, stateDir);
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
  if (answer && setKey(answer.dirs ?? [answer.dir ?? '']) === setKey(roots)) return record;
  await fs.rm(file, { force: true });
  return null;
}

/** The running previews that show any of these folders in another set than exactly this one. */
export async function previewsSharing(roots: string[], stateDir = previewStateDir()): Promise<PreviewRecord[]> {
  const own = path.basename(recordFile(roots, stateDir));
  const files = (await fs.readdir(stateDir).catch(() => [])).filter((name) => name.endsWith('.json') && name !== own);
  const found = await Promise.all(
    files.map(async (name) => {
      const record = await fs.readFile(path.join(stateDir, name), 'utf8').then((text) => JSON.parse(text) as PreviewRecord).catch(() => null);
      const dirs = record ? (record.dirs ?? [record.dir]) : [];
      return dirs.some((dir) => roots.includes(dir)) ? findRunningPreview(dirs, stateDir) : null;
    }),
  );
  return found.filter((record) => record !== null);
}

async function askPreview(record: PreviewRecord, what: string, body?: object): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${record.port}/${what}`, {
      method: 'POST',
      headers: { 'x-noacg-preview-token': record.token, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(2_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Ask a running preview to stop. True when it did. */
export const stopPreview = (record: PreviewRecord): Promise<boolean> => askPreview(record, 'stop');

/** Stack a running preview's graphics in another order, back to front. The page keeps its frames,
 *  so what is on air, selected and tuned stays. True when it did. */
export const restackPreview = (record: PreviewRecord, dirs: string[]): Promise<boolean> => askPreview(record, 'order', { dirs });

/** One graphic of a preview: what the person did to it on the page since the agent last looked. */
export interface GraphicStatus {
  dir: string;
  name: string;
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

/** What `noacg preview status` prints. */
interface StatusBase {
  ok: true;
  url: string;
  /** Pages showing this preview right now. With none, what the graphics show is not known. */
  open: number;
}
export type PreviewStatus = StatusBase & (GraphicStatus | { /** Back to front. */ graphics: GraphicStatus[] });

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
  // The request's own decoder keeps a letter whole when it is cut between two chunks.
  req.setEncoding('utf8');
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
  /** The package folder, or several: one page then shows them all, listed back to front. */
  dir: string | string[];
  /** The page's port. Unset: DEFAULT_PREVIEW_PORT, or any free port when that one is taken. */
  port?: number;
  idleMs?: number;
  /** Where the registry file goes (a test's own folder). */
  stateDir?: string;
  /** The origin of another window on this computer that frames the graphics itself, in place of
   *  this server's page: only it may frame them, and only it hears their clicks. */
  embedIn?: string;
}

/** An origin on this computer, written as a browser writes it: a loopback address, or a desktop
 *  app's own scheme and a plain host name (`my-app://main`). It goes into a policy header and a
 *  script, and whoever it names can drive the graphics, so nothing looser is taken. */
function localOrigin(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  const loopback = url !== null && url.origin === value && /^https?:$/.test(url.protocol) && isLoopbackHostHeader(url.host);
  const appScheme = /^(?!(?:https?|wss?|ftp|file):)[a-z][a-z0-9+.-]*:\/\/[a-z0-9-]+$/.test(value);
  if (!loopback && !appScheme) throw new Error(`embedIn takes an origin on this computer, such as http://127.0.0.1:5000 or my-app://main, not "${value}".`);
  return value;
}

export interface RunningPreview {
  url: string;
  /** The first graphic's own address, and every graphic's in the order they were given. */
  contentUrl: string;
  contentUrls: string[];
  record: PreviewRecord;
  /** The first package as it was read at the start. */
  pkg: PreviewPackage;
  /** Stop serving and remove the registry file. */
  close(): Promise<void>;
  /** Resolves when the server has stopped, however that came about. */
  closed: Promise<void>;
}

/** What the open pages are told when something in a package changed. */
interface Change {
  graphic: boolean;
  panel: boolean;
  edited: boolean;
  page: boolean;
  tuned: boolean;
}

/** What one graphic needs from the preview it is in. */
interface Host {
  pageOrigin(): string;
  /** Somebody asked for something: the preview is in use. */
  active(): void;
  /** Is any page open? */
  watchedNow(): boolean;
  say(change: Change): void;
  /** The folder can no longer be followed. */
  lost(): void;
  /** The preview outlives this folder: look for it to come back. */
  outlives: boolean;
}

/** How often a shared preview looks whether a graphic's folder was removed and made again. */
const RETURN_CHECK_MS = 1_000;

/**
 * One package in a preview: its own origin, its own tuned values and undo, and its own watcher.
 * An origin each keeps the packages apart as well as the page: two graphics made from one name
 * share a control channel's name, and would answer each other's buttons on a shared origin.
 */
async function openGraphic(dir: string, host: Host) {
  // What the page is built from is read again whenever the folder changes: an edit can change the
  // graphic's size, its name, or which file it is. The folder itself stays the one it was.
  let pkg = await readPreviewPackage(dir);
  const reread = async (): Promise<boolean> => {
    const now = await readPreviewPackage(pkg.root).catch(() => pkg); // Mid-rename: keep the last good read.
    const moved = now.entry !== pkg.entry || now.width !== pkg.width || now.height !== pkg.height || now.name !== pkg.name;
    pkg = now;
    return moved;
  };
  let contentOrigin = '';

  // The graphic and its panel: package files, read-only, with a policy that keeps their requests
  // on this origin and lets only the preview page frame them.
  const content = http.createServer((req, res) => {
    void (async () => {
      host.active();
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
          `frame-ancestors ${host.pageOrigin()}`,
        ].join('; '),
      });
      if (req.method === 'HEAD') return void res.end();
      // The graphic's own page and its panel carry the preview's few lines (./frame.ts); the files do not.
      if (path.relative(pkg.root, file) === pkg.entry) return void res.end(withFrameClient(await fs.readFile(file, 'utf8'), host.pageOrigin()));
      if (path.relative(pkg.root, file) === PANEL) return void res.end(withPanelClient(await fs.readFile(file, 'utf8'), host.pageOrigin()));
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
    })().catch(() => res.destroy());
  });

  // ── Tune: a value written from the page into the package's own files ──
  //
  // The one place this server writes into the package, and all it can write is the value of a
  // `:root` variable that is already declared, the animation data's speed, or the number in one
  // of the root rule's placing declarations (./tune.ts holds the grammar). It never creates a file: both targets are read first, through the same check that
  // refuses a symlink or a path out of the package.
  const writing = new Set<string>();
  /** What the graphic shows in each open page: two browsers can hold different field values, and
   *  the last one to speak is not the one in use. */
  const showing = new Map<string, Live>();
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
  const tuneState = async (): Promise<TuneState> => {
    const [style, script] = await Promise.all([source(STYLE), source(SCRIPT)]);
    const speed = script ? readSpeed(script.text) : null;
    const selector = script ? readRootSelector(script.text) : null;
    const places = style && selector ? readPlacement(style.text, selector, frame()) : [];
    return {
      vars: style ? readRootVars(style.text).map((v) => ({ name: v.name, value: v.value, label: v.label, control: controlOf(v), ...(v.again ? { note: 'Set more than once in the stylesheet, so it has no control here.' } : {}) })) : [],
      speed: speed === null ? null : { value: speed, ...SPEED_RANGE },
      place: places.map((p) => ({ axis: p.axis, prop: p.prop, from: p.from, selector: selector as string, value: p.value, prefix: p.prefix, suffix: p.suffix, ...placementRange(p, frame()) })),
      undo: history.length,
    };
  };
  /** What a target holds in the file now, as text, or null when it has no control. A position is
   *  its root and whole declaration, so one re-anchored since (another root, left to right, edge
   *  to centre) differs. */
  const current = async (target: Target): Promise<string | null> => {
    const state = await tuneState();
    if (target.kind === 'speed') return state.speed ? String(state.speed.value) : null;
    if (target.kind === 'place') {
      const p = state.place.find((q) => q.axis === target.axis);
      return p ? `${p.selector} ${p.prop}: ${p.prefix}${p.value}${p.suffix}` : null; // as placementValue writes it
    }
    return state.vars.find((v) => v.name === target.name)?.value ?? null;
  };
  /** Replace one value in one file. The watcher is told to look away for the length of the write. */
  /** `from` and `to` are as the file writes them; for a position, the declaration's whole value
   *  (`120px`, `calc(50% + 40px)`), so an offset from the centre never reads as an inset. */
  const put = async (target: Target, value: string): Promise<{ ok: true; name: string; from: string; to: string; check: string; back: string } | { ok: false; error: string }> => {
    // By the target, not the name: a stylesheet may well declare a `--speed` of its own.
    const rel = target.kind === 'speed' ? SCRIPT : STYLE;
    // A position also needs the script, for the root it names: read beside the stylesheet.
    const [found, script] = await Promise.all([source(rel), target.kind === 'place' ? source(SCRIPT) : null]);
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
      const selector = script ? readRootSelector(script.text) : null;
      const next = selector ? writePlacement(found.text, selector, frame(), target.axis, Number(value)) : null;
      if (!next) return { ok: false, error: 'This graphic has no position control on that axis, or that is not a number of pixels.' };
      text = next.css;
      const to = placementValue(next.to);
      done = { ok: true, name: next.to.prop, from: placementValue(next.from), to, check: `${selector} ${next.to.prop}: ${to}`, back: String(next.from.value) };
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

  // ── Follow the folder ──
  /** What every open page is told of this graphic. `tuned`: a value was written from a page, and
   *  the graphic already shows it, so nothing reloads. */
  const say = (change: Change) => host.say(change);
  let pending: NodeJS.Timeout | null = null;
  let graphicChanged = false;
  let panelChanged = false;
  const announce = () => {
    pending = null;
    const change = { graphic: graphicChanged, panel: panelChanged };
    graphicChanged = panelChanged = false;
    if (!host.watchedNow()) return;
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
  /** Which folder is at the path now: one that was removed and made again is another one, and a
   *  watcher stays with the old. */
  const folderId = (): string | null => {
    try {
      const { ino, birthtimeMs } = statSync(pkg.root);
      return `${ino}:${birthtimeMs}`;
    } catch {
      return null;
    }
  };
  let followed: string | null = null;
  /** Times a watcher has failed while its folder was there. After a few it is the filesystem, and
   *  starting another each second would only reload the graphic each second. */
  let failures = 0;
  const follow = () => {
    followed = folderId();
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
      watcher.on('error', () => {
        if (failures++ < 5) followed = null; // followAgain starts another.
        host.lost();
      });
    } catch {
      // No watcher on this filesystem: the page still plays, and a browser reload shows an edit.
    }
  };
  let returning: NodeJS.Timeout | undefined;
  const followAgain = () => {
    const there = folderId();
    if (there === followed) return;
    watcher?.close();
    watcher = null;
    followed = null;
    if (there === null) return;
    seen.clear();
    follow();
    graphicChanged = panelChanged = true;
    if (pending) clearTimeout(pending);
    pending = setTimeout(announce, 120);
  };

  return {
    pkg: () => pkg,
    origin: () => contentOrigin,
    server: content,
    showing,
    reread,
    edited,
    tuneState,
    takeTuned,
    tune: (body: Record<string, unknown>) => inTurn(() => tune(body)),
    undoTune: () => inTurn(undoTune),
    /** Serve it on `preferred` when that port is free, and follow its folder from now on. */
    async listen(preferred: number | undefined): Promise<number> {
      const port = await listen(content, preferred);
      contentOrigin = `http://127.0.0.1:${port}`;
      follow();
      if (host.outlives) returning = setInterval(followAgain, RETURN_CHECK_MS).unref();
      return port;
    },
    stop() {
      clearInterval(returning);
      if (pending) clearTimeout(pending);
      watcher?.close();
    },
  };
}

export async function startPreview(options: PreviewOptions): Promise<RunningPreview> {
  const stateDir = options.stateDir ?? previewStateDir();
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const embedIn = options.embedIn === undefined ? undefined : localOrigin(options.embedIn);
  const token = randomBytes(24).toString('hex');
  // A second secret, for the page alone: it is in the page's own HTML, which the graphic's
  // origin cannot read. The registry's token stops the server; this one writes a tuned value.
  const tuneToken = randomBytes(24).toString('hex');
  /** Each open page's event stream, with the name that page gave itself. */
  const streams = new Map<ServerResponse, string>();
  let lastActive = Date.now();
  let pageOrigin = '';

  const graphics: Array<Awaited<ReturnType<typeof openGraphic>>> = [];
  const dirs = [options.dir].flat();
  const several = dirs.length > 1;
  for (const [at, dir] of dirs.entries()) {
    graphics.push(
      await openGraphic(dir, {
        pageOrigin: () => embedIn ?? pageOrigin,
        active: () => (lastActive = Date.now()),
        watchedNow: () => streams.size > 0,
        say: (change) => tell(at, change),
        lost: () => void (allGone() && close()),
        outlives: several,
      }),
    );
  }
  const started = graphics.map((g) => g.pkg());
  /** How the graphics stack, back to front, by their numbers. A graphic's number never changes, so
   *  a page that has not heard of a new order still writes to the right files. */
  let order = graphics.map((_, at) => at);
  /** One folder that goes away ends its own preview, never the one it shares with others. */
  const allGone = () => !several || graphics.every((g) => !existsSync(g.pkg().root));

  /** One graphic as the page draws it. */
  const shown = async (g: (typeof graphics)[number]): Promise<PageGraphic> => {
    const pkg = g.pkg();
    // Two graphics can carry one title; their folders are what tells them apart.
    const alike = graphics.filter((o) => o.pkg().name === pkg.name).length > 1;
    return {
      name: alike ? `${pkg.name} (${path.basename(pkg.root)})` : pkg.name,
      width: pkg.width,
      height: pkg.height,
      graphicUrl: `${g.origin()}/${encodeURIComponent(pkg.entry)}`,
      panelUrl: existsSync(path.join(pkg.root, PANEL)) ? `${g.origin()}/${PANEL}` : null,
      edited: await g.edited(),
      contentOrigin: g.origin(),
    };
  };
  const tell = (at: number, change: Change) => {
    const send = (data: object) => {
      for (const stream of streams.keys()) stream.write(`data: ${JSON.stringify(data)}\n\n`);
    };
    // With several graphics the page puts a new size, name or panel in place itself: building the
    // page again would reload the others too.
    if (!several) send(change);
    else if (change.page || change.panel) void shown(graphics[at]).then((is) => send({ ...change, at, is }));
    else send({ ...change, at });
  };

  // What the open pages say they see (./frame.ts). The selection is one thing for the whole
  // preview, changed only by a click.
  let selection: { at: number; selected: Selected; since: number } | null = null;
  /** The page the person last clicked in. */
  let front: string | null = null;
  const statusOf = async (g: (typeof graphics)[number], at: number): Promise<GraphicStatus> => {
    // The graphic as the page the person last clicked in shows it; when that page has closed,
    // as any open page shows it. With no page open nobody is looking: nothing is known.
    const names = new Set(streams.values());
    for (const name of g.showing.keys()) if (!names.has(name)) g.showing.delete(name);
    const live = (front !== null && g.showing.get(front)) || [...g.showing.values()].pop() || NOTHING_SHOWN;
    return {
      dir: g.pkg().root,
      name: g.pkg().name,
      edited: await g.edited(),
      selected: selection?.at === at ? { ...selection.selected, secondsAgo: Math.max(0, Math.round((Date.now() - selection.since) / 1000)) } : null,
      tuned: g.takeTuned(),
      onAir: live.onAir,
      state: live.state,
      fields: live.fields,
    };
  };
  /** Which graphic a request is about: `?at=`, the first one when it does not say. */
  const asked = (query: URLSearchParams): number | null => {
    const at = query.get('at') ?? '0';
    return /^\d{1,3}$/.test(at) && Number(at) < graphics.length ? Number(at) : null;
  };

  let finish: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => (finish = resolve));
  let closing: Promise<void> | null = null;

  const page = http.createServer((req, res) => {
    void (async () => {
      lastActive = Date.now();
      if (!isLoopbackHostHeader(req.headers.host) || !originOk(req, pageOrigin)) return send(res, 403, 'Refused.');
      const { pathname, searchParams } = new URL(req.url ?? '/', pageOrigin);
      const at = asked(searchParams);
      if (at === null) return send(res, 400, 'No such graphic in this preview.');
      const g = graphics[at];
      if (req.method === 'POST' && pathname === '/stop') {
        const presented = req.headers['x-noacg-preview-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, token)) return send(res, 403, 'Refused.');
        // Closing drops every connection, this one included: let the answer leave first.
        res.once('finish', () => void close());
        return send(res, 200, '{"ok":true}', 'application/json; charset=utf-8');
      }
      if (req.method === 'POST' && pathname === '/order') {
        const presented = req.headers['x-noacg-preview-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, token)) return send(res, 403, 'Refused.');
        const wanted = (await jsonBody(req, 262_144))?.dirs;
        const next = Array.isArray(wanted) ? wanted.map((dir) => started.findIndex((pkg) => pkg.root === dir)) : [];
        if (next.length !== graphics.length || new Set(next).size !== next.length || next.includes(-1)) return send(res, 400, 'Expected every folder of this preview once.');
        order = next;
        Object.assign(record, folders());
        await saveRecord();
        for (const stream of streams.keys()) stream.write(`event: order\ndata: ${JSON.stringify(order)}\n\n`);
        return send(res, 200, '{"ok":true}', 'application/json; charset=utf-8');
      }
      if (req.method === 'POST' && (pathname === '/tune' || pathname === '/tune/undo')) {
        const presented = req.headers['x-noacg-tune-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, tuneToken)) return send(res, 403, 'Refused.');
        const body = await jsonBody(req);
        if (!body) return send(res, 400, 'Expected a small JSON object.');
        const done = await (pathname === '/tune' ? g.tune(body) : g.undoTune());
        return send(res, done.ok ? 200 : 400, JSON.stringify(done), 'application/json; charset=utf-8');
      }
      if (req.method === 'POST' && pathname === '/seen') {
        const presented = req.headers['x-noacg-tune-token'];
        if (typeof presented !== 'string' || !secretMatches(presented, tuneToken)) return send(res, 403, 'Refused.');
        const body = await jsonBody(req, 16_384);
        if (!body) return send(res, 400, 'Expected a small JSON object.');
        const said = readSeen(body);
        const from = short(body.page, 40);
        g.showing.delete(from); // So the page that spoke last is the last one in the list.
        g.showing.set(from, said.live);
        const now = said.selected?.selector ?? null;
        const same = now === (selection?.selected.selector ?? null) && (!selection || selection.at === at);
        if (body.acted === true) {
          // The person clicked in that page, or the element they had selected is gone from it.
          front = from;
          selection = said.selected ? { at, selected: said.selected, since: same && selection ? selection.since : Date.now() } : null;
          // Every other page draws the same selection: there is one, not one per window.
          if (!same) for (const [stream, name] of streams) if (name !== from) stream.write(`event: selected\ndata: ${JSON.stringify({ selector: now, ...(several ? { at } : {}) })}\n\n`);
        } else if (said.selected && selection && same) {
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
        const all = await Promise.all(order.map((n) => statusOf(graphics[n], n)));
        const status: PreviewStatus = { ok: true, url: `${pageOrigin}/`, open: streams.size, ...(several ? { graphics: all } : all[0]) };
        return send(res, 200, JSON.stringify(status), 'application/json; charset=utf-8');
      }
      if (pathname === '/tune') return send(res, 200, JSON.stringify(await g.tuneState()), 'application/json; charset=utf-8');
      if (pathname === '/') {
        await Promise.all(graphics.map((each) => each.reread()));
        // The frames may be framed by this address only, so `localhost` has to become it.
        if (req.headers.host !== new URL(pageOrigin).host) return send(res, 302, '', 'text/plain; charset=utf-8', { location: `${pageOrigin}/` });
        const html = previewPage({
          graphics: await Promise.all(graphics.map(shown)),
          order,
          tuneToken,
          run: process.pid,
          selected: selection ? { at: selection.at, selector: selection.selected.selector } : null,
        });
        const origins = graphics.map((each) => each.origin());
        // The page frames the graphics' origins and nothing else, and loads nothing from anywhere.
        return send(res, 200, html, 'text/html; charset=utf-8', {
          // A page hands a frame only what it holds itself (page.ts FRAME_FEATURES).
          'permissions-policy': FRAME_FEATURES.map((f) => `${f}=(self ${origins.map((o) => `"${o}"`).join(' ')})`).join(', '),
          'content-security-policy': `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src ${origins.join(' ')}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
        });
      }
      if (pathname === '/hello') {
        return send(res, 200, JSON.stringify({ ok: true, app: 'noacg-preview', version: cliVersion(), ...folders(), url: `${pageOrigin}/`, pid: process.pid, open: streams.size }), 'application/json; charset=utf-8');
      }
      if (pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        res.write(': connected\n\n');
        streams.set(res, short(searchParams.get('page'), 40));
        req.on('close', () => {
          streams.delete(res);
          lastActive = Date.now();
        });
        return;
      }
      return send(res, 404, 'Not found.');
    })().catch(() => res.destroy());
  });
  const folders = () => ({ dir: started[order[0]].root, ...(several ? { dirs: order.map((n) => started[n].root) } : {}) });

  const port = await listen(page, options.port ?? DEFAULT_PREVIEW_PORT);
  // Next to the page's port when that is free, so they read as one thing in a browser's history.
  // Handed out by folder name, not by place: a panel keeps its values in its origin's storage, and
  // the same set stopped and started in another order must find each graphic where it was.
  const contentPorts: number[] = [];
  const byFolder = graphics.map((_, at) => at).sort((a, b) => (started[a].root < started[b].root ? -1 : 1));
  for (const [i, at] of byFolder.entries()) contentPorts[at] = await graphics[at].listen(port + 1 + i <= 65535 ? port + 1 + i : undefined);
  // Last: a page left open from an earlier run asks the moment the port answers, and is refused
  // until every graphic has an address to be shown at.
  pageOrigin = `http://127.0.0.1:${port}`;

  const heartbeat = setInterval(() => {
    for (const stream of streams.keys()) stream.write(': still here\n\n');
    if (started.every((pkg) => !existsSync(pkg.root))) return void close();
    if (streams.size === 0 && Date.now() - lastActive > idleMs) void close();
  }, Math.min(20_000, Math.max(250, idleMs / 2)));
  heartbeat.unref();

  const record: PreviewRecord = { url: `${pageOrigin}/`, port, contentPort: contentPorts[0], pid: process.pid, ...folders(), token };
  const file = recordFile(started.map((pkg) => pkg.root), stateDir);
  // Written whole or not at all: the command that started this is already polling for it.
  const saveRecord = async () => {
    await fs.writeFile(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(`${file}.tmp`, file);
  };
  await fs.mkdir(stateDir, { recursive: true });
  await saveRecord();

  function close(): Promise<void> {
    closing ??= (async () => {
      clearInterval(heartbeat);
      for (const g of graphics) g.stop();
      for (const stream of streams.keys()) stream.end();
      await fs.rm(file, { force: true });
      await Promise.all(
        [page, ...graphics.map((g) => g.server)].map(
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

  const contentUrls = graphics.map((g) => `${g.origin()}/`);
  return { url: record.url, contentUrl: contentUrls[0], contentUrls, record, pkg: started[0], close, closed };
}
