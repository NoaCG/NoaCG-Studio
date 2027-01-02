// THE LIVE PATH, MADE VISIBLE (Phase 6 Step 1: docs/work-specs/playout-runtime-reliability/spec.md
// AC-8 and AC-9; the evidence is docs/PLAYOUT_ISOLATION_RESEARCH.md §5.6, §9.2 and §13.3).
//
// Until this file an operator had ONE health signal: `control_shows.output_seen_at`, a single
// timestamp that whichever renderer wrote last overwrites, sent over REST every 60 s and read by
// the production page alone. It said nothing about the road commands actually take. Measured on
// the branch (§5.6): with Realtime refused and REST fine, four Takes reached the output 12 to 26 s
// late through the poll floor while that signal stayed green the whole time, and the hosted page
// and the phone showed nothing at all.
//
// So this file gives every page on the live path three things, and acts on none of them yet
// (report-only; READY in Step 3 is the first thing that will):
//
//   WHO IT IS      a per-tab instance id, the host engine in words, the renderer build and the
//                  wire protocol version.
//   HOW IT HEARS   per road counters and press-to-frame latency, stamped from a press time the
//                  sender puts on every command.
//   WHO IS THERE   a Realtime PRESENCE entry on the production's private topic `live-<show id>`
//                  (migration 0068). Presence is held by the socket, not by the database: an
//                  entry vanishes when its page does, and no write goes through the Postgres the
//                  signal is meant to warn about. A server without 0068 refuses the join, and
//                  everything else keeps working; the health line then falls back to
//                  `output_seen_at`.
//
// Old CEF note: this module is loaded by the output renderer, which CasparCG 2.3 runs in
// Chromium 71. No `crypto.randomUUID`, no `Array.prototype.at`, no `Object.fromEntries` here.

import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from '../backend/supabase';
import { pageSession } from '../model/practicePage.ts';
import { mintOid } from './commandRoads';
import { createFirstWord, createPresenceGate } from './presenceGate';
import { readPingAck, readPrepRequest, type PingAck, type PrepRequest } from './prepareLive';
import {
  oneEntryPerOutput,
  readHeld,
  readOutputReady,
  readReadyStamp,
  type ExpectedOutput,
  type HeldVersion,
  type OutputReady,
  type ReadyStamp,
  MAX_EXPECTED_OUTPUTS,
} from './readiness';

// ── WHO IT IS ────────────────────────────────────────────────────────────────────────────────

/**
 * THE LIVE-PATH WIRE PROTOCOL a page speaks. 1 is today's: a verb is a `control_send_many` call,
 * the database writes the durable row and emits the fast-road frame (commandRoads.ts). Step 2
 * raises it when a command starts carrying a per-show sequence and a revision; a page reports
 * it so the health line can say when an old renderer is still on air.
 */
export const LIVE_PROTOCOL = 1;

declare const __NOACG_BUILD__: string | undefined;

/** The build this page was served from: the short commit the bundle was built at (vite.config.ts
 *  stamps it), or `dev` where nothing stamped it. */
export const LIVE_BUILD: string = typeof __NOACG_BUILD__ === 'string' && __NOACG_BUILD__ ? __NOACG_BUILD__ : 'dev';

const INSTANCE_KEY = 'noacg-live-instance';
let instance: string | null = null;

/** Twelve lowercase alphanumerics off the command id minter, which already knows old CEF. */
function randomId(): string {
  let id = '';
  while (id.length < 12) id += mintOid().replace(/[^a-z0-9]/g, '');
  return id.slice(0, 12);
}

/**
 * THIS PAGE'S INSTANCE ID: stable across a reload of the same tab or browser source, different
 * for every tab.
 *
 * SESSION storage, on purpose. Local storage is shared by every page of the origin in one
 * browser, and two OBS browser sources, or two CasparCG layers, are two pages in one browser: they
 * would report one id and read as one output. Session storage is per browsing context, so each
 * source keeps its own id through a reload and loses it when the host restarts - CasparCG 2.3
 * loses every storage on restart anyway, and a fresh id then is honest: it IS a new renderer.
 * Storage that throws (a sandboxed host, a privacy mode) costs only stability: a fresh id.
 */
export function liveInstanceId(): string {
  if (instance) return instance;
  try {
    const kept = pageSession().getItem(INSTANCE_KEY);
    if (kept && /^[a-z0-9]{8,32}$/.test(kept)) return (instance = kept);
  } catch {
    // no storage here: a fresh id below
  }
  const fresh = randomId();
  try {
    pageSession().setItem(INSTANCE_KEY, fresh);
  } catch {
    // nothing to keep it in; it lives as long as this page
  }
  return (instance = fresh);
}

/**
 * WHICH HOST IS RENDERING THIS, in the words an operator uses: "CasparCG · Chromium 71",
 * "OBS · Chromium 127", "Chrome 140".
 *
 * The markers are what each host puts on the page itself. OBS exposes `window.obsstudio`.
 * CasparCG's HTML producer defines `window.caspar` (2.3.3 and 2.5.0, read off both servers'
 * binaries on 2026-09-30; 2.5 adds `window.casparcg`). It is injected by the host rather than
 * sent in the user agent, so this is asked at call time, never cached at module load. vMix puts no
 * marker on the page: vMix 29's Web Browser input sends a plain Chrome 115 user agent and adds no
 * globals (docs/VMIX_ON_A_REAL_HOST.md), so this reads it as "Chrome 115" and an operator names it
 * with `&name=` on the output URL. The user-agent test below is for a vMix that ever says so. The
 * CasparCG VERSION is not guessed from the Chromium number: the embedded CEF changed inside the
 * 2.3 line.
 */
