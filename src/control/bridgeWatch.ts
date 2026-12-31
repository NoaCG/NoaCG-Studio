// THE BRIDGE WATCH: everything the production page asks NoaCG Bridge on its own, as one lifecycle
// (docs/BRIDGE.md, docs/CLIP_PLAYBACK_PLAN.md §6.7, docs/work-specs/studio-day-playout D17, AC-7).
// Whether the server answers, the studio setup the Bridge keeps, what the NoaCG output's slot
// holds, whether the rundown's server files are there, what an older clip is, and what each
// channel the rundown uses holds. Every request here only reads, apart from the studio sync, which
// writes the Bridge's own setup file; nothing in here can air or clear anything.
//
// Moved out of ProductionPage with its requests, intervals and answers unchanged (production-page
// refactor, phase 6), where it was five polls in seven effects, each with its own dependency list.
// Here each poll has one explicit key, and the status is read from the `bridge` part rather than
// from a render, so a poll keyed on an answering Bridge starts once per answer, never once for the
// render that cleared the status and again for the one that filled it (the double-run note the page
// kept beside the status poll). The keys:
//
//   status        the target (Bridge, token, server), Check again
//   studio setup  once per start, and again when the Bridge answers while a change is pending
//   output slot   published, CasparCG on, answering, readable, output slug, production, target,
//                 the slot rev (Put on air, Take off)
//   server files  answering, the rundown's file key (null when it has no server cue)
//   older clips   answering, the production and the settings rev, once each (`learntFacts`)
//   server state  readable, has server items, the settings rev
//   OBS scenes    the Bridge paired, has OBS cues, the settings rev
//
// Check again restarts the status, which clears it, so every poll waiting on an answer starts again
// with the next one: the file check needs no key of its own for it (the page's effect had one, which
// asked the server's lists once more for a render that dropped the answer).
//
// THE OUTPUT COMES BACK BY ITSELF (issue #1657, owner 2026-10-24): an output this page loaded, seen
// on its slot and then read empty (a CasparCG restart wipes every layer) is loaded again onto the
// same slot, as a Bridge restart already recovers. Only after the server or the Bridge stopped
// answering since the slot last held ours, so another browser's Unload or a client's CLEAR is left
// alone. Never a slot another production or client took,
// which still asks; never after Unload or once the slot stops being watched (unpublished, CasparCG
// switched off); at most RELOAD_AFTER_READS.length tries, spaced by empty readings, then the part
// says it failed and Load is the operator's. What airs after a reload follows the command log, as
// for any output loaded fresh.
//
// "LOADED HERE" IS THIS BROWSER'S, NOT THE PAGE'S (#2245): each Load is kept per production in this
// browser's storage with its own stamp (`io.loadedOutput` / `io.keepLoaded`), and read fresh at every
// decision, so a page reloaded, or left and opened again, after the Load still brings it back, and an
// Unload in any tab disarms them all. A page arms for a Load only once it has seen the output on
// that slot itself (`seenAt`), or, opened during an outage, from the note a tab that had seen it
// wrote (`seen`, #2249). A reading that gives the slot up (another production, another
// client's clip or CLEAR) forgets that Load only while it is still the one kept, so a stale tab never
// erases a newer Load; Unload, unpublish and CasparCG off forget it outright. Of the tabs armed for a
// production, one holds its lock (`io.lead`) and alone reloads and counts the tries; the others
// watch, and one takes over if it closes.
//
// WHAT IS KEPT WHERE. In the browser's record (`LoadedOutput`, shared by its tabs): the Load and its
// stamp (`at`), the last outage any tab saw (`outageAt`), the tries made for it and why the last
// failed (`tries`, `reason`), and the Bridge's link to the server when ours was last found there
// (`link`, #2252), so a slot emptied under another link is a restart no poll saw. Each slot reading
// carries the outage noted and the link kept when it went out, which decides what it may conclude
// without comparing clocks between tabs: an empty one sent during an outage, or under another link
// than the one kept, never reads as a CLEAR, and one finding ours ends the recovery only for the
// outage it was sent during. In the page: the Load it has seen on the slot (`seenAt`), when its last reading of
// ours went out (`oursAt`), its own outage flag (used only while storage refuses writes, with
// `local`), the lock (`lead`), and a reload it has out (`reloads`, `sending`, `handOver`).
//
// The Bridge, the studio's settings, the page's storage and the browser's timers and visibility come
// in through `io`, the page's rundown and stores through `adapters`. Runtime imports carry `.ts` so
// Node resolves them (scripts/bridge-watch.test.mjs); everything else is a type.

import type { PlayoutItem, PlayoutMediaKind, ShowCue, ShowFolder } from '../model/shows';
import type { PlayoutResult, PlayoutSettings, StudioSync, VmixPlayerReadContract, VmixPlayerReading } from './playoutLink';
import type { CasparSlot, ItemKind, ListItem, OgrafSlot, SlotState, Slot, StateReply, VmixPlayer, VmixPlayerSlot } from './playoutProtocol';
import type { BridgePart, PlayoutSession } from './playoutSession';
import type { SlotReading, StatusCheck } from './playoutStatus';
import { sourceOf, type ServerPlayoutStore } from './serverPlayoutStore.ts';
import { slotAddress } from './playoutSlots.ts';
import type { ServerOnAir } from './serverPlayout';
import type { ServerOwnership } from './serverState';
import { folderMode } from '../model/showFolders.ts';
import { mediaKindOf } from './cuePlayback.ts';
import { slotHolds } from './prepareLive.ts';
import { casparOutputTarget, vmixPairing, vmixPlayerReadContract } from './playoutStatus.ts';
import { applyReading, applyVmixReading } from './serverState.ts';
import { pollServerState } from './serverStatePoll.ts';
import { applyObsScene, obsScenes, type ObsSceneAnswer } from './obsTally.ts';
import { casparRouted, isServerCue } from '../model/controlCue.ts';
import { isOgrafCue } from '../model/ografItem.ts';
import { applyOgrafReading, type OgrafReading } from './ografTally.ts';
import { ografMayBeUp, ografMayReturn, ografPlacesToRead } from './ografCues.ts';

/** How often the output's slot is read while it may be read. */
export const SLOT_READ_MS = 10_000;

/** The most places one reading of an OGraf server asks about. */
export const OGRAF_PLACES_MAX = 50;

/** When each reload of a lost output is tried, in empty readings since the try before it: the
 *  first at once, then after two readings (the one straight after the try and one 10 s on), then
 *  after six. A server still failing after the last one is the operator's to Load. */
export const RELOAD_AFTER_READS = [0, 2, 6] as const;

/** A kept Load younger than this is not given up by a page that has not seen it on its slot yet:
 *  the slot may not show a fresh load at once. Two slot readings. */
export const FRESH_LOAD_MS = 2 * SLOT_READ_MS;

/** A recovery whose last try is no older than this is still under way (#2253): the longest gap
 *  between two tries, and two readings to spare. A page opened later goes by the slot alone. */
export const RECOVERY_WINDOW_MS = (RELOAD_AFTER_READS[RELOAD_AFTER_READS.length - 1] + 2) * SLOT_READ_MS;

