// THE OUTPUT'S CHECK-IN: WHICH PAGE THIS IS AND WHAT IS RENDERING IT (migration 0140).
//
// Every minute (every 5 once it is parked, the pace below) the output says it is alive. With migration 0140 the same call also carries this
// page's session id and what its host says about it, so the server keeps one row per open output:
//
//   program, version    obs, vmix, casparcg, browser or unknown, read as `hostEngine` reads it
//                       (control/livePath.ts). vMix puts no marker on the page, so it is known only
//                       by a user agent that says so or by `&name=vMix` on the output URL.
//   streaming, recording   what OBS answers `getStatus` (obs-browser; needs the source's page
//                          permission at "Read access to OBS status information", its default).
//                          The virtual camera counts as streaming: it takes the picture out of OBS
//                          too, and a push reads `streaming: false` as "nobody watches"
//                          (QUIET_WINDOW_SQL, scripts/db-push.mjs). So false takes both answers, and
//                          an OBS that does not report its virtual camera is unknown.
//   active, visible     OBS's `obsSourceActiveChanged` and `obsSourceVisibleChanged` events. OBS sends
//                       none for the state a page loads in (docs/OBS_ON_A_REAL_HOST.md section 3), so
//                       before the first one visible is the document's own visibility, and active is
//                       what this page last heard before its reload, false while hidden, else unknown.
//
// NOTHING HERE MAY REACH THE PICTURE. Every read of the host is guarded, an OBS that does not
// answer is given OBS_ANSWER_MS and then reported as unknown, and a beat never throws. On a server
// without the new function the page calls control_output_seen as before and asks for the new one
// again 60 beats on (an hour, or 5 parked), so a page that loaded before the migration finds it without a reload; when
// the new call fails for another reason it is asked once more at once, and if that fails too the old
// heartbeat stands in for five beats, so a server in trouble is not asked twice a minute. The second
// ask is there because one old heartbeat puts an output of unknown build on record (0170), which
// holds a database cleanup for days, and a first call after a long silence can fail alone.
//
// Pure: the host, the timers and the calls come in through arguments (scripts/output-checkin.test.mjs).
// Old CEF: CasparCG 2.3 runs this in Chromium 71, which has no crypto.randomUUID.
import { hostEngine } from '../control/livePath';
import { isOgrafInstance } from '../control/ografOutcome';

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
const ACTIVE_KEY = 'noacg-output-active';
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

type Kept = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * WHETHER THIS DOCUMENT IS A RELOAD of the one before it. Only a reload carries the session on: a
 * duplicated tab and a window opened from this one both start with a COPY of sessionStorage, and
 * two pages under one id would be one row. Where the browser cannot say, it is taken as a reload.
 */
export function pageReloaded(perf: unknown = typeof performance === 'undefined' ? null : performance): boolean {
  try {
    const p = perf as { getEntriesByType?: (kind: string) => Array<{ type?: unknown }>; navigation?: { type?: unknown } } | null;
    const entry = p && typeof p.getEntriesByType === 'function' ? p.getEntriesByType('navigation')[0] : undefined;
    if (entry && typeof entry.type === 'string') return entry.type === 'reload';
    if (p && p.navigation && typeof p.navigation.type === 'number') return p.navigation.type === 1;
  } catch {
    // a browser that will not say
  }
  return true;
}

/**
 * THIS OUTPUT PAGE'S SESSION ID: one per browser source or tab, kept across the page's own reload
 * (a new build, a manual refresh of the same source) so that stays one session.
 */