export function hostEngine(
  ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  win: object = typeof window === 'undefined' ? {} : window,
): string {
  type Marked = { obsstudio?: unknown; caspar?: unknown; casparcg?: unknown; top?: unknown };
  let host = win as Marked;
  // Loaded through the output embed (export/outputEmbed.ts) this page is a frame inside the page
  // the host loaded, and the host may mark only its own top frame. The embed is cross-origin, where
  // reading the top frame throws: then this frame's own markers are all there is.
  try {
    const top = host.top as Marked | undefined;
    if (top && top !== win && !host.obsstudio && !host.caspar && (top.obsstudio || top.caspar || top.casparcg)) host = top;
  } catch {
    // cross-origin top frame
  }
  const chromium = /(?:HeadlessChrome|Chromium|Chrome)\/(\d+)/.exec(ua);
  const cr = chromium ? `Chromium ${chromium[1]}` : null;
  const embedded = (name: string) => (cr ? `${name} · ${cr}` : name);
  if (host.obsstudio) return embedded('OBS');
  if (host.caspar || host.casparcg) return embedded('CasparCG');
  if (/vMix/i.test(ua)) return embedded('vMix');
  const edge = / Edg(?:A|iOS)?\/(\d+)/.exec(ua);
  if (edge) return `Edge ${edge[1]}`;
  const firefox = / (?:Firefox|FxiOS)\/(\d+)/.exec(ua);
  if (firefox) return `Firefox ${firefox[1]}`;
  const crios = / CriOS\/(\d+)/.exec(ua);
  if (crios) return `Chrome ${crios[1]}`;
  if (chromium) return `${/HeadlessChrome/.test(ua) ? 'Headless Chrome' : 'Chrome'} ${chromium[1]}`;
  const safari = / Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari\//.exec(ua);
  if (safari) return `Safari ${safari[1]}`;
  return ua ? ua.slice(0, 40) : 'unknown';
}

// ── THE SENDER'S STAMP ───────────────────────────────────────────────────────────────────────

/**
 * WHAT A SENDING PAGE PUTS ON EVERY COMMAND, under the msg key `snd`: its instance, build and
 * protocol, and the PRESS time on its own clock.
 *
 * It rides the log exactly the way `oid` does (commandRoads.ts): `control_send_many` checks only
 * `t` and `graphic` and stores `msg` verbatim, so an extra key needs no migration and comes back
 * on the row and on the fast-road frame. About 70 bytes per command.
 *
 * Press-to-receive is only EXACT when sender and output share a machine: across machines it
 * carries their clock difference, usually well under 100 ms with network time and occasionally
 * seconds without it. The receive-to-apply and apply-to-frame legs are measured on one clock and
 * are always exact.
 */
export interface SenderStamp {
  /** The sender's instance id. */
  i: string;
  /** The sender's build. */
  b: string;
  /** The sender's live-path protocol. */
  p: number;
  /** When the operator pressed, in the sender's epoch milliseconds. */
  at: number;
}

export function withSender<M extends object>(msg: M, pressedAt: number): M & { snd: SenderStamp } {
  return { ...msg, snd: { i: liveInstanceId(), b: LIVE_BUILD, p: LIVE_PROTOCOL, at: pressedAt } };
}

/** The stamp a command carries, or null: server-written rows and older senders carry none. */
export function senderOf(msg: unknown): SenderStamp | null {
  const snd = (msg as { snd?: Partial<SenderStamp> } | null)?.snd;
  if (!snd || typeof snd !== 'object' || typeof snd.at !== 'number' || !isFinite(snd.at)) return null;
  return {
    i: typeof snd.i === 'string' ? snd.i : '',
    b: typeof snd.b === 'string' ? snd.b : '',
    p: typeof snd.p === 'number' ? snd.p : 0,
    at: snd.at,
  };
}

/** What a sending page counts about its own sends: verbs sent, and sends that finally failed
 *  (unanswered or refused). Module-wide, because a page has one sender. */
export interface SenderCounters {
  sent: number;
  failed: number;
}
const sends: SenderCounters = { sent: 0, failed: 0 };
const sendListeners = new Set<() => void>();

export function noteSend(ok: boolean): void {
  if (ok) sends.sent += 1;
  else sends.failed += 1;
  sendListeners.forEach((listener) => listener());
}

export function senderCounters(): SenderCounters {
  return { sent: sends.sent, failed: sends.failed };
}

export function onSendCounted(listener: () => void): () => void {
  sendListeners.add(listener);
  return () => sendListeners.delete(listener);
}

// ── HOW IT HEARS: the output's counters and latency ──────────────────────────────────────────

/** The road a command reached this output by: the fast broadcast, the log topic, or a tail read
 *  (the 30 s poll floor, a hole, or the refill after a rejoin - one bucket, because every row a
 *  tail read returns is a row the socket did not deliver in time). */
export type LiveRoad = 'fast' | 'log' | 'tail';
const ROADS: LiveRoad[] = ['fast', 'log', 'tail'];

/** Press to receive beyond this is LATE. The fan-out's slow mode is about 650 ms (commandRoads.ts)
 *  and a healthy Take reaches the output in 90 to 400 ms; a command through the poll floor is 10
 *  to 30 s. Two seconds sits clear of the first and far below the second. */
export const LATE_MS = 2000;

/** How many samples each road keeps for its percentiles: enough for a p95 to mean something,
 *  small enough to sort on every command. */
const SAMPLES_PER_ROAD = 50;

/** One stamped command's timeline, as three legs in milliseconds. */
export interface LiveSample {
  road: LiveRoad;
  /** Press to receive (cross-clock unless sender and output share a machine). */
  rx: number;
  /** Receive to handed to the stage. */
  apply: number;
  /** Handed to the stage to the first frame after it (two animation frames: an approximation). */
  frame: number;
}

export interface LatencySummary {
  n: number;
  /** Press to first frame, median. */
  p50: number;
  p95: number;
}

export interface LiveSummary {
  /** Commands received per road, duplicates included. */
  rx: Record<LiveRoad, number>;
  /** Arrivals dropped because the other road had already applied them (one per command when
   *  both roads work, so `dup` well below `fast` means the log road is losing commands). */
  dup: number;
  /** Id holes the follower could not close by waiting, each recovered by a tail read. */
  holes: number;
  /** Tail reads that found rows the socket had not delivered. */
  refills: number;
  /** Commands that reached this output more than LATE_MS after their press. */
  late: number;
  /** Commands the server refused as stale. Always 0 until Step 2's revision check exists; kept so
   *  the entry's shape does not change when it does. */
  refused: number;
  /** Press to first frame per road, over the last SAMPLES_PER_ROAD stamped commands. */
  lat: Partial<Record<LiveRoad, LatencySummary>>;
  /** The newest stamped command. */
  last: LiveSample | null;
}

