// The scoped agent key on THIS machine: where it is kept, how it is found, and the calls that
// mint, describe and end it (docs/AGENT_SAVE.md). The key is the ONLY credential the CLI ever
// holds - never the user's session - and it can do one thing: put graphics in the library.
//
// WHERE. `<configDir>/credentials.json`, keyed by deployment origin, so one machine can hold a
// key for noacg.studio and another for a self-host. `NOACG_CREDENTIALS_DIR` moves it (config.ts
// credentialsDir), so several checkouts on one account can each hold a login of their own.
// POSIX: the directory is 0700 and the file 0600. Windows has no mode bits; the directory's ACL
// is reset to the current user only (`icacls … /inheritance:r /grant:r <user>:(OI)(CI)F`), best
// effort - the default %APPDATA% is already per-user, so the reset narrows an unusual setup
// rather than creating safety from nothing. A keychain would be better and is a native dependency; stated, not hidden.
//
// PRECEDENCE. `NOACG_AGENT_KEY` (CI, containers) beats the file; a `--key` given to `noacg login`
// is the paste fallback for a machine with no browser, and is stored like a minted one.
//
// The secret never reaches stdout except at the moment `login --show` asks for it; `whoami`
// prints the prefix the Settings list shows, so a terminal log never carries the key.

import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { cliVersion, credentialsDir, noacgUrl } from './config.js';
import type { DeliveryReceipt } from './receipt.js';
import type { ShowRow } from './showRows.js';

const execFileAsync = promisify(execFile);

export const AGENT_KEY_PREFIX = 'noacg_ak_';

export interface StoredKey {
  key: string;
  /** The display prefix the server reported ("noacg_ak_3f1c9a…"). */
  prefix: string;
  name: string;
  createdAt: string;
  /** The key row id (for `whoami` and self-revocation). */
  id?: string;
}

interface CredentialsFile {
  version: 1;
  deployments: Record<string, StoredKey>;
}

export function credentialsPath(): string {
  return path.join(credentialsDir(), 'credentials.json');
}

async function readFile(): Promise<CredentialsFile> {
  try {
    const raw = JSON.parse(await fs.readFile(credentialsPath(), 'utf8')) as Partial<CredentialsFile>;
    if (raw && raw.version === 1 && raw.deployments && typeof raw.deployments === 'object') return raw as CredentialsFile;
  } catch {
    /* absent or unreadable = no keys */
  }
  return { version: 1, deployments: {} };
}

