// A delivery whose pictures and video do not fit one request: the large files go to the account's
// storage first, in parts, and the records carry a reference in their place (api/_lib/me/media.ts,
// docs/AGENT_SAVE.md §13). A file the account already has is not sent again, and a run that stopped
// half way goes on with the parts that are left.

import { createHash } from 'node:crypto';
import { askMedia, isRefusal, sendMediaPart, type ApiError, type MediaFile } from './auth.js';

/** The delivery doors read at most this much (api/_lib/me/graphics.ts MAX_SAVE_BODY_BYTES). */
export const MAX_SET_BYTES = 4_000_000;
/** And at most this many characters of files inside one record (graphicShape.ts `assetsTotal`). */
const MAX_INLINE_CHARS = 3_000_000;
/** A file smaller than this stays in the record while the delivery has room for it. */
const WORTH_SENDING_BYTES = 64 * 1024;
/** More than a reference in a record takes: below this, sending a file makes no room. */
const REFERENCE_BYTES = 200;
/** The media door takes at most this many files in one ask (api/_lib/me/media.ts MAX_FILES). */
const FILES_PER_ASK = 200;

type Doc = Record<string, unknown>;
interface AssetNode {
  path: string;
  data: string;
}

/** Every file a record holds, wherever in it (src/backend/assets.ts `collectAssetNodes`). */
function assetNodes(value: unknown, out: AssetNode[] = []): AssetNode[] {
  if (!value || typeof value !== 'object') return out;
  if (!Array.isArray(value) && typeof (value as AssetNode).path === 'string' && typeof (value as AssetNode).data === 'string') out.push(value as AssetNode);
  for (const child of Object.values(value)) assetNodes(child, out);
  return out;
}

const DATA_URL = /^data:([\w.+-]{1,60}\/[\w.+-]{1,100});base64,/;

/** The files inside `docs`, each once, by the data URL that carries it. */
function filesIn(docs: Doc[]): Map<string, MediaFile> {
  const files = new Map<string, MediaFile>();
  for (const { data } of assetNodes(docs)) {
    const type = files.has(data) ? undefined : DATA_URL.exec(data)?.[1];
    if (type) files.set(data, { file: createHash('sha256').update(data).digest('hex'), type, bytes: Buffer.byteLength(data.slice(data.indexOf(',') + 1), 'base64') });
  }
  return files;
}

/** The files that go to storage first: every large one, and while the delivery is still too large the
 *  smaller ones that take the most room in it. Graphics of one look each hold the same twenty font
 *  files, so a file counts as often as it is there, and two or three of them make the room. */
function filesToSend(docs: Doc[], body: unknown): Array<[string, MediaFile]> {
  const all = [...filesIn(docs)];
  const held = new Map<string, number>();
  for (const { data } of assetNodes(body)) held.set(data, (held.get(data) ?? 0) + 1);
  const saves = ([data]: [string, MediaFile]) => (held.get(data) ?? 0) * (data.length - REFERENCE_BYTES);
  const sending = all.filter(([, f]) => f.bytes >= WORTH_SENDING_BYTES);
  let left = Buffer.byteLength(JSON.stringify(body)) - sending.reduce((n, file) => n + saves(file), 0);
  for (const file of all.filter(([, f]) => f.bytes < WORTH_SENDING_BYTES).sort((a, b) => saves(b) - saves(a))) {
    if (left <= MAX_SET_BYTES || saves(file) <= 0) break;
    sending.push(file);
    left -= saves(file);
  }
  return sending;
}

/** What the files of a delivery are, for the plan's storage line. */
export const filesOf = (docs: Doc[]): Array<{ file: string; bytes: number }> => [...filesIn(docs).values()].map(({ file, bytes }) => ({ file, bytes }));

/** Whether these records fit one request as they are. */
export function fitsOneRequest(docs: Doc[], body: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(body)) <= MAX_SET_BYTES
    && docs.every((d) => ((d.template as { assets?: AssetNode[] } | undefined)?.assets ?? []).reduce((n, a) => n + a.data.length, 0) <= MAX_INLINE_CHARS);
}

