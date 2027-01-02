// The SHOW data layer (Phase 5). A show is the rundown-level unit: an ORDERED set of
// graphics that run together on air (bug + lower third + ticker), each keeping its own
// state machine. Its control page aggregates every graphic's controls — the single-graphic
// case is just a show of one. Shows reuse the packet manager's storage conventions
// (localStorage, updatedAt for LWW sync, soft-delete tombstones) so the cloud sync engine
// can adopt the kind without a second pattern.

import { isApiPath } from './apiPath.ts';
import { serverTime } from './serverTime.ts';
import type { SpxTemplate, ProductionSounds } from './types';
import { firstIndexById, type SavedGraphic } from './packets';
import type { ProjectBrand } from './brand';
import {
  collected,
  collectionFields,
  externalReadOnly,
  recipeEnvelopeError,
  selectedFields,
  selectionFrozen,
  labelAfterPick,
  selectionKeep,
  selectionReadOnly,
  type SelectionWrite,
  sourceInUse,
  sourcePaths,
  sourcePrefix,
  withBindings,
  type BindingEntry,
  type CollectionRecipe,
  type CueSelection,
  type OwnLabel,
  type JsonObject,
  type ProductionBindings,
  type SourceRecipe,
} from './productionData';
import type { ShowProfile } from './profile';
import { put, readShowProfile, serializeShowProfile } from './profile';
import { actionArgsOf, actionSchemaOf, migrateToTyped, nativeOf, readJson, readOgrafDeclared, readTypedArgs, TYPED_ARGS_VERSION, TYPED_MAX_DEPTH, typedFrozen, typedKeep, typedReadOnly, typedValuesOf, type TypedAction, type TypedArgs, type TypedReceipt, type TypedValues } from './ografTyped';
import type { JsonValue } from './productionData';
import { findHeld, heldReader, readHeld, readRecords, replaceHeld, sameStored, storedAsRead, storedCopy, writeHeld, type DurableValue } from './heldRecords.ts';
import { canAuthorAccount, conditionalDurableWrite, durable, rebasedDurableSet, hasPendingShowsRebase, buildApart, isBuildingApart, isDurableStoreActive, type ConditionalWriteResult } from './durableStore';
import { sameValue, cueFieldsKey, cueTextKey, rundownSlice, replaceRundown, RUNDOWN_CHANGED, type RundownSlice } from './rundownHistory';
import { followCueCommit, recoveredCueFields, type CueFields, type DraftCommit, type DraftCommitId } from './cueDraftCommit';
import type { OwedCueEdit } from './owedCueEdit';
import type { TeamCueDraftText } from './teamShowMerge';
import type { DashboardPage } from './dashboardPages';
import { takeBack, type PagesEdit, type PagesStep } from './dashboardEdit.ts';
import { comingBack, putBackMade, takeOutMade, type CueStays, type MadeCues, type MadeStep, type NewCue } from './buttonCue.ts';
import { uuid } from './id';
import { storageFull } from './reserveWords';
import { addPoolCopy, alsoInOf, keepAlsoInScenes, pruneAlsoIn, renamePoolGraphic, sceneCueMap, sceneCopyRefusal, sceneRoleOf, sceneSnapshot, separateSceneGraphics, type SceneCopyGuard, type SceneSnapshot } from './obsScenes';
import { JOIN_PAGE_LIMITS } from './joinPage';
import { readQuestions, setQuizRevealed, setWordHidden, type ShowQuestion } from './questions';
import { dropRows, rewordRow } from './questionRows';
import { rowsTurned } from './rowChoice.ts';
import { scrubAudienceCues } from './quizCues';
import { mappedCueIds, mapResultCue, planResultCue, readResultCues, writeOtherVoteCues, type ResultPlan, type ResultTargetKey } from './resultCues';
import { JOIN_CUE_LABEL, joinLinkField, joinQuestionField, planJoinCue, relinkJoinCues, type JoinPlan } from './joinCues';
import { hasLiveData } from './liveDataMark';
import { ownReaderHolds } from './ownReaderHolds';
import { graphicById, loadGraphics, resolveSavedGraphicDoc, type ControlEntry, type GraphicDoc } from './library';
import { settleGraphics } from './copySettle.ts';
import { freeName, poolPlacement } from './poolIdentity.ts';
import { BASICS_VERSION, basicsInPool, basicsLayer, type BasicsTile } from './basics.ts';
import { untouchedSeed } from './seedCue.ts';
import { accentColor, playoutSystem, readOutputSetup, type ProductionOutputSetup, type RundownColors } from './outputSetup';
import { loadTeamShow, loadTeamShows, teamShowIds, writeTeamShow } from './teamShows';
import {
  appendCue,
  BUTTONS_FOLDER,
  folderMode,
  foldSelection,
  MAX_TOGETHER_DELAY_MS,
  insertAfter,
  leaveFolders,
  liveFolderIds,
  nextFolderName,
  orderEmptyFolder,
  placeInOrder,
  placeRefusal,
  PLACE_GONE,
  pruneFolders,
  settleFolders,
  stepInOrder,
  throughRefusal,
  unfold,
  type Movable,
  type Place,
} from './showFolders.ts';
import { cutPlaceRefusal, copyClip, pasteCopies, type CueClip } from './cueClipboard.ts';
import { patchAdjust, promotedMembers, readAdjust, rowClearPatch, stepPatch, ADJUST_READ_ONLY, type AdjustPatch, type AdjustRecord, type AdjustRow, type NudgeRange } from './adjust.ts';
import { handOrderedMember, putHandOrdered } from './handOrdered.ts';
import { askFirstMember } from './askFirst.ts';
import { onlyPressed, onlyPressedMember } from './onlyPressed.ts';
import { cueShortcutHolders, normalizeCueShortcut } from './cueShortcuts.ts';
import { CONTROL_KEPT, controlFrozen, controlKeep, controlReadOnly, destinationProblem, emptyCompanionControl, emptyHttpControl, emptyMidiControl, emptyObsSceneControl, emptyOscControl, isControlCue, isGraphicCue, isServerCue, casparRouted, readControl, readLocked, readWanted, type ControlRecord, type HeldControlV1, type WantedFileV1, type OscDestination } from './controlCue.ts';
import { allowedBy, holdControl, shownControl, unlockedBy, type ControlVerb, type HeldTestSent, type SeenCue } from './heldCue.ts';
import { practised } from './practicePage.ts';
import { setStaysOn } from './staysOn.ts';
import { DEFAULT_PLAYOUT_LAYER, graphicLayer, MAX_PLAYOUT_LAYER, MIN_PLAYOUT_LAYER, nextFreeLayer, sceneCopyLayer, seedValues } from './poolGraphic.ts';
export { DEFAULT_PLAYOUT_LAYER, graphicLayer, MAX_PLAYOUT_LAYER, MIN_PLAYOUT_LAYER, nextFreeLayer, seedValues };
import { completePlace, cueSourceOf, OGRAF_NO_LAYER, isOgrafCue, isOgrafItem, carriedCues, landTyped, ografDeclaration, ografManifestRefusal, ografStartValues, sourceMatches, type OgrafItemData, type OgrafPlace } from './ografItem.ts';

/**
 * One prepared, orderable data row of a production — "what airs next", not a graphic.
 * Cues are data rows OVER the graphic pool (`Show.graphics`): many cues may point at the
 * same pool graphic (`sourceId`), which is how one lower third airs Anna at cue 2 and Ben
 * at cue 7 without a second copy of the template (docs/CLOUD_PLAYOUT.md §2).
 */
export interface ShowCue {
  /** Optional production-owned direct trigger, e.g. v or shift+f. */
  hotkey?: string;
  /** Optional visual highlight only; never a route or tally color. */
  accentColor?: string;
  /** Still-picture presentation. Absent means Fit; applied only by the next Take. */
  imageFit?: 'fit' | 'stretch';
  /** ADDITIVE OPTIONAL (#4568). The list fields whose order is set by hand, though their graphic
   *  declares a rule. Read only through ./handOrdered.ts. */
  handOrdered?: string[];
  id: string;
  /** The pool entry this cue drives (SavedGraphic.id) - or, when `source` is `playout`, the
   *  PlayoutItem (Show.playoutItems) it drives. */
  sourceId: string;
  /** ADDITIVE OPTIONAL. Absent = a cue over a pool graphic, as every cue was before 2026-09-22.
   *  `playout` = a cue over an item in the playout server's own library (docs/BRIDGE.md §5):
   *  it airs through NoaCG Bridge as one command, not through the output URL.
   *  `control` = a one-shot control cue (docs/work-specs/osc-control-cues/spec.md D2): its message
   *  is `control`, its `sourceId` is '', and it never goes on air. Read the kind only through
   *  ./controlCue.ts `cueKind`. */
  source?: 'playout' | 'ograf' | 'control';
  /** ADDITIVE OPTIONAL, its own `v` (docs/work-specs/osc-control-cues/spec.md D2). A control cue's
   *  message, read only through ./controlCue.ts `readControl`; one this build cannot read makes the
   *  cue read-only (`controlReadOnly`). Every other write keeps it byte for byte. */
  control?: ControlRecord | HeldControlV1 | WantedFileV1 | { v?: unknown; [later: string]: unknown };
  /** ADDITIVE OPTIONAL. How long after an All together folder's Take this cue goes, in ms (0 to
   *  10000), so a lighting cue can land with a graphic's animation. Read only through
   *  ./showFolders.ts `togetherDelayMs`; a graphic or OSC cue in an All together folder honours it,
   *  anything else sends at once. */
  delayMs?: number;
  /** The operator-facing name — "Anna Andersson — Presenter". */
  label: string;
  /** fieldId -> value, the cue's prepared data. A cue OWNS its values (an entry is only a
   *  starting point — editing a cue never writes back to a ControlEntry). */
  values: Record<string, string>;
  /** Operator note shown in the rundown. */
  note?: string;
  /** ADDITIVE OPTIONAL. How THIS cue plays its server clip (docs/CLIP_PLAYBACK_PLAN.md §7): what
   *  the file IS stays on its PlayoutItem, shared by every cue of it; how one cue plays it lives
   *  here. Absent on every cue saved before 2026-09-28, which plays exactly as it always did. */
  playback?: CuePlayback;
  /** ADDITIVE OPTIONAL. The folder this cue is in (`Show.folders`, docs/CLIP_PLAYBACK_PLAN.md §7).
   *  Absent = in none, which is every cue saved before 2026-09-28. One that names no folder of the
   *  record reads as in none (./showFolders.ts). */
  folderId?: string;
  /** ADDITIVE OPTIONAL (docs/work-specs/obs-overlay-default/spec.md AC-4, D4). Further OBS scenes
   *  (folder ids) this graphic cue is also in, beside its home folder: the same cue, one graphic,
   *  one air state, no copy. Read only through ./obsScenes.ts `alsoInOf` and `sceneMembers`; an id
   *  that is not a scene now, or a home that is not one, counts for nothing. Absent on every cue
   *  before it. Written only by `setCueAlsoInScene`; every write prunes it (`pruneAlsoIn`). */
  alsoIn?: string[];
  /** ADDITIVE OPTIONAL. How this GRAPHIC cue ends by itself (docs/RUNDOWN_AUTOMATION_PLAN.md §2.0
   *  and §2.2). Absent = manual, which is how every cue saved before it keeps behaving. A server
   *  cue never carries one: a clip's ending is its `playback.end`. */
  auto?: CueAuto;
  /** ADDITIVE OPTIONAL (docs/work-specs/dashboard-pages/pressed-rules.md). It goes on air only when it
   *  is pressed: timed ends, Play next, the arrows and a folder's Take pass it by. Read only through
   *  ./onlyPressed.ts. Absent = in the running order, as every cue before it. */
  onlyPressed?: true;
  /** ADDITIVE OPTIONAL (docs/work-specs/dashboard-pages/new-button-rules.md A). A Take of it that a person
   *  starts is held for a second, or asked about. Read only through ./askFirst.ts. Absent = one press. */
  askFirst?: true;
  /** ADDITIVE OPTIONAL. Set when a message was prepared into this cue
   *  (control/messageStaging.ts): which candidate, and which of the cue's fields it filled. The
   *  values stay the cue's own; this is the receipt, and the reason no binding may be added to
   *  those fields later (`preparedMessageField`). */
  stagedFrom?: MessageReceipt;
  /** ADDITIVE OPTIONAL, its own `v` (docs/work-specs/playout-election-package/spec.md, E7.1). The
   *  live candidate this cue shows: a collection recipe of `Show.collections` and the entity's key,
   *  resolved by control/sourceMapping.ts `selectionGate` and `resolveSelection`. Absent on every
   *  cue before it, which behaves exactly as it did. Written only by `setCueSelection` and a pack's
   *  `setShowSelections` (E7.2a); every other write keeps it byte for byte (`selectionFrozen`), and
   *  a later version makes the whole cue read-only. */
  selection?: CueSelection | { v: number; [later: string]: unknown };
  /** ADDITIVE OPTIONAL, its own `v` (docs/work-specs/playout-adjustments/spec.md, phase 1). This
   *  cue's own exception to its graphic's place and size (`SavedGraphic.adjust`), member by member;
   *  absent inherits all of it. Read only through ./adjust.ts `readAdjust`. */
  adjust?: AdjustRecord | { v: number; [later: string]: unknown };
  /** ADDITIVE OPTIONAL, its own `v` (docs/work-specs/playout-ograf-contract/spec.md, E1.1 and
   *  E1.2a). A foreign OGraf Graphic's typed values, beside `values` and never inside them, read
   *  only through ./ografTyped.ts `readTypedEnvelope`. Written only by `setCueTyped` (and carried by
   *  a copy or an undo); every other write keeps it byte for byte (`typedFrozen`). While it is on,
   *  Take and ✎ Update send it (`typedForSend`) and the native `values` wait unused for Off; one this
   *  build cannot read makes the whole cue read-only. */
  typed?: TypedValues | { v?: unknown; [later: string]: unknown };
  /** ADDITIVE OPTIONAL, its own `v` (docs/work-specs/playout-ograf-controls/spec.md, E2.1). What
   *  each of the graphic's custom actions carries when pressed, as typed JSON, read only through
   *  ./ografTyped.ts `readTypedArgs`. Written only by `setCueTypedArgs`; a draft, valid or not. */
  typedArgs?: TypedArgs | { v?: unknown; [later: string]: unknown };
  /** ADDITIVE OPTIONAL (#3613). The label this cue had before a Live candidate pick renamed it, and
   *  the person it named then (./productionData.ts `labelAfterPick`). Written only by
   *  `setCueSelection`, dropped when the label is typed. Absent on every cue before it; one of a
   *  later `v` is kept as it is. */
  ownLabel?: OwnLabel | { v?: unknown; [later: string]: unknown };
  /** ADDITIVE OPTIONAL (#783). The saved entry of the library graphic (`ControlEntry.id`) this cue was
   *  made from, so the entry is not offered again (`savedEntriesToAdd`). The cue owns its values:
   *  nothing is read back from the entry. */
  entryId?: string;
}

/** Where a prepared message came from, kept on its cue. */
export interface MessageReceipt {
  /** The AudienceSubmission id. */
  candidateId: string;
  /** The field ids the message filled (its body, and its name when the graphic has one). */
  fields: string[];
  /** ISO, when it was prepared. */
  at: string;
  /** An answer wall only: the answer each card line was written from and the card its words made
   *  then, in line order, so a rewrite can tell a card the operator retyped (control/answerStaging.ts). */
  cards?: { id: string; card: string }[];
  /** A Questions and answers' top list only: the message each row was written from and its words then,
   *  in row order. `fields` is then each row's question and upvotes in turn (model/questionRows.ts). */
  rows?: { id: string; text: string }[];
  /** A question's lower third only: which of `fields` holds its upvotes. */
  upvotes?: string;
}

/** What a timed cue does when its time is up: play its layer off, take the next graphic cue in the
 *  rundown, or both in that order (the editor says Out, Next cue, Out and next cue). */
export type CueEnd = 'out' | 'next' | 'out-next';

/** A timed cue's end (docs/RUNDOWN_AUTOMATION_PLAN.md §2.2, as §2.0 narrows it to graphics). */
export interface CueAuto {
  /** Seconds after the cue is ON AIR (§2.0's anchor, never the Take press): 0.5 to 86400, at most
   *  one decimal (control/cueAuto.ts `cleanAfter`). */
  after: number;
  then: CueEnd;
}

/**
 * A FOLDER OF THE RUNDOWN (docs/CLIP_PLAYBACK_PLAN.md §6.6 and §7): cues that belong together, and
 * how one Take plays them. It holds no list of its cues: each cue names its folder, and a folder's
 * cues stand together in `Show.cues`, where the first of them places it. Folders do not nest, and a
 * folder no cue names reads as absent unless it is marked `empty`. ADDITIVE OPTIONAL on the record, like cues.
 */
export interface ShowFolder {
  id: string;
  name: string;
  /** One by one: tidiness, every cue taken on its own. Play through: one Take plays its clips in
   *  order on the folder's one slot. All together: one Take starts every cue in it. */
  mode: 'manual' | 'through' | 'together';
  /** Play through only: the sequence starts over after its last clip, until Out. Absent = the last
   *  clip ends by its own setting. */
  end?: 'loop';
  /** Play through only: the one slot its clips play on. A part left out is the clip default: layer
   *  10 (PLAYOUT_CLIP_LAYER) on the studio's clip channel. */
  slot?: { channel?: number; layer?: number };
  /** Its cues are hidden in the rundown, as an older build saved it. Since show-control-surfaces AC-5
   *  collapse is per browser (model/folderCollapse.ts) and this is only where a browser with no record
   *  of its own starts. Nothing in the product writes it any more. */
  collapsed?: boolean;
  /** ADDITIVE OPTIONAL (docs/work-specs/obs-scenes/spec.md D1, OS1a R1): this folder is an OBS
   *  scene, with its own output link `&scene=<folder id>`. Kept while the production's OBS scenes
   *  switch (`Show.obsScenes`) is off, and read only while it is on. Absent = not a scene. */
  obsScene?: true;
  /** ADDITIVE OPTIONAL (docs/work-specs/obs-scene-operations/spec.md AC-7, D5): this OBS scene is a
   *  shared collection, one browser source added to several OBS scenes with Add Existing. Nothing
   *  else about it changes: same link, cues and air. Read only while `obsScene` is on. */
  obsShared?: true;
  /** ADDITIVE OPTIONAL (#3382): made with no cue, and waiting for its first. It stands after every
   *  cue until one joins, which clears the mark (./showFolders.ts `pruneFolders`). Absent = a folder
   *  placed by its cues, which goes with its last one. */
  empty?: true;
}

/** A fade's length as the operator picks it. Short is half a second and Long one second
 *  (control/cuePlayback.ts `FADE_SECONDS`); ADDITIVE, any other length is its seconds, above 0 and
 *  at most 10 (`MAX_FADE_S`). Half a second and a second are still saved as the words, so a page
 *  from before numbers reads them. The Bridge converts the seconds to the channel's frames. */
export type ClipFade = 'short' | 'long' | number;

/**
 * How one cue plays its server clip or audio file (docs/CLIP_PLAYBACK_PLAN.md §6.5 and §7). Every
 * field is optional and a missing one is the default: hold the last frame, cut in and out, 0 dB,
 * the whole file.
 */
export interface CuePlayback {
  /** What happens at the end. Absent = hold, unless the legacy `PlayoutItem.loop` says loop
   *  (control/cuePlayback.ts `effectiveEnd`). This build writes it explicitly once the operator
   *  chooses, and never writes `PlayoutItem.loop`. `next` plays the next clip on the same slot. */
  end?: 'hold' | 'clear' | 'loop' | 'next';
  fadeIn?: ClipFade;
  fadeOut?: ClipFade;
  /** -60 to +20 dB; absent = 0 dB. Applies at the next Take, as the clip's own audio filter. Above
   *  +6 dB it needs a Bridge with `gain-20`. */
  levelDb?: number;
  /** Where the clip starts and ends, seconds into the file; absent = its start and its end. */
  trimIn?: number;
  trimOut?: number;
  /** ADDITIVE OPTIONAL. What Normalize measured and set (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.5,
   *  control/loudness.ts): the target, the measured loudness and true peak of the part, the level it
   *  set, and the trim and file it was measured with. The result is shown only while the cue's level,
   *  trim and file still match it; it never changes the level itself. Never sent to the Bridge. */
  normalized?: {
    target: number;
    measured: number;
    truePeak: number;
    levelDb: number;
    airsAt: number;
    layout: 'stereo';
    limit?: 'peak' | 'range';
    trimIn?: number;
    trimOut?: number;
    /** The file's size and date as the server listed them (`bytes:changed`). */
    fileKey?: string;
  };
}

/** A field a server template takes, as the cue editor offers it: the id on the wire (`f0`),
 *  the operator's word for it, and its default. The same three things FIELDS.md documents. */
export interface PlayoutField {
  field: string;
  title: string;
  value: string;
}

/**
 * An item that lives in the PLAYOUT SERVER's own library rather than in NoaCG: an HTML
 * template or a clip on a CasparCG server, listed through NoaCG Bridge and cued from the
 * rundown beside the production's own graphics (docs/BRIDGE.md §5). NoaCG stores the NAME and
 * where it plays; the file never travels. ADDITIVE OPTIONAL on the Show record.
 */
/** The server's own word for a media file, from its list (`CLS`). */
export type PlayoutMediaKind = 'movie' | 'still' | 'audio';

export interface PlayoutItem {
  id: string;
  /** The system whose library owns the item. Absent on older CasparCG records. */
  adapter?: 'casparcg' | 'vmix' | 'obs' | 'ograf';
  /** ADDITIVE OPTIONAL, only on an `obs` item: the browser source in OBS that shows the graphic
   *  (`name` is the graphic's own name, which the take sends), and the scene it is driven in. Set
   *  when the item is picked From OBS... (docs/work-specs/bridge-obs-adapter/spec.md, Setup step 5). */
  obs?: { scene: string; source: string };
  /** ADDITIVE OPTIONAL, only on an `ograf` item: where the graphic (`name` is its id on the server)
   *  plays, and its manifest as the server gave it (./ografItem.ts). Its cues are `source: 'ograf'`. */
  ograf?: OgrafItemData;
  kind: 'template' | 'media';
  /** The server's own name: a template id as it lists templates, a clip name as it lists media. */
  name: string;
  /** The layer it plays on. A template takes the next free layer like a graphic does; a clip
   *  plays on the shared clip layer below every graphic (PLAYOUT_CLIP_LAYER). vMix uses 0. */
  layer: number;
  /** ADDITIVE OPTIONAL. The CasparCG channel it plays on, picked in the cue editor from the
   *  channels the studio names in Settings -> Playout. Absent = the studio's GRAPHICS channel,
   *  which is where every item saved before 2026-09-23 has always played, so an old record reads
   *  unchanged. A plain number, not a reference to a Settings row: the record syncs to machines
   *  whose studio may name its channels differently, and CasparCG only knows the number. */
  channel?: number;
  /** ADDITIVE OPTIONAL, LEGACY since 2026-09-28. A clip that LOOPS: its Take sends CasparCG's own
   *  `PLAY … LOOP`. Written by builds from 2026-09-25 to 2026-09-27 and still READ, for every cue
   *  of the item that has no ending of its own (`ShowCue.playback.end`, control/cuePlayback.ts
   *  `effectiveEnd`). This build never writes it, and removes it once every cue of the item has an
   *  explicit ending, so an older build can still turn a loop on for cues nobody set here and can
   *  never re-enable one this build turned off. A template never carries it. */
  loop?: boolean;
  /** ADDITIVE OPTIONAL. What a media file is, in the server's own word from its list. An audio
   *  file plays on its own layer (PLAYOUT_AUDIO_LAYER) and a still never ends, so it holds and never
   *  joins a sequence. Absent on items saved before 2026-09-28: resolved from the server's list
   *  before the cue can join a sequence, and otherwise treated as a movie. */
  mediaKind?: PlayoutMediaKind;
  /** A clip's length, when the server reported one. */
  frames?: number;
  fps?: number;
  /** A template's fields, when known: from NoaCG's own library when it made the template, else
   *  what the operator typed. A clip has none. */
  fields?: PlayoutField[];
}

/** One column of a production dataset. `key` is the stable id values are stored under;
 *  `label` is what the operator reads AND what field binding matches against (a column named
 *  like a field's title loads into that field — visible, deterministic, no mapping UI). */
export interface DatasetColumn {
  key: string;
  label: string;
}

/** One row of a production dataset — column key -> value, all strings (the same currency as
 *  cue values and SPX fields, so a row loads into a cue with no conversion layer). */
export interface DatasetRow {
  id: string;
  values: Record<string, string>;
}

/**
 * A production's DATA SOURCE (docs/work-specs/data-sources/spec.md, "Sources"): a Google Sheet tab
 * today. Production state, never graphic code: the fields it feeds are the binding entries whose
 * path starts with its prefix, `sheet.<id>.`, so it changes no template and no export. Its id is
 * its identity; `label` is only what the operator reads, so a rename keeps every connection.
 * ADDITIVE OPTIONAL like `datasets`. It is not published: a link grants reading, so the output
 * and audience pages never see it.
 */
export interface SheetShowSource {
  id: string;
  kind: 'sheet';
  label: string;
  config: {
    sheetId: string;
    /** The tab; null is "the first tab", which the operator confirmed because the link named none. */
    gid: string | null;
    /** A "Publish to the web" CSV address rather than an ordinary share link. */
    published?: boolean;
    /** How its rows become values: a list adapter, or keyed values (control/sheetSource.ts). */
    shape: 'lines' | 'schedule' | 'standings' | 'credits' | 'values';
  };
  /** Paused: nothing is read, and the values hold. Absent = reading. */
  paused?: boolean;
  /** Its rows are message candidates as well (data-sources C3). Absent = not. */
  inbox?: boolean;
}

/**
 * A YOUTUBE message source (data-sources C3; audience spec "YouTube, and Twitch"): one video's
 * comments or one stream's live chat, read in the operator's browser with the operator's own key.
 * The record holds the video and the mode only, never the key, so it can sync and publish. It
 * feeds the inbox and nothing else: no field follows it and the server tick never reads it.
 */
export interface YouTubeShowSource {
  id: string;
  kind: 'youtube';
  label: string;
  config: { videoId: string; mode: 'comments' | 'chat' };
  paused?: boolean;
  inbox: true;
}

/**
 * A NEWS FEED source (data-sources C4): an RSS 2.0 or Atom address whose newest headlines fill a
 * ticker's lines, read through NoaCG's guarded feed route (control/feedSource.ts). Its paths are
 * `feed.<id>.lines`. Like a Sheet tab it feeds fields only through bindings.
 */
export interface FeedShowSource {
  id: string;
  kind: 'feed';
  label: string;
  config: { url: string };
  paused?: boolean;
  /** A feed never feeds Messages. */
  inbox?: undefined;
}

/**
 * A LOCAL FILE source (issue #2184): a CSV, .xlsx, .txt or .json file on the operator's computer, linked in
 * Chrome's file picker and re-read while the production page is open (control/fileSource.ts). The
 * record holds only the file's name, format and shape; the handle that reads it is this browser's,
 * kept in its IndexedDB (control/fileHandles.ts), so another computer asks
 * for the file again. Its paths are `file.<id>.…`. The server tick never reads it.
 */
export interface FileShowSource {
  id: string;
  kind: 'file';
  label: string;
  config: {
    /** The file's name; for a chosen sheet or a JSON file something more, which no page may take for a
     *  file's name (control/fileSource.ts `fileChoice`). */
    name: string;
    /** The file's own name, when `name` is not it. */
    file?: string;
    format: 'csv' | 'xlsx' | 'text' | 'json';
    /** The workbook's sheet, by name. Absent on a source saved before one could be chosen: the first. */
    sheet?: string;
    /** A JSON file's is `values`: its lists are named below. */
    shape: SheetShowSource['config']['shape'];
    /** A JSON file's settings, as a connector's registration holds them (control/externalSource.ts
     *  `readFileSettings`): a later `v` or recipe `v` is held read-only. */
    v?: number;
    configRevision?: number;
    lists?: Record<string, 'lines' | 'schedule' | 'credits'>;
    mapping?: SourceRecipe | { v: number; [later: string]: unknown };
  };
  paused?: boolean;
  /** A file never feeds Messages. */
  inbox?: undefined;
}

/**
 * A CONNECTOR source (docs/work-specs/playout-external-connectors/spec.md, E4.2): typed JSON a
 * trusted agent outside the browser reads from a provider and hands to `/api/data/source` with the
 * production's data key. This record is its REGISTRATION: non-secret, read by the route through
 * `control_shows.sources` (src/control/externalSource.ts `readExternalRegistration`, which refuses
 * everything it cannot use). Its paths
 * are `external.<id>.<leaf>`. No browser reads it. A `config.v` above 1 is a later build's: held
 * read-only here (productionData `externalReadOnly`), never applied or edited.
 */
export interface ExternalShowSource {
  id: string;
  kind: 'external';
  label: string;
  /** src/control/externalSource.ts `ExternalRegistration`: the endpoint it was approved for, the
   *  config revision its agent must present, and the list adapter each collection leaf goes through.
   *  A later version's config is kept whatever it holds, and never read. */
  config:
    | {
        v: 1;
        configRevision: number;
        endpoint: string;
        lists?: Record<string, 'lines' | 'schedule' | 'credits'>;
        /** E5.1's recipe (productionData `SourceRecipe`); a later recipe `v` is kept, never evaluated. */
        mapping?: SourceRecipe | { v: number; [later: string]: unknown };
        /** NoaCG reads the endpoint itself, every `everyMs` (obs-scenes OS5a, control/jsonSource.ts):
         *  a public JSON address, read through the guarded fetch. Absent: only its agent reads it. */
        read?: { everyMs: number };
      }
    | { v: number; [later: string]: unknown };
  /** Paused: the route applies nothing; the agent keeps its latest revision for Resume. */
  paused?: boolean;
  /** Registered for its agent before any field followed it: it stays without fields until the
   *  operator removes it (`removeRegisteredSource`), so its agent always has a source to claim. */
  registered?: true;
  inbox?: undefined;
}

export type ShowSource = SheetShowSource | YouTubeShowSource | FeedShowSource | FileShowSource | ExternalShowSource;



/** A source a browser reader fills fields from (a Sheet tab, a feed or a local file); a YouTube
 *  source feeds Messages alone. */
export type FieldShowSource = SheetShowSource | FeedShowSource | FileShowSource;
export const fillsFields = (s: ShowSource): s is FieldShowSource => s.kind === 'sheet' || s.kind === 'feed' || s.kind === 'file';

/** A connector source NoaCG reads itself (obs-scenes OS5a): a version 1 registration whose `read`
 *  names an interval. Its agent never reads it (migration 0116). */
export type NoacgReadSource = ExternalShowSource & { config: { v: 1; endpoint: string; configRevision: number; read: { everyMs: number } } };
export const noacgReads = (s: ShowSource): s is NoacgReadSource => {
  if (s.kind !== 'external' || s.config.v !== 1) return false;
  const read = (s.config as { read?: unknown }).read;
  return typeof read === 'object' && read !== null && typeof (read as { everyMs?: unknown }).everyMs === 'number' && Number.isFinite((read as { everyMs: number }).everyMs);
};

/** A source with a reader line in the data indicator: one a browser reader fills fields from. */
export const hasReaderLine = (s: ShowSource): s is FieldShowSource | NoacgReadSource => fillsFields(s) || noacgReads(s);