/** Narrow the config directory to the current user, once, best effort. */
async function protectDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    const user = process.env.USERNAME || os.userInfo().username;
    try {
      await execFileAsync('icacls', [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`], { windowsHide: true });
    } catch {
      /* best effort - the default %APPDATA% is already per-user */
    }
  } else {
    await fs.chmod(dir, 0o700).catch(() => undefined);
  }
}

async function writeFile(file: CredentialsFile): Promise<void> {
  const target = credentialsPath();
  await protectDir(path.dirname(target));
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(tmp, target);
  if (process.platform !== 'win32') await fs.chmod(target, 0o600).catch(() => undefined);
}

/** Remember a key for a deployment. */
export async function storeKey(origin: string, stored: StoredKey): Promise<void> {
  const file = await readFile();
  file.deployments[origin] = stored;
  await writeFile(file);
}

/** Forget a deployment's key. Returns whether one was there. */
export async function forgetKey(origin: string): Promise<boolean> {
  const file = await readFile();
  if (!(origin in file.deployments)) return false;
  delete file.deployments[origin];
  await writeFile(file);
  return true;
}

export interface ResolvedKey {
  key: string;
  source: 'env' | 'file';
  stored?: StoredKey;
}

/** The key to use for `origin` (the configured deployment by default), by precedence. */
export async function resolveKey(origin = noacgUrl()): Promise<ResolvedKey | null> {
  const env = process.env.NOACG_AGENT_KEY?.trim();
  if (env) return { key: env, source: 'env' };
  const file = await readFile();
  const stored = file.deployments[origin];
  return stored ? { key: stored.key, source: 'file', stored } : null;
}

export function isAgentKey(value: string): boolean {
  return value.startsWith(AGENT_KEY_PREFIX) && value.length > AGENT_KEY_PREFIX.length + 16;
}

export function displayPrefix(key: string): string {
  return `${key.slice(0, AGENT_KEY_PREFIX.length + 6)}…`;
}

// ── PKCE ──────────────────────────────────────────────────────────────────────────────────

export function newVerifier(): string {
  return randomBytes(32).toString('base64url');
}

/** The challenge the consent page receives: hex sha256 of the verifier (what the server checks). */
export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier).digest('hex');
}

export function newState(): string {
  return randomBytes(16).toString('base64url');
}

// ── the calls ─────────────────────────────────────────────────────────────────────────────

export interface ApiFailure {
  status: number;
  code: string;
  message: string;
  /** With a 429: how long to wait. */
  retryAfterSec?: number;
}

export class ApiError extends Error {
  constructor(readonly failure: ApiFailure) {
    super(failure.message);
  }
}

/** Whether a failed write was ANSWERED, so nothing was written by it: a refusal the server sent
 *  (4xx), or a deployment saying it has no account backend. Any other 5xx may have landed. */
export function isRefusal(e: unknown): e is ApiError {
  return e instanceof ApiError && ((e.failure.status >= 400 && e.failure.status < 500) || (e.failure.status === 503 && e.failure.code === 'unavailable'));
}

async function failureOf(response: Response): Promise<ApiFailure> {
  let code = 'error';
  let message = `HTTP ${response.status}`;
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    if (body.error?.code) code = body.error.code;
    if (body.error?.message) message = body.error.message;
  } catch {
    /* not JSON */
  }
  const retryAfterSec = Number(response.headers.get('retry-after'));
  return { status: response.status, code, message, ...(retryAfterSec > 0 ? { retryAfterSec } : {}) };
}

/** Which account a key acts for, as the deployment names it (null email: the account has none). */
export interface AccountIdentity {
  id: string;
  email: string | null;
}

/** The account a deployment answered with, or null from one too old to say. */
function accountOf(body: { account?: unknown }): AccountIdentity | null {
  const account = body.account as Partial<AccountIdentity> | undefined;
  if (!account || typeof account.id !== 'string') return null;
  return { id: account.id, email: typeof account.email === 'string' ? account.email : null };
}

/** Redeem a one-time code for a key (the second half of `noacg login`), with the account it is for. */
export async function redeemCode(origin: string, code: string, verifier: string): Promise<{ stored: StoredKey; account: AccountIdentity | null; scopes: string[] }> {
  const response = await fetch(`${origin}/api/me/agent-keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'redeem', code, verifier }),
  });
  if (!response.ok) throw new ApiError(await failureOf(response));
  const body = (await response.json()) as { key: string; id: string; name: string; prefix: string; createdAt: string; account?: unknown; scopes?: unknown };
  if (!body.key || !isAgentKey(body.key)) throw new Error('The server returned no usable key.');
  const scopes = Array.isArray(body.scopes) ? body.scopes.filter((s): s is string => typeof s === 'string') : [];
  return { stored: { key: body.key, id: body.id, name: body.name, prefix: body.prefix, createdAt: body.createdAt }, account: accountOf(body), scopes };
}

export interface KeyInfo {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  /** The account the key acts for; null from a deployment too old to say. */
  account: AccountIdentity | null;
  /** Whether the account allows NoaCG to use its data to improve NoaCG (#3436): the agent sends a
   *  brief with a save only then. False from a deployment too old to say. */
  improve: boolean;
}

