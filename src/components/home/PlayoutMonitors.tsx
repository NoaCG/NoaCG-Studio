import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import type { reportedSnap } from '../../control/outputRecovery';
import { inKeys, useKeyCap } from '../playoutKeys';
import type { GraphicDoc } from '../../model/library';
import type { PlayoutItem, Show, ShowCue } from '../../model/shows';
import type { Resolution, SpxTemplate } from '../../model/types';
import type { ServerLayer } from '../../control/serverPlayout';
import { slotAddress } from '../../control/playoutLink';
import type { CueDraft } from '../../control/cueDraft';
import type { AirUnread } from '../../control/airReading';
import { staleWords, type AirState, type LostHop } from '../../control/playoutStatus';
import { postPreviewCmd, PREVIEW_BOX_TYPE, PREVIEW_RESTYLED_TYPE, PREVIEW_STATE_TYPE, snapCommand, type PreviewStateMessage } from '../../preview/previewProtocol';
import { frameCss, isIdentity, qualifyStep, readMeasurement, safeInsets, QUALIFY_GAP_MS, type AppliedAppearance, type Measurement } from '../../control/cueAdjust';
import { overlapNames } from '../../control/previewScene';
import type { PreviewStyle } from './measureCue';
import { geometryOf, NO_GEOMETRY, type createMeasurer, type GeometryPart, type MeasureJob } from '../../control/adjustGeometry';
import ProgramStage, { type ProgramStageHandle } from './ProgramStage';
import { TimeOfDay } from './AirClock';
import { isOgrafItem, ografGraphicName } from '../../model/ografItem';
import { lengthText } from './clipLength';
import { useServerThumbnail } from './serverThumbnail';
import { useCueView } from './CueEditor';
import { useStorePart } from './useStorePart';
import { storePart, type StorePart } from '../../control/storePart';
import { isForeignGraphic } from '../../model/foreignPackage';
import Multiview, { type CardOuts, type MultiviewHandle } from './Multiview';
import type { MultiviewCard } from '../../control/multiview';
import type { OutputPayload } from '../../control/hostedControl';
import { composeDocument } from '../../preview/composeDocument';
import { guardLoops, forgetStopped } from '../../preview/guardLoops';
import { StoppedNote, useStopped } from './StoppedNote';
import { said } from '../../control/practiceWords';
import { practised } from '../../model/practicePage';

/** A graphic PREVIEW draws beside its cue (issue #3381): one that would be up with it once taken. */
export interface PreviewCompanionFrame {
  /** The pool graphic's identity and version: its document is composed once per key. */
  key: string;
  graphic: string;
  /** Up on air already, drawn behind the cue as aired (issue #3626), rather than going up with a
   *  folder's Take. Only these are named by the overlap warning. */
  live: boolean;
  /** Its overlap box's measuring, as air holds it: what a new design, values, style or stage
   *  measures again (adjustGeometry `MeasureJob`). */
  job: MeasureJob;
  template: SpxTemplate;
  /** The values it settles with, as the settle command carries them. */
  settle: string;
  /** The machine state it is drawn in, when it is up and reports one, with its countdown's count. */
  snap: PreviewSnap | null;
  /** Its paint order: the layer, then its place in the pool, as the output stage paints a tie. */
  z: number;
  look: AppliedAppearance | null;
  style: PreviewStyle | null;
}

/** Where a graphic on air stands, as it last reported it: its state, and beside it what its values do
 *  not say, such as the count of a countdown under way (#4414). */
export type PreviewSnap = NonNullable<ReturnType<typeof reportedSnap>>;

/** One companion: its own document, told its style, settled with its values and parked in its state.
 *  Never measured or asked about overflow: only the cue being typed is. */
function CompanionFrame({ frame, library, rank }: { frame: PreviewCompanionFrame; library: GraphicDoc[]; rank: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  // Composed once per graphic version and library, as PREVIEW's own document is: the template is a
  // fresh lookup each render, and recomposing it would reload the frame on every one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const doc = useMemo(() => guardLoops(composeDocument(frame.template, { liveControl: true, redrawn: true })), [frame.key, library]);
  const latest = useRef(frame);
  latest.current = frame;
  const draw = useCallback(() => {
    const f = latest.current;
    const win = ref.current?.contentWindow;
    postPreviewCmd(win, { cmd: 'style', vars: f.style?.vars ?? null, faces: f.style?.faces ?? '', logo: f.style?.logo });
    postPreviewCmd(win, { cmd: 'settle', data: f.settle });
    if (!f.snap) return;
    postPreviewCmd(win, snapCommand(f.snap));
    // The values once more, as PROGRAM's own rebuild ends (control/airState.ts `restoreItems`): a
    // state's call may have moved the clock they carry (#4828).
    postPreviewCmd(win, { cmd: 'update', data: f.settle });
  }, []);
  const snapKey = frame.snap ? JSON.stringify(frame.snap) : '';
  useEffect(() => {
    draw();
  }, [frame.settle, frame.style?.id, snapKey, draw]);
  const css = frameCss(frame.look);
  return (
    <iframe
      ref={ref}
      title={`Preview: ${frame.graphic}`}
      sandbox="allow-scripts"
      srcDoc={doc}
      onLoad={draw}
      data-testid="preview-companion"
      data-graphic={frame.graphic}
      data-live={frame.live ? 'true' : undefined}
      data-z={frame.z}
      data-appearance={frame.look && !isIdentity(frame.look) ? JSON.stringify(frame.look) : undefined}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: frame.template.resolution.width,
        height: frame.template.resolution.height,
        border: 0,
        zIndex: rank,
        transform: css.transform || undefined,
        transformOrigin: css.origin || undefined,
      }}
    />
  );
}