export interface BridgeWatchIo {
  /** The studio's settings as they stand now. */
  loadSettings: () => PlayoutSettings;
  /** Enough filled in to ask a Bridge at all (control/playoutLink.ts `playoutConfigured`). */
  configured: (settings: PlayoutSettings) => boolean;
  /** A Bridge is paired with this browser (playoutLink.ts `bridgePaired`): all OBS needs. */
  bridgePaired: (settings: PlayoutSettings) => boolean;
  /** Whether this Bridge and server can say what is playing (playoutLink.ts `stateReadable`). */
  readable: (status: PlayoutResult | null) => boolean;
  /** The Bridge's word on the server, every few seconds; answers the unsubscribe. */
  subscribeTargetStatus: (settings: PlayoutSettings, onStatus: (result: PlayoutResult) => void, intervalMs?: number, adapter?: 'casparcg' | 'vmix') => () => void;
  readState: (settings: PlayoutSettings, channel: number) => Promise<{ result: PlayoutResult; reply?: StateReply }>;
  readVmixPlayers: (settings: PlayoutSettings, contract: VmixPlayerReadContract) => Promise<{ result: PlayoutResult; reply?: VmixPlayerReading }>;
  /** One OBS scene for the rundown's OBS cues, or that it is gone (playoutLink.ts `readObsCues`). */
  readObsCues: (settings: PlayoutSettings, scene: string) => Promise<{ result: PlayoutResult; reply?: ObsSceneAnswer }>;
  /** The rundown's places on an OGraf server, or null places when they could not be read
   *  (playoutLink.ts `readOgrafPlaces`). */
  readOgrafPlaces: (settings: PlayoutSettings, server: string, slots: readonly OgrafSlot[]) => Promise<{ result: PlayoutResult; reply: OgrafReading }>;
  listLibrary: (settings: PlayoutSettings, kind: ItemKind) => Promise<{ result: PlayoutResult; items?: ListItem[] }>;
  listVmixMedia: (settings: PlayoutSettings, path: string) => Promise<{ result: PlayoutResult; items?: ListItem[] }>;
  vmixMediaRevision?: () => number;
  watchPlayoutPairing?: (changed: () => void) => () => void;
  syncStudio: () => Promise<StudioSync>;
  /** This production was seen on its CasparCG slot at `target` (model/readyMemory.ts). */
  rememberOutput: (showId: string, target: string) => void;
  /** The Load of this production's output this browser keeps, or null (model/readyMemory.ts
   *  `casparLoaded`, #2245); and keeping or forgetting one: whether storage took it. */
  loadedOutput: (showId: string) => LoadedOutput | null;
  keepLoaded: (showId: string, next: LoadedOutput | null) => boolean;
  /** Ask for `key` among this browser's tabs: held by one at a time, the next asker's once released. */
  lead: (key: string) => Lead;
  /** Run `run` every `ms`; answers the stop. */
  every: (ms: number, run: () => void) => () => void;
  /** Run `run` whenever the tab comes back into view; answers the stop. */
  onVisible: (run: () => void) => () => void;
  /** The wall clock, ms: the same in every tab of the browser. */
  now: () => number;
  /** Run `run` whenever the tab goes out of view; answers the stop. */
  onHidden: (run: () => void) => () => void;
  /** The tab is out of view now. */
  hidden: () => boolean;
  /** This tab reaches no Bridge at all, whatever the Bridge does: in Safari, without its small window
   *  (./bridgeWindow.ts); and `changed` at each change of that. */
  cutOff?: () => boolean;
  onCutOff?: (changed: () => void) => () => void;
}

/** A Load this browser made: the slot (control/playoutStatus.ts `casparOutputTarget`), its stamp,
 *  and when a tab last saw the server or the Bridge stop answering, so a tab that missed it (a
 *  background tab the browser slows) still knows. */
export interface LoadedOutput {
  target: string;
  at: number;
  outageAt?: number;
  /** That outage was noted by a tab that had seen this Load on its slot, so the output was there
   *  when the server went: a page opened during the outage arms on it (#2249). */
  seen?: true;
  /** Reloads tried since that outage, by whichever tab led: three in all, not three per tab. */
  tries?: number;
  /** Why the last try did not bring it back, for the failed state in any tab. */
  reason?: string;
  /** When the last try was made, so a page opened later can tell a recovery under way from an old
   *  record (#2253). */
  triedAt?: number;
  /** The Bridge's link to the server (#2252) when a tab last found the output on its slot. A
   *  reading under another link comes after the connection was lost, which a CasparCG restart
   *  does, so an empty slot then is a restart even if no poll of any tab saw the server gone. */
  link?: string;
}

/** What the page kept when a slot read went out (the Load's stamp, and the outage noted then),
 *  and when it went out. */
interface Before {
  at: number | undefined;
  outageAt: number | undefined;
  link: string | undefined;
  issued: number;
}

export interface Lead {
  held: () => boolean;
  release: () => void;
  /** Another tab of the browser is waiting for it (#2251). */
  waiting: () => Promise<boolean>;
  /** Tell the holder this tab waits, when it does (#3532, webLockLead.ts). */
  knock?: () => void;
  /** Run when a waiting tab knocks, or on the grant if one knocked while this tab waited. */
  onKnock?: (run: () => void) => void;
}

export interface BridgeWatchAdapters {
  /** The rundown as the page holds it now, read when a channel or a reading needs it. */
  rundown: () => { cues: readonly ShowCue[]; playoutItems: readonly PlayoutItem[]; folders: readonly ShowFolder[] };
  /** Where an item and a Play-through folder play (control/playoutLink.ts). */
  slots: {
    itemSlot: (settings: PlayoutSettings, item: PlayoutItem) => Slot;
    folderSlot: (settings: PlayoutSettings, folder: Pick<ShowFolder, 'id' | 'slot'>, rundown: { cues: readonly ShowCue[]; items: readonly PlayoutItem[] }) => CasparSlot | VmixPlayerSlot;
  };
  /** The server's ownership and timing, which each reading folds into. */
  serverPlayout: Pick<ServerPlayoutStore, 'ownership' | 'apply' | 'bindVmix' | 'observeVmix' | 'heardSource' | 'sourcesLate'> & Partial<Pick<ServerPlayoutStore, 'noteRead'>>;
  /** Current saved rundown, only for this mounted production while it still uses vMix. */
  vmixRundown: (showId: string) => { cues: readonly ShowCue[]; playoutItems: readonly PlayoutItem[] } | null;
  /** The Bridge's studio setup changed this browser's: the page re-reads its settings. */
  settingsChanged: () => void;
  /** The server's list filled in facts an older clip was missing (model/shows.ts `fillPlayoutItemFacts`). */
  learnt: (showId: string, facts: Map<string, { mediaKind?: PlayoutMediaKind; frames?: number; fps?: number }>) => void;
  /** Load this production's output on its slot again, as Load does, unless an output action is
   *  already out: the Bridge's answer, or null when nothing was sent. The watch decides whether. */
  reload: () => Promise<PlayoutResult | null>;
}

/** What the page knows at a render, handed over after each one. */
export interface BridgeInputs {
  /** Where the status is asked (Bridge, token, server), or null when nothing may be: CasparCG off
   *  for this production, or no Bridge set up in this browser. */
  target: string | null;
  hostedSlug: string | null;
  casparOn: boolean;
  vmixOn?: boolean;
  vmixPairing?: string | null;
  mediaRev?: number;
  outputSlug: string | null;
  showId: string | null;
  /** The output's slot as the settings name it (control/playoutStatus.ts `casparOutputTarget`). */
  casparTarget: string;
  /** The rundown's server files as a key (production, target, items, references), or null when
   *  it has no server cue. */
  serverFiles: string | null;
  /** The rundown's server items: the older clips' facts, and whether the server's state is worth
   *  reading at all. */
  playoutItems: readonly PlayoutItem[];
  /** Bumped by Check again. */
  checkAgain: number;
  /** Bumped when the studio's settings changed (the Playout settings dialog, a studio sync). */
  settingsRev: number;
  /** Bumped by Put on air and Take off. */
  slotRev: number;
}

type FileReference = Pick<PlayoutItem, 'id' | 'kind' | 'name' | 'adapter'>;