/** Ask the deployment what this key is (`noacg whoami`). Null = the key is not valid there. */
export async function describeKey(origin: string, key: string): Promise<KeyInfo | null> {
  const response = await fetch(`${origin}/api/me/agent-keys`, { headers: { authorization: `Bearer ${key}` } });
  if (response.status === 401) return null;
  if (!response.ok) throw new ApiError(await failureOf(response));
  const body = (await response.json()) as { key?: Omit<KeyInfo, 'account' | 'improve'>; account?: unknown; improve?: unknown };
  return body.key ? { ...body.key, account: accountOf(body), improve: body.improve === true } : null;
}

/** Revoke this key on the server (`noacg logout`). True when it was live. */
export async function revokeSelf(origin: string, key: string): Promise<boolean> {
  const response = await fetch(`${origin}/api/me/agent-keys`, { method: 'DELETE', headers: { authorization: `Bearer ${key}` } });
  if (response.status === 401 || response.status === 404) return false;
  if (!response.ok) throw new ApiError(await failureOf(response));
  return true;
}

export interface SaveResult {
  id: string;
  url: string;
  /** The deployment's receipt (docs/AGENT_SAVE.md §9); absent from a deployment too old to send one. */
  receipt?: DeliveryReceipt;
}

/** POST one library record to the save door (`noacg save`), under the operation id named first. */
export function saveGraphic(origin: string, key: string, doc: Record<string, unknown>, operationId?: string): Promise<SaveResult> {
  return postAsAgent(origin, key, 'graphics', doc, operationId);
}

export interface SetResult {
  operationId: string;
  /** True when the deployment answered the first delivery of this operation again. */
  replayed: boolean;
  /** In the order they were sent. */
  graphics: Array<{ id: string; name: string; url: string }>;
  /** The production the delivery made, when it asked for one - absent from a deployment too old to.
   *  `added`: an existing production of the account's it added the graphics to instead. */
  production?: { id: string; name: string; url: string; added?: true };
  receipt?: DeliveryReceipt;
  /** Only when a brief was sent: whether the account kept it for review (#3436). */
  brief?: 'kept' | 'not kept';
}

/** A set delivery's production destination (docs/AGENT_SAVE.md §11): its name, each graphic's layer
 *  in the set's order, and an ordered rundown naming the graphics. */
export interface ProductionRequest {
  /** An existing production of the account's, by name or id - or else the new production's name. */
  name: string;
  layers?: number[];
  cues?: Array<ShowRow & { graphic?: string; label: string; values?: Record<string, string>; note?: string; duration?: number }>;
  /** What the OSC rows send to, only for a new production and only when given. */
  devices?: Array<Record<string, unknown>>;
  /** The Google Sheet tabs some bindings follow, for the same. */
  sheets?: Array<Record<string, unknown>>;
  /** Folders and pins over those cues by label (cli/src/handover.ts), only for a new production and
   *  only when given, so every request journaled before them keeps its fingerprint. */
  folders?: Array<{ name: string; cues: string[]; mode?: 'manual' | 'together' }>;
  pins?: Array<{ cue: string } | { folder: string } | { graphic: string }>;
  /** Shared values and what follows them: graphic name -> field id -> path in `data`. Only for a new
   *  production, and only when given, for the same reason. */
  data?: Record<string, unknown>;
  bindings?: Record<string, Record<string, string>>;
  /** Added to an existing production: the new cues go at the top. Present only when true, so the
   *  fingerprint of every request journaled before it existed stays the same. */
  first?: true;
}

/** POST several library records to the set door (`noacg save a b c`) as ONE operation: all of
 *  them or none, and the same operation sent again answers the first delivery (docs/AGENT_SAVE.md §10).
 *  With a `production`, the same operation also makes that production of them (§11). */
export function saveGraphicSet(
  origin: string,
  key: string,
  docs: Array<Record<string, unknown>>,
  operationId: string,
  production?: ProductionRequest,
  /** What the user asked the agent for (#3436): kept for review only if the account allows it. It is
   *  not part of the payload, so a resent request means the same with or without it. */
  brief?: string,
): Promise<SetResult> {
  return postAsAgent(origin, key, 'graphic-sets', { graphics: docs, ...(production ? { production } : {}), ...(brief ? { brief } : {}) }, operationId);
}