/** What a source is called on the surface. */
export const sourceKindWord = (s: ShowSource): string =>
  s.kind === 'feed' ? 'News feed' : s.kind === 'sheet' ? 'Sheet' : s.kind === 'file' ? 'File' : noacgReads(s) ? 'JSON' : s.kind === 'external' ? 'Connector' : 'YouTube';

/**
 * A production-owned DATA TABLE (docs/INTERACTIVE_PLAYOUT_PLAN.md, D3): a quiz's question
 * bank, a match's teams, a roster — the show's working data, editable in the Data workspace
 * and loaded into cues by DELIBERATE operator action, never a live wire. Lives inside the
 * Show record (ADDITIVE OPTIONAL, rule 6): it syncs with the production, works offline, and
 * needs no server table. `kind` only picks the starter columns and the workspace's wording —
 * the shape is one honest table either way.
 */
export interface ShowDataset {
  id: string;
  name: string;
  kind: 'quiz' | 'teams' | 'roster' | 'generic';
  columns: DatasetColumn[];
  rows: DatasetRow[];
  /** The lowest column number never used in this table (#3025), so a removed column's key is
   *  never minted again. Absent in older saves: the columns present then decide. */
  nextColumn?: number;
}

export interface Show {
  /** Absent is legacy; an empty destination list is a new, unchosen output. */
  outputSetup?: ProductionOutputSetup;
  rundownColors?: RundownColors;
  /** ADDITIVE OPTIONAL (#2302). One highlight colour per graphic, keyed by the cues' `sourceId`
   *  (a pool graphic or a playout item): every cue of it wears it unless the cue sets its own.
   *  Read through outputSetup.ts `cueColor`. Removing a graphic keeps its key: undo restores the
   *  graphic under the same id but not this map (rundownHistory.ts), and a key nobody uses does nothing. */
  graphicColors?: Record<string, string>;
  id: string;
  name: string;
  /** Format stamp. Absent = a pre-stamp record, normalized to 2 on read and written on every
   *  save. A no-op today - it exists so a FUTURE breaking change has a field to bump and
   *  migrate on (`root/version-every-persisted-format-ship-breaking`); 2 matches the packet
   *  lineage this store follows. */
  version?: 2;
  /** The production's LOOK (palette + font + style family) - the unified brand its graphics
   *  share. Set when a kit creates the production or from the first graphic added; the wizard
   *  pre-applies it when creating a graphic FOR this production. Absent = none chosen (the
   *  global project brand stays the default outside a production). ADDITIVE OPTIONAL - an
   *  older build reads and rewrites the record untouched. */
  look?: ProjectBrand;
  /** The BRAND this production is in, by saved-look id (model/brand.ts). The wizard's chooser
   *  preselects it when a graphic is created FOR this production, and Setup's Look panel
   *  sets it.
   *
   *  It sits BESIDE `look` rather than replacing it, and when both exist the REFERENCE wins: a
   *  reference stays right when the brand is edited, while `look` is a copy taken from whichever
   *  graphic happened to be added first. `look` remains the fallback for every production that
   *  never chose a brand - which is all of them until somebody does. ADDITIVE OPTIONAL
   *  (`root/version-every-persisted-format-ship-breaking`): absent = no brand chosen, an older build reads and rewrites the record
   *  untouched. */
  brandId?: string;
  /** THE PRODUCTION LOOK IS ON (docs/work-specs/playout-adjustments/spec.md phase 3, "Scope and
   *  precedence"): `look` then reaches this production's graphics as the widest scope of their
   *  style, under each graphic's and cue's own (control/productionLook.ts). `look` is captured
   *  automatically, so without this it styles nothing on air: a production nobody turned on looks
   *  as it always did. Activation copies the saved brand `brandId` names into `look`, so a
   *  signed-out hosted page or an offline export never needs a library lookup. ADDITIVE
   *  OPTIONAL: absent = off; an older build reads and rewrites the record untouched. */
  lookApplied?: true;
  /** THE LOOK'S LOGO IS ON, OFF, OR NOT CHOSEN (#4758): `look.logo` then stands in for the design's
   *  own picture in each graphic's slot for the organisation's logo, while the look is on. Absent =
   *  nobody has chosen, which is every production from before the logo was part of the look: it keeps
   *  the logos it has and publishes what it always did. The first turning on, brand pick or newest
   *  version with a logo chooses it (`chooseLogo`); `false` is somebody's own Off and stays. */
  lookLogo?: boolean;
  /** The graphic POOL — which templates the production can air, each once. The order here is
   *  authoring order, NOT the layer stack: a graphic airs on the layer NUMBER its own entry
   *  carries (`graphicLayer`), which is what every z-order consumer reads. */
  graphics: SavedGraphic[];
  /** The cue rundown, in playout order (docs/CLOUD_PLAYOUT.md). ADDITIVE OPTIONAL — an older
   *  build reads and rewrites the record untouched; absent = no cues authored. */
  cues?: ShowCue[];
  /** The rundown's FOLDERS (ShowFolder). ADDITIVE OPTIONAL: an older build keeps the flat order and
   *  rewrites them untouched, and the published page, the export and a pack never carry them. */
  folders?: ShowFolder[];
  /** ADDITIVE OPTIONAL. The loudness Normalize sets clips and audio to, in LUFS
   *  (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.5). Absent = -23 (EBU R128). Changing it changes no
   *  level already set; Normalize all applies it. */
  loudnessTarget?: number;
  /** ADDITIVE OPTIONAL (#974). Warn once Another system has sent nothing for this long, in ms
   *  (control/feedQuiet.ts). Absent = never. It decides a warning alone, never what is on air. */
  feedQuietMs?: number;
  /** ADDITIVE OPTIONAL. When `feedQuietMs` was chosen, on the server's clock, or a later publish from
   *  nothing or first connection of a field: a feed that has never written is quiet from then. */
  feedQuietSince?: number;
  /** THE OBS SCENES SWITCH (docs/work-specs/obs-scenes/spec.md D1, OS1a R2): folders may be OBS
   *  scenes, and a publish carries them (control/hostedControl.ts `OutputPayload.scenes`).
   *  ADDITIVE OPTIONAL: absent = off, and nothing about scenes shows or publishes. */
  obsScenes?: true;
  /** The production's DATA TABLES (the Data workspace — docs/INTERACTIVE_PLAYOUT_PLAN.md D3).
   *  ADDITIVE OPTIONAL like cues; absent = none authored. */
  datasets?: ShowDataset[];
  /** Items of the playout server's library that this production cues (PlayoutItem). ADDITIVE
   *  OPTIONAL - an older build reads and rewrites the record untouched, and its rundown simply
   *  shows those cues as pointing at nothing it knows. */
  playoutItems?: PlayoutItem[];
  /** ADDITIVE OPTIONAL (docs/work-specs/osc-control-cues/spec.md D2). The devices this production's
   *  OSC cues send to, shared by its team and merged item by item. */
  oscDestinations?: OscDestination[];
  /**
   * The production-data SEED (docs/PRODUCTION_DATA_PLAN.md §2.1) — the tree this production
   * STARTS from, and what "Reset" returns the live tree to. Authored, so it travels: it syncs,
   * duplicates and exports with the record.
   *
   * The LIVE tree is deliberately NOT here (model/productionState.ts says why at length): it
   * moves at feed rate, and this record syncs last-write-wins with conflict copies that drop
   * the production's slugs. ADDITIVE OPTIONAL — absent = no data authored.
   */
  data?: JsonObject;
  /** Field BINDINGS: graphic name -> field id -> production-data path. A bound field takes its
   *  value from the live tree at Take and on every change, never from a stored cue value
   *  (docs/PRODUCTION_DATA_PLAN.md §2.7). ADDITIVE OPTIONAL. */
  bindings?: ProductionBindings;
  /** The production's DATA SOURCES (ShowSource): what its connected fields follow. ADDITIVE
   *  OPTIONAL; absent = none connected. */
  sources?: ShowSource[];
  /**
   * The production's CONTROL PROFILE (model/profile.ts; docs/CONTROL_PANEL_ANY_GRAPHIC.md §6e) —
   * how THIS production arranges the controls its graphics already declare: order, section,
   * shown name, hidden, pinned, per pool graphic per control id. (Its second primitive, COMBINE,
   * was removed on 2026-10-02; a stored `combine` list is ignored on read.)
   *
   * ADDITIVE OPTIONAL on the same precedent as `bindings` — an older build reads and rewrites the
   * record untouched, and ABSENT means no profile, which is the generated panel exactly as the
   * machines declare it. It carries its OWN `v` inside itself, so adding it never bumps
   * `Show.version`.
   *
   * ALWAYS read it through `readShowProfile`, never straight off the record: that is what turns a
   * profile written by a newer build into READ-ONLY rather than into a crash or, worse, into
   * silent data loss the first time an older build saves the show.
   */
  profile?: ShowProfile;
  /**
   * Run a vote board's percentage FIGURES live while the vote is open, instead of holding them
   * for Show result (the owner's ruling, 2026-08-30 — see setShowPollLiveFigures below). It
   * travels to the graphic as an ordinary field value on the staged cue, never as a second
   * mechanism: `tallyValues` writes it and the board's own runtime obeys it
   * (templates/importedDesign/pollBehaviour.ts).
   *
   * ADDITIVE OPTIONAL, and ABSENT MEANS OFF — which is what every existing production did.
   */
  pollLiveFigures?: boolean;
  /** The production has a host page set up: the Host tab has been opened on it
   *  (docs/work-specs/host-page/spec.md D2), so the workspace switcher lists Host. Set once, never
   *  by the playout page. ADDITIVE OPTIONAL; absent = the switcher leaves Host to Setup. Not
   *  published (model/publishedRecord.ts): the host page reads its own server state. */
  hostPage?: true;
  /** Graphics the operator ticked (true) or unticked (false) for the host page, by pool graphic id
   *  (docs/work-specs/host-page/spec.md D2). A graphic not here keeps its start: ticked for the
   *  message graphic and a quiz board, unticked for any other (control/hostGraphics.ts). ADDITIVE
   *  OPTIONAL, not published. */
  hostPicks?: Record<string, boolean>;
  /** The pages of buttons the show can be run from (docs/work-specs/dashboard-pages/spec.md D8,
   *  ./dashboardPages.ts). A member of its own and not of `profile`, which an older open tab rewrites
   *  without what it does not know. ADDITIVE OPTIONAL, not published; absent = no page made. */
  dashboardPages?: DashboardPage[];
  /** Somebody added the dashboard to this production from the Setup menu (dashboard-pages phase 3). Absent: nothing
   *  on the page names it. Turning it off keeps `dashboardPages`. */
  dashboard?: true;
  /** Where messages go: the pool graphic id the operator chose in Messages, remembered so the
   *  next "Prepare cue on <graphic>" names it. Never guessed (control/messageStaging.ts).
   *  ADDITIVE OPTIONAL; absent = not chosen yet. */
  messageTarget?: string;
  /** Where results go: the pool graphic id the operator chose for "Add results to rundown",
   *  remembered like `messageTarget` (model/resultCues.ts, interaction phase 3 S5). ADDITIVE
   *  OPTIONAL; absent = not chosen yet. */
  resultTarget?: string;
  /** The graphic a RATING's results go on, once chosen (audience-question-types D6): apart from
   *  `resultTarget` so a rating never lands on a plain vote board picked for a Multiple choice
   *  question, nor that question on a rating board. ADDITIVE optional, kept off the published
   *  record like `resultTarget`. */
  ratingTarget?: string;
  /** The graphic a QUIZ's results go on, once chosen (audience-question-types D6), apart from the
   *  other two for the same reason. ADDITIVE optional, kept off the published record. */
  quizTarget?: string;
  /** Where a Word question's word cloud goes: the pool graphic id chosen for "Add word cloud to
   *  rundown", remembered like `resultTarget` (control/wordStaging.ts, interaction phase 6 W7).
   *  ADDITIVE OPTIONAL; absent = not chosen yet. */
  wordTarget?: string;
  /** Where an Open question's answer wall goes: the pool graphic id chosen for "Add answer wall to
   *  rundown", remembered like `wordTarget` (control/answerStaging.ts, issue #3425). ADDITIVE
   *  OPTIONAL; absent = not chosen yet. */
  wallTarget?: string;
  /** Where a Questions and answers' chosen question goes, and its top list (control/questionStaging.ts,
   *  audience-question-types AC-6): apart from `messageTarget`, so a question never lands on a card
   *  with no upvotes nor a message on the questions' own. ADDITIVE optional, kept off the published
   *  record like `wallTarget`. */
  questionTarget?: string;
  questionBoardTarget?: string;
  /** The rounds of deleted Questions and answers. Their messages stay under Earlier questions, and one
   *  rejected there still has to leave its cues. ADDITIVE optional, kept off the published record. */
  pastQaRounds?: string[];
  /** Which Join card "Add Join card to rundown" fills: the pool graphic id the operator chose when
   *  the production had several, or picked from the Join picker (control/audiencePickers.ts
   *  `planJoinCue`). ADDITIVE OPTIONAL; absent = not chosen, and a production with one Join card
   *  uses it. */
  joinTarget?: string;
  /** Each question's one RESULT CUE: question id to cue id (model/resultCues.ts, S1). Saved with
   *  the production so a reload, another tab and another operator update the same cue. ADDITIVE
   *  OPTIONAL; absent = no result staged. */
  resultCues?: Record<string, string>;
  /** Every cue a vote, rating or quiz has had its result put on, one per graphic: `voteCueKey` to
   *  the Question last written there (model/resultCues.ts, #4093). All of them follow the vote.
   *  ADDITIVE OPTIONAL. */
  voteCues?: Record<string, string>;
  /** The production's QUESTION LIST (model/questions.ts; docs/work-specs/interaction/spec.md): the
   *  questions the operator prepares and puts live on phones, in the operator's order. ADDITIVE
   *  OPTIONAL; absent = none written. Read through `showQuestions`, which drops damaged entries and
   *  keeps a newer build's question types whole. Answers and results are not here: they live with
   *  the audience provider, keyed by each question's id. */
  questions?: ShowQuestion[];
  /** The phone page's own words (interaction spec, Join ▸ Page settings): a title (empty = the
   *  production's name) and the waiting text (empty = the default). They reach phones through the
   *  join state like the look (audience/joinBrand.ts), not through a publish. ADDITIVE OPTIONAL;
   *  absent = both defaults. */
  joinPage?: { title?: string; waiting?: string };
  /** The hosted control page's capability slug, once published (control/hostedControl.ts).
   *  Kept on the record so the URL survives reloads and the show export can bake the hosted
   *  receiver into its graphics. Unpublishing clears it here; the server keeps the slug for this
   *  production (migration 0040), so publishing again restores the same value. */
  hostedSlug?: string;
  /** Graphics whose own Sheet reader was stopped here while published (data-sources C6), by name,
   *  until a Playout page has positive evidence that no output runs the old frame (off air, the
   *  live state recovered, every output on the published version). On the synced record, so every
   *  browser and every binding door holds them, not only the one that pressed Stop: the output
   *  keeps an on-air graphic's old frame, reader included, until it is cleared. Read only while
   *  published. ADDITIVE OPTIONAL; never reaches an output. */
  ownReaderStops?: string[];
  /** The browser-output URL's capability slug, once published (docs/CLOUD_PLAYOUT.md §3).
   *  ADDITIVE OPTIONAL, stripped from conflict copies exactly like hostedSlug. */
  outputSlug?: string;
  /** When the operator first TOOK the output URL for this production (ISO) - copied the link or
   *  downloaded the template file. Publishing mints the slug whether or not anybody wants an
   *  output, so the slug cannot answer "is there an output here"; this can. The production
   *  page's renderer heartbeat is a question about a browser source somebody set up, so it is
   *  asked only once one has been set up (or has ever reported in). ADDITIVE OPTIONAL. */
  outputOpenedAt?: string;
  /** The PUBLIC audience URL's capability slug (docs/INTERACTIVE_PLAYOUT_PLAN.md Phase 5,
   *  migration 0035) — what a viewer's phone opens at `/join/<slug>`. Minted by the database at
   *  publish and read back, never chosen here. */
  joinSlug?: string;
  /** The PRESENTER view's own capability slug (`/join?pv=<slug>`) — a read-only window onto
   *  what the operator has lined up, deliberately a different capability from the join link so
   *  handing a presenter their page never hands them the audience's, or the reverse. */
  presenterSlug?: string;
  /** When the hosted pages were last published (ISO). The output payload is PINNED at publish,
   *  so updatedAt > publishedAt means the renderer and operators run an older snapshot — the
   *  production page's "changes not yet published" hint reads exactly this. */
  publishedAt?: string;
  /** The digest of this record as it was last published (model/publishedRecord.ts), which is
   *  what "Unpublished changes" compares, so a change undone reads clean again. Absent on a
   *  record published before it existed: that one is read by its timestamps. */
  publishedRecord?: string;
  /** When the show last changed (ISO). Bumped on every mutation; drives cloud sync (LWW). */
  updatedAt: string;
  /** Soft-delete tombstone (hidden from the UI, kept so the delete syncs). See Packet.deleted. */
  deleted?: boolean;
  /** ADDITIVE OPTIONAL, each with its own `v` (E7.1): the shared collection recipes cues select
   *  live candidates from (productionData `CollectionRecipe`). Written only by a pack's install
   *  (`setShowSelections`); every other write keeps them byte for byte (`selectionFrozen`). */
  collections?: (CollectionRecipe | { v: number; [later: string]: unknown })[];
  /**
   * The TEAM that holds this production (docs/TEAMS_PLAN.md §4), present only on a record read
   * from the server's `team_productions` - the column there is the authority, and this is a copy
   * of it so every reader can tell a team production from a personal one without asking.
   *
   * NEVER PERSISTED HERE. `saveAll` routes a record carrying it to the in-memory team store
   * (model/teamShows.ts) instead of this browser's own list, and the server save strips it
   * (backend/teamProductions.ts `teamDoc`), so neither plane stores a second copy of the answer.
   * ADDITIVE OPTIONAL: absent means a personal production, which is every record written before.
   */
  teamId?: string;
}

const SHOWS_KEY = 'spx-gfx-shows';

const nowIso = () => new Date().toISOString();

/** See packets.ts BACKFILL_TS — a stable old timestamp for records saved before updatedAt. */
const BACKFILL_TS = '1970-01-01T00:00:00.000Z';

function notifyDataChanged(teamOnly = false): void {
  // A production being built is nobody's to see yet (`buildShow`).
  if (isBuildingApart()) return;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('spx-data-changed', { detail: { teamOnly, press: pressing } }));
  }
}
/** The change being stored is a press's (durableStore `changeByPress`). */
let pressing = false;

/**
 * Persist a list the save envelope read and mutated.
 *
 * TWO DESTINATIONS. A record carrying `teamId` is a team production and goes back to the in-memory
 * team store, which pushes a changed one to the server (model/teamShows.ts); everything else is
 * this browser's own list. A personal record HIDDEN behind a team production of the same id - the
 * tombstone a move leaves behind - is never handed to a mutator (`readEditable` skips it), so it is
 * carried over from what is stored rather than dropped: that tombstone is how the move reaches
 * this account's other devices.
 */
function saveAll(list: Show[], draft?: { showId: string; text: TeamCueDraftText }): string | null {
  if (!canAuthorAccount()) return 'Account editing is paused. Sign in again; pending work is preserved.';
  const personal: Show[] = [];
  const stored = storedAsRead(SHOWS_KEY, durable.getItem(SHOWS_KEY) ?? '[]', readShow);
  for (const show of list) {
    const untouched = show.teamId ? undefined : stored(show);
    if (untouched) { personal.push(untouched); continue; }
    // W11 (interaction phase 6): no production a save changes or adds keeps a hidden word on a cue
    // carrying its question's words, whichever writer put it there (a press, a paste of an earlier
    // copy, a duplicate, an edit). A no-op for a production with no hidden words.
    if (!show.deleted) scrubAudienceCues(show);
    if (show.teamId) writeTeamShow(show, draft?.showId === show.id ? draft.text : undefined);
    else personal.push(show);
  }
  const shadowed = teamShowIds();
  if (shadowed.size > 0) {
    const present = new Set(personal.map((s) => s.id));
    for (const hidden of loadAllShows()) {
      if (shadowed.has(hidden.id) && !present.has(hidden.id)) personal.push(stored(hidden) ?? hidden);
    }
  }
  return storePersonal(() => writeHeld(SHOWS_KEY, personal));
}

/** `saveAll` for an edit to ONE production, `show`: it goes back where it was read, and no other
 *  production is copied, compared or written, so the edit costs the same in any library. The caller
 *  has applied the audience rules (`scrubAudienceCues`). An edit to a
 *  team production never writes the personal list: this tab's copy of it can be behind another tab's. */
function saveOne(show: Show, draft?: { showId: string; text: TeamCueDraftText }): string | null {
  if (!canAuthorAccount()) return 'Account editing is paused. Sign in again; pending work is preserved.';
  const team = teamShowIds().has(show.id);
  if (show.teamId && team) {
    writeTeamShow(show, draft?.text);
    notifyDataChanged(true);
    return null;
  }
  // A record on its way between the two homes.
  if (show.teamId || team) return saveAll(readEditable().map((s) => (s.id === show.id ? show : s)), draft);
  return storePersonal(() => withPersonal(show));
}

/** The stored list with `show`, a personal production being edited, in its place. */
function withPersonal(show: Show): DurableValue {
  const value = replaceHeld<Show>(SHOWS_KEY, durable.getItem(SHOWS_KEY) ?? '[]', (s) => s.id === show.id && !s.deleted, show);
  // `editable` has just read it from this list, in the same step.
  if (value === null) throw new Error('The production is not in the stored list.');
  return value;
}

/** Store the list of personal productions `write` answers, and tell the page. */
function storePersonal(write: () => DurableValue, onto?: (stored: DurableValue) => { value: DurableValue } | { refused: string }): string | null {
  try {
    // A save that left every personal record as stored (an edit to a team production) writes
    // nothing here: library sync would run a full pass for it, and other tabs adopt the write
    // and wait for that pass's confirmation (#2686).
    const value = write();
    const teamOnly = value === durable.getItem(SHOWS_KEY);
    if (!teamOnly) durable.setItem(SHOWS_KEY, value, undefined, onto);
    notifyDataChanged(teamOnly);
    return null;
  } catch {
    return storageFull('Browser storage is full — remove a graphic from the show or delete an old show.');
  }
}

/** The read shape every stored list takes: the format stamp, and a stable sync timestamp. */
export function readShape(list: Show[]): Show[] {
  return list.map(readShow);
}
const readShow = (s: Show): Show => ({ ...s, version: 2 as const, updatedAt: s.updatedAt || BACKFILL_TS });

/** The first production of a stored `list` that `wanted` accepts, put into the read shape in its place, to
 *  be edited there. The others stay as they are stored: this save does not change them. */
function shapeOne(list: Show[], wanted: (show: Show) => boolean): Show | undefined {
  const at = list.findIndex((show) => !!show && wanted(show));
  return at < 0 ? undefined : (list[at] = readShow(list[at]));
}

/** All PERSONAL shows INCLUDING tombstones — for the sync engine, which must never see a team
 *  production (TEAMS_PLAN §2: team rows live outside the LWW mirror). Back-fills a stable sync
 *  timestamp and normalizes the format stamp on read (pure read-shape: no updatedAt bump, so a
 *  record never looks freshly edited just because a newer build read it). */
