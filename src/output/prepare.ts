// THE OUTPUT TAKES A NEWER VERSION (docs/work-specs/per-graphic-replacement/spec.md; before it,
// docs/work-specs/playout-ready/spec.md R3, R4, AC-9). An open output keeps the version it booted
// with until a publish or Prepare for Live asks (the request rides the production page's Presence
// entry); then it loads the published payload and takes it one graphic at a time (./swap.ts):
//
//   A graphic changed, off air here     its new frame is built hidden beside it, checked, and
//                                       takes over: no reload, nothing else touched.
//   A graphic changed, on air here      it keeps its frame until it is cleared or replaced (G1),
//                                       and says so: "Waiting for clear: Scorebug".
//   A change failed                     the graphic keeps the frame it has, and says which.
//   New and removed graphics            join at once; leave once off air.
//   The version it already holds        it runs its checks again: pressing again re-runs
//                                       everything.
//
// THE WHOLE PAGE RELOADS only for what a frame cannot take (D2): another stage resolution, or a new
// build of this renderer deployed since it loaded, and only when nothing is on air here, through the
// boot recovery a manual reload uses and once its own URL answers (a reload during an outage would
// put the browser's error page on air).
//
// An output only ever moves onto what the server holds. A version other than the one it holds is
// taken at once, one preparation at a time, the newest request winning; a re-check of the version
// it holds runs at most once every PREPARE_EVERY_MS.
//
// Old CEF: CasparCG 2.3 runs this in Chromium 71.

import type { OutputPayload } from '../control/hostedControl';
import { changedGraphics, sameVersion, type PayloadVersion } from '../control/payloadVersion';
import type { PrepRequest } from '../control/prepareLive';
import { MAX_ISSUES, warmVerdict, type ChangePrep, type ReadyIssue } from '../control/readiness';
import type { Resolution } from '../model/types';
import { wait } from './catchUp';
import type { ReloadOutcome } from './reload';
import { FRAME_LOAD_MS, createOutputStage, type OutputStageOptions } from './stage';
import type { Swapper } from './swap';
import { swapStatus } from './swapPlan';

/** A preparation starts at most this often; a request in between waits for its turn. */
export const PREPARE_EVERY_MS = 15_000;
/** Prepare requests this page has acted on, kept across its own reload so it never acts twice. */
const HANDLED_KEY = 'noacg-ready-prep';

