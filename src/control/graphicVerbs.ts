// THE WEB-GRAPHIC VERBS of the production page: the one sender (`send`, which drives this page's
// PROGRAM monitor and, published, the wire) and the operator's verbs over it - Take, Out, All out,
// Update, the ± bump, Next, a ⚡ event and Snap (production-page refactor spec §2 and §4).
//
// Moved out of ProductionPage with their order, sentences and guards unchanged (phase 12). Each verb
// follows spec §4.2: what it captures at the press (the cue, the graphic, the verb, its options and
// the selection, all from the render that handled the press), what it waits on, what it reads after
// the wait (the draft through `cueView`, the bound values through `resolvedOf`, the newest tree
// through `boundNow`), and how it treats the answer: the one
// sender writes the live marker from its answers, on this page's newest marker press that landed
// (liveCue.ts `answerMarker`, #1696). A Take path (Take, a folder's Take and step, ±, a ⚡ event)
// waits on no save: it reads from memory and saves the draft once its send is answered
// (live-publishing W1, `saveAfter`); an Update and a snap still wait for the draft's save and the
// history group first. The kept waits are the order: one press after another per graphic
// (`afterPress`), this page's own sends of the graphic (`behind`). After
// the session's end nothing more is sent (`send` refuses) and an answer changes nothing (the
// session's folds are no-ops).
//
// The page's callbacks, mapped:
//
//   sendVerb, runVerb            `send(batches, label, allOut)`, `run(batches, label)`
//   takeCue, a direct trigger    `take(cue)`, `pressGraphic(cue, label, direct)`; `takeGraphic` for a
//                                Take nobody presses then (a timed end, an agent)
//   (the Live dock's press)      `press(cue, 'take' | 'out')`, a bound press (./dockPress.ts)
//   updateLive, bumpLive,        `update(sel)`, `bump(sel, field, delta)`, `next(sel)`, `out(sel)`
//   nextLive, outLive
//   takeOffAir, outAll           `takeOff(graphic)`, `allOut()`
//   fireEvent, pressEvent        `event(sel, button)`
//   snapTo                       `snap(sel, {group: state})`
//   afterBoundPress, boundPresses this module's per-graphic queue of live presses (`afterPress`)
//
// EVERY LIVE PRESS (an event, a pick, a ± bump, a snap) is safe to make from any block, the
// selected graphic's or a pinned one (docs/work-specs/pinned-live-controls/spec.md "What a press
// does"): it names the cue on its layer at the press and is refused, sending nothing, when another
// cue holds that layer after any wait (`instance`); presses on one graphic run one after another
// (`afterPress`); an unbound figure counts from the newest of air's record and what this page sent,
// out or landed, told apart by the id each figure's command carries, not by its value (`baseOf`,
// `heard`); and a moved figure is written into the cue only once its send
// was accepted.
//
// The tree, the monitor, the arm engine, the folder runs and the note line are the page's, and the
// typed draft is control/cueDraft.ts's, so they come in through `page`, read once at each press so a
// press sees the render it was made from, as the page's closures did. `cueView` and `flush` are the
// draft module's (`cueDraft.view`; `cueDraft.flush`, then the history's group close). `resolvedOf`
// is the render's resolution, the one PREVIEW, the timed cues and the folders read too, so a bound
// field airs the same value whichever of them sends it. Browser-only modules
// (control/hostedControl.ts, control/controlModel.ts) arrive through `io`. Runtime imports carry `.ts`
// so Node resolves them (scripts/graphic-verbs.test.mjs); everything else is a type.

import type { ListWait, RowPress } from './listButton';
import type { TakesCut } from './serverTakesOut';
import type { ShowCue } from '../model/shows';
import type { ControlButton, PressSend } from './controlModel';
import type { ControlSendItem } from './hostedControl';
import type { ArmSpec } from './cueAuto';
import type { LiveCueMap, VerbSent } from './liveCue';
import type { ServerVerb, ServerVerbOutcome } from './serverPlayout';
import type { SelectionTake, SendFailure } from './selectionAir';
import type { Came } from './ownPicture';
import type { PlayoutSession } from './playoutSession';
import type { BoundPress } from './productionDataSession';
import { sourceIdOf } from '../model/productionData.ts';
import type { createSendDebts } from './failedSends';
import { ALL_OUT_CONFIRM_MS, allOutTargets } from './allOut.ts';
import { createAirCorrections, NUMBER } from './airCorrections.ts';
import { askedPlace, asksOtherwise, effectiveAdjust, IDENTITY, styleKey, type AppliedAppearance, type PlaceHint } from './cueAdjust.ts';
import { createLivePress } from './livePress.ts';
import { moveLiveCue } from './airState.ts';
import { mintOid, oidOf } from './commandRoads.ts';
import { markerKnown, markersFailed } from './selfClear.ts';
import { clearAllCueBatches, clearCueItems, takeCueItems } from './cueItems.ts';
import { withEnds, type Ending } from './folderEnds.ts';
import { stillUpNote, withPeersOff } from './ografOutcome.ts';
import { markerAuto } from './cueAuto.ts';
import { bootCatchingUp, bootOnAir, bootRead } from './sessionWire.ts';
import type { OgrafStepOp } from './ografSteps.ts';
import { ATTEMPT_TIMEOUT_MS, MIN_ATTEMPT_MS, RESEND_WINDOW_MS, isDropped, isMaybeLanded, isNeverSent, isUncertain, stoppedError } from './failedSends.ts';
import { layerOfCue, leftAlone, pressOuts, reachedOutput, withLiveCue } from './liveCue.ts';
import { createMarkerSender, type MarkerSent } from './markerSender.ts';
import { staleError, staleSentence } from './seqSend.ts';
import { CONTROL_TAIL_PAGE } from './logFollow.ts';
import { behindMark, readVoteMark, type VoteMark } from './voteMark.ts';
import { SHARED_CANNOT_WAIT, SHARED_NOT_MOVED, SOURCE_FIGURE, changedNote, correctionKeptNote, correctionReplacedNote, halfRowNote, leftOnNote, liveSelection, namedOnce, notSentNote, offAirNote, ownRowNote, rowChangedNote, severalNote, unheldNote } from './liveControls.ts';
import { canonicalJson, put, typedReadOnly, typedSendRefusal, typedValuesOf, type TypedActionSend, type TypedFollowMark, type TypedSend, type TypedValues } from '../model/ografTyped.ts';
import type { AiredFirst, CountHeard } from '../model/teamShowMerge';
import type { PressDone } from './panelActions';
import { directCue } from '../model/cueShortcuts.ts';
import { isControlCue, isGraphicCue, isServerCue } from '../model/controlCue.ts';
import { crossSceneLayerMates, crossSceneRefusal } from './sceneLayers.ts';
import type { DockOutcome } from './dockPress.ts';
import { ROW_WAITS } from './dockUpdate.ts';
import { AGENT_HALF_ROW } from './askFirst.ts';
import { ASK_MS } from './quickPress.ts';
import { newerNote, type LogMark } from './lateAllOut.ts';
import { notTakenNote } from './offOutputs.ts';
import { createWaitingFigures, waitingAt, type WaitingFigure, type WaitingFigures } from './waitingFigures.ts';

/** What one send came to: landed, with what it left alone, or the note line's sentence.
 *  `uncertain`: the server did not answer, so it may still commit; `stale`: the server refused it
 *  because another screen changed a graphic first. */
/** `landed`: how many of a failed press's calls landed before the one that did not; `skipped`: the
 *  graphics those calls left as a later press of this page set them. */
export type Sent = ({ ok: true } & VerbSent) | ({ ok: false; note: string; landed?: number; skipped?: string[] } & SendFailure);

/** A press that queued relative presses (#2617): its outcome so far, and their landing. */
interface Queued {
  done: PressDone;
  landed: Promise<boolean>;
  /** What gives them up, for a press that has a limit of its own. */
  limit?: AbortSignal;
}

/** How a plus or minus of a dashboard button counts (`GraphicVerbs.count`). */
export interface CountHow {
  own?: () => ControlButton | null;
  limit?: AbortSignal;
  cue?: string | null;
}

/** A graphic cue's Take, as one cue's or a folder's whole Take says it. */
interface GraphicTake {
  ok: boolean;
  note: string;
  /** Failed because a later press of this page already replaced it: say nothing (#2655 R7). */
  replaced?: true;
  /** Sent, and only its output can say whether it is on air (an imported OGraf package). */
  unconfirmed?: true;
  /** Nothing was sent, and the same press again sends it (`PressDone` asks). */
  asks?: true;
  /** No answer came: it may still commit, and its row heard later lands it (`heard`). With `ok`, this
   *  and `dropped` speak of the Outs sent after the Take itself. */
  uncertain?: true;
  /** Refused: another screen changed the graphic unseen. */
  stale?: true;
  /** Not sent on: late, with the server out of reach (#4830), or with what is on air still unread. */
  dropped?: true;
}

/** What a scene's Ready ends its list on (#4830 L11). */
const unfinished = ({ uncertain, dropped }: { uncertain?: true; dropped?: true }) => ({ ...(uncertain ? { uncertain } : {}), ...(dropped ? { dropped } : {}) });

/** A press that did not land, with its sentence; `uncertain`: no answer came, so it may still commit. */
const notLanded = (note: string, { uncertain, dropped, replaced }: { uncertain?: true; dropped?: true; replaced?: true } = {}): DockOutcome => ({ ok: false, note, ...(replaced ? { replaced } : {}), ...unfinished({ uncertain, dropped }) });

/** The selection a verb acts on, as the render that handled the press drew it (./verbView.ts). */
export interface VerbSelection {
  selectedCue: ShowCue | null;
  selectedGraphic: string | null;
  /** Anything is up on the selected cue's layer, or the selected server cue is up. */
  selectedLayerLive: boolean;
  /** The selected cue is a server cue this page has up. */
  selectedPlayoutLive: boolean;
  /** The cue the editor is pointed at, and whether it is the one on air. */
  editingCue: ShowCue | null;
  editingIsLive: boolean;
  /** The cue live on the selected layer: what an event or a snap reads its values from. */
  airCue: ShowCue | null;
}

/** What the one sender needs from the page, as its latest render has it. Set before anything else
 *  the page draws, since the data dispatch sends with it while the production is still opening. */
export interface VerbSender {
  /** The published slug, or null before the first publish. */
  published: string | null;
  /** Not published, as this page has it: why a press may not stay on this page now, or null. Read as it
   *  goes: the page may have found the publication since the press (#4989). */
  notHere?: () => string | null;
  showId: Parameters<GraphicVerbIo['sendControlVerbs']>[0]['showId'];
  /** Unpublished: move PROGRAM and this page's countdowns for one batch, and log what was sent. */
  here: (batch: ControlSendItem[]) => void;
  logSent: (items: ControlSendItem[]) => void;
  /** What a timed cue's Take marker arms (the arm engine's `specFor`). */
  armSpecFor: (cueId: string) => ArmSpec | null;
  /** Published: apply a command here first, minted id and all (`applyCommand`). Absent, PROGRAM moves
   *  when the server's row comes back (an agent's press). */
  applyHere?: (items: ControlSendItem[], press: string) => void;
  /** Published: what `applyHere` moved for this press came to an end, and what it came to on each graphic. */
  pressEnded?: (press: string, came: (graphic: string) => Came) => void;
  /** Published: this press was dropped and nothing of it can be on air (#5062, ./ownPicture.ts). PROGRAM
   *  goes back to what stands without it; false when it could not, and still shows it. */
  takeBack?: (press: string) => boolean;
  /** Published: these are about to leave, every typed one with its id (control/typedFollow.ts). */
  leaving?: (items: readonly ControlSendItem[]) => void;
  fastEvent: (graphic: string) => boolean;
  /** Which Takes and Updates the row's server time stamps (hostedControl.ts `serverInstant`). */
  serverInstant?: (item: ControlSendItem) => boolean;
  /** The record of failed sends (a getter: the page renews it with the wire). */
  debts: () => ReturnType<typeof createSendDebts>;
  /** Something that could air a graphic is reporting now. */
  outputUsable: () => boolean;
  /** The send's drawn state: one more or one fewer in flight, owed, when the log last took one,
   *  and a graphic sent with nothing reporting. */
  sending: (delta: 1 | -1) => void;
  /** These graphics are being sent something: their choice marks wait for an answer
   *  (./markWaits.ts). */
  sent?: (graphics: readonly string[]) => void;
  owed: (owed: boolean) => void;
  loggedAt: (at: number) => void;
  noOutput: () => void;
  /** Why a graphic cannot play on the outputs yet: the published payload does not carry it, so its
   *  Take is not sent (live-production-reliability P2 AC-4, #4120). Null at once when this page knows
   *  no such reason, so an ordinary Take never waits; else an answer read from the server first,
   *  bounded, and null when the outputs have it after all. */
  offOutputs?: (graphic: string) => Promise<string | null> | null;
  /** The note line: a sentence, or a fold over the one shown (a landed send settling a debt). */
  note: (next: string | ((shown: string | null) => string | null)) => void;
  /** The stop generation the press was made in (hostedControl.ts `sendStopGeneration`), stamped
   *  by the verbs when they take the page at the press. Absent, the press is made as it leaves. */
  madeIn?: number;
  /** All out: where the log stood as it was pressed (#5092). */
  mark?: LogMark | null;
  /** The press's place among this page's presses, given when it is made (#4878), Takes and Outs alike. */
  press?: number;
  /** A member of a folder's Take: the number of the folder's press, which is what later presses are
   *  compared with (./graphicVerbs.ts `pressGraphic`). */
  folder?: number;
  /** A step of a folder's run: it never stops to ask about its row (`rowStands`). */
  step?: true;
  /** Aborted when this page's playout session ends: every press it still sends stops (#2655 R3). */
  stop?: AbortSignal;
  /** A press under a limit (`under`): nothing of it is sent or queued once this aborts. */
  limit?: AbortSignal;
  /** Whose press that is, in front of its name when it is not confirmed. */
  limitWho?: string;
  /** An agent's press: it is never the answer to a question. */
  agent?: true;
  /** An operator's Play or Take: late, with the server out of reach, it is dropped (#4830,
   *  ./latePress.ts). The words that ask for the press again. */
  dropLate?: { as: 'play' | 'all'; again: string };
}

/** What the module needs from the page while the page still owns it, as its latest render has it. */
export interface GraphicPage {
  /** Every graphic of the production. */
  graphics: readonly { name: string }[];
  /** The live map this render drew (the page's render copy of the `air` part). */
  liveCue: LiveCueMap;
  /** The other graphics a Take of this one replaces on its layer, whichever of them is up then
   *  (./ografOutcome.ts `layerPeers`). Absent or empty: a Take replaces nothing. `joined`: the Take
   *  of a graphic a publish put in an OBS scene, which nobody pressed: only a package's rule. */
  layerPeers?: (graphic: string, joined?: boolean) => readonly string[];
  /** True for an imported OGraf package: only its output says whether a Take put it on air, so the
   *  note says it was sent, never a ✓ from the send alone. */
  answersOnOutput?: (graphic: string) => boolean;
  /** The graphics of the production's OBS scenes (model/obsScenes.ts `sceneGraphicNames`): All out
   *  leaves them as they are (obs-scenes OS1b C9). Empty with the switch off. */
  sceneGraphics?: () => ReadonlySet<string>;
  /** The OBS scenes a graphic is in, or null (./sceneLayers.ts): a Take of a scene graphic never takes
   *  off a graphic of another scene, or of none (obs-scene-operations AC-2). Absent: no scenes. */
  sceneOf?: (graphic: string) => string | readonly string[] | null;
  /** The graphic has a clock that starts over with each cue taken (`data-new-run`, #4861). */
  newRun: (graphic: string) => boolean;
  /** A graphic's layer, for that refusal's words. */
  layerOf?: (graphic: string) => number | null;
  /** The graphic layers that are up, and the server cues this page put up. */
  liveLayers: readonly { graphic: string }[];
  livePlayoutLayers: readonly { cue: ShowCue }[];
  graphicOf: (cue: ShowCue) => string | null;
  /** The cue as typed, draft included (`cueDraft.view`), read from memory at the send. */
  cueView: (cue: ShowCue) => { values: Record<string, string> };
  /** One graphic's bound values from the render's resolution, the one PREVIEW reads. */
  resolvedOf: (graphic: string) => Record<string, string>;
  /** The place and size a full Update of the cue carries (./cueAdjust.ts `appearanceToSend`),
   *  read after its wait, and a Take's when the page has no `takeAppearanceOf`; absent or undefined,
   *  the update carries none. A promise when the cue's box is still being measured (capped by the
   *  page). */
  appearanceOf?: (cue: ShowCue, graphic: string) => AppliedAppearance | undefined | Promise<AppliedAppearance | undefined>;
  /** What a TAKE carries for place and size, read from memory at the press (./adjustGeometry.ts
   *  `takeAppearance`, W1): never a promise. Absent, a Take reads `appearanceOf`. */
  takeAppearanceOf?: (cue: ShowCue, graphic: string) => { appearance?: AppliedAppearance; place?: PlaceHint };
  /** A Take that carried a place hint reached the outputs: the page measures the values it sent, as
   *  an output does, and then holds what the outputs resolved, not `sent` (./airState.ts
   *  `placedLook`, ./cueAdjust.ts `placedAppearance`). `latest` stays true while no later send set
   *  the graphic's look or took it off: a later Take, Update or look send can carry the same stale
   *  look, so the look alone cannot tell which measurement the outputs show. */
  placeTaken?: (cue: ShowCue, graphic: string, sent: AppliedAppearance, values: Record<string, string>, place: PlaceHint, latest: () => boolean) => void;
  /** THE LOOK A SEND TO ON-AIR GRAPHICS CARRIES for the cue on a layer (phase 3,
   *  ./adjustGeometry.ts `lookAppearance`): the style its records and the production look give it
   *  now, read after the page's writes landed, beside the place and size the graphic already holds.
   *  Undefined: nothing would change. Absent: the page sends no look. */
  lookAppearanceOf?: (cue: ShowCue, graphic: string) => AppliedAppearance | undefined | Promise<AppliedAppearance | undefined>;
  /** Every cue of the show, newest (`count`). */
  showCues?: () => readonly ShowCue[];
  /** This page has read what is on air, so a graphic it holds nothing for is off (`count`). Absent: it has. */
  airKnown?: () => boolean;
  /** The fields of a cue that a list of the dashboard filled from another row than its graphic shows (./listButton.ts
   *  `stagedFields`). `aired`: what the graphic was last sent; undefined where nobody knows. */
  stagedFields?: (cue: ShowCue, aired: Readonly<Record<string, string>> | undefined) => readonly string[];
  /** A send of this page put these values of a cue on air (./listButton.ts `choiceAired`). */
  cueAired?: (cueId: string, values: Readonly<Record<string, string>>) => void;
  /** What a press makes of the row that each list of the dashboard filled in this cue (./listButton.ts `rowPress`). */
  rowPress?: (cue: ShowCue, own: Readonly<Record<string, string>>, sends: Readonly<Record<string, string>>, airs: Readonly<Record<string, string>>) => readonly (RowPress & { list: string })[];
  /** Save what is typed in this cue, if anything is: false when it was not saved (`count`). */
  saveTyped?: (cueId: string) => Promise<boolean>;
  /** Count a cue's figure from the stored record and write it, at once: whatever is asked next, a Take too, has
   *  the new figure. `kept`: why storage refused it later, or null. The figure stays counted on this page then. */
  countInto?: (cueId: string, field: string, delta: number, min: number | undefined, from?: string) => { kept: Promise<string | null> } | { note: string };
  /** A cue of the rundown by id, as the render has it. */
  cueById?: (id: string) => ShowCue | undefined;
  /** Save the typed draft (`cueDraft.flush`) and close the history group. A Take path calls it
   *  after its send (W1, `saveAfter`), never before: what it sends is read from memory. */
  flush: () => Promise<void>;
  /** The draft's values when the draft is this cue's (`cueDraft.view`'s unsaved half), else
   *  undefined: what the operator sees of a field the press's own save has not written yet. */
  unsavedValues?: (cueId: string) => Readonly<Record<string, string>> | undefined;
  /** A graphic's bound fields, field key to tree path. */
  boundFields: (graphic: string) => Record<string, string>;
  /** Where a − press on this field stops (controlModel.ts `withPressMins`), when the graphic says. */
  pressMin?: (graphic: string, field: string) => number | undefined;
  /** A vote board's figures (control/resultStaging.ts `pollFieldMap`): the options, count line and
   *  status a board press re-sends from the on-air cue (#2725). Absent or empty: none ride. */
  voteFigures?: (graphic: string) => readonly string[];
  /** The fields of a graphic that a dashboard button counts to PREVIEW: another page's count is in the cue too. */
  waitsFor?: (graphic: string) => readonly string[];
  /** The fields a graphic's event moves, as its declared buttons say (a one-press pick's field
   *  included), not the ones its payload only reads from the presser's cue. Absent: none known. */
  eventMoves?: (graphic: string, event: string) => readonly string[];
  /** What a Take or an Update of this cue may send for its live candidate, from the newest tree
   *  (control/selectionAir.ts `selectionTake`). */
  selectionFor: (cue: ShowCue, graphic: string) => SelectionTake;
  /** The cue's connected fields that have nothing to show yet and would air the graphic's sample, with
   *  the reason (control/unreadFields.ts, #4119), or null. A Take is refused; an Update leaves them
   *  as air has them. Absent: this page has no connected fields. */
  unreadFor?: (cue: ShowCue, graphic: string) => { reason: string; fields: readonly string[] } | null;
  /** What the operator calls a field. */
  fieldLabel?: (graphic: string, key: string) => string | undefined;
  /** What a Take or an Update of this cue sends for its typed data, from the newest tree, with the
   *  outputs' capability asked (model/ografTyped.ts `typedForSend`, `typedOutputsRefusal`; E1.2a).
   *  Absent: this page sends no typed data, and a cue carrying it is refused. */
  typedFor?: (cue: ShowCue, graphic: string) => TypedSend;
  /** What a press of a foreign OGraf custom action sends from this cue's kept typed arguments, with
   *  the outputs' capability for typed actions asked (model/ografTyped.ts `typedActionFor`; E2.1),
   *  or from `args` when a panel key carries its own (E6.2). Absent: this page sends no typed action. */
  typedActionFor?: (cue: ShowCue, graphic: string, action: string, args?: Record<string, unknown>) => TypedActionSend;
  /** Why a step may not go now: an output this page sees that does not take one (#1775). */
  stepOutputs?: () => string | null;
  /** The graphic airs typed data now, by what was last applied to it (control/airState.ts
   *  `typedAired`), whatever its cue's switch says since. */
  typedAiring?: (graphic: string) => boolean;
  /** The layer now airs this cue with this selection (none drops what it followed), captured at the
   *  press: `landed` when its send is answered, `undo` when it failed. */
  selectionAired: (graphic: string, cueId: string, take: SelectionTake, moves?: boolean) => { landed: () => void; undo: (failed?: SendFailure) => void; late?: () => void };
  /** A send was refused because another screen changed these graphics (control/selectionAir.ts
   *  `staleSelection`). */
  selectionStale: (graphics: readonly string[]) => void;
  /** The fields a cue's live candidate shows (none for a cue without one). */
  candidateFields: (cue: ShowCue) => readonly string[];
  /** What the layer's aired candidate shows, when the instance this page holds airs this cue. */
  airedCandidate: (graphic: string, cueId: string) => Record<string, string> | null;
  /** The fields of the candidate this page holds on air on a graphic, whether or not its cue is
   *  still in the rundown (a deleted cue leaves its picture up while a sibling stays). */
  airedCandidateFields: (graphic: string) => readonly string[];
  /** One graphic's bound values from the newest tree (the one a press's write moves at once). */
  boundNow: (graphic: string) => Record<string, string>;
  /** Refuse a bound press while the published tree is unread, saying why; true when it may go. */
  boundReady: () => boolean;
  /** Resolves once a save another production page announced has been pulled and rendered, or the
   *  wait gave up (control/cueShare.ts, #783): every live press reads its values after it. */
  shared?: () => Promise<boolean>;
  /** Move the production tree by relative presses (an `adjust`, a declared `set`, a list's `add` or
   *  `remove`), queued and sent until they land (productionDataSession.ts `pressBound`, #2617,
   *  #2631); false when one was refused or dropped. */
  pressBound: (presses: BoundPress[], limit?: AbortSignal) => Promise<boolean>;
  /** Write a cue's values as an edit (the ± bump on an unbound field). */
  writeCue: (cueId: string, values: Record<string, string>) => void;
  /** A cue's values as saved now (the draft's last save included), read when a press settles. */
  savedValues: (cueId: string) => Readonly<Record<string, string>> | undefined;
  /** Persist values a live event accepted, outside preparation history (when authoring is allowed). */
  writeLive: (cueId: string, values: Record<string, string>) => void;
  /** A press that will write into its cue is sent: the answer is called once it has, or will not. An
   *  Undo of the rundown waits for it (home/useRundownHistory.ts, #4592). */
  pressOut?: () => () => void;
  /** How many Undos and Redos of the rundown landed, and what one since `count` put into a field. */
  restores?: { count: () => number; since: (count: number, cueId: string, key: string) => { value: string | undefined } | undefined };
  /** A server cue's verb, its outcome said on the note line; true when it went, 'uncertain' when it
   *  was sent and not answered in time, so may still happen (issue #2811). */
  playoutVerb: (cue: ShowCue, verb: ServerVerb, label: string, options?: { cut?: boolean }) => Promise<boolean | 'uncertain'>;
  /** An OSC cue's one send through the paired Bridge (control/oscSend.ts), its outcome said on the
   *  note line; true when it left, 'uncertain' when it may have. Never resent. */
  controlSend: (cue: ShowCue, label: string) => Promise<boolean | 'uncertain'>;
  /** An OSC cue whose Take may have left: its On Out is owed, by its One-by-one folder or by itself. */
  oweOut?: (cue: ShowCue, since?: number) => void;
  /** How many All outs the session has had (control/folderPlayout.ts `allOuts`). */
  allOuts?: () => number;
  /** Out on an OSC cue: send the On Out message it owes, its outcome said on the note line. */
  outControl?: (cue: ShowCue) => Promise<void>;
  /** The folders' bookkeeping a Take of a cue does (control/folderPlayout.ts). */
  clearMisses: (ids: readonly string[]) => void;
  noteStep: (cue: ShowCue) => void;
  /** Told of every Take of a graphic these verbs send, a folder's included (./takesOut.ts). It only listens. */
  takeOut?: (graphic: string, cueId: string, sent: Promise<GraphicTake | null>, press: number) => void;
  /** Told of every graphic a press of this page took off, once that landed: an Out, All out, or a Take of another
   *  one in its place. `press`: that press's number, given as `takeOut` gives a Take's. It only listens. */
  tookOff?: (graphic: string, press: number) => void;
  /** All out's other halves: stop every folder still being sent, clear what no cue names. */
  /** Stop every folder's Take and send what On Out messages they owe; answers the failures. */
  stopFolders: () => Promise<string[]> | void;
  /** What All out adds to end the folders of every page (control/folderPlayout.ts `endAll`): the
   *  graphics a waiting folder could still send, and the message its rows carry. */
  endFolders?: (clears: readonly string[]) => Ending | null;
  /** `cut`: the slots, by address, that All out has cut already. */
  outUnnamed: (cut?: ReadonlySet<string>) => Promise<void>;
  /** Clear this rundown's places on an OGraf server, all at once (control/ografVerbs.ts `clearOgraf`):
   *  each that did not clear, in words. Never waited for: one clear there may take 7 s. */
  clearOgraf?: () => Promise<string[]>;
  /** All out's fallback sentence through the Bridge (the publish flow's). */
  clearThroughBridge: (note: string) => Promise<string>;
  clearing: (on: boolean) => void;
}

