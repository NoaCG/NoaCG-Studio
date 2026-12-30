// Asset externalization for cloud sync (Era 5.2b).
//
// A template's embedded fonts/images live in its assets as base64 data-URL strings. Storing those
// inline in the documents.body jsonb bloats rows (a multi-graphic packet is multi-MB) and wrecks
// sync/egress. So before a record is written to the cloud we UPLOAD each data-URL asset to the
// private `user-assets` Storage bucket (keyed by a content hash, so the same font is stored once per
// user) and replace the inline data with a small reference; on read we DOWNLOAD and restore it.
//
// The LOCAL store always keeps the real data-URLs — sentinels only ever exist in a cloud row — so
// the offline preview/export path is completely unchanged. One exception: the version kept behind a
// graphic (`previous`, model/graphicDoc.ts) keeps its references, because nothing shows it. Its files
// are fetched when it is restored (previousVersion.ts), and one that is gone or
// refused never holds up the graphic itself.

/** asset.data === `${SENTINEL}${storageKey}` means "the bytes live in Storage under storageKey". */
import { sha256Hex } from './unitPatch';
import { isSoundAssetRef, soundBlob } from '../assets/soundAssets';
import type { SoundAssetRef } from '../model/types';
import { dataUrlToBlob, fileToDataUrl as blobToDataUrl } from '../assets/assetUtils';
export { dataUrlToBlob, blobToDataUrl };
export const STORAGE_SENTINEL = 'spx-storage:';

function soundRefs(value: unknown, out: SoundAssetRef[]): void {
  if (!value || typeof value !== 'object') return;
  if (isSoundAssetRef(value)) { out.push(value); return; }
  for (const child of Object.values(value)) soundRefs(child,out);
}

/** Fast, dependency-free content hash (FNV-1a, 32-bit). Not cryptographic — just a stable dedupe
 *  key for a user's own assets, and it works in non-secure contexts (crypto.subtle doesn't). */
export function contentHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** An AssetFile-shaped node found while walking a record body. */
type AssetNode = { data: string };

/** Deep-walk a body, collecting every AssetFile-shaped node ({ path: string, data: string }) so the
 *  same logic handles packets (graphics[].template.assets[]), looks (brand.customFont.asset), and
 *  the future project kind without hardcoding any shape. */
function collectAssetNodes(value: unknown, out: AssetNode[]): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectAssetNodes(item, out);
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.path === 'string' && typeof obj.data === 'string') out.push(obj as AssetNode);
  for (const key of Object.keys(obj)) collectAssetNodes(obj[key], out);
}

/** How long a page trusts that a file it sent or read is still in Storage. Files nothing names are
 *  deleted after 30 days (migration 0181), and a page can stay open for longer than that: a picture
 *  put back must then be sent again. Short, because finding a file in Storage does not restart its
 *  30 days: used and dropped again before the nightly check, it can go that same night. */
export const STORED_TRUST_MS = 3_600_000;

/** The keys this page knows Storage holds, each for `STORED_TRUST_MS`. */
export class StoredKeys {
  private readonly at = new Map<string, number>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  add(key: string): void {
    this.at.set(key, this.now());
  }
  has(key: string): boolean {
    const at = this.at.get(key);
    return at !== undefined && this.now() - at < STORED_TRUST_MS;
  }
  /** Held once, however long ago: ask Storage before sending it again, since a full account refuses
   *  even a file it already holds. */
  seen(key: string): boolean {
    return this.at.has(key);
  }
}

/** A graphic's record and the version kept behind it, apart; null when it keeps none. */
function withoutPrevious(body: unknown): { graphic: Record<string, unknown>; previous: unknown } | null {
  const { previous, ...graphic } = (body ?? {}) as Record<string, unknown>;
  return previous && typeof previous === 'object' && 'template' in previous && 'template' in graphic ? { graphic, previous } : null;
}

/** The cloud will not take a file: too large, or the account is full (`classifyAssetRefusal`). */
export class AssetRefused extends Error {}

export type Uploader = (key: string, dataUrl: string) => Promise<void>;
export type Downloader = (key: string) => Promise<string | null>;

