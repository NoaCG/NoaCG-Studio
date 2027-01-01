// The output STAGE (docs/CLOUD_PLAYOUT.md §3): one fixed-size surface at the production
// resolution, CSS-scaled to the viewport, holding ONE sandboxed iframe per published graphic —
// all built at load (preload), each composed through the same composeDocument the editor
// previews with. Templates start invisible by the SPX contract, so an idle stacked graphic
// shows nothing.
//
// Every graphic is a LAYER, and payload order is the stack: index 0 furthest back, the last
// entry on top. Several layers are on air at once by design — a bug, a lower third and a
// ticker are three graphics, so taking a cue on one of them leaves the other two exactly as
// they were. Nothing here decides that; the stage stays dumb and the log says who plays.
//
// The stage is deliberately DUMB: it routes ControlMessages to the right iframe as
// previewProtocol commands and reports back what it forwarded. Which cue airs, and stopping the
// previously-live graphic, are the CONTROL surfaces' decisions — they ride the log as ordinary
// commands, whoever wrote them (an operator today, a data connector later).

import { composeDocument } from '../preview/composeDocument';
import { measureDocument } from '../preview/measureDocument';
import { createPlacer, PLACE_CAP_MS } from './placeOnOutput';
import {
  postPreviewCmd,
  FRAME_HOLD_CAP_MS,
  PREVIEW_ERROR_TYPE,
  PREVIEW_HELD_TYPE,
  PREVIEW_READY_TYPE,
  PREVIEW_STATE_TYPE,
  snapCommand,
  type PreviewErrorMessage,
  type PreviewHeldMessage,
  type PreviewCmd,
  type PreviewMachineState,
  type PreviewReadyMessage,
  type PreviewStateMessage,
} from '../preview/previewProtocol';
import type { ControlEventRow, OutputGraphicSpec, OutputPayload } from '../control/hostedControl';
import type { ControlMessage } from '../control/controlModel';
import { frameCss, isIdentity, MEASURE_QUALIFY, placedAppearance, readAppearance, samePlace, standInLogo, styleKey, type AppliedAppearance, type Measurement, type PlaceHint } from '../control/cueAdjust';
import { documentStyle, hasStyle } from '../control/cueStyle';
import { readTypedWire, typedValuesOf } from '../model/ografTyped';
import { fittedTransform, mountForeignOgraf, type ForeignFit, type ForeignOgrafLayer, type ForeignOgrafOptions, type ForeignOgrafSpec, type OgrafReturn } from './foreignOgraf';
import { ografLoadData, type OgrafOutcome } from '../control/ografOutcome';
import { UNKNOWN_REMOUNTED, UNKNOWN_STEP } from '../control/ografRecovery';
import { countState } from '../model/countRecovery';
import { heldList } from '../control/outputRecovery';
import { ografCallFor } from '../control/ografContract';
import type { SpxTemplate, SoundAssetRef } from '../model/types';
import { soundBlob, soundBytes } from '../assets/soundAssets';
import { DEFAULT_SETTINGS } from '../model/types';
import { createSoundBudget } from '../assets/soundBudget';

export interface SoundStatus { n: number; of: number; bytes: number; error: string | null }
let soundStageId = 0;

/** Rebuild a renderable SpxTemplate from the published snapshot. Fields/settings/layers are
 *  parsed views the composer never reads — the html/css/js carry the truth, as always. */
function templateFromSpec(spec: OutputGraphicSpec): SpxTemplate {
  return {
    name: spec.key,
    type: 'blank',
    resolution: spec.resolution,
    fps: spec.fps,
    html: spec.html,
    css: spec.css,
    js: spec.js,
    fields: [],
    settings: DEFAULT_SETTINGS,
    assets: spec.assets.map((a) => ({ ...a })),
    layers: [],
  };
}

export interface OutputStage {
  sounds: ReadonlyMap<string, SoundStatus>;
  onSound(cb: (graphic: string) => void): void;
  /** Mute catch-up execution without changing the picture; restore current loops once. */
  setSoundQuiet(quiet: boolean): void;
  /** A published version arrived whose files `faceAsset` now answers: a graphic whose applied look
   *  names a logo this output did not hold is told its style again, with the picture in it. */
  restyle(): void;
  /** Route one command to its graphic's document. Unknown graphics and the log's status rows
   *  ('cue'/'staged'/'live') are ignored, so a caller can feed rows straight through. `at`, the
   *  row's position, asks for its outcome (`onOutcome`): exactly one per command (live-publishing
   *  G2 section 1). */
  apply(graphic: string, msg: ControlEventRow['msg'], at?: number, watch?: boolean): void;
  /** Rows of one read of the log, some of them LATE (./lateness.ts `catchUpTimes`).
   *  `run` hands them over as ever, naming before each the time it was sent (Infinity: now, but
   *  together with the late ones), or null for one that is not late. A document gets its late
   *  commands together and runs them in one task, each at its own time (preview/previewProtocol.ts
   *  'late'); a package's land without animation. */
  lateRows(run: (sentAt: (at: number | null) => void) => void): void;
  /** Each command given an `at`: `posted` (it reached the document or the package's Graphic),
   *  `skipped` (nothing to post), or failed with a reason. Once per command. */
  onOutcome(cb: (at: number, graphic: string, outcome: StageOutcome) => void): void;
  /** Positions handed over with `at` that have no outcome yet, per graphic, oldest first. */
  waitingFor(graphic: string): number | null;
  /** Hide one graphic's frame (picture and sound) or show it again as the stage itself is. A frame
   *  that has not loaded takes the hide before anything it holds. */
  hide(graphic: string, hidden: boolean): void;
  /** The values each graphic's document was last handed by an `update` (for specs). */
  handed: ReadonlyMap<string, unknown>;
  /** The graphic's current frame has loaded (or was released on a fallback face). */
  released(graphic: string): boolean;
  /** Ask a graphic's document for its machine state (answers arrive via onState). */
  requestState(graphic: string): void;
  /** The latest machine state each document reported (null = none / not machine-bearing). */
  states: ReadonlyMap<string, PreviewMachineState | null>;
  /** The place and size each graphic holds applied (playout adjustments): the last `update` that
   *  carried an `appearance`, kept across a stop, a rebuilt document and a swap. Absent: none. */
  appearances: ReadonlyMap<string, AppliedAppearance>;
  /** What a graphic's place, size and style are reported as: the look as it was sent, for the design
   *  it was sent for. A page draws that design, and a restart builds it, so `onDesign`'s place for
   *  the older one it still runs stays here. Undefined: none. */
  reported(graphic: string): AppliedAppearance | undefined;
  /** `look`, applied to an older design of the graphic, resolved again for the box its current one
   *  gives `values`; null when that could not be measured within PLACE_CAP_MS. A page still holding
   *  the older place sends it back with a new style alone, and the graphic then keeps this one. */
  placeAgain(graphic: string, values: Record<string, string>, look: AppliedAppearance & { from: PlaceHint }): Promise<AppliedAppearance | null>;
  /** The field ids each document last reported as TOO LONG to fit (`noacgTextOverflow()`, see
   *  PreviewStateMessage.overflow). Empty for a graphic that fits, and for every template that
   *  answers no such question. */
  overflow: ReadonlyMap<string, string[]>;
  /** How far each document's animations had run at its last state reply, in milliseconds
   *  (PreviewStateMessage.motion). Updated by the same poll as `states`. A caller asks twice and
   *  compares: the same number twice means that graphic stood still in between. */
  motion: ReadonlyMap<string, number>;
  /** How many state replies each document has sent. A document runs ONE command at a time, so
   *  an ask made while it is mid-burst is answered only when that burst ends: without this, an
   *  unanswered ask reads exactly like an answer that nothing has moved. A caller comparing two
   *  `motion` readings must check this went UP between them, or it is comparing silence. */
  replies: ReadonlyMap<string, number>;
  /** Called whenever a document reports a state OR an overflow set that differs from the last
   *  one seen. Both ride the one reply, so one callback carries both. */
  onState(cb: (graphic: string, state: PreviewMachineState | null, overflow: string[]) => void): void;
  /** Called when a document's answer to "does a newer list wait for the next Take?"
   *  (PreviewStateMessage.waits) differs from the last one seen, and on the first answer of each
   *  frame, so a host that keeps the fact can never hold one a rebuilt stage has not said. Apart
   *  from `onState`: the output renderer reports on that, and this fact is the monitor's alone. */
  onWaits(cb: (graphic: string, waits: boolean) => void): void;
  /** The PUBLISHED graphic keys the stage hosts, in LAYER order — furthest back first. Foreign
   *  packages are not listed: they answer no state request, which the boot catch-up waits on
   *  (catchUp.ts). Their keys are `ografReturns`'. */
  graphics: string[];
  /** What each FOREIGN OGraf Graphic has answered, in arrival order (foreignOgraf.ts). A foreign
   *  Graphic reports no machine state, so this is all a caller hears back from one. */
  ografReturns: ReadonlyMap<string, readonly OgrafReturn[]>;
  /** A FOREIGN Graphic's layer, for its answered calls and its step controls (foreignOgraf.ts
   *  `call`, `step`, E2.2). A NoaCG graphic has none: it steps by » Next and recovers by Snap,
   *  and neither is ever offered as an OGraf step. */
  foreignLayer(key: string): ForeignOgrafLayer | undefined;
  /** What each PUBLISHED foreign package (a payload graphic with `ograf`, E3.2a) last came to on
   *  this stage, by key: its instance and its last answered call, or why it is not mounted. This
   *  is the output's own word, what its report carries; nothing here is the controller's. */
  ografOutcomes: ReadonlyMap<string, OgrafOutcome>;
  /** Called whenever an entry of `ografOutcomes` changes. */
  onOgraf(cb: (graphic: string) => void): void;
  /** Resolves once every call sent to every package so far has settled. */
  ografSettled(): Promise<void>;
  /** A published package whose state a restart could not prove (control/ografRecovery.ts): its
   *  outcome says so, with `why`, until the operator's next Take or Out of it. */
  markUnknown(key: string, why: string): void;
  /** Take the WHOLE stage off or back on air — the renderer's own surface, never the graphics'
   *  own state. Boot catch-up replays missed commands as commands, so their animations run;
   *  airing that replay would put the outage's history on screen. Off air it settles unseen and
   *  the return shows the finished picture (docs/CLOUD_PLAYOUT.md §3). */
  setVisible(visible: boolean): void;
  /** Resolves once EVERY graphic's document has loaded and been handed the commands queued for
   *  it. Until then nothing sent to the stage has run, so a caller timing how long a burst of
   *  commands takes to play out starts its clock here, not when it sent them. */
  whenLoaded(): Promise<void>;
  /** Graphics released to air before their document finished loading: a font (or another
   *  subresource) had not answered `FRAME_HOLD_CAP_MS` after the document was parsed, so the
   *  graphic runs its commands on its fallback faces. `fonts` is what it was waiting for;
   *  `late` turns true when the document finally loads (the font answered or failed), and the
   *  entry stays so the debug line can still say the graphic was released early. `heldLine`
   *  words it. */
  held: ReadonlyMap<string, { fonts: string[]; late: boolean }>;
  /** Called whenever `held` changes. */
  onHeld(cb: () => void): void;
  /** The first error each document reported on the load-time channel (`window.onerror` and
   *  unhandled rejections, composeDocument's capture script), from the moment it began parsing.
   *  READY reads one that arrived before the graphic's warm pass as "not prepared". */
  errors: ReadonlyMap<string, string>;
  /** Called whenever `errors` gains an entry. */
  onError(cb: (graphic: string) => void): void;
  /** Called once per graphic, the moment its document is released to air (loaded, or held back
   *  by a font past the cap) and handed the commands queued for it. */
  onLoaded(cb: (graphic: string) => void): void;
  /**
   * THE WARM PASS AND READY CHECK (previewProtocol.ts 'warm'): hand the graphic `data` as an
   * off-air `update` in its command queue (none: check only), then resolve with what the document
   * reports about its fonts, images and the update. Resolves null when no answer came within
   * `WARM_ANSWER_MS` of the document loading (a document too busy or broken to answer). Queued
   * like any command until the document loads.
   */
  warm(graphic: string, data: Record<string, string> | null): Promise<PreviewReadyMessage | null>;
  /** Re-measure the fit box and rescale. The stage does this on every window resize; a host
   *  whose box changes for other reasons (a panel resize) calls it itself. */
  rescale(): void;
  /**
   * PER-GRAPHIC REPLACEMENT (docs/work-specs/per-graphic-replacement/spec.md D1): build `spec` in
   * a hidden frame beside the graphic's running one. It loads and answers a warm pass like any
   * frame, but no command reaches it and nothing of it reaches air until `swapIn`.
   */
  prepare(spec: OutputGraphicSpec, options?: { loadSound?: (asset: SoundAssetRef) => Promise<Blob> }): StagedFrame;
  /** Add a graphic the stage did not host, the way a boot builds one: commands queue until its
   *  document loads, and `onLoaded` fires for it. `version` is the publication it comes from, which
   *  an imported package's base is asked with (`ografBase`). */
  add(spec: OutputGraphicSpec, version?: string, options?: { loadSound?: (asset: SoundAssetRef) => Promise<Blob> }): void;
  /** Take a graphic and its frame off the stage. */
  remove(graphic: string): void;
  destroy(): void;
}

