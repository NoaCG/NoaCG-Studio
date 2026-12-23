// POST /api/me/media - A LARGE FILE OF A GRAPHIC, IN PARTS (docs/AGENT_SAVE.md §13), so a picture or
// a video in a delivery does not have to fit the one request the delivery is. Today's limits stay:
// no request here is larger than a save's 4 MB, no file larger than the bucket takes, and no account
// holds more than its storage allows.
//
//   1. JSON `{ files: [{ file, type, bytes }] }` answers, for each, the reference a record carries in
//      place of the data (`data`) and the parts still to send (`missing`, empty when it is stored),
//      with the account's storage. Asked again after a failure it answers what is left to do.
//   2. One part as the raw body, `?file=&type=&bytes=&part=`. The part that completes the file puts
//      it together, and it is stored only when its content is what its name says.
//
// `file` is the sha-256 of the file's data URL, the name the studio's own sync stores it under
// (src/backend/assets.ts `contentName`), so a file the account has is never sent or stored twice.
//
// Parts wait in the caller's folder as `part-<file>-<n>` and count toward the storage. They go when
// the file is whole; those of an upload nobody finished go a day later, at the account's next ask.
// Nothing else is ever removed here.

import { createHash } from 'node:crypto';
import { apiError, json, methodGuard, readBody, readJson } from '../http.js';
import { checkAgentSaveIpRateLimit, checkAgentSavePrincipalRateLimit } from '../rateLimit.js';
import { agentAccessConfigured } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { MAX_SAVE_BODY_BYTES, type GraphicsDeps } from './graphics.js';
import { shortHash } from './designStamp.js';
import { MAX_FILE_BYTES, supabaseMediaStore, TEAM_BYTES, type MediaStore, type StoredFile } from './mediaStore.js';
import { permits } from '../../../src/entitlements/permissions.js';

/** Every part but the last is this large. */
export const PART_BYTES = MAX_SAVE_BODY_BYTES;
/** Files in one ask: more than any set holds that fits the storage in files worth sending apart. */
const MAX_FILES = 200;
const PART_LIFE_MS = 24 * 60 * 60 * 1000;

const NAME = /^[0-9a-f]{64}$/;
const TYPE = /^[\w.+-]{1,60}\/[\w.+-]{1,100}$/;
const SENTINEL = 'spx-storage:';

interface File {
  file: string;
  type: string;
  bytes: number;
}

export interface AccountStorage {
  used: number;
  limit: number;
}

export interface MediaAnswer {
  files: Array<{ file: string; data: string; missing: number[] }>;
  partBytes: number;
  storage: AccountStorage;
}

const strongName = (file: string): string => `s256-${file}`;
const partName = (file: string, part: number): string => `part-${file}-${part}`;
const partsOf = (bytes: number): number => Math.ceil(bytes / PART_BYTES);
const partSize = (bytes: number, part: number): number => Math.min(PART_BYTES, bytes - part * PART_BYTES);
const mb = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(1);
const refused = (message: string, status = 400, code: Parameters<typeof apiError>[0] = 'invalid'): Response => apiError(code, `${message} Nothing was saved.`, status);
const sum = (files: StoredFile[]): number => files.reduce((total, f) => total + f.bytes, 0);

/** The reference a record of `userId`'s carries for one of their stored files. */
export const mediaReference = (userId: string, file: string): string => `${SENTINEL}${userId}/${strongName(file)}`;

/** What the account holds and may hold, and which files it has. */
export async function accountStorage(media: MediaStore, userId: string): Promise<AccountStorage & { files: StoredFile[] }> {
  const [files, limit] = await Promise.all([media.list(userId), media.accountLimit()]);
  return { files, used: sum(files), limit };
}

/** How many bytes `files` would add to an account holding `held`. */
export function addedBytes(held: StoredFile[], files: Array<{ file: string; bytes: number }>): number {
  const names = new Set(held.map((f) => f.name));
  return [...new Map(files.map((f) => [f.file, f])).values()].reduce((total, f) => total + (names.has(strongName(f.file)) ? 0 : f.bytes), 0);
}

const noRoom = (adds: number, { used, limit }: AccountStorage): Response =>
  refused(`These files need ${mb(adds)} MB, and the account's storage holds ${mb(used)} of ${mb(limit)} MB. Make them smaller, or delete graphics you no longer need in the studio.`, 413, 'quota');

function readFile(raw: { file?: unknown; type?: unknown; bytes?: unknown }): File | string {
  const { file, type } = raw;
  const bytes = Number(raw.bytes);
  if (typeof file !== 'string' || !NAME.test(file)) return '`file` must be the sha-256 of the file\'s data URL.';
  if (typeof type !== 'string' || !TYPE.test(type)) return '`type` must be the file\'s media type.';
  if (!Number.isInteger(bytes) || bytes < 1) return '`bytes` must be the file\'s size.';
  if (bytes > MAX_FILE_BYTES) return `A file is ${mb(bytes)} MB, and one file may be at most ${mb(MAX_FILE_BYTES)} MB. Make it smaller.`;
  return { file, type, bytes };
}

