// THE OUTPUT'S CHECK-IN: WHICH PAGE THIS IS AND WHAT IS RENDERING IT (migration 0140).
//
// Once a minute the output says it is alive. With migration 0140 the same call also carries this
// page's session id and what its host says about it, so the server keeps one row per open output:
//
//   program, version    obs, vmix, casparcg, browser or unknown, read as `hostEngine` reads it
//                       (control/livePath.ts). vMix puts no marker on the page, so it is known only
//                       by a user agent that says so or by `&name=vMix` on the output URL.
//   streaming, recording   what OBS answers `getStatus` (obs-browser; needs the source's page
//                          permission at "Read access to OBS status information", its default).
//   active, visible     OBS's `obsSourceActiveChanged` and `obsSourceVisibleChanged` events; before
//                       the first one, visible is the document's own visibility and active is unknown.
//
// NOTHING HERE MAY REACH THE PICTURE. Every read of the host is guarded, an OBS that does not
// answer is given OBS_ANSWER_MS and then reported as unknown, and a beat never throws. On a server
// without the new function the page calls control_output_seen as before and asks for the new one
// again once an hour, so a page that loaded before the migration finds it without a reload; when
// the new call fails for another reason, that one beat falls back to the old heartbeat.
//
// Pure: the host, the timers and the calls come in through arguments (scripts/output-checkin.test.mjs).
// Old CEF: CasparCG 2.3 runs this in Chromium 71, which has no crypto.randomUUID.
import { hostEngine } from '../control/livePath';

export type OutputProgram = 'obs' | 'vmix' | 'casparcg' | 'browser' | 'unknown';

/** What a check-in carries. Every key is optional on the server; null is "not known". */
export interface CheckinInfo {
  program: OutputProgram;
  version: string | null;
  build: string;
  streaming: boolean | null;
  recording: boolean | null;
  active: boolean | null;
  visible: boolean | null;
}

/** How long OBS has to answer `getStatus` before a beat goes without it. */
export const OBS_ANSWER_MS = 1500;
const SESSION_KEY = 'noacg-output-session';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Sixteen random bytes: the browser's generator, or Math.random where there is none. */
function randomBytes(): number[] {
  const bytes: number[] = [];
  try {
    const filled = new Uint8Array(16);
    globalThis.crypto.getRandomValues(filled);
    for (let i = 0; i < 16; i++) bytes.push(filled[i]);
  } catch {
    for (let i = 0; i < 16; i++) bytes.push(Math.floor(Math.random() * 256));
  }
  return bytes;
}