/** What became of one command handed to the stage with its position. */
export type StageOutcome = 'posted' | 'skipped' | { failed: 'load' | 'limit' | 'typed'; overdue?: true };

/** A command with no outcome this long after it was handed over fails with `load`. */
export const OUTCOME_WATCHDOG_MS = 20_000;

/** A frame `prepare` built: hidden, and not its graphic's frame until `swapIn`. */
export interface StagedFrame {
  readonly spec: OutputGraphicSpec;
  /** Resolves once its document has loaded, or has been released on a fallback face. */
  whenLoaded: Promise<void>;
  /** The warm pass and READY check, as `OutputStage.warm`. */
  warm(data: Record<string, string> | null): Promise<PreviewReadyMessage | null>;
  /** The first error its document reported while loading, or null. */
  error(): string | null;
  /** Make it its graphic's frame, once loaded: `data` is written into it, it shows, and the frame
   *  it replaces leaves. Its graphic joins `graphics` if the stage did not host it. */
  swapIn(data: Record<string, string> | null): void;
  /** Remove it without swapping it in. */
  discard(): void;
}

export interface OutputStageOptions {
  /** Applied to each NoaCG document after it is composed: the app's own monitors stop a graphic's
   *  endless loop (preview/guardLoops.ts). Absent on every output, which runs the graphic as it is. */
  guard?: (srcdoc: string) => string;
  /** Every Take drawn settled (obs-scenes OS1a R9): a scene link's stage, where no entrance frame
   *  may reach OBS preview or program. Absent: a Take plays its entrance, as always. */
  settled?: boolean;
  sound?: 'program';
  soundQuiet?: boolean;
  soundBudget?: ReturnType<typeof createSoundBudget>;
  loadSound?: (asset: SoundAssetRef) => Promise<Blob>;
  /** The box the stage scales itself into. Defaults to the VIEWPORT, which is what the /output
   *  page wants — its root fills the window and a browser source is the window. The production
   *  page's rehearsal embed passes its own panel's size instead, so one stage implementation
   *  serves both and a rehearsal cannot drift from what airs. Call `rescale()` on the returned
   *  stage after the box changes; the stage listens to window resizes either way. */
  fit?: () => { width: number; height: number };
  /** FOREIGN OGraf packages to place on the stage beside the published graphics, each in its
   *  own isolated frame (foreignOgraf.ts, docs/OGRAF_ECOSYSTEM.md §3). The published graphics
   *  load exactly as they do without it. */
  foreign?: ForeignOgrafSpec[];
  /** How those packages are driven (foreignOgraf.ts); a harness shortens the call deadline. */
  ograf?: ForeignOgrafOptions;
  /** THE BASE A PUBLISHED PACKAGE IS SERVED FROM (E3.2a): a payload graphic with `ograf` mounts from
   *  the URL this answers (the /output page asks the server, api/_lib/outputOgraf.ts), or, answered
   *  null, is not mounted and says why. Absent (the production page's monitors, which serve no
   *  package), each such graphic draws a plate saying it is not shown here while it is up. */
  ografBase?: (spec: OutputGraphicSpec, version?: string) => Promise<string | null>;
  /** The instance this output's previous document had mounted for each package (E3.2b): a package's
   *  first mount here names it as the instance it replaced, so its late word is refused. */
  ografReplaced?: Record<string, string>;
  /** An imported face's bytes this stage's payload does not hold, by path, read when a style names
   *  it: the production page's PROGRAM monitor, whose payload is built once per pool, hands the
   *  production look's own files in here, so a look turned on later reaches it with no rebuild. */
  faceAsset?: (src: string) => string | null;
  /** A graphic was sent another place or size than the one it held: `look`, as sent. */
  onPlaced?: (graphic: string, look: AppliedAppearance) => void;
  /** The digest of the design a graphic runs now ('' or absent: nobody knows it). */
  design?: (graphic: string) => string;
  /** `look`, resolved for another design (`PlaceHint.design`), on the one the graphic runs now with
   *  `values` (none: what it holds). At once, never a wait; null when nothing says, and `look` then
   *  applies as it is. */
  placeOn?: (graphic: string, look: AppliedAppearance, values: Record<string, string>) => AppliedAppearance | null;
}

/** How long a warm pass waits for the document's answer once it has loaded: the document caps its
 *  own wait at FRAME_HOLD_CAP_MS, so this only catches a document that answers nothing at all. */
export const WARM_ANSWER_MS = FRAME_HOLD_CAP_MS + 5_000;
/** A document that has not loaded after this long never will, as far as READY is concerned: it is
 *  not prepared (§5.2 measured 1.4 to 3 s from open to ready). */
export const FRAME_LOAD_MS = 20_000;

/** The output's debug line for `OutputStage.held`, or null when every document loaded in time. */
export function heldLine(held: OutputStage['held']): string | null {
  if (held.size === 0) return null;
  return [...held]
    .map(([graphic, { fonts, late }]) => {
      const what = fonts.length ? fonts.join(', ') : 'a resource';
      return late
        ? `${graphic} released on a fallback face (${what} was late)`
        : `${graphic} released on a fallback face, still waiting for ${what}`;
    })
    .join('; ');
}