/** Return a deep copy of `body` with every base64 data-URL asset uploaded and replaced by a
 *  Storage reference. Non-base64 data-URLs (e.g. inline SVG) are left inline. */
/** An image's CONTENT NAME (live-publishing G4 Terms): SHA-256 over the data URL's UTF-8 bytes, 64
 *  lowercase hex characters, as the server's `control_asset_put` computes it. */
export const contentName = (data: string): Promise<string> => sha256Hex(data);

/** The Storage key of a file, under `folder`: the content name when `strong` (an upload is skipped
 *  when the key exists, so the key alone must name the content, G4 R20), else today's key. */
async function fileKey(folder: string, data: string, strong: boolean, legacy: () => string): Promise<string> {
  return strong ? `${folder}/s256-${await contentName(data)}` : legacy();
}

export async function externalizeAssets(body: unknown, uid: string, upload: Uploader, soundsOnly = false, strongKeys = false): Promise<unknown> {
  const apart = withoutPrevious(body);
  if (apart) {
    const graphic = await externalizeAssets(apart.graphic, uid, upload, soundsOnly, strongKeys) as object;
    // A refused file is refused again on every pass, so then they stay inside it. No answer is retried.
    const previous = await externalizeAssets(apart.previous, uid, upload, soundsOnly, strongKeys).catch((error) => {
      if (error instanceof AssetRefused) return apart.previous;
      throw error;
    });
    return { ...graphic, previous };
  }
  const clone = JSON.parse(JSON.stringify(body ?? null));
  const nodes: AssetNode[] = [];
  collectAssetNodes(clone, nodes);
  const sounds: SoundAssetRef[] = []; soundRefs(clone,sounds);
  const uploaded = new Set<string>();
  for (const sound of sounds) {
    const key = `${uid}/audio-${sound.hash}`;
    if (sound.storageKey !== key && !uploaded.has(key)) { await upload(key,await blobToDataUrl(await soundBlob(sound))); uploaded.add(key); }
    sound.storageKey = key;
  }
  for (const node of nodes) {
    if (soundsOnly) continue;
    const data = node.data;
    if (typeof data !== 'string' || !data.startsWith('data:') || !data.includes(';base64,')) continue;
    const key = await fileKey(uid, data, strongKeys, () => `${uid}/${contentHash(data)}`);
    await upload(key, data);
    node.data = STORAGE_SENTINEL + key;
  }
  return clone;
}

/** Team documents share one folder between several people, so a key there carries the length as
 *  well as the 32-bit hash. */
export function sharedAssetKey(folder: string, data: string): string {
  return `${folder}/${contentHash(data)}-${data.length}`;
}

/**
 * `externalizeAssets` for a document several accounts share: files only (a production's sounds keep
 * their own path), and `upload` answers false to keep that one asset inline, so a refused upload
 * costs a larger save rather than a lost one.
 */
export async function externalizeSharedAssets(
  body: unknown,
  folder: string,
  upload: (key: string, dataUrl: string) => Promise<boolean>,
  strongKeys = false,
): Promise<unknown> {
  const clone = JSON.parse(JSON.stringify(body ?? null));
  const nodes: AssetNode[] = [];
  collectAssetNodes(clone, nodes);
  for (const node of nodes) {
    const data = node.data;
    if (!data.startsWith('data:') || !data.includes(';base64,')) continue;
    const key = await fileKey(folder, data, strongKeys, () => sharedAssetKey(folder, data));
    if (await upload(key, data)) node.data = STORAGE_SENTINEL + key;
  }
  return clone;
}

/**
 * `rehydrateAssets` for a shared document: files only. `download` throws for a failure worth
 * retrying, which fails the whole read rather than clearing an asset, and answers null for an object
 * that is really gone, which keeps the reference so a later save cannot erase it.
 */
export async function rehydrateSharedAssets(body: unknown, download: Downloader): Promise<unknown> {
  const clone = JSON.parse(JSON.stringify(body ?? null));
  const nodes: AssetNode[] = [];
  collectAssetNodes(clone, nodes);
  for (const node of nodes) {
    if (!node.data.startsWith(STORAGE_SENTINEL)) continue;
    const data = await download(node.data.slice(STORAGE_SENTINEL.length));
    if (data !== null) node.data = data;
  }
  return clone;
}

