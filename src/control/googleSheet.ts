// A WORKBOOK MADE AS A GOOGLE SHEET in the person's own Drive (docs/work-specs/type-on-graphic/spec.md,
// part 5; issue #4636): Google's permission for the files NoaCG makes itself, and the few requests that
// make one, name its tab and let anyone with the link view it. Reading it goes by its link (./sheetSource.ts).
//
// THE KEY Google gives stays in the variable of the open card. It goes to Google's two addresses below and
// nowhere else: no storage, no address, no error text.

import { typedCells, type CellRange } from './googleBook';
import type { SheetLink, SheetRead, SourceRead } from './sheetSource';

/** Public, and good from HOME only. Null until the owner has made it: no button then. */
export const GOOGLE_CLIENT_ID: string | null = null;
const HOME = 'https://noacg.studio';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCRIPT = 'https://accounts.google.com/gsi/client';
const DRIVE = 'https://www.googleapis.com';
const SHEETS = 'https://sheets.googleapis.com';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const GOOGLE_SHEET = 'application/vnd.google-apps.spreadsheet';
const WAIT_MS = 30_000;
/** The warnings are only a help, so nobody waits long for them. */
const WARN_WAIT_MS = 10_000;
const READ_FOR_MS = 30_000;

export const canMakeGoogleSheets = (origin: string, clientId = GOOGLE_CLIENT_ID): boolean => clientId !== null && origin === HOME;

// ── The permission ───────────────────────────────────────────────────────────

interface TokenAnswer {
  access_token?: string;
  scope?: string;
  error?: string;
}
interface TokenClient {
  requestAccessToken(): void;
}
/** The part of Google's script this uses. */
export interface GoogleOauth {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (answer: TokenAnswer) => void;
    error_callback: (error: { type?: string }) => void;
  }): TokenClient;
}

let loading: Promise<GoogleOauth> | null = null;

/** Google's own script, loaded when the card opens and not before. */
export function loadGoogle(): Promise<GoogleOauth> {
  loading ??= new Promise<GoogleOauth>((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: SCRIPT, async: true });
    script.onload = () => {
      const oauth = (window as { google?: { accounts?: { oauth2?: GoogleOauth } } }).google?.accounts?.oauth2;
      if (oauth) resolve(oauth); else reject(new Error('no answer'));
    };
    script.onerror = () => { script.remove(); reject(new Error('not loaded')); };
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

export type Access = { key: string } | { error: string };

/** Ask for the permission. Call it in the press itself: after a wait, browsers block Google's window. */
export function askGoogle(oauth: GoogleOauth, clientId: string): Promise<Access> {
  return new Promise((resolve) => {
    const refused = { error: 'Google did not get your permission.' };
    oauth.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      include_granted_scopes: false,
      // The person can leave the box for the permission empty.
      callback: (answer) => resolve(answer.access_token && !answer.error && (answer.scope ?? '').split(' ').includes(SCOPE) ? { key: answer.access_token } : refused),
      error_callback: ({ type }) => resolve(type === 'popup_failed_to_open' ? { error: 'The browser blocked Google’s window. Allow it for this page and press again.' } : refused),
    }).requestAccessToken();
  });
}

// ── The requests ─────────────────────────────────────────────────────────────

/** How far one Sheet has come, so that "Try again" goes on with it and makes no second one. */
export interface MadeSheet {
  id: string;
  /** The tab the graphics follow, by Google's number. */
  gid: string | null;
  /** Whether anyone with the link can view it: 'unknown' when Google's answer was lost. */
  shared: boolean | 'unknown';
}

export type Failure =
  /** `made`: a file may be in the person's Drive without this page knowing it. */
  { error: string; expired?: true; made?: 'unknown' };