export function loadAllShows(): Show[] {
  try {
    return readShape(readHeld<Show[]>(SHOWS_KEY, durable.getItem(SHOWS_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

/** The ids of every personal production, tombstones included, or null when there is no stored
 *  list or it does not read: `loadAllShows` answers an empty list then, which must never read as
 *  "none" (a library evicted from IndexedDB has no list until sync pulls it back). */
export function readablePersonalShowIds(): string[] | null {
  try {
    const raw = durable.getItem(SHOWS_KEY);
    if (raw === null) return null;
    const list = readHeld<unknown>(SHOWS_KEY, raw);
    if (!Array.isArray(list)) return null;
    const ids = list.map((s: { id?: unknown } | null) => s?.id);
    return ids.every((id): id is string => typeof id === 'string') ? ids : null;
  } catch {
    return null;
  }
}

/**
 * What the UI and every mutator below edit: this browser's own productions, then the team
 * productions this tab holds. ONE HOME PER PRODUCTION (TEAMS_PLAN §4): a production moved into a
 * team keeps its id - the published links are keyed by it - so a personal record with a team
 * record's id is the move's tombstone and stays out of sight here.
 */
function readEditable(): Show[] {
  const team = loadTeamShows();
  if (team.length === 0) return loadAllShows();
  const ids = new Set(team.map((s) => s.id));
  return [...loadAllShows().filter((s) => !ids.has(s.id)), ...team];
}

/** What `readEditable` would answer now, to be copied later if at all. */
function editableAsNow(): () => Show[] {
  const team = loadTeamShows(), ids = new Set(team.map((s) => s.id));
  const read = heldReader(SHOWS_KEY), text = durable.getItem(SHOWS_KEY) ?? '[]';
  return () => {
    let own: Show[];
    try { own = readShape(read<Show[]>(text)); } catch { own = []; }
    return [...own.filter((s) => !ids.has(s.id)), ...team];
  };
}

/** Live shows for the UI (tombstones hidden), team productions included. */
export function loadShows(): Show[] {
  return readEditable().filter((s) => !s.deleted);
}

/** The production `loadShows().find(s => s.id === id && s.teamId === teamId)` would find, as a fresh
 *  copy the caller owns, without copying any other production (#3189). */
export function loadEditableShow(id: string, teamId: string | undefined): Show | undefined {
  return editable(id, (s) => s.teamId === teamId);
}

/** The name of a production this browser has, for a surface that shows nothing else of it. */
export function productionName(id: string): string | undefined {
  return editable(id)?.name;
}

/** The first production `readEditable` lists that is not deleted, has this id and is `wanted`, as a copy. */
function editable(id: string, wanted: (show: Show) => boolean = () => true): Show | undefined {
  const team = loadTeamShow(id);
  // A team record hides the personal one of the same id (`readEditable`).
  if (team) return !team.deleted && wanted(team) ? team : undefined;
  try {
    const own = findHeld<Show>(SHOWS_KEY, durable.getItem(SHOWS_KEY) ?? '[]', (s) => s.id === id && !s.deleted && wanted(s));
    return own && readShape([own])[0];
  } catch {
    return undefined;
  }
}

/** Personal inverse only: compare the real database document, never the optimistic mirror. */
export async function restorePersonalRundown(
  showId: string, expected: RundownSlice, replacement: RundownSlice, stillValid: () => boolean,
): Promise<ConditionalWriteResult> {
  const stored = heldReader(SHOWS_KEY);
  return conditionalDurableWrite(SHOWS_KEY, current => {
    const all = stored<Show[]>(current ?? '[]');
    if (!Array.isArray(all)) return { refused: 'The stored productions could not be read safely.' };
    const at = all.findIndex(s => s.id === showId);
    const show = all[at];
    if (!show || show.version !== 2 || show.teamId || teamShowIds().has(showId)) return { refused: 'The production changed or is no longer editable here.' };
    const result = replaceRundown(show, expected, replacement);
    if (!result.show) return { refused: result.refused! };
    all[at] = result.show;
    return { value: writeHeld(SHOWS_KEY, all) };
  }, () => stillValid() && !teamShowIds().has(showId));
}

/** The live productions whose pool holds a copy of this LIBRARY graphic (SavedGraphic's
 *  `graphicId` back-link) - "in 2 productions" on a Home row, and the guard that says what a
 *  library delete would orphan. */
export function productionsContaining(graphicId: string): Show[] {
  return loadShows().filter((s) => s.graphics.some((g) => g.graphicId === graphicId));
}

/**
 * WHAT A PRODUCTION NOBODY NAMED IS CALLED.
 *
 * Deliberately plain. A default that reads as a deliberate name teaches the reader nothing; one
 * that reads as "you have not named this yet" is the invitation to name it.
 */
const UNTITLED_PRODUCTION = 'Untitled production';

/**
 * THE NAME A PRODUCTION WILL ACTUALLY BE SAVED UNDER, answered before it exists.
 *
 * Every write goes through `createShowNamedChecked` below, which applies the same floor - but a
 * confirmation dialog has to PRINT the destination a press is about to create, and at that
 * moment there is no record to read it off. So the policy is a pure function both callers share,
 * rather than a constant each of them re-applies: the sentence on screen and the row on disk
 * cannot then disagree, and a floor that later grows (deduplication, say) grows for both at once.
 *
 * The defect it closes: the wizard's Finish step filled an empty production box with the
 * GRAPHIC's name, so a first import produced a graphic called "Imported SVG design" sitting in a
 * production also called "Imported SVG design" (e2e/import-svg.spec.ts, "an unnamed production is
 * not named after the graphic"). A show holding one strap is not called "Interview strap". The
 * floor was already the app's answer everywhere else and that door never let it be reached.
 */
export function resolveShowName(name: string): string {
  return name.trim() || UNTITLED_PRODUCTION;
}

export function createShow(name: string): Show[] {
  createShowNamed(name);
  return loadShows();
}

/**
 * Create a production and return the RECORD itself - the wizard's kit and Finish doors need
 * the new id to navigate to, and `createShow` above only returns the list.
 *
 * `createShowNamedChecked` is the form that reports a FAILED write, and every caller that then
 * navigates to the new production should use it: on a full quota the row never persists, so the
 * very next `addGraphicToShow` reports "That show no longer exists" - true, but a description of
 * a symptom rather than of what went wrong. `createShowNamed` stays for the callers that go on
 * to make a checked write anyway (their own error is the one that matters).
 */
export function createShowNamedChecked(name: string): { show: Show; error: string | null } {
  const show: Show = {
    id: uuid(),
    name: resolveShowName(name),
    version: 2,
    graphics: [],
    outputSetup: { v: 1, destinations: [] },
    updatedAt: nowIso(),
  };
  if (!canAuthorAccount()) return { show, error: 'Account editing is paused. Sign in again; pending work is preserved.' };
  // The others as they are stored, not in the shape they are read in: a save counts a record that
  // differs as edited, and would put this tab's copy of it over another tab's edit (#5012).
  const all = readRecords(SHOWS_KEY, durable.getItem(SHOWS_KEY) ?? '[]');
  return { show, error: storePersonal(() => writeHeld(SHOWS_KEY, [...all, show])) };
}

/**
 * A new production made in many edits (a kit, a pack), finished before it is stored: `fill` is given
 * its id and edits it with the ordinary functions of this module, synchronously. Store the answer with
 * `addBuiltShow`. What `fill` throws comes through, and nothing was stored.
 */
export function buildShow(name: string, fill: (showId: string) => void): Show {
  return buildApart(SHOWS_KEY, () => {
    const { show, error } = createShowNamedChecked(name);
    if (error) throw new Error(error);
    fill(show.id);
    const built = editable(show.id);
    if (!built) throw new Error('The production could not be read back.');
    return built;
  });
}

/** Store a production `buildShow` made, in one write onto the list as the database holds it then. Run
 *  it inside `keptWrite` to learn whether the storage took it. */
export function addBuiltShow(show: Show): { error: string | null } {
  const stored = heldReader(SHOWS_KEY);
  const withShow = (current: DurableValue | null) => writeHeld(SHOWS_KEY, [...stored<Show[]>(current ?? '[]'), show]);
  try {
    rebasedDurableSet(SHOWS_KEY, withShow(durable.getItem(SHOWS_KEY)), (current) => ({ value: withShow(current) }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  notifyDataChanged();
  return { error: null };
}

/** A copy of a production as a record of its own: a new id, unpublished and in no team. Internal
 *  identifiers are production-scoped, so retaining them keeps every folder, source and profile
 *  reference intact, as existing conflict copies do. */
function unpublishedCopy(source: Show): Show {
  const copy = structuredClone(source);
  copy.id = uuid();
  copy.updatedAt = nowIso();
  delete copy.teamId;
  delete copy.hostedSlug;
  delete copy.outputSlug;
  delete copy.joinSlug;
  delete copy.presenterSlug;
  delete copy.publishedAt;
  delete copy.publishedRecord;
  delete copy.outputOpenedAt;
  delete copy.ownReaderStops;
  delete copy.deleted;
  return copy;
}

/** Personal rehearsal copy, named after its source and `as`. */
export function duplicateShowChecked(sourceId: string, as = 'copy'): { show: Show | null; error: string | null } {
  const source = loadShows().find(s => s.id === sourceId);
  if (!source) return { show: null, error: 'That production no longer exists.' };
  const copy = unpublishedCopy(source);
  copy.name = `${source.name} ${as}`;
  const all = loadAllShows();
  all.push(copy);
  return { show: copy, error: saveAll(all) };
}

/** A whole production from another library of this browser (the sign-in move,
 *  components/home/bringProduction.ts) as a record of this one, in one write. `graphicIds` names each
 *  pool graphic's record in THIS library by pool id; a graphic it leaves out keeps no link, because
 *  the old one names a record this library does not hold. */
export function adoptShowChecked(source: Show, graphicIds: ReadonlyMap<string, string>): { show: Show; error: string | null } {
  const copy = unpublishedCopy(source);
  for (const graphic of copy.graphics) {
    const id = graphicIds.get(graphic.id);
    if (id) graphic.graphicId = id;
    else delete graphic.graphicId;
  }
  const all = loadAllShows();
  all.push(copy);
  return { show: copy, error: saveAll(all) };
}

export function createShowNamed(name: string): Show {
  return createShowNamedChecked(name).show;
}

/** Insert or replace a whole show by id (the storage seam's put('show'), incl. tombstones). */
export function upsertShow(show: Show): void {
  upsertShows([show]);
}

/** Insert or replace many shows in ONE write (the storage seam's putMany; `upsertGraphics` says
 *  why a sync pull must not rewrite the whole list once per record). Returns the save's error. */
export function upsertShows(shows: Show[]): string | null {
  const all = loadAllShows();
  const at = firstIndexById(all);
  for (const show of shows) {
    const i = at.get(show.id);
    if (i !== undefined) all[i] = show;
    else {
      at.set(show.id, all.length);
      all.push(show);
    }
  }
  return saveAll(all);
}

/**
 * Add the current graphic to a show. Same rule as packets: a graphic with the same NAME is
 * replaced in place (adding twice = updating it, keeping its rundown position); a new name
 * appends at the end of the rundown, or last in `into`, the folder held (#3394). The production's own
 * picture graphic never shares a name with a library graphic (./poolIdentity.ts).
 *
 * A new graphic brings its library record's saved entries as cues, in their order (#783). With none,
 * or for a caller that fills the cue itself (an audience `pick`, a pack: `defaultCue`), it brings one
 * cue of its defaults. `cueId` is the first cue it brought, or null: adding again lands none.
 */
export function addGraphicToShow(
  showId: string,
  added: SpxTemplate,
  opts?: { graphicId?: string | null; pick?: { catalog?: string }; into?: string; defaultCue?: true; layer?: number },
): { shows: Show[]; cueId: string | null; error: string | null } {
  if (canAuthorAccount() && !readEditable().some((s) => s.id === showId && !s.deleted)) return { shows: loadShows(), cueId: null, error: 'That show no longer exists.' };
  const entries = opts?.graphicId && !opts.pick && !opts.defaultCue ? (graphicById(opts.graphicId)?.entries ?? []) : [];
  // The one selection change an add may make: the recipes of a picture graphic that moves aside name
  // it by its new name. Each pass sets it to exactly what the rename made of the record it reads.
  const allowed: SelectionWrite = { cues: new Map() };
  let cueId: string | null = null;
  // One write through the checked envelope, so an add obeys what every rundown write does (OBS scene
  // separation among them) and its stamps share one time.
  const { shows, error } = patchShowChecked(showId, (show, at) => {
    // Never the production's own picture graphic for a same-named library graphic, or the reverse
    // (./poolIdentity.ts): those are two graphics, and replacing one with the other loses pictures.
    // The production's own one takes a free name instead, so pool names stay unique.
    const place = poolPlacement(show.graphics, { name: added.name, type: added.type, graphicId: opts?.graphicId });
    const existing = place.replace;
    const poolId = existing >= 0 ? show.graphics[existing].id : uuid();
    const template = place.name === added.name ? added : { ...added, name: place.name };
    // A new pool graphic starts with a cue, so the cue rundown is never empty-but-working
    // (docs/CLOUD_PLAYOUT.md §2). Adding again lands no cue.
    const seeds: ShowCue[] = existing >= 0 ? []
      : entries.length ? entries.map((entry) => entryCue(poolId, template, entry))
        : [{ id: uuid(), sourceId: poolId, label: template.name, values: seedValues(template.fields) }];
    // With a folder held, the cues go in it (#3394), or the add is refused as a drop there would be.
    const refused = seeds.length && opts?.into !== undefined ? newCueIntoRefusal(show, seeds[0], opts.into) : null;
    if (refused) return refused;
    delete allowed.collections;
    if (place.rename) {
      renamePoolGraphic(show, place.rename.index, place.rename.name);
      if (show.collections) allowed.collections = JSON.stringify(show.collections);
    }
    // Adding again replaces the copy's design as it always has (an explicit act; the wizard's re-import
    // review names what a new version does not carry over). It is a copy-truth design write, so it
    // stamps (live-publishing G1, Terms). Update is the production page's door, which asks first.
    const graphic: SavedGraphic = {
      // Replacing by name KEEPS the pool entry's id — cues reference it (ShowCue.sourceId), so
      // updating a graphic must never orphan the cues prepared against it.
      id: poolId,
      name: template.name,
      type: template.type,
      savedAt: at,
      designAt: at,
      template,
      ...(existing >= 0 && show.graphics[existing].soundConfig ? { soundConfig: show.graphics[existing].soundConfig } : {}),
      // Its place and size in this production stay with it, as its layer does (playout adjustments).
      ...(existing >= 0 && show.graphics[existing].adjust ? { adjust: show.graphics[existing].adjust } : {}),
      // So does its role in its OBS scene (obs-scene-operations AC-8): adding it again is a new
      // design, not a new place in the scene's ready look.
      ...(existing >= 0 && show.graphics[existing].sceneRole ? { sceneRole: show.graphics[existing].sceneRole } : {}),
      // And the Basics tile it came from, so the tile still finds it (./basics.ts).
      ...(existing >= 0 && show.graphics[existing].basics ? { basics: show.graphics[existing].basics } : {}),
      // And that its picture stays on when the next one comes (./staysOn.ts).
      ...(existing >= 0 && show.graphics[existing].staysOn ? { staysOn: true as const } : {}),
      // Which LIBRARY record this copy came from, when the document was a saved graphic - the
      // link the hosted control page follows to publish that graphic's entries.
      ...(opts?.graphicId ? { graphicId: opts.graphicId } : {}),
      // The playout layer (docs/PLAYOUT_DASHBOARD.md §5). A REPLACEMENT keeps whatever the
      // operator chose — re-adding an edited graphic must not silently move it off its layer
      // mid-show. A NEW graphic takes the next free number from 20 up, so no two graphics of a
      // production ever start on one layer: sharing one is the operator's own choice.
      // `layer` is the caller's own: new pictures under one that stays on (./staysOn.ts).
      layer: existing >= 0 ? graphicLayer(show.graphics[existing]) : opts?.layer ?? nextFreeLayer(show.graphics),
    };
    if (!seeds.length) show.graphics[existing] = graphic;
    else {
      // A graphic an audience pick adds records its cue, so a retry after a failed stage fills it
      // (#2683, SavedGraphic.pickSeed).
      show.graphics.push(opts?.pick ? { ...graphic, pickSeed: { cue: seeds[0].id, ...(opts.pick.catalog ? { catalog: opts.pick.catalog } : {}) } } : graphic);
      for (const seed of seeds) show.cues = appendCue(show.cues ?? [], seed);
      cueId = seeds[0].id;
      if (opts?.into !== undefined) landCuesOfGraphicInto(show, seeds, opts.into);
    }
    return true;
  }, false, allowed);
  return { shows, cueId: error ? null : cueId, error };
}

/** A tile's graphic into the pool: a free name, and its place in the set's order of layers. */
function putBasicsGraphic(show: Show, tile: Pick<BasicsTile, 'id' | 'layer'>, template: SpxTemplate, id: string, at: string): SavedGraphic {
  const name = freeName(show.graphics.map((g) => g.name), template.name);
  const graphic: SavedGraphic = {
    id, name, type: template.type, savedAt: at, designAt: at,
    template: name === template.name ? template : { ...template, name },
    layer: basicsLayer(show.graphics, tile.layer),
    basics: { id: tile.id, v: BASICS_VERSION },
  };
  show.graphics.push(graphic);
  return graphic;
}

/**
 * The starter show's graphics into a production whose rundown is empty, a cue on each, in one write
 * (docs/work-specs/basics/start-rules.md S2). A graphic of the set that is there already is used as it is.
 * A rundown that got a cue meanwhile is left alone, and the answer says so; from another tab, that is known
 * once the write lands (`kept`, ./keptWrite.ts).
 */
export function addStarterCues(showId: string, starter: readonly { tile: Pick<BasicsTile, 'id' | 'layer'>; template: SpxTemplate }[]): { shows: Show[]; cueId: string | null; error: string | null } {
  if (canAuthorAccount() && !readEditable().some((s) => s.id === showId && !s.deleted)) return { shows: loadShows(), cueId: null, error: 'That show no longer exists.' };
  const ids = starter.map(() => [uuid(), uuid()]);
  const { shows, error } = patchShowChecked(showId, (show, at) => {
    if (show.cues?.length) return 'The rundown has cues now, so nothing was added.';
    for (const [i, { tile, template }] of starter.entries()) {
      const source = basicsInPool(show.graphics, tile.id) ?? putBasicsGraphic(show, tile, template, ids[i][0], at);
      const added = putNewCue(show, ids[i][1], source.id, undefined, undefined, undefined);
      if (added !== true) return added;
    }
    return starter.length > 0;
    // Rebased: "empty" is decided on the record as it is stored, not on this tab's copy.
  }, true);
  return { shows, cueId: error ? null : ids[0]?.[1] ?? null, error };
}

/**
 * One press on a Basics tile (docs/work-specs/basics/add-rules.md A2), in one write: another cue on the
 * tile's graphic when the show has it, else the graphic from `template` and its first cue. A graphic that
 * is there is not written. `single`: the first cue there is, its scene copies' included, is the answer,
 * and nothing is written. `needs`: the show lacks the graphic and `template` did not come along.
 */
export function addBasicsCue(
  showId: string,
  tile: Pick<BasicsTile, 'id' | 'layer' | 'single'>,
  template: SpxTemplate | null,
  into?: string,
): { shows: Show[]; cueId: string | null; error: string | null; needs?: true } {
  if (canAuthorAccount() && !readEditable().some((s) => s.id === showId && !s.deleted)) return { shows: loadShows(), cueId: null, error: 'That show no longer exists.' };
  const [poolId, newCue] = [uuid(), uuid()];
  let cueId: string | null = null;
  let needs = false;
  const { shows, error } = patchShowChecked(showId, (show, at) => {
    cueId = null;
    needs = false;
    if (tile.single) {
      const ids = new Set(show.graphics.filter((g) => g.basics?.id === tile.id).map((g) => g.id));
      const there = show.cues?.find((c) => isGraphicCue(c) && ids.has(c.sourceId));
      if (there) { cueId = there.id; return false; }
    }
    const held = basicsInPool(show.graphics, tile.id);
    if (!held && !template) { needs = true; return false; }
    const source = held ?? putBasicsGraphic(show, tile, template!, poolId, at);
    const added = putNewCue(show, newCue, source.id, undefined, undefined, into);
    if (added === true) cueId = newCue;
    // Refused by the folder: the answer shows the show as it is, without the graphic.
    else if (!held) show.graphics.pop();
    return added;
  });
  return { shows, cueId: error ? null : cueId, error, ...(needs ? { needs: true } : {}) };
}

/** Several cues of one graphic into the folder held. An All together folder takes one cue of a graphic
 *  (control/serverPlayout.ts `togetherPlan`), so there the rest stay at the end, in no folder. */
function landCuesOfGraphicInto(show: Show, added: readonly ShowCue[], folderId: string): void {
  const folder = show.folders?.find((f) => f.id === folderId);
  const free = !show.cues?.some((c) => c.folderId === folderId && c.sourceId === added[0].sourceId);
  const landing = folder && folderMode(folder) === 'together' ? added.slice(0, free ? 1 : 0) : added;
  if (landing.length) landNewCueInto(show, landing.map((c) => c.id), folderId);
}

/** A saved entry as a new cue: its name, and its values over the graphic's defaults, as Play fills
 *  them. An entry typed before its name followed the typing is named by one letter: it takes the value. */
function entryCue(sourceId: string, template: SpxTemplate, entry: ControlEntry): ShowCue {
  const name = entry.label.trim();
  const typed = name.length === 1 ? template.fields.map((f) => entry.values[f.field]).find((v) => v?.startsWith(name)) : undefined;
  return {
    id: uuid(),
    sourceId,
    label: typed?.trim() || name || template.name,
    values: { ...seedValues(template.fields), ...entry.values },
    entryId: entry.id,
  };
}

/** The saved entries of a production graphic's library record that no cue holds yet: none made from
 *  the entry, and none on that graphic with the same values, which is the entry typed in by hand. */
export function savedEntriesToAdd(show: Pick<Show, 'graphics' | 'cues'>, sourceId: string, library: GraphicDoc[]): ControlEntry[] {
  const graphic = show.graphics.find((g) => g.id === sourceId);
  const entries = graphic ? (resolveSavedGraphicDoc(graphic, library)?.entries ?? []) : [];
  if (!graphic || !entries.length) return [];
  const cues = show.cues ?? [];
  const made = new Set(cues.map((c) => c.entryId));
  // An OBS scene's copy is the same graphic: a cue moved to it still holds the entry.
  const family = (g: SavedGraphic) => g.sceneCopyOf ?? g.id;
  const sources = new Set(show.graphics.filter((g) => family(g) === family(graphic)).map((g) => g.id));
  const { fields } = graphic.template;
  const defaults = seedValues(fields);
  const key = (values: Record<string, string>) => JSON.stringify(fields.map((f) => values[f.field] ?? defaults[f.field]));
  const held = new Set(cues.filter((c) => sources.has(c.sourceId)).map((c) => key(c.values)));
  return entries.filter((e) => !made.has(e.id) && !held.has(key(e.values)));
}

/** The way in for a graphic that was in the production before its entries came with it (#783):
 *  `savedEntriesToAdd` as cues at the end, or last in the folder held. */
export function addSavedEntryCues(showId: string, sourceId: string, into?: string): { shows: Show[]; cueIds: string[]; error: string | null } {
  let cueIds: string[] = [];
  const library = loadGraphics();
  const { shows, error } = patchShowChecked(showId, (show) => {
    const graphic = show.graphics.find((g) => g.id === sourceId);
    const added = graphic ? savedEntriesToAdd(show, sourceId, library).map((entry) => entryCue(sourceId, graphic.template, entry)) : [];
    if (!added.length) return false;
    const refused = into === undefined ? null : newCueIntoRefusal(show, added[0], into);
    if (refused) return refused;
    for (const cue of added) show.cues = appendCue(show.cues ?? [], cue);
    cueIds = added.map((c) => c.id);
    if (into !== undefined) landCuesOfGraphicInto(show, added, into);
    return true;
  });
  return { shows, cueIds, error };
}

export function removeShowGraphic(showId: string, graphicId: string): Show[] {
  return removeShowGraphicChecked(showId, graphicId).shows;
}

export function removeShowGraphicChecked(showId: string, graphicId: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, show => {
    if (!show.graphics.some(g => g.id === graphicId)) return false;
    show.graphics = show.graphics.filter((g) => g.id !== graphicId);
    // Cues over a removed pool graphic have nothing left to drive — they go with it.
    if (show.cues?.length) show.cues = show.cues.filter((c) => c.sourceId !== graphicId);
    pruneShowFolders(show);
    return true;
  });
}

// ── Cues (docs/CLOUD_PLAYOUT.md §2) ──────────────────────────────────────────

/** A folder is never empty, and no cue names a folder that is gone (./showFolders.ts): what every
 *  write that removes cues runs in the same write. Nothing is reordered. */
function pruneShowFolders(show: Show): void {
  if (!show.folders && !show.cues?.some((c) => c.folderId)) return;
  keepAlsoInScenes(show);
  const pruned = pruneFolders(show.cues ?? [], show.folders);
  if (!pruned.changed) return;
  show.cues = [...pruned.cues];
  if (pruned.folders.length) show.folders = [...pruned.folders];
  else delete show.folders;
}

/** The mutator envelope, once: resolve the LIVE (non-tombstoned) record, run the mutation,
 *  stamp + persist only when it reports a change, return the visible list. Hand-rolling this
 *  per mutator is how four of the first five cue mutators forgot the tombstone guard. */
/**
 * One write against one show, stamped with ONE timestamp.
 *
 * The mutator receives that timestamp because a stamp of its own would be a DIFFERENT
 * millisecond: `setShowOutputSlug` set `publishedAt = nowIso()` here and the write below then
 * set `updatedAt = nowIso()` again, so a clock tick between two adjacent statements left
 * `updatedAt > publishedAt` — and the production page reads exactly that comparison as "the
 * production changed after the last publish". Publishing could therefore tell the operator to
 * publish again, immediately, about a change nobody made. Rare enough to pass in isolation
 * almost always, which is how it survived until a loaded suite hit the boundary.
 */
function patchShow(showId: string, mutate: (show: Show, at: string) => boolean): Show[] {
  return patchShowChecked(showId, mutate).shows;
}

/** Fresh whole-record write; an async upload cannot overwrite another tab's sound changes. */
export function setGraphicSounds(showId: string, graphicId: string, sounds: ProductionSounds, expected: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, show => {
    const graphic = show.graphics.find(g => g.id === graphicId);
    if (!graphic) return 'This visual was removed.';
    if (JSON.stringify(graphic.soundConfig ?? null) !== expected) return 'Sounds changed elsewhere. Choose the trigger again.';
    graphic.soundConfig = sounds;
    return true;
  });
}

/** One edit of the pages of buttons (./dashboardEdit.ts), made on the newest saved ones. `step`: what it found and
 *  made, for Undo; null where nothing was changed. */
export function editDashboardPages(showId: string, edit: PagesEdit): { shows: Show[]; error: string | null; step: PagesStep | null } {
  let step: PagesStep | null = null;
  const { shows, error } = patchShowChecked(showId, (show) => {
    const was = show.dashboardPages ?? [];
    const now = edit(was);
    if (!now) return DASHBOARD_CHANGED;
    if (JSON.stringify(now) === JSON.stringify(was)) return false;
    step = { was: structuredClone(was), now: structuredClone(now) };
    setPages(show, now);
    return true;
  });
  return { shows, error, step: error ? null : step };
}
const setPages = (show: Show, pages: Show['dashboardPages']) => {
  if (pages?.length) show.dashboardPages = pages;
  else delete show.dashboardPages;
};

/**
 * NEW BUTTON (docs/work-specs/dashboard-pages/new-button-rules.md N2, N3): the cues `make` is of, marked *Only when pressed*,
 * in the folder *Buttons*, and what `place` makes of them on the pages, all in one write or none. `loose`: the folder could
 * not hold them, so they stand in none.
 */
export function makeCueButtons(showId: string, make: NewCue, place: (cueIds: readonly string[]) => PagesEdit): { shows: Show[]; error: string | null; step: MadeStep | null; loose: boolean } {
  const ids = make.kind === 'items' ? make.items.map(() => uuid()) : [uuid()];
  const refusal = make.kind === 'ograf' ? ografManifestRefusal(make.graphic.manifest) : null;
  if (refusal) return { shows: loadShows(), error: refusal, step: null, loose: false };
  const ograf = make.kind === 'ograf' ? ografCue(make.graphic, uuid(), ids[0]) : null;
  const first = ograf && readEditable().find((s) => s.id === showId && !s.deleted);
  const planned = ograf && first ? ograf.plan(first) : null;
  let step: MadeStep | null = null;
  let loose = false;
  const { shows, error } = patchShowChecked(showId, (show) => {
    const items = new Set(show.playoutItems?.map((i) => i.id));
    if (make.kind === 'graphic') {
      const added = putNewCue(show, ids[0], make.sourceId, undefined, undefined, undefined);
      if (added !== true) return added || 'This graphic was removed.';
    } else if (make.kind === 'control') {
      show.cues = appendCue(show.cues ?? [], { id: ids[0], sourceId: '', source: 'control', label: make.label, values: {}, control: structuredClone(make.control) });
    } else if (make.kind === 'items') {
      make.items.forEach((item, i) => { show.cues = appendCue(show.cues ?? [], pickedCue(playoutItemEntry(show, item, make.output), ids[i])); });
    } else ograf!.land(show, planned!);
    for (const cue of show.cues ?? []) if (ids.includes(cue.id)) cue.onlyPressed = true;
    if (!show.folders?.some((f) => f.id === BUTTONS_FOLDER)) show.folders = [...(show.folders ?? []), { id: BUTTONS_FOLDER, name: 'Buttons', mode: 'manual', empty: true }];
    loose = placeRefusal(show, { cueIds: ids }, { into: BUTTONS_FOLDER }) !== null;
    if (!loose) landNewCueInto(show, ids, BUTTONS_FOLDER);
    const was = show.dashboardPages ?? [];
    const now = place(ids)(was);
    if (!now) return DASHBOARD_CHANGED;
    step = { was: structuredClone(was), now: structuredClone(now), made: { cues: ids, items: (show.playoutItems ?? []).filter((i) => !items.has(i.id)).map((i) => i.id) } };
    setPages(show, now);
    return true;
  }, false, undefined, planned ? typedBytes(planned.typed) : undefined, undefined, undefined, undefined, make.kind === 'control' ? new Map([[ids[0], JSON.stringify(make.control)]]) : undefined);
  return { shows, error, step: error ? null : step, loose };
}

/**
 * Take one step of Arrange back on the newest show, and with it the cues it made (N5): those that are on air (`held` says
 * why) or that something else uses stay, and are named in `stays`. The step it answers with puts all of it back.
 */
export function takeBackDashboard(showId: string, last: MadeStep, held: (cueId: string) => string | null): { shows: Show[]; error: string | null; step: MadeStep | null; lost: boolean; stays: CueStays[]; loose: boolean } {
  let step: MadeStep | null = null;
  let loose = false;
  let stays: CueStays[] = [];
  const { made } = last;
  const { edit, lost } = takeBack(last);
  const saved = loadShows().find((s) => s.id === showId);
  const back = saved && made ? comingBack(saved, made).map(({ cue }) => cue) : [];
  const allowed = <T>(of: (cue: ShowCue) => unknown, as: (value: unknown) => T) => new Map(back.filter((c) => of(c) !== undefined).map((c) => [c.id, as(of(c))] as const));
  const { shows, error } = patchShowChecked(showId, (show) => {
    const was = show.dashboardPages ?? [];
    const now = edit(was);
    if (!now) return DASHBOARD_CHANGED;
    setPages(show, now);
    let after: MadeCues | undefined = made;
    if (made?.gone) {
      const done = putBackMade(show, made);
      if (done.refused) return done.refused;
      ({ loose } = done);
      after = { cues: made.cues, items: made.items };
      show.cues = [...settleFolders(show.cues ?? [], show.folders).cues];
      pruneShowFolders(show);
    } else if (made) {
      const out = takeOutMade(show, made, held);
      ({ stays } = out);
      after = { ...made, gone: out.gone };
      pruneShowFolders(show);
    }
    step = { was: structuredClone(was), now: structuredClone(now), ...(after ? { made: after } : {}) };
    return !!after || JSON.stringify(now) !== JSON.stringify(was);
  }, false, { cues: allowed((c) => c.selection, (v) => JSON.stringify(v)) }, allowed((c) => c.typed, (v): string | null => JSON.stringify(v)), undefined, undefined, undefined, allowed((c) => c.control, (v) => JSON.stringify(v)));
  return { shows, error, step: error ? null : step, lost: lost(), stays, loose };
}
/** Add the dashboard to a production, or turn it off for everybody. Its pages stay either way. */
export function setDashboard(showId: string, on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!!show.dashboard === on) return false;
    if (on) show.dashboard = true;
    else delete show.dashboard;
    return true;
  });
}
export const DASHBOARD_CHANGED = 'The dashboard changed on another screen. Nothing was changed.';

// ── Place and size (docs/work-specs/playout-adjustments/spec.md, phase 1) ─────────────────────
// Every write of an `adjust` record goes through these three doors and `readAdjust`, so a record a
// later build wrote is refused here with one wording. None of them touches air: the next Take or
// Update carries the result (control/cueAdjust.ts).

/** Write the graphic's default place and size: `patch` over its record, or remove it (null). */
export function setGraphicAdjust(showId: string, graphicId: string, patch: AdjustPatch | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const graphic = show.graphics.find((g) => g.id === graphicId);
    if (!graphic) return 'This graphic is no longer in the production.';
    return writeAdjust(graphic, patch);
  });
}

/** Write a cue's own exception: `patch` over its record, or remove it (null), which reveals the
 *  graphic's default. */
export function setCueAdjust(showId: string, cueId: string, patch: AdjustPatch | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!isGraphicCue(cue)) return 'This cue is no longer in the production.';
    return writeAdjust(cue, patch);
  });
}

/** Make a cue's exception its graphic's default, in ONE write: the members the cue sets move onto
 *  the graphic's record and leave the cue's. The other cues' own exceptions stay. */
export function promoteCueAdjust(showId: string, cueId: string, row?: AdjustRow): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    const graphic = cue && show.graphics.find((g) => g.id === cue.sourceId);
    if (!cue || !graphic) return 'This cue is no longer in the production.';
    const members = promotedMembers(graphic.adjust, cue.adjust, row);
    if (typeof members === 'string') return members;
    if (!members) return false;
    const moved = writeAdjust(graphic, members);
    if (typeof moved === 'string') return moved;
    if (row) writeAdjust(cue, rowClearPatch(cue.adjust, row));
    else delete cue.adjust;
    return true;
  });
}

/** Stop one row of a cue's exception (issue #3442): its place and size, or its type and colour, go
 *  back to the graphic's default; the other row stays the cue's. */
export function clearCueAdjustRow(showId: string, cueId: string, row: AdjustRow): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!isGraphicCue(cue)) return 'This cue is no longer in the production.';
    return writeAdjust(cue, rowClearPatch(cue.adjust, row));
  });
}

/**
 * A STEP from the record as it stands when the write runs, never from a render's copy: three quick
 * presses of ← are 3 px, however the renders keep up. `step` adds to the folded value (the cue's,
 * else the graphic's, else identity) and the sum is written at `scope`; `patch` rides along.
 */
export function stepAdjust(
  showId: string,
  cueId: string,
  scope: 'cue' | 'graphic',
  step: { x?: number; y?: number; scale?: number },
  patch: AdjustPatch = {},
  range?: NudgeRange,
): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    const graphic = cue && show.graphics.find((g) => g.id === cue.sourceId);
    if (!cue || !graphic) return 'This cue is no longer in the production.';
    return writeAdjust(scope === 'cue' ? cue : graphic, stepPatch(graphic.adjust, cue.adjust, step, patch, range));
  });
}

function writeAdjust(target: { adjust?: unknown }, patch: AdjustPatch | null): boolean | string {
  if (patch === null) {
    if (readAdjust(target.adjust).status === 'read-only') return ADJUST_READ_ONLY;
    if (target.adjust === undefined) return false;
    delete target.adjust;
    return true;
  }
  const next = patchAdjust(target.adjust, patch);
  if (typeof next === 'string') return next;
  if (JSON.stringify(next ?? null) === JSON.stringify(target.adjust ?? null)) return false;
  if (next) target.adjust = next as unknown as AdjustRecord;
  else delete target.adjust;
  return true;
}

/**
 * A PUBLISH RECORDS ITS STOPPED SHEET READERS (data-sources C6), in the write before it. A
 * published graphic that this publish takes its own Sheet reader from (the payload the caller saw
 * published, `publishedReaders`, has it and the copy no longer does) joins `ownReaderStops`: the
 * output keeps an on-air graphic's old frame, reader included, until it is cleared, so no browser
 * may bind its fields before then.
 *
 * This was the second half of the publish's copy refresh. The first half, copying newer library
 * designs into the copies, is gone: the production's copy is the only truth (live-publishing W2,
 * designs/G1.md section 1), and a library design arrives only through Update.
 */
export function recordOwnReaderStops(
  showId: string,
  publishedReaders: ReadonlySet<string> = new Set(),
): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, show => {
    if (!show.hostedSlug) return false;
    const dropped = show.graphics.filter((g) => publishedReaders.has(g.name) && !hasLiveData(g.template.js ?? '')).map((g) => g.name);
    const stops = [...new Set([...(show.ownReaderStops ?? []), ...dropped])];
    if (stops.length <= (show.ownReaderStops ?? []).length) return false;
    show.ownReaderStops = stops;
    return true;
  });
}

/** The fields a copy has, that `next` lacks, and that a cue of this graphic holds a value for or a
 *  binding names: what an Update would stop showing. Their labels, in the copy's order. */
export function droppedFields(show: Pick<Show, 'cues' | 'bindings'>, graphic: SavedGraphic, next: SpxTemplate): string[] {
  const kept = new Set((next.fields ?? []).map((f) => f.field));
  const cues = (show.cues ?? []).filter((c) => isGraphicCue(c) && c.sourceId === graphic.id);
  const bound = show.bindings?.[graphic.name] ?? {};
  return (graphic.template.fields ?? [])
    .filter((f) => !kept.has(f.field) && (f.field in bound || cues.some((c) => (c.values?.[f.field] ?? '') !== '')))
    .map((f) => f.title || f.field);
}

/**
 * THE SEND-TIME SETTLE on a stored production (live-publishing G1 section 3): its copies settled
 * against `base`, the server's copies of the same production (model/copySettle.ts). A write outside
 * the undo history, made only when a copy changes. Answers whether one did.
 */
export function settleShowCopies(showId: string, base: readonly SavedGraphic[]): { shows: Show[]; error: string | null; changed: boolean } {
  let changed = false;
  const result = patchShowChecked(showId, (show, at) => {
    const settled = settleGraphics(show.graphics, base, at);
    if (!settled.changed) return false;
    show.graphics = settled.graphics;
    changed = true;
    return true;
  });
  return { ...result, changed };
}

/**
 * ADOPTION's write (live-publishing O5, designs/G1.md section 5; the plan is control/copyAdoption.ts):
 * each planned copy, still unstamped and still at the `savedAt` the plan read, takes its planned
 * design members and is stamped. The pool name stays the template's name. Outside the undo
 * history; a write only when a copy changes.
 */
export function adoptShowCopies(
  showId: string,
  plan: Readonly<Record<string, { template: SpxTemplate; savedAt: string; graphicId?: string }>>,
  read: Readonly<Record<string, string>>,
): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    let changed = false;
    show.graphics = show.graphics.map((g) => {
      const design = plan[g.id];
      if (!design || (g.designAt !== undefined && g.designAt === g.savedAt) || g.savedAt !== read[g.id]) return g;
      changed = true;
      const next: SavedGraphic = { ...g, template: { ...design.template, name: g.name }, savedAt: design.savedAt, designAt: design.savedAt };
      if (design.graphicId === undefined) delete next.graphicId;
      else next.graphicId = design.graphicId;
      return next;
    });
    return changed;
  });
}