/** Only these reach the stage. Status rows ('cue', 'staged', 'live') are the operator pages' and
 *  are neither counted nor timed. */
const RENDERER_COMMANDS = new Set(['update', 'play', 'stop', 'next', 'step', 'event', 'snap']);
const isRendererCommand = (msg: unknown) => RENDERER_COMMANDS.has((msg as { t?: string } | null)?.t ?? '');

export interface LiveStats {
  received(road: LiveRoad, msg: unknown): void;
  duplicate(msg: unknown): void;
  /** The first arrival of a command was handed to the stage at `Date.now()`; it arrived at `rxAt`. */
  applied(road: LiveRoad, msg: unknown, rxAt: number): void;
  hole(): void;
  refilled(): void;
  summary(): LiveSummary;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))];
}

export function createLiveStats(opts: {
  onChange?: () => void;
  /** Injected so a spec can stand in for the animation frame. */
  frame?: (then: () => void) => void;
  now?: () => number;
} = {}): LiveStats {
  const now = opts.now ?? (() => Date.now());
  // Two animation frames after the stage is handed a command: the first runs before the paint
  // that follows the hand-over, the second after it. The iframe paints on its own schedule, so
  // this is the parent's first presented frame after the command, not a pixel readback.
  const frame =
    opts.frame ??
    ((then: () => void) => {
      if (typeof requestAnimationFrame !== 'function') return then();
      requestAnimationFrame(() => requestAnimationFrame(() => then()));
    });
  const rx: Record<LiveRoad, number> = { fast: 0, log: 0, tail: 0 };
  const counts = { dup: 0, holes: 0, refills: 0, late: 0 };
  const samples: Record<LiveRoad, number[]> = { fast: [], log: [], tail: [] };
  let last: LiveSample | null = null;
  const changed = () => opts.onChange?.();
  return {
    received(road, msg) {
      if (!isRendererCommand(msg)) return;
      rx[road] += 1;
      changed();
    },
    duplicate(msg) {
      if (!isRendererCommand(msg)) return;
      counts.dup += 1;
      changed();
    },
    applied(road, msg, rxAt) {
      if (!isRendererCommand(msg)) return;
      const stamp = senderOf(msg);
      if (!stamp) return;
      const appliedAt = now();
      const toRx = Math.round(rxAt - stamp.at);
      if (toRx > LATE_MS) {
        counts.late += 1;
        changed();
      }
      frame(() => {
        const sample = { road, rx: toRx, apply: Math.round(appliedAt - rxAt), frame: Math.round(now() - appliedAt) };
        last = sample;
        const list = samples[road];
        list.push(sample.rx + sample.apply + sample.frame);
        if (list.length > SAMPLES_PER_ROAD) list.shift();
        changed();
      });
    },
    hole() {
      counts.holes += 1;
      changed();
    },
    refilled() {
      counts.refills += 1;
      changed();
    },
    summary() {
      const lat: Partial<Record<LiveRoad, LatencySummary>> = {};
      for (const road of ROADS) {
        const list = samples[road];
        if (list.length === 0) continue;
        const sorted = [...list].sort((a, b) => a - b);
        lat[road] = { n: list.length, p50: percentile(sorted, 50), p95: percentile(sorted, 95) };
      }
      return { rx: { ...rx }, ...counts, refused: 0, lat, last };
    },
  };
}

/** The debug line's one-line reading of a summary. */
export function describeLiveSummary(s: LiveSummary): string {
  const roads = `fast ${s.rx.fast} · log ${s.rx.log} · tail ${s.rx.tail}`;
  const faults = `dup ${s.dup} · holes ${s.holes} · refills ${s.refills} · late ${s.late}`;
  const last = s.last
    ? ` | last (${s.last.road}) press→rx ${s.last.rx} ms, →stage ${s.last.apply} ms, →frame ${s.last.frame} ms`
    : '';
  const p50 = ROADS.filter((road) => s.lat[road])
    .map((road) => `${road} p50 ${s.lat[road]!.p50} / p95 ${s.lat[road]!.p95} ms`)
    .join(', ');
  return `${roads} | ${faults}${last}${p50 ? ` | ${p50}` : ''}`;
}

// ── WHO IS THERE: Presence on `live-<show id>` ────────────────────────────────────────────────

/** The production's PRIVATE presence topic (migration 0068): readable and trackable by a holder
 *  of the show id - the reach the `log-` and `cmd-` topics have - and written by nobody but
 *  Presence itself, so no client can broadcast on it. */
export function liveTopic(showId: string): string {
  return `live-${showId}`;
}