export const sheetAddress = (id: string, gid: string | null): string => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit${gid === null ? '' : `#gid=${gid}`}`;

export type GoogleFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: BodyInit; signal: AbortSignal; credentials: 'omit'; referrerPolicy: 'no-referrer' }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; status: number | null };

async function ask(fetcher: GoogleFetch, key: string, url: string, method: string, body?: BodyInit, type?: string, wait = WAIT_MS): Promise<Answer> {
  try {
    const response = await fetcher(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(type ? { 'Content-Type': type } : {}) },
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(wait),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) {
      // Drive says "too many requests" with a 403 too.
      const why = JSON.stringify(await response.json().catch(() => null)) ?? '';
      return { ok: false, status: response.status === 403 && /RateLimitExceeded/.test(why) ? 429 : response.status };
    }
    const got = await response.json();
    return { ok: true, body: got && typeof got === 'object' ? (got as Record<string, unknown>) : {} };
  } catch {
    return { ok: false, status: null };
  }
}

const EXPIRED = { error: 'Google asks for the permission again. Press again.', expired: true } as const;
const idLike = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{10,}$/.test(id);

/** Make the Sheet from the workbook's bytes, for nobody else yet, also where a workplace shares new files by itself. */
export async function uploadSheet(fetcher: GoogleFetch, key: string, name: string, bytes: Uint8Array, boundary: string): Promise<{ sheet: MadeSheet } | Failure> {
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: GOOGLE_SHEET })}\r\n--${boundary}\r\nContent-Type: ${XLSX}\r\n\r\n`,
    bytes as BlobPart,
    `\r\n--${boundary}--`,
  ]);
  const answer = await ask(fetcher, key, `${DRIVE}/upload/drive/v3/files?uploadType=multipart&ignoreDefaultVisibility=true&fields=id`, 'POST', body, `multipart/related; boundary=${boundary}`);
  if (answer.ok && idLike(answer.body.id)) return { sheet: { id: answer.body.id, gid: null, shared: false } };
  if (!answer.ok && answer.status === 401) return EXPIRED;
  // A refusal made nothing. Without an answer, or with one that names no file, there may be one.
  if (!answer.ok && answer.status !== null && answer.status < 500) return { error: `Google refused to make the Sheet (${answer.status}).` };
  return { error: `Google did not say whether it made the Sheet. Look for “${name}” in your Google Drive before you press again.`, made: 'unknown' };
}

/** Find the tab the graphics follow, by its name, and keep its number. `tabs`: every tab's number, by name. */
export async function findTab(fetcher: GoogleFetch, key: string, sheet: MadeSheet, tab: string): Promise<{ sheet: MadeSheet; tabs: Map<string, number> } | Failure> {
  const answer = await ask(fetcher, key, `${SHEETS}/v4/spreadsheets/${encodeURIComponent(sheet.id)}?fields=sheets.properties(sheetId%2Ctitle)`, 'GET');
  if (!answer.ok) return answer.status === 401 ? EXPIRED : { error: 'Google did not name the Sheet’s tabs.' };
  const tabs = Array.isArray(answer.body.sheets) ? (answer.body.sheets as { properties?: { sheetId?: unknown; title?: unknown } }[]) : [];
  // Google leaves a number out of its answer when it is 0.
  const numbers = tabs.map((t) => [t.properties?.title, t.properties?.sheetId ?? 0] as const).filter((t): t is [string, number] => typeof t[0] === 'string' && Number.isInteger(t[1]) && (t[1] as number) >= 0);
  const found = numbers.filter(([title]) => title === tab);
  return found.length === 1 ? { sheet: { ...sheet, gid: String(found[0][1]) }, tabs: new Map(numbers) } : { error: `The Sheet has no ${tab} tab.` };
}

/** Google drops a workbook's locks. A warning takes their place: it asks before anything but a cell to type in is
 *  changed. It is only a help, so nothing waits on whether it came. */