/** What the page hands the multiview (obs-scene-operations AC-5). */
export interface MultiviewFeed {
  handle: Ref<MultiviewHandle>;
  cards: MultiviewCard[];
  payload: OutputPayload | null;
  error: string | null;
  faceAsset: (src: string) => string | null;
  onCardReady: (cardId: string, graphics: string[]) => void;
  onSelect: (cardId: string) => void;
  onCopy: ((cardId: string) => void) | null;
  /** Operate: the Out rows under each picture. */
  outs?: CardOuts;
  /** The Operate page's address, or null on that page. */
  operateHref: string | null;
  /** Operate: the card whose cues are on show, the Program card among them. */
  selected?: string | null;
  selectsProgram?: boolean;
}

/** A part nobody writes, for a monitor with nothing to subscribe to (hooks run unconditionally). */
const NO_PART = storePart<unknown>(null);

/**
 * A SERVER CLIP'S PICTURE on a monitor (docs/CLIP_PLAYBACK_PLAN.md §6.3): its thumbnail, marked
 * STILL, because the page never has the server's moving video and an operator who does not know
 * that could wait for a picture to move. Nothing is drawn without a thumbnail (a server whose media
 * scanner is not running has none to give), so the tag is never on an empty frame.
 */
function ServerStill({ thumb, testId }: { thumb: string | null; testId: string }) {
  if (!thumb) return null;
  return (
    <>
      <img className="pd-frame-still" src={thumb} alt="" data-testid={`${testId}-still`} />
      <span className="pd-still-tag" title="A still of the clip. The server plays the video." data-testid={`${testId}-still-tag`}>
        STILL
      </span>
    </>
  );
}

/**
 * THE TWO MONITORS of the playout dashboard (docs/PLAYOUT_DASHBOARD.md §2): PREVIEW, which
 * composes the previewed cue's graphic locally and settles its values into it, and PROGRAM, the
 * actual output renderer fed every command that reaches air. Phase 2 of
 * https://github.com/NoaCG/NoaCG-Studio/issues/766: moved out of ProductionPage with its behaviour
 * unchanged.
 *
 * PREVIEW reads its cue's text from the draft itself (control/cueDraft.ts; production-page
 * refactor D12): a keystroke redraws this monitor and settles the typed value, not the page.
 *
 * It owns the PREVIEW frame's measurement and its messages. PROGRAM is driven by the PAGE:
 * `applyProgram` ends in `programRef.current?.apply(…)`, called by the log follower, so the ref is
 * the page's own, forwarded here, and never one this component mints. A monitor that minted it
 * would leave the follower with no route to air's picture.
 */