/** Build the stage into `root` and keep it scaled to its fit box (the viewport by default). */
export function createOutputStage(
  root: HTMLElement,
  payload: OutputPayload,
  options: OutputStageOptions = {},
): OutputStage {
  const { width, height } = payload.resolution;
  const stage = document.createElement('div');
  stage.style.cssText = [
    `width:${width}px`,
    `height:${height}px`,
    'position:absolute',
    'left:50%',
    'top:50%',
    'transform-origin:0 0',
    'background:transparent',
  ].join(';');
  root.appendChild(stage);

  // Predictable broadcast scaling: the stage is always resolution-exact design pixels, centred
  // and uniformly scaled to fit its box (a 1920×1080 production fills a 1920×1080 browser
  // source 1:1; any other size letterboxes transparently).
  const fit = options.fit ?? (() => ({ width: window.innerWidth, height: window.innerHeight }));
  const rescale = () => {
    const box = fit();
    const scale = Math.min(box.width / width, box.height / height);
    // transform-origin 0 0 + a translate by half the SCALED size: the stage stays centred
    // without percentage translates compounding with the scale.
    stage.style.transform = `translate(${(-width * scale) / 2}px, ${(-height * scale) / 2}px) scale(${scale})`;
  };
  rescale();
  window.addEventListener('resize', rescale);

  /**
   * ONE DOCUMENT. A graphic's frame is normally the one the boot built for it; per-graphic
   * replacement (docs/work-specs/per-graphic-replacement/spec.md) builds a second one beside it,
   * hidden, and swaps it in once it has passed READY's checks. So everything a document owns
   * lives here, and the per-graphic maps below speak for each graphic's CURRENT frame only.
   */
  interface Frame {
    /** This stage's serial for the document, unique across every frame it ever builds. */
    id: number;
    key: string;
    spec: OutputGraphicSpec;
    iframe: HTMLIFrameElement;
    /** The operator's layer it paints at. */
    layer: number;
    /** Its graphic's frame (as opposed to one prepared beside it). */
    current: boolean;
    /** Built by the boot and not loaded yet: `whenLoaded` waits for it. */
    boot: boolean;
    loaded: boolean;
    /** Commands waiting for the document to load, each with the position it answers for. */
    queue: { cmd: PreviewCmd; at?: number }[];
    /** Late commands of the read being handed over (`lateRows`), not posted yet. */
    late: { cmd: PreviewCmd; at: number }[];
    /** Hidden by its graphic's own flag (`hide`), whatever the stage is. */
    hidden: boolean;
    /** Warm passes asked for before the document loaded: their answer clocks start at the load. */
    armOnLoad: (() => void)[];
    /** Warm passes waiting for the document's answer, oldest first. */
    warming: ((answer: PreviewReadyMessage | null) => void)[];
    /** What the document reported, mirrored into the per-graphic maps while it is current. */
    error: string | null;
    hold: { fonts: string[]; late: boolean } | null;
    sound: SoundStatus | null;
    loadSound?: (asset: SoundAssetRef) => Promise<Blob>;
    /** Its sound budget allocations, released with it. */
    budgetKeys: Set<string>;
    onRelease: () => void;
    whenLoaded: Promise<void>;
    /** The style its document was last told (control/cueAdjust.ts `styleKey`), '' for none. */
    styled?: string;
    /** Its style names a logo this output holds no picture for yet (`restyle`). */
    lacksLogo?: boolean;
  }

  /** Each graphic's current frame, by key. */
  const frames = new Map<string, Frame>();
  /** Frames prepared beside a graphic's current one. */
  const staged = new Set<Frame>();
  /** The graphics in LAYER order, furthest back first: one array, kept in place, so a reader
   *  holding `stage.graphics` sees graphics join and leave. */
  const graphics: string[] = [];
  const states = new Map<string, PreviewMachineState | null>();
  const appearances = new Map<string, AppliedAppearance>();
  /** Per graphic, its look as its last command carried it: what a design that swaps in later under
   *  it resolves from (`onDesign`). */
  const sentLooks = new Map<string, AppliedAppearance>();
  /** `look` for the design the graphic runs now. */
  const onDesign = (graphic: string, look: AppliedAppearance, values: Record<string, string>): AppliedAppearance | null => {
    const made = look.from?.design;
    const design = options.design?.(graphic);
    if (!made || !design || made === design) return look;
    return options.placeOn?.(graphic, look, values) ?? null;
  };
  const holdLook = (graphic: string, look: AppliedAppearance) => {
    if (isIdentity(look)) appearances.delete(graphic);
    else appearances.set(graphic, look);
  };
  /** Per graphic, the place `placeAgain` resolved again and what it became. */
  const placedAgain = new Map<string, { was: AppliedAppearance; now: AppliedAppearance }>();
  /** THE FRAME TRANSFORM (playout adjustments): place and size live on the frame NoaCG owns, never
   *  in the document, so no template code, reset or snap can undo them. The applied record is
   *  written on the frame as `data-appearance`, what a test reads; the identity writes nothing. */
  const paintAppearance = (iframe: HTMLIFrameElement, graphic: string, fit: ForeignFit | null = null) => {
    const look = appearances.get(graphic);
    // A fitted package (foreignOgraf.ts) keeps its fit under any adjustment, and with none.
    const css = fit ? { transform: fittedTransform(fit, look?.frame), origin: '0 0' } : frameCss(look);
    iframe.style.transform = css.transform;
    iframe.style.transformOrigin = css.origin;
    // What it applies: `from` moves nothing.
    if (look) iframe.dataset.appearance = JSON.stringify({ ...look, from: undefined });
    else delete iframe.dataset.appearance;
  };
  /** An imported face's bytes, for a declaration's `src`: the graphic's own copy of the file first,
   *  then any graphic of this production that ships it (the production holds a face once). */
  const assetData = (graphic: string, src: string): string | null => {
    const own = frames.get(graphic)?.spec.assets.find((a) => a.path === src);
    if (own) return own.data;
    for (const f of frames.values()) {
      const found = f.spec.assets.find((a) => a.path === src);
      if (found) return found.data;
    }
    return options.faceAsset?.(src) ?? null;
  };
  /** The logo that was up stays up until a publish brings the new one's file (#4824). */
  const withStandIn = (graphic: string, look: AppliedAppearance) => standInLogo(look, appearances.get(graphic), (src) => assetData(graphic, src) !== null);
  /** TYPE AND COLOUR (phase 2): unlike the frame transform, style lives in the document, so it is
   *  told to the graphic's current document whenever it changes and to each new one it moves to. */
  /** `alone`: no data update rides with this style (a send to on-air graphics, phase 3), so the
   *  document refits with the values it airs instead of waiting for one. */
  const paintStyle = (frame: Frame, alone = false) => {
    const look = appearances.get(frame.key);
    const key = styleKey(look);
    // A logo whose picture this output did not hold yet is told again once it does (`restyle`).
    const lacked = frame.lacksLogo === true;
    if ((frame.styled ?? '') === key && !lacked) return;
    const style = documentStyle(look, (src) => assetData(frame.key, src));
    const lacks = !!look?.logo && assetData(frame.key, look.logo.src) === null;
    if ((frame.styled ?? '') === key && lacks) return;
    frame.styled = key;
    frame.lacksLogo = lacks;
    postTo(frame, { cmd: 'style', ...style, ...(alone ? { alone: true } : {}) });
  };
  const overflow = new Map<string, string[]>();
  const motion = new Map<string, number>();
  const replies = new Map<string, number>();
  const stateCbs: ((graphic: string, state: PreviewMachineState | null, overflow: string[]) => void)[] = [];
  /** Per graphic, the last `waits` answer; absent until its frame first answers. */
  const waiting = new Map<string, boolean>();
  const waitCbs: ((graphic: string, waits: boolean) => void)[] = [];
  let resolveLoaded: () => void = () => {};
  const allLoaded = new Promise<void>((resolve) => {
    resolveLoaded = resolve;
  });
  /** The payload's NoaCG graphics; a published foreign package (`ograf`) is never composed. */
  const isNative = (spec: OutputGraphicSpec) => spec.ograf === undefined;
  /** Boot frames not loaded yet; a payload with no graphics has nothing to wait for. */
  let bootPending = payload.graphics.filter(isNative).length;
  if (bootPending === 0) resolveLoaded();
  const bootSettled = (frame: Frame) => {
    if (!frame.boot) return;
    frame.boot = false;
    if ((bootPending -= 1) === 0) resolveLoaded();
  };
  const held = new Map<string, { fonts: string[]; late: boolean }>();
  const heldCbs: (() => void)[] = [];
  const errors = new Map<string, string>();
  const errorCbs: ((graphic: string) => void)[] = [];
  const loadedCbs: ((graphic: string) => void)[] = [];
  const encoded = new Map<string, Promise<Blob>>();
  const soundDeadlines = new Set<ReturnType<typeof setTimeout>>();
  const sounds = new Map<string, SoundStatus>(), soundCbs: ((graphic: string) => void)[] = [];
  const budget = options.soundBudget ?? createSoundBudget(), budgetId = ++soundStageId;
  let frameSerial = 0;
  let destroyed = false;
  /** The whole stage off air (`setVisible(false)`) and its sounds quiet (`setSoundQuiet(true)`):
   *  a frame that joins later is told the same before it can be seen or heard. */
  let offAir = false;
  let quiet = false;

  const release = (frame: Frame) => {
    if (frame.loaded) return;
    frame.loaded = true;
    // A prepared frame stays hidden: it reaches air only through `swapIn`.
    if (frame.current) frame.iframe.style.visibility = 'visible';
    const queue = frame.queue;
    frame.queue = [];
    for (const item of queue) postPreviewCmd(frame.iframe.contentWindow, item.cmd);
    for (const item of queue) if (item.at !== undefined) settleAt(item.at, 'posted');
    bootSettled(frame);
    for (const arm of frame.armOnLoad) arm();
    frame.armOnLoad = [];
    frame.onRelease();
    if (frame.current) for (const cb of loadedCbs) cb(frame.key);
  };
  const postTo = (frame: Frame, cmd: PreviewCmd) => {
    if (lateAt !== null && cmd.cmd !== 'late' && !frame.loaded) cmd = { cmd: 'late', items: [{ cmd, at: lateAt }] };
    if (lateAt !== null && cmd.cmd !== 'late') {
      frame.late.push({ cmd, at: lateAt });
      lateFrames.add(frame);
      return;
    }
    postLate(frame);
    if (!frame.loaded) frame.queue.push(currentAt === undefined ? { cmd } : { cmd, at: currentAt });
    else postPreviewCmd(frame.iframe.contentWindow, cmd);
  };
  /** When the row being handed over was sent, if it is late (`lateRows`). */
  let lateAt: number | null = null;
  /** …and of each such row, for one the placer keeps until its place is measured. */
  const lateOf = new WeakMap<object, number>();
  const lateFrames = new Set<Frame>();
  /** The late commands a frame has been handed go to it as one, before anything after them. */
  const postLate = (frame: Frame) => {
    if (!lateFrames.delete(frame)) return;
    const items = frame.late;
    frame.late = [];
    postTo(frame, { cmd: 'late', items });
  };
  const postAllLate = () => {
    for (const frame of [...lateFrames]) postLate(frame);
  };
  // ── OUTCOMES (live-publishing G2 section 1): every command handed over with its position gets
  // exactly one, by that position, never by counting. ──
  const outcomeCbs: ((at: number, graphic: string, outcome: StageOutcome) => void)[] = [];
  /** Commands with no outcome yet, each under a key of its own (a republished log numbers from 1
   *  again, so a position alone could name two commands): its position, graphic and when it was
   *  handed over. Every `at` inside the stage below is such a key; the position goes out only in
   *  the outcome. */
  const unsettled = new Map<number, { at: number; graphic: string; since: number; watch: boolean; overdue?: true }>();
  let lastKey = 0;
  /** The key of the command `applyNow` is handling, for what it queues. */
  let currentAt: number | undefined;
  const settleAt = (key: number, outcome: StageOutcome) => {
    const entry = unsettled.get(key);
    if (!entry) return;
    unsettled.delete(key);
    for (const cb of outcomeCbs) cb(entry.at, entry.graphic, outcome);
  };
  /** A frame that goes with commands still queued: each is answered `skipped`. */
  const skipQueued = (frame: Frame) => {
    for (const item of frame.queue) if (item.at !== undefined) settleAt(item.at, 'skipped');
  };
  const watchdog = setInterval(() => {
    const now = Date.now();
    unsettled.forEach((entry, at) => {
      // OVERDUE (the owner's D1, 2026-11-12): a command with no outcome after 20 s is reported
      // failed once, and nothing is dropped. A late frame or package still runs its whole queue,
      // history first and hidden, and its final `posted` clears the red.
      if (!entry.watch || entry.overdue || now - entry.since < OUTCOME_WATCHDOG_MS) return;
      const frame = frames.get(entry.graphic);
      console.warn(
        `output stage: "${entry.graphic}" command ${entry.at} had no outcome after ${OUTCOME_WATCHDOG_MS} ms ` +
          `(frame ${frame ? (frame.loaded ? 'loaded' : 'loading') : 'none'}, queued here ${frame ? frame.queue.some((item) => item.at === at) : false}, ` +
          `placing ${placer.placing(entry.graphic)}, package ${waitingOgraf.has(entry.graphic)}).`,
      );
      entry.overdue = true;
      for (const cb of outcomeCbs) cb(entry.at, entry.graphic, { failed: 'load', overdue: true });
    });
  }, 1_000);
  /** Which command (its key) a message answers for, across the placer's and the packages' waits. */
  const atOf = new WeakMap<object, number>();
  // Commands QUEUE until the iframe's document has loaded its command listener — a
  // postMessage into an unloaded srcdoc is silently lost, which is exactly what ate the boot
  // recovery burst on a renderer refresh (live commands worked; the restore did not).
  const post = (graphic: string, cmd: PreviewCmd) => {
    const frame = frames.get(graphic);
    if (frame) postTo(frame, cmd);
  };

  /** The OPERATOR'S layer number (docs/PLAYOUT_DASHBOARD.md §5) — the same one the exported
   *  package declares, so a production stacks identically in the browser output and on a
   *  CasparCG server. A payload published before the field falls back to the graphic's array
   *  position, which is what this used to be. */
  const layerOf = (spec: OutputGraphicSpec, index: number) => (Number.isFinite(spec.layer) ? Number(spec.layer) : index + 1);
  /** …and for a graphic joining or replacing one later: a replacement without a layer keeps the
   *  place of the frame it replaces, a newcomer goes on top. */
  const laterLayerOf = (spec: OutputGraphicSpec) =>
    Number.isFinite(spec.layer) ? Number(spec.layer) : (frames.get(spec.key)?.layer ?? graphics.length + 1);

  /** Build a document for `spec` into the stage: last, or right after the frame `after` (moving
   *  an iframe later would load its document again). */
  const makeFrame = (spec: OutputGraphicSpec, layer: number, current: boolean, loadSound?: Frame['loadSound'], after?: HTMLIFrameElement): Frame => {
    const iframe = document.createElement('iframe');
    // The same sandbox posture as every preview surface: published template code must never
    // reach the app origin (no allow-same-origin, ever — see preview/previewProtocol.ts).
    iframe.setAttribute('sandbox', 'allow-scripts');
    // Program sounds are played by this output's audio context. Delegate autoplay to its
    // sandboxed children; monitor/preparation stages still remain silent by construction.
    iframe.setAttribute('allow', 'autoplay');
    iframe.setAttribute('title', spec.key);
    // The layer number the production authored, stated rather than implied. An explicit
    // z-index makes the stack a property of the LAYER instead of a property of the append
    // loop, which is what a production changing a graphic's layer is entitled to rely on.
    iframe.dataset.layer = String(layer);
    // A frame prepared beside its graphic's running one says so until it takes over.
    if (!current) iframe.dataset.prepared = '';
    iframe.style.cssText = [
      'position:absolute',
      'left:0',
      'top:0',
      `width:${spec.resolution.width}px`,
      `height:${spec.resolution.height}px`,
      `z-index:${layer}`,
      'border:0',
      'background:transparent',
      // HIDDEN UNTIL ITS DOCUMENT HAS LOADED. Until `load` the frame holds a document that is
      // only partly read: composeDocument puts the color-scheme meta at the END of the
      // template's head, and the template CSS that hides its layers after that. Chromium paints
      // a frame whose document declares no color-scheme inside this dark-scheme page with an
      // OPAQUE WHITE canvas (measured: a full-frame white layer), and every frame here is
      // full-resolution, so that window is a whole-output flash waiting for a slow machine.
      // Hidden, the frame paints nothing at all. By `load` its scripts have run and the
      // template sits in its invisible start state, which is exactly what air should show, and
      // nothing sent to it can have run earlier anyway because commands queue until then.
      'visibility:hidden',
    ].join(';');
    let onRelease: () => void = () => {};
    const whenLoaded = new Promise<void>((resolve) => {
      onRelease = resolve;
    });
    const frame: Frame = {
      id: ++frameSerial,
      key: spec.key,
      spec,
      iframe,
      layer,
      current,
      boot: false,
      loaded: false,
      queue: [],
      late: [],
      hidden: false,
      armOnLoad: [],
      warming: [],
      error: null,
      hold: null,
      sound: null,
      loadSound,
      budgetKeys: new Set(),
      onRelease,
      whenLoaded,
    };
    // `load` is the normal release. A document that a font request holds back from `load`
    // releases itself earlier instead (PREVIEW_HELD_TYPE, handled in onMessage below): by then it
    // is fully parsed, so the reasons above for hiding it no longer apply.
    iframe.addEventListener('load', () => {
      release(frame);
      const hold = frame.hold;
      if (hold && !hold.late) {
        hold.late = true;
        if (frame.current) for (const cb of heldCbs) cb();
      }
    });
    const srcdoc = composeDocument(templateFromSpec(spec), { liveControl: true, sound: options.sound, soundQuiet: options.soundQuiet });
    iframe.srcdoc = options.guard ? options.guard(srcdoc) : srcdoc;
    if (after) after.insertAdjacentElement('afterend', iframe);
    else stage.appendChild(iframe);
    return frame;
  };

  /** A frame becomes its graphic's. Its overflow and playhead start over; the machine state is
   *  left as the last frame said it, so a new frame's first reply reports only if it differs, and
   *  the reply count keeps counting, so a wait for stillness never reads a reset as an answer. A
   *  frame joining a stage that is off air or quiet is told so before it can be seen or heard. */
  const adopt = (frame: Frame, append = false) => {
    frames.set(frame.key, frame);
    if (graphics.indexOf(frame.key) < 0) {
      // The boot keeps the payload's order; a graphic joining later goes in by its layer, in front
      // of any already on the same layer.
      let at = graphics.length;
      while (!append && at > 0 && (frames.get(graphics[at - 1])?.layer ?? 0) > frame.layer) at -= 1;
      graphics.splice(at, 0, frame.key);
    }
    if (!states.has(frame.key)) states.set(frame.key, null);
    overflow.set(frame.key, []);
    waiting.delete(frame.key);
    motion.set(frame.key, 0);
    if (!replies.has(frame.key)) replies.set(frame.key, 0);
    if (offAir) postTo(frame, { cmd: 'offair', on: true });
    if (quiet) postTo(frame, { cmd: 'sound-quiet', on: true });
  };

  /** Take a frame off the stage for good: its document, its waits and its sound budget. */
  const dispose = (frame: Frame) => {
    skipQueued(frame);
    frame.queue = [];
    staged.delete(frame);
    // A boot frame that goes before it ever loaded must not hold `whenLoaded` for good.
    bootSettled(frame);
    for (const settle of frame.warming.slice()) settle(null);
    frame.budgetKeys.forEach((key) => budget.release(key));
    frame.budgetKeys.clear();
    frame.iframe.remove();
  };

  payload.graphics.forEach((spec, index) => {
    if (!isNative(spec)) return;
    const frame = makeFrame(spec, layerOf(spec, index), true);
    frame.boot = true;
    adopt(frame, true);
  });

  // A stranger's package never goes through composeDocument: its own frame, its own bridge.
  const foreign = new Map<string, ForeignOgrafLayer>();
  const ografReturns = new Map<string, readonly OgrafReturn[]>();
  /** Every foreign layer's load, and every published package's mount (or its failure). */
  const ografLoads: Promise<void>[] = [];
  /** `again`: a re-cue's mount, which nothing waiting for the stage's first load waits on. */
  const mountSpec = (spec: ForeignOgrafSpec, again = false): boolean => {
    try {
      const layer = mountForeignOgraf(stage, spec, payload.resolution, options.ograf);
      foreign.set(spec.key, layer);
      ografReturns.set(spec.key, layer.returns);
      if (!again) ografLoads.push(layer.loaded);
      // A layer that joins a stage already off air (a boot's catch-up) is told so before anything
      // it was sent meanwhile can play: the replay settles unseen, as for a NoaCG frame (`adopt`).
      if (offAir) layer.setOffAir(true);
      return true;
    } catch (err) {
      console.error(`output stage: foreign package "${spec.key}" skipped:`, err);
      return false;
    }
  };
  // One bad package is that package's problem: the rest of the stage still airs.
  for (const spec of options.foreign ?? []) {
    if (frames.has(spec.key) || foreign.has(spec.key)) {
      console.error(`output stage: foreign package "${spec.key}" skipped, its key is already on the stage`);
      continue;
    }
    mountSpec(spec);
  }

  // ── PUBLISHED FOREIGN PACKAGES (E3.2a) ──────────────────────────────────────────────────────
  const ografOutcomes = new Map<string, OgrafOutcome>();
  const ografCbs: ((graphic: string) => void)[] = [];
  const notify = (key: string) => {
    for (const cb of ografCbs) cb(key);
  };
  const told = (key: string, outcome: OgrafOutcome) => {
    ografOutcomes.set(key, outcome);
    notify(key);
  };
  /** Commands that reached a package whose base is still being asked for, in order. Bounded: a
   *  base that never answers cannot grow it, and what it held is lost with the mount anyway. */
  const waitingOgraf = new Map<string, ControlMessage[]>();
  const WAITING_KEPT = 200;
  /** A package this stage cannot mount: a plate on its layer says so while it is up, so a monitor
   *  never shows an empty picture as the package's. */
  const plates = new Map<string, HTMLDivElement>();
  const plateFor = (spec: OutputGraphicSpec, layer: number, why: string) => {
    const plate = document.createElement('div');
    plate.dataset.layer = String(layer);
    plate.dataset.ograf = 'unavailable';
    plate.dataset.testid = 'ograf-unavailable';
    plate.title = why;
    plate.textContent = `${spec.key} · not shown here`;
    plate.style.cssText = [
      'position:absolute',
      'left:50%',
      'top:50%',
      'transform:translate(-50%,-50%)',
      'max-width:90%',
      `z-index:${layer}`,
      'padding:32px 56px',
      'border-radius:24px',
      'background:rgba(15,17,21,0.82)',
      'color:#e8eaed',
      'font:600 112px/1.2 system-ui,sans-serif',
      'text-align:center',
      'display:none',
    ].join(';');
    stage.appendChild(plate);
    plates.set(spec.key, plate);
  };
  /** RECOVERY (E3.2b, AC-3), per published package: where it is served from, so a re-cue can mount
   *  it again; the values it holds, merged, so a new instance gets them before its Take; whether
   *  its instance stopped answering or never loaded (`lost`); and why its state is not proven after
   *  a restart (`unknown`, until the operator's next Take or Out). */
  const servedFrom = new Map<string, { layer: number; spec: OutputGraphicSpec; base: string }>();
  const ografData = new Map<string, Record<string, unknown>>();
  const lost = new Set<string>();
  const unknownWhy = new Map<string, string>();
  /** Packages whose newest Take, step or Out is a Goto: its answer says where the package is. */
  const wentTo = new Set<string>();
  /** Packages hidden by their own flag (`hide`): their Takes and steps land with `skipAnimation`. */
  const hiddenPackages = new Set<string>();
  /** The operator's Take or Out sent to the current instance and not yet answered by it, or an Out
   *  it refused, until their next Take or Out. */
  const sentCall = new Map<string, 'play' | 'stop'>();
  /** The instance an output's earlier document had mounted, by key (output/main.ts reads it from
   *  the tab's session): the first mount here names it as the one it replaced. */
  const replacedOnBoot = new Map(Object.entries(options.ografReplaced ?? {}));
  /** Mount a package from its base and say what it does from its `load()` answer on. */
  const attach = (key: string, layer: number, spec: OutputGraphicSpec, base: string, was: string | undefined, again = false): boolean => {
    // `load()` starts from the defaults its schema declares, so a Graphic that builds itself from
    // its data in `load()` has what its manifest says it starts with; a cue's values follow on Take.
    if (!mountSpec({ key, layer, packageBase: base, manifest: spec.ograf?.manifest, data: ografLoadData(spec.ograf?.manifest), canvas: spec.resolution }, again)) return false;
    servedFrom.set(key, { layer, spec, base });
    lost.delete(key);
    sentCall.delete(key);
    const layerNow = foreign.get(key)!;
    paintAppearance(layerNow.frame, key, layerNow.fit);
    let on = false;
    acts.set(key, 0);
    // Nothing is said until the Graphic answers its `load()`: a frame built is not a package loaded.
    layerNow.onAnswer((call, answer, newest) => {
      // LATE WORD FROM AN OLD INSTANCE (E3.2b): one replaced or removed says nothing more here.
      if (foreign.get(key) !== layerNow) return;
      // Only the newest Take, step or Out says whether it is up: an older one answering late
      // (a Take that settles after the Out pressed behind it) moves nothing.
      if (answer.status === 'done' && newest) {
        if (call === 'play') on = true;
        else if (call === 'stop') on = false;
      }
      // Refused by the Graphic, an action changed nothing. Counted back only while no Take, step or
      // Out was sent after it (`newest`): past one, it stays counted, which errs towards not known.
      if (call === 'custom' && answer.status === 'rejected' && newest) acts.set(key, Math.max(0, (acts.get(key) ?? 0) - 1));
      // The newest Take or Out answered: `on` says where it is again. An Out the Graphic REFUSED is
      // not: the operator meant it off, so it stays said until their next Take or Out (a step's
      // answer, a `play` too, does not clear it), and a restart keeps it off.
      if (newest && sentCall.get(key) === call && (answer.status === 'done' || (answer.status === 'rejected' && call === 'play'))) sentCall.delete(key);
      // An instance that answered nothing at all (its document or bridge is gone), or never loaded,
      // is not trusted with the next Take: that Take mounts the package again (`apply`). A Graphic
      // the host timed out is alive and only slow: it keeps its instance and what its actions built.
      if ((answer.status === 'timeout' && answer.unanswered) || (call === 'mount' && answer.status !== 'done')) lost.add(key);
      // A Goto the Graphic took makes known a step a restart could not prove; nothing else it lost.
      if (answer.status === 'refused') wentTo.delete(key);
      else if (newest && call === 'play' && answer.status === 'done' && wentTo.has(key) && unknownWhy.get(key) === UNKNOWN_STEP) unknownWhy.delete(key);
      const at = layerNow.position().at;
      const why = unknownWhy.get(key);
      told(key, {
        i: layerNow.instance,
        call,
        status: answer.status,
        ...('statusCode' in answer ? { code: answer.statusCode } : {}),
        ...('statusMessage' in answer && answer.statusMessage ? { msg: answer.statusMessage } : 'reason' in answer ? { msg: answer.reason } : {}),
        step: at,
        on,
        ...((acts.get(key) ?? 0) > 0 ? { acted: true as const } : {}),
        ...(why ? { unknown: why } : {}),
        ...(was ? { was } : {}),
        ...(sentCall.has(key) ? { sent: sentCall.get(key) } : {}),
      });
    });
    return true;
  };
  /** Per mounted package, the actions its instance was sent that the Graphic did not refuse: their
   *  effect is in the Graphic alone, no restart repeats them, and OGraf promises no Take or Out
   *  undoes them, so they count for the instance's whole life (a new instance starts at none). */
  const acts = new Map<string, number>();
  const mountPublished = (spec: OutputGraphicSpec, layer: number, version?: string) => {
    const key = spec.key;
    if (frames.has(key) || foreign.has(key) || waitingOgraf.has(key) || plates.has(key)) return;
    const ask = options.ografBase;
    if (!ask) {
      plateFor(spec, layer, 'An imported OGraf package plays on the outputs; this monitor does not load it.');
      told(key, { i: null, status: 'unmounted', msg: 'not loaded on this monitor', on: false });
      return;
    }
    waitingOgraf.set(key, []);
    ografLoads.push(
      ask(spec, version)
        .catch(() => null)
        .then(async (base) => {
          const held = waitingOgraf.get(key);
          waitingOgraf.delete(key);
          if (destroyed || !held) return;
          const was = replacedOnBoot.get(key);
          replacedOnBoot.delete(key);
          if (base === null || !attach(key, layer, spec, new URL(base, location.href).href, was)) {
            told(key, { i: null, status: 'unmounted', msg: 'its package could not be reached', on: false });
            for (const msg of held) {
              const at = atOf.get(msg);
              if (at !== undefined) settleAt(at, { failed: 'load' });
            }
            return;
          }
          const layerNow = foreign.get(key)!;
          for (const msg of held) {
            const handingOver = lateAt;
            lateAt = lateOf.get(msg) ?? null;
            try {
              send(key, layerNow, msg);
            } finally {
              lateAt = handingOver;
            }
            const at = atOf.get(msg);
            if (at !== undefined) settleAt(at, 'posted');
          }
          await layerNow.loaded;
        }),
    );
  };
  /**
   * AN EXPLICIT RE-CUE OF A LOST INSTANCE (E3.2b, AC-3): its frame stopped answering (a dropped
   * host or bridge) or its `load()` failed (an asset gone), so the Take mounts the package again
   * as a new instance, which names the one it replaced. The old one's calls still out read `gone`
   * and nothing it says reaches this stage again. The new one is given the values held, then the
   * Take. Nothing else mounts again by itself: a restart repeats no call on its own.
   */
  const remount = (key: string): ForeignOgrafLayer | undefined => {
    const from = servedFrom.get(key);
    const old = foreign.get(key);
    if (!from || !old) return old;
    old.destroy();
    foreign.delete(key);
    ografReturns.delete(key);
    if (!attach(key, from.layer, from.spec, from.base, old.instance, true)) {
      told(key, { i: null, status: 'unmounted', msg: 'its package could not be reached', on: false });
      return undefined;
    }
    // Until the new instance answers its `load()`, its word is that nothing about it is known: the
    // old instance's would ride a report banked meanwhile, whose cursor already counts the Take and
    // any action sent to the new one, and a restart would read the old state as proven. Off, at no
    // known step, so the Take that follows is said as `sent` and a restart reads it unconfirmed; the
    // page says it is not known, and its load answer replaces this word. Not a load answer, so READY
    // waits for the real one (`ografCheck`).
    const layerNow = foreign.get(key)!;
    const prev = ografOutcomes.get(key);
    ografOutcomes.set(key, { i: layerNow.instance, call: 'play', status: 'gone', step: null, on: false, unknown: UNKNOWN_REMOUNTED, ...(prev?.i ? { was: prev.i } : {}) });
    const data = ografData.get(key);
    if (data && Object.keys(data).length > 0) layerNow.send({ t: 'update', data } as ControlMessage);
    return layerNow;
  };
  /** One message to a mounted package, with the bookkeeping recovery reads. */
  const send = (key: string, layer: ForeignOgrafLayer, msg: ControlMessage) => {
    const call = ografCallFor(msg)?.call;
    if (call === 'custom') acts.set(key, (acts.get(key) ?? 0) + 1);
    if (msg.t === 'step' && msg.step.goto !== undefined) wentTo.add(key);
    else if (call === 'play' || call === 'stop') wentTo.delete(key);
    // A late Take replays out of sight and lands at once (G2 section 3, S4). So does one
    // sent while the page itself is hidden: a package's clock cannot be moved on from here, so its
    // animation would wait and play at the return, on air (#4619; our own: assets/hiddenTime.ts).
    // So does a late one (`lateRows`).
    layer.send(msg, hiddenPackages.has(key) || lateAt !== null || document.visibilityState === 'hidden');
    // Said at once, not with the answer: a report banked meanwhile counts the row as applied, so a
    // restart before the answer must read an action as `acted` and a Take, step or Out as no known
    // step, never the state before it.
    // A Take or Out leaves `on` as it was until its answer, so it is said as `sent` meanwhile.
    const sent = msg.t === 'play' || msg.t === 'stop' ? msg.t : null;
    if (sent && foreign.get(key) === layer) sentCall.set(key, sent);
    const now = ografOutcomes.get(key);
    if (!now || now.i !== layer.instance) return;
    const acted = call === 'custom' && !now.acted;
    const moved = (call === 'play' || call === 'stop') && (now.step !== null || (sent !== null && now.sent !== sent));
    if (acted || moved) told(key, { ...now, ...(acted ? { acted: true as const } : {}), ...(moved ? { step: null, ...(sent ? { sent } : {}) } : {}) });
  };
  payload.graphics.forEach((spec, index) => {
    if (!isNative(spec)) mountPublished(spec, layerOf(spec, index));
  });


  /** The document that sent `ev`, current or prepared, or null. */
  const senderOf = (ev: MessageEvent): Frame | null => {
    for (const frame of frames.values()) if (frame.iframe.contentWindow === ev.source) return frame;
    for (const frame of staged) if (frame.iframe.contentWindow === ev.source) return frame;
    return null;
  };

  // State replies carry no graphic name — the SOURCE window identifies the sender.
  const onMessage = (ev: MessageEvent) => {
    const type = (ev.data as { type?: unknown } | undefined)?.type;
    if (type === 'noacg-sound-status' && options.sound === 'program') {
      const frame = senderOf(ev), s = ev.data.status;
      if (frame === null || !s || !Number.isInteger(s.n) || !Number.isInteger(s.of) || !Number.isInteger(s.bytes) || s.n < 0 || s.n > s.of || s.bytes < 0) return;
      frame.sound = { n: s.n, of: s.of, bytes: s.bytes, error: typeof s.error === 'string' ? s.error : null };
      if (!frame.current) return;
      sounds.set(frame.key, frame.sound);
      for (const cb of soundCbs) cb(frame.key);
      return;
    }
    if (type === 'noacg-sound-retain' && options.sound === 'program') {
      const frame = senderOf(ev);
      if (frame === null || !frame.spec.assets.some(a=>a.path === ev.data.path && a.audio)) return;
      const allocation = `${budgetId}:${frame.id}:${ev.data.path}`;
      let error: string | undefined;
      try { budget.retain(allocation,ev.data.bytes); frame.budgetKeys.add(allocation); }
      catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
      frame.iframe.contentWindow?.postMessage({ type: 'noacg-sound-bytes', id: ev.data.id, error },'*');
      return;
    }
    if (type === 'noacg-sound-load' && options.sound === 'program') {
      const frame = senderOf(ev);
      const asset = frame?.spec.assets.find(a => a.path === ev.data.path)?.audio;
      if (!asset || frame === null) return;
      const loadSound = frame.loadSound ?? options.loadSound;
      let prepared = encoded.get(asset.hash);
      if (!prepared) {
        // Reject before the frame bridge's 15 s deadline, so retry gets a fresh request.
        let timeout: ReturnType<typeof setTimeout>;
        prepared = new Promise<Blob>((resolve,reject)=>{
          timeout = setTimeout(()=>reject(new Error('Sound preparation timed out. Retry Prepare.')),14_000);
          soundDeadlines.add(timeout);
          void soundBlob(asset, loadSound ? () => loadSound(asset) : undefined).then(resolve,reject);
        }).finally(()=>{ clearTimeout(timeout); soundDeadlines.delete(timeout); });
        encoded.set(asset.hash, prepared);
        const pending = prepared;
        void prepared.catch(() => { if (encoded.get(asset.hash) === pending) encoded.delete(asset.hash); });
      }
      void prepared.then(soundBytes).then(bytes => {
        if (!destroyed) frame.iframe.contentWindow?.postMessage({ type: 'noacg-sound-bytes', id: ev.data.id, bytes }, '*', [bytes]);
      }, error => {
        if (!destroyed) frame.iframe.contentWindow?.postMessage({ type: 'noacg-sound-bytes', id: ev.data.id, error: String(error.message ?? error) }, '*');
      });
      return;
    }
    if (type === PREVIEW_ERROR_TYPE) {
      const frame = senderOf(ev);
      if (frame === null) return;
      if (frame.error !== null) return;
      const message = (frame.error = String((ev.data as PreviewErrorMessage).message ?? 'error').slice(0, 200));
      if (!frame.current) return;
      errors.set(frame.key, message);
      console.warn(`output stage: "${frame.key}" reported an error: ${message}`);
      for (const cb of errorCbs) cb(frame.key);
      return;
    }
    if (type === PREVIEW_READY_TYPE) {
      const settle = senderOf(ev)?.warming[0];
      if (settle) settle(ev.data as PreviewReadyMessage);
      return;
    }
    const heldMsg = ev.data as PreviewHeldMessage | undefined;
    if (heldMsg?.type === PREVIEW_HELD_TYPE) {
      const frame = senderOf(ev);
      if (frame === null || frame.loaded) return;
      const fonts = Array.isArray(heldMsg.fonts) ? heldMsg.fonts.map(String) : [];
      console.warn(
        `output stage: "${frame.key}" released on a fallback face after ${FRAME_HOLD_CAP_MS} ms, still waiting for ${fonts.join(', ') || 'a resource'}`,
      );
      frame.hold = { fonts, late: false };
      if (frame.current) held.set(frame.key, frame.hold);
      release(frame);
      if (frame.current) for (const cb of heldCbs) cb();
      return;
    }
    const data = ev.data as PreviewStateMessage | undefined;
    if (!data || data.type !== PREVIEW_STATE_TYPE) return;
    const frame = senderOf(ev);
    if (frame === null || !frame.current) return;
    const key = frame.key;
    // A held credits list rides the state the stage keeps, so the output's report banks it (#2075).
    const list = heldList(data.held);
    // …and so does a countdown's count, beside the pose it belongs to (#4174).
    const count = data.state ? countState(data.count) : null;
    const next = list || count ? { ...(data.state ?? {}), ...(list ? { held: list } : {}), ...(count ? { count } : {}) } : (data.state ?? null);
    const nextOver = Array.isArray(data.overflow) ? data.overflow.map(String) : [];
    // Kept OUT of the `moved` test below: an animation playhead changes many times a second
    // and says nothing about applied truth, so it must never schedule a report. It is
    // recorded for whoever is waiting for the picture to stand still.
    motion.set(key, typeof data.motion === 'number' ? data.motion : 0);
    replies.set(key, (replies.get(key) ?? 0) + 1);
    const moved =
      JSON.stringify(next) !== JSON.stringify(states.get(key) ?? null) ||
      nextOver.join(',') !== (overflow.get(key) ?? []).join(',');
    if (moved) {
      states.set(key, next);
      overflow.set(key, nextOver);
      for (const cb of stateCbs) cb(key, next, nextOver);
    }
    const nextWaits = data.waits === true;
    if (waiting.get(key) !== nextWaits) {
      waiting.set(key, nextWaits);
      for (const cb of waitCbs) cb(key, nextWaits);
    }
  };
  window.addEventListener('message', onMessage);

  /** The values each graphic's document was last handed by an `update`. */
  const handed = new Map<string, unknown>();
  /** Graphics whose data on this stage is a typed envelope's (E1.2a). */
  const typedAiring = new Set<string>();
  const route = (graphic: string, incoming: ControlEventRow['msg']): StageOutcome | 'queued' => {
    const msg: ControlEventRow['msg'] = options.settled && incoming.t === 'play' ? { ...incoming, settled: true } : incoming;
    // A status row has no OGraf meaning either; ografCallFor drops whatever it cannot map.
    // TYPED DATA (E1.2a): an update's envelope values are the graphic's data as they are, never
    // strings; one this build cannot read sends no data at all (the output's gate refused it first).
    const typedMember = msg.t === 'update' && 'typed' in msg && msg.typed !== undefined;
    const typedData = typedMember ? (typedValuesOf(msg.typed)?.values ?? null) : null;
    // The output's rule (model/ografTyped.ts `typedOutputGate`), here for every stage, the page's
    // PROGRAM monitor included: on a graphic airing typed data, a data road's native update (`src`)
    // moves its look only, and an operator's native update ends the typed data.
    let dataless = typedMember && !typedData;
    if (msg.t === 'update') {
      if (typedData) typedAiring.add(graphic);
      else if (!typedMember && typedAiring.has(graphic)) {
        if ((msg as { src?: unknown }).src !== undefined) dataless = true;
        else typedAiring.delete(graphic);
      }
    }
    // A plate shows while its package is up: from a Take or a snap until an Out.
    const plate = plates.get(graphic);
    if (plate && (msg.t === 'play' || msg.t === 'snap')) plate.style.display = '';
    else if (plate && msg.t === 'stop') plate.style.display = 'none';
    let foreignLayer = foreign.get(graphic);
    const waiting = waitingOgraf.get(graphic);
    if (foreignLayer || waiting) {
      // The operator's Take or Out ends what a restart could not prove (`markUnknown`); a Take on
      // an instance that is lost mounts the package again.
      if (msg.t === 'play' || msg.t === 'stop') unknownWhy.delete(graphic);
      if (foreignLayer && msg.t === 'play' && lost.has(graphic)) foreignLayer = remount(graphic);
      const deliver = (m: ControlMessage): StageOutcome | 'queued' => {
        if (foreignLayer) {
          send(graphic, foreignLayer, m);
          return 'posted';
        }
        if (!waiting || !ografCallFor(m)) return 'skipped';
        if (waiting.length >= WAITING_KEPT) return { failed: 'limit' };
        if (currentAt !== undefined) atOf.set(m, currentAt);
        if (lateAt !== null) lateOf.set(m, lateAt);
        waiting.push(m);
        return 'queued';
      };
      // PLACE AND SIZE ONLY (playout adjustments AC-10, E3.2b): a package's frame takes the frame
      // transform of the appearance, as a NoaCG graphic's does; type and colour have no hook in the
      // standard, so they reach it not at all. An update that carried nothing else ends here.
      if (msg.t === 'update' && 'appearance' in msg && msg.appearance !== undefined) {
        const look = readAppearance(msg.appearance);
        if (look) {
          if (look.frame) appearances.set(graphic, { v: 1, frame: look.frame });
          else appearances.delete(graphic);
          if (foreignLayer) paintAppearance(foreignLayer.frame, graphic, foreignLayer.fit);
        }
      }
      if (msg.t === 'update') {
        const values = typedData ?? (dataless ? null : msg.data);
        if (values && Object.keys(values).length > 0) ografData.set(graphic, { ...ografData.get(graphic), ...values });
      }
      if (typedData) return deliver(msg as ControlMessage);
      if (dataless) return 'skipped';
      if (msg.t === 'update' && 'appearance' in msg && msg.appearance !== undefined) {
        if (Object.keys(msg.data ?? {}).length === 0) return foreignLayer ? 'posted' : 'skipped';
        return deliver({ t: 'update', data: msg.data });
      }
      return deliver(msg as ControlMessage);
    }
    // A status row ('cue', 'staged', 'live') is not a renderer command: nothing to run, whatever the stage holds.
    const t = msg.t;
    if (t !== 'update' && t !== 'play' && t !== 'stop' && t !== 'next' && t !== 'event' && t !== 'snap') return 'skipped';
    const frame = frames.get(graphic);
    if (!frame) return { failed: 'load' };
    switch (msg.t) {
      case 'update': {
        // Rule 1: an update without an appearance keeps the one applied; rule 3: one that carries
        // it replaces it. Applied at once, before the data, with no replay (a cut, as a Take is).
        const sent = 'appearance' in msg && msg.appearance !== undefined ? readAppearance(msg.appearance) : null;
        // AN APPEARANCE-ONLY UPDATE (empty `data`, a send to on-air graphics) carries no values of
        // its own: its style refits at once with the values the document last took.
        const alone = !!sent && !typedData && Object.keys(msg.data ?? {}).length === 0;
        const again = placedAgain.get(graphic);
        const asked = alone && again && samePlace(sent, again.was) ? { ...sent!, frame: again.now.frame, from: again.now.from } : sent;
        const look = asked && withStandIn(graphic, asked);
        if (look) {
          const before = sentLooks.get(graphic);
          const applied = appearances.get(graphic);
          // A new style under the place it was sent before keeps where that place put it here (none
          // applied: the design it runs needed no move).
          const placed =
            alone && before && samePlace(look, before)
              ? { ...look, frame: applied?.frame, from: applied?.from ?? look.from }
              : (onDesign(graphic, look, msg.data ?? {}) ?? look);
          sentLooks.set(graphic, look);
          if (again && !samePlace(placed, applied) && !samePlace(placed, again.now)) placedAgain.delete(graphic);
          if (!samePlace(look, before)) options.onPlaced?.(graphic, look);
          holdLook(graphic, placed);
          paintAppearance(frames.get(graphic)!.iframe, graphic);
          paintStyle(frames.get(graphic)!, alone);
        }
        if (dataless) {
          if (!look) return 'skipped';
          break;
        }
        post(graphic, { cmd: 'update', data: JSON.stringify(typedData ?? msg.data ?? {}), ...(msg.settle ? { settle: true } : {}) });
        handed.set(graphic, typedData ?? msg.data ?? {});
        break;
      }
      case 'play':
        post(graphic, msg.settled ? { cmd: 'play', settled: true } : { cmd: 'play' });
        break;
      case 'stop':
        post(graphic, { cmd: 'stop', sound: msg.sound });
        break;
      case 'next':
        post(graphic, { cmd: 'next', ...(msg.after ? { after: msg.after } : {}), ...(msg.settled ? { settled: true } : {}) });
        break;
      case 'event': {
        // A TYPED ACTION (E2.1): its arguments reach the graphic as the JSON they are; one this
        // build cannot read reaches it not at all (the output's gate refused it first).
        const typed = msg.typed === undefined ? null : readTypedWire(msg);
        if (msg.typed !== undefined && !(typed && 'action' in typed)) return { failed: 'typed' };
        const payload = typed && 'action' in typed ? (typed.args ?? {}) : msg.payload;
        // `at` rides along: a graphic that runs its own clock anchors it to the row's instant
        // rather than to this renderer's Date.now(), so every renderer agrees (controlModel.ts).
        post(graphic, { cmd: 'dispatch', event: msg.event, payload, at: msg.at });
        break;
      }
      case 'snap':
        post(graphic, snapCommand(msg));
        break;
      default:
        return 'skipped'; // 'hello' and status rows ('cue'/'staged'/'live') are not renderer commands
    }
    post(graphic, { cmd: 'state' });
    return frame.loaded ? 'posted' : 'queued';
  };
  const applyNow = (graphic: string, msg: ControlEventRow['msg'], from?: object) => {
    const at = atOf.get(from ?? msg);
    currentAt = at;
    // Each at its own time: a late Take that waited for its place, and what waited behind it, may be
    // let go by a later row, or long after their read.
    const handingOver = lateAt;
    lateAt = lateOf.get(from ?? msg) ?? null;
    if (lateAt !== null) queueMicrotask(postAllLate);
    let outcome: StageOutcome | 'queued';
    try {
      outcome = route(graphic, msg);
    } finally {
      currentAt = undefined;
      lateAt = handingOver;
    }
    if (at !== undefined && outcome !== 'queued') settleAt(at, outcome);
  };

  /** A graphic's box in its current design, with `values` in the style of `look`; null when it could
   *  not be measured within PLACE_CAP_MS. */
  const measure = async (graphic: string, values: Record<string, string>, sent: AppliedAppearance | null): Promise<Measurement | null> => {
    const look = sent && withStandIn(graphic, sent);
    const deadline = Date.now() + PLACE_CAP_MS;
    for (;;) {
      const frame = frames.get(graphic);
      const capMs = deadline - Date.now();
      if (!frame || capMs <= 0) return null;
      const template = templateFromSpec(frame.spec);
      const styled = hasStyle(look);
      const srcdoc = composeDocument(template, { liveControl: true });
      const box = await measureDocument({
        srcdoc: options.guard ? options.guard(srcdoc) : srcdoc,
        size: template.resolution,
        values,
        style: styled ? documentStyle(look, (src) => assetData(graphic, src)) : null,
        capMs,
        invisible: true,
      }, MEASURE_QUALIFY);
      // A newer design took over meanwhile (the Take's own play swaps it in): its box is the one.
      if (frames.get(graphic) === frame) return box;
    }
  };

  /** A TAKE'S PRESET, RESOLVED HERE FROM THIS STAGE'S OWN MEASUREMENT (./placeOnOutput.ts, W1): a
   *  NoaCG graphic's commands wait behind a Take carrying a place hint until its values are measured
   *  in a frame of their own, capped; every other command goes straight to `applyNow`. Off air
   *  (a restart's catch-up) the place is applied as sent. */
  const placer = createPlacer<ControlEventRow['msg']>({
    apply: (graphic, msg, from) => applyNow(graphic, msg, from),
    canPlace: (graphic) => !offAir && !destroyed && frames.has(graphic) && !foreign.has(graphic) && !waitingOgraf.has(graphic),
    measure,
    design: (graphic) => options.design?.(graphic),
    defer: (run) => void setTimeout(run, 0),
  });

  /** THE WARM PASS AND READY CHECK, on any document, current or prepared. */
  const warmFrame = (frame: Frame, data: Record<string, string> | null) =>
    new Promise<PreviewReadyMessage | null>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (answer: PreviewReadyMessage | null) => {
        const at = frame.warming.indexOf(settle);
        if (at < 0) return;
        frame.warming.splice(at, 1);
        clearTimeout(timer);
        resolve(answer);
      };
      // The clock starts when the document has loaded: until then the command waits in the
      // queue, and that wait is the load itself, which READY already counts as preparing.
      const arm = () => {
        if (timer === undefined) timer = setTimeout(() => settle(null), WARM_ANSWER_MS);
      };
      frame.warming.push(settle);
      postTo(frame, data ? { cmd: 'warm', data: JSON.stringify(data) } : { cmd: 'warm' });
      if (frame.loaded) arm();
      else frame.armOnLoad.push(arm);
    });

  return {
    sounds,
    onSound: cb=>soundCbs.push(cb),
    restyle: () => {
      frames.forEach((frame) => {
        if (frame.lacksLogo) paintStyle(frame, true);
      });
    },
    setSoundQuiet: (on) => {
      quiet = on;
      for (const frame of frames.values()) postTo(frame, { cmd: 'sound-quiet', on: on || frame.hidden });
    },
    apply: (graphic, msg, at, watch = true) => {
      if (at !== undefined) {
        const key = ++lastKey;
        atOf.set(msg, key);
        unsettled.set(key, { at, graphic, since: Date.now(), watch });
      }
      if (lateAt === null) lateOf.delete(msg);
      else lateOf.set(msg, lateAt);
      placer.apply(graphic, msg);
    },
    lateRows: (run) => {
      try {
        run((at) => void (lateAt = at));
      } finally {
        lateAt = null;
        postAllLate();
      }
    },
    onOutcome: (cb) => void outcomeCbs.push(cb),
    waitingFor: (graphic) => {
      let oldest: number | null = null;
      unsettled.forEach((entry) => {
        if (entry.graphic === graphic && (oldest === null || entry.at < oldest)) oldest = entry.at;
      });
      return oldest;
    },
    hide: (graphic, hidden) => {
      const layer = foreign.get(graphic);
      if (layer) {
        if (hidden) hiddenPackages.add(graphic);
        else hiddenPackages.delete(graphic);
        layer.setOffAir(hidden || offAir);
        return;
      }
      const frame = frames.get(graphic);
      if (!frame || frame.hidden === hidden) return;
      frame.hidden = hidden;
      const cmds: PreviewCmd[] = [
        { cmd: 'offair', on: hidden || offAir },
        // After `offair`, which sets the sound as it sets the picture: the stage's own quiet wins.
        { cmd: 'sound-quiet', on: hidden || offAir || quiet },
      ];
      // A frame still loading takes the hide before anything it holds.
      if (!frame.loaded && hidden) frame.queue.unshift(...cmds.map((cmd) => ({ cmd })));
      else for (const cmd of cmds) postTo(frame, cmd);
    },
    // A published package runs what it is sent once its layer is mounted (its calls wait for load()).
    handed,
    released: (graphic) => !!frames.get(graphic)?.loaded || foreign.has(graphic),
    requestState: (graphic) => {
      // Polls are droppable pre-load — queueing them would just replay stale asks.
      if (frames.get(graphic)?.loaded) post(graphic, { cmd: 'state' });
    },
    states,
    appearances,
    reported: (graphic) => (appearances.has(graphic) || !isIdentity(sentLooks.get(graphic)) ? (sentLooks.get(graphic) ?? appearances.get(graphic)) : undefined),
    placeAgain: async (graphic, values, look) => {
      const frame = frames.get(graphic);
      const box = await measure(graphic, values, look);
      if (!frame || !box) return null;
      const from = { ...look.from, frame: frame.spec.resolution, stage: payload.resolution };
      const now = readAppearance(placedAppearance({ ...look, from }, from, box, options.design?.(graphic)));
      if (!now) return null;
      placedAgain.set(graphic, { was: look, now });
      return now;
    },
    overflow,
    motion,
    replies,
    onState: (cb) => stateCbs.push(cb),
    onWaits: (cb) => waitCbs.push(cb),
    graphics,
    ografReturns,
    foreignLayer: (key) => foreign.get(key),
    ografOutcomes,
    onOgraf: (cb) => ografCbs.push(cb),
    ografSettled: () => Promise.all([...foreign.values()].map((layer) => layer.settled())).then(() => undefined),
    markUnknown: (key, why) => {
      if (!foreign.has(key) && !waitingOgraf.has(key)) return;
      unknownWhy.set(key, why);
      const now = ografOutcomes.get(key);
      if (now && now.i !== null) told(key, { ...now, unknown: why });
    },
    // FROM INSIDE EACH DOCUMENT, never by hiding the stage from out here. This used to set the
    // stage's own opacity to 0, on the reasoning that the documents would keep compositing and
    // their timelines keep ticking. They do not: Chromium throttles the rendering of an iframe
    // whose embedder has made it invisible, and every graphic is a sandboxed (cross-origin)
    // frame. Measured on a real CasparCG 2.5.0 on 2026-09-22 — behind an opacity-0 stage a
    // replayed entrance advanced about 0.03 s per second, and the moment the stage came back
    // the rest of it, and the exit behind it, played out ON AIR. That is the whole-output flash
    // an operator sees when a browser source loads. Off air from the inside, the frame stays
    // visible to the compositor, keeps its frame rate, and finishes the replay unseen.
    setVisible: (visible) => {
      offAir = !visible;
      for (const frame of frames.values()) {
        // A frame hidden by its own flag stays hidden; `offair` sets the sound too, so the stage's
        // own quiet is said again after it.
        postTo(frame, { cmd: 'offair', on: !visible || frame.hidden });
        if (visible && (quiet || frame.hidden)) postTo(frame, { cmd: 'sound-quiet', on: true });
      }
      foreign.forEach((layer, key) => layer.setOffAir(!visible || hiddenPackages.has(key)));
    },
    held,
    onHeld: (cb) => heldCbs.push(cb),
    errors,
    onError: (cb) => errorCbs.push(cb),
    onLoaded: (cb) => loadedCbs.push(cb),
    warm: (graphic, data) => {
      const frame = frames.get(graphic);
      return frame ? warmFrame(frame, data) : Promise.resolve(null);
    },
    whenLoaded: () => (ografLoads.length ? Promise.all([allLoaded, ...ografLoads]).then(() => undefined) : allLoaded),
    rescale,
    prepare: (spec, prepOptions = {}) => {
      // A published package is not rebuilt beside itself, nor replaced by a NoaCG graphic of its name:
      // either changes on this output when the output loads again (E3.2b), and READY says so rather
      // than swapping in an empty document or leaving the old package driven under a new graphic.
      if (!isNative(spec) || foreign.has(spec.key) || waitingOgraf.has(spec.key) || plates.has(spec.key)) {
        const why = 'An imported OGraf package changes on this output when the output reloads.';
        return { spec, whenLoaded: Promise.resolve(), warm: () => Promise.resolve(null), error: () => why, swapIn: () => {}, discard: () => {} };
      }
      // Beside the frame it may replace, at the same place in the stack, so a swap moves nothing.
      const frame = makeFrame(spec, laterLayerOf(spec), false, prepOptions.loadSound, frames.get(spec.key)?.iframe);
      staged.add(frame);
      return {
        spec,
        whenLoaded: frame.whenLoaded,
        warm: (data) => warmFrame(frame, data),
        error: () => frame.error,
        discard: () => dispose(frame),
        swapIn: (data) => {
          if (!staged.has(frame)) return;
          staged.delete(frame);
          const old = frames.get(frame.key);
          frame.current = true;
          delete frame.iframe.dataset.prepared;
          adopt(frame);
          // The graphic's place and size go with it onto its new document, resolved for its design.
          const asked = sentLooks.get(frame.key);
          const look = asked?.from?.design ? onDesign(frame.key, asked, {}) : null;
          if (look) holdLook(frame.key, look);
          paintAppearance(frame.iframe, frame.key);
          paintStyle(frame);
          // Its graphic's values reach it before any Take can, and showing it paints nothing: its
          // document sits in its invisible start state.
          if (data && Object.keys(data).length > 0) postTo(frame, { cmd: 'update', data: JSON.stringify(data) });
          // Not before its document has loaded (see `makeFrame`): until then `release` shows it.
          if (frame.loaded) frame.iframe.style.visibility = 'visible';
          if (frame.error !== null) errors.set(frame.key, frame.error);
          else errors.delete(frame.key);
          if (frame.hold) held.set(frame.key, frame.hold);
          else held.delete(frame.key);
          if (frame.sound) sounds.set(frame.key, frame.sound);
          else sounds.delete(frame.key);
          postTo(frame, { cmd: 'state' });
          if (old) {
            // Out of sight at once; its document goes a moment later, off the path of a Take that
            // is posting its entrance to the new frame right now.
            old.iframe.style.visibility = 'hidden';
            setTimeout(() => dispose(old));
          }
          if (Boolean(old && old.hold) !== Boolean(frame.hold)) for (const cb of heldCbs) cb();
          if (frame.sound) for (const cb of soundCbs) cb(frame.key);
        },
      };
    },
    add: (spec, version, addOptions = {}) => {
      if (!isNative(spec)) mountPublished(spec, laterLayerOf(spec), version);
      else if (!frames.has(spec.key)) adopt(makeFrame(spec, laterLayerOf(spec), true, addOptions.loadSound));
    },
    remove: (graphic) => {
      // Every command of it still waiting anywhere here is answered: it will never run.
      unsettled.forEach((entry, at) => {
        if (entry.graphic === graphic) settleAt(at, 'skipped');
      });
      placer.drop(graphic);
      // A foreign package leaves with its instance: every call still out on it reads `gone`.
      foreign.get(graphic)?.destroy();
      foreign.delete(graphic);
      ografReturns.delete(graphic);
      waitingOgraf.delete(graphic);
      for (const map of [servedFrom, ografData, unknownWhy, acts] as Map<string, unknown>[]) map.delete(graphic);
      lost.delete(graphic);
      sentCall.delete(graphic);
      wentTo.delete(graphic);
      if (!frames.has(graphic)) appearances.delete(graphic);
      plates.get(graphic)?.remove();
      plates.delete(graphic);
      if (ografOutcomes.delete(graphic)) notify(graphic);
      const frame = frames.get(graphic);
      if (!frame) return;
      frames.delete(graphic);
      const at = graphics.indexOf(graphic);
      if (at >= 0) graphics.splice(at, 1);
      for (const map of [states, appearances, sentLooks, placedAgain, overflow, waiting, motion, replies, held, errors, sounds] as Map<string, unknown>[]) map.delete(graphic);
      dispose(frame);
    },
    destroy: () => {
      destroyed = true; placer.clear(); clearInterval(watchdog); encoded.clear(); soundDeadlines.forEach(clearTimeout); soundDeadlines.clear();
      for (const frame of [...frames.values(), ...staged]) frame.budgetKeys.forEach((key) => budget.release(key));
      window.removeEventListener('message', onMessage);
      window.removeEventListener('resize', rescale);
      for (const layer of foreign.values()) layer.destroy();
      stage.remove();
    },
  };
}