/**
 * UPDATE (live-publishing O4, designs/G1.md section 2): a copy takes its library record's newer
 * design. Only the design members change (`template`, `savedAt` = the record's edit time,
 * `designAt` the same); the id, pool name (the template's own name is set to it), layer, place in
 * the pool, sounds, adjustments and link stay, and no cue is touched. Refused when the copy is no
 * longer the one the caller saw (`expectedSavedAt`), so a teammate's change is never written over.
 */
export function updateCopyFromLibrary(
  showId: string,
  graphicId: string,
  design: { template: SpxTemplate; updatedAt: string },
  expectedSavedAt: string,
): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const graphic = show.graphics.find((g) => g.id === graphicId);
    if (!graphic) return 'This graphic is no longer in the production.';
    if (graphic.savedAt !== expectedSavedAt) return 'The graphic changed elsewhere. Look again before you update.';
    graphic.template = { ...design.template, name: graphic.name };
    graphic.savedAt = design.updatedAt;
    graphic.designAt = design.updatedAt;
    return true;
  });
}

/**
 * The production's copy of a graphic with its script replaced: the own-reader migration of
 * data-sources C6 (control/liveData.ts `ownReaderRemoval`). Refused when the copy no longer holds
 * the script the caller read, so a teammate's change is never written over.
 */
export function setGraphicCopyScript(showId: string, graphicId: string, from: string, to: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show, at) => {
    const graphic = show.graphics.find((g) => g.id === graphicId);
    if (!graphic) return 'This graphic is no longer in the production.';
    if (graphic.template.js !== from) return 'The graphic changed elsewhere. Open Connect data… again.';
    if (from === to) return false;
    graphic.template = { ...graphic.template, js: to };
    // A changed design: the monitors rebuild on it (ProgramStage's pool signature).
    graphic.savedAt = at;
    graphic.designAt = at;
    return true;
  });
}

/** The cues each open production page has on air, by production id (obs-scenes OS1b C10): a write
 *  never moves one of them to an OBS scene's copy. The page that holds air sets its reader; none is
 *  the empty answer. */
const sceneAirCues = new Map<string, () => ReadonlySet<string>>();
export function setSceneAirCues(showId: string, read: (() => ReadonlySet<string>) | null): void {
  if (read) sceneAirCues.set(showId, read);
  else sceneAirCues.delete(showId);
}

/** The separation's ties to this build (OS1b C4, C10, C11): a copy's layer free among the
 *  graphics and the server's templates, as a new template's is, and the refusal rule over the cues
 *  the record's open page has on air, read only when a cue would move. */
function separationDeps(show: Show): { freeLayer: (graphics: Show['graphics']) => number; guard: SceneCopyGuard } {
  let air: ReadonlySet<string> | null = null;
  return {
    freeLayer: sceneCopyLayer(show),
    guard: (cue) => {
      air ??= sceneAirCues.get(show.id)?.() ?? new Set();
      return sceneCopyRefusal(cue, air.has(cue.id));
    },
  };
}

/** OS1b C2 to C12 (docs/work-specs/obs-scenes/spec.md), run by the write envelope after a write's
 *  own change on each record it changes, so the local and the rebased pass separate to the same
 *  ids: every pool graphic in one OBS scene at most. With the switch off it changes nothing.
 *  Answers the sentence of a refused write (C10, C11). */
function separateAfterWrite(show: Show, before: SceneSnapshot): string | null {
  pruneAlsoIn(show);
  const separated = separateSceneGraphics(show, before, separationDeps(show));
  return typeof separated === 'string' ? separated : null;
}

/** C2 on a team production's merged document (backend/teamProductions.ts): two teammates can each
 *  put a cue of one graphic in a different scene, and the merge joins them. Separated against the
 *  teammate's saved document, as a write against the record before it. A held cue stays as it
 *  is (nobody pressed anything to refuse) and is moved by the next write once it is free. */
export function separateMergedScenes(doc: Show, base: Show): Show {
  const next = structuredClone(doc);
  return separateSceneGraphics(next, sceneSnapshot(base), { ...separationDeps(next), leaveHeld: true }) === true ? next : doc;
}

/** What became of an edit to one production: every production as it leaves them, copied when `shows` is
 *  first read, and `edited`, the one it was made to, as `shows` has it. */
export interface EditAnswer { readonly shows: Show[]; readonly error: string | null; readonly edited?: Show }

/** `patchShow`, answering too whether the write was refused on the spot (a full store, or a
 *  refusal string from `mutate`): what a folder write that tells the operator anything reports,
 *  with `commitDurableWrites` after it.
 *
 *  REBASED, for a write whose RULE reads the rest of the record: a binding on a field prepared
 *  messages use, and a message prepared onto a bound field (`preparedMessageField`). The mutation
 *  runs on this tab's copy, as every write does, and again on the record the database holds when
 *  the write lands (`rebasedDurableSet`), so a tab that has not yet heard of another tab's prepare
 *  or binding neither passes the rule on its old copy nor writes that copy back. `mutate` must then
 *  give the same answer for the same record (no fresh ids inside it). A team production is not in
 *  this database and keeps the ordinary write; its merge keeps the rule (teamShowMerge.ts). */
function patchShowChecked(
  showId: string,
  mutate: (show: Show, at: string) => boolean | string,
  /** 'crossed': an ordinary write, made again only where another window has stored the production since. */
  rebased: boolean | 'crossed' = false,
  /** The selection writer's allowance (productionData `SelectionWrite`); every other write has none. */
  write?: SelectionWrite,
  /** The typed writer's allowance (`setCueTyped`): cue id to the envelope bytes it writes. */
  typedWrite?: ReadonlyMap<string, string | null>,
  draft?: { cueId: string; before: string },
  draftOptions?: CueDraftWriteOptions,
  draftText?: { submitted: CueFields; apply: (fields: CueFields) => (show: Show, at: string) => boolean | string },
  /** The control writer's allowance (`addOscCue`, `setCueControl`): cue id to the message bytes it
   *  writes (./controlCue.ts `controlFrozen`). */
  controlWrite?: ReadonlyMap<string, string>,
): EditAnswer {
  // Only this production is copied to edit it.
  const show = editable(showId), others = editableAsNow();
  // The answer names every production, and most callers want only the error: the others are copied
  // when it is first asked for, as they were when this edit was made.
  const answer = (error: string | null): EditAnswer => {
    let shows: Show[] | undefined;
    const own = { get shows() { return shows ??= others().filter((s) => !s.deleted).map((s) => (show && s.id === showId ? show : s)).filter((s) => !s.deleted); }, error };
    // Not enumerable: an answer made from this one (`{ ...result, shows }`) names other productions.
    return Object.defineProperty(own, 'edited', { value: show?.deleted ? undefined : show });
  };
  if (!canAuthorAccount()) return answer('Account editing is paused. Sign in again; pending work is preserved.');
  if (!show) return answer(null);
  if (draftOptions?.commit && (show.teamId || teamShowIds().has(showId) || !isDurableStoreActive())) {
    return answer(RUNDOWN_CHANGED);
  }
  if (draft && cueTextKey(show, draft.cueId) !== draft.before) return answer(RUNDOWN_CHANGED);
  const at = nowIso(), from = show.updatedAt;
  const scenes = sceneSnapshot(show);
  const kept = selectionKeep(show);
  const control = controlKeep(show);
  const typed = typedKeep(show);
  const result = mutate(show, at);
  if (typeof result === 'string') return answer(result);
  if (!result) return answer(null);
  // The mutation ran on this read only: refused, the stored productions are read again.
  const frozen = separateAfterWrite(show, scenes) ?? selectionFrozen(kept, show, undefined, write) ?? typedFrozen(typed, show, undefined, typedWrite) ?? controlFrozen(control, show, undefined, controlWrite);
  if (frozen) return { shows: loadShows(), error: frozen };
  show.updatedAt = at;
  scrubAudienceCues(show); // W11: this tab's copy too, before the rebased pass decides the stored one
  if (!rebased || show.teamId || teamShowIds().has(showId)) {
    const edited = draft && show.cues?.find(cue => cue.id === draft.cueId);
    return answer(saveOne(show, draft && edited ? { showId, text: { ...draft, after: cueFieldsKey(edited) } } : undefined));
  }
  const mutateOptimistic = mutate, crossed = rebased === 'crossed';
  // Taken before the write below is held, so it still knows the list this edit was made from.
  const stored = heldReader(SHOWS_KEY), edited = crossed ? null : storedCopy(show);
  const again = (current: DurableValue | null, previousCommit?: DraftCommit): { value: DurableValue } | { refused: string } => {
    const raw = stored<Show[]>(current ?? '[]');
    if (!Array.isArray(raw)) return { refused: 'The stored productions could not be read safely.' };
    const fresh = shapeOne(raw, (s) => s.id === showId && !s.deleted);
    if (!fresh) return { refused: 'This production was removed in another tab.' };
    // Another tab stored this very edit from this page's closing note (./closingSaves.ts), and the page
    // went on after all: made again, a cue it adds would be there twice (#5032).
    if (edited && !draft && sameStored(fresh, edited)) return { value: current! };
    const confirmed = draftOptions?.expectedPredecessor;
    const expected = confirmed !== undefined
      ? previousCommit?.revision === confirmed ? cueFieldsKey(previousCommit.text) : null
      : draftOptions?.committedPredecessor ? draftOptions.committedPredecessor() : draft?.before;
    if (draft && (expected === null || cueTextKey(fresh, draft.cueId) !== expected)) return { refused: RUNDOWN_CHANGED };
    const mutate = draftText && previousCommit && cueFieldsKey(previousCommit.text) === expected
      ? draftText.apply(followCueCommit(draftText.submitted, previousCommit.submitted, previousCommit.text))
      : mutateOptimistic;
    const refusal = storedPatch(mutate, write, typedWrite, controlWrite)(fresh, at, from);
    if (refusal) return { refused: refusal };
    return { value: writeHeld(SHOWS_KEY, raw) };
  };
  if (crossed) return answer(storePersonal(() => withPersonal(show), again));
  rebasedDurableSet(SHOWS_KEY, withPersonal(show), again, {
    validateStored: !!draftOptions?.committedPredecessor,
    cueCommit: draft && draftOptions?.commit && draftText ? {
      showId, cueId: draft.cueId, id: draftOptions.commit, submitted: draftText.submitted,
      text: bytes => {
        const cue = stored.find<Show>(bytes, record => record.id === showId)?.cues?.find(item => item.id === draft.cueId);
        return cue && { label: cue.label, note: cue.note ?? null, values: cue.values };
      },
    } : undefined,
  });
  notifyDataChanged();
  return answer(null);
}

/**
 * When an edit made at `edited`, on the version of `from`, is dated as it is stored on the version of
 * `stored`. The sync tells versions apart by their time, so two contents may never share one: the edit
 * is later than the version it is stored on, or the sync would leave it out of the account or put that
 * version back over it. Where another tab saved meanwhile it is also later than the edit as this tab
 * shows it, which lacks that save and may already be on its way to the account.
 */
export function editTime(edited: string, stored: string, from: string): string {
  const taken = Math.max(Date.parse(stored) || 0, stored === from ? 0 : Date.parse(edited));
  return taken >= Date.parse(edited) ? new Date(taken + 1).toISOString() : edited;
}

/** Apply the same checked mutation on a stored show for a rebase or a recovery. */
function storedPatch(
  mutate: (show: Show, at: string) => boolean | string,
  write?: SelectionWrite,
  typedWrite?: ReadonlyMap<string, string | null>,
  controlWrite?: ReadonlyMap<string, string>,
) {
  return (fresh: Show, edited: string, from = fresh.updatedAt): string | null => {
    const at = editTime(edited, fresh.updatedAt, from);
    const scenesFresh = sceneSnapshot(fresh);
    const keptFresh = selectionKeep(fresh);
    const controlFresh = controlKeep(fresh);
    const typedFresh = typedKeep(fresh);
    const again = mutate(fresh, at);
    if (typeof again === 'string') return again;
    if (!again) return null;
    const separatedFresh = separateAfterWrite(fresh, scenesFresh);
    if (separatedFresh) return separatedFresh;
    scrubAudienceCues(fresh); // W11 uses the stored rule, including after a cross-tab change.
    const frozenFresh = selectionFrozen(keptFresh, fresh, undefined, write) ?? typedFrozen(typedFresh, fresh, undefined, typedWrite) ?? controlFrozen(controlFresh, fresh, undefined, controlWrite);
    if (frozenFresh) return frozenFresh;
    fresh.updatedAt = at;
    return null;
  };
}

/** The playout item a cue drives, when it is that kind of cue. */
export function playoutItemOf(show: Pick<Show, 'playoutItems'>, cue: Pick<ShowCue, 'sourceId' | 'source'>): PlayoutItem | null {
  if (!isServerCue(cue)) return null;
  const item = show.playoutItems?.find((i) => i.id === cue.sourceId);
  return item && sourceMatches(cue, item) ? item : null;
}

export function productionPlayoutSystem(
  show: Pick<Show, 'outputSetup' | 'cues' | 'playoutItems'>,
  legacyActivity: boolean,
  accountDefault: boolean | null,
) {
  let serverCues = false;
  let vmixCues = false;
  for (const cue of show.cues ?? []) {
    if (!isServerCue(cue)) continue;
    const adapter = playoutItemOf(show, cue)?.adapter;
    // An OBS or OGraf cue plays beside either server and says nothing about which one this
    // production uses; nor does an OGraf cue whose item is gone.
    if (adapter === 'obs' || adapter === 'ograf' || isOgrafCue(cue)) continue;
    if (adapter === 'vmix') vmixCues = true;
    else {
      serverCues = true;
      break;
    }
  }
  return playoutSystem({ setup: show.outputSetup, serverCues, vmixCues, legacyActivity, accountDefault });
}

/** A playout template's fields as cue values: every field at its default. */
function seedPlayoutValues(item: PlayoutItem): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of item.fields ?? []) values[f.field] = f.value;
  return values;
}

/** What a new cue starts with, over its source's defaults. */
interface CueSeed { label?: string; values?: Record<string, string>; note?: string; playback?: CuePlayback; auto?: CueAuto; onlyPressed?: true; askFirst?: true; accentColor?: string; stagedFrom?: MessageReceipt }

/** Append a cue for a pool graphic - or for a playout item, which the same id space names.
 *  `seed` prefills label/values (e.g. from a ControlEntry - a starting point only; the cue owns
 *  its values from here on). An append never lands in a folder. `after` puts it right after that
 *  cue instead, in that cue's folder: where Duplicate puts its copy (docs/CLIP_PLAYBACK_PLAN.md §7).
 *  `into` puts it last in that folder, the one held (#3398), or refuses it as a drop there would be. */
export function addShowCue(
  showId: string,
  sourceId: string,
  seed?: CueSeed,
  after?: string,
  into?: string,
): { shows: Show[]; cueId: string | null; error: string | null } {
  let cueId: string | null = null;
  const id = uuid();
  // A prepared message checks the binding rule against the stored record too (rebased).
  const { shows, error } = patchShowChecked(showId, (show) => {
    const added = putNewCue(show, id, sourceId, seed, after, into);
    if (added === true) cueId = id;
    return added;
  }, Boolean(seed?.stagedFrom));
  return { shows, cueId, error };
}

/** addShowCue for several cues of one source, all in one save or none. With a save per cue, a library
 *  stored as text was held in memory whole once per cue until the last one was made (#5011). */
export function addShowCues(showId: string, sourceId: string, seeds: Pick<CueSeed, 'label' | 'values'>[], into?: string): { shows: Show[]; error: string | null } {
  const ids = seeds.map(() => uuid());
  return patchShowChecked(showId, (show) => {
    let changed = false;
    for (const [i, seed] of seeds.entries()) {
      const added = putNewCue(show, ids[i], sourceId, seed, undefined, into);
      if (typeof added === 'string') return added;
      changed ||= added;
    }
    return changed;
  });
}

/** Put one new cue in `show`: whether it did, or why it may not. */
function putNewCue(show: Show, id: string, sourceId: string, seed: CueSeed | undefined, after: string | undefined, into: string | undefined): boolean | string {
  // There already: another tab stored it from this page's closing note, with later edits too (#5032).
  if (show.cues?.some((cue) => cue.id === id)) return false;
  const source = show.graphics.find((g) => g.id === sourceId);
  const item = source ? null : (show.playoutItems?.find((i) => i.id === sourceId) ?? null);
  // A prepare whose graphic went in another tab is refused, so nothing is marked used.
  if (!source && !item) return seed?.stagedFrom ? 'This graphic was removed.' : false;
  const refused = source && boundMessageField(show, source, seed?.stagedFrom);
  if (refused) return refused;
  const cue: ShowCue = {
    id,
    sourceId,
    ...(item ? { source: cueSourceOf(item) } : {}),
    label: seed?.label?.trim() || (source ? source.name : item!.name),
    values: { ...(source ? seedValues(source.template.fields) : seedPlayoutValues(item!)), ...(seed?.values ?? {}) },
    ...(seed?.note ? { note: seed.note } : {}),
    ...(accentColor(seed?.accentColor) ? { accentColor: accentColor(seed?.accentColor) } : {}),
    // A duplicated server cue plays its clip the same way: the copy is of the cue, settings too.
    ...(item && seed?.playback && Object.keys(seed.playback).length ? { playback: { ...seed.playback } } : {}),
    // A duplicated timed graphic cue keeps its timing, as a copied one does (model/cueClipboard.ts).
    ...(!item && seed?.auto ? { auto: { ...seed.auto } } : {}),
    ...(seed ? { ...onlyPressedMember(seed), ...askFirstMember(seed) } : {}),
    ...(!item && seed?.stagedFrom ? { stagedFrom: { ...seed.stagedFrom, fields: [...seed.stagedFrom.fields] } } : {}),
  };
  const intoRefused = into === undefined ? null : newCueIntoRefusal(show, cue, into);
  if (intoRefused) return intoRefused;
  // After `after`, in its folder, so the folder's run goes on through the copy; else at the end.
  show.cues = after === undefined || into !== undefined ? appendCue(show.cues ?? [], cue) : insertAfter(show.cues ?? [], after, cue);
  if (into !== undefined) landNewCueInto(show, [id], into);
  return true;
}

/** Append a control cue holding `control`: no graphic and no server item. `after` puts it right
 *  after that cue, in that cue's folder, as addShowCue does; `into` last in that folder (#3394). */
function addControlCue(showId: string, label: string, control: ControlRecord, after?: string, into?: string): { shows: Show[]; cueId: string | null; error: string | null } {
  const id = uuid();
  let cueId: string | null = null;
  const { shows, error } = patchShowChecked(showId, (show) => {
    const cue: ShowCue = { id, sourceId: '', source: 'control', label, values: {}, control: structuredClone(control) };
    const refused = into === undefined ? null : newCueIntoRefusal(show, cue, into);
    if (refused) return refused;
    // The cue of a button that was made last is still the selected one: this one is not for a button.
    const beside = show.cues?.find((c) => c.id === after)?.folderId === BUTTONS_FOLDER ? undefined : after;
    show.cues = beside === undefined ? appendCue(show.cues ?? [], cue) : insertAfter(show.cues ?? [], beside, cue);
    if (into !== undefined) landNewCueInto(show, [id], into);
    cueId = id;
    return true;
  }, false, undefined, undefined, undefined, undefined, undefined, new Map([[id, JSON.stringify(control)]]));
  return { shows, cueId: error ? null : cueId, error };
}

/** What a new cue of each device starts as: its name and its message, from the show it goes to. */
export const newControl: Record<'osc' | 'http' | 'midi' | 'companion' | 'obsScene', (show?: Pick<Show, 'oscDestinations' | 'cues'>) => { label: string; control: ControlRecord }> = {
  osc: (show) => ({ label: 'OSC cue', control: emptyOscControl(show?.oscDestinations?.[0]?.id ?? '') }),
  http: () => ({ label: 'HTTP cue', control: emptyHttpControl() }),
  midi: () => ({ label: 'MIDI cue', control: emptyMidiControl() }),
  companion: (show) => {
    const addresses = (show?.cues ?? []).flatMap((c) => {
      const control = shownControl(c.control);
      return control?.kind === 'companion' ? [control.address] : [];
    });
    return { label: 'Companion cue', control: emptyCompanionControl(addresses[addresses.length - 1]) };
  },
  obsScene: (show) => {
    const transitions = (show?.cues ?? []).flatMap((c) => {
      const control = shownControl(c.control);
      return control?.kind === 'obs-scene' ? [control.transition] : [];
    });
    return { label: 'OBS scene change', control: emptyObsSceneControl(transitions[transitions.length - 1]) };
  },
};

/** Append an OSC cue (docs/work-specs/osc-control-cues/spec.md D2), sending to `destinationId`
 *  ('' while the production has none). */
export function addOscCue(showId: string, destinationId: string, after?: string, into?: string): { shows: Show[]; cueId: string | null; error: string | null } {
  return addControlCue(showId, 'OSC cue', emptyOscControl(destinationId), after, into);
}

/** Append an HTTP cue (issue #3151): one request through NoaCG Bridge. */
export function addHttpCue(showId: string, after?: string, into?: string): { shows: Show[]; cueId: string | null; error: string | null } {
  return addControlCue(showId, newControl.http().label, newControl.http().control, after, into);
}

/** Append a MIDI cue (issue #3151): one message through NoaCG Bridge. */
export function addMidiCue(showId: string, after?: string, into?: string): { shows: Show[]; cueId: string | null; error: string | null } {
  return addControlCue(showId, newControl.midi().label, newControl.midi().control, after, into);
}

/** Append a Companion cue (docs/work-specs/companion-cues/spec.md D2), for the Companion the
 *  production's last such cue presses. */
export function addCompanionCue(showId: string, after?: string, into?: string): { shows: Show[]; cueId: string | null; error: string | null } {
  const { label, control } = newControl.companion(loadShows().find((s) => s.id === showId));
  return addControlCue(showId, label, control, after, into);
}

/** Append an OBS scene cue (docs/work-specs/obs-scene-cues/spec.md D1), with the transition of the
 *  production's last such cue. */
export function addObsSceneCue(showId: string, after?: string, into?: string): { shows: Show[]; cueId: string | null; error: string | null } {
  const { label, control } = newControl.obsScene(loadShows().find((s) => s.id === showId));
  return addControlCue(showId, label, control, after, into);
}

/** Move Companion: every cue of the production that presses a button of the Companion at `from` presses
 *  the same button at `to`, in one write. A locked one stays locked. */
export function setCompanionAddress(showId: string, from: string, to: string): { shows: Show[]; error: string | null } {
  const moved = new Map<string, ControlRecord | HeldControlV1>();
  for (const cue of loadShows().find((s) => s.id === showId)?.cues ?? []) {
    const control = shownControl(cue.control);
    if (control?.kind !== 'companion' || control.address !== from) continue;
    const next = { ...control, address: to };
    moved.set(cue.id, readLocked(cue.control) ? holdControl(next) : next);
  }
  return patchShowChecked(showId, (show) => {
    for (const cue of show.cues ?? []) if (moved.has(cue.id)) cue.control = structuredClone(moved.get(cue.id)!);
    return moved.size > 0;
  }, false, undefined, undefined, undefined, undefined, undefined, new Map([...moved].map(([id, control]) => [id, JSON.stringify(control)])));
}

/** Replace a control cue's message (OSC, HTTP, MIDI, Companion or OBS scene) with `control`, as the editor holds it. A locked
 *  cue stays locked, its tests forgotten. Refused for a cue this build cannot read, and for anything that is not a control record it reads. */
export function setCueControl<C extends ControlRecord>(
  showId: string,
  cueId: string,
  /** The new message, or a change to the message as stored when this write runs: an edit then
   *  touches only its own field and never puts back what another edit since has changed. */
  change: C | ((current: C) => C),
  /** The kind the editor edits: a change made for one kind never lands on a cue of the other. */
  kind?: C['kind'],
): { shows: Show[]; error: string | null } {
  let control: ControlRecord;
  const stored = loadShows().find((s) => s.id === showId)?.cues?.find((c) => c.id === cueId)?.control;
  const locked = !!readLocked(stored);
  if (typeof change === 'function') {
    const current = shownControl(stored);
    if (!current) return { shows: loadShows(), error: 'This cue is no longer in the production.' };
    if (kind && current.kind !== kind) return { shows: loadShows(), error: 'This cue changed kind, so the edit was not saved.' };
    control = change(current as C);
  } else control = change;
  const read = readControl(control);
  if (!read) return { shows: loadShows(), error: 'This cue’s message could not be read.' };
  const bytes = JSON.stringify(locked ? holdControl(read) : read);
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue || !isControlCue(cue)) return 'This cue is no longer in the production.';
    if (controlReadOnly(cue) && !readLocked(cue.control)) return CONTROL_KEPT;
    if (!!readLocked(cue.control) !== locked) return 'This cue was just tested or changed elsewhere, so the edit was not saved.';
    cue.control = JSON.parse(bytes) as ControlRecord;
    return true;
  }, false, undefined, undefined, undefined, undefined, undefined, new Map([[cueId, bytes]]));
}

/** A locked cue's `which` message was sent by its Send test: note it, and unlock the cue when that was
 *  the last test it needed (./heldCue.ts). `test` is what left, so a cue changed since stays locked.
 *  This and `allowLockedCues` are the only writes that unlock. */
export function recordCueTest(showId: string, cueId: string, which: ControlVerb, test: HeldTestSent): { shows: Show[]; error: string | null } {
  if (practised !== null) return { shows: loadShows(), error: NOT_IN_PRACTICE };
  const after = (show: Show | undefined) => {
    const held = readLocked(show?.cues?.find((c) => c.id === cueId)?.control);
    return held && unlockedBy(held, which, test, show?.oscDestinations);
  };
  const next = after(loadShows().find((s) => s.id === showId));
  const changed = 'The cue changed while it was being tested, so it stays locked. Test it again.';
  if (!next) return { shows: loadShows(), error: changed };
  const bytes = JSON.stringify(next);
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue || JSON.stringify(after(show)) !== bytes) return changed;
    cue.control = JSON.parse(bytes) as ControlRecord;
    return true;
  }, false, undefined, undefined, undefined, undefined, undefined, new Map([[cueId, bytes]]));
}

/** A pretend answer proves nothing about the real equipment, so a practice page opens no lock and fills no
 *  file (docs/work-specs/practice-run/spec.md Q7). */
const NOT_IN_PRACTICE = 'This cannot be done in practice.';

/** THE LOCKED CUES A PERSON ALLOWED (docs/work-specs/agent-whole-show/spec.md L8), as one write: each
 *  becomes an ordinary cue. `seen` is what the list showed; one that is no longer that, or goes somewhere
 *  else by now, refuses the whole press, so nobody allows a message they did not read. */
export function allowLockedCues(showId: string, seen: readonly SeenCue[]): { shows: Show[]; error: string | null } {
  const changed = 'A locked cue changed while you were reading, so none was allowed.';
  const shows = loadShows();
  if (practised !== null) return { shows, error: NOT_IN_PRACTICE };
  const now = shows.find((s) => s.id === showId);
  const bytes = new Map<string, string>();
  for (const s of seen) {
    const message = allowedBy(now?.cues?.find((c) => c.id === s.cueId)?.control, s, now?.oscDestinations);
    if (!message) return { shows, error: changed };
    bytes.set(s.cueId, JSON.stringify(message));
  }
  return patchShowChecked(showId, (show) => {
    for (const s of seen) {
      const cue = show.cues?.find((c) => c.id === s.cueId);
      const message = allowedBy(cue?.control, s, show.oscDestinations);
      if (!cue || !message || JSON.stringify(message) !== bytes.get(s.cueId)) return changed;
      cue.control = message;
    }
    return seen.length > 0;
  }, false, undefined, undefined, undefined, undefined, undefined, bytes);
}

/** Add or change one of the production's OSC destinations, by id. */
export function saveOscDestination(showId: string, destination: OscDestination): { shows: Show[]; error: string | null } {
  const clean = { id: destination.id, name: destination.name.trim(), host: destination.host.trim(), port: destination.port };
  const problem = destinationProblem(clean);
  if (problem) return { shows: loadShows(), error: problem };
  return patchShowChecked(showId, (show) => {
    const list = show.oscDestinations ?? [];
    show.oscDestinations = list.some((d) => d.id === clean.id) ? list.map((d) => (d.id === clean.id ? clean : d)) : [...list, clean];
    return true;
  });
}

/** Remove a destination. Cues that sent to it keep their messages and name the missing device. */
export function removeOscDestination(showId: string, destinationId: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const list = show.oscDestinations ?? [];
    if (!list.some((d) => d.id === destinationId)) return false;
    const rest = list.filter((d) => d.id !== destinationId);
    if (rest.length) show.oscDestinations = rest;
    else delete show.oscDestinations;
    return true;
  });
}

/** Set how long after an All together folder's Take this cue goes (ms, 0 to 10000); null or 0
 *  removes it. */
export function setCueDelay(showId: string, cueId: string, ms: number | null): { shows: Show[]; error: string | null } {
  const next = ms === null ? 0 : Math.round(ms);
  if (!Number.isFinite(next) || next < 0 || next > MAX_TOGETHER_DELAY_MS) return { shows: loadShows(), error: `A delay is 0 to ${MAX_TOGETHER_DELAY_MS / 1000} seconds.` };
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return 'This cue is no longer in the production.';
    if ((cue.delayMs ?? 0) === next) return false;
    if (next) cue.delayMs = next;
    else delete cue.delayMs;
    return true;
  });
}

/** Clips share one layer below every graphic, on purpose: one clip at a time, and a strap
 *  never disappears behind a rolling VT (docs/BRIDGE.md §5). */
export const PLAYOUT_CLIP_LAYER = 10;
/** Audio files have their own layer, below the clips: a sting never knocks a VT off, and a music
 *  bed survives both (docs/CLIP_PLAYBACK_PLAN.md §6.6). */
export const PLAYOUT_AUDIO_LAYER = 5;

/** Where a new server item goes when nobody says: a template on the next free layer counted across
 *  graphics and templates, a clip on the clip layer, an audio file on the audio layer - never on
 *  `avoid`, the NoaCG output's layer when the item is on the output's channel. */
function defaultItemLayer(item: Pick<PlayoutItem, 'kind' | 'mediaKind'>, show: Show, items: readonly PlayoutItem[], avoid: number | undefined): number {
  if (item.kind !== 'media') {
    return nextFreeLayer([...show.graphics, ...items.filter((i) => i.kind === 'template'), ...(avoid === undefined ? [] : [{ layer: avoid }])]);
  }
  const layer = item.mediaKind === 'audio' ? PLAYOUT_AUDIO_LAYER : PLAYOUT_CLIP_LAYER;
  return layer === avoid ? layer + 1 : layer;
}

/**
 * Put an item of the playout server's library into the production, with one cue on it - the
 * same shape addGraphicToShow gives a graphic, so the rundown is never empty-but-working. The
 * same NAME and kind is one item (adding twice keeps its cues); a template takes the next free
 * layer counted across graphics AND templates, a clip the shared clip layer. The CHANNEL is the
 * caller's to give, from the studio's defaults (playoutLink.ts `defaultChannelFor`), because
 * the record does not know the studio; none given stores none, which means the output's channel.
 * `output` is the NoaCG output's slot: a default never puts a server item on it, since playing it
 * there would replace the output.
 */
