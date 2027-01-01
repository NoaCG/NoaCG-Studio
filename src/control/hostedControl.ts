import { accentColor, readOutputSetup, type ProductionOutputSetup, type RundownColors } from '../model/outputSetup';
// Hosted control (Phase 5): the client side of migration 0008. A local SHOW publishes as a
// control_shows row (id = the local Show.id); operating it is capability-addressed by its
// unguessable slug, which the production page sends with (an old ?control=<slug> link now only
// opens that page: components/OldControlLink.tsx). Commands
// are INSERTS into the control_events log (DB-ordered, recoverable); staging and the
// graphics' applied-state reports ride the same log as meta rows.
//
// The published `panel` spec also carries each graphic's saved ENTRIES, read out of the
// library at publish time (docs/SAVED_CONTENT_MODEL.md §4) — the hosted page renders them as
// a read-only switcher, so picking one stages its data and airing it stays a deliberate take.

import { showFetch } from '../backend/practiceGuard';
import type { AppliedAppearance } from './cueAdjust';
import type { CountState } from '../model/countRecovery';
import { isUnlinkedBasics } from '../model/poolIdentity';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSignedInSupabase, getSupabase } from '../backend/supabase';
import { isBackendConfigured, loadBackendConfig } from '../backend/config';
import { publishAudio } from '../backend/productionAudio';
import { graphicLayer, loadShows, playoutItemOf, type CueAuto, type CueEnd, type Show, type ShowCue } from '../model/shows';
import { channelName, channelOf, itemSlot, loadPlayoutSettings, slotAddress } from './playoutLink';
import { profileForPublish, readPublishedProfile, type ShowProfile } from '../model/profile';
import { designEditedAt, loadGraphics, entriesForSavedGraphic, newerLibraryDesign, resolveSavedGraphicDoc, templateForSavedGraphic, type GraphicDoc } from '../model/library';
import { publishedRecordDigest } from '../model/publishedRecord';
import { MAX_CATCH_UP_PAGES, monitorBelowPages, monitorRecovery, monitorReplay, planOutputRecovery, type ReplayItem } from './outputRecovery';
import type { Resolution, SpxField, SpxTemplate, SoundAssetRef } from '../model/types';
import { DEFAULT_GRAPHICS_RESOLUTION } from '../model/projectFormat';
import { fileToDataUrl, isImageAsset } from '../assets/assetUtils';
import { liftEmbeddedMedia } from '../assets/embeddedMedia';
// The audience plane owns the shape of its own brand (docs/ARCHITECTURE.md §3, control ->
// audience): publish is the courier, not the author.
import { publishJoinLogo } from './joinLogo';
import { syncJoinPage } from './joinPageSync';
import type { AudienceBrand } from '../audience/audienceBrand';
import type { PublishedAdjust } from './hostedAdjust';
import { lookFiles, withLookFileIn } from './productionLook';
// The library->air gate (docs/ARCHITECTURE.md §3, control -> validation): publishing is the
// boundary where a library draft becomes something a renderer trusts.
import { assertProductionGate, ProductionGateError } from '../validation/productionGate';
import { isForeignGraphic, productionStage, verifyForeignPackage } from '../model/foreignPackage';
import { joinNameCandidates, joinShortUrl } from './joinName';
import { COMMAND_EVENT, LOG_ROW_EVENT, SEQ_BATCH_EVENT, SEQ_HEAD_EVENT, commandTopic, createAppliedOnce, fastRoadHeld, heldPressLanded, heldRowsHave, logTopic, oidOf, readCommandFrame, resolvedOrAfter, resolving, seqTopic, withOid } from './commandRoads';
import { allOutWaves, BURST_WINDOW_MS } from './allOut';
import { judgeRows, lateAllOut, type LateAllOut, type LogMark } from './lateAllOut';
import { ATTEMPT_TIMEOUT_MS, MIN_ATTEMPT_MS, RESEND_WINDOW_MS, abortable, droppedError, headBusyError, isDropped, isRefusal, isUncertain, isWroteNothing, maybeLandedError, reportAnswer, rpcFailure, seqRoadVerdict, sendWithResend, stoppedError, unansweredError, wroteNothingError, type ReportAnswer, type SeqRoadAsker } from './failedSends';
import { watchLatePress, type LatePressIo } from './latePress';
import { backendReachable } from '../backend/reachable';
import { noteSend, senderOf, withSender, type ScenePosition } from './livePath';
import { noteSendStarted } from './sendsInFlight';
import { obsScenesOf, readObsScenes, type ObsScene } from '../model/obsScenes';
import { partialWritesOn } from '../backend/partialWrites';
import { readPublishedKeys, readPublishedOutput } from './publishedRead';
import { forgetOwnPublish, forgetPublication, noteOwnPublish, notePublishedBoxes, ownPublish, pruneDue, publishInParts } from './publishParts';
import { graphicDigest, olderDesigns, readPayloadVersion, stampPayload, type PayloadVersion } from './payloadVersion';
import { SEQ_TAIL_PAGE, createSeqFollower, seqJoinRetryDelay, type HeadSummary, type SeqFrame, type SeqHead, type SeqTail } from './seqFollow';
import { uuid } from '../model/id';
import type { FolderEnds } from './folderEnds';
import {
  createGraphicFifo,
  createPressBook,
  createSeqSession,
  heldPress, onlyOuts,
  isStale,
  learnHead,
  hearRows,
  replacesGraphic,
  readSendAnswer,
  senderBody,
  settleAnswer,
  standingOver,
  type SendAnswer,
  type SenderBody,
  type SeqSession,
} from './seqSend';
import { fieldDescriptors, type ControlMessage } from './controlModel';
import { CONTROL_TAIL_PAGE, askTurn, controlLogPage, createLogFollower, type ControlLogPage } from './logFollow';
import { cueDataRows, type CueDataRow } from './cueData';
import { SHEET_LEASE_MS, initialStatus, type SheetLeaseDoor, type SheetReadState, type SheetStatus } from './sheetSource';
import { preparedCue, type JsonObject } from '../model/productionData';
import { loadLiveData } from '../model/productionState';
import { typedPublishedFields, typedPublishedSchema } from '../model/ografTyped';
import { nextGraphicCue, readAuto, takesNext, type ArmOp, type MarkerAuto, type WireArm } from './cueAuto';
import { readLiveCue, type LiveCueMap, type VerbSent } from './liveCue';
import { isOgrafItem, ografPlaceName } from '../model/ografItem.ts';
import { COLLECTIONS_TOO_LARGE, fittingCollections, isCollectionsOver } from './publishedCollections';

// The live map's folds live in ./liveCue.ts, which Node can import; re-exported for every caller.
export { leftAlone, readLiveCue, withLiveCue, type LiveCueMap, type VerbSent } from './liveCue';

/** The browser-output URL for an output slug (docs/CLOUD_PLAYOUT.md §3). */
export function outputPageUrl(outputSlug: string): string {
  return `${window.location.origin}/output?production=${encodeURIComponent(outputSlug)}`;
}

/** A saved data row published with the panel (model/library.ts ControlEntry, values only). */
export interface PanelEntry {
  id: string;
  label: string;
  values: Record<string, string>;
}

/** What the hosted page needs to render one graphic's card — never the full template. */
export interface PanelGraphicSpec {
  name: string;
  fields: SpxField[];
  /**
   * The graphic's script, carried only by rows an older build published. It was there for the
   * hosted control page's event buttons; that page is retired (docs/work-specs/retire-hosted-control)
   * and nothing reads it now. A publish no longer writes it: it repeated every graphic's script
   * beside the payload's own copy (an OGraf graphic's travels in its package assets), nearly
   * doubling the publish write (issue #2667: 9.7 MB of request for a 60-graphic production, most of
   * it parsed inside the one statement the 8 s limit cuts).
   */
  js?: string;
  images: { value: string; label: string }[];
  /**
   * The graphic's saved entries, published READ-ONLY (docs/SAVED_CONTENT_MODEL.md §4): the
   * operator picks one, its values STAGE like any typed edit, and nothing airs until a take.
   * Authoring entries stays in the app (`#/control/<id>`) — the hosted page never writes back.
   * Additive: `panel` is jsonb with no version of its own, so a row published by an older
   * build simply carries no entries and is normalized to `[]` on read.
   */
  entries: PanelEntry[];
  /**
   * The production DATASET rows this graphic can load, resolved at publish time by the shared
   * matcher (`control/cueData.ts`, the same one the in-app page runs live). The hosted page had
   * no data loading at all, so half of the Data workspace was unreachable from the surface a
   * class operates from.
   *
   * Published rather than matched on the page because the hosted page never sees the show
   * record - only what publishing wrote. That gives it the same freshness contract cues and
   * entries already have: edit a dataset, publish changes. Additive: an older row simply
   * carries none and normalizes to `[]` on read.
   */
  dataRows: CueDataRow[];
  /**
   * The graphic's declared data schema, as the content hash a typed envelope made for it carries
   * (model/ografTyped.ts `typedPublishedSchema`), or null when it takes no typed data. The server's
   * typed follow writes nothing for an envelope made for another schema (migration 0143), so a
   * re-import with a new schema stops the follow once it is published. Every entry this build
   * publishes has it, unless this build cannot read the graphic's declaration; a row published by
   * an older build has none, and is followed as before.
   */
  typedSchema?: string | null;
}

export interface ControlShowRow {
  id: string;
  slug: string;
  outputSlug: string | null;
  title: string;
}

// ── The browser-output payload (docs/CLOUD_PLAYOUT.md §2) ────────────────────
// PINNED at publish: the renderer's templates are a snapshot, deliberately inverting the
// panel spec's live resolution — a renderer on air must never change under the operator.

/** One renderer instance: everything the output page needs to compose the graphic. The key
 *  is the 0008 graphic NAME — the same routing key the log, staged and live maps use. */
export interface OutputGraphicSpec {
  key: string;
  html: string;
  css: string;
  js: string;
  /** Serialized assets — Blob data converted to data URLs at publish so the payload is JSON. */
  assets: { path: string; data: string; audio?: SoundAssetRef }[];
  resolution: Resolution;
  fps: number;
  /** The PLAYOUT LAYER the operator gave this graphic (docs/PLAYOUT_DASHBOARD.md §5) — the
   *  same number its exported package declares, used here as the output stage's paint order
   *  (higher = in front). ADDITIVE OPTIONAL: a payload published before the field falls back
   *  to its position in the array, which is exactly what the stage used to do. */
  layer?: number;
  /** ADDITIVE OPTIONAL (E3.2a, docs/work-specs/playout-ograf-rundown/spec.md): this graphic is a
   *  stranger's OGraf package. `assets` are its files under their package paths, html/css/js are
   *  empty, and the output mounts it behind the isolation boundary (output/foreignOgraf.ts) from a
   *  base the server serves those files under (api/_lib/outputOgraf.ts), never composing it. An
   *  older output does not know the member and builds an empty document, which shows nothing. */
  ograf?: OutputOgraf;
}

/** What an output needs of a published package: which bytes (`revision`, what the server serves
 *  them by) and the manifest it mounts (`main`, `stepCount`, the declared actions). */
export interface OutputOgraf {
  revision: string;
  manifest: unknown;
}

/** One cue as published — ShowCue re-keyed by graphic name (the wire key). */
export interface OutputCue {
  hotkey?: string;
  cueKind?: 'graphic' | 'image';
  accentColor?: string;
  id: string;
  graphic: string;
  label: string;
  values: Record<string, string>;
  note?: string;
  /** ADDITIVE OPTIONAL (timed cues, docs/RUNDOWN_AUTOMATION_PLAN.md §2.2): how the cue ends by
   *  itself, and `next`, the graphic cue `Next cue` takes, resolved at publish from the rundown's
   *  own order, which this split list no longer has. Absent: a manual cue, or a payload published
   *  before timed cues, and the hosted page then takes it as one. */
  auto?: CueAuto;
  next?: string;
  /** ADDITIVE OPTIONAL (playout adjustments, phase 1): the place and size resolved at Publish
   *  against the box the production page measured. Absent when the cue has no published appearance. */
  appearance?: AppliedAppearance;
  /** ADDITIVE OPTIONAL (playout adjustments, phase 3): the adjustment records, production look
   *  and measured box carried for this cue (control/hostedAdjust.ts). */
  adjust?: PublishedAdjust;
}

/** The applied appearance and adjustment inputs Publish carries beside one cue. */
export type CuePublished = (cue: ShowCue) => { appearance?: AppliedAppearance; adjust?: PublishedAdjust } | undefined;

/** Announce on the live log that this page's saved copy of the production moved, so every other
 *  production page pulls it now (control/cueShare.ts, #783). Rides the staging buffer under a name
 *  no graphic has; renderers ignore `staged` rows. */
export async function announceSaved(slug: string, graphic: string, data: Record<string, string>): Promise<void> {
  const sb = await getSupabase();
  if (!sb) return;
  const { error } = await sb.rpc('control_stage', { p_slug: slug, p_graphic: graphic, p_data: data });
  if (error) throw new Error(error.message);
}

/** One cue over the playout server's own library (docs/BRIDGE.md §5), as published. The
 *  renderer ignores these - nothing here renders in a browser - and the hosted control page
 *  lists them so the two dashboards read the same rundown. ADDITIVE OPTIONAL. */
export interface OutputPlayoutCue {
  hotkey?: string;
  mediaKind?: 'still' | 'movie' | 'audio';
  accentColor?: string;
  id: string;
  label: string;
  kind: 'template' | 'media';
  name: string;
  layer: number;
  /** ADDITIVE OPTIONAL. The CasparCG channel, resolved at publish by the operator's studio (an
   *  item with no channel of its own plays on that studio's graphics channel), and the studio's
   *  word for it. The hosted page cannot read the operator's Settings, so it is told both. A
   *  payload published before 2026-09-23 has neither and the page shows the layer alone. */
  channel?: number;
  channelName?: string;
  /** ADDITIVE OPTIONAL (#3195). Written only for a cue that does not play on CasparCG: its adapter
   *  and the address the production page prints for it (`Game / NoaCG`, `NoaCG Clips`, an OGraf
   *  place's names `Studio A · Layer 2`; never the server's own address or the manifest). Its
   *  `channel` and `layer` then name no real slot. A CasparCG cue has neither field. */
  adapter?: 'obs' | 'vmix' | 'ograf';
  address?: string;
  note?: string;
}

export interface OutputPayload {
  outputSetup?: ProductionOutputSetup;
  rundownColors?: RundownColors;
  v: 1 | 2;
  soundAssets?: SoundAssetRef[];
  /** The production canvas — the stage the output page scales to the viewport. */
  resolution: Resolution;
  graphics: OutputGraphicSpec[];
  cues: OutputCue[];
  playoutCues?: OutputPlayoutCue[];
  /** ADDITIVE OPTIONAL (docs/work-specs/obs-scenes/spec.md OS1a R3): the production's OBS scenes,
   *  written only while its OBS scenes switch is on and a folder is a scene. A link with
   *  `&scene=<id>` builds only the graphics its scene names (output/sceneScope.ts). Cue metadata:
   *  the version stamp does not cover it. An output built before it ignores the field. */
  scenes?: ObsScene[];
  /** THE VERSION THIS PAYLOAD IS (control/payloadVersion.ts; Phase 6 Step 3 R2): written by every
   *  publish from 2026-10 on. ADDITIVE OPTIONAL: a payload published before it has none, and is
   *  then never called behind. */
  ver?: PayloadVersion;
}

/** Per graphic: the renderer's last reported truth, plus (0033) `event` — the log row it had
 *  applied when the report was written. `event` is the graphic's RECOVERY BASELINE: on boot the
 *  renderer rebuilds from `data`/`state` and replays only rows after it. Absent on a pre-0033
 *  server or from a pre-0033 renderer, and then the entry is REPLAYED rather than trusted
 *  (control/outputRecovery.ts owns that rule). */
/** What a report's `state` holds: the machine's pose, and (playout adjustments) the place and size
 *  applied, kept here because the report's RPC stores `state` as sent, so no migration; `design` is
 *  the digest of the design its place was applied to (./cueAdjust.ts `lookOfOlderDesign`). A graphic
 *  airing typed data adds `typed`, `steps` and `on`, its typed baseline (E1.2b, ./outputRecovery.ts
 *  `reportedTyped`). */
export type ReportState = { groups?: Record<string, string>; awards?: Record<string, string>; lit?: Record<string, unknown>; count?: CountState; showing?: string[]; appearance?: AppliedAppearance; design?: string; typed?: unknown; steps?: number; on?: boolean } | null;

export type LiveReportMap = Record<
  string,
  {
    data?: Record<string, string>;
    /** The machine state and what rides with it (`ReportState`). */
    state?: ReportState;
    at?: string;
    event?: number;
    /** Protocol 2 only: the same baseline in the per-production sequence (0071). */
    seq?: number;
  }
>;

export interface ResolvedControlShow {
  id: string;
  title: string;
  panel: PanelGraphicSpec[];
  staged: Record<string, Record<string, string>>;
  live: LiveReportMap;
  /** The log baseline — follow live rows after it, tail-fill gaps (0008 contract). */
  lastEventId: number;
  /** The published output payload (null before the first output publish). */
  output: OutputPayload | null;
  /** The renderer's last heartbeat — staleness is the "renderer connected" indicator. */
  outputSeenAt: string | null;
  liveCue: LiveCueMap;
  /**
   * The production's control profile, or null for "render the generated panel" — which covers
   * both no profile and a profile written by a newer build (`readPublishedProfile` in
   * `model/profile.ts` says why both degrade the same way).
   *
   * `control_show_by_slug` returns the column from migration 0059 on. An instance that has not
   * applied 0059 returns no such key, `readPublishedProfile` reads that as no profile, and the
   * hosted page renders the generated panel — the same degradation deleting a profile gives, so
   * nothing here has to know which migrations an instance is on.
   */
  profile: ShowProfile | null;
  /**
   * PROTOCOL 2 (migration 0071): how this page follows the numbered log, or absent when the
   * server has no sequence road, in which case everything runs today's way. Present means the
   * page follows `seq-<show>` by seq (`followControlLog` takes it as `seq`) and sends through
   * `control_send_seq` (`sendControlVerb` finds the session by slug).
   */
  seq?: SeqPlan;
}

/** What a proto-2 operator page follows the log with: where to start, and what to keep current. */
export interface SeqPlan {
  /** The head's epoch at the resolve (null: the production has no head yet). */
  epoch: string | null;
  /** The head's seq at the resolve: rows after it are followed live. */
  from: number;
  /** One page of numbered rows after `after`, or null when the read failed. */
  tail: (after: number, epoch: string | null) => Promise<SeqTail<SeqLogRow> | null>;
  /** The revisions this page has seen, which every frame keeps current for the next press. */
  session: SeqSession;
}

/** A log row with its per-production number (0071). */
export type SeqLogRow = ControlEventRow & { seq: number };

/** What the output renderer resolves — payload + live snapshot, never panel/staged/slug. */
export interface ResolvedOutputShow {
  id: string;
  title: string;
  output: OutputPayload | null;
  /** Per graphic, the last report. On protocol 2 each entry also carries `seq`, its baseline in
   *  the numbered log (its own, or mapped by the server from `event`). */
  live: LiveReportMap;
  lastEventId: number;
  /**
   * PROTOCOL 2 (migration 0071), absent on an older server. `legacy` means rows written before
   * the migration exist that this renderer would need and that carry no seq: it then follows by
   * id for the whole session, exactly as before, and its reports move the baselines past them.
   */
  seq?: { epoch: string | null; legacy: boolean };
}

/** The cue STATUS row (docs/CLOUD_PLAYOUT.md §4): written on Take/Out so every open surface
 *  agrees on which cue is live. Receivers ignore it — pages render it. `cue: null` = off air. */
export interface CueStatusMsg {
  /** A direct secondary take must not acquire the rundown's Next automation. */
  direct?: boolean;
  t: 'cue';
  cue: string | null;
  /** ADDITIVE (timed cues, migration 0075): on a Take marker, what it arms; on an arm row, the arm
   *  as it now stands, absent once it has ended (control/cueAuto.ts `armRowEffect`). */
  auto?: MarkerAuto | WireArm;
  /** ADDITIVE: present on the rows `control_cue_arm` writes, so a follower and the log tell an arm
   *  change from a Take. Such a row keeps the lane's cue, so a reader of `cue` alone is unmoved. */
  arm?: ArmOp;
  /** On an arm row: the end action, so the log can word a fire or a Manual. */
  then?: CueEnd;
  /** ADDITIVE (#4862, ./folderEnds.ts): on a cleared marker, the folders its press ended; on a Take's,
   *  the ending presses its page knew of. */
  ends?: FolderEnds;
  seen?: readonly string[];
}

/** A log row as delivered by Realtime / the tail RPC. */
export interface ControlEventRow {
  id: number;
  /** The row's number in its production's sequence (migration 0071). Absent on the id road and on
   *  rows written before that migration. */
  seq?: number;
  graphic: string;
  /** When the row was written (0008's `control_tail` has always returned it, and a Realtime
   *  INSERT payload carries the whole row). Optional because a locally-authored row — a
   *  rehearsal's own commands — has no server time, and older callers never read it. */
  created_at?: string;
  msg:
    | ControlMessage
    | CueStatusMsg
    | { t: 'staged'; data: Record<string, string> }
    | { t: 'live'; data?: Record<string, string>; state?: { groups?: Record<string, string> } | null }
    // A ping through the command path (migration 0072): an empty graphic, and nothing to air.
    | { t: 'ping'; id: string; at: number };
}

/** A panel entry's `typedSchema`, or nothing for a declaration this build cannot read. */
const typedSchemaOf = (ograf: unknown): Pick<PanelGraphicSpec, 'typedSchema'> => {
  const typedSchema = typedPublishedSchema(ograf);
  return typedSchema === undefined ? {} : { typedSchema };
};

/** The stored operator spec for a show — one entry per graphic, no template payload and no
 *  script (the payload carries both; an OGraf graphic's in its package). The
 *  entries come from the library via the shared resolver (model/library.ts), by `graphicId`
 *  with a unique-name fallback, so hosted publish and show export agree on the lookup.
 *
 *  A graphic whose record this publisher does not hold - a teammate's, in a team production -
 *  keeps the entries `published` carries for it (issue #779): entries live only in their author's
 *  library, so reading them from this one would drop the author's saved entries on every
 *  teammate's republish. */
export function buildPanelSpec(show: Show, library: GraphicDoc[] = loadGraphics(), published: readonly PanelGraphicSpec[] = []): PanelGraphicSpec[] {
  const publishedEntries = new Map(published.map((g) => [g.name, g.entries] as const));
  return show.graphics.map((g) => {
    // The LIVE template (templateForSavedGraphic), not the snapshot embedded when the graphic
    // was added — publishing a show that carried stale fields would describe a design the graphic
    // no longer has. Its script is not repeated here: the payload carries it (issue #2667).
    const template = templateForSavedGraphic(g, library);
    return {
      name: g.name,
      fields: typedPublishedFields(template.fields, template.ograf),
      ...typedSchemaOf(template.ograf),
      images: template.assets
        .filter((a) => isImageAsset(a.path))
        .map((a) => ({ value: a.path, label: a.path })),
      entries: resolveSavedGraphicDoc(g, library)
        ? entriesForSavedGraphic(g, library).map((e) => ({ id: e.id, label: e.label, values: e.values }))
        // A Basics graphic has none, and must not take those of a graphic that had its name before.
        : isUnlinkedBasics(g) ? [] : publishedEntries.get(g.name) ?? [],
      dataRows: cueDataRows(
        fieldDescriptors(template.fields).map((d) => ({ key: d.key, label: d.label })),
        show.datasets ?? [],
      ),
    };
  });
}

