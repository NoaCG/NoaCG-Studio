import { readDestinationId } from '../model/outputSetup';
// The browser-output renderer's entry (docs/CLOUD_PLAYOUT.md §3). Boot: resolve the
// production by its OUTPUT capability, build the stage (every graphic preloaded), rebuild each
// graphic from its last report (the data half, then the visual half — recovery is both), then
// follow the command log live through the shared recovery discipline (followControlLog).
//
// Nothing but graphics ever renders on air: no connection text, no UI. A disconnected renderer
// keeps its last applied state and recovers silently; `&debug=1` overlays a status readout for
// setup and rehearsal. "Not available" (a wrong URL, an offline build, an unpublished
// production) paints nothing either; its words show only under `&debug=1`.

import { isBackendConfigured } from '../backend/config';
import {
  CONTROL_POLL_MS,
  CONTROL_TAIL_PAGE,
  controlOutputReport,
  controlOutputReportSeq,
  controlOutputResolve,
  controlOutputCheckin,
  controlOutputScene,
  controlOutputSeen,
  controlOutputTail,
  controlOutputTailSeq,
  controlOutputVersion,
  followControlLog,
  readOutputPayload,
  followSeqLog,
  untilAnswered,
  type ControlEventRow,
  type ControlFollowStatus,
  type RpcAnswer,
} from '../control/hostedControl';
import {
  clockFieldsOf,
  clockHeldBeforeRow,
  clockRowEffect,
  clockSpecFromHtml,
  clockValueAfterRow,
  declaredClocksEffect,
  declaredClocksFromHtml,
  pressBeside,
  rowInstant,
  speakingClockAfterUpdate,
  speakingClockRowEffect,
  speakingClocksFromHtml,
  stoppedAtZero,
  type ClockSpec,
  type SpeakingClockPair,
} from '../control/matchClockWire';
import { atRest, followCommand, machineToFollow, type FollowedMachine, type StandsIn } from '../control/machineFollow';
import { createAppliedOnce } from '../control/commandRoads';
import {
  LIVE_BUILD,
  LIVE_PROTOCOL,
  createLiveStats,
  describeLiveSummary,
  hostEngine,
  joinLivePresence,
  liveEntry,
  liveInstanceId,
  outputNameParam,
  type LiveEntry,
  type LivePresenceStatus,
  type LiveRoad,
} from '../control/livePath';
import { outputReadiness, outputStateWords, type ChangePrep, type GraphicCheck, type HeldVersion } from '../control/readiness';
import {
  alreadyInSnapshot,
  carriedState,
  heldFirst,
  MAX_CATCH_UP_PAGES,
  planOutputRecovery,
  reportedSnap,
  reportedSteps,
  reportedTyped,
  reportsOfLog,
  seqBaselines,
  stepsAfter,
  stepsBack,
  unreportedPages,
  unreportedRows,
} from '../control/outputRecovery';
import { SEQ_TAIL_PAGE, supersededAnimations } from '../control/seqFollow';
import { airWhenSettled } from './catchUp';
import { catchUpTimes, createLateness, NOW } from './lateness';
import { CATCH_UP_GRACE_MS, createCatchUp } from './inSync';
import { createReportResend } from './reportResend';
import { answersPing, PING_LATE_MS, type PingAck, type PrepRequest } from '../control/prepareLive';
import { createPreparer } from './prepare';
import { createPrepHold } from './prepHold';
import { createCheckin, createCheckinPace, keptActivity, keptInstances, outputProgram, outputSessionId, wakesOutput, watchHost, type CheckinPace } from './checkin';
import { createVersionCheck, type VersionCheck } from './versionCheck';
import { readPublishedViaWorker } from './payloadReader';
import { loadBackendConfig } from '../backend/config';
import { PROBE_MS, reloadWhenClear, within } from './reload';
import { FRAME_LOAD_MS, createOutputStage, heldLine } from './stage';
import { lookOfOlderDesign, placeOnDesign, reportedLook, type AppliedAppearance } from '../control/cueAdjust';
import { createSwapper } from './swap';
import { ENTRANCE_MS, HELD_PER_GRAPHIC, HELD_PER_OUTPUT, afterOutcome, compact, demandFor, giveUp, heldLate, isCancelled, isTake, liveStep, quietEntrances, releaseMode, type Failure, type HeldRow, type HoldFailure } from './hold';
import { epochTag, listed, ranFor, readRun, type HeldEntry, type RunReport } from '../control/runReport';
import { drawTag, settledStart, withSettled } from './settled';
import { CATCH_UP_TIMING, readGraphic, stoodStill, wait } from './catchUp';
import { createObsRoad } from './obsRoad';
import { createObsReport, obsState, sceneParam, keepLookFiles, scopePayload } from './sceneScope';
import type { OutputPayload } from '../control/hostedControl';
import { sceneLinkName, type SceneReport } from '../control/livePath';
import { TYPED_READER, typedOutputGate, type TypedValues } from '../model/ografTyped';
import { sceneScopeDigest } from '../model/obsScenes';
import type { ControlMessage } from '../control/controlModel';
import { createSoundBudget } from '../assets/soundBudget';
import { publishedSoundLoader } from '../backend/productionAudio';
import { publishedOgrafBase } from '../backend/productionOgraf';
import { ografCheck } from '../control/ografOutcome';
import { bootGap, heldActions, heldSteps, ografRestore, readPastGate, RESTORE_STEPS_MAX, UNKNOWN_ACTED } from '../control/ografRecovery';
import { installE2eModules } from '../app/e2eModules';

// Browser specs reach this page's modules through window.__noacgImport (src/app/e2eModules.ts).
installE2eModules();

const params = new URLSearchParams(window.location.search);
const outputSlug = params.get('production');
const debug = params.get('debug') === '1';
/** What the host says about this page (OBS: streaming, recording, active, visible), heard from the
 *  first moment so OBS's first events are not missed (./checkin.ts). Report-only. */
const hostWatch = watchHost();
/** What the operator calls this output on READY (`&name=CasparCG 1-20`), else its engine. */
const outputName = outputNameParam(window.location.search);
/** A SCENE LINK (docs/work-specs/obs-scenes/spec.md OS1a): `&scene=<id>` builds only that scene's
 *  graphics (./sceneScope.ts). null: the ordinary link, which runs exactly as before (R4). */
const scene = sceneParam(window.location.search);

/** The module scripts this page was served with, read before anything else runs: another set at
 *  its own URL is another build of the renderer (./prepare.ts reloads onto it when air is clear). */
const SERVED_SCRIPTS = Array.from(document.querySelectorAll('script[type="module"][src]')).map((el) => el.getAttribute('src') ?? '');