export function addPlayoutItem(
  showId: string,
  item: Omit<PlayoutItem, 'id' | 'layer'> & { layer?: number },
  { output }: { output?: { channel: number; layer: number } } = {},
): { shows: Show[]; cueId: string | null } {
  const result = addPlayoutItems(showId, [item], { output });
  return { shows: result.shows, cueId: result.cueIds[0] ?? null };
}

/** The production's entry for this item of the server's library: the one that is there, or a new one. */
function playoutItemEntry(show: Show, item: Omit<PlayoutItem, 'id' | 'layer'> & { layer?: number }, output: { channel: number; layer: number } | undefined): PlayoutItem {
  const items = show.playoutItems ?? [];
  let entry = items.find((i) => (i.adapter ?? 'casparcg') === (item.adapter ?? 'casparcg') && i.kind === item.kind && i.name === item.name &&
    // One graphic can sit in OBS as two sources: each is its own item.
    i.obs?.scene === item.obs?.scene && i.obs?.source === item.obs?.source);
  if (!entry) {
    // The output's layer is taken only on the output's own channel; no channel means that one.
    const avoid = output && (item.channel ?? output.channel) === output.channel ? output.layer : undefined;
    const caspar = casparRouted(item);
    entry = { ...item, id: uuid(), layer: caspar ? item.layer ?? defaultItemLayer(item, show, items, avoid) : 0 };
    if (!caspar) delete entry.channel;
    show.playoutItems = [...items, entry];
  } else {
    if (item.fields && !entry.fields?.length) entry.fields = item.fields;
    // An item saved before the server's kind was kept learns it the next time it is picked.
    if (item.mediaKind && !entry.mediaKind) entry.mediaKind = item.mediaKind;
  }
  return entry;
}

/** THE FILE FOR A WANTED CLIP OR SOUND (docs/work-specs/agent-whole-show/spec.md C2): the row that asked for
 *  it becomes an ordinary cue on `item`, in the same place, with its label, note and folder. */
export function fillWantedFile(
  showId: string,
  cueId: string,
  item: Omit<PlayoutItem, 'id' | 'layer'> & { layer?: number },
  { output }: { output?: { channel: number; layer: number } } = {},
): { shows: Show[]; error: string | null } {
  if (practised !== null) return { shows: loadShows(), error: NOT_IN_PRACTICE };
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue || !readWanted(cue.control)) return 'This cue no longer waits for a file.';
    const entry = playoutItemEntry(show, item, output);
    cue.sourceId = entry.id;
    cue.source = cueSourceOf(entry);
    cue.values = seedPlayoutValues(entry);
    delete cue.control;
    delete cue.delayMs;
    const folder = show.folders?.find((f) => f.id === cue.folderId);
    return (folder && folderMode(folder) === 'through' && throughRefusal(cue, show.playoutItems ?? [], show.cues?.filter((c) => c !== cue && c.folderId === folder.id))) || true;
  }, false, undefined, undefined, undefined, undefined, undefined, new Map([[cueId, 'null']]));
}

/** A picked item's new cue. */
const pickedCue = (entry: PlayoutItem, id: string): ShowCue => ({
  id,
  sourceId: entry.id,
  source: cueSourceOf(entry),
  label: entry.name.split('/').pop() || entry.name,
  values: seedPlayoutValues(entry),
});

/** Append a picker batch in one production edit, reusing each file's stable pool entry. `into` puts
 *  the batch's cues last in that folder, the one held, in the batch's order (#3398); a batch any of
 *  whose cues a drop there would refuse is refused whole, with that drop's sentence. */
export function addPlayoutItems(
  showId: string,
  batch: readonly (Omit<PlayoutItem, 'id' | 'layer'> & { layer?: number })[],
  { output, into }: { output?: { channel: number; layer: number }; into?: string } = {},
): { shows: Show[]; cueIds: string[]; error: string | null } {
  const cueIds: string[] = [];
  const { shows, error } = patchShowChecked(showId, (show) => {
    if (!batch.length) return false;
    for (const item of batch) {
      const cue = pickedCue(playoutItemEntry(show, item, output), uuid());
      show.cues = appendCue(show.cues ?? [], cue);
      cueIds.push(cue.id);
    }
    if (into !== undefined) {
      // Asked of the record this write would make (an existing entry may have just learnt its kind).
      // A refusal returns before the save and this writer hands back the stored productions, so
      // nothing of the batch is kept.
      const refused = placeRefusal(show, { cueIds }, { into });
      if (refused) return refused === PLACE_GONE ? FOLDER_GONE : refused;
      landNewCueInto(show, cueIds, into);
    }
    return true;
  });
  return { shows: error ? loadShows() : shows, cueIds: error ? [] : cueIds, error };
}

/** What a write on an OGraf item changes: the item, and the typed values it carries on its cues. */
type OgrafEdit = { item: PlayoutItem; typed: Map<string, TypedValues | null> };

/** One write on an OGraf server's graphic and its cues' typed values, in the typed writer's door
 *  (`typedFrozen`): allowed for exactly the bytes planned on this read, or refused. */
function patchOgraf(showId: string, plan: (show: Show) => OgrafEdit | string | null, land: (show: Show, edit: OgrafEdit) => string | null): { shows: Show[]; error: string | null } {
  const first = readEditable().find((s) => s.id === showId && !s.deleted);
  const planned = first ? plan(first) : null;
  if (!planned) return { shows: loadShows(), error: null };
  if (typeof planned === 'string') return { shows: loadShows(), error: planned };
  const { shows, error } = patchShowChecked(showId, (show) => land(show, planned) ?? true, false, undefined, typedBytes(planned.typed));
  return { shows: error ? loadShows() : shows, error };
}

/** An OGraf server's graphic with one new cue, planned on the stored show and then landed in its write. */
const ografCue = (graphic: { id: string; name?: string; manifest: OgrafItemData['manifest']; place?: OgrafPlace }, itemId: string, cueId: string) => ({
  plan: (show: Show): OgrafEdit => {
    const there = show.playoutItems?.find((i) => isOgrafItem(i) && i.name === graphic.id);
    const item: PlayoutItem = there
      ? { ...there, ograf: { ...there.ograf, manifest: graphic.manifest } }
      : { id: itemId, adapter: 'ograf', kind: 'template', name: graphic.id, layer: OGRAF_NO_LAYER, ograf: { ...graphic.place, manifest: graphic.manifest } };
    const typed = there ? carriedCues(show, item, there) : new Map<string, TypedValues | null>();
    return { item, typed: typed.set(cueId, ografStartValues(item)) };
  },
  land: (show: Show, { item, typed }: OgrafEdit): void => {
    const items = show.playoutItems ?? [];
    show.playoutItems = items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item];
    show.cues = appendCue(show.cues ?? [], { id: cueId, sourceId: item.id, source: 'ograf', label: graphic.name?.trim() || graphic.id, values: {} });
    landTyped(show, typed);
  },
});
/** The typed writer's allowance for it. */
const typedBytes = (typed: OgrafEdit['typed']) => new Map([...typed].map(([id, values]) => [id, values && JSON.stringify(values)] as const));

/**
 * A GRAPHIC ON THE STUDIO'S OGRAF SERVER, put in the rundown with one cue on it
 * (docs/work-specs/bridge-ograf-cues/spec.md, "Adding a graphic"). The same graphic again is one more
 * cue on the item that is there: its place stays and its definition is refreshed, each cue keeping the
 * values whose field still exists. `into` as in `addPlayoutItems`.
 */
export function addOgrafGraphic(
  showId: string,
  graphic: { id: string; name?: string; manifest: OgrafItemData['manifest']; place?: OgrafPlace },
  { into }: { into?: string } = {},
): { shows: Show[]; cueId: string | null; error: string | null } {
  const refusal = ografManifestRefusal(graphic.manifest);
  if (refusal) return { shows: loadShows(), cueId: null, error: refusal };
  const cueId = uuid();
  const { plan, land } = ografCue(graphic, uuid(), cueId);
  const done = patchOgraf(showId, plan, (show, edit) => {
    land(show, edit);
    if (into === undefined) return null;
    const refused = placeRefusal(show, { cueIds: [cueId] }, { into });
    if (refused) return refused === PLACE_GONE ? FOLDER_GONE : refused;
    landNewCueInto(show, [cueId], into);
    return null;
  });
  return { ...done, cueId: done.error ? null : cueId };
}

/** Take the server's newer definition of an OGraf graphic (Update fields): every value whose field
 *  still exists is kept, and a new field takes its default. */
export function setOgrafManifest(showId: string, itemId: string, manifest: OgrafItemData['manifest']): { shows: Show[]; error: string | null } {
  const refusal = ografManifestRefusal(manifest);
  if (refusal) return { shows: loadShows(), error: refusal };
  return patchOgraf(showId, (show) => {
    const there = show.playoutItems?.find((i) => i.id === itemId);
    if (!isOgrafItem(there)) return 'This graphic was removed.';
    const item = { ...there, ograf: { ...there.ograf, manifest } };
    return { item, typed: carriedCues(show, item, there) };
  }, (show, { item, typed }) => {
    show.playoutItems = (show.playoutItems ?? []).map((i) => (i.id === item.id ? item : i));
    landTyped(show, typed);
    return null;
  });
}

/** Choose where an OGraf graphic plays. `held` is why it may not move now, or null: a cue of it is
 *  up, or may be (control/ografCues.ts `ografMoveRefusal`), and Out would then look elsewhere. */
export function setOgrafPlace(showId: string, itemId: string, place: OgrafPlace, held: string | null): { shows: Show[]; error: string | null } {
  if (held) return { shows: loadShows(), error: held };
  if (!completePlace(place)) return { shows: loadShows(), error: 'Choose where this plays.' };
  return patchShowChecked(showId, (show) => {
    const item = show.playoutItems?.find((i) => i.id === itemId);
    if (!isOgrafItem(item) || !item.ograf) return 'This graphic was removed.';
    const { rendererId, renderTarget, rendererName, targetName } = place;
    item.ograf = { rendererId, renderTarget: { ...renderTarget }, rendererName, targetName, manifest: item.ograf.manifest };
    return true;
  });
}

/** The range a CasparCG channel number lives in, here and in Settings -> Playout. A studio with
 *  more than a handful is rare; the bound is what keeps a stored number one every reader honours. */
export const MIN_PLAYOUT_CHANNEL = 1;
export const MAX_PLAYOUT_CHANNEL = 99;

/** Move a playout item to another CasparCG channel (the cue editor's channel pick). A number
 *  outside the range is refused rather than stored, so the record never says one channel while
 *  every verb plays on another. */
export function setPlayoutItemChannel(showId: string, itemId: string, channel: number): Show[] {
  return patchShow(showId, (show) => {
    const item = show.playoutItems?.find((i) => i.id === itemId);
    if (!item || !casparRouted(item) || !Number.isInteger(channel) || channel < MIN_PLAYOUT_CHANNEL || channel > MAX_PLAYOUT_CHANNEL) return false;
    item.channel = channel;
    return true;
  });
}

/** Turn looping on or off for a server clip (the cue editor's Loop box). Only a clip loops;
 *  the flag is dropped rather than stored as false, so a clip that never looped stays byte for
 *  byte the record it was. */
export function setPlayoutItemLoop(showId: string, itemId: string, loop: boolean): Show[] {
  return patchShow(showId, (show) => {
    const item = show.playoutItems?.find((i) => i.id === itemId);
    if (!item || item.kind !== 'media') return false;
    if (loop) item.loop = true;
    else delete item.loop;
    return true;
  });
}

/** What a media file is, learnt from the server's list for an item saved before the kind was kept
 *  (or chosen under Advanced when the list does not have it). A fact about the FILE, so every cue
 *  of the item sees it. */
export function setPlayoutItemMediaKind(showId: string, itemId: string, mediaKind: PlayoutMediaKind): Show[] {
  return patchShow(showId, (show) => {
    const item = show.playoutItems?.find((i) => i.id === itemId);
    if (!item || item.adapter === 'vmix' || item.kind !== 'media' || item.mediaKind === mediaKind) return false;
    item.mediaKind = mediaKind;
    return true;
  });
}

/** Whether one list of a cue keeps the order set by hand, for everyone on the production. */
export function setCueHandOrdered(showId: string, cueId: string, key: string, byHand: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    return isGraphicCue(cue) && putHandOrdered(cue, key, byHand);
  });
}

export function setCueImageFit(showId: string, cueId: string, imageFit: 'fit' | 'stretch'): Show[] {
  return patchShow(showId, show => {
    const cue = show.cues?.find(c => c.id === cueId);
    if (!cue || (cue.imageFit ?? 'fit') === imageFit) return false;
    if (imageFit === 'fit') delete cue.imageFit;
    else cue.imageFit = imageFit;
    return true;
  });
}

/** What the server's list says of media files older items saved without, by item id: their kind
 *  and length, in one write. Only a missing fact is filled, so nothing the operator chose is
 *  overwritten. */
export function fillPlayoutItemFacts(
  showId: string,
  facts: ReadonlyMap<string, ItemFacts>,
): Show[] {
  return patchShow(showId, (show) => {
    let changed = false;
    show.playoutItems = show.playoutItems?.map((item) => {
      const next = withItemFacts(item, facts.get(item.id));
      changed ||= next !== item;
      return next;
    });
    return changed;
  });
}

/** What a playout server tells of a file. */
export interface ItemFacts { mediaKind?: PlayoutMediaKind; frames?: number; fps?: number }

/** A pool item with what was learnt of its file, where the item does not say already. */
export function withItemFacts(item: PlayoutItem, f: ItemFacts | undefined): PlayoutItem {
  if (!f || item.kind !== 'media') return item;
  const kind = f.mediaKind && !item.mediaKind ? { mediaKind: f.mediaKind } : null;
  const length = f.frames && f.fps && !(item.frames && item.fps) ? { frames: f.frames, fps: f.fps } : null;
  return kind || length ? { ...item, ...kind, ...length } : item;
}

/**
 * Change how ONE cue plays its server clip (docs/CLIP_PLAYBACK_PLAN.md §7). A field set to `null`
 * goes back to its default and is removed, so a cue at every default carries no `playback` at all
 * and reads as the record it was.
 *
 * THE LOOP RULE. This never writes `PlayoutItem.loop`. It removes it once every cue of the item has
 * an ending of its own, since nothing reads it then: an older build that ticks its Loop box again
 * can therefore turn a loop on only for cues that never had an ending chosen here.
 */
export function setCuePlayback(
  showId: string,
  cueId: string,
  patch: { [K in keyof CuePlayback]?: CuePlayback[K] | null },
): Show[] {
  return patchShow(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!isServerCue(cue)) return false;
    const next: Record<string, unknown> = { ...(cue.playback ?? {}) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) delete next[key];
      else next[key] = value;
    }
    if (Object.keys(next).length) cue.playback = next as CuePlayback;
    else delete cue.playback;
    const item = show.playoutItems?.find((i) => i.id === cue.sourceId);
    if (item?.loop && (show.cues ?? []).filter((c) => c.sourceId === item.id).every((c) => c.playback?.end !== undefined)) {
      delete item.loop;
    }
    return true;
  });
}

/**
 * Time ONE graphic cue, or make it manual again with `null` (docs/RUNDOWN_AUTOMATION_PLAN.md §2.0).
 * A server cue refuses: build 1 times graphics only. The record's version stays 2, since the field
 * is additive, and an older build carries it through untouched (updateShowCue mutates in place).
 */
export function setCueAuto(showId: string, cueId: string, auto: CueAuto | null): Show[] {
  return patchShow(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!isGraphicCue(cue)) return false;
    if (auto) cue.auto = { after: auto.after, then: auto.then };
    else delete cue.auto;
    return true;
  });
}

/** Move a playout item to another layer (the cue editor's layer box). */
export function setPlayoutItemLayer(showId: string, itemId: string, layer: number): Show[] {
  return patchShow(showId, (show) => {
    const item = show.playoutItems?.find((i) => i.id === itemId);
    if (!item || !casparRouted(item)) return false;
    item.layer = Math.min(MAX_PLAYOUT_LAYER, Math.max(MIN_PLAYOUT_LAYER, Math.round(layer) || PLAYOUT_CLIP_LAYER));
    return true;
  });
}

/** Replace a template item's fields - what the operator typed for a template NoaCG did not
 *  make. Every cue on it gains the new fields at their defaults and loses none of its values. */
export function setPlayoutItemFields(showId: string, itemId: string, fields: PlayoutField[]): Show[] {
  return patchShow(showId, (show) => {
    const item = show.playoutItems?.find((i) => i.id === itemId);
    if (!item) return false;
    item.fields = fields;
    for (const cue of show.cues ?? []) {
      if (cue.sourceId !== itemId) continue;
      for (const f of fields) if (!(f.field in cue.values)) cue.values[f.field] = f.value;
    }
    return true;
  });
}

/** Remove a playout item and every cue prepared against it. */
export function removePlayoutItem(showId: string, itemId: string): Show[] {
  return removePlayoutItemChecked(showId, itemId).shows;
}

export function removePlayoutItemChecked(showId: string, itemId: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!show.playoutItems?.some((i) => i.id === itemId)) return false;
    show.playoutItems = show.playoutItems.filter((i) => i.id !== itemId);
    show.cues = (show.cues ?? []).filter((c) => c.sourceId !== itemId);
    pruneShowFolders(show);
    return true;
  });
}

/** Patch a cue's label / values / note in place. Values merge per field. `updateShowCueChecked`
 *  answers what became of it. */
export function updateShowCue(
  showId: string,
  cueId: string,
  patch: { label?: string; values?: Record<string, string>; note?: string | null },
): void {
  updateShowCueChecked(showId, cueId, patch);
}

export interface CueDraftWriteOptions {
  /** A closing write made over this page's optimistic prior draft must check its actual commit. */
  committedPredecessor?: () => string | null;
  expectedPredecessor?: number;
  commit?: DraftCommitId;
}

/** A draft is cleared only after this write succeeds; a refused write keeps it recoverable. */
export function updateShowCueChecked(
  showId: string,
  cueId: string,
  patch: { label?: string; values?: Record<string, string>; note?: string | null; stagedFrom?: MessageReceipt },
  expectedDraftText?: string,
  options?: CueDraftWriteOptions,
): EditAnswer {
  const draft = expectedDraftText === undefined ? undefined : { cueId, before: expectedDraftText };
  const guardOrdinary = !draft && hasPendingShowsRebase();
  let ordinaryBase: string | undefined;
  const submitted = patch.label !== undefined && patch.note !== undefined && patch.values
    ? { label: patch.label, note: patch.note, values: patch.values } : undefined;
  const apply = (patch: Parameters<typeof updateShowCueChecked>[2]) => (show: Show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return patch.stagedFrom ? 'This cue was removed.' : false;
    if (guardOrdinary) {
      const text = cueFieldsKey(cue);
      ordinaryBase ??= text;
      if (ordinaryBase !== text) return RUNDOWN_CHANGED;
    }
    return patchCueFields(show, cue, patch);
  };
  return patchShowChecked(showId, apply(patch), !!draft || guardOrdinary || Boolean(patch.stagedFrom),
    undefined, undefined, draft, options, submitted ? { submitted, apply } : undefined);
}

const ROW_CHANGED = 'Another row was chosen in another window.';

/**
 * What a press puts into cues, in one write: a row chosen from a list (list-rules.md L2), or the figure of
 * a plus. A press writes only its own values. Where another window of this browser has stored the
 * production since, they go onto what it stored, and the rest of it stays (#5479). A cue that is gone is
 * left out. A figure stays out of a field where the other window has chosen another row, as between two
 * computers (#5372). When nothing is left to write, the press is refused.
 */
export function updateShowCuesChecked(showId: string, values: ReadonlyMap<string, Record<string, string>>, press: 'row' | 'figure' = 'row'): EditAnswer {
  let was: Show | undefined;
  return byPress(() => patchShowChecked(showId, (show) => {
    const cues = (show.cues ?? []).filter((cue) => values.has(cue.id));
    const first = !was, turned = new Map(was && press === 'figure' ? rowsTurned(was, show) : []);
    // A cue's values are replaced and never changed, so its own copy of the cue is enough to compare with.
    was ??= { ...show, cues: show.cues?.map((cue) => ({ ...cue })) };
    let wrote = false;
    for (const cue of cues) {
      const own = Object.entries(values.get(cue.id)!).filter(([field]) => !turned.get(cue.id)?.includes(field));
      if (!own.length && turned.has(cue.id)) continue;
      const done = patchCueFields(show, cue, { values: Object.fromEntries(own) });
      if (typeof done === 'string') return done;
      wrote = true;
    }
    return wrote || first ? wrote : cues.length ? ROW_CHANGED : 'This cue was removed.';
  }, hasPendingShowsRebase() || 'crossed'));
}

function byPress(store: () => EditAnswer): EditAnswer {
  pressing = true;
  try {
    return store();
  } finally {
    pressing = false;
  }
}

function patchCueFields(show: Show, cue: ShowCue, patch: Parameters<typeof updateShowCueChecked>[2]): boolean | string {
  const source = show.graphics.find((g) => g.id === cue.sourceId);
  const refused = source && boundMessageField(show, source, patch.stagedFrom);
  if (refused) return refused;
  // A live candidate's fields come from its source, never from typing (E7.1): a correction
  // comes from the source, and Fill makes a detached copy.
  const live = patch.values ? selectedFields(cue, show.collections).filter((f) => patch.values![f] !== undefined && patch.values![f] !== cue.values[f]) : [];
  if (live.length) return 'This cue shows a live candidate, so its connected fields cannot be typed into.';
  if (patch.label !== undefined && patch.label !== cue.label) {
    cue.label = patch.label;
    // A label typed after a pick is the operator's own: a later pick does not undo it (#3613).
    delete cue.ownLabel;
  }
  if (patch.values) cue.values = { ...cue.values, ...patch.values };
  if (patch.stagedFrom) cue.stagedFrom = { ...patch.stagedFrom, fields: [...patch.stagedFrom.fields] };
  if (patch.note === null) delete cue.note;
  else if (patch.note !== undefined) cue.note = patch.note;
  return true;
}

/** Tracked recovery never authorizes from this tab's rendered or optimistic cue. */
export async function recoverPersonalCueDraft(
  showId: string,
  edit: OwedCueEdit & { commit: DraftCommitId },
  stillOwed: () => boolean,
  /** Told inside the transaction, before it commits, what this write moves the cue's text from and to. */
  writing?: (from: CueFields, to: CueFields) => void,
): Promise<{ settled: boolean; change?: { before: RundownSlice; after: RundownSlice }; error?: string }> {
  let change: { before: RundownSlice; after: RundownSlice } | undefined;
  const stored = heldReader(SHOWS_KEY);
  const result = await conditionalDurableWrite(SHOWS_KEY, (bytes, prior) => {
    if (prior && prior.cueId !== edit.cueId) return { refused: 'The saved cue draft could not be read safely.' };
    if (prior && prior.revision >= edit.commit.revision) return { unchanged: true };
    const raw = stored<Show[]>(bytes ?? '[]');
    if (!Array.isArray(raw)) return { refused: 'The stored productions could not be read safely.' };
    const current = shapeOne(raw, show => show.id === showId && !show.deleted && !show.teamId);
    const cue = current?.cues?.find(candidate => candidate.id === edit.cueId);
    if (!current || !cue) return { unchanged: true };
    const fields = recoveredCueFields(edit, prior, cueFieldsKey(cue), cueFieldsKey);
    if (!fields) return { unchanged: true };
    const before = rundownSlice(current);
    const from: CueFields = { label: cue.label, note: cue.note ?? null, values: { ...cue.values } };
    const refused = storedPatch(show => {
      const target = show.cues?.find(candidate => candidate.id === edit.cueId);
      return target ? patchCueFields(show, target, fields) : 'This cue was removed.';
    })(current, nowIso());
    if (refused) return { refused };
    const saved = current.cues?.find(candidate => candidate.id === edit.cueId);
    if (!saved) return { refused: 'This cue was removed.' };
    change = { before, after: rundownSlice(current) };
    const text: CueFields = { label: saved.label, note: saved.note ?? null, values: saved.values };
    const value = writeHeld(SHOWS_KEY, raw);
    writing?.(from, text);
    return { value, receipt: { cueId: saved.id, revision: edit.commit.revision, submitted: fields, text } };
  }, stillOwed, { showId, stream: edit.commit.stream });
  if (result.status === 'saved') return { settled: true, change };
  return { settled: false, error: result.error ?? undefined };
}

/** Asked inside the selection writer's write, on the record that door is writing: why this cue may
 *  not be saved with the selection it now carries (control/sourceMapping.ts `selectionWriteError`
 *  on the cue, its graphic's name, the recipes and the shared bindings), or null. */
export type SelectionCheck = (show: Show, cue: ShowCue) => string | null;

/**
 * THE SELECTION WRITER (docs/work-specs/playout-election-package/spec.md, E7.2a): the one write
 * that gives a cue its live candidate, moves it to another, or detaches it. `selection` is the
 * cue-owned record (`{v: 1, recipe, key}`, outside the cue's values); `null` detaches the cue, and
 * `snapshot` then becomes its prepared values for those fields in the same write (Fill: what the
 * candidate showed, held as ordinary values; reconnecting is another explicit pick). Rebased, so
 * `check` judges the record each door writes, and allowed by `selectionFrozen` for this cue's
 * selection only and only to these bytes. A cue of a later version (`selectionReadOnly`) is never
 * rewritten. Air is the page's: a cue on air keeps its captured candidate until ✎ Update.
 */
export function setCueSelection(
  showId: string,
  cueId: string,
  selection: CueSelection | null,
  check: SelectionCheck,
  snapshot?: Record<string, string>,
  /** The cue's label after the pick, from the label it has in this write (`pickedLabel`); absent
   *  keeps it. */
  label?: (current: string) => string,
): { shows: Show[]; error: string | null } {
  const bytes = JSON.stringify(selection);
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return 'This cue was removed.';
    if (selectionReadOnly(cue, show.collections)) return 'This cue’s live candidate was set up by a later version of NoaCG, so it is read-only here.';
    if (JSON.stringify(cue.selection ?? null) === bytes && !snapshot) return false;
    if (selection) {
      // Judged on a copy first: a refusal leaves this read untouched, since the page is handed it.
      const refused = check(show, { ...cue, selection });
      if (refused) return refused;
      const named = labelAfterPick(cue, selection, label);
      cue.selection = structuredClone(selection);
      cue.label = named.label;
      if (named.ownLabel) cue.ownLabel = named.ownLabel;
      else if (named.ownLabel === null) delete cue.ownLabel;
    } else {
      delete cue.selection;
      if (snapshot) cue.values = { ...cue.values, ...snapshot };
    }
    return true;
  }, true, { cues: new Map([[cueId, bytes]]) });
}

/** What a cue's typed data is declared by: its pool graphic's package, or the manifest an OGraf
 *  server's graphic was added with. */
function cueDeclaration(show: Show, cue: ShowCue): unknown {
  if (isGraphicCue(cue)) return show.graphics.find((g) => g.id === cue.sourceId)?.template.ograf;
  return ografDeclaration(playoutItemOf(show, cue));
}

/**
 * THE TYPED WRITER (docs/work-specs/playout-ograf-contract/spec.md, E1.2a): the one write that turns
 * a cue's typed data on or off. On, the cue's native strings are read through its graphic's declared
 * schema (./ografTyped.ts `migrateToTyped`): losslessly or not at all, and the receipt says which
 * fields converted, which were kept as text and why nothing was written. Off, the envelope's values
 * go back to the cue's native strings (`nativeOf`) and the envelope goes, so nothing it held is
 * lost and the graphic's package is untouched. Rebased, and allowed by `typedFrozen` for this cue
 * and these bytes only; a read-only cue, or one whose graphic declares no schema, is never written.
 */
export function setCueTyped(
  showId: string,
  cueId: string,
  on: boolean,
  /** The graphic's declaration as the page reads it (its library version, as its fields are);
   *  absent, the production's own copy of the graphic. */
  ograf?: unknown,
): { shows: Show[]; error: string | null; receipt: TypedReceipt | null } {
  const plan = (show: Show): { error: string } | { typed: TypedValues | null; values: Record<string, string>; receipt: TypedReceipt | null } | null => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return { error: 'This cue was removed.' };
    if (typedReadOnly(cue)) return { error: 'This cue’s typed data was saved by another version of NoaCG, so it is read-only here.' };
    if (!on) {
      if (cue.typed === undefined) return null;
      const envelope = typedValuesOf(cue.typed);
      if (!envelope) return { error: 'This cue’s typed data cannot be read.' };
      // A declared value the typed form removed stays removed (E2.1): its old string is not brought
      // back from before On, so Off then On never resurrects it.
      const declared = readOgrafDeclared(ograf ?? cueDeclaration(show, cue));
      const removed = new Set(declared.status === 'ok' && declared.fields ? (declared.fields.properties ?? []).map((p) => p.key).filter((k) => !Object.prototype.hasOwnProperty.call(envelope.values, k)) : []);
      const kept = Object.fromEntries(Object.entries(cue.values).filter(([k]) => !removed.has(k)));
      return { typed: null, values: { ...kept, ...nativeOf(envelope) }, receipt: null };
    }
    if (cue.typed !== undefined) return null;
    const declared = readOgrafDeclared(ograf ?? cueDeclaration(show, cue));
    if (declared.status !== 'ok' || !declared.fields) return { error: 'This cue’s graphic declares no typed data.' };
    // The schema's declared defaults fill what the strings did not say, once, here (E2.1): never
    // again when the form reopens, so a value the operator removes stays removed. What still does
    // not fit is the form's to mark and Take's to refuse; only a lossy string refuses On.
    const { envelope, receipt } = migrateToTyped(declared.description, cue.values, { defaults: true, draft: true });
    if (!envelope) return { error: `Typed data was not turned on: ${receipt.refused.map((r) => (r.at ? `${r.at} ${r.reason}` : r.reason)).join('; ')}.` };
    return { typed: envelope, values: cue.values, receipt };
  };
  const first = readEditable().find((s) => s.id === showId && !s.deleted);
  const planned = first ? plan(first) : null;
  if (planned && 'error' in planned) return { shows: loadShows(), error: planned.error, receipt: null };
  if (!planned) return { shows: loadShows(), error: null, receipt: null };
  const bytes = planned.typed ? JSON.stringify(planned.typed) : null;
  const done = patchShowChecked(showId, (show) => {
    const again = plan(show);
    if (!again) return false;
    if ('error' in again) return again.error;
    // The rebased record must give the very bytes the allowance names: another tab's edit since is
    // a reason to look again, never to write something else.
    if ((again.typed ? JSON.stringify(again.typed) : null) !== bytes) return 'This cue changed elsewhere. Try again.';
    const cue = show.cues!.find((c) => c.id === cueId)!;
    cue.values = again.values;
    if (again.typed) cue.typed = again.typed;
    else delete cue.typed;
    return true;
  }, true, undefined, new Map([[cueId, bytes]]));
  return { ...done, receipt: planned.receipt };
}

/**
 * THE TYPED FORM'S WRITE (docs/work-specs/playout-ograf-controls/spec.md, E2.1): a cue's typed values
 * as its form left them, in the envelope it already has (same version, standard and schema). A draft
 * is kept as it is, valid or not: Take and ✎ Update validate it whole (`typedForSend`) and refuse
 * with its path, so an invalid value blocks only those and is never erased. Bounded like any
 * envelope; allowed by `typedFrozen` for this cue and these bytes only, and never on a read-only cue.
 */