/** The browser-only doors the verbs call. */
export interface GraphicVerbIo {
  sendControlVerbs: typeof import('./hostedControl').sendControlVerbs;
  verbStale: typeof import('./hostedControl').verbStale;
  verbAired: typeof import('./hostedControl').verbAired;
  verbsLanded: typeof import('./hostedControl').verbsLanded;
  verbsSkipped: typeof import('./hostedControl').verbsSkipped;
  verbSentItems: typeof import('./hostedControl').verbSentItems;
  headsSay: typeof import('./hostedControl').headsSay;
  logMark: typeof import('./hostedControl').logMark;
  headsStillOn: typeof import('./hostedControl').headsStillOn;
  adjustedValue: (current: string | number | undefined, delta: number, min?: number) => string;
  movedKeys: (button: ControlButton) => string[];
  pressSend: (button: ControlButton, bound: Record<string, string>, valueOf: (key: string) => string | number | undefined) => PressSend;
  nameList: (names: string[]) => string;
  /** The wall clock (ms), for when the log last took a send. */
  now: () => number;
  /** The current stop generation (hostedControl.ts `sendStopGeneration`, #2655 R7a). Absent, no
   *  press is ever stopped before it leaves. */
  stopGeneration?: () => number;
  /** Ends every press this page is still sending or has not sent yet (hostedControl.ts
   *  `stopSending`): All out calls it the moment it is pressed (#2655 R7a), keeping an earlier All
   *  out going (#2656). */
  stopSending?: (opts?: { keepAllOuts?: boolean }) => void;
  /** The id a marker press of this sender is sent with (commandRoads.ts `mintOid`; a test names it
   *  after the press's number). */
  mintOid?: (n: number) => string;
  /** Whether this page's sends for a slug go in order per graphic (hostedControl.ts `sendsInOrder`).
   *  Absent, they do. */
  sendsInOrder?: (slug: string) => boolean;
  /** Whether this page load sent this command (hostedControl.ts `sentHere`). Absent, none. */
  sentHere?: (msg: unknown) => boolean;
  /** A graphic's newest page of the log, oldest first, or null when it could not be read
   *  (hostedControl.ts `readControlLog`). Absent, a page knows only the presses it was open for. */
  graphicLog?: (slug: string, graphic: string) => Promise<readonly { graphic: string; msg: { t: string } }[] | null>;
  /** The ending presses this page knows of, which each Take names (./folderEnds.ts). Absent, none. */
  seenEnds?: () => readonly string[];
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

/** A field a press set to a declared figure. */
interface ResetValue {
  key: string;
  set: string;
  /** What air showed before the press, or the production data at `path` when the field is shared. */
  was: string;
  path: string | undefined;
  /** What the cue held at the press: as saved, and as typed. */
  cue: readonly (string | undefined)[];
}
/** The newest reset press of this page; `values` once it went. `tried`: an Undo of it whose send had
 *  no clean answer, so air may show either figure. */
interface Reset {
  graphic: string;
  cueId: string;
  label: string;
  at: number;
  values: ResetValue[] | null;
  /** A shared value it replaced had a press of this page still out, so nobody can say what it was. */
  unknown?: true;
  tried?: true;
  /** The cue has been read holding its figures: any other figure there since is a newer edit. */
  written?: true;
  /** The reset it took the place of, which stands again if this one is refused. */
  before: Reset | null;
}
/** Undo takes back a reset this recent: an old one's scores must not reach air by a stray Ctrl+Z. */
export const RESET_UNDO_MS = 5 * 60_000;

export interface GraphicVerbs {
  send: (batches: ControlSendItem[][], label: string, allOut?: boolean) => Promise<Sent>;
  /** Send, and say so if it failed. What it came to when it landed, or null when it did not. */
  run: (batches: ControlSendItem[][], label: string) => Promise<VerbSent | null>;
  /** Send, and say so if it failed. What it came to, failure kind included. */
  runSent: (batches: ControlSendItem[][], label: string) => Promise<Sent>;
  /** `after`: pressed now, sent once it says yes (a timed end's Out, ./cueArmEngine.ts); what is
   *  pressed meanwhile stands over it, All out included. */
  takeGraphic: (cue: ShowCue, label: string, direct?: boolean, after?: Promise<boolean>) => Promise<GraphicTake | null>;
  /** The operator's own press of a cue (`direct`: Play from a pin, a shortcut or a panel key; else a
   *  member of a folder's Take): a Take that does not air late by itself (#4830). `folder`: that folder's
   *  press (`pressed`), so a member sent after its delay ends no Take pressed since (#4878). */
  pressGraphic: (cue: ShowCue, label: string, direct?: boolean, folder?: number, again?: string) => Promise<GraphicTake | null>;
  /** The Outs a folder's step sends before its Take: half of that Take, so they are dropped with it
   *  when late and the server cannot be reached (#4830). Called at the press; what it returns sends them. */
  stepOuts: () => (batches: ControlSendItem[][], label: string) => Promise<Sent>;
  /** The Take of a graphic that joined an OBS scene by a publish (./sceneJoin.ts): nobody pressed it,
   *  so it takes no NoaCG graphic off its layer (#4554). */
  joinGraphic: (cue: ShowCue) => Promise<GraphicTake | null>;
  /** Up on air as this page's next press meets it: its own presses still out count (#4554). */
  isUp: (graphic: string) => boolean;
  /** The cue a graphic holds once this page's presses out there land (./markerSender.ts). */
  onLayer: (graphic: string) => string | null;
  /** Whether an Out made for this cue goes. Not, with `up`: another cue holds the graphic, unless this page's
   *  Take of the cue was never answered (`lost`) and nothing came there since: it may be what airs. Not, without:
   *  this page took it again since. `later`: that cue was taken here after the Out, with no answer yet.
   *  Goes with `up`: that cue's Take has no answer yet. */
  judgeOut: (graphic: string, cueId: string, lost?: boolean) => Promise<{ goes: boolean; up?: string; later?: true }>;
  /** A press's number, for one made of several sends (#4878). */
  pressed: () => number;
  /** Whether somebody took the graphic here after the press `made`, and that Take stands: a late Out of that press
   *  leaves it alone. Known at once, or once the Take is answered, 4 s at most. */
  takenAfter: (graphic: string, made: number) => boolean | Promise<boolean>;
  /** How a folder's Out reaches a graphic with a press of this page not answered (evidence/fix-5274.md C3, C5):
   *  `behind` a Take of one of its `cueIds`, or once what is out there is answered. Null with none out. */
  outOver: (graphic: string, cueIds: ReadonlySet<string>) => 'behind' | 'wait' | null;
  /** Waits for what is out on the graphic now, 4 s at most. Then whether a Take newer than the press `made` stands
   *  there: one made `here`, a timed cue's too, or another screen's heard meanwhile. */
  answered: (graphic: string, made: number) => Promise<'here' | 'elsewhere' | null>;
  /** Whether this page's sends reach a graphic in the order they were made. */
  inOrder: () => boolean;
  /** An operator's Out of these cues, in that press or one made now: their Takes that still wait are not sent. */
  outOf: (cueIds: readonly string[], press?: number) => void;
  /** An agent's All out, at its press: no Take that still waits is sent. Its number, for its Outs. */
  allOutPressed: () => number;
  /** How many sends of this page touched the graphic: it moves with every press of it. */
  sendsOf: (graphic: string) => number;
  /** A send of this page to this graphic is still out: what air holds of it may yet be taken back. */
  sendOut: (graphic: string) => boolean;
  /** 'uncertain': a server cue's Take that may still air. */
  take: (cue: ShowCue, press?: number) => Promise<'uncertain' | void>;
  /** A bound press: exactly the Take or Out its button showed, and what it came to (./dockPress.ts).
   *  `made`: the press it is one command of, a scene's Ready (`pressed`). By 'lost': a button whose Take of this
   *  cue was sent here and never answered (./takesOut.ts), so its Out goes though the marker went back. */
  press: (cue: ShowCue, action: 'take' | 'out', by: 'button' | 'ready' | 'lost', made?: number) => Promise<DockOutcome>;
  /** Update and Next answer what they came to for an agent's press (./agentOperate.ts); the page's
   *  own buttons ignore it, since the note line already says it. */
  update: (sel: VerbSelection) => Promise<PressDone>;
  /** The Live dock's Update (./dockUpdate.ts): exactly these saved texts to the cue on air, and nothing else of it. */
  updateText: (sel: VerbSelection, texts: Readonly<Record<string, string>>) => Promise<PressDone>;
  /** A dashboard list's Update: exactly these `texts` of these cues, in one send, while the list's other fields
   *  (`same`) still hold on air what their cue holds, also in its cues that nothing is sent of (`beside`). */
  updateTexts: (asked: readonly ListWait[], beside?: readonly ListWait[]) => Promise<PressDone>;
  /** A person said yes to putting the row that this cue holds on air, before its press (./mixGate.ts). */
  rowMeant: (cue: ShowCue) => void;
  /** Whether an Update or a Re-take of this cue, pressed now, would ask about its row (`rowStands`). */
  rowAsks: (cue: ShowCue) => boolean;
  /** A row was chosen into the cue, or a choice `undone`, which wrote these values: a figure of another page
   *  still held for their fields ends here. */
  cueChosen: (cueId: string, values: Readonly<Record<string, string>>, undone?: boolean) => void;
  /** Somebody types these values into the cue, told before its draft has them. `filled`: they come as one row,
   *  a bank's or a source's, whose unchanged values are part of it. */
  cueTyped: (cueId: string, values: Readonly<Record<string, string>>, filled?: boolean) => void;
  /** A running vote's counts to the layer holding its result cue, as a fields-only update; true once
   *  it reached the output with no other screen's figure heard over it meanwhile
   *  (control/resultFollow.ts, #3423, #4281). `mark`: the round and its vote total;
   *  a reading with fewer votes than one already sent or heard on the layer is not sent (#3467). */
  followFigures: (cueId: string, values: Record<string, string>, mark: VoteMark) => Promise<boolean>;
  /** A live press answers what it came to, for a panel's key (control/panelActions.ts); the
   *  page's own buttons ignore it, since the note line already says it. */
  bump: (sel: VerbSelection, fieldKey: string, delta: number, named?: string) => Promise<PressDone>;
  /** A plus or minus of a dashboard button (docs/work-specs/dashboard-pages/quick-rules.md Q2 and Q5): it counts
   *  on air and off. `own`: the graphic's own action for this step, asked again once the press before it is
   *  answered: null when it would not go now. `limit`: a shared figure not taken by then is given up. `cue`: the cue
   *  whose figure the button drew: a figure of a cue never goes to another one. */
  count: (graphic: string, fieldKey: string, delta: number, how?: CountHow) => Promise<PressDone>;
  /** A plus or minus that goes to PREVIEW (docs/work-specs/dashboard-pages/waiting-rules.md): it changes the cue's
   *  figure and sends nothing. Update sends it. */
  countToPreview: (graphic: string, fieldKey: string, delta: number, how?: Pick<CountHow, 'cue'>) => Promise<PressDone>;
  /** The figures that wait for an Update, for the buttons and for TAKE: none that is on air by now. */
  waiting: Pick<WaitingFigures, 'part' | 'inCue'> & {
    /** The figures of the cue on air that an Update would send, also those that another page counted or that waited
     *  before a reload, where a button counts them To Preview (waiting-rules.md S7). */
    figures: (cueId: string) => string[];
  };
  next: (sel: VerbSelection) => Promise<PressDone>;
  /** One step of an imported OGraf package on air: Back, a Goto, or a step without its animation
   *  (control/ografSteps.ts, #1775). The output judges it and says what it came to. */
  step: (sel: VerbSelection, op: OgrafStepOp) => Promise<void>;
  out: (sel: VerbSelection) => Promise<void>;
  takeOff: (graphic: string) => Promise<void>;
  /** `say` hears its sentence in place of the note line (control/phoneVerbs.ts). `made`: the press it is
   *  part of (`allOutPressed`). */
  outGraphic: (graphic: string, say?: (note: string) => void, made?: number) => Promise<DockOutcome>;
  /** An agent's All out where a folder may have members waiting: these graphics off and the folders of
   *  every page ended, in one press as the page's own (./folderPlayout.ts `endAll`). */
  outAll: (graphics: readonly string[], ending: Ending) => Promise<DockOutcome>;
  allOut: (server?: { cut: (cue: ShowCue) => Promise<ServerVerbOutcome | null>; report: (note: string) => void }, takes?: TakesCut) => Promise<void>;
  /** `named`: the cue a panel key was drawn for (control/panelActions.ts), held to as the selection's
   *  own cue is, for a layer whose cue the selection could not draw. `limit`: shared figures not taken by
   *  then are given up. */
  event: (sel: VerbSelection, button: ControlButton, named?: string, args?: Record<string, unknown>, limit?: AbortSignal) => Promise<PressDone>;
  /** Put back what the newest reset press ("New game") replaced; null when there is none. */
  undoReset: () => Promise<PressDone> | null;
  /** When that press was made (`io.now`), or null. */
  resetAt: () => number | null;
  snap: (sel: VerbSelection, assignments: Record<string, string> | null) => Promise<void>;
  /** "SEND TO ON-AIR GRAPHICS" (phase 3): the production look to every graphic on air, as one
   *  appearance-only update each (empty `data`), so nothing typed airs with it. */
  sendLook: () => Promise<LookSent>;
  /** Commands the server sent back, on either road: one of a marker press that got no answer may
   *  have landed after all. Returns the ones the page still applies: all but this sender's own cue
   *  markers, which it writes from its answers (`applied`: the page already applied it, so a
   *  second arrival moves nothing). */
  heard: <T extends { graphic: string; msg: { t: string } }>(items: readonly T[], applied?: (msg: unknown) => boolean) => T[];
  /** Read right after a send of `graphic`'s look: whether no later send has set it or taken the
   *  graphic off (`placeTaken`'s `latest`), for a Take sent outside these verbs (./cueArmEngine.ts). */
  lookStands: (graphic: string) => () => boolean;
  /** This page's cues moved: a correction whose save arrived is no longer held (./airCorrections.ts). */
  cuesRead: (cues: readonly ShowCue[]) => void;
  /** The fields of a cue that now hold another row of a table, whoever chose it (#5468). */
  rowCame: (cueId: string, fields: readonly string[]) => void;
  /** The fields of the cue on air that another page moved last, so this page's copy is the older one (#5463). */
  newerOnAir: (graphic: string, cueId: string) => ReadonlySet<string>;
  /** The fields of a cue on air that only counts moved on from what it holds. */
  countedOnAir: (graphic: string, cueId: string) => ReadonlySet<string>;
  /** Which of two values both sides of a save gave a cue's field is the newer by the presses on air
   *  (model/teamShowMerge.ts `AiredFirst`). */
  airedFirst: AiredFirst;
  /** Which text stands where a saved value is a count this page heard (model/teamShowMerge.ts `CountHeard`). */
  countHeard: CountHeard;
  /** This page changed its record other than by typing in the draft (place and size, a typed form,
   *  Undo): what changed is its own, and never held as another page has it on air. */
  cuesEdited: (before: EditedRundown, after: EditedRundown) => void;
  /** This page changed the production look, which every cue's style follows. */
  looksEdited: (cues: readonly ShowCue[]) => void;
  /** The graphics whose marker a press of this page moved and whose answer is not back yet: the
   *  marker says nothing yet about what airs there. */
  markersOut: () => string[];
  /** The cue there as last known to have landed (./markerSender.ts). */
  heardUp: (graphic: string) => string | null;
  /** Whether this page's Take of the cue there was never answered and nothing newer is known to be there. */
  mayBeUp: (graphic: string, cueId: string) => boolean;
  /** The graphics a Take of this page may have put on air with no word of it here yet: its answer is
   *  still to come, or never came. What All out clears beside what is known to be up (#5089). */
  takesUnanswered: () => string[];
  /** AN AGENT'S PRESS (docs/work-specs/agent-operation/spec.md R20): the verb `press` calls at once is
   *  given up when `limit` aborts, its shared values included, and on air moves this page's PROGRAM only
   *  when the server's row comes back. Never another press.
   *  `who` names it in a note; the phone page's own presses (control/phonePresses.ts) are the operator's: ''.
   *  `say` hears the press's own sentences in place of the note line. */
  under: <T>(limit: AbortSignal, press: () => Promise<T>, who?: string, say?: (note: string) => void) => Promise<T>;
  /** Changes when a person here, or another screen, moves the graphic: a Take, Next, an event, an Out
   *  (R23). Not with an agent's own press. */
  movedBy: (graphic: string) => string;
}

/** What a send to on-air graphics came to: of the graphics on air at the press (`of`), how many took
 *  their look (`updated`, a graphic with nothing to change included), which went off air during the
 *  press (`gone`), and which were not sent (`failed`, with the reason). */
export interface LookSent {
  of: number;
  updated: number;
  gone: string[];
  /** Graphics whose layer holds another cue by then. */
  changed: string[];
  failed: { graphic: string; note: string }[];
}

/** The fields a command moves in air's record (outputRecovery.ts `airedAfter`). */
const figuresOf = (msg: { t: string }): Record<string, string> | undefined => {
  const m = msg as { t: string; data?: Record<string, string>; payload?: Record<string, string> };
  return m.t === 'update' ? m.data : m.t === 'event' ? m.payload : undefined;
};

/** THE PARTS OF A CUE A CORRECTION IS HELD BY (./airCorrections.ts, #3998), beside its own fields:
 *  each typed OGraf value, under its schema, its place and size as one, and its style. */
const PLACE = '#place';
const STYLE = '#style';
const looksParts = (a: AppliedAppearance | undefined): Record<string, string> => ({ [PLACE]: askedPlace(a), [STYLE]: styleKey(a) });
const typedKey = (schema: string, field: string) => `#typed ${schema} ${field}`;
/** The typed field a part names, or null for another part. */
const typedFieldOf = (key: string) => (key.startsWith('#typed ') ? key.slice(key.indexOf(' ', 7) + 1) : null);
const typedParts = (typed: TypedValues | null): Record<string, string> =>
  typed ? Object.fromEntries(Object.entries(typed.values).map(([field, value]) => [typedKey(typed.schema, field), canonicalJson(value)])) : {};
/** What a typed part reads as in an envelope that leaves its field out: no value's own text. */
const ABSENT = '';
const typedPart = (typed: TypedValues | null, key: string): string | undefined =>
  typedParts(typed)[key] ?? (typed && key.startsWith(typedKey(typed.schema, '')) ? ABSENT : undefined);
/** What one command puts on air of its cue, by part. Typed data names its schema even with no value
 *  left in it, so what it clears is known (`partsOn`). */
const partsOf = (msg: { t: string }): Record<string, string> => {
  const m = msg as { t: string; typed?: unknown; appearance?: AppliedAppearance };
  const update = m.t === 'update';
  const typed = update && m.typed ? typedValuesOf(m.typed) : null;
  return { ...figuresOf(msg), ...(typed ? { [typedKey(typed.schema, '')]: ABSENT, ...typedParts(typed) } : {}), ...(update && m.appearance ? looksParts(m.appearance) : {}) };
};

/** The records `cuesEdited` compares: a cue's or a graphic's adjustments, a cue's values and typed data. */
export interface EditedRundown {
  cues: readonly Pick<ShowCue, 'id' | 'sourceId' | 'values' | 'adjust' | 'typed'>[];
  graphics: readonly { id: string; adjust?: unknown }[];
}
/** The parts of each cue that differ between two records. */
function editedParts(before: EditedRundown, after: EditedRundown): { id: string; keys: string[] }[] {
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const was = new Map(before.cues.map((cue) => [cue.id, cue]));
  const adjusted = new Map(before.graphics.map((g) => [g.id, g.adjust]));
  const now = new Map(after.graphics.map((g) => [g.id, g.adjust]));
  return after.cues.flatMap((cue) => {
    const old = was.get(cue.id);
    if (!old) return [];
    const parts = { ...cue.values, ...typedParts(typedValuesOf(cue.typed)) };
    const oldParts: Record<string, string> = { ...old.values, ...typedParts(typedValuesOf(old.typed)) };
    const keys = [...new Set([...Object.keys(parts), ...Object.keys(oldParts)])].filter((key) => parts[key] !== oldParts[key]);
    // What the cue itself comes to: a graphic's default it does not follow changes nothing on it.
    const had = effectiveAdjust(adjusted.get(cue.sourceId ?? ''), old.adjust);
    const has = effectiveAdjust(now.get(cue.sourceId ?? ''), cue.adjust);
    if (!same([had.place, had.x, had.y, had.scale, had.anchor], [has.place, has.x, has.y, has.scale, has.anchor])) keys.push(PLACE);
    if (!same([had.vars, had.font, had.keepStyle], [has.vars, has.font, has.keepStyle])) keys.push(STYLE);
    return keys.length > 0 ? [{ id: cue.id, keys }] : [];
  });
}

/** What a press a later press of this page already replaced came to (#2655 R7): for a list of what
 *  each graphic came to and a press's mark, never the note line. */
export const REPLACED_NOTE = 'A later press replaced it.';
/** How long after a Take or a step on a graphic a vote's counts wait, so it plays out (#3423). */
export const FOLLOW_STEP_MS = 1_500;

/** Refused at the session's end: nothing more is sent for a production that is closed (§4.1 R3). */
const ENDED_NOTE = 'This production is closed, so nothing was sent.';

/** A lowering press's floor as the press carries it: absent when the graphic declares none. */
/** How long a count waits for the saves before it. */
const COUNT_WAIT_MS = 4000;
/** An Update this soon after the sentence of the one before it is its double click, and no answer to it. */
const AGAIN_MS = 600;
/** Whose press it is where nobody else is named. */
const AGENT_WHO = 'The agent’s ';
const least = (min: number | undefined): { min?: number } => (min === undefined ? {} : { min });

export function createGraphicVerbs(session: PlayoutSession, io: GraphicVerbIo, pageSender: () => VerbSender, readPage: () => GraphicPage): GraphicVerbs {
  /** The agent's press being made now, while its verb takes its sender (`under`). */
  let pressing: { limit: AbortSignal; who: string; agent: boolean; say?: (note: string) => void } | null = null;
  let presses = 0;
  const pressed = () => (presses += 1);
  /** The page as a press sends with it, stamped with its number and the stop generation of the press: a press
   *  still waiting for the one before it when the operator stops sending, or presses All out,
   *  never leaves (#2655 R7a). */
  const sender = (say = pressing?.say): VerbSender => {
    const given = pageSender();
    const s = pressing ? { ...given, applyHere: undefined, stop: pressing.limit, limit: pressing.limit, limitWho: pressing.who, ...(pressing.agent ? { agent: true as const } : {}) } : given;
    // A press a later press of this page already replaced ends quietly: its note never reaches the
    // note line, so it neither shows nor clears another press's notice (#2655 R7).
    const note: VerbSender['note'] = (next) => {
      if (next === REPLACED_NOTE) return;
      if (say && typeof next === 'string') say(next);
      else s.note(next);
    };
    return { ...s, note, press: pressed(), ...(io.stopGeneration ? { madeIn: io.stopGeneration() } : {}) };
  };
  /** The page as a press reads it. Once the production closed, its writes move nothing: no cue,
   *  no tree and no Bridge clear for a closed production (§4.1 R3), as the session's folds and the
   *  sender already refuse. */
  const page = (): GraphicPage => {
    const p = readPage();
    const alive = session.alive;
    return {
      ...p,
      pressBound: async (presses, limit) => (alive() ? p.pressBound(presses, limit) : false),
      writeCue: (cueId, values) => alive() && p.writeCue(cueId, values),
      writeLive: (cueId, values) => alive() && p.writeLive(cueId, values),
      clearThroughBridge: async (note) => (alive() ? p.clearThroughBridge(note) : note),
    };
  };
  /** Counts this page's sends in the order they are made (`createSendDebts`). */
  let sendOrder = 0;
  // ── THE SENT-FIGURE LEDGER (pinned-live-controls "What a press does"): per graphic, in press
  // order, this page's own sends that carry figures (a live press, a Take, Re-take, Update or
  // Snap), each pending until its answer, then landed or gone. It is the one source of an unbound
  // field's base (`baseOf`). A send that did not reach the output leaves it at once: it is never a
  // base and gives nothing back. Order is the press number's, never an answer's or a row's. ──
  // The ledger itself, the press order and the instance check are the one live-press rule
  // (livePress.ts), which the exported controller carries too.
  const rule = createLivePress({
    air: (graphic) => ({ aired: session.air.get().aired[graphic] ?? {}, cue: session.air.get().liveCue[graphic] ?? null }),
    holding: (graphic) => holding(graphic),
    setTimeout: (run, ms) => io.setTimeout(run, ms),
    clearTimeout: (timer) => io.clearTimeout(timer),
    waitMs: RESEND_WINDOW_MS + 2 * ATTEMPT_TIMEOUT_MS,
  });
  // ANOTHER PAGE'S CORRECTION, HEARD ON AIR BEFORE ITS SAVE (#3990): what an Update keeps of it.
  const corrections = createAirCorrections({
    liveCue: (graphic) => session.air.get().liveCue[graphic],
    aired: (graphic, key) => {
      const air = session.air.get();
      if (key === PLACE || key === STYLE) return looksParts(air.looks?.[graphic])[key];
      return typedFieldOf(key) === null ? air.aired[graphic]?.[key] : typedPart(air.typedAired?.[graphic] ?? null, key);
    },
    shown: (cueId, key) => {
      const p = page();
      const cue = p.cueById?.(cueId);
      if (!cue) return undefined;
      if (typedFieldOf(key) !== null) return typedPart(typedValuesOf(cue.typed), key);
      if (key !== PLACE && key !== STYLE) return p.cueView(cue).values[key];
      const graphic = p.graphicOf(cue);
      return graphic && p.takeAppearanceOf ? looksParts(p.takeAppearanceOf(cue, graphic).appearance)[key] : undefined;
    },
    saved: (cueId) => page().savedValues?.(cueId),
    now: io.now,
  });
  session.draft.subscribe(() => corrections.typing(session.draft.get()));
  /** A graphic's figures that are its cue's own: not the live tree's, nor a live candidate's. */
  const cuesOwn = (graphic: string, cueId: string, figures: Record<string, string>) => {
    const p = page();
    const cue = p.cueById?.(cueId);
    const others = new Set([...Object.keys(p.boundFields(graphic)), ...(cue ? p.candidateFields(cue) : []), ...p.airedCandidateFields(graphic)]);
    return Object.fromEntries(Object.entries(figures).filter(([key]) => !others.has(typedFieldOf(key) ?? key)));
  };
  /** WHAT A PRESS KEEPS OF ANOTHER PAGE'S CORRECTION of a cue: its own fields, its typed values, and
   *  the look on air. Read from memory, so a Re-take waits for nothing (#3998). `note` says what was
   *  kept, or what was replaced since its save never came. */
  const keptOf = (graphic: string, cue: ShowCue) => {
    const held = corrections.held(graphic, cue.id);
    // What was counted on from the cue's own figure is newer for good, whether its save comes or not.
    const counted = Object.keys(cue.values ?? {}).flatMap((key) => {
      const figure = corrections.countedOn(graphic, cue.id, key);
      return figure !== null && openPresses(graphic, cue.id, key).length === 0 ? [[key, figure]] : [];
    });
    const parts = Object.entries(cuesOwn(graphic, cue.id, { ...Object.fromEntries(counted), ...held.kept }));
    const typed = parts.filter(([key]) => typedFieldOf(key) !== null);
    const values = Object.fromEntries(parts.filter(([key]) => key !== PLACE && key !== STYLE && typedFieldOf(key) === null));
    const airs = session.air.get().looks?.[graphic] ?? IDENTITY;
    const looked = PLACE in held.kept || STYLE in held.kept;
    return {
      values,
      /** This page's envelope, with the kept values over its own. */
      typed: (send: TypedSend): TypedSend => {
        if (send.status !== 'ok' || typed.length === 0) return send;
        const over = { ...send.typed.values };
        for (const [key, text] of typed) {
          const field = typedFieldOf(key)!;
          if (key !== typedKey(send.typed.schema, field)) continue;
          if (text === ABSENT) delete over[field];
          else put(over, field, JSON.parse(text));
        }
        return { ...send, typed: { ...send.typed, values: over } };
      },
      /** The look a press sends with these values: a corrected one as it is on air, else this
       *  page's. A preset is placed against a text's own box: with the text on air as it is, the
       *  look on air has that place, and with another, `place` asks an output to work it out (only
       *  a Take can). Null: this page's stands, and its own hint. */
      look: (own: AppliedAppearance | undefined, sends: { data: Record<string, string>; typed?: TypedValues }): { appearance: AppliedAppearance; place?: PlaceHint } | null => {
        if (parts.length === 0 || (!own && !looked)) return null;
        const air = session.air.get();
        const now = air.aired[graphic] ?? {};
        const asAired = sends.typed
          ? canonicalJson(sends.typed.values) === canonicalJson(air.typedAired?.[graphic]?.values ?? null)
          : Object.keys(sends.data).every((key) => sends.data[key] === now[key]);
        const { vars, fonts, logo } = (STYLE in held.kept ? airs : own) ?? IDENTITY;
        const style = { ...(vars ? { vars } : {}), ...(fonts ? { fonts } : {}), ...(logo ? { logo: { field: logo.field, src: logo.src } } : {}) };
        // Nothing the box is measured with changes, so the place on air is exact.
        const boxAsAired = asAired && styleKey({ v: 1, ...style }) === styleKey(airs);
        const placed = PLACE in held.kept || (boxAsAired && askedPlace(airs) === askedPlace(own)) ? airs : own;
        const { frame, from } = placed ?? IDENTITY;
        const { design: _design, ...hint } = from ?? {};
        return {
          appearance: { v: 1, ...(frame ? { frame } : {}), ...style, ...(from ? { from } : {}) },
          ...(from && !(boxAsAired && placed === airs) ? { place: hint as PlaceHint } : {}),
        };
      },
      /** These fields go as this page has them after all. */
      leave: (fields: readonly string[]) => {
        for (const field of fields) delete values[field];
      },
      note: (native: boolean): string | null =>
        (native ? Object.keys(values).length : typed.length) > 0 || looked ? correctionKeptNote(graphic) : held.lapsed ? correctionReplacedNote(graphic) : null,
    };
  };
  /** The figures another page moved by themselves: those a live button's event moves (a Goal, #4168),
   *  or a ± press, an update with only part of the cue's own values, and no look or typed data.
   *  Never a vote's, which a board press sends as that page holds them. */
  const movedAlone = (graphic: string, cueId: string, msg: { t: string }, figures: Record<string, string>): readonly string[] => {
    const keys = Object.keys(figures);
    const votes = page().voteFigures?.(graphic) ?? [];
    if (msg.t === 'event') {
      const moves = page().eventMoves?.(graphic, (msg as { event?: string }).event ?? '') ?? [];
      return keys.filter((key) => moves.includes(key) && !votes.includes(key));
    }
    const cue = page().cueById?.(cueId);
    if (msg.t !== 'update' || !cue || keys.some((key) => key.startsWith('#') || votes.includes(key))) return [];
    return Object.keys(cuesOwn(graphic, cueId, page().cueView(cue).values)).some((key) => !keys.includes(key)) ? keys : [];
  };
  /** Those of them that are one count: a number moved by an action, or by an update of that field only. Text
   *  that was put right alone, and a row's fields sent together, are not. */
  const countsOf = (msg: { t: string }, figures: Record<string, string>, alone: readonly string[]): readonly string[] =>
    msg.t === 'update' && Object.keys(figures).length > 1 ? [] : alone.filter((key) => NUMBER.test(figures[key].trim()));
  // `behind` marks this page's own Takes, Updates and Outs of a graphic as still out, all of which
  // the next live press there waits for too (`afterPress`): a press never overlaps one unless its own
  // fallback lets it go.
  const { own: applyOwn, unreplaced, behind } = rule;
  /** The newest press of this page that set declared figures ("New game"), for Undo. */
  let lastReset: Reset | null = null;
  /** This page's presses of the production data still out: the tree may or may not hold them yet. */
  const boundOut = new Set<{ presses: readonly BoundPress[]; landed: Promise<unknown> }>();
  const pressBound = (p: GraphicPage, presses: BoundPress[], limit?: AbortSignal): Promise<boolean> => {
    const landed = p.pressBound(presses, limit);
    const out = { presses, landed };
    const done = () => void boundOut.delete(out);
    boundOut.add(out);
    landed.then(done, done);
    return landed;
  };
  const waiting = createWaitingFigures();
  /** Per cue and field, the figure a press last wrote into the cue. */
  const pressWrote = new Map<string, string>();
  /** What a press reads of the cue's saved fields when it starts, and the fields still as they were
   *  when it is accepted: an edit saved meanwhile (a correction typed while the send was out) is
   *  newer preparation, which an accepted press never writes over. */
  const savedAt = (p: GraphicPage, cueId: string, keys: readonly string[]) => {
    // A field typed and not yet saved counts as its typed text: the press saves it after its send
    // (W1), so that save is the press's own, never an edit made while the send was out.
    const unsaved = p.unsavedValues?.(cueId);
    const before = Object.fromEntries(keys.map((key) => [key, unsaved && key in unsaved ? unsaved[key] : p.savedValues(cueId)?.[key]]));
    const restores = p.restores?.count() ?? 0;
    // A figure this page's own Undo put back meanwhile is no newer preparation either (#4592).
    const undone = (key: string, value: string | undefined) => {
      const put = p.restores?.since(restores, cueId, key);
      return !!put && put.value === value;
    };
    return (figures: Record<string, string>) => {
      const now = p.savedValues(cueId);
      const kept = Object.fromEntries(Object.entries(figures).filter(([key]) => now?.[key] === before[key] || now?.[key] === pressWrote.get(`${cueId}:${key}`) || undone(key, now?.[key])));
      for (const [key, figure] of Object.entries(kept)) pressWrote.set(`${cueId}:${key}`, figure);
      return kept;
    };
  };

  /**
   * W1 (live-publishing spec S1): A TAKE NEVER WAITS ON THE PAGE'S OWN WORK. Its values come from
   * memory (`cueView`: the draft over the newest record) and the draft's save and the history
   * group's close start once the send is answered, whatever it came to. A save that fails reports
   * itself through the save state and never holds or aborts a press. A cue whose typed OGraf data
   * is the source still waits for its save first (`typedFirst`): its values are read from the stored
   * record (`typedFor`), not from memory.
   */
  const saveAfter = (p: GraphicPage): Promise<unknown> => p.flush().catch(() => undefined);
  /** A press's accepted figure is written into its cue once the press's own save has landed (the
   *  order the save before the send gave it), never inside the press order: the next press on the
   *  graphic waits for this one's send (`afterPress`), not for its save. Nothing is written after
   *  the session's end. */
  /** Per graphic, how many sends that set its look or take it off have left this page
   *  (`placeTaken`'s `latest`): a hinted Take's measurement stands only while none followed it. */
  const looksSent = new Map<string, number>();
  const lookStands = (graphic: string) => {
    const mark = looksSent.get(graphic);
    return () => looksSent.get(graphic) === mark;
  };
  /** THE NEWEST OUT OF EACH GRAPHIC, by when it was pressed (#4878, evidence/fix-4878.md): a Take that
   *  waited is not sent over an Out pressed after it (`takeSent`). `cues`: Outs made for one cue. `heard`:
   *  another screen's, by when it was heard. An Out nobody pressed is not in here (T5). */
  const outs = { all: 0, graphics: new Map<string, number>(), cues: new Map<string, number>(), heard: new Map<string, number>() };
  /** Keep the newest press's number: presses are marked as they get their turn, not always in order. */
  const newest = (map: Map<string, number>, key: string, press = 0) => map.set(key, Math.max(press, map.get(key) ?? 0));
  const outPressed = (press: number | undefined, graphic: string) => newest(outs.graphics, graphic, press);
  /** Per graphic, how many sends of this page touched it (`sendsOf`). */
  const sendsOf = new Map<string, number>();
  const flying = new Map<string, number>();
  const fly = (graphics: ReadonlySet<string>, by: 1 | -1) => graphics.forEach((g) => flying.set(g, (flying.get(g) ?? 0) + by));
  const writeAfter = (saved: Promise<unknown> | undefined, write: () => void): Promise<void> =>
    (saved ?? Promise.resolve()).then(() => {
      if (session.alive()) write();
    });
  /** A press from its send until its figure is in the cue, or is not to be: an Undo of the rundown
   *  waits for it. `run` hands `writes` the write that comes after it. */
  /** Per graphic, the figures of answered presses still on their way into the cue (`count` waits for them). */
  const lateWrites = new Map<string, Set<Promise<void>>>();
  const lateWrite = (graphic: string, write: Promise<void>) => {
    const all = lateWrites.get(graphic) ?? new Set();
    lateWrites.set(graphic, all.add(write));
    const written = () => void all.delete(write);
    write.then(written, written);
  };
  /** Figures pressed on air with no answer, which are not in the cue: one for each press and field. Heard later, it goes there,
   *  after the press's own save (`saved`) as an answered one does. */
  interface Doubt { graphic: string; cueId: string; stamp: number; key: string; figure: string; was: string | undefined; from: string; saved: Promise<unknown> | undefined; write: (figures: Record<string, string>) => void }
  const doubts = new Set<Doubt>();
  /** The press each command of this page was sent with, by its id, and the presses whose own row came back. */
  const pressOfOid = new Map<string, number>();
  const heardPresses = new Set<number>();
  /** The newest press that a cue's figure is known from. */
  const knownFrom = new Map<string, number>();
  const figureAt = (graphic: string, cueId: string, key: string) => JSON.stringify([graphic, cueId, key]);
  /** A figure is known from this press on: what an older one came to says nothing any more. */
  const cleared = (graphic: string, cueId: string, keys: readonly string[], stamp = Infinity) => {
    if (stamp !== Infinity) for (const key of keys) newest(knownFrom, figureAt(graphic, cueId, key), stamp);
    for (const d of doubts) if (d.graphic === graphic && d.cueId === cueId && keys.includes(d.key) && d.stamp <= stamp) doubts.delete(d);
  };
  /** A figure whose row was heard goes into the cue after the press's own save, unless a newer press is known by then. */
  const writeHeard = ({ graphic, cueId, stamp, saved, write }: Omit<Doubt, 'key' | 'figure' | 'was' | 'from'>, figures: Record<string, string>, from: Record<string, string>) => {
    const written = writeAfter(saved, () => write(Object.fromEntries(Object.entries(figures).filter(([key]) => (knownFrom.get(figureAt(graphic, cueId, key)) ?? 0) <= stamp))));
    lateWrite(graphic, written);
    pressIsOut(graphic, { written, cueId, from, figures, stamp, landed: true });
  };
  /** A press on air that failed: true when its own row is here already, so it landed and its figures are written. */
  const doubted = (p: GraphicPage, sent: Sent, { figures, from, ...press }: { graphic: string; cueId: string; stamp: number; figures: Record<string, string>; from: Record<string, string>; saved: Doubt['saved']; write: Doubt['write'] }): boolean => {
    if (sent.ok || sent.stale || !(sent.uncertain || sent.mayHaveLanded)) return false;
    if (heardPresses.has(press.stamp)) {
      cleared(press.graphic, press.cueId, Object.keys(figures), press.stamp);
      writeHeard(press, figures, from);
      return true;
    }
    const now = p.savedValues(press.cueId);
    for (const [key, figure] of Object.entries(figures)) doubts.add({ ...press, key, figure, was: now?.[key], from: from[key] ?? figure });
    return false;
  };
  /** This page's own rows, before anything reads them: a press in doubt did land, so its cue follows. */
  const settleDoubts = (items: readonly { msg: unknown }[]) => {
    for (const { msg } of items) {
      const oid = (msg as { oid?: unknown }).oid;
      const stamp = typeof oid === 'string' ? pressOfOid.get(oid) : undefined;
      if (stamp === undefined) continue;
      heardPresses.add(stamp);
      waiting.heard(stamp);
      for (const old of heardPresses) if (heardPresses.size > 1024) heardPresses.delete(old);
      for (const d of [...doubts].filter((x) => x.stamp === stamp)) {
        cleared(d.graphic, d.cueId, [d.key], stamp);
        writeHeard(d, { [d.key]: d.figure }, { [d.key]: d.from });
      }
    }
  };
  /** Whether a press with no answer leaves this figure in doubt, with no newer press or edit since. */
  const inDoubt = (p: GraphicPage, graphic: string, cueId: string, key: string) => {
    const now = p.savedValues(cueId)?.[key];
    return [...doubts].some((d) => d.graphic === graphic && d.cueId === cueId && d.key === key && key in unreplaced(graphic, { [key]: d.figure }, d.stamp) && (now === d.was || now === pressWrote.get(`${cueId}:${key}`)));
  };
  /** Per graphic, this page's live presses whose figures are not in the cue yet: what an Update waits for. An Undo
   *  of a reset is one from its second turn on: before it, each would wait for the other. */
  const pressesOut = new Map<string, Set<PressOut>>();
  /** `from`: what the cue held when the run of open presses this one belongs to began (`runFrom`), and `figures` what the
   *  press makes of them, known once it is counted. `landed`: it was answered, so only the cue waits for the figure. */
  interface PressOut { written: Promise<void>; cueId: string; from: Readonly<Record<string, string>>; figures: Readonly<Record<string, string>>; stamp: number; landed?: boolean }
  const pressIsOut = (graphic: string, out: PressOut) => {
    const all = pressesOut.get(graphic) ?? new Set();
    pressesOut.set(graphic, all.add(out));
    const gone = () => void all.delete(out);
    out.written.then(gone, gone);
  };
  /** What a press tells while it is out: its late write into the cue once it landed, and what it counted. */
  interface PressTells { writes: (write: Promise<void>) => void; counted: (press: Pick<PressOut, 'cueId' | 'from' | 'figures' | 'stamp'>) => void }
  const untilWritten = async <T>(p: GraphicPage, graphic: string, run: (tells: PressTells) => Promise<T>, holdsUpdate = true): Promise<T> => {
    const undone = p.pressOut?.();
    let settled = () => {};
    const out: PressOut = { written: new Promise<void>((resolve) => { settled = resolve; }), cueId: '', from: {}, figures: {}, stamp: 0 };
    if (holdsUpdate) pressIsOut(graphic, out);
    const done = () => {
      settled();
      undone?.();
    };
    let write: Promise<void> | undefined;
    try {
      return await run({
        writes: (later) => {
          write = later;
          out.landed = true;
          lateWrite(graphic, later);
        },
        counted: (press) => void Object.assign(out, press),
      });
    } finally {
      if (write) write.then(done, done);
      else done();
    }
  };
  /** The figures of these that an Update must leave as they are on air (#5445): a press that moved one got no answer, or
   *  its figure is not in the cue yet, and the cue still holds what the press counted from. What the operator put in the
   *  cue on purpose differs from that, and goes. `said`: only those whose press is not known to have landed. */
  const figuresUnsure = (graphic: string, cueId: string, data: Readonly<Record<string, string>>, said = false): string[] => {
    const staged = stagedOf(page(), graphic, cueId);
    return Object.keys(data).filter((key) => !staged.includes(key) && openPresses(graphic, cueId, key).some((press) => !(said && press.landed()) && isBehind(cueId, key, data[key], press)));
  };
  /** Whether the cue's figure is the one from before this press: nobody put another in since, only presses did. */
  const isBehind = (cueId: string, key: string, figure: string | undefined, press: { from: string; figure: string; stamp?: number }) =>
    figure !== press.figure && !countedOn(cueId, key, figure, press.stamp) && (figure === press.from || (figure !== undefined && figure === pressWrote.get(`${cueId}:${key}`)));
  /** Whether the figure waits for an Update, counted on from this press knowingly. */
  const countedOn = (cueId: string, key: string, figure: string | undefined, stamp = Infinity) => {
    const w = waiting.of(cueId, key);
    return w !== undefined && w.figure === figure && w.after >= stamp;
  };
  /** The newest press of it to air that it was not counted from, where that has no answer or is not saved yet. */
  const newerPress = (w: WaitingFigure) => newestOf(openPresses(w.graphic, w.cueId, w.key).filter((open) => open.stamp > w.after));
  const airsNow = (w: WaitingFigure) => newerPress(w)?.figure ?? baseOf(w.graphic, w.key, undefined);
  /** What is on air in place of the figure that a waiting one was counted from: a point, a reset or a correction made
   *  since, also one of this page with no answer yet (waiting-rules.md S5). Null where nothing is. */
  const movedSince = (w: WaitingFigure): string | null => {
    // A chosen row that waits is of another team or name: what airs is no newer figure of it (list-rules.md L2).
    if (holding(w.graphic) !== w.cueId || stagedOf(page(), w.graphic, w.cueId).includes(w.key)) return null;
    const press = newerPress(w);
    const airs = airsNow(w);
    return airs === undefined || airs === w.figure || (!press && w.from.has(airs)) ? null : airs;
  };
  /** A press on air made the very figure that waited: that one goes, and is told. */
  const replacedOnAir = (w: WaitingFigure, note: string) => {
    waiting.over(w.cueId, [w.key]);
    sender().note(note);
  };
  /** The waiting figures of this cue, among these values. */
  const waitingIn = (cueId: string, values: Readonly<Record<string, string>>) => waiting.inCue(cueId).filter((w) => values[w.key] === w.figure);
  /** What an Update of these values leaves behind and asks about: a waiting figure over a newer one on air, and one
   *  whose newest press did not count or is not done. */
  const waitsApart = (graphic: string, cueId: string, values: Readonly<Record<string, string>>) => {
    const overtaken = new Map(waitingIn(cueId, values).flatMap((w) => { const airs = movedSince(w); return airs === null ? [] : [[w.key, { ...w, airs }] as const]; }));
    const uncounted = Object.keys(values).filter((key) => !overtaken.has(key) && (waiting.missed.has(cueId, key) || countsOut.has(waitingAt(cueId, key))) && values[key] !== baseOf(graphic, key, undefined));
    return { overtaken, uncounted };
  };
  /** Whether another page put a newer row on air than this cue holds, whose save is not read here yet. */
  const rowUnread = (graphic: string, cueId: string, key: string): boolean => {
    const row = stagedOf(page(), graphic, cueId);
    return row.includes(key) && Object.entries(corrections.held(graphic, cueId).kept).some(([field, text]) => row.includes(field) && !NUMBER.test(text.trim()));
  };
  const nameOfField = (p: GraphicPage, graphic: string, key: string) => p.fieldLabel?.(graphic, key) ?? key;
  /** What the cue holds under a press that counts from these: with an open press before it, what that one found there,
   *  unless another figure was put in the cue since. With none a new run begins, and what a press once wrote is history. */
  const runFrom = (p: GraphicPage, graphic: string, cueId: string, counts: Readonly<Record<string, string>>): Record<string, string> => {
    const cue = p.cueById?.(cueId);
    const now = cue ? p.cueView(cue).values : p.savedValues(cueId);
    return Object.fromEntries(Object.entries(counts).map(([key, figure]) => {
      const last = newestOf(openPresses(graphic, cueId, key));
      if (!last) pressWrote.delete(`${cueId}:${key}`);
      return [key, last && isBehind(cueId, key, now?.[key], last) ? last.from : figure];
    }));
  };
  const newestOf = <T extends { stamp: number }>(presses: readonly T[]) => presses.reduce<T | null>((last, press) => (last && last.stamp > press.stamp ? last : press), null);
  /** The live presses that changed this figure while the cue does not hold it yet: still out, or ended without an answer. */
  const openPresses = (graphic: string, cueId: string, key: string) =>
    [
      ...[...(pressesOut.get(graphic) ?? [])].filter((out) => out.cueId === cueId && key in out.from).map((out) => ({ from: out.from[key], figure: out.figures[key], stamp: out.stamp, landed: () => out.landed === true })),
      ...[...doubts].filter((d) => d.graphic === graphic && d.cueId === cueId && d.key === key).map((d) => ({ from: d.from, figure: d.figure, stamp: d.stamp, landed: () => false })),
    ].filter((press) => !settledSince(graphic, cueId, key, press.stamp));
  /** What these values of the cue become with its open presses counted (#5452), for a send that carries the whole set: a
   *  press is an exact figure, so it counts once whatever its own command came to. What the operator put in the cue on
   *  purpose stands, as for an Update, and so do another page's correction (`kept`), a source's value and the next row
   *  of a list, which no press of the row on air is for. `note`: which of them are not confirmed. */
  const asPressed = (p: GraphicPage, graphic: string, cueId: string, values: Readonly<Record<string, string>>, kept: Readonly<Record<string, string>> = {}) => {
    const staged = stagedOf(p, graphic, cueId);
    const counted = Object.keys(cuesOwn(graphic, cueId, values)).flatMap((key) => {
      const last = key in kept || staged.includes(key) ? null : newestOf(openPresses(graphic, cueId, key));
      return last && isBehind(cueId, key, values[key], last) ? [{ key, ...last }] : [];
    });
    return {
      values: Object.fromEntries(counted.map(({ key, figure }) => [key, figure])),
      /** `but`: fields that went out otherwise after all. */
      note: (but: readonly string[] = []) => {
        const unsure = counted.filter((press) => !press.landed() && !but.includes(press.key));
        return unsure.length === 0 ? '' : `${io.nameList(unsure.map(({ key, figure }) => `${p.fieldLabel?.(graphic, key) ?? key} went out as ${figure || 'empty'}`))}: the last press was not confirmed.`;
      },
    };
  };
  /** A landed send carried the figure an open press made: the cue has it too, unless somebody changed it there. Until it
   *  is written the send is the press the cue is behind. */
  const countedBy = (graphic: string, cueId: string, sent: Readonly<Record<string, string>>, stamp: number) => {
    const p = page();
    const counted = Object.keys(ofItsRow(p, graphic, cueId)(cuesOwn(graphic, cueId, sent))).flatMap((key) => {
      const press = newestOf(openPresses(graphic, cueId, key).filter((open) => open.stamp < stamp && open.figure === sent[key]));
      return press ? [{ key, from: press.from, figure: press.figure }] : [];
    });
    if (counted.length === 0) return;
    const ofRow = ofItsRow(p, graphic, cueId);
    const written = writeAfter(saveAfter(p), () => {
      const now = p.savedValues(cueId);
      const write = ofRow(Object.fromEntries(counted.filter((press) => isBehind(cueId, press.key, now?.[press.key], press) && !settledSince(graphic, cueId, press.key, stamp)).map(({ key, figure }) => [key, figure])));
      if (Object.keys(write).length === 0) return;
      for (const [key, figure] of Object.entries(write)) pressWrote.set(`${cueId}:${key}`, figure);
      p.writeLive(cueId, write);
    });
    lateWrite(graphic, written);
    const by = (part: 'from' | 'figure') => Object.fromEntries(counted.map((press) => [press.key, press[part]]));
    pressIsOut(graphic, { written, cueId, from: by('from'), figures: by('figure'), stamp, landed: true });
  };
  /** Whether a newer send of the figure landed, which may be before the older press ends without an answer. */
  const settledSince = (graphic: string, cueId: string, key: string, stamp: number) => (knownFrom.get(figureAt(graphic, cueId, key)) ?? 0) > stamp;
  /** Per cue, what an Update would have sent with the figures it left alone, once it said so: the same one pressed again
   *  sends them. Another text, or a newer press without an answer, asks again. */
  const figuresLeft = new Map<string, { what: string; at: number }>();
  /** Per cue, the rows that a press asked about, or that a person said yes to before it (#5473), by list. */
  const rowsAsked = new Map<string, { rows: ReadonlyMap<string, { holds: string; airs: string | null }>; from: number; until: number }>();
  const askRows = (cueId: string, rows: readonly (RowPress & { list: string })[], from: number) =>
    void rowsAsked.set(cueId, { rows: new Map(rows.map(({ list, holds, airs }) => [list, { holds: holds.id, airs: airs?.id ?? null }])), from, until: io.now() + ASK_MS });
  interface RowStands {
    /** Nothing is sent, and the same press again sends the cue's rows whole. */
    note?: string;
    /** The fields that go as the cue has them, or stay as they are on air. */
    whole?: string[];
    stays?: string[];
    /** What to say of a Take that did not ask. */
    said?: string;
  }
  /** HALF A ROW IS NEVER SENT (list-rules.md L11): a press keeps what another page just put on air (`keptOf`), and
   *  where that is another row of a table, this cue's own fields would go beside it. Judged by what would go, as it
   *  goes. `whole`: a press that never stops to ask. `nobody`: one that nobody made, which leaves a cue that is up. */
  const rowStands = (p: GraphicPage, cue: ShowCue, graphic: string, own: Record<string, string>, sends: Record<string, string>, by: { kind: 'press' | 'whole' | 'nobody'; at: number; again: string; agent?: true }, look = false): RowStands | null => {
    if (!p.rowPress) return null;
    const live = onLayer(graphic) === cue.id;
    const held = corrections.held(graphic, cue.id).kept;
    const airs = live ? (session.air.get().aired[graphic] ?? {})
      : Object.fromEntries(Object.keys(own).flatMap((key) => { const last = held[key] ?? corrections.lastAired(cue.id, key); return last === undefined ? [] : [[key, last]]; }));
    const rows = p.rowPress(cue, own, sends, airs);
    const halves = rows.filter((row) => row.half);
    const asked = by.kind === 'press' && !by.agent ? rowsAsked.get(cue.id) : undefined;
    const answers = asked && by.at <= asked.until ? asked : undefined;
    if (asked && !look) rowsAsked.delete(cue.id);
    const names = (of: readonly (RowPress['airs'])[]) => [...new Set(of.flatMap((row) => row?.name ?? []))];
    const [holds, shows] = [names(halves.map((row) => row.holds)), names(halves.map((row) => row.airs))];
    const fields = [...new Set(halves.flatMap((row) => row.fields))];
    const other = rows.filter((row) => answers?.rows.has(row.list) && answers.rows.get(row.list)!.holds !== row.holds.id);
    if (other.length > 0) return { note: rowChangedNote(cue.label, io.nameList(names(other.map((row) => row.holds))), by.again) };
    if (halves.length === 0) return null;
    if (by.kind === 'nobody' && live) return { stays: fields };
    if (by.kind !== 'press' || !live) return { whole: fields, said: ownRowNote(cue.label, io.nameList(holds), io.nameList(shows)) };
    if (by.agent) return { note: AGENT_HALF_ROW };
    const yes = !!answers && by.at >= answers.from && halves.every(({ list, airs: now }) => answers.rows.get(list)?.airs === now?.id);
    if (yes) return { whole: fields };
    if (!look) askRows(cue.id, halves, io.now() + AGAIN_MS);
    return { note: halfRowNote(cue.label, io.nameList(holds), io.nameList(shows), shows.length > 1, by.again) };
  };
  /** What the cue sends by itself, with nothing of another page kept. */
  const ownOf = (p: GraphicPage, cue: ShowCue, graphic: string, selection: SelectionTake): Record<string, string> => {
    const own = { ...sendData(p, cue, graphic, selection, { status: 'none' }).data };
    for (const field of p.unreadFor?.(cue, graphic)?.fields ?? []) delete own[field];
    return own;
  };
  const rowMeant: GraphicVerbs['rowMeant'] = (cue) => {
    const p = page();
    const graphic = p.graphicOf(cue);
    const selection = graphic ? p.selectionFor(cue, graphic) : null;
    if (!graphic || !selection || selection.status === 'refused') return;
    const own = ownOf(p, cue, graphic, selection);
    askRows(cue.id, p.rowPress?.(cue, own, own, session.air.get().aired[graphic] ?? {}) ?? [], -Infinity);
  };
  const rowAsks: GraphicVerbs['rowAsks'] = (cue) => {
    const p = page();
    const graphic = p.graphicOf(cue);
    const selection = graphic ? p.selectionFor(cue, graphic) : null;
    if (!graphic || !selection || selection.status === 'refused' || onLayer(graphic) !== cue.id) return false;
    const { data } = sendData(p, cue, graphic, selection, { status: 'none' }, keptOf(graphic, cue).values);
    const { overtaken, uncounted } = waitsApart(graphic, cue.id, data);
    for (const field of [...(p.unreadFor?.(cue, graphic)?.fields ?? []), ...overtaken.keys(), ...uncounted, ...figuresUnsure(graphic, cue.id, data)]) delete data[field];
    return !!rowStands(p, cue, graphic, ownOf(p, cue, graphic, selection), data, { kind: 'press', at: io.now(), again: '' }, true)?.note;
  };
  const typedFirst = (p: GraphicPage, cue: ShowCue | null) => (cue?.typed !== undefined ? p.flush() : undefined);

  /** Move the live marker for these graphics (a no-op once the session ended). */
  const mark = (graphics: readonly string[], cueId: string | null) =>
    applyOwn(graphics, () => session.apply((parts) => ({ ...parts, air: moveLiveCue(parts.air, (m: LiveCueMap) => graphics.reduce((acc, g) => withLiveCue(acc, g, cueId), m), cueId ? graphics : undefined) })));

  // ── THE MARKER'S PRESSES (#1696). Every Take and Out leaves through the one sender with a cue
  // marker, so the sender numbers them at the press and writes the marker from their answers:
  // a press that overtook another and then failed leaves the earlier one's cue, a failed press
  // gives back what stood before it, and a late older answer never marks over a newer one. ──
  // Unpublished, the one sender is this page: its answers come in press order.
  const sendsOrdered = () => {
    const slug = sender().published;
    return !slug || io.sendsInOrder?.(slug) !== false;
  };
  const markers = createMarkerSender({
    live: () => session.air.get().liveCue,
    mark: (graphic, cue) => mark([graphic], cue),
    ordered: sendsOrdered,
    catchingUp: () => bootCatchingUp(session),
    mintOid: io.mintOid,
  });
  /** Per marker id, what a Take that got no answer does when its row is heard (`heard`). */
  const lateTakes = new Map<string, () => void>();
  /** The parts one update sets of a cue, with the typed fields it leaves out that the cue or air
   *  has: a value cleared on purpose is a change too. */
  const partsOn = (graphic: string, cueId: string, parts: Record<string, string>): Record<string, string> => {
    const schemas = new Set(Object.keys(parts).filter((key) => typedFieldOf(key) !== null).map((key) => key.slice(0, key.indexOf(' ', 7) + 1)));
    if (schemas.size === 0) return parts;
    const known = { ...typedParts(typedValuesOf(page().cueById?.(cueId)?.typed)), ...typedParts(session.air.get().typedAired?.[graphic] ?? null) };
    return { ...Object.fromEntries(Object.keys(known).filter((key) => schemas.has(key.slice(0, key.indexOf(' ', 7) + 1))).map((key) => [key, ABSENT])), ...parts };
  };
  /** Per graphic, what another page's last update sent, until its Take's own marker follows. */
  const lastUpdates = new Map<string, Record<string, string>>();
  const heard = <T extends { graphic: string; msg: { t: string } }>(items: readonly T[], applied?: (msg: unknown) => boolean): T[] => {
    // Before any of them: the page applies them all after this returns; what they take past is
    // the rule's (livePress.ts `hear`), and what they leave on air's record is booked as accounted
    // only once the markers below have moved.
    const commit = rule.hear(items, applied);
    // Another screen's press, never one already applied here (this page's own were folded as sent).
    const others = items.filter((item) => !applied?.(item.msg));
    trackSteps(others);
    const foreign = others.filter((item) => !io.sentHere?.(item.msg));
    countMoves(foreign);
    // Rows a reloaded page still catches up on may be older than its presses. A stop that only ends a
    // waiting folder took nothing off (T6).
    if (!bootCatchingUp(session)) for (const { graphic, msg } of foreign) if (msg.t === 'stop' && !(msg as { ends?: { idle?: boolean } }).ends?.idle) outs.heard.set(graphic, pressed());
    if (!bootCatchingUp(session)) for (const { graphic, msg } of foreign) if (msg.t === 'cue' && (msg as { cue?: string | null }).cue) takenElsewhere.set(graphic, (takenElsewhere.get(graphic) ?? 0) + 1);
    for (const { graphic, msg } of items) {
      const mark = msg.t === 'update' ? readVoteMark((msg as { vote?: unknown }).vote) : null;
      if (mark) heardVote(graphic, mark);
    }
    for (const item of others) {
      const { graphic, msg } = item;
      const own = !foreign.includes(item);
      const out = followsOut.get(graphic);
      const said = out && figuresOf(msg);
      if (said && Object.entries(out.data).some(([key, value]) => said[key] !== undefined && said[key] !== value)) out.replaced = true;
      const airing = session.air.get().liveCue[graphic];
      if (msg.t === 'cue') {
        // The log hands a Take over row by row: what its update sent belongs to the cue named now.
        const { cue } = msg as { cue?: string | null };
        const parts = lastUpdates.get(graphic);
        lastUpdates.delete(graphic);
        if (cue && cue !== airing && parts) corrections.heard(graphic, cue, cuesOwn(graphic, cue, partsOn(graphic, cue, parts)), [], own ? null : []);
        continue;
      }
      const parts = partsOf(msg);
      if (Object.keys(parts).length === 0 || (msg as { vote?: unknown }).vote !== undefined) continue;
      if (msg.t === 'update') lastUpdates.set(graphic, parts);
      const named = others.find((item) => item.graphic === graphic && item.msg.t === 'cue')?.msg as { cue?: string | null } | undefined;
      if (airing && (!named || named.cue === airing)) {
        const alone = movedAlone(graphic, airing, msg, parts);
        const counted = own ? null : countsOf(msg, parts, alone);
        corrections.heard(graphic, airing, cuesOwn(graphic, airing, partsOn(graphic, airing, parts)), alone, counted);
        // The figure that waits is on air: sent from another page, or a point of another page that made the same one.
        for (const w of waiting.inCue(airing)) if (parts[w.key] === w.figure && (!own || w.unsure !== undefined)) {
          // Another page's Update of this one field reads the same as its point.
          if (counted?.includes(w.key)) replacedOnAir(w, `${nameOfField(page(), graphic, w.key)} is ${w.figure} on air now. Check that your point is in it.`);
          else waiting.over(airing, [w.key]);
        }
      }
    }
    settleDoubts(items);
    // A Take that got no answer and is heard now committed after all: its live candidate is the
    // one on air, so the layer follows it again (#1714).
    for (const m of markers.heardOwn(items)) {
      lateTakes.get(m.oid)?.();
      lateTakes.delete(m.oid);
    }
    commit();
    // This sender's own markers are the sender's to write (markerSender.ts `heardOwn`).
    const rest = markers.withoutOwn(items, applied, (graphic, cue) => {
      // A row heard, not a move with no row: the figures of its Take are what take entries past.
      rule.heardCue(graphic, cue);
    });
    return rest;
  };

  // ── THE INSTANCE A LIVE PRESS ACTS ON (pinned-live-controls F1). ──
  /** The cue the layer holds once this page's presses out there land: the newest marker press of
   *  this page still out on it, else the live marker as the session holds it now. */
  const onLayer = markers.onLayer;
  const isUp = (graphic: string): boolean => !!session.air.get().liveCue[graphic] || !!onLayer(graphic);
  /** The cue a live press may act on now: the one the live marker names, while no press of this
   *  page still out names another; false while they disagree. */
  const holding = (graphic: string): string | null | false => {
    const at = onLayer(graphic);
    return at === (session.air.get().liveCue[graphic] ?? null) ? at : false;
  };
  /** Capture the cue a live press acts on: the one its selection drew (null when it drew none), or
   *  false when the layer already holds another. `named` is the cue a press names when its
   *  selection could draw none (a panel key on a layer airing a cue this page does not hold): it is
   *  held to that cue the same way. `still` asks again after a wait and says why once. */
  const instance = (s: VerbSender, graphic: string, drawn: ShowCue | null, named?: string) =>
    rule.instance(graphic, drawn?.id, named, () => s.note(changedNote(graphic)));
  /** What an unbound field counts from: the newest entry of the ledger, by press, that carries it,
   *  while it is out, or once landed until air's record took it past; else what air was last sent,
   *  else `fallback`.
   *  Never the cue as typed, so a correction staged in PREP is not a base until Update airs it. */
  const baseOf = rule.base;

  // ── The one sender. ONE place a verb's commands go somewhere: the wire when published, the local
  // PROGRAM monitor always, so the two can never drift into two behaviours. ──
  /** `moved`: the figures a live event or a ± press moves on its graphic; an event's payload may not carry them. */
  /** `stillSending`: called when a batch of the send is still going as the old 4 s window ends. */
  /** `pressedAt`: when the press was made, for a verb that waited before sending (`takeSent`). */
  /** `late`: a marker of this send that got no answer, on that graphic, was heard committed.
   *  `first`: the send's first batches, whose markers and caller do not wait for the rest of it. */
  const sendWith = async (
    p: VerbSender,
    batches: ControlSendItem[][],
    label: string,
    allOut = false,
    moved?: Record<string, string>,
    stillSending?: () => void,
    pressedAt?: number,
    late?: (graphic: string) => void,
    first?: { batches: number; landed: (sent: VerbSent) => void },
  ): Promise<Sent> => {
    // Never what takes something off, which a folder's Out and All out also do through the Bridge.
    const notHere = !p.published && !allOut && !batches.flat().every(({ msg }) => msg.t === 'stop' || (msg.t === 'cue' && !msg.cue)) ? p.notHere?.() : null;
    if (notHere) return { ok: false, note: notHere };
    // This send's place among this page's presses: its debt and its landing are judged by it.
    const order = (sendOrder += 1);
    for (const graphic of new Set(batches.flat().map((item) => item.graphic))) sendsOf.set(graphic, (sendsOf.get(graphic) ?? 0) + 1);
    p.sent?.([...new Set(batches.flat().map((item) => item.graphic))]);
    trackSteps(batches.flat());
    if (!p.limit) countMoves(batches.flat());
    // The record of the production this press was made in: a press still ending after its
    // production closed books nothing into the next one's (#2655).
    const debts = p.debts();
    const ownDebts = () => (session.alive() ? debts : null);
    const stamp = rule.stamp();
    // Counted as the send leaves, so a send pressed later always counts after this one.
    const looked = new Set(batches.flat().filter((item) => item.msg.t === 'stop' || (item.msg.t === 'update' && item.msg.appearance !== undefined)).map((item) => item.graphic));
    for (const graphic of looked) looksSent.set(graphic, (looksSent.get(graphic) ?? 0) + 1);
    // Nothing more goes for a closed production (§4.1 R3), except All out's clear: the panic control
    // pressed before the end still takes off what it named, since a clear can air nothing stale.
    if (!allOut && !session.alive()) return { ok: false, note: ENDED_NOTE };
    // Into the ledger, one entry per batch and graphic that carries figures, pending until the
    // answer: what a Take, an Update or a Snap sends counts as a press's figure does.
    const entries = batches.flatMap((batch, index) =>
      [...new Set(batch.map((item) => item.graphic))].flatMap((graphic) => {
        const items = batch.filter((item) => item.graphic === graphic);
        const figures: Record<string, string> = Object.assign({}, ...items.map((item) => figuresOf(item.msg) ?? {}), moved ?? {});
        const parts: Record<string, string> = Object.assign({}, ...items.map((item) => partsOf(item.msg)), moved ?? {});
        if (Object.keys(parts).length === 0) return [];
        const marker = items.find((item) => item.msg.t === 'cue')?.msg as { cue?: string | null } | undefined;
        const cueId = marker ? marker.cue : session.air.get().liveCue[graphic];
        const vote = items.some((item) => (item.msg as { vote?: unknown }).vote !== undefined);
        const unsent = cueId && !vote ? corrections.sent(graphic, cueId, partsOn(graphic, cueId, parts), moved) : () => {};
        return [{ graphic, cueId, parts, batch: index, unsent, entry: Object.keys(figures).length > 0 ? rule.book(graphic, stamp, figures) : null }];
      }),
    );
    /** Settle them with what the send came to: `reached` says whether a batch's commands for a
     *  graphic reached the output (each batch lands or fails on its own). */
    const settle = (reached: (graphic: string, batch: number) => boolean) => {
      for (const { graphic, cueId, parts, batch, entry, unsent } of entries) {
        if (entry) rule.settle(graphic, entry, reached(graphic, batch));
        if (!reached(graphic, batch)) unsent();
        // Air has these figures from this send, whatever an older press with no answer came to.
        else if (cueId) {
          page().cueAired?.(cueId, parts);
          const row = stagedOf(page(), graphic, cueId);
          for (const w of waiting.inCue(cueId)) {
            // A press for the row on air is of no figure of the next one.
            if (moved && row.includes(w.key)) continue;
            // The cue has the press's figure only once that is saved: until then a waiting one of another value is guarded.
            if (moved && w.key in moved && moved[w.key] !== w.figure) waiting.replaced(w);
            else if (moved && w.key in moved) replacedOnAir(w, notSentNote(nameOfField(page(), graphic, w.key), w.figure, w.figure));
            else if (parts[w.key] === w.figure) waiting.over(cueId, [w.key]);
          }
          waiting.missed.over(cueId, Object.keys(parts));
          countedBy(graphic, cueId, parts, stamp);
          cleared(graphic, cueId, Object.keys(parts), stamp);
        }
      }
      // An Out that reached the output took the graphic off: nothing pressed before it is a base.
      batches.forEach((batch, index) => {
        for (const item of batch) {
          if (item.msg.t !== 'stop' || !reached(item.graphic, index)) continue;
          rule.stopped(item.graphic, stamp);
          page().tookOff?.(item.graphic, p.press ?? 0);
        }
      });
    };
    if (!p.published) {
      // Not published: the verbs still drive the local PROGRAM monitor, which is what makes the
      // whole surface usable (and provable) offline. Nothing leaves the machine.
      const local = markers.stamp(batches);
      for (const batch of local.batches) applyOwn([...new Set(batch.map((item) => item.graphic))], () => p.here(batch));
      p.logSent(local.batches.flat());
      markers.press(local.pressed);
      // PROGRAM's word on the showing before says nothing of this one (./selfClear.ts); no row to wait for.
      session.apply((parts) => ({ ...parts, air: local.pressed.reduce((air, m) => markerKnown(air, m.graphic, null), parts.air) }));
      markers.answer(local.pressed, () => true);
      settle(() => true);
      return { ok: true as const, skipped: [], superseded: [], pressedAgain: [] };
    }
    // A TIMED CUE'S TAKE MARKER carries what it arms, so every page following the log arms the same
    // countdown from the Take's own row (control/cueArmWire.ts). Every Take leaves here, whichever
    // control pressed it, so this is the one place that adds it. A throw before the send (a timed
    // cue's spec) leaves nothing pending in the ledger.
    let stamped: ControlSendItem[][];
    let pressed: MarkerSent[];
    let marked: ControlSendItem[][];
    try {
      ({ batches: stamped, pressed } = markers.stamp(batches));
      marked = stamped.map((batch) =>
        batch.map((item) => {
          // A figure's command, or a stop, goes with this page's id, so its row heard back is known
          // for this press's own (`heard`), never read as another screen's correction.
          if ((figuresOf(item.msg) || item.msg.t === 'stop') && !oidOf(item.msg)) {
            const oid = mintOid();
            rule.mine(oid, item.graphic, stamp);
            pressOfOid.set(oid, stamp);
            for (const old of pressOfOid.keys()) if (pressOfOid.size > 1024) pressOfOid.delete(old);
            return { ...item, msg: { ...item.msg, oid } };
          }
          // A typed command's id is kept by the tab before it leaves (`leaving`).
          if (item.msg.t === 'update' && item.msg.typed !== undefined && !oidOf(item.msg)) return { ...item, msg: { ...item.msg, oid: mintOid() } };
          if (item.msg.t !== 'cue' || !item.msg.cue) return item;
          const seen = io.seenEnds?.() ?? [];
          const msg = seen.length ? { ...item.msg, seen } : item.msg;
          if (msg.auto || msg.direct) return { ...item, msg };
          const spec = p.armSpecFor(item.msg.cue);
          return { ...item, msg: spec ? { ...msg, auto: markerAuto(spec) } : msg };
        }),
      );
    } catch (e) {
      settle(() => false);
      throw e;
    }
    p.sending(1);
    const onto = new Set(batches.flat().map((item) => item.graphic));
    fly(onto, 1);
    // Booked here, with nothing left that could throw before the answer settles them. Until its row
    // is back, no report of a graphic that took itself off is read against it (./selfClear.ts).
    markers.press(pressed);
    session.apply((parts) => ({ ...parts, air: pressed.reduce((air, m) => markerKnown(air, m.graphic, m.oid), parts.air) }));
    const pressOf = (batch: number) => `${order}:${batch}`;
    /** The markers not answered yet: `first`'s are answered as its batches land. */
    let unanswered = pressed;
    const unmarked = (reached: (m: MarkerSent) => boolean) => session.apply((parts) => ({ ...parts, air: markersFailed(parts.air, unanswered.filter((m) => !reached(m))) }));
    try {
      p.leaving?.(marked.flat());
      // BOTH ROADS, from this one press (control/commandRoads.ts): `applyHere` moves this page's own
      // monitor in zero hops, and the minted id is what makes doing both safe. Several batches are
      // ONE press: numbered and based together, now.
      const sent = await io.sendControlVerbs({
        slug: p.published,
        showId: p.showId,
        batches: marked,
        // What applies here at the press is this page's own command: it takes air's record past no
        // entry, and books nothing.
        ...(p.applyHere ? { applyHere: (items: ControlSendItem[], batch: number) => applyOwn([...new Set(items.map((item) => item.graphic))], () => p.applyHere?.(items, pressOf(batch))) } : {}),
        fastEvents: p.fastEvent,
        serverInstant: p.serverInstant,
        allOut,
        ...(p.madeIn !== undefined ? { madeIn: p.madeIn } : {}),
        ...(p.mark ? { mark: p.mark } : {}),
        ...(p.stop ? { stop: p.stop } : {}),
        ...(p.dropLate ? { dropLate: p.dropLate.as } : {}),
        ...(stillSending ? { stillSending } : {}),
        ...(pressedAt !== undefined ? { pressedAt } : {}),
        ...(first ? {
          onLanded: (count: number, sofar: VerbSent) => {
            if (count !== first.batches) return;
            const early = unanswered.filter((m) => m.batch < count);
            markers.answer(early, (m) => reachedOutput(sofar, m.graphic));
            session.apply((parts) => ({ ...parts, air: markersFailed(parts.air, early.filter((m) => !reachedOutput(sofar, m.graphic))) }));
            unanswered = unanswered.filter((m) => m.batch >= count);
            first.landed(sofar);
          },
        } : {}),
      });
      markers.answer(unanswered, (m) => reachedOutput(sent, m.graphic));
      unmarked((m) => reachedOutput(sent, m.graphic));
      settle((graphic) => reachedOutput(sent, graphic));
      marked.forEach((_, batch) => p.pressEnded?.(pressOf(batch), (graphic) => (reachedOutput(sent, graphic) ? 'landed' : 'nothing')));
      const record = ownDebts();
      if (record) {
        p.note(record.landed(marked.flat(), order));
        p.owed(record.owed() > 0);
      }
      p.loggedAt(io.now());
      // A graphic went up with nothing reporting that could air it: the status says "No output" in
      // red until something connects (playout-workflow-simplification AC-2). Never blocked.
      if (!allOut && !p.outputUsable() && marked.some((batch) => batch.some((item) => item.msg.t === 'play'))) p.noOutput();
      return { ok: true as const, ...sent };
    } catch (e) {
      // A verb whose picture MOVED HERE and then failed to send is a different sentence from one
      // that never happened: this monitor applied the commands before the round trip. A press
      // another screen had already overtaken was refused by the server (protocol 2, migration 0071).
      const stale = io.verbStale(e);
      const again = p.dropLate?.again ?? 'press it again';
      const landed = io.verbsLanded(e);
      const uncertain = isUncertain(e);
      const skipped = io.verbsSkipped(e);
      // With no answer, the failed batch's marker may still commit: its row heard later lands it.
      markers.failed(unanswered, landed, skipped, uncertain && !stale);
      unmarked((m) => m.batch < landed && !skipped.includes(m.graphic));
      // THE PICTURE GOES BACK WITH THE MARKER when a press is dropped and nothing of it can be on air
      // (#5062, ./ownPicture.ts), as this page's own move of air's record.
      for (let batch = 0; batch < landed; batch += 1) p.pressEnded?.(pressOf(batch), (graphic) => (skipped.includes(graphic) ? 'nothing' : 'landed'));
      let takenBack = false;
      if (isDropped(e) && !uncertain) {
        applyOwn([...new Set((marked[landed] ?? []).map((item) => item.graphic))], () => { takenBack = p.takeBack?.(pressOf(landed)) ?? false; });
      } else p.pressEnded?.(pressOf(landed), () => (!stale && uncertain && !isNeverSent(e) ? 'unknown' : 'nothing'));
      // A copy of a press sent until it lands may have landed (#2655 R6a): never "did not change".
      const note = stale
        ? staleSentence(e as Error)
        : isDropped(e)
          ? isUncertain(e)
            ? `${label} may have reached air; not confirmed (${(e as Error).message}). Check the output before you ${again}.`
            : `${label} was not sent: ${(e as Error).message}. ${io.verbAired(e) && !takenBack ? 'It is on this monitor only. ' : ''}${again[0].toUpperCase()}${again.slice(1)} if you still want it.`
        : isMaybeLanded(e) || (p.limit?.aborted && isUncertain(e))
          ? `${p.limitWho ?? ''}${label} may have reached air; not confirmed (${(e as Error).message}).`
          : io.verbAired(e)
          ? `${label} is on this monitor only. It may not have reached the screens or the log (${(e as Error).message}). Send it again.`
          : `${label} failed: ${(e as Error).message}`;
      // Owed: the batch that failed, as it was sent, and those after it. The ones before it landed.
      // A press stopped before that batch left owes nothing more: none of it can land (#2655).
      const failedItems = io.verbSentItems(e) ?? marked[landed] ?? [];
      const neverLeft = (e as { stopped?: unknown }).stopped === true && failedItems.length === 0;
      // One that never left but moved this monitor is owed all the same, with no ids: no row can
      // pay it, only a later press of its graphics (failedSends.ts `createSendDebts`).
      const owedItems = neverLeft
        ? io.verbAired(e)
          ? marked.slice(landed).flat().map(({ graphic, msg }) => ({ graphic, msg: { t: msg.t } }))
          : []
        : [...failedItems, ...marked.slice(landed + 1).flat()];
      const record = ownDebts();
      // The batches before the failed one landed: a fact the record judges by this press's order.
      if (record && landed > 0) p.note(record.landed(marked.slice(0, landed).flat(), order));
      // A LATER PRESS ALREADY STANDS: an Out (or a Re-take) of this page landed while this press was
      // still ending, so nothing is owed and nothing needs saying. "Send it again" would put back
      // what the operator just took off (#2655 R7, newest wins).
      const replacedSince = !stale && !!record && record.replacedSince(owedItems, order);
      if (!replacedSince) record?.failed(owedItems, note, order, isDropped(e) && !uncertain && (takenBack || !io.verbAired(e)), stale || !uncertain || isNeverSent(e));
      if (late && uncertain && !stale) {
        for (const m of pressed) if (m.batch === landed) lateTakes.set(m.oid, () => late(m.graphic));
        // Bounded as the sender's own unanswered presses are (markerSender.ts `failed`).
        for (const oid of lateTakes.keys()) if (lateTakes.size > 256) lateTakes.delete(oid);
      }
      settle((graphic, batch) => batch < landed && !skipped.includes(graphic));
      // Owed only while a debt is: a press that never left, or one a later press already paid,
      // leaves nothing a row could ever clear (#2655).
      if (record) p.owed(record.owed() > 0);
      // Refused as stale on any road, this page learned the head: a live candidate there must not
      // then follow on its own over the other screen's change.
      if (stale) {
        const named = (e as { graphics?: unknown }).graphics;
        page().selectionStale(Array.isArray(named) ? (named as string[]) : [...new Set(marked.flat().map((item) => item.graphic))]);
      }
      const partly = landed > 0 ? { landed, ...(skipped.length > 0 ? { skipped } : {}) } : {};
      if (replacedSince) return { ok: false, note: REPLACED_NOTE, replaced: true, ...(uncertain ? { mayHaveLanded: true as const } : {}), ...partly };
      return { ok: false, note, ...partly, ...(stale ? { stale: true as const } : uncertain ? { uncertain: true as const } : {}), ...(isDropped(e) ? { dropped: true as const } : {}) };
    } finally {
      p.sending(-1);
      fly(onto, -1);
    }
  };

  /** A caller outside this module (the data dispatch, a folder run, a timed cue) sends with the page
   *  as it stands when it sends; the verbs below send with the page of their press. */
  const send = (batches: ControlSendItem[][], label: string, allOut = false) => sendWith(sender(), batches, label, allOut);

  const runWith = async (p: VerbSender, batches: ControlSendItem[][], label: string, moved?: Record<string, string>): Promise<VerbSent | null> => {
    const sent = await sendWith(p, batches, label, false, moved);
    if (!sent.ok) p.note(sent.note);
    return sent.ok ? sent : null;
  };
  const run = (batches: ControlSendItem[][], label: string) => runWith(sender(), batches, label);
  const runSent = async (batches: ControlSendItem[][], label: string): Promise<Sent> => {
    const s = sender();
    const sent = await sendWith(s, batches, label);
    if (!sent.ok) s.note(sent.note);
    return sent;
  };

  /**
   * A LIVE PRESS WAITS FOR THE ONE BEFORE IT on its graphic, and for this page's own Takes, Updates
   * and Outs of it still out (`behind`), then counts from what that press left:
   * the tree (`boundNow`) for a bound field, the sent figure for an unbound one. Two goals in one
   * round trip are two points (spec S1, e2e/configured/playout-adjust-race.spec.ts; pinned live
   * controls F2). The wait ends when the press before it has had a send's whole window and an
   * attempt's time for its write (./failedSends.ts), so a link that never answers cannot hold the
   * next press; past it, the press counts from what this page sent, or the tree as it stands.
   */
  /** When this page last sent each graphic a command that plays something (a Take, Continue, an
   *  event): a vote's counts wait out its step (`followFigures`). */
  const stepAt = new Map<string, number>();
  /** The graphics whose board the operator has moved on since its Take (Continue, an event): their
   *  figures are the operator's from then on, riding those presses (`figuresFor`), not the vote's. */
  const boardMoved = new Set<string>();
  /** The graphics `boardMoved` answers for: this page saw a press of them, or read the log's. */
  const boardKnown = new Set<string>();
  /** Fold commands that play or move a graphic into `stepAt` and `boardMoved`: this page's own as
   *  they leave, and another screen's (or tab's) as they are heard, so a page that sends a vote's
   *  counts sees a Take or a Show result pressed anywhere. The log's status rows move nothing: an
   *  output reports what it shows right after every Take, and that is not a press. */
  const movesNothing = (msg: { t: string }) => msg.t === 'update' || msg.t === 'cue' || msg.t === 'staged' || msg.t === 'live' || msg.t === 'ping';
  /** Per graphic, how often it was moved by anybody but an agent's press on this page (`movedBy`). */
  const moves = new Map<string, number>();
  const movesFrom = Math.random().toString(36).slice(2, 8);
  const countMoves = (items: readonly { graphic: string; msg: { t: string } }[]) => {
    for (const graphic of new Set(items.filter(({ msg }) => !movesNothing(msg)).map((item) => item.graphic))) moves.set(graphic, (moves.get(graphic) ?? 0) + 1);
  };
  const under: GraphicVerbs['under'] = async (limit, press, who = AGENT_WHO, say) => {
    // Its own stop beside the page's, each with the reason that says a copy may have landed.
    const both = new AbortController();
    const abort = () => both.abort(stoppedError());
    const signals = [limit, pageSender().stop].filter((s) => s !== undefined);
    for (const s of signals) s.addEventListener('abort', abort, { once: true });
    if (signals.some((s) => s.aborted)) abort();
    try {
      let made;
      pressing = { limit: both.signal, who, agent: who === AGENT_WHO, say };
      try {
        made = press();
      } finally {
        pressing = null;
      }
      return await made;
    } finally {
      for (const s of signals) s.removeEventListener('abort', abort);
    }
  };
  const trackSteps = (items: readonly { graphic: string; msg: { t: string } }[]) => {
    for (const { graphic, msg } of items) {
      if (movesNothing(msg)) continue;
      boardKnown.add(graphic);
      if (msg.t !== 'stop') stepAt.set(graphic, io.now());
      if (msg.t === 'play' || msg.t === 'stop') boardMoved.delete(graphic);
      else boardMoved.add(graphic);
    }
  };
  const boardReads = new Set<string>();
  /** Whether this page knows who holds a graphic's figures. A page opened, or reloaded, onto a
   *  production on air saw none of the presses before it, so it reads them once from the log
   *  (#4096). A press seen meanwhile is newer than the read; a read that failed is asked again. */
  const knowsBoard = (graphic: string): boolean => {
    const slug = sender().published;
    if (!slug || !io.graphicLog || boardKnown.has(graphic)) return true;
    if (!boardReads.has(graphic)) {
      boardReads.add(graphic);
      void io.graphicLog(slug, graphic).catch(() => null).then((rows) => {
        boardReads.delete(graphic);
        if (!rows || boardKnown.has(graphic)) return;
        trackSteps(rows);
        // A full page with no press in it: the counts followed the vote if it holds any, and where
        // it holds none the press before it is not known, so they stay the operator's.
        if (!boardKnown.has(graphic) && rows.length >= CONTROL_TAIL_PAGE && !rows.some(({ msg }) => (msg as { vote?: unknown }).vote !== undefined)) boardMoved.add(graphic);
        boardKnown.add(graphic);
      });
    }
    return false;
  };
  /** Per graphic, the newest vote follow sent to it, by this page or heard from another screen. */
  const voteTop = new Map<string, VoteMark>();
  const heardVote = (graphic: string, mark: VoteMark) => {
    const top = voteTop.get(graphic);
    if (!top || top.round !== mark.round || behindMark(mark, top)) voteTop.set(graphic, mark);
  };
  /** Per graphic, the vote follow still out, and whether another screen's figure was heard over it. */
  const followsOut = new Map<string, { data: Record<string, string>; replaced: boolean }>();
  const behindTop = (graphic: string, mark: VoteMark) => behindMark(voteTop.get(graphic), mark);
  /** A SAVE ANOTHER PRODUCTION PAGE ANNOUNCED is pulled before a press reads its values, so a key
   *  fixed on a phone is what Reveal sends (control/cueShare.ts, #783). Bounded by the module. */
  const sharedSave = async (graphic: string) => {
    // Taken at the press: `under` holds only until the verb's first wait.
    const s = sender();
    const pulled = await (page().shared?.() ?? true);
    if (!pulled) s.note(`${graphic}: a change saved on another page may not have arrived here, so this press used the values on this page.`);
  };
  const afterPress = <T>(graphic: string, press: () => Promise<T>): Promise<T> => rule.after(graphic, rule.outs(graphic), sharedSave(graphic), press);

  /** A graphic cue's Take, reporting nothing: its sentence comes back, for one cue or a folder's
   *  whole Take to say. Null when its graphic is gone. A direct one starts no next cue, so its marker
   *  names none: every page would count down to a cue that never comes. */
  const takeGraphicWith = (s: VerbSender, p: GraphicPage, cue: ShowCue, label: string, direct = false, after?: Promise<boolean>, joined = false): Promise<GraphicTake | null> => {
    const graphic = p.graphicOf(cue);
    if (!graphic) return Promise.resolve(null);
    const sent = behind([graphic], takeOn(s, p, direct ? directCue(cue) : cue, graphic, label, direct, io.now(), after, joined));
    p.takeOut?.(graphic, cue.id, sent, s.press ?? 0);
    return sent;
  };
  const takeOn = async (s: VerbSender, p: GraphicPage, cue: ShowCue, graphic: string, label: string, direct: boolean, pressedAt: number, after?: Promise<boolean>, joined = false): Promise<GraphicTake> => {
    try {
      return await takeSent(s, p, cue, graphic, label, direct, pressedAt, after, joined);
    } finally {
      void saveAfter(p);
    }
  };
  /**
   * WHAT A RELOADED PAGE'S BOOT SAYS IS ON AIR, for a Take that shares its layer (#2223, #3132,
   * ./sessionWire.ts `bootOnAir`): {} once the boot is over or ended without an answer. While the
   * resolve is still out, or the rows after it are read into the page, the Take waits, within its
   * press's own window, the bound a press waiting for the first resolve's road has (#1697). Past it,
   * a Take whose resolve answered goes with that answer, as it did before the rows were read; one
   * whose resolve did not is not sent, since its Outs are not known. False then.
   */
  /** This page's Takes still out that waited for a reloaded page's resolve, by graphic: a Take on
   *  their layer released with them, or after them, takes them off too. */
  const takesOut = new Map<string, number>();
  const bootAir = (pressedAt: number): LiveCueMap | Promise<LiveCueMap | false> => {
    const read = bootOnAir(session);
    if (!read) return {};
    if (!(read instanceof Promise)) return read;
    return new Promise((resolve) => {
      const late = () => {
        const said = bootRead(session);
        resolve(said instanceof Promise ? false : (said ?? {}));
      };
      const timer = io.setTimeout(late, Math.max(0, pressedAt + RESEND_WINDOW_MS - MIN_ATTEMPT_MS - io.now()));
      void read.then((live) => {
        io.clearTimeout(timer);
        resolve(live ?? {});
      });
    });
  };
  /** Each graphic's newest Take that was sent, whoever made it, by press order. A refused one holds no place. */
  const takesPressed = new Map<string, number>();
  /** The cue of the Take sent last: not the newest press where a pressed Take followed a timed one (T5). */
  const lastTaken = new Map<string, string>();
  /** The same, of the Takes somebody pressed: only these end a pressed Take that still waits (T4, T5). */
  const handTakes = new Map<string, number>();
  /** The newest of those that landed, and its cue. */
  const handLanded = new Map<string, { press: number; cue: string }>();
  /** The same, timed cues' Takes included. */
  const landedHere = new Map<string, { press: number; cue: string }>();
  /** Per graphic, how many Takes of other screens were heard. */
  const takenElsewhere = new Map<string, number>();
  /** Each graphic's newest Take, sent or not. */
  const takesMade = new Map<string, number>();
  const takeSent = async (s: VerbSender, p: GraphicPage, cue: ShowCue, graphic: string, label: string, direct: boolean, pressedAt: number, after?: Promise<boolean>, joined = false): Promise<GraphicTake> => {
    // A graphic the outputs do not have yet is not taken (#4120): they would drop it while every page
    // read ON AIR. The page's own note says so, and the press is made again once they have it.
    const order = s.press ?? 0;
    newest(takesMade, graphic, order);
    const missing = s.published ? (s.offOutputs?.(graphic) ?? null) : null;
    const behindOthers = !!missing || !!after;
    if (behindOthers) {
      const [why, goes] = await Promise.all([missing, after ?? true]);
      if (!goes) return { ok: false, note: REPLACED_NOTE, replaced: true };
      if (why) return { ok: false, note: notTakenNote(cue.label, why) };
    }
    await typedFirst(p, cue);
    // From memory (W1): the page answers at once, with a place hint when its box is not of these
    // values. A page without `takeAppearanceOf` answers through `appearanceOf`.
    const fromMemory = p.takeAppearanceOf?.(cue, graphic);
    const pending = fromMemory ? fromMemory.appearance : p.appearanceOf?.(cue, graphic);
    const ownLook = pending instanceof Promise ? await pending : pending;
    let appearance = ownLook;
    let place = fromMemory?.place;
    // A live candidate resolves whole from one revision, or the cue is not taken: an unknown B
    // never airs B's prepared values, or A's (E7.1).
    const selection = p.selectionFor(cue, graphic);
    if (selection.status === 'refused') return { ok: false, note: `${cue.label}: ${selection.reason}` };
    const unread = p.unreadFor?.(cue, graphic);
    if (unread) return { ok: false, note: `${cue.label}: ${unread.reason}` };
    // Typed data is validated whole before anything is dispatched (E1.2a): refused, nothing goes.
    let kept = keptOf(graphic, cue);
    const typed = kept.typed(typedOf(p, cue, graphic));
    if (typed.status === 'refused') return { ok: false, note: `${cue.label}: ${typed.reason}` };
    // Bound fields come from the LIVE tree, not from what this cue stored when it was prepared
    // (plan §2.7): otherwise taking an old cue would re-air a stale score. A typed cue's data is its
    // envelope's, bound values included, and its native `data` is empty.
    const { data: prepared, typed: envelope } = sendData(p, cue, graphic, selection, typed, kept.values);
    let pressed = asPressed(p, graphic, cue.id, prepared, kept.values);
    const values: Record<string, string> = { ...prepared, ...pressed.values };
    const ownRow = typed.status === 'ok' ? null : ownOf(p, cue, graphic, selection);
    // Captured at the press, so a correction for the cue this replaces cannot follow it on air.
    // What else is up on its layer goes off with it, by its own Out, as on a playout server: the
    // log, every output and this page's marker all see it (`withPeersOff`). What this page has sent up
    // there and has no answer for yet counts, so quick Takes on one layer never stack. While a reloaded page reads the
    // rows after the reports, its marker is not seeded yet: what the server's marker holds counts
    // too (#2223).
    // A Take with no layer peers never waits. One that waited is sent with its press's time, so its
    // window still runs from the press; Takes released together by the answer go in press order, each
    // taking off those before it (`takesOut`).
    // The same read says which OBS scenes the outputs carry, so whatever shares its layer waits, and
    // what the Take replaces is judged after it.
    const replaces = (from: GraphicPage) => (from.layerPeers?.(graphic, joined) ?? []).filter((g) => g !== graphic);
    const own = p.layerOf?.(graphic) ?? null;
    const shares = replaces(p).length > 0 || (!joined && own !== null && p.graphics.some((g) => g.name !== graphic && p.layerOf?.(g.name) === own));
    const boot = shares ? bootAir(pressedAt) : {};
    const waited = boot instanceof Promise;
    if (waited) s.sending(1);
    const heard = waited ? await boot.finally(() => s.sending(-1)) : boot;
    if (heard === false) return { ok: false, note: `${cue.label}: this page is still reading what is on air, so the Take was not sent. Take it again.`, dropped: true };
    const layer = replaces(waited ? page() : p);
    // NOTHING BELOW WAITS BEFORE THE SEND, so here a Take that waited yields to what was pressed after
    // it (#4878): an Out of it or of its cue, or a Take of it or of its layer that was sent.
    // A timed cue's Take (`after`) and one a publish makes (`joined`) nobody pressed: they end no press
    // (T5), and yield to any later Take.
    const byHand = !after && !joined;
    const taken = byHand ? handTakes : takesPressed;
    const over = Math.max(outs.all, outs.graphics.get(graphic) ?? 0, outs.cues.get(cue.id) ?? 0, ...[graphic, ...layer].map((g) => taken.get(g) ?? 0));
    if (over > order) return { ok: false, note: REPLACED_NOTE, replaced: true };
    // Another screen's Out, as the server answers a Take that was on its way. Taken again since, that
    // press answers for it.
    if ((outs.heard.get(graphic) ?? 0) > order) return (takesMade.get(graphic) ?? 0) > order ? { ok: false, note: REPLACED_NOTE, replaced: true } : { ok: false, note: staleSentence(staleError([graphic])), stale: true };
    const peers = layer.filter((g) => isUp(g) || heard[g] || takesOut.has(g));
    // Its Outs would take a graphic of another OBS scene off: refused whole, nothing sent (AC-2).
    const clash = p.sceneOf ? (crossSceneLayerMates(graphic, peers, p.sceneOf)[0] ?? null) : null;
    if (clash) return { ok: false, note: crossSceneRefusal(cue.label, clash, p.layerOf?.(graphic) ?? null) };
    // What another page put on air while this Take waited is kept as what it put there before.
    if (waited && ownRow) {
      kept = keptOf(graphic, cue);
      const now = { ...ownRow, ...kept.values };
      pressed = asPressed(p, graphic, cue.id, now, kept.values);
      Object.assign(values, now, pressed.values);
    }
    // A Take cannot ask, so a figure that waited since before a newer point or a reset stays behind.
    const behindAir = waitingIn(cue.id, values).flatMap((w) => { const airs = movedSince(w); return airs === null ? [] : [{ ...w, airs }]; });
    for (const { key, airs } of behindAir) values[key] = airs;
    const row = ownRow && rowStands(waited ? page() : p, cue, graphic, ownRow, values, { kind: !byHand ? 'nobody' : s.folder === undefined && !s.step ? 'press' : 'whole', at: pressedAt, again: 'Press again', ...(s.agent ? { agent: true } : {}) });
    if (row?.note) return { ok: false, note: row.note, asks: true };
    for (const field of row?.whole ?? []) values[field] = ownRow![field];
    for (const field of row?.stays ?? []) values[field] = session.air.get().aired[graphic]?.[field] ?? values[field];
    kept.leave(row?.whole ?? []);
    const look = kept.look(ownLook, { data: values, ...envelope });
    if (look) ({ appearance, place } = look);
    newest(takesPressed, graphic, order);
    lastTaken.set(graphic, cue.id);
    if (byHand) newest(handTakes, graphic, s.folder ?? order);
    // A Take that takes another graphic off its layer carries no place hint: an output would clear
    // that graphic at once and hold this one for its measurement, leaving the layer blank meanwhile.
    // It airs at the place sent, as on an older output.
    if (peers.length > 0) place = undefined;
    if (byHand) for (const g of peers) outPressed(s.folder ?? order, g);
    const captured = [{ g: graphic, c: p.selectionAired(graphic, cue.id, selection, true) }, ...peers.map((g) => ({ g, c: p.selectionAired(g, '', { status: 'none' }, true) }))];
    const take = takeCueItems({ id: cue.id, graphic, values, ...envelope, ...(appearance ? { appearance } : {}), ...(place ? { place } : {}), ...(p.newRun(graphic) ? { newRun: true } : {}), ...(direct ? { direct: true, auto: cue.auto ? markerAuto({ auto: cue.auto, next: null }) : null } : {}) });
    const press = s.folder ?? order;
    const lands = () => {
      for (const [map, counts] of [[handLanded, byHand], [landedHere, !joined]] as const) if (counts && press >= (map.get(graphic)?.press ?? 0)) map.set(graphic, { press, cue: cue.id });
    };
    // A Take with no answer whose row is heard later landed after all.
    const lateTake = (g: string) => {
      if (g === graphic) lands();
      captured.find((x) => x.g === g)?.c.late?.();
    };
    const batches = withPeersOff(peers, take);
    const sending = sendWith(s, batches, label, false, undefined, undefined, waited || behindOthers || s.dropLate ? pressedAt : undefined, lateTake);
    if (waited) {
      takesOut.set(graphic, (takesOut.get(graphic) ?? 0) + 1);
      void sending.finally(() => {
        const left = (takesOut.get(graphic) ?? 1) - 1;
        if (left > 0) takesOut.set(graphic, left);
        else takesOut.delete(graphic);
      });
    }
    const latest = lookStands(graphic);
    const sent = await sending;
    if (sent.ok ? reachedOutput(sent, graphic) : sent.landed) lands();
    if (!sent.ok) {
      // The Take's own call landed and a later one of only Outs did not (more graphics up on the layer
      // than one call takes): it is taken, and what may still be up beside it is named.
      if (sent.landed) {
        const landed = new Set(batches.slice(0, sent.landed).flat().map((item) => item.graphic));
        for (const { g, c } of captured) if (!landed.has(g)) c.undo(sent); else if (sent.skipped?.includes(g)) c.undo(); else c.landed();
        p.clearMisses([cue.id]);
        // A later press already stands on those Outs' graphics: nothing is left to say.
        if (sent.replaced) return { ok: true, note: `✓ ${namedOnce(label, cue.label)}` };
        const left = stillUpNote(cue.label, peers.filter((g) => !landed.has(g)));
        s.note(left);
        return { ok: true, note: left, ...unfinished(sent) };
      }
      for (const { c } of captured) c.undo(sent);
      return { ok: false, note: sent.note, ...(sent.replaced ? { replaced: true as const } : {}), ...unfinished(sent) };
    }
    // A capture lands only with its press on the output; a later press that overtook it stands.
    for (const { g, c } of captured) if (reachedOutput(sent, g)) c.landed(); else c.undo();
    if (place && appearance && reachedOutput(sent, graphic)) p.placeTaken?.(cue, graphic, appearance, values, place, latest);
    p.clearMisses([cue.id]);
    const named = namedOnce(label, cue.label);
    const said = [row?.said, kept.note(typed.status !== 'ok'), pressed.note(row?.whole ?? row?.stays), ...behindAir.filter(({ key }) => !row?.whole?.includes(key)).map((w) => notSentNote(nameOfField(p, graphic, w.key), w.airs, w.figure))].filter(Boolean).join(' ');
    if (said) s.note(said);
    if (p.answersOnOutput?.(graphic)) return { ok: true, unconfirmed: true, note: `${named} sent to the outputs` };
    return { ok: true, note: `✓ ${named}` };
  };

  const takeGraphic = (cue: ShowCue, label: string, direct = false, after?: Promise<boolean>) => takeGraphicWith(sender(), page(), cue, label, direct, after);

  // A folder's member is taken again on its own row: with another member up, the folder's own Take
  // would take that one off. A direct one starts no other cue, and its marker says so.
  const pressGraphic = (cue: ShowCue, label: string, direct = false, folder?: number, again = direct ? 'press Play again' : `take ${cue.label} on its own`) =>
    takeGraphicWith({ ...sender(), ...(folder === undefined ? {} : { folder }), dropLate: { as: 'play', again } }, page(), cue, label, direct);
  const stepOuts = () => {
    const s: VerbSender = { ...sender(), dropLate: { as: 'all', again: 'take it again' } };
    const pressedAt = io.now();
    return (batches: ControlSendItem[][], label: string) => sendWith(s, batches, label, false, undefined, undefined, pressedAt);
  };

  const joinGraphic = (cue: ShowCue) => takeGraphicWith(sender(), page(), cue, 'Take', false, undefined, true);

  const TAKE_AGAIN = { as: 'play', again: 'take it again' } as const;
  const take = async (cue: ShowCue, press?: number) => {
    const s = { ...sender(), ...(press === undefined ? {} : { press, step: true as const }) };
    const p = page();
    // A control cue is never a graphic: it sends once through the Bridge and holds no air, and
    // nothing of it goes to the command log (docs/work-specs/osc-control-cues/spec.md D1, D7).
    if (isControlCue(cue)) {
      const since = p.allOuts?.();
      const sent = await p.controlSend(cue, 'Take');
      if (sent === true) p.noteStep(cue);
      if (sent !== false) p.oweOut?.(cue, since);
      return;
    }
    if (isServerCue(cue)) {
      const went = await p.playoutVerb(cue, 'take', 'Take');
      if (went === true) {
        p.clearMisses([cue.id]);
        p.noteStep(cue);
      }
      return went === 'uncertain' ? went : undefined;
    }
    const taken = await takeGraphicWith({ ...s, dropLate: TAKE_AGAIN }, p, cue, 'Take');
    if (!taken) return;
    if (taken.ok) p.noteStep(cue);
    else s.note(taken.note);
  };

  const update = async (sel: VerbSelection): Promise<PressDone> => {
    const pressedAt = io.now();
    const s = sender();
    const p = page();
    const { editingCue, selectedGraphic: graphic } = sel;
    if (isServerCue(editingCue)) {
      if (!sel.selectedPlayoutLive) return refused(offAirNote(editingCue.label));
      const went = await p.playoutVerb(editingCue, 'update', 'Update');
      return { outcome: went === true ? 'accepted' : went ? 'unknown' : 'failed' };
    }
    if (!editingCue || !graphic || !sel.editingIsLive) return refused(offAirNote(graphic ?? 'The graphic'));
    // A plus pressed just before is in the cue only once it is answered and saved. An Update sends the whole cue,
    // so without this wait it would put the old figure back on air (#5362).
    const before = [...(pressesOut.get(graphic) ?? [])];
    if (!before.length) return behind([graphic], updateOn(s, p, editingCue, graphic, pressedAt));
    const stands = rule.claim(graphic, editingCue.id);
    const wasOn = onLayer(graphic) === editingCue.id;
    return behind([graphic], within(Promise.all(before.map(({ written }) => written)), COUNT_WAIT_MS).then(() => {
      if (stands() && (!wasOn || onLayer(graphic) === editingCue.id)) return updateOn(s, page(), editingCue, graphic, pressedAt);
      s.note(changedNote(graphic));
      return refused(changedNote(graphic));
    }));
  };
  /**
   * A RUNNING VOTE'S COUNTS ON AIR, with no press (#3423, control/resultFollow.ts): one fields-only
   * update of the cue's vote figures to the layer that holds it. No event goes with it, so the board
   * stays in its state and a board that holds its figures until Show result keeps holding them; only
   * the numbers behind them move. Sent only while the live marker names this cue and no press of
   * this page names another, and only between the cue's Take and the operator's first move of its
   * board (Continue, Close voting, Show result, Call the winner): from then on its figures ride
   * those presses. Never inside a Take's or a step's animation (a board rebuilds its rows on data,
   * which would cut it short), and never behind a send of this page still out on the graphic, so a
   * press is not kept waiting by it: the next reading sends it instead. A bound field is the tree's,
   * so it is never sent here. Quiet: a send that did not land says nothing, and the next reading
   * tries again. Never fewer votes than the layer was last sent for the same round, by this page or
   * another screen (`voteTop`), so a page that takes over sending does not step the counts back.
   * And none until this page knows whether the board was moved before it opened (`knowsBoard`).
   */
  const followFigures = async (cueId: string, values: Record<string, string>, mark: VoteMark): Promise<boolean> => {
    const p = page();
    const graphic = layerOfCue(session.air.get().liveCue, cueId);
    if (!graphic || holding(graphic) !== cueId || boardMoved.has(graphic) || rule.outs(graphic).length > 0) return false;
    if (!knowsBoard(graphic) || behindTop(graphic, mark)) return false;
    const cue = p.cueById?.(cueId);
    if (!cue || typedSendRefusal(cue) || p.typedAiring?.(graphic)) return false;
    const keys = p.voteFigures?.(graphic) ?? [];
    const bound = p.boundFields(graphic);
    const data = Object.fromEntries(Object.entries(values).filter(([key]) => keys.includes(key) && !bound[key]));
    if (Object.keys(data).length === 0) return false;
    return afterPress(graphic, async () => {
      if (holding(graphic) !== cueId || boardMoved.has(graphic) || behindTop(graphic, mark)) return false;
      if (io.now() - (stepAt.get(graphic) ?? -Infinity) < FOLLOW_STEP_MS) return false;
      const s = sender();
      const out = { data, replaced: false };
      followsOut.set(graphic, out);
      const sent = await behind([graphic], sendWith({ ...s, note: () => {} }, [[{ graphic, msg: { t: 'update', data, vote: mark } }]], 'Update')).finally(() => followsOut.delete(graphic));
      const landed = sent.ok && reachedOutput(sent, graphic);
      if (landed) heardVote(graphic, mark);
      return landed && !out.replaced;
    });
  };
  /**
   * AN UPDATE KEEPS ANOTHER PAGE'S CORRECTION (#3990), as a Re-take and a Snap do (`keptOf`): of a
   * cue's text, its typed OGraf values, its place, size and style. It waits for a save another page announced as a live press does
   * (`sharedSave`), and for a correction heard on air whose save has not arrived it sends what is on
   * air (./airCorrections.ts), saying so. Both are bounded: a save that never arrives holds an Update
   * for two seconds at most, and this page's text for fifteen, after which it goes and the note says
   * so. An Out or another cue's Take pressed during the wait stands: the Update then sends nothing.
   */
  const updateOn = async (s: VerbSender, p: GraphicPage, editingCue: ShowCue, graphic: string, pressedAt: number): Promise<PressDone> => {
    const wasOn = onLayer(graphic) === editingCue.id;
    await sharedSave(graphic);
    await p.flush();
    if (wasOn && onLayer(graphic) !== editingCue.id) {
      s.note(changedNote(graphic));
      return refused(changedNote(graphic));
    }
    const pending = p.appearanceOf?.(editingCue, graphic);
    const own = pending instanceof Promise ? await pending : pending;
    // An explicit Update may move the aired cue to the selection it now has, only once that whole
    // replacement resolves; refused, the layer keeps what it airs and follows (E7.1).
    const selection = p.selectionFor(editingCue, graphic);
    if (selection.status === 'refused') {
      s.note(`${editingCue.label}: ${selection.reason}`);
      return refused(`${editingCue.label}: ${selection.reason}`);
    }
    const kept = keptOf(graphic, editingCue);
    const typed = kept.typed(typedOf(p, editingCue, graphic));
    if (typed.status === 'refused') {
      s.note(`${editingCue.label}: ${typed.reason}`);
      return refused(`${editingCue.label}: ${typed.reason}`);
    }
    const unread = p.unreadFor?.(editingCue, graphic);
    // A typed envelope goes whole, so it cannot leave a field as air has it.
    if (unread && typed.status === 'ok') {
      s.note(`${editingCue.label}: ${unread.reason}`);
      return refused(`${editingCue.label}: ${unread.reason}`);
    }
    // Same overlay as Take: ✎ Update must not push a bound field back to its prepared value.
    const { data, typed: envelope } = sendData(p, editingCue, graphic, selection, typed, kept.values);
    for (const field of unread?.fields ?? []) delete data[field];
    const all = { ...data };
    const { overtaken, uncounted } = waitsApart(graphic, editingCue.id, all);
    const apart = [...overtaken.keys(), ...uncounted];
    const unsure = [...apart, ...figuresUnsure(graphic, editingCue.id, all).filter((key) => !apart.includes(key))];
    // The cue's own text, not what a source or a running vote has moved since, and the newest press behind the figures left alone.
    const behindThem = unsure.flatMap((key) => openPresses(graphic, editingCue.id, key));
    const votes = p.voteFigures?.(graphic) ?? [];
    const what = JSON.stringify([Object.entries(p.cueView(editingCue).values).filter(([key]) => !votes.includes(key)), own, Math.max(0, ...behindThem.map(({ stamp }) => stamp)), [...overtaken.values()].map(({ key, airs }) => [key, airs]), uncounted]);
    const asked = figuresLeft.get(editingCue.id);
    figuresLeft.delete(editingCue.id);
    const again = asked?.what === what && pressedAt - asked.at >= AGAIN_MS;
    if (!again) for (const key of unsure) delete data[key];
    else waiting.missed.over(editingCue.id);
    const ownRow = typed.status === 'ok' ? null : ownOf(p, editingCue, graphic, selection);
    const row = ownRow && rowStands(p, editingCue, graphic, ownRow, data, { kind: 'press', at: pressedAt, again: 'Update again', ...(s.agent ? { agent: true } : {}) });
    if (row?.note) {
      s.note(row.note);
      return { ...refused(row.note), asks: true };
    }
    // Sent as the cue has it, a figure whose press got no answer too.
    for (const field of row?.whole ?? []) data[field] = ownRow![field];
    kept.leave(row?.whole ?? []);
    const namesOf = (keys: readonly string[]) => io.nameList(keys.map((key) => nameOfField(p, graphic, key)));
    /** What to say of the figures left alone, and from then on the same Update sends them. */
    const askAgain = (): string => {
      const whole = row?.whole ?? [];
      const left = again ? [] : figuresUnsure(graphic, editingCue.id, all, true).filter((key) => unsure.includes(key) && !apart.includes(key) && !whole.includes(key));
      const behind = [...overtaken.values()].filter(({ key }) => !whole.includes(key));
      const missed = uncounted.filter((key) => !whole.includes(key));
      const said = [
        ...(again ? [] : behind.map((w) => notSentNote(nameOfField(p, graphic, w.key), w.airs, w.figure))),
        ...(again || missed.length === 0 ? [] : [`The last press of ${namesOf(missed)} did not count, so nothing of it was sent.`]),
        ...(left.length === 0 ? [] : [`${namesOf(left)} ${left.length === 1 ? 'stays as it is' : 'stay as they are'} on air: the last press is not confirmed.`]),
      ];
      if (said.length === 0) return '';
      figuresLeft.set(editingCue.id, { what, at: io.now() });
      return `${said.join(' ')} Update again to send ${io.nameList([...behind.map(({ key }) => key), ...missed, ...left].map((key) => all[key] || 'empty'))}.`;
    };
    const appearance = kept.look(own, { data, ...envelope })?.appearance ?? own;
    const said = kept.note(typed.status !== 'ok');
    if (unsure.length > 0 && Object.keys(data).length === 0 && !appearance && !envelope.typed) {
      const note = [said, askAgain() || `${namesOf(unsure)} is still being saved, so nothing was sent.`].filter(Boolean).join(' ');
      s.note(note);
      return refused(note);
    }
    const captured = p.selectionAired(graphic, editingCue.id, selection);
    // The press number the send takes, which it takes at once.
    const stamp = rule.nextStamp();
    const sent = await sendWith(s, [[{ graphic, msg: { t: 'update', data, ...(appearance ? { appearance } : {}), ...envelope } }]], 'Update');
    if (!sent.ok && (sent.uncertain || sent.mayHaveLanded) && !heardPresses.has(stamp)) waiting.unsure(editingCue.id, data, stamp);
    const left = sent.ok && reachedOutput(sent, graphic) ? askAgain() : '';
    const note = [said, left].filter(Boolean).join(' ');
    if (!sent.ok) s.note(sent.note);
    else if (note) s.note(note);
    if (sent.ok && reachedOutput(sent, graphic)) captured.landed();
    else captured.undo(sent.ok ? undefined : sent);
    const done = doneOf(sent, graphic);
    return left && done.outcome === 'accepted' ? { ...done, note: left } : done;
  };

  /**
   * THE LIVE DOCK'S UPDATE sends the texts its place showed as a PARTIAL update, as ± does, so it can
   * take no goal back and moves no place: a graphic placed by its own box is only fitted again. It goes in the press order, and once it is its turn the cue
   * must still be on air and an Update of it would still send these very texts: one typed over since,
   * corrected on air by another page, or fed by data by now sends nothing.
   */
  const updateText = async (sel: VerbSelection, texts: Readonly<Record<string, string>>): Promise<PressDone> => {
    const s = sender();
    const p = page();
    const { airCue: cue, selectedGraphic: graphic } = sel;
    if (!cue || !graphic) return refused(offAirNote(graphic ?? 'The graphic'));
    const typed = typedRefused(s, cue, graphic);
    if (typed) return refused(typed);
    const still = instance(s, graphic, cue);
    if (!still()) return refused(changedNote(graphic));
    return afterPress(graphic, async (): Promise<PressDone> => {
      await p.flush();
      const own = await p.appearanceOf?.(cue, graphic);
      if (!still()) return refused(changedNote(graphic));
      const now = p.cueById?.(cue.id) ?? cue;
      // The layer would go on following the candidate, whose next change would replace the text (E7.1).
      if (p.airedCandidateFields(graphic).some((key) => key in texts)) return refused(`${cue.label} shows a live candidate. Use the production page.`);
      if (own && asksOtherwise(own, session.air.get().looks?.[graphic])) return refused(`${cue.label}: its place, size or style differs. Use the production page.`);
      const airs = session.air.get().aired[graphic] ?? {};
      if (stagedOf(p, graphic, cue.id).some((key) => !(key in texts) && (p.cueView(now).values[key] ?? '') !== (airs[key] ?? ''))) return refused(`${cue.label}: ${ROW_WAITS}`);
      const selection = p.selectionFor(now, graphic);
      const waits = selection.status === 'refused' ? Object.keys(texts) : (p.unreadFor?.(now, graphic)?.fields ?? []);
      const { data } = sendData(p, now, graphic, selection, { status: 'none' }, keptOf(graphic, now).values);
      const moved = waitingIn(cue.id, texts).find((w) => movedSince(w) !== null);
      if (moved) return refused(notSentNote(nameOfField(p, graphic, moved.key), movedSince(moved)!, moved.figure));
      if (typedSendRefusal(now) || Object.entries(texts).some(([key, text]) => waits.includes(key) || data[key] !== text)) return refused(`${cue.label}: what this would send has changed. Nothing was sent.`);
      const sent = await sendWith(s, [[{ graphic, msg: { t: 'update', data: { ...texts }, ...(own?.from ? { appearance: own } : {}) } }]], 'Update');
      if (!sent.ok) s.note(sent.note);
      return doneOf(sent, graphic);
    });
  };

  /** One turn on several graphics: after the press before it on each, and before the next one there. */
  const afterAll = async <T>(graphics: readonly string[], press: () => Promise<T>): Promise<T> => {
    let done!: () => void;
    const over = new Promise<void>((resolve) => { done = resolve; });
    const turns = [...new Set(graphics)].map((graphic) => new Promise<void>((ready, fail) => {
      afterPress(graphic, () => { ready(); return over; }).catch(fail);
    }));
    try {
      await Promise.all(turns);
      return await press();
    } finally {
      done();
    }
  };

  /**
   * A LIST'S UPDATE (docs/work-specs/dashboard-pages/list-rules.md L4): the fields that differed at the press, of
   * every graphic, as partial updates in ONE send. At its turn a graphic that shows another cue is left out and
   * named. A text that changed meanwhile stops all of them, since they could show different rows, and so does a figure
   * that was the same in both rows and was counted on air by the press before this one, or was counted by another
   * page since the press. A place, size or
   * style that waits goes on waiting: the texts go with the look that is on air.
   */
  const updateTexts: GraphicVerbs['updateTexts'] = async (asked, beside = []) => {
    const s = sender();
    if (asked.length === 0) return refused('Nothing waits to be sent.');
    return afterAll([...asked, ...beside].map((a) => a.graphic), async (): Promise<PressDone> => {
      const p = page();
      const own = new Map(await Promise.all(asked.map(async (a) => {
        const cue = p.cueById?.(a.cueId);
        return [a.graphic, cue && (await p.appearanceOf?.(cue, a.graphic))] as const;
      })));
      if (!session.alive()) return refused(ENDED_NOTE);
      const on = asked.filter((a) => holding(a.graphic) === a.cueId);
      const left = asked.filter((a) => !on.includes(a)).map((a) => a.label);
      const leftNote = left.length ? `${io.nameList(left)} ${left.length === 1 ? 'is no longer on air, so it was' : 'are no longer on air, so they were'} not updated.` : '';
      if (on.length === 0) return refused(leftNote);
      const asCue = ({ graphic, cueId, same }: ListWait) => {
        const cue = p.cueById?.(cueId);
        return !!cue && same.every((key) => (p.cueView(cue).values[key] ?? '') === (baseOf(graphic, key, undefined) ?? ''));
      };
      const stands = beside.every((a) => holding(a.graphic) !== a.cueId || asCue(a)) && on.every((a) => {
        const { graphic, cueId, texts } = a;
        const cue = p.cueById?.(cueId);
        if (!cue || typedSendRefusal(cue) || p.typedAiring?.(graphic)) return false;
        const others = new Set([...Object.keys(p.boundFields(graphic)), ...p.candidateFields(cue), ...p.airedCandidateFields(graphic)]);
        // Counted by another page since the press: what was pressed here is the older one.
        for (const key of newerOnAir(graphic, cueId)) others.add(key);
        const { values } = p.cueView(cue);
        return Object.entries(texts).every(([key, text]) => !others.has(key) && (values[key] ?? '') === text) && asCue(a);
      });
      if (!stands) return refused('The text changed while this waited. Press again.');
      const looks = session.air.get().looks;
      const items = on.map(({ graphic, texts }) => {
        const [want, airs] = [own.get(graphic), looks?.[graphic]];
        // Placed by its own box, it is fitted again to the new text.
        const look = want && !asksOtherwise(want, airs) ? want : airs;
        return { graphic, msg: { t: 'update' as const, data: { ...texts }, ...(look?.from ? { appearance: look } : {}) } };
      });
      let sent: Sent;
      try {
        sent = await sendWith(s, [items], 'Update');
      } finally {
        void saveAfter(p);
      }
      if (!sent.ok) return doneOf(sent, on[0].graphic);
      const missed = on.filter((a) => !reachedOutput(sent, a.graphic)).map((a) => a.label);
      if (missed.length === on.length) return refused(REPLACED_NOTE);
      const note = [leftNote, missed.length ? `${io.nameList(missed)} did not take it. Press again.` : ''].filter(Boolean).join(' ');
      return { outcome: 'accepted', ...(note ? { note } : {}) };
    });
  };

  /** The fields of the cue on air that hold another row's texts, chosen and not yet sent (list-rules.md L2). */
  const stagedOf = (p: GraphicPage, graphic: string, cueId: string | undefined): readonly string[] => {
    const cue = cueId === undefined ? undefined : p.cueById?.(cueId);
    return (cue && p.stagedFields?.(cue, session.air.get().aired[graphic])) || [];
  };
  /** What a press on air may write into its cue: never a figure of the row on air over the next row's. Asked at the
   *  press and as it is written, since the row can be chosen, or sent, between the two. */
  const ofItsRow = (p: GraphicPage, graphic: string, cueId: string) => {
    const then = stagedOf(p, graphic, cueId);
    return (figures: Record<string, string>): Record<string, string> => {
      const staged = [...then, ...(holding(graphic) === cueId ? stagedOf(p, graphic, cueId) : [])];
      corrections.landed(graphic, cueId, figures);
      keepCounts(graphic, cueId);
      return staged.length ? Object.fromEntries(Object.entries(figures).filter(([key]) => !staged.includes(key))) : figures;
    };
  };
  /** A count made on a row that the cue did not hold goes in once it does (list-rules.md L12). */
  const keepCounts = (graphic: string, cueId: string) => {
    // Asked again as it is written, like `ofItsRow`.
    const due = () => corrections.due(graphic, cueId, stagedOf(page(), graphic, cueId));
    if (Object.keys(due()).length === 0) return;
    lateWrite(graphic, writeAfter(saveAfter(page()), () => {
      const write = due();
      if (Object.keys(write).length > 0) page().writeLive(cueId, write);
    }));
  };

  /** What a Take or an Update puts in its update: the cue's values with the live tree and its
   *  live candidate over them, or for a typed cue its envelope beside empty native data. `kept`:
   *  the fields left as another page corrected them (`keptOf`), over the cue's own only. */
  const sendData = (p: GraphicPage, cue: ShowCue, graphic: string, selection: SelectionTake, typed: TypedSend, kept: Record<string, string> = {}): { data: Record<string, string>; typed: { typed?: TypedValues; follow?: TypedFollowMark } } =>
    typed.status === 'ok'
      ? { data: {}, typed: { typed: typed.typed, ...(typed.follow ? { follow: typed.follow } : {}) } }
      : { data: { ...p.cueView(cue).values, ...kept, ...p.resolvedOf(graphic), ...(selection.status === 'ok' ? selection.values : {}) }, typed: {} };

  /** What a Take or an Update sends for a cue's typed data: the page's answer, or, on a page that
   *  sends none, a refusal for a cue that carries it (its native strings are not its data). */
  const typedOf = (p: GraphicPage, cue: ShowCue, graphic: string): TypedSend =>
    p.typedFor ? p.typedFor(cue, graphic) : cue.typed === undefined ? { status: 'none' } : { status: 'refused', reason: 'Typed data does not go on air from here.' };

  /** A live press on a layer airing a cue with typed OGraf data sends nothing from here, and says
   *  why (model/ografTyped.ts, E1.1): its fields are not its native strings, so a figure counted
   *  or read from them would air something the cue does not hold. A pinned block presses here too.
   *  So does a layer still airing typed data after its cue's switch went off (E1.2a): a native
   *  press there would end the typed data before any Take or Update. */
  const typedRefused = (s: VerbSender, cue: ShowCue | null, graphic: string): string | null => {
    if (!cue) return null;
    const why = typedSendRefusal(cue) ?? (page().typedAiring?.(graphic) ? 'Live controls do not reach typed data yet.' : null);
    if (!why) return null;
    s.note(`${cue.label}: ${why}`);
    return `${cue.label}: ${why}`;
  };

  /** A live press that sent nothing, and the sentence the note line said why. */
  const refused = (note: string): PressDone => ({ outcome: 'refused', note });
  /** A press whose shared values are queued (#2617): what it came to once they land. The press
   *  order (`afterPress`) is released at the queueing; only the press's own outcome waits. */
  const outcomeOf = async (ran: PressDone | Queued): Promise<PressDone> =>
    'landed' in ran ? ((await ran.landed) ? ran.done : notMoved(ran.limit)) : ran;
  /** Given up while it was on its way, a shared figure may still count. */
  const notMoved = (limit: AbortSignal | undefined): PressDone =>
    limit?.aborted ? { outcome: 'unknown', note: 'No answer, so this may not have counted. Check the figure.' } : { outcome: 'failed', note: SHARED_NOT_MOVED };
  /** What a live press's send came to: taken by the server for its graphic, overtaken there by a
   *  later press, refused as stale, unanswered (it may still commit), or failed. */
  const doneOf = (sent: Sent, graphic: string): PressDone =>
    !sent.ok
      ? { outcome: sent.stale || sent.replaced ? 'refused' : sent.uncertain ? 'unknown' : 'failed', note: sent.note }
      : reachedOutput(sent, graphic)
        ? { outcome: 'accepted' }
        : { outcome: 'refused', note: 'A later press replaced it.' };

  /**
   * One press bumps a number field ON AIR: a PARTIAL update carrying just that field, plus the same
   * value into the edited cue so the cue and the air cannot drift apart. PARTIAL on purpose: a bump
   * must never publish a half-typed name. A BOUND field takes the other road: the press moves the
   * production tree, counted from the TREE, and nothing is written into this cue (plan §2.7, §2.9).
   */
  const bump = async (sel: VerbSelection, fieldKey: string, delta: number, named?: string): Promise<PressDone> => {
    const s = sender();
    const p = page();
    const { editingCue, selectedGraphic: graphic } = sel;
    // On air with a cue this page does not hold is not off air: there is no cue to count from.
    if (!editingCue || !graphic || !sel.editingIsLive) return refused(graphic && sel.selectedLayerLive ? unheldNote(graphic) : offAirNote(graphic ?? 'The graphic'));
    const typed = typedRefused(s, editingCue, graphic);
    if (typed) return refused(typed);
    const still = instance(s, graphic, editingCue, named);
    if (!still()) return refused(changedNote(graphic));
    const path = p.boundFields(graphic)[fieldKey];
    if (path) {
      // A RELATIVE press (#2617): "+delta on the path", queued at its turn and sent until it lands.
      // The next press waits for this one to be queued, never for it to land, so presses never
      // stack up behind a slow write; the outcome follows the landing.
      const ran = await afterPress(graphic, async (): Promise<PressDone | Queued> => {
        if (!still()) return refused(changedNote(graphic));
        if (!p.boundReady()) return refused('The production data is not read yet.');
        try {
          return { done: { outcome: 'accepted' }, landed: pressBound(p, [{ path, by: delta, ...least(p.pressMin?.(graphic, fieldKey)) }], s.limit) };
        } finally {
          void saveAfter(p);
        }
      });
      return outcomeOf(ran);
    }
    // A live candidate's field comes from its source only: a press would air a figure no
    // revision holds (E7.1). The layer's own candidate counts too, and both are asked again after
    // the wait, which a Take may have moved.
    const fixed = () => p.candidateFields(editingCue).includes(fieldKey) || p.airedCandidateFields(graphic).includes(fieldKey);
    const fixedNote = `${fieldKey.toUpperCase()} shows a live candidate, so it comes from its source.`;
    if (fixed()) {
      s.note(fixedNote);
      return refused(fixedNote);
    }
    return untilWritten(p, graphic, (tells) => afterPress(graphic, async (): Promise<PressDone> => {
      if (!still()) return refused(changedNote(graphic));
      if (fixed()) {
        s.note(fixedNote);
        return refused(fixedNote);
      }
      const from = baseOf(graphic, fieldKey, editingCue.values[fieldKey]) ?? '0';
      const next = io.adjustedValue(from, delta, p.pressMin?.(graphic, fieldKey));
      const unedited = savedAt(p, editingCue.id, [fieldKey]);
      const ofRow = ofItsRow(p, graphic, editingCue.id);
      // The press number the send takes, which it takes at once.
      const stamp = rule.nextStamp();
      const under = runFrom(p, graphic, editingCue.id, { [fieldKey]: from });
      tells.counted({ cueId: editingCue.id, from: under, figures: { [fieldKey]: next }, stamp });
      let sent: Sent;
      let saved: Promise<unknown> | undefined;
      try {
        sent = await sendWith(s, [[{ graphic, msg: { t: 'update', data: { [fieldKey]: next } } }]], 'Update', false, { [fieldKey]: next });
      } finally {
        saved = saveAfter(p);
      }
      if (!sent.ok) s.note(sent.note);
      // Written only once accepted: a refused or failed send writes nothing (the note says why),
      // and a late answer writes nothing over a newer send's figure or a newer saved edit. Written
      // once the press's own save has landed, as the wait before the send did, and outside the
      // press order: the next press waits for this one's send, never its save (W1, `writeAfter`).
      const figures = { [fieldKey]: next };
      const intoCue = (landed: Record<string, string>) => {
        const write = unedited(ofRow(unreplaced(graphic, landed, stamp)));
        if (Object.keys(write).length > 0) p.writeCue(editingCue.id, write);
      };
      if (sent.ok && reachedOutput(sent, graphic)) {
        cleared(graphic, editingCue.id, [fieldKey], stamp);
        tells.writes(writeAfter(saved, () => intoCue(figures)));
      }
      return doubted(p, sent, { graphic, cueId: editingCue.id, stamp, figures, from: under, saved, write: intoCue }) ? { outcome: 'accepted' } : doneOf(sent, graphic);
    }));
  };

  /**
   * A PLUS OR MINUS THAT ALSO COUNTS OFF AIR (quick-rules.md Q5). A shared figure moves in the production's data
   * whatever is on air. A cue's own figure moves on air while the graphic is there, and is written into the
   * graphic's one cue while it is not: after every press of this page there, so the two never count from the
   * same figure.
   */
  const count: GraphicVerbs['count'] = async (graphic, fieldKey, delta, asked = {}) => {
    // Where the figure is at the press, in the shared data or in a cue: a wait may see it connected or renamed.
    const how = { ...asked, path: page().boundFields(graphic)[fieldKey] };
    // One action at a time: whether the graphic takes the next one is known once this one is answered.
    if (!how.own?.()) return countNow(graphic, fieldKey, delta, { ...how, own: undefined });
    const before = actions.get(graphic);
    const run = (before ? within(before, COUNT_WAIT_MS) : Promise.resolve()).then(() => countNow(graphic, fieldKey, delta, how));
    const ended = run.then(() => undefined, () => undefined);
    actions.set(graphic, ended);
    void ended.then(() => { if (actions.get(graphic) === ended) actions.delete(graphic); });
    return run;
  };
  /** Counts to PREVIEW that are not in the cue yet, by cue and field. */
  const countsOut = new Map<string, number>();
  /**
   * A PLUS OR MINUS THAT GOES TO PREVIEW (docs/work-specs/dashboard-pages/waiting-rules.md): on air, it changes the
   * cue's figure and sends nothing. It takes its turn after every press, Take and Out of the graphic and after their
   * writes into the cue, and an Update pressed after it waits for it. Off air it counts as any other does.
   */
  const countToPreview = async (graphic: string, fieldKey: string, delta: number, { cue: drawn }: Pick<CountHow, 'cue'> = {}, turns = 0): Promise<PressDone> => {
    const cueId = holding(graphic);
    if (page().boundFields(graphic)[fieldKey]) return refused(SHARED_CANNOT_WAIT);
    if (!cueId) return countNow(graphic, fieldKey, delta, { cue: drawn, path: undefined, waits: true }, turns);
    if (typeof drawn === 'string' && drawn !== cueId) return refused(changedNote(graphic));
    const at = waitingAt(cueId, fieldKey);
    countsOut.set(at, (countsOut.get(at) ?? 0) + 1);
    const { kept, unread, ...done } = await untilWritten(page(), graphic, () => afterPress(graphic, () => waitNow(graphic, cueId, fieldKey, delta))).finally(() => {
      const left = countsOut.get(at)! - 1;
      if (left > 0) countsOut.set(at, left);
      else countsOut.delete(at);
    });
    if (done.outcome === 'accepted') waiting.missed.over(cueId, [fieldKey]);
    // A press of a row that the cue does not hold yet is none of the cue's figure.
    else if (!unread) waiting.missed.add(cueId, fieldKey);
    const failure = await kept;
    return failure ? { ...done, note: `Counted on this page, but not saved: ${failure}` } : done;
  };
  /** Its turn. */
  const waitNow = async (graphic: string, cueId: string, fieldKey: string, delta: number): Promise<PressDone & { kept?: Promise<string | null>; unread?: true }> => {
    const until = io.now() + COUNT_WAIT_MS;
    const written = async () => {
      const late = lateWrites.get(graphic);
      return !late?.size || within(Promise.all(late), until - io.now());
    };
    /** Why it may not count now, or null. Asked again after each wait. */
    const why = (): string | null => {
      const p = page();
      const cue = p.cueById?.(cueId);
      if (!session.alive()) return ENDED_NOTE;
      if (p.airKnown?.() === false) return `This page has not read yet what is on air, so ${graphic} did not count.`;
      if (!cue || holding(graphic) !== cueId) return changedNote(graphic);
      const doubted = (p.showCues?.() ?? []).find((c) => p.graphicOf(c) === graphic && c.id !== cueId && markers.mayBeUp(graphic, c.id));
      if (doubted) return maybeUpNote(doubted);
      if (typedSendRefusal(cue) || p.typedAiring?.(graphic)) return 'Live controls do not reach typed data yet.';
      if (p.boundFields(graphic)[fieldKey]) return SHARED_CANNOT_WAIT;
      if (p.candidateFields(cue).includes(fieldKey) || p.airedCandidateFields(graphic).includes(fieldKey)) return SOURCE_FIGURE;
      return null;
    };
    const p = page();
    const unread = () => (rowUnread(graphic, cueId, fieldKey) ? { ...refused(`${page().cueById?.(cueId)?.label ?? graphic} is still getting the row that is on air, so this did not count. Press again in a moment.`), unread: true as const } : null);
    const before = why();
    if (before) return refused(before);
    const early = unread();
    if (early) return early;
    const unwritten = 'The press before this one is still being saved, so this one did not count.';
    if (!(await written())) return refused(unwritten);
    if (p.saveTyped) {
      let saved = false;
      const ended = await within(p.saveTyped(cueId).then((ok) => { saved = ok; }), until - io.now());
      if (!ended || !saved) return refused('What is typed in this cue is not saved, so this did not count.');
      if (!(await written())) return refused(unwritten);
    }
    const now = why();
    if (now) return refused(now);
    const late = unread();
    if (late) return late;
    const holds = page().savedValues(cueId)?.[fieldKey] ?? '';
    const airs = baseOf(graphic, fieldKey, undefined) ?? '0';
    let was = waiting.of(cueId, fieldKey);
    // A chosen row's own figure is no copy of what airs, whoever chose it.
    const row = stagedOf(page(), graphic, cueId).includes(fieldKey);
    const stale = !row && was?.stale && was.figure === holds;
    // It is on air by now, sent from another page: this press counts from there.
    if (was && !row && (was.stale || (was.unsure === undefined && was.figure === airs))) was = void waiting.over(cueId, [fieldKey]);
    // A press to air with no answer: whether its figure counts is the operator's to say, and is said once.
    const open = row ? undefined : newestOf(openPresses(graphic, cueId, fieldKey).filter((press) => !press.landed()));
    if (open && open.stamp > Math.max(was?.after ?? 0, asked.get(waitingAt(cueId, fieldKey)) ?? 0)) {
      asked.set(waitingAt(cueId, fieldKey), open.stamp);
      return refused(`The last press on air is not confirmed. The figure is now ${was && was.figure === holds ? holds : airs}. Press again to count from it.`);
    }
    // The cue's own figure where it is the one that waits: counted here, or typed or counted on another page. Else
    // it is an older copy of a press or a correction that is not in the cue yet, and air is right.
    const older = !row && (stale || !!open || corrections.held(graphic, cueId).keys.includes(fieldKey));
    const from = was && was.figure === holds ? holds : older || holds === '' ? airs : holds;
    const figure = io.adjustedValue(from, delta, page().pressMin?.(graphic, fieldKey));
    const takeBack = waiting.put({ graphic, cueId, key: fieldKey, figure }, { from: airs, after: open?.stamp ?? 0, ...(older && holds !== airs ? { over: holds } : {}) });
    const wrote = page().countInto?.(cueId, fieldKey, delta, page().pressMin?.(graphic, fieldKey), from) ?? { note: offAirNote(graphic) };
    if ('note' in wrote) {
      takeBack();
      return { outcome: 'failed', note: wrote.note };
    }
    corrections.edited(cueId, [fieldKey], true);
    corrections.chosen(cueId, { [fieldKey]: figure });
    if (figure === airs) waiting.over(cueId, [fieldKey]);
    return { outcome: 'accepted', kept: wrote.kept };
  };
  /** The press to air that a count to PREVIEW already asked about, by cue and field. */
  const asked = new Map<string, number>();
  const maybeUpNote = (cue: ShowCue) => `The last Take of ${cue.label} got no answer, so it may be on air. Take it again or take it out first.`;
  /** Per graphic, the newest count that plays an action of it. */
  const actions = new Map<string, Promise<void>>();
  /** Whether it ended in time: a save that hangs must not hold a graphic's presses. */
  const within = (work: Promise<unknown>, ms: number): Promise<boolean> => {
    let timer: unknown;
    return Promise.race([
      work.then(() => true, () => true),
      new Promise<boolean>((resolve) => { timer = io.setTimeout(() => resolve(false), ms); }),
    ]).finally(() => io.clearTimeout(timer));
  };
  const countNow = async (graphic: string, fieldKey: string, delta: number, how: CountHow & { path: string | undefined; waits?: true }, turns = 0): Promise<PressDone> => {
    const { own, limit, cue: drawn, path } = how;
    const s = sender();
    const p = page();
    const cues = () => p.showCues?.() ?? [];
    const onAir = () => liveSelection(graphic, cues(), session.air.get().liveCue);
    /** Another cue took the graphic since the button was drawn. */
    const another = () => typeof drawn === 'string' && holding(graphic) !== drawn;
    const moved = () => page().boundFields(graphic)[fieldKey] !== path;
    if (moved()) return refused(changedNote(graphic));
    if (path) {
      if (how.waits) return refused(SHARED_CANNOT_WAIT);
      if (sourceIdOf(path)) return refused(SOURCE_FIGURE);
      const action = holding(graphic) && !another() ? own?.() : null;
      const done = action ? await event(onAir(), action, undefined, undefined, limit) : null;
      // An action that went, or may have, queued its own figure.
      if (done && (done.outcome === 'accepted' || done.outcome === 'unknown' || done.note === SHARED_NOT_MOVED)) return done;
      const landed = await pressBound(p, [{ path, by: delta, ...least(p.pressMin?.(graphic, fieldKey)) }], limit ?? s.limit);
      if (landed) return { outcome: 'accepted', ...(done ? { note: 'Counted, without its animation.' } : {}) };
      return notMoved(limit);
    }
    const pressUp = (): Promise<PressDone> => {
      if (another() || moved()) return Promise.resolve(refused(changedNote(graphic)));
      // The Take of another cue that got no answer: this figure would go to that one.
      const doubted = cues().find((c) => p.graphicOf(c) === graphic && c.id !== holding(graphic) && markers.mayBeUp(graphic, c.id));
      if (doubted) return Promise.resolve(refused(maybeUpNote(doubted)));
      if (how.waits) return turns < 2 ? countToPreview(graphic, fieldKey, delta, { cue: drawn }, turns + 1) : Promise.resolve(refused(changedNote(graphic)));
      const action = own?.();
      return action ? event(onAir(), action) : bump(onAir(), fieldKey, delta);
    };
    // With a Take or an Out of this page still on its way, the press waits to see where it ends.
    if (holding(graphic)) return pressUp();
    /** The one cue the figure is in, or why it may not be counted now. Asked again after each wait. */
    const target = (): ShowCue | PressDone | 'up' => {
      if (isUp(graphic)) return 'up';
      if (p.airKnown?.() === false) return refused(`This page has not read yet what is on air, so ${graphic} did not count.`);
      const [cue, other] = cues().filter((c) => p.graphicOf(c) === graphic);
      if (!cue) return refused(`No cue uses ${graphic}.`);
      if (other) return refused(severalNote(graphic));
      if (moved() || (typeof drawn === 'string' && cue.id !== drawn)) return refused(changedNote(graphic));
      const typed = typedRefused(s, cue, graphic);
      if (typed) return refused(typed);
      if (p.candidateFields(cue).includes(fieldKey)) return refused(`${fieldKey.toUpperCase()} shows a live candidate, so it comes from its source.`);
      if (markers.mayBeUp(graphic, cue.id)) return refused(maybeUpNote(cue));
      return cue;
    };
    const turn = await afterPress(graphic, async (): Promise<PressDone | 'up' | { kept: Promise<string | null> }> => {
      const until = io.now() + COUNT_WAIT_MS;
      const written = async () => {
        const late = lateWrites.get(graphic);
        return !late?.size || within(Promise.all(late), until - io.now());
      };
      const unwritten = () => refused('The press before this one is still being saved, so this one did not count.');
      if (!(await written())) return unwritten();
      const first = target();
      if (first === 'up' || 'outcome' in first) return first;
      if (p.saveTyped) {
        let saved = false;
        const ended = await within(p.saveTyped(first.id).then((ok) => { saved = ok; }), until - io.now());
        if (!ended || !saved) return refused(`What is typed in ${first.label} is not saved, so this did not count.`);
        // The row of a press with no answer may have been heard meanwhile.
        if (!(await written())) return unwritten();
      }
      // The production closed while this waited: it is no longer this page's to write.
      if (!session.alive()) return refused(ENDED_NOTE);
      // A Take pressed meanwhile aired the old figure: the point then goes on air after it.
      const cue = target();
      if (cue === 'up' || 'outcome' in cue) return cue;
      if (inDoubt(p, graphic, cue.id, fieldKey)) {
        cleared(graphic, cue.id, [fieldKey]);
        return refused(`The last press on air got no answer. The figure is now ${p.savedValues(cue.id)?.[fieldKey] ?? '0'}. Press again to count from it.`);
      }
      const wrote = p.countInto?.(cue.id, fieldKey, delta, p.pressMin?.(graphic, fieldKey)) ?? { note: offAirNote(graphic) };
      return 'note' in wrote ? { outcome: 'failed', note: wrote.note } : wrote;
    });
    // A Take pressed since this one's turn began is still on its way: the press waits for it as a new one would.
    if (turn === 'up') return holding(graphic) ? pressUp() : turns < 2 ? countNow(graphic, fieldKey, delta, how, turns + 1) : refused(changedNote(graphic));
    if (!('kept' in turn)) return turn;
    const failure = await turn.kept;
    return { outcome: 'accepted', ...(failure ? { note: `Counted on this page, but not saved: ${failure}` } : {}) };
  };

  const next = async (sel: VerbSelection): Promise<PressDone> => {
    const s = sender();
    const p = page();
    const { selectedCue, selectedGraphic: graphic } = sel;
    if (isServerCue(selectedCue)) {
      if (!sel.selectedPlayoutLive) return refused(offAirNote(selectedCue.label));
      const went = await p.playoutVerb(selectedCue, 'next', 'Next');
      return { outcome: went === true ? 'accepted' : went ? 'unknown' : 'failed' };
    }
    if (!graphic || !sel.selectedLayerLive) return refused(offAirNote(graphic ?? 'The graphic'));
    const vote = !!sel.airCue && !!p.voteFigures?.(graphic).length && !typedSendRefusal(sel.airCue) && !p.typedAiring?.(graphic);
    const sendNext = async (items: ControlSendItem[]) => {
      const sent = await sendWith(s, [items], 'Next');
      if (!sent.ok) s.note(sent.note);
      return doneOf(sent, graphic);
    };
    if (!vote) return sendNext([{ graphic, msg: { t: 'next' } }]);
    // A vote's Continue carries the cue's figures, so like any live press it goes after the press
    // before it on the layer, and only while that cue still holds it.
    const still = instance(s, graphic, sel.airCue);
    if (!still()) return refused(changedNote(graphic));
    return afterPress(graphic, async () => (still() ? sendNext([...figuresFor(p, sel, graphic), { graphic, msg: { t: 'next' } }]) : refused(changedNote(graphic))));
  };

  const step = async (sel: VerbSelection, op: OgrafStepOp) => {
    const s = sender();
    const graphic = sel.selectedGraphic;
    if (!graphic || !sel.selectedLayerLive) return;
    const outputs = page().stepOutputs?.() ?? null;
    if (outputs) return s.note(outputs);
    const sent = await sendWith(s, [[{ graphic, msg: { t: 'step', step: op } }]], 'Step');
    if (sent.ok) return;
    // Migration 0166 waits for a quiet moment on the live database, so a page can be ahead of it.
    s.note(sent.note.includes('not a control command') ? 'Step controls are not available yet: the server has not been updated.' : sent.note);
  };

  /** One graphic off; the sender moves its marker from the answer. */
  const clearOne = (s: VerbSender, graphic: string) => behind([graphic], clearOn(s, graphic));
  const clearOn = async (s: VerbSender, graphic: string): Promise<DockOutcome> => {
    // The layer knows an Out is on its way, so no correction follows it out or overtakes it.
    const captured = page().selectionAired(graphic, '', { status: 'none' }, true);
    const sent = await sendWith(s, [clearCueItems(graphic)], 'Out');
    if (!sent.ok) {
      s.note(sent.note);
      captured.undo(sent);
      return notLanded(sent.note, sent);
    }
    if (reachedOutput(sent, graphic)) captured.landed();
    else captured.undo();
    return { ok: true, note: '' };
  };

  const outOf: GraphicVerbs['outOf'] = (cueIds, press = pressed()) => {
    for (const id of cueIds) newest(outs.cues, id, press);
  };
  /** What is out on the graphic now is answered, or 4 s are over. */
  const outsAnswered = async (graphic: string): Promise<void> => {
    let timer: unknown;
    const limit = new Promise<void>((resolve) => { timer = io.setTimeout(resolve, RESEND_WINDOW_MS); });
    await Promise.race([Promise.all([...rule.outs(graphic), markers.answered(graphic)]), limit]);
    io.clearTimeout(timer);
  };
  /** One command of a press (`made`), an Out that leaves late: whether a Take pressed since has the graphic.
   *  That Take's answer is waited for, 4 s at most: one that failed holds nothing, and the Out goes. A newer Take
   *  pressed while it waits is waited for in its turn, and refused, leaves the graphic to the one that landed (#4934). */
  const takenSince = async (graphic: string, made: number, takes = handTakes, landings = handLanded): Promise<boolean> => {
    const newestTake = () => takes.get(graphic) ?? 0;
    for (let seen = made; newestTake() > seen; ) {
      seen = newestTake();
      await outsAnswered(graphic);
    }
    const landed = landings.get(graphic);
    const at = onLayer(graphic);
    return !!landed && landed.press > made && !!at && (at === landed.cue || at === lastTaken.get(graphic));
  };
  const takenAfter: GraphicVerbs['takenAfter'] = (graphic, made) => (handTakes.get(graphic) ?? 0) > made && takenSince(graphic, made);
  const outOver: GraphicVerbs['outOver'] = (graphic, cueIds) => {
    const out = markers.outOn(graphic);
    if (!out.length) return null;
    const foreign = (cue: string | null) => cue !== null && !cueIds.has(cue);
    return out[out.length - 1] && !out.some(foreign) && !foreign(markers.heardUp(graphic)) ? 'behind' : 'wait';
  };
  const answered: GraphicVerbs['answered'] = async (graphic, made) => {
    const before = takenElsewhere.get(graphic);
    await outsAnswered(graphic);
    if (await takenSince(graphic, made, takesPressed, landedHere)) return 'here';
    return takenElsewhere.get(graphic) === before ? null : 'elsewhere';
  };
  const allOutPressed = () => (outs.all = pressed());

  /** WHETHER AN OUT MADE FOR ONE CUE GOES (fix-4863.md G1, G2). It waits only while this page's own press
   *  of another cue is out there, 4 s at most. */
  const judgeOut: GraphicVerbs['judgeOut'] = async (graphic, cueId, lost = false) => {
    const at = onLayer(graphic);
    if (!at || at === cueId) return { goes: true };
    const from = presses;
    const later = () => (takesPressed.get(graphic) ?? 0) > from;
    const again = () => later() && lastTaken.get(graphic) === cueId;
    if (rule.outs(graphic).length) {
      let timer: unknown;
      let late = false;
      const limit = new Promise<void>((resolve) => { timer = io.setTimeout(() => { late = true; resolve(); }, RESEND_WINDOW_MS); });
      // A Take pressed while it waits is waited for too: one of this cue replaces the Out.
      for (let own = rule.outs(graphic); own.length && !late && !again(); own = rule.outs(graphic)) await Promise.race([Promise.all(own), limit]);
      io.clearTimeout(timer);
      if (again()) return { goes: false };
      if (late) {
        const last = lastTaken.get(graphic);
        // A later Take that failed meanwhile holds nothing: neither due nor on air.
        const stands = later() && (onLayer(graphic) === last || session.air.get().liveCue[graphic] === last);
        return stands ? { goes: false, up: last, later: true } : { goes: true, up: at };
      }
    }
    const up = session.air.get().liveCue[graphic];
    if (!up || up === cueId) return { goes: true };
    // The marker went back to what was up before a Take that was never answered, which may still be what airs.
    return { goes: lost && !later() && markers.mayBeUp(graphic, cueId), up };
  };

  /**
   * A BOUND PRESS (obs-scene-operations AC-2, ./dockPress.ts judges it first): the Take or the Out
   * its button showed, on one graphic cue, never a toggle, and what it came to. A Take is the cue's
   * own Take (`take`), an Out its graphic's Out (`out`), with their notes. `by` 'ready': one command of a
   * scene's Ready (./sceneReady.ts), whose Out is dropped when late as its Take is (#4830 L11).
   */
  const press = async (cue: ShowCue, action: 'take' | 'out', by: 'button' | 'ready' | 'lost', made?: number): Promise<DockOutcome> => {
    const s = { ...sender(), ...(made === undefined ? {} : { press: made }) };
    const p = page();
    const gone = notLanded(`${cue.label}: its graphic is no longer in this production`);
    const graphic = isGraphicCue(cue) ? p.graphicOf(cue) : null;
    if (!graphic) return gone;
    // A Ready is dropped whole: its Outs, and the Outs a Take of it sends after itself, too (L11).
    const ready = by === 'ready' ? ({ as: 'all', again: 'press Ready again' } as const) : undefined;
    if (action === 'out') {
      if (ready) {
        outPressed(s.press, graphic);
        if (made !== undefined && (await takenSince(graphic, made))) return notLanded(REPLACED_NOTE, { replaced: true });
        return clearOne({ ...s, dropLate: ready }, graphic);
      }
      newest(outs.cues, cue.id, s.press);
      const { goes, up, later } = await judgeOut(graphic, cue.id, by === 'lost');
      // All out, or Stop sending, was pressed while it waited.
      if (s.stop?.aborted) return notLanded('');
      const other = up ? p.cueById?.(up)?.label : undefined;
      if (goes) {
        if (up) s.note(by === 'lost' ? `Out of ${cue.label} went, though its Take had no answer: another cue on ${graphic} may have gone off instead.` : `Out went without an answer to the Take of ${other ?? 'another cue'}: it may have gone off too.`);
        return clearOne(s, graphic);
      }
      return up ? { ...notLanded(leftOnNote(cue.label, graphic, other, later)), leftOn: up } : notLanded('');
    }
    const taken = await takeGraphicWith({ ...s, dropLate: ready ?? TAKE_AGAIN }, p, cue, 'Take');
    if (!taken) return gone;
    if (taken.ok) {
      p.noteStep(cue);
      return { ok: true, note: taken.note, ...unfinished(taken) };
    }
    s.note(taken.note);
    return notLanded(taken.note, taken);
  };

  const out = async (sel: VerbSelection) => {
    const s = sender();
    const p = page();
    const { selectedCue, selectedGraphic: graphic } = sel;
    if (selectedCue && isControlCue(selectedCue)) {
      await p.outControl?.(selectedCue);
      return;
    }
    if (isServerCue(selectedCue)) {
      if (sel.selectedPlayoutLive) await p.playoutVerb(selectedCue, 'out', 'Out');
      return;
    }
    if (!graphic) return;
    outPressed(s.press, graphic);
    if (sel.selectedLayerLive) await clearOne(s, graphic);
  };

  /** A named graphic's Out and what it came to, whichever cue holds it (a multiview card's row). */
  const outGraphic: GraphicVerbs['outGraphic'] = (graphic, say, made) => {
    const s = sender(say);
    outPressed(made ?? s.press, graphic);
    if (made === undefined) return clearOne(s, graphic);
    return takenSince(graphic, made).then((since) => (since ? notLanded(REPLACED_NOTE, { replaced: true }) : clearOne(s, graphic)));
  };

  /** All out's rows: what is up first, then what a folder may still send. */
  const allOutRows = (up: readonly string[], ending: Ending | null) => ({
    clears: withEnds(clearAllCueBatches([...up]), ending?.ends ?? null),
    others: ending ? withEnds(clearAllCueBatches(ending.graphics), { ...ending.ends, idle: true }) : [],
  });
  // From the records as they stand, never a render's: read as All out is pressed, before anything is
  // stopped, since a Take that is stopped is neither on its way nor owed until its failure is booked.
  // Unpublished, no Take can be on another screen's air.
  const takesUnanswered: GraphicVerbs['takesUnanswered'] = () => {
    const p = sender();
    return p.published ? [...new Set([...markers.takesOut(), ...Object.keys(p.debts().owedTakes())])] : [];
  };
  /** The graphics a late All out left to another page's Take, named (#5092). */
  const leftNote = (sent: Sent) => (sent.ok && sent.newer?.length ? newerNote(io.nameList(sent.newer)) : '');
  const outAll: GraphicVerbs['outAll'] = (up, ending) => {
    const s = sender();
    outs.all = s.press ?? 0;
    const all = [...up, ...ending.graphics];
    const settle = pressOuts(page().selectionAired, all);
    const { clears, others } = allOutRows(up, ending);
    return behind(all, sendWith(s, [...clears, ...others], 'All out', true).then((sent) => {
      settle(sent);
      if (sent.ok) return { ok: true, note: leftNote(sent) };
      ending.missed();
      s.note(sent.note);
      return notLanded(sent.note, sent);
    }));
  };

  /** Play a named graphic off air, if it is up. */
  const takeOff = async (graphic: string) => {
    const s = sender();
    const p = page();
    outPressed(s.press, graphic);
    if (!p.liveCue[graphic]) return;
    await clearOne(s, graphic);
  };

  /** Clear the screen: every server cue this page put up goes off where it was taken, then whatever
   *  plays on a slot this rundown uses that no cue names, then every graphic this page or the
   *  server's heads say is up, in one send. */
  const allOut: GraphicVerbs['allOut'] = async (server, takes) => {
    if (!session.alive()) return;
    const doubt = takesUnanswered();
    const s = sender();
    // What another page puts on air from here on is newer than this All out (#5092).
    s.mark = s.published ? io.logMark(s.published) : null;
    // Nothing pressed before the panic is sent after it, and a press made while All out cuts the
    // server's layers below is a press made after it (#2655 R7a): the line is drawn here, first.
    // An earlier All out still being sent goes on (#2656).
    io.stopSending?.({ keepAllOuts: true });
    if (io.stopGeneration) s.madeIn = io.stopGeneration();
    outs.all = s.press ?? 0;
    const p = page();
    // A folder's Take still being sent sends nothing more, and what of it lands after is cut too:
    // nothing airs after the panic control. Every One-by-one folder starts again from its first cue.
    const oscOuts = p.stopFolders();
    const ografCleared = p.clearOgraf?.();
    let ografFailures: string[] = [];
    let takeFailures: string[] = [];
    let graphicSaid = '';
    let leftSaid = '';
    // The panic control cuts, as it always did, whatever fade out a clip is set to.
    const cutFailures: string[] = [];
    let lastCutNote = '';
    const beside: Promise<string | null>[] = [];
    for (const layer of p.livePlayoutLayers) {
      const how = takes?.of(layer.cue);
      if (how === 'cut') continue;
      if (server && how === 'beside') {
        beside.push(server.cut(layer.cue).then((cut) => (cut && !cut.ok ? cut.note : null)));
        continue;
      }
      if (!server) {
        await p.playoutVerb(layer.cue, 'out', 'All out', { cut: true });
        continue;
      }
      const cut = await server.cut(layer.cue);
      if (!cut) continue;
      lastCutNote = cut.note;
      if (!cut.ok) cutFailures.push(cut.note);
    }
    // What the offline clear took off CasparCG while the send was still going (below): said with
    // every later report, so the operator never loses the step it asks of them.
    let unloaded = '';
    // The On Out messages go alongside the clears; their failures are only waited for to be said.
    const report = async (graphicFailure?: string) => {
      if (graphicFailure) graphicSaid = graphicFailure;
      const oscFailures = (await oscOuts) ?? [];
      const said = [...cutFailures, ...takeFailures, ...oscFailures, ...ografFailures, graphicSaid, leftSaid].filter(Boolean).join(' ');
      const note = (said && unloaded ? `${said.replace(/\.?$/, '.')} ${unloaded}` : said || unloaded) || lastCutNote;
      if (note) (server?.report ?? s.note)(note);
    };
    void ografCleared?.then((failures) => {
      ografFailures = failures;
      if (failures.length) return report();
    });
    void takes?.failed.then((failures) => {
      takeFailures = failures;
      if (failures.length) return report();
    });
    for (const cut of beside) void cut.then((failure) => {
      if (!failure) return;
      cutFailures.push(failure);
      return report();
    });
    await p.outUnnamed(takes?.slots);
    // WHAT THE SERVER SAYS IS ON, not only what this page believes (AC-13): a graphic whose cue
    // marker went missing, or one a renderer kept across a republish, is cleared too, and so is one a
    // Take of this page may have put up, whatever the Take came to (#5089).
    const cleared = allOutTargets({
      local: p.liveLayers.map((l) => l.graphic),
      doubt,
      heads: s.published ? io.headsSay(s.published) : null,
      all: p.graphics.map((g) => g.name),
      published: !!s.published,
      keep: p.sceneGraphics?.(),
    });
    // What a folder may still send on this page or another goes off with it, after what is up: nothing
    // below waits for these, or judges the clear by them (fix-4862.md F9).
    const ending = s.published ? p.endFolders?.(cleared) ?? null : null;
    const { clears, others } = allOutRows(cleared, ending);
    const settleOthers = others.length ? pressOuts(p.selectionAired, ending!.graphics) : null;
    const notEnded = 'What a folder was still to send may go on air: the message to the other pages did not arrive. Press All out again.';
    if (cleared.length === 0) {
      if (others.length) {
        void sendWith(s, others, 'All out', true).then((sent) => {
          settleOthers?.(sent);
          leftSaid = leftNote(sent);
          if (sent.ok) return leftSaid ? report() : undefined;
          ending!.missed();
          return report(notEnded);
        });
      }
      return report();
    }
    p.clearing(true);
    // Each Out is a press on its layer: no correction follows it out or overtakes it.
    const settleOuts = pressOuts(p.selectionAired, cleared);
    // SENT UNTIL IT LANDS (#2656), but neither the offline clear nor the panic button waits for
    // that. Still being sent as the old 4 s window ends, it takes this production's renderer off
    // CasparCG through the Bridge (offline-clear O1), said only when something came off, and All out
    // can be pressed again; the send goes on, "still sending" beside Stop sending.
    const slow = 'All out did not reach the cloud in time.';
    let bridged: Promise<void> | undefined;
    let clearsLanded = false;
    const stillSending = () => {
      if (bridged || clearsLanded) return;
      p.clearing(false);
      bridged = p.clearThroughBridge(slow).then((said) => {
        if (said === slow) return;
        unloaded = said;
        return report();
      });
    };
    try {
      const sent = await behind(cleared, new Promise<Sent>((resolve, reject) => {
        const landed = (sofar: VerbSent) => {
          clearsLanded = true;
          leftSaid = leftNote({ ok: true, ...sofar });
          resolve({ ok: true, ...sofar });
        };
        sendWith(s, [...clears, ...others], 'All out', true, undefined, stillSending, undefined, undefined, others.length ? { batches: clears.length, landed } : undefined).then((all) => {
          settleOthers?.(all);
          if (!all.ok) ending?.missed();
          const left = leftNote(all);
          const more = clearsLanded && left !== '' && left !== leftSaid;
          if (left) leftSaid = left;
          if (clearsLanded && !all.ok) void report(notEnded);
          else if (more) void report();
          resolve(all);
        }, reject);
      }));
      await bridged;
      settleOuts(sent);
      if (!sent.ok) {
        await report(await p.clearThroughBridge(sent.note));
        return;
      }
      // A graphic this page pressed again while the All out was on its way stays as that later
      // press left it (the server skipped it, protocol 2): the heads are not asked about it.
      const off = cleared.filter((g) => !leftAlone(sent).includes(g));
      // Clearing… until the heads say each is off; one still on is named, never assumed gone.
      const still = s.published ? await io.headsStillOn(s.published, off, ALL_OUT_CONFIRM_MS) : [];
      await report(still.length > 0 ? await p.clearThroughBridge(`All out did not clear ${io.nameList(still)}`) : undefined);
    } finally {
      // Released already at 4 s: a later All out may be clearing now.
      if (!bridged) p.clearing(false);
    }
  };

  /** The data that belongs to AIR: the cue live on the selected layer, draft included. Events and
   *  snaps act on the live graphic, so their values come from ITS cue, read when they send. A live
   *  candidate's fields are what its aired instance shows; with no instance here they are left out,
   *  so the layer keeps what it shows rather than the cue's prepared text (E7.1). `kept`: the fields
   *  another page just corrected, as they are on air (`keptOf`). */
  const airValues = (p: GraphicPage, sel: VerbSelection, kept: Record<string, string> = {}): Record<string, string> => {
    if (!sel.airCue) return {};
    const cues = { ...p.cueView(sel.airCue).values, ...kept };
    const counted = sel.selectedGraphic ? asPressed(p, sel.selectedGraphic, sel.airCue.id, cues, kept).values : {};
    const values = { ...cues, ...counted };
    // The next row, chosen and not yet sent: only a Take or an Update airs it (list-rules.md L2).
    if (sel.selectedGraphic) {
      for (const key of stagedOf(p, sel.selectedGraphic, sel.airCue.id)) {
        const airs = baseOf(sel.selectedGraphic, key, undefined);
        if (airs === undefined) delete values[key];
        else values[key] = airs;
      }
      // A figure that waits for an Update stays behind the same way (waiting-rules.md S6).
      const wait = new Set([...waitingIn(sel.airCue.id, cues).map(({ key }) => key), ...(p.waitsFor?.(sel.selectedGraphic) ?? []).filter((key) => key in values && !(key in counted))]);
      for (const key of wait) {
        const airs = baseOf(sel.selectedGraphic, key, undefined);
        if (airs !== undefined) values[key] = airs;
      }
    }
    // A bound field is the production tree's, as in a Take. With nothing in the tree it is left as air
    // has it: its cue's own text is often the graphic's sample (#4119).
    if (sel.selectedGraphic) {
      for (const key of Object.keys(p.boundFields(sel.selectedGraphic))) delete values[key];
      Object.assign(values, p.boundNow(sel.selectedGraphic));
    }
    // The cue's own candidate fields, and every field the layer protects: a candidate's Take may
    // have reached the output while the marker still names this cue (E7.1).
    const fields = [...new Set([...p.candidateFields(sel.airCue), ...(sel.selectedGraphic ? p.airedCandidateFields(sel.selectedGraphic) : [])])];
    if (fields.length === 0) return values;
    const own = Object.fromEntries(Object.entries(values).filter(([key]) => !fields.includes(key)));
    const aired = sel.selectedGraphic ? p.airedCandidate(sel.selectedGraphic, sel.airCue.id) : null;
    return aired ? { ...own, ...aired } : own;
  };

  /**
   * A VOTE BOARD'S FIGURES RIDE ITS BOARD PRESSES (#2725). Stop in Interaction rewrites the result
   * cue to its final counts ("voting closed") but airs nothing; Close voting, Show result, Call the
   * winner and Continue are the operator's presses on that board, so each sends the on-air cue's
   * figures as an update ahead of its event, in the same batch. The update writes fields only and
   * the event alone moves the board. A bound field is the tree's, and a field the press moves
   * rides its own payload, so neither is sent here.
   */
  const figuresFor = (p: GraphicPage, sel: VerbSelection, graphic: string, skip: readonly string[] = []): ControlSendItem[] => {
    const keys = p.voteFigures?.(graphic) ?? [];
    if (keys.length === 0 || !sel.airCue) return [];
    const values = airValues(p, sel);
    const bound = p.boundFields(graphic);
    const data = Object.fromEntries(keys.filter((key) => !bound[key] && !skip.includes(key) && values[key] !== undefined).map((key) => [key, values[key]]));
    return Object.keys(data).length > 0 ? [{ graphic, msg: { t: 'update' as const, data } }] : [];
  };

  const pressEvent = async (s: VerbSender, p: GraphicPage, sel: VerbSelection, button: ControlButton, graphic: string, bound: Record<string, string>, movedList: string[], still: () => boolean, reset: Reset | null, tells: PressTells, limit: AbortSignal | undefined): Promise<PressDone | Queued> => {
    const candidateKeys = () => [...(sel.airCue ? p.candidateFields(sel.airCue) : []), ...p.airedCandidateFields(graphic)];
    // A countdown's minute counts by itself, so it goes without its length where a live candidate
    // gives the length, or where this page knows neither the cue on air nor the length. A shared
    // length that is still empty is not known either: one more than nothing would end the count.
    const length = button.countLength;
    const notKnown = (key: string) => (bound[key] ? p.boundReady() && !String(p.boundNow(graphic)[key] ?? '').trim() : !sel.airCue && baseOf(graphic, key, undefined) === undefined);
    if (length && (candidateKeys().includes(length) || notKnown(length))) {
      const { [length]: _own, ...adjust } = button.adjust ?? {};
      button = { ...button, adjust };
      movedList = movedList.filter((key) => key !== length);
    }
    // An event may READ a live candidate's fields, never move one: that figure would be in no
    // revision (E7.1).
    // Asked after the wait for the press before it, which a Take may have moved.
    const candidate = (): string | null => {
      const fixed = candidateKeys();
      const moving = movedList.filter((key) => fixed.includes(key));
      if (moving.length === 0) return null;
      const why = `${moving.map((key) => key.toUpperCase()).join(', ')} shows a live candidate, so it comes from its source.`;
      s.note(why);
      return why;
    };
    const before = candidate();
    if (before) return refused(before);
    if (!still()) return refused(changedNote(graphic));
    const values = airValues(p, sel, sel.airCue ? keptOf(graphic, sel.airCue).values : {});
    // Of a cue that holds the next row, what a figure counts from where nobody knows what is on air.
    const prepared = sel.airCue ? p.cueView(sel.airCue).values : {};
    // A press that would move a SHARED value waits for the tree, and the EVENT waits with it.
    if (movedList.some((key) => bound[key]) && !p.boundReady()) return refused('The production data is not read yet.');
    // A field the press MOVES counts from what AIR shows; a field it only READS is the cue's own
    // value; a BOUND field reads from the production tree (plan §2.7).
    const moved = new Set(movedList);
    const boundValues = p.boundNow(graphic);
    const valueOf = (key: string) =>
      bound[key]
        ? boundValues[key] ?? (moved.has(key) && button.adjust && key in button.adjust ? '0' : undefined)
        : moved.has(key)
          ? (baseOf(graphic, key, undefined) ?? values[key] ?? prepared[key] ?? (button.adjust && key in button.adjust ? '0' : ''))
          : values[key];
    const { payload, fields: adjusted } = io.pressSend(button, bound, valueOf);
    // One press per bound field the button moves, each with its own delta, declared figure or line.
    // A list press is the operation and its line, never a list counted from this page's tree: the
    // server decides on the stored list (#2631), so a remove of a line this page has not seen yet
    // still goes. A source that reads empty moves nothing. Read with the payload, before the send books
    // this press's own figures, so a button that also moves its source adds the line it showed.
    const lines = (moves: Record<string, string> | undefined) =>
      Object.entries(moves ?? {}).flatMap(([key, source]) => {
        const line = String(valueOf(source) ?? '').trim();
        return bound[key] && line ? [{ path: bound[key], line }] : [];
      });
    const presses: BoundPress[] = [
      ...Object.entries(button.adjust ?? {}).flatMap(([key, by]) => (bound[key] ? [{ path: bound[key], by, ...least(button.min?.[key]) }] : [])),
      ...Object.entries(button.set ?? {}).flatMap(([key, text]) => (bound[key] ? [{ path: bound[key], text }] : [])),
      ...lines(button.add).map(({ path, line }) => ({ path, add: line })),
      ...lines(button.remove).map(({ path, line }) => ({ path, remove: line })),
    ];
    // What each declared figure replaces, for Undo; one nobody can say leaves nothing to undo.
    const replaced = Object.entries(button.set ?? {}).map(([key, set]): Omit<ResetValue, 'was'> & { was: string | undefined } => {
      const path = bound[key];
      const was = path ? boundValues[key] : (baseOf(graphic, key, undefined) ?? values[key]);
      const cueId = sel.airCue?.id;
      return { key, set, was, path, cue: cueId ? [p.savedValues(cueId)?.[key], p.unsavedValues?.(cueId)?.[key]] : [] };
    });
    const inDoubt = replaced.some(({ path }) => path && [...boundOut].some(({ presses }) => presses.some((q) => q.path === path)));
    const msg = payload ? { t: 'event' as const, event: button.event, payload } : { t: 'event' as const, event: button.event };
    // THE SHARED VALUE MOVES ONLY IF THE EVENT WENT: the tree write is a separate row, so nothing
    // but this order keeps the two in step.
    const unedited = sel.airCue ? savedAt(p, sel.airCue.id, Object.keys(adjusted)) : null;
    const ofRow = sel.airCue ? ofItsRow(p, graphic, sel.airCue.id) : null;
    // The press number the send takes, which it takes at once.
    const counts = Object.fromEntries(Object.keys(adjusted).map((key) => [key, String(valueOf(key) ?? '')]));
    const from = sel.airCue ? runFrom(p, graphic, sel.airCue.id, counts) : counts;
    const stamp = rule.nextStamp();
    if (sel.airCue) tells.counted({ cueId: sel.airCue.id, from, figures: adjusted, stamp });
    let outcome: Sent;
    let saved: Promise<unknown> | undefined;
    try {
      outcome = await sendWith(s, [[...figuresFor(p, sel, graphic, movedList), { graphic, msg }]], `Event ${button.event}`, false, adjusted);
    } finally {
      saved = saveAfter(p);
    }
    if (!outcome.ok) s.note(outcome.note);
    const sent = outcome.ok ? outcome : null;
    // Not `leftAlone`: an event that landed moves the tree even when a later press followed it.
    const went = !!sent && ![...sent.skipped, ...sent.superseded].includes(graphic);
    // Accepted live values are persisted only then, outside preparation history: a refused or
    // failed press writes nothing into the cue, and a late answer nothing a newer send replaced.
    // Written once the press's own save has landed, outside the press order (`writeAfter`).
    const airCue = sel.airCue;
    if (unedited && ofRow && airCue) {
      const intoCue = (landed: Record<string, string>) => {
        const kept = unedited(ofRow(unreplaced(graphic, landed, stamp)));
        if (Object.keys(kept).length > 0) p.writeLive(airCue.id, kept);
      };
      if (went) {
        cleared(graphic, airCue.id, Object.keys(adjusted), stamp);
        tells.writes(writeAfter(saved, () => intoCue(adjusted)));
      }
      // Its shared figures were never queued, so only a press without any is known to have gone whole.
      if (doubted(p, outcome, { graphic, cueId: airCue.id, stamp, figures: adjusted, from, saved, write: intoCue }) && presses.length === 0) return { outcome: 'accepted' };
    }
    // ITS SHARED VALUES FOLLOW THE EVENT'S OUTCOME (fix-2617 R8a): went, they move; unknown (no
    // answer, so it may still commit), its relative presses are queued all the same, since each
    // lands once; refused, or failed with an answer, nothing moves.
    const unknown = !outcome.ok && outcome.uncertain === true;
    if (!went && !unknown) return doneOf(outcome, graphic);
    if (reset) {
      const { before } = reset;
      if (inDoubt) reset.unknown = true;
      else if (replaced.some(({ was, set }) => was !== set)) {
        if (replaced.every((value): value is ResetValue => value.was !== undefined)) reset.values = replaced;
      } else if (before && before.graphic === graphic && before.cueId === reset.cueId) {
        // Pressed twice: it replaced nothing, so Undo of it brings back what the first one replaced.
        reset.values = before.values;
        reset.unknown = before.unknown;
        reset.written = before.written;
      }
    }
    // An agent's press given up moves nothing more (`under`).
    const landed = presses.length > 0 && !(unknown && s.limit?.aborted) ? pressBound(p, presses, limit ?? s.limit) : null;
    if (!went) return doneOf(outcome, graphic);
    const done: PressDone = { ...doneOf(outcome, graphic), ...(payload ? { sent: payload } : {}) };
    return landed ? { done, landed, limit } : done;
  };

  /**
   * A FOREIGN OGraf CUSTOM ACTION (E2.1): the live cue's kept typed arguments in E1's action envelope,
   * validated whole after the wait, sent only to outputs that read typed actions. It moves no field
   * and no tree, and the arguments are never read from text: refused, nothing goes and nothing kept
   * changes, with the reason on the note line. A panel key's own `args` (E6.2) take the place of the
   * cue's, validated the same way; the cue and its instance are the button's.
   */
  const pressTyped = (s: VerbSender, p: GraphicPage, sel: VerbSelection, button: ControlButton, graphic: string, still: () => boolean, args?: Record<string, unknown>): Promise<PressDone> =>
    afterPress(graphic, async (): Promise<PressDone> => {
      await p.flush();
      if (!still()) return refused(changedNote(graphic));
      const cue = sel.airCue;
      if (!cue) return refused(unheldNote(graphic));
      const read: TypedActionSend = typedReadOnly(cue)
        ? { status: 'refused', reason: typedSendRefusal(cue) ?? '' }
        : p.typedActionFor
          ? p.typedActionFor(cue, graphic, button.event, args)
          : { status: 'refused', reason: 'Typed actions do not go on air from here.' };
      if (read.status === 'refused') {
        s.note(`${cue.label}: ${read.reason}`);
        return refused(`${cue.label}: ${read.reason}`);
      }
      const outcome = await sendWith(s, [[{ graphic, msg: { t: 'event' as const, event: button.event, typed: read.typed } }]], `Event ${button.event}`);
      if (!outcome.ok) s.note(outcome.note);
      return doneOf(outcome, graphic);
    });

  /** Fire a machine event on the live graphic, after the live press before it on its graphic. */
  const event = (sel: VerbSelection, button: ControlButton, named?: string, args?: Record<string, unknown>, limit?: AbortSignal): Promise<PressDone> => {
    const s = sender();
    const p = page();
    const graphic = sel.selectedGraphic;
    if (!graphic || !sel.selectedLayerLive) return Promise.resolve(refused(offAirNote(graphic ?? 'The graphic')));
    if (button.typed) {
      const still = instance(s, graphic, sel.airCue, named);
      if (!still()) return Promise.resolve(refused(changedNote(graphic)));
      return pressTyped(s, p, sel, button, graphic, still, args);
    }
    const typed = typedRefused(s, sel.airCue, graphic);
    if (typed) return Promise.resolve(refused(typed));
    const still = instance(s, graphic, sel.airCue, named);
    if (!still()) return Promise.resolve(refused(changedNote(graphic)));
    const bound = p.boundFields(graphic);
    const moved = io.movedKeys(button);
    // Known from the press on, so an Undo pressed before the answer is this press's.
    const before = lastReset;
    const reset: Reset | null = button.set && sel.airCue ? { graphic, cueId: sel.airCue.id, label: button.label, at: io.now(), values: null, before } : null;
    if (reset) lastReset = reset;
    if (before) before.before = null;
    return untilWritten(p, graphic, (tells) => afterPress(graphic, () =>
      pressEvent(s, p, sel, button, graphic, bound, moved, still, reset, tells, limit).finally(() => {
        // Refused, or it had nothing to replace: the reset before it stands.
        if (reset && !reset.values && !reset.unknown && lastReset === reset) lastReset = before?.values || before?.unknown ? before : null;
      }),
    )).then(outcomeOf);
  };

  /**
   * UNDO OF A RESET (#4201): the values a press with declared figures ("New game") replaced go back,
   * on air while its cue is still up and into the cue either way; a shared value goes back in the
   * production data. Only while every one of them still reads what the press set: a score given since
   * is never written over. The board's state is not touched. The newest press is kept, for a few
   * minutes, and one Undo uses it up unless its send failed. Null when there is none.
   */
  const undoReset = (): Promise<PressDone> | null => {
    const pressed = resetNow();
    if (!pressed) return null;
    const { graphic, cueId, label } = pressed;
    const s = sender();
    const p = page();
    const say = (note: string): PressDone => {
      s.note(note);
      return refused(note);
    };
    const changed = () => say(`${graphic} has changed since ${label}, so Undo left it as it is.`);
    const run = async (tells: PressTells): Promise<PressDone | Queued> => {
      // Only the reset this Undo was pressed for. Refused (which it said), used up or followed by
      // another, it leaves nothing here: the one before it may be another graphic's, or too old.
      const last = lastReset;
      if (last !== pressed) return refused(`There is no ${label} to undo.`);
      if (!last.values) {
        lastReset = null;
        return say(`${label} cannot be undone: a shared value was still on its way.`);
      }
      // Read again only once this page's own presses of the shared values are in the tree: another one
      // may have been pressed while this waited.
      if (boundOut.size > 0 && last.values.some(({ path }) => path)) return changed();
      const holds = holding(graphic);
      if (holds === false) return say(changedNote(graphic));
      const { values, tried, written } = last;
      const bound = p.boundFields(graphic);
      if (values.some(({ path }) => path) && !p.boundReady()) return refused('The production data is not read yet.');
      lastReset = null;
      const live = holds === cueId;
      const staged = live ? stagedOf(p, graphic, cueId) : [];
      const saved = p.savedValues(cueId);
      const shared = p.boundNow(graphic);
      const stands = ({ key, set, was, path, cue }: ResetValue) => {
        if (bound[key] !== path) return false;
        const is = (value: string | undefined) => value === set || (tried === true && value === was);
        if (path) return is(shared[key]);
        // The press's own write into the cue may still be on its way: the cue then reads as it did.
        // A field that holds the next row says nothing of this one.
        const kept = staged.includes(key) || (written ? [set] : [set, was, ...cue]).includes(saved?.[key]);
        return live ? kept && is(baseOf(graphic, key, saved?.[key])) : saved?.[key] === set;
      };
      if (!values.every(stands)) return changed();
      const own = values.filter(({ path }) => !path);
      const data = Object.fromEntries(own.map(({ key, was }) => [key, was]));
      const presses = values.flatMap(({ path, was }) => (path ? [{ path, text: was }] : []));
      const unedited = savedAt(p, cueId, Object.keys(data));
      const ofRow = live ? ofItsRow(p, graphic, cueId) : null;
      const stamp = rule.nextStamp();
      const intoCue = (figures: Record<string, string>) => {
        const write = unedited(live ? ofRow!(unreplaced(graphic, figures, stamp)) : figures);
        if (Object.keys(write).length > 0) p.writeLive(cueId, write);
      };
      let done: PressDone = { outcome: 'accepted' };
      if (live && own.length > 0) {
        const from = runFrom(p, graphic, cueId, Object.fromEntries(own.map(({ key, set }) => [key, set])));
        tells.counted({ cueId, from, figures: data, stamp });
        const sent = await sendWith(s, [[{ graphic, msg: { t: 'update', data } }]], 'Undo', false, data);
        done = doneOf(sent, graphic);
        if (!sent.ok) {
          s.note(sent.note);
          lastReset ??= { ...last, tried: true };
          doubted(p, sent, { graphic, cueId, stamp, figures: data, from, saved: undefined, write: intoCue });
          return done;
        }
        if (done.outcome !== 'accepted') return changed();
      }
      intoCue(data);
      if (presses.length > 0) {
        const landed = pressBound(p, presses);
        void landed.then((ok) => s.note(ok ? `✓ Undid: ${label}` : SHARED_NOT_MOVED));
        return { done, landed };
      }
      s.note(`✓ Undid: ${label}`);
      return done;
    };
    // The reset itself first, then its shared values, then the comparison: each in the press order.
    return untilWritten(page(), graphic, () => afterPress(graphic, async () => undefined)
      .then(() => (lastReset?.values?.some(({ path }) => path) ? Promise.allSettled([...boundOut].map(({ landed }) => landed)) : undefined))
      .then(() => untilWritten(page(), graphic, (tells) => afterPress(graphic, () => run(tells))))
      .then(outcomeOf), false);
  };
  const cuesBehind = (cues: readonly ShowCue[]) => cues.flatMap((cue) => {
    const graphic = Object.keys(cue.values ?? {}).some((key) => corrections.missed(cue.id, key)) && page().graphicOf(cue);
    return graphic ? [{ id: cue.id, graphic }] : [];
  });
  const cuesRead: GraphicVerbs['cuesRead'] = (cues) => {
    corrections.read(cues);
    const replaced = [...new Set(Object.values(waiting.part.get()).map((w) => w.cueId))].flatMap((cueId) => waiting.read(cueId, cues.find((cue) => cue.id === cueId)?.values ?? {}, airsNow)).filter(({ was }) => holding(was.graphic) === was.cueId);
    if (replaced.length) sender().note(replaced.map(({ was, now }) => notSentNote(nameOfField(page(), was.graphic, was.key), corrections.due(was.graphic, was.cueId, stagedOf(page(), was.graphic, was.cueId))[was.key] ?? now, was.figure)).join(' '));
    for (const { id, graphic } of cuesBehind(cues)) keepCounts(graphic, id);
    for (const reset of [lastReset, lastReset?.before]) {
      const values = reset && cues.find((cue) => cue.id === reset.cueId)?.values;
      if (values && reset.values?.every(({ key, path, set }) => path || values[key] === set)) reset.written = true;
    }
  };
  const rowCame: GraphicVerbs['rowCame'] = (cueId, fields) => {
    const p = page();
    const cue = p.cueById?.(cueId);
    const graphic = cue && p.graphicOf(cue);
    if (graphic) corrections.rowCame(graphic, cueId, fields);
  };
  const countedOnAir: GraphicVerbs['countedOnAir'] = (graphic, cueId) => new Set(Object.keys(page().cueById?.(cueId)?.values ?? {}).filter((key) => corrections.countedOn(graphic, cueId, key) !== null));
  const newerOnAir: GraphicVerbs['newerOnAir'] = (graphic, cueId) => new Set(Object.keys(cuesOwn(graphic, cueId, corrections.held(graphic, cueId).kept)));
  const resetNow = (): Reset | null => (lastReset && io.now() - lastReset.at <= RESET_UNDO_MS ? lastReset : null);

  /** Snap the live graphic straight to states (`{group: state}`; « Back and ⟲ Reset), with an
   *  update of the ON-AIR cue's values (a reset is two operations, docs/STATE_MACHINE_SCHEMA.md).
   *  A group not named keeps its state; null sends every group to its initial. */
  const snap = async (sel: VerbSelection, assignments: Record<string, string> | null) => {
    const s = sender();
    const p = page();
    const graphic = sel.selectedGraphic;
    if (!graphic || !sel.selectedLayerLive) return;
    if (typedRefused(s, sel.airCue, graphic)) return;
    const still = instance(s, graphic, sel.airCue);
    if (!still()) return;
    await afterPress(graphic, async () => {
      await p.flush();
      if (!still()) return;
      const kept = sel.airCue ? keptOf(graphic, sel.airCue) : null;
      const pressed = sel.airCue ? asPressed(p, graphic, sel.airCue.id, { ...p.cueView(sel.airCue).values, ...kept?.values }, kept?.values) : null;
      const sent = await runWith(s,
        [
          [
            { graphic, msg: { t: 'snap' as const, snap: assignments } },
            { graphic, msg: { t: 'update' as const, data: airValues(p, sel, kept?.values) } },
          ],
        ],
        'Snap',
      );
      const said = sent ? [kept?.note(true), pressed?.note()].filter(Boolean).join(' ') : '';
      if (said) s.note(said);
    });
  };

  /**
   * SEND THE LOOK TO ON-AIR GRAPHICS (phase 3). CAPTURED AT THE PRESS: the graphics on air and the
   * cue each holds, from the session's `air` part. Each then goes behind the live presses on its
   * graphic (`afterPress`) and is ASKED AGAIN AFTER EVERY WAIT (the draft's save, the page's writes):
   * a graphic taken off, or holding another cue by then, is reported gone and sent nothing. What goes
   * is one `update` with EMPTY `data` and the appearance, so a half-typed name never airs with a
   * look, and the place and size the graphic holds stay as they are (`lookAppearanceOf`). A typed
   * graphic is not sent one: a native update would end its typed data. Through the one sender, so
   * PROGRAM, the wire and the ledger see it as they see every other press.
   */
  const sendLook = async (): Promise<LookSent> => {
    const s = sender();
    const p = page();
    const result: LookSent = { of: 0, updated: 0, gone: [], changed: [], failed: [] };
    const lost = (graphic: string) => void (holding(graphic) === null ? result.gone : result.changed).push(graphic);
    if (!p.lookAppearanceOf) return result;
    const captured = Object.entries(session.air.get().liveCue).flatMap(([graphic, cueId]) => {
      const cue = p.cueById?.(cueId);
      return cue && isGraphicCue(cue) ? [{ graphic, cue }] : [];
    });
    result.of = captured.length;
    await Promise.all(
      captured.map(({ graphic, cue }) =>
        afterPress(graphic, async () => {
          const still = () => holding(graphic) === cue.id;
          await p.flush();
          if (!still()) return lost(graphic);
          if (typedSendRefusal(cue) || p.typedAiring?.(graphic)) return void result.failed.push({ graphic, note: 'Live controls do not reach typed data yet.' });
          const pending = p.lookAppearanceOf!(cue, graphic);
          const appearance = pending instanceof Promise ? await pending : pending;
          if (!still()) return lost(graphic);
          if (!appearance) return void (result.updated += 1);
          const sent = await sendWith(s, [[{ graphic, msg: { t: 'update', data: {}, appearance } }]], 'Send to on-air graphics');
          if (sent.ok && reachedOutput(sent, graphic)) result.updated += 1;
          else result.failed.push({ graphic, note: sent.ok ? REPLACED_NOTE : sent.note });
        }),
      ),
    );
    return result;
  };

  const airedFirst: AiredFirst = (cueId, field, base, ours, theirs) => {
    const p = page(), cue = p.cueById?.(cueId);
    // The cue may be off air by now: its graphic says whether the field is its own.
    const graphic = cue && p.graphicOf(cue);
    if (!graphic || p.voteFigures?.(graphic).includes(field) || !(field in cuesOwn(graphic, cueId, { [field]: ours }))) return null;
    return corrections.newer(graphic, cueId, field, base, ours, theirs);
  };
  const countHeard: CountHeard = (cueId, field, base, ours, theirs) => {
    const p = page();
    const cue = p.cueById?.(cueId);
    const graphic = cue && p.graphicOf(cue);
    if (!graphic || p.voteFigures?.(graphic).includes(field) || !(field in cuesOwn(graphic, cueId, { [field]: theirs }))) return null;
    return corrections.counted(cueId, field, base, ours, theirs);
  };
  const cuesEdited: GraphicVerbs['cuesEdited'] = (before, after) => {
    for (const { id, keys } of editedParts(before, after)) {
      corrections.edited(id, keys);
      if (keys.length > 0) rowsAsked.delete(id);
    }
  };
  const looksEdited: GraphicVerbs['looksEdited'] = (cues) => {
    for (const cue of cues) if (isGraphicCue(cue)) corrections.edited(cue.id, [STYLE]);
  };

  const cueChosen: GraphicVerbs['cueChosen'] = (cueId, values, undone) => {
    waiting.missed.over(cueId, Object.keys(values));
    corrections.edited(cueId, Object.keys(values));
    if (!undone) corrections.chosen(cueId, values);
    rowsAsked.delete(cueId);
  };

  const cueTyped: GraphicVerbs['cueTyped'] = (cueId, values, filled) => {
    waiting.missed.over(cueId, Object.keys(values));
    rowsAsked.delete(cueId);
    if (filled) corrections.chosen(cueId, values);
    else corrections.typedIn(cueId, values);
  };

  const waits = (cueId: string) => waiting.inCue(cueId).filter((w) => !w.stale && (w.unsure !== undefined || airsNow(w) !== w.figure));
  const figuresThatWait = (cueId: string): string[] => {
    const here = waits(cueId).map((w) => w.figure);
    const p = page();
    const cue = p.cueById?.(cueId);
    const graphic = cue && p.graphicOf(cue);
    if (!cue || !graphic || holding(graphic) !== cueId || typedSendRefusal(cue)) return here;
    const values = p.cueView(cue).values;
    const { kept, keys } = corrections.held(graphic, cueId);
    // Not what this page remembers itself, nor what is another thing: shared, a source's, the next row's, or an older copy.
    const aside = new Set([...Object.keys(p.boundFields(graphic)), ...p.candidateFields(cue), ...stagedOf(p, graphic, cueId), ...Object.keys(kept), ...keys]);
    const others = [...new Set(p.waitsFor?.(graphic) ?? [])].filter((key) => {
      const airs = baseOf(graphic, key, undefined);
      return !aside.has(key) && !waiting.of(cueId, key) && values[key] !== undefined && airs !== undefined && airs !== values[key]
        && openPresses(graphic, cueId, key).length === 0 && !corrections.wasOnAir(cueId, key);
    });
    return [...here, ...others.map((key) => values[key])];
  };

  return { send, run, runSent, takeGraphic, pressGraphic, stepOuts, joinGraphic, isUp, onLayer, judgeOut, pressed, takenAfter, outOver, answered, inOrder: sendsOrdered, outOf, allOutPressed, sendsOf: (graphic) => sendsOf.get(graphic) ?? 0, sendOut: (graphic) => (flying.get(graphic) ?? 0) > 0, take, press, update, updateText, updateTexts, rowMeant, rowAsks, cueChosen, cueTyped, followFigures, bump, count, countToPreview: (graphic, fieldKey, delta, how) => countToPreview(graphic, fieldKey, delta, how), waiting: { part: waiting.part, inCue: waits, figures: figuresThatWait }, next, step, out, outGraphic, outAll, takeOff, allOut, event, undoReset, resetAt: () => resetNow()?.at ?? null, snap, sendLook, heard, lookStands, markersOut: markers.out, heardUp: markers.heardUp, mayBeUp: markers.mayBeUp, takesUnanswered, under, movedBy: (graphic) => `${movesFrom}${moves.get(graphic) ?? 0}`, cuesRead, rowCame, newerOnAir, countedOnAir, airedFirst, countHeard, cuesEdited, looksEdited };
}