const debugEl = debug ? document.createElement('pre') : null;
const debugState: Record<string, string> = {};
if (debugEl) {
  debugEl.style.cssText =
    'position:fixed;left:8px;bottom:8px;margin:0;padding:8px 10px;z-index:10;' +
    'font:12px/1.5 monospace;color:#ffb84d;background:rgba(10,10,12,0.82);border-radius:6px;';
  document.body.appendChild(debugEl);
}
function dbg(key: string, value: string): void {
  if (!debugEl) return;
  debugState[key] = value;
  debugEl.textContent = Object.entries(debugState)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

/**
 * WHICH BROWSER ENGINE IS ACTUALLY RENDERING THIS. CasparCG's embedded CEF changed inside the
 * 2.3 line, so "I run 2.3.x" does not say whether a design using `color-mix()` will paint — and
 * the studio's compatibility report can only be as good as the number the operator brings to it.
 * There is exactly one machine that knows, and it is this one, so it says so on the debug
 * overlay. It costs nothing and settles a question that otherwise needs a changelog archaeology
 * session per install.
 */
// The host's own marker (CasparCG's `window.caspar`) can arrive after this script runs, so the
// line is written again once the production resolves (livePath.ts `hostEngine`).
dbg('engine', hostEngine());

/** Why the renderer has nothing to show. Published as `body[data-unavailable]`. */
type Unavailable = 'no-token' | 'offline' | 'unpublished';

const UNAVAILABLE_TEXT: Record<Unavailable, string> = {
  'no-token': 'This URL is missing its <code>?production=</code> token.',
  offline: 'This build runs offline. Browser output needs the cloud backend.',
  unpublished: 'This link is invalid or the production was unpublished.',
};

/**
 * "Output not available": a wrong URL, an offline build, or a production that is not published.
 *
 * IT PAINTS NOTHING ON AIR. It used to be an opaque full-frame card, on the theory that a live
 * production can never be in these states - but a CasparCG layer or OBS source that reloads onto
 * a production somebody unpublished is exactly that, and it put a dark frame on air. So the page
 * stays transparent: the reason goes to `body[data-unavailable]` and the console, and its words
 * appear only with `&debug=1`, where setup and rehearsal already expect a readout.
 */
function unavailable(why: Unavailable): void {
  document.body.setAttribute('data-unavailable', why);
  console.warn(`NoaCG output: not available (${why}). Add &debug=1 to the URL to see why on the page.`);
  if (!debug) return;
  const card = document.createElement('div');
  card.setAttribute('data-testid', 'output-unavailable');
  card.style.cssText =
    // Longhands, not `inset` (Chromium 87): this card exists to explain a failure, and an old
    // CasparCG CEF is exactly where one happens. The frame stays transparent; only the words
    // sit on a panel, the debug readout's.
    'position:fixed;top:0;right:0;bottom:0;left:0;display:grid;place-items:center;background:transparent;' +
    'font:15px/1.6 system-ui,sans-serif;text-align:center;';
  card.innerHTML =
    '<div style="padding:14px 18px;border-radius:6px;background:rgba(10,10,12,0.82);color:#8a8a92">' +
    `<div style="font-size:18px;color:#c9c9cf;margin-bottom:6px">Output not available</div>${UNAVAILABLE_TEXT[why]}</div>`;
  document.body.appendChild(card);
}

/** The production resolved after all (#2474): whatever `unavailable` wrote is taken back. */
function available(): void {
  document.body.removeAttribute('data-unavailable');
  document.querySelector('[data-testid="output-unavailable"]')?.remove();
}

/** A link whose production does not resolve asks again after this, doubling up to the cap
 *  (obs-scenes OS3 M10, #2474): a browser source set up before the production is published draws
 *  once it is, with nobody refreshing it, and an unpublished one keeps its transparent frame. */
const UNRESOLVED_FIRST_MS = 2000;
const UNRESOLVED_MAX_MS = 30_000;

/** Library-load failures in a row before the boot reloads (about 1.5 s after the first). */
const RELOAD_AFTER_THROWS = 3;

/** Whether this page's own URL answers right now: a reload during an outage would paint the
 *  browser's error page, on air. `reloadWhenClear` bounds it in time (./reload.ts). */
const pageServed = async (signal: AbortSignal) => (await fetch(window.location.href, { cache: 'no-store', signal })).ok;
const reloadPage = () => window.location.reload();

async function boot(): Promise<void> {
  /** This output page's boot mark and start (G2 section 4a, #2608): a reload draws a new mark. */
  const bootMark = drawTag();
  const bootStartedAt = Date.now();
  if (!outputSlug) {
    unavailable('no-token');
    return;
  }
  // THE INSTANCES THIS TAB'S PREVIOUS DOCUMENT HAD MOUNTED (E3.2b, AC-3): a package mounted again
  // here names the one it replaced, so a report that old instance still had on its way when the
  // output reloaded is refused, by the pages (control/ografOutcome.ts `acceptOutcome`) and where it
  // is stored (migration 0193). Read before anything is awaited: a duplicated tab drops its copy here,
  // before it could reload itself and take the copy for its own.
  const instancesKey = `noacg-ograf-instances:${outputSlug}`;
  const ografReplaced = keptInstances(instancesKey);
  if (!isBackendConfigured()) {
    unavailable('offline');
    return;
  }
  // THE RESOLVE IS THE ONE REQUEST THE WHOLE AIRING HANGS ON: show id, log baseline and every
  // graphic's last report arrive together, and nothing downstream can start without them. It
  // used to be asked once, with a failure indistinguishable from "no such production" - so one
  // dropped request painted the wrong-URL card over a live production and left it there. Only an
  // ANSWER decides now; a failure is retried for good, because a browser source has nothing to
  // degrade to and no one to tell.
  //
  // Protocol 2 first (migration 0071), today's resolve when the server has no sequence road.
  //
  // A THROW here is the client library's chunk failing to load (supabase-js is fetched on
  // demand; a failed RPC answers, it does not throw). It is retried like any other failure, but
  // two things mean a retry in this document cannot fetch it: Chromium, which every playout
  // host embeds, keeps a failed module fetch for the life of the document (measured
  // 2026-09-30), and an old deployment's hashed chunk answers 404 for good once a deploy lands
  // between this page's HTML and its import. Both need the page again, so after a few throws in
  // a row it reloads, but only once its own URL answers: reloading during an outage would swap
  // a transparent page for the browser's error page, on air.
  let thrown = 0;
  const resolveOnce = () => untilAnswered(
    async () => {
      try {
        const result = await controlOutputResolve(outputSlug);
        thrown = 0;
        return result;
      } catch (err) {
        thrown += 1;
        // Not awaited: a probe that hangs on a half-dead network must not stall the retries.
        if (thrown >= RELOAD_AFTER_THROWS) void reloadWhenClear({ probe: pageServed, onAir: () => 0, reload: reloadPage });
        throw err;
      }
    },
    { onRetry: (attempts, error) => dbg('production', `resolving… (${attempts} failed: ${error})`) },
  );
  const answer = await resolveOnce();
  let resolved = answer.ok ? answer.value : null;
  if (!resolved) {
    // Not published (yet, or any more): transparent, and asked again quietly until it is (M10).
    unavailable('unpublished');
    for (let tries = 0; !resolved; tries += 1) {
      await new Promise((r) => setTimeout(r, Math.min(UNRESOLVED_MAX_MS, UNRESOLVED_FIRST_MS * 2 ** tries)));
      const again = await resolveOnce();
      resolved = again.ok ? again.value : null;
    }
    available();
  }
  dbg('production', resolved.title);
  // A scene link keeps running with nothing in scope (R5): it says so, and a later publish may name
  // its scene. Only the ordinary link stops at an empty production, as before.
  if (!resolved.output || (scene === null && resolved.output.graphics.length === 0)) {
    // Published before the payload existed (an older build) or an empty rundown: stay
    // transparent and honest — the operator page will say "re-publish".
    dbg('payload', 'none — re-publish the production');
    return;
  }

  // ── THE SCENE'S SCOPE (OS1a R5, R6): the graphics this link holds are the scene's, at boot and at
  // every publish it takes; `inScope` is what every command, report and bank asks. On the ordinary
  // link it is always true and the payload is the one the server holds. ──
  let sceneKeys = new Set<string>();
  /** Every graphic of the production, as the last payload read named them: a graphic outside
   *  this set is one the link has not heard of yet, so it is held and read, never skipped. */
  let productionKeys = new Set<string>();
  let sceneKnown = false;
  /** The scene's name as the payload gives it: what this link is called on the operator's panel
   *  when its URL names it nothing else (OS3 M6). */
  let sceneName: string | undefined;
  /** The font files of the graphics left out, by path (./sceneScope.ts `faces`). */
  let sceneFaces = new Map<string, string>();
  /** The production look's files, by path (./sceneScope.ts `keepLookFiles`). */
  const lookFiles = new Map<string, string>();
  const scoped = (whole: OutputPayload): OutputPayload => {
    keepLookFiles(lookFiles, whole);
    if (scene === null) return whole;
    productionKeys = new Set(whole.graphics.map((g) => g.key));
    const scope = scopePayload(whole, scene);
    sceneKeys = scope.keys;
    sceneKnown = scope.known;
    sceneFaces = scope.faces;
    const named = whole.scenes?.find((s) => s.id === scene)?.name;
    sceneName = named === undefined ? undefined : sceneLinkName(named);
    dbg('scene', sceneKnown ? `${scene}: ${[...sceneKeys].join(', ') || 'no graphics'}` : `${scene} is not a scene of this production`);
    return scope.payload;
  };
  const inScope = (graphic: string): boolean => scene === null || sceneKeys.has(graphic);
  /** Another scene's graphic, as far as this link knows: read past here. */
  const elsewhere = (graphic: string): boolean => scene !== null && !sceneKeys.has(graphic) && productionKeys.has(graphic);
  const payload = scoped(resolved.output);
  // The whole production's payload is not kept: a closure over `resolved` lives as long as the page,
  // and the other scenes' graphics are megabytes this link never builds.
  if (scene !== null) resolved.output = payload;
  /** Where OBS has this browser source (R8), from its own events; unknown until the first. */
  // OBS's events folded, and reported through Presence (./sceneScope.ts `createObsReport`): where
  // OBS has the source goes out at once (./obsRoad.ts), the walk-through's scenes in their turn.
  // `presence` is joined below, before any listener that feeds this.
  /** An operator page from before the broadcast is open: it reads positions from Presence alone. */
  let deafOperator = false;
  const obsRoad = createObsRoad({
    send: () => {
      const obs = obsState(obsReport.where());
      if (scene === null || !obs) return Promise.resolve('failed' as const);
      return controlOutputScene(outputSlug, { id: liveInstanceId(), scene: scene.slice(0, 80), obs, l: bootMark, n: obsReport.changes() });
    },
    touch: (urgent) => presence.touch(urgent),
    heardByAll: () => !deafOperator,
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  });
  const obsReport = createObsReport({
    now: () => Date.now(),
    touch: (urgent) => (urgent ? obsRoad.changed() : presence.touch()),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    onHeard: (w) => dbg('obs', `${obsState(w) ?? 'unknown'}${w.last !== undefined ? ` · last on program in ${w.last}` : ''}`),
  });
  /** What the Presence entry says of this scene link (R8). */
  const sceneReport = (id: string): SceneReport => {
    const obsWhere = obsReport.where();
    const obs = obsState(obsWhere);
    return {
      id: id.slice(0, 80),
      known: sceneKnown,
      ...(obs ? { obs } : {}),
      ...(obsWhere.last !== undefined ? { last: obsWhere.last } : {}),
      ...(obsWhere.seen?.length ? { seen: obsWhere.seen } : {}),
      k: sceneScopeDigest(sceneKeys),
      l: bootMark,
      n: obsReport.changes(),
    };
  };
  const soundBudget = createSoundBudget();
  let programAudioVersion = payload.ver?.h ?? '';
  const audio = (payload: OutputPayload) => ({ soundBudget, loadSound: publishedSoundLoader(outputSlug,payload.ver?.h ?? '') });
  /** Per graphic, the digest of the design its place was sent for: a design that takes over later
   *  under the same place does not change it. */
  const placedOn = new Map<string, string>();
  /** Per graphic and design digest, its cues as published with that design: the boxes a place made
   *  for another design resolves against (control/cueAdjust.ts `placeOnDesign`). */
  const boxed = new Map<string, Record<string, OutputPayload['cues']>>();
  // SHOWN AGAIN (#4619): the log is read at once, and what was sent before runs as if it had come in
  // time (./lateness.ts), so nothing taken off meanwhile plays its exit on air.
  const lateness = createLateness(document.visibilityState !== 'hidden');
  let readLog: (() => void) | null = null;
  document.addEventListener('visibilitychange', () => {
    const shown = document.visibilityState !== 'hidden';
    lateness.visible(shown);
    if (shown) readLog?.();
  });
  const stage = createOutputStage(document.body, payload, {
    ografReplaced,
    onPlaced: (graphic, look) => void placedOn.set(graphic, look.from?.design || swapper.design(graphic)),
    design: (graphic) => swapper.design(graphic),
    placeOn: (graphic, look, values) => {
      const design = swapper.design(graphic);
      const clocks = clockFieldsOf(clockSpecs.get(graphic), speakingClocks.get(graphic), declaredClocks.get(graphic));
      return placeOnDesign(look, design, Object.keys(values).length > 0 ? values : (heldData(graphic) ?? {}), boxed.get(graphic)?.[design] ?? [], clocks);
    },
    // A scene link draws every Take settled (OS1a R9): no entrance frame on OBS preview or program.
    ...(scene !== null ? { settled: true } : {}),
    // A face the production ships with a graphic of another scene, and the look's own files.
    faceAsset: (src: string) => sceneFaces.get(src) ?? lookFiles.get(src) ?? null,
    sound: 'program',
    soundBudget,
    loadSound: asset => publishedSoundLoader(outputSlug, programAudioVersion)(asset),
    // An imported OGraf package is served by the server under a sealed base (E3.2a), asked for with
    // this output's capability and the version that holds it.
    // A package added by a later publication is asked for with that publication's version (`add`).
    ografBase: (spec, version) => (spec.ograf ? publishedOgrafBase(outputSlug, version ?? programAudioVersion)(spec.ograf.revision) : Promise.resolve(null)),
  });
  dbg('graphics', stage.graphics.join(', '));

  // ── READY (control/readiness.ts; docs/work-specs/playout-ready/spec.md R1, R6, R7): this output
  // decides for itself how many of its graphics are prepared and what fails, in the same code on
  // every host, and says so in its Presence entry. Each graphic is checked once its document has
  // loaded AND the boot recovery below has run: the warm pass (one off-air `update` with the
  // graphic's first cue values) is only for a graphic nothing has touched since boot - one on air,
  // or rebuilt from its report, already holds its own values and must keep them. Registered before
  // any await, so no document can load unobserved. ──
  let heldVersion: HeldVersion | null = payload.ver ? { n: payload.ver.n, h: payload.ver.h } : null;
  const checks = new Map<string, GraphicCheck>();
  /** Graphics a command or the recovery has reached since boot: never warmed. */
  const touched = new Set<string>();
  const firstCue = new Map<string, Record<string, string>>();
  /** Each graphic's first cue values in `cues`: what a graphic nothing has touched is warmed with. */
  const learnCues = (cues: typeof payload.cues) => {
    firstCue.clear();
    for (const cue of cues) if (!firstCue.has(cue.graphic)) firstCue.set(cue.graphic, cue.values);
  };
  learnCues(payload.cues);
  let catchingUp = false;
  /** A newer version being prepared beside this one (Prepare for Live, ./prepare.ts). */
  let chg: ChangePrep | undefined;
  /** The answer to the last command path ping this page received (migration 0072, R9). Always in
   *  the entry, empty until a ping arrives: an entry without it is an output that cannot answer. */
  let ack: PingAck = { id: '' };
  let markRecovered: () => void = () => {};
  const recovered = new Promise<void>((resolve) => {
    markRecovered = resolve;
  });
  /** Typed data, graphic by graphic (model/ografTyped.ts `typedOutputGate`). `held`: graphics a
   *  command carrying an envelope this build cannot read reached (E1.1), with the reason, shown in
   *  the graphic's READY line; until a native `update` gives the graphic its data again, nothing but
   *  a `stop` reaches it, since a Take's `play` after its refused `update` would air the previous
   *  cue's values. `airing`: graphics whose data on air is an envelope's (E1.2a). */
  const typed = { held: new Map<string, string>(), airing: new Set<string>() };
  const typedRefused = typed.held;
  /** The values each graphic airing typed data holds, as they were sent: what a frame that replaces
   *  it (the swapper below) is given in place of the native values a report banks. */
  const typedData = new Map<string, Record<string, unknown>>();
  /** …and the envelope that carried them, as it came: what a report banks as the graphic's typed
   *  baseline (E1.2b, control/outputRecovery.ts `reportedTyped`). */
  const typedEnvelope = new Map<string, unknown>();
  /** Per graphic, the steps since its entrance (`stepsAfter`): what a graphic with no pose is
   *  stepped back to on a reboot. */
  const stepsSince = new Map<string, number>();
  /** What a graphic holds now: its typed values while it airs them, else its native ones. The
   *  frame's update is JSON either way. */
  const heldData = (graphic: string): Record<string, string> | null =>
    (typed.airing.has(graphic) ? (typedData.get(graphic) as Record<string, string> | undefined) : mergedData.get(graphic)) ?? null;
  const withRefusals = (): ReadonlyMap<string, GraphicCheck> => {
    if (typedRefused.size === 0) return checks;
    const merged = new Map(checks);
    for (const [graphic, error] of typedRefused) {
      merged.set(graphic, { ...(checks.get(graphic) ?? { silent: false, fontsFailed: [], fontsLoading: [], imagesBroken: [] }), done: true, error });
    }
    return merged;
  };
  /** The imported OGraf packages this output holds (E3.2a): READY counts them beside the composed
   *  graphics, each prepared once its `load()` answered, or failed in its own words. */
  const packages = new Set(payload.graphics.filter((g) => g.ograf).map((g) => g.key));
  const readiness = () =>
    outputReadiness({ graphics: [...stage.graphics, ...packages], checks: withRefusals(), held: stage.held, version: heldVersion, catchingUp, chg, ...(scene !== null && !sceneKnown ? { unknownScene: scene } : {}) });
  // `presence` is joined below; nothing here runs before it exists.
  const readyChanged = () => {
    // Worded only where it is shown: a playout box's main thread is the one that must not miss frames.
    if (debugEl) dbg('ready', outputStateWords(readiness()));
    prepHold.say();
  };
  stage.onSound(graphic => {
    const previous = checks.get(graphic);
    if (!previous) return;
    checks.set(graphic,{ ...previous, audio: stage.sounds.get(graphic) });
    readyChanged();
  });
  /** Graphics whose document has loaded (or been released on a fallback face). */
  const released = new Set<string>();
  /** Per graphic, how many times a new body has taken over (./swap.ts): a check of the frame it
   *  replaced that answers afterwards is about a frame that is gone. */
  const bodies = new Map<string, number>();
  stage.onLoaded((graphic) => {
    released.add(graphic);
    const body = bodies.get(graphic) ?? 0;
    void recovered.then(async () => {
      const data = touched.has(graphic) ? null : (firstCue.get(graphic) ?? null);
      const answer = await stage.warm(graphic, data);
      if ((bodies.get(graphic) ?? 0) !== body) return;
      checks.set(graphic, {
        done: true,
        error: stage.errors.get(graphic) ?? answer?.scriptError ?? (answer?.error === answer?.sounds?.error ? null : answer?.error) ?? null,
        audio: answer?.sounds,
        silent: answer === null,
        fontsFailed: answer?.fonts.failed ?? [],
        fontsLoading: answer?.fonts.loading ?? [],
        imagesBroken: answer?.images.broken ?? [],
      });
      readyChanged();
    });
  });
  /** A document that never loads and never says why (a script that never returns) must not read
   *  as preparing for ever: after this long it is not prepared, and if it loads later its check
   *  replaces that. §5.2 measured 1.4 to 3 s from open to ready. Only a document that has not
   *  loaded: one that has is waiting for the recovery or its warm answer, which has its own limit
   *  (stage.ts WARM_ANSWER_MS). */
  const NEVER_LOADED_MS = FRAME_LOAD_MS;
  const giveUpOnLoad = (graphics: readonly string[]) =>
    setTimeout(() => {
      let changed = false;
      for (const graphic of graphics) {
        if (checks.has(graphic) || released.has(graphic) || stage.graphics.indexOf(graphic) < 0) continue;
        checks.set(graphic, { done: true, error: stage.errors.get(graphic) ?? null, silent: true, fontsFailed: [], fontsLoading: [], imagesBroken: [] });
        changed = true;
      }
      if (changed) readyChanged();
    }, NEVER_LOADED_MS);
  giveUpOnLoad(stage.graphics.slice());
  // A graphic a font kept waiting past the cap airs on a fallback face (stage.ts `held`).
  stage.onHeld(() => {
    dbg('fonts', heldLine(stage.held) ?? '');
    readyChanged();
  });
  dbg('ready', outputStateWords(readiness()));

  // ── THE LIVE PATH, SEEN (control/livePath.ts): who this renderer is, how commands reach it, and
  // the Presence entry the operator pages build their health line from. Report-only: nothing
  // here changes what airs, and a server without the live topic (migration 0068) refuses only
  // the Presence join. The protocol is the one this renderer follows on, which the resolve decided
  // (seqMode, below): 2 on the numbered log, LIVE_PROTOCOL (1, by row id) otherwise. ──
  const seqMode = resolved.seq && !resolved.seq.legacy ? resolved.seq : null;
  const identity = { id: liveInstanceId(), build: LIVE_BUILD, protocol: seqMode ? 2 : LIVE_PROTOCOL };
  dbg('engine', hostEngine());
  dbg('identity', `${identity.id} · build ${identity.build} · protocol ${identity.protocol}`);
  let logJoined: boolean | null = null;
  let cmdJoined: boolean | null = null;
  let presenceStatus: LivePresenceStatus = 'joining';
  const live = createLiveStats({
    onChange: () => {
      // Built only where it is shown: the summary sorts its samples, and a playout box's main
      // thread is the one that must not miss frames.
      if (debug) dbg('live', describeLiveSummary(live.summary()));
      presence.touch();
    },
  });
  /** A development build only: `&oldbuild=1` makes this output behave as one built before automatic
   *  updates (no `au`, no own version check), so a spec can walk E2's transition. */
  const OLD_BUILD_FOR_SPECS = (import.meta.env.DEV || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__)) && new URLSearchParams(window.location.search).get('oldbuild') === '1';
  /** A development, e2e or measure build only: `&wholeread=1` makes this output read every version
   *  whole, as an output built before live-publishing phase 7 does, so its downloads can be reported. */
  const PARTS_OFF_FOR_SPECS = (import.meta.env.DEV || import.meta.env.VITE_MEASURE_HOOKS === '1' || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__)) && new URLSearchParams(window.location.search).get('wholeread') === '1';
  const entry = (): LiveEntry =>
    liveEntry('output', 'output', { log: logJoined, cmd: cmdJoined }, live.summary(), {
      name: outputName ?? sceneName,
      destinationId: readDestinationId(window.location.search),
      // What this output has run (live-publishing G2 section 1), on the numbered log only.
      // `b`: the boot mark from the first join, before any run (G2 section 4a, #2608).
      ready: seqMode ? { ...readiness(), run: listed(runNow()), lt: lateList(), b: bootMark } : { ...readiness(), b: bootMark },
      ack,
      proto: identity.protocol,
      // E1.2a: this output reads typed envelopes, so a page may send it one.
      typed: TYPED_READER,
      // Live-publishing G3 section 6: this output checks the published version itself.
      ...(OLD_BUILD_FOR_SPECS ? {} : { au: 1 }),
      ...(scene !== null ? { scene: sceneReport(scene) } : {}),
    });
  const presence = joinLivePresence({
    showId: resolved.id,
    entry,
    // Its first word says its graphics are ready, not that they are loading (#4419).
    ready: () => {
      const { n, of } = readiness();
      return n === of;
    },
    // PREPARE FOR LIVE's request rides the production page's own entry (R4): acted on once, in its
    // turn, and only ever onto what the server holds (./prepare.ts).
    onPeers: (peers) => {
      deafOperator = peers.some((peer) => peer.kind === 'operator' && !peer.pos);
      for (const peer of peers) if (peer.kind === 'operator' && peer.surface === 'production' && peer.prep) prepareFor(peer.prep);
    },
    onStatus: (status) => {
      presenceStatus = status;
      dbg(
        'presence',
        status === 'joined'
          ? 'announced on the live topic'
          : status === 'down'
            ? 'NOT JOINED - operator pages fall back to the heartbeat'
            : status,
      );
    },
  });
  // ── ONE CALL FOR A WHOLE PREPARATION (#5183; ./prepHold.ts). ──
  let readingForCheck = false;
  const prepHold = createPrepHold({
    // A graphic the swapper still builds is part of the preparation that asked for it.
    busy: () => readingForCheck || preparer.running() || chg?.s === 'preparing',
    touch: () => presence.touch(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  });
  // OBS'S OWN EVENTS (R8; docs/OBS_ON_A_REAL_HOST.md §3): where the browser source is, reported
  // only. Nothing here changes what airs: a scene graphic is drawn settled whether or not it shows.
  if (scene !== null) {
    const detail = (e: Event) => ((e as CustomEvent).detail ?? {}) as { visible?: unknown; active?: unknown; name?: unknown };
    window.addEventListener('obsSourceVisibleChanged', (e) => obsReport.heard({ type: 'visible', on: detail(e).visible === true }));
    window.addEventListener('obsSourceActiveChanged', (e) => obsReport.heard({ type: 'active', on: detail(e).active === true }));
    window.addEventListener('obsSceneChanged', (e) => {
      const name = detail(e).name;
      if (typeof name === 'string') obsReport.heard({ type: 'scene', name });
    });
  }
  /** For specs: what the entry says at every touch, the moment it can go out (G2 section 4a). A
   *  fact sampled once a frame cannot see a touch that comes before work lands in the same task. */
  const told: { p: number; w?: string | 0 }[] = [];
  if (import.meta.env.DEV || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__)) {
    const touch = presence.touch;
    presence.touch = (urgent?: boolean) => {
      const run = entry().ready?.run;
      if (run && told.length < 5_000) told.push({ p: run.p, w: run.w });
      touch(urgent);
    };
  }
  // For specs and for whoever opens the console on a playout box.
  (window as unknown as { __noacgLive?: unknown }).__noacgLive = {
    told: () => told,
    identity,
    engine: hostEngine,
    entry,
    summary: () => live.summary(),
    presence: () => presenceStatus,
    ready: readiness,
    // The same door the production page's request comes through, for specs.
    prepare: (prep: PrepRequest) => prepareFor(prep),
    // …and, in a development build only, the one a command comes through on the fast road, for
    // offline specs with no topic. A playout box's console must not write state the log never saw.
    command: import.meta.env.DEV || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__) ? (graphic: string, msg: ControlEventRow['msg']) => applyCommand(graphic, msg, undefined) : undefined,
    ack: () => ack,
    // The values each graphic's document was last handed, for specs (live-publishing G2 R4).
    handed: (graphic: string) => stage.handed.get(graphic) ?? null,
  };
  // ── PREPARE A NEWER VERSION (./prepare.ts; R3): the changes are built beside the running
  // graphics and checked, and this page reloads onto the new version only when nothing is on air
  // here. Nothing starts before the boot recovery has run: until then this page does not know what
  // is on air. ──
  /** Per graphic, whether the log's own head says it is on air (protocol 2): filled by the boot's
   *  tail answer and every head the follower hands on. */
  const headOn = new Map<string, boolean>();
  /** A head has been heard in this epoch: until then headOn says nothing, not "nothing on air". */
  let headHeard = false;
  /** …and the cue the head says each graphic last took (a cue id, or null). */
  const headCue = new Map<string, unknown>();
  const noteHead = (graphics: Record<string, { on?: boolean; cue?: string | null }> | undefined) => {
    if (!graphics) return;
    headHeard = true;
    for (const graphic of Object.keys(graphics)) {
      headOn.set(graphic, graphics[graphic].on === true);
      headCue.set(graphic, graphics[graphic].cue);
    }
  };
  /**
   * CARRIED (#4859; control/outputRecovery.ts `carriedState`): what this renderer had on air, or a Take
   * it still held, when its production was unpublished and published again. The new log starts with
   * nothing on air, so until it brings a Take, a snap or an Out of the graphic, no report says it is on
   * air: one that did would put it on every other output at its next start. The picture here stays, and
   * for this page's own swaps and reloads it is on air while it shows, when that was known (true).
   */
  const carried = new Map<string, boolean>();
  /** Graphics a play, snap or stop has reached since boot: for them `liveGraphics` is this
   *  renderer's own truth about what it shows. */
  const commanded = new Set<string>();
  /** Is `graphic` on air here? What this renderer last applied to it; for a graphic no command has
   *  reached since boot, the log's head (protocol 2, once heard), else whether the boot put it up,
   *  which leans towards "on air" (a report's machine state counts), and so towards waiting. */
  // A graphic outside a scene link's scope is never on air there (OS1a R6): it leaves at the publish
  // that took it out, and holds neither a swap nor a reload, whose Out this link reads past.
  const onAirHere = (graphic: string): boolean =>
    inScope(graphic) && ((carried.get(graphic) === true && liveGraphics.has(graphic)) || (!commanded.has(graphic) && seqMode && headHeard ? headOn.get(graphic) === true : liveGraphics.has(graphic)));
  const airCount = () => {
    let n = 0;
    for (const graphic of stage.graphics) if (onAirHere(graphic)) n += 1;
    // An imported OGraf package on air holds a reload as any graphic does (E3.2a).
    for (const graphic of stage.ografOutcomes.keys()) if (onAirHere(graphic)) n += 1;
    return n;
  };
  /** Each graphic's first cue values in `cues`, or null. */
  const firstCueOf = (cues: typeof payload.cues, graphic: string) => cues.find((c) => c.graphic === graphic)?.values ?? null;
  // Copied out of the boot payload, so no closure that lives as long as this page keeps the payload
  // itself: after its graphics take newer bodies, its bodies and assets are dead weight.
  const bootDigests: Record<string, string> = {};
  for (const key of stage.graphics) bootDigests[key] = payload.ver?.g[key] ?? '';
  // An imported OGraf package is held too, though it has no composed frame (E3.2a): a publish that
  // changes it is then a change READY reports ("when the output reloads"), not a new graphic.
  for (const spec of payload.graphics) if (spec.ograf) bootDigests[spec.key] = payload.ver?.g[spec.key] ?? '';
  // ── PER-GRAPHIC REPLACEMENT (./swap.ts; docs/work-specs/per-graphic-replacement/spec.md): a
  // publish's changes are built beside the running graphics and each takes over its graphic as
  // soon as that graphic is off air here, without a reload and without touching any other. ──
  const swapper = createSwapper({
    stage,
    held: bootDigests,
    // A graphic that left this link's scene leaves at once, on air or not (OS1a R6, `onAirHere`): a
    // scene graphic is always on, so waiting for its Out would keep it in the wrong scene. A held
    // graphic shows nothing here: its removal is not kept waiting by a Take that never aired.
    onAir: (graphic) => !holds.has(graphic) && onAirHere(graphic),
    data: (graphic) => heldData(graphic),
    warmData: (graphic, next) => (touched.has(graphic) ? heldData(graphic) : firstCueOf(next.cues, graphic)),
    loadSound: (next) => audio(next).loadSound,
    onSwapped: (graphic, spec, check) => {
      bodies.set(graphic, (bodies.get(graphic) ?? 0) + 1);
      checks.set(graphic, check);
      released.add(graphic);
      learnClocks(spec);
      if (failures.has(graphic)) standsIn.delete(graphic); // as `fail` says
      // A held Take whose frame a prepared, loaded one replaced: that frame runs it now (no
      // onLoaded follows an adopted frame). Released as before, so what airs does not change.
      const heldNow = holds.has(graphic) && ready(graphic);
      if (holds.has(graphic) && ready(graphic)) releaseHold(graphic);
      // The adopted frame replaces one the boot hid or waited for: unless the release just hid it
      // as late (it then counts when that flag lifts), it is not hidden by the old frame's flag,
      // so what it shows counts once the stage is on air (G2 section 4). The flag itself stays as
      // on main; only the counting reads past it (`hiddenHere`).
      if (!heldNow && bootHidden.has(graphic)) flagWithoutFrame.add(graphic);
      loadedAfterAll(graphic);
      if (bootRevealed && !bootOffAir && !hiddenHere(graphic)) backOnAir(graphic);
      readyChanged();
    },
    onAdded: (spec, next) => {
      // Warmed, once its document loads, with its own first cue (the onLoaded pass above).
      const cue = firstCueOf(next.cues, spec.key);
      if (cue) firstCue.set(spec.key, cue);
      // A package counts as preparing from here, not from its first word.
      if (spec.ograf) packages.add(spec.key);
      learnClocks(spec);
      giveUpOnLoad([spec.key]);
      readyChanged();
    },
    onRemoved: (graphic) => {
      // A deletion (G2 section 3, R6): what waited for it settles, with no failure.
      settleHold(graphic);
      failures.delete(graphic);
      packages.delete(graphic);
      // Nothing of it is on air to wait for (G2 section 4). Its boot flag stays as on main (it
      // decides how a later Take of the same key airs); the counting reads past it (`hiddenHere`).
      offAirFrom.delete(graphic);
      bootUnloaded.delete(graphic);
      if (bootHidden.has(graphic)) flagWithoutFrame.add(graphic);
      for (const map of [checks, mergedData, typedData, typedEnvelope, stepsSince, clockSpecs, speakingClocks, declaredClocks, machines, standsIn, lastReported, bankedAt, sinceBank, firstCue, bodies, placedOn, boxed, carried] as Map<string, unknown>[]) map.delete(graphic);
      for (const set of [released, touched, liveGraphics, commanded, forcedReports, changedReports]) set.delete(graphic);
      clearTimeout(reportTimers.get(graphic));
      reportTimers.delete(graphic);
      resend.forget(graphic);
      readyChanged();
    },
    changed: () => preparer.refresh(),
    // R20 (G3, owner decision Q1): a new frame waits while a Take for another graphic waits to run
    // here (a hold, G2 section 3); the Take's own graphic still loads first through the demand.
    quiet: (graphic) =>
      new Promise<void>((resolve) => {
        const check = () => {
          const waiting = Array.from(holds.keys()).some((held) => held !== graphic);
          if (!waiting) resolve();
          // A Map scan every 200 ms while a Take waits (at most 20 s): a frame that starts a little
          // later costs nothing; the scan costs less than one command.
          else setTimeout(check, 200);
        };
        check();
      }),
  });
  /** Whether this page's own URL now serves another build of the renderer. */
  const servedNewBuild = async (): Promise<boolean> =>
    SERVED_SCRIPTS.length > 0 &&
    within(
      PROBE_MS,
      async (signal) => {
        const page = await fetch(window.location.href, { cache: 'no-store', signal });
        if (!page.ok) return false;
        const html = await page.text();
        return SERVED_SCRIPTS.some((src) => html.indexOf(`src="${src}"`) < 0);
      },
      false,
    );
  /** Keep `next`'s cues for each graphic's design in it, beside those of the design it runs now. */
  const learnBoxes = (next: Pick<OutputPayload, 'cues' | 'ver'>, only?: string) => {
    for (const [graphic, digest] of Object.entries(next.ver?.g ?? {})) {
      // A graphic added on its own leaves the others the designs they run and have waiting.
      if (only !== undefined && graphic !== only) continue;
      const runs = swapper.design(graphic);
      const kept = boxed.get(graphic)?.[runs];
      boxed.set(graphic, { ...(kept ? { [runs]: kept } : {}), [digest]: next.cues.filter((c) => c.graphic === graphic && c.adjust?.box?.exact) });
    }
  };
  learnBoxes(payload);
  const preparer = createPreparer({
    audio,
    held: payload.ver ?? null,
    resolution: payload.resolution,
    swapper: {
      ...swapper,
      apply: (next, progress) => {
        learnBoxes(next);
        // The logo a graphic was taken with before this version brought its file.
        stage.restyle();
        return swapper.apply(next, progress);
      },
    },
    // Only ever handed a payload of this page's own resolution (./prepare.ts reloads for another).
    adopt: next => {
      if (!next.ver) return false;
      programAudioVersion = next.ver.h;
      heldVersion = { n: next.ver.n, h: next.ver.h };
      learnCues(next.cues);
      prepHold.say();
      return true;
    },
    resolve: async (prep) => {
      await recovered;
      // The payload a demand just read, when it is the version asked for: read once, not twice.
      const fresh = demanded;
      // Its number too: a scene move publishes the same graphics (same `h`) with other scenes.
      if (fresh && fresh.ver && prep && fresh.ver.h === prep.h && fresh.ver.n === prep.n) {
        demanded = null;
        return fresh;
      }
      // Parsed off the main thread where it can be (./payloadReader.ts, G3 section 5): the published
      // copy is megabytes, and commands keep running meanwhile. Otherwise read here, as before.
      const cfg = loadBackendConfig();
      // In parts first (live-publishing G4 section 5): the head, then only what this page lacks. No
      // current head, or parts missing twice, reads the whole copy as before; a quiet cloud reads here.
      const off = cfg.url && cfg.anonKey ? await readPublishedViaWorker(cfg.url, cfg.anonKey, outputSlug, !OLD_BUILD_FOR_SPECS && !PARTS_OFF_FOR_SPECS) : undefined;
      let whole: OutputPayload | null;
      if (off !== undefined) whole = readOutputPayload(off);
      else {
        const answer = await untilAnswered(() => controlOutputResolve(outputSlug), { limit: 3 });
        whole = answer.ok && answer.value ? answer.value.output : null;
      }
      if (!whole) return null;
      // The scene's graphics only (R5): the swapper adds and removes by the keys it is handed.
      const knew = sceneKnown;
      const next = scoped(whole);
      if (sceneKnown !== knew) readyChanged();
      return next;
    },
    onAir: airCount,
    // Bounded like the reload's probe: Prepare for Live waits on it (./reload.ts).
    newBuild: () => servedNewBuild(),
    recheck: async () => {
      for (const graphic of stage.graphics) {
        const held = checks.get(graphic);
        if (!held || !released.has(graphic)) continue;
        const answer = await stage.warm(graphic, null);
        if (answer) checks.set(graphic, { ...held, error: stage.errors.get(graphic) ?? answer.scriptError ?? (answer.error === answer.sounds?.error ? null : answer.error), audio: answer.sounds, fontsFailed: answer.fonts.failed, fontsLoading: answer.fonts.loading, imagesBroken: answer.images.broken });
      }
      readyChanged();
    },
    report: (next) => {
      chg = next;
      readyChanged();
      prepHold.settle();
    },
    ended: () => prepHold.settle(),
    // A Take can land while the probe is out: air is read again after it (./reload.ts).
    reload: () => reloadWhenClear({ probe: pageServed, onAir: airCount, reload: reloadPage }),
  });
  // ── THE OUTPUT'S OWN CHECK OF THE PUBLISHED VERSION (live-publishing G3 section 6): after the boot
  // recovery, every 30 s, on a rejoin and when the browser is back online, with no page needed. ──
  let versionCheck: VersionCheck | null = null;
  const publishedVersion = async (): Promise<{ ver: { n: number; h: string } | null } | 'absent' | null> => {
    const answer = await controlOutputVersion(outputSlug);
    if (answer === 'absent') return 'absent';
    if (!answer.ok) return null;
    const ver = answer.value ? answer.value.ver : null;
    return { ver: ver ? { n: ver.n, h: ver.h } : null };
  };
  /** Every request to prepare a version comes through here, whoever asks. */
  const prepareFor = (prep: PrepRequest) => {
    if (preparer.knows(prep.id)) return;
    prepHold.start(ack.id !== prep.id);
    preparer.request(prep);
    // One that waits for its turn keeps nothing back.
    prepHold.settle();
  };
  /** A production page's command path check starts the preparation it belongs to, under the same id:
   *  the check arrives like a Take, the page's Presence entry up to 10 s later. The version comes
   *  from the server, never from the check. */
  const prepareForCheck = (id: string) => {
    if (OLD_BUILD_FOR_SPECS || readingForCheck || preparer.knows(id)) return;
    readingForCheck = true;
    prepHold.start();
    void publishedVersion()
      .catch(() => null)
      .then((answer) => {
        readingForCheck = false;
        if (answer && answer !== 'absent' && answer.ver) prepareFor({ id, ...answer.ver });
        prepHold.settle();
      });
  };
  /** The check-in's pace (./checkin.ts): set once the beats start, at the end of the boot. */
  let pace: CheckinPace | null = null;
  /** A command the live follow delivered before the pace existed: it starts from then. */
  let heardEarly = 0;
  /** A row the live follow delivered (either road, either log), heard after it is applied: a
   *  command wakes a parked output. History (the boot catch-up, a boot gap's read-past rows) does
   *  not count. The version check keeps its 30 s: a publish with no production page open reaches
   *  an output only through it, and a Take right after must air the new version. */
  const heard = (t: unknown) => {
    if (!wakesOutput(t)) return;
    if (pace) pace.commanded();
    else heardEarly = Date.now();
  };
  void recovered.then(() => {
    if (OLD_BUILD_FOR_SPECS) return;
    versionCheck = createVersionCheck({
      setTimer: (ms, run) => {
        const t = setTimeout(run, ms);
        return () => clearTimeout(t);
      },
      probe: publishedVersion,
      current: () => preparer.version(),
      request: (ver) => prepareFor({ id: `v${ver.n}-${ver.h}-${Date.now()}`, n: ver.n, h: ver.h }),
    });
  });
  window.addEventListener('online', () => {
    if (versionCheck) versionCheck.poke();
  });
  // A new build of this renderer, asked every 5 minutes so a later change needs no page either: taken
  // by a reload only when nothing is on air and no command has reached this output for 60 s, through
  // the same door a requested reload uses (its URL must answer).
  setInterval(() => {
    if (airCount() > 0 || Date.now() - lastCommandAt < 60_000) return;
    void servedNewBuild().then((fresh) => {
      if (fresh && airCount() === 0 && Date.now() - lastCommandAt >= 60_000) void reloadWhenClear({ probe: pageServed, onAir: airCount, reload: reloadPage });
    }, () => {});
  }, 5 * 60_000);
  /** Rows a tail read returned, each with its read: the follow hands them to `onRow` like any other,
   *  and this is how that callback tells them from rows the log topic delivered. A read counts as a
   *  refill once, and only if a row of it was new here: the poll and every rejoin re-read a window
   *  behind the cursor (logFollow.ts), which mostly returns rows already applied. */
  const fromTail = new WeakMap<ControlEventRow, { counted: boolean }>();

  /**
   * HOW MANY ENTRANCES THIS RENDERER HAS PLAYED, published on the body as `data-plays`.
   *
   * The same attribute `PayloadStage` publishes for the app's monitors, for the same reason and
   * on the surface that matters most: a DUPLICATE command is the one renderer fault that leaves
   * no trace. Replaying `play` on a graphic already up re-runs an animation and settles on
   * exactly the picture that was already there, so air after the bug is pixel-identical to air
   * without it. With a verb now travelling two roads (broadcast and durable log), "did that press
   * arrive once?" is a question only a count can answer, and this is the renderer's own answer to
   * it (e2e/configured/playout-both-roads.spec.ts).
   *
   * It renders nothing - an attribute is not a picture - so the rule that nothing but graphics
   * ever reaches air is untouched, and it costs one integer whether anybody is reading it or not.
   */
  let plays = 0;
  document.body.setAttribute('data-plays', '0');
  const countPlay = () => document.body.setAttribute('data-plays', String((plays += 1)));
  /** The exits it has applied, as `data-stops`, for the same reason: a scene's Ready is counted in
   *  plays AND stops (docs/work-specs/obs-scene-operations/spec.md AC-8). */
  let stops = 0;
  document.body.setAttribute('data-stops', '0');
  const countStop = () => document.body.setAttribute('data-stops', String((stops += 1)));

  // ── Recovery baselines (0033): each live entry records the log row the renderer had applied
  // when it wrote that report, so the boot follows from the OLDEST baseline and skips, per
  // graphic, what its own snapshot already contains. Nothing reported at all means the START of
  // the log, never its head — the head would count commands nobody has ever rendered as already
  // on air. The whole rule, and why, is `control/outputRecovery.ts`; it lives out there so an
  // offline spec can drive it. ──
  //
  // PROTOCOL 2 (migration 0071) reads the same rule in the per-production SEQUENCE, unless this
  // production still holds rows written before the migration that this renderer would need
  // (`legacy`): those carry no number, so it follows by id for this whole session, exactly as
  // before, and its reports move the baselines past them. `lastAppliedId` stays the highest id
  // applied either way: it is the baseline an older renderer or page reads from a report.
  let followEpoch = seqMode?.epoch ?? null;
  dbg('protocol', seqMode ? 'numbered log (proto 2)' : resolved.seq ? 'row id (proto 1: older rows need it)' : 'row id (proto 1)');
  // An imported OGraf package is recovered from its report and the log after it as every graphic is
  // (E3.2b; Codex P1 on #1780): its bank counts, so a newer NoaCG graphic's bank cannot carry the
  // catch-up past the package's own rows.
  const bootPackages = [...packages];
  const recoverable = [...stage.graphics, ...bootPackages];
  if (seqMode) resolved.live = reportsOfLog(resolved.live, followEpoch);
  const byId = planOutputRecovery(recoverable, resolved.live);
  const { followFrom, snapshotAt } = seqMode ? planOutputRecovery(recoverable, seqBaselines(resolved.live)) : byId;
  let lastAppliedId = byId.followFrom;
  let lastAppliedSeq = seqMode ? followFrom : 0;
  /** Where a row sits in the log this renderer follows. */
  const position = (row: ControlEventRow) => (seqMode ? (row.seq ?? 0) : row.id);

  // ── Applied-truth bookkeeping (the panel event-log pattern, parent-side): the sandbox has
  // no DOM to harvest across, so the renderer reports what it FORWARDED — update data merged
  // per graphic, event payloads merged optimistically (the same rule the standalone panel's
  // log applies), machine state from the documents' own replies. Reports fire ONLY for
  // forwarded renderer commands and observed state changes — never for the log's status rows,
  // because control_output_report itself inserts a {t:'live'} status row, and reporting on it
  // would make the renderer feed its own subscription forever. ──
  const mergedData = new Map<string, Record<string, string>>();
  const lastReported = new Map<string, string>();
  const reportTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Reports due even if nothing about the graphic changed (a re-bank, a republish; below). */
  const forcedReports = new Set<string>();
  /** Reports due because something about the graphic changed. */
  const changedReports = new Set<string>();
  /**
   * A FORCED REPORT IS NEVER URGENT, so it waits a random 1 to 21 s. Every renderer of a production
   * applies the same rows, so after a republish, or a boot on baselines a busy feed has left behind,
   * every renderer would report every graphic in the same second, and those rows used to count
   * toward the production's 50-commands-in-5-s cap and refuse the operator's Takes (review 3
   * client:F2). Spread, and dropped when another renderer banks the graphic first (`apply`), a
   * production's re-banks become a trickle. A change still reports in 800 ms, as it always did.
   */
  const FORCED_SPREAD_MS = 20_000;
  /** Per graphic, when its oldest unreported change was: a report waits at most REPORT_MAX_WAIT_MS
   *  after it, so a stream of changes (a feed, a clock) never starves it (G2 section 1). */
  const firstUnreported = new Map<string, number>();
  const REPORT_MAX_WAIT_MS = 2_000;
  /** One graphic's report, from what the page holds now. `again`: the one before was not stored, so
   *  it goes out though nothing changed. False when nothing went out. */
  const writeReport = (graphic: string, again = false): boolean => {
    // ONLY A GRAPHIC THAT RAN EVERYTHING IT WAS SENT REPORTS (G2 section 2, R2): one held,
    // failed, waiting in the stage, not hosted or not loaded writes nothing, so no bank passes
    // work this output has not run. Asked at the moment of writing.
    if (seqMode && !reportable(graphic)) {
      forcedReports.delete(graphic);
      return false;
    }
    // A HELD GRAPHIC NEVER REPORTS (E1.1, `typedRefused`): its bank stays before the refused
    // command, so a reboot replays that command and is held again, rather than recovering
    // the previous cue's values from a baseline past it. Asked at the moment of writing, so
    // a report scheduled before the hold banks nothing either.
    if (typedRefused.has(graphic)) {
      forcedReports.delete(graphic);
      return false;
    }
    // A graphic AIRING TYPED DATA banks the envelope it last applied and its steps in `state`,
    // with no native data (E1.2b, control/outputRecovery.ts `reportedTyped`): a reboot rebuilds
    // it from them, and its bank moves on like any other graphic's.
    const airingTyped = typed.airing.has(graphic);
    const data = airingTyped ? {} : (mergedData.get(graphic) ?? {});
    // The place and size held applied ride the report's `state` (playout adjustments: stored
    // as sent, so no migration): what a boot restores, never newer preparation (rule 4).
    const machine = stage.states.get(graphic) ?? null;
    const look = stage.reported(graphic);
    // The design it was sent for goes with it, for a restart on a newer one (`replaced`).
    const design = look?.from ? placedOn.get(graphic) : '';
    const withLook = look ? { ...(machine ?? {}), appearance: look, ...(design ? { design } : {}) } : machine;
    // WITH NO POSE, THE STEPS SINCE ITS ENTRANCE ARE WHERE IT STANDS: a graphic with no state
    // machine (a hand-written template) reports them, native or typed, and a boot steps it back
    // there (`onWithoutPose`). An imported package answers for its own step (`ograf`).
    const steps = stepsSince.get(graphic);
    const stepped = !machine?.groups && steps !== undefined && !packages.has(graphic) ? { ...(withLook ?? {}), steps } : withLook;
    const typedState = airingTyped ? { ...(withLook ?? {}), typed: typedEnvelope.get(graphic), steps: stepsSince.get(graphic) ?? 0, on: liveGraphics.has(graphic) } : stepped;
    // AN IMPORTED OGRAF PACKAGE reports what its Graphic answered (E3.2a, control/ografOutcome.ts):
    // the instance, its last call and where it is. This is the output's word, the only one the
    // production page shows as confirmed.
    const ograf = stage.ografOutcomes.get(graphic);
    const withOgraf = ograf ? { ...(typedState ?? {}), ograf } : typedState;
    // WHAT THIS OUTPUT HAS RUN (G2 section 1): every page judges its light from it.
    const state = seqMode ? { ...(withOgraf ?? {}), run: runNow() } : withOgraf;
    // Up here since before a republish: what it holds, never that it is on air (#4859).
    const told = carried.has(graphic) ? carriedState(state) : state;
    // Byte-identical truth needs no second write (the 1 s state poll answers every second),
    // unless the write is due for its baseline.
    // The run report is left out of the comparison, so a graphic writes only when it changed or
    // ran something since its last report; never because another graphic moved the cursor.
    const key = JSON.stringify([data, withOgraf]);
    const forced = forcedReports.delete(graphic);
    const ran = unreportedRun.delete(graphic);
    if (!again && !forced && !ran && key === lastReported.get(graphic)) return false;
    lastReported.set(graphic, key);
    if (seqMode) {
      banked(graphic);
      resend.sent(graphic, lastAppliedSeq, controlOutputReportSeq(outputSlug, graphic, data, told, { seq: lastAppliedSeq, epoch: followEpoch, event: lastAppliedId }));
    } else void controlOutputReport(outputSlug, graphic, data, state, lastAppliedId);
    return true;
  };
  /** Reports that were not stored, written again (./reportResend.ts, #5338). On the numbered log only:
   *  a report on the older one does not say how far its output had run. */
  const resend = createReportResend({
    // A change on its way carries the report itself, and drops this one once it is written.
    write: (graphic) => !changedReports.has(graphic) && reportable(graphic) && writeReport(graphic, true),
    now: () => performance.now(),
    level: (lostAt) => logJoined === true && logRead !== null && (lostAt === null || logRead > lostAt),
  });
  /** When the last read that reached the end of the log was asked; null while one is out or the
   *  last one did not get there. */
  let logRead: number | null = null;
  const scheduleReport = (graphic: string, force = false, rebank = false) => {
    if (force) {
      forcedReports.add(graphic);
      // A change already on its way carries the bank with it.
      if (changedReports.has(graphic)) return;
    } else {
      changedReports.add(graphic);
      if (!firstUnreported.has(graphic)) firstUnreported.set(graphic, Date.now());
    }
    if (rebank) forcedReports.add(graphic);
    clearTimeout(reportTimers.get(graphic));
    const since = firstUnreported.get(graphic);
    const delay = force && !rebank ? 1_000 + Math.floor(Math.random() * FORCED_SPREAD_MS) : Math.max(0, Math.min(800, since === undefined ? 800 : since + REPORT_MAX_WAIT_MS - Date.now()));
    reportTimers.set(
      graphic,
      setTimeout(
        () => {
          reportTimers.delete(graphic);
          changedReports.delete(graphic);
          firstUnreported.delete(graphic);
          writeReport(graphic);
        },
        delay,
      ),
    );
  };
  /**
   * NO BASELINE GROWS OLD (protocol 2; review 2 recovery:F1). A boot follows from the OLDEST
   * graphic's baseline, and a report is written only when a graphic changes, so a graphic taken
   * once and left alone (a bug, a logo) would hold every later boot of every renderer at its Take,
   * and a long show's reboot would read the whole retained log before painting. So every graphic
   * that holds a report is reported again once REBANK_AFTER COMMAND rows have been applied past its
   * bank, changed or not: `lastAppliedSeq` is the contiguous cursor, so what it banks is a true
   * baseline, and a reboot reads about REBANK_AFTER rows at most on top of its own gap. Report rows
   * (`live`) do not count, or re-banks would feed themselves once renderers times graphics reached
   * the threshold; and ANY renderer's report of a graphic is its bank, so one renderer banks it.
   */
  const REBANK_AFTER = 500;
  /** Per graphic that holds a report: the seq of its bank, and the command rows applied since. */
  const bankedAt = new Map<string, number>(seqMode ? snapshotAt : []);
  const sinceBank = new Map<string, number>([...bankedAt.keys()].map((graphic) => [graphic, 0]));
  const banked = (graphic: string, at = lastAppliedSeq) => {
    bankedAt.set(graphic, at);
    sinceBank.set(graphic, 0);
  };
  stage.onState((graphic) => scheduleReport(graphic));
  /** The instance each package's READY check was taken from. */
  const checkedInstance = new Map<string, string | null>();
  stage.onOgraf((graphic) => {
    scheduleReport(graphic);
    const outcome = stage.ografOutcomes.get(graphic);
    try {
      // A package not mounted again yet keeps the instance it had, for its own mount to name.
      const mounted: Record<string, string> = {};
      for (const key of packages) if (ografReplaced[key] && !stage.ografOutcomes.has(key)) mounted[key] = ografReplaced[key];
      for (const [key, o] of stage.ografOutcomes) if (o.i !== null) mounted[key] = o.i;
      sessionStorage.setItem(instancesKey, JSON.stringify(mounted));
    } catch {
      // As above: nothing is named next time.
    }
    if (!outcome) {
      // Removed: it leaves READY with its instance.
      if (packages.delete(graphic)) checks.delete(graphic);
      readyChanged();
      return;
    }
    packages.add(graphic);
    // The first word decides its check (its load), and a later call never changes it. A new
    // instance (a re-cue's mount) is checked again by its own load (E3.2b).
    if (outcome.i !== checkedInstance.get(graphic) && checks.delete(graphic)) readyChanged();
    const check = checks.has(graphic) ? null : ografCheck(outcome);
    if (check) {
      checks.set(graphic, check);
      checkedInstance.set(graphic, outcome.i);
      readyChanged();
    }
  });

  // ── Which graphics are LIVE (played/snapped and not yet stopped): only those can change
  // state on a timer, so only those need the 1 s machine-state poll — an idle stacked
  // graphic's machine cannot move without a command, and the renderer's main thread is the
  // one that must not miss frames. ──
  const liveGraphics = new Set<string>();
  setInterval(() => { liveGraphics.forEach((g) => stage.requestState(g)); preparer.tick(); }, 1000);

  // ── THE MATCH CLOCK'S TIME ORIGIN (control/matchClockWire.ts). A clock is the one value that
  // keeps moving with nobody commanding it, so a snapshot of the commands cannot rebuild it: a
  // browser source reloaded at 67 minutes used to come back at 0:00. The clock's own field value
  // therefore carries the instant it was true (`"45:00@1755600000000"`), and this is where that
  // stamp is attached — DERIVED from the clockStart row's own server time, so every renderer
  // computes the same one and a boot-time replay of the log reconstructs it exactly. Stopping
  // banks the derived time back as a plain value; resetting banks the period's own start. All
  // three land in `mergedData`, which is what the report persists and what boot recovery
  // replays — which is the whole recovery. ──
  const clockSpecs = new Map<string, ClockSpec>();
  // …and the SPEAKING CLOCKS: a debate board runs two, alternating, and the same snapshot
  // problem bites twice as hard there — a renderer rebuilding mid-speech had no row left to
  // replay and came back at the allowance. Which of the two is running is not asked of the
  // machine; the stamp itself carries it (control/matchClockWire.ts).
  const speakingClocks = new Map<string, SpeakingClockPair>();
  // …and every other clock the graphic declares (#769), each with events of its own.
  const declaredClocks = new Map<string, ClockSpec[]>();
  // …and WHICH PRESSES IT TAKES (#4546, control/machineFollow.ts): the state machine of a graphic with a
  // clock, and the states it could stand in after what was applied here. No entry: any of them.
  const machines = new Map<string, FollowedMachine>();
  const standsIn = new Map<string, StandsIn>();
  const nowStands = (graphic: string, stands: StandsIn | undefined) => {
    if (stands) standsIn.set(graphic, stands);
    else standsIn.delete(graphic);
  };
  /** The same for a Take, and for what the boot recovery puts on the stage itself, once the graphic
   *  holds its data. */
  const followHeld = (graphic: string, msg: ControlMessage) => {
    const clock = clockSpecs.get(graphic);
    const held = clock ? { spec: clock, value: mergedData.get(graphic)?.[clock.field] } : null;
    nowStands(graphic, followCommand(machines.get(graphic), standsIn.get(graphic), msg, held, Date.now()).after(undefined, held?.value));
  };
  /** What clocks a graphic's body runs: read again whenever a new body takes over. */
  function learnClocks(spec: { key: string; html: string; js: string }): void {
    const clock = clockSpecFromHtml(spec.html, spec.js);
    if (clock) clockSpecs.set(spec.key, clock);
    else clockSpecs.delete(spec.key);
    const speaking = speakingClocksFromHtml(spec.html);
    if (speaking) speakingClocks.set(spec.key, speaking);
    else speakingClocks.delete(spec.key);
    const declared = declaredClocksFromHtml(spec.html);
    if (declared.length > 0) declaredClocks.set(spec.key, declared);
    else declaredClocks.delete(spec.key);
    // A body that has just loaded rests at its start.
    const machine = clock || declared.length > 0 ? machineToFollow(spec.js) : null;
    if (machine) machines.set(spec.key, machine);
    else machines.delete(spec.key);
    nowStands(spec.key, machine ? atRest(machine) : undefined);
  }
  for (const spec of payload.graphics) learnClocks(spec);
  // WHICH row moves the clock, to what, and in which order is `clockRowEffect` — pure, in
  // control/matchClockWire.ts, so an offline spec can drive it. This page only ever runs against
  // a live backend, and a decision left in this closure could be verified nowhere.
  const applyClock = (graphic: string, values: Record<string, string>) => {
    mergedData.set(graphic, { ...mergedData.get(graphic), ...values });
    stage.apply(graphic, { t: 'update', data: values });
  };

  /**
   * ONE COMMAND, from whichever road brought it (src/control/commandRoads.ts).
   *
   * Air used to be the WORST-placed seat in the house: the renderer never sends anything, so no
   * amount of applying optimistically on an operator's dashboard could reach it, and every
   * published verb arrived here 330-500 ms after the finger that pressed it. It now also listens
   * on the broadcast road, which is about 100 ms and has no slow mode - and `applied` is what
   * keeps the durable row that follows from playing the same entrance a second time.
   *
   * `createdAt` is the row's own server time and is absent on the fast road. Only an `event`
   * needs it (it is where a clock's shared origin comes from), and a CLOCK's events are sent
   * slow for exactly that reason (hostedControl.ts, SLOW_AFTER_EVENT_MS). A clock-free graphic's
   * event may arrive here fast and falls back to now, which it never reads.
   */
  const applied = createAppliedOnce();
  // `road` is set for what the LIVE follow delivers and absent for the boot catch-up, whose rows
  // are history rather than latency (livePath.ts counts and times the former only).
  // `animate` false is an entrance a later `play` or `stop` of the same graphic in the same refill
  // replaces (seqFollow.ts `supersededAnimations`): everything about the row applies except the
  // stage animation nobody would see finish.
  /** When the last command reached this output, on its own clock (a periodic build reload waits
   *  60 s after it, G3 section 6). */
  let lastCommandAt = 0;
  const applyCommand = (
    graphic: string,
    incoming: ControlEventRow['msg'],
    createdAt: string | undefined,
    road?: LiveRoad,
    animate = true,
    /** The row's position, for the stage's outcome (G2 section 1). */
    at?: number,
    /** Already claimed when it was received: a held command (G2 section 3). */
    claimed = false,
  ) => {
    // Another scene's graphic: nothing here applies on a scene link (R6): no data, no air state, no
    // report. One the link has not heard of yet keeps its values until the demand read decides.
    if (!inScope(graphic) && elsewhere(graphic)) return;
    const receivedAt = Date.now();
    lastCommandAt = receivedAt;
    if (road && !claimed) live.received(road, incoming);
    if (!claimed && !applied.claim(incoming)) {
      if (road) live.duplicate(incoming);
      return;
    }
    // THE TYPED GATE (E1.1, E1.2a): a command carrying an envelope this build cannot read is refused
    // whole, never applied as its native members; the row itself stays in the log as it came. The
    // graphic is held from then until a native update replaces its data (see `typed`).
    const gate = typedOutputGate(typed, graphic, incoming);
    if (gate.changed) readyChanged();
    if (!gate.apply) {
      if (gate.changed) console.warn(`output: typed data refused for "${graphic}": ${typedRefused.get(graphic)}`);
      // Where E1.1's hold starts, for the run report's `typed` entry (G2 section 3).
      if (typedRefused.has(graphic) && !typedFrom.has(graphic) && at !== undefined) typedFrom.set(graphic, at);
      touched.add(graphic);
      return;
    }
    if (!typedRefused.has(graphic)) typedFrom.delete(graphic);
    // TYPED DATA (E1.2a): the envelope's values go to the stage as they are, never as strings and
    // never into `mergedData` (the native values a report banks): a typed graphic does not report
    // (`scheduleReport`), so a reboot replays its rows from the log. A data road's native update
    // on it moves only its appearance.
    if (gate.values || gate.dropData) {
      touched.add(graphic);
      if (gate.values) {
        typedData.set(graphic, gate.values);
        typedEnvelope.set(graphic, (incoming as { typed?: unknown }).typed);
      }
      const msg = incoming as Extract<ControlMessage, { t: 'update' }>;
      const look = msg.appearance ? { appearance: msg.appearance } : {};
      // A data road's update with no look moves nothing here: an empty update would reach a
      // foreign Graphic as `updateAction({})`.
      if (animate && (gate.values || msg.appearance)) stage.apply(graphic, gate.values ? { t: 'update', data: {}, typed: msg.typed, ...look } : { t: 'update', data: {}, ...look }, at);
      if (road) live.applied(road, incoming, receivedAt);
      return;
    }
    // A graphic a command has reached is never warmed (READY above): it holds the operator's values.
    const verb = incoming.t;
    if (verb === 'update' || verb === 'play' || verb === 'stop' || verb === 'next' || verb === 'step' || verb === 'event' || verb === 'snap') touched.add(graphic);
    const steps = stepsAfter(stepsSince.get(graphic), incoming);
    if (steps === undefined) stepsSince.delete(graphic);
    else stepsSince.set(graphic, steps);
    const row = { graphic, msg: incoming, created_at: createdAt };
    // A DURATION THIS RENDERER HOLDS NOTHING FOR, AND DOES NOT SHOW, HAS NEVER BEEN TAKEN (#1903): it
    // holds its start time off air, so a time typed before the first Take is that Take's length.
    const clock = clockSpecs.get(graphic);
    if (clock) {
      const before = mergedData.get(graphic)?.[clock.field];
      const first = clockHeldBeforeRow(clock, before, onAirHere(graphic));
      if (first !== undefined && first !== before) mergedData.set(graphic, { ...mergedData.get(graphic), [clock.field]: first });
    }
    // ONE "now" for the row: a row with no server time gives its clock stamps and its event the
    // same instant, which is how the debate engine tells a penalty the wire has docked (#2914).
    const rowNow = Date.now();
    // A match clock that ran out by itself stopped the clocks that stop with it (#4535): they are
    // held where they stood then before this row is merged, whatever it does.
    const declared = declaredClocks.get(graphic);
    const stopped = declared ? stoppedAtZero(row, clock, declared, mergedData.get(graphic), rowNow) : null;
    if (stopped) applyClock(graphic, stopped);
    // A press the graphic refuses changes nothing here (#4546): `counts` is what this row does to the
    // record, null for nothing. The row itself still goes to the graphic, which says what it draws.
    const held = clock ? { spec: clock, value: mergedData.get(graphic)?.[clock.field] } : null;
    const told = followCommand(machines.get(graphic), standsIn.get(graphic), row.msg, held, rowNow);
    const counts = told.msg && { ...row, msg: told.msg };
    // `let`, because an update row's CLOCK fields are forwarded as this renderer HOLDS them
    // rather than as the row carried them — see the rewrite in the update branch below.
    let msg = row.msg;
    if (msg.t === 'update') {
      const merged = { ...mergedData.get(row.graphic), ...msg.data };
      // …except the CLOCK fields, which are not ordinary values: a resend of the cue's plain
      // time must not erase the origin this renderer stamped onto it (clockValueAfterRow).
      const prior = mergedData.get(row.graphic);
      const data = msg.data;
      const clockFields: string[] = [];
      const keepOrigin = (field: string, after: (held: string | undefined, incoming: string) => string) => {
        clockFields.push(field);
        if (data[field] === undefined) return;
        merged[field] = after(prior?.[field], data[field]);
      };
      for (const own of [...(clock ? [clock] : []), ...(declared ?? [])]) {
        keepOrigin(own.field, (was, incoming) => clockValueAfterRow(own, was, incoming, row, rowNow));
      }
      // Both speaking clocks, for the same reason: the cue stores the plain allowance forever, so
      // every Take mid-debate re-sends "05:00" over a speech that has moved on (#2161).
      const pair = speakingClocks.get(row.graphic);
      if (pair) { keepOrigin(pair.fieldA, speakingClockAfterUpdate); keepOrigin(pair.fieldB, speakingClockAfterUpdate); }
      mergedData.set(row.graphic, merged);
      // AND THE STAGE IS SENT WHAT WE NOW HOLD, not what the row carried. The template runs its
      // own guard against a resend, but it can only compare the value it last RECEIVED — and
      // once a clock has moved away from what the cue stores (a debate's second speech, a match
      // clock restarted after the interval) the cue's plain time is no longer equal to it, so
      // the resend reads as a correction and pulls a running clock back to the cue's value.
      // Forwarding the merged value settles it here instead: a stamped value is time-relative,
      // so re-sending it is always safe, and a genuine correction has already replaced it above.
      if (clockFields.some((f) => data[f] !== undefined)) {
        const forwarded = { ...data };
        for (const field of clockFields) {
          if (data[field] !== undefined) forwarded[field] = merged[field];
        }
        msg = { ...msg, data: forwarded };
      }
    } else if (msg.t === 'event') {
      if (counts?.msg.t === 'event' && counts.msg.payload) mergedData.set(row.graphic, { ...mergedData.get(row.graphic), ...counts.msg.payload });
    } else if (msg.t === 'play' || msg.t === 'snap') {
      liveGraphics.add(row.graphic);
      commanded.add(row.graphic);
    } else if (msg.t === 'stop') {
      liveGraphics.delete(row.graphic);
      commanded.add(row.graphic);
    }
    const speaking = speakingClocks.get(row.graphic);
    // A graphic carries one kind of clock or the other, never both: the match clock is read from
    // `.<prefix>-clock` and the speaking pair from `data-speaking`, and no design draws both.
    const effect = clock && counts
      ? clockRowEffect(counts, clock, mergedData.get(row.graphic)?.[clock.field], rowNow)
      : null;
    const pairEffect = speaking
      ? speakingClockRowEffect(row, speaking, mergedData.get(row.graphic), rowNow)
      : null;
    const press = told.press ?? (counts ? pressBeside(counts.msg, effect, declared) : undefined);
    const declaredEffect = declared && counts ? declaredClocksEffect(counts, declared, mergedData.get(row.graphic), rowNow, press, clock) : null;
    if (declaredEffect && Object.keys(declaredEffect.before).length > 0) applyClock(row.graphic, declaredEffect.before);
    if (clock && effect?.when === 'before') applyClock(row.graphic, { [clock.field]: effect.value });
    if (pairEffect?.when === 'before') applyClock(row.graphic, pairEffect.values);
    // An EVENT carries WHEN it happened, from the row's own server time — the same instant every
    // renderer of this production reads, and the same one a replayed row carried when it was
    // first written. A graphic that runs a clock of its own (the debate board's two speaking
    // clocks) anchors to it instead of to this renderer's Date.now(), which is what stops two
    // browser sources drifting apart and what makes a catch-up replay resume a speech from where
    // it actually started. `rowInstant` is the match clock's own derivation, reused rather than
    // re-guessed: a server row's `created_at` wins, and a locally-authored row falls back to now,
    // which is correct there because that log has exactly one renderer.
    if (animate) {
      // A Take that replaces a graphic with a newer body waiting airs that body (G1): the swap
      // hands it the values held above, and this play is its entrance.
      if (msg.t === 'play') swapper.beforePlay(row.graphic);
      stage.apply(row.graphic, msg.t === 'event' ? { ...msg, at: rowInstant(row.created_at, rowNow) } : msg, at);
      if (press) stage.apply(row.graphic, { t: 'event', event: press }, at);
      if (msg.t === 'play') countPlay();
      if (msg.t === 'stop') countStop();
    }
    // Cleared: a newer body waiting for it takes over once the exit has finished.
    if (msg.t === 'stop') swapper.afterStop(row.graphic);
    if (road) live.applied(road, incoming, receivedAt);
    if (clock && effect?.when === 'after') applyClock(row.graphic, { [clock.field]: effect.value });
    if (pairEffect?.when === 'after') applyClock(row.graphic, pairEffect.values);
    if (declaredEffect && Object.keys(declaredEffect.after).length > 0) applyClock(row.graphic, declaredEffect.after);
    // Last, since a Take leaves the clock's group where the clock now stands, and may have put up a
    // newer body (`beforePlay`), which is followed by its own machine and clock. A row applied with no
    // stage counts too: it is what air did.
    if (msg.t === 'play') followHeld(graphic, msg);
    else nowStands(graphic, told.after(press, clock ? mergedData.get(graphic)?.[clock.field] : undefined));
  };


  // ── HELD TAKES (live-publishing G2 section 3; ./hold.ts has the rules). A Take of a graphic this
  // output cannot run yet starts a hold; every command of that graphic waits behind it, in log
  // order, until its frame releases. Live rows only, on the numbered log: the boot's catch-up is
  // history, replayed hidden as it always was. ──
  /** True once the live follow has started: before it, rows are the boot's catch-up. */
  let following = false;
  /** The same on either log (`following` is the numbered one's). */
  let followsLog = false;
  /** When the row being applied was sent, if it is late (./lateness.ts `catchUpTimes`). */
  let lateFrom: number | null = null;
  /** `from`: the position of the hold's first command, kept when making room drops it. */
  const holds = new Map<string, { rows: HeldRow<ControlEventRow['msg']>[]; from: number }>();
  /** Graphics whose hold failed, from where and why (cleared by a later Take or Out that runs). */
  const failures = new Map<string, Failure>();
  /** Where E1.1's typed hold of each graphic started. */
  const typedFrom = new Map<string, number>();
  /** Boot frames hidden by their own flag because they had not loaded when the stage came back. */
  const bootHidden = new Set<string>();
  /** Graphics that ran commands off air (the boot's hidden catch-up and anything live that reached
   *  them before the stage came back, or a frame hidden by its own flag), by the oldest such
   *  position: none of it has run on air until the graphic is back on air (G2 section 4, #2604). */
  const offAirFrom = new Map<string, number>();
  /** The renderer commands (G2 Terms); status rows and pings run nothing. */
  const isCommand = (t: string) => ['update', 'play', 'stop', 'next', 'step', 'event', 'snap'].indexOf(t) >= 0;
  /** The whole stage is off air for the boot's catch-up. */
  let bootOffAir = false;
  const ranOffAir = (graphic: string, at: number) => {
    const from = offAirFrom.get(graphic);
    if (from === undefined || at < from) offAirFrom.set(graphic, at);
  };
  if (seqMode) for (const key of stage.graphics.concat(bootPackages)) ranOffAir(key, 1);
  /** When the boot finished putting back what it knew (0: not yet; restored frames get 20 s from
   *  it), whether it has really read the log (a catch-up read that failed leaves that to the
   *  follow's first read to the log's end), and whether it gave up waiting at 60 s (G2 section 4a,
   *  M2 and M5): until it has read, the output is unsettled. */
  let bootReadAt = 0;
  let bootRead = false;
  let bootOverdue = false;
  const bootHasRead = () => {
    if (bootRead) return;
    bootRead = true;
    bootOverdue = false;
    presence.touch();
  };
  setTimeout(() => {
    if (bootRead) return;
    bootOverdue = true;
    presence.touch();
  }, Math.max(0, bootStartedAt + 60_000 - Date.now()));
  /** A graphic that ran off air is on air now: what it ran counts, and one with something to say
   *  reports it; the rest reach the page through Presence. */
  const backOnAir = (graphic: string) => {
    if (!offAirFrom.delete(graphic)) return;
    if (touched.has(graphic) || liveGraphics.has(graphic)) {
      unreportedRun.add(graphic);
      scheduleReport(graphic);
    }
    presence.touch();
  };
  /** The boot has put back what it knows and the stage is on air again (or never left). */
  let bootRevealed = false;
  /** RESTARTING, NOTHING HAS RUN ON AIR YET (G2 section 4, #2604): the boot puts each graphic back
   *  from its report (a pose, a typed baseline) or the log, all before its frame has drawn, and its
   *  cursor already covers the Takes it restores. So every graphic reads as placing from the log's
   *  start until its frame has loaded and the stage is on air. */
  const revealBoot = () => {
    bootOffAir = false;
    bootRevealed = true;
    offAirFrom.forEach((_from, key) => {
      if (!hiddenHere(key) && stage.released(key)) backOnAir(key);
      // A frame still loading counts when it loads, or, hidden by its own flag, when that lifts.
      // Its 20 s counts from when the boot read what to put back (P1).
      else setTimeout(() => bootBackstop(key), Math.max(0, bootReadAt + FRAME_LOAD_MS - Date.now()));
    });
  };
  /** Boot frames that had not loaded FRAME_LOAD_MS after the reveal: they did not play here. */
  const bootUnloaded = new Set<string>();
  /** A boot frame still not loaded has not drawn what the boot gave it (restore commands carry no
   *  position, so the stage's watchdog never fails them): it reads failed `load`, never run. A
   *  frame being shown late counts by itself; anything else left (no frame) is settled. */
  const bootBackstop = (key: string) => {
    if (!offAirFrom.has(key) || (hiddenHere(key) && ready(key))) return;
    if (hosts(key) && !ready(key)) {
      offAirFrom.delete(key);
      // Only a graphic whose restored state is on air did not play here; one that ends out (a
      // replay ending in an Out) or was given nothing has nothing on air to draw.
      if (!liveGraphics.has(key)) {
        presence.touch();
        return;
      }
      bootUnloaded.add(key);
      if (!failures.has(key)) failures.set(key, { from: 1, why: 'load' });
      readyChanged();
      presence.touch();
      return;
    }
    backOnAir(key);
  };
  /** A boot frame that loads after all clears its failure: what it shows from now on counts. */
  const loadedAfterAll = (graphic: string) => {
    if (!bootUnloaded.delete(graphic)) return;
    const failure = failures.get(graphic);
    if (failure && failure.from === 1 && failure.why === 'load') failures.delete(graphic);
    // Shown late by its own flag, it counts when that lifts.
    if (hiddenHere(graphic)) ranOffAir(graphic, 1);
    else if (touched.has(graphic) || liveGraphics.has(graphic)) {
      unreportedRun.add(graphic);
      scheduleReport(graphic);
    }
    readyChanged();
    presence.touch();
  };
  /** Graphics whose boot flag no longer hides a frame (removed, or replaced by an adopted frame):
   *  the flag stays as on main for how a later Take airs; the counting reads past it. */
  const flagWithoutFrame = new Set<string>();
  /** A frame of this graphic is hidden by its own flag right now. */
  const hiddenHere = (graphic: string) => bootHidden.has(graphic) && !flagWithoutFrame.has(graphic);
  /** Graphics whose unsettled work is from before a republish: their `from` reads 0. */
  const staleFrom = new Set<string>();
  /** Graphics that ran a command since their last report: their next report is owed even when its
   *  data and state are unchanged (it carries what ran), and only theirs (G2 section 1). */
  const unreportedRun = new Set<string>();
  /** Graphics shown late without their entrance in the last minute: the page's panel names them. */
  const lateNotes = new Map<string, { ms: number; until: number }>();
  /** Graphics released late: they stay `late` in the report until they show and
   *  their queue has run, because a page may keep its light green over a `placing` wait (#4447). */
  const releasedLate = new Set<string>();
  const heldCount = () => {
    let n = 0;
    holds.forEach((hold) => (n += hold.rows.length));
    return n;
  };
  /** The look (and the place hint that came with it) an update carried while its graphic had
   *  nothing to run it on (R4): the frame takes it with the values when it can run them. */
  const heldLook = new Map<string, { appearance: unknown; place?: unknown }>();
  /** Hand a frame that can now run what it is sent the values and look its graphic holds: the
   *  commands that were settled for it before it loaded (R4) never reached it themselves. */
  const primeFrame = (graphic: string) => {
    const look = heldLook.get(graphic);
    heldLook.delete(graphic);
    // The place hint rides with its look, so the placer measures the held values (W1).
    const appearance = look === undefined ? {} : { appearance: look.appearance, ...(look.place !== undefined ? { place: look.place } : {}) };
    if (typed.airing.has(graphic) && typedEnvelope.has(graphic)) {
      stage.apply(graphic, { t: 'update', data: {}, typed: typedEnvelope.get(graphic), ...appearance } as ControlEventRow['msg']);
      return;
    }
    const values = mergedData.get(graphic);
    if ((values && Object.keys(values).length > 0) || look !== undefined) stage.apply(graphic, { t: 'update', data: values ?? {}, ...appearance } as ControlEventRow['msg']);
  };
  /** A frame (or package layer) that runs what it is sent now. */
  const ready = (graphic: string) => stage.released(graphic);
  const hosts = (graphic: string) => stage.graphics.indexOf(graphic) >= 0 || packages.has(graphic);

  /** A command settled here with no report of its own: one hosted, settled graphic re-banks at the
   *  cursor within 2 s, so the page hears the position (G2 section 1). */
  let rebankTimer: ReturnType<typeof setTimeout> | null = null;
  const rebankSoon = () => {
    if (rebankTimer || !seqMode) return;
    rebankTimer = setTimeout(() => {
      rebankTimer = null;
      let best: string | null = null;
      for (const graphic of stage.graphics) {
        if (!reportable(graphic)) continue;
        if (best === null || (bankedAt.get(graphic) ?? -1) < (bankedAt.get(best) ?? -1)) best = graphic;
      }
      if (best !== null) scheduleReport(best, false, true);
    }, 1_200);
  };

  const fail = (graphic: string, why: HoldFailure) => {
    const hold = holds.get(graphic);
    if (!hold) return;
    holds.delete(graphic);
    failures.set(graphic, { from: hold.from, why });
    // The commands it never ran did run on the other outputs: where it stands is not known.
    standsIn.delete(graphic);
    console.warn(`output: "${graphic}" did not play here (${why}); its held commands are dropped.`);
    readyChanged();
  };
  /** A hold that cannot go on: settled when cancelled (R6), failed otherwise (R8). */
  const giveUpOn = (graphic: string, why: HoldFailure) => {
    const hold = holds.get(graphic);
    if (!hold) return;
    if (giveUp(hold.rows) === 'settle') settleHold(graphic);
    else fail(graphic, why);
  };
  /** A deletion or a cancelled hold that needs nothing loaded: its commands settle with no failure,
   *  their data kept as the graphic's held values. */
  const settleHold = (graphic: string) => {
    const hold = holds.get(graphic);
    if (!hold) return;
    holds.delete(graphic);
    for (const row of hold.rows) {
      keepLook({ graphic, msg: row.msg } as ControlEventRow);
      applyCommand(graphic, row.msg, row.createdAt, undefined, false, undefined, true);
    }
    rebankSoon();
    readyChanged();
  };

  /** Run a hold's queue now that its graphic's frame has released (G2 section 3, cases 1 to 3). */
  const releaseHold = (graphic: string) => {
    const hold = holds.get(graphic);
    if (!hold) return;
    holds.delete(graphic);
    const history = bootHidden.has(graphic);
    const mode = releaseMode(hold.rows, Date.now(), history);
    const quiet = quietEntrances(hold.rows);
    if (mode === 'cancelled') {
      // Nothing is shown: the commands' bookkeeping runs, and the frame gets the values only.
      for (const row of hold.rows) applyCommand(graphic, row.msg, row.createdAt, undefined, false, undefined, true);
      primeFrame(graphic);
      rebankSoon();
      readyChanged();
      return;
    }
    // What came before the Take (its own `update`, a feed's values) and was kept for the frame
    // reaches it first, so the Take airs the cue's values and look, not the template's defaults.
    primeFrame(graphic);
    if (mode === 'late') {
      stage.hide(graphic, true);
      bootHidden.add(graphic);
      if (!isCancelled(hold.rows)) releasedLate.add(graphic);
      // Its flag hides this frame now.
      flagWithoutFrame.delete(graphic);
      const take = hold.rows.filter((row) => isTake(row.msg.t)).pop();
      if (take) lateNotes.set(graphic, { ms: Date.now() - take.receivedAt, until: Date.now() + 60_000 });
    }
    stage.lateRows((sentAt) => hold.rows.forEach((row, i) => {
      sentAt(row.sentAt ?? null);
      applyCommand(graphic, row.msg, row.createdAt, undefined, !quiet.has(i), row.at, true);
    }));
    if (mode === 'late') void showWhenSettled(graphic);
    readyChanged();
  };

  /** A frame hidden by its own flag comes back once it stands still, at the latest at the cap. */
  const showWhenSettled = async (graphic: string) => {
    const deadline = Date.now() + CATCH_UP_TIMING.capMs;
    let previous = readGraphic(stage, graphic);
    let still = 0;
    try {
      while (Date.now() < deadline && still < 2) {
        stage.requestState(graphic);
        await wait(CATCH_UP_TIMING.pollMs);
        const reading = readGraphic(stage, graphic);
        // Work still waiting in the stage (a placement measuring, a queue) has not run yet: a
        // graphic that has not had its Take cannot have stood still after it.
        still = stage.waitingFor(graphic) === null && stoodStill(previous, reading) ? still + 1 : 0;
        previous = reading;
      }
    } finally {
      bootHidden.delete(graphic);
      flagWithoutFrame.delete(graphic);
      stage.hide(graphic, false);
      // While the whole stage is still off air for the boot, the reveal counts it (`revealBoot`).
      if (!bootOffAir) backOnAir(graphic);
    }
  };

  // ── THE DEMAND (G2 section 3): a held graphic the stage does not host is read from the
  // published payload at once, not on the Presence request's 15 s spacing. ──
  let demandRunning = false;
  let demandAgain = false;
  /** The newest payload a demand read, for the preparation that asks for that same version. */
  let demanded: NonNullable<typeof resolved.output> | null = null;
  const demand = () => {
    if (demandRunning) {
      demandAgain = true;
      return;
    }
    demandRunning = true;
    demandAgain = false;
    // Only the holds this read started after are its to settle: a newer one waits for the next read.
    const covered = new Set<object>(holds.values());
    void (async () => {
      try {
        const answer = await untilAnswered(() => controlOutputResolve(outputSlug), { limit: 3 });
        // A scene link keeps its scene's graphics only (R5), from the demand's read too.
        const knew = sceneKnown;
        const payload = answer.ok && answer.value && answer.value.output ? scoped(answer.value.output) : null;
        if (sceneKnown !== knew) readyChanged();
        if (payload) demanded = payload;
        // Not answered: asked again while anything still waits for it; its 20 s deadline still runs.
        else if (Array.from(holds.keys()).some((graphic) => !hosts(graphic))) setTimeout(demand, 2_000);
        holds.forEach((hold, graphic) => {
          const spec = payload ? payload.graphics.find((g) => g.key === graphic) : undefined;
          const step = demandFor({ hosted: hosts(graphic), covered: covered.has(hold), answered: !!payload, published: !!spec, elsewhere: elsewhere(graphic), cancelled: isCancelled(hold.rows) });
          if (step === 'add' && spec && payload) {
            learnBoxes(payload, spec.key);
            swapper.addNow(spec, payload);
          }
          else if (step === 'settle') settleHold(graphic);
          else if (step === 'fail') fail(graphic, 'unpublished');
        });
      } finally {
        demandRunning = false;
        if (demandAgain) demand();
      }
    })();
  };
  /** A held frame that has not loaded in FRAME_LOAD_MS fails `load`; the frame stays for a later Take. */
  const loadDeadline = (graphic: string, hold: object) => {
    setTimeout(() => {
      // This hold's deadline only: a newer hold of the same graphic has its own.
      if (holds.get(graphic) === hold && !ready(graphic)) giveUpOn(graphic, 'load');
    }, FRAME_LOAD_MS);
  };

  const keepLook = (row: ControlEventRow) => {
    const msg = row.msg as { t: string; appearance?: unknown; place?: unknown };
    if (msg.t === 'update' && msg.appearance !== undefined) heldLook.set(row.graphic, { appearance: msg.appearance, place: msg.place });
  };
  /** A live command for a graphic this output cannot run yet: held, settled, or neither (false). */
  const holdOrSettle = (row: ControlEventRow, road: LiveRoad | undefined): boolean => {
    const graphic = row.graphic;
    const t = row.msg.t;
    const at = row.seq ?? 0;
    // A failure only reports (`liveStep`): a Take or Out clears it, and a Take about to run on a
    // frame able to run it first gives that frame what its graphic kept (R8).
    const { route, clear, prime } = liveStep(
      {
        held: holds.has(graphic),
        ready: ready(graphic),
        hosts: hosts(graphic),
        stageWaits: stage.waitingFor(graphic) !== null,
        isPackage: packages.has(graphic),
        failed: failures.has(graphic),
      },
      t,
    );
    if (clear) failures.delete(graphic);
    if (prime) primeFrame(graphic);
    if (route === 'run') return false;
    if (route === 'settle') {
      keepLook(row);
      applyCommand(graphic, row.msg, row.created_at, road, false);
      rebankSoon();
      return true;
    }
    if (road) live.received(road, row.msg);
    if (!applied.claim(row.msg)) {
      if (road) live.duplicate(row.msg);
      return true;
    }
    // A late row (#4619) has been waiting since it was sent, so a Take from long ago is released
    // without its entrance.
    const entry = { at, msg: row.msg, createdAt: row.created_at, receivedAt: Math.min(lateFrom ?? NOW, Date.now()), ...(lateFrom === null ? {} : { sentAt: lateFrom }) };
    const hold = holds.get(graphic);
    if (hold) {
      hold.rows.push(entry);
      const excess = heldCount() - HELD_PER_OUTPUT;
      if (hold.rows.length > HELD_PER_GRAPHIC || excess > 0) {
        // Within both limits: this graphic's own, and what the output's total leaves it.
        const limit = excess > 0 ? Math.min(HELD_PER_GRAPHIC, hold.rows.length - excess) : HELD_PER_GRAPHIC;
        const room = compact(hold.rows, Math.max(0, limit), clockSpecs.has(graphic) || speakingClocks.has(graphic) || declaredClocks.has(graphic));
        if (room) hold.rows = room;
        else giveUpOn(graphic, 'limit');
      }
    } else {
      const started = { rows: [entry], from: at };
      holds.set(graphic, started);
      if (!hosts(graphic)) demand();
      loadDeadline(graphic, started);
    }
    // S4's 5 s passing is said when it passes (`late`), not at the next report.
    if (isTake(t)) setTimeout(() => presence.touch(), ENTRANCE_MS + 100);
    // A cancelled hold of a graphic nobody hosts needs nothing: it settles (R6).
    const now = holds.get(graphic);
    if (now && !hosts(graphic) && isCancelled(now.rows)) settleHold(graphic);
    readyChanged();
    return true;
  };
  // A frame that loads runs what waits for it; a hidden boot frame comes back once it settles.
  stage.onLoaded((graphic) => {
    loadedAfterAll(graphic);
    if (holds.has(graphic)) releaseHold(graphic);
    else if (bootHidden.has(graphic)) void showWhenSettled(graphic);
    else if (following && touched.has(graphic)) primeFrame(graphic);
    // A boot frame that loads once the stage is on air has drawn what the boot gave it.
    if (bootRevealed && !hiddenHere(graphic)) backOnAir(graphic);
  });
  stage.onError((graphic) => {
    if (holds.has(graphic) && !ready(graphic)) giveUpOn(graphic, 'script');
  });
  stage.onOgraf((graphic) => {
    if (holds.has(graphic) && ready(graphic)) releaseHold(graphic);
    // A package mounted once the stage is on air has run what the boot gave it, as a frame that
    // loads then (`onLoaded`, which only native frames fire).
    if (ready(graphic)) loadedAfterAll(graphic);
    if (bootRevealed && !hiddenHere(graphic) && ready(graphic)) backOnAir(graphic);
  });
  stage.onOutcome((at, graphic, outcome) => {
    // The failure line follows D1 and D2 (`afterOutcome`).
    const before = failures.get(graphic);
    const after = afterOutcome(before, at, outcome, stage.waitingFor(graphic) === null);
    if (after !== before) {
      if (after) {
        console.warn(`output: "${graphic}" did not play here (stage: ${after.why} at ${at}).`);
        failures.set(graphic, after);
      } else failures.delete(graphic);
      readyChanged();
    }
    // A command that waited in the stage has run: its graphic may report again. Run off air, it
    // counts once the graphic is back on air (`backOnAir`), which reports it then.
    if (outcome === 'posted' && seqMode) {
      if (bootOffAir || hiddenHere(graphic)) ranOffAir(graphic, at);
      else {
        unreportedRun.add(graphic);
        scheduleReport(graphic);
      }
    }
    presence.touch();
  });

  /** What this output has run (G2 section 1): its cursor, and every graphic with work unsettled. */
  /** The settled fact's state, kept across builds of every report of this boot (#2608). */
  let settled = settledStart();
  const runNow = (): RunReport => {
    const built = withSettled(settled, runHeld(), { read: bootRead, overdue: bootOverdue }, bootMark, Date.now());
    settled = built.state;
    return built.run;
  };
  /** Says the settled fact's change at once rather than at the next unrelated touch, and touches
   *  once when a `placing` wait passes 5 s, so a page opened mid-wait reads amber (M2, M4). */
  let saidFact = '';
  let toldLate = false;
  if (seqMode) {
    setInterval(() => {
      const r = runNow();
      const fact = `${r.w}|${r.k ?? ''}|${r.y ?? ''}|${r.e}`;
      const late = r.k === 'placing' && (r.wa ?? 0) >= 5_000;
      if (fact !== saidFact) {
        saidFact = fact;
        toldLate = late;
        presence.touch();
      } else if (late && !toldLate) {
        toldLate = true;
        presence.touch();
      }
    }, 1_000);
  }
  const runHeld = (): RunReport => {
    const now = Date.now();
    const h: Record<string, HeldEntry> = {};
    releasedLate.forEach((graphic) => {
      if (!bootHidden.has(graphic) && stage.waitingFor(graphic) === null) releasedLate.delete(graphic);
    });
    const unsettledKind = (graphic: string) => (releasedLate.has(graphic) ? 'late' : 'placing');
    holds.forEach((hold, graphic) => {
      h[graphic] = [hold.from, heldLate(hold.rows, now) ? 'late' : 'loading'];
    });
    failures.forEach((failure, graphic) => {
      h[graphic] = [failure.from, 'failed', failure.why];
    });
    typedRefused.forEach((_why, graphic) => {
      if (!h[graphic]) h[graphic] = [typedFrom.get(graphic) ?? lastAppliedSeq + 1, 'failed', 'typed'];
    });
    for (const graphic of stage.graphics.concat([...packages])) {
      const waiting = stage.waitingFor(graphic);
      if (waiting !== null && !h[graphic]) h[graphic] = [waiting, unsettledKind(graphic)];
    }
    // Replayed off air by a restart: run only once it is back on air (G2 section 4, #2604).
    offAirFrom.forEach((from, graphic) => {
      const held = h[graphic];
      if (!held) h[graphic] = [from, unsettledKind(graphic)];
      else if (from < held[0]) h[graphic] = [from, held[1], held[2]].filter((x) => x !== undefined) as HeldEntry;
    });
    // Work owed from before a republish reads from 0 in the new log until it settles (G2 section 4).
    staleFrom.forEach((graphic) => {
      if (h[graphic]) h[graphic] = [0, h[graphic][1], h[graphic][2]].filter((x) => x !== undefined) as HeldEntry;
      else staleFrom.delete(graphic);
    });
    return { o: identity.id, p: lastAppliedSeq, h, e: epochTag(followEpoch) };
  };
  /** Graphics shown late without their entrance in the last minute (G2 section 6). */
  const lateList = () => {
    const now = Date.now();
    const out: { g: string; ms: number }[] = [];
    lateNotes.forEach((note, graphic) => {
      if (note.until > now) out.push({ g: graphic, ms: note.ms });
      else lateNotes.delete(graphic);
    });
    return out.slice(0, 6);
  };
  /** A graphic that may write a report: hosted, released, and nothing of it unsettled (R2). */
  const reportable = (graphic: string) =>
    hosts(graphic) && ready(graphic) && !holds.has(graphic) && !failures.has(graphic) && !typedRefused.has(graphic) && stage.waitingFor(graphic) === null && !offAirFrom.has(graphic);

  /** `deliver` false: the row is read past and counted applied, but never reaches the stage (a
   *  custom action on a package in the boot catch-up, which a restart never repeats). */
  const apply = (row: ControlEventRow, road?: LiveRoad, animate = true, deliver = true) => {
    // The id baseline is the highest id applied on either road: that is what an older reader of
    // the report (an old renderer, a page's id-road boot replay) takes as "already in the snapshot".
    lastAppliedId = Math.max(lastAppliedId, row.id);
    if (seqMode) {
      const seq = row.seq ?? 0;
      lastAppliedSeq = Math.max(lastAppliedSeq, seq);
      if (row.msg.t === 'live') {
        // A renderer's report of this graphic, this one's or another's, is its bank; a forced
        // report of it still waiting here is no longer needed (a change still reports). A scene
        // link banks only the graphics it holds (R7).
        if (inScope(row.graphic)) banked(row.graphic, seq);
        const run = readRun((row.msg.state as { run?: unknown } | null | undefined)?.run);
        if (run && run.o !== identity.id && run.e === epochTag(followEpoch)) resend.heard(row.graphic, ranFor(run, row.graphic));
        if (forcedReports.has(row.graphic) && !changedReports.has(row.graphic)) {
          clearTimeout(reportTimers.get(row.graphic));
          reportTimers.delete(row.graphic);
          forcedReports.delete(row.graphic);
        }
      } else if (row.msg.t !== 'ping') {
        for (const [graphic, at] of bankedAt) {
          // A catch-up replays rows from the oldest bank; rows before this graphic's do not count.
          // A held graphic keeps its bank where it is (see the report above).
          if (seq <= at || typedRefused.has(graphic)) continue;
          const since = (sinceBank.get(graphic) ?? 0) + 1;
          sinceBank.set(graphic, since);
          if (since < REBANK_AFTER) continue;
          banked(graphic);
          scheduleReport(graphic, true);
        }
      }
    }
    // PREPARE FOR LIVE's check of the command path (R9): answered in the Presence entry, and
    // never handed to the stage. Its graphic is
    // empty, so it names nothing here to air or to report.
    if (row.msg.t === 'ping') {
      // A production page's hand-over ping (#1797) has done its work by moving the number.
      if (!answersPing(row.msg.id)) return;
      // Read in the boot's history: it says nothing about how commands reach this page now, and the
      // production page asks an output that has loaded again once more.
      if (!followsLog) return;
      // Read by the catch-up, and older than one refill takes: a Take would come as late, though
      // the live channel may still say it is joined. With no live row seen yet the two clocks are
      // compared as they are (./lateness.ts), so one far wrong can still tip this either way.
      const sent = road === 'tail' ? lateness.sent(row.created_at, false) : null;
      ack = { id: row.msg.id, ...(sent !== null && Date.now() - sent > PING_LATE_MS ? { late: true as const } : {}) };
      dbg('ping', ack.id);
      prepareForCheck(ack.id);
      prepHold.answered();
      return;
    }
    // A row for a graphic outside a scene link's scope is read past (R6): the position above has
    // moved, and nothing else does.
    // A graphic the link has not heard of yet (published after its last read) goes on to be held
    // and read (G2 section 3): skipping it would move the position past a Take that never ran.
    if (!inScope(row.graphic) && (elsewhere(row.graphic) || !following || !seqMode)) return;
    // Already inside the state this graphic was rebuilt from — replaying it would re-air it.
    // The FAST road cannot reach this guard and does not need to: it is only joined once the
    // boot catch-up has finished, so nothing it delivers can predate the snapshot.
    if (alreadyInSnapshot(snapshotAt, row.graphic, position(row))) return;
    if (!deliver) {
      applied.claim(row.msg);
      if (readPastGate(typed, row)) readyChanged();
      return;
    }
    const t0 = row.msg.t;
    // The log this renderer follows decides the graphic from here on (`carried`). Here, where a row
    // arrives, and not where a command runs: a Take held since the old log runs too.
    if (t0 === 'play' || t0 === 'snap' || t0 === 'stop') carried.delete(row.graphic);
    const command = t0 === 'update' || t0 === 'play' || t0 === 'stop' || t0 === 'next' || t0 === 'step' || t0 === 'event' || t0 === 'snap';
    if (following && seqMode && command && holdOrSettle(row, road)) {
      presence.touch();
      return;
    }
    // Only a renderer command has an outcome to wait for (G2 section 1): a status row carries none.
    // Only a renderer command of a graphic this output can run has an outcome to wait for (G2
    // section 1): a status row carries none, and a boot's history for a graphic it does not host
    // (removed by a republish, never published, fed by a data road) is read past, never failed.
    applyCommand(row.graphic, row.msg, row.created_at, road, animate, seqMode && command && (following || hosts(row.graphic)) ? row.seq : undefined);
    // A row that is no command here only moves the position (./prepHold.ts).
    if (command) presence.touch();
    else prepHold.soon();
    // Status rows ('cue'/'staged'/'live') are for the operator pages; the stage ignored them
    // and so does the report path.
    const t = row.msg.t;
    const forwarded = t === 'update' || t === 'play' || t === 'stop' || t === 'next' || t === 'step' || t === 'event' || t === 'snap';
    // REPORTED FROM THE DURABLE ROW, even when the broadcast already put the command on screen.
    // A report banks `lastAppliedId` as the baseline a reboot recovers from, so scheduling it off
    // the fast road would record a baseline that does not include the command just applied - and
    // the next boot would replay rows this renderer had already run. The row is here within
    // 650 ms and the report debounces for 800, so nothing is actually later for it.
    //
    // It is not the only way a report is scheduled, and the other way is not closed: the graphic's
    // own state reply after a broadcast-applied entrance goes through `stage.onState` above. When
    // a durable row straggles past the debounce, that report banks a snapshot containing the
    // entrance against a baseline id below the row that carried it, and the next boot replays that
    // row again. It costs a re-fired entrance inside the catch-up, which is hidden while it
    // settles, so it is a cost rather than a fault - but it is a real one and not the ordering the
    // paragraph above describes.
    if (forwarded) {
      if (seqMode) unreportedRun.add(row.graphic);
      scheduleReport(row.graphic);
    }
    dbg('last row', seqMode ? `${row.seq ?? '?'} (id ${row.id})` : String(row.id));
  };

  // ── Catch-up: everything commanded while this renderer was gone. Fetched BEFORE the rebuild
  // so the whole recovery happens in one hidden pass, because replayed commands are ordinary
  // commands and animate: a reopened output must show the settled picture, not the outage's
  // history playing out on air (the doctrine is data, then SNAP — recovery is never watchable).
  // Only lifecycle commands are worth hiding for; a missed `update` is a text swap with nothing
  // to watch, and nothing missed at all hides nothing, so an ordinary reopen still paints at
  // once. Paged, because the tail RPC answers CONTROL_TAIL_PAGE rows at a time. ──
  //
  // A page that FAILED is not an empty one: reading a dropped request as "nothing was missed" is
  // how the local half used to bring a live board back blank, so each page is retried. Unlike
  // the local half this one has somewhere to stand if the retries run out - the report baseline
  // is already rebuilt below - so it stops after a few and says so on the debug overlay; the
  // follow's own refill re-reads the same gap on subscribe, on air rather than hidden.
  // On protocol 2 the pages are numbered; a production republished since the resolve answers
  // `reset`, which ends the catch-up here and leaves the new log to the follow.
  const readTail = async (after: number): Promise<RpcAnswer<ControlEventRow[]>> => {
    if (!seqMode) return controlOutputTail(outputSlug, after);
    const answer = await controlOutputTailSeq(outputSlug, after, followEpoch);
    if (!answer.ok) return answer;
    if (answer.value.reset) return { ok: true, value: [] };
    // A production with no head at the resolve gets its first epoch here, with these rows.
    followEpoch ??= answer.value.epoch;
    // A tail answer carries every graphic's summary: what is on air, as the log says.
    noteHead(answer.value.head?.graphics);
    return { ok: true, value: answer.value.rows };
  };
  let missed: ControlEventRow[] = [];
  /** The catch-up read the log to its end (or its head), or a read failed and the follow will. */
  let catchUpRead = true;
  /** The catch-up stopped short of the log's end (a read that failed, or the page ceiling): the
   *  follow's first refill then brings history, and a package's action in it is read past as the
   *  catch-up would have (E3.2b, control/ografRecovery.ts `bootGap`). */
  let bootGapOpen = true;
  // A SCENE LINK WITH NOTHING IN SCOPE follows from the log's head, never its start (R7): every row
  // before it would be read past. The id road's head came with the resolve; the numbered road's
  // comes with one tail read, whose rows are not kept.
  const fromHead = scene !== null && recoverable.length === 0;
  if (fromHead) {
    bootGapOpen = false;
    lastAppliedId = Math.max(lastAppliedId, resolved.lastEventId);
    if (seqMode) {
      const head = await untilAnswered(() => controlOutputTailSeq(outputSlug, followFrom, followEpoch), { limit: 3 });
      if (head.ok && !head.value.reset) {
        followEpoch ??= head.value.epoch;
        if (typeof head.value.head?.seq === 'number') lastAppliedSeq = Math.max(lastAppliedSeq, head.value.head.seq);
      }
      if (!head.ok || head.value.reset) catchUpRead = false;
      if (lastAppliedSeq === followFrom) dbg('catch-up', "the log's head was not read: the follow reads its history past");
    }
  }
  for (let page = 0; !fromHead && page < MAX_CATCH_UP_PAGES; page += 1) {
    const tail = await untilAnswered(
      () => readTail(missed.length > 0 ? position(missed[missed.length - 1]) : followFrom),
      { limit: 6, onRetry: (attempts, error) => dbg('catch-up', `log read failed (${attempts}): ${error}`) },
    );
    if (!tail.ok) {
      dbg('catch-up', 'log unread — the follow will fill it');
      catchUpRead = false;
      break;
    }
    missed.push(...tail.value);
    if (tail.value.length < CONTROL_TAIL_PAGE) {
      bootGapOpen = false;
      break;
    }
  }
  // Stopped at the page ceiling, short of the log's end: the follow reads the rest, and has read.
  if (!fromHead && bootGapOpen) catchUpRead = false;
  // A GRAPHIC ON AIR THAT NO REPORT BANKS (issue #1762, widened by G2 section 4 to every such
  // graphic; control/outputRecovery.ts `unreportedRows`): its Take can be older than `followFrom`, so the log below it is
  // read for that graphic alone, every page up to `followFrom` within the catch-up's ceiling
  // (`unreportedPages`; past it, none: dbg says so), and its commands
  // there replay before the rows above. Only the numbered log's head says what is on air, and a
  // graphic every report banks, or one that is not on air, reads nothing more. A page that cannot be
  // read leaves the whole read out: half a history could replay an envelope a later Take replaced.
  const unreported = stage.graphics.filter(
    // Typed or not (G2 section 4): a Take no output ran, then a reload, brings back its values.
    (key) => !resolved.live[key] && headOn.get(key) === true,
  );
  const unreportedSet = new Set(unreported);
  let below: ControlEventRow[] = [];
  if (unreported.length > 0) {
    let cursor = 0;
    const pages = unreportedPages(followFrom, !!seqMode, CONTROL_TAIL_PAGE, MAX_CATCH_UP_PAGES);
    if (pages === 0 && seqMode && followFrom > 0) dbg('catch-up', `log below the reports too long to read: ${unreported.join(', ')} keep what their next Take sends`);
    for (let page = 0; page < pages; page += 1) {
      // Only the numbered log reaches here (`unreportedPages`). A republish (`reset`) is an unread
      // log too: the epoch this boot follows is gone, and half of it must not replay.
      const tail = await untilAnswered(() => controlOutputTailSeq(outputSlug, cursor, followEpoch), {
        limit: 6,
        onRetry: (attempts, error) => dbg('catch-up', `log read below the reports failed (${attempts}): ${error}`),
      });
      if (!tail.ok || tail.value.reset) {
        below = [];
        dbg('catch-up', 'log below the reports unread: typed data no report banks waits for its next Take');
        break;
      }
      const rows = tail.value.rows.filter((row) => position(row) <= followFrom);
      below.push(...rows.filter((row) => unreportedSet.has(row.graphic)));
      if (rows.length < CONTROL_TAIL_PAGE) break;
      cursor = position(rows[rows.length - 1]);
    }
  }
  const unreportedTyped = unreportedRows(unreported, below);
  if (unreportedTyped.length > 0) {
    dbg('catch-up', `on air with no report: ${[...new Set(unreportedTyped.map((row) => row.graphic))].join(', ')}`);
    missed = unreportedTyped.concat(missed);
  }
  // Past the read: its head cue's published values, when that cue is published (a typed cue never
  // is); otherwise it keeps what its next Take sends.
  for (const key of unreported) {
    if (!inScope(key) || unreportedTyped.some((row) => row.graphic === key)) continue;
    const cue = payload.cues.find((c) => c.id === headCue.get(key));
    if (cue) {
      mergedData.set(key, { ...cue.values });
      touched.add(key);
      stage.apply(key, { t: 'update', data: cue.values });
    } else dbg('catch-up', `on air with no report and no published cue: ${key} keeps what its next Take sends`);
  }
  // Only what this link holds is replayed (R7); a scene link reads every other row past.
  const replayed = missed.filter((row) => inScope(row.graphic) && !alreadyInSnapshot(snapshotAt, row.graphic, position(row)));
  // ON AIR WITH NO POSE TO PUT BACK. A graphic with no state machine (a picture, a hand-written
  // template) reports no pose, so its report says nothing about whether it was up, and the Take
  // that put it up is older than the report, so it is not replayed either: an output that reloaded
  // while a picture was on air came back without it (CasparCG 2.3, 2026-10-01). The log's own head
  // says what is on air (protocol 2); such a graphic is played again inside the hidden catch-up
  // below, unless a play of it is among the rows replayed anyway.
  // The reports alone, not `resolved`: a closure over `resolved` would keep the boot payload alive.
  const reports = resolved.live;
  // By row id (protocol 1) there is no head: a typed report says itself whether its graphic was on
  // air (E1.2b), since its entrance is older than its baseline and no row brings it back.
  const onWithoutPose = stage.graphics.filter(
    (key) =>
      (headOn.get(key) === true || (!seqMode && reportedTyped(reports[key])?.on === true)) &&
      !reports[key]?.state?.groups &&
      !replayed.some((row) => row.graphic === key && (row.msg.t === 'play' || row.msg.t === 'snap')),
  );
  // AN IMPORTED OGRAF PACKAGE is put back only as far as its Graphic's answers prove (E3.2b, AC-3,
  // control/ografRecovery.ts): a Take it accepted, at its step; never a custom action, whose row is
  // read past here; and otherwise it is said to be not known until the operator's next Take or Out.
  const packageSet = new Set(bootPackages);
  const unsentActions = heldActions(replayed, packageSet);
  const ografPlans = bootPackages.map((key) => ({
    key,
    plan: ografRestore(reports[key], seqMode ? headOn.get(key) : undefined, replayed.filter((row) => row.graphic === key)),
  }));
  // A package not taken again is not stepped either (`heldSteps`).
  const steps = heldSteps(replayed, new Set(ografPlans.flatMap(({ key, plan }) => (!plan.play || typedRefused.has(key) ? [key] : []))));
  for (const row of steps.held) unsentActions.add(row);
  const ografUnknown = new Map(ografPlans.flatMap(({ key, plan }) => (plan.unknown ? [[key, plan.unknown] as const] : [])));
  const animates =
    onWithoutPose.length > 0 ||
    ografPlans.some(({ plan }) => plan.play) ||
    replayed.some((row) => row.msg.t === 'play' || row.msg.t === 'stop' || row.msg.t === 'next' || row.msg.t === 'step' || row.msg.t === 'event');
  if (animates) {
    stage.setVisible(false);
    dbg('catch-up', `${missed.length} row(s), off air while they settle`);
    // What runs from here until the stage is back is not on air yet (`onOutcome`, `revealBoot`).
    bootOffAir = true;
  }

  // ── Boot recovery, per graphic: the data half, then the visual half (snap arms timers). ──
  // A GRAPHIC PUBLISHED AGAIN WHILE IT WAS ON AIR kept its old design here (per-graphic replacement
  // G1), and this restart builds it from the new one: its preset or size is resolved again, against
  // the new design's box, before anything of it shows. What was applied stays what is restored (rule
  // 4), only its box is the new one; not measured in time, it goes back as it was and
  // keeps its older design in the report, for the next restart. So does typed data: a measurement
  // takes native values.
  const replaced = new Map<string, AppliedAppearance>();
  await Promise.all(
    recoverable.map(async (key) => {
      const mine = reports[key];
      const look = reportedTyped(mine) ? null : lookOfOlderDesign(mine, payload.ver?.g[key]);
      const now = look && (await stage.placeAgain(key, mine?.data ?? {}, look));
      if (now) replaced.set(key, now);
    }),
  );
  /** The newest data of a graphic rebuilt with a held credits list, restated after its entrance. */
  const heldRestates = new Map<string, ControlMessage>();
  for (const key of recoverable) {
    const mine = resolved.live[key];
    if (!mine) continue;
    if (mine.data || mine.state?.groups) touched.add(key);
    // Its place and size first, with the data half: the frame takes them before anything shows.
    const look = replaced.get(key) ?? reportedLook(mine);
    // TYPED DATA'S BASELINE (E1.2b): the envelope the report banks goes through the same gate as a
    // command carrying it, with its place and size, so one this build cannot read is refused and
    // held with its reason, never aired as anything else. Its native data is empty by design.
    const typedBase = reportedTyped(mine);
    let restate: ControlMessage | null = null;
    if (typedBase) {
      // Read by the gate below before anything airs it: a cast, never a promise.
      const msg = { t: 'update' as const, data: {}, typed: typedBase.typed as TypedValues };
      const gate = typedOutputGate(typed, key, msg);
      if (gate.changed) readyChanged();
      if (gate.apply && gate.values) {
        touched.add(key);
        typedData.set(key, gate.values);
        typedEnvelope.set(key, typedBase.typed);
        stepsSince.set(key, typedBase.steps);
        stage.apply(key, look ? { ...msg, appearance: look } : msg);
        restate = msg;
      } else {
        console.warn(`output: typed data refused for "${key}": ${typedRefused.get(key)}`);
        if (look) stage.apply(key, { t: 'update', data: {}, appearance: look });
      }
    } else {
      if (look) stage.apply(key, { t: 'update', data: {}, appearance: look });
      const steps = reportedSteps(mine);
      if (steps !== undefined && onWithoutPose.includes(key)) stepsSince.set(key, steps);
      if (mine.data) {
        mergedData.set(key, { ...mine.data });
        // A held credits list goes in first, so the take the pose replays takes it; the newest
        // follows (restate) and waits for the next Take, as it did before the reboot (#2075).
        const first = heldFirst(mine.data, mine.state);
        stage.apply(key, { t: 'update', data: first });
        restate = { t: 'update', data: mine.data };
        if (first !== mine.data) heldRestates.set(key, restate);
      }
    }
    // Put back as it was: still a place of the design the report names.
    const placedDesign = mine.state?.design;
    if (!replaced.has(key) && placedDesign) placedOn.set(key, placedDesign);
    // A held graphic's pose is not put back: nothing but a stop reaches it until its data does.
    // The pose, with a score board's latched scoring row beside it (#1908, `reportedSnap`).
    const pose = reportedSnap(mine);
    if (pose && !typedRefused.has(key)) {
      stage.apply(key, pose);
      followHeld(key, pose);
      liveGraphics.add(key);
      // …and the data half AGAIN. Snap resets the graphic before composing the pose, which
      // clears every inline style — including ones the DATA layer owns, like the display:none
      // that hides an image field with no picture (that one recovers as an empty broken-image
      // box otherwise). Restating the data costs one message and repairs graphics whose code
      // was published before the runtime learned to preserve it.
      if (restate) stage.apply(key, restate);
    }
  }
  for (const key of onWithoutPose) {
    // A held graphic is not played again: its entrance would air the previous cue's values.
    if (typedRefused.has(key)) continue;
    stage.apply(key, { t: 'play' });
    followHeld(key, { t: 'play' });
    // Played with a held credits list, the newest follows the entrance and waits (#2075).
    const newest = heldRestates.get(key);
    if (newest) stage.apply(key, newest);
    // With no pose to snap to, it steps back to where its report says it stood (`reportedSteps`).
    const steps = stepsSince.get(key) ?? 0;
    for (const step of stepsBack(steps)) {
      stage.apply(key, step);
      followHeld(key, step);
    }
    stepsSince.set(key, steps);
    liveGraphics.add(key);
    commanded.add(key);
    touched.add(key);
  }
  if (onWithoutPose.length > 0) dbg('catch-up', `on air with no pose, played again: ${onWithoutPose.join(', ')}`);
  for (const { key, plan } of ografPlans) {
    // A held package is not played again either: its entrance would air the previous cue's values.
    if (!plan.play || typedRefused.has(key)) continue;
    stage.apply(key, { t: 'play' });
    // Far along, it goes there in one step: a Go to step can put it past what a walk repeats.
    if (plan.steps > RESTORE_STEPS_MAX) stage.apply(key, { t: 'step', step: { goto: plan.steps, skipAnimation: true } });
    else for (let step = 0; step < plan.steps; step += 1) stage.apply(key, { t: 'next' });
    if (stepsSince.has(key)) stepsSince.set(key, plan.steps);
    liveGraphics.add(key);
    commanded.add(key);
    touched.add(key);
  }
  if (ografUnknown.size > 0) dbg('catch-up', `not known after the restart: ${[...ografUnknown.keys()].join(', ')}`);

  // ── Replay what was missed, then come back on air once the replay has stood still. ──
  //
  // The return used to be a flat 1200 ms from the moment these rows were handed to the stage -
  // before the documents have even loaded, since commands queue until then - and off air used to
  // mean an opacity on the stage, which throttles the documents to about 1 Hz. A cold boot
  // replays the whole log (nothing reported yet means the log's START, outputRecovery.ts), so a
  // production that had been rehearsed came back mid-replay and played every entrance and exit
  // it was catching up on ON AIR: the whole output flashed a second after a CasparCG browser
  // source loaded it. Both halves are fixed - the documents go off air from the inside and keep
  // their frame rate (stage.ts), and WHEN to return is asked rather than guessed (catchUp.ts).
  missed.forEach((row) => apply(row, undefined, true, !unsentActions.has(row)));
  const gap = bootGap<ControlEventRow>(
    bootGapOpen,
    packageSet,
    [...ografUnknown].flatMap(([key, why]) => (why === UNKNOWN_ACTED ? [key] : [])),
    seqMode ? SEQ_TAIL_PAGE : CONTROL_TAIL_PAGE,
    (row) => alreadyInSnapshot(snapshotAt, row.graphic, position(row)),
    steps.untaken,
  );
  const markHeld = (keys: readonly string[]) => {
    for (const key of keys) stage.markUnknown(key, UNKNOWN_ACTED);
  };
  // Said once everything the boot sends has gone, so a Take among the replayed rows cannot clear it.
  for (const [key, why] of ografUnknown) stage.markUnknown(key, why);
  // Only what the boot puts on air, or replays commands for, waits for its frame: a graphic given
  // nothing, or only its data while off air, has nothing on air to draw (marked above only until
  // the boot knew, G2 section 4). This also keeps the list to what is on air (`listed`).
  offAirFrom.forEach((_from, key) => {
    if (!liveGraphics.has(key) && !holds.has(key) && !replayed.some((row) => row.graphic === key && isCommand(row.msg.t))) offAirFrom.delete(key);
  });
  // Everything the boot knows is applied: the READY checks may now warm what nothing touched.
  bootReadAt = Date.now();
  if (catchUpRead) bootHasRead();
  else presence.touch();
  markRecovered();
  if (animates) {
    // A frame that has not loaded when the stage comes back stays hidden by its own flag until it
    // has loaded, run what it holds and stood still (G2 section 4): history never plays on air.
    const revealing = {
      ...stage,
      graphics: stage.graphics,
      setVisible: (visible: boolean) => {
        if (visible) {
          for (const key of stage.graphics) {
            if (stage.released(key)) continue;
            bootHidden.add(key);
            stage.hide(key, true);
          }
        }
        stage.setVisible(visible);
        // Back on air: what ran off air counts now (`revealBoot`).
        if (visible) revealBoot();
      },
    };
    void airWhenSettled(revealing)
      .then((ending) =>
        dbg(
          'catch-up',
          `${missed.length} row(s) replayed, back on air${ending === 'cap' ? ' (still moving at the cap)' : ''}`,
        ),
      )
      // A renderer that is off air with nothing left to put it back is a dark channel for the
      // rest of the show, so whatever went wrong, air comes back and says so where the one
      // surface an operator has on a playout box can show it.
      .catch((error: unknown) => {
        revealing.setVisible(true);
        dbg('catch-up', `failed (${String(error)}) — back on air anyway`);
        console.warn('NoaCG output: the boot catch-up failed; the stage is back on air.', error);
      });
  } else revealBoot();

  // ── Follow the log live (shared discipline: dedupe, hole → tail, refill on resubscribe, and
  // the CONTROL_POLL_MS floor under all three — every recovery above is driven by an event the
  // socket produces, and a channel that never joins produces none of them). ──
  //
  // A renderer that is only ever POLLING is a production running on a 30 s floor instead of a
  // sub-second stream, and it looks identical to a quiet show from every seat. So it is said in
  // both places this page can say anything: the debug overlay while it lasts, and the browser
  // console once — which is what reaches a CasparCG or OBS log when nobody thought to add
  // `&debug=1` first.
  const followStartedAt = Date.now();
  let warnedNotJoined = false;
  dbg('realtime', 'subscribing…');
  const onStatus = ({ status, everJoined }: ControlFollowStatus) => {
    // What the Presence entry says about the log road: joined NOW, not ever.
    const wasJoined = logJoined;
    logJoined = status === 'SUBSCRIBED';
    // Joined again after a drop: the published version may have moved meanwhile (G3 section 6).
    if (logJoined && !wasJoined && versionCheck) versionCheck.poke();
    presence.touch();
    const poll = `${Math.round(CONTROL_POLL_MS / 1000)} s`;
    dbg('realtime', everJoined ? `following (${status})` : `NOT JOINED (${status || 'no status'}) — polling every ${poll}`);
    // Only after a full interval with no join: the first status a healthy channel reports can
    // be CHANNEL_ERROR, and supabase-js rejoins from it within seconds. Warning on that would
    // teach an operator to ignore this line.
    if (everJoined || warnedNotJoined || Date.now() - followStartedAt < CONTROL_POLL_MS) return;
    warnedNotJoined = true;
    console.warn(
      `NoaCG output: the Realtime channel has never joined (${status || 'no status'}). ` +
        `Following the control log by polling every ${poll} — commands can be that late on air.`,
    );
  };
  followsLog = true;
  if (seqMode) {
    // THE NUMBERED LOG (hostedControl.ts followSeqLog, seqFollow.ts): in seq order, a gap is a
    // row in flight and never another production, and a refill applies every row it brings but
    // elides an entrance a later play or stop of the same graphic replaces. No fast road: the
    // numbered frame is written by the same transaction as the command frame and arrives with it,
    // on `seq-<show>`, which is this renderer's log road here. Presence stays on its own topic, so
    // nothing about Presence (a rate limit that closes its channel) can touch this road.
    dbg('commands', 'numbered log (the fast road is not needed)');
    const catchUp = createCatchUp(CATCH_UP_GRACE_MS, () => {
      catchingUp = catchUp.catchingUp;
      readyChanged();
    });
    following = true;
    let logAsked = 0;
    followSeqLog({
      showId: resolved.id,
      from: lastAppliedSeq,
      epoch: followEpoch,
      tail: async (after, epoch) => {
        catchUp.reading();
        lateness.reading();
        logRead = null;
        logAsked = performance.now();
        const tail = await untilAnswered(() => controlOutputTailSeq(outputSlug, after, epoch), { limit: 5 });
        // An empty read reached the log's end, and the follow hands an empty refill to no one.
        if (tail.ok && !tail.value.reset && tail.value.rows.length === 0) markHeld(gap.emptyRead());
        // A boot whose own catch-up read failed has read the log once the follow reaches its end,
        // and once what that read brought is applied: `onRows` runs when this answer resumes the
        // follow, so the boot says it has read only in the task after, never before the work lands.
        if (tail.ok && !tail.value.reset && tail.value.rows.length < SEQ_TAIL_PAGE) setTimeout(bootHasRead, 0);
        return tail.ok ? tail.value : null;
      },
      onRows: (rows, replayed) => {
        // A tail read hands over only rows that were new here, so each one that does is a refill.
        if (replayed) live.refilled();
        const quiet = replayed ? supersededAnimations(rows) : null;
        if (replayed && rows.length) stage.setSoundQuiet(true);
        // History the boot catch-up left unread (control/ografRecovery.ts `bootGap`).
        const { readPast, mark } = gap.batch(rows, replayed);
        const handOver = (row: (typeof rows)[number]) => {
          if (readPast.has(row)) apply(row, 'tail', true, false);
          else apply(row, replayed ? 'tail' : 'log', !quiet?.has(row.seq));
        };
        if (replayed) for (const row of rows) lateness.read(row.created_at);
        const run = rows.filter((row) => !readPast.has(row));
        const times = catchUpTimes(run, !replayed, lateness, { onAir: (graphic) => liveGraphics.has(graphic), isPackage: (graphic) => packages.has(graphic) });
        const runsAt = new Map(run.map((row, i) => [row, times[i]]));
        if (!replayed) for (const row of rows) lateness.live(row.created_at);
        stage.lateRows((sentAt) => {
          for (const row of rows) {
            sentAt((lateFrom = runsAt.get(row) ?? null));
            handOver(row);
          }
        });
        lateFrom = null;
        for (const row of rows) if (!readPast.has(row)) heard(row.msg.t);
        markHeld(mark);
        if (replayed && rows.length) stage.setSoundQuiet(false);
      },
      onHole: () => live.hole(),
      // What is on air, as the log says, for Prepare for Live's "nothing on air here" (./prepare.ts).
      onHead: (head) => noteHead(head.graphics),
      // IN SYNC (READY's guarantee 6, R8): in sync only once a read has reached the end (./inSync.ts).
      onBusy: catchUp.busy,
      onLevel: () => {
        catchUp.level();
        lateness.level();
        logRead = logAsked;
      },
      onFollower: (read) => void (readLog = read),
      // REPUBLISHED under the same address (unpublish + publish keeps the id and the slugs): a new
      // log numbered from 1, so no baseline this renderer holds means anything in it, and every
      // graphic that carries something reports again, in the new log, within the forced spread
      // (and only once across every renderer: the first report banks it for all): the republish
      // emptied every report, and the values it holds would be lost on a reboot. That it is up is
      // left out on purpose: no output puts it on air again (`carried`, #4859). Without `reset` it is the first epoch of the
      // log already followed.
      onEpoch: (epoch, reset) => {
        followEpoch = epoch;
        if (!reset) return;
        // Read from the old log's head, before it goes. A boot that has heard no head yet knows only
        // that a pose was put back, which can be an off one: it is not said to be up, and holds nothing.
        for (const graphic of [...stage.graphics, ...packages]) {
          if (onAirHere(graphic)) carried.set(graphic, carried.get(graphic) === true || headHeard || commanded.has(graphic));
        }
        headOn.clear();
        headHeard = false;
        snapshotAt.clear();
        lastAppliedSeq = 0;
        lastReported.clear();
        resend.reset();
        bankedAt.clear();
        sinceBank.clear();
        for (const graphic of holds.keys()) staleFrom.add(graphic);
        for (const graphic of failures.keys()) staleFrom.add(graphic);
        for (const graphic of typedRefused.keys()) staleFrom.add(graphic);
        for (const graphic of offAirFrom.keys()) staleFrom.add(graphic);
        for (const graphic of stage.graphics) if (stage.waitingFor(graphic) !== null) staleFrom.add(graphic);
        // A Take of the old log still waiting here airs from it when it can run.
        for (const graphic of staleFrom) if (!carried.has(graphic)) carried.set(graphic, false);
        for (const graphic of stage.graphics) {
          if (liveGraphics.has(graphic) || mergedData.has(graphic) || typed.airing.has(graphic)) scheduleReport(graphic, true);
        }
        // A package's word goes into the new log too, so a later restart restores it (E3.2b): not one
        // still up from before, which reports without it (`carried`).
        for (const [graphic, outcome] of stage.ografOutcomes) if (outcome.i !== null) scheduleReport(graphic, true);
        dbg('protocol', 'numbered log (proto 2), republished: following the new log from its start');
      },
      onStatus,
    });
  } else {
    await followControlLog({
      showId: resolved.id,
      onReplay: (replaying) => stage.setSoundQuiet(replaying),
      // Everything up to here is applied — including the catch-up rows replayed above, which is
      // why this is the applied cursor and not the baseline the catch-up started from.
      from: lastAppliedId,
      // The retry lives HERE rather than inside followControlLog. Five tries, then the read is
      // answered as failed (null, never an empty list: #1698), and the next hole in the live
      // stream, or the poll, starts the walk again.
      tail: async (after) => {
        const tail = await untilAnswered(() => controlOutputTail(outputSlug, after), { limit: 5 });
        if (!tail.ok) return null;
        const rows = tail.value;
        const read = { counted: false };
        rows.forEach((row) => fromTail.set(row, read));
        // A read shorter than a page names where the boot's unread history ends (`bootGap`).
        markHeld(gap.tailRead(rows, lastAppliedId));
        return rows;
      },
      onRow: (row) => {
        const read = fromTail.get(row);
        if (read && !read.counted) {
          read.counted = true;
          live.refilled();
        }
        const { readPast, mark } = gap.row(row, !!read);
        if (readPast) apply(row, 'tail', true, false);
        else apply(row, read ? 'tail' : 'log');
        markHeld(mark);
        if (!readPast) heard(row.msg.t);
      },
      onHole: () => live.hole(),
      // THE FAST ROAD, on the surface it matters most for: the audience's picture. Every command
      // here also arrives as a durable row a few hundred milliseconds later, and `applyCommand`
      // drops whichever copy is second.
      onCommand: (items) => items.forEach((item) => {
        applyCommand(item.graphic, item.msg, undefined, 'fast');
        heard(item.msg.t);
      }),
      // THE FAST ROAD, on the debug overlay, because it is the only place its absence can be seen.
      // A command channel that never joins costs no correctness - every command still arrives as a
      // durable row - so nothing goes red and air simply goes back to being a few hundred
      // milliseconds late. This line is what turns that into something an operator can read out to
      // whoever asks why the graphics feel slow again.
      onCommandStatus: (status) => {
        cmdJoined = status === 'SUBSCRIBED';
        presence.touch();
        dbg('commands', status === 'SUBSCRIBED' ? 'fast road joined' : `NOT JOINED (${status}) — the log road only`);
      },
      onStatus,
    });
  }

  // ── Heartbeat: operator surfaces read output_seen_at staleness as "renderer connected". With
  // migration 0140 the same call carries this page's session and what its host says, every minute,
  // or every 5 minutes once no command has reached it for 24 hours (./checkin.ts). ──
  const session = outputSessionId();
  const program = outputProgram();
  const beat = createCheckin({
    info: () => hostWatch.read().then((host) => ({ ...program, build: LIVE_BUILD, ...host })),
    checkin: (info) => controlOutputCheckin(outputSlug, session, info),
    seen: () => controlOutputSeen(outputSlug),
  });
  pace = createCheckinPace({
    now: () => Date.now(),
    setTimer: (ms, run) => {
      const t = setTimeout(run, ms);
      return () => clearTimeout(t);
    },
    beat,
    since: Math.max(keptActivity(Date.now()), heardEarly),
  });
}

// This code runs, so output.html stops watching for a page whose scripts were refused.
(window as unknown as { __outputStarted?: (() => void) | null }).__outputStarted?.();
void boot();