/** What is there already, or not, for one graphic of a planned save (src/model/deliveryPlan.ts). */
export interface PlannedAction {
  name: string;
  action: 'add' | 'update' | 'keep' | 'ask' | 'blocked';
  graphicId?: string;
  url?: string;
  same?: boolean;
  /** Its design was changed in the studio since it was delivered. */
  edited?: true;
  poolName: string;
  layer?: number;
  /** The layer asked for, which a graphic that is there already does not take. */
  askedLayer?: number;
  /** The account's other productions an update changes as well. */
  alsoIn?: string[];
  reason?: string;
}

/** What a save with a production would do (api/_lib/me/deliveryPlan.ts). Nothing is written by asking. */
export interface DeliveryPlan {
  production: { id?: string; url?: string; name: string; isNew: boolean; team?: true; published?: true };
  graphics: PlannedAction[];
  cues: Array<{ graphic?: string; label: string; duration?: number; needs?: 'approval' | 'file' }>;
  cuesLeftOut: number;
  position?: { place: 'last' | 'first'; beside: string | null };
  folders: NonNullable<ProductionRequest['folders']>;
  pins: NonNullable<ProductionRequest['pins']>;
  /** Asked for, but only a new production can take them: the save is refused while they are there. */
  onlyForNew?: string[];
  bound?: { fields: number; graphics: number };
  /** In bytes: what the account's storage holds and may hold, and at most what this save adds. */
  storage?: { used: number; limit: number; adds: number };
  refused?: string;
}

/** Ask what a save with a production would do. Null from a deployment too old to say. */
export async function planDelivery(
  origin: string,
  key: string,
  graphics: Array<{ name: string; type: string; item?: string; fields?: string[]; ownReader?: true; sheetFields?: Record<string, string[]> }>,
  production: ProductionRequest,
  repeat?: 'update' | 'add',
  files?: Array<{ file: string; bytes: number }>,
): Promise<DeliveryPlan | null> {
  try {
    return await postAsAgent(origin, key, 'delivery-plan', { graphics, production, ...(repeat ? { repeat } : {}), ...(files ? { files } : {}) });
  } catch (e) {
    if (isRefusal(e) && e.failure.status === 404) return null;
    throw e;
  }
}

/** A file sent to the account's storage: the sha-256 of its data URL, its media type and its size. */
export interface MediaFile {
  file: string;
  type: string;
  bytes: number;
}

/** Ask which parts of these files are still to send, and what a record says in place of each
 *  (api/_lib/me/media.ts). */
export function askMedia(origin: string, key: string, files: MediaFile[]): Promise<{ files: Array<{ file: string; data: string; missing: number[] }>; partBytes: number }> {
  return postAsAgent(origin, key, 'media', { files });
}

/** Send one part. `stored` is true once the file is whole. */
export function sendMediaPart(origin: string, key: string, { file, type, bytes }: MediaFile, part: number, body: Buffer): Promise<{ stored: boolean }> {
  return postAsAgent(origin, key, `media?${new URLSearchParams({ file, type, bytes: String(bytes), part: String(part) })}`, body);
}

/** What the replace door answers (api/_lib/me/graphicReplace.ts). */
export interface ReplaceResult {
  operationId: string;
  replayed: boolean;
  graphic: { id: string; name: string; url: string };
  productions: Array<{ id: string; name: string; url: string }>;
  /** Fields the earlier version had and this one lacks (absent from a deployment before it). */
  dropped?: string[];
}

/** POST a new version of one library graphic (`noacg save ./g --replace <id>`). A deployment without
 *  the door answers 404: never read that as leave to save a copy instead. */