/** The stored panel's saved entries of the graphics whose records this library lacks (issue #779),
 *  and only theirs (live-publishing G4: a panel published before #2667 carries every graphic's script). An instance
 *  without migration 0120 reads the whole panel, as before. */
export async function publishedPanelEntries(sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, showId: string, names: string[]): Promise<PanelGraphicSpec[]> {
  const { data, error } = await sb.rpc('control_panel_entries', { p_show: showId, p_names: names });
  if (!error) return readPanel(data);
  if (error.code !== 'PGRST202') throw Object.assign(new Error(error.message), { code: error.code });
  const whole = await sb.from('control_shows').select('panel').eq('id', showId).maybeSingle();
  if (whole.error) throw Object.assign(new Error(whole.error.message), { code: whole.error.code });
  return readPanel((whole.data as { panel?: unknown } | null)?.panel);
}

/** The published panel with the version it belongs to, or null with no backend or no published
 *  row: what the production page's typed follow checks its mark against
 *  (control/publishedSchemas.ts). */
export async function readPublishedPanel(showId: string): Promise<{ ver: PayloadVersion | null; panel: PanelGraphicSpec[] } | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const read = await readPublishedWhole(sb, showId);
  return read ? { ver: readPayloadVersion(read.ver), panel: readPanel(read.panel) } : null;
}

/** Normalize a stored panel row to the current shape (additive fields defaulted, never a crash). */
export function readPanel(panel: unknown): PanelGraphicSpec[] {
  if (!Array.isArray(panel)) return [];
  return (panel as PanelGraphicSpec[]).map((g) => ({
    ...g,
    images: Array.isArray(g.images) ? g.images : [],
    entries: Array.isArray(g.entries) ? g.entries : [],
    dataRows: Array.isArray(g.dataRows) ? g.dataRows : [],
  }));
}

/** Normalize a stored output payload — unknown/absent shapes degrade to null, never a crash. */
export function readOutputPayload(output: unknown): OutputPayload | null {
  if (!output || typeof output !== 'object') return null;
  const o = output as OutputPayload;
  if ((o.v !== 1 && o.v !== 2) || !Array.isArray(o.graphics)) return null;
  const ver = readPayloadVersion(o.ver);
  const scenes = readObsScenes(o.scenes);
  return {
    v: o.v,
    ...(readOutputSetup(o.outputSetup) ? { outputSetup: readOutputSetup(o.outputSetup)! } : {}),
    ...(o.rundownColors && typeof o.rundownColors === 'object' ? { rundownColors: o.rundownColors } : {}),
    ...(Array.isArray(o.soundAssets) ? { soundAssets: o.soundAssets } : {}),
    resolution: o.resolution ?? DEFAULT_GRAPHICS_RESOLUTION,
    graphics: o.graphics.map((g) => ({ ...g, assets: Array.isArray(g.assets) ? g.assets : [] })),
    cues: Array.isArray(o.cues) ? o.cues : [],
    // Carried through, not dropped: a reader of the published payload sees the server cues.
    ...(Array.isArray(o.playoutCues) && o.playoutCues.length ? { playoutCues: o.playoutCues } : {}),
    ...(scenes ? { scenes } : {}),
    // The version stamp, when the publish wrote one (READY's guarantee 2).
    ...(ver ? { ver } : {}),
  };
}

/** Serialize one template's assets for the JSON payload (Blob bytes become data URLs). */
async function serializeAssets(template: SpxTemplate): Promise<OutputGraphicSpec['assets']> {
  return Promise.all(
    template.assets.map(async (a) => ({
      path: a.path,
      data: typeof a.data === 'string' ? a.data : await fileToDataUrl(a.data as File),
      ...(a.audio ? { audio: (({storageKey: _transport,...ref})=>ref)(a.audio) } : {}),
    })),
  );
}

/** One graphic as the output renders it: the payload's entry, and what its version digest covers. */
export async function graphicSpec(g: Show['graphics'][number], template: SpxTemplate): Promise<OutputGraphicSpec> {
  if (isForeignGraphic(template)) return foreignSpec(g, template);
  template = liftEmbeddedMedia(template);
  return {
    key: g.name,
    html: template.html,
    css: template.css,
    js: template.js,
    assets: await serializeAssets(template),
    resolution: template.resolution,
    fps: template.fps,
    layer: graphicLayer(g),
  };
}

/** A stranger's package as published: its bytes checked against its record first (a changed or
 *  missing file refuses the publish by name, as the export does), then sent as they are. */
async function foreignSpec(g: Show['graphics'][number], template: SpxTemplate): Promise<OutputGraphicSpec> {
  const check = await verifyForeignPackage(template);
  if (!check.ok) throw new ProductionGateError([{ name: g.name, errors: [{ rule: 'foreign-package', message: `${g.name} cannot go on air: ${check.reason}.` }] }]);
  const manifest = template.ograf?.manifest ?? JSON.parse(new TextDecoder().decode(check.files.get(check.record.manifest)));
  return {
    key: g.name,
    html: '',
    css: '',
    js: '',
    assets: await serializeAssets({ ...template, assets: template.assets.filter((a) => check.files.has(a.path)) }),
    resolution: template.resolution,
    fps: template.fps,
    layer: graphicLayer(g),
    ograf: { revision: check.record.revision, manifest },
  };
}

/** The graphic cues as a publish writes them, in rundown order, re-keyed by graphic name. A cue
 *  showing a live candidate is left out: the hosted page and an exported controller would take it
 *  with its prepared values, and the output receives resolved values only (E7.1). */
export function outputCuesOf(show: Show, publishedOf?: CuePublished): OutputCue[] {
  const byId = new Map(show.graphics.map((g) => [g.id, g] as const));
  return (show.cues ?? [])
    .filter((c) => byId.has(c.sourceId) && preparedCue(c))
    .map((c) => {
      const auto = readAuto(c);
      const next = auto && takesNext(auto.then) ? nextGraphicCue(show.cues ?? [], c.id) : null;
      return {
        id: c.id,
        graphic: byId.get(c.sourceId)!.name,
        cueKind: byId.get(c.sourceId)!.type === 'picture' ? 'image' : 'graphic',
        ...(c.hotkey ? { hotkey: c.hotkey } : {}),
        ...(accentColor(c.accentColor) ? { accentColor: accentColor(c.accentColor) } : {}),
        label: c.label,
        values: c.values,
        ...(c.note ? { note: c.note } : {}),
        ...(auto ? { auto } : {}),
        ...(next ? { next } : {}),
        ...((() => {
          const published = publishedOf?.(c);
          return { ...(published?.appearance ? { appearance: published.appearance } : {}), ...(published?.adjust ? { adjust: published.adjust } : {}) };
        })()),
      };
    });
}

/** The PINNED renderable payload written at publish (docs/CLOUD_PLAYOUT.md §2): the pool
 *  graphics' live library templates snapshotted, plus the cue rundown re-keyed by the wire
 *  graphic name. Async because Blob assets serialize to data URLs. */
export async function buildOutputPayload(
  show: Show,
  library: GraphicDoc[] = loadGraphics(),
  /** Each cue's appearance as the production page resolved it and the records behind it (playout
   *  adjustments): what the hosted page's Take and Update carry and its Adjust block edits.
   *  Absent, no cue carries either. */
  publishedOf?: CuePublished,
): Promise<OutputPayload> {
  const templates = show.graphics.map((g) => templateForSavedGraphic(g, library));
  const graphics: OutputGraphicSpec[] = await Promise.all(show.graphics.map((g, i) => graphicSpec(g, templates[i])));
  // The production look's own files ride once, with the first graphic, on or off: a look sent
  // and then turned off stays on air until the next Take, and a reload restores it (productionLook.ts).
  for (const file of lookFiles(show)) graphics.splice(0, graphics.length, ...withLookFileIn(graphics, file));
  // The stage: big enough for every NoaCG graphic; an imported package is fitted onto it.
  const resolution = productionStage(templates);
  const cues = outputCuesOf(show, publishedOf);
  const itemById = new Map((show.playoutItems ?? []).map((i) => [i.id, i] as const));
  const playout = loadPlayoutSettings();
  const playoutCues: OutputPlayoutCue[] = (show.cues ?? [])
    .filter((c) => !!playoutItemOf(show, c))
    .map((c) => {
      const item = itemById.get(c.sourceId)!;
      const channel = channelOf(playout, item);
      const name = channelName(playout, channel);
      return {
        id: c.id,
        label: c.label,
        kind: item.kind,
        ...(c.hotkey ? { hotkey: c.hotkey } : {}),
        ...(item.mediaKind ? { mediaKind: item.mediaKind } : {}),
        ...(accentColor(c.accentColor) ? { accentColor: accentColor(c.accentColor) } : {}),
        name: item.name,
        layer: item.layer,
        channel,
        ...(name ? { channelName: name } : {}),
        ...(isOgrafItem(item) ? { adapter: 'ograf' as const, address: ografPlaceName(item) }
          : item.adapter === 'obs' || item.adapter === 'vmix' ? { adapter: item.adapter, address: slotAddress(itemSlot(playout, item)) } : {}),
        ...(c.note ? { note: c.note } : {}),
      };
    });
  const soundAssets = [...new Map(graphics.flatMap(g => g.assets.flatMap(a => a.audio ? [a.audio] : [])).map(a => [a.hash,a])).values()];
  // OBS scenes only while the switch is on and a folder is one (OS1a R3): otherwise today's payload.
  const scenes = obsScenesOf(show);
  return { ...(show.outputSetup ? { outputSetup: show.outputSetup } : {}), ...(show.rundownColors ? { rundownColors: show.rundownColors } : {}), v: soundAssets.length ? 2 : 1, ...(soundAssets.length ? { soundAssets } : {}), resolution, graphics, cues, ...(playoutCues.length ? { playoutCues } : {}), ...(scenes.length ? { scenes } : {}) };
}

/** Every capability a publish hands back. The audience pair is nullable on purpose: a server
 *  without migration 0035 simply has no such columns, which must degrade to "no join link"
 *  rather than to a failed publish. */
export interface PublishedCapabilities {
  slug: string;
  outputSlug: string | null;
  joinSlug: string | null;
  presenterSlug: string | null;
  /** The version stamp this publish wrote into the payload (payloadVersion.ts). */
  version?: PayloadVersion;
  /** The digest of the production record this publish was built from (model/publishedRecord.ts). */
  record?: string;
  /** The OBS scenes the published row held before this publish, and the ones it holds now (none
   *  when the switch is off): which graphics joined a scene (obs-scenes #2489). */
  scenes?: { before: ObsScene[]; after: ObsScene[] };
  /** The first publish only: the shared data the server's tree started with. */
  startedData?: JsonObject;
}

/** Digests already computed, by library record, its save time and the graphic's layer: a record
 *  that has not changed is not serialised and hashed again (its pictures can be megabytes). */
const libraryDigestMemo = new Map<string, string>();

/**
 * What a publish would write NOW for each graphic this browser resolves from ITS OWN library: the
 * stamp's per-graphic digest (payloadVersion.ts `g`), by key. Compared with the published stamp it
 * says whether publishing would change what the outputs render - which is how a graphic edited in
 * the library, never touching the production record, still counts as an unpublished change.
 *
 * Every copy counts: the production's copy is what publishes (live-publishing G1 section 1), so a
 * library edit is no change here and the copy's own save time names its content.
 */
export async function libraryGraphicDigests(show: Show, _library?: GraphicDoc[]): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const [i, g] of show.graphics.entries()) digests[g.name] = await copyDigest(show, i, g.template);
  return digests;
}

/**
 * The stamp digest (payloadVersion.ts `g`) a publish would write for pool graphic `index` of `show`
 * carrying `template` as its design: the copy's own by default, or a candidate's when adoption asks
 * which design is the one on air (designs/G1.md section 5). Its name, layer and sounds are the
 * copy's, and the first graphic carries the look's own files as Publish adds them.
 */
export async function copyDigest(show: Show, index: number, template: GraphicDoc['template']): Promise<string> {
  const g = show.graphics[index];
  const placed = { ...g, template: { ...template, name: g.name } };
  const files = index === 0 ? lookFiles(show) : [];
  if (files.length > 0) {
    const [carrier] = files.reduce<OutputGraphicSpec[]>((specs, file) => withLookFileIn(specs, file), [await graphicSpec(placed, templateForSavedGraphic(placed))]);
    return graphicDigest(carrier);
  }
  const memoKey = template === g.template
    ? `${g.id}|${g.savedAt}|${g.name}|${graphicLayer(g)}|${JSON.stringify(g.soundConfig)}`
    : null;
  let digest = memoKey ? libraryDigestMemo.get(memoKey) : undefined;
  if (digest === undefined) {
    digest = await graphicDigest(await graphicSpec(placed, templateForSavedGraphic(placed)));
    if (memoKey) {
      if (libraryDigestMemo.size > 200) libraryDigestMemo.clear();
      libraryDigestMemo.set(memoKey, digest);
    }
  }
  return digest;
}

/** Publish (or update) a production's hosted pages: the operator panel spec (live-resolved,
 *  entries included) AND the pinned output payload, in one write (docs/CLOUD_PLAYOUT.md §2 —
 *  the two surfaces must agree on the cue list). Prunes log rows older than 7 days (the 0029
 *  owner DELETE policy) so a 24/7 output URL never grows the log without bound.
 *  Returns every capability slug, or null offline. */
export async function publishControlShow(
  show: Show,
  publishedOf?: CuePublished,
  rev?: number,
  /** The shared data the publishing page shows, read as the write leaves: what a new row starts from.
   *  Absent, or undefined where the page has not read it, this browser's stored tree does. */
  shownData?: () => JsonObject | undefined,
  /** A second try: there was a publication a moment ago, so with none now somebody stopped it (#5031). */
  again = false,
): Promise<PublishedCapabilities | null> {
  // THE LIBRARY->AIR GATE, before anything else - including the backend check: an invalid
  // graphic cannot publish, and that is true of this function whoever calls it and wherever it
  // runs (validation/productionGate.ts - the same publishGate the community door runs). A
  // library record may be a broken draft; what is pinned to an output URL may not.
  const library = loadGraphics();
  // `publish`: a stranger's OGraf package would reach the outputs as an empty document until its
  // isolated mount does (E3.2a), so the gate refuses a production holding one.
  assertProductionGate(show.graphics, library, 'publish');
  const sb = await getSupabase();
  if (!sb) return null;
  const raw = await buildOutputPayload(show, library, publishedOf);
  const built = raw.soundAssets?.length ? await publishAudio(raw) : raw;
  // THE VERSION STAMP (payloadVersion.ts): the previous stamp, read as ONE field so the
  // multi-megabyte payload is not downloaded to learn it. A production published for the first
  // time, or last published before stamps existed, starts at 1. The write below lands only on this
  // same version (the publish guard, docs/work-specs/publish-guard/spec.md G4), so a read that
  // fails stops the publish.
  // The panel rides along (no template payload in it): the entries of a graphic whose record this
  // publisher does not hold stay as published (`buildPanelSpec`).
  // …and its OBS scenes, as small as the stamp: what this publish replaces, for the page that
  // takes a graphic that joins a scene (#2489, `PublishedCapabilities.scenes`).
  // With parts on (live-publishing G4 section 4), this page's own last publish stands in for the
  // read while the stored stamp is still that one (a stale one answers `moved`), and a read names
  // small columns: the stamp, the head's scenes, the panel only when a graphic's record is in
  // another library. A publish that names no revision reads the stamp: its older-design check below
  // is judged against what is stored, not what this page last wrote.
  const inParts = await partialWritesOn();
  const own = inParts && rev !== undefined ? ownPublish(show.id) : null;
  const prev = own
    ? { ver: own.ver, scenes: own.scenes, panel: own.panel }
    : inParts
      ? await smallPublishedRead(sb, show, library)
      : await readPublishedWhole(sb, show.id);
  if (again && !prev) throw new Error('Publishing was stopped meanwhile. Press Publish to publish again.');
  const held = readPayloadVersion(prev?.ver);
  const heldPanel = readPanel(prev?.panel);
  const scenes = { before: readObsScenes(prev?.scenes) ?? [], after: built.scenes ?? [] };
  const edited = Object.fromEntries(show.graphics.map((g) => [g.name, designEditedAt(g, library)]));
  const stamped = await stampPayload(built, held, undefined, edited);
  // THE SAVED REVISION (live-publishing designs/G3.md section 2): a publish built from a record this
  // page knows is saved revision `rev` names it, so the server keeps publications in save order.
  const version: PayloadVersion = rev === undefined ? stamped : { ...stamped, r: rev };
  // NEVER AN OLDER DESIGN (publish-guard G3): this page's copy of a graphic is older than the one on
  // air - a second device not yet synced, or a teammate whose production has not received the newer
  // copy. A publish that names its revision is ordered by the server instead (designs/G3.md section 3).
  const older = rev === undefined ? olderDesigns(version, held) : [];
  if (older.length) {
    const one = older.length === 1;
    // The copy is the only truth (live-publishing G1 section 1): a reload cannot bring a newer design
    // in, only Update can, and only when this browser's library holds it.
    const updatable = show.graphics.some((g) => older.includes(g.name) && newerLibraryDesign(g, library));
    throw new PublishBehind(`${older.join(', ')} on air ${one ? 'is' : 'are'} newer than this production's copy.${updatable ? ' Update it from the library first.' : ''}`);
  }
  const expected: ExpectedVersion = { exists: !!prev, n: held?.n ?? null, at: held?.at };
  const output: OutputPayload = { ...built, ver: version };
  // The upsert names only the columns it owns, which is what keeps `audience_state` (0035) —
  // open/mode/prompt/round/rev, all of it live operator state — from being reset by a
  // re-publish mid-show. A whole-row write here would close the audience door every time
  // somebody fixed a typo in a cue.
  const published = {
    id: show.id,
    title: show.name,
    panel: buildPanelSpec(show, library, heldPanel),
    output,
    // The production-data BINDINGS travel with the publish because they are authored state,
    // like the panel and the payload (docs/PRODUCTION_DATA_PLAN.md §5). The server-side patch
    // RPC resolves against this column, so a production published without it accepts data
    // and moves no graphic. The live TREE goes with the first publish alone (`firstRow` below): after
    // that the server's own column is its authority.
    bindings: show.bindings ?? {},
    // The DATA SOURCES travel with them (migration 0097), so the server tick knows what to read
    // with every page closed. Connect, Disconnect and Pause write both again at once
    // (`writePublishedSources`), so neither waits for the next publish. Only the operators' row
    // policy reads the column: a Sheet link grants reading, and no output or audience function
    // selects it.
    sources: show.sources ?? [],
    // The COLLECTION RECIPES too (migration 0102, E7.2b): a source's agent writes each one's leaf
    // through the source route only while the row names it. Read by the route alone. Over the cap
    // (#1737) they are left out and the row keeps its own (the sources note says so).
    ...fittingCollections({ collections: show.collections ?? [] }).columns,
    // The control PROFILE travels at publish for the same reason the bindings do: how this
    // production arranges its controls is AUTHORED state, like the panel and the
    // payload, and the hosted surfaces must not have to guess it (migration 0058,
    // docs/CONTROL_PANEL_ANY_GRAPHIC.md §6e). An empty object rather than null, on the 0048
    // precedent, so a production published without one reads as "no profile" instead of being
    // null-checked at every use. The profile carries its own `v` inside the jsonb, so the
    // column never needs a version of its own. A profile this build reads is published in its
    // canonical form, which drops a removed `combine` list; one a newer build wrote goes verbatim.
    profile: profileForPublish(show.profile),
    // A TEAM production's published row belongs to the team (migration 0054), which is what lets
    // any member republish or operate it and keeps its four links fixed whoever publishes. Named
    // only for a team production, so a personal publish writes exactly the columns it always did
    // - and on a personal row the database would refuse a stamp nobody asked for anyway.
    ...(show.teamId ? { team_id: show.teamId } : {}),
  };
  // AN UPDATE, AND AN INSERT ONLY WHEN THERE WAS NOTHING TO UPDATE - not an upsert. PostgREST's
  // upsert sets every column of the payload, `id` included (`on conflict ("id") do update set "id"
  // = excluded."id", ...`, read off pg_stat_statements on a preview branch), and a key column in
  // the SET makes Postgres lock the existing row FOR UPDATE, which blocks every Take's KEY SHARE on
  // it for the whole multi-megabyte write. An update that leaves `id` out of the SET takes FOR NO
  // KEY UPDATE, which a Take passes (migration 0071, review finding ordering:F1).
  // ONLY WHAT CHANGED (live-publishing G4 section 4, R21): over an existing row, with the switch on,
  // the press sends the difference from the stored publication, as an automatic publish does. The
  // first Publish (an insert) and a path that falls back write whole, below.
  if (expected.exists && (await partialWritesOn())) {
    const got = await publishInParts(sb, show.id, built, published.panel, version, held, {
      title: published.title,
      bindings: published.bindings,
      sources: published.sources,
      collections: published.collections,
      profile: published.profile,
      ...(show.teamId ? { team_id: show.teamId } : {}),
    }).catch((e: unknown) => {
      throw isCollectionsOver(e) ? new Error(COLLECTIONS_TOO_LARGE) : e;
    });
    if (got.kind === 'moved') {
      forgetOwnPublish(show.id);
      throw new PublishBehind(RACED);
    }
    if (got.kind === 'landed') {
      noteOwnPublish(show.id, { ver: version, rev: rev ?? null, scenes: scenes.after, panel: published.panel });
      notePublishedBoxes(show.id, version, output.cues);
      return afterPublishWrite(sb, show, version, scenes, got.answer);
    }
    forgetOwnPublish(show.id);
  }
  // THE FIRST PUBLISH STARTS THE SERVER'S TREE from the one the page shows, which is the seed when
  // nobody changed it (#4048): bound fields air what PREVIEW did. Only a new row names the column. A
  // republish that did would put old values over the ones on air.
  const startedData = expected.exists ? undefined : (shownData?.() ?? loadLiveData(show.id, show.data));
  const firstRow = startedData ? { ...published, data: startedData } : published;
  const error = await writeControlShow(sb, firstRow, expected);
  // AN INSTANCE THAT HAS NOT RUN 0058 (or 0097, for `sources`) MUST STILL BE ABLE TO PUBLISH. PostgREST refuses the WHOLE
  // upsert when one named column is not in its schema cache, so naming `profile` unconditionally
  // would take the panel, the payload and the bindings down with it — every publish failing for
  // the window between this bundle going out and `db:push` applying the migration, and forever on
  // a self-hosted instance that is behind. This is the same policy the audience read-back below
  // already follows, stated there as "publishing a production must not start failing because an
  // instance has not run the latest migration", and the retry is the cheapest way to hold it: one
  // extra round trip, only on the instances that need it, and only until they are migrated.
  if (error === 'moved') throw new PublishBehind(RACED);
  // The database refused the collections (0138), should it ever measure more than the page: said,
  // never retried without them.
  if (error && isCollectionsOver(error)) throw new Error(COLLECTIONS_TOO_LARGE);
  if (error) {
    // An instance behind only on 0102 (PGRST204 naming `collections`) keeps its sources and
    // profile; any other error retries as before, without the three.
    const { collections: _new, ...withoutCollections } = firstRow;
    let retry = error.code === 'PGRST204' && error.message.includes("'collections'") ? await writeControlShow(sb, withoutCollections, expected) : error;
    if (retry && retry !== 'moved') {
      const { profile: _dropped, sources: _unknown, ...withoutProfile } = withoutCollections;
      retry = await writeControlShow(sb, withoutProfile, expected);
    }
    if (retry === 'moved') throw new PublishBehind(RACED);
    // The retry failing means the error was never about this column — report the ORIGINAL, which
    // is the one that describes what is actually wrong.
    if (retry) throw new Error(error.message);
  }
  notePublishedBoxes(show.id, version, output.cues);
  const landed = await afterPublishWrite(sb, show, version, scenes);
  return startedData ? { ...landed, startedData } : landed;
}