export function setCueTypedValues(
  showId: string,
  cueId: string,
  /** The values, or the form's edit as a change to the values stored when it lands: an edit then
   *  touches only its own path, never rewriting what another edit since has changed. */
  values: TypedValues['values'] | ((current: TypedValues['values']) => JsonValue | undefined),
): { shows: Show[]; error: string | null } {
  const plan = (show: Show): { error: string } | { typed: TypedValues } => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return { error: 'This cue was removed.' };
    const envelope = typedValuesOf(cue.typed);
    if (!envelope) return { error: cue.typed === undefined ? 'This cue’s typed data is off.' : 'This cue’s typed data cannot be changed here.' };
    const next = typeof values === 'function' ? values(envelope.values) : values;
    if (next === undefined || readJson(next) || typeof next !== 'object' || next === null || Array.isArray(next)) return { error: 'These values cannot be kept.' };
    return { typed: { ...envelope, values: next } };
  };
  const first = readEditable().find((s) => s.id === showId && !s.deleted);
  const planned = first ? plan(first) : null;
  if (!planned) return { shows: loadShows(), error: null };
  if ('error' in planned) return { shows: loadShows(), error: planned.error };
  const bytes = JSON.stringify(planned.typed);
  return patchShowChecked(showId, (show) => {
    const again = plan(show);
    if ('error' in again) return again.error;
    if (JSON.stringify(again.typed) !== bytes) return 'This cue changed elsewhere. Try again.';
    const cue = show.cues!.find((c) => c.id === cueId)!;
    if (JSON.stringify(cue.typed) === bytes) return false;
    cue.typed = again.typed;
    return true;
  }, true, undefined, new Map([[cueId, bytes]]));
}

/**
 * A CUE'S ACTION ARGUMENTS as the action's form left them (E2.1): kept against the action's argument
 * descriptor (`actionSchemaOf`), valid or not, since a press validates them whole. `args` undefined
 * removes the action's entry. Refused on a cue whose kept arguments this build cannot read.
 */
export function setCueTypedArgs(
  showId: string,
  cueId: string,
  action: TypedAction,
  /** The arguments (undefined removes them), or the form's edit as a change to the ones stored. */
  update: JsonValue | undefined | ((current: JsonValue | undefined) => JsonValue | undefined),
): { shows: Show[]; error: string | null } {
  const schema = actionSchemaOf(action);
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return 'This cue was removed.';
    if (typedReadOnly(cue)) return 'This cue’s typed data was saved by another version of NoaCG, so it is read-only here.';
    const read = readTypedArgs(cue.typedArgs);
    if (read.status === 'read-only') return 'This cue’s action arguments were saved by another version of NoaCG.';
    const args = typeof update === 'function' ? update(actionArgsOf(action, cue.typedArgs)) : update;
    if (args !== undefined && readJson(args, TYPED_MAX_DEPTH)) return 'These arguments cannot be kept.';
    const actions: TypedArgs['actions'] = {};
    for (const [id, entry] of Object.entries(read.status === 'ok' ? read.args.actions : {})) if (id !== action.id) put(actions, id, entry);
    if (args !== undefined) put(actions, action.id, { schema, args });
    const next: TypedArgs | undefined = Object.keys(actions).length ? { v: TYPED_ARGS_VERSION, actions } : undefined;
    // The whole record must read back: arguments that fit one by one may not fit together.
    if (next && readTypedArgs(next).status !== 'ok') return 'These arguments cannot be kept.';
    if (JSON.stringify(next) === JSON.stringify(cue.typedArgs)) return false;
    if (next) cue.typedArgs = next;
    else delete cue.typedArgs;
    return true;
  }, true);
}

/**
 * A pack's install (packs/graphicsPack.ts `installPack`): the production's collection recipes and
 * its cues' selections in ONE write, each selection judged by `check` with the recipes it lands
 * with. Refused whole, so an install never leaves half its candidates connected.
 */
export function setShowSelections(
  showId: string,
  collections: CollectionRecipe[],
  selections: ReadonlyMap<string, CueSelection>,
  check: SelectionCheck,
): { shows: Show[]; error: string | null } {
  const cues = new Map([...selections].map(([id, s]) => [id, JSON.stringify(s)] as const));
  return patchShowChecked(showId, (show) => {
    if (show.collections !== undefined || show.cues?.some((c) => c.selection !== undefined)) return 'This production already has live candidates.';
    // Judged whole on a copy first: a refusal leaves this read untouched.
    const trial = { ...show, collections };
    for (const [id, selection] of selections) {
      const cue = show.cues?.find((c) => c.id === id);
      if (!cue) return 'A cue of the pack was removed.';
      const refused = check(trial, { ...cue, selection });
      if (refused) return `“${cue.label}”: ${refused}`;
    }
    show.collections = structuredClone(collections);
    for (const [id, selection] of selections) show.cues!.find((c) => c.id === id)!.selection = structuredClone(selection);
    return true;
  }, true, { cues, collections: JSON.stringify(collections) });
}

/** Whether these cues stand outside the running order (./onlyPressed.ts). */
export function setOnlyPressed(showId: string, cueIds: readonly string[], on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cues = (show.cues ?? []).filter((c) => cueIds.includes(c.id) && onlyPressed(c) !== on);
    for (const cue of cues) {
      if (on) cue.onlyPressed = true;
      else delete cue.onlyPressed;
    }
    // Back in the order, a clip joins the run of its Play through folder, on the conditions of any that joins.
    for (const cue of on ? [] : cues) {
      if (folderMode(show.folders?.find((f) => f.id === cue.folderId) ?? { mode: 'manual' }) !== 'through') continue;
      const refused = throughRefusal(cue, show.playoutItems ?? [], show.cues!.filter((c) => c !== cue && c.folderId === cue.folderId));
      if (refused) return refused;
    }
    return cues.length > 0;
  });
}

/** Set or clear a cue's shortcut (model/cueShortcuts.ts). A key another cue holds is refused,
 *  unless `move` says to take it from that cue in the same write ("Move it here"). */
export function setCueShortcut(showId: string, cueId: string, value: string | null, options: { move?: boolean } = {}): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, show => {
    const cue = show.cues?.find(c => c.id === cueId);
    if (!cue) return 'This cue was removed.';
    const key = value === null ? null : normalizeCueShortcut(value);
    if (value !== null && !key) return 'That key cannot be a shortcut.';
    const holders = key ? cueShortcutHolders(show.cues ?? [], cueId, key) : [];
    if (holders.length && !options.move) return `Used by ${holders[0].label}`;
    for (const holder of holders) delete holder.hotkey;
    if (key) cue.hotkey = key; else delete cue.hotkey;
    return true;
  });
}

/**
 * Replace the WHOLE cue rundown in one write - the pack installer's ordered-rundown path
 * (src/packs/graphicsPack.ts): a pack may carry one cue list ORDERED ACROSS graphics (the
 * show walk), which per-cue appends cannot express without a reorder dance. Every entry must
 * reference a pool graphic; an unknown sourceId refuses the whole write, because a rundown
 * that "mostly installed" would air with rows silently missing. Values seed from the source
 * template's defaults exactly as addShowCue seeds them.
 */
export function setShowCues(
  showId: string,
  cues: Array<{ sourceId: string; label: string; values?: Record<string, string>; note?: string; accentColor?: string; auto?: CueAuto; onlyPressed?: true; askFirst?: true; delayMs?: number; hotkey?: string; handOrdered?: string[]; typed?: TypedValues; typedArgs?: TypedArgs }>,
): { shows: Show[]; error: string | null } {
  // Named before the write, so the typed gate allows these cues these bytes and nothing else.
  const ids = cues.map(() => uuid());
  const typedWrite = new Map(cues.flatMap((c, i) => (c.typed ? [[ids[i], JSON.stringify(c.typed)] as const] : [])));
  return patchShowChecked(showId, (show) => {
    const bySource = new Map(show.graphics.map((g) => [g.id, g]));
    const missing = cues.find((c) => !bySource.has(c.sourceId));
    if (missing) return `The cue "${missing.label}" points at a graphic that is not in the pool.`;
    show.cues = cues.map((c, i) => {
      const source = bySource.get(c.sourceId)!;
      return {
        id: ids[i],
        sourceId: c.sourceId,
        label: c.label.trim() || source.name,
        values: { ...seedValues(source.template.fields), ...(c.values ?? {}) },
        ...(c.note ? { note: c.note } : {}),
        ...(accentColor(c.accentColor) ? { accentColor: accentColor(c.accentColor) } : {}),
        ...(c.auto ? { auto: { ...c.auto } } : {}),
        ...onlyPressedMember(c),
        ...askFirstMember(c),
        ...(c.delayMs ? { delayMs: c.delayMs } : {}),
        ...(c.hotkey ? { hotkey: c.hotkey } : {}),
        ...handOrderedMember(c.handOrdered),
        ...(c.typed ? { typed: structuredClone(c.typed) } : {}),
        ...(c.typedArgs ? { typedArgs: structuredClone(c.typedArgs) } : {}),
      };
    });
    // A pack carries no folders, so the new rundown is in none, and a folder left naming no cue goes,
    // an empty one too.
    if (show.folders) show.folders = show.folders.filter((f) => f.empty !== true);
    pruneShowFolders(show);
    return true;
  }, false, undefined, typedWrite);
}

/** Move a cue one slot up or down the rundown. One step never splits a folder (./showFolders.ts
 *  `stepInOrder`): inside a folder the cue swaps with its neighbour there, at the folder's edge it
 *  steps out of the folder where it stands, and outside one it steps over a whole folder at once. On
 *  a rundown with no folders it is the plain swap it always was. */
export function moveShowCue(showId: string, cueId: string, dir: -1 | 1): Show[] {
  return patchShow(showId, (show) => {
    const cues = show.cues ? stepInOrder(show.cues, show.folders, cueId, dir) : null;
    if (!cues) return false;
    show.cues = cues;
    pruneShowFolders(show);
    return true;
  });
}

/**
 * THE DRAG'S ONE WRITE (docs/CLIP_PLAYBACK_PLAN.md §7): move a cue, or a whole folder, to a place in
 * the rundown and set or clear the cue's folder in the same write, so a team production saves one
 * change however far the row went. It gathers a folder an older build split, never nests a folder,
 * and removes one the move empties. A cue that cannot play through is refused at a Play-through
 * folder's door, and `refused` says why, naming it.
 */
export function moveInRundown(showId: string, what: Movable, place: Place): { shows: Show[]; refused: string | null; error: string | null } {
  let refused: string | null = null;
  const { shows, error } = patchShowChecked(showId, (show) => {
    refused = placeRefusal(show, what, place);
    if (refused) return false;
    // A folder made empty moves in the folder list, among the other empty ones (#3393).
    const ordered = 'folderId' in what ? orderEmptyFolder(show.cues ?? [], show.folders, what.folderId, place) : null;
    if (ordered) {
      show.folders = ordered;
      pruneShowFolders(show);
      return true;
    }
    const moved = placeInOrder(show.cues ?? [], show.folders, what, place);
    if (!moved) return false;
    show.cues = moved;
    pruneShowFolders(show);
    return true;
  });
  return { shows, refused, error };
}

/** What an add into a held folder hears when the folder has gone meanwhile. */
const FOLDER_GONE = 'That folder is no longer in the rundown.';

/**
 * A NEW CUE INTO A HELD FOLDER (#3394): refused where a drop on the folder's header would be (a
 * Play-through folder), asked BEFORE the write changes anything, since a refused write hands back the
 * record it ran on. Null when it may go in.
 */
function newCueIntoRefusal(show: Show, cue: ShowCue, folderId: string): string | null {
  const refused = placeRefusal({ ...show, cues: [...(show.cues ?? []), cue] }, { cueId: cue.id }, { into: folderId });
  return refused === PLACE_GONE ? FOLDER_GONE : refused;
}

/**
 * Why a new graphic cue labelled `label` could not go into `folderId` of the stored production, or
 * null. For an add made of several writes (Upload image: the picture graphic, then its cues), asked
 * before the first, so a refused add writes nothing (#3398).
 */
export function newGraphicCueIntoRefusal(showId: string, folderId: string, label: string): string | null {
  const show = loadShows().find((s) => s.id === showId);
  return show ? newCueIntoRefusal(show, { id: uuid(), sourceId: '', label, values: {} }, folderId) : null;
}

/** The cues just added, last in the held folder in their order, as a drop on its header lands, in
 *  the same write. */
function landNewCueInto(show: Show, cueIds: readonly string[], folderId: string): void {
  const moved = placeInOrder(show.cues ?? [], show.folders, cueIds.length === 1 ? { cueId: cueIds[0] } : { cueIds: [...cueIds] }, { into: folderId });
  if (moved) show.cues = moved;
  pruneShowFolders(show);
}

/**
 * PASTE (docs/CLIP_PLAYBACK_PLAN.md §20.2), one write: copies land as new cues (./cueClipboard.ts),
 * and a cut MOVES the cues it holds, with their ids, as a dragged selection would. A paste into
 * another production than the one copied from, inside what was cut, or where a drop would be refused
 * is refused and writes nothing. `cueIds`: the cues it pasted, for the page to select.
 */
export function pasteInRundown(showId: string, clip: CueClip, place: Place): { shows: Show[]; refused: string | null; error: string | null; cueIds: string[] } {
  let refused: string | null = null;
  let cueIds: string[] = [];
  const { shows, error } = patchShowChecked(showId, (show) => {
    if (clip.showId !== showId) {
      refused = 'Cues paste into the production they were copied from.';
      return false;
    }
    if (clip.kind === 'cut') {
      const ids = clip.ids.filter((id) => show.cues?.some((c) => c.id === id));
      refused = !ids.length ? 'What was cut is no longer in the rundown.' : (cutPlaceRefusal(show.cues ?? [], ids, place) ?? placeRefusal(show, { cueIds: ids }, place));
      // The drag's sentence, in a paste's words.
      if (refused === PLACE_GONE) refused = 'The row to paste after has gone. Select a row and paste again.';
      if (refused) return false;
      const moved = placeInOrder(show.cues ?? [], show.folders, { cueIds: ids }, place);
      cueIds = ids;
      if (!moved) return false;
      show.cues = moved;
      pruneShowFolders(show);
      return true;
    }
    const pasted = pasteCopies(show, clip, place, uuid);
    if ('refused' in pasted) {
      refused = pasted.refused;
      return false;
    }
    show.cues = pasted.cues;
    show.folders = pasted.folders;
    pruneShowFolders(show);
    cueIds = pasted.added;
    return true;
  });
  return { shows, refused, error, cueIds };
}

/** What the ticked rows of a spreadsheet write (control/cueBook.ts): cues that take words, and new ones, each
 *  with the id its row holds, made like a cue that is there. */
export interface CueBookEdit {
  changes: { id: string; label?: string; values: Record<string, string> }[];
  adds: { like: string; at: Place; cues: { id: string; label: string; values: Record<string, string> }[] }[];
}

/** CUES IN A SPREADSHEET (docs/work-specs/type-on-graphic/spec.md): all of it in one write, or none. `edit`
 *  makes the list again from the production as it is stored at the write, and refuses another one. */
export function writeCueBook(showId: string, edit: (stored: Show) => CueBookEdit | string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const wanted = edit(show);
    if (typeof wanted === 'string') return wanted;
    // On copies, so that a refusal halfway leaves the record as it was.
    let cues = (show.cues ?? []).map((c) => ({ ...c }));
    let folders = show.folders;
    for (const { id, ...patch } of wanted.changes) {
      const cue = cues.find((c) => c.id === id);
      const done = cue ? patchCueFields(show, cue, patch) : 'A cue was removed.';
      if (typeof done === 'string') return done;
    }
    for (const { like, at, cues: rows } of wanted.adds) {
      const clip = copyClip({ id: showId, cues: show.cues, folders: show.folders }, [like]);
      if (clip?.kind !== 'copy') return 'A cue was removed.';
      if (rows.some((r) => cues.some((c) => c.id === r.id))) return 'A new cue is in the rundown already.';
      // Its own end and its message's receipt are the copied cue's alone.
      const { folderKey: _loose, auto: _ends, stagedFrom: _message, ...template } = clip.cues[0];
      const ids = rows.map((r) => r.id);
      const pasted = pasteCopies({ ...show, cues, folders }, { ...clip, folders: [], cues: rows.map((r) => ({ ...template, label: r.label, values: { ...template.values, ...r.values } })) }, at, () => ids.shift()!);
      if ('refused' in pasted) return pasted.refused;
      ({ cues, folders } = pasted);
    }
    if (!wanted.changes.length && !wanted.adds.length) return false;
    show.cues = cues;
    show.folders = folders;
    pruneShowFolders(show);
    return true;
  }, true);
}

/** A SUGGESTION'S TICKED CHANGES (docs/work-specs/change-show/spec.md): all of them in one write, or none.
 *  `edit` makes the list again from the production as it is stored at the write, and refuses another one
 *  (control/showChange.ts `agreedChange`); the production it answers is the stored one with those changes. */
export function writeShowChange(showId: string, edit: (stored: Show, deps: ReturnType<typeof separationDeps>) => Show | string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const next = edit(show, separationDeps(show));
    if (typeof next === 'string') return next;
    for (const key of Object.keys(show)) if (!(key in next)) delete (show as unknown as Record<string, unknown>)[key];
    Object.assign(show, next);
    return true;
  }, true);
}

/** Take these cues out of their folders, one write: each goes right after what stays of its folder,
 *  in no folder; a folder they empty goes, its cues standing where they were. */
export function takeCuesOutOfFolders(showId: string, cueIds: readonly string[]): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const cues = leaveFolders(show.cues ?? [], show.folders, cueIds);
    if (!cues) return false;
    show.cues = cues;
    pruneShowFolders(show);
    return true;
  });
}

/** Remove several cues in one write, by the rules one removal follows (`removeShowCue`): a graphic
 *  or server item left with no cue goes with them, and so does a folder. */
export function removeShowCues(showId: string, cueIds: readonly string[]): Show[] {
  return removeShowCuesChecked(showId, cueIds).shows;
}

export function removeShowCuesChecked(showId: string, cueIds: readonly string[]): { shows: Show[]; error: string | null } {
  const gone = new Set(cueIds);
  return patchShowChecked(showId, (show) => {
    const removed = (show.cues ?? []).filter((c) => gone.has(c.id));
    if (!removed.length) return false;
    show.cues = (show.cues ?? []).filter((c) => !gone.has(c.id));
    const used = new Set(show.cues.map((c) => c.sourceId));
    const orphaned = new Set(removed.map((c) => c.sourceId).filter((id) => !used.has(id)));
    show.graphics = show.graphics.filter((g) => !orphaned.has(g.id));
    if (show.playoutItems) show.playoutItems = show.playoutItems.filter((i) => !orphaned.has(i.id));
    pruneShowFolders(show);
    return true;
  });
}

/** Put a cue last in a folder, taking it out of any other: a drop on a collapsed folder's header,
 *  and the cue menu's "Move into". */
export function moveCueIntoFolder(showId: string, cueId: string, folderId: string): { shows: Show[]; refused: string | null; error: string | null } {
  return moveInRundown(showId, { cueId }, { into: folderId });
}

/**
 * Remove a cue - and, when it was its graphic's LAST cue, the pool graphic with it.
 *
 * The RUNDOWN is the whole truth about what a production holds (docs/PLAYOUT_DASHBOARD.md §5).
 * A pool graphic with no cues appears nowhere in it, yet it still ships in the published payload
 * and still loads as an iframe on its own layer in the output page - an orphan nobody could see
 * or reach once the layer list is gone. Pruning it here is what lets the rundown be the only list.
 */
export function removeShowCue(showId: string, cueId: string): Show[] {
  return patchShow(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue) return false;
    show.cues = (show.cues ?? []).filter((c) => c.id !== cueId);
    if (!show.cues.some((c) => c.sourceId === cue.sourceId)) {
      show.graphics = show.graphics.filter((g) => g.id !== cue.sourceId);
      // A playout item is pruned by the same rule: nothing survives out of sight of the rundown.
      if (show.playoutItems) show.playoutItems = show.playoutItems.filter((i) => i.id !== cue.sourceId);
    }
    // And a folder by the same rule again: its last cue gone, it goes too.
    pruneShowFolders(show);
    return true;
  });
}

// ── Folders (docs/CLIP_PLAYBACK_PLAN.md §6.5, §6.6 and §7) ───────────────────────────────────────
//
// A folder is made from cues and goes when its last cue leaves, so it has a place: its first cue's.
// The one exception is a folder made empty (`addEmptyFolder`), which stands after every cue until its
// first cue joins. Every write here keeps each folder's cues together (./showFolders.ts).

/** Why these cues cannot be in a Play-through folder, naming the first that cannot, or null. */
function throughProblem(show: Show, cues: readonly ShowCue[]): string | null {
  for (const cue of cues) {
    const why = throughRefusal(cue, show.playoutItems ?? [], cues);
    if (why) return why;
  }
  return null;
}

/**
 * NEW FOLDER FROM SELECTION: the chosen cues, in rundown order, become one folder, placed where the
 * first of them stood (right after another folder when that is inside one). It plays One by one until
 * the operator says otherwise, and takes a cue out of any folder it was in.
 */
export function addFolderFromSelection(showId: string, cueIds: readonly string[], name?: string): { shows: Show[]; folderId: string | null; error: string | null } {
  let folderId: string | null = null;
  const { shows, error } = patchShowChecked(showId, (show) => {
    const id = uuid();
    // Settled first, like every move: a folder an older build split is whole before it is cut from.
    const settled = settleFolders(show.cues ?? [], show.folders);
    const cues = foldSelection(settled.cues, new Set(cueIds), id);
    if (!cues) return false;
    const live = liveFolderIds(cues, settled.folders);
    const present = settled.folders.filter((f) => live.has(f.id));
    const folder: ShowFolder = { id, name: name?.trim() || nextFolderName(present), mode: 'manual' };
    show.cues = cues;
    show.folders = [...settled.folders, folder];
    pruneShowFolders(show);
    folderId = id;
    return true;
  });
  return { shows, folderId, error };
}

/**
 * NEW EMPTY FOLDER (#3382): a folder with no cue yet, so a rundown can be laid out (an OBS scene per
 * folder, say) before its graphics exist. It plays One by one, stands after every cue, and takes cues
 * as any folder does - a drag, Move into, a paste.
 */
export function addEmptyFolder(showId: string, name?: string): { shows: Show[]; folderId: string | null; error: string | null } {
  let folderId: string | null = null;
  const { shows, error } = patchShowChecked(showId, (show) => {
    const id = uuid();
    const live = liveFolderIds(show.cues ?? [], show.folders);
    const present = (show.folders ?? []).filter((f) => live.has(f.id));
    show.folders = [...(show.folders ?? []), { id, name: name?.trim() || nextFolderName(present), mode: 'manual', empty: true }];
    folderId = id;
    return true;
  });
  return { shows, folderId, error };
}

/** One folder of the record, when it has it. */
function folderOf(show: Show, folderId: string): ShowFolder | undefined {
  return show.folders?.find((f) => f.id === folderId);
}

/**
 * Rename a production. Only the displayed name changes: every link, cue and team row points at the
 * id, and the audience link was derived from the name once, at the first publish, so it stays.
 * A blank name keeps the old one, as a graphic's rename does.
 */
export function renameShowChecked(showId: string, name: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const next = name.trim();
    if (!next || show.name === next) return false;
    show.name = next;
    return true;
  });
}

export function renameFolder(showId: string, folderId: string, name: string): Show[] {
  return renameFolderChecked(showId, folderId, name).shows;
}

export function renameFolderChecked(showId: string, folderId: string, name: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const folder = folderOf(show, folderId);
    const next = name.trim();
    if (!folder || !next || folder.name === next) return false;
    folder.name = next;
    return true;
  });
}

/**
 * How a folder plays. Play through is refused while the folder holds anything but clips and audio
 * files, and the reason names the cue. A folder's end and slot stay when it plays another way, so
 * going back to Play through finds them as they were.
 */
export function setFolderMode(showId: string, folderId: string, mode: ShowFolder['mode']): { shows: Show[]; error: string | null } {
  let error: string | null = null;
  const shows = patchShow(showId, (show) => {
    const folder = folderOf(show, folderId);
    if (!folder || folder.mode === mode) return false;
    if (mode === 'through') {
      error = throughProblem(show, (show.cues ?? []).filter((c) => c.folderId === folderId));
      if (error) return false;
    }
    folder.mode = mode;
    return true;
  });
  return { shows, error };
}

/**
 * A Play-through folder's end and slot (plan §6.5). `null` goes back to the default and removes the
 * field: the last clip's own ending, and the clip default slot (layer 10 on the clip channel). A
 * channel or layer outside its range is refused rather than stored.
 */
export function setFolderPlayback(
  showId: string,
  folderId: string,
  patch: { end?: 'loop' | null; channel?: number | null; layer?: number | null },
): Show[] {
  return patchShow(showId, (show) => {
    const folder = folderOf(show, folderId);
    if (!folder) return false;
    const inRange = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
    if (typeof patch.channel === 'number' && !inRange(patch.channel, MIN_PLAYOUT_CHANNEL, MAX_PLAYOUT_CHANNEL)) return false;
    if (typeof patch.layer === 'number' && !inRange(patch.layer, MIN_PLAYOUT_LAYER, MAX_PLAYOUT_LAYER)) return false;
    // What it was, so choosing what is already chosen writes nothing (and saves nothing to a team).
    const before = JSON.stringify([folder.end, folder.slot]);
    if (patch.end === 'loop') folder.end = 'loop';
    else if (patch.end === null) delete folder.end;
    const slot: { channel?: number; layer?: number } = { ...(folder.slot ?? {}) };
    for (const key of ['channel', 'layer'] as const) {
      const value = patch[key];
      if (value === null) delete slot[key];
      else if (value !== undefined) slot[key] = value;
    }
    if (Object.keys(slot).length) folder.slot = slot;
    else delete folder.slot;
    return JSON.stringify([folder.end, folder.slot]) !== before;
  });
}

/** Set the stored starting state of a folder's collapse (see `ShowFolder.collapsed`). The product no
 *  longer calls it; specs seed an older production's record with it. */
export function setFolderCollapsed(showId: string, folderId: string, collapsed: boolean): Show[] {
  return patchShow(showId, (show) => {
    const folder = folderOf(show, folderId);
    if (!folder || !!folder.collapsed === collapsed) return false;
    if (collapsed) folder.collapsed = true;
    else delete folder.collapsed;
    return true;
  });
}

/** Remove a folder and KEEP its cues, where they stand, in no folder: one write. */
export function removeFolder(showId: string, folderId: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!folderOf(show, folderId)) return false;
    show.cues = unfold(show.cues ?? [], folderId);
    show.folders = (show.folders ?? []).filter((f) => f.id !== folderId);
    pruneShowFolders(show);
    return true;
  });
}

// ── Datasets (the Data workspace — docs/INTERACTIVE_PLAYOUT_PLAN.md D3) ──────

/** Each kind's starter columns. Labels matter: field binding matches a column's LABEL against
 *  a field's TITLE (case-insensitive), so the quiz preset spells its columns exactly as the
 *  quiz templates title their fields — a fresh quiz bank loads into every board with zero
 *  setup. Teams/roster presets are authoring conveniences; their load story arrives with the
 *  sports pilot (Phase 4). */
const DATASET_PRESETS: Record<ShowDataset['kind'], { name: string; labels: string[] }> = {
  quiz: { name: 'Quiz questions', labels: ['Question', 'Answer A', 'Answer B', 'Answer C', 'Answer D', 'Correct answer'] },
  // ONE ROW IS ONE TEAM, and a two-team board has an A side and a B side — so these labels are
  // the SIDELESS half of a scoreboard's field titles ("Team A" minus the side is "Team"), which
  // is what lets the operator pick a side and load a row into it. Every column here binds a
  // real field; 'Code' was dropped because a starter column that matches nothing teaches the
  // wrong thing about how the binding works.
  teams: { name: 'Teams', labels: ['Team', 'Score', 'Team colour', 'Team logo'] },
  roster: { name: 'Line-up', labels: ['Name', 'Number', 'Position'] },
  generic: { name: 'Data table', labels: ['Column 1', 'Column 2', 'Column 3'] },
};

/**
 * A kind's starter columns, for anything that needs the SHAPE without creating a table - the
 * Data tab's downloadable CSV template being the one caller. It reads this table rather than
 * carrying its own list, so a template file can never describe a shape the workspace itself
 * would not have made, and adding a column above changes both at once.
 */
export function datasetPreset(kind: ShowDataset['kind']): { name: string; labels: string[] } {
  return DATASET_PRESETS[kind];
}

function datasetOf(show: Show, datasetId: string): ShowDataset | undefined {
  return show.datasets?.find((d) => d.id === datasetId);
}

/** Create a dataset with its kind's starter columns and one empty row to type into. */
export function addShowDataset(
  showId: string,
  kind: ShowDataset['kind'],
  name?: string,
): { shows: Show[]; datasetId: string | null } {
  let datasetId: string | null = null;
  const shows = patchShow(showId, (show) => {
    const preset = DATASET_PRESETS[kind];
    const columns = preset.labels.map((label, i) => ({ key: `c${i}`, label }));
    const dataset: ShowDataset = { id: uuid(), name: name?.trim() || preset.name, kind, columns, rows: [{ id: uuid(), values: {} }] };
    show.datasets = [...(show.datasets ?? []), dataset];
    datasetId = dataset.id;
    return true;
  });
  return { shows, datasetId };
}

export function renameShowDataset(showId: string, datasetId: string, name: string): Show[] {
  return patchShow(showId, (show) => {
    const ds = datasetOf(show, datasetId);
    if (!ds) return false;
    ds.name = name;
    return true;
  });
}

export function removeShowDataset(showId: string, datasetId: string): Show[] {
  return patchShow(showId, (show) => {
    if (!show.datasets?.some((d) => d.id === datasetId)) return false;
    show.datasets = show.datasets.filter((d) => d.id !== datasetId);
    return true;
  });
}

export function addDatasetRow(showId: string, datasetId: string): { shows: Show[]; rowId: string | null } {
  let rowId: string | null = null;
  const shows = patchShow(showId, (show) => {
    const ds = datasetOf(show, datasetId);
    if (!ds) return false;
    const row: DatasetRow = { id: uuid(), values: {} };
    ds.rows = [...ds.rows, row];
    rowId = row.id;
    return true;
  });
  return { shows, rowId };
}

/** Patch one row's cells (column key -> value; merge, like cue values). */
export function updateDatasetRow(
  showId: string,
  datasetId: string,
  rowId: string,
  values: Record<string, string>,
): Show[] {
  return patchShow(showId, (show) => {
    const ds = datasetOf(show, datasetId);
    const row = ds?.rows.find((r) => r.id === rowId);
    if (!ds || !row) return false;
    // Only into columns the table still has: a cell edit held while its column was removed
    // elsewhere must not leave values under a key nothing shows (#3025).
    const columns = new Set(ds.columns.map((c) => c.key));
    const kept = Object.entries(values).filter(([key]) => columns.has(key));
    if (kept.length === 0) return false;
    row.values = { ...row.values, ...Object.fromEntries(kept) };
    return true;
  });
}

export function removeDatasetRow(showId: string, datasetId: string, rowId: string): Show[] {
  return patchShow(showId, (show) => {
    const ds = datasetOf(show, datasetId);
    if (!ds?.rows.some((r) => r.id === rowId)) return false;
    ds.rows = ds.rows.filter((r) => r.id !== rowId);
    return true;
  });
}

/** One past the highest column number in the table. */
function columnsEnd(ds: ShowDataset): number {
  return ds.columns.reduce((max, c) => Math.max(max, Number(c.key.slice(1)) + 1 || 0), 0);
}