export function serverFileReferences(
  cues: readonly ShowCue[], items: readonly PlayoutItem[], vmix: boolean,
): { items: FileReference[]; refs: string[] } {
  const byId = new Map(items.map(item => [item.id, item]));
  // An OBS cue's graphic is a browser source in OBS, and an OGraf cue's is on its own server: neither
  // is a file CasparCG or vMix lists.
  const refs = cues.filter(cue => {
    if (!isServerCue(cue) || isOgrafCue(cue)) return false;
    const adapter = byId.get(cue.sourceId)?.adapter;
    return adapter !== 'obs' && adapter !== 'ograf' && (adapter === 'vmix') === vmix;
  }).map(cue => cue.sourceId);
  const files = new Set(refs);
  return { refs, items: items.filter(item => files.has(item.id)).map(({ id, kind, name, adapter }) => ({ id, kind, name, adapter })) };
}

export function serverFilesKey(
  showId: string | null, target: string | null, cues: readonly ShowCue[], items: readonly PlayoutItem[],
  vmix: boolean, mediaRev: number,
): string | null {
  const references = serverFileReferences(cues, items, vmix);
  if (!references.refs.length) return null;
  return JSON.stringify({ show: showId, target, ...references, ...(vmix ? { mediaRev } : {}) });
}

const parentFolder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** vMix lists one folder at a time. Verify its exact parent entries because the Bridge echoes
 *  the requested prefix even when Windows resolved it case-insensitively. */
export async function findServerFiles(
  io: Pick<BridgeWatchIo, 'listLibrary' | 'listVmixMedia'>,
  settings: PlayoutSettings,
  files: readonly FileReference[],
  current: () => boolean = () => true,
) {
  const groups = new Map<string, FileReference[]>();
  for (const file of files) {
    const scope = file.adapter === 'vmix' ? parentFolder(file.name) : file.kind;
    const key = JSON.stringify([file.adapter ?? 'casparcg', scope]);
    const group = groups.get(key);
    if (group) group.push(file);
    else groups.set(key, [file]);
  }

  const folders = new Map<string, ReturnType<BridgeWatchIo['listVmixMedia']>>();
  const listVmix = (path: string): ReturnType<BridgeWatchIo['listVmixMedia']> => current()
    ? io.listVmixMedia(settings, path)
    : Promise.resolve({ result: { state: 'config', detail: 'The Bridge pairing or media folder changed. Check again.' } });
  const vmixFolder = (folder: string) => {
    let path = '';
    let reading = folders.get(path) ?? listVmix(path);
    folders.set(path, reading);
    for (const segment of folder ? folder.split('/') : []) {
      const child = path ? path + '/' + segment : segment;
      reading = folders.get(child) ?? reading.then(parent => {
        if (!parent.items) return parent;
        return parent.items.some(item => item.kind === 'folder' && item.name === child)
          ? listVmix(child)
          : { result: parent.result, items: [] };
      });
      folders.set(child, reading);
      path = child;
    }
    return reading;
  };

  const lists = await Promise.all([...groups.values()].map(async group => {
    const sample = group[0];
    const exactName = sample.adapter === 'vmix';
    const list = exactName ? await vmixFolder(parentFolder(sample.name)) : await io.listLibrary(settings, sample.kind);
    return { group, ...list, exactName };
  }));
  const found = new Map<string, ListItem>();
  for (const list of lists) {
    const key = (name: string) => list.exactName ? name : name.toLowerCase();
    const byName = new Map(list.items?.filter(item => item.kind !== 'folder').map(item => [key(item.name), item]));
    for (const file of list.group) {
      const item = byName.get(key(file.name));
      if (item) found.set(file.id, item);
    }
  }
  return { found, unavailable: lists.find(list => !list.items)?.result };
}

export function canReadServerFiles(status: PlayoutResult | null, vmix: boolean): boolean {
  if (!vmix) return status?.state === 'ok';
  return !!status?.features?.includes('vmix-media') && (status.state === 'ok' || status.state === 'server');
}

export function serverFilesCheck(
  key: string | null, reading: BridgePart['serverFiles'], status: PlayoutResult | null, vmix: boolean,
): StatusCheck | null {
  if (!key || !canReadServerFiles(status, vmix)) return null;
  if (reading?.key === key) return reading.check;
  return { key: 'files', tone: 'warn', short: 'Checking server files…', label: `Checking referenced ${vmix ? 'vMix' : 'CasparCG'} files…` };
}

/**
 * THE SERVER ITEMS WHOSE FILES ARE NOT THERE (GOALS outcome 5, the owner's "Media offline"): the ids
 * the last file check could not find on the server, read only while that check is the rundown's
 * current one and the server's list can be read. A list that could not be read names no item: the
 * status panel says the list is unavailable, and a row is never called offline on a guess.
 */
export function offlineServerItems(
  key: string | null, reading: BridgePart['serverFiles'], status: PlayoutResult | null, vmix: boolean,
): readonly string[] {
  if (!key || reading?.key !== key || !canReadServerFiles(status, vmix)) return NONE_OFFLINE;
  return reading.missing ?? NONE_OFFLINE;
}
/** One empty answer, so a caller memoising on the answer sees the same one each time. */
const NONE_OFFLINE: readonly string[] = [];

export interface BridgeWatch {
  /** The page rendered: restart each poll whose key moved. */
  update: (inputs: BridgeInputs) => void;
  /** An output action finished: a slot read already out says nothing about the slot now. */
  slotActed: () => void;
  /** An output action landed on `target` (control/playoutStatus.ts `casparOutputTarget`): Load
   *  (`true`) makes the output there this page's to bring back, Unload (`false`) gives it up. */
  slotOwned: (loaded: boolean, target: string) => void;
  /** Read the server's state now: after an action. */
  wake: () => void;
  /** List the rundown's server files again: a Take the server refused may have found one gone. */
  recheckFiles: () => void;
  stop: () => void;
}

/** Nothing at all on the layer: what a restarted server answers. A clip, a still, a colour or
 *  another page there is somebody's, and a reload never covers it. */
function isVacant(layer: SlotState | null): boolean {
  return !layer || layer.producer === 'empty';
}

/** One poll and its key: a new key stops the run before and starts the next, as an effect's
 *  dependency list did. */
function keyed() {
  let key: string | undefined;
  let stop: (() => void) | void;
  return {
    run: (next: string, start: () => (() => void) | void) => {
      if (next === key) return;
      stop?.();
      key = next;
      stop = start();
    },
    end: () => {
      stop?.();
      stop = undefined;
      key = undefined;
    },
  };
}

/** Move the `bridge` part by `change`; a change that changes nothing keeps the part as it is, so
 *  the page does not render for it. */
export function writeBridge(session: PlayoutSession, change: Partial<BridgePart>) {
  session.apply((parts) => {
    const bridge = parts.bridge;
    const same = (Object.keys(change) as (keyof BridgePart)[]).every((k) => Object.is(bridge[k], change[k]));
    return same ? parts : { ...parts, bridge: { ...bridge, ...change } };
  });
}