/** The publication as a press needs it, from small columns (G4 section 4): the stamp, the scenes
 *  from the head when it is current (else from the payload), the panel only when a graphic's record
 *  is in another library. Null: no row. */
async function smallPublishedRead(sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, show: Show, library: GraphicDoc[]): Promise<{ ver?: unknown; scenes?: unknown; panel?: unknown } | null> {
  const { data, error } = await readPublishedKeys(sb, show.id, ['scenes']);
  if (error) throw new Error(error.message);
  if (!data) return null;
  const missing = show.graphics.filter((g) => !isUnlinkedBasics(g) && !resolveSavedGraphicDoc(g, library)).map((g) => g.name);
  const panel: unknown = missing.length ? await publishedPanelEntries(sb, show.id, missing) : [];
  return { ver: data.ver, scenes: data.scenes, panel };
}

/** The publication's stamp and OBS scenes as stored now: what a page reads when another page
 *  published. A resolve would answer them too, with the whole payload and the log's head. Null: not
 *  published, or the read failed. */
export async function publishedScenesNow(id: string): Promise<{ ver: PayloadVersion; scenes: ObsScene[] } | null> {
  const sb = await getSupabase().catch(() => null);
  if (!sb) return null;
  const row = await readPublishedWhole(sb, id, null).catch(() => null);
  const ver = readPayloadVersion(row?.ver);
  return ver ? { ver, scenes: readObsScenes(row?.scenes) ?? [] } : null;
}

/** The files the publication carries, as stored now: what a page reads when another page published
 *  and the look has a logo (#4824). Null: not published, or the read failed. */
export async function publishedAssetsNow(id: string): Promise<OutputGraphicSpec['assets'] | null> {
  const sb = await getSupabase().catch(() => null);
  if (!sb) return null;
  const row = await readPublishedOutput(sb, id).catch(() => null);
  return readOutputPayload(row?.data?.output)?.graphics.flatMap((g) => g.assets) ?? null;
}

/** What a press's publish does once its write landed, whole or in parts: the prune, the slugs read
 *  back, the join page's brand and its readable name. */
async function afterPublishWrite(
  sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>,
  show: Show,
  version: PayloadVersion,
  scenes: { before: ObsScene[]; after: ObsScene[] },
  /** A publish in parts' answer: the slugs, whether phones have a page and their brand (G4). */
  answer?: Record<string, unknown>,
): Promise<PublishedCapabilities> {
  // The prune result is deliberately unread (best-effort retention; the 0029 owner DELETE
  // policy may not exist on an older instance) — run it beside the slug read-back. A publish in
  // parts prunes at most hourly from one page and reads nothing back: its answer says it.
  const fromAnswer = answer && typeof answer.slug === 'string'
    ? {
        data: {
          slug: answer.slug,
          outputSlug: (answer.output_slug as string | null) ?? null,
          joinSlug: (answer.join_slug as string | null) ?? null,
          presenterSlug: (answer.presenter_slug as string | null) ?? null,
          audience_state: answer.audience === true ? {} : null,
        },
        error: null,
      }
    : null;
  const [, readBack] = await Promise.all([
    fromAnswer && !pruneDue(show.id) ? Promise.resolve() : pruneControlEvents(sb, show.id),
    fromAnswer ??
      sb
        .from('control_shows')
        .select('slug, outputSlug:output_slug, joinSlug:join_slug, presenterSlug:presenter_slug, audience_state')
        .eq('id', show.id)
        .single(),
  ]);
  // A server WITHOUT 0035 answers the audience columns with an error rather than with nulls,
  // so the fallback re-reads the two columns that have always existed. Publishing a production
  // must not start failing because an instance has not run the latest migration.
  if (readBack.error) {
    const legacy = await sb.from('control_shows').select('slug, outputSlug:output_slug').eq('id', show.id).single();
    if (legacy.error) throw new Error(legacy.error.message);
    const row = legacy.data as { slug: string; outputSlug: string | null };
    return { ...row, joinSlug: null, presenterSlug: null, version, record: publishedRecordDigest(show), scenes };
  }
  const row = readBack.data as {
    slug: string;
    outputSlug: string | null;
    joinSlug: string | null;
    presenterSlug: string | null;
    audience_state: Record<string, unknown> | null;
  };
  // The brand travels at publish, merged into the state rather than replacing it — `open`,
  // `mode` and the round pointer are the operator's, not the publisher's.
  // The activated look when it is on, the captured one otherwise: activation copies the look it
  // turns on into `look` (model/shows.ts `setShowLookApplied`), so one member answers both.
  // It goes through `audience_set_join`, which merges the one key on the server: a read-modify-write
  // of the whole state here could put back a round another tab had just opened or stopped. The
  // brand carries the page settings and the published logo's URL (control/joinLogo.ts).
  // P5 (control/joinPageSync.ts): the page goes through the same one-at-a-time queue as
  // Interaction's sync, which reads the production as saved when this turn runs, so a title
  // changed during a long publish (or a slow logo upload) is what phones end on.
  if (row.audience_state) await sendJoinBrand(show, row.slug, fromAnswer ? ((answer!.brand ?? null) as AudienceBrand | null) : undefined);
  // A production that has never had an audience slug gets a READABLE one derived from its name,
  // here, on its first publish - so a link an operator can read out exists without anyone typing
  // an ending. Only on the first publish: after that the name is a shared URL, and republishing
  // to fix a typo in a cue must not move it (the Links panel says as much beside the field).
  // `row.joinSlug` being non-null is also the proof that this server HAS the column: an instance
  // that predates 0035 must not spend six failing round-trips on every publish.
  const derive = !show.joinSlug && !!row.joinSlug;
  const joinSlug = derive ? (await adoptDerivedJoinName(show)) ?? row.joinSlug : row.joinSlug;
  return {
    slug: row.slug,
    outputSlug: row.outputSlug,
    joinSlug,
    presenterSlug: row.presenterSlug,
    version,
    record: publishedRecordDigest(show),
    scenes,
  };
}

/** The production's brand to its join page, merged into the audience state by the server (P4, P5;
 *  see the comment at its use in `publishControlShow`). Also after an automatic publish
 *  (control/publishRevision.ts). */
export async function sendJoinBrand(show: Show, slug: string, known?: AudienceBrand | null): Promise<void> {
  const sb = await getSupabase();
  if (!sb) return;
  // A failed read throws, so it is never mistaken for "phones have no page yet" (P4). A brand the
  // caller already read with its publish (live-publishing G4) is used once instead of asking again.
  let given = known;
  const read = async () => {
    if (given !== undefined) {
      const brand = given;
      given = undefined;
      return brand;
    }
    const { data, error } = await sb.rpc('audience_set_join', { p_slug: slug, p_patch: {} });
    if (error) throw new Error(error.message);
    return ((data ?? null) as { brand?: AudienceBrand } | null)?.brand ?? null;
  };
  await syncJoinPage(
    show.id,
    {
      readShow: () => loadShows().find((s) => s.id === show.id) ?? show,
      readBrand: read,
      publishLogo: (current, known) => publishJoinLogo(current.id, current.look, known),
      send: async (brand) => {
        const { error } = await sb.rpc('audience_set_join', { p_slug: slug, p_patch: { brand } });
        if (error) throw new Error(error.message);
      },
    },
    0,
  );
}

/** Log rows older than 7 days removed, best effort (the 0029 owner DELETE policy may be missing on
 *  an older instance): every publish does it, so a 24/7 output URL never grows the log for ever. */
export function pruneControlEvents(sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, showId: string): Promise<unknown> {
  const cutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  return Promise.resolve(sb.from('control_events').delete().eq('show_id', showId).lt('created_at', cutoff)).catch(() => undefined);
}

/**
 * CONNECT, DISCONNECT AND PAUSE ON A PUBLISHED PRODUCTION (data-sources C2, AC-3): the row's
 * `bindings`, `sources` and `collections` written at once, so a field connected after publishing
 * moves the output with no new publish, the server's operator door accepts its path, and the tick
 * honours a Pause with the page closed. Only these columns: the panel and the payload stay as last
 * published. Throws on a refusal, or when it matched no row, so the page can say the change has not
 * reached the server and try again. Answers what the page says when the collections were left out
 * for being over the cap (#1737), else null.
 */
export async function writePublishedSources(showId: string, show: Pick<Show, 'bindings' | 'sources' | 'collections'>): Promise<string | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const write = (columns: Record<string, unknown>) => sb.from('control_shows').update(columns).eq('id', showId).select('id');
  let refusal = fittingCollections(show).refusal;
  let { data, error } = await writeNewestColumns(publishedColumns(show), write);
  // The database measured them over the cap (0138): the rest still goes.
  if (isCollectionsOver(error)) {
    refusal = COLLECTIONS_TOO_LARGE;
    ({ data, error } = await writeNewestColumns(publishedColumns(show).slice(1), write));
  }
  if (error) throw new Error(error.message);
  // Signed out, or no longer this account's row: the write matches nothing and says nothing.
  if ((data ?? []).length === 0) throw new Error('this account cannot change the published production');
  return refusal;
}

/**
 * A row published before migration 0097 has never had its sources written (NULL), or before 0102
 * its collections: give it this page's, and only while it is still NULL, so it can never replace
 * what another page wrote in the meantime. Answers whether this write set the sources; false when
 * the row had them already (or has no such column). Throws when the write itself failed, so the
 * caller can try the same again.
 */
export async function firstPublishedSources(showId: string, show: Pick<Show, 'bindings' | 'sources' | 'collections'>): Promise<boolean> {
  const sb = await getSupabase();
  if (!sb) return false;
  const first = (column: string) => (columns: Record<string, unknown>) => sb.from('control_shows').update(columns).eq('id', showId).is(column, null).select('id');
  const { data, error } = await writeNewestColumns(publishedColumns(show).slice(0, 2), first('sources'));
  if (missingColumn(error)) return false;
  if (error) throw new Error(error.message);
  const wrote = (data ?? []).length > 0;
  if (!wrote && (show.collections ?? []).length > 0 && !fittingCollections(show).refusal) {
    const late = await first('collections')({ collections: show.collections });
    if (late.error && !missingColumn(late.error)) throw new Error(late.error.message);
  }
  return wrote;
}

/** What a published production's sources write sends, newest columns first: an instance that has
 *  not run 0102 has no `collections`, one before 0097 no `sources` either; what it has still goes. */
const publishedColumns = (show: Pick<Show, 'bindings' | 'sources' | 'collections'>): Record<string, unknown>[] => [
  // Collections over the cap (#1737) are not sent: the first tier is then the second.
  ...(fittingCollections(show).refusal ? [] : [{ bindings: show.bindings ?? {}, sources: show.sources ?? [], collections: show.collections ?? [] }]),
  { bindings: show.bindings ?? {}, sources: show.sources ?? [] },
  { bindings: show.bindings ?? {} },
];
const missingColumn = (error: { code?: string } | null | undefined): boolean => error?.code === 'PGRST204' || error?.code === '42703';

/** Write the first of `tiers` the instance has every column of (PostgREST answers PGRST204 for a
 *  column it does not know), and answer that write. */
async function writeNewestColumns<T extends { error: { code?: string; message: string } | null }>(tiers: Record<string, unknown>[], write: (columns: Record<string, unknown>) => PromiseLike<T>): Promise<T> {
  let answer = await write(tiers[0]);
  for (const columns of tiers.slice(1)) {
    if (answer.error?.code !== 'PGRST204') break;
    answer = await write(columns);
  }
  return answer;
}

/** What `control_source_lease` and `control_source_commit` answer (migration 0097). */
interface LeaseRow {
  ok: boolean;
  claim?: string;
  owner?: string | null;
  gone?: boolean;
  paused?: boolean;
  snapshot?: Record<string, string>;
  content?: string | null;
  status?: Partial<SheetStatus> | null;
  tick?: boolean;
}
interface CommitRow {
  ok: boolean;
  moved?: boolean;
  paused?: boolean;
  data?: JsonObject | null;
  skipped?: string[];
}

/** A status the row holds, as this page shows it: an empty one (never read) is waiting. */
function rowStatus(status: Partial<SheetStatus> | null | undefined, reader: SheetStatus['reader'], tick: boolean): SheetStatus {
  const known = status && typeof status === 'object' && typeof status.state === 'string';
  return { ...initialStatus(reader), ...(known ? status : {}), reader, closedPage: tick };
}

/**
 * A PUBLISHED SOURCE'S LEASE, on the row (control/sheetSource.ts `SheetLeaseDoor`): the one lease
 * the browser readers, the server tick and later E4's agent share (migration 0097). Claim takes or
 * renews it on the control slug; settle writes a read through the operator's door and keeps the
 * snapshot and status, in one step the database refuses once the claim has moved, the source is
 * paused, or a path is no longer connected (that path alone is left out, and kept for later).
 * `hold` takes the tree the write answered with (productionDataSession.holdServerTree). A read that
 * changed nothing is kept on the row at most once a lease (its "checked" time), not every 5 s.
 * Letting go is a keepalive request, so it still leaves when the page is going away.
 */