export async function warnOfTyping(fetcher: GoogleFetch, key: string, sheet: MadeSheet, tabs: ReadonlyMap<string, number>, typed: ReadonlyMap<string, readonly CellRange[]>): Promise<void> {
  const requests = [...typed].flatMap(([name, ranges]) => {
    const sheetId = tabs.get(name);
    return sheetId === undefined ? [] : [{ addProtectedRange: { protectedRange: { range: { sheetId }, warningOnly: true, description: 'NoaCG works this out', unprotectedRanges: ranges.map((at) => ({ sheetId, ...at })) } } }];
  });
  if (requests.length > 0) await ask(fetcher, key, `${SHEETS}/v4/spreadsheets/${encodeURIComponent(sheet.id)}:batchUpdate?fields=spreadsheetId`, 'POST', JSON.stringify({ requests }), 'application/json', WARN_WAIT_MS);
}

/** Let anyone with the link view it. Search does not find it. */
export async function shareSheet(fetcher: GoogleFetch, key: string, sheet: MadeSheet): Promise<{ sheet: MadeSheet } | (Failure & { sheet: MadeSheet })> {
  const answer = await ask(fetcher, key, `${DRIVE}/drive/v3/files/${encodeURIComponent(sheet.id)}/permissions?fields=id`, 'POST', JSON.stringify({ type: 'anyone', role: 'reader', allowFileDiscovery: false }), 'application/json');
  if (answer.ok) return { sheet: { ...sheet, shared: true } };
  if (answer.status === 401) return { ...EXPIRED, sheet };
  if (answer.status === null || answer.status >= 500) return { error: 'Google did not say whether the Sheet is shared.', sheet: { ...sheet, shared: 'unknown' } };
  if (answer.status === 429) return { error: 'Google is busy.', sheet };
  return { error: 'Google does not let this account share a Sheet with anyone who has its link, so it cannot feed graphics. Use the Excel file, or another Google account.', sheet };
}

export const linkOf = (sheet: MadeSheet): SheetLink | null => (sheet.gid === null ? null : { sheetId: sheet.id, gid: sheet.gid });

/** Make the Sheet, or go on with the one that was made: its tab, its warnings, its link. `went` hears of every step
 *  that leaves something in the person's Drive; `going` false stops before the next one. */
export async function makeGoogleSheet(fetcher: GoogleFetch, key: string, name: string, tab: string, bytes: Uint8Array, made: MadeSheet | null, went: (sheet: MadeSheet) => void, going: () => boolean): Promise<{ sheet: MadeSheet } | Failure | null> {
  let sheet = made;
  if (!sheet) {
    const answer = await uploadSheet(fetcher, key, name, bytes, `noacg-${crypto.randomUUID()}`);
    if ('error' in answer) return answer;
    went((sheet = answer.sheet));
  }
  if (sheet.gid === null) {
    if (!going()) return null;
    const answer = await findTab(fetcher, key, sheet, tab);
    if ('error' in answer) return answer;
    went((sheet = answer.sheet));
    const typed = await typedCells(bytes).catch(() => new Map<string, CellRange[]>());
    if (!going()) return null;
    await warnOfTyping(fetcher, key, sheet, answer.tabs, typed);
  }
  if (sheet.shared !== true) {
    if (!going()) return null;
    // Until Google answers, it may be shared.
    went({ ...sheet, shared: 'unknown' });
    const answer = await shareSheet(fetcher, key, sheet);
    went((sheet = answer.sheet));
    if ('error' in answer) return answer;
  }
  return { sheet };
}

/** Read the Sheet by its link until it holds what was sent: Google works its formulas out after the upload. Answers
 *  the last read, also when that differs, and null when `going` ends. */
export async function readWhenReady(read: () => Promise<SourceRead>, same: (rows: SheetRead & { ok: true }) => boolean, going: () => boolean, waitMs = READ_FOR_MS, pauseMs = 1_500): Promise<SourceRead | null> {
  const end = Date.now() + waitMs;
  for (;;) {
    const got = await read();
    if (!going()) return null;
    if ((got.ok && 'rows' in got && same(got)) || Date.now() + pauseMs >= end) return got;
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
    if (!going()) return null;
  }
}