export function addDatasetColumn(showId: string, datasetId: string, label: string): Show[] {
  return patchShow(showId, (show) => {
    const ds = datasetOf(show, datasetId);
    if (!ds) return false;
    // Keys are minted monotonically, never reused: values live under keys, so a removed
    // column's data must not resurface under a later one's.
    const next = Math.max(ds.nextColumn ?? 0, columnsEnd(ds));
    ds.columns = [...ds.columns, { key: `c${next}`, label: label.trim() || `Column ${ds.columns.length + 1}` }];
    ds.nextColumn = next + 1;
    // A save from before `nextColumn` can still hold a removed column's values under this key
    // (#3025); a new column starts empty.
    for (const row of ds.rows) delete row.values[`c${next}`];
    return true;
  });
}

export function renameDatasetColumn(showId: string, datasetId: string, columnKey: string, label: string): Show[] {
  return patchShow(showId, (show) => {
    const col = datasetOf(show, datasetId)?.columns.find((c) => c.key === columnKey);
    if (!col) return false;
    col.label = label;
    return true;
  });
}

export function removeDatasetColumn(showId: string, datasetId: string, columnKey: string): Show[] {
  return patchShow(showId, (show) => {
    const ds = datasetOf(show, datasetId);
    if (!ds?.columns.some((c) => c.key === columnKey)) return false;
    ds.nextColumn = Math.max(ds.nextColumn ?? 0, columnsEnd(ds));
    ds.columns = ds.columns.filter((c) => c.key !== columnKey);
    // Its values go with it (#3025).
    for (const row of ds.rows) delete row.values[columnKey];
    return true;
  });
}

/**
 * IMPORT a parsed table as a NEW dataset (docs/INTERACTIVE_PLAYOUT_PLAN.md, Phase 7).
 *
 * The file's header row becomes the COLUMN LABELS verbatim, which is the whole design: the
 * binding is by name (`datasetValuesForFields`), so a spreadsheet whose columns are already
 * called "Question" / "Answer A" binds to the quiz boards with no mapping step, and one whose
 * columns are called something else says so instead of pretending. What lands is ORDINARY
 * dataset rows — editable, synced with the production, with no link back to the file: a live file
 * dependency would put the show's data somewhere the show does not travel. A newer version of the
 * file replaces the table instead (`replaceShowDataset`).
 *
 * `kind` stays 'generic' unless the caller says otherwise, because kind only picks starter
 * columns and an import brings its own.
 */
export function importShowDataset(
  showId: string,
  table: { header: string[]; rows: string[][] },
  opts?: { name?: string; kind?: ShowDataset['kind'] },
): { shows: Show[]; datasetId: string | null; error: string | null } {
  const labels = table.header.map((h) => h.trim()).filter((h) => h !== '');
  if (labels.length === 0) {
    return { shows: loadShows(), datasetId: null, error: 'That file has no column names in its first row.' };
  }
  let datasetId: string | null = null;
  const shows = patchShow(showId, (show) => {
    // Columns follow the header's ORDER and count; a header cell that was blank is dropped
    // above, so its cells are dropped here too rather than landing under a nameless column
    // nothing can ever bind or edit.
    const keep = table.header.map((h, i) => [h.trim(), i] as const).filter(([h]) => h !== '');
    const columns: DatasetColumn[] = keep.map(([label], i) => ({ key: `c${i}`, label }));
    const rows: DatasetRow[] = table.rows.map((cells) => ({
      id: uuid(),
      values: Object.fromEntries(keep.map(([, from], i) => [`c${i}`, cells[from] ?? ''])),
    }));
    const dataset: ShowDataset = {
      id: uuid(),
      name: opts?.name?.trim() || 'Imported table',
      kind: opts?.kind ?? 'generic',
      // An import with no data rows still lands: the columns are the useful half and the
      // operator can type into them. One empty row so there is something to type into.
      rows: rows.length > 0 ? rows : [{ id: uuid(), values: {} }],
      columns,
    };
    show.datasets = [...(show.datasets ?? []), dataset];
    datasetId = dataset.id;
    return true;
  });
  return { shows, datasetId, error: null };
}

/** What a replace says when the table is no longer the one that was asked about. */
export const TABLE_CHANGED = 'The table changed meanwhile.';
/** One table for another of the same identity (./tableReplace.ts), only while it is still `was`, also where another
 *  tab saved since. */
export function replaceShowDataset(showId: string, was: ShowDataset, now: ShowDataset): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!sameValue(datasetOf(show, was.id), was)) return TABLE_CHANGED;
    show.datasets = show.datasets!.map((ds) => (ds.id === was.id ? structuredClone(now) : ds));
    return true;
  }, true);
}

/**
 * Save the production-data SEED — what Reset returns the live tree to.
 *
 * This is the ONE write that puts data values on the show record, and it is a deliberate
 * operator action ("Save as seed"), never something a value change triggers. That is the whole
 * anti-churn rule of docs/PRODUCTION_DATA_PLAN.md §2.1, enforced by there being no other door.
 */
export function setShowSeedData(showId: string, data: JsonObject | undefined): Show[] {
  return patchShow(showId, (show) => {
    if (data && Object.keys(data).length > 0) show.data = data;
    else delete show.data;
    return true;
  });
}

/**
 * Is this field one that prepared messages use? A prepared cue owns its values, and a binding on
 * its body or name field is the one live route into them, so such a field never takes a binding
 * (docs/work-specs/audience-flow/spec.md, "What protects the cue"). Checked inside the one binding
 * write below, so the Advanced rows, the bulk write and any later "Connect…" all meet it.
 * `graphic` is the pool graphic's NAME, as bindings are keyed.
 */
export function preparedMessageField(show: Pick<Show, 'graphics' | 'cues'>, graphic: string, fieldId: string): boolean {
  const ids = new Set(show.graphics.filter((g) => g.name === graphic).map((g) => g.id));
  return (show.cues ?? []).some((c) => ids.has(c.sourceId) && c.stagedFrom?.fields.includes(fieldId) === true);
}

/** Why a message may not be prepared into the fields its receipt names on `graphic`: one of them
 *  follows live data, which could change the prepared text on air. Null when none is bound or
 *  nothing is being prepared. The other half of
 *  `preparedMessageField`, checked where the cue is written (control/messageStaging.ts asks first). */
function boundMessageField(show: Pick<Show, 'bindings'>, graphic: Pick<SavedGraphic, 'name'>, receipt: MessageReceipt | undefined): string | null {
  const bound = show.bindings?.[graphic.name] ?? {};
  if (!receipt?.fields.some((f) => bound[f])) return null;
  return `“${graphic.name}” follows live data on its message or name, so a prepared message could change on air. Add a separate card for messages.`;
}

/** The one binding write (`withBindings`), with this record's refusals: a path on a field prepared
 *  messages use, or on a field a collection recipe maps (a shared value would overwrite a cue's
 *  own live candidate, E7.1). Shared by every setter below, so the Advanced rows, Bind all by title and
 *  Connect data cannot differ. A source no field follows any more, and that feeds no inbox, goes
 *  with its last field whichever door unbound it, so no reader keeps reading for nothing. */
function applyBindings(show: Show, entries: BindingEntry[]): { changed: boolean; refused: BindingEntry[] } {
  const before = show.bindings ?? {};
  let ownReaders: Set<string> | null = null;
  const readsOwn = (graphic: string) =>
    (ownReaders ??= new Set([...ownSheetGraphics(show, loadGraphics()), ...ownReaderHolds(show.id)])).has(graphic);
  const { bindings, refused } = withBindings(before, entries, (graphic, fieldId) => preparedMessageField(show, graphic, fieldId) || collectionFields(show.collections, graphic).has(fieldId) || readsOwn(graphic));
  if (bindings === before) return { changed: false, refused };
  if (Object.keys(bindings).length > 0) show.bindings = bindings;
  else delete show.bindings;
  pruneSources(show);
  return { changed: true, refused };
}

/**
 * The production's graphics that still read a Sheet in their own code (the retired block,
 * data-sources C6): in the design they play (the library record) or in the production's copy,
 * which a published output runs until Publish replaces it. The same reach as control/liveData.ts
 * `ownReaderGate`. Such a graphic takes no new binding, whatever the door: its block writes the
 * fields by their titles, so a binding would make two writers. Connect data… migrates it first.
 * A reader stopped while published stays here too until it is proven gone from every output
 * (`ownReaderStops`), whichever browser asks. The binding write also refuses what the Playout page
 * holds back for the published output (model/ownReaderHolds.ts): a frame that may still run the
 * reader after Publish.
 */
export function ownSheetGraphics(show: Pick<Show, 'graphics' | 'hostedSlug' | 'ownReaderStops'>, _library?: GraphicDoc[]): Set<string> {
  const out = new Set<string>(publishedReaderStops(show));
  // The copy is what plays (live-publishing G1 section 1), so only its script counts.
  for (const g of show.graphics) {
    if (hasLiveData(g.template.js ?? '')) out.add(g.name);
  }
  return out;
}

/** The graphics whose own reader was stopped while published and is not yet proven gone from every
 *  output (`Show.ownReaderStops`). Nothing while unpublished: no output runs then. */
export function publishedReaderStops(show: Pick<Show, 'hostedSlug' | 'ownReaderStops'>): string[] {
  return show.hostedSlug ? (show.ownReaderStops ?? []) : [];
}

/** Record on the production that graphics' own readers left what it publishes while published, or
 *  clear the graphics proven gone from every output (ProductionPage, data-sources C6). */
export function setOwnReaderStops(showId: string, edit: { add?: readonly string[]; clear?: readonly string[] }): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const before = show.ownReaderStops ?? [];
    const next = [...new Set([...before, ...(edit.add ?? [])])].filter((name) => !edit.clear?.includes(name));
    if (next.length === before.length && next.every((name, i) => name === before[i])) return false;
    if (next.length > 0) show.ownReaderStops = next;
    else delete show.ownReaderStops;
    return true;
  });
}

/** Drop the sources nothing reads, except one registered for its agent. */
function pruneSources(show: Show): void {
  if (!show.sources) return;
  const sources = show.sources.filter((s) => sourceInUse(show, s));
  if (sources.length > 0) show.sources = sources;
  else delete show.sources;
}

/** Bind a field to a production-data path, or unbind it with `null` — the operator's one and
 *  only override gesture (docs/PRODUCTION_DATA_PLAN.md §2.7). */
export function setFieldBinding(
  showId: string,
  graphic: string,
  fieldId: string,
  path: string | null,
): Show[] {
  return patchShowChecked(showId, (show) => applyBindings(show, [{ graphic, fieldId, path }]).changed, true).shows;
}

/** Bind several fields, possibly across several graphics, in ONE read-mutate-write cycle — what
 *  "Bind all by title" presses (docs/CONTROL_PANEL_ANY_GRAPHIC.md §5 row 10). A press that
 *  touches N fields must cost one write to the show record, not N: each `setFieldBinding` call
 *  is its own full load/parse/save of the whole shows store, which is fine for one field typed
 *  by hand but not for a bulk accept. */
export function setFieldBindings(
  showId: string,
  entries: { graphic: string; fieldId: string; path: string }[],
): Show[] {
  return patchShowChecked(showId, (show) => entries.length > 0 && applyBindings(show, entries).changed, true).shows;
}

/**
 * CONNECT DATA's one confirmation (data-sources C1b, AC-3): the source, new or reused, and the
 * reviewed mapping, in ONE write through the one binding path. A refused field (prepared messages
 * use it) is reported, never bound; when every entry is refused nothing is written at all.
 */
export function connectShowSource(
  showId: string,
  source: ShowSource,
  entries: BindingEntry[],
): { shows: Show[]; error: string | null; refused: BindingEntry[] } {
  let refused: BindingEntry[] = [];
  const result = patchShowChecked(showId, (show) => {
    const before = JSON.stringify([show.bindings, show.sources]);
    // A reused source keeps its record: its label, Pause and inbox are its own. A new one is
    // added first, so the binding write below keeps it exactly when a field follows it.
    if (!show.sources?.some((s) => s.id === source.id)) show.sources = [...(show.sources ?? []), source];
    refused = applyBindings(show, entries).refused;
    pruneSources(show);
    return JSON.stringify([show.bindings, show.sources]) !== before;
  }, true);
  return { ...result, refused };
}

/** Connect more graphics to a source the production already has, in one write. A graphic that is gone, or
 *  that has come to follow anything since it was offered, is left as it is. */
export function connectMoreGraphics(showId: string, sourceId: string, entries: BindingEntry[]): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!show.sources?.some((s) => s.id === sourceId)) return 'This source is no longer connected.';
    const open = entries.filter((e) => show.graphics.some((g) => g.name === e.graphic) && Object.keys(show.bindings?.[e.graphic] ?? {}).length === 0);
    return applyBindings(show, open).changed;
  }, true);
}

/** Connect every graphic of a list to a new source, or none ("Make my sheet"). `agrees` makes the list
 *  again from the production as it is stored at the write, and refuses another one. */
export function connectNewSheet(showId: string, source: FileShowSource | SheetShowSource, entries: BindingEntry[], agrees: (show: Show) => boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!agrees(show)) return 'The production has changed.';
    show.sources = [...(show.sources ?? []), source];
    const { changed, refused } = applyBindings(show, entries);
    return refused.length > 0 ? 'Some fields cannot be connected.' : changed;
  }, true);
}

/**
 * CONNECT DATA's one confirmation for a CONNECTOR, or for a JSON file, which holds the same
 * settings (docs/work-specs/playout-api-mapping/spec.md,
 * E5.2): the registration, new or reused with its new configuration (the recipe), and the reviewed
 * mapping, in one write. Called by control/connectorReview.ts `connectConnector` only, which builds
 * the configuration and lets through only a recipe `readSourceRecipe` reads (no other key can sit
 * in a show or an export). REVISION-FENCED: `fence` is the reused source's configuration as the
 * review read it (JSON). The whole write is refused when the stored source's configuration moved
 * since or it is held read-only (a later version), and when the incoming configuration is of a
 * later version, has no whole config revision, or carries a recipe whose envelope is not this
 * version's, for this source and revision (productionData `recipeEnvelopeError`; each output's
 * grammar is checked by connectorReview's `readSourceRecipe` before it calls here). A refused field
 * is reported, never bound.
 */
export function connectConnectorSource(
  showId: string,
  source: ExternalShowSource | FileShowSource,
  entries: BindingEntry[],
  fence: string | null,
): { shows: Show[]; error: string | null; refused: BindingEntry[] } {
  let refused: BindingEntry[] = [];
  const result = patchShowChecked(showId, (show) => {
    const at = show.sources?.findIndex((s) => s.id === source.id) ?? -1;
    const existing = at < 0 ? null : show.sources![at];
    const noun = source.kind === 'file' ? 'file' : 'connector';
    if (existing && (existing.kind !== source.kind || externalReadOnly(existing))) return `This ${noun} was set up by a later version, so it is read-only here.`;
    if ((existing ? JSON.stringify(existing.config) : null) !== fence) return `This ${noun} changed while the review was open. Read it again.`;
    // This build writes only a registration and recipe of its own versions, made for this source
    // and its config revision (the outputs' own grammar is connectorReview's `readSourceRecipe`).
    if (externalReadOnly(source)) return `This build cannot save a ${noun} of a later version.`;
    const { v, configRevision, mapping } = (source.config ?? {}) as { v?: unknown; configRevision?: unknown; mapping?: unknown };
    if (v !== 1 || typeof configRevision !== 'number' || !Number.isInteger(configRevision) || configRevision < 1) return `This ${noun} has no configuration this build reads.`;
    const problem = mapping === undefined || mapping === null ? null : recipeEnvelopeError(mapping, source.id, configRevision);
    if (problem) return `This mapping cannot be saved: ${problem}.`;
    const before = JSON.stringify([show.bindings, show.sources]);
    // A reused source keeps its Pause and id; its name and configuration are the review's.
    const next = existing ? { ...existing, label: source.label.trim() || existing.label, config: source.config } as ShowSource : source;
    show.sources = existing ? show.sources!.map((s, i) => (i === at ? next : s)) : [...(show.sources ?? []), next];
    refused = applyBindings(show, entries).refused;
    pruneSources(show);
    return JSON.stringify([show.bindings, show.sources]) !== before;
  }, true);
  return { ...result, refused };
}

/** Whether a connector registered for its agent can go: no collection and no graphic of the
 *  production reads it. A connection a removed graphic left behind does not hold it. */
export function canRemoveRegistered(show: Pick<Show, 'bindings' | 'collections' | 'graphics'>, source: ShowSource): boolean {
  if (source.kind !== 'external' || !source.registered || collected(show, source.id)) return false;
  return !sourcePaths(show.bindings, source.id).some((p) => show.graphics.some((g) => g.name === p.graphic));
}

/** Remove a connector registered for its agent that nothing reads (`canRemoveRegistered`). */
export function removeRegisteredSource(showId: string, sourceId: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const source = show.sources?.find((s) => s.id === sourceId);
    if (!source || !canRemoveRegistered(show, source)) return false;
    applyBindings(show, sourcePaths(show.bindings, sourceId).map((p) => ({ graphic: p.graphic, fieldId: p.fieldId, path: null })));
    show.sources = show.sources!.filter((s) => s.id !== sourceId);
    if (show.sources.length === 0) delete show.sources;
    return true;
  }, true);
}

/**
 * CONNECT DATA's one confirmation for Another system (data-sources C5): the reviewed mapping of
 * `api.` paths, with no source record (the data key is the production's one API source). A
 * refused field is reported, never bound.
 */
export function connectApiFields(showId: string, entries: BindingEntry[]): { shows: Show[]; error: string | null; refused: BindingEntry[] } {
  let refused: BindingEntry[] = [];
  const result = patchShowChecked(showId, (show) => {
    const fed = () => Object.values(show.bindings ?? {}).some((fields) => Object.values(fields).some(isApiPath));
    const before = fed();
    const applied = applyBindings(show, entries);
    refused = applied.refused;
    // The first connection starts the wait for its first value.
    if (show.feedQuietMs && !before && fed()) show.feedQuietSince = serverTime();
    return applied.changed;
  }, true);
  return { ...result, refused };
}

/** Change one source's record; `edit` answers null when there is nothing to change. */
function patchShowSource(showId: string, sourceId: string, edit: (source: ShowSource) => ShowSource | null): Show[] {
  return patchShowChecked(showId, (show) => {
    const at = show.sources?.findIndex((s) => s.id === sourceId) ?? -1;
    const next = at < 0 || externalReadOnly(show.sources![at]) ? null : edit(show.sources![at]);
    if (!next) return false;
    show.sources = show.sources!.map((s, i) => (i === at ? next : s));
    return true;
  }, true).shows;
}

/**
 * A MESSAGE SOURCE (data-sources C3): a Sheet tab whose rows, or a YouTube video whose comments or
 * chat, become message candidates. A Sheet already connected to fields gains `inbox` and keeps its
 * record; any other is added. One write, reported as the save layer answered it.
 */
export function addMessageSource(showId: string, source: ShowSource): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const existing = show.sources?.find((s) => s.id === source.id);
    if (existing) {
      if (existing.inbox) return false;
      show.sources = show.sources!.map((s) => (s.id === source.id ? ({ ...s, inbox: true } as ShowSource) : s));
      return true;
    }
    show.sources = [...(show.sources ?? []), { ...source, inbox: true } as ShowSource];
    return true;
  }, true);
}

/** Stop a source feeding Messages: the candidates it brought stay; a Sheet that fields still
 *  follow keeps reading for them, any other source goes. */
export function removeMessageSource(showId: string, sourceId: string): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const at = show.sources?.findIndex((s) => s.id === sourceId) ?? -1;
    if (at < 0 || !show.sources![at].inbox) return false;
    show.sources = show.sources!.map((s, i) => {
      if (i !== at || s.kind !== 'sheet') return s;
      const next = { ...s };
      delete next.inbox;
      return next;
    });
    if (show.sources[at].kind === 'youtube') show.sources = show.sources.filter((_, i) => i !== at);
    pruneSources(show);
    return true;
  }, true);
}

/** Pause or resume a source: paused, nothing is read and every value holds. */
export function setShowSourcePaused(showId: string, sourceId: string, paused: boolean): Show[] {
  return patchShowSource(showId, sourceId, (source) => {
    if (Boolean(source.paused) === paused) return null;
    const next = { ...source };
    if (paused) next.paused = true;
    else delete next.paused;
    return next;
  });
}

/**
 * ANOTHER SHEET IN PLACE OF ONE: every field that followed a value of `sourceId` follows the value of
 * the same name in `next`, in one write. `next` has an id of its own, so a page or the server still
 * reading the old Sheet finds its source gone and cannot write the old values back. A paused Sheet
 * keeps its place, since the new one would start reading, and so does one that also fills Messages.
 */
export function replaceShowSheet(showId: string, sourceId: string, next: SheetShowSource): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const at = show.sources?.findIndex((s) => s.id === sourceId) ?? -1;
    const old = show.sources?.[at];
    if (old?.kind !== 'sheet') return 'This source is no longer connected.';
    if (old.paused) return 'It is paused. Resume it first.';
    if (old.inbox) return 'It also fills Messages.';
    const from = `${sourcePrefix(sourceId, 'sheet')}.`;
    const to = `${sourcePrefix(next.id, 'sheet')}.`;
    show.sources = show.sources!.map((s, i) => (i === at ? next : s));
    show.bindings = Object.fromEntries(
      Object.entries(show.bindings ?? {}).map(([graphic, fields]) => [
        graphic,
        Object.fromEntries(Object.entries(fields).map(([field, path]) => [field, path.startsWith(from) ? to + path.slice(from.length) : path])),
      ]),
    );
    return true;
  }, true);
}

/** Rename a source for the operator. Its id, and so every connection, stays. */
export function renameShowSource(showId: string, sourceId: string, label: string): Show[] {
  const name = label.trim();
  return patchShowSource(showId, sourceId, (source) => (name === '' || source.label === name ? null : { ...source, label: name }));
}

/**
 * DISCONNECT fields of one pool graphic: each returns to the cue holding the value it last
 * showed, in every cue of that graphic, so nothing on screen jumps (sheet "The operator wins").
 * A source no field follows any more goes with its last field (`applyBindings`).
 */
export function disconnectShowFields(showId: string, graphic: Pick<SavedGraphic, 'id' | 'name'>, last: Record<string, string>): Show[] {
  return patchShowChecked(showId, (show) => {
    const fieldIds = Object.keys(last);
    const applied = applyBindings(show, fieldIds.map((fieldId) => ({ graphic: graphic.name, fieldId, path: null })));
    if (!applied.changed) return false;
    show.cues = (show.cues ?? []).map((c) => (c.sourceId === graphic.id ? { ...c, values: { ...c.values, ...last } } : c));
    return true;
  }, true).shows;
}

/**
 * Should this production's vote boards show the percentage figures WHILE the vote is running?
 *
 * Off is the shipped answer and the owner's (2026-08-30): most shows put a vote board up to
 * reveal a result, so the figures wait for Show result. This is the opt-in for the shows that
 * want the numbers moving on air, and it is one fact for the whole production rather than a
 * per-round choice, because it is a decision about how a show looks rather than about a vote.
 *
 * ABSENT means off, so no migration: an older record reads as off, which is what it did.
 */
export function setShowPollLiveFigures(showId: string, on: boolean): Show[] {
  return patchShow(showId, (show) => {
    if (on) show.pollLiveFigures = true;
    else delete show.pollLiveFigures;
    return true;
  });
}

/** The production's questions, as this build reads them (model/questions.ts `readQuestions`). */
export function showQuestions(show: Pick<Show, 'questions'>): ShowQuestion[] {
  return readQuestions(show.questions);
}

/**
 * Change the production's question list through one of model/questions.ts's list edits, applied to
 * the list as it is stored NOW (rebased like a prepare): two tabs each adding a question both keep
 * theirs. `edit` returns the new list, or a sentence when the edit cannot be made.
 */
export function setShowQuestions(
  showId: string,
  edit: (list: ShowQuestion[]) => ShowQuestion[] | string,
  /** The round of a Questions and answers this edit deletes, kept in `pastQaRounds`. */
  pastQaRound?: string,
): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const next = edit(readQuestions(show.questions));
    if (typeof next === 'string') return next;
    if (JSON.stringify(next) === JSON.stringify(readQuestions(show.questions))) return false;
    if (pastQaRound) show.pastQaRounds = [...new Set([...(show.pastQaRounds ?? []), pastQaRound])];
    if (next.length > 0) show.questions = next;
    else delete show.questions;
    return true;
  }, true);
}

/**
 * Hide a Word question's word, or show it again (interaction phase 6, W6), in ONE rebased write.
 * Hiding also takes the word out of the question's word cloud cue when it has one, so a word hidden
 * after "Add word cloud to rundown" never airs with the next Take. Showing it again changes only the
 * list: the next press puts it back with its count. A record write; nothing airs.
 */
export function setShowWordHidden(showId: string, questionId: string, key: string, hide: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const before = readQuestions(show.questions);
    const next = setWordHidden(before, questionId, key, hide);
    const listed = JSON.stringify(next) !== JSON.stringify(before);
    if (listed) show.questions = next;
    // W6, W11: off every cue that carries the question's words, on the record this write lands on.
    const scrubbed = scrubAudienceCues(show);
    return listed || scrubbed;
  }, true);
}

/**
 * Take these audience messages off every cue filled from one, in ONE rebased write: the fields the
 * message filled are emptied, its upvotes with them, and the cue no longer names it; a top list loses
 * the row and closes up. What hiding a Questions and answers' question does (audience-question-types
 * AC-5, AC-6). A cue on air keeps what it showed until Update.
 */
export function emptyMessageCues(showId: string, messageIds: ReadonlySet<string>): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    let changed = false;
    for (const cue of show.cues ?? []) {
      if (dropRows(cue, messageIds)) changed = true;
      if (!cue.stagedFrom || !messageIds.has(cue.stagedFrom.candidateId)) continue;
      cue.values = { ...cue.values, ...Object.fromEntries(cue.stagedFrom.fields.map((f) => [f, ''])) };
      delete cue.stagedFrom;
      changed = true;
    }
    return changed;
  }, true);
}

/** Write these messages' new words (by id) on every top list row still holding the old ones, in ONE
 *  rebased write (model/questionRows.ts). A record write; nothing airs. */
export function rewordQuestionRows(showId: string, bodies: ReadonlyMap<string, string>): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    let changed = false;
    for (const cue of show.cues ?? []) for (const [id, body] of bodies) if (rewordRow(cue, id, body)) changed = true;
    return changed;
  }, true);
}

/**
 * Reveal a quiz's closed count (`round`), or take the reveal back (null), in ONE rebased write
 * (audience-question-types AC-3). Taking it back empties the answer from every cue carrying the quiz
 * in the same write (quizCues.ts); revealing writes no cue: the result press that follows does. A
 * record write; nothing airs.
 */
export function setShowQuizRevealed(showId: string, questionId: string, round: string | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const before = readQuestions(show.questions);
    const next = setQuizRevealed(before, questionId, round);
    if (JSON.stringify(next) === JSON.stringify(before)) return false;
    show.questions = next;
    return true;
  }, true);
}

/** Change the phone page's title or waiting text (Show.joinPage). An empty value means the default
 *  and is not stored. */
export function setShowJoinPage(showId: string, patch: { title?: string; waiting?: string }): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const next = { ...(show.joinPage ?? {}) };
    for (const key of ['title', 'waiting'] as const) {
      if (!(key in patch)) continue;
      const value = (patch[key] ?? '').slice(0, JOIN_PAGE_LIMITS[key]);
      if (value.trim()) next[key] = value;
      else delete next[key];
    }
    if (JSON.stringify(next) === JSON.stringify(show.joinPage ?? {})) return false;
    if (Object.keys(next).length > 0) show.joinPage = next;
    else delete show.joinPage;
    return true;
  }, true);
}

/**
 * The cue `adopt` names, while it is still on the record being written as the untouched sample cue
 * of its graphic that it was when the press read it (model/seedCue.ts) and no question's result
 * uses it. Another tab or operator may have edited it or staged onto it meanwhile, and then it is
 * theirs: it is no longer adopted or removed as a sample (#2683). The Join plan's own rule for a
 * card's cues (model/joinCues.ts `planJoinCue`) still applies after that.
 */
function sampleCue(show: Show, adopt: string | null | undefined): ShowCue | undefined {
  if (!adopt || mappedCueIds(show).has(adopt)) return undefined;
  const cue = show.cues?.find((c) => c.id === adopt);
  const graphic = cue && show.graphics.find((g) => g.id === cue.sourceId);
  return graphic && untouchedSeed(cue as ShowCue & Record<string, unknown>, graphic.name, seedValues(graphic.template.fields)) ? cue : undefined;
}

/**
 * "Add results to rundown" and Stop's final counts (interaction phase 3, S1 to S9): write a
 * question's result into its one result cue, deciding update or add on the production as stored
 * NOW (a rebased write, S4), so a second press, another tab or a synced second operator updates the
 * cue the first press made. `valuesFor` gives the result values for a graphic's fields, or null when
 * it cannot take them. `chosen` is a graphic the operator just picked, remembered in the same
 * write; `adopt` is a cue already on that graphic (a catalog board's seeded cue) to use as the
 * result cue instead of adding one. `closeOnly` (Stop, S7) writes only into an existing result cue
 * and never adds. Only result values are written (S9). A vote's cues on other graphics get the same
 * result in the same write (#4093). Nothing airs: this writes the record.
 */