/**
 * True when `body` still holds at least one Storage sentinel — bytes that live in Storage and
 * have not been rehydrated yet.
 *
 * The sync engine uses this to decide whether a fetched record still needs its files (`withFiles`,
 * or `get()` where a provider has none): a body with no sentinel is whole as it was fetched.
 *
 * A plain string scan rather than a tree walk: it runs once per pulled record, and on a large body
 * one `JSON.stringify` is still far cheaper than the network request it avoids. It can only
 * over-report (a literal "spx-storage:" in ordinary text costs one needless fetch), never
 * under-report, which is the safe direction.
 */
export function hasStorageSentinel(body: unknown): boolean {
  if (body === null || body === undefined) return false;
  try {
    const serialized = JSON.stringify(body);
    return serialized.includes(STORAGE_SENTINEL) || serialized.includes('"storageKey"');
  } catch {
    // Unserializable (a cycle, a BigInt): assume it needs the full fetch rather than risk
    // dropping an asset. Failing towards the slow-but-correct path is the whole point.
    return true;
  }
}

/** The nodes of a body whose bytes live in Storage. Collecting a pass's files and filling a record
 *  in read a body the same way, so neither knows a file the other does not. */
function storedNodes(body: unknown): AssetNode[] {
  const nodes: AssetNode[] = [];
  collectAssetNodes(body, nodes);
  return nodes.filter((node) => node.data.startsWith(STORAGE_SENTINEL));
}
const nodeKey = (node: AssetNode): string => node.data.slice(STORAGE_SENTINEL.length);

/** How many files a pass asks for at once. */
export const FILES_AT_ONCE = 6;

/**
 * `rehydrateAssets` for all the records of one sync pass (#5182): one answer per body, in order.
 *
 * Each different picture and font is asked for ONCE, and its answer serves every record that uses it:
 * a library is a few files in many places, and asked for one after another, place by place, twelve
 * files took over half a minute on a slow network. A file that failed twice fails each record that uses
 * it, and no other. Sounds are asked for as each record is filled in, only when this device lacks one, and
 * count in FILES_AT_ONCE.
 *
 * The request that finds the cloud silent (`stopsRead`) stops the queue: nothing is asked after it, and
 * what was never asked for fails with that same error. `turn` runs between two records, so the page can
 * answer a press.
 */
export async function rehydrateMany(
  bodies: readonly unknown[],
  download: Downloader,
  stopsRead: (error: unknown) => boolean,
  turn: () => Promise<void>,
): Promise<({ body: unknown } | { error: unknown })[]> {
  let asking = 0;
  let stopped: { error: unknown } | null = null;
  const queue: (() => void)[] = [];
  const ask: Downloader = async (key) => {
    if (asking >= FILES_AT_ONCE) await new Promise<void>((go) => queue.push(go));
    else asking++;
    try {
      if (stopped) throw stopped.error;
      return await download(key);
    } catch (error) {
      if (stopsRead(error)) stopped ??= { error };
      throw error;
    } finally {
      // The place goes to the next in the queue, or is free again.
      const next = queue.shift();
      if (next) next();
      else asking--;
    }
  };
  const keys = new Set(bodies.flatMap((body) => storedNodes(withoutPrevious(body)?.graphic ?? body).map(nodeKey)));
  const files = new Map<string, { data: string | null } | { error: unknown }>();
  await Promise.all([...keys].map(async (key) => {
    // One brief failure would hold back every record that uses the file, so it is asked for once more.
    const answer = ask(key).catch((error: unknown) => (stopsRead(error) ? Promise.reject(error) : ask(key)));
    files.set(key, await answer.then((data) => ({ data }), (error: unknown) => ({ error })));
  }));
  const filled: ({ body: unknown } | { error: unknown })[] = [];
  for (const body of bodies) {
    await turn();
    filled.push(await rehydrateAssets(body, (key) => {
      const file = files.get(key);
      if (!file) return ask(key);
      return 'error' in file ? Promise.reject(file.error) : Promise.resolve(file.data);
    }, stopsRead).then((whole) => ({ body: whole }), (error: unknown) => ({ error })));
  }
  return filled;
}