/** The two content names of a file as its data URL (src/backend/assets.ts `contentName`, `contentHash`). */
function contentNames(type: string, bytes: Buffer): { strong: string; short: string } {
  const data = `data:${type};base64,${bytes.toString('base64')}`;
  return { strong: createHash('sha256').update(data).digest('hex'), short: shortHash(data) };
}

export function createMediaHandler(deps: GraphicsDeps = {}): { fetch(req: Request): Promise<Response> } {
  const configured = deps.configured ?? agentAccessConfigured;
  const now = deps.now ?? (() => new Date());

  async function ask(media: MediaStore, userId: string, body: unknown): Promise<Response> {
    const sent = (body as { files?: unknown } | null)?.files;
    if (!Array.isArray(sent) || sent.length < 1 || sent.length > MAX_FILES) return refused(`\`files\` must list 1 to ${MAX_FILES} files.`);
    const files: File[] = [];
    for (const raw of sent) {
      const file = readFile((raw ?? {}) as Record<string, unknown>);
      if (typeof file === 'string') return refused(file);
      files.push(file);
    }
    const all = await media.list(userId);
    const oldest = now().getTime() - PART_LIFE_MS;
    const abandoned = all.filter((f) => /^part-[0-9a-f]{64}-\d$/.test(f.name) && Date.parse(f.createdAt) < oldest);
    await media.remove(abandoned.map((f) => `${userId}/${f.name}`));
    const held = all.filter((f) => !abandoned.includes(f));
    const sizes = new Map(held.map((f) => [f.name, f.bytes]));
    const storage = { used: sum(held), limit: await media.accountLimit() };
    // A part that waits is in the total already, and makes way for the file it becomes.
    const waiting = held.filter((f) => files.some(({ file }) => f.name.startsWith(`part-${file}-`)));
    const adds = addedBytes(held, files);
    if (adds && storage.used - sum(waiting) + adds > storage.limit) return noRoom(adds, storage);
    const answer: MediaAnswer = {
      files: files.map(({ file, bytes }) => ({
        file,
        data: mediaReference(userId, file),
        missing: sizes.has(strongName(file)) ? [] : Array.from({ length: partsOf(bytes) }, (_, n) => n).filter((n) => sizes.get(partName(file, n)) !== partSize(bytes, n)),
      })),
      partBytes: PART_BYTES,
      storage,
    };
    // Every part is there but the file is not: the last one is sent again, and completes it.
    for (const [i, f] of answer.files.entries()) {
      if (!f.missing.length && !sizes.has(strongName(f.file))) f.missing = [partsOf(files[i].bytes) - 1];
    }
    return json(answer);
  }

  async function takePart(media: MediaStore, userId: string, url: URL, req: Request): Promise<Response> {
    const query = url.searchParams;
    const file = readFile({ file: query.get('file'), type: query.get('type'), bytes: query.get('bytes') });
    if (typeof file === 'string') return refused(file);
    const part = Number(query.get('part'));
    const parts = partsOf(file.bytes);
    if (!Number.isInteger(part) || part < 0 || part >= parts) return refused(`\`part\` must be 0 to ${parts - 1}.`);
    const bytes = await readBody(req, PART_BYTES);
    if (bytes.byteLength !== partSize(file.bytes, part)) return refused(`Part ${part} must be ${partSize(file.bytes, part)} bytes, and ${bytes.byteLength} arrived.`);

    const { files: held, ...storage } = await accountStorage(media, userId);
    const sizes = new Map(held.map((f) => [f.name, f.bytes]));
    if (sizes.has(strongName(file.file))) return json({ stored: true });
    const mine = held.filter((f) => f.name.startsWith(`part-${file.file}-`));
    if (storage.used - sum(mine) + file.bytes > storage.limit) return noRoom(file.bytes, storage);

    const others = Array.from({ length: parts }, (_, n) => n).filter((n) => n !== part);
    if (others.some((n) => sizes.get(partName(file.file, n)) !== partSize(file.bytes, n))) {
      await media.write(`${userId}/${partName(file.file, part)}`, bytes, 'application/octet-stream');
      return json({ stored: false });
    }
    const chunks = await Promise.all(Array.from({ length: parts }, (_, n) => (n === part ? bytes : media.read(`${userId}/${partName(file.file, n)}`))));
    if (chunks.some((c) => c === null)) return refused('A part went missing. Ask again which are left to send.', 409, 'conflict');
    const whole = Buffer.concat(chunks as Uint8Array[]);
    const names = contentNames(file.type, whole);
    const waiting = mine.map((f) => `${userId}/${f.name}`);
    if (names.strong !== file.file) {
      // Its parts are of no use to anyone: sent again from the start, they are replaced.
      await media.remove(waiting);
      return refused('The file does not match its name: it changed while it was sent. Send it again.');
    }
    await media.write(`${userId}/${strongName(file.file)}`, whole, file.type, names.short);
    // The file is safe. A part left behind is an abandoned one, and goes as those do.
    await media.remove(waiting).catch((e: unknown) => console.error('[agent-media] parts', e instanceof Error ? e.message : e));
    return json({ stored: true }, 201);
  }

  return {
    async fetch(req: Request): Promise<Response> {
      const guard = methodGuard(req, 'POST');
      if (guard) return guard;
      if (!configured()) return apiError('unavailable', 'This NoaCG has no account backend, so there is no storage to save into here.', 503);
      const ip = checkAgentSaveIpRateLimit(req);
      if (ip) return apiError('rate_limited', 'Too many requests - slow down.', 429, {}, { 'retry-after': String(ip.retryAfterSec) });
      try {
        const principal = await resolvePrincipal(req, { store: deps.store, configured });
        if (!principal.userId) return apiError('unauthorized', 'Not signed in - run `noacg login`, or set NOACG_AGENT_KEY.', 401);
        if (!permits(principal, 'graphics:create')) return apiError('forbidden', 'This credential may not create graphics in the library.', 403);
        const budget = checkAgentSavePrincipalRateLimit(principal.userId);
        if (budget) return apiError('rate_limited', 'Too many saves - slow down.', 429, {}, { 'retry-after': String(budget.retryAfterSec) });
        const media = deps.media ?? supabaseMediaStore();
        const url = new URL(req.url);
        if (url.searchParams.has('part')) return await takePart(media, principal.userId, url, req);
        return await ask(media, principal.userId, await readJson<unknown>(req, PART_BYTES).catch(() => null));
      } catch (e) {
        if ((e as { code?: string }).code === 'too_large') return refused(`A part is at most ${PART_BYTES} bytes.`, 413, 'too_large');
        console.error('[agent-media]', e instanceof Error ? e.message : e);
        return apiError('internal', 'The file could not be stored. Run the same save again: it goes on where it stopped.', 500);
      }
    },
  };
}