/** A version 4 UUID from sixteen bytes. */
export function uuidFrom(bytes: number[]): string {
  const b = bytes.slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = b.map((n) => (n < 16 ? '0' : '') + n.toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * THIS OUTPUT PAGE'S SESSION ID: one per browser source or tab, kept across the page's own reload
 * (a new build, a manual refresh of the same source) so that stays one session.
 */
export function outputSessionId(storage: Pick<Storage, 'getItem' | 'setItem'> | null = sessionStore()): string {
  try {
    const kept = storage ? storage.getItem(SESSION_KEY) : null;
    if (kept && UUID.test(kept)) return kept;
  } catch {
    // no storage here: a fresh id below
  }
  const fresh = uuidFrom(randomBytes());
  try {
    if (storage) storage.setItem(SESSION_KEY, fresh);
  } catch {
    // nothing to keep it in; it lives as long as this page
  }
  return fresh;
}

function sessionStore(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The program rendering this page and its version, in the server's words. */
export function outputProgram(
  ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  win: object = typeof window === 'undefined' ? {} : window,
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): { program: OutputProgram; version: string | null } {
  let engine = 'unknown';
  try {
    engine = hostEngine(ua, win);
  } catch {
    // a host that throws on a read is an unknown host
  }
  const chromium = / · (.+)$/.exec(engine);
  const clean = (value: string | null) => (value ? value.replace(/[^0-9A-Za-z .+_-]/g, '').slice(0, 32) || null : null);
  if (engine.indexOf('OBS') === 0) {
    const obs = /\bOBS\/([\d.]+)( SLD\b)?/.exec(ua);
    return { program: 'obs', version: clean(obs ? obs[1] + (obs[2] || '') : chromium ? chromium[1] : null) };
  }
  if (engine.indexOf('CasparCG') === 0) return { program: 'casparcg', version: clean(chromium ? chromium[1] : null) };
  let name = '';
  try {
    name = new URLSearchParams(search).get('name') || '';
  } catch {
    // an unreadable address names nothing
  }
  if (engine.indexOf('vMix') === 0 || /vmix/i.test(name)) {
    const cr = /(?:Chromium|Chrome)\/(\d+)/.exec(ua);
    return { program: 'vmix', version: clean(chromium ? chromium[1] : cr ? `Chromium ${cr[1]}` : null) };
  }
  if (/^(?:Chrome|Headless Chrome|Edge|Firefox|Safari) \d+$/.test(engine)) return { program: 'browser', version: clean(engine) };
  return { program: 'unknown', version: null };
}

interface ObsStatus {
  streaming?: unknown;
  recording?: unknown;
}
interface ObsStudio {
  getStatus?: (answer: (status: ObsStatus | null | undefined) => void) => void;
}
interface HostWindow {
  obsstudio?: ObsStudio;
  top?: unknown;
  addEventListener?: (type: string, listener: (event: { detail?: { active?: unknown; visible?: unknown } }) => void) => void;
  document?: { visibilityState?: string };
}

/** OBS's object on this page, or on the top frame when this page is embedded in the one OBS loaded. */
function obsOf(win: HostWindow): ObsStudio | null {
  try {
    if (win.obsstudio) return win.obsstudio;
    const top = win.top as HostWindow | undefined;
    if (top && top !== win && top.obsstudio) return top.obsstudio;
  } catch {
    // cross-origin top frame
  }
  return null;
}

export interface HostWatch {
  /** What the host says now. Never rejects; what it does not say is null. */
  read(): Promise<Pick<CheckinInfo, 'streaming' | 'recording' | 'active' | 'visible'>>;
}

/**
 * WATCH THE HOST. Called once at boot, so OBS's first active and visible events are heard.
 * `setTimer` bounds the wait for OBS's answer.
 */
export function watchHost(
  win: HostWindow = typeof window === 'undefined' ? {} : (window as unknown as HostWindow),
  setTimer: (ms: number, run: () => void) => void = (ms, run) => { setTimeout(run, ms); },
): HostWatch {
  let active: boolean | null = null;
  let shown: boolean | null = null;
  let obs: ObsStudio | null = null;
  try {
    obs = obsOf(win);
    if (obs && win.addEventListener) {
      win.addEventListener('obsSourceActiveChanged', (event) => {
        if (event && event.detail && typeof event.detail.active === 'boolean') active = event.detail.active;
      });
      win.addEventListener('obsSourceVisibleChanged', (event) => {
        if (event && event.detail && typeof event.detail.visible === 'boolean') shown = event.detail.visible;
      });
    }
  } catch {
    obs = null;
  }
  const visible = (): boolean | null => {
    if (shown !== null) return shown;
    try {
      const state = win.document ? win.document.visibilityState : undefined;
      return state === 'visible' ? true : state === 'hidden' ? false : null;
    } catch {
      return null;
    }
  };
  const status = (): Promise<{ streaming: boolean | null; recording: boolean | null }> =>
    new Promise((resolve) => {
      const none = { streaming: null, recording: null };
      let done = false;
      const settle = (value: { streaming: boolean | null; recording: boolean | null }) => {
        if (done) return;
        done = true;
        resolve(value);
      };
      try {
        if (!obs || typeof obs.getStatus !== 'function') return settle(none);
        setTimer(OBS_ANSWER_MS, () => settle(none));
        obs.getStatus((answer) => {
          settle({
            streaming: answer && typeof answer.streaming === 'boolean' ? answer.streaming : null,
            recording: answer && typeof answer.recording === 'boolean' ? answer.recording : null,
          });
        });
      } catch {
        settle(none);
      }
    });
  return {
    read: () => status().then(
      (s) => ({ streaming: s.streaming, recording: s.recording, active, visible: visible() }),
      () => ({ streaming: null, recording: null, active, visible: visible() }),
    ),
  };
}

export interface CheckinIo {
  /** What to send: the program, the build, and what the host says now. */
  info(): Promise<CheckinInfo>;
  /** The new call: `ok`, `absent` (the server has no such function) or `failed`. */
  checkin(info: CheckinInfo): Promise<'ok' | 'absent' | 'failed'>;
  /** The old heartbeat. */
  seen(): Promise<void>;
}

/** Beats between two tries of the new call on a server that has no such function: an hour. */
export const ABSENT_RETRY_BEATS = 60;

/** One beat: the check-in, or the old heartbeat where the server has none. Never throws. */
export function createCheckin(io: CheckinIo): () => Promise<void> {
  /** Beats still to send as the old heartbeat before the new call is tried again. */
  let oldBeats = 0;
  return async () => {
    try {
      if (oldBeats > 0) {
        oldBeats -= 1;
        return await io.seen();
      }
      const answer = await io.checkin(await io.info());
      if (answer === 'ok') return;
      if (answer === 'absent') oldBeats = ABSENT_RETRY_BEATS - 1;
      await io.seen();
    } catch {
      // a beat that fails is a beat missed, as it always was
    }
  };
}
