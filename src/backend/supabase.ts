// The Supabase client factory (Era 5). Lazily created and cached — and ONLY when a backend is
// configured, so an offline / self-host build never even loads the Supabase library: the dynamic
// import below is code-split into its own chunk that is fetched only in hosted mode. Returns null
// in offline mode; every caller must handle null and degrade to the local-only path.

import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { loadBackendConfig, isBackendConfigured } from './config';
import { showFetch } from './practiceGuard';
import { realtimeReconnectAfterMs } from './realtimeReconnect';

let clientPromise: Promise<SupabaseClient | null> | null = null;

/**
 * How long the cloud may leave a request unanswered. Nothing else ends one: the browser waits as
 * long as the connection looks alive, and a sync pass or a team save waiting on it keeps the sync
 * chip amber with nothing able to run behind it (#2090). It is past the minute after which the chip
 * turns amber, so a save that is merely slow keeps its chance to land.
 */
export const NO_ANSWER_MS = 75_000;
/** The answer waits on the body going out, so a request gets the time to send it on the slowest
 *  link worth waiting for, about 256 kbit/s. */
const SEND_BYTES_PER_MS = 32;
/**
 * How long the output's payload resolve may wait for the server's first byte (#1063). PostgREST
 * sends its headers only once the whole answer is built, so this bounds the server's work and not
 * the transfer. A browser source reads as `anon`, whose statements end at 3 s; one where someone
 * is signed in reads as `authenticated`, 8 s; PostgREST waits at most 10 s for a connection. A
 * working server has answered inside that with room for a slow connection setup. The body that
 * follows keeps `NO_ANSWER_MS` for each silence, so a slow link still gets its megabytes.
 */
export const RESOLVE_FIRST_BYTE_MS = 25_000;
/** The reads something waits on, by path: Prepare for Live and the output's boot on the resolve's, and
 *  every later read of a message inbox on the one under way (audience/inboxReader.ts). */
const RESOLVE_PATH = /^\/rest\/v1\/rpc\/(control_output_(resolve|by_slug)|audience_changes)$/;

/** What a request ended by that limit fails with, wherever it shows up in a longer message. */
export const NOT_ANSWERED = 'The cloud did not answer.';
export const isNotAnswered = (error: unknown): boolean => error instanceof Error && error.message.includes(NOT_ANSWERED);

export const CLOUD_NO_ANSWER = 'The cloud did not answer. Changes stay on this device.';
const REQUEST_FAILED = new RegExp(`^(Cloud \\S+ failed: |asset upload failed: )?(\\w+: )?(${NOT_ANSWERED}|Failed to fetch|NetworkError when attempting to fetch resource\\.|Load failed)$`);

/** A failed cloud request, in words. A request nobody answered, or a connection that failed, comes
 *  back from the library as the name of a browser error, and an operator reads this on air. Whole
 *  messages only: a line that lists several records keeps each one's own reason. */
export function cloudFailureWords(message: string): string {
  return REQUEST_FAILED.test(message) ? CLOUD_NO_ANSWER : message;
}

function bodyBytes(body: BodyInit | null | undefined): number {
  if (typeof body === 'string') return body.length;
  if (body instanceof Blob) return body.size;
  if (body instanceof FormData) return [...body.values()].reduce((sum, part) => sum + (typeof part === 'string' ? part.length : part.size), 0);
  return 0;
}

/**
 * THE BUILD MARK (live-publishing W2, designs/G1.md section 4): this build treats a production's own
 * copy of each graphic as the only truth, and says so on every REST API request. Older bundles send
 * nothing, and once the `production_copies` switch is on the database refuses their production
 * authoring with "Reload this page to edit" (migration 0115). Auth, Storage and Realtime are sent as
 * before. A header, because an older bundle cannot echo it back from stored data.
 */
export const COPIES_MARK_HEADER = 'x-noacg-production-copies';
/** THE DESIGNS MARK (live-publishing G5, migration 0126): this build reads a team record that names
 *  its designs (`designRef`) and makes it whole. An older page sends none, and the database never
 *  hands it such a record ("Reload this page to edit"). */
export const DESIGNS_MARK_HEADER = 'x-noacg-team-designs';
function withCopiesMark(request: Request | null, init: RequestInit | undefined): RequestInit {
  const headers = new Headers(init?.headers ?? request?.headers);
  headers.set(COPIES_MARK_HEADER, '1');
  headers.set(DESIGNS_MARK_HEADER, '1');
  return { ...init, headers };
}

/**
 * Every REST, auth and Storage request of the shared client, with that limit on the wait for the
 * answer and on each silence inside it, so a large download still takes as long as it takes while
 * it moves. It fails as an abort because the library retries any other failure of a read. Edge
 * functions keep their own time.
 */