/** Return a deep copy of `body` with every Storage-referenced asset downloaded and restored to its
 *  data-URL. A missing object resolves to '' so the runtime simply hides that image. A sound that
 *  fails keeps its reference for repair, unless `stopsRead` says its failure ends the read: a cloud
 *  that did not answer fails it, as an image download does, so a pass stops asking (#2152). */
export async function rehydrateAssets(body: unknown, download: Downloader, stopsRead: (error: unknown) => boolean = () => false): Promise<unknown> {
  const apart = withoutPrevious(body);
  if (apart) return { ...(await rehydrateAssets(apart.graphic, download, stopsRead) as object), previous: apart.previous };
  const clone = JSON.parse(JSON.stringify(body ?? null));
  const sounds: SoundAssetRef[] = []; soundRefs(clone,sounds);
  const prepared = await Promise.allSettled([...new Map(sounds.map(s=>[s.hash,s])).values()].map(sound => soundBlob(sound,sound.storageKey ? async()=>{
    const data = await download(sound.storageKey!); if (!data) throw new Error(`Sound unavailable: ${sound.name}`); return dataUrlToBlob(data);
  } : undefined)));
  for (const result of prepared) if (result.status === 'rejected' && stopsRead(result.reason)) throw result.reason;
  for (const result of prepared) if (result.status === 'rejected') console.warn('Production sound is unavailable; its visual and reference are retained for repair.',String(result.reason?.message ?? result.reason));
  for (const node of storedNodes(clone)) node.data = (await download(nodeKey(node))) ?? '';
  return clone;
}

// ── data-URL ⇄ Blob (for the Supabase Storage transport) ─────────────────────────────────────────

// ── refusals (the capacity ceilings from migration 0039) ─────────────────────────────────────────
// Storage can now say no for two reasons that no amount of retrying will fix: the file is over the
// bucket's per-file limit, or the account is over its storage quota. Both arrive as a generic
// `StorageApiError`, and the raw text of the second one ("new row violates row-level security
// policy") tells a user nothing at all. Translating them is what turns a permanently red sync pill
// into something someone can act on.
//
// The two shapes, captured from the live project on 2026-08-12 (both carry HTTP status 400 and put
// the real code in `statusCode`, as a string):
//   over the per-file limit  → statusCode '413', "The object exceeded the maximum allowed size"
//   over the account quota   → statusCode '403', "new row violates row-level security policy"

/** Why Storage refused an upload, when the reason is one a person can do something about. */
export interface AssetRefusal {
  /** Sentence fragment naming the cause; each caller adds its own consequence. */
  reason: string;
  /** What the person can do about it - a whole sentence, for surfaces that have room for one. */
  fix: string;
  /**
   * True when the same bytes will be refused every time, so the caller can fail fast instead of
   * re-sending them. Only the per-file limit qualifies: a quota refusal depends on how much the
   * account is holding right now, which changes as deleted graphics' files go (migration 0181).
   */
  permanent: boolean;
}

/**
 * Classify a Supabase Storage error. Returns null for everything else - a network blip or a 5xx is
 * transient, and the sync engine's ordinary retry is the right answer for those.
 *
 * Note on the 403: an RLS refusal could in principle also mean "not your folder", but every upload
 * path in this app keys objects under the signed-in user's own uid, so quota is the only way a real
 * session reaches it.
 */
export function classifyAssetRefusal(error: unknown): AssetRefusal | null {
  if (!error || typeof error !== 'object') return null;
  const { message, statusCode } = error as { message?: unknown; statusCode?: unknown };
  const text = typeof message === 'string' ? message : '';
  const code = typeof statusCode === 'string' ? statusCode : '';

  if (code === '413' || /exceeded the maximum allowed size/i.test(text)) {
    return {
      reason: 'a file in it is larger than the cloud accepts in one upload',
      fix: 'Replace that image or video with a smaller one.',
      permanent: true,
    };
  }
  if (code === '403' || /row-level security/i.test(text)) {
    return {
      reason: 'this account is out of cloud storage',
      fix: 'Delete graphics you no longer need. Their files free up space after about 30 days.',
      permanent: false,
    };
  }
  return null;
}