export function replaceGraphic(origin: string, key: string, graphicId: string, doc: Record<string, unknown>, operationId: string, unedited = false): Promise<ReplaceResult> {
  return postAsAgent(origin, key, 'graphic-replace', { replace: graphicId, graphic: doc, ...(unedited ? { unedited } : {}) }, operationId);
}

/** POST a body (JSON, or bytes as they are) to one of the agent doors under /api/me as this key,
 *  naming the CLI version. */
export async function postAsAgent<T>(origin: string, key: string, door: string, body: unknown, operationId?: string): Promise<T> {
  const response = await fetch(`${origin}/api/me/${door}`, {
    method: 'POST',
    headers: {
      'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json',
      authorization: `Bearer ${key}`,
      'x-noacg-cli-version': cliVersion(),
      ...(operationId ? { 'x-noacg-operation': operationId } : {}),
    },
    body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
  });
  if (!response.ok) throw new ApiError(await failureOf(response));
  return (await response.json()) as T;
}

/** POST a whole graphics package to the package door (`noacg pack --save`). It waits on the
 *  user's Home → Productions until they press Install. */
export function savePackageToHome(origin: string, key: string, pack: Record<string, unknown>, operationId?: string): Promise<SaveResult> {
  return postAsAgent(origin, key, 'packages', pack, operationId);
}

/** Read back what this key delivered under an operation or resource id (`noacg status`). Null when
 *  the deployment knows nothing by that id for this key - or is too old to have the route. */
export async function readDelivery(origin: string, key: string, id: string): Promise<DeliveryReceipt | null> {
  const response = await fetch(`${origin}/api/me/deliveries?id=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${key}` } });
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiError(await failureOf(response));
  return ((await response.json()) as { receipt?: DeliveryReceipt }).receipt ?? null;
}

export interface ShareResult {
  id: string;
  state: 'in_review';
}

/** POST a pack to the share door (`noacg pack --save --share`, docs/AGENT_SAVE.md §8): it waits
 *  for review on Community packs under the user's Your packs. Only ever on the user's request. */
export function shareCommunityPack(
  origin: string,
  key: string,
  body: { name: string; description: string; author: string; license: string; pack: Record<string, unknown> },
): Promise<ShareResult> {
  return postAsAgent(origin, key, 'community-packs', body);
}

/** Any thrown value in the CLI's words: an API refusal through the table below, else its message. */
export function explainError(e: unknown): string {
  return e instanceof ApiError ? explainFailure(e.failure) : e instanceof Error ? e.message : String(e);
}

/** How the CLI names an account: its email, or its id when it has none. */
export function accountLabel(account: AccountIdentity): string {
  return account.email ?? `account ${account.id}`;
}

/** The error table of docs/AGENT_SAVE.md, in the CLI's words. */
export function explainFailure(f: ApiFailure): string {
  switch (f.status) {
    case 401:
      return `${f.message} (not logged in, or the key was revoked - run \`noacg login\`).`;
    case 403:
      // A refusal that says what to do already (a key without the production permission) stands alone.
      return /noacg login/.test(f.message) ? f.message : `${f.message} (this key or account may not create graphics here).`;
    case 409:
      return `${f.message} (packages already waiting on Home → Productions).`;
    case 413:
      return `${f.message} (keep inline assets small - a logo, not a video).`;
    case 429:
      return `${f.message} (wait a moment and retry).`;
    case 503:
      return `${f.message} (this NoaCG runs offline - zip the package and use the Import door).`;
    default:
      return f.message;
  }
}

/** GET a read door as this key (`noacg profile`). A refusal throws as the other doors' do. */
export async function getAsAgent<T>(origin: string, key: string, door: string): Promise<T> {
  const response = await fetch(`${origin}/api/me/${door}`, {
    headers: { authorization: `Bearer ${key}`, 'x-noacg-cli-version': cliVersion() },
  });
  if (!response.ok) throw new ApiError(await failureOf(response));
  return (await response.json()) as T;
}