export default function PlayoutMonitors({
  stage,
  previewDoc,
  previewTemplate,
  previewCue,
  previewZ = 0,
  previewCompanions = [],
  draft,
  previewLabel,
  previewUp = null,
  settleOf,
  hasCues,
  emptyHint,
  liveLayers,
  confirmed = [],
  onRecue,
  serverLayers,
  previewServer = null,
  previewSeconds,
  programClip = null,
  show,
  library,
  logos,
  programRef,
  onState,
  onWaits,
  onReady,
  onOverflow,
  live = false,
  graphicsAir = live,
  otherDesign = [],
  programChip = null,
  air = null,
  unread = null,
  onStopSending,
  serverLost = null,
  previewLook = null,
  guides = false,
  measure = null,
  overlap = null,
  previewStyle = null,
  multiview = null,
  noSceneLine = false,
}: {
  /** The production's stage: both monitors' shape, never the selected cue's. */
  stage: Resolution;
  /** The previewed cue's graphic, composed once per template; '' when nothing is on PREVIEW. */
  previewDoc: string;
  previewTemplate: SpxTemplate | null;
  /** The cue on PREVIEW, as the page's render holds its record; null when none is. */
  previewCue: ShowCue | null;
  /** The previewed graphic's paint order among its companions (PreviewCompanionFrame `z`). */
  previewZ?: number;
  /** What would be up with the previewed cue once taken, drawn with it (issue #3381). */
  previewCompanions?: readonly PreviewCompanionFrame[];
  /** The cue being typed, which PREVIEW shows over the record. */
  draft: Pick<CueDraft, 'part'>;
  /** What PREVIEW's header names, given the previewed cue's label as typed (null with no cue on
   *  PREVIEW): the label, or what the empty monitor means. */
  previewLabel: (cueLabel: string | null) => string;
  /** The previewed cue is on air with a countdown under way: where that stands (#4414). */
  previewUp?: PreviewSnap | null;
  /** The values a Take of the cue would air, as the settle command carries them. */
  settleOf: (cue: ShowCue, values: Record<string, string>) => string;
  hasCues: boolean;
  /** What the empty PREVIEW says, when the page knows better than the default: a folder row is
   *  held, and a folder is more than one cue. */
  emptyHint?: string;
  /** The graphics up on air, each with the cue that put it there, front to back. */
  liveLayers: { layer: number; label: string }[];
  /** What the outputs say each imported OGraf package did (control/ografOutcome.ts
   *  `confirmedLines`): drawn apart from the picture, which is this page's simulation. */
  confirmed?: readonly { name: string; text: string; tone: 'ok' | 'bad' | 'unknown'; recue?: string | null }[];
  /** Take a package's live cue again, offered on a line whose state is not known and whose package
   *  has a live cue (`recue`, its id; E3.2b, AC-3): the explicit re-cue a restart never makes by itself. */
  onRecue?: (name: string) => void;
  /** The server cues this page put up - named on PROGRAM's header. */
  serverLayers: Pick<ServerLayer, 'slot' | 'label' | 'where' | 'unsure'>[];
  /** The server item on PREVIEW, when the previewed cue is one: its still and, for a clip, its
   *  length in the corner (plan §6.3). */
  previewServer?: PlayoutItem | null;
  /** How long the PREVIEW cue plays its file: the part its trim leaves, or the whole file. */
  previewSeconds?: number;
  /** The server clip the clip clock follows: its still sits under the graphics on PROGRAM. */
  programClip?: PlayoutItem | null;
  show: Show;
  library: GraphicDoc[];
  /** ProgramStage's `logos`. */
  logos?: ReadonlyMap<string, string>;
  programRef: Ref<ProgramStageHandle>;
  onState: (graphic: string, state: { groups?: Record<string, string> } | null, overflow?: string[], stopped?: boolean) => void;
  /** PROGRAM's held lists with a newer one waiting (ProgramStage.onWaits). */
  onWaits: (graphic: string, waits: boolean) => void;
  onReady: () => void;
  /** The field ids PREVIEW reports as too long to fit, each time the answer changes. */
  onOverflow: (keys: string[]) => void;
  /** Something this page sends is on air: the production is started, or server media is up through
   *  NoaCG Bridge (which plays whether or not it is). Otherwise a Take plays on this monitor only,
   *  and the monitor must not call itself on air. */
  live?: boolean;
  /** A graphic's Take reaches air: the production is published. Absent, it follows `live`. */
  graphicsAir?: boolean;
  /** The graphics on air whose picture here is a newer design than the outputs show. */
  otherDesign?: readonly string[];
  /** The timed cue's countdown that fires soonest, over PROGRAM (docs/RUNDOWN_AUTOMATION_PLAN.md §2.1). */
  programChip?: ReactNode;
  /** What is known of the last graphic command (control/playoutStatus.ts `programAir`, C6). */
  air?: { state: AirState; text: string; title: string; stoppable?: true } | null;
  /** Said in place of "nothing on air" until the page has read it (control/airReading.ts). */
  unread?: AirUnread | null;
  /** Ends every press this page is still sending (#2655 R6): offered beside "still sending". */
  onStopSending?: () => void;
  /** The hop that stopped answering while server cues are up (NoaCG Bridge, or CasparCG behind
   *  it): their names are the last known. */
  serverLost?: LostHop | null;
  /** The previewed cue's place and size (control/adjustGeometry.ts `cueAdjustState`), applied to its
   *  frame exactly as the output stage applies it. Read here, under the session's `geometry` part, so
   *  a measurement redraws this monitor and not the page. */
  previewLook?: { part: StorePart<unknown>; of: () => AppliedAppearance | null } | null;
  /** Draw the safe area over PREVIEW (while the Adjust block is open). */
  guides?: boolean;
  /** Measure the previewed cue after each settle, for the identity `key`: on while its graphic is
   *  adjusted or the block is open, so a production nobody adjusts measures nothing. */
  measure?: {
    keyOf: (settleData: string) => string;
    onMeasured: (key: string, m: Measurement) => void;
    /** Measures these values in a document of their own: this one counts or plays its entrance, and
     *  its box moves with it. */
    apart: (settleData: string) => void;
  } | null;
  /** THE OVERLAP LINE's boxes (issue #3626 AC-2): a part of their own and the measurer that fills
   *  it, and the previewed cue's job. While graphics are up behind the cue this monitor asks for
   *  the cue and each of them, so a graphic nobody adjusted has a box too. Absent: no line. */
  overlap?: { part: StorePart<GeometryPart>; measurer: Pick<ReturnType<typeof createMeasurer>, 'want'>; cue: MeasureJob | null } | null;
  /** The previewed cue's type and colour (phase 2), told to its document before each settle, as the
   *  output stage tells a graphic's. */
  previewStyle?: PreviewStyle | null;
  /** With OBS scenes on and a scene (obs-scene-operations AC-5, R3): the multiview, drawn in
   *  PROGRAM's place beside PREVIEW, the cue Preview card. The page's PROGRAM feed reaches it
   *  through `handle`; what PROGRAM's frame carried (the air state, Stop sending, the stale tag, the
   *  server badge, the clip's still) moves to its header and its Program card. */
  multiview?: MultiviewFeed | null;
  /** With OBS scenes on and no folder marked: one line saying so, under the two monitors. */
  noSceneLine?: boolean;
}) {
  const takeKey = useKeyCap('verb:take');
  const previewIframe = useRef<HTMLIFrameElement>(null);
  const previewView = useCueView(draft, previewCue);
  const settleData = previewCue && previewView ? settleOf(previewCue, previewView.values) : '';
  const previewThumb = useServerThumbnail(previewServer?.kind === 'media' ? previewServer.name : null);
  const programThumb = useServerThumbnail(programClip?.name ?? null);
  /**
   * THE MEASUREMENT, IDENTIFIED (playout adjustments): each settle goes with a number, which its
   * answer echoes; the number names the identity the settle was for, so an answer for values typed
   * over since is never this cue's box. A second answer 250 ms later must agree with the first
   * (`qualify`) before the session keeps it.
   */
  const measureRef = useRef(measure);
  measureRef.current = measure;
  const asked = useRef(new Map<number, { key: string; first: Measurement | null; tries: number; done: (key: string, m: Measurement) => void; apart: () => void }>());
  const serial = useRef(0);
  /** The 250 ms asks still waiting: a new settle cancels them, so an older identity is never
   *  measured over the newer values. */
  const retries = useRef(new Set<ReturnType<typeof setTimeout>>());
  /** A cue on air with its countdown under way counts here as it does there, and a length typed since
   *  moves it as an Update would. */
  const upRef = useRef(previewUp);
  upRef.current = previewUp;
  const upKey = previewUp ? JSON.stringify(previewUp) : '';
  const postUp = useCallback((data: string) => {
    if (!upRef.current) return;
    postPreviewCmd(previewIframe.current?.contentWindow, snapCommand(upRef.current));
    postPreviewCmd(previewIframe.current?.contentWindow, { cmd: 'update', data });
  }, []);
  /** Once it is down, or another cue is picked, the document starts afresh: a settle stops no count. */
  const [counting, setCounting] = useState(false);
  const [previewLoads, setPreviewLoads] = useState(0);
  if (counting !== !!previewUp) {
    setCounting(!!previewUp);
    if (counting) setPreviewLoads(previewLoads + 1);
  }
  /** PREVIEW's document with its loops guarded, and whether one was stopped: what it then draws is
   *  measured for nothing. "Try again" loads it once more, with the whole time. */
  const [tries, setTries] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const guardedDoc = useMemo(() => (previewDoc ? guardLoops(previewDoc) : ''), [previewDoc, tries]);
  const { stopped: previewStopped, now: stoppedNow } = useStopped(previewIframe, guardedDoc, previewLoads);
  const settlePreview = useCallback((data: string) => {
    retries.current.forEach(clearTimeout);
    retries.current.clear();
    asked.current.clear();
    const want = measureRef.current;
    if (upRef.current) want?.apart(data);
    if (!want || upRef.current) {
      postPreviewCmd(previewIframe.current?.contentWindow, { cmd: 'settle', data });
      postUp(data);
      return;
    }
    const id = ++serial.current;
    asked.current.set(id, { key: want.keyOf(data), first: null, tries: 0, done: want.onMeasured, apart: () => want.apart(data) });
    postPreviewCmd(previewIframe.current?.contentWindow, { cmd: 'settle', data, id });
  }, [postUp]);
  useEffect(() => {
    const timers = retries.current;
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== previewIframe.current?.contentWindow) return;
      // Stopped halfway: nothing it says is its box.
      if (stoppedNow()) return;
      const msg = ev.data as { type?: string; id?: number; played?: boolean } | undefined;
      if (!msg || msg.type !== PREVIEW_BOX_TYPE || typeof msg.id !== 'number') return;
      const job = asked.current.get(msg.id);
      asked.current.delete(msg.id);
      const m = readMeasurement(msg);
      if (!job || !m) return;
      // It is playing its entrance here, for the operator to see: a frame of its own finds where it
      // comes to rest (#4818).
      if (msg.played) return job.apart();
      const step = qualifyStep(job.first, m, job.tries);
      if ('done' in step) {
        job.done(job.key, step.done);
        return;
      }
      if ('giveUp' in step) return;
      const t = setTimeout(() => {
        timers.delete(t);
        const id = ++serial.current;
        asked.current.set(id, { ...job, first: step.again, tries: step.tries });
        postPreviewCmd(previewIframe.current?.contentWindow, { cmd: 'measure', id });
      }, QUALIFY_GAP_MS);
      timers.add(t);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      timers.forEach(clearTimeout);
    };
  }, [stoppedNow]);
  /** TYPE AND COLOUR: the style the PREVIEW document was last told, '' for none. A new document
   *  starts with none, so its load tells it again before the settle; the document holds that settle
   *  until the faces are in. */
  const styleKey = previewStyle?.id ?? '';
  const styleSent = useRef('');
  const styleRef = useRef(previewStyle);
  styleRef.current = previewStyle;
  const postStyle = useCallback(() => {
    const want = styleRef.current?.id ?? '';
    if (want === styleSent.current) return;
    styleSent.current = want;
    postPreviewCmd(previewIframe.current?.contentWindow, { cmd: 'style', vars: styleRef.current?.vars ?? null, faces: styleRef.current?.faces ?? '', logo: styleRef.current?.logo });
  }, []);
  useEffect(() => {
    postStyle();
  }, [styleKey, postStyle]);
  const settleRef = useRef(settleData);
  settleRef.current = settleData;
  // A face that loaded after the settle's own wait refits the graphic again: measure that.
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== previewIframe.current?.contentWindow) return;
      const msg = ev.data as { type?: string; refit?: boolean } | undefined;
      if (msg?.type !== PREVIEW_RESTYLED_TYPE || !msg.refit) return;
      if (measureRef.current && settleRef.current) settlePreview(settleRef.current);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [settlePreview]);
  const measureKey = measure && settleData ? measure.keyOf(settleData) : null;
  useEffect(() => {
    if (!previewDoc || !settleData) return;
    const t = setTimeout(() => settlePreview(settleData), 150);
    return () => clearTimeout(t);
    // A new identity to measure (the block opened, the copy changed) settles again.
  }, [previewDoc, settleData, settlePreview, measureKey, upKey]);
  /**
   * WHICH OF THE VALUES BEING TYPED DO NOT FIT — the warn half of the owner's fit ruling
   * (docs/SVG_IMPORT_PLAN.md §3). The graphic on PREVIEW has already settled with exactly the
   * values a Take would air, so asking IT is asking the only thing that knows: whether the copy
   * fits is a measurement of the rendered artwork, not a property of the string.
   *
   * Same request/reply round trip the machine state uses, for the same reason — this iframe
   * carries no `allow-same-origin`, so nothing here can read the document directly. It is
   * polled rather than answered once because the answer moves without any command: a webfont
   * arriving re-measures every budget, and the ladder re-runs.
   */
  useEffect(() => {
    if (!previewDoc) {
      onOverflow([]);
      return;
    }
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== previewIframe.current?.contentWindow) return;
      const msg = ev.data as PreviewStateMessage | undefined;
      if (!msg || msg.type !== PREVIEW_STATE_TYPE) return;
      onOverflow(Array.isArray(msg.overflow) ? msg.overflow.map(String) : []);
    };
    window.addEventListener('message', onMessage);
    const tick = () => postPreviewCmd(previewIframe.current?.contentWindow, { cmd: 'state' });
    const handle = window.setInterval(tick, 500);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(handle);
    };
  }, [previewDoc, onOverflow]);
  // The frame sizes itself in CSS from the graphic's own aspect ratio; the measurement drives
  // ONE number, the inner scale. (Sizing the frame from the measurement made the observed box
  // depend on the value it produced — a late observer left a right-sized frame around a
  // wrongly scaled graphic.) Keyed on the NODE, not the document: the Data tab unmounts this
  // subtree, and an effect keyed on the unchanged previewDoc never measured the remounted
  // frame — the observer's last tick on the detaching node had left stageW at 0, so the
  // returning preview rendered a 1920px document unscaled and showed its empty corner.
  const [stageBox, setStageBox] = useState({ width: 0, height: 0 });
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!stageEl) return;
    const measure = () => setStageBox({ width: stageEl.clientWidth, height: stageEl.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [stageEl]);
  const stageAspect = `${stage.width} / ${stage.height}`;
  // A lost hop matters only while server cues are up; a lost connection always does.
  const stale = staleWords(air?.state === 'stale', serverLayers.length > 0 ? serverLost : null);
  // ONE COORDINATE SYSTEM WITH PROGRAM (playout adjustments, "Geometry"): the whole production
  // stage is fitted to the monitor (`Math.min`, the arithmetic of src/output/stage.ts) and the
  // graphic's frame sits at its origin at its own resolution, unscaled, exactly where the output
  // stage puts it. A 720p or portrait graphic then shows here where and how large PROGRAM shows it.
  const fit = stageBox.width && stageBox.height ? Math.min(stageBox.width / stage.width, stageBox.height / stage.height) : 0;
  useStorePart(previewLook?.part ?? NO_PART);
  const look = previewLook?.of() ?? null;
  const lookCss = frameCss(look);
  const inset = safeInsets(stage);
  /** THE OVERLAP LINE (issue #3626 AC-2): information only. Overlap is allowed and often meant, so
   *  it never asks, never colours or disables a verb, and nothing moves or goes off because of it.
   *  Computed here, under the geometry subscription, so a measurement redraws this monitor and never
   *  the page. Only a graphic up already is named, never the previewed cue's own. */
  const behind = previewCompanions.filter((f) => f.live);
  const cueJob = previewDoc && behind.length > 0 ? (overlap?.cue ?? null) : null;
  // Each graphic up as air holds it (its aired values and style), the cue with its saved values.
  const overlapJobs: MeasureJob[] = cueJob ? [cueJob, ...behind.map((f) => f.job)] : [];
  const overlapKey = overlapJobs.map((j) => `${j.cueId}:${j.id}`).join('\n');
  const jobsRef = useRef(overlapJobs);
  jobsRef.current = overlapJobs;
  const overlapMeasurer = overlap?.measurer;
  useEffect(() => {
    overlapMeasurer?.want(jobsRef.current);
  }, [overlapKey, overlapMeasurer]);
  useEffect(() => () => overlapMeasurer?.want([]), [overlapMeasurer]);
  const boxes = useStorePart((overlap?.part as StorePart<unknown> | undefined) ?? NO_PART) as GeometryPart | null;
  // Only a box measured for exactly this cue as it airs: no measurement yet, no warning (D4).
  const paintOf = (job: MeasureJob) => {
    const at = geometryOf(boxes ?? NO_GEOMETRY, job.cueId, job.graphicId, job.id);
    return at.fresh ? (at.m?.paint ?? null) : null;
  };
  const overlaps = cueJob
    ? overlapNames(
        { paint: paintOf(cueJob), frame: look?.frame },
        behind.map((f) => ({ graphic: f.graphic, paint: paintOf(f.job), frame: f.look?.frame })),
      )
    : [];

  /** The graphics drawn beside the previewed cue (issue #3381), and their stage for a PREVIEW with
   *  no document of its own to draw them in (a server cue's still, a control cue). */
  // Painted by rank, 1 at the back: small numbers inside the stage's own stacking context, so no
  // frame competes with the app's layer scale (styles/base.css), and the guides sit over them all.
  const paint = [previewZ, ...previewCompanions.map((f) => f.z)].sort((a, b) => a - b);
  const rankOf = (z: number) => paint.indexOf(z) + 1;
  const companionFrames = previewCompanions.map((frame) => <CompanionFrame key={frame.key} frame={frame} library={library} rank={rankOf(frame.z)} />);
  const companionStage = previewCompanions.length > 0 && (
    <div className="pd-pvw-stage" inert style={{ width: stage.width, height: stage.height, transform: `scale(${fit || 1})` }}>
      {companionFrames}
    </div>
  );

  /** What is known of the last command (C6), the same chip PROGRAM's frame carries. */
  const airChip = air && air.text && air.state !== 'local' && (
    <span className={`pd-air-state pd-air-${air.state}`} title={air.title} data-state={air.state} data-testid="program-air">
      {air.text}
      {air.stoppable && onStopSending && (
        <button type="button" className="pd-air-stop" onClick={onStopSending} data-testid="stop-sending">
          Stop sending
        </button>
      )}
    </span>
  );
  const designTag = otherDesign.length > 0 && (
    <span
      className="pd-air-state pd-other-design"
      title={`On air with an earlier design: ${otherDesign.join(', ')}. The one shown here goes on air when it is published and taken again.`}
      data-testid="program-other-design"
    >
      Earlier design on air
    </span>
  );
  const staleTag = stale && (
    <span className="pd-stale-tag" title={stale.title} data-testid="program-stale">
      {stale.tag}
    </span>
  );
  const serverNames = (says: string, unsure: boolean) => {
    const names = serverLayers.filter((l) => !!l.unsure === unsure).map((l) => l.label);
    return names.length ? [`${says}: ${names.join(' · ')}`] : [];
  };
  const serverUp = [...serverNames('On the server', false), ...serverNames(said('May be on air'), true)].join('. ') || undefined;
  const serverBadge = serverLayers.length > 0 && (
    <span
      className="pd-layer-badge pd-server-badge"
      title={staleWords(false, serverLost)?.badge ?? 'Playing on the playout server through NoaCG Bridge.'}
      data-testid="playout-on-air"
      data-stale={serverLost ? true : undefined}
    >
      server: {serverLayers.map((l) => `${l.label} (${l.where ?? slotAddress(l.slot)})`).join(' · ')}
    </span>
  );
  const confirmedList = confirmed.length > 0 && (
    <ul className="pd-confirmed" data-testid="program-confirmed">
      {confirmed.map((c) => (
        <li key={c.name} data-tone={c.tone} data-graphic={c.name}>
          {c.text}
          {c.tone === 'unknown' && c.recue && onRecue && (
            <button type="button" className="pd-recue" data-takes={c.recue} onClick={() => onRecue(c.name)} data-testid="ograf-recue">
              Re-cue
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  const grid = multiview ? (
    <Multiview
      ref={multiview.handle}
      cards={multiview.cards}
      payload={multiview.payload}
      error={multiview.error}
      stage={stage}
      faceAsset={multiview.faceAsset}
      live={live}
      stale={!!stale}
      head={
        <>
          {staleTag}
          {airChip}
          {serverBadge}
          {designTag}
          {programChip}
          {multiview.operateHref && (
            <a className="pd-mv-operate" href={multiview.operateHref} target="_blank" rel="noopener" title="Run the show from its scenes, in its own tab" data-testid="mv-operate">
              Operate
            </a>
          )}
        </>
      }
      programExtra={<ServerStill thumb={programClip ? programThumb : null} testId="program" />}
      onState={onState}
      onWaits={onWaits}
      onCardReady={multiview.onCardReady}
      onSelect={multiview.onSelect}
      onCopy={multiview.onCopy ?? undefined}
      outs={multiview.outs}
      selected={multiview.selected}
      selectsProgram={multiview.selectsProgram}
      foot={confirmedList}
    />
  ) : null;

  return (
    <div
      className="pd-monitors"
      style={{ ['--pd-ar' as string]: stage.width / stage.height }}
    >
      <div className="pd-monitor pd-pvw">
        <h2>
          <span className="pd-dot" aria-hidden="true" />
          <span className="pd-monitor-name">PREVIEW</span>
          <span className="pd-what" data-testid="preview-what">
            {previewLabel(previewView?.label ?? null)}
          </span>
        </h2>
        <div className="pd-screen">
          {previewTemplate && isForeignGraphic(previewTemplate) ? (
            // A stranger's package runs only behind the outputs' isolation boundary; this page
            // composes no document of it, so PREVIEW says so rather than showing a blank frame. The
            // native graphics its folder's Take puts up beside it are still drawn.
            <div className="pd-frame pd-frame-empty" ref={setStageEl} style={{ aspectRatio: stageAspect }} data-testid="preview-ograf">
              {companionStage}
              <p className="hint pd-frame-note">Plays on the outputs; no preview here.</p>
            </div>
          ) : previewDoc && previewTemplate ? (
            <div
              className="pd-frame"
              ref={setStageEl}
              style={{ aspectRatio: stageAspect }}
              data-testid="production-preview"
            >
              <div
                className="pd-pvw-stage"
                inert
                style={{ width: stage.width, height: stage.height, transform: `scale(${fit || 1})` }}
              >
                <iframe
                  key={previewLoads}
                  ref={previewIframe}
                  title="Cue preview"
                  sandbox="allow-scripts"
                  srcDoc={guardedDoc}
                  onLoad={() => {
                    styleSent.current = '';
                    postStyle();
                    settlePreview(settleData);
                  }}
                  data-appearance={look && !isIdentity(look) ? JSON.stringify(look) : undefined}
                  data-z={previewZ}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    zIndex: rankOf(previewZ),
                    width: previewTemplate.resolution.width,
                    height: previewTemplate.resolution.height,
                    border: 0,
                    transform: lookCss.transform || undefined,
                    transformOrigin: lookCss.origin || undefined,
                  }}
                />
                {companionFrames}
                {guides && (
                  <div
                    className="pd-pvw-guides"
                    aria-hidden="true"
                    data-testid="preview-guides"
                    style={{ left: inset.left, top: inset.top, right: inset.right, bottom: inset.bottom, zIndex: paint.length + 1 }}
                  />
                )}
              </div>
              {previewStopped && (
                <StoppedNote
                  onRetry={() => {
                    forgetStopped(guardedDoc);
                    setTries((n) => n + 1);
                    setPreviewLoads((n) => n + 1);
                  }}
                />
              )}
            </div>
          ) : previewServer ? (
            // A cue over the playout server's own library: its still and length, since the page
            // has no way to render the server's template or video itself.
            <div className="pd-frame pd-frame-empty" ref={setStageEl} style={{ aspectRatio: stageAspect }} data-testid="preview-server">
              <ServerStill thumb={previewThumb} testId="preview" />
              {companionStage}
              <p className="hint pd-frame-server-name">{isOgrafItem(previewServer) ? ografGraphicName(previewServer) : previewServer.name}</p>
              {previewServer.kind === 'media' && lengthText(previewSeconds) && (
                <span className="pd-frame-length" data-testid="preview-length">
                  {lengthText(previewSeconds)}
                </span>
              )}
            </div>
          ) : companionStage ? (
            // A folder whose first cue draws nothing here (a control cue) still shows what its Take puts up.
            <div className="pd-frame" ref={setStageEl} style={{ aspectRatio: stageAspect }} data-testid="production-preview">
              {companionStage}
            </div>
          ) : (
            <div className="pd-frame pd-frame-empty" style={{ aspectRatio: stageAspect }}>
              <p className="hint">
                {emptyHint ?? (!hasCues ? 'Add a cue to preview it here.' : inKeys('SPACE on the selected cue shows it here.', takeKey))}
              </p>
            </div>
          )}
        </div>
        {overlaps.length > 0 && (
          <p className="hint pd-pvw-overlap" data-testid="preview-overlap">
            Overlaps {overlaps.join(', ')}
          </p>
        )}
      </div>

      {grid ?? (<>
      {/* ON AIR ONLY WHEN IT IS (docs/work-specs/studio-day-playout AC-9; owner, 2026-10-01). A
            production that is not started keeps every verb on this page, so its Takes land here and
            nowhere else; calling the monitor PROGRAM · ON AIR then is how an operator once believed
            a show was live that was not. Not published, it reads PROGRAM · NOT PUBLISHED in grey
            (playout-workflow-simplification AC-7) - unless a server clip is up, which NoaCG Bridge
            airs either way, and then it is on air. */}
        <div className={`pd-monitor pd-pgm${live ? '' : ' pd-pgm--not-live'}`} data-live={live ? 'true' : 'false'} data-testid="program-monitor">
          <h2>
            <span className="pd-dot" aria-hidden="true" />
            <span className="pd-monitor-name" data-testid="program-monitor-name">
              {practised !== null ? 'PROGRAM · PRACTICE' : live ? 'PROGRAM · ON AIR' : 'PROGRAM · NOT PUBLISHED'}
            </span>
            {/* The names can run past the monitor's width and end in an ellipsis, so the title
                carries them whole. The badge names EVERY live layer, in the names' order: with a
                quiz and a score both up it used to show one layer beside two names. */}
            {/* With only server cues up the badge beside it names them; "nothing on air" would not
                be true of a clip playing on the server. */}
            <span className="pd-what" title={liveLayers.map((l) => `${l.label} (layer ${l.layer})`).join(', ')}>
              {liveLayers.length > 0
                ? `${live && !graphicsAir ? 'up here: ' : ''}${liveLayers.map((l) => l.label).join(' · ')}`
                : serverLayers.length > 0 ? '' : unread ?? said('nothing on air')}
            </span>
            {liveLayers.length > 0 && (
              <span className="pd-layer-badge">{liveLayers.map((l) => `L${l.layer}`).join(' · ')}</span>
            )}
            {/* Server cues are up on the playout box: named here, and a clip's STILL drawn under the
                graphics - never its moving video. */}
            {serverBadge}
            {programChip}
            <TimeOfDay />
          </h2>
          <div className="pd-screen">
            {/* A lost connection leaves no apparently fresh picture: the last one is dimmed and says so. */}
            <div
              className={`pd-frame pd-frame-pgm${stale ? ' pd-frame-stale' : ''}`}
              style={{ aspectRatio: stageAspect }}
              data-testid="program-frame"
              data-stale={stale ? true : undefined}
            >
              {/* What is known of the last command (C6): pending, logged, not confirmed, or a lost
                  connection. In the frame's corner, so the header keeps its names. Unpublished, the
                  header's NOT PUBLISHED already says this monitor is the only place. */}
              {airChip}
              {designTag}
              {staleTag}
              <ServerStill thumb={programClip ? programThumb : null} testId="program" />
              {/* With nothing but server cues up and no picture of them to show, PROGRAM says so
                  rather than standing blank - or claiming nothing is on air. */}
              <ProgramStage
                ref={programRef}
                show={show}
                library={library}
                logos={logos}
                empty={liveLayers.length === 0 && !(programClip && programThumb)}
                emptyLabel={programClip ? `${programClip.name} plays on the server` : serverUp ?? (unread ? unread[0].toUpperCase() + unread.slice(1) : undefined)}
                onState={onState}
                onWaits={onWaits}
                onReady={onReady}
              />
            </div>
          </div>
          {/* THE OUTPUTS' OWN WORD on each imported OGraf package (E3.2a): the picture above is this
              page's simulation, which never loads a stranger's package, so what the package did is
              only ever what an output reported. */}
          {confirmedList}
        </div>
      </>)}
      {noSceneLine && !grid && (
        <p className="hint pd-no-scene" data-testid="mv-no-scene">
          No folder is an OBS scene yet: mark one in its ⋯ menu.
        </p>
      )}
    </div>
  );
}