function handledIds(): string[] {
  try {
    const raw = window.sessionStorage.getItem(HANDLED_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function markHandled(id: string): void {
  try {
    // A retry marks its id again: once, so retries never push the other ids out.
    window.sessionStorage.setItem(HANDLED_KEY, JSON.stringify(handledIds().filter((h) => h !== id).concat(id).slice(-20)));
  } catch {
    // no storage: a reload may act on the same request once more, and finds nothing to do
  }
}

export interface Preparer {
  /** Swap in what air has let go of, and retry a reload that waits for air to clear. */
  tick(): void;
  /** A request seen on the live topic (or handed in by a spec): acted on once, in its turn. */
  request(prep: PrepRequest): void;
  /** Whether this request was acted on, waits or runs: a second arrival of it changes nothing. */
  knows(id: string): boolean;
  /** Whether a preparation runs now (one that only waits for its turn does not). */
  running(): boolean;
  /** Something the swapper reports has changed: say where the version stands again. */
  refresh(): void;
  /** The version asked for, being taken, or held: what a check compares the published one with
   *  (./versionCheck.ts). */
  version(): { n: number; h: string } | null;
}

/** What one hidden frame found, in a stage of its own (the whole-reload path only). */
async function testGraphic(payload: OutputPayload, key: string, values: Record<string, string> | null, options: OutputStageOptions): Promise<ReadyIssue | null> {
  const spec = payload.graphics.find((g) => g.key === key);
  // An imported OGraf package is not composed: it has no frame to test here, and the reload mounts
  // it from the server as the boot does (output/stage.ts).
  if (!spec || spec.ograf) return null;
  const box = document.createElement('div');
  // Out of sight and out of the way: nothing here may reach air or take a click.
  box.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(box);
  const stage = createOutputStage(box, { ...payload, graphics: [spec] }, { ...options, sound: 'program', soundQuiet: true, fit: () => ({ width: 2, height: 2 }) });
  try {
    const loaded = await Promise.race([stage.whenLoaded().then(() => true), wait(FRAME_LOAD_MS).then(() => false)]);
    if (!loaded) return { k: 'silent', g: key };
    // Its own error is read after its answer: the report of a throw while loading may land late.
    const answer = await stage.warm(key, values);
    const verdict = warmVerdict(key, stage.errors.get(key), answer);
    return 'done' in verdict ? null : verdict;
  } finally {
    stage.destroy();
    box.remove();
  }
}

export function createPreparer(opts: {
  audio?: (payload: OutputPayload) => OutputStageOptions;
  /** The version this page booted with. */
  held: PayloadVersion | null;
  /** The stage resolution this page booted with: another one needs a reload. */
  resolution: Resolution;
  /** The published payload as the server holds it now, or null when it did not answer. */
  resolve: (prep?: PrepRequest) => Promise<OutputPayload | null>;
  /** How many graphics are on air on this output now. */
  onAir: () => number;
  /** Takes the published version one graphic at a time. */
  swapper: Swapper;
  /** Whether this page's own URL now serves another build of the renderer. */
  newBuild: () => Promise<boolean>;
  /** Run READY's checks of the running version again. */
  recheck: () => Promise<void>;
  /** What the preparation stands at, for the Presence entry (undefined: nothing to say). */
  report: (chg: ChangePrep | undefined) => void;
  /** Reload onto the published version if this page's own URL answers in time and nothing is on
   *  air (./reload.ts). */
  reload: () => Promise<ReloadOutcome>;
  /** Take `payload` as the version this page holds: cue metadata, its label and sounds. Its
   *  graphics may be left out: what a frame needs, the swapper already has. */
  adopt: (payload: OutputPayload) => boolean;
  /** A preparation ended, whatever came of it. */
  ended?: () => void;
  now?: () => number;
}): Preparer {
  const now = opts.now ?? (() => Date.now());
  let held = opts.held;
  let running = false;
  let lastStart = -Infinity;
  let queued: PrepRequest | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** A whole-page preparation that waits for air to clear (another resolution). */
  let waiting: PrepRequest | null = null;
  /** The publish the swapper is taking, what `refresh` reports against: its graphics by key, and
   *  the payload without them (it may stay here for a whole show while a scorebug waits, and the
   *  graphics' bodies and assets are megabytes the stage already holds). */
  let taking: { keys: string[]; version: PayloadVersion; adoptable: OutputPayload; of: number; id: string } | null = null;
  /** The request being run now. */
  let current: PrepRequest | null = null;
  /** A new renderer build is served: reload once nothing is on air, no more than every PREPARE_EVERY_MS. */
  let reloadForBuild = false;
  let lastBuildReload = -Infinity;

  const sameResolution = (payload: OutputPayload) =>
    payload.resolution.width === opts.resolution.width && payload.resolution.height === opts.resolution.height;

  /** Say where the swapper has the version, and take it as held once every graphic holds it. */
  const refresh = () => {
    if (!taking || running) return;
    const { keys, version, adoptable, of, id } = taking;
    const holds = opts.swapper.holds(version.g, keys);
    const chg = swapStatus({ version: { n: version.n, h: version.h }, of, id, waiting: opts.swapper.waiting(), failed: opts.swapper.failed(), holds, building: opts.swapper.building() });
    if (holds) {
      // Already taken when the publish was the version held, with only cue metadata moved.
      if (held === version || opts.adopt(adoptable)) held = version;
      taking = null;
    }
    opts.report(chg);
  };

  /** The whole page, as before per-graphic replacement: every change prepared in a stage of its
   *  own, then a reload once nothing is on air here. */
  const reloadOnto = async (payload: OutputPayload, next: PayloadVersion, prep: PrepRequest, unreachable: boolean) => {
    const version = { n: next.n, h: next.h };
    const changed = changedGraphics(held, next, payload.graphics.map((g) => g.key));
    const chg: ChangePrep = { s: 'preparing', v: version, of: changed.length, n: 0, id: prep.id };
    opts.report(chg);
    const firstCue = (key: string) => payload.cues.find((c) => c.graphic === key)?.values ?? null;
    const failed: ReadyIssue[] = [];
    // One at a time: a playout box's main thread is the one that must not miss frames.
    for (const key of changed) {
      const issue = await testGraphic(payload, key, firstCue(key), opts.audio?.(payload) ?? {}).catch(
        (e: unknown): ReadyIssue => ({ k: 'script', g: key, d: String((e as Error)?.message ?? e).slice(0, 120) }),
      );
      if (issue) failed.push(issue);
      chg.n += 1;
      opts.report({ ...chg });
    }
    if (failed.length > 0) {
      opts.report({ s: 'failed', v: version, of: changed.length, n: changed.length, is: failed.slice(0, MAX_ISSUES), id: prep.id });
      return;
    }
    const air = opts.onAir();
    if (air > 0) {
      waiting = prep;
      opts.report({ s: 'waiting', v: version, of: changed.length, n: changed.length, air, id: prep.id });
      return;
    }
    // No reload: its URL did not answer (in this run already, or now), or a Take landed while it
    // was asked (./reload.ts). Air, when there is any, is what it waits for first: the retry waits
    // for it to clear.
    const outcome = unreachable ? 'unreachable' : await opts.reload();
    if (outcome !== 'reloaded') {
      waiting = prep;
      const airNow = opts.onAir();
      opts.report({ s: 'waiting', v: version, of: changed.length, n: changed.length, air: airNow, ...(outcome === 'unreachable' && airNow === 0 ? { why: 'unreachable' as const } : {}), id: prep.id });
    }
  };

  const run = async (prep: PrepRequest) => {
    running = true;
    current = prep;
    // A retry of a reload that waits stays waiting until the server answers: on the network that
    // kept it from reloading, that answer may not come either.
    if (waiting !== prep) waiting = null;
    lastStart = now();
    markHandled(prep.id);
    try {
      // Asked beside the payload: a renderer deployed since this page loaded is taken by a reload,
      // which boots onto the published version anyway, so with nothing on air it goes first.
      const [payload, newBuild] = await Promise.all([opts.resolve(prep), reloadForBuild || opts.newBuild().catch(() => false)]);
      if (newBuild) reloadForBuild = true;
      const next = payload ? payload.ver : undefined;
      if (!payload || !next) return;
      waiting = null;
      const forBuild = reloadForBuild && opts.onAir() === 0 ? await opts.reload() : null;
      if (forBuild === 'reloaded') return;
      if (!sameResolution(payload)) {
        taking = null;
        await reloadOnto(payload, next, prep, forBuild === 'unreachable');
        return;
      }
      // The version it holds: cue metadata may have moved, and a change an earlier publish left
      // waiting or failed is taken back below. Its graphics are checked again either way.
      const same = !!held && held.h === next.h;
      if (same && held!.n !== next.n && opts.adopt(payload)) held = next;
      const version = { n: next.n, h: next.h };
      const record = { keys: payload.graphics.map((g) => g.key), version: same ? held! : next, adoptable: { ...payload, graphics: [] }, of: 0, id: prep.id };
      taking = record;
      record.of = await opts.swapper.apply(payload, (n, of) => opts.report({ s: 'preparing', v: version, of, n, id: prep.id, b: opts.swapper.building().slice(0, MAX_ISSUES) }));
      if (same) await opts.recheck();
    } catch {
      // The server did not answer as expected: this page keeps its version and says nothing new.
      if (!taking) opts.report(undefined);
    } finally {
      running = false;
      current = null;
      refresh();
      pump();
      opts.ended?.();
    }
  };

  const pump = () => {
    if (running || !queued) return;
    // A version other than the one held starts at once (live-publishing G3 section 6, owner
    // 2026-11-12 for D1): only a re-check of the version held keeps the spacing.
    const fresh = !sameVersion(queued, held);
    if (fresh && timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (timer) return;
    const wait = fresh ? 0 : lastStart + PREPARE_EVERY_MS - now();
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = null;
        pump();
      }, wait);
      return;
    }
    const prep = queued;
    queued = null;
    void run(prep);
  };

  const knows = (id: string) => (!!queued && queued.id === id) || handledIds().indexOf(id) >= 0;

  return {
    knows,
    running: () => running,
    tick() {
      opts.swapper.tick();
      if (waiting && !running && !queued && opts.onAir() === 0) {
        // Still `waiting` until it runs: that is how the run knows it is a retry.
        queued = waiting;
        pump();
      }
      // Whatever waits or failed: a reload boots onto the published version and checks it afresh.
      if (reloadForBuild && !running && opts.onAir() === 0 && now() - lastBuildReload >= PREPARE_EVERY_MS) {
        lastBuildReload = now();
        void opts.reload();
      }
    },
    request(prep) {
      if (knows(prep.id)) return;
      // Only the newest request matters: pressing again replaces one still waiting.
      queued = prep;
      pump();
    },
    refresh,
    version() {
      const asked = queued || current;
      if (asked) return { n: asked.n, h: asked.h };
      if (taking) return { n: taking.version.n, h: taking.version.h };
      return held ? { n: held.n, h: held.h } : null;
    },
  };
}