export function outputSessionId(storage: Kept | null = sessionStore(), reloaded: boolean = pageReloaded()): string {
  try {
    const kept = storage && reloaded ? storage.getItem(SESSION_KEY) : null;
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

/**
 * The package instances (graphic -> its frame's instance) the document before this one had mounted,
 * under `key`. Only after a reload: a duplicated tab copies the list while those instances are still
 * on air in the first tab, and naming them as replaced would have its reports refused.
 */
export function keptInstances(key: string, storage: Kept | null = sessionStore(), reloaded: boolean = pageReloaded()): Record<string, string> {
  const kept: Record<string, string> = {};
  try {
    if (!storage) return kept;
    if (!reloaded) {
      // The copy is dropped, so this tab's own reload does not name them either.
      storage.setItem(key, '{}');
      return kept;
    }
    const held: unknown = JSON.parse(storage.getItem(key) ?? '{}');
    if (held && typeof held === 'object' && !Array.isArray(held)) {
      for (const [graphic, i] of Object.entries(held)) if (isOgrafInstance(i)) kept[graphic] = i;
    }
  } catch {
    // no storage, or not ours: nothing is named, and nothing breaks
  }
  return kept;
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
  // OBS names itself in the user agent too, which is all there is where its object cannot be
  // reached: the output embed is a cross-origin frame inside the page OBS loaded.
  const obs = /\bOBS\/([\d.]+)( SLD\b)?/.exec(ua);
  if (engine.indexOf('OBS') === 0 || obs) {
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
  virtualcam?: unknown;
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

/** The window OBS marked: this page, or the top frame when this page is embedded in the one OBS loaded. */
function obsWindow(win: HostWindow): HostWindow | null {
  try {
    if (win.obsstudio) return win;
    const top = win.top as HostWindow | undefined;
    if (top && top !== win && top.obsstudio) return top;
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
 * `setTimer` bounds the wait for OBS's answer; `storage` carries the last active state over this
 * page's own reload, because OBS says it again only when it changes.
 */
export function watchHost(
  win: HostWindow = typeof window === 'undefined' ? {} : (window as unknown as HostWindow),
  setTimer: (ms: number, run: () => void) => void = (ms, run) => { setTimeout(run, ms); },
  storage: Kept | null = sessionStore(),
  reloaded: boolean = pageReloaded(),
): HostWatch {
  let active: boolean | null = null;
  let shown: boolean | null = null;
  let obs: ObsStudio | null = null;
  try {
    const marked = obsWindow(win);
    obs = marked && marked.obsstudio ? marked.obsstudio : null;
    try {
      const kept = obs && storage && reloaded ? storage.getItem(ACTIVE_KEY) : null;
      active = kept === '1' ? true : kept === '0' ? false : null;
    } catch {
      // storage that refuses costs the memory, nothing else
    }
    if (marked && obs && marked.addEventListener) {
      marked.addEventListener('obsSourceActiveChanged', (event) => {
        if (!event || !event.detail || typeof event.detail.active !== 'boolean') return;
        active = event.detail.active;
        try {
          if (storage) storage.setItem(ACTIVE_KEY, active ? '1' : '0');
        } catch {
          // nothing to keep it in; it is heard again at the next change
        }
      });
      marked.addEventListener('obsSourceVisibleChanged', (event) => {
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
            streaming: !answer ? null
              : answer.streaming === true || answer.virtualcam === true ? true
              : answer.streaming === false && answer.virtualcam === false ? false : null,
            recording: answer && typeof answer.recording === 'boolean' ? answer.recording : null,
          });
        });
      } catch {
        settle(none);
      }
    });
  // On program is a kind of shown (OBS_ON_A_REAL_HOST.md section 3), so a source OBS is not showing
  // is not active, whatever was heard last. Outside OBS nothing is known about active at all.
  const seen = () => {
    const v = visible();
    return { active: obs && v === false ? false : active, visible: v };
  };
  return {
    read: () => status().then(
      (s) => ({ streaming: s.streaming, recording: s.recording, ...seen() }),
      () => ({ streaming: null, recording: null, ...seen() }),
    ),
  };
}

export interface CheckinIo {
  /** What to send: the program, the build, and what the host says now. */
  info(): Promise<CheckinInfo>;
  /** The new call: `ok`, `absent` (the server has no such function) or `failed`. */
  checkin(info: CheckinInfo): Promise<'ok' | 'absent' | 'failed'>;
  /** The old heartbeat: whether it reached the server. */
  seen(): Promise<boolean>;
}

/** Beats between two tries of the new call on a server that has no such function: an hour at the
 *  normal pace, 5 hours parked. */
export const ABSENT_RETRY_BEATS = 60;
/** Beats between two tries after the new call failed, twice at once, for any other reason. */
export const FAILED_RETRY_BEATS = 5;

/**
 * One beat: the check-in, or the old heartbeat where the server has none. Never throws. Resolves
 * whether the beat did a check-in's whole work: true for the new call, and for the old heartbeat on
 * a server without it (there is no session row to keep); false for a miss and for the old heartbeat
 * standing in after a failure, which leaves this page's session row unwritten. The pace below
 * tries again at the normal pace after a false one, and with `retry` (a parked page whose last beat
 * missed): then the new call is asked again at once, because a parked page's session row would
 * otherwise go unwritten past 0140's 10 minutes.
 */
export function createCheckin(io: CheckinIo): (retry?: boolean) => Promise<boolean> {
  /** Beats still to send as the old heartbeat before the new call is tried again. */
  let oldBeats = 0;
  /** Why the old heartbeat stands in: the server has no new call, or the new call failed. */
  let absent = false;
  return async (retry = false) => {
    try {
      if (retry && !absent) oldBeats = 0;
      if (oldBeats > 0) {
        oldBeats -= 1;
        return (await io.seen()) && absent;
      }
      const info = await io.info();
      let answer = await io.checkin(info);
      if (answer === 'failed') answer = await io.checkin(info);
      if (answer === 'ok') return true;
      absent = answer === 'absent';
      oldBeats = (absent ? ABSENT_RETRY_BEATS : FAILED_RETRY_BEATS) - 1;
      return (await io.seen()) && absent;
    } catch {
      // a beat that fails is a beat missed, as it always was
      return false;
    }
  };
}

// ── THE PACE: A PARKED OUTPUT CHECKS IN LESS OFTEN (#3226) ─────────────────────────────────────
//
// An output that has received no command for PARK_AFTER_MS (24 h) checks in every PARKED_BEAT_MS
// (5 min) instead of every NORMAL_BEAT_MS (1 min). The first command puts it back at once: it beats
// in the next task and every minute after. Only this timer changes; commands reach the page exactly
// as before, and the wake beat is never run inside the command's own path.
//
// The 24 hours count from the page's load or its last command, and that time is carried across the
// page's own reload (a new build, a refresh), as the session id is: a parked output reloads onto
// each new build, and would otherwise never stay idle for 24 hours.
//
// Why 5 minutes and not longer: three readers of the beat allow 10 minutes of silence, the quiet
// window for migrations (scripts/db-push.mjs QUIET_MINUTES), the session row (0140: a page silent
// for over 10 minutes starts a new row), and the production page's heartbeat line (livePath.ts
// OUTPUT_FRESH_MS, 7.5 min). A parked beat that misses is tried again at the normal pace, and a beat
// that does not answer within BEAT_CAP_MS counts as missed, so one missed call costs at most
// PARKED_BEAT_MS + NORMAL_BEAT_MS + BEAT_CAP_MS of silence, inside all three.
//
// What else rides the beat, and is slower on a parked output: the session row's OBS fields and its
// last_seen_at (so usage_daily's connected minutes lose up to 5 minutes at a parked session's end),
// and 0142's retry of a typed-follow write the server skipped, which on a parked output comes
// within 5 minutes instead of 1. A write it did not skip is a log row, which wakes the output.

export const NORMAL_BEAT_MS = 60_000;
export const PARKED_BEAT_MS = 5 * 60_000;
export const PARK_AFTER_MS = 24 * 60 * 60_000;
/** A beat still out after this long counts as missed, so one that never settles cannot stop them. */
export const BEAT_CAP_MS = 20_000;
const ACTIVITY_KEY = 'noacg-output-activity';

/** The page's last command or load, as kept across its own reload; `now` for a new page. */
export function keptActivity(now: number, storage: Kept | null = sessionStore(), reloaded: boolean = pageReloaded()): number {
  try {
    const kept = storage && reloaded ? Number(storage.getItem(ACTIVITY_KEY)) : NaN;
    if (kept > 0 && kept <= now) return kept;
  } catch {
    // no storage: counted from this load
  }
  try {
    if (storage) storage.setItem(ACTIVITY_KEY, String(now));
  } catch {
    // nothing to keep it in
  }
  return now;
}

/** A row that counts as a command for the pace: what an operator, a panel or a data feed sends.
 *  Outputs' own reports and the pages' status rows and pings are not. */
export function wakesOutput(t: unknown): boolean {
  return t === 'update' || t === 'play' || t === 'stop' || t === 'next' || t === 'step' || t === 'event' || t === 'snap';
}

export interface PaceIo {
  now(): number;
  /** One timer; the answer cancels it. */
  setTimer(ms: number, run: () => void): () => void;
  /** One beat; resolves whether it did its whole work (`createCheckin`). `retry`: the last beat
   *  missed while parked, so the check-in itself is asked again now. */
  beat(retry: boolean): Promise<boolean>;
  /** Where the last command's time is kept across a reload; this page's sessionStorage when left out. */
  storage?: Kept | null;
  /** The page's last command or load (`keptActivity`); `now()` when left out. */
  since?: number;
  /** Shortened in the tests; the constants above otherwise. */
  normalMs?: number;
  parkedMs?: number;
  parkAfterMs?: number;
  capMs?: number;
}

export interface CheckinPace {
  /** A command reached this output: wakes a parked page in the next task. */
  commanded(): void;
  /** Whether the page is parked now. */
  parked(): boolean;
}

/** Starts the beats: one now, then on the pace above. */
export function createCheckinPace(io: PaceIo): CheckinPace {
  const normalMs = io.normalMs || NORMAL_BEAT_MS;
  const parkedMs = io.parkedMs || PARKED_BEAT_MS;
  const parkAfterMs = io.parkAfterMs || PARK_AFTER_MS;
  const capMs = io.capMs || BEAT_CAP_MS;
  let lastActivity = typeof io.since === 'number' ? io.since : io.now();
  /** When the last command was written to storage. */
  let keptAt = lastActivity;
  const storage = io.storage === undefined ? sessionStore() : io.storage;
  let cancel: (() => void) | null = null;
  /** The beat out now, if one is: a later run waits for it rather than sending a second. */
  let beating = false;
  /** Beat again as soon as the one out ends (a wake that came while it ran). */
  let owed = false;
  /** The last beat missed while the page was parked. */
  let missedParked = false;
  const parked = () => io.now() - lastActivity >= parkAfterMs;
  const arm = (ms: number) => {
    if (cancel) cancel();
    cancel = io.setTimer(ms, () => {
      cancel = null;
      run();
    });
  };
  const run = () => {
    if (beating) {
      owed = true;
      return;
    }
    beating = true;
    if (cancel) {
      cancel();
      cancel = null;
    }
    let settled = false;
    const finish = (landed: boolean) => {
      if (settled) return;
      settled = true;
      stopCap();
      beating = false;
      missedParked = !landed && parked();
      if (owed) {
        owed = false;
        run();
        return;
      }
      arm(parked() && landed ? parkedMs : normalMs);
    };
    const stopCap = io.setTimer(capMs, () => finish(false));
    let pending: Promise<boolean>;
    try {
      pending = io.beat(missedParked);
    } catch {
      pending = Promise.resolve(false);
    }
    pending.then((ok) => finish(ok === true), () => finish(false));
  };
  run();
  return {
    commanded: () => {
      const wasParked = parked();
      const at = io.now();
      lastActivity = at;
      // Kept at most once a minute: a stream of commands writes it once a minute, not once.
      if (at - keptAt >= normalMs || wasParked) {
        keptAt = at;
        try {
          if (storage) storage.setItem(ACTIVITY_KEY, String(at));
        } catch {
          // nothing to keep it in; this page still knows
        }
      }
      if (!wasParked) return;
      // In the next task, never inside the command being applied (nothing here reaches the picture).
      io.setTimer(0, run);
    },
    parked,
  };
}
