import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, type RefObject } from 'react';
import { COMMAND } from '../../app/commandKey';
import { createPortal } from 'react-dom';
import { startNewGraphic } from '../NewGraphicButton';
import {
  addOgrafGraphic,
  addBasics, newGraphicCueIntoRefusal,
  addPlayoutItems,
  type fillWantedFile,
  loadShows,
  addSavedEntryCues,
  addShowCue,
  addCompanionCue,
  addObsSceneCue,
  addHttpCue,
  addMidiCue,
  addOscCue,
  graphicLayer,
  savedEntriesToAdd,
  type PlayoutItem,
  type Show,
  type ShowCue,
  type ShowFolder,
} from '../../model/shows';
import type { SavedGraphic } from '../../model/packets';
import type { GraphicDoc } from '../../model/library';
import { practised } from '../../model/practicePage';
import { onlyPressed } from '../../model/onlyPressed';
import type { PinnedItem } from '../../model/profile';
import { productionCredits } from '../../community/packStamp';
import { graphicKindLabel } from '../../model/types';
import { newestFirst } from '../../model/newestFirst';
import { libraryKind } from '../../model/foreignPackage';
import { sharedLayerSays } from '../../control/ografOutcome';
import { checkCloudSoon } from '../../backend/syncController';
import { accentColor, cueColor, graphicsRouteColor, routeColor } from '../../model/outputSetup';
import { poolPlacement } from '../../model/poolIdentity';
import { besideButtons } from './rowClick';
import { CueAccentControl, GraphicColorControl, RouteColorControl, type WriteNow } from './RundownColors';
import { folderMode, placeRefusal, throughPlayer, type Movable, type Place } from '../../model/showFolders';
import { bandAt, folderName, headerBandAt, planDrop, rowCueIds, rowTestId, type CueRow, type DropPlan, type RundownRow, type RundownView } from '../../model/rundownRows';
import { findMatches } from '../../model/rundownFind';
import { fieldDescriptors } from '../../control/controlModel';
import { keptCueWords, wordFieldsOf, type CueWords, type WordField } from '../../control/cueWords';
import { verbWords } from '../../control/panelFeedback';
import { adjustedSays } from '../../control/cueAdjust';
import { viewOf, type CueDraft } from '../../control/cueDraft';
import { useStorePart } from './useStorePart';
import { useShyCues } from './useShyCues';
import { shySays } from '../../model/shyCues';
import {
  channelLabel,
  channelOf,
  channelTitle,
  itemSlot,
  playoutConfigured,
  vmixPairing,
  slotAddress,
  type PlayoutSettings,
} from '../../control/playoutLink';
import { obsSetUp } from '../../control/obsCues';
import { ografAirWords, ografSetUp, ografSure, ografUpAt } from '../../control/ografCues';
import { isOgrafItem, ografGraphicName, ografPlaceName } from '../../model/ografItem';
import type { LiveCueMap } from '../../control/hostedControl';
import { serverCueOffRefusal } from '../../control/takeBlockers';
import { serverCueLive, THROUGH_END, type ThroughRole } from '../../control/serverPlayout';
import type { ServerOwnership, ServerTiming, StorePart } from '../../control/serverPlayoutStore';
import { namesItem } from '../../control/serverState';
import { asFolderMember, effectiveEnd, segmentSeconds, timingMarks, type ClipEnd } from '../../control/cuePlayback';
import type { FolderAir } from '../../control/folderAir';
import { MAX_PICTURES } from '../../templates/picture';
import { quizFields } from '../../control/quizSheet';
import { sheetFields } from '../../control/cueSheet';
import LibMenu from './LibMenu';
import BasicsPicker from './BasicsPicker';
import StarterButton from './StarterButton';
import { basicsTemplate, fetchBasics, keepBasics, NO_GRAPHICS } from '../../packs/basicsFiles';
import { basicsInPool, basicsWithCue, type BasicsTile } from '../../model/basics';
import { SlotRemaining } from './ClipClock';
import { OnAirFor } from './AirClock';
import FolderRow from './FolderRow';
import { lengthText } from './clipLength';
import PlayoutItemPicker, { OgrafPicker } from './PlayoutItemPicker';
import { obsItems, serverItems } from './pickedItems';
import { ArmedTag, RowAutoChip } from './CueTiming';
import { armedNext, armStands, readAuto, type CueArms } from '../../control/cueAuto';
import CueShortcutDialog from './CueShortcutDialog';
import { actionOnKey, nameOf } from '../../control/keyList';
import { cueShortcutLabel } from '../../model/cueShortcuts';
import { KEY_WORDS, useMyKeys } from '../playoutKeys';
import { addReadyGraphicToShow as addGraphicToShow } from '../../control/productionAdmission';
import { addAgainDrops } from '../../control/addAgainDrops';
import { useAccountAuthoring } from '../AccountAuthoringGate';
import { useDataProblems } from './SourcesLine';
import type { SourceStatusStore } from '../../control/sheetSource';
import { openParts, showOpen } from '../../model/showOpen.ts';
import { isControlCue, isGraphicCue, readLocked, readWanted } from '../../model/controlCue.ts';
import { sceneCueMap, sceneGraphicNames, sceneRoleOf } from '../../model/obsScenes';
import { companionWarning, type CompanionLooks } from '../../control/companionSend';
import { obsSceneWarning, type ObsScenesLook } from '../../control/obsSceneSend';
import { controlKindName, controlRowSummary } from '../../control/controlSend';
import { oscFlash, oscTags, type OscMark } from '../../control/oscMarks';
import { said } from '../../control/practiceWords';
import { IconLayers, IconPin } from '../icons';
import { pinnedCues } from '../../control/pinChips';