// ── what the delivery doors do with a reference ─────────────────────────────────────────────

const REFERENCE = /^spx-storage:([^/]+)\/s256-([0-9a-f]{64})$/;

/** The file a reference names, when it is one of `userId`'s own; null for anything else. */
export function ownFile(data: string | Blob, userId: string): string | null {
  const m = typeof data === 'string' ? REFERENCE.exec(data) : null;
  return m && m[1] === userId ? m[2] : null;
}

interface WithAssets {
  template: { assets: Array<{ path: string; data: string | Blob }> };
}

/**
 * Every stored file the records name, with its 32-bit name for the design stamp (designStamp.ts) -
 * or the words for one that is not there. No reference, no request.
 */
export async function referencedFiles(media: () => MediaStore, docs: WithAssets[]): Promise<Map<string, string> | string> {
  const paths = new Map<string, string>();
  for (const doc of docs) for (const a of doc.template.assets) if (typeof a.data === 'string' && a.data.startsWith(SENTINEL)) paths.set(a.data, a.path);
  const names = new Map<string, string>();
  if (!paths.size) return names;
  const store = media();
  const found = await Promise.all([...paths.keys()].map(async (data) => [data, await store.shortName(data.slice(SENTINEL.length))] as const));
  for (const [data, short] of found) {
    if (short === undefined) return `The file "${paths.get(data)}" is not in the account's storage. Run the same save again to send it.`;
    names.set(data, short ?? '');
  }
  return names;
}

/** A team's production cannot read the caller's own folder: its files are copied to the team's, once
 *  each, inside the team's own ceiling. Returns the templates to put in the production, or the words. */
export async function teamCopies<T extends WithAssets>(media: () => MediaStore, userId: string, teamId: string, delivering: T[]): Promise<T[] | string> {
  const wanted = new Set(delivering.flatMap((d) => d.template.assets.flatMap((a) => ownFile(a.data, userId) ?? [])));
  if (!wanted.size) return delivering;
  const store = media();
  const folder = `team/${teamId}`;
  const [own, theirs] = await Promise.all([store.list(userId), store.list(folder)]);
  const sizes = new Map(own.map((f) => [f.name, f.bytes]));
  const missing = [...wanted].filter((file) => !theirs.some((f) => f.name === strongName(file)));
  const adds = missing.reduce((total, file) => total + (sizes.get(strongName(file)) ?? 0), 0);
  if (adds && sum(theirs) + adds > TEAM_BYTES) return `These files need ${mb(adds)} MB, and the team's storage holds ${mb(sum(theirs))} of ${mb(TEAM_BYTES)} MB.`;
  for (const file of missing) await store.copy(`${userId}/${strongName(file)}`, `${folder}/${strongName(file)}`);
  return delivering.map((d) => ({
    ...d,
    template: {
      ...d.template,
      assets: d.template.assets.map((a) => {
        const file = ownFile(a.data, userId);
        return file ? { ...a, data: `${SENTINEL}${folder}/${strongName(file)}` } : a;
      }),
    },
  }));
}

export default createMediaHandler();