export function stageShowResult(
  showId: string,
  questionId: string,
  opts: {
    /** `html`: the graphic's document, passed on the write only (the language a vote's count line is
     *  worded in, #3419); whether a graphic can take the values never depends on it. */
    valuesFor: (fields: readonly { field: string; title?: string }[], html?: string, show?: Show) => Record<string, string> | null;
    label: string;
    chosen?: string | null;
    adopt?: string | null;
    closeOnly?: boolean;
    /** Which remembered graphic a pick is kept in: a vote's (default) or a word cloud's. */
    target?: ResultTargetKey;
    /** False keeps a pick out of every remembered target: a leaderboard is picked at each press. */
    remember?: boolean;
    /** The answer an Open question's lower third shows, recorded on its cue (`ShowCue.stagedFrom`)
     *  for the graphic the write lands on; null clears it. Absent leaves the cue's receipt alone. */
    stagedFrom?: (fields: readonly { field: string; title?: string }[]) => MessageReceipt | null;
    /** A rewrite of an answer's cue writes only while the cue still holds that answer (its receipt
     *  names it), on the record as stored: one shown meanwhile is left alone. */
    holding?: string;
    /** The operator's press (#3422): on a graphic that also has a Join link field, the production's
     *  current link for its join name AS STORED goes into the same cue, so a name another tab took
     *  meanwhile is never written as a dead link. No join name leaves the field as it is. */
    joinLink?: (joinSlug: string) => string;
  },
): { shows: Show[]; error: string | null; outcome: () => { plan: ResultPlan | null; cueId: string | null } } {
  // The write is REBASED: the mutator runs on this tab's copy, then again on the stored record when
  // the write lands, so it must give the same answer for the same record. The new cue's id is made
  // once, here, and `outcome` reads what the LAST run decided, which after commitDurableWrites is
  // the stored write's (S15).
  let plan: ResultPlan | null = null;
  let cueId: string | null = null;
  const newId = uuid();
  // Stop's close-only write must reach the stored record even when this tab's copy has no link
  // yet (S13): its first pass then changes nothing but still returns true, so the rebased pass
  // runs and decides. A team production is not rebased (its merge carries the link), so it skips.
  let firstPass = true;
  const rebasedHere = (show: Show) => !show.teamId && !teamShowIds().has(showId);
  const { shows, error } = patchShowChecked(showId, (show) => {
    const local = firstPass;
    firstPass = false;
    // Asked of the record this pass writes: what a graphic can take may depend on it (a quiz's own
    // question, audience-question-types D3).
    const takes = (fields: readonly { field: string; title?: string }[]) => opts.valuesFor(fields, undefined, show) !== null;
    const p = planResultCue(show, questionId, takes, opts.chosen, opts.target);
    plan = p;
    cueId = null;
    if (opts.closeOnly && p.kind !== 'update') return local && rebasedHere(show);
    if (opts.holding !== undefined && (p.kind !== 'update' || show.cues?.find((c) => c.id === p.cueId)?.stagedFrom?.candidateId !== opts.holding)) {
      plan = { kind: 'choose', replaced: null };
      return local && rebasedHere(show);
    }
    if (p.kind === 'choose') return false;
    const graphic = show.graphics.find((g) => g.id === p.graphicId)!;
    const values = { ...opts.valuesFor(graphic.template.fields ?? [], graphic.template.html, show)! };
    const linkField = opts.joinLink && show.joinSlug ? joinLinkField(graphic.template.fields ?? []) : null;
    if (linkField) values[linkField] = opts.joinLink!(show.joinSlug!);
    // A receipt is a prepared message: refused on a bound field, on the record as stored (rebased).
    const receipt = opts.stagedFrom?.(graphic.template.fields ?? []) ?? undefined;
    const bound = boundMessageField(show, graphic, receipt);
    if (bound) return bound;
    // Moved by Change: the cue it leaves keeps no answer (a lower third's, or a wall's cards), so
    // nothing it held can stay takeable.
    if (opts.stagedFrom && p.kind === 'add' && p.replaced === 'moved') {
      const left = show.cues?.find((c) => c.id === readResultCues(show.resultCues)[questionId]);
      if (left?.stagedFrom) {
        left.values = { ...left.values, ...Object.fromEntries(left.stagedFrom.fields.map((f) => [f, ''])) };
        delete left.stagedFrom;
      }
    }
    let cue = p.kind === 'update' ? show.cues?.find((c) => c.id === p.cueId) : undefined;
    const adopt = sampleCue(show, opts.adopt);
    if (!cue && adopt?.sourceId === graphic.id) cue = adopt;
    // A picked board's sample cue that this write does not use goes with it: one press, one cue.
    if (adopt && cue !== adopt) show.cues = (show.cues ?? []).filter((c) => c !== adopt);
    if (cue) {
      cue.values = { ...cue.values, ...values };
      if (p.kind === 'add') cue.label = opts.label;
    } else {
      cue = { id: newId, sourceId: graphic.id, label: opts.label, values: { ...seedValues(graphic.template.fields), ...values } };
      show.cues = appendCue(show.cues ?? [], cue);
    }
    cueId = cue.id;
    // On the cue as the record holds it: appending may have placed a copy.
    const held = show.cues?.find((c) => c.id === cueId);
    if (opts.stagedFrom && held) {
      if (receipt) held.stagedFrom = { ...receipt, fields: [...receipt.fields] };
      else delete held.stagedFrom;
    }
    mapResultCue(show, questionId, cue.id, opts.target);
    writeOtherVoteCues(show, questionId, cue.id, (fields, html) => opts.valuesFor(fields, html, show), opts.target);
    // An explicit pick is remembered, whether it added a cue or landed on the one already there (S5).
    if (opts.chosen && opts.remember !== false && takes(show.graphics.find((g) => g.id === opts.chosen)?.template.fields ?? [])) show[opts.target ?? 'resultTarget'] = opts.chosen;
    return true;
  }, true);
  return { shows, error, outcome: () => (error ? { plan: null, cueId: null } : { plan, cueId }) };
}

/**
 * "Add Join card to rundown" on a Join card already in the pool (control/audiencePickers.ts
 * `planJoinCue`, decided on the record as stored when the write runs): the card's Join cue gets
 * the production's current link, or the card gets one cue holding it. One Join cue per card, so a
 * second press, a renamed link or a reload never adds a blank or second cue. An explicit pick
 * (`chosen`) is remembered as `joinTarget`. A card with a Question field (and no Options) also
 * takes `question`, the one selected on the Interaction page (#3422); null leaves it as it is.
 * Nothing airs.
 */
export function stageShowJoin(
  showId: string,
  link: string,
  opts: { chosen?: string | null; adopt?: string | null; question?: string | null } = {},
): { shows: Show[]; error: string | null; outcome: () => { plan: JoinPlan | null; cueId: string | null; question: string | null } } {
  let plan: JoinPlan | null = null;
  let cueId: string | null = null;
  // The question this write put on the cue, or null when it put none (no Question field, or a
  // prepared cue that keeps its own), so the note never names a question the cue does not hold.
  let question: string | null = null;
  const newId = uuid();
  const { shows, error } = patchShowChecked(showId, (show) => {
    const p = planJoinCue(show, opts.chosen ?? null, sampleCue(show, opts.adopt)?.id ?? null);
    plan = p;
    cueId = null;
    question = null;
    if (p.kind !== 'update' && p.kind !== 'add') return false;
    const graphic = show.graphics.find((g) => g.id === p.graphicId)!;
    const field = joinLinkField(graphic.template.fields ?? [])!;
    const values: Record<string, string> = { [field]: link };
    let cue = p.kind === 'update' ? show.cues?.find((c) => c.id === p.cueId) : undefined;
    // The question goes only into the card's own Join cue: one this press labelled before, its
    // untouched sample cue, or a new one. A cue the operator prepared and the plan found by its
    // empty link keeps the question typed into it.
    const own = !cue || cue.label === JOIN_CUE_LABEL || untouchedSeed(cue as ShowCue & Record<string, unknown>, graphic.name, seedValues(graphic.template.fields));
    const asks = opts.question && own ? joinQuestionField(graphic.template.fields ?? []) : null;
    if (asks) {
      values[asks] = opts.question!;
      question = opts.question!;
    }
    if (cue) {
      cue.values = { ...cue.values, ...values };
      // The cue it fills is the Join cue from now on, found by its label on the next press.
      cue.label = JOIN_CUE_LABEL;
    } else {
      cue = { id: newId, sourceId: graphic.id, label: JOIN_CUE_LABEL, values: { ...seedValues(graphic.template.fields), ...values } };
      show.cues = appendCue(show.cues ?? [], cue);
    }
    cueId = cue.id;
    if (opts.chosen && opts.chosen === graphic.id) show.joinTarget = graphic.id;
    return true;
  }, true);
  return { shows, error, outcome: () => (error ? { plan: null, cueId: null, question: null } : { plan, cueId, question }) };
}

/**
 * After the link's name changed, the operator's one press moves every cue whose Join link still
 * leads to an old name onto the current link, `toLink` for the name `toSlug`
 * (./joinCues.ts `relinkJoinCues`). Values only: nothing airs, and a cue on air keeps what it shows
 * until its ✎ Update. Decided on the record as stored when the write runs, so a cue another tab
 * added is moved too, and a name another tab claimed since is never written over or away; read
 * `outcome()` after the durable write settles for how many moved.
 */
export function relinkShowJoinCues(
  showId: string,
  fromSlugs: readonly string[],
  toSlug: string,
  toLink: string,
): { shows: Show[]; error: string | null; outcome: () => number } {
  let moved = 0;
  // This tab's copy may be behind the stored record: its pass still lets the stored pass decide.
  let firstPass = true;
  const { shows, error } = patchShowChecked(showId, (show) => {
    const local = firstPass;
    firstPass = false;
    moved = 0;
    if (show.joinSlug !== toSlug) return 'The link name changed in another tab. Look at it and try again.';
    moved = relinkJoinCues(show, fromSlugs.filter((s) => s !== toSlug), toLink);
    return moved > 0 || (local && !show.teamId && !teamShowIds().has(showId));
  }, true);
  return { shows, error, outcome: () => (error ? 0 : moved) };
}

/** Mark the production as having a host page (`Show.hostPage`). One write, the first time. */
export function setShowHostPage(showId: string): Show[] {
  return patchShow(showId, (show) => {
    if (show.hostPage) return false;
    show.hostPage = true;
    return true;
  });
}

/** Tick or untick a graphic for the host page (`Show.hostPicks`); `null` gives it back its start. */
export function setShowHostPick(showId: string, graphicId: string, on: boolean | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if ((show.hostPicks?.[graphicId] ?? null) === on) return false;
    const { [graphicId]: _was, ...rest } = show.hostPicks ?? {};
    const picks = on === null ? rest : { ...rest, [graphicId]: on };
    if (Object.keys(picks).length) show.hostPicks = picks;
    else delete show.hostPicks;
    return true;
  });
}

/** Remember where messages go (Show.messageTarget), or forget it with `null`. Part of a prepare,
 *  so it is rebased like the prepare: a Messages tab behind a binding must not write it away. */
export function setShowMessageTarget(showId: string, graphicId: string | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if ((show.messageTarget ?? null) === graphicId) return false;
    if (graphicId) show.messageTarget = graphicId;
    else delete show.messageTarget;
    return true;
  }, true);
}

/**
 * Write the production's control profile, in its CANONICAL form (model/profile.ts).
 *
 * It canonicalizes on the way in rather than trusting the caller, so two authoring gestures that
 * mean the same thing leave the same bytes on the record — which is what keeps a sync layer from
 * seeing a change where an operator made none.
 *
 * IT REFUSES TO OVERWRITE A PROFILE THIS BUILD CANNOT READ, and that refusal is the whole reason
 * the setter lives here rather than in whichever surface authors profiles. "An unknown version
 * degrades to read-only" is only a guarantee if there is ONE write path that enforces it; left to
 * a UI it would be a comment, and the first build to open a newer production would quietly erase
 * a profile it did not understand. Returns the shows unchanged in that case.
 */
export function setShowProfile(showId: string, profile: ShowProfile): { shows: Show[]; refused: boolean; error: string | null } {
  let refused = false;
  const written = patchShowChecked(showId, (show) => {
    if (readShowProfile(show.profile).status === 'read-only') {
      refused = true;
      return false;
    }
    show.profile = serializeShowProfile(profile);
    return true;
  });
  // The refusal is REPORTED rather than swallowed, on the `createShowNamedChecked` precedent: a
  // surface that showed "Saved" over a write that never happened is the worse half of this bug.
  return { ...written, refused };
}

/**
 * Delete the production's control profile — ONE action, which is the contract the road reserved
 * (docs/CONTROL_PANEL_ROAD.md §3): removing the profile must always leave the COMPLETE generated
 * panel, which stays the recovery surface and the default on every surface that renders one.
 *
 * The key goes entirely rather than becoming an empty profile, so "no profile" is one state: a
 * production that never had one and a production whose profile was deleted are byte-identical.
 *
 * IT REFUSES A PROFILE THIS BUILD CANNOT READ, exactly as `setShowProfile` does, and for a reason
 * that is easy to miss: on an older build a newer profile is INVISIBLE - every surface reads it as
 * null and renders the generated panel - so "delete the profile" would be an operator removing
 * something they were never shown, and the newer build's bytes would be gone for good. Read-only
 * has to hold at both doors or it holds at neither. Removing such a profile is done on a build
 * that can read it.
 */
export function deleteShowProfile(showId: string): { shows: Show[]; refused: boolean; error: string | null } {
  let refused = false;
  const written = patchShowChecked(showId, (show) => {
    if (!show.profile) return false;
    if (readShowProfile(show.profile).status === 'read-only') {
      refused = true;
      return false;
    }
    delete show.profile;
    return true;
  });
  return { ...written, refused };
}

/** Set (or clear, with undefined) the production's unified look. */
export function setShowLook(showId: string, look: ProjectBrand | undefined): Show[] {
  return patchShow(showId, (show) => {
    if (look) show.look = look;
    else delete show.look;
    return true;
  });
}

/** The first time a look with a logo is asked for, its logo is part of it (`Show.lookLogo`). */
function chooseLogo(show: Show): void {
  if (show.lookLogo === undefined && show.look?.logo) show.lookLogo = true;
}

/** Turn the look's logo on or off, by hand. Nothing reaches air, as with the rest of the look. */
export function setShowLookLogo(showId: string, on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (show.lookLogo === on) return false;
    show.lookLogo = on;
    return true;
  });
}

/** TURN THE PRODUCTION LOOK ON OR OFF (phase 3). On writes `lookApplied` and, when given, the look
 *  it applies (the saved brand `brandId` names, copied here at activation); Off removes the
 *  activation only, keeping the look, so the join page and the wizard keep it. Nothing reaches air:
 *  the next Take or Update of each graphic, or "Send to on-air graphics", carries the result. */
export function setShowLookApplied(showId: string, on: boolean, look?: ProjectBrand): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!on) {
      if (!show.lookApplied) return false;
      delete show.lookApplied;
      return true;
    }
    if (look) show.look = look;
    if (!show.look) return 'Choose a typeface or a brand first.';
    chooseLogo(show);
    show.lookApplied = true;
    return true;
  });
}

/** THE LOOK PANEL'S EDIT (phase 3): the production's look replaced by `look`, and the brand it was
 *  taken from named (`brandId`: a saved brand's id, null for a look edited by hand, which no
 *  longer is that brand, undefined to leave it). Whether it reaches air is `lookApplied`'s. */
export function editShowLook(showId: string, look: ProjectBrand, brandId?: string | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const same = JSON.stringify(show.look ?? null) === JSON.stringify(look) && (brandId === undefined || (show.brandId ?? null) === brandId);
    if (same) return false;
    show.look = look;
    if (brandId) chooseLogo(show);
    if (brandId) show.brandId = brandId;
    else if (brandId === null) delete show.brandId;
    return true;
  });
}

/** "CLEAR EXCEPTIONS" (phase 3): every `keepStyle` in the production goes, at graphic and cue
 *  scope, and nothing else of any record: the look then reaches every graphic that paints with it.
 *  A record a later build wrote is kept as it is (counted in `unread`), as every door refuses it. */
export function clearStyleExceptions(showId: string): { shows: Show[]; error: string | null; cleared: number; unread: number } {
  let cleared = 0;
  let unread = 0;
  const result = patchShowChecked(showId, (show) => {
    for (const target of [...show.graphics, ...(show.cues ?? [])]) {
      const read = readAdjust(target.adjust);
      if (read.status === 'read-only') {
        unread += 1;
        continue;
      }
      if (read.status !== 'ok' || !read.record.keepStyle) continue;
      if (writeAdjust(target, { keepStyle: null }) === true) cleared += 1;
    }
    return cleared > 0;
  });
  return { ...result, cleared, unread };
}

/** Point the production at a saved BRAND (or clear it, with undefined). The reference the
 *  wizard's chooser preselects; `setShowLook` above still records the captured copy. */
export function setShowBrand(showId: string, brandId: string | undefined): Show[] {
  return patchShow(showId, (show) => {
    if (brandId) show.brandId = brandId;
    else delete show.brandId;
    return true;
  });
}

/** Record (or clear, with undefined) a show's browser-output slug after (un)publishing.
 *  Publishing also stamps publishedAt and `record`, the digest of the record the publish was
 *  built from (`publishControlShow` answers it); clearing removes both (nothing is live any more). */
export function setShowOutputSlug(showId: string, slug: string | undefined, record?: string): Show[] {
  return patchShow(showId, (show, at) => {
    if (slug) {
      show.outputSlug = slug;
      // Nothing could write before this: a feed's silence counts from here.
      if (show.feedQuietMs && !show.publishedAt) show.feedQuietSince = serverTime();
      // The SAME instant the write is stamped with, so a freshly published record reads clean.
      show.publishedAt = at;
      if (record) show.publishedRecord = record;
      else delete show.publishedRecord;
    } else {
      delete show.outputSlug;
      delete show.publishedAt;
      delete show.publishedRecord;
      // `outputOpenedAt` stays: the URL somebody set their browser source to outlives the
      // publication (control_show_identity, migration 0040), so a re-publish hands the same slug
      // back and that source reports in again.
    }
    return true;
  });
}

/** Note that the operator has TAKEN the output URL - copied the link, or downloaded the
 *  template file that wraps it. Stamped once and left alone: the fact being recorded is that an
 *  output was set up at all, not when it was last touched. */
export function noteShowOutputOpened(showId: string): Show[] {
  return patchShow(showId, (show, at) => {
    if (show.outputOpenedAt) return false;      // already known - nothing to write
    show.outputOpenedAt = at;
    return true;
  });
}

/**
 * Record (or clear, with undefined) the AUDIENCE capabilities after (un)publishing.
 *
 * Both slugs travel together because they are minted together, by the database, at publish: the
 * app never chooses one, it reads back what was assigned. Kept separate from
 * `setShowOutputSlug` so the audience plane can be absent from a production that has one -
 * an older server has no 0035 columns to read back, and that must degrade to "no join link",
 * never to a broken publish.
 */
export function setShowAudienceSlugs(
  showId: string,
  slugs: { joinSlug?: string | null; presenterSlug?: string | null } | undefined,
): Show[] {
  return patchShow(showId, (show) => {
    if (slugs?.joinSlug) show.joinSlug = slugs.joinSlug;
    else delete show.joinSlug;
    if (slugs?.presenterSlug) show.presenterSlug = slugs.presenterSlug;
    else delete show.presenterSlug;
    return true;
  });
}

/** Move a graphic one slot up or down the rundown. */
// ── Playout layers (docs/PLAYOUT_DASHBOARD.md §5) ──────────────────────────────────────────
//
// A pool graphic airs on a layer NUMBER the operator types, not on one derived from its
// position in the pool. CasparCG offers 1-100 and a teaching install's rundowns live around
// 20, so counting starts there: the first graphic is 20, the next 21, and so on. Distinct by
// construction (owner decision, 2026-08-05) — two graphics on one layer replace each other on
// air, and nothing is gained by starting from a state the operator has to repair. The number
// stays fully editable; nobody has to think about it.

/**
 * Which pool graphics SHARE a layer, keyed by that layer. The surface says so rather than letting
 * it be found live; what a Take does there is `layerPeers` (docs/PLAYOUT_DASHBOARD.md §5).
 * Defaulting everything to one number is the deliberate choice; this is what keeps it honest.
 */
export function duplicateLayers(graphics: SavedGraphic[]): Map<number, SavedGraphic[]> {
  const byLayer = new Map<number, SavedGraphic[]>();
  for (const g of graphics) {
    const layer = graphicLayer(g);
    byLayer.set(layer, [...(byLayer.get(layer) ?? []), g]);
  }
  return new Map([...byLayer].filter(([, gs]) => gs.length > 1));
}

/** Set one pool graphic's playout layer. Out-of-range values clamp rather than refuse — the
 *  control is a number input and a half-typed "1" must not be rejected mid-keystroke. */
export function setShowGraphicLayer(showId: string, graphicId: string, layer: number): Show[] {
  const all = readEditable();
  const show = all.find((s) => s.id === showId && !s.deleted);
  const graphic = show?.graphics.find((g) => g.id === graphicId);
  if (show && graphic) {
    const clamped = Math.min(MAX_PLAYOUT_LAYER, Math.max(MIN_PLAYOUT_LAYER, Math.round(layer) || DEFAULT_PLAYOUT_LAYER));
    graphic.layer = clamped;
    show.updatedAt = nowIso();
    saveAll(all);
  }
  return all.filter((s) => !s.deleted);
}

/**
 * Set ONE cue's playout layer. Every cue of a pool graphic airs on that graphic's layer, so a
 * layer is a cue's own only while the graphic has no other cue: then the graphic moves, as before.
 * When other cues share the graphic, this cue gets its own copy of it on the new layer and the
 * other cues stay where they are, so two lower thirds of one design can be on air together.
 * Refused while the cue is on air (its picture would be left behind on the old layer), shows a
 * live candidate, or was saved by a newer version.
 */
export function setCueLayer(showId: string, cueId: string, layer: number): { shows: Show[]; error: string | null } {
  const id = uuid();
  return patchShowChecked(showId, (show) => {
    const cue = show.cues?.find((c) => c.id === cueId);
    if (!cue || !isGraphicCue(cue)) return false;
    const graphic = show.graphics.find((g) => g.id === cue.sourceId);
    if (!graphic) return false;
    const clamped = Math.min(MAX_PLAYOUT_LAYER, Math.max(MIN_PLAYOUT_LAYER, Math.round(layer) || DEFAULT_PLAYOUT_LAYER));
    if (graphicLayer(graphic) === clamped) return false;
    const shared = (show.cues ?? []).some((c) => c.id !== cue.id && isGraphicCue(c) && c.sourceId === graphic.id);
    if (!shared) {
      graphic.layer = clamped;
      return true;
    }
    if (sceneAirCues.get(show.id)?.().has(cue.id)) return `Take "${cue.label}" off air before you move it to another layer.`;
    if (cue.selection !== undefined) return `"${cue.label}" shows a live candidate, so it cannot get its own layer.`;
    if (cue.typed !== undefined && typedReadOnly(cue)) return `"${cue.label}" was saved by a newer version, so its layer cannot be changed here.`;
    addPoolCopy(show, graphic.id, { id, base: graphic.name, layer: clamped });
    cue.sourceId = id;
    return true;
  });
}

/** Whether an uploaded picture stays on air when the next one is taken (./staysOn.ts), in one write. */
export function setCueStaysOn(showId: string, cueId: string, on: boolean): { shows: Show[]; error: string | null } {
  const id = uuid();
  return patchShowChecked(showId, (show) => setStaysOn(show, cueId, on, { id, onAir: sceneAirCues.get(show.id)?.().has(cueId) ?? false }));
}

export function moveShowGraphic(showId: string, graphicId: string, dir: -1 | 1): Show[] {
  const all = readEditable();
  const show = all.find((s) => s.id === showId);
  if (show) {
    const i = show.graphics.findIndex((g) => g.id === graphicId);
    const j = i + dir;
    if (i >= 0 && j >= 0 && j < show.graphics.length) {
      const g = show.graphics[i];
      show.graphics[i] = show.graphics[j];
      show.graphics[j] = g;
      show.updatedAt = nowIso();
      saveAll(all);
    }
  }
  return all.filter((s) => !s.deleted);
}

/** The production is not published any more. The audience pair stays: the join and presenter links are the
 *  same ones the next publish reads back. */
export function clearShowPublication(showId: string): Show[] {
  setShowHostedSlug(showId, undefined);
  return setShowOutputSlug(showId, undefined);
}

/** Record (or clear, with undefined) a show's hosted control slug after (un)publishing. */
export function setShowHostedSlug(showId: string, slug: string | undefined): Show[] {
  const all = readEditable();
  const show = all.find((s) => s.id === showId);
  if (show) {
    if (slug) show.hostedSlug = slug;
    else {
      delete show.hostedSlug;
      // Unpublished, no output follows this production, so its reader stops go with it. A re-publish
      // hands the same slugs back (migration 0040) and publishes the current graphics afresh.
      delete show.ownReaderStops;
    }
    show.updatedAt = nowIso();
    saveAll(all);
  }
  return all.filter((s) => !s.deleted);
}

/** Delete = tombstone (strip payload, keep the id + fresh timestamp) so the delete syncs.
 *  PERSONAL records only: a team production is the team owner's to delete, on the server
 *  (backend/teamProductions.ts), and a tombstone here would never reach the team. It is also
 *  the second half of a MOVE, which is why it reads the personal list even while a team record
 *  of the same id is in view. */
export function deleteShow(showId: string): Show[] {
  const all = loadAllShows();
  const show = all.find((s) => s.id === showId);
  if (show) buryShow(show);
  saveAll(all);
  return all.filter((s) => !s.deleted);
}

/** Make a stored production the tombstone `deleteShow` leaves. */
function buryShow(show: Show): void {
  show.deleted = true;
  show.graphics = [];
  show.updatedAt = nowIso();
}

/** Drop local tombstones older than the cutoff (the sync controller's coordinated purge). Answers
 *  the tombstones it dropped, so what was kept for them can go too (audience/localAudience.ts). */
export function purgeOldShowTombstones(beforeIso: string): Array<{ id: string; updatedAt: string }> {
  // An ordinary page does it: the purge is announced once, and what this browser keeps for those
  // productions' audience goes with it, which a practice page has only a copy of.
  if (practised !== null) return [];
  const all = loadAllShows();
  const kept = all.filter((s) => !s.deleted || s.updatedAt >= beforeIso);
  if (kept.length === all.length) return [];
  saveAll(kept);
  return all.filter((s) => s.deleted && s.updatedAt < beforeIso).map((s) => ({ id: s.id, updatedAt: s.updatedAt }));
}

/** The production's loudness target (control/loudness.ts); null goes back to the default. */
export function setShowLoudnessTarget(showId: string, target: number | null): Show[] {
  return patchShow(showId, (show) => {
    if ((show.loudnessTarget ?? null) === target) return false;
    if (target === null) delete show.loudnessTarget;
    else show.loudnessTarget = target;
    return true;
  });
}

/** How long Another system may be quiet before the warning; null for never. */
export function setFeedQuiet(showId: string, ms: number | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if ((show.feedQuietMs ?? null) === ms) return false;
    if (ms === null) {
      delete show.feedQuietMs;
      delete show.feedQuietSince;
    } else {
      show.feedQuietMs = ms;
      show.feedQuietSince = serverTime();
    }
    return true;
  });
}

/** Several cues' playback in one write (Normalize all): one save, and one undo step through the
 *  rundown's history. Each patch is applied as `setCuePlayback` applies one. */
export function setCuesPlayback(
  showId: string,
  patches: { cueId: string; patch: { [K in keyof CuePlayback]?: CuePlayback[K] | null } }[],
): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    let changed = false;
    for (const { cueId, patch } of patches) {
      const cue = show.cues?.find((c) => c.id === cueId);
      if (!isServerCue(cue)) continue;
      const next: Record<string, unknown> = { ...(cue.playback ?? {}) };
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === undefined) delete next[key];
        else next[key] = value;
      }
      if (Object.keys(next).length) cue.playback = next as CuePlayback;
      else delete cue.playback;
      changed = true;
    }
    return changed;
  });
}

/** The OBS scenes switch (OS1a R2). Turning it off keeps every folder's scene flag. */
export function setShowObsScenes(showId: string, on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    if (!!show.obsScenes === on) return false;
    if (on) show.obsScenes = true;
    else delete show.obsScenes;
    return true;
  });
}

/** Make a folder an OBS scene, or a plain folder again (OS1a R1). Its id is the scene id. */
export function setFolderObsScene(showId: string, folderId: string, on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const folder = folderOf(show, folderId);
    if (!folder || !!folder.obsScene === on) return false;
    if (on) {
      folder.obsScene = true;
      // Marked anew, it starts with no further cue and its cues with no further scene: a field
      // another writer kept while it was no scene (an older build, an import) never comes back.
      show.cues = (show.cues ?? []).map((c) => {
        if (c.alsoIn === undefined || (c.folderId !== folderId && !alsoInOf(c).includes(folderId))) return c;
        const { alsoIn: was, ...rest } = c;
        const kept = c.folderId === folderId ? [] : alsoInOf({ alsoIn: was }).filter((id) => id !== folderId);
        return kept.length ? { ...rest, alsoIn: kept } : rest;
      });
    }
    // D8: unmarked, every further membership in it, and its own cues' further ones, end with the
    // write (`pruneAlsoIn`), so marking it again brings none of them back.
    else delete folder.obsScene;
    return true;
  });
}

/** Why a cue cannot be put in, or taken out of, a further OBS scene (AC-4), or null. */
export function alsoInRefusal(show: Show, cueId: string, sceneId: string): string | null {
  const cue = show.cues?.find((c) => c.id === cueId);
  if (!cue) return 'That cue is no longer in the rundown.';
  const scenes = sceneCueMap(show);
  if (!cue.folderId || !scenes.get(cue.folderId)?.some((c) => c.id === cueId)) return `${cue.label} is not in an OBS scene.`;
  if (!scenes.has(sceneId)) return 'That folder is not an OBS scene.';
  if (sceneId === cue.folderId) return `${cue.label} lives in that scene.`;
  return null;
}

/** Put a graphic cue in a further OBS scene, or take it out of one (AC-4, D4): the same cue, with
 *  no pool copy. Its home folder stays where it lives. */
export function setCueAlsoInScene(showId: string, cueId: string, sceneId: string, on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const refused = alsoInRefusal(show, cueId, sceneId);
    if (refused) return on ? refused : false;
    const cue = show.cues!.find((c) => c.id === cueId)!;
    const was = alsoInOf(cue);
    if (was.includes(sceneId) === on) return false;
    const next = on ? [...was, sceneId] : was.filter((id) => id !== sceneId);
    if (next.length) cue.alsoIn = next;
    else delete cue.alsoIn;
    return true;
  });
}

/** Mark an OBS scene as a shared collection, or not (obs-scene-operations AC-7): nothing else of
 *  the folder changes, and no command is sent. Refused on a folder that is not a scene. */
export function setFolderObsShared(showId: string, folderId: string, on: boolean): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const folder = folderOf(show, folderId);
    if (!folder || (on && !folder.obsScene) || !!folder.obsShared === on) return false;
    if (on) folder.obsShared = true;
    else delete folder.obsShared;
    return true;
  });
}

/** A scene graphic's role (obs-scene-operations AC-8): base, which its scene's ready look has on,
 *  or on demand. Base is stored as no role at all, which is what every graphic had before. */
export function setGraphicSceneRole(showId: string, graphicId: string, role: 'base' | 'on-demand'): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, (show) => {
    const graphic = show.graphics.find((g) => g.id === graphicId);
    if (!graphic || sceneRoleOf(graphic) === role) return false;
    if (role === 'on-demand') graphic.sceneRole = 'on-demand';
    else delete graphic.sceneRole;
    return true;
  });
}

/** Display metadata only. Callers reporting success await commitDurableWrites. */
export function setShowOutputSetup(showId: string, setup: ProductionOutputSetup): { shows: Show[]; error: string | null } {
  const valid = readOutputSetup(setup);
  if (!valid) return { shows: loadShows(), error: 'Invalid output setup.' };
  return patchShowChecked(showId, show => {
    show.outputSetup = valid;
    return true;
  });
}
export function setCueAccentColor(showId: string, cueId: string, color: string | null): { shows: Show[]; error: string | null } {
  return patchShowChecked(showId, show => {
    const cue = show.cues?.find(c => c.id === cueId);
    if (!cue) return false;
    const value = accentColor(color);
    if ((cue.accentColor ?? undefined) === value) return false;
    if (value) cue.accentColor = value;
    else delete cue.accentColor;
    return true;
  });
}
/** The colour of every cue of one graphic or playout item (`sourceId`); null clears it. */
/** Set or clear one colour of a colour map on the record; an empty map leaves no field. False when
 *  nothing changed. */
function putColor(show: Show, field: 'graphicColors' | 'rundownColors', key: string, color: string | null): boolean {
  const colors: Record<string, string> = { ...show[field] };
  const value = accentColor(color);
  if (colors[key] === value) return false;
  if (value) colors[key] = value;
  else delete colors[key];
  if (Object.keys(colors).length) show[field] = colors;
  else delete show[field];
  return true;
}
/** The colour of every cue of one graphic or playout item (`sourceId`); null clears it. */
export function setGraphicColor(showId: string, sourceId: string, color: string | null): Show[] {
  return patchShow(showId, show => putColor(show, 'graphicColors', sourceId, color));
}
export function setRundownColor(showId: string, key: string, color: string | null): Show[] {
  return patchShow(showId, show => putColor(show, 'rundownColors', key, color));
}