export function startBridgeWatch(session: PlayoutSession, io: BridgeWatchIo, adapters: BridgeWatchAdapters): BridgeWatch {
  let alive = true;
  let inputs: BridgeInputs | null = null;
  let studioAsked = false;
  /** Set by `recheckFiles` for the one file check it starts. */
  let recheck = false;
  /** Bumped by an output action, so a slot read that was out before it is dropped. */
  let slotActions = 0;
  /** The state polls running now: the server's, and OBS's beside it. */
  const wakes = new Set<() => void>();
  /** The production the page names; and the page's own word on the Load while storage cannot hold
   *  it (before the page names a production, or storage refused the write), as before #2245. */
  let showId: string | null = null;
  let local: LoadedOutput | null | undefined;
  /** The Load this browser keeps (#1657, #2245), read fresh: another tab may have changed it. */
  const memory = (): LoadedOutput | null => (local !== undefined ? local : showId ? io.loadedOutput(showId) : null);
  const keep = (next: LoadedOutput | null) => {
    local = showId && io.keepLoaded(showId, next) ? undefined : next;
  };
  /** The stamp of the Load this page has seen on its slot: armed for that Load only. */
  let seenAt: number | null = null;
  const armedFor = (target: string) => {
    const m = memory();
    return !!m && m.target === target && m.at === seenAt;
  };
  /** Of this browser's armed tabs, the one that reloads. */
  let lead: Lead | null = null;
  const dropLead = () => {
    lead?.release();
    lead = null;
  };
  const followLead = (target: string) => {
    // A tab that reaches no Bridge leaves the reload to one that does.
    if (!armedFor(target) || !showId || io.cutOff?.()) return dropLead();
    // Still waiting, in view, at each reading, lost or not (one comes on coming into view): tell
    // the holder again, as it may have been busy, or a tab queued ahead may hold it now.
    if (lead) {
      if (!lead.held() && !io.hidden()) lead.knock?.();
      return;
    }
    const next = io.lead(`noacg-caspar-reload ${showId}`);
    lead = next;
    // A tab in view waiting for it knocks, and a holder out of view offers at once (#3532).
    next.onKnock?.(() => {
      if (lead === next) offerLead();
    });
    if (!io.hidden()) next.knock?.();
  };
  // A tab going out of view hands the lead to a tab in view, if one is waiting: the browser slows a
  // background tab's polls, so it would see a restart late.
  // A reload already sent finishes first, so the next lead never sends a second one beside it: on
  // going out of view, and on the page going away (`stop`) alike.
  let handOver = false;
  let sending: Promise<void> | null = null;
  const handLeadOver = () => {
    handOver = false;
    if (!lead || !inputs) return;
    dropLead();
    followLead(inputs.casparTarget);
  };
  /** A lead out of view with nothing out lets a waiting tab lead (#2251): the lock goes to the tab
   *  that asked first, and one that went into the background before another tab opened would keep
   *  it, so the reload would wait for its slowed polls. Asked at each of its readings that needs
   *  nothing done. The browser cannot say whether the waiting tab is in view, so two background
   *  tabs may pass the lock back and forth; harmless, as one tab holds it at a time and a reload in
   *  flight is never handed over. */
  let offering = false;
  const offerLead = () => {
    const held = lead;
    if (!held?.held() || !io.hidden() || reloads.inFlight || offering) return;
    offering = true;
    void held.waiting().then(
      (others) => {
        offering = false;
        if (others && alive && lead === held && io.hidden() && !reloads.inFlight) handLeadOver();
      },
      () => {
        offering = false;
      },
    );
  };
  const stopHidden = io.onHidden(() => {
    if (reloads.inFlight) handOver = true;
    else handLeadOver();
  });
  const stopCutOff = io.onCutOff?.(() => {
    if (reloads.inFlight) handOver = true;
    else if (inputs) followLead(inputs.casparTarget);
  });
  /** The server or the Bridge stopped answering, or the slot could not be read, since the slot last
   *  held ours: only then is an empty slot a restart, not another browser's Unload or a client's
   *  CLEAR (#1657). */
  let outageSinceOurs = false;
  /** When the last read that found ours on the slot went out, or the page opened: an outage another
   *  tab noted after it counts here too. */
  let oursAt = io.now();
  const snapshot = (): Before => {
    const m = memory();
    return { at: m?.at, outageAt: m?.outageAt, link: m?.link, issued: io.now() };
  };
  /** Since the slot last held ours; a note in the same millisecond counts (wall clocks tie). */
  const noted = (m: LoadedOutput | null) => m?.outageAt !== undefined && m.outageAt >= oursAt;
  const sawOutage = () => {
    outageSinceOurs = true;
    // A page opened during an outage another tab saw goes on from that tab's note, never a newer one.
    armFromNote();
    const m = memory();
    if (!m) return;
    const seen = m.at === seenAt;
    if (!noted(m)) keep({ ...m, outageAt: io.now(), ...(seen ? { seen: true } : { seen: undefined }) });
    // Another tab noted it first without having seen the output: the note keeps its time, which
    // the readings out compare against.
    else if (seen && !m.seen) keep({ ...m, seen: true });
  };
  /** A page opened during an outage a tab that saw the output noted (an F5 while the header says
   *  CasparCG is not answering) arms for that Load as if it had seen it, from the note on (#2249):
   *  no looser than what the tab that wrote it follows. Before the server first answered this page,
   *  or, once it has, only while a recovery is under way (a try made since that outage, the last one
   *  within RECOVERY_WINDOW_MS, #2253): a page opened while everything answers may otherwise find the
   *  slot cleared since the note, and an old record of tries says nothing about the slot now. Armed
   *  with the tries spent, it says the recovery failed. */
  const armFromNote = () => {
    const m = memory();
    if (seenAt !== null || !m?.seen || m.outageAt === undefined || m.target !== inputs?.casparTarget) return;
    const sinceTry = m.triedAt !== undefined ? io.now() - m.triedAt : undefined;
    if (answered && !(m.tries && sinceTry !== undefined && sinceTry >= 0 && sinceTry <= RECOVERY_WINDOW_MS)) return;
    seenAt = m.at;
    oursAt = Math.min(oursAt, m.outageAt);
    // Asked now, while the server is still down: the browser grants a lock a moment later, and the
    // first empty reading must find it held.
    followLead(m.target);
  };
  /** A reading sent while an outage was noted, or one under another link than the one kept when it
   *  went out (#2252): what it found may be from before the recovery, so an empty one never reads
   *  as a CLEAR. Decided by what the reading carried, not by clock order. */
  const sentDuringOutage = (before: Before, link: string | undefined) => before.outageAt !== undefined || (link !== undefined && before.link !== undefined && link !== before.link);
  /** The Bridge's connection to the server was lost since a tab last found ours there (#2252): the
   *  reading names another link than the one kept, and the one kept did not move while it was out.
   *  A Bridge from before #2252 names none, and says nothing here. */
  const restarted = (before: Before, link: string | undefined) => link !== undefined && before.link !== undefined && link !== before.link && memory()?.link === before.link;
  /** An outage since the slot last held ours. The browser's note decides while storage holds the
   *  Load: a tab that saw the outage but not the recovery another tab saw must not keep its own
   *  word on it, or a later CLEAR would read as a restart. This tab's own word only while storage
   *  refuses the write. */
  const outage = (m: LoadedOutput | null) => (local !== undefined ? outageSinceOurs : noted(m));
  /** The last slot start was published with CasparCG on, so a start without either is a change. */
  let watched = false;
  /** The status has answered `ok` since the page opened. */
  let answered = false;
  /** The reloads of a lost output: tries made, empty readings since the last, one in flight. */
  /** `since`: the browser's last try the empty readings are counted from (`triedAt`). */
  let reloads: { tries: number; emptyReads: number; inFlight: boolean; detail: string; since?: number; sent?: number } = { tries: 0, emptyReads: 0, inFlight: false, detail: '' };
  const resetReloads = () => {
    reloads = { tries: 0, emptyReads: 0, inFlight: false, detail: '' };
    writeBridge(session, { slotReload: null });
  };
  const status = keyed();
  const pending = keyed();
  const slot = keyed();
  const files = keyed();
  const state = keyed();
  const obs = keyed();
  const ograf = keyed();

  // THE SERVER'S STATUS, re-asked every few seconds while a Bridge is set up and CasparCG is on:
  // what the header shows, and what every other poll here waits on. Cleared at each restart.
  const startStatus = (target: string | null, vmix: boolean) => {
    writeBridge(session, { status: null });
    if (target === null) return;
    const settings = io.loadSettings();
    if (vmix && vmixPairing(settings) !== target) return;
    let live = true;
    const off = io.subscribeTargetStatus(settings, (result) => {
      if (!live || (vmix && vmixPairing(io.loadSettings()) !== target)) return;
      if (!vmix) {
        if (result.state === 'ok') answered = true;
        else if (!result.noWindow && !io.cutOff?.()) sawOutage();
      }
      writeBridge(session, { status: result });
      follow();
    }, undefined, vmix ? 'vmix' : 'casparcg');
    return () => {
      live = false;
      off();
    };
  };

  // WHAT THE NOACG OUTPUT'S SLOT HOLDS: this production's output, another's, or nothing. Read every
  // 10 s with the settings of the start, never two reads at once; an unchanged reading keeps the
  // part as it is. A Bridge too old to say reads as `unreadable`, never as a fault.
  const startSlot = (i: BridgeInputs, answers: boolean, readable: boolean) => {
    const settings = io.loadSettings();
    if (!i.hostedSlug || !i.casparOn || !answers || !io.configured(settings)) {
      // Unpublished or switched off since it was watched: the slot is no longer this page's to bring
      // back. A server that stopped answering keeps it, which is the restart this waits out.
      if (watched && (!i.hostedSlug || !i.casparOn)) {
        keep(null);
        resetReloads();
        followLead(i.casparTarget);
      }
      watched = !!i.hostedSlug && i.casparOn;
      writeBridge(session, { outputSlot: undefined });
      return;
    }
    watched = true;
    if (!readable) {
      writeBridge(session, { outputSlot: { holds: 'unreadable' } });
      return;
    }
    let live = true;
    let reading = false;
    const actionRev = slotActions;
    const settle = (next: SlotReading | undefined, vacant: boolean, before: Before, link?: string) => {
      if (next?.holds === 'ours' && i.showId) {
        io.rememberOutput(i.showId, i.casparTarget);
        writeBridge(session, { slotSeenOurs: true });
      }
      const prev = session.bridge.get().outputSlot;
      writeBridge(session, { outputSlot: prev && next && prev.holds === next.holds && prev.detail === next.detail ? prev : next });
      if (next) bringBack(next, i.casparTarget, vacant, before, link);
    };
    const read = () => {
      if (reading) return; // a slow Bridge: never stack reads
      reading = true;
      const before = snapshot();
      io.readState(settings, settings.channel)
        .then(
          (r) => {
            if (!live || actionRev !== slotActions) return;
            // A refused read is a fault the status names, never "Checking…" for ever.
            const layer = r.reply?.slots.filter((s) => s.layer === settings.layer)[0] ?? null;
            settle(
              r.reply
                ? { holds: slotHolds(layer, i.outputSlug) }
                : { holds: 'failed', detail: r.result.detail, ...(r.result.noWindow ? { noWindow: true as const } : {}) },
              !!r.reply && isVacant(layer),
              before,
              r.reply?.link,
            );
          },
          () => {
            if (!live) return;
            sawOutage();
            settle(undefined, false, before);
          },
        )
        .finally(() => {
          reading = false;
        });
    };
    read();
    const stopEvery = io.every(SLOT_READ_MS, read);
    return () => {
      live = false;
      stopEvery();
    };
  };

  // A LOST OUTPUT, LOADED AGAIN (#1657): each reading of the slot decides. Ours again ends the
  // tries; another production's ends them too, and the slot is no longer this page's to take back.
  /** What any reading of the slot says about owning it, the watch's own and the one right before a
   *  reload alike: true when the layer is vacant and a reload may be weighed. */
  const observe = (reading: SlotReading, vacant: boolean, before: Before, link: string | undefined): boolean => {
    // A tab that reaches no Bridge has seen nothing of the server. Noted as an outage, the next CLEAR
    // would read as a restart, in every tab (#5250).
    if (reading.holds === 'failed' && !reading.noWindow && !io.cutOff?.()) sawOutage();
    // Emptied on another link: the server restarted, whether or not a poll saw it gone.
    if (reading.holds === 'empty' && vacant && restarted(before, link)) sawOutage();
    if (reading.holds === 'ours') {
      outageSinceOurs = false;
      oursAt = Math.max(oursAt, before.issued);
      const m = memory();
      seenAt = m?.at ?? null;
      // Back on its slot after the outage noted for it: the browser's recovery is over. Only a read
      // sent while that outage was noted says so; one sent before it is from before the restart.
      // The link it was found under, for every tab of the browser (#2252): only from a reading sent
      // while the kept one was what it is now, so one from before another tab's recovery never
      // puts an older link back.
      const nextLink = m && link !== undefined && m.link === before.link ? link : m?.link;
      if (m && (m.outageAt !== undefined ? m.outageAt === before.outageAt : m.tries)) keep({ target: m.target, at: m.at, ...(nextLink !== undefined ? { link: nextLink } : {}) });
      else if (m && nextLink !== m.link) keep({ ...m, link: nextLink });
      if (reloads.tries || session.bridge.get().slotReload) resetReloads();
      return false;
    }
    // Another production, or anything else another client put there (a clip, a still, a page that is
    // not NoaCG's, all of which `slotHolds` calls empty): the slot is theirs now.
    if (reading.holds === 'other' || (reading.holds === 'empty' && !vacant)) {
      // Only the Load kept when the read went out: a newer one landed after it is not given up.
      if (before.at !== undefined && memory()?.at === before.at) keep(null);
      if (reloads.tries || session.bridge.get().slotReload) resetReloads();
      return false;
    }
    return reading.holds === 'empty';
  };
  const bringBack = (reading: SlotReading, target: string, vacant: boolean, before: Before, link: string | undefined) => {
    const lost = observe(reading, vacant, before, link);
    // A kept Load this page never saw, on a slot read empty while everything answers: it was taken
    // off while no page of this browser watched (a CLEAR, another browser's Unload), so forget it,
    // or another browser's later Load would arm it. Not a Load still fresh, one in a recovery another
    // tab is making, nor a newer one than the read knew.
    const kept = memory();
    if (lost && kept && !outage(kept) && !sentDuringOutage(before, link) && kept.outageAt === undefined && kept.at !== seenAt && kept.at === before.at && io.now() - kept.at > FRESH_LOAD_MS) keep(null);
    // A recovery under way when this page opened goes on from here (#2253).
    if (lost) armFromNote();
    followLead(target);
    // Nothing to bring back: a lead out of view may hand over now, before it is needed.
    if (!lost) offerLead();
    // Only the slot it was loaded on, and a Load this page saw there: a slot the settings moved to,
    // or a newer Load not seen yet, is not this page's to fill.
    if (!lost || !armedFor(target) || reloads.inFlight) return;
    // Emptied while everything answered: someone took it off on purpose, and a later outage must
    // not bring it back.
    const now = memory();
    if (!outage(now)) {
      // A reading sent before another tab saw the output back says nothing about the slot now.
      if (sentDuringOutage(before, link)) return;
      keep(null);
      followLead(target);
      return;
    }
    // Another tab of this browser reloads it.
    if (!lead?.held()) return;
    // The tries any tab of the browser made since the outage: a tab taking the lead over goes on
    // from there.
    const tries = memory()?.tries ?? 0;
    if (tries >= RELOAD_AFTER_READS.length) {
      // Out of tries: said once, and Load is the operator's.
      // The last try's reason, whichever tab of the browser made it.
      const detail = memory()?.reason ?? reloads.detail;
      if (session.bridge.get().slotReload?.state !== 'failed') writeBridge(session, { slotReload: { state: 'failed', detail } });
      return;
    }
    // The wait before the next try counts from the browser's last try, whichever tab made it: a page
    // opened during a recovery, or one taking the lead over, never starts it again from zero, and
    // never goes on from a try older than the last (#2253).
    const last = memory()?.triedAt;
    if (tries > 0 && last !== undefined && last !== reloads.since) {
      reloads.since = last;
      // Readings since that try, this one counted just below: never sooner than the tab that made it.
      reloads.emptyReads = Math.max(0, Math.floor((io.now() - last) / SLOT_READ_MS) - 1);
    }
    if (tries > 0) reloads.emptyReads += 1;
    if (reloads.emptyReads < RELOAD_AFTER_READS[tries]) return;
    const run = reloads;
    run.inFlight = true;
    writeBridge(session, { slotReload: { state: 'reloading' } });
    // The Load and the outage this try is for: a try that lands after a newer Load, or after the
    // recovery, is not counted against them.
    const sentFor = snapshot();
    sending = reloadOnce(run, target, sentFor).then(
      (result) => done(run, result, sentFor),
      (e: unknown) => done(run, { state: 'bridge', detail: e instanceof Error ? e.message : String(e) }, sentFor),
    );
  };
  /** One reload, decided here and sent by the page: only while this run is still the one, the
   *  settings still name the slot it was loaded on, no output action landed meanwhile, and the slot,
   *  read once more, still reads empty. A page gone, a slot moved or an operator's own Load in the
   *  read's time sends nothing. */
  const reloadOnce = async (run: typeof reloads, target: string, sentFor: Before): Promise<PlayoutResult | null> => {
    const settings = io.loadSettings();
    const actionRev = slotActions;
    const wanted = () => alive && run === reloads && armedFor(target) && actionRev === slotActions && casparOutputTarget(io.loadSettings()) === target;
    if (!wanted()) return null;
    const before = snapshot();
    // A read that fails sends nothing and is not a try: the next reading decides again.
    const read = await io.readState(settings, settings.channel).catch(() => null);
    if (!wanted() || !read?.reply) return null;
    const layer = read.reply.slots.filter((s) => s.layer === settings.layer)[0] ?? null;
    // Back already (another browser's reload) or somebody else's now: this reading counts as any.
    if (!observe({ holds: slotHolds(layer, inputs?.outputSlug ?? null) }, isVacant(layer), before, read.reply.link)) return null;
    // Counted as it goes out, not when the Bridge answers: a page reloaded meanwhile goes on from
    // it, and never makes a fourth (#2253). Taken back below if nothing was sent after all.
    const m = memory();
    if (m && m.at === sentFor.at && m.outageAt === sentFor.outageAt) {
      run.sent = io.now();
      keep({ ...m, tries: (m.tries ?? 0) + 1, triedAt: run.sent });
      run.since = run.sent;
    }
    return adapters.reload();
  };
  const done = (run: typeof reloads, result: PlayoutResult | null, sentFor: Before) => {
    if (run !== reloads) return;
    run.inFlight = false;
    // A sent load is one of the browser's three tries, also when this page has gone meanwhile: the
    // tab taking the lock over goes on from it.
    const sent = run.sent;
    run.sent = undefined;
    const m = memory();
    // The try counted as it went out, still the browser's latest (no recovery ended, no newer Load).
    const counted = sent !== undefined && !!m && m.at === sentFor.at && m.outageAt === sentFor.outageAt && m.triedAt === sent;
    if (result) {
      run.tries += 1;
      // Why it did not bring it back, for the failed state in any tab: the Bridge's sentence, or a
      // load that went through and still left the slot empty.
      if (counted) keep({ ...m, reason: result.state === 'ok' ? '' : result.detail });
    } else if (counted) {
      // Nothing was sent after all (the operator's own Load was out): not a try.
      keep({ ...m, tries: Math.max(0, (m.tries ?? 1) - 1) });
    }
    if (!alive) return;
    if (handOver) handLeadOver();
    // Nothing sent (the slot changed under it, or the operator's own Load is out): not a try, and
    // before the first nothing is reloading.
    if (!result) {
      if (!run.tries) writeBridge(session, { slotReload: null });
      return;
    }
    run.emptyReads = 0;
    // Why the last try did not bring it back, for the failed state: the Bridge's sentence, or a
    // load that went through and still left the slot empty.
    run.detail = result.state === 'ok' ? '' : result.detail;
  };

  const currentMediaSource = (pairing: string | null | undefined, revision: number | undefined) =>
    vmixPairing(io.loadSettings()) === pairing && (io.vmixMediaRevision?.() ?? revision) === revision;

  // WHETHER THE RUNDOWN'S SERVER FILES ARE THERE: the server's lists, once per key while the Bridge
  // answers. Read-only listing; never a playback action.
  const startFiles = (key: string) => {
    let live = true;
    // A recheck of the same files keeps the last answer up until the new one lands, so a row's
    // MEDIA OFFLINE does not blink off while the server is asked again.
    const keep = recheck && session.bridge.get().serverFiles?.key === key;
    recheck = false;
    if (!keep) writeBridge(session, { serverFiles: null });
    void (async () => {
      const settings = io.loadSettings();
      const requirements = JSON.parse(key) as { items: FileReference[]; refs: string[]; target: string | null; mediaRev?: number };
      const vmix = requirements.mediaRev !== undefined;
      const current = () => live && (!vmix || currentMediaSource(requirements.target, requirements.mediaRev));
      if (!current()) return;
      const { found, unavailable } = await findServerFiles(io, settings, requirements.items, current);
      if (!current()) return;
      const server = vmix ? 'vMix' : 'CasparCG';
      const missing = requirements.items.filter(item => !found.has(item.id));
      const orphan = requirements.refs.some(id => !requirements.items.some(i => i.id === id));
      const check: StatusCheck | null = unavailable ? { key: 'files', tone: 'warn', short: 'Server files unavailable', label: `${server} file list unavailable`, advice: unavailable.detail }
        : missing.length || orphan ? { key: 'files', tone: 'bad', short: 'Server files missing', label: `Unavailable ${server} files: ${missing.map(i => i.name).join(', ')}${orphan ? ' (cue has no file definition)' : ''}`, advice: vmix ? 'Put the required files in the vMix media folder, then Check Readiness again.' : 'Copy the required pictures and videos to the server manually, then Check Readiness again.' } : null;
      // Which items are missing, by id, so each rundown row can say it (offlineServerItems). A
      // list that could not be read found nothing, and names nothing.
      const ids = unavailable ? [] : missing.map(item => item.id);
      writeBridge(session, { serverFiles: { key, check, ...(ids.length ? { missing: ids } : {}) } });
    })();
    return () => {
      live = false;
    };
  };

  // WHAT AN OLDER CLIP IS (docs/CLIP_PLAYBACK_PLAN.md §7, §18 case 5): a clip saved before its kind
  // was kept, or its length, learns both from the server's list, once per production and settings
  // rev. Only a missing fact is filled, and the answer is the production's whenever it lands.
  const learnFacts = (i: BridgeInputs) => {
    if (!i.showId) return;
    const key = i.vmixOn ? JSON.stringify([i.showId, i.vmixPairing, i.mediaRev]) : `${i.showId} ${i.settingsRev}`;
    if (session.bridge.get().learntFacts === key) return;
    // A still has no length to learn.
    const missing = i.playoutItems.filter((m) => (m.adapter === 'vmix') === !!i.vmixOn && m.kind === 'media' && (!m.mediaKind || (m.mediaKind !== 'still' && !(m.frames && m.fps))));
    if (!missing.length) return;
    writeBridge(session, { learntFacts: key });
    const showId = i.showId;
    void (async () => {
      const settings = io.loadSettings();
      const current = () => alive && (!i.vmixOn || (inputs?.vmixOn === true && inputs.showId === showId
        && inputs.vmixPairing === i.vmixPairing && inputs.mediaRev === i.mediaRev && currentMediaSource(i.vmixPairing, i.mediaRev)));
      if (!current()) return;
      const { found: byId } = await findServerFiles(io, settings, missing, current);
      if (!current()) return;
      const facts = new Map<string, { mediaKind?: PlayoutMediaKind; frames?: number; fps?: number }>();
      for (const m of missing) {
        const found = byId.get(m.id);
        if (found) facts.set(m.id, { ...mediaKindOf(found.kind), frames: found.frames, fps: found.fps });
      }
      if (facts.size) adapters.learnt(showId, facts);
    })();
  };

  const heard = (slot: Slot, read: boolean) => adapters.serverPlayout.heardSource(sourceOf(slot), read, performance.now());

  // THE SERVER'S TRUTH (docs/CLIP_PLAYBACK_PLAN.md §6.7): what each channel the rundown uses holds,
  // twice a second while something is up there, every few seconds otherwise, and at once when the
  // tab comes back into view, each reading folded into the server store.
  const startState = () => {
    /** Each Play-through folder's slot: it plays there, not on its clips' own slots, so a reload in
     *  the middle of one has to read it even when no item of the rundown uses that channel. */
    const folderSlots = (settings: PlayoutSettings) => {
      const { cues, playoutItems: items, folders } = adapters.rundown();
      return folders
        .filter((f) => folderMode(f) === 'through')
        .map((f) => adapters.slots.folderSlot(settings, f, { cues, items }))
        .filter((s): s is CasparSlot => s.adapter === 'casparcg');
    };
    const poll = pollServerState({
      read: (channel) => io.readState(io.loadSettings(), channel),
      channels: () => {
        const settings = io.loadSettings();
        const channels = new Set<number>();
        for (const item of adapters.rundown().playoutItems) {
          const slot = adapters.slots.itemSlot(settings, item);
          if (slot.adapter === 'casparcg') channels.add(slot.channel);
        }
        for (const s of folderSlots(settings)) channels.add(s.channel);
        for (const l of Object.values(adapters.serverPlayout.ownership.get().onAir)) if (l.slot.adapter === 'casparcg') channels.add(l.slot.channel);
        return [...channels].sort((a, b) => a - b);
      },
      busy: () => {
        const own = adapters.serverPlayout.ownership.get();
        return Object.keys(own.onAir).length > 0 || own.unidentified.length > 0;
      },
      onReading: (channel, reply, receivedAt) => {
        const settings = io.loadSettings();
        const { cues, playoutItems: items } = adapters.rundown();
        adapters.serverPlayout.apply((parts) =>
          applyReading(parts, reply, { channel, now: receivedAt, cues, items: items.filter(casparRouted), slotOf: (i) => adapters.slots.itemSlot(settings, i), alsoSlots: folderSlots(settings) }),
        );
        adapters.serverPlayout.noteRead?.(channel, receivedAt);
      },
      onAnswer: (channel, read) => heard({ adapter: 'casparcg', channel, layer: 0 }, read),
    });
    return followState('casparcg', poll);
  };

  const startVmixState = (i: BridgeInputs, production: string, contract: VmixPlayerReadContract) => {
    const store = adapters.serverPlayout;
    const settings = io.loadSettings();
    const current = () => alive && inputs?.showId === production && inputs.vmixOn
      && inputs.vmixPairing === i.vmixPairing && inputs.mediaRev === i.mediaRev
      && currentMediaSource(i.vmixPairing, i.mediaRev ?? 0);
    // A page that has read neither player yet asks for both: what plays there may be this production's
    // with no cue left to say so (serverState.ts `vmixUnnamed`).
    let answered = false;
    const playersUsed = (rundown: NonNullable<ReturnType<BridgeWatchAdapters['vmixRundown']>>) => {
      const players = new Set<VmixPlayer>(answered ? [] : ['clips', 'audio']);
      const refs = new Set(rundown.cues.filter(c => isServerCue(c)).map(c => c.sourceId));
      for (const item of rundown.playoutItems) {
        if (item.adapter !== 'vmix' || item.kind !== 'media' || !refs.has(item.id)) continue;
        const slot = adapters.slots.itemSlot(settings, item);
        if (slot.adapter === 'vmix' && 'player' in slot) players.add(slot.player);
      }
      const ownership = store.ownership.get();
      for (const live of Object.values(ownership.onAir)) {
        if (live.slot.adapter === 'vmix' && 'player' in live.slot) players.add(live.slot.player);
      }
      for (const held of [...Object.values(ownership.vmixUnnamed ?? {}), ...Object.values(ownership.vmixUnsure ?? {})]) players.add(held.slot.player);
      return players;
    };
    return followState('vmix', pollServerState({
      channels: () => {
        const rundown = current() && adapters.vmixRundown(production);
        return rundown && playersUsed(rundown).size ? ['vmix'] : [];
      },
      busy: () => {
        const { onAir, vmixUnnamed, vmixUnsure } = store.ownership.get();
        return !!vmixUnnamed || !!vmixUnsure || Object.values(onAir).some(live => live.slot.adapter === 'vmix');
      },
      read: async () => {
        const admit = store.observeVmix();
        const { result, reply } = await io.readVmixPlayers(settings, contract);
        return { result, reply: reply && { admit, ...reply } };
      },
      onReading: (_, reply, now) => {
        const rundown = current() && reply.current() && adapters.vmixRundown(production);
        if (!rundown) return;
        const used = playersUsed(rundown);
        const rows = reply.admit(reply.session, reply.observedAt, reply.players.filter(row => row.player && used.has(row.player)));
        if (!rows.length || !current() || !reply.current()) return;
        answered = true;
        store.heardSource('vmix', true, now);
        const context = { showId: production, now, cues: rundown.cues, items: rundown.playoutItems, slotOf: (item: PlayoutItem) => adapters.slots.itemSlot(settings, item) };
        store.apply(parts => rows.reduce((next, row) => applyVmixReading(next, row, reply.session, context), parts));
      },
      onAnswer: (_, read) => { if (!read && current()) store.heardSource('vmix', false, performance.now()); },
    }));
  };

  /** THE RUNDOWN'S OBS CUES (issue #3194), read back whichever server the production uses. */
  const startObs = () => followState('obs', pollServerState<string, { answer: ObsSceneAnswer; asked: ServerOnAir }>({
    channels: () => {
      const { cues, playoutItems } = adapters.rundown();
      return obsScenes(cues, playoutItems, adapters.serverPlayout.ownership.get());
    },
    busy: () => Object.values(adapters.serverPlayout.ownership.get().onAir).some((live) => live.slot.adapter === 'obs'),
    read: async (scene) => {
      const asked = adapters.serverPlayout.ownership.get().onAir;
      const { result, reply } = await io.readObsCues(io.loadSettings(), scene);
      return { result, ...(reply ? { reply: { answer: reply, asked } } : {}) };
    },
    onReading: (_, { answer, asked }, now) => {
      const { cues, playoutItems: items } = adapters.rundown();
      adapters.serverPlayout.apply((parts) => applyObsScene(parts, answer, { cues, items, now, asked }));
    },
    onAnswer: (scene, read) => heard({ adapter: 'obs', scene, source: '' }, read),
  }));

  /** THE RUNDOWN'S PLACES ON THE OGRAF SERVER, at most 50 to a request and the rest right after it: every
   *  2 s while one of its graphics is, or may be, up or may come back, and every 10 s otherwise. */
  const startOgraf = (production: string) => followState('ograf', pollServerState<{ server: string; slots: OgrafSlot[] }, { reading: OgrafReading; asked: ServerOwnership['ograf'] }>({
    busyMs: 2000,
    idleMs: 10_000,
    channels: () => {
      const byServer = new Map<string, OgrafSlot[]>();
      const own = adapters.serverPlayout.ownership.get();
      for (const { server, slot } of ografPlacesToRead(own, adapters.rundown().playoutItems, io.loadSettings().ograf?.baseUrl)) {
        byServer.set(server, [...(byServer.get(server) ?? []), slot]);
      }
      // With no place to name it is asked all the same: the Bridge adds where it holds a take, and a
      // graphic whose cue and item were removed is found again only so.
      const set = io.loadSettings().ograf?.baseUrl;
      if (set && !byServer.has(set)) byServer.set(set, []);
      return [...byServer].flatMap(([server, slots]) =>
        Array.from({ length: Math.max(1, Math.ceil(slots.length / OGRAF_PLACES_MAX)) }, (_, i) => ({ server, slots: slots.slice(i * OGRAF_PLACES_MAX, (i + 1) * OGRAF_PLACES_MAX) })));
    },
    busy: () => {
      const own = adapters.serverPlayout.ownership.get();
      return ografMayBeUp(own, performance.now()) || ografMayReturn(own, performance.now());
    },
    read: async ({ server, slots }) => {
      const asked = adapters.serverPlayout.ownership.get().ograf;
      const { result, reply } = await io.readOgrafPlaces(io.loadSettings(), server, slots);
      return { result, reply: { reading: reply, asked } };
    },
    onReading: ({ slots }, { reading, asked }, now) => {
      const { cues, playoutItems: items } = adapters.rundown();
      adapters.serverPlayout.apply((parts) => applyOgrafReading(parts, reading, { showId: production, cues, items, now, asked }));
      const read = new Set((reading.places ?? []).flatMap((row) => (row.read ? [slotAddress(row.slot)] : [])));
      for (const slot of slots) heard(slot, read.has(slotAddress(slot)));
    },
    onAnswer: ({ slots }, read) => { if (!read) for (const slot of slots) heard(slot, false); },
  }));

  /** What its sources said stands as late once it stops, until the next one reads them. */
  const followState = (adapter: Slot['adapter'], poll: ReturnType<typeof pollServerState>) => {
    wakes.add(poll.wake);
    const stopVisible = io.onVisible(poll.wake);
    return () => {
      poll.stop();
      wakes.delete(poll.wake);
      stopVisible();
      adapters.serverPlayout.sourcesLate(adapter);
    };
  };

  const followObs = (i: BridgeInputs) => {
    const reads = i.playoutItems.some((item) => item.adapter === 'obs') && io.bridgePaired(io.loadSettings());
    obs.run(JSON.stringify([reads, i.settingsRev]), () => (reads ? startObs() : undefined));
  };

  const followOgraf = (i: BridgeInputs) => {
    const settings = io.loadSettings();
    const reads = !!settings.ograf?.baseUrl && io.bridgePaired(settings);
    ograf.run(JSON.stringify([reads, i.showId, i.settingsRev]), () => (reads && i.showId ? startOgraf(i.showId) : undefined));
  };

  /** Every poll that waits on the status, in the page's old order, with the status as it is now. */
  const follow = () => {
    const i = inputs;
    if (!alive || !i) return;
    const now = session.bridge.get().status;
    const answers = now?.state === 'ok';
    const readable = !i.vmixOn && io.readable(now);
    slot.run(JSON.stringify([i.hostedSlug, i.casparOn, answers, readable, i.outputSlug, i.slotRev, i.showId, i.casparTarget]), () => startSlot(i, answers, readable));
    // The file key is already a string; '' while there is nothing to check.
    const filesAvailable = canReadServerFiles(now, !!i.vmixOn);
    const filesKey = filesAvailable ? (i.serverFiles ?? '') : '';
    files.run(filesKey, () => (filesKey ? startFiles(filesKey) : undefined));
    // A SETUP CHANGE MADE WHILE THE BRIDGE WAS AWAY goes to it as soon as it answers again (D17).
    const casparAnswers = answers && !i.vmixOn;
    pending.run(String(casparAnswers), () => {
      if (casparAnswers && io.loadSettings().studioPending) void io.syncStudio();
    });
    if (filesAvailable) learnFacts(i);
    if (i.vmixOn && i.vmixPairing && i.showId && answers && now?.features?.includes('vmix-media')) {
      const production = i.showId;
      const contract = vmixPlayerReadContract(now.features);
      state.run(JSON.stringify(['vmix', production, i.vmixPairing, i.mediaRev, contract]), () => startVmixState(i, production, contract));
    } else {
      const reads = readable && i.playoutItems.some(casparRouted);
      state.run(JSON.stringify([reads, i.settingsRev]), () => (reads ? startState() : undefined));
    }
  };

  const stopPairing = io.watchPlayoutPairing?.(() => {
    if (!alive || !inputs?.vmixOn) return;
    status.end();
    files.end();
    state.end();
    adapters.serverPlayout.bindVmix(null);
    writeBridge(session, { status: null, serverFiles: null });
    adapters.settingsChanged();
  });

  return {
    update: (next) => {
      if (!alive) return;
      inputs = next;
      if (next.showId !== showId) adapters.serverPlayout.bindVmix(null);
      adapters.serverPlayout.bindVmix(next.vmixOn ? next.vmixPairing ?? null : null);
      // WHAT THIS BROWSER LOADED (#2245) is read for the production the page names. A Load or
      // Unload that landed before it named one is the newer word, and is kept for it.
      if (next.showId !== showId) {
        dropLead();
        seenAt = null;
        const was = showId;
        showId = next.showId;
        // Only a Load that landed before the page named any production is carried to it.
        if (was !== null) local = undefined;
        else if (showId && local !== undefined) keep(local);
      }
      status.run(JSON.stringify([next.target, next.checkAgain, !!next.vmixOn]), () => startStatus(next.target, !!next.vmixOn));
      // THE STUDIO SETUP THE BRIDGE KEEPS, read once as the page opens, so a channel, output slot
      // or New media channel another browser set is the one this page plays to. Not guarded by
      // the start that asked: the settings it writes are the page's whichever start asks.
      if (!studioAsked && !next.vmixOn) {
        studioAsked = true;
        if (io.configured(io.loadSettings())) {
          void io.syncStudio().then((done) => {
            if (done.changed) adapters.settingsChanged();
          });
        }
      }
      follow();
      followObs(next);
      followOgraf(next);
    },
    slotActed: () => {
      slotActions += 1;
    },
    slotOwned: (loaded, target) => {
      // The operator's own Load or Unload starts afresh, with a new stamp; a reload's own load, still
      // in flight, is not one, and keeps the Load it brings back.
      if (!loaded || !reloads.inFlight) {
        keep(loaded ? { target, at: io.now() + Math.random() } : null);
        resetReloads();
        seenAt = null;
        followLead(target);
      }
    },
    wake: () => {
      for (const wake of wakes) wake();
    },
    recheckFiles: () => {
      if (!alive) return;
      recheck = true;
      files.end();
      follow();
      recheck = false;
    },
    stop: () => {
      if (!alive) return;
      alive = false;
      const held = lead;
      lead = null;
      if (reloads.inFlight && sending) void sending.finally(() => held?.release());
      else held?.release();
      stopHidden();
      stopCutOff?.();
      stopPairing?.();
      for (const poll of [status, slot, files, pending, state, obs, ograf]) poll.end();
    },
  };
}