export function answeredFetch(input: RequestInfo | URL, givenInit?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const { pathname } = new URL(request ? request.url : input.toString());
  if (!/^\/(rest|auth|storage)\/v1\//.test(pathname)) return showFetch(input, givenInit);
  const init = pathname.startsWith('/rest/v1/') ? withCopiesMark(request, givenInit) : givenInit;
  const limit = new AbortController();
  const asked = init?.signal ?? request?.signal;
  if (asked?.aborted) limit.abort(asked.reason);
  else asked?.addEventListener('abort', () => limit.abort(asked.reason), { once: true });
  const giveUp = () => limit.abort(new DOMException(NOT_ANSWERED, 'AbortError'));
  const firstByte = RESOLVE_PATH.test(pathname) ? RESOLVE_FIRST_BYTE_MS : NO_ANSWER_MS;
  let timer = setTimeout(giveUp, firstByte + bodyBytes(init?.body) / SEND_BYTES_PER_MS);
  const waitAgain = () => {
    clearTimeout(timer);
    timer = setTimeout(giveUp, NO_ANSWER_MS);
  };
  return showFetch(input, { ...init, signal: limit.signal }).then((response) => {
    clearTimeout(timer);
    // A Response refuses a body on these statuses, whatever the browser handed over. An engine
    // without the stream classes (a CasparCG server's old browser reads through this too) keeps the
    // limit on the first byte, which beats a dead layer on air.
    if (!response.body || [101, 204, 205, 304].includes(response.status) || typeof TransformStream !== 'function') return response;
    waitAgain();
    const watched = response.body.pipeThrough(new TransformStream({
      transform(chunk, reader) {
        waitAgain();
        reader.enqueue(chunk);
      },
      flush: () => clearTimeout(timer),
    }));
    return new Response(watched, response);
  }, (error) => {
    clearTimeout(timer);
    throw error;
  });
}

/**
 * The shared Supabase client, or null when no backend is configured (offline mode).
 *
 * A FAILED load is not kept. The library arrives as its own chunk, and one 404 or dropped
 * connection on it used to become this module's answer for the life of the page: every later
 * caller got the same rejection, so an unattended /output renderer stayed dead until someone
 * reloaded it (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.6). The next caller now tries again.
 */
export function getSupabase(): Promise<SupabaseClient | null> {
  if (!clientPromise) {
    const pending = create();
    clientPromise = pending;
    pending.catch(() => {
      if (clientPromise === pending) clientPromise = null;
    });
  }
  return clientPromise;
}

async function create(): Promise<SupabaseClient | null> {
  const cfg = loadBackendConfig();
  if (!isBackendConfigured(cfg)) return null;
  // Code-split: the Supabase library is fetched only here, only in hosted mode.
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true, // completes the OAuth redirect when the page loads back
    },
    global: { fetch: answeredFetch },
    // The library's reconnect steps with jitter, so pages dropped together do not retry together.
    realtime: { reconnectAfterMs: (tries: number) => realtimeReconnectAfterMs(tries) },
  });
}

/**
 * `getSession()` is not the local read it looks like: for a returning user whose access token
 * has expired, supabase-js refreshes it OVER THE NETWORK inside the call, with no timeout of
 * its own. On a network that silently black-holes `*.supabase.co` (corporate filtering - the
 * failure class a real demo hit) that promise hangs for the browser's own connect timeout, and
 * everything chained on it (sync status, entitlement, AI status) sits in 'loading' meanwhile.
 * So every boot-path read goes through this bounded wrapper: on timeout the caller proceeds
 * signed-out, and if the refresh does land later, onAuthStateChange corrects the state - the
 * subscription is already how every later change arrives.
 */
export const SESSION_READ_TIMEOUT_MS = 6000;
export async function readSessionBounded(sb: SupabaseClient): Promise<Session | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      sb.auth.getSession(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), SESSION_READ_TIMEOUT_MS); }),
    ]);
    return result?.data.session ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether this page holds a session the library can send. A read granted to signed-in accounts
 * only asks this first, and a page that holds none takes the signed-out answer without asking the
 * server: the server would refuse it and log the refusal as an error (#2800). The session `getSession` hands back is
 * trusted as it is (it refreshes an expired one itself, and this machine's clock may be off).
 *
 * NO TIME LIMIT, unlike the boot path's read (#3130). The caller's request asks the library for the
 * same session before it leaves and waits for it as long as it takes, so waiting here costs nothing.
 * A limit only let the request out early on a refresh that was still failing: the library retries a
 * failed refresh for up to 30 s, and then sends the request with no session, as anonymous.
 */
export async function hasSession(sb: SupabaseClient): Promise<boolean> {
  return (await sessionState(sb)) === 'live';
}

/** `hasSession` in full: 'none' is signed out, 'lost' a session the library could not refresh, whose
 *  page is still signed in and may get it back. A read that 'lost' stops is unknown, not "off". */
export async function sessionState(sb: SupabaseClient): Promise<'live' | 'none' | 'lost'> {
  try {
    const { data, error } = await sb.auth.getSession();
    return data.session ? 'live' : error ? 'lost' : 'none';
  } catch {
    return 'lost';
  }
}

/** What an account-only read answers when the page holds no session it can use: its access token
 *  ran out and the refresh failed (a network blip), so the library would send the read as anonymous
 *  and the server would refuse and log it (#3130). An error, not an empty answer: "no teams" would
 *  be a claim the page cannot make. */
export const NO_SESSION = 'Reconnecting to the account. This retries by itself.';

/** The client when this page may have a session, else null: for a read only accounts may make. */
export async function getSignedInSupabase(): Promise<SupabaseClient | null> {
  const sb = await getSupabase();
  return sb && (await hasSession(sb)) ? sb : null;
}
