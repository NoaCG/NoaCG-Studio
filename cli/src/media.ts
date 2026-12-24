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
/** A file smaller than this stays in the record. */
const WORTH_SENDING_BYTES = 64 * 1024;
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

/** What the files of a delivery are, for the plan's storage line. */
export const filesOf = (docs: Doc[]): Array<{ file: string; bytes: number }> => [...filesIn(docs).values()].map(({ file, bytes }) => ({ file, bytes }));

/** Whether these records fit one request as they are. */
export function fitsOneRequest(docs: Doc[], body: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(body)) <= MAX_SET_BYTES
    && docs.every((d) => ((d.template as { assets?: AssetNode[] } | undefined)?.assets ?? []).reduce((n, a) => n + a.data.length, 0) <= MAX_INLINE_CHARS);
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
  log(`Sending a file of ${(file.bytes / 1e6).toFixed(1)} MB in ${missing.length === 1 ? 'one part' : `${missing.length} parts`}…`);
  const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
  let stored = false;
  for (const part of missing) {
    const from = part * partBytes;
    stored = (await steadily(() => sendMediaPart(origin, key, file, part, bytes.subarray(from, from + partBytes)), log)).stored;
  }
  if (!stored) throw new Error('a file did not arrive whole. Run the same command again: it goes on where it stopped');
}

/**
 * The records with their large files sent to the account's storage and referred to. Null from a
 * deployment that has no door for them. Throws what the deployment refused with.
 */
export async function sendLargeFiles(origin: string, key: string, docs: Doc[], log: (line: string) => void): Promise<Doc[] | null> {
  const large = new Map([...filesIn(docs)].filter(([, f]) => f.bytes >= WORTH_SENDING_BYTES));
  if (!large.size) return docs;
  const all = [...large];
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