/** What fills records that do not fit, most first, for the refusal. */
export function whatFills(docs: Doc[]): string {
  const sizes = { code: 0, 'pictures and fonts written into the code': 0, 'picture, font and video files': 0 };
  const largest = { name: '', bytes: 0 };
  for (const doc of docs) {
    const { html = '', css = '', js = '', assets = [] } = (doc.template ?? {}) as { html?: string; css?: string; js?: string; assets?: AssetNode[] };
    const code = `${html}\n${css}\n${js}`;
    const written = (code.match(/data:[\w.+-]+\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g) ?? []).reduce((n, url) => n + url.length, 0);
    const files = assets.reduce((n, a) => n + a.data.length, 0);
    const bytes = Buffer.byteLength(code);
    sizes.code += bytes - written;
    sizes['pictures and fonts written into the code'] += written;
    sizes['picture, font and video files'] += files;
    if (bytes + files > largest.bytes) Object.assign(largest, { name: String(doc.name ?? ''), bytes: bytes + files });
  }
  const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
  const parts = Object.entries(sizes).filter(([, n]) => n >= 50_000).sort(([, a], [, b]) => b - a).map(([what, n]) => `${mb(n)} ${what}`);
  return `That is ${parts.join(', ')}.${docs.length > 1 ? ` The largest is "${largest.name}" with ${mb(largest.bytes)}.` : ''}`;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long a send that got no answer waits before each new try. */
const RETRY_MS = [1000, 3000];

/** One call, again after the pause a busy deployment asks for: a save with many large files or many
 *  updates sends more than one minute's share of requests. */
export async function patiently<T>(call: () => Promise<T>, log: (line: string) => void): Promise<T> {
  for (let slowed = 0; ; slowed += 1) {
    try {
      return await call();
    } catch (e) {
      const failure = isRefusal(e) ? (e as ApiError).failure : null;
      if (failure?.status !== 429 || !failure.retryAfterSec || slowed >= 3) throw e;
      const seconds = Math.min(failure.retryAfterSec, 60);
      log(`The account's saves for this minute are used up: going on in ${seconds} s…`);
      await wait(seconds * 1000);
    }
  }
}

/** The same, and again after a lost answer. */
async function steadily<T>(call: () => Promise<T>, log: (line: string) => void): Promise<T> {
  for (let lost = 0; ; lost += 1) {
    try {
      return await patiently(call, log);
    } catch (e) {
      if (isRefusal(e) || lost >= RETRY_MS.length) throw e;
      await wait(RETRY_MS[lost]);
    }
  }
}

/** The parts of one file that the account does not have yet. */
async function sendFile(origin: string, key: string, data: string, file: MediaFile, missing: number[], partBytes: number, log: (line: string) => void): Promise<void> {
  log(`Sending a file of ${file.bytes < 1e5 ? `${Math.ceil(file.bytes / 1000)} kB` : `${(file.bytes / 1e6).toFixed(1)} MB`} in ${missing.length === 1 ? 'one part' : `${missing.length} parts`}…`);
  const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
  let stored = false;
  for (const part of missing) {
    const from = part * partBytes;
    stored = (await steadily(() => sendMediaPart(origin, key, file, part, bytes.subarray(from, from + partBytes)), log)).stored;
  }
  if (!stored) throw new Error('a file did not arrive whole. Run the same command again: it goes on where it stopped');
}

/**
 * The records with their large files sent to the account's storage and referred to, and as many small
 * ones as `body`, the request they travel in, needs to fit. Null from a deployment that has no door for
 * them. Throws what the deployment refused with.
 */
export async function sendLargeFiles(origin: string, key: string, docs: Doc[], log: (line: string) => void, body: (docs: Doc[]) => unknown = (graphics) => ({ graphics })): Promise<Doc[] | null> {
  const all = filesToSend(docs, body(docs));
  if (!all.length) return docs;
  const stored = new Map<string, string>();
  // Each batch is stored before the next is asked for, so the door counts it against the storage.
  for (let at = 0; at < all.length; at += FILES_PER_ASK) {
    const batch = all.slice(at, at + FILES_PER_ASK);
    let answer;
    try {
      answer = await steadily(() => askMedia(origin, key, batch.map(([, file]) => file)), log);
    } catch (e) {
      if (isRefusal(e) && e.failure.status === 404) return null;
      throw e;
    }
    const answered = new Map(answer.files.map((f) => [f.file, f]));
    for (const [data, file] of batch) {
      const one = answered.get(file.file);
      if (one) stored.set(data, one.data);
      if (one?.missing.length) await sendFile(origin, key, data, file, one.missing, answer.partBytes, log);
    }
  }
  const copy = JSON.parse(JSON.stringify(docs)) as Doc[];
  for (const node of assetNodes(copy)) {
    node.data = stored.get(node.data) ?? node.data;
  }
  return copy;
}