/** One page's Presence entry. Small on purpose: every update goes to every page on the topic. */
export interface LiveEntry {
  kind: 'output' | 'operator';
  /** The instance id (`liveInstanceId`). */
  id: string;
  engine: string;
  build: string;
  proto: number;
  /** Which page: 'output', 'production' (the in-app dashboard) or 'hosted' (the control link). */
  surface: string;
  /** Is the log channel joined right now? null when the page does not follow the log (yet). */
  log: boolean | null;
  /** Is the fast command channel joined right now? null when the page does not follow it. */
  cmd: boolean | null;
  /** When the entry was written, on its own clock. */
  at: number;
  /** An output's LiveSummary, an operator's SenderCounters. */
  stats?: LiveSummary | SenderCounters;
  /** An output's name, from `&name=` on its URL (control/readiness.ts `outputName`). */
  name?: string;
  /** Optional destination identity, diagnostics only; never a command target. */
  destinationId?: string;
  /** An output's READY answer (control/readiness.ts). Absent from an output built before it. */
  ready?: OutputReady;
  /** An operator page's newest known published version (readiness.ts `newestVersion`). */
  pub?: HeldVersion;
  /** The production page's expected outputs, so the hosted page counts the same ones (R5). `seen`
   *  is on the announcing page's clock. */
  exp?: ExpectedOutput[];
  /** The production page's last Prepare for Live stamp (R5). */
  stamp?: ReadyStamp;
  /** The production page asking every output to prepare a version (Prepare for Live, R4). */
  prep?: PrepRequest;
  /** An output's answer to the last command path ping it received (migration 0072, R9). */
  ack?: PingAck;
  /** What typed data an output reads (model/ografTyped.ts `TYPED_READER`): 1 values (E1.2a), 2
   *  values and actions (E2.1). Absent from an output built before it: a page sends such an output
   *  no envelope. */
  typed?: number;
  /** An output that checks the published version by itself (live-publishing G3 section 6): 1.
   *  Absent from an output built before it, which a page asks to reload when nothing is on air. */
  au?: number;
  /** A scene link's own word (docs/work-specs/obs-scenes/spec.md OS1a R8). Absent on every other
   *  output. */
  scene?: SceneReport;
  /** A production page offering to send a running vote's counts (control/resultFollow.ts
   *  `followSends`, #3467): 1 while it holds its browser's lock and is in view. */
  fol?: number;
  /** An operator page that hears the scene positions broadcast (migration 0171). */
  pos?: number;
  /** A production page whose dashboard buttons follow where each says its press goes
   *  (docs/work-specs/dashboard-pages/preview-rules.md R): 1, and a higher number once it follows
   *  more. Absent from an older page, where every press goes straight to air. */
  dash?: number;
  /** An output that can change the colors an imported drawing is painted with (blocks/paints.ts): 1, and a
   *  higher number once it can in more graphics. Absent from an older output, which shows them as drawn. */
  paints?: number;
}

/** What a scene link says about itself: its scene id, whether the payload it holds knows that
 *  scene, and from OBS's browser source events where the source is (`obs`, absent until the first
 *  event: unknown), the OBS scene it was last on program in, and every OBS scene it has been on
 *  program in since it loaded (`seen`, obs-scenes OS3 M5; absent while there is none). */
export interface SceneReport {
  id: string;
  known: boolean;
  obs?: 'program' | 'preview' | 'hidden';
  last?: string;
  seen?: string[];
  /** The scope it holds (model/obsScenes.ts `sceneScopeDigest`, #3541). Absent from a link built
   *  before it. */
  k?: string;
  /** This load of the link, and how many times `obs` has changed in it: what orders its broadcasts
   *  with this report. Absent from a link built before migration 0171. */
  l?: string;
  n?: number;
}

/** A scene link's position as it is broadcast on the live topic (migration 0171): the page's id, its
 *  scene, where OBS has it, and which change of which load of the page that was. */
export interface ScenePosition {
  id: string;
  scene: string;
  obs: 'program' | 'preview' | 'hidden';
  l: string;
  n: number;
}

/** The broadcast's event name. */
const SCENE_EVENT = 'scene';

/** A position off the wire, or null. */
export function readScenePosition(value: unknown): ScenePosition | null {
  const p = value as Partial<ScenePosition> | null;
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.scene !== 'string' || typeof p.l !== 'string' || typeof p.n !== 'number') return null;
  if (p.obs !== 'program' && p.obs !== 'preview' && p.obs !== 'hidden') return null;
  return { id: p.id.slice(0, 40), scene: p.scene.slice(0, 80), obs: p.obs, l: p.l.slice(0, 16), n: p.n };
}

/** An entry with the position heard for it since, when that is a later change of the same load. */
export function withPosition(entry: LiveEntry, heard: ScenePosition | undefined): LiveEntry {
  const { scene } = entry;
  if (!heard || !scene || scene.n === undefined || scene.id !== heard.scene || scene.l !== heard.l || heard.n <= scene.n) return entry;
  return { ...entry, scene: { ...scene, obs: heard.obs, n: heard.n } };
}

/** Positions a page keeps at most: one per load of each scene link it has heard, the oldest dropped first. */
export const POSITIONS_MAX = 64;

/** The newest position heard per load of a page, so a late one from the load before never replaces it.
 *  One heard before its page's Presence entry waits for it. */
export function createPositions(): { hear: (payload: unknown) => boolean; over: (entry: LiveEntry) => LiveEntry } {
  const held = new Map<string, ScenePosition>();
  const keyOf = (id: string, load: string) => `${id} ${load}`;
  return {
    /** Whether it told this page something new. */
    hear(payload) {
      const heard = readScenePosition(payload);
      if (!heard) return false;
      const key = keyOf(heard.id, heard.l);
      if (heard.n <= (held.get(key)?.n ?? -1)) return false;
      held.delete(key);
      held.set(key, heard);
      if (held.size > POSITIONS_MAX) held.delete([...held.keys()][0]);
      return true;
    },
    over: (entry) => withPosition(entry, held.get(keyOf(entry.id, entry.scene?.l ?? ''))),
  };
}

/** OBS scene names a scene report carries at most, the first ones seen (OS3 M5): the link, its
 *  report and the operator's row all keep the same ones. */
export const SCENE_SEEN_MAX = 12;

/** What a scene link is called on the operator's panel when its URL names it nothing else (OS3 M6):
 *  the scene's name cleaned and cut as `&name=` is (`outputNameParam`), so the panel can match a
 *  remembered output to its scene by it. */
export function sceneLinkName(sceneName: string): string | undefined {
  // Everything below a space (control characters) goes: a name is one line of plain text.
  return sceneName.replace(/[^ -\uffff]/g, '').trim().slice(0, 40) || undefined;
}