/** "A, B and C" — a warning an operator reads under pressure has to be a sentence. */
export function nameList(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** What sharing its layer does to a graphic whose Take `replaces` those, for the shared-layer mark (control/ografOutcome.ts).
 *  Warned before air: its Take is refused while one of `refused` is up (AC-2), so of those it says
 *  only that. */
function layerSays(replaces: readonly string[], mates: readonly SavedGraphic[], refused: readonly string[]): string {
  const sharing = mates.map((g) => g.name).filter((name) => !refused.includes(name));
  return [
    sharing.length ? sharedLayerSays(sharing, replaces, nameList) : '',
    refused.length ? `Its Take is refused while ${nameList([...refused])} is on air: not in this OBS scene.` : '',
  ].filter(Boolean).join(' ');
}

/** How long the list stays where the operator scrolled it before it follows the air again. */
const FOLLOW_PAUSE_MS = 10_000;

/** Whether a hand scrolled the list within the pause, as of now. */
function scrolledLately(at: number): boolean {
  return Date.now() - at < FOLLOW_PAUSE_MS;
}


/** A clip's own end on its row, after its name; Hold is the default and wears nothing. */
const END_MARKS: Partial<Record<ClipEnd, { glyph: string; says: string; testid: string }>> = {
  loop: { glyph: '⟲', says: 'Loops until Out', testid: 'cue-loop' },
  next: { glyph: '→', says: 'Plays the next clip on its layer', testid: 'cue-next-mark' },
  clear: { glyph: '⌀', says: 'Clears at its end', testid: 'cue-clear-mark' },
};

/**
 * EACH CHANNEL'S TONE (docs/CLIP_PLAYBACK_PLAN.md §20.3), on a row's slot and in the legend: clear of
 * red, amber and green, which already mean on air, preview and published. Keyed by the channel's
 * number, so a channel keeps its tone whatever else the rundown holds.
 */

export function channelTone(channel: number): string {
  return routeColor(undefined, channel);
}

/** Where a drag is aimed, and what it would do there. */
interface Aim {
  key: string;
  rowId: string | 'end';
  plan: DropPlan | null;
}

/** Beside a CasparCG address, a graphic's layer number reads like one of the server's. */
const TWO_LAYER_SYSTEMS = 'NoaCG layers and CasparCG layers are separate: a graphic and a clip on another CasparCG layer never replace each other.';

/** A cue's key, dim where one of this browser's own keys has it. */
function CueKey({ hotkey }: { hotkey: string }) {
  const taker = actionOnKey(hotkey, useMyKeys().keys);
  return <kbd className={`pd-cue-hotkey${taker ? ' pd-cue-hotkey-still' : ''}`} title={taker ? `${nameOf(taker, KEY_WORDS)} has this key` : verbWords('trigger-cue')}>{cueShortcutLabel(hotkey)}</kbd>;
}

/**
 * THE CUE RUNDOWN of the playout dashboard (docs/PLAYOUT_DASHBOARD.md §2 and §4): the rows, the
 * drag reorder, each row's ⋯ menu, and the rail foot, which is how graphics, pictures and server
 * items get in. Moved out of ProductionPage by phase 1 of https://github.com/NoaCG/NoaCG-Studio/issues/766.
 *
 * It owns only its own menus and pickers, where the list is scrolled, and where a drag is aimed. What
 * it changes goes to the record through `setShows` or through the page's callbacks, and what is ON
 * AIR comes in as values it only reads: `liveCue` is the Take contract and never leaves the page, so
 * the rundown is handed this render's map and has no way to change it.
 *
 * ONE LINE A ROW (docs/CLIP_PLAYBACK_PLAN.md §6.2), so about twenty rows show at 1080p where ten
 * did. What the old second line carried is moved, never dropped: the kind and the graphic's name
 * are the kind icon's accessible name and tooltip, the operator note is the ✎ mark's, the layer
 * or the server address is the slot at the row's end (with the shared-layer mark when two graphics
 * share a layer), and ON AIR / PVW stay as words beside the tint. e2e/playout-rail-width.spec.ts
 * holds that table.
 *
 * THE SERVER'S WORD (plan §6.2 and §6.7, phase 2): a clip that is up counts its remaining time in
 * the length column, a clip waiting on the server behind another wears NEXT ON SERVER, a cue whose
 * slot something else took over says it was replaced on the server, and whatever stands on a
 * rundown slot that no cue here put there is listed in the status panel as an unidentified item. The
 * rows read the store's OWNERSHIP part as a prop; each remaining time subscribes to the TIMING
 * part itself, so the list around it never redraws with the clock.
 *
 * FOLDERS (plan §6.2, §6.6 and §7, phase 4): the rows come from `rundownView` - a header for each run
 * of a folder, its cues indented under it unless it is collapsed - so a folder is one row for the
 * keys, the drag and a Take. A shift-click marks a range and moves nothing. A drag lands by the third
 * of the row it is over and is ONE write however far it goes (`moveInRundown`), with a line showing
 * where; a drop a Play-through folder refuses says why while it hovers.
 */
export default function CueRundown({
  pinnedGraphics,
  pinnedItems,
  onPinItem,
  onPin,
  takeValues,
  emptyOf,
  typedSummaryOf,
  accentPreview,
  onAccentPreview,
  show,
  sourceStatus,
  cues,
  rundown,
  graphicByPoolId,
  library,
  playoutSettings,
  liveCue,
  loadingGraphics,
  offOutputs,
  offlineItems,
  started,
  takenAt,
  casparOn,
  vmixOn,
  vmixMediaReady,
  vmixMediaRev,
  unsentOnAir,
  serverOwnership,
  serverTiming,
  selectedCueId,
  previewCueId,
  selectedGraphicId,
  heldFolderRowId,
  heldFolderId,
  cursorRowId,
  range,
  cutIds,
  folderAir,
  takeMisses,
  oscMarks,
  companionLooks,
  obsLook,
  oscOwed,
  cueArms,
  toggleHold,
  manualLane,
  stepNext,
  rundownNote,
  feedbackTarget,
  clashes,
  meeting,
  sceneClash,
  layerPeers,
  offstage,
  draft,
  cueGraphicName,
  playoutItemFor,
  folderSlotOf,
  throughRoleOf,
  selectCue,
  clickRow,
  mustShow,
  clearRange,
  onLayerRepair,
  removeCue,
  removeCues,
  removeGraphic,
  removalAsks,
  newFolder,
  newEmptyFolder,
  onOnlyPressed,
  writeRundown,
  writeNow,
  duplicateCues,
  importSheet,
  fillFile,
  takeOutOfFolders,
  removeFolder,
  obsScenes,
  reviewLocked,
  moveRundown,
  toggleFolder,
  setRundownNote,
  uploadPictures,
  setShows,
  openCueBook,
  refreshRundown,
  refreshing,
  fillingRef,
}: {
  /** Filled here: opens the server's file list for the cue that waits for a file, or null without a
   *  server to list. */
  fillingRef: MutableRefObject<((cue: ShowCue) => void) | null>;
  /** The values a Take of a cue would air, given its own: its row and the find read those, so a
   *  connected field or a live candidate (E7.1) never shows the cue's prepared text (#4123). */
  takeValues: (cue: ShowCue, own: Record<string, string>) => Record<string, string>;
  /** What a Take of a cue would air its graphic without (#4831), by its values as typed. */
  emptyOf: (cue: ShowCue, own: Record<string, string>) => string | null;
  /** A cue with typed OGraf data names itself from those values (E2.1, control/ografForm.ts
   *  `typedSummary`, which leaves out what the schema marks `hidden`); null for any other cue. */
  typedSummaryOf?: (cue: ShowCue) => string | null;
  accentPreview?: { cueId: string; color: string } | null;
  onAccentPreview: (cueId: string, color: string | null) => void;
  show: Show;
  /** What the production's data sources last said: a row whose graphic one with a problem feeds
   *  wears a mark (#2248). */
  sourceStatus: SourceStatusStore;
  cues: ShowCue[];
  /** The rows as drawn (model/rundownRows.ts). */
  rundown: RundownView;
  graphicByPoolId: ReadonlyMap<string, SavedGraphic>;
  library: GraphicDoc[];
  playoutSettings: PlayoutSettings;
  /** Which cue is on air on each graphic's layer. Read-only here. */
  liveCue: LiveCueMap;
  /** Graphics an output is still loading for a Take (live-publishing O7): the cue on air wears a
   *  Loading mark until every output has run it. */
  loadingGraphics?: ReadonlySet<string>;
  /** Graphics the published payload does not carry (live-production-reliability P2, AC-4): their
   *  cues are marked, with what they wait for in the tooltip. Null: none, or not known. */
  offOutputs?: { graphics: ReadonlySet<string>; why: string } | null;
  /** Server items whose files the Bridge's last check did not find (control/bridgeWatch.ts
   *  `offlineServerItems`): their rows say MEDIA OFFLINE, loud, before anything is taken. */
  offlineItems?: readonly string[];
  /** The production is started, so a graphic's Take reaches air. Not started, a graphic that is up
   *  plays on this page only and its row says UP, never ON AIR (the program monitor's rule). */
  started: boolean;
  /** When each graphic on air was taken, by the server's clock, where that is known. */
  takenAt: ReadonlyMap<string, number>;
  /** The production's CasparCG switch (playout-workflow-simplification AC-4): on, the graphics'
   *  badge names the slot they ride on and the CasparCG add items show; off, a native cue reads
   *  "CasparCG off" and cannot be taken. */
  casparOn: boolean;
  vmixOn?: boolean;
  vmixMediaReady?: boolean;
  vmixMediaRev?: number;
  /** The ON-AIR cues edited since they were sent (the editor's "not on air yet", said on the row). */
  unsentOnAir: ReadonlySet<string>;
  /** What this page put up on the playout server, and what the server says besides. Read-only. */
  serverOwnership: ServerOwnership;
  /** Where each server clip is, for the remaining times - subscribed to by those cells alone. */
  serverTiming: StorePart<ServerTiming>;
  /** The selected cue - null while a folder row is held. */
  selectedCueId: string | null;
  /** The cue on PREVIEW, which in 'preview-then-take' mode the cursor may have left. */
  previewCueId: string | null;
  /** The selected cue's pool graphic, for Add's cue option. Null on a server cue or a folder. */
  selectedGraphicId: string | null;
  /** The folder header the operator holds, if any. */
  heldFolderRowId: string | null;
  /** That header's folder, which + Add puts its new cue in (#3394). */
  heldFolderId: string | null;
  /** Where the keyboard stands: a cue row, a header, or a collapsed header hiding the selected cue. */
  cursorRowId: string | null;
  /** The shift-click range, by cue id. */
  range: ReadonlySet<string>;
  /** The cues Ctrl+X marked, which the next paste moves. */
  cutIds: ReadonlySet<string>;
  /** What is on air of each folder (control/folderAir.ts). */
  folderAir: Readonly<Record<string, FolderAir>>;
  /** Why each cue of the last folder Take did not go on air, by cue id. */
  takeMisses: Readonly<Record<string, string>>;
  /** What Companion showed when last asked: a Companion cue's row warns before its Take. */
  companionLooks: CompanionLooks;
  /** What OBS had when last asked: an OBS scene cue's row warns before its Take. */
  obsLook: ObsScenesLook;
  /** Each OSC cue's last send, and the OSC cues whose On Out is owed (control/oscMarks.ts). */
  oscMarks: Readonly<Record<string, OscMark>>;
  oscOwed: ReadonlyMap<string, boolean>;
  /** Each graphic layer's timed-cue countdown (control/cueAuto.ts), or null where timed cues do not
   *  run (a published production, until the wire lands), and then no row wears timing words. */
  cueArms: CueArms | null;
  /** A live row's chip: hold its countdown, or resume it. */
  toggleHold: (graphic: string) => void;
  /** A missed row's chip: clear it. */
  manualLane: (graphic: string) => void;
  /** The cue each started One-by-one folder takes at its next press (control/folderStep.ts). */
  stepNext: ReadonlySet<string>;
  /** What the rundown's authoring last said: a refused drop, a write that did not land. */
  rundownNote: string | null;
  /** Feedback belongs beside the editor, so it cannot resize the operational cue list. */
  feedbackTarget: RefObject<HTMLDivElement | null>;
  /** Layers two or more graphics share (model/shows `duplicateLayers`). */
  clashes: ReadonlyMap<number, SavedGraphic[]>;
  /** What a Take of the selected cue meets on its layer now (control/layerMeeting.ts), or nothing. */
  meeting: { text: string; title: string } | null;
  /** The graphics sharing this one's layer that a Take of it would be refused over, being of another
   *  OBS scene or of none (control/sceneLayers.ts, obs-scene-operations AC-2). Absent: none. */
  sceneClash?: (graphic: string) => readonly string[];
  /** What a Take of a graphic replaces on its layer (control/ografOutcome.ts `layerPeers`). */
  layerPeers: (graphic: string) => readonly string[];
  /** A workspace is in front: the rail stays mounted, out of sight. */
  offstage: boolean;
  /** The cue being typed: a row reads its label, note and words from it, so the row redraws as the
   *  operator types without the page (control/cueDraft.ts; production-page refactor D12). */
  draft: Pick<CueDraft, 'part'>;
  cueGraphicName: (cue: ShowCue) => string | null;
  /** The graphics whose live controls stay on screen (pinned live controls). */
  pinnedGraphics: readonly string[];
  /** The pin strip's cues and folders (show-control-surfaces AC-1, AC-2), and the press that pins or unpins one. */
  pinnedItems: readonly PinnedItem[];
  onPinItem: (item: PinnedItem, pinned: boolean) => void;
  /** The one Pin (#4685): a cue and its graphic's live controls together. */
  onPin: (cue: ShowCue, pinned: boolean) => void;
  playoutItemFor: (cue: ShowCue) => PlayoutItem | null;
  /** Where a Play-through folder plays, `2-10`. */
  folderSlotOf: (folder: ShowFolder) => string;
  /** A clip's place in its Play-through folder, or null. */
  throughRoleOf: (cue: ShowCue) => { folder: ShowFolder; role: ThroughRole } | null;
  /** Select a cue by id: one just added or duplicated, whose row is not drawn yet. */
  selectCue: (cueId: string) => void;
  /** A row was clicked: with shift it extends the range, with Ctrl (Cmd) it adds or drops the row. */
  /** `hidden`: the cues with no row now, which a range leaves out. */
  clickRow: (row: RundownRow, shift: boolean, toggle: boolean, hidden: ReadonlySet<string>) => void;
  /** The page knows a reason that this cue is seen, whoever hid it. */
  mustShow: (cueId: string) => boolean;
  clearRange: () => void;
  /** A row's shared-layer number was pressed: select that cue and put its layer's setting in front. */
  onLayerRepair: (cueId: string) => void;
  removeCue: (cue: ShowCue) => Promise<void>;
  /** Remove the selected cues, in one write, each taken off air first as one removal would be. */
  removeCues: (cueIds: readonly string[]) => Promise<void>;
  removeGraphic: (poolId: string) => Promise<void>;
  /** A delete that takes something off air asks by itself (home/RemovalQuestion.tsx), so the menu does not. */
  removalAsks: (what: { cueIds: readonly string[]; sourceId?: string }) => boolean;
  newFolder: (cueIds: readonly string[]) => Promise<void>;
  /** A folder with no cue yet, after every cue (#3382). */
  newEmptyFolder: () => Promise<boolean>;
  /** Put cues outside the running order, or back in it (model/onlyPressed.ts). */
  onOnlyPressed: (cueIds: readonly string[], on: boolean) => void;
  /** Write the rundown as a step of Undo, true once it is saved. */
  writeRundown: (mutation: () => { shows: Show[]; error: string | null }, label: string, failed?: string) => Promise<boolean>;
  /** The same for an edit that never waits for an earlier save. */
  writeNow: WriteNow;
  /** Copies of the selected cues right after the last of them, selected when they land. */
  duplicateCues: (cueIds: readonly string[]) => Promise<void>;
  /** Take the selected cues out of their folders. */
  takeOutOfFolders: (cueIds: readonly string[]) => Promise<void>;
  removeFolder: (folderId: string) => Promise<unknown>;
  /** The OBS scenes switch is on (obs-scenes OS1a R1): a folder can be made a scene and its link
   *  copied. Null while it is off, and no folder offers either. */
  obsScenes: {
    setScene: (folderId: string, on: boolean) => void;
    /** A scene folder's Shared mark (obs-scene-operations AC-7). */
    setShared: (folderId: string, on: boolean) => void;
    /** A scene graphic's role (AC-8): base or on demand. */
    setRole: (graphicId: string, role: 'base' | 'on-demand') => void;
    /** Put a cue in a further scene, or take it out (obs-overlay-default AC-4): no copy. */
    setAlsoIn: (cueId: string, sceneId: string, on: boolean) => void;
    copyLink: ((folderId: string) => void) | null;
    copied: string | null;
  } | null;
  /** Open the list of locked cues (home/LockedCuesDialog). */
  reviewLocked: () => void;
  moveRundown: (what: Movable, place: Place) => Promise<unknown>;
  toggleFolder: (folderId: string) => void;
  setRundownNote: (note: string | null) => void;
  uploadPictures: (files: File[], into?: string) => Promise<void>;
  /** Add one cue per row of a spreadsheet, after this one (control/quizSheet.ts, control/cueSheet.ts). */
  importSheet: (cue: ShowCue, file: File) => Promise<void>;
  /** The chosen file becomes the cue that waited for one, as one undoable write. */
  fillFile: (cueId: string, item: Parameters<typeof fillWantedFile>[2], output: { channel: number; layer: number }) => Promise<boolean>;
  setShows: (shows: Show[]) => void;
  /** Cues in a spreadsheet (home/CueBookDialog.tsx); absent in a practice. */
  openCueBook?: () => void;
  refreshRundown: () => Promise<void>;
  refreshing: boolean;
}) {
  const typed = useStorePart(draft.part);
  const dataProblems = useDataProblems(show, sourceStatus);
  const [addPick, setAddPick] = useState('');
  /** Update's dropped-field question, asked before adding again a graphic the production holds
   *  (control/addAgainDrops.ts): the add waits for a second press, and a new pick cancels it. */
  const [addArmed, setAddArmed] = useState<string | null>(null);
  useEffect(() => setAddArmed(null), [addPick, show.id]);
  const [addOpen, setAddOpen] = useState(false);
  /** + Add shows the basic graphics in place of its entries. */
  const [basicsOpen, setBasicsOpen] = useState(false);
  const [basicsTicked, setBasicsTicked] = useState<ReadonlySet<string>>(new Set());
  const [basicsBusy, setBasicsBusy] = useState(false);
  /** The show in front, for what comes back after it was closed; null once this is gone. */
  const openShow = useRef<string | null>(null);
  useEffect(() => {
    openShow.current = show.id;
    setBasicsTicked(new Set());
    setBasicsBusy(false);
    return () => { openShow.current = null; };
  }, [show.id]);
  /** The cue or the folder that the next Take is for. */
  const nextTake = selectedCueId ?? heldFolderId;
  const nextTakeNow = useRef(nextTake);
  useEffect(() => { nextTakeNow.current = nextTake; }, [nextTake]);
  const libraryPick = useRef<HTMLSelectElement>(null);
  // Where the production's community pack graphics came from, said once (spec AC-5).
  const credits = useMemo(() => productionCredits(show, library), [show, library]);
  // NEWEST FIRST (a copy): `library` itself feeds the credits and the pool in stored order.
  const libraryNewestFirst = useMemo(() => newestFirst(library), [library]);
  const pinnedIds = pinnedCues(cues, pinnedItems, pinnedGraphics, (cue) => (isGraphicCue(cue) ? cueGraphicName(cue) : null));
  /** The folders that are OBS scenes (model/obsScenes.ts), for a cue's role item. */
  const sceneCues = useMemo(() => sceneCueMap(show), [show]);
  const sceneIds = useMemo(() => new Set(sceneCues.keys()), [sceneCues]);
  /** The graphics the scene links carry, while the production has scenes. */
  const inScenes = useMemo(() => (sceneIds.size > 0 ? sceneGraphicNames(show) : null), [show, sceneIds]);
  /** Each cue's further scenes (obs-overlay-default AC-4, D4), by cue id: where else it shows, and
   *  the row mark's words. */
  const alsoScenes = useMemo(() => {
    const of = new Map<string, string[]>();
    for (const [id, members] of sceneCues) {
      for (const c of members) {
        if (c.folderId === id) continue;
        const list = of.get(c.id);
        if (list) list.push(id);
        else of.set(c.id, [id]);
      }
    }
    const names = new Map((show.folders ?? []).map((f) => [f.id, folderName(f)] as const));
    return new Map([...of].map(([cueId, ids]) => [cueId, { ids, says: `Also in ${ids.map((id) => names.get(id) ?? id).join(', ')}` }] as const));
  }, [sceneCues, show.folders]);
  const serverPick = useRef<HTMLButtonElement>(null);
  const obsPick = useRef<HTMLButtonElement>(null);
  const ografPick = useRef<HTMLButtonElement>(null);
  /** The hidden file input behind "＋ Add pictures…". */
  const pictureInput = useRef<HTMLInputElement>(null);
  const sheetInput = useRef<HTMLInputElement>(null);
  /** The cue whose ⋯ chose an import: the menu has closed by the time a file is picked. */
  const sheetFor = useRef<ShowCue | null>(null);
  /** The open ⋯ menu, by ROW id: a cue's, or a folder header's. */
  const [menuRowId, setMenuRowId] = useState<string | null>(null);
  /** The legend chip whose colour is open (a `rundownColors` key). */
  const [chipOpen, setChipOpen] = useState<string | null>(null);
  const legendRef = useRef<HTMLSpanElement | null>(null);
  const [shortcutCue, setShortcutCue] = useState<string | null>(null);
  /** Which removal in the open row menu is ARMED (`cue` / `graphic`). A cue holds values somebody
   *  typed and there is no undo behind the rundown, so a removal that also takes uploaded
   *  pictures or a whole graphic's rows asks twice — the same two-step Home's delete uses. */
  const [armedRemove, setArmedRemove] = useState<'cue' | 'graphic' | 'range' | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** From OBS... (docs/work-specs/bridge-obs-adapter, Setup step 5): offered once OBS is set up. */
  const [obsPickerOpen, setObsPickerOpen] = useState(false);
  const obsReady = obsSetUp(playoutSettings);
  /** From OGraf server... (docs/work-specs/bridge-ograf-cues): offered once a server is set up. */
  const [ografPickerOpen, setOgrafPickerOpen] = useState(false);
  const ografReady = ografSetUp(playoutSettings);
  const [pickerMedia, setPickerMedia] = useState<'movie' | 'audio' | undefined>();
  /** The cue the file list chooses for (agent-whole-show C2); null, it adds cues. */
  const [filling, setFilling] = useState<string | null>(null);
  const fillingName = filling ? readWanted(cues.find((c) => c.id === filling)?.control)?.name : undefined;
  const canFill = vmixOn ? vmixMediaReady : casparOn && playoutConfigured(playoutSettings);
  useEffect(() => {
    fillingRef.current = canFill ? (cue) => {
      setPickerMedia(readWanted(cue.control)?.file === 'sound' ? 'audio' : 'movie');
      setFilling(cue.id);
      setPickerOpen(true);
    } : null;
    return () => { fillingRef.current = null; };
  }, [fillingRef, canFill]);
  // The list went with its server: it never comes back by itself, choosing for a cue nobody is at.
  useEffect(() => {
    if (canFill || !filling) return;
    setFilling(null);
    setPickerOpen(false);
  }, [canFill, filling]);

  /** What a person still does before the delivered cues work; the line over the rundown is gone with it. */
  const open = useMemo(() => showOpen(cues, show.oscDestinations), [cues, show.oscDestinations]);
  /** Nothing is allowed from a practice page. */
  const lockedToReview = practised === null ? open.locked.length : 0;
  const parts = openParts(open);

  /** Each pool graphic's WORD fields, in the template's order: what a row's dim summary reads. */
  const wordFields = useMemo(() => {
    const out = new Map<string, WordField[]>();
    for (const [id, g] of graphicByPoolId) out.set(id, wordFieldsOf(fieldDescriptors(g.template.fields)));
    return out;
  }, [graphicByPoolId]);
  /** The rail, and the list that scrolls inside it. */
  const rail = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [wordsKept] = useState(keptCueWords);
  /** Every native cue of a graphic with its words, worked out once a render: they depend on each other. */
  const graphicWords = new Map<string, Map<string, CueWords>>();
  const wordsOfGraphic = (poolId: string): Map<string, CueWords> => {
    let words = graphicWords.get(poolId);
    if (!words) {
      const own = cues.filter((c) => c.sourceId === poolId && !isControlCue(c) && typedSummaryOf?.(c) == null);
      words = wordsKept(poolId, wordFields.get(poolId) ?? [], own.map((c) => ({ id: c.id, values: takeValues(c, viewOf(typed, c).values) })));
      graphicWords.set(poolId, words);
    }
    return words;
  };
  /** THE DIM SUMMARY after a row's name: what tells two cues of one graphic apart at a glance - a
   *  graphic's first words ("Alexandra Riva"), or the values in which cues that read alike differ
   *  (control/cueWords.ts), a server item's own name. A graphic with no words (a
   *  logo, a picture) falls back to its name, as the old second line did. The find matches it too. */
  const summaryOf = (cue: ShowCue): string => {
    const poolEntry = graphicByPoolId.get(cue.sourceId);
    const cueGraphic = cueGraphicName(cue);
    if (isControlCue(cue)) return controlRowSummary(cue, show.oscDestinations);
    const typedWords = typedSummaryOf?.(cue);
    if (!poolEntry) {
      const item = playoutItemFor(cue);
      return isOgrafItem(item) ? typedWords || ografGraphicName(item) : item?.name ?? 'missing graphic';
    }
    if (typedWords != null) return typedWords || cueGraphic || '';
    return wordsOfGraphic(poolEntry.id).get(cue.id)?.row || cueGraphic || '';
  };

  const serverOnAir = serverOwnership.onAir;
  const replacedCues = new Map(Object.values(serverOwnership.replaced).map((r) => [r.cueId, r] as const));
  /** The cues a timed cue's Next cue will take, each with the countdown that will take it. */
  const armedBy = cueArms ? armedNext(cueArms) : null;
  const liveIds = new Set(
    cues
      .filter((cue) => {
        const graphic = cueGraphicName(cue);
        return (!!graphic && liveCue[graphic] === cue.id) || serverCueLive(serverOnAir, playoutItemFor(cue), cue);
      })
      .map((cue) => cue.id),
  );
  // ── SHY (docs/work-specs/dashboard-pages/new-button-rules.md S): this person's own rows out of the way, but for one that
  // something here is about: on air or on its way, next, selected, in question, or failed. ──
  const armed = new Set(Object.values(cueArms ?? {}).filter((arm) => arm.phase !== 'missed').map((arm) => arm.cue));
  const waiting = new Set(Object.values(serverOwnership.sequences).map((s) => s.next[0]?.cueId));
  const queuedFiles = Object.values(serverOwnership.queued);
  const shy = useShyCues(show.id, cues, (id) => {
    const cue = cues.find((c) => c.id === id)!;
    const item = playoutItemFor(cue);
    return id === selectedCueId || id === previewCueId || id === menuRowId || (range.size > 1 && range.has(id)) || liveIds.has(id)
      || armed.has(id) || !!armedBy?.has(id) || waiting.has(id) || (item?.kind === 'media' && queuedFiles.some((q) => namesItem(item.name, q.file))) || stepNext.has(id)
      || !!takeMisses[id] || replacedCues.has(id) || oscOwed.has(id) || (!!oscMarks[id] && oscMarks[id].state !== 'sent') || mustShow(id);
  });
  // The arrows can stand on one that was hidden: its row is drawn only now.
  const cursorShy = !!cursorRowId && shy.is(cursorRowId);
  useEffect(() => {
    if (cursorShy) list.current?.querySelector(`[data-row="${CSS.escape(cursorRowId!)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursorShy, cursorRowId]);

  // ── THE FIND (docs/work-specs/show-control-surfaces/spec.md AC-4): `/` or Ctrl+K puts the caret
  // here (playoutKeys `find`). While it holds words the list shows only the cues that match, folders
  // open whatever this browser keeps them as; Up and Down move the active match, Enter selects it
  // (preview only, never air) and Escape puts the list back as it was. Nothing is selected while
  // browsing, so the selection Escape returns to is the one that was there. ──
  const [query, setQuery] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const findInput = useRef<HTMLInputElement>(null);
  /** Where the list was scrolled when the find started filtering, for Escape; null when it has not. */
  const scrollBefore = useRef<number | null>(null);
  /** Set while the find closes itself, so the blur that follows is not read as leaving it. */
  const closing = useRef(false);
  /** The cue Enter chose, revealed once the rows are drawn again. */
  const reveal = useRef<string | null>(null);
  const finding = query.trim() !== '';
  const matchIds = finding
    ? findMatches(
        cues.map((c) => {
          const v = viewOf(typed, c);
          const f = c.folderId ? rundown.folders.get(c.folderId) : undefined;
          return { id: c.id, texts: [v.label, summaryOf(c), graphicWords.get(c.sourceId)?.get(c.id)?.first, v.note, f ? folderName(f) : ''] };
        }),
        query,
      )
    : [];
  const activeAt = Math.max(0, Math.min(activeMatch, matchIds.length - 1));
  const cueById = finding ? new Map(cues.map((c) => [c.id, c] as const)) : null;
  const shownRows: RundownRow[] = cueById
    ? matchIds.map((id): CueRow => {
        const c = cueById.get(id)!;
        return { kind: 'cue', id, cue: c, no: (rundown.indexOf.get(id) ?? 0) + 1, folderId: c.folderId && rundown.folders.has(c.folderId) ? c.folderId : null };
      })
    : shy.hidden.size ? rundown.rows.filter((r) => r.kind === 'folder' || !shy.hidden.has(r.id)) : rundown.rows;
  const typeFind = (text: string) => {
    if (!finding && text.trim() && scrollBefore.current === null) scrollBefore.current = list.current?.scrollTop ?? 0;
    setQuery(text);
    setActiveMatch(0);
  };
  /** Close the find: on a chosen cue, reveal it; else put the scroll back. Focus leaves the box for
   *  the page, so SPACE takes and the list follows the air again. */
  const closeFind = (chosen: string | null) => {
    reveal.current = chosen;
    const back = scrollBefore.current;
    scrollBefore.current = null;
    if (!chosen && back !== null) requestAnimationFrame(() => { if (list.current) list.current.scrollTop = back; });
    setQuery('');
    setActiveMatch(0);
    closing.current = true;
    findInput.current?.blur();
    closing.current = false;
  };
  /** Focus left the box for anything but a match's own label (a row's ⋯ menu counts as leaving):
   *  the list goes back as Escape leaves it, so the keys never walk rows that are not drawn. */
  const leaveFind = (e: ReactFocusEvent<HTMLInputElement>) => {
    if (closing.current || !finding) return;
    const to = e.relatedTarget;
    if (to instanceof Element && list.current?.contains(to) && to.closest('[data-testid="select-cue"]')) return;
    closeFind(null);
  };
  const chooseMatch = (cueId: string) => {
    setRundownNote(null);
    selectCue(cueId);
    closeFind(cueId);
  };
  useEffect(() => {
    const id = reveal.current;
    if (finding || !id) return;
    reveal.current = null;
    const rowId = rundown.rowOf.get(id);
    if (rowId) list.current?.querySelector(`[data-row="${CSS.escape(rowId)}"]`)?.scrollIntoView({ block: 'nearest' });
  });
  // ONE CURSOR (#4542). A click leaves keyboard focus on the row it pressed, so when the selection
  // moves on without the mouse, focus goes with it: left behind, the old row wore a focus ring beside
  // the selected one, and Enter there selected it again. Focus only ever moves from one rundown row
  // to another: never out of a text box, a menu or a dialog, and never into the list from elsewhere.
  const focusCursor = useRef({ cursorRowId, selectedCueId, heldFolderRowId });
  useLayoutEffect(() => {
    const was = focusCursor.current;
    const moved = was.cursorRowId !== cursorRowId;
    focusCursor.current = { cursorRowId, selectedCueId, heldFolderRowId };
    const at = document.activeElement;
    if (finding || !cursorRowId || !(at instanceof HTMLButtonElement) || !list.current?.contains(at) || at.closest('[role="menu"], [data-holds-keys]')) return;
    const from = at.closest<HTMLElement>('[data-row]');
    if (!from || from.dataset.row === cursorRowId) return;
    // A Ctrl-, Shift- or right-click focuses a row the cursor did not move to; any other button in a
    // row keeps its focus until the cursor moves. Opening a folder moves the cursor to the selected
    // cue inside it without selecting another: its toggle keeps focus, to close it again.
    if (at.classList.contains('pd-folder-toggle') && was.selectedCueId === selectedCueId && was.heldFolderRowId === heldFolderRowId) return;
    if (!moved && !at.classList.contains('pd-cue-label')) return;
    if (list.current.querySelector('[role="menu"]')) return;
    list.current.querySelector<HTMLElement>(`[data-row="${CSS.escape(cursorRowId)}"] .pd-cue-label`)?.focus({ preventScroll: true });
  }, [cursorRowId, selectedCueId, heldFolderRowId, range, finding, menuRowId]);
  /** The rundown is one stop for Tab, the selected row, and the arrows move between rows. The matches
   *  of Find are each a stop. */
  const stopRowId = shownRows.some((r) => r.id === cursorRowId) ? cursorRowId : shownRows[0]?.id;
  const tabStop = (row: RundownRow): -1 | undefined => (finding || row.id === stopRowId ? undefined : -1);
  const onFindKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (matchIds.length) setActiveMatch(Math.max(0, Math.min(matchIds.length - 1, activeAt + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (matchIds[activeAt]) chooseMatch(matchIds[activeAt]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeFind(null);
    }
  };
  useEffect(() => {
    if (!finding) return;
    list.current?.querySelector('[data-testid="rundown-find-match"][aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [finding, activeAt, query]);

  /** The length column is there only when the rundown holds a server clip (plan §6.8). */
  const timed = cues.some((c) => playoutItemFor(c)?.kind === 'media');
  const authoring = useAccountAuthoring();
  useEffect(() => (authoring ? keepBasics() : undefined), [authoring]);
  /** The channel a cue plays on: a graphic the output's (the graphics channel), a server item its
   *  own, a clip of a Play-through folder the folder's. */
  const channelOfCue = (cue: ShowCue): number => {
    const item = playoutItemFor(cue);
    if (!item) return playoutSettings.channel;
    const through = item.kind === 'media' ? throughRoleOf(cue) : null;
    return through && item.adapter !== 'vmix' ? Number(folderSlotOf(through.folder).split('-')[0]) : channelOf(playoutSettings, item);
  };
  /** The channels the rundown plays on, when a server is set up. Rows say theirs only when there are
   *  two or more to tell apart (plan §20.3). */
  const channelsUsed = playoutConfigured(playoutSettings) ? [...new Set(cues.filter((c) => !isOgrafItem(playoutItemFor(c))).map(channelOfCue))].sort((a, b) => a - b) : [];
  const toneChannels = channelsUsed.length > 1;
  /** The channel NoaCG's own graphics air on, when a server is set up. */
  const graphicsChannel = playoutConfigured(playoutSettings) ? playoutSettings.channel : undefined;
  const graphicsTone = graphicsRouteColor(show.rundownColors, graphicsChannel);
  // A chip per channel the rows tell apart, and one for any route with its own colour, so an older
  // production's colour can always be changed or reset (#2302).
  const chipChannels = new Set<number>(toneChannels ? channelsUsed : []);
  for (const key of Object.keys(show.rundownColors ?? {})) {
    const n = /^channel:(\d+)$/.exec(key)?.[1];
    if (n && accentColor(show.rundownColors?.[key])) chipChannels.add(Number(n));
  }
  const legendChips = [
    ...(accentColor(show.rundownColors?.output) ? [{ route: 'output', channel: undefined as number | undefined, label: 'Output', title: 'NoaCG output', tone: routeColor(show.rundownColors) }] : []),
    ...[...chipChannels].sort((a, b) => a - b).map((ch) => ({ route: `channel:${ch}`, channel: ch as number | undefined, label: channelLabel(playoutSettings, ch), title: channelTitle(playoutSettings, ch), tone: routeColor(show.rundownColors, ch) })),
  ];
  const openChip = legendChips.find((chip) => chip.route === chipOpen);

  // ── THE LIST FOLLOWS THE AIR (plan §6.2). A cue that goes on air off-screen is scrolled into
  // view, so a take from the keys, a folder's All together or another operator never leaves the
  // operator hunting for the red row. It holds still while the operator is working IN the list:
  // a row being dragged, a menu open, focus in the rundown, or ten seconds after they scrolled
  // it by hand. Only the list scrolls - never the page, which on a phone is the column the verbs
  // are pinned to. A cue hidden in a collapsed folder is followed to its header, and the folder
  // never opens by itself: that would move rows under the operator.
  /** The row being dragged, by row id. An id and not a flag: a row removed mid-drag (a teammate's
   *  save) never gets its dragend, and a flag would then hold the list still for good. */
  const draggingRow = useRef<string | null>(null);
  /** What the drag moves. `getData` is empty during `dragover`, so it is kept here from `dragstart`. */
  const dragWhat = useRef<Movable | null>(null);
  const [aim, setAim] = useState<Aim | null>(null);
  const scrolledAt = useRef(-Infinity);
  useEffect(() => {
    const holdPosition = () => { scrolledAt.current = Date.now(); };
    window.addEventListener('noacg-direct-cue', holdPosition);
    return () => window.removeEventListener('noacg-direct-cue', holdPosition);
  }, []);
  // A menu counts while its row is drawn: one left open on a row a collapse then hid holds nothing still.
  const menuOpen = (menuRowId !== null && rundown.rows.some((r) => r.id === menuRowId)) || pickerOpen || addOpen;
  const liveKey = [...liveIds].join(' ');
  const wasLive = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const now = new Set(liveKey ? liveKey.split(' ') : []);
    const arrived = [...now].find((id) => !wasLive.current.has(id));
    wasLive.current = now;
    if (!arrived || offstage) return;
    const dragged = draggingRow.current;
    const held =
      (!!dragged && rundown.rows.some((r) => r.id === dragged)) ||
      menuOpen ||
      finding ||
      !!rail.current?.contains(document.activeElement) ||
      scrolledLately(scrolledAt.current);
    const box = list.current;
    const rowId = rundown.rowOf.get(arrived);
    const row = rowId ? box?.querySelector<HTMLElement>(`[data-row="${CSS.escape(rowId)}"]`) : null;
    if (held || !box || !row) return;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
    // `rundown` is read for the drag check and the row lookup only, as of this render; following is
    // decided when the live set changes, not whenever the rundown does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, offstage, menuOpen, finding]);

  // ── THE DRAG (plan §7): aimed by the row under the pointer and the third of it, drawn as a line
  // where it will land, and one write at the drop. A pointer in the gap between two rows keeps the
  // aim it had, so the line never flickers to the end of the list and back. ──
  const startDrag = (row: RundownRow, e: DragEvent<HTMLDivElement>) => {
    if (!authoring) { e.preventDefault(); return; }
    // No state is set here: re-rendering the drag source inside dragstart can cancel the drag.
    draggingRow.current = row.id;
    // A row in the selection carries the whole selection, in its order (docs/CLIP_PLAYBACK_PLAN.md
    // §20.2); any other row moves alone.
    const rowIds = rowCueIds(rundown, row);
    const carries = range.size > 1 && rowIds.length > 0 && rowIds.every((id) => range.has(id));
    dragWhat.current = carries ? { cueIds: [...range] } : row.kind === 'cue' ? { cueId: row.cue.id } : { folderId: row.folder.id };
    e.dataTransfer.setData(row.kind === 'cue' ? 'text/noacg-cue' : 'text/noacg-folder', row.kind === 'cue' ? row.cue.id : row.folder.id);
  };
  const endDrag = () => {
    draggingRow.current = null;
    dragWhat.current = null;
    setAim(null);
  };
  /** Which row, and which third of it, the pointer is over - or the end of the list. Null for a gap. */
  const aimAt = (e: DragEvent<HTMLDivElement>): { rowId: string; band: ReturnType<typeof bandAt> } | 'end' | null => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-drop-end]')) return 'end';
    const rowEl = target.closest<HTMLElement>('[data-row]');
    if (rowEl) {
      const rect = rowEl.getBoundingClientRect();
      const y = e.clientY - rect.top;
      // A folder's header: its top quarter above the folder, the rest into it.
      return { rowId: rowEl.dataset.row!, band: rowEl.classList.contains('pd-folder') ? headerBandAt(y, rect.height) : bandAt(y, rect.height) };
    }
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-row]');
    const last = rows?.[rows.length - 1];
    return last && e.clientY > last.getBoundingClientRect().bottom ? 'end' : null;
  };
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const what = dragWhat.current;
    if (!what) return;
    const at = aimAt(e);
    if (!at) return;
    const key = at === 'end' ? 'end' : `${at.rowId}:${at.band}`;
    if (aim?.key === key) return;
    setAim({ key, rowId: at === 'end' ? 'end' : at.rowId, plan: planDrop(show, rundown, what, at, shy.hidden) });
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!authoring) { endDrag(); return; }
    const types = e.dataTransfer.types;
    const cueId = types.includes('text/noacg-cue') ? e.dataTransfer.getData('text/noacg-cue') : '';
    const folderId = types.includes('text/noacg-folder') ? e.dataTransfer.getData('text/noacg-folder') : '';
    // A selection is carried in memory: the transfer names only the row that was grabbed.
    const carried = dragWhat.current;
    const what: Movable | null = carried && 'cueIds' in carried ? carried : cueId ? { cueId } : folderId ? { folderId } : carried;
    const at = aimAt(e) ?? (aim ? (aim.rowId === 'end' ? 'end' : null) : null);
    const plan = what && at ? planDrop(show, rundown, what, at, shy.hidden) : (aim?.plan ?? null);
    endDrag();
    if (!what || !plan) return;
    if (plan.refused) {
      setRundownNote(plan.refused);
      return;
    }
    void moveRundown(what, plan.place);
  };
  /** A row's drop mark: the line where the drop LANDS, which for a folder moved beside another is that
   *  folder's edge rather than the row under the pointer; a refusal on the row under the pointer. */
  const markFor = (rowId: string) => {
    const plan = aim?.plan;
    if (!plan) return null;
    if (plan.refused) return aim.rowId === rowId ? { refused: true as const } : null;
    return plan.mark.rowId === rowId ? plan.mark : null;
  };

  /** The folder a drop into by its header lights whole, while the drag hovers there. */
  const litFolder = aim?.plan && !aim.plan.refused ? (aim.plan.mark.folder ?? null) : null;

  /** The folders a cue could be moved into from its menu: every other folder there is. */
  const otherFolders = (folderId: string | null) => [...rundown.folders.values()].filter((f) => f.id !== folderId);

  const rangeCount = range.size;
  const selectedCue = cues.find((c) => c.id === selectedCueId);
  const folderCueIds = rangeCount ? [...range] : selectedCue && !selectedCue.folderId ? [selectedCue.id] : [];
  // The bar's + New graphic press, so this door asks before it discards a wizard walk left
  // mid-way, or unsaved work, exactly as the bar's does (e2e/wizard-draft-guard.spec.ts).
  const createGraphic = () => startNewGraphic(show.id);
  const pickAdd = (run: () => void) => () => {
    setAddOpen(false);
    run();
  };
  const openMedia = (kind?: 'movie' | 'audio') => {
    setFilling(null);
    setPickerMedia(kind);
    setObsPickerOpen(false);
    setPickerOpen(o => !o);
  };
  // Read only while the menu is open: a graphic added before its saved entries came with it.
  const entriesToAdd = addOpen && selectedGraphicId ? savedEntriesToAdd(show, selectedGraphicId, library).length : 0;
  /** Add to the rundown, as a step of Undo. The cursor goes to what came at once, never away from a cue or a folder
   *  chosen while an earlier save was out: the next Take is that one's. What was made once it is saved, else null. */
  const add = async <T extends { shows: Show[]; error: string | null }>(mutation: () => T, cueOf: (made: T) => string | null | undefined, before = nextTake, undoable = true): Promise<T | null> => {
    let made: T | null = null;
    const saved = await writeNow(() => {
      const result = mutation();
      made = result;
      const cueId = result.error ? null : cueOf(result);
      // After the page has been handed the rundown that holds it.
      if (cueId) queueMicrotask(() => { if (openShow.current === show.id && nextTakeNow.current === before) selectCue(cueId); });
      return result;
    }, 'Add cue', 'Nothing was added', undoable);
    return saved ? made : null;
  };
  /** Basic graphics in one write. The cursor goes to the first once they are stored, for only then is it known to be
   *  there: another tab may have changed what was left to add. */
  const addAll = async (picks: Parameters<typeof addBasics>[1], how: Parameters<typeof addBasics>[2], before: string | null) => {
    const made = await add(() => addBasics(show.id, picks, how), () => null);
    if (made?.cueId && openShow.current === show.id && nextTakeNow.current === before) selectCue(made.cueId);
    return made;
  };
  /** The picked basic graphics, a cue on each, in one write (docs/work-specs/basics/picker-rules.md). */
  const addPicked = async (tiles: readonly BasicsTile[], missing: boolean) => {
    const into = heldFolderId ?? undefined;
    const before = nextTake;
    // A folder that takes none of them says so before the wait.
    const refused = into === undefined ? null : newGraphicCueIntoRefusal(show.id, into, tiles[0].name);
    if (refused) { setRundownNote(refused); return; }
    const needed = tiles.filter((tile) => !basicsInPool(show.graphics, tile.id) && !basicsTemplate(tile.id));
    if (needed.length) {
      setBasicsBusy(true);
      const count = (here: number) => { if (openShow.current === show.id) setRundownNote(`Adding ${tiles.length - needed.length + here} of ${tiles.length}…`); };
      count(0);
      const here = await fetchBasics(needed, count).catch(() => null);
      // The show was closed meanwhile: nothing is written to it.
      if (openShow.current !== show.id) return;
      setBasicsBusy(false);
      setRundownNote(here ? null : NO_GRAPHICS);
      if (!here) return;
    }
    const made = await addAll(tiles.map((tile) => ({ tile, template: basicsTemplate(tile.id), missing })), { into }, before);
    if (made && openShow.current === show.id) setBasicsTicked(new Set());
  };
  /** The starter show into this empty rundown. What went wrong is said beside the rundown: the button is gone as soon
   *  as there are cues. */
  const addStarter = async (starter: Parameters<typeof addBasics>[1]): Promise<string | null> => {
    if (openShow.current === show.id) await addAll(starter, { empty: true }, null);
    return null;
  };
  // One definition owns both entry points: terminology, help, availability and action.
  const addActions = [
    { id: 'add-cue', label: 'Cue on selected graphic', help: undefined, disabled: !selectedGraphicId, footer: false, run: () => {
      if (selectedGraphicId) void add(() => addShowCue(show.id, selectedGraphicId, undefined, undefined, heldFolderId ?? undefined), (r) => r.cueId);
    } },
    ...(entriesToAdd ? [{ id: 'add-saved-entries', label: entriesToAdd === 1 ? 'Saved entry of selected graphic' : `${entriesToAdd} saved entries of selected graphic`, help: undefined, disabled: false, footer: false, run: () =>
      void add(() => addSavedEntryCues(show.id, selectedGraphicId!, heldFolderId ?? undefined), (r) => r.cueIds[0]) }] : []),
    { id: 'add-graphic', label: 'Graphic from library…', help: undefined, disabled: false, footer: false, run: () => {
      const doc = library.find(g => g.id === addPick);
      if (doc) {
        const drops = addAgainDrops(show, [{ template: doc.template, graphicId: doc.id }]);
        // Armed from the + Add menu too, so the question is brought into view where it is asked.
        if (drops && drops !== addArmed) { setAddArmed(drops); libraryPick.current?.scrollIntoView({ block: 'nearest' }); return; }
        setAddArmed(null);
        // A picture graphic of the show that gives up its name takes its data and its controls along, which Undo leaves.
        const moves = !!poolPlacement(show.graphics, { name: doc.template.name, type: doc.template.type, graphicId: doc.id }).rename;
        // A folder held stays held, so the next graphic lands in it too (#3394).
        void add(() => addGraphicToShow(show.id, doc.template, { graphicId: doc.id, into: heldFolderId ?? undefined }), (r) => (heldFolderId ? null : r.cueId), nextTake, !moves)
          .then(made => { if (made) setAddPick(now => (now === doc.id ? '' : now)); });
      }
      else { libraryPick.current?.scrollIntoView({ block: 'nearest' }); libraryPick.current?.focus(); }
    } },
    { id: 'production-new-graphic', label: 'New graphic…', help: 'Create a graphic using this production’s look.', disabled: false, footer: true, run: createGraphic },
    { id: 'add-pictures', label: 'Upload image…', help: `PNG/JPG graphics, up to ${MAX_PICTURES}.`, disabled: false, footer: true, run: () => pictureInput.current?.click() },
    // A practice page's pretend systems have only what the show names already.
    ...(practised !== null ? [] : casparOn ? [
      { id: 'add-from-server', label: 'CasparCG files…', help: playoutConfigured(playoutSettings) ? undefined : 'Set up NoaCG Bridge in Playout settings.', disabled: !playoutConfigured(playoutSettings), footer: true, run: () => openMedia() },
      { id: 'add-audio', label: 'Audio / effect…', help: 'A sound-only cue on its own audio layer.', disabled: !playoutConfigured(playoutSettings), footer: false, run: () => openMedia('audio') },
    ] : vmixMediaReady ? [
      { id: 'add-from-vmix', label: 'From vMix…', help: undefined, disabled: false, footer: true, run: () => openMedia() },
    ] : []),
    ...(obsReady && practised === null ? [
      { id: 'add-from-obs', label: 'From OBS…', help: undefined, disabled: false, footer: true, run: () => { setPickerOpen(false); setOgrafPickerOpen(false); setObsPickerOpen(o => !o); } },
    ] : []),
    ...(ografReady && practised === null ? [
      { id: 'add-from-ograf', label: 'From OGraf server…', help: undefined, disabled: false, footer: true, run: () => { setPickerOpen(false); setObsPickerOpen(false); setOgrafPickerOpen(o => !o); } },
    ] : []),
    { id: 'add-osc', label: 'OSC cue', help: 'Sends one message to a lighting desk or show controller on Take.', disabled: false, footer: false, run: () =>
      void add(() => addOscCue(show.id, show.oscDestinations?.[0]?.id ?? '', selectedCue?.id, heldFolderId ?? undefined), (r) => r.cueId) },
    { id: 'add-http', label: 'HTTP cue', help: 'Sends one web request to a device or show controller on Take.', disabled: false, footer: false, run: () =>
      void add(() => addHttpCue(show.id, selectedCue?.id, heldFolderId ?? undefined), (r) => r.cueId) },
    { id: 'add-midi', label: 'MIDI cue', help: 'Sends one MIDI message to a device on this computer on Take.', disabled: false, footer: false, run: () =>
      void add(() => addMidiCue(show.id, selectedCue?.id, heldFolderId ?? undefined), (r) => r.cueId) },
    { id: 'add-companion', label: 'Companion cue', help: 'Presses one Bitfocus Companion button on Take, for a mixer, camera or router.', disabled: false, footer: false, run: () =>
      void add(() => addCompanionCue(show.id, selectedCue?.id, heldFolderId ?? undefined), (r) => r.cueId) },
    { id: 'add-obs-scene', label: 'OBS scene change', help: 'Changes the scene in OBS on Take, with a stinger or another transition you have in OBS.', disabled: false, footer: false, run: () =>
      void add(() => addObsSceneCue(show.id, selectedCue?.id, heldFolderId ?? undefined), (r) => r.cueId) },
    { id: 'add-empty-folder', label: 'New folder', help: undefined, disabled: false, footer: false, run: () => void newEmptyFolder() },
    { id: 'add-folder', label: 'Folder from selected cues', help: undefined, disabled: !folderCueIds.length, footer: false, run: () => void newFolder(folderCueIds) },
  ];
  /** Some cue of the selection is in a folder: its menu offers to take them out. */
  const rangeInFolder = [...range].some((id) => !!rundown.rowOf.get(id) && cues.some((c) => c.id === id && !!c.folderId && rundown.folders.has(c.folderId)));
  const feedback = aim?.plan?.refused ?? rundownNote;
  let feedbackTone = 'status-bad';
  if (!aim?.plan?.refused) {
    if (feedback?.startsWith('✓') || feedback === 'Rundown refreshed from cloud.') feedbackTone = 'status-ok';
    else if (feedback?.startsWith('Refreshing') || feedback?.startsWith('Adding ') || feedback?.endsWith(' left out.') || feedback?.includes('local workspace')) feedbackTone = 'hint';
  }

  const goTo = (cueId: string) => {
    selectCue(cueId);
    const rowId = rundown.rowOf.get(cueId);
    if (rowId) list.current?.querySelector(`[data-row="${CSS.escape(rowId)}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <aside ref={rail} id="pd-rundown" className={`pd-rail pd-rundown${offstage ? ' pd-offstage' : ''}`}>
      <div className="pd-rail-head">
        <h2>Cue rundown</h2>
        <span className="muted">{cues.length}</span>
        {shy.count > 0 && (
          <button type="button" className="pd-shy" aria-pressed={shy.hide} title="Only you see this" onClick={shy.toggle} data-testid="rundown-shy">
            {shySays(shy.count, rundown.rows.filter((r) => shy.hidden.has(r.id)).length, shy.hide)}
          </button>
        )}
        {/* Which tone is which channel, in the studio's words (plan §20.3). A chip sets its channel's
            colour (#2302); an older production's own output colour keeps a chip until it is reset. */}
        {legendChips.length > 0 && (
          <span ref={legendRef} className="pd-ch-legend" data-testid="channel-legend">
            {legendChips.map((chip) => (
              <button
                key={chip.route}
                type="button"
                className="pd-ch-chip"
                style={{ '--pd-ch': chip.tone } as CSSProperties}
                title={chip.title}
                aria-haspopup="dialog"
                aria-expanded={chipOpen === chip.route}
                disabled={!authoring}
                onClick={() => setChipOpen((o) => (o === chip.route ? null : chip.route))}
                data-testid="channel-chip"
              >
                {chip.label}
              </button>
            ))}
          </span>
        )}
        {/* Outside the legend, which clips its overflow: the open chip's colour. */}
        {openChip && (
          <div className="lib-menu-host pd-ch-color-host" data-holds-keys="">
            <LibMenu open onClose={() => setChipOpen(null)} role="dialog" triggerRef={legendRef} testid="channel-color-menu">
              <RouteColorControl show={show} route={openChip.route} name={openChip.title} setShows={setShows} fallback={routeColor(undefined, openChip.channel)} />
            </LibMenu>
          </div>
        )}
        {cues.length > 0 ? (
          <input
            ref={findInput}
            id="rundown-find"
            className="pd-find"
            type="search"
            placeholder="Find"
            aria-label="Find a cue"
            title={`Find a cue: / or ${COMMAND}K`}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => typeFind(e.target.value)}
            onKeyDown={onFindKey}
            onBlur={leaveFind}
            data-testid="rundown-find"
          />
        ) : (
          <div className="spacer" />
        )}
        <div className="lib-menu-host pd-rundown-add">
          <button
            aria-haspopup="menu"
            aria-expanded={addOpen}
            onClick={() => { setPickerOpen(false); setObsPickerOpen(false); setOgrafPickerOpen(false); setBasicsOpen(false); setAddOpen((o) => !o); }}
            data-testid="rundown-add"
          >
            + Add
          </button>
          {/* Keyed, so the list is placed on the screen by its own size. */}
          <LibMenu key={basicsOpen ? 'basics' : 'menu'} open={addOpen} onClose={() => setAddOpen(false)} testid="rundown-add-menu" className="pd-rundown-add-menu">
            {basicsOpen ? (
              <BasicsPicker
                disabled={!authoring || basicsBusy}
                ticked={basicsTicked}
                inShow={basicsWithCue(show)}
                onTick={(id) => setBasicsTicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; })}
                onAdd={(tiles, missing) => pickAdd(() => void addPicked(tiles, missing))()}
                onBack={() => setBasicsOpen(false)}
              />
            ) : (<>
            <button role="menuitem" disabled={!authoring} data-testid="menu-basics" onClick={() => setBasicsOpen(true)}>Basic graphics…</button>
            <div role="separator" className="pd-setup-sep" />
            {addActions.map(action => <button key={action.id} role="menuitem" disabled={!authoring || action.disabled} title={action.help} data-testid={action.id === 'add-cue' ? action.id : `menu-${action.id}`} onClick={pickAdd(action.run)}>{action.label}</button>)}
            <div role="separator" className="pd-setup-sep" />
            {openCueBook && <button role="menuitem" disabled={!authoring || !cues.length} onClick={pickAdd(openCueBook)} data-testid="rundown-cue-book">Cues in a spreadsheet…</button>}
            <button role="menuitem" disabled={refreshing} onClick={pickAdd(() => void refreshRundown())} data-testid="rundown-refresh">{refreshing ? 'Refreshing…' : 'Refresh rundown'}</button>
            </>)}
          </LibMenu>
          {(vmixOn ? vmixMediaReady : playoutConfigured(playoutSettings)) && <PlayoutItemPicker
            // Named media shortcuts start on their own tab each time they open.
            key={vmixOn ? JSON.stringify([vmixPairing(playoutSettings), vmixMediaRev, pickerOpen]) : pickerMedia ? `${pickerMedia}-${pickerOpen}` : 'all'}
            open={pickerOpen}
            vmix={vmixOn}
            mediaFilter={pickerMedia}
            wanted={fillingName}
            triggerRef={serverPick}
            onClose={() => { setPickerOpen(false); setFilling(null); }}
            library={library}
            onAdd={async (items) => {
              if (!authoring) return false;
              // Retain the server picker's kind-specific channel and safe default layer.
              const { items: chosen, output } = serverItems(items, !!vmixOn);
              if (filling) {
                if (chosen.length !== 1 || chosen[0].kind !== 'media') { setRundownNote('Choose one file.'); return false; }
                if (!(await fillFile(filling, chosen[0], output))) return false;
                setFilling(null);
                setPickerOpen(false);
                return true;
              }
              const made = await add(() => addPlayoutItems(show.id, chosen, { output, into: heldFolderId ?? undefined }), () => null);
              return !!made?.cueIds.length;
            }}
          />}
          {obsReady && <PlayoutItemPicker
            obs
            open={obsPickerOpen}
            triggerRef={obsPick}
            onClose={() => setObsPickerOpen(false)}
            library={library}
            onAdd={async (items) => {
              if (!authoring) return false;
              const made = await add(() => addPlayoutItems(show.id, obsItems(items), { into: heldFolderId ?? undefined }), () => null);
              return !!made?.cueIds.length;
            }}
          />}
          {ografReady && <OgrafPicker
            open={ografPickerOpen}
            triggerRef={ografPick}
            onClose={() => setOgrafPickerOpen(false)}
            itemsNow={() => loadShows().find((s) => s.id === show.id)?.playoutItems ?? []}
            onAdd={async (graphic) => {
              if (!authoring) return 'this account is paused.';
              let refused: string | null = null;
              const made = await add(() => {
                const result = addOgrafGraphic(show.id, graphic, { into: heldFolderId ?? undefined });
                refused = result.error;
                return result;
              }, () => null);
              return made ? null : refused ?? 'it was not saved.';
            }}
          />}
        </div>
      </div>

      {(lockedToReview > 0 || parts.length > 0) && authoring && (
        <div className="pd-locked-line" data-testid="locked-line">
          {lockedToReview > 0 && <button type="button" onClick={reviewLocked} data-testid="locked-review">{lockedToReview} locked {lockedToReview === 1 ? 'cue' : 'cues'}: Review…</button>}
          {parts.map((p) => <button key={p.key} type="button" onClick={() => goTo(p.cueId)} data-testid="open-part">{p.text}</button>)}
        </div>
      )}

      {cues.length === 0 && (
        <>
          <p className="hint pd-cues-empty" data-testid="no-cues">
            No cues yet. Add your first graphic below, and it appears here, ready to take on air.
          </p>
          {authoring && <div className="pd-cues-starter"><StarterButton key={show.id} testid="rundown-starter" onReady={addStarter} /></div>}
        </>
      )}


      <div
        ref={list}
        className={`pd-cues${timed ? ' pd-cues--timed' : ''}`}
        data-testid="cue-list"
        // A HAND on the list, not the list moving: the follow's own scrolling fires `scroll` too,
        // so only a wheel or a touch counts as the operator having looked somewhere on purpose.
        onWheel={() => (scrolledAt.current = Date.now())}
        onTouchMove={() => (scrolledAt.current = Date.now())}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragLeave={(e) => {
          if (!list.current?.contains(e.relatedTarget as Node | null)) setAim(null);
        }}
        // A press on the list's own background clears the range, as Home's library does.
        onPointerDown={(e) => {
          shy.pressed();
          if (e.target === e.currentTarget && rangeCount) clearRange();
        }}
      >
        {finding && matchIds.length === 0 && <p className="hint pd-find-none">No cue matches.</p>}
        {shownRows.map((row) => {
          if (row.kind === 'folder') {
            const { folder } = row;
            const hidden = folder.collapsed === true ? row.runCues : [];
            const hiddenSelected = hidden.find((c) => c.id === selectedCueId);
            // A shared layer never hides behind a collapsed header (§6.2): the header carries it, the
            // selected cue's first while its Take meets something.
            const hiddenMeets = hiddenSelected && meeting ? meeting : null;
            const hiddenClash = (hiddenMeets ? [hiddenSelected!] : hidden)
              .map((c) => ({ c, g: graphicByPoolId.get(c.sourceId) }))
              .find(({ g }) => g && (clashes.get(graphicLayer(g))?.length ?? 0) > 1);
            const hiddenReplaced = hidden.map((c) => replacedCues.get(c.id)).find(Boolean);
            const members = rundown.members.get(folder.id) ?? [];
            const missed = members.filter((c) => takeMisses[c.id]).length;
            const onCaspar = folderMode(folder) === 'through' && !throughPlayer(members, show.playoutItems ?? []);
            return (
              <FolderRow
                key={row.id}
                row={row}
                hidden={folder.collapsed === true ? 0 : row.runCues.filter((c) => shy.hidden.has(c.id)).length}
                air={folderAir[folder.id]}
                missed={missed}
                selected={heldFolderRowId !== null && cursorRowId === row.id}
                holdsCursor={hiddenSelected ? hiddenSelected.label : null}
                inRange={members.length > 0 && members.every((c) => range.has(c.id))}
                timed={timed}
                // Its vMix clips' rows and its panel name their player, which would crowd out its name.
                slot={onCaspar ? folderSlotOf(folder) : null}
                slotTone={onCaspar ? routeColor(show.rundownColors, Number(folderSlotOf(folder).split('-')[0])) : null}
                clash={
                  hiddenClash
                    ? {
                        title: `${hiddenMeets ? hiddenMeets.title : `${hiddenClash.c.label} shares layer ${graphicLayer(hiddenClash.g!)} with another graphic. ${layerSays(layerPeers(hiddenClash.g!.name), (clashes.get(graphicLayer(hiddenClash.g!)) ?? []).filter((g) => g.id !== hiddenClash.g!.id), sceneClash?.(hiddenClash.g!.name) ?? [])}`} Click to change its layer.`,
                        meets: !!hiddenMeets,
                        onRepair: () => {
                          toggleFolder(folder.id);
                          onLayerRepair(hiddenClash.c.id);
                        },
                      }
                    : null
                }
                replaced={hiddenReplaced ? `${hiddenReplaced.cueId ? cues.find((c) => c.id === hiddenReplaced.cueId)?.label ?? 'A cue' : 'A cue'} was replaced on the server.` : null}
                drop={markFor(row.id)}
                menuOpen={menuRowId === row.id}
                onSelect={(shift, toggle) => {
                  setRundownNote(null);
                  clickRow(row, shift, toggle, shy.hidden);
                }}
                tabIndex={tabStop(row)}
                onToggle={() => toggleFolder(folder.id)}
                onMenu={() => { if (authoring) setMenuRowId((m) => (m === row.id ? null : row.id)); }}
                onCloseMenu={() => setMenuRowId(null)}
                onRemove={() => {
                  setMenuRowId(null);
                  void removeFolder(folder.id);
                }}
                pin={(() => {
                  const pinned = pinnedItems.some((p) => p.kind === 'folder' && p.id === folder.id);
                  return {
                    pinned,
                    toggle: () => {
                      setMenuRowId(null);
                      onPinItem({ kind: 'folder', id: folder.id }, !pinned);
                    },
                  };
                })()}
                scene={
                  obsScenes
                    ? {
                        on: folder.obsScene === true,
                        copied: obsScenes.copied === folder.id,
                        onToggle: () => {
                          setMenuRowId(null);
                          obsScenes.setScene(folder.id, folder.obsScene !== true);
                        },
                        onCopy: obsScenes.copyLink ? () => obsScenes.copyLink!(folder.id) : null,
                        shared: folder.obsShared === true,
                        onShared: () => {
                          setMenuRowId(null);
                          obsScenes.setShared(folder.id, folder.obsShared !== true);
                        },
                      }
                    : null
                }
                onDragStart={(e) => startDrag(row, e)}
                onDragEnd={endDrag}
              />
            );
          }
          const { cue } = row;
          const view = viewOf(typed, cue);
          const cueGraphic = cueGraphicName(cue);
          const poolEntry = graphicByPoolId.get(cue.sourceId);
          const playoutItem = playoutItemFor(cue);
          const vmixItem = playoutItem?.adapter === 'vmix';
          const ografItem = isOgrafItem(playoutItem) ? playoutItem : null;
          const adapterOff = playoutItem ? serverCueOffRefusal(cue, casparOn, vmixOn, playoutItem, obsReady, ografReady) : null;
          const cueIsLive = liveIds.has(cue.id);
          // ON AIR ONLY WHEN IT IS, as the program monitor says it (studio-day-playout AC-9): a server
          // cue plays through NoaCG Bridge whether or not the production is started (D16), a graphic
          // reaches air only once it is. Not started, a graphic that is up is UP, in the monitor's grey.
          // An OBS cue whose scene is not on program is up there, and no viewer sees it.
          const offProgram = cueIsLive && !!playoutItem && !!serverOnAir[playoutItem.id]?.offProgram;
          // An OGraf cue says how it is up, and one only loaded or not confirmed is not said to be on air.
          const ografLive = cueIsLive && ografItem ? serverOnAir[ografItem.id] : undefined;
          const ografSays = ografAirWords(ografLive, ografItem);
          const cueAirs = cueIsLive && !offProgram && (started || !!playoutItem) && ografSure(ografLive);
          const isSelected = cue.id === (selectedCueId ?? '');
          // The amber tally is the cue ON PREVIEW - the selection in 'take' mode, and in
          // 'preview-then-take' mode the cue SPACE put there, which the cursor may have left.
          const isPreviewed = cue.id === (previewCueId ?? '');
          // Removal wording, decided per row. How many cues the graphic has says whether this
          // one takes the graphic with it (shows.ts removeShowCue) and whether removing the
          // graphic outright is a distinct gesture at all; pictures live ONLY in their pool
          // graphic, so losing it loses the uploads and the operator has to be told.
          const siblingCues = cues.filter((c) => c.sourceId === cue.sourceId).length;
          const pictures = poolEntry?.type === 'picture' ? poolEntry.template.assets.length : 0;
          const layer = poolEntry ? graphicLayer(poolEntry) : 0;
          const clashWith = poolEntry ? (clashes.get(layer) ?? []).filter((g) => g.id !== poolEntry.id) : [];
          const meets = isSelected ? meeting : null;
          const sceneClashWith = poolEntry && clashWith.length ? (sceneClash?.(poolEntry.name) ?? []) : [];
          // A clip of a Play-through folder plays on the folder's slot, not its own (plan §6.6), so
          // everything that says where it plays names the folder's.
          const through = playoutItem?.kind === 'media' ? throughRoleOf(cue) : null;
          const address = through ? folderSlotOf(through.folder) : ografItem ? (ografLive ? ografUpAt(ografLive, ografItem) : ografPlaceName(ografItem)) : playoutItem ? slotAddress(itemSlot(playoutSettings, playoutItem)) : '';
          const oscCue = isControlCue(cue);
          const deviceWarns = oscCue ? companionWarning(cue, companionLooks) ?? obsSceneWarning(cue, obsLook) : null;
          const deviceLocked = oscCue && !!readLocked(cue.control);
          const sendTags = oscCue ? oscTags(oscMarks[cue.id], oscOwed.has(cue.id), deviceLocked || !!deviceWarns) : [];
          // Two state tags are all a device cue's row has room for beside its name (#4342): NOT TAKEN
          // would repeat them, and the row's outline already says it is the selected one.
          const deviceTagsFull = Number(deviceLocked) + Number(!!deviceWarns) + sendTags.length > 1;
          const oscFlashTone = oscCue ? oscFlash(oscMarks[cue.id]) : null;
          const kind = oscCue
            ? { glyph: '⇢', tone: 'control', name: controlKindName(cue) }
            : poolEntry
            ? poolEntry.type === 'picture' ? { glyph: '▧', tone: 'image', name: 'NoaCG image' } : { glyph: 'T', tone: 'graphic', name: 'Graphic' }
            : playoutItem?.kind === 'media'
              ? playoutItem.mediaKind === 'audio' ? { glyph: '♪', tone: 'audio', name: 'Audio' }
                : playoutItem.mediaKind === 'still' ? { glyph: '▧', tone: 'image', name: 'Server image' }
                : playoutItem.mediaKind === 'movie' ? { glyph: '▶', tone: 'clip', name: 'Video' }
                : { glyph: '?', tone: 'server', name: 'Server media (unspecified)' }
              : playoutItem ? { glyph: 'T', tone: 'graphic', name: ografItem ? 'OGraf graphic' : 'Server template' }
                : { glyph: '?', tone: 'missing', name: 'Missing graphic' };
          // THE BADGE NAMES THE LAYER (D10): the output word went; with CasparCG on, the slot the
          // graphics ride on there comes first, since that is where they air.
          const carrier = `${playoutSettings.channel}-${playoutSettings.layer}`;
          // The G stands only beside a CasparCG address, which counts its own layers.
          const graphicBadge = casparOn ? `${carrier} · G${layer}` : String(layer);
          const graphicRouteHelp = `NoaCG graphic layer ${layer}${casparOn ? `, on CasparCG ${carrier}. ${TWO_LAYER_SYSTEMS}` : ''}`;
          const routeTone = playoutItem && !vmixItem && !ografItem ? routeColor(show.rundownColors, channelOfCue(cue)) : graphicsTone;
          const summary = summaryOf(cue);
          // What the cue plays of its file: a trimmed clip reads its own length.
          const length = playoutItem?.kind === 'media' ? lengthText(segmentSeconds(cue, playoutItem)) : '';
          // Its fades and trim, beside the ending: set in the cue's settings, read here at a glance.
          const timing = playoutItem?.kind === 'media' ? timingMarks(cue, playoutItem) : null;
          // WHAT HAPPENS AT ITS END, after the name (plan §6.2): loops, plays the next, clears. Hold
          // is the default and wears nothing. Read by the loop rule of the record (control/cuePlayback.ts);
          // in a Play-through folder, by the folder.
          // The last clip of a folder that ends keeps its own ending, with Play next read as Hold, as its
          // panel says (control/cuePlayback.ts asFolderMember).
          const folderEnd = through ? THROUGH_END[through.role] : undefined;
          const ownEnd = playoutItem?.kind === 'media' ? effectiveEnd(through?.role === 'last' ? asFolderMember(cue, playoutItem, true) : cue, playoutItem) : 'hold';
          const endMark = folderEnd
            ? { glyph: folderEnd.glyph, says: folderEnd.words, testid: through!.role === 'middle' ? 'cue-next-mark' : 'cue-loop' }
            : (END_MARKS[ownEnd] ?? null);
          // Where this clip is up, if it is: the slot it was TAKEN to, whatever its editor says now.
          const upAt = cueIsLive && playoutItem?.kind === 'media' ? serverOnAir[playoutItem.id]?.slot : undefined;
          // Waiting on the server behind whatever plays on its slot (`LOADBG`). In a folder's run the
          // same file can wait twice, so the run's own next entry names the cue.
          const next = !cueIsLive && playoutItem?.kind === 'media' ? serverOwnership.queued[address] : undefined;
          const nextHere = through
            ? !!next && serverOwnership.sequences[address]?.next[0]?.cueId === cue.id
            : !!next && !!playoutItem && namesItem(playoutItem.name, next.file);
          const replaced = replacedCues.get(cue.id);
          const offline = !!playoutItem && !poolEntry && !!offlineItems?.includes(playoutItem.id);
          const miss = !cueIsLive ? takeMisses[cue.id] : undefined;
          // A TIMED CUE (docs/RUNDOWN_AUTOMATION_PLAN.md §2.1), only where timed cues run: its length and
          // end, or its own lane's countdown while it is the cue that armed it. A missed Out
          // says so only while its cue is up: a card that left by itself needed none (#4860).
          const lane = cueGraphic ? cueArms?.[cueGraphic] : undefined;
          const laneArm = lane?.cue === cue.id && armStands(lane, cueIsLive) ? lane : undefined;
          const timedAuto = cueArms && cueGraphic && cue.auto ? readAuto(cue) : null;
          const armingArm = !cueIsLive ? armedBy?.get(cue.id) : undefined;
          const adjusted = adjustedSays(poolEntry?.adjust, cue.adjust);
          const empty = emptyOf(cue, view.values);
          const rowMenuId = row.id;
          const inFolder = !!row.folderId;
          const ownFolder = row.folderId ? rundown.folders.get(row.folderId) : undefined;
          const takesRange = range.has(cue.id) && rangeCount > 1;
          const drop = markFor(row.id);
          /** The channel's tone on the slot, when the rundown has two or more channels. */
          const ch = { 'data-ch': playoutItem && !ografItem ? channelOfCue(cue) : 'output', style: { '--pd-ch': routeTone } as CSSProperties };
          const press = (e: ReactMouseEvent) => {
            if (finding) return chooseMatch(cue.id);
            setRundownNote(null);
            clickRow(row, e.shiftKey, e.ctrlKey || e.metaKey, shy.hidden);
          };
          return (
            <div
              key={cue.id}
              onMouseDown={(e) => (finding || e.shiftKey) && besideButtons(e) && e.preventDefault()}
              onClick={(e) => { if (besideButtons(e)) press(e); }}
              className={`pd-cue${isSelected ? ' selected' : ''}${cueAirs ? ' on-air' : cueIsLive ? (ografSays || offProgram ? ' up-off' : ' up-here') : isPreviewed ? ' on-pvw' : ''}${inFolder ? ' in-folder' : ''}${range.has(cue.id) ? ' in-range' : ''}${cutIds.has(cue.id) ? ' cut' : ''}${offline ? ' media-offline' : ''}`}
              data-testid={finding ? 'rundown-find-match' : rowTestId(row)}
              {...(finding && row.id === matchIds[activeAt] ? { 'aria-current': 'true' as const } : {})}
              data-row={row.id}
              style={{ '--pd-cue-accent': accentPreview?.cueId === cue.id ? accentPreview.color : cueColor(cue.accentColor, show.graphicColors?.[cue.sourceId], routeTone) } as CSSProperties}
              {...(drop ? { 'data-drop': 'refused' in drop ? 'refused' : drop.edge } : {})}
              {...(drop && !('refused' in drop) ? { 'data-drop-inside': String(drop.inside) } : {})}
              {...(litFolder && row.folderId === litFolder ? { 'data-drop-target': '' } : {})}
              draggable={authoring && !finding}
              onDragStart={(e) => startDrag(row, e)}
              onDragEnd={endDrag}
              // A right-click opens the row's own ⋯ menu (docs/CLIP_PLAYBACK_PLAN.md §20.2).
              onContextMenu={(e) => {
                e.preventDefault();
                setArmedRemove(null);
                setMenuRowId(rowMenuId);
              }}
            >
              {/* A folder's cues hang from a line under its header (plan §20.3). */}
              {inFolder && <span className="pd-fold-guide" aria-hidden="true" />}
              {/* An OSC cue's send just landed: the row flashes once, since nothing goes on air. */}
              {oscFlashTone && <span key={oscMarks[cue.id]!.seq} className={`pd-osc-flash pd-osc-flash--${oscFlashTone}`} aria-hidden="true" data-testid="cue-osc-flash" />}
              <span className="pd-grip" aria-hidden="true">⣿</span>
              <span className="pd-cue-no">{cueAirs ? '●' : cueIsLive ? '○' : row.no}</span>
              <span
                className={`pd-cue-kind pd-cue-kind--${kind.tone}`}
                role="img"
                aria-label={poolEntry && poolEntry.type !== 'picture' ? `${graphicKindLabel(libraryKind(poolEntry))} · ${poolEntry.name}` : `${kind.name}${address ? ` · ${address}` : ''}`}
                title={poolEntry && poolEntry.type !== 'picture' ? `${graphicKindLabel(libraryKind(poolEntry))} · ${poolEntry.name}` : `${kind.name}${address ? ` · ${address}` : ''}`}
                data-testid="cue-kind"
              >
                {kind.glyph}
              </span>
              {/* aria-current, not aria-selected: this is a list of cues the operator moves a
                  cursor through, and "the one I am holding" is exactly what current means. It
                  is also the non-visual half of the ring the CSS draws — a tally colour tells a
                  screen reader nothing. */}
              <button
                className="pd-cue-label"
                tabIndex={tabStop(row)}
                // A shift-click extends the selection; it must not also select the text under it.
                onMouseDown={(e) => e.shiftKey && e.preventDefault()}
                onClick={press}
                data-testid="select-cue"
                aria-current={isSelected ? 'true' : undefined}
              >
                <strong>{view.label}</strong>
                {onlyPressed(cue) && (
                  <span className="pd-cue-mark" role="img" aria-label="Only when pressed" title="Only when pressed" data-testid="cue-only-pressed-sign">◉</span>
                )}
                {cue.hotkey && <CueKey hotkey={cue.hotkey} />}
                <span className="pd-cue-type" data-testid="cue-type-text">{kind.name}</span>
                {alsoScenes.has(cue.id) && (
                  <span className="pd-cue-mark" role="img" aria-label={alsoScenes.get(cue.id)!.says} title={alsoScenes.get(cue.id)!.says} data-testid="cue-also-in">
                    +▤{alsoScenes.get(cue.id)!.ids.length}
                  </span>
                )}
                {/* What the clip does at its end, after its name: a loop is stopped by Out alone, a
                    clip that plays the next one hands over by itself, and a clear leaves the layer
                    empty. */}
                {endMark && (
                  <span className="pd-cue-mark" role="img" aria-label={endMark.says} title={endMark.says} data-testid={endMark.testid}>
                    {endMark.glyph}
                  </span>
                )}
                {timing?.fade && (
                  <span className={`pd-cue-mark pd-cue-mark--timing pd-cue-mark--${kind.tone}`} role="img" aria-label={timing.fade.says} title={timing.fade.says} data-testid="cue-fade-mark">
                    {timing.fade.glyph}
                  </span>
                )}
                {timing?.trim && (
                  <span className={`pd-cue-mark pd-cue-mark--timing pd-cue-mark--${kind.tone}`} role="img" aria-label={timing.trim.says} title={timing.trim.says} data-testid="cue-trim-mark">
                    {'\u2702\uFE0E'}
                  </span>
                )}
                {/* ADJUSTED (playout adjustments, "Finding it"): this cue airs moved, resized or
                    restyled, by its own exception or its graphic's default. */}
                {adjusted && (
                  <span className="pd-cue-mark" role="img" aria-label={adjusted} title={adjusted} data-testid="cue-adjusted-mark">
                    ✥
                  </span>
                )}
                {/* PINNED: its Play or its buttons stand on the page beside the rundown. */}
                {pinnedIds.has(cue.id) && (
                  <span className="pd-cue-mark pd-cue-pinned" role="img" aria-label="Pinned" title="Pinned" data-testid="cue-pinned-mark">
                    <IconPin size={11} />
                  </span>
                )}
                {/* The OPERATOR NOTE ("after the intro") is a mark with the note in its tooltip
                    and its accessible name, so it is announced with the row. */}
                {view.note && (
                  <span className="pd-cue-mark" role="img" aria-label={`Note: ${view.note}`} title={view.note} data-testid="cue-note-mark">
                    ✎
                  </span>
                )}
                {/* A DATA PROBLEM (#2248): a source this cue's graphic follows is failing, empty,
                    has rows it could not use, or is stale. Which cue it touches, at a glance; what
                    is wrong is in the header's Data panel. */}
                {cueGraphic && dataProblems.has(cueGraphic) && (
                  <span
                    className="pd-cue-mark status-warn"
                    role="img"
                    aria-label={`Data problem: ${dataProblems.get(cueGraphic)!.join(', ')}`}
                    title={`Data problem: ${dataProblems.get(cueGraphic)!.join(', ')}`}
                    data-testid="cue-data-mark"
                  >
                    ⚠
                  </span>
                )}
                {empty && (
                  <span className="pd-cue-mark status-warn" role="img" aria-label={empty} title={empty} data-testid="cue-empty-mark">
                    ⚠
                  </span>
                )}
                {/* NOT ON OUTPUTS (live-production-reliability P2, AC-4): inside the row's button,
                    as NEXT ON SERVER is, so a press on it selects the cue like the rest of the
                    row (beside the button it took the press and selected nothing). */}
                {started && !!cueGraphic && offOutputs?.graphics.has(cueGraphic) && (
                  <span className="pd-tag unsent pd-cue-off" title={`Not on the outputs yet. ${offOutputs.why}`} data-testid="cue-off-outputs">
                    NOT ON OUTPUTS
                  </span>
                )}
                {/* NEXT ON SERVER, after the name (plan §6.2): this clip waits behind whatever
                    plays on its slot, and plays by itself at the end when the server says AUTO. */}
                {nextHere && (
                  <span
                    className="pd-cue-next"
                    title={next!.auto ? `Queued on ${address}: it plays by itself when the clip before it ends.` : `Loaded on ${address} behind the clip that plays there.`}
                    data-testid="cue-next-on-server"
                  >
                    NEXT ON SERVER
                  </span>
                )}
                {/* MEDIA OFFLINE (GOALS outcome 5): the file this cue plays is not on the server.
                    Red and striped so it never reads as ON AIR's solid red; inside the name's
                    button, as NEXT ON SERVER is, so it gives way before the name and a press on
                    it still selects the row. */}
                {offline && (
                  <span
                    className="pd-tag offline"
                    title={`Media offline: ${playoutItem!.name} is not ${vmixItem ? 'in the vMix media folder' : 'on the CasparCG server'}. Put the file there, then Check readiness again.`}
                    data-testid="cue-media-offline"
                  >
                    <span aria-hidden="true">⚠ </span>MEDIA OFFLINE
                  </span>
                )}
                {/* ON AIR, yet on no scene's link (#5467): only the whole production's link shows it. */}
                {inScenes && cueGraphic && (cueIsLive || isSelected) && !inScenes.has(cueGraphic) && (
                  <span className="pd-cue-no-scene" title="The links of your OBS scenes do not show it. Move it into a scene’s folder, or use the link for the whole production, under Playout settings." data-testid="cue-no-scene">
                    In no scene
                  </span>
                )}
                {summary && summary !== view.label && <span className="pd-cue-sum">{summary}</span>}
              </button>
              {/* A TIMED CUE (docs/RUNDOWN_AUTOMATION_PLAN.md §2.1): its length and end, counting
                  while it is on air, and a press holds it. The cue Next cue will take is ARMED. */}
              {laneArm || timedAuto ? (
                <RowAutoChip tabIndex={tabStop(row)} auto={timedAuto} arm={laneArm} onToggle={() => toggleHold(cueGraphic!)} onClear={() => manualLane(cueGraphic!)} />
              ) : null}
              {armingArm && <ArmedTag arm={armingArm} />}
              {/* The row was ON AIR until something else took its slot on the server: said next
                  to where the ON AIR tag stood, so the operator sees it where they last looked -
                  and beside PVW too, since the cue may well be the one on PREVIEW again. */}
              {replaced && !cueIsLive && (
                <span
                  className="pd-cue-replaced"
                  title={`Replaced on the server: ${slotAddress(replaced.slot)} now plays ${replaced.file ?? 'something else'}, which this page did not take. Take the cue again to put it back.`}
                  data-testid="cue-replaced"
                >
                  replaced on the server
                </span>
              )}
              {cueIsLive && unsentOnAir.has(cue.id) && (
                // AIR IS BEHIND THIS ROW: its cue was edited after it was sent. Said here, beside
                // ON AIR, because the editor's "not on air yet" leaves with the selection
                // (docs/research/control-surfaces-review-2026-10-02 S1, slice 1).
                <span
                  className="pd-tag unsent"
                  title={
                    (started || playoutItem) && practised === null
                      ? 'Edited since it was sent: air still shows the old values. Select it and press ✎ Update to send the edit.'
                      : 'Edited since it was taken: PROGRAM still shows the old values. Select it and press ✎ Update.'
                  }
                  aria-label={practised === null ? 'Edited, not sent' : 'Edited'}
                  data-testid="cue-unsent-mark"
                >
                  EDITED
                </span>
              )}
              {cueAirs && !!cueGraphic && loadingGraphics?.has(cueGraphic) && (
                <span className="pd-tag unsent" title="An output is still loading this graphic: it plays there once loaded." data-testid="cue-loading-mark">
                  LOADING
                </span>
              )}
              {deviceLocked && <span className="pd-tag osc-warn" title="Nothing sends this cue until it is tested or allowed." data-testid="cue-lock">LOCKED</span>}
              {deviceWarns && <span className="pd-tag osc-warn" title={deviceWarns.title} data-testid="cue-device-warning">{deviceWarns.text}</span>}
              {sendTags.map((t) => (
                <span key={t.testid} className={`pd-tag osc-${t.tone}`} title={said(t.title)} data-testid={t.testid}>
                  {said(t.text)}
                </span>
              ))}
              {cueAirs ? (
                <span className="pd-tag air" data-testid={ografSays ? 'cue-ograf-air' : undefined}>{said(ografSays ?? 'ON AIR')}</span>
              ) : ografSays ? (
                <span className="pd-tag unsent pd-tag--two-line" title="Look at the output. Take, Out and All out still reach it." data-testid="cue-ograf-air">{ografSays}</span>
              ) : offProgram ? (
                <span className="pd-tag off pd-tag--two-line" data-testid="cue-off-program">Scene not on program</span>
              ) : cueIsLive ? (
                <span
                  className="pd-tag up"
                  title="Up on this page only: the production is not published."
                  aria-label="Up, not live"
                  data-testid="cue-up-here"
                >
                  UP
                </span>
              ) : miss && !deviceTagsFull ? (
                // A folder's Take did not put this cue on air: said on its own row, with why.
                <span className="pd-tag miss" title={said(miss)} aria-label={said(`Not taken: ${miss}`)} data-testid="cue-take-miss">
                  NOT TAKEN
                </span>
              ) : adapterOff && ografItem ? (
                <span className="pd-tag off" title={adapterOff} data-testid="cue-ograf-off">{ografReady ? 'No place' : 'Not set up'}</span>
              ) : adapterOff ? (
                <span className="pd-tag off" title={!vmixItem && !vmixOn ? 'Switch CasparCG on in the Playout panel to take this cue.' : adapterOff} data-testid={vmixItem ? 'cue-vmix-off' : 'cue-caspar-off'}>
                  {vmixItem ? 'vMix off' : 'CasparCG off'}
                </span>
              ) : isPreviewed && !deviceTagsFull ? (
                <span className="pd-tag pvw">PVW</span>
              ) : stepNext.has(cue.id) ? (
                // A One-by-one folder's next press takes this cue (docs/CLIP_PLAYBACK_PLAN.md §20.1).
                <span className="pd-tag next" title={`${ownFolder ? folderName(ownFolder) : 'Its folder'} takes this cue at the next press of its header.`} data-testid="cue-step-next">
                  NEXT
                </span>
              ) : null}
              {cueAirs && !playoutItem && takenAt.has(cueGraphic ?? '') && <OnAirFor since={takenAt.get(cueGraphic ?? '')!} />}
              {timed && (
                <span className="pd-cue-len" data-testid="cue-length">
                  {/* While the clip is up, the time it has LEFT, counting between readings. */}
                  {upAt ? <SlotRemaining timing={serverTiming} slot={slotAddress(upAt)} fallback={length} /> : length}
                </span>
              )}
              {/* The LAYER, and the one place a shared layer is announced now that the layer
                  list is gone (§5): both rows wear a quiet mark, and the badge IS the door to the
                  layer - it selects the cue and opens its layer under Advanced. Only the selected
                  row turns amber, while a Take of it would meet a graphic that is up (#4552). */}
              {poolEntry &&
                (clashWith.length ? (
                  <button
                    className={`pd-cue-layer shared${meets ? ' meets' : ''}`}
                    tabIndex={tabStop(row)}
                    {...ch}
                    onClick={() => onLayerRepair(cue.id)}
                    title={`${meets ? meets.title : `Shares layer ${layer} with ${nameList(clashWith.map((g) => g.name))}. ${layerSays(layerPeers(poolEntry.name), clashWith, sceneClashWith)}`} Click to change its layer.${casparOn ? ` ${TWO_LAYER_SYSTEMS}` : ''}`}
                    aria-label={`${casparOn ? graphicBadge : `Layer ${layer}`}, ${meets ? meets.text : 'shared layer'}`}
                    data-scene-clash={sceneClashWith.length ? 'true' : undefined}
                    data-testid="cue-layer"
                  >
                    <IconLayers size={11} /> {graphicBadge}
                  </button>
                ) : (
                  <span
                    className="pd-cue-layer"
                    {...ch}
                    title={graphicRouteHelp}
                    data-testid="cue-layer"
                  >
                    {graphicBadge}
                  </span>
                ))}
              {/* A server item wears its CasparCG address, channel and layer, the way the
                  server itself writes it (`2-10`): a rundown that airs on two channels has to
                  say which one at a glance. */}
              {playoutItem && address && (
                <span
                  className={`pd-cue-layer${ografItem && !through ? ` pd-cue-layer--named${ografSays ? ' up' : ''}` : ''}`}
                  {...ch}
                  title={
                    through
                      ? `${playoutItem.name} plays on ${address}, the slot of ${folderName(through.folder)}`
                      : ografItem ? `${ografGraphicName(ografItem)} plays on ${address}`
                      : vmixItem ? `${playoutItem.name} plays on ${address}`
                        : `${playoutItem.name} plays on the playout server, ${channelTitle(playoutSettings, channelOf(playoutSettings, playoutItem))}, layer ${playoutItem.layer}`
                  }
                  data-testid="cue-layer"
                >
                  {address}
                </span>
              )}
              <div className="pd-cue-menu-host" inert={!authoring}>
                <button
                  className="pd-icon pd-cue-more"
                  tabIndex={tabStop(row)}
                  onClick={() => {
                    setArmedRemove(null);
                    setMenuRowId((m) => (m === rowMenuId ? null : rowMenuId));
                  }}
                  title="More"
                  aria-label={`More actions for ${view.label}`}
                  data-testid="cue-menu"
                >
                  ⋯
                </button>
                {/* The rundown SCROLLS, so the last cue's ⋯ is at the bottom of the rail by
                    arithmetic — the same defect the library's bulk bar had, on the surface an
                    operator uses live. The shell measures which way to open. */}
                <LibMenu
                  open={menuRowId === rowMenuId}
                  onClose={() => {
                    setArmedRemove(null);
                    setMenuRowId(null);
                  }}
                  testid="cue-actions-menu"
                >
                  <CueAccentControl show={show} cue={cue} setShows={setShows} writeNow={writeNow} fallback={cueColor(undefined, show.graphicColors?.[cue.sourceId], routeTone)} onPreview={color => onAccentPreview(cue.id, color)} />
                  {/* THE ONE PIN (show-control-surfaces AC-1): this cue's Play and Out stay on the page, on its graphic's card or as a chip. */}
                  <button role="menuitem" data-testid="cue-pin" onClick={() => { setMenuRowId(null); onPin(cue, !pinnedIds.has(cue.id)); }}>
                    {pinnedIds.has(cue.id) ? 'Unpin' : 'Pin'}
                  </button>
                  {/* The graphic's colour, beside its pin: every cue of it wears it unless one sets its own. */}
                  {(poolEntry || playoutItem) && !isControlCue(cue) && (
                    <GraphicColorControl show={show} sourceId={cue.sourceId} name={poolEntry?.name ?? (ografItem ? ografGraphicName(ografItem) : playoutItem!.name)} setShows={setShows} fallback={routeTone} />
                  )}
                  {(() => {
                    // A graphic in an OBS scene is base (its scene's ready look has it on) or on
                    // demand (obs-scene-operations AC-8). The role is the graphic's, in every cue of it.
                    const inScene = !!obsScenes && !!poolEntry && isGraphicCue(cue) && !!cue.folderId && sceneIds.has(cue.folderId);
                    if (!inScene) return null;
                    const onDemand = sceneRoleOf(poolEntry) === 'on-demand';
                    return (
                      <button
                        role="menuitemcheckbox"
                        aria-checked={onDemand}
                        title="Off in its OBS scene's ready look, and never taken when it joins a scene. Unticked, it is a base graphic: on in the ready look."
                        data-testid="cue-scene-role"
                        onClick={() => {
                          setMenuRowId(null);
                          obsScenes!.setRole(poolEntry!.id, onDemand ? 'base' : 'on-demand');
                        }}
                      >
                        {onDemand ? '✓ ' : ''}On demand in its scene
                      </button>
                    );
                  })()}
                  {(() => {
                    // ONE CUE IN SEVERAL SCENES (obs-overlay-default AC-4, D4, D6): the same cue in
                    // a further scene, one air state and no copy. Untick to take it out of that one.
                    const inScene = !!obsScenes && !!poolEntry && isGraphicCue(cue) && !!cue.folderId && sceneIds.has(cue.folderId) && !takesRange;
                    if (!inScene || menuRowId !== rowMenuId) return null;
                    const also = new Set(alsoScenes.get(cue.id)?.ids ?? []);
                    return (show.folders ?? []).filter((f) => sceneIds.has(f.id) && f.id !== cue.folderId).map((f) => (
                      <button
                        key={`also-${f.id}`}
                        role="menuitemcheckbox"
                        aria-checked={also.has(f.id)}
                        title="The same cue in that OBS scene too: one Take, one set of values. A different look there is a copy instead."
                        data-testid="cue-also-in-scene"
                        data-scene={f.id}
                        onClick={() => {
                          setMenuRowId(null);
                          obsScenes!.setAlsoIn(cue.id, f.id, !also.has(f.id));
                        }}
                      >
                        {also.has(f.id) ? '✓ ' : ''}Also in ▤ {folderName(f)}
                      </button>
                    ));
                  })()}
                  {(() => {
                    const on = onlyPressed(cue);
                    return (
                      <button
                        role="menuitemcheckbox"
                        aria-checked={on}
                        title="Next, timed ends and its folder pass it by. Its own Take, its button and its shortcut still take it."
                        data-testid="cue-only-pressed"
                        onClick={() => {
                          setMenuRowId(null);
                          onOnlyPressed(takesRange ? [...range] : [cue.id], !on);
                        }}
                      >
                        {on ? '✓ ' : ''}Only when pressed
                      </button>
                    );
                  })()}
                  <button
                    role="menuitemcheckbox"
                    aria-checked={shy.is(cue.id)}
                    title="Hidden from your own rundown until it is on air, next or selected. Others still see it."
                    data-testid="cue-shy"
                    onClick={() => {
                      setMenuRowId(null);
                      shy.mark(takesRange ? [...range] : [cue.id], !shy.is(cue.id));
                    }}
                  >
                    {shy.is(cue.id) ? '✓ ' : ''}Shy
                  </button>
                  <button role="menuitem" data-testid="cue-shortcut" onClick={() => { setMenuRowId(null); setShortcutCue(cue.id); }}>Keyboard shortcut…</button>
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenuRowId(null);
                      void duplicateCues(takesRange ? [...range] : [cue.id]);
                    }}
                  >
                    {takesRange ? `Duplicate the ${rangeCount} selected cues` : 'Duplicate'}
                  </button>
                  {(() => {
                    if (menuRowId !== rowMenuId || !poolEntry) return null;
                    const quiz = !!quizFields(poolEntry.template);
                    const names = [...new Set(sheetFields(poolEntry.template).map((d) => d.label))];
                    if (!quiz && !names.length) return null;
                    return (
                      <button
                        role="menuitem"
                        title={quiz
                          ? 'One row per question: Question, the answers, the correct letter. A header row is optional and can add Duration, in seconds.'
                          : `One cue per row of a CSV or Excel file. Name its columns after the fields: ${names.join(', ')}. Duration, in seconds, is optional.`}
                        onClick={() => {
                          setMenuRowId(null);
                          sheetFor.current = cue;
                          sheetInput.current?.click();
                        }}
                        data-testid={quiz ? 'cue-import-questions' : 'cue-import-cues'}
                      >
                        {quiz ? 'Import questions…' : 'Import cues…'}
                      </button>
                    );
                  })()}
                  {/* A FOLDER from this cue, or from the shift-click range when this row is in it. */}
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenuRowId(null);
                      void newFolder(takesRange ? [...range] : [cue.id]);
                    }}
                    title="Shift-click another cue to select several."
                    data-testid="cue-new-folder"
                  >
                    {takesRange ? `New folder from the ${rangeCount} selected cues` : 'New folder from this cue'}
                  </button>
                  {menuRowId === rowMenuId && otherFolders(takesRange ? null : row.folderId).map((f) => {
                    // The selection's row moves all of it (docs/CLIP_PLAYBACK_PLAN.md §20.2).
                    const what: Movable = takesRange ? { cueIds: [...range] } : { cueId: cue.id };
                    const refused = placeRefusal(show, what, { into: f.id });
                    return (
                      <button
                        key={f.id}
                        role="menuitem"
                        disabled={!!refused}
                        title={refused ?? undefined}
                        onClick={() => {
                          setMenuRowId(null);
                          void moveRundown(what, { into: f.id });
                        }}
                        data-testid="cue-into-folder"
                        data-folder={f.id}
                      >
                        {takesRange ? `Move the ${rangeCount} selected into` : 'Move into'} ▤ {folderName(f)}
                        {refused ? ' (clips and audio only)' : ''}
                      </button>
                    );
                  })}
                  {takesRange && rangeInFolder && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuRowId(null);
                        void takeOutOfFolders([...range]);
                      }}
                      data-testid="cue-out-of-folder"
                    >
                      Take the {rangeCount} selected out of their folders
                    </button>
                  )}
                  {!takesRange && ownFolder && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuRowId(null);
                        void moveRundown({ cueId: cue.id }, { afterFolder: ownFolder.id });
                      }}
                      data-testid="cue-out-of-folder"
                    >
                      Take out of ▤ {folderName(ownFolder)}
                    </button>
                  )}
                  {/* Removing the LAST cue removes the graphic too, so the label says so
                      rather than letting it be discovered. A picture graphic carries the
                      uploads themselves, which is the one removal that destroys content
                      with no copy in the library — it asks twice, naming the count. */}
                  {takesRange ? (
                    // The selection's row removes all of it, and always asks twice: several cues, and
                    // perhaps the graphics whose last cues they are, with no undo behind them.
                    <button
                      role="menuitem"
                      onClick={() => {
                        if (armedRemove !== 'range' && !removalAsks({ cueIds: [...range] })) {
                          setArmedRemove('range');
                          return;
                        }
                        void removeCues([...range]);
                        setArmedRemove(null);
                        setMenuRowId(null);
                      }}
                      title="Remove the selected cues. A graphic whose last cue is among them leaves the production with it."
                      data-testid="delete-cue"
                    >
                      {armedRemove === 'range' ? `Remove the ${rangeCount} selected cues. Confirm?` : `Remove the ${rangeCount} selected cues`}
                    </button>
                  ) : (
                  <>
                  <button
                    role="menuitem"
                    onClick={() => {
                      if (siblingCues === 1 && pictures > 0 && armedRemove !== 'cue' && !removalAsks({ cueIds: [cue.id] })) {
                        setArmedRemove('cue');
                        return;
                      }
                      void removeCue(cue);
                      setArmedRemove(null);
                      setMenuRowId(null);
                    }}
                    title={
                      siblingCues === 1
                        ? `The last cue on ${cueGraphic ?? (ografItem ? ografGraphicName(ografItem) : playoutItem?.name) ?? 'this graphic'}. The graphic leaves the production with it.`
                        : undefined
                    }
                    data-testid="delete-cue"
                  >
                    {armedRemove === 'cue'
                      ? `Also deletes ${pictures} picture${pictures === 1 ? '' : 's'}. Confirm?`
                      : siblingCues === 1
                        ? 'Remove cue and graphic'
                        : 'Remove cue'}
                  </button>
                  {/* One gesture for getting a graphic out of the production. Offered only
                      where it differs from the item above: with a single cue, that one
                      already takes the graphic. */}
                  {siblingCues > 1 && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        if (armedRemove !== 'graphic' && !removalAsks({ cueIds: [], sourceId: cue.sourceId })) {
                          setArmedRemove('graphic');
                          return;
                        }
                        void removeGraphic(cue.sourceId);
                        setArmedRemove(null);
                        setMenuRowId(null);
                      }}
                      data-testid="delete-graphic"
                    >
                      {armedRemove === 'graphic'
                        ? `Remove ${siblingCues} cues${pictures > 0 ? ` and ${pictures} pictures` : ''}. Confirm?`
                        : `Remove graphic and its ${siblingCues} cues`}
                    </button>
                  )}
                  </>
                  )}
                </LibMenu>
              </div>
            </div>
          );
        })}
        {/* While a row is dragged, the list ends with a place to drop it: the one way out at the
            bottom when the list ends in a folder. */}
        {aim && (
          <div
            className="pd-drop-end"
            data-drop-end
            {...(aim.rowId === 'end' && aim.plan ? { 'data-drop': aim.plan.refused ? 'refused' : 'into' } : {})}
            data-testid="rundown-drop-end"
          >
            Move to the end
          </div>
        )}
      </div>

      {/* Authoring feedback sits outside the rail, including a refused drop while it hovers. */}
      {feedback && feedbackTarget.current && createPortal(
        <p className={`${feedbackTone} pd-authoring-note`} role="status" data-testid="rundown-note">
          {feedback}
        </p>, feedbackTarget.current
      )}

      {/* THE RANGE (owner, 2026-09-28): while a shift-click selection stands, its count and its verb,
          as Home's library shows them - no checkboxes, and nothing at rest. */}
      {rangeCount > 0 && (
        <div className="pd-range-bar" data-testid="rundown-range">
          <span data-testid="range-count">{rangeCount} selected</span>
          <div className="spacer" />
          <button onClick={() => void newFolder([...range])} data-testid="new-folder">
            ▤ New folder
          </button>
          <button onClick={clearRange} data-testid="range-clear">
            Clear
          </button>
        </div>
      )}

      {/* The foot is how graphics GET IN. It used to carry a layer list as well — a second
          list of the same graphics, in a corner the rundown wanted for itself. The layer is
          typed beside the graphic's content, every rundown row wears its number, and removal
          lives in the row's ⋯ menu, so the rundown is the only list (§5). */}
      <div className="pd-rail-foot" inert={!authoring}>
        <div className="row">
          <select ref={libraryPick} aria-label="Add a graphic from your library" value={addPick} onChange={(e) => setAddPick(e.target.value)} onFocus={checkCloudSoon} onPointerDown={checkCloudSoon} data-testid="add-graphic-pick">
            <option value="">Add a graphic from your library…</option>
            {libraryNewestFirst.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
          <button
            disabled={!addPick}
            className={addArmed ? 'armed' : undefined}
            onClick={addActions.find(a => a.id === 'add-graphic')!.run}
            data-testid="add-graphic"
          >
            {addArmed ? `${addArmed} Update?` : '＋ Add'}
          </button>
          {addArmed && <button onClick={() => setAddArmed(null)} data-testid="add-graphic-cancel">Cancel</button>}
        </div>
        {addActions.filter(action => action.footer).map(action => <button key={action.id}
          className="pd-new-graphic" disabled={action.disabled} title={action.help} data-testid={action.id}
          ref={action.id === (vmixOn ? 'add-from-vmix' : 'add-from-server') ? serverPick : action.id === 'add-from-obs' ? obsPick : action.id === 'add-from-ograf' ? ografPick : undefined} onClick={pickAdd(action.run)}>＋ {action.label}</button>)}
        <input
          ref={pictureInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            // COPIED out of the live FileList first: clearing `value` empties that list in
            // place, so reading it afterwards hands the handler nothing at all.
            const files = Array.from(e.target.files ?? []);
            // Cleared so choosing the SAME file again still fires a change event.
            e.target.value = '';
            void uploadPictures(files, heldFolderId ?? undefined);
          }}
          data-testid="add-pictures-input"
        />
        <input
          ref={sheetInput}
          type="file"
          accept=".csv,.tsv,.xlsx"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            const cue = sheetFor.current;
            sheetFor.current = null;
            if (file && cue) void importSheet(cue, file);
          }}
          data-testid="import-sheet-input"
        />
        {credits.map((credit) => (
          <p key={credit} className="pd-credit" data-testid="pack-credit">{credit}</p>
        ))}
      </div>
      {shortcutCue && cues.find(c => c.id === shortcutCue) && <CueShortcutDialog key={shortcutCue} show={show} cue={cues.find(c => c.id === shortcutCue)!} write={(mutation) => writeRundown(mutation, 'Keyboard shortcut', 'The shortcut was not saved')} onClose={() => setShortcutCue(null)} />}
    </aside>
  );
}