export function publishedLeaseDoor(o: {
  slug: string;
  sourceId: string;
  owner: string;
  hold: (slug: string, tree: JsonObject) => void;
  note: (text: string) => void;
  /** The reader's lease (sheetSource `leaseOf`); the row holds any lease at most a minute. */
  leaseMs?: number;
}): SheetLeaseDoor {
  const leaseMs = o.leaseMs ?? SHEET_LEASE_MS;
  let tick = false;
  /** The claim this page last held, which letting go names. */
  let held: string | null = null;
  /** What the row last kept from this page, without its checked time, and when. */
  let kept: { claim: string; state: string; at: number } | null = null;
  const unchecked = (next: SheetReadState) => JSON.stringify({ ...next, status: { ...next.status, checkedAt: null } });
  const args = (claim: string | null, ttl: number) => ({ p_slug: o.slug, p_source: o.sourceId, p_owner: o.owner, p_claim: claim, p_ttl_ms: ttl });
  const said = new Set<string>();
  const sayOnce = (text: string) => {
    if (said.has(text)) return;
    said.add(text);
    o.note(text);
  };
  const lease = async (claim: string | null, ttl: number): Promise<LeaseRow> => {
    const sb = await getSupabase();
    if (!sb) throw new Error('offline');
    const { data, error } = await sb.rpc('control_source_lease', args(claim, ttl));
    // PGRST202: the function is not there (an instance behind on migrations). The reader then
    // falls back to this browser's own lease (control/sheetSource.ts).
    if (error) throw Object.assign(new Error(error.message), error.code === 'PGRST202' ? { code: 'no_lease' } : {});
    return data as LeaseRow;
  };
  return {
    claim: async (claim) => {
      const row = await lease(claim, leaseMs);
      tick = row.tick === true;
      held = row.ok && row.claim ? row.claim : null;
      if (!row.ok || !row.claim) {
        // A source the row does not list yet (its connection is on its way) waits.
        const reader = row.owner === 'tick' ? 'server' : 'other';
        return { held: false, status: row.gone ? null : rowStatus(row.status, reader, tick), reader };
      }
      const state: SheetReadState = {
        snapshot: row.snapshot && typeof row.snapshot === 'object' ? row.snapshot : {},
        content: typeof row.content === 'string' ? row.content : null,
        status: rowStatus(row.status, 'this', tick),
      };
      return { held: true, claim: row.claim, state, paused: row.paused === true };
    },
    settle: async (claim, writes, next) => {
      const state = unchecked(next);
      if (Object.keys(writes).length === 0 && kept?.claim === claim && kept.state === state && Date.now() - kept.at < leaseMs) return true;
      const sb = await getSupabase();
      if (!sb) return false;
      const { data, error } = await sb.rpc('control_source_commit', {
        p_slug: o.slug,
        p_source: o.sourceId,
        p_claim: claim,
        p_writes: writes,
        p_state: { ...next, status: { ...next.status, closedPage: tick } },
      });
      if (error) {
        sayOnce(`The Sheet’s change was not written: ${error.message}`);
        return false;
      }
      const row = data as CommitRow;
      if (!row.ok) return false;
      kept = { claim, state, at: Date.now() };
      if (row.data) o.hold(o.slug, row.data);
      for (const path of row.skipped ?? []) sayOnce(`A connected field has not reached the published production yet (${path}); it follows the Sheet once it has.`);
      return true;
    },
    release: () => {
      const claim = held;
      held = null;
      const cfg = loadBackendConfig();
      if (!claim || !isBackendConfigured(cfg)) return;
      // Not through the client: a reload or a closed tab cancels an ordinary request.
      void showFetch(`${cfg.url}/rest/v1/rpc/control_source_lease`, {
        method: 'POST',
        keepalive: true,
        headers: { apikey: cfg.anonKey, authorization: `Bearer ${cfg.anonKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(args(claim, 0)),
      }).catch(() => {});
    },
  };
}

/** The published version is ahead of what this page built from: another page published between
 *  this publish's read and its write (G4), or holds a newer design than this page's copy (G3).
 *  Nothing was written. The caller pulls the latest record and publishes once more, which settles
 *  both when the newer copy has reached the record; the message is for when it has not. */
export class PublishBehind extends Error {}

const RACED = 'Another page published at the same moment. Publish again.';

/** The published version a write may land on: no row yet, or the row as read, by its stamp's
 *  number (null: published before stamps) and its time ('' or absent: the number only). An
 *  unpublish restarts the number, so the time tells a new publication from the one read (#2557). */
interface ExpectedVersion {
  exists: boolean;
  n: number | null;
  at?: string;
}

/**
 * Where the press reads the stored stamp and matches it (#2616): `published_ver`, the copy of
 * `output->'ver'` the publication guard keeps on every write naming `output` (0118), so neither
 * the read nor the write's filter decompresses the multi-megabyte payload to learn one number.
 * Read and filter always use the same column, so a row on which the two disagree still publishes.
 * An instance behind 0118 answers 42703 naming the column; this page then uses the payload's own
 * stamp, as before, from then on.
 */
let stampColumn: 'published_ver' | 'output->ver' = 'published_ver';

function behindPublicationGuard(error: { code?: string; message?: string } | null): boolean {
  return !!error && error.code === '42703' && /published_ver/.test(error.message ?? '');
}

/** The stored stamp, OBS scenes and panel a whole publish starts from. Null: no row. The stamp
 *  comes from `published_ver`; the scenes from the head while it is current, else from the payload
 *  (#2670, `readPublishedKeys`). */
export async function readPublishedWhole(
  sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>,
  id: string,
  columns: 'panel' | null = 'panel',
): Promise<{ ver?: unknown; scenes?: unknown; panel?: unknown } | null> {
  const read = () => readPublishedKeys(sb, id, ['scenes'], { ...(columns ? { columns } : {}), stamp: stampColumn });
  let previous = await read();
  if (stampColumn === 'published_ver' && behindPublicationGuard(previous.error)) {
    stampColumn = 'output->ver';
    previous = await read();
  }
  if (previous.error) throw new Error(previous.error.message);
  return previous.data as { ver?: unknown; scenes?: unknown; panel?: unknown } | null;
}

/**
 * Write a published row by id, only over the version `expected` names: update it where it exists,
 * insert it where it does not. Answers the error that describes the failure, `'moved'` when the
 * row is no longer the version read (another publish landed first), or null. The columns are
 * exactly the ones given; `id` is the address and is never in the update's SET, so the row lock is
 * NO KEY UPDATE. The condition is a filter on the stored stamp (`stampColumn`).
 */
export async function writeControlShow(
  sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>,
  row: { id: string } & Record<string, unknown>,
  expected: ExpectedVersion,
): Promise<{ message: string; code?: string } | 'moved' | null> {
  const { id, ...columns } = row;
  if (expected.exists) {
    const write = () => {
      const update = sb.from('control_shows').update(columns).eq('id', id);
      if (expected.n === null) return update.is(stampColumn, null).select('id');
      const byNumber = update.eq(`${stampColumn}->>n`, String(expected.n));
      return (expected.at ? byNumber.eq(`${stampColumn}->>at`, expected.at) : byNumber).select('id');
    };
    let landed = await write();
    if (stampColumn === 'published_ver' && behindPublicationGuard(landed.error)) {
      stampColumn = 'output->ver';
      landed = await write();
    }
    if (landed.error) return landed.error;
    return (landed.data ?? []).length > 0 ? null : 'moved';
  }
  const inserted = await sb.from('control_shows').insert(row);
  if (!inserted.error) return null;
  if (inserted.error.code !== '23505') return inserted.error;
  // Taken: by a publish that inserted first, or by a row this account cannot see, which no retry
  // can fix, so that one keeps its own error.
  const seen = await sb.from('control_shows').select('id').eq('id', id).maybeSingle();
  return seen.data ? 'moved' : inserted.error;
}

/**
 * Claim the first free slug derived from the production's name, or null when none of the
 * candidates is available and the random one the database minted has to stand.
 *
 * The retry IS the availability check (see `claimJoinName`), so this walks the candidates rather
 * than asking which is free - and it stops at the first success, which is why a busy name lands
 * as `friday-night-live-2` rather than as a number nobody chose.
 */
async function adoptDerivedJoinName(show: Show): Promise<string | null> {
  for (const candidate of joinNameCandidates(show.name)) {
    const failure = await claimJoinName(show.id, candidate);
    if (!failure) return candidate;
  }
  return null;
}

/** The public audience URL for a join slug: the short `/j/<name>` link a QR code and the Join card
 *  carry (interaction spec D2). `/join/<name>` keeps working for links already handed out. */
export function joinPageUrl(joinSlug: string): string {
  return joinShortUrl(window.location.origin, joinSlug);
}

/** The presenter's read-only view — a DIFFERENT capability on the same entry. */
export function presenterPageUrl(presenterSlug: string): string {
  return `${window.location.origin}/join?pv=${encodeURIComponent(presenterSlug)}`;
}

/**
 * Claim a READABLE join name, so an operator can say "noacg dot app slash join slash friday
 * night live" on air instead of spelling out base64.
 *
 * It is an ordinary owner UPDATE, not an RPC and not a migration: `control_shows_owner_all`
 * (0008) already lets an owner write their own row, and publishing has always done exactly
 * this. Every rule that makes a name safe is ON THE COLUMN in 0035 - the shape, the
 * reserved-word list, and the unique index - and that migration says in its own comment why a
 * second copy in TypeScript would be wrong. So this validates NOTHING itself; it asks, and
 * translates whatever the database answers.
 *
 * THERE IS DELIBERATELY NO AVAILABILITY CHECK. The owner policy means a lookup could only ever
 * see the caller's own rows, so "is this free?" is unanswerable without a function that reads
 * everyone's - which would be an enumeration oracle over every production's public URL. Trying
 * the claim IS the check, and a taken name comes back as a unique violation.
 */
export async function claimJoinName(showId: string, name: string): Promise<string | null> {
  const wanted = name.trim();
  if (!wanted) return 'Type a name first.';
  const sb = await getSupabase();
  if (!sb) return 'This build runs offline. Publish the production first.';
  const { error } = await sb.from('control_shows').update({ join_slug: wanted }).eq('id', showId);
  if (!error) return null;
  // 23505 unique_violation / 23514 check_violation are the two the constraints raise. The
  // check covers BOTH the shape and the reserved list, and the database does not say which -
  // so the message names both rather than guessing at one.
  if (error.code === '23505') return `“${wanted}” is already taken. Try another.`;
  if (error.code === '23514') {
    return `“${wanted}” cannot be used: 3–40 letters, numbers, - or _, and not a word the site reserves.`;
  }
  return error.message;
}

/** The signed-in owner's hosted control pages. */
export async function myControlShows(): Promise<ControlShowRow[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from('control_shows')
    .select('id, slug, outputSlug:output_slug, title')
    .order('created_at');
  if (error) return [];
  return (data ?? []) as ControlShowRow[];
}

export interface HeldPublication { slug: string; outputSlug: string | null; joinSlug: string | null; presenterSlug: string | null; rev: number | null }

/** What the server holds of this production's publication: its addresses and the saved revision it was
 *  published from. Null: not published, or an instance whose table cannot say (behind 0118), and the page
 *  then goes by its own record. `unanswered`: no session, or the read failed. */
export async function heldPublication(showId: string): Promise<HeldPublication | null | 'unanswered'> {
  const sb = await getSignedInSupabase();
  if (!sb) return 'unanswered';
  const { data, error } = await sb
    .from('control_shows')
    .select('slug, outputSlug:output_slug, joinSlug:join_slug, presenterSlug:presenter_slug, rev:published_rev')
    .eq('id', showId)
    .maybeSingle();
  if (error) return error.code === '42703' ? null : 'unanswered';
  return data as HeldPublication | null;
}

/** The renderer's last heartbeat, read as ONE column (the owner's cheap 30 s poll — resolving
 *  the whole row would re-download the multi-MB pinned payload to read a timestamp). */
export async function controlOutputSeenAt(showId: string): Promise<string | null> {
  // Signed out there is no owner to read it for (#2800).
  const sb = await getSignedInSupabase();
  if (!sb) return null;
  const { data, error } = await sb.from('control_shows').select('output_seen_at').eq('id', showId).single();
  if (error) return null;
  return (data as { output_seen_at: string | null }).output_seen_at ?? null;
}

/** The account's published productions, own and team (the permanent dock's list,
 *  obs-scene-operations AC-9): the rows its policy lets this account read, by id, title and team.
 *  Null signed out or when the read failed. */
export async function publishedProductions(): Promise<{ id: string; title: string; teamId: string | null }[] | null> {
  const sb = await getSignedInSupabase();
  if (!sb) return null;
  const { data, error } = await sb.from('control_shows').select('id, title, team_id').order('title').limit(500);
  if (error || !Array.isArray(data)) return null;
  return (data as { id: string; title: string | null; team_id: string | null }[]).map((r) => ({ id: r.id, title: r.title ?? '', teamId: r.team_id ?? null }));
}

export async function unpublishControlShow(id: string): Promise<void> {
  const sb = await getSupabase();
  if (!sb) return;
  await sb.from('control_shows').delete().eq('id', id);
  // A publish after this one starts again from the row as it is then, never from this page's own
  // last stamp, which named the publication just removed (#2557).
  forgetPublication(id);
}

// ── The operator side (capability-addressed; works signed-out) ───────────────

/**
 * DOES THIS SERVER HAVE THE SEQUENCE ROAD (migration 0071)? Asked once per page load, by the first
 * resolve: the new resolve answers, or the server proves it has none (`seqRoadVerdict` says what
 * proves it, for a page that sends and for one that only follows), and then this page runs today's
 * protocol for the rest of its life. A page is not switched mid-session: a live-path migration can
 * land while it is open (D7), and a page that changed protocol under an operator would have two
 * cursors for one log. Anything else decides nothing: the caller asks again.
 */
// One per document: the renderer's resolve (its own rule, `controlOutputResolve`) runs only in
// src/output/main.ts, never in a document that sends.
let seqRoad: 'unknown' | 'present' | 'absent' = 'unknown';
/** Read fresh, never narrowed: another resolve may have decided while this one was asked. */
const givenUp = () => seqRoad === 'absent';
/** Statement timeouts (57014), and refusals (`isRefusal`), the protocol-2 resolve has answered in
 *  a row. Overlapping resolves (a dev build mounts the wire twice) each count. */
const seqInRow = { timeouts: 0, refusals: 0 };

/** Ask a protocol-2 resolve. `undefined` means use today's RPC (this server has no sequence road,
 *  learned now or before); a failure means nothing was decided and the caller asks again. */
async function askSeqRoad(
  sb: NonNullable<Awaited<ReturnType<typeof getSupabase>>>,
  rpc: string,
  args: Record<string, unknown>,
  asker: SeqRoadAsker,
): Promise<RpcAnswer<Record<string, unknown> | null> | undefined> {
  if (seqRoad === 'absent') return undefined;
  const { data, error, status } = await sb.rpc(rpc, args);
  seqInRow.timeouts = error?.code === '57014' ? seqInRow.timeouts + 1 : 0;
  seqInRow.refusals = error && isRefusal(status, error.code) ? seqInRow.refusals + 1 : 0;
  if (!error) {
    // A resolve that answers after another one, overlapping it, gave up stays given up: the page
    // already follows by row id.
    if (givenUp()) return undefined;
    seqRoad = 'present';
    return { ok: true, value: data && typeof data === 'object' ? (data as Record<string, unknown>) : null };
  }
  if (seqRoadVerdict(status, error.code, seqInRow, asker, seqRoad === 'present') === 'ask-again') {
    return { ok: false, error: error.message };
  }
  seqRoad = 'absent';
  console.info(
    `[control] ${rpc}: ${error.code ?? ''} ${error.message.slice(0, 160)} - ` +
      (error.code === '57014'
        ? `${seqInRow.timeouts} statement timeouts in a row`
        : error.code === 'PGRST202'
          ? 'this server has no sequence road'
          : `${seqInRow.refusals} refusals in a row`) +
      ', so this page follows and sends by row id, without per-graphic order.',
  );
  return undefined;
}

/** Control slugs the ordered resolve last answered as no production. A press there asks the
 *  resolve again (the production may exist by now). */
const unknownSlugs = new Set<string>();
/** This slug's sends are numbered, or never can be: nothing to wait for. Not while a restarted
 *  wire's resolve is out: its answer comes first (./commandRoads.ts `resolving`, #3181). */
const roadKnown = (slug: string) => (seqSessions.has(slug) || givenUp()) && !resolving(slug);

/** Per control slug, the one wait for its road in progress. Shared, so the presses waiting on it
 *  resume in the order they were made and take their numbers in that order. */
const roadWaits = new Map<string, Promise<boolean>>();

/**
 * Until this production's road is known - its resolve answered on protocol 2, or the server has
 * none - or the first waiting press's `deadline` passes. At once with no backend. Answers true when
 * this wait's re-ask found no such production: a send there is the server's to refuse, by row id
 * as before. A re-ask nobody answered by the deadline decides nothing, and the next press asks again.
 */
function roadDecided(slug: string, deadline: number): Promise<boolean> {
  let wait = roadWaits.get(slug);
  if (!wait) {
    wait = (async () => {
      if (!(await getSupabase().catch(() => null))) return false;
      if (unknownSlugs.has(slug)) {
        const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), Math.max(0, deadline - Date.now())));
        const answer = await Promise.race([controlShowBySlug(slug).catch(() => null), late]);
        if (answer?.ok && !answer.value) return true;
      }
      // A restarted wire's answer wakes the wait at once (./commandRoads.ts `resolvedOrAfter`).
      while (!roadKnown(slug) && Date.now() < deadline) await resolvedOrAfter(slug, 100);
      return false;
    })().finally(() => roadWaits.delete(slug));
    roadWaits.set(slug, wait);
  }
  return wait;
}

/** Per control slug, what this page knows of the head (seqSend.ts). Set by the resolve, kept
 *  current by the follow's frames and by every answer; `sendControlVerb` sends proto 2 when one
 *  exists for its slug. */
const seqSessions = new Map<string, SeqSession>();

/** Each followed session's read of its log's tail, now (`followControlLog`): a refused press reads
 *  what overtook it at once, and only then can the press be made again (seqSend.ts `settleAnswer`). */
const followReads = new WeakMap<SeqSession, () => void>();

/** Read the log's tail now, on the numbered road. The id road reads at its next poll. */
export function readLogNow(slug: string): void {
  const session = seqSessions.get(slug);
  if (session) followReads.get(session)?.();
}

/** Whether this page's sends for `slug` go in order per graphic (protocol 2: each press numbered,
 *  an older one skipped once a later one applied). Not before the first resolve, and never on a
 *  page on protocol 1 (`seqRoadVerdict`): there a send that commits late can air over a later one,
 *  so the page shows it (`UnorderedSends`) and nothing may send on its own (selectionAir.ts holds). */
export const sendsInOrder = (slug: string): boolean => seqSessions.has(slug);

function seqPlanFor(slug: string, row: Record<string, unknown>): SeqPlan {
  const epoch = typeof row.epoch === 'string' ? row.epoch : null;
  const graphics = row.graphics && typeof row.graphics === 'object' ? (row.graphics as Record<string, HeadSummary>) : {};
  // A page that resolves again (a reconnect) keeps what it learned in the same epoch.
  const session = seqSessions.get(slug) ?? createSeqSession(epoch, {});
  learnHead(session, epoch, graphics);
  // The heads just learnt hold every row up to this one.
  if (row.seq !== undefined && row.seq !== null) hearRows(session, [{ seq: Number(row.seq) }], false, Date.now());
  seqSessions.set(slug, session);
  return {
    epoch,
    from: Number(row.seq ?? 0),
    tail: (after, followed) => hostedControlTailSeq(slug, after, followed),
    session,
  };
}

/** Resolve the OPERATOR's view by the control capability. A null VALUE means no such production
 *  (a wrong link, or unpublished); a failure means the server did not answer - a database or
 *  PostgREST outage - and the operator page must say so and ask again, never "not found". */
export async function controlShowBySlug(slug: string): Promise<RpcAnswer<ResolvedControlShow | null>> {
  // A client that failed to load (its chunk did not arrive) is a failure to ask, like any other.
  const sb = await getSupabase().catch(() => null);
  if (!sb) return { ok: false, error: 'no backend client' };
  // PROTOCOL 2 FIRST, today's resolve when the server has no sequence road (`seqRoad`). A resolve
  // nobody answered is a failure on either road, and the caller asks again.
  const next = await askSeqRoad(sb, 'control_show_resolve', { p_slug: slug }, { sends: true });
  if (next) {
    if (!next.ok) return next;
    if (next.value) {
      unknownSlugs.delete(slug);
      // Migration 0131: the resolve says it too, so an All out that is this page's first press is
      // sent until it lands (#2905). It only raises the flag: a resolve without it (0131 held for a
      // quiet window) must not undo what a send answer taught; the send answers lower it.
      if (next.value.all_out_once === true) allOutOnce = true;
    } else unknownSlugs.add(slug);
    return { ok: true, value: next.value ? readResolvedShow(next.value, seqPlanFor(slug, next.value)) : null };
  }
  seqSessions.delete(slug);
  const { data, error } = await sb.rpc('control_show_by_slug', { p_slug: slug });
  if (error) return { ok: false, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { ok: true, value: null };
  return { ok: true, value: readResolvedShow(row as Record<string, unknown>, undefined) };
}

/** One resolve's answer, whichever RPC gave it: the proto-2 resolve answers today's columns by
 *  the same names, plus the head. */
function readResolvedShow(row: Record<string, unknown>, seq: SeqPlan | undefined): ResolvedControlShow {
  return {
    id: row.id as string,
    title: row.title as string,
    panel: readPanel(row.panel),
    staged: (row.staged ?? {}) as ResolvedControlShow['staged'],
    live: (row.live ?? {}) as ResolvedControlShow['live'],
    // The log baseline (0008 returns it; the client used to drop it and start at 0, which
    // made the first live row look like a hole and tail-replay from the log's very start).
    lastEventId: Number(row.last_event_id ?? 0),
    output: readOutputPayload(row.output),
    outputSeenAt: (row.output_seen_at as string | null) ?? null,
    liveCue: readLiveCue(row.live_cue),
    profile: readPublishedProfile(row.profile),
    ...(seq ? { seq } : {}),
  };
}

/**
 * AN RPC EITHER ANSWERED - possibly with nothing - OR FAILED, and the two must never collapse
 * into one value. "No such production" and "the request never arrived" look identical as a null,
 * and a caller that concludes from a failure puts a live graphic off air: the renderer's boot
 * used to paint its wrong-URL card over a real airing because one resolve was dropped. The RPCs
 * the RECOVERY path depends on therefore answer with this, and their callers retry.
 */
export type RpcAnswer<T> = { ok: true; value: T } | { ok: false; error: string };

/** Options for `untilAnswered`. `limit` of 0 (the default) retries for good. */
export interface UntilAnsweredOptions {
  /** The first backoff, doubling per attempt. */
  first?: number;
  /** The backoff ceiling — it keeps knocking at this rate. */
  max?: number;
  /** How many attempts in total; 0 means never give up. */
  limit?: number;
  onRetry?: (attempts: number, error: string) => void;
  /** Asked after every failure and every wait: true ends the walk with the last failure, so a
   *  page that has gone away stops asking. */
  stop?: () => boolean;
  /** Injected so a spec can drive the walk without spending its own seconds. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * Call until it ANSWERS, backing off between attempts, and hand back the answer (or the last
 * failure once `limit` is reached). Retrying for good is the right default where there is no
 * fallback to degrade to: a browser source that never resolves its production has nothing else
 * to try, so giving up means dark until a human notices.
 */
export async function untilAnswered<T>(
  attempt: () => Promise<RpcAnswer<T>>,
  opts: UntilAnsweredOptions = {},
): Promise<RpcAnswer<T>> {
  const first = opts.first ?? 500;
  const max = opts.max ?? 10_000;
  const limit = opts.limit ?? 0;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let tries = 0; ; tries += 1) {
    // A THROW is a question nobody answered too (the client library's chunk failing to load is
    // one), never a reason to reject the whole walk: that left the renderer's boot dead.
    let answer: RpcAnswer<T>;
    try {
      answer = await attempt();
    } catch (err) {
      answer = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (answer.ok) return answer;
    if ((limit > 0 && tries + 1 >= limit) || opts.stop?.()) return answer;
    opts.onRetry?.(tries + 1, answer.error);
    await wait(Math.min(max, first * 2 ** tries));
    if (opts.stop?.()) return answer;
  }
}

/** Resolve the RENDERER's view by the output capability — payload + live snapshot only.
 *  A null VALUE means the capability is gone (unpublished or rotated); a failure means the
 *  question was never answered, and the caller must ask again rather than conclude. */
async function controlOutputBySlug(outputSlug: string): Promise<RpcAnswer<ResolvedOutputShow | null>> {
  const sb = await getSupabase();
  if (!sb) return { ok: false, error: 'no backend client' };
  const { data, error } = await sb.rpc('control_output_by_slug', { p_output_slug: outputSlug });
  if (error) return { ok: false, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { ok: true, value: null };
  return { ok: true, value: readResolvedOutput(row as Record<string, unknown>, false) };
}

/**
 * The renderer's resolve, protocol 2 first (`control_output_resolve`, migration 0071), today's
 * `controlOutputBySlug` when this server has no sequence road (`seqRoad`). Same answer shape as
 * that one; on protocol 2 it also carries `seq` and every report carries its seq baseline.
 */
export async function controlOutputResolve(outputSlug: string): Promise<RpcAnswer<ResolvedOutputShow | null>> {
  const sb = await getSupabase();
  if (!sb) return { ok: false, error: 'no backend client' };
  // A renderer is never left dark by the new road: its resolve reads more than today's (the
  // reports' seq baselines, the legacy check), and if that keeps running out of statement time
  // the renderer boots on today's resolve and follows by row id for this session (review
  // oldclients:F2). An operator page has a person to tell and keeps asking.
  const next = await askSeqRoad(sb, 'control_output_resolve', { p_output_slug: outputSlug }, { sends: false, timeoutsBeforeAbsent: OUTPUT_RESOLVE_TIMEOUTS });
  if (next) return next.ok ? { ok: true, value: next.value ? readResolvedOutput(next.value, true) : null } : next;
  return controlOutputBySlug(outputSlug);
}

/** Statement timeouts in a row on the renderer's protocol-2 resolve before it gives up on it. */
const OUTPUT_RESOLVE_TIMEOUTS = 3;

function readResolvedOutput(row: Record<string, unknown>, proto2: boolean): ResolvedOutputShow {
  return {
    id: row.id as string,
    title: row.title as string,
    output: readOutputPayload(row.output),
    live: (row.live ?? {}) as LiveReportMap,
    lastEventId: Number(row.last_event_id ?? 0),
    ...(proto2 ? { seq: { epoch: typeof row.epoch === 'string' ? row.epoch : null, legacy: row.legacy === true } } : {}),
  };
}

/** A numbered row off the wire, or not: a log row (`readLogRow`) that also carries its seq and names
 *  its command, which is everything the follower orders and applies by. */
function isSeqRow(value: unknown): value is SeqLogRow {
  const row = readLogRow(value);
  return !!row && typeof row.seq === 'number' && typeof (row.msg as { t?: unknown }).t === 'string';
}

/** A head off the wire, or undefined when it is not one. */
function readSeqHead(value: unknown): SeqHead | undefined {
  const head = value as Partial<SeqHead> | null | undefined;
  return head && typeof head.seq === 'number' && head.graphics && typeof head.graphics === 'object'
    ? { seq: head.seq, graphics: head.graphics as Record<string, HeadSummary> }
    : undefined;
}

/** A `batch` frame off `seq-<show>`, or null (the database is the only writer, and a frame is
 *  still checked before anything is applied from it). */
function readSeqFrame(payload: unknown): SeqFrame<SeqLogRow> | null {
  const p = payload as { epoch?: unknown; rows?: unknown; head?: unknown } | null;
  if (!p || typeof p !== 'object' || !Array.isArray(p.rows)) return null;
  const head = readSeqHead(p.head);
  return { epoch: typeof p.epoch === 'string' ? p.epoch : null, rows: p.rows.filter(isSeqRow), ...(head ? { head } : {}) };
}

/** A `head` announcement off `seq-<show>` (0109): where the head stands, or null. */
function readSeqAnnouncement(payload: unknown): { epoch: string; seq: number } | null {
  const p = payload as { epoch?: unknown; seq?: unknown } | null;
  if (!p || typeof p !== 'object' || typeof p.epoch !== 'string' || typeof p.seq !== 'number' || !Number.isSafeInteger(p.seq)) return null;
  return { epoch: p.epoch, seq: p.seq };
}

/** A `control_*tail_seq` answer (a frame's shape, plus `reset`), or null when it is not one. */
function readSeqTail(data: unknown): SeqTail<SeqLogRow> | null {
  const frame = readSeqFrame(data);
  if (!frame) return null;
  return (data as { reset?: unknown }).reset === true ? { ...frame, reset: true } : frame;
}

/** The operator page's numbered tail (proto 2): rows after `after` in seq order, or null when the
 *  read failed - which is "nothing known", never "nothing missed". */
export async function hostedControlTailSeq(slug: string, after: number, epoch: string | null, signal?: AbortSignal): Promise<SeqTail<SeqLogRow> | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const read = sb.rpc('control_tail_seq', { p_slug: slug, p_after: after, p_epoch: epoch });
  const { data, error } = await (signal ? read.abortSignal(signal) : read);
  if (error) return null;
  return readSeqTail(data);
}

/** The renderer's numbered tail, as an answer or a failure (the boot walks it with `untilAnswered`). */
export async function controlOutputTailSeq(
  outputSlug: string,
  after: number,
  epoch: string | null,
): Promise<RpcAnswer<SeqTail<SeqLogRow>>> {
  const sb = await getSupabase();
  if (!sb) return { ok: false, error: 'no backend client' };
  const { data, error } = await sb.rpc('control_output_tail_seq', { p_output_slug: outputSlug, p_after: after, p_epoch: epoch });
  if (error) return { ok: false, error: error.message };
  const tail = readSeqTail(data);
  return tail ? { ok: true, value: tail } : { ok: false, error: 'not a tail answer' };
}

/**
 * The renderer's report on protocol 2 (`control_output_report_seq`): the same truth as
 * `controlOutputReport`, stored on the head instead of the production's hot row, with both
 * baselines - the seq a proto-2 boot follows from, and the id an older renderer or page reads.
 * Answers what became of it, so that one that was not stored can be written again (#5338).
 */
export async function controlOutputReportSeq(
  outputSlug: string,
  graphic: string,
  data: Record<string, string>,
  state: ReportState,
  baseline: {
    /** The last seq applied, and the epoch it belongs to: the server banks the seq only in that
     *  epoch (a republish the renderer has not seen yet must not get a baseline from a gone log). */
    seq: number;
    epoch: string | null;
    /** The highest row id applied: the baseline an older renderer or page reads. */
    event: number | null;
  },
): Promise<ReportAnswer> {
  const sb = await getSupabase();
  if (!sb) return 'refused';
  const { error, status } = await sb.rpc('control_output_report_seq', {
    p_output_slug: outputSlug,
    p_graphic: graphic,
    p_data: data,
    p_state: state,
    p_seq: baseline.seq,
    p_event: baseline.event,
    p_epoch: baseline.epoch,
  });
  return reportAnswer(error, status);
}

/** The renderer's gap fill — control_tail addressed by the output capability. An empty ANSWER
 *  means the log holds nothing after that row; a failure means nothing is known, which is not
 *  the same as "nothing was missed" and must never be read as it. */
export async function controlOutputTail(outputSlug: string, afterId: number): Promise<RpcAnswer<ControlEventRow[]>> {
  const sb = await getSupabase();
  if (!sb) return { ok: false, error: 'no backend client' };
  const { data, error } = await sb.rpc('control_output_tail', { p_output_slug: outputSlug, p_after: afterId });
  if (error) return { ok: false, error: error.message };
  return { ok: true, value: (data ?? []) as ControlEventRow[] };
}

/** The renderer's applied-state report (the output-slug sibling of control_report). */
export async function controlOutputReport(
  outputSlug: string,
  graphic: string,
  data: Record<string, string>,
  state: ReportState,
  /** The last log row applied when this truth was captured — the graphic's recovery baseline. */
  lastEventId: number | null = null,
): Promise<void> {
  const sb = await getSupabase();
  if (!sb) return;
  await sb.rpc('control_output_report', {
    p_output_slug: outputSlug,
    p_graphic: graphic,
    p_data: data,
    p_state: state,
    p_last_event_id: lastEventId,
  });
}

/** The renderer's heartbeat — operator surfaces read output_seen_at staleness. Resolves whether
 *  the server took it. */
export async function controlOutputSeen(outputSlug: string): Promise<boolean> {
  const sb = await getSupabase();
  if (!sb) return false;
  const { error } = await sb.rpc('control_output_seen', { p_output_slug: outputSlug });
  return !error;
}

/** The heartbeat with this page's session and what its host says (migration 0140): the same stamp,
 *  and one row per open output. `absent`: the instance has no such function yet, and the output
 *  calls `controlOutputSeen` as before (output/checkin.ts). */
export async function controlOutputCheckin(outputSlug: string, session: string, info: object): Promise<'ok' | 'absent' | 'failed'> {
  const sb = await getSupabase();
  if (!sb) return 'failed';
  const { error } = await sb.rpc('control_output_checkin', { p_output_slug: outputSlug, p_session: session, p_info: info });
  if (!error) return 'ok';
  return error.code === 'PGRST202' ? 'absent' : 'failed';
}

/** Where OBS has a scene link, to every page on the production's live topic at once (migration
 *  0171; output/obsRoad.ts). `absent`: the instance has no such function yet. */
export async function controlOutputScene(outputSlug: string, report: ScenePosition): Promise<'ok' | 'absent' | 'failed'> {
  const sb = await getSupabase();
  if (!sb) return 'failed';
  const { data, error } = await sb.rpc('control_output_scene', { p_output_slug: outputSlug, p_report: report });
  if (!error) return data ? 'ok' : 'failed';
  return error.code === 'PGRST202' ? 'absent' : 'failed';
}

// ── THE FAST ROAD (src/control/commandRoads.ts has the measurement and the whole argument) ────
//
// NOBODY HERE SENDS A BROADCAST. A verb leaves this machine once, as the `control_send_many` call
// it always was, and the database emits the command frame on the production's private topic
// inside that same transaction (migration 0056). So this file's job on the fast road is to say
// WHICH items may ride it - the rule below - and to JOIN the topic as a reader.
//
// The first version of this road had every client broadcasting for itself on a public topic, and
// that is what made a read-only output URL able to move a picture: the topic was derivable from
// the output capability and a public topic has no writers it can refuse. Moving the emission into
// the RPC is what puts the fast road behind the same authority as the durable one.

/**
 * SHOWS WHOSE FOLLOWER IS CATCHING UP, and why the fast road stands down while it is.
 *
 * `followControlLog`'s refill walk reads rows the socket could not deliver - after an outage, or
 * behind an id hole - and it is asynchronous. A broadcast arriving mid-walk is applied at once and
 * has no id to be ordered by, so it can land AHEAD of older rows the walk is still fetching: an
 * Out pressed during the outage, then a Take pressed now, and the renderer plays the graphic in
 * and then the arriving `stop` takes it back off. The final picture contradicts the operator's
 * last press, and no id reconciliation can see it because the two commands are genuinely
 * different.
 *
 * So while a walk is in flight the fast road is simply off - for followers AND for the sending
 * page's own optimistic apply, which would invert the same way. Nothing is lost: every command
 * still arrives on the durable road, in log order, which is what the walk is fetching.
 */
const recovering = new Set<string>();
/** Graphics held back behind a press a booting page kept off the fast road (#3140)… */
const bootSlow = new Set<string>();
/** …and how many such presses of each are still on their way: held back for as long as they are,
 *  however long that takes, and for the hold-back window after (the `finally` below). */
const bootSending = new Map<string, number>();

/**
 * HOW LONG A GRAPHIC STAYS ON THE SLOW ROAD AFTER AN EVENT, and why events take it at all.
 *
 * A machine `event` is the one command whose correct handling needs the DATABASE's own clock: the
 * renderer stamps a graphic's clock origin from the row's `created_at`, precisely so that two
 * browser sources of one production agree to the millisecond and a replayed row resumes a match
 * from where it really started (src/control/matchClockWire.ts). A broadcast has no server time,
 * and substituting the sending laptop's clock would put its skew on air. So a clock's events keep
 * the road they have always had.
 *
 * ONLY A CLOCK'S. Every other graphic ignores the instant, and keeping its events slow cost a
 * quiz's Select, Lock and Reveal the whole round trip, 350 ms to a second on a published
 * production against about 90 ms for a Take on the same page (owner, 2026-09-22: the quiz "felt
 * slower than normal graphics"). A sender that knows its graphics says which are clock-free
 * (`fastEvents`), and those events ride exactly like a Take. A sender that says nothing keeps
 * every event slow.
 *
 * That leaves ORDER. If an event is slow and the Take after it is fast, the Take can overtake the
 * event and reach a renderer in the wrong order. So a graphic that has just been sent an event
 * goes slow with it, briefly: 1200 ms, comfortably past the fan-out's measured 650 ms slow mode.
 * It is a deadline rather than an acknowledgement on purpose - nothing can wedge a graphic on the
 * slow road forever, and a failed insert heals by itself.
 *
 * The same interleaving ACROSS DEVICES is not fixed by this and cannot be from one sender: an
 * event from one operator and a Take from another, inside one fan-out window, can still land in
 * different orders on different renderers. The durable log remains the record of what was asked
 * for; https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/playout-lag-when-working-the-queue.md carries it as a known limit.
 */
const SLOW_AFTER_EVENT_MS = 1200;
/** Keyed by SHOW and graphic: a graphic key is a per-production layer name and collides freely
 *  across productions, so a bare name would hold back a different show's layer of the same name. */
const slowUntil = new Map<string, number>();
const slowKey = (showId: string | null, graphic: string) => `${showId ?? '-'}:${graphic}`;

/** The newest send of each graphic, by control slug and graphic, so a failed send is never sent
 *  again after a later press of the same graphic (failedSends.ts `sendWithResend`). An entry
 *  leaves when its send settles, so the map holds only sends in flight. */
const newestSend = new Map<string, object>();

/** Every command this page's log follow has heard back from the server, on either road, by the id
 *  its press minted: how a send abandoned on a slow link is known to have landed after all, when
 *  its own row came back before the send gave up (`sendControlVerb`, failedSends.ts
 *  ATTEMPT_TIMEOUT_MS). Bounded like any applied set (commandRoads.ts REMEMBERED). */
const heard = createAppliedOnce();

/** A press sent until it lands, by its commands' ids: the row of any of them heard back ends it as
 *  landed at once (#2655 R3), rather than at its next attempt. */
const awaitingRow = new Map<string, () => void>();
function hear(msg: unknown): void {
  heard.claim(msg);
  const oid = oidOf(msg);
  if (oid) awaitingRow.get(oid)?.();
}

/**
 * STOP SENDING (#2655 R6, R7a). Every press of this page takes the generation current when it was
 * made (`sendStopGeneration`, read at the press by graphicVerbs.ts) and the signal of that
 * generation. `stopSending` ends them all: an attempt in flight is abandoned, a wait in a lane or
 * for the road ends, and a press made before it that has not left yet never leaves. The
 * operator's Stop sending calls it, and so does All out before it leaves, so nothing pressed
 * before the panic is sent after it.
 *
 * AN ALL OUT SENT UNTIL IT LANDS has a stop of its own (#2656). The operator's Stop sending ends it
 * too; All out's own call (`keepAllOuts`) keeps an earlier All out going: once the later one lands,
 * the server answers the earlier one's copies as superseded (migration 0130). An All out sent once
 * keeps today's window and no stop ends it.
 */
let stopGeneration = 0;
let stopControl = new AbortController();
let allOutStop = new AbortController();
export const sendStopGeneration = (): number => stopGeneration;
export function stopSending(opts?: { keepAllOuts?: boolean }): void {
  stopGeneration += 1;
  const ended = stopControl;
  stopControl = new AbortController();
  ended.abort(stoppedError());
  if (opts?.keepAllOuts === true) return;
  const endedAllOuts = allOutStop;
  allOutStop = new AbortController();
  endedAllOuts.abort(stoppedError());
}

/** Whether the last `control_send_seq` answer (migration 0130) or `control_show_resolve` answer
 *  (0131) said that this server answers a copy of an All out as a duplicate once its page's panic
 *  mark covers it. Until one has, All out keeps the 4 s window (seqSend.ts `heldPress`). One server
 *  answers every production of this page. */
let allOutOnce = false;

/**
 * THE PRESSES SENT UNTIL THEY LAND THAT HAVE BEEN OUT LONGER THAN THE OLD WINDOW (#2655 R6): while
 * any is, PROGRAM reads "still sending" beside Stop sending. A React page subscribes.
 */
const stillSending = new Set<object>();
const stillSendingListeners = new Set<() => void>();
const stillSendingChanged = () => {
  for (const listener of stillSendingListeners) listener();
};
export const stillSendingCount = (): number => stillSending.size;
export function subscribeStillSending(listener: () => void): () => void {
  stillSendingListeners.add(listener);
  return () => stillSendingListeners.delete(listener);
}

/** Per production slug and graphic, the presses of this page on the numbered road still out (sent
 *  or waiting in their lane), each with what a later press that REPLACES the graphic does to it: it
 *  ends it (#2655 R7, newest wins), but one that only took the graphic off goes on for its other
 *  graphics (#4878), since the server leaves out the graphic pressed since. A Play that may be dropped
 *  ends no press made only of Outs (`outs`, #4830 L7). Ending one stops further attempts and ends a
 *  wait in its lane; an attempt already on its way gets its answer, as before. All out is never
 *  in here: no later press ends the panic control. */
const laneEnders = new Map<string, Map<object, { press: number; replacedBy: (key: string) => boolean; outs: boolean }>>();

/** What a late press asks (./latePress.ts), in a browser. */
const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const latePressIo: LatePressIo = {
  now: Date.now,
  timer: (ms, run) => {
    const id = setTimeout(run, ms);
    return () => clearTimeout(id);
  },
  reachable: backendReachable,
  offline: browserOffline,
  onOffline: (run) => {
    globalThis.addEventListener?.('offline', run);
    return () => globalThis.removeEventListener?.('offline', run);
  },
};
/** How often the browser got its network back: an attempt that spans one may have been sent. */
let timesOnline = 0;
globalThis.addEventListener?.('online', () => (timesOnline += 1));

/** A press ended before it left (stopped, or replaced by a later press while it waited in its lane):
 *  nothing of it can land, so it is not owed. */
const notSentError = (message = stoppedError().message) => Object.assign(new Error(message), { stopped: true, aired: false, sent: [] });

/** A signal that aborts when any of these does, with that one's reason, and the call that stops
 *  listening (the page's stop signal lives for a whole show, so a press must not stay on it). */
function eitherSignal(...signals: AbortSignal[]): { signal: AbortSignal; done: () => void } {
  const both = new AbortController();
  const off: (() => void)[] = [];
  for (const signal of signals) {
    if (signal.aborted) {
      both.abort(signal.reason);
      return { signal: both.signal, done: () => {} };
    }
  }
  for (const signal of signals) {
    const abort = () => both.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    off.push(() => signal.removeEventListener('abort', abort));
  }
  return { signal: both.signal, done: () => off.forEach((f) => f()) };
}


/** One item as `control_send_many` receives it: the command, plus the transport-only mark that
 *  says the database may put this one on the fast road (migration 0056 reads `fast` and inserts
 *  `graphic` and `msg`, so the mark never reaches the log or a receiver). */
type WireItem = ControlSendItem & { fast?: true };

/**
 * SEND ONE VERB, on both roads, from one press.
 *
 * The order is the design: this surface's own picture first, then the one call that writes the
 * durable row AND emits the command frame. The operator's own monitor therefore moves in zero
 * hops, and every other following surface moves when the RPC's transaction commits and the
 * private topic carries it - one road for authority, two speeds.
 *
 * WHEN THE SEND THEN FAILS, this page has already moved and nothing else has: the broadcast is
 * written in the same transaction as the row, so a refused verb aired nowhere but here. `play`
 * cannot be un-played, so the honest ending is to SAY so - this throws exactly as the plain send
 * always did, with `aired` telling the surfaces which sentence to use.
 */
async function sendControlVerbOnce(opts: {
  slug: string;
  /** The production's show id — the key the hold-back and the recovery stand-down are scoped by.
   *  Null when it is not known yet, which means no fast road for this verb: with no id there is
   *  no way to tell whether this surface is mid-catch-up, and the durable road is the honest
   *  answer to "I cannot tell". */
  showId: string | null;
  items: ControlSendItem[];
  /** Apply on THIS surface, called with the fast items before the send is awaited. */
  applyHere?: (items: ControlSendItem[]) => void;
  /** Which graphics' EVENTS may ride the fast road (see SLOW_AFTER_EVENT_MS): the ones with no
   *  clock, so no need for the row's server time (matchClockWire `eventsNeedServerTime`).
   *  Absent, every event takes the slow road, which is what every event did before. */
  fastEvents?: (graphic: string) => boolean;
  /** Which Takes and Updates need the row's server time as an event does: an imported duration's
   *  Take and a correction to a running imported clock (matchClockWire `needsServerInstant`, #1886).
   *  They take the slow road and hold their graphic back like a slow event. Absent, none do. */
  serverInstant?: (item: ControlSendItem) => boolean;
  /** This batch is (part of) All out, the panic control: on protocol 2 it is never refused as
   *  stale and never waits behind another send of its graphics (seqSend.ts). */
  allOut?: boolean;
  /** Protocol 2: this batch's number and base, taken at the press of a verb that leaves as several
   *  batches (`sendControlVerbs`). Absent, they are taken now. */
  sender?: SenderBody | null;
  /** When the press was made, if before this call (`sendControlVerbs` may have waited for the road):
   *  its resend window and its stamp run from the press. Absent, now. */
  pressedAt?: number;
  /** The stop generation the press was made in (`sendStopGeneration`, read at the press). A press
   *  made before the operator's Stop sending or an All out is never sent (#2655 R7a). Absent, now. */
  madeIn?: number;
  /** A stop of the caller's own, beside the page's (`stopSending`): the playout session's, which
   *  ends with its production (#2655 R3). Inside, the two combined. */
  stop?: AbortSignal;
  /** All out's stop, read at the press (`stopSending` says what ends it). Absent, now. */
  allOutStop?: AbortSignal;
  /** The caller's own stop alone (`stop` above, before it was combined with the page's): an All
   *  out sent until it lands sends no further copy once it ends (#2656). */
  ownStop?: AbortSignal;
  /** An operator's Play or Take (#4830): late, with the server out of reach, it is dropped, not sent
   *  on. `all`: its batches of only Outs too, which are part of one press (a folder's step, a Ready). */
  dropLate?: 'play' | 'all';
  /** Called if this batch, sent until it lands, is still being sent as the old 4 s window ends. */
  stillSending?: () => void;
  /** All out on the numbered road: what it leaves to a Take made after it, once it is late (#5092). */
  lateAllOut?: LateAllOut;
}): Promise<VerbSent> {
  const now = opts.pressedAt ?? Date.now();
  const { showId } = opts;
  // Made before a Stop sending or an All out: it never leaves (#2655 R7a). All out itself is the
  // press that stopped the others.
  if (!opts.allOut && opts.madeIn !== undefined && opts.madeIn !== stopGeneration) {
    throw notSentError();
  }
  const stop = opts.stop ?? stopControl.signal;
  const ownAllOutStop = opts.allOutStop ?? allOutStop.signal;
  // A press made before this production's resolve has decided the road waits for it, within its own
  // resend window: sent by row id instead, it would have no per-graphic order (#1697). One made
  // while others still wait joins them, so it cannot be numbered ahead of them.
  const missing =
    (!roadKnown(opts.slug) || roadWaits.has(opts.slug)) && (await roadDecided(opts.slug, now + RESEND_WINDOW_MS - MIN_ATTEMPT_MS));
  if (stop.aborted && !opts.allOut) throw notSentError();
  // A follower that is catching up takes NOTHING fast, its own presses included (see `recovering`
  // above): the walk is fetching rows older than this press and a frame applied now would land
  // ahead of them. Nor does a page that boots (./commandRoads.ts `holdFastRoad`, #3140): its follow
  // will replay older rows, and its press, once landed, is read into it after them.
  const bootHeld = !!showId && fastRoadHeld(showId);
  const fastRoad = !!showId && !recovering.has(showId) && !bootHeld;
  // The hold-back runs on the clock as the send leaves, after any wait for the road; the press's own
  // time still stamps it and bounds its resends.
  const sentAt = Date.now();
  // PROTOCOL 2 when this page resolved its production on it: the press gets its number and what
  // the operator had seen, read NOW, at the press (or as its road is decided) - not when the send
  // leaves (seqSend.ts).
  const session = seqSessions.get(opts.slug);
  // A press whose wait for the road ran out without either answer counts as unanswered, like the
  // resolve, and never turns into a send by row id (#1697). Decided before this page's own monitor
  // moves: it plays nothing that will not be sent (#1719). By row id only when decided so before
  // the send: the server has no sequence road, or no such production.
  const waitRanOut = !session && !missing && !givenUp() && !!(await getSupabase().catch(() => null));
  const sender = session ? (opts.sender ?? pressSender(opts.slug, session, opts.items, !!opts.allOut)) : null;
  // SENT UNTIL IT LANDS (#2655 R1) when no copy of it can ever air twice (seqSend.ts `heldPress`):
  // an All out too, on a server that said it answers a covered copy of one as a duplicate (#2656).
  const held = !!sender && heldPress(opts.items, sender.epoch ?? null, !!opts.allOut, allOutOnce);
  // ALL OUT ANSWERS ONLY TO ITS OWN STOP (#2655 R7a): neither a later All out nor its production
  // closing cuts it. One sent until it lands is ended by the operator's Stop sending (#2656), here
  // before this monitor moves, and its copies stop once its production closes (`ownStop`); one
  // sent once keeps today's window and is never stopped.
  const heldAllOut = held && !!opts.allOut;
  if (heldAllOut && ownAllOutStop.aborted) throw notSentError();
  // A batch numbered at an earlier press leaves this page's monitor alone on every graphic the page
  // has pressed again since: that later press is what stands, on air and here (the server leaves
  // it too, per graphic). Applied, the older batch put the graphic back on the monitor while air
  // kept the later press, and nothing ever corrected it (review 3 client:F1).
  const pressedBefore = new Set(sender ? presses.since(opts.slug, sender) : []);
  const overtaken = (graphic: string) => pressedBefore.has(graphic);
  const wire: WireItem[] = [];
  const fast: ControlSendItem[] = [];
  const heldBack: string[] = [];
  /** This press's graphics counted in `bootSending` until it settles. */
  const bootSent: string[] = [];
  for (const item of opts.items) {
    // Who pressed, and when, ride beside the id (livePath.ts `withSender`), so an output can time
    // the command from the press to its screen.
    // A command its sender gave an id keeps it (graphicVerbs.ts books its markers by it).
    const stamped: ControlSendItem = { graphic: item.graphic, msg: withSender(oidOf(item.msg) ? item.msg : withOid(item.msg), now) };
    rememberSent(stamped.msg);
    const key = slowKey(showId, item.graphic);
    // Left to right, so an event EARLIER IN THE SAME BATCH already holds its graphic back — a
    // snap-then-update pair must not have its second half overtake its first.
    // A clock-free graphic's event is an ordinary command and rides by the same rule as a Take.
    const isEvent = item.msg.t === 'event';
    // A clock's Take or correction that the row's own instant stamps is slow like a clock's event.
    const stampedByRow = !isEvent && !!opts.serverInstant?.(item);
    const mayBeFast = isEvent ? !!opts.fastEvents?.(item.graphic) : !stampedByRow;
    const rides = mayBeFast && fastRoad && (slowUntil.get(key) ?? 0) <= sentAt && !bootSending.has(key);
    // AN EVENT THAT DID NOT RIDE STILL HOLDS ITS GRAPHIC BACK, whichever reason kept it off: a
    // clock, a follower mid-catch-up, an unknown show, or an earlier hold. Otherwise the Take
    // behind it would ride the broadcast at about 90 ms while its own row was still in the
    // fan-out's 650 ms slow mode, and a renderer would apply the two in the wrong order. A row
    // stamped by its own instant holds it back the same way.
    // A press the boot held (#3140) holds its graphic back the same way: should the hold end while it
    // is still on its way, a later press must not move this monitor before its row is heard here.
    // So does a press that waited behind one: a later press must not ride past its row either.
    const behindBoot = bootSending.has(key) || (bootSlow.has(key) && (slowUntil.get(key) ?? 0) > sentAt);
    if (rides) bootSlow.delete(key);
    else if (bootHeld || behindBoot) {
      bootSlow.add(key);
      bootSending.set(key, (bootSending.get(key) ?? 0) + 1);
      bootSent.push(key);
    }
    if ((isEvent || stampedByRow || bootHeld || behindBoot) && !rides) {
      heldBack.push(key);
      slowUntil.set(key, sentAt + SLOW_AFTER_EVENT_MS);
    }
    if (rides && !overtaken(item.graphic) && !waitRanOut) fast.push(stamped);
    wire.push(rides ? { ...stamped, fast: true } : stamped);
  }
  // THIS PAGE'S OWN MONITOR, before the round trip. It is applying commands it has not sent yet,
  // which is safe for the same reason the two roads are: the minted id means the echo it gets
  // back - broadcast or durable row, whichever arrives - is recognised and dropped.
  if (fast.length > 0) opts.applyHere?.(fast);
  const send = {};
  const keys = [...new Set(opts.items.map((item) => `${opts.slug}:${item.graphic}`))];
  for (const key of keys) newestSend.set(key, send);
  const resend = { deadline: now + RESEND_WINDOW_MS, stillNewest: () => keys.every((key) => newestSend.get(key) === send) };
  const sent: VerbSent = { skipped: [], superseded: [], pressedAgain: [] };
  // ON THE NUMBERED ROAD a later press that REPLACES one of this press's graphics ends it, and a
  // later press that only modifies one waits for it (#2655 R7). Ended here, before this press
  // takes its own place in the lanes. A press that replaces some graphics and only modifies others
  // ends nothing: it waits as a modifying press does.
  const graphicOf = (key: string) => key.slice(opts.slug.length + 1);
  const replacing = !!sender && keys.every((key) => replacesGraphic(opts.items, graphicOf(key)));
  const replaced = new Set(replacing ? keys : []);
  /** Where an earlier press goes on for its other graphics (#4878): this one does not wait behind it. */
  const passes = new Set<string>();
  // A PLAY OR TAKE IS DROPPED once it is late and the server cannot be reached (#4830). Only the batch
  // that plays: a later one holds only Outs, which are sent until they land, unless they are part
  // of a folder's step or a Ready. A later Take ends those (`spared`).
  const watched = held && (opts.dropLate === 'all' || (!!opts.dropLate && opts.items.some((item) => item.msg.t === 'play')));
  const spared = onlyOuts(opts.items) && !watched;
  const dropped = new AbortController();
  const goNow = new AbortController();
  // `landedRow`: its own row was heard (R3); `laneEnd`: a later replacing press ended it while it
  // still waited in its lane. `superseded`: no further attempt once that happened.
  const landedRow = new AbortController();
  const laneEnd = new AbortController();
  let superseded = false;
  const end = () => {
    superseded = true;
    laneEnd.abort(notSentError('a later press replaced it'));
  };
  if (sender && !opts.allOut) {
    // One that may be dropped ends no Out: the Out must land if this press does not (#4830 L7).
    for (const key of replaced) {
      for (const { press, replacedBy, outs } of [...(laneEnders.get(key)?.values() ?? [])]) {
        // A later batch of a press leaves after its first: what was pressed since stands over it.
        if (press < sender.press && !(watched && outs) && !replacedBy(key)) passes.add(key);
      }
    }
    const left = new Set(keys);
    const replacedBy = (key: string) => {
      left.delete(key);
      const graphic = graphicOf(key);
      const onlyOff = opts.items.every((item) => item.graphic !== graphic || item.msg.t === 'stop' || (item.msg.t === 'cue' && !item.msg.cue));
      const ends = !onlyOff || left.size === 0;
      if (ends) end();
      return ends;
    };
    for (const key of keys) laneEnders.set(key, (laneEnders.get(key) ?? new Map()).set(end, { press: sender.press, replacedBy, outs: spared }));
  }
  const pressStop = eitherSignal(stop, dropped.signal);
  const laneStop = eitherSignal(pressStop.signal, landedRow.signal, laneEnd.signal);
  const late = watched
    ? watchLatePress({ pressedAt: now, lateAfterMs: RESEND_WINDOW_MS, drop: () => dropped.abort(droppedError(false)), goNow: () => goNow.abort() }, latePressIo)
    : null;
  const slow = {};
  // Its own row heard back lands it (R3): the press stops being sent at once.
  const oids = held ? wire.map((item) => oidOf(item.msg)).filter((oid): oid is string => !!oid) : [];
  for (const oid of oids) awaitingRow.set(oid, () => landedRow.abort(unansweredError()));
  const slowTimer = held
    ? setTimeout(() => {
        stillSending.add(slow);
        stillSendingChanged();
        opts.stillSending?.();
      }, Math.max(0, now + RESEND_WINDOW_MS - Date.now()))
    : null;
  // AN ALL OUT SENT UNTIL IT LANDS ENDS WITH ITS PRODUCTION (#2656), but not before the old window:
  // closed sooner, it is sent as every All out was, so the panic control pressed before the close
  // still takes off what it named.
  const closed = new AbortController();
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const ownStop = heldAllOut ? opts.ownStop : undefined;
  const onClose = () => {
    closeTimer = setTimeout(() => closed.abort(ownStop?.reason), Math.max(0, now + RESEND_WINDOW_MS - Date.now()));
  };
  if (ownStop?.aborted) onClose();
  else ownStop?.addEventListener('abort', onClose, { once: true });
  try {
    if (session && sender) {
      const settled = await sendSeqVerb(opts.slug, wire, session, sender, { ...resend, stillNewest: () => !superseded }, !!opts.allOut, {
        held,
        replaces: (key) => replaced.has(key),
        passes: (key) => passes.has(key),
        laneStop: opts.allOut ? landedRow.signal : laneStop.signal,
        stop: heldAllOut ? ownAllOutStop : opts.allOut ? new AbortController().signal : pressStop.signal,
        outs: spared,
        ...(late ? { late: { ready: late.ready, goNow: goNow.signal } } : {}),
        ...(opts.lateAllOut ? { lateAllOut: opts.lateAllOut } : {}),
        // Ended by a later replacing press: no further attempt, and a wait between two ends now.
        // An attempt already on its way still gets its answer (up to 8 s); if the later press lands
        // first, the record finds this one already paid (failedSends.ts `wouldOwe`). An All out
        // sent until it lands ends so with its production (`closed`, #2656).
        settled: eitherSignal(landedRow.signal, laneEnd.signal, ...(ownStop ? [closed.signal] : [])).signal,
      });
      sent.skipped = settled.skipped;
      if (settled.superseded) sent.superseded = Object.keys(sender.base);
      // Read at the answer: a press made while this one was on its way stands over it.
      sent.pressedAgain = presses.since(opts.slug, sender);
    } else {
      // A server that did not answer gets the same items again, minted ids and all, for a few
      // seconds (failedSends.ts says why that is safe and why it stops). Each attempt is abandoned
      // at its own deadline, so a request still held on this side is cancelled rather than left to
      // commit after a later press.
      if (waitRanOut) throw unansweredError();
      // All out is never stopped, on this road as on the numbered one (#2655 R7a).
      await sendWithResend((signal) => sendHostedControlBatch(opts.slug, wire, signal), { ...resend, ...(opts.allOut ? {} : { stop }) });
    }
    noteSend(true);
    if (bootHeld && showId) heldPressLanded(showId);
  } catch (e) {
    // ABANDONED, AND LANDED ANYWAY. Every attempt gave up without an answer, but the server
    // committed one of them and its row is already back: the send landed, and saying it had not
    // would tell the operator a Take that is on air is on their monitor only (#917). A row that
    // comes back only after this is settled by the page (failedSends.ts `heard`).
    // WHILE THE PAGE BOOTS (#3182) its follow has not caught up, so nothing hears that row in time:
    // a press the boot held that went unanswered, while the boot still holds, asks the boot whether
    // its row is in the log after the resolve before it is told it failed. Bounded by one attempt's
    // deadline; past it, or once the follow has caught up, the page settles it as above. A refusal,
    // a press stopped by the operator and one that never left are answered at once, as before.
    const unsure = isUncertain(e) && !(e as { stopped?: boolean }).stopped && !waitRanOut;
    const mine = new Set(wire.map((item) => oidOf(item.msg)).filter((oid) => oid !== null));
    const landedAnyway =
      wire.some((item) => heard.has(item.msg)) ||
      (unsure && bootHeld && !!showId && fastRoadHeld(showId) && (await heldRowsHave(showId, (msg) => mine.has(oidOf(msg) ?? ''), ATTEMPT_TIMEOUT_MS)));
    if (landedAnyway) {
      noteSend(true);
      if (bootHeld && showId) heldPressLanded(showId);
      if (session && sender) sent.pressedAgain = presses.since(opts.slug, sender);
      // An All out learnt from its own row, not from an answer: what stands on air over it is read here.
      const { lateAllOut: newest } = opts;
      if (newest) {
        if (Date.now() >= newest.mark.at + RESEND_WINDOW_MS) newest.late = true;
        await readNewer(opts.slug, newest);
        sent.skipped = Object.keys(sender?.base ?? {}).filter((graphic) => newest.named.has(graphic));
      }
      return sent;
    }
    noteSend(false);
    // THE PICTURE MOVED HERE AND NOWHERE ELSE. The surfaces word their notice off this flag,
    // because "Take failed" is a lie to an operator looking at the graphic on their own monitor.
    // The items go with it as they were sent, minted ids and all, so the page can recognise the
    // row if this send commits after all.
    const failed = e as Error & { aired?: boolean; sent?: ControlSendItem[]; stopped?: boolean };
    failed.aired = fast.length > 0 && !!opts.applyHere;
    // A press ended before it left keeps its empty `sent`: none of it can land, so none is owed.
    if (!(failed.stopped && Array.isArray(failed.sent))) failed.sent = wire.map(({ graphic, msg }) => ({ graphic, msg }));
    throw failed;
  } finally {
    // THE HOLD-BACK RUNS FROM WHEN THE ROW EXISTS, not from when the press left. The 1200 ms is
    // budgeted against the fan-out's 650 ms slow mode and assumes the insert itself was quick;
    // on the venue wifi this whole change exists for, `control_send_many` can take longer than
    // the window, and a Take pressed after it expired would then overtake the event's own row.
    // A send that ended abandoned (failedSends.ts ATTEMPT_TIMEOUT_MS) may still commit after this;
    // that is the late commit only a server-side revision check closes: on protocol 2 the server
    // refuses it as superseded by this page's later press (migration 0071).
    const landed = Date.now() + SLOW_AFTER_EVENT_MS;
    for (const key of heldBack) slowUntil.set(key, landed);
    for (const key of bootSent) {
      const left = (bootSending.get(key) ?? 1) - 1;
      if (left > 0) bootSending.set(key, left);
      else bootSending.delete(key);
    }
    for (const key of keys) if (newestSend.get(key) === send) newestSend.delete(key);
    for (const key of keys) {
      const enders = laneEnders.get(key);
      enders?.delete(end);
      if (enders?.size === 0) laneEnders.delete(key);
    }
    late?.done();
    laneStop.done();
    pressStop.done();
    if (slowTimer) clearTimeout(slowTimer);
    clearTimeout(closeTimer);
    ownStop?.removeEventListener('abort', onClose);
    for (const oid of oids) awaitingRow.delete(oid);
    if (stillSending.delete(slow)) stillSendingChanged();
  }
  return sent;
}

/** The ids of the commands this page load sent, in memory only: a duplicated tab copies the
 *  instance id in sessionStorage (livePath.ts), never these, so its commands read as another
 *  screen's. Bounded; the oldest goes first. */
const sentIds = new Set<string>();
function rememberSent(msg: unknown): void {
  const oid = (msg as { oid?: unknown }).oid;
  if (typeof oid !== 'string') return;
  sentIds.add(oid);
  if (sentIds.size > 2048) sentIds.delete(sentIds.values().next().value as string);
}
/** Whether this page load sent this command (its echo on either road). */
export const sentHere = (msg: unknown): boolean => {
  const oid = (msg as { oid?: unknown } | null)?.oid;
  return typeof oid === 'string' && sentIds.has(oid);
};

/** Per control slug and graphic, the newest press this page has numbered. */
const presses = createPressBook();

/** One batch's number and base, read now. */
function pressSender(slug: string, session: SeqSession, items: readonly ControlSendItem[], allOut: boolean): SenderBody {
  const body = senderBody(session, SENDER_ID, (lastPress += 1), [...new Set(items.map((item) => item.graphic))], allOut);
  presses.pressed(slug, body);
  return body;
}

/**
 * ONE PRESS THAT LEAVES AS SEVERAL BATCHES (All out over more than four layers, an Out of several
 * graphics): every batch is numbered and based HERE, at the press, then the
 * batches are sent one after another, stopping at the first that fails. Numbered as each one
 * left, a later batch took a number above a press the operator made while an earlier batch was on
 * its way, so an All out could undo that later press, and it counted as "seen" whatever another
 * screen did in the meantime (review ordering:F1). The error thrown carries `landed`: how many
 * batches landed before it. Protocol 1 numbers nothing and sends exactly as one call per batch.
 */
/** One press's send, counted while it is on the wire, whichever road it takes and including the
 *  wait for the road: an automatic publish never runs a step beside it (sendsInFlight.ts, G3 R10). */
export function sendControlVerb(opts: Parameters<typeof sendControlVerbOnce>[0]): ReturnType<typeof sendControlVerbOnce> {
  return countedFirst(() => withOwnStop(opts.stop, (stop) => sendControlVerbOnce({ ...opts, stop, ...(opts.stop ? { ownStop: opts.stop } : {}) })));
}

/** Several batches of one press, counted the same way. */
export function sendControlVerbs(opts: Parameters<typeof sendControlVerbsOnce>[0]): Promise<VerbSent> {
  return countedFirst(() => withOwnStop(opts.stop, (stop) => sendControlVerbsOnce({ ...opts, stop, ...(opts.stop ? { ownStop: opts.stop } : {}) })));
}

/** The page's stop of this generation, and the caller's own when it has one, as one signal that
 *  stops listening once the press ends. */
async function withOwnStop<R>(own: AbortSignal | undefined, send: (stop: AbortSignal) => Promise<R>): Promise<R> {
  const both = own ? eitherSignal(own, stopControl.signal) : { signal: stopControl.signal, done: () => {} };
  try {
    return await send(both.signal);
  } finally {
    both.done();
  }
}

/** Counted as a send in flight for its first RESEND_WINDOW_MS only (#2655 R9a): a press sent until
 *  it lands, or one waiting behind it, must not hold automatic publishing and saving for as long
 *  as a slow spell lasts. It stays "still sending" on the page meanwhile. */
async function countedFirst<R>(send: () => Promise<R>): Promise<R> {
  const answered = noteSendStarted();
  const timer = setTimeout(answered, RESEND_WINDOW_MS);
  try {
    return await send();
  } finally {
    clearTimeout(timer);
    answered();
  }
}

async function sendControlVerbsOnce(
  opts: Omit<Parameters<typeof sendControlVerbOnce>[0], 'items' | 'sender' | 'pressedAt' | 'applyHere'> & {
    batches: ControlSendItem[][];
    /** `sendControlVerb`'s, told which batch these are. */
    applyHere?: (items: ControlSendItem[], batch: number) => void;
    /** When the press was made, if its verb waited before sending (graphicVerbs.ts, a Take while a
     *  reloaded page boots, #2223): the first batch's window runs from it. Absent, now. */
    pressedAt?: number;
    /** Called as each batch lands, with how many have and what those came to so far. */
    onLanded?: (batches: number, sofar: VerbSent) => void;
    /** All out: where the log stood as it was pressed (`logMark`). Absent, now. */
    mark?: LogMark | null;
  },
): Promise<VerbSent> {
  const { batches, pressedAt: pressed, onLanded, applyHere, mark: marked, ...one } = opts;
  // Read before anything is waited for.
  const mark = one.allOut ? (marked ?? logMark(one.slug)) : null;
  // ALL OUT ENDS EVERY EARLIER PRESS of this page (#2655 R7a): its verb calls `stopSending` the
  // moment it is pressed (graphicVerbs.ts), so a press made while it cuts the server's layers is a
  // press made after it. A caller that sends an All out with no press of its own ends them here.
  if (one.allOut && one.madeIn === undefined) stopSending({ keepAllOuts: true });
  // Every batch is numbered here, so the wait for the road comes first, as for one batch. The first
  // batch's resend window still runs from the press; a later one's from when it leaves, as before.
  const pressedAt = pressed ?? Date.now();
  if (!one.allOut && one.madeIn !== undefined && one.madeIn !== stopGeneration) {
    throw Object.assign(notSentError(), { landed: 0, skipped: [] });
  }
  const stop = one.stop ?? stopControl.signal;
  // Read at the press, so the operator's Stop sending ends every batch of this All out still to
  // leave that is sent until it lands, a wait between its waves included (#2656).
  const pressStop = one.allOut ? (one.allOutStop ?? allOutStop.signal) : undefined;
  if (!roadKnown(one.slug) || roadWaits.has(one.slug)) await roadDecided(one.slug, pressedAt + RESEND_WINDOW_MS - MIN_ATTEMPT_MS);
  const session = seqSessions.get(one.slug);
  const senders = batches.map((batch) => (session ? pressSender(one.slug, session, batch, !!one.allOut) : null));
  const sent: VerbSent = { skipped: [], superseded: [], pressedAgain: [] };
  // ALL OUT IS PACED to the server's burst cap: a press clearing more graphics than one window's
  // share leaves in waves a window apart, rather than being refused halfway with the rest of the
  // allowance spent. Numbered at the press, a later wave still skips what this page pressed since
  // (the server does), and it leaves up what another page has put on air since, as any late All out
  // (`readNewer`).
  const waves = one.allOut ? allOutWaves(batches.map((batch) => batch.length)) : [];
  const newest = mark ? lateAllOut(mark) : undefined;
  let waveLanded = 0;
  let landed = 0;
  try {
    for (const [index, batch] of batches.entries()) {
      let items = batch;
      if (waves[index] > 0) {
        if (waves[index] !== waves[index - 1]) {
          // A wave sent until it lands is not sent once stopped, so its wait ends with the stop; one
          // sent once is never stopped and keeps its pace under the burst cap.
          const sender = senders[index];
          const heldWave = !!sender && heldPress(batch, sender.epoch ?? null, true, allOutOnce);
          const paced = new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, waveLanded + BURST_WINDOW_MS - Date.now())));
          await abortable(paced, heldWave ? pressStop : undefined);
        }
        if (newest) newest.late = true;
      }
      // Read here for a batch after the first, before this page's own monitor follows it.
      if (newest && index > 0) {
        if (newest.late) {
          if (Date.now() >= newest.readAgain) await readNewer(one.slug, newest, pressStop);
          newest.fresh = true;
        }
        items = batch.filter((item) => !newest.left.has(item.graphic));
        sent.skipped.push(...new Set(batch.filter((item) => !items.includes(item)).map((item) => item.graphic)));
      }
      const each = items.length
        ? await sendControlVerbOnce({ ...one, ...(applyHere ? { applyHere: (here: ControlSendItem[]) => applyHere(here, index) } : {}), ...(newest ? { lateAllOut: newest } : {}), stop, ...(pressStop ? { allOutStop: pressStop } : {}), items, sender: senders[index], ...(index === 0 ? { pressedAt } : {}) })
        : { skipped: [], superseded: [], pressedAgain: [] };
      const newer = [...new Set(batch.map((item) => item.graphic))].filter((graphic) => newest?.named.has(graphic));
      if (newer.length > 0) sent.newer = [...(sent.newer ?? []), ...newer];
      waveLanded = Date.now();
      sent.skipped.push(...each.skipped.filter((graphic) => !sent.skipped.includes(graphic)));
      sent.superseded.push(...each.superseded);
      landed += 1;
      onLanded?.(landed, { ...sent, skipped: [...sent.skipped], superseded: [...sent.superseded], pressedAgain: presses.since(one.slug, ...senders.slice(0, landed).filter((s): s is SenderBody => !!s)) });
    }
  } catch (e) {
    // What the batches before it came to rides along: a graphic one of them skipped did not get it.
    throw Object.assign(e as Error, { landed, skipped: [...sent.skipped, ...sent.superseded] });
  }
  // Over the whole press, not per batch: a batch is not pressed again by this press's own next one.
  sent.pressedAgain = presses.since(one.slug, ...senders.filter((s): s is SenderBody => !!s));
  return sent;
}

/** The graphics the batches that landed before a failed `sendControlVerbs` batch left alone
 *  (skipped or superseded): they did not get the press. */
export function verbsSkipped(e: unknown): string[] {
  const skipped = (e as { skipped?: unknown } | null)?.skipped;
  return Array.isArray(skipped) ? skipped.filter((g): g is string => typeof g === 'string') : [];
}

/** How many batches of a `sendControlVerbs` press landed before the one that failed. */
export function verbsLanded(e: unknown): number {
  const landed = (e as { landed?: unknown } | null)?.landed;
  return typeof landed === 'number' ? landed : 0;
}

/** The items a failed send carried, as sent: their minted ids are how its row is recognised if it
 *  commits after all (failedSends.ts `heard`). Null when the error is not a send's. */
export function verbSentItems(e: unknown): ControlSendItem[] | null {
  const sent = (e as { sent?: unknown } | null)?.sent;
  return Array.isArray(sent) ? (sent as ControlSendItem[]) : null;
}

/** Did this send put commands on THIS surface's screen before failing? Read off the thrown
 *  error. */
export function verbAired(e: unknown): boolean {
  return (e as { aired?: unknown } | null)?.aired === true;
}

/** Was the send refused because another screen changed a graphic first (protocol 2)? The pages
 *  word that notice with `staleSentence`. */
export { isStale as verbStale, staleSentence } from './seqSend';

/** THIS PAGE'S SENDER on the sequence road: one uuid per page load, in memory only, and one press
 *  number per payload (seqSend.ts says why neither may be persisted or shared). */
const SENDER_ID = uuid();
let lastPress = 0;

/**
 * HOW LONG A STALLED SEND HOLDS THE NEXT ONE OF ITS GRAPHIC: one attempt's deadline
 * (failedSends.ts ATTEMPT_TIMEOUT_MS), after which that attempt is abandoned and counts as
 * unanswered anyway. Past it, the next press leaves; if the abandoned one lands after all, the
 * server refuses it as superseded. A held earlier press is cut only at 8 s (#2671): a later press
 * that replaces its graphic ends it when that press is made (fix-2655.md R7: no further copy, the
 * attempt in flight runs to its answer, which the server gives as skipped) and leaves the lane
 * after at most these 1.5 s.
 */
const seqQueue = createGraphicFifo(ATTEMPT_TIMEOUT_MS);

/** One verb on protocol 2: queued in its graphics' lanes (All out is not), sent and resent like
 *  any verb, and its answer settled - a stale refusal throws the plain sentence. A HELD press
 *  (#2655 R1) is sent until it lands; a refusal or an answered error after one of its attempts
 *  ended without proof that it wrote nothing is read as R6a says (a busy head is such proof,
 *  #2673). The lanes are keyed by production slug and graphic. */
async function sendSeqVerb(
  slug: string,
  wire: WireItem[],
  session: SeqSession,
  sender: SenderBody,
  resend: { deadline: number; stillNewest: () => boolean },
  allOut: boolean,
  lane: { held: boolean; replaces: (key: string) => boolean; passes: (key: string) => boolean; laneStop: AbortSignal; stop: AbortSignal; settled: AbortSignal; outs: boolean; late?: { ready: () => Promise<void>; goNow: AbortSignal }; lateAllOut?: LateAllOut },
): Promise<{ skipped: string[]; superseded: boolean }> {
  const graphics = Object.keys(sender.base);
  const keys = graphics.map((graphic) => `${slug}:${graphic}`);
  const { held, stop } = lane;
  let settled: { outcome: 'landed' | 'superseded'; skipped: string[] } = { outcome: 'landed', skipped: [] };
  // The attempts answered with an error that wrote nothing (`isWroteNothing`: a busy head, a
  // gateway's 429, a held resend code, no client). Any other attempt that ended without landing, cut at
  // its deadline among them, may have written a copy that landed or may still land (R6a, #2673).
  const rolledBack = new Set<number>();
  // Those that failed without ever leaving a browser that had no network: none of them landed either,
  // which only a dropped press asks (#4830 L8). `tried`: how many attempts were made.
  const noNetwork = new Set<number>();
  let tried = 0;
  /** The attempt before was answered "try again": the connection works (#5092). */
  let answeredBusy = false;
  const mayHaveLanded = (before: number) => Array.from({ length: before }, (_, i) => i).some((i) => !rolledBack.has(i));
  const send = ({ waitedBehindHeld }: { waitedBehindHeld: boolean }) => {
    // A press that waited behind a held one gets its window from when it leaves (R7b); any other
    // that waited past its own window has no fair attempt left: it is unanswered, never a 0 ms
    // attempt that may still reach the server (review ordering:F5).
    const deadline = waitedBehindHeld ? Math.max(resend.deadline, Date.now() + RESEND_WINDOW_MS) : resend.deadline;
    if (!held && deadline - Date.now() < MIN_ATTEMPT_MS) return Promise.reject(unansweredError());
    return sendWithResend(
      async (signal, attempt) => {
        tried = attempt + 1;
        // An earlier attempt not proven rolled back: a copy of it may have landed (R6a). Read at
        // the answer, so a proof that arrived meanwhile counts.
        const uncertain = () => held && mayHaveLanded(attempt);
        // AN ALL OUT'S COPY SAYS SO (#2656) once an earlier one may have landed: the server then
        // refuses it on a head published since the press, which cannot know whether that copy
        // landed on the one before. Until then it goes as it always did, applied whatever the epoch.
        const copy = allOut && uncertain() ? { ...sender, held: true as const } : sender;
        // A LATE ALL OUT leaves up what was put on air after it (#5092, ./lateAllOut.ts). It goes in
        // this same attempt, whatever became of the read.
        const newest = lane.lateAllOut;
        if (newest) {
          if (attempt > 0 && !answeredBusy && Date.now() >= newest.mark.at + RESEND_WINDOW_MS) newest.late = true;
          // A copy sent for 4 s only has no time for a read of its own.
          if (held && newest.late && !newest.fresh) await readNewer(slug, newest, signal);
          newest.fresh = false;
        }
        const spared = newest ? graphics.filter((graphic) => newest.left.has(graphic)) : [];
        if (spared.length > 0 && spared.length === graphics.length) {
          settled = { outcome: 'landed', skipped: spared };
          return;
        }
        const going = spared.length > 0 ? wire.filter((item) => !spared.includes(item.graphic)) : wire;
        const named = spared.length > 0 ? graphics.filter((graphic) => !spared.includes(graphic)) : graphics;
        answeredBusy = false;
        try {
          // An All out is refused only as superseded (a later All out of this page stands over it:
          // said as it is) or across a republish (read below).
          const answer = await sendSeqBatch(slug, going, copy, signal, held);
          const readLog = followReads.get(session);
          if (answer && !answer.ok) readLog?.();
          settled = settleAnswer(session, answer, named, sender.id, uncertain() && !allOut ? { press: sender.press } : undefined, !!readLog);
          // A late copy of an All out that landed earlier leaves alone what was pressed over it since.
          if (allOut) settled = { ...settled, skipped: [...new Set([...settled.skipped, ...standingOver(answer, named, sender), ...spared])] };
        } catch (e) {
          if (isWroteNothing(e)) rolledBack.add(attempt);
          answeredBusy = isWroteNothing(e);
          if ((e as { noNetwork?: unknown }).noNetwork === true) noNetwork.add(attempt);
          // A held All out refused across a republish is no exception (#3001): its first, unmarked
          // copy may still commit on the new head (0130 step 4 refuses held copies only).
          // The stale sentence says "air did not change", so its reason is put plainly instead.
          if (!uncertain() || isUncertain(e)) throw e;
          if (!isStale(e)) throw maybeLandedError((e as Error).message);
          throw maybeLandedError((e as { epochChanged?: unknown }).epochChanged === true ? 'the production was published again' : 'another screen changed it while it was being sent');
        }
      },
      // Newest wins by ending the earlier press (`laneEnders`): a later press that only modifies the
      // graphic never ends this one (R7).
      { deadline, stillNewest: resend.stillNewest, held, stop, settled: lane.settled, ...lane.late, pressedAt: resend.deadline - RESEND_WINDOW_MS },
    );
  };
  // Ended while it still waited in its lanes (Stop sending, All out, a replacing press, its own
  // production closing): it never left, so it is not owed (#2655 R6).
  let left = false;
  const leave = (laneState: { waitedBehindHeld: boolean }) => {
    left = true;
    return send(laneState);
  };
  try {
    await (allOut ? leave({ waitedBehindHeld: false }) : seqQueue.run(keys, leave, { held, replaces: lane.replaces, passes: lane.passes, stop: lane.laneStop, outs: lane.outs, keepsOuts: !!lane.late }));
  } catch (e) {
    // However it ended (#5062): no copy of it can have reached the server.
    const neverSent = !left || Array.from({ length: tried }, (_, i) => i).every((i) => rolledBack.has(i) || noNetwork.has(i));
    const said = isDropped(e) ? droppedError(neverSent) : left ? (e as Error) : notSentError((e as Error).message);
    throw neverSent ? Object.assign(said, { neverSent }) : said;
  }
  return { skipped: settled.skipped, superseded: settled.outcome === 'superseded' };
}

/** Where the log and the clock stand now, for an All out being pressed; null off the numbered road. */
export function logMark(slug: string): LogMark | null {
  const session = seqSessions.get(slug);
  return session ? { epoch: session.epoch, seq: session.heard, at: Date.now(), offset: session.offset, on: new Map(session.on) } : null;
}

/** Read the log since an All out was pressed, and what it leaves up (./lateAllOut.ts). Never throws and
 *  never takes longer than one short attempt: with no answer, or a log that a publish began anew, what
 *  the rows read so far say is all there is, and All out goes on as it always did. */
async function readNewer(slug: string, all: LateAllOut, signal?: AbortSignal): Promise<void> {
  const { epoch, seq } = all.mark;
  if (epoch === null || seq === null) return;
  all.readAgain = 0;
  const cut = new AbortController();
  const ended = new Promise<null>((resolve) => cut.signal.addEventListener('abort', () => resolve(null), { once: true }));
  const end = () => cut.abort();
  const timer = setTimeout(end, ATTEMPT_TIMEOUT_MS);
  signal?.addEventListener('abort', end, { once: true });
  const rows: SeqLogRow[] = [];
  let head: SeqTail<SeqLogRow>['head'];
  try {
    for (let after = seq; ; after = rows[rows.length - 1].seq) {
      const tail: SeqTail<SeqLogRow> | null = await Promise.race([hostedControlTailSeq(slug, after, epoch, cut.signal), ended]);
      // No answer: the batches that leave next do not wait for one too before their first copy.
      if (!tail) all.readAgain = Date.now() + RESEND_WINDOW_MS;
      if (!tail || tail.reset || tail.epoch !== epoch) break;
      rows.push(...tail.rows);
      head = tail.head ?? head;
      if (tail.rows.length < SEQ_TAIL_PAGE) break;
    }
  } catch {
    all.readAgain = Date.now() + RESEND_WINDOW_MS;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', end);
  }
  const graphics = head?.graphics;
  const read = rows.map(({ graphic, msg, created_at: written }) => {
    const from = sentHere(msg) ? senderOf(msg) : null;
    return { graphic, t: msg.t, written, ...(from ? { own: from.at } : {}) };
  });
  judgeRows(all, read, graphics ? (graphic) => graphics[graphic]?.on === true : null);
}

/**
 * `control_send_seq`: the batch `control_send_many` takes, plus who pressed it and what they had
 * seen (migration 0071). A lock timeout (55P03: the head held past the RPC's own 1 s, which is below
 * every attempt's cut so the answer arrives) wrote nothing and the send is idempotent, so it
 * counts as unanswered and is sent again (review latency:F9 and latency:L2), soon for a held press
 * (`headBusyError`, #2671 R2a). Each failure known to have written nothing says so (`wroteNothingError`):
 * an All out's next copy is not marked `held` after one (#2656), and a held press's later refusal
 * is read plainly after only such failures (R6a, #2673). A gateway's 408 is sent again but proves
 * nothing: a proxy may send it after passing the request on.
 */
async function sendSeqBatch(slug: string, items: WireItem[], sender: SenderBody, signal: AbortSignal, held = false): Promise<SendAnswer | null> {
  const sb = await getSupabase();
  if (!sb) throw wroteNothingError();
  const offlineSince = browserOffline() ? timesOnline : null;
  const { data, error, status } = await sb
    .rpc('control_send_seq', { p_slug: slug, p_items: items, p_sender: sender })
    .abortSignal(signal);
  if (error) {
    // Errors that pass a moment later go again (#2655 R2): a gateway's 408 or 429 on any press,
    // and for a press sent until it lands the burst cap and the retry codes too. All but the 408
    // wrote nothing.
    if (status === 408 || status === 429 || (held && HELD_RESEND_CODES.has(error.code ?? ''))) {
      console.warn(`[control] control_send_seq: ${status} ${error.code ?? ''} ${error.message.slice(0, 160)}`);
      throw status === 408 ? unansweredError() : wroteNothingError();
    }
    if (error.code === '55P03') {
      console.warn(`[control] control_send_seq: ${status} 55P03 ${error.message.slice(0, 160)}`);
      throw headBusyError();
    }
    const failure = rpcFailure('control_send_seq', error, status);
    // It ended by itself with no network from its start to its end: it never left the browser.
    const noNetwork = status === 0 && !signal.aborted && offlineSince === timesOnline && browserOffline();
    throw noNetwork ? Object.assign(failure, { noNetwork }) : failure;
  }
  const answer = readSendAnswer(data);
  // Every answer says it, so a server that stops saying it (0130 reverted) is believed at once.
  if (answer) allOutOnce = answer.allOutOnce;
  return answer;
}

/** The answered errors a held press is sent again after (#2655 R2): the burst cap, a serialization or
 *  deadlock retry, too many connections. Each wrote nothing, as #2630's `RESEND_CODES` says. */
const HELD_RESEND_CODES = new Set(['23514', '40001', '40P01', '53300']);

/** What `control_ping_seq` answered: the server's clock at the commit, or why there was no ping.
 *  `passing`: a refusal that may not hold a second later (the head lock, the burst cap, a timeout,
 *  the network), as opposed to one that will (hosted control off, a bad id). */
export type PingAnswer = { ok: true; at: number } | { ok: false; unavailable: boolean; detail: string; passing?: boolean };

/** SQLSTATEs a ping can meet and pass a moment later: lock_not_available, check_violation (the
 *  burst cap), query_canceled (a statement timeout). */
const PASSING_PING_REFUSALS = new Set(['55P03', '23514', '57014']);

/**
 * `control_ping_seq` (migration 0072, docs/work-specs/playout-ready/spec.md R9): one row through
 * the numbered send path that airs nothing; each output answers in its Presence entry. A server
 * without the migration answers PGRST202, which is `unavailable`, never an error on screen.
 */
export async function controlPingSeq(slug: string, id: string): Promise<PingAnswer> {
  const sb = await getSupabase();
  if (!sb) return { ok: false, unavailable: true, detail: 'no backend' };
  const { data, error } = await sb.rpc('control_ping_seq', { p_slug: slug, p_id: id });
  if (error) {
    return { ok: false, unavailable: error.code === 'PGRST202', detail: error.message.slice(0, 160), passing: !error.code || PASSING_PING_REFUSALS.has(error.code) };
  }
  const at = (data as { at?: unknown } | null)?.at;
  return typeof at === 'number' ? { ok: true, at } : { ok: false, unavailable: false, detail: 'no answer' };
}

/** One wire item of a batched send. */
export interface ControlSendItem {
  graphic: string;
  msg: ControlMessage | CueStatusMsg;
}

/** A command as a FOLLOWING surface receives it. Wider than `ControlSendItem` on purpose: the
 *  log also carries the two meta rows nobody sends as a verb, and a surface reading one door for
 *  both roads has to be able to name them before ignoring them. */
export interface ControlCommandItem {
  graphic: string;
  msg: ControlEventRow['msg'];
}

/** Send several commands as ONE atomic, log-ordered insert (`control_send_many`, 0029) —
 *  a multi-part verb must not pay one RPC round-trip per command or fail halfway through. An item
 *  marked `fast` is also broadcast on the production's private topic by the same transaction
 *  (migration 0056); the mark itself is transport and is never written to the log. */
export async function sendHostedControlBatch(slug: string, items: WireItem[], signal: AbortSignal): Promise<void> {
  const sb = await getSupabase();
  if (!sb) return;
  const { error, status } = await sb.rpc('control_send_many', { p_slug: slug, p_items: items }).abortSignal(signal);
  if (error) throw rpcFailure('control_send_many', error, status);
}

// ── The cue verbs (docs/CLOUD_PLAYOUT.md §4) — ONE author for the wire sequence, in ./cueItems.ts. ─

export { clearAllCueBatches, clearCueItems, takeCueItems } from './cueItems';

/** Per graphic, whether the server's heads last called it on, as this page heard them; null where
 *  it follows no head (the id road, or not resolved yet). */
export function headsSay(slug: string): ReadonlyMap<string, boolean> | null {
  const session = seqSessions.get(slug);
  return session ? new Map(session.on) : null;
}

/** All out's confirmation: wait until the heads say none of `graphics` is on, or `ms` passes, and
 *  answer which still are. A page that follows no head has nothing to wait for. */
export async function headsStillOn(slug: string, graphics: readonly string[], ms: number): Promise<string[]> {
  const stillOn = () => graphics.filter((graphic) => headsSay(slug)?.get(graphic) === true);
  const deadline = Date.now() + ms;
  while (stillOn().length > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
  return stillOn();
}

/**
 * Follow the command log with the FULL recovery discipline, owned once (docs/CLOUD_PLAYOUT.md
 * §3; previously hand-rolled per surface, which is how the same hole-handling bug shipped
 * three times): dedupe by row id; on an id hole recover from the tail INSTEAD of applying the
 * holed row (applying it would advance the cursor past the gap and the tail's older rows
 * would then be dropped as duplicates — a failed tail retries on the next row); tail-fill on
 * every (re)subscribe, because rows inserted while the socket was down produce no replay; and
 * apply a row that commits late BELOW the cursor instead of dropping it, because ids are taken at
 * insert and commit out of order (logFollow.ts).
 * `tail` is injected — the control and output capabilities read the log through different RPCs.
 */
/** The tail RPCs' page size, owned with the rest of the cursor in `logFollow.ts`. */
export { CONTROL_TAIL_PAGE } from './logFollow';

/**
 * THE FLOOR UNDER REALTIME: how often a following surface re-reads the log even when nothing has
 * happened on the socket.
 *
 * Every recovery above is driven by an EVENT — a row arriving with a hole in front of it, or a
 * `SUBSCRIBED` after a reconnect. A channel that never joins produces neither, and there is no
 * shortage of ways for that to happen on the surfaces this runs on: a venue proxy that passes the
 * WebSocket upgrade and eats the frames, a Realtime incident, a CasparCG CEF, a phone that
 * suspends the tab so long the rejoin never lands. The renderer then sits on whatever its boot
 * catch-up fetched and airs nothing else for the rest of the show, with nothing anywhere saying
 * why — the exact on-air failure the discipline above exists to prevent, reached from the one
 * direction it did not cover.
 *
 * 30 SECONDS, and the interval is a real decision rather than a round number:
 *
 * - It is a FLOOR, not a transport. When Realtime works it delivers in well under a second and
 *   every poll returns zero rows; the only thing this buys on a healthy production is load.
 * - The cost, against the numbers in docs/CLOUD_PLAYOUT.md's concurrency budget: one
 *   `control_tail` per following surface per 30 s is 0.03 req/s each, so 100 simultaneous
 *   productions with a renderer and two operator pages apiece cost ~10 req/s on PostgREST —
 *   under 2% of the ~600 req/s the audience plane already spends at that scale, which is the
 *   thing that actually breaks first. At 5 s it would be ~60 req/s, a tenth of that ceiling,
 *   spent almost entirely on empty answers.
 * - The benefit is bounded staleness: with Realtime dead, the worst a command can be late is one
 *   interval. Against today's alternative — silence until somebody reloads the browser source —
 *   30 s is the difference between a slow production and a dead one.
 * - Not longer. A take that airs a minute after the press is indistinguishable from a take that
 *   never aired; the operator has already pulled the URL and started debugging by then.
 *
 * A surface that needs commands to land instantly while Realtime is down does not want a faster
 * poll — it wants to know, which is what `onStatus` is for.
 */
export const CONTROL_POLL_MS = 30_000;

/** What a following surface can say about its live connection. `everJoined: false` after the
 *  first poll tick means the log is arriving ONLY through that poll. */
export interface ControlFollowStatus {
  /** The last status Realtime reported ('' until it reports anything). */
  status: string;
  /** Has the channel EVER joined? */
  everJoined: boolean;
  /** The turn (./logFollow.ts `askTurn`) of its last join, 0 before one. What it missed is known only
   *  once a read asked after that has reached the end, which on a rejoin starts up to 5 s later. */
  joinedAt: number;
}

export async function followControlLog(opts: {
  showId: string;
  /** The log baseline from the resolve call — rows after it follow live. */
  from: number;
  /** The rows after `afterId`; null when the read failed (`hostedControlTail`). */
  tail: (afterId: number) => Promise<ControlEventRow[] | null>;
  onRow: (row: ControlEventRow) => void;
  onReplay?: (replaying: boolean) => void;
  /**
   * THE FAST ROAD's tap: the same commands, broadcast on this channel and arriving hundreds of
   * milliseconds before their durable rows do (src/control/commandRoads.ts).
   *
   * `onRow` is untouched and keeps being the durable log - the action log, the staged buffer, the
   * renderer's report baseline and this follow's own cursor are all built from it. This is the
   * other question: "put it on the screen NOW." A surface that takes it therefore applies each
   * command from TWO places, and must reconcile them with `createAppliedOnce` so that whichever
   * road got here first wins and the other is dropped. Nothing else can catch a miss: a duplicate
   * `play` re-runs an animation and settles on the picture that was already there.
   *
   * These commands carry no server time and no row id, because neither exists yet. Anything that
   * needs either takes the slow road by construction (`sendControlVerb`).
   */
  onCommand?: (items: ControlCommandItem[]) => void;
  /** Called on every Realtime status change AND on every poll tick, so a surface with somewhere
   *  to show it can say "not joined — polling" instead of showing a stale picture in silence. */
  onStatus?: (status: ControlFollowStatus) => void;
  /** The FAST road's own join status - a different question from `onStatus`, and one only a
   *  surface with a debug line has anywhere to put. Never joining means commands still arrive,
   *  on the durable road, at yesterday's speed. */
  onCommandStatus?: (status: string) => void;
  /** Told each time a gap in the ids outlived the reorder window and sent the follow to the tail:
   *  a count the output reports (livePath.ts). */
  onHole?: () => void;
  /**
   * PROTOCOL 2 (the resolve's `seq`): follow the numbered log on `seq-<show>` instead, with the
   * same `onRow`, `onHole` and `onStatus`. `from`, `tail` and the fast road are the id road's and
   * are not used then: a numbered frame arrives at the same moment as the command frame (both are
   * written by one transaction), so there is nothing for a fast road to win, and every frame also
   * keeps the page's revisions current for its next press.
   */
  seq?: SeqPlan;
  /** Protocol 2: the production was published again, so every seq this page holds is from a log
   *  that is gone (a timed cue's arm rows are ordered by them, control/cueArmWire.ts). */
  onEpochReset?: () => void;
  /** The follower reads the tail, or on protocol 2 holds rows behind a gap (true), or is level (false). */
  onBusy?: (busy: boolean) => void;
  /** A read of the follow reached the end of the log, on either road. Not called for a read that
   *  failed: being not busy is not the same as having read (#1698). `asked`: when that read was
   *  asked (./logFollow.ts `askTurn`). */
  onLevel?: (asked: number) => void;
  /** Id road only: a log-channel rejoin's edge (true), then the level of the walk that reads what
   *  it missed (false; ./logFollow.ts `onRejoin`). The renderer does not ask (#3292). */
  onRejoin?: (rejoining: boolean) => void;
}): Promise<() => void> {
  if (opts.seq) {
    const plan = opts.seq;
    const { showId } = opts;
    let readLog: (() => void) | undefined;
    const stop = followSeqLog({
      showId,
      onFollower: (read) => {
        readLog = read;
        followReads.set(plan.session, read);
      },
      from: plan.from,
      epoch: plan.epoch,
      tail: plan.tail,
      onRows: (rows, replayed) => {
        hearRows(plan.session, rows, !replayed, Date.now());
        const bracket = replayed && rows.length > 0;
        if (bracket) opts.onReplay?.(true);
        try {
          rows.forEach((row) => {
            hear(row.msg);
            opts.onRow(row);
          });
        } finally {
          // A row that threw must not leave the surface believing it is still replaying.
          if (bracket) opts.onReplay?.(false);
        }
      },
      onHead: (head, epoch) => learnHead(plan.session, epoch, head.graphics),
      onEpoch: (epoch, reset) => {
        learnHead(plan.session, epoch, {});
        if (reset) opts.onEpochReset?.();
      },
      // WHILE THE FOLLOWER HOLDS ROWS OR READS THE TAIL this page's own presses take the durable
      // road (see `recovering` above): applied to its monitor now, they would land ahead of older
      // rows still on their way, and their echo, dropped by the oid claim, could not put it right.
      onBusy: (busy) => {
        if (busy) recovering.add(showId);
        else recovering.delete(showId);
        opts.onBusy?.(busy);
      },
      onHole: opts.onHole,
      onLevel: opts.onLevel,
      onStatus: opts.onStatus,
    });
    return () => {
      // A later follow of the same session may have started before this one ended.
      if (followReads.get(plan.session) === readLog) followReads.delete(plan.session);
      stop();
    };
  }
  // Dedupe by row id, the reorder window, hole recovery and the late-commit window all live in
  // `createLogFollower` (logFollow.ts, run in Node by scripts/log-follow.test.mjs). What stays here
  // is the wiring: Realtime, the poll floor and the fast road.
  //
  // WHILE A WALK IS IN FLIGHT THE FAST ROAD STANDS DOWN (see `recovering` above): the walk is
  // fetching rows OLDER than anything a broadcast can carry, and a broadcast has no id to be
  // ordered against them.
  const follower = createLogFollower<ControlEventRow>({
    from: opts.from,
    tail: opts.tail,
    onRow: (row) => {
      hear(row.msg);
      opts.onRow(row);
    },
    onReplay: opts.onReplay,
    onWalk: (walking) => {
      if (walking) recovering.add(opts.showId);
      else recovering.delete(opts.showId);
      opts.onBusy?.(walking);
    },
    onHole: opts.onHole,
    onLevel: opts.onLevel,
    onRejoin: opts.onRejoin,
  });
  const { onCommand } = opts;
  let everJoined = false;
  let joinedAt = 0;
  let status = '';
  const report = () => opts.onStatus?.({ status, everJoined, joinedAt });
  // The floor. It runs whatever the socket is doing: a poll that returns nothing costs one empty
  // RPC, and deciding when it is "needed" would mean trusting exactly the signal that is broken.
  // It re-reads the late-commit window behind the cursor, which is what catches a row that
  // committed late while the live channel was not delivering (logFollow.ts).
  const poll = setInterval(() => {
    report();
    void follower.refill('behind');
  }, CONTROL_POLL_MS);
  const unsubscribe = await subscribeControlEvents(opts.showId, follower.offer, (next) => {
    status = next;
    if (next === 'SUBSCRIBED') {
      everJoined = true;
      joinedAt = askTurn();
      // At once on the first join; on a rejoin after a random spread, so outputs that dropped
      // together do not all read the tail in the same second.
      follower.joined();
    }
    report();
  }, onCommand && ((items) => {
    for (const item of items) hear(item.msg);
    if (!follower.walking) onCommand(items);
  }), opts.onCommandStatus);
  return () => {
    clearInterval(poll);
    follower.stop();
    recovering.delete(opts.showId);
    unsubscribe();
  };
}

/**
 * FOLLOW THE NUMBERED LOG (protocol 2, migrations 0070 and 0071): `seq-<show>` frames through the
 * sequence follower (seqFollow.ts has every rule and why), a refill on every join (spread on a
 * rejoin) and every CONTROL_POLL_MS whatever the socket does, and the same status reporting as the
 * id road. The database also announces the head on the same topic a few seconds after each write
 * (0109), so a frame lost with no later row is a gap within seconds, not at the next poll. The
 * renderer calls this directly, because it needs each batch whole (`replayed` is where a
 * superseded animation may be elided); a page gets it through `followControlLog`'s `seq`.
 */
export function followSeqLog(opts: {
  showId: string;
  from: number;
  epoch: string | null;
  tail: (after: number, epoch: string | null) => Promise<SeqTail<SeqLogRow> | null>;
  onRows: (rows: SeqLogRow[], replayed: boolean) => void;
  onHead?: (head: SeqHead, epoch: string | null) => void;
  /** `reset`: the production was published again, and every seq held is from a log that is gone. */
  onEpoch?: (epoch: string | null, reset: boolean) => void;
  onBusy?: (busy: boolean) => void;
  /** A gap outlived the reorder window and sent the follow to the tail (livePath.ts counts it). */
  onHole?: () => void;
  /** A tail read reached the end of the log (seqFollow.ts `onLevel`). */
  onLevel?: (asked: number) => void;
  onStatus?: (status: ControlFollowStatus) => void;
  /** Handed a read of the log's tail, for a page that has to know the log now. */
  onFollower?: (read: () => void) => void;
}): () => void {
  const follower = createSeqFollower<SeqLogRow>({
    from: opts.from,
    epoch: opts.epoch,
    tail: opts.tail,
    onRows: opts.onRows,
    onHead: opts.onHead,
    onEpoch: opts.onEpoch,
    onBusy: opts.onBusy,
    onHole: opts.onHole,
    onLevel: opts.onLevel,
  });
  opts.onFollower?.(() => void follower.refill());
  let everJoined = false;
  let joinedAt = 0;
  let status = '';
  const report = () => opts.onStatus?.({ status, everJoined, joinedAt });
  const poll = setInterval(() => {
    report();
    void follower.refill();
  }, CONTROL_POLL_MS);
  const leave = joinSeqTopic(opts.showId, {
    onBatch: (payload) => {
      const frame = readSeqFrame(payload);
      if (frame) follower.offer(frame);
    },
    onAnnounce: (payload) => {
      const head = readSeqAnnouncement(payload);
      if (head) follower.announce(head.epoch, head.seq);
    },
    onStatus: (next) => {
      status = next;
      if (next === 'SUBSCRIBED') {
        everJoined = true;
        joinedAt = askTurn();
        follower.joined();
      }
      report();
    },
  });
  return () => {
    clearInterval(poll);
    follower.stop();
    leave();
  };
}

/** What one follower of a production's numbered topic hears. */
interface SeqTopicUser {
  onBatch: (payload: unknown) => void;
  /** A `head` announcement: where the log's head stands, a few seconds after a write. */
  onAnnounce: (payload: unknown) => void;
  /** Each status the join reports; a user that arrives after the join hears where it stands. */
  onStatus: (status: string) => void;
}

interface SeqTopicState {
  users: Set<SeqTopicUser>;
  channel: RealtimeChannel | null;
  /** The last status the join reported ('' before any). */
  status: string;
  everJoined: boolean;
  /** Failed joins (or server closes) in a row since the last SUBSCRIBED. */
  failures: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

/**
 * ONE JOIN OF `seq-<show>` PER PAGE, however many followers: supabase-js hands back the same
 * channel object for a topic a page already has, a second `subscribe` on it never reports, and
 * removing it for one user removes it for all, so the join lives here and leaves with its last
 * user. Nothing but the numbered frames is on this channel: no Presence, so no Presence limit can
 * close it (commandRoads.ts `seqTopic`).
 */
const seqTopics = new Map<string, SeqTopicState>();

function joinSeqTopic(showId: string, user: SeqTopicUser): () => void {
  let state = seqTopics.get(showId);
  if (!state) {
    state = { users: new Set(), channel: null, status: '', everJoined: false, failures: 0, retryTimer: null, closed: false };
    seqTopics.set(showId, state);
    void openSeqTopic(showId, state);
  }
  const joined = state;
  joined.users.add(user);
  if (joined.status) user.onStatus(joined.status);
  return () => {
    if (!joined.users.delete(user) || joined.users.size > 0) return;
    joined.closed = true;
    if (seqTopics.get(showId) === joined) seqTopics.delete(showId);
    if (joined.retryTimer) clearTimeout(joined.retryTimer);
    const ch = joined.channel;
    joined.channel = null;
    if (ch) void getSupabase().then((sb) => sb?.removeChannel(ch));
  };
}

async function openSeqTopic(showId: string, state: SeqTopicState): Promise<void> {
  state.retryTimer = null;
  const sb = await getSupabase().catch(() => null);
  if (state.closed) return;
  const tell = (status: string) => {
    state.status = status;
    for (const user of [...state.users]) user.onStatus(status);
  };
  if (!sb) {
    // No client (none configured, or its chunk failed to load): the poll floor carries on, and
    // the next attempt is on the same schedule as a refused join.
    tell('CHANNEL_ERROR');
    state.failures += 1;
    state.retryTimer = setTimeout(() => void openSeqTopic(showId, state), seqJoinRetryDelay(state.failures));
    return;
  }
  const ch = sb.channel(seqTopic(showId), { config: { private: true } });
  // supabase-js hands back a channel of this topic that is still leaving (a join right after the
  // last leave, on a connected socket that has not answered the leave yet), and subscribing it does
  // nothing and never reports. Wait for it to go, and open a fresh one (review 3 client:F4).
  if (ch.state !== 'closed') {
    await sb.removeChannel(ch);
    if (!state.closed) void openSeqTopic(showId, state);
    return;
  }
  state.channel = ch;
  ch.on('broadcast', { event: SEQ_BATCH_EVENT }, (frame: { payload?: unknown }) => {
    for (const user of [...state.users]) user.onBatch(frame.payload);
  });
  ch.on('broadcast', { event: SEQ_HEAD_EVENT }, (frame: { payload?: unknown }) => {
    for (const user of [...state.users]) user.onAnnounce(frame.payload);
  });
  ch.subscribe((status) => {
    if (state.closed || state.channel !== ch) return;
    if (status === 'SUBSCRIBED') {
      state.everJoined = true;
      state.failures = 0;
    }
    tell(status);
    if (status === 'SUBSCRIBED') return;
    // Once joined, supabase-js rejoins by itself after an error or a timeout. It does not after the
    // server CLOSES the channel, and a join that never succeeded is asked again on this file's own
    // schedule (seqFollow.ts `seqJoinRetryDelay`) rather than supabase-js's quick loop.
    if (state.everJoined && status !== 'CLOSED') return;
    state.channel = null;
    void sb.removeChannel(ch);
    state.failures += 1;
    state.retryTimer = setTimeout(() => void openSeqTopic(showId, state), seqJoinRetryDelay(state.failures));
  });
}

/** When this page found the server without `control_log_read` (migration 0136, held while a
 *  production is on air): reads go straight to `control_tail` for LOG_READ_ASK_AGAIN_MS rather than
 *  404 twice a poll, then ask again, so a page left open across the apply moves over by itself. */
let logReadMissingAt: number | null = null;
const LOG_READ_ASK_AGAIN_MS = 5 * 60_000;
const logReadMissing = () => logReadMissingAt !== null && Date.now() - logReadMissingAt < LOG_READ_ASK_AGAIN_MS;

/**
 * ONE PRODUCTION'S LOG, READ (#1698): its rows after `after` (or its newest `limit` rows when
 * `after` is null), of one graphic when given, with the production's head. Null is NOT KNOWN: no
 * backend, a failed call, or no production with that slug. A caller must never read null as "nothing
 * happened". A server without 0136 is read through `control_tail` (head unknown, `complete` from
 * the page size), which answers an unknown production as an empty log, as it always has; the
 * newest-rows read has no such fallback and answers null there.
 */
export async function readControlLog(
  slug: string,
  opts: { after: number | null; graphic?: string; limit?: number },
): Promise<ControlLogPage<ControlEventRow> | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const limit = Math.min(Math.max(opts.limit ?? CONTROL_TAIL_PAGE, 1), CONTROL_TAIL_PAGE);
  if (!logReadMissing()) {
    const { data, error } = await sb.rpc('control_log_read', { p_slug: slug, p_graphic: opts.graphic ?? null, p_after: opts.after, p_limit: limit });
    if (!error) {
      logReadMissingAt = null;
      return controlLogPage<ControlEventRow>(data, limit);
    }
    // Only "there is no such function" means an older database (panelRelay.ts reads it the same way).
    if (error.code !== 'PGRST202' && !/could not find the function/i.test(error.message)) return null;
    logReadMissingAt = Date.now();
  }
  if (opts.after === null) return null;
  const { data, error } = await sb.rpc('control_tail', { p_slug: slug, p_graphic: opts.graphic ?? null, p_after: opts.after });
  if (error || !Array.isArray(data)) return null;
  const all = data as ControlEventRow[];
  return { rows: all.slice(0, limit), head: null, complete: all.length < CONTROL_TAIL_PAGE && all.length <= limit };
}

/** The command tail after a known id — a reconnecting side fills its gap from here. Null when the
 *  read failed: not known, never "no rows". */
export async function hostedControlTail(slug: string, afterId: number, graphic?: string): Promise<ControlEventRow[] | null> {
  return (await readControlLog(slug, { after: afterId, graphic }))?.rows ?? null;
}

/**
 * Whether this backend follows a typed graphic whose command is marked (migration 0139,
 * control/typedFollow.ts): it answers 1 then. Anything else, an error included (the migration not
 * applied yet), is false, and the page follows its own typed commands as before.
 */
export async function hostedTypedFollowReady(): Promise<boolean> {
  const sb = await getSupabase();
  if (!sb) return false;
  const { data, error } = await sb.rpc('control_typed_follow_ready');
  return !error && data === 1;
}

/**
 * The action log's history at boot: this production's newest `rows` rows. Before #1698 it read the
 * rows after `lastEventId - 400`, and ids are shared by every production, so on a busy instance
 * other productions' rows filled that window. A server without 0136 still gets that read. Rows past
 * `lastEventId` are left to the follow, which starts there. Display only: [] when it failed.
 */
export async function hostedControlHistory(slug: string, lastEventId: number, rows: number): Promise<ControlEventRow[]> {
  const page = await readControlLog(slug, { after: null, limit: rows });
  const read = page ? page.rows : logReadMissing() ? ((await hostedControlTail(slug, Math.max(0, lastEventId - rows))) ?? []) : [];
  return read.filter((row) => row.id <= lastEventId);
}

/**
 * The rows a PROGRAM monitor replays over the reports when its page opens (control/outputRecovery.ts
 * `monitorRecovery`): the log after the oldest on-air report baseline, read once, and, as the output
 * reads it on the numbered log, each on-air graphic's own rows below that when no report banks it
 * (#1769). A read that does not reach the head replays nothing, and the reports stand; a read below
 * that does not reach `followFrom` replays nothing below, as on the output. The production page
 * boots through this.
 */
export async function bootMonitorReplay(slug: string, resolved: Pick<ResolvedControlShow, 'liveCue' | 'live' | 'lastEventId' | 'seq'>): Promise<ReplayItem[]> {
  const onAir = Object.keys(resolved.liveCue).filter((graphic) => resolved.liveCue[graphic]);
  if (onAir.length === 0) return [];
  const { followFrom } = planOutputRecovery(onAir, resolved.live);
  // Only where the output reads below the reports, and no more pages than it reads
  // (`monitorBelowPages`). A control resolve does not say `legacy`: on a production whose output
  // follows by id this page reads below and the output does not.
  const pages = followFrom > 0 ? monitorBelowPages(resolved.live, !!resolved.seq, CONTROL_TAIL_PAGE, MAX_CATCH_UP_PAGES) : 0;
  const unreported = pages > 0 ? onAir.filter((graphic) => !resolved.live[graphic]) : [];
  const [belowRead, above] = await Promise.all([
    Promise.all(unreported.map((graphic) => graphicRows(slug, graphic, 0, followFrom, pages).catch(() => null))),
    followFrom < resolved.lastEventId ? hostedControlRange(slug, followFrom, resolved.lastEventId) : Promise.resolve([]),
  ]);
  if (above === null) return [];
  const below = belowRead.some((rows) => rows === null) ? [] : belowRead.flatMap((rows) => rows ?? []).sort((a, b) => a.id - b.id);
  return monitorRecovery(onAir, resolved.live, below, above);
}

/** The rows after each named graphic's own report, and the graphics they are complete for. */
export interface ClockReplay {
  graphics: string[];
  rows: ReplayItem[];
}

/**
 * THE ROWS AFTER AN OFF-AIR CLOCK'S REPORT (#1906). The PROGRAM monitor keeps a clock's value
 * through an Out, as every output does, so a reload has to rebuild it for a graphic that is off
 * air too: from its renderer's last report, and the rows after that report, because a report can
 * be older than an Out and an off-air edit. Each graphic is read on its own (`control_tail` for
 * that graphic, from its own baseline), so an old report of one clock never stops another being
 * rebuilt, and none of this touches the on-air layers' read (`bootMonitorReplay`). A graphic whose
 * report carries no baseline, or whose rows were not read to the head, is left out.
 */
export async function bootClockReplay(
  slug: string,
  resolved: Pick<ResolvedControlShow, 'live' | 'lastEventId'>,
  offAir: readonly string[],
): Promise<ClockReplay> {
  const { snapshotAt } = planOutputRecovery(offAir, resolved.live);
  const read = await Promise.all(
    [...snapshotAt].map(async ([graphic, after]) => ({ graphic, rows: await graphicRows(slug, graphic, after, resolved.lastEventId) })),
  );
  const done = read.filter((r): r is { graphic: string; rows: ControlEventRow[] } => r.rows !== null);
  return {
    graphics: done.map((r) => r.graphic),
    rows: monitorReplay(done.map((r) => r.graphic), snapshotAt, done.flatMap((r) => r.rows)),
  };
}

/** One graphic's rows after `after`, up to `upTo`, paged; null when a page failed or the walk did
 *  not reach `upTo` in `maxPages`. A short page is the end of that graphic's rows. */
async function graphicRows(slug: string, graphic: string, after: number, upTo: number, maxPages = 4): Promise<ControlEventRow[] | null> {
  const rows: ControlEventRow[] = [];
  let from = after;
  for (let page = 0; page < maxPages; page += 1) {
    if (from >= upTo) return rows;
    const got = await readControlLog(slug, { after: from, graphic });
    if (!got) return null;
    for (const row of got.rows) if (row.id <= upTo) rows.push(row);
    if (got.complete) return rows;
    from = got.rows[got.rows.length - 1].id;
  }
  return from >= upTo ? rows : null;
}

/**
 * Every row of one production's log after `after`, up to and including `upTo` (a head this show
 * resolved with, so a row with that id exists), paged. Null when the read did not reach `upTo`:
 * a failed page or more than `maxPages`
 * pages. A recovery that replays half the rows would be worse than one that replays none.
 */
export async function hostedControlRange(
  slug: string,
  after: number,
  upTo: number,
  maxPages = 4,
): Promise<ControlEventRow[] | null> {
  const rows: ControlEventRow[] = [];
  let from = after;
  for (let page = 0; page < maxPages && from < upTo; page += 1) {
    const got = await readControlLog(slug, { after: from });
    // Not read, or the log ended below a head this production resolved with: not known.
    if (!got || got.rows.length === 0) return null;
    for (const row of got.rows) if (row.id <= upTo) rows.push(row);
    from = got.rows[got.rows.length - 1].id;
  }
  return from >= upTo ? rows : null;
}

/**
 * Live log rows for one show (the show-chat pattern: Realtime nudges, the durable table is
 * the truth). Returns an unsubscribe. Rows are NOT guaranteed to arrive in id order - one
 * transaction's rows can reach the log topic shuffled - so the caller keeps its own last-seen id,
 * reorders what arrives close together and uses hostedControlTail after a real gap
 * (`followControlLog` does all three).
 */
export async function subscribeControlEvents(
  showId: string,
  onRow: (row: ControlEventRow) => void,
  onStatus?: (status: string) => void,
  /** The FAST road: the same commands, broadcast by the database on the production's PRIVATE
   *  topic and arriving before their durable rows do. Omitting it leaves the surface on the log
   *  alone - and leaves the private channel unjoined, which is why a surface that follows nothing
   *  costs nothing. */
  onCommand?: (items: ControlCommandItem[]) => void,
  /** The command channel's own join status, reported separately from the log's for the reason
   *  written at the join below: a surface with somewhere to show it can say the fast road is
   *  missing, which is otherwise INVISIBLE - a dead fast road looks exactly like yesterday. */
  onCommandStatus?: (status: string) => void,
): Promise<() => void> {
  const sb = await getSupabase();
  if (!sb) return () => {};

  // ── THE LOG, on the production's PRIVATE topic (migration 0064, commandRoads.ts `logTopic`). ──
  //
  // The database broadcasts every inserted `control_events` row here as `{ id, graphic, msg,
  // created_at }`, and a holder of the show id may read it. This is the log's ONLY live road.
  // Until 2026-09-24 the rows also came over `postgres_changes` on `control-<show id>`, and that
  // road needed a public read on the table - which let anybody with the anon key list every
  // production's log. Migration 0066 replaced that read with an owner-and-team one, so a
  // signed-out renderer receives nothing over `postgres_changes` any more and no longer joins it.
  //
  // EVERY STATUS, not only SUBSCRIBED. SUBSCRIBED fires on every (re)join, not only the first -
  // that is where a consumer tail-fills the gap a dropped socket left (a broadcast is never
  // replayed, so without it a sleeping tab misses commands until the NEXT row happens to arrive
  // with a visible id hole). The OTHER statuses (CHANNEL_ERROR, TIMED_OUT, CLOSED) are what make
  // a channel that never joins distinguishable from a quiet show: `followControlLog` both polls
  // under them and says so. A refused private join lands here too, and reads as "not joined -
  // polling", which is true: the log then arrives only through the poll floor.
  const log = sb
    .channel(logTopic(showId), { config: { private: true } })
    .on('broadcast', { event: LOG_ROW_EVENT }, (frame) => {
      const row = readLogRow((frame as { payload?: unknown }).payload);
      if (row) onRow(row);
    })
    .subscribe((status) => onStatus?.(status));

  // ── THE FAST ROAD, on its own PRIVATE channel (src/control/commandRoads.ts). ────────────────
  //
  // Same socket, second join. It carries only broadcasts, and only the database writes to it, so
  // a frame arriving here has already passed `control_send_many`'s checks and the control slug's
  // authority.
  //
  // ITS STATUS IS REPORTED SEPARATELY from the log's, and never through `onStatus`. That signal
  // drives "not joined - polling" and the tail-fill on rejoin, and both belong to the LOG: this
  // channel joining or failing changes only how FAST a command arrives, never whether it does, so
  // a refused command join must read as yesterday's speed rather than as a broken production.
  //
  // But it must read as SOMETHING. Nothing else on this page can tell: every command still
  // arrives on the durable road, every spec still passes, and a fast road that quietly stopped
  // being joined - a policy typo, a Realtime instance without `realtime.send` - is invisible
  // until somebody times a Take. `realtime.send` swallows its own errors into a warning nobody
  // reads (migration 0056), so this status is the one signal a surface has.
  const commands = onCommand
    ? sb
        .channel(commandTopic(showId), { config: { private: true } })
        .on('broadcast', { event: COMMAND_EVENT }, (frame) => {
          const items = readCommandFrame<ControlEventRow['msg']>((frame as { payload?: unknown }).payload);
          if (items) onCommand(items);
        })
        .subscribe((status) => onCommandStatus?.(status))
    : null;

  return () => {
    void sb.removeChannel(log);
    if (commands) void sb.removeChannel(commands);
  };
}

/** A broadcast log row, or null when the frame is not one. The database is the only writer on the
 *  topic, but a frame is still checked for the fields `followControlLog` orders and applies by. */
function readLogRow(payload: unknown): ControlEventRow | null {
  const row = payload as Partial<ControlEventRow> | null;
  if (!row || typeof row.id !== 'number' || typeof row.graphic !== 'string' || !row.msg || typeof row.msg !== 'object') {
    return null;
  }
  return row as ControlEventRow;
}

/** The published row's version stamp, read from its own column so the payload is not opened: what
 *  adoption matches copies against (designs/G1.md section 5). Null when unreadable, unpublished,
 *  or published before stamps. */
export async function readPublishedStamp(showId: string): Promise<PayloadVersion | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  // `published_ver` (0118), which a publication in parts moves without writing `output` (#2670);
  // an instance behind 0118 has only the payload's own stamp.
  let { data, error } = await sb.from('control_shows').select('ver:published_ver').eq('id', showId).maybeSingle();
  if (behindPublicationGuard(error)) ({ data, error } = await sb.from('control_shows').select('ver:output->ver').eq('id', showId).maybeSingle());
  if (error || !data) return null;
  return readPayloadVersion((data as { ver?: unknown }).ver);
}

/** The published stamp and saved revision for an output (migration 0118), never the payload: what a
 *  new output's own check reads (live-publishing designs/G3.md section 6). `absent`: the instance has
 *  no such function yet, so the output does as before and asks no more this page load. */
export async function controlOutputVersion(outputSlug: string): Promise<RpcAnswer<{ ver: PayloadVersion | null; rev: number | null } | null> | 'absent'> {
  const sb = await getSupabase();
  if (!sb) return { ok: false, error: 'no backend client' };
  const { data, error } = await sb.rpc('control_output_version', { p_output_slug: outputSlug });
  if (error) return error.code === 'PGRST202' ? 'absent' : { ok: false, error: error.message };
  if (!data || typeof data !== 'object') return { ok: true, value: null };
  const row = data as { ver?: unknown; rev?: unknown };
  return { ok: true, value: { ver: readPayloadVersion(row.ver), rev: typeof row.rev === 'number' ? row.rev : null } };
}