/** A scene report off the wire, or undefined. */
export function readSceneReport(value: unknown): SceneReport | undefined {
  const r = value as Partial<SceneReport> | null;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.known !== 'boolean') return undefined;
  const seen = Array.isArray(r.seen)
    ? [...new Set(r.seen.filter((n): n is string => typeof n === 'string').map((n) => n.slice(0, 80)))].slice(0, SCENE_SEEN_MAX)
    : [];
  return {
    id: r.id.slice(0, 80),
    known: r.known,
    ...(r.obs === 'program' || r.obs === 'preview' || r.obs === 'hidden' ? { obs: r.obs } : {}),
    ...(typeof r.last === 'string' ? { last: r.last.slice(0, 80) } : {}),
    ...(seen.length > 0 ? { seen } : {}),
    ...(typeof r.k === 'string' ? { k: r.k.slice(0, 16) } : {}),
    ...(typeof r.l === 'string' && typeof r.n === 'number' ? { l: r.l.slice(0, 16), n: r.n } : {}),
  };
}

/** This page's entry as it stands now: who it is, filled in here, and what only the caller knows
 *  (`extra`: an output's name and READY answer, an operator's version, expected outputs, stamp, and
 *  the protocol it negotiated where that is not LIVE_PROTOCOL). */
export function liveEntry(
  kind: LiveEntry['kind'],
  surface: string,
  roads: { log: boolean | null; cmd: boolean | null },
  stats?: LiveEntry['stats'],
  extra?: Partial<Pick<LiveEntry, 'proto'>> & Pick<LiveEntry, 'destinationId' | 'name' | 'ready' | 'pub' | 'exp' | 'stamp' | 'prep' | 'ack' | 'typed' | 'scene' | 'au' | 'fol' | 'pos' | 'dash' | 'paints'>,
): LiveEntry {
  return {
    kind,
    id: liveInstanceId(),
    engine: hostEngine(),
    build: LIVE_BUILD,
    proto: LIVE_PROTOCOL,
    surface,
    log: roads.log,
    cmd: roads.cmd,
    at: Date.now(),
    stats,
    ...extra,
  };
}

/** An output's name from its URL: `&name=CasparCG 1-20`, trimmed to what a line can show. */
export function outputNameParam(search: string): string | undefined {
  const name = new URLSearchParams(search).get('name');
  return name ? sceneLinkName(name) : undefined;
}

/** A Presence entry read off the wire, or null when it is not one. Anyone holding the show id can
 *  track an entry, so an entry is checked like any other input. */
export function readLiveEntry(meta: unknown): LiveEntry | null {
  const m = meta as Partial<LiveEntry> | null;
  if (!m || (m.kind !== 'output' && m.kind !== 'operator') || typeof m.id !== 'string') return null;
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
  const text = (v: unknown, fallback: string) => (typeof v === 'string' ? v.slice(0, 80) : fallback);
  const ready = readOutputReady(m.ready);
  const pub = readHeld(m.pub);
  const exp = Array.isArray(m.exp)
    ? m.exp
        .slice(0, MAX_EXPECTED_OUTPUTS)
        .filter((e): e is ExpectedOutput => !!e && typeof e.id === 'string' && typeof e.name === 'string')
        .map((e) => ({ id: e.id.slice(0, 40), name: e.name.slice(0, 80), seen: typeof e.seen === 'number' ? e.seen : 0 }))
    : undefined;
  const stamp = readReadyStamp(m.stamp);
  const prep = readPrepRequest(m.prep);
  const ack = readPingAck(m.ack);
  const scene = readSceneReport(m.scene);
  return {
    kind: m.kind,
    id: m.id.slice(0, 40),
    engine: text(m.engine, 'unknown'),
    build: text(m.build, ''),
    proto: typeof m.proto === 'number' ? m.proto : 0,
    surface: text(m.surface, ''),
    log: bool(m.log),
    cmd: bool(m.cmd),
    at: typeof m.at === 'number' ? m.at : 0,
    stats: m.stats && typeof m.stats === 'object' ? m.stats : undefined,
    ...(typeof m.name === 'string' && m.name ? { name: m.name.slice(0, 40) } : {}),
    ...(typeof m.destinationId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(m.destinationId) ? { destinationId: m.destinationId } : {}),
    ...(ready ? { ready } : {}),
    ...(pub ? { pub } : {}),
    ...(exp ? { exp } : {}),
    ...(stamp ? { stamp } : {}),
    ...(prep ? { prep } : {}),
    ...(ack ? { ack } : {}),
    ...(typeof m.typed === 'number' && Number.isInteger(m.typed) && m.typed > 0 ? { typed: m.typed } : {}),
    ...(m.au === 1 ? { au: 1 } : {}),
    ...(scene ? { scene } : {}),
    ...(m.fol === 1 ? { fol: 1 } : {}),
    ...(m.pos === 1 ? { pos: 1 } : {}),
    ...(typeof m.dash === 'number' && Number.isInteger(m.dash) && m.dash > 0 ? { dash: m.dash } : {}),
    ...(typeof m.paints === 'number' && Number.isInteger(m.paints) && m.paints > 0 ? { paints: m.paints } : {}),
  };
}

/**
 * THE OUTPUTS THIS PAGE EXPECTS, given what it remembers itself (`mine`) and what the production
 * pages on the topic announce. While a production page announces a list, even an empty one, that
 * list is the answer: it is where outputs are forgotten, so the hosted page and the phone count
 * exactly the outputs the production page expects. `mine` then only lends its sightings (this
 * page's clock, the later one wins). With no production page on the topic, `mine` is the answer.
 */
export function withAnnouncedOutputs(mine: readonly ExpectedOutput[], entries: readonly LiveEntry[]): ExpectedOutput[] {
  const announcing = entries.filter((entry) => entry.kind === 'operator' && entry.exp);
  if (announcing.length === 0) return mine.map((e) => ({ ...e }));
  const out: ExpectedOutput[] = [];
  for (const entry of announcing) {
    for (const e of entry.exp ?? []) {
      const known = out.find((o) => o.id === e.id);
      if (!known) out.push({ ...e });
      else if (e.seen > known.seen) known.seen = e.seen;
    }
  }
  for (const own of mine) {
    const known = out.find((o) => o.id === own.id);
    if (known && own.seen > known.seen) known.seen = own.seen;
  }
  return out;
}

/** Where a page's Presence stands. `joined` means the peers it reports are current, so it is said
 *  only once the server's list has come (#4741); anything else means they are not, and the health
 *  line falls back to `output_seen_at`. `off` is a build with no backend. */
export type LivePresenceStatus = 'off' | 'joining' | 'joined' | 'down';

export interface LivePresence {
  /** Re-send this page's entry, through the page's Presence budget (presenceGate.ts): coalesced to
   *  the latest state, and skipped when nothing but the timestamp changed. `urgent` (a scene link's
   *  OBS position) skips the gate's spacing but not its window. */
  touch(urgent?: boolean): void;
  close(): void;
}

/** EVERY Presence call this page makes goes through this one gate: Realtime closes a client that
 *  makes more than 5 in 30 s (presenceGate.ts has the measurement and the numbers). */
const pagePresenceGate = createPresenceGate();
let gateKeys = 0;
/** A join refused before it ever succeeded (a server without 0068, or no Realtime at all) is asked
 *  again on this backoff instead of supabase-js's own 1 to 10 s rejoin loop: a private join is
 *  authorised by a database query, and a refused one would otherwise cost that query every 10 s
 *  per page for the whole show. */
const RETRY_FIRST_MS = 15_000;
const RETRY_MAX_MS = 120_000;

export function joinLivePresence(opts: {
  showId: string;
  /** This page's entry, read at every track so it is always current. Left out, the page LISTENS
   *  only and puts nothing on the topic (the view-only multiview, obs-scene-operations AC-6). */
  entry?: () => LiveEntry;
  /** Whether the entry is worth its first call yet (presenceGate.ts `createFirstWord`): an output's
   *  graphics are ready. Left out, the first call goes as the page joins. */
  ready?: () => boolean;
  /** Every entry on the topic, this page's own included, on each Presence sync. */
  onPeers: (peers: LiveEntry[]) => void;
  onStatus?: (status: LivePresenceStatus) => void;
  /** The backend client; the tests hand in their own. */
  client?: typeof getSupabase;
}): LivePresence {
  const client = opts.client ?? getSupabase;
  let closed = false;
  let channel: RealtimeChannel | null = null;
  /** The channel has answered: this page may announce itself. */
  let joined = false;
  /** The list of who is there has come for this join. The server sends it after its answer, and an
   *  empty one too, so before it "nobody is here" is not known (#4741). */
  let listed = false;
  /** Joined, for the page: the channel has answered AND the list is in, in either order. */
  const sayJoined = () => {
    if (joined && listed) opts.onStatus?.('joined');
  };
  let everJoined = false;
  let retryMs = RETRY_FIRST_MS;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSent = '';
  const gateKey = `live-${(gateKeys += 1)}`;

  /** One track, if there is anything to say. Returns whether it called the server. */
  const track = (): boolean => {
    const ch = channel;
    if (!ch || !joined || closed || !opts.entry) return false;
    const entry = opts.entry();
    const key = JSON.stringify({ ...entry, at: 0 });
    if (key === lastSent) return false;
    lastSent = key;
    first.spoke();
    void ch.track(entry).then((answer) => {
      // Not accepted (a server that allows the join but not the track): try again on the next
      // change rather than believing it was sent.
      if (answer === 'ok' || closed) return;
      lastSent = '';
      setTimeout(touch, RETRY_FIRST_MS);
    });
    return true;
  };
  const touch = (urgent = false) => {
    if (closed || (joined && !urgent && first.waits())) return;
    pagePresenceGate.request(gateKey, track, urgent);
  };
  const first = createFirstWord({
    ready: opts.ready ?? (() => true),
    release: touch,
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  });

  const open = async () => {
    retryTimer = null;
    const sb = await client();
    if (closed) return;
    if (!sb) {
      opts.onStatus?.('off');
      return;
    }
    const ch = sb.channel(liveTopic(opts.showId), {
      config: { private: true, presence: { key: liveInstanceId(), enabled: true } },
    });
    channel = ch;
    // THE PEERS ARE KEPT HERE, from the join and leave events, and NOT read off presenceState().
    // supabase-js's presence adapter up to 2.110.2 rewrote the metas it held when it built its
    // event payloads - it deleted their `phx_ref` in place - so once an entry had been re-tracked
    // (an update is a join and a leave on the same key), the leave that should remove the old meta
    // matched nothing, and presenceState() kept a ghost of every page that ever updated. Seen on
    // the preview branch: a dashboard went on listing an output for good after it was closed. The
    // ghosts also grew every page's heap for as long as it stayed on air (#1798); 2.110.9 copies
    // the metas instead (scripts/realtime-presence-retrack.test.mjs). The events carry intact
    // refs, so a map of ref to entry stays right either way; a key that presenceState() no longer
    // has at all is dropped too, which is how a rejoin reconciles.
    const byRef = new Map<string, { key: string; entry: LiveEntry }>();
    const positions = createPositions();
    const emit = () => {
      const keys = new Set(Object.keys(ch.presenceState()));
      for (const [ref, held] of byRef) if (!keys.has(held.key)) byRef.delete(ref);
      opts.onPeers([...byRef.values()].map((held) => positions.over(held.entry)));
    };
    ch.on('broadcast', { event: SCENE_EVENT }, (frame: { payload?: unknown }) => {
      // Kept until the list comes: it is no list of its own.
      if (positions.hear(frame.payload) && listed) emit();
    });
    type PresenceEvent = { key?: string; newPresences?: unknown[]; leftPresences?: unknown[] };
    const refOf = (meta: unknown) => (meta as { presence_ref?: unknown } | null)?.presence_ref;
    ch.on('presence', { event: 'join' }, (payload: PresenceEvent) => {
      for (const meta of payload.newPresences ?? []) {
        const ref = refOf(meta);
        const entry = readLiveEntry(meta);
        if (typeof ref === 'string' && entry) byRef.set(ref, { key: payload.key ?? '', entry });
      }
    });
    ch.on('presence', { event: 'leave' }, (payload: PresenceEvent) => {
      for (const meta of payload.leftPresences ?? []) {
        const ref = refOf(meta);
        if (typeof ref === 'string') byRef.delete(ref);
      }
    });
    ch.on('presence', { event: 'sync' }, () => {
      if (closed || channel !== ch) return;
      emit();
      if (listed) return;
      listed = true;
      sayJoined();
    });
    ch.subscribe((status) => {
      if (closed || channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        joined = true;
        everJoined = true;
        retryMs = RETRY_FIRST_MS;
        // A rejoin starts with no entry on the server: send it again even if nothing changed.
        lastSent = '';
        sayJoined();
        touch();
        return;
      }
      joined = false;
      listed = false;
      opts.onStatus?.('down');
      // Once joined, supabase-js rejoins by itself after an error or a timeout. It does not after
      // the server CLOSES the channel, and a join that never succeeded is left alone for a while
      // instead of its own quick loop (see RETRY_FIRST_MS): both are asked again from scratch.
      if (everJoined && status !== 'CLOSED') return;
      channel = null;
      void sb.removeChannel(ch);
      retryTimer = setTimeout(() => void open(), retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
    });
  };

  opts.onStatus?.('joining');
  void open();
  return {
    touch,
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      first.spoke();
      pagePresenceGate.cancel(gateKey);
      const ch = channel;
      channel = null;
      if (ch) void client().then((sb) => sb?.removeChannel(ch));
    },
  };
}

// ── THE ONE HEALTH LINE (both operator surfaces, so the phone too) ───────────────────────────

/** How long a heartbeat counts as fresh. The renderer beats every minute, and every 5 minutes once
 *  it has had no command for 24 hours (output/checkin.ts, #3226); a page cannot tell which, so this
 *  is 1.5 of the slow interval, as it was 1.5 of the minute. Read only where Presence cannot answer
 *  (this page's own Presence down, or an output not in it): there a closed output reads as gone
 *  after this long. */
export const OUTPUT_FRESH_MS = 7.5 * 60_000;

export interface OutputHealth {
  tone: 'ok' | 'warn' | 'idle';
  /** The line on a desktop header. */
  label: string;
  /** The line on a phone, where the header has room for a few words. */
  short: string;
  /** What it means and what to do about it (the tooltip). */
  why: string;
  /** Outputs connected, as far as this line knows. */
  outputs: number;
  /** Where the answer came from. */
  source: 'presence' | 'heartbeat' | 'none';
  /** Show the line at all. False until there is an output to ask about. */
  show: boolean;
  /** An amber line's words for the production page's status, which reads these and never the label
   *  (`ReadySummary.lead`): without them its button is a triangle that says nothing. */
  lead?: string;
  leadShort?: string;
  /** Presses reach an output by its 30 s read only: what the Live dock and the phone page say. */
  late?: true;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The engine names, without repeats and without the Chromium number when there are several. */
function enginesOf(outputs: LiveEntry[]): string {
  const names = [...new Set(outputs.map((o) => o.engine))];
  if (names.length === 1) return names[0];
  return [...new Set(names.map((n) => n.split(' · ')[0]))].join(', ');
}

/** One output, for the tooltip. No age: an entry is on the topic exactly while its page is
 *  connected, so "connected" is already the freshness, and a quiet output re-sends nothing. */
function describeOutput(o: LiveEntry): string {
  const roads =
    o.log === false
      ? 'NOT following the log live: commands reach it through the 30 s poll'
      : o.cmd === false
        ? 'fast road not joined: commands come by the log, a few hundred ms slower'
        : 'following live';
  return (
    // Its press-to-screen times are not said: they subtract one computer's clock from another's.
    `${o.engine}${o.build ? `, build ${o.build}` : ''}: connected now, ${roads}.`
  );
}

const NOT_LOADED_WHY =
  'Nobody has loaded the output URL yet. Open it once in your browser source and it stays connected.';

/** A heartbeat this much after the last announced output left counts as a new one, not that
 *  output's last beat: it allows for the two clocks it is compared across. */
export const LEFT_MARGIN_MS = 5000;

/** How old an output's check-in may be to say that it is still there after it left the live channel
 *  (`checksInOffChannel`). It checks in every minute, 80 s after a beat that did not answer
 *  (output/checkin.ts), and this page reads it every 30 s, so one missed beat still fits. One that
 *  was sent nothing for 24 hours checks in every 5 minutes, and counts for part of that time only. */
export const OFF_CHANNEL_FRESH_MS = 180_000;

/**
 * DOES AN OUTPUT STILL ANSWER, THOUGH THE LIVE CHANNEL LISTS NONE (#4740)? An output that lost only
 * its Realtime connection goes on checking in with the server and takes commands by its 30 s poll,
 * so a press does reach it. True only when every output this page saw has left the channel and the
 * server has heard a check-in since. The check-in is the production's, not one output's: it cannot
 * say which of them it was, so the red "lost" line of each stays as it is.
 *
 * The check-in's time is the server's and the leaving is this page's. A page clock that is slow can
 * take a closed output's last check-in for a new one, so its age is also counted from when this page
 * first read it (`readAt`), on one clock: the mistake ends after `OFF_CHANNEL_FRESH_MS`.
 */
export function checksInOffChannel(input: {
  presence: LivePresenceStatus;
  peers: readonly LiveEntry[];
  seenAt: string | null;
  /** When this page first read this `seenAt`, on its own clock. */
  readAt: number;
  outputLeftAt: number | null;
  now: number;
}): boolean {
  if (input.presence !== 'joined' || input.outputLeftAt === null || input.peers.some((p) => p.kind === 'output')) return false;
  const seen = input.seenAt ? Date.parse(input.seenAt) : NaN;
  return seen > input.outputLeftAt + LEFT_MARGIN_MS && Math.max(input.now - seen, input.now - input.readAt) <= OFF_CHANNEL_FRESH_MS;
}

/**
 * THE HEALTH LINE, decided once for both surfaces.
 *
 * From Presence when this page's own Presence is joined: then an output is connected exactly
 * while its entry is there, and it says itself how commands reach it. Otherwise from the renderer
 * heartbeat, `output_seen_at`. `heartbeatLive` says whether that value is being re-read (the
 * production page polls it every 30 s) or is the one the page resolved with (the hosted page is
 * signed out and cannot read `control_shows`, so it knows only the value from when it opened, and
 * says so rather than letting that value age into an alarm).
 *
 * `known` is the production page's own "the operator has taken the output URL"; nothing is said
 * until either that or some renderer has reported in, because a production played through the
 * Bridge alone has no output to ask about.
 *
 * ONE CASE PRESENCE CANNOT SEE FOR ITSELF, and it is the one §5.6 measured: an output whose
 * Realtime socket is down while REST works. Its Presence rides that same socket, so it is simply
 * absent - but its heartbeat still lands. A fresh heartbeat with no output in Presence is therefore
 * amber ("not on the live channel"), unless the heartbeat is only the last beat of an output that
 * was just announced and left (`outputLeftAt`), which is what closing a browser source looks like.
 * An output loaded before this build lands in the same amber, and reloading it is the right
 * advice for both.
 */
export function describeOutputHealth(input: {
  presence: LivePresenceStatus;
  peers: LiveEntry[];
  seenAt: string | null;
  heartbeatLive: boolean;
  known?: boolean;
  /** When this page's Presence last went from listing an output to listing none (this page's
   *  clock), or null. */
  outputLeftAt?: number | null;
  /** When `seenAt` was read. For a heartbeat that is never re-read (the hosted page), freshness is
   *  judged at that moment, not now: the value says nothing about now. Defaults to `now`. */
  seenReadAt?: number;
  now: number;
}): OutputHealth {
  const { now, seenAt } = input;
  const outputs = input.presence === 'joined' ? oneEntryPerOutput(input.peers) : [];
  if (outputs.length > 0) {
    const slow = outputs.filter((o) => o.log === false);
    const noFast = outputs.filter((o) => o.log !== false && o.cmd === false);
    const detail = outputs.map((o) => describeOutput(o)).join('\n');
    const count = plural(outputs.length, 'output');
    if (slow.length > 0 || noFast.length > 0) {
      const late = slow.length > 0 ? 'commands may arrive up to 30 s late' : 'commands may arrive late';
      return {
        tone: 'warn',
        label: `▲ ${count} · ${late}`,
        short: `▲ ${count} · late`,
        why:
          `${slow.length > 0 ? 'An output is not joined to the live channel, so what you take reaches it through the 30 s poll.' : 'An output has not joined the fast road, so commands reach it by the log, a little slower.'} ` +
          `Check that output's network, or reload its browser source.\n${detail}`,
        outputs: outputs.length,
        source: 'presence',
        show: true,
        lead: `C${late.slice(1)}`,
        leadShort: 'Commands slow',
        ...(slow.length > 0 ? { late: true as const } : {}),
      };
    }
    return {
      tone: 'ok',
      label: `● ${count} · ${enginesOf(outputs)}`,
      short: `● ${count}`,
      why: `What you take goes on air.\n${detail}`,
      outputs: outputs.length,
      source: 'presence',
      show: true,
    };
  }
  const seenMs = seenAt ? Date.parse(seenAt) : NaN;
  const judgedAt = input.heartbeatLive ? now : (input.seenReadAt ?? now);
  const fresh = seenAt ? judgedAt - seenMs < OUTPUT_FRESH_MS : false;
  const show = !!seenAt || !!input.known;
  if (input.presence === 'joined') {
    const left = input.outputLeftAt ?? null;
    if (fresh && (left === null || seenMs > left + LEFT_MARGIN_MS)) {
      return {
        tone: 'warn',
        label: '▲ output not on the live channel · commands may arrive up to 30 s late',
        short: '▲ output · late',
        why: 'An output is reporting in over the web, but it is not on the live channel: either its Realtime connection is down, so what you take reaches it through the 30 s poll, or it was loaded before this version and cannot say. Check its network, or reload its browser source.',
        outputs: 1,
        source: 'heartbeat',
        show: true,
        lead: 'An output closed or left the live channel. If it is still open, commands may arrive up to 30 s late',
        leadShort: 'Commands slow',
        late: true,
      };
    }
    return {
      tone: 'idle',
      label: '○ no output connected',
      short: '○ no output',
      why: seenAt
        ? 'No output is open on this production right now. Check the browser source (OBS, vMix, CasparCG) is still open on the output URL.'
        : NOT_LOADED_WHY,
      outputs: 0,
      source: 'presence',
      show,
    };
  }
  if (!input.heartbeatLive) {
    // The hosted page's fallback: a value from when the page opened. Neutral, never green: it
    // says nothing about now.
    return {
      tone: 'idle',
      label: fresh ? '○ output seen when this page opened' : '○ output not seen when this page opened',
      short: fresh ? '○ output seen' : '○ no output',
      why:
        'This server cannot report live output status yet, so this is the output heartbeat as it was when the page opened. Reload the page to check again.',
      outputs: fresh ? 1 : 0,
      source: seenAt ? 'heartbeat' : 'none',
      show,
    };
  }
  if (fresh) {
    return {
      tone: 'ok',
      label: '● output connected',
      short: '● output',
      why: 'A browser source is loading the output URL and reporting in. What you take goes on air.',
      outputs: 1,
      source: 'heartbeat',
      show: true,
    };
  }
  if (seenAt) {
    return {
      tone: 'idle',
      label: '○ output not answering',
      short: '○ no output',
      why: 'The output URL was loading, but nothing has reported in for several minutes. Check the browser source (OBS, vMix, CasparCG) is still open on it.',
      outputs: 0,
      source: 'heartbeat',
      show,
    };
  }
  return {
    tone: 'idle',
    label: '○ output not loaded yet',
    short: '○ no output',
    why: NOT_LOADED_WHY,
    outputs: 0,
    source: 'none',
    show,
  };
}
