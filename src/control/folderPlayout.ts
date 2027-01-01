// A FOLDER'S TAKE, OUT AND STEP, and how Out, All out and the session's end stop one still being
// sent (docs/CLIP_PLAYBACK_PLAN.md §6.6 and §20.1; production-page refactor spec §2, §4.2).
//
// Moved out of ProductionPage with its order, sentences and bookkeeping unchanged (production-page
// refactor, phase 10). What the folders remember lives in the session's `folders` part: where each
// One-by-one folder's step stands, why the last folder Take missed each cue, and which folders are
// still being sent. The runs themselves, each with its stop flag, are this module's: nothing draws
// them, and Out, All out and the session's end set the flag synchronously, so a run reads it between
// members and after every answer. A run stopped by Out or All out sends nothing more, and a member
// whose take lands after the stop is taken back off (cut after All out). A run stopped by the
// session's end sends nothing at all: what the server already accepted stands (§4.1 R3).
//
// The page's refs and callbacks, mapped:
//
//   folderRuns (a ref)            the runs here; `running(id)` and `stopAll(reason)`
//   folderSteps, takeMisses,      the `folders` part, written with one `session.apply` each
//   sendingFolders (page state)
//   clearMisses, noteStep         `clearMisses(ids)`, `noteStep(cue)`
//   hearCommand's misses fold     `settleMisses(settle)`: a failed send that landed after all
//   takeFolder, outFolder,        `take(folder)`, `out(folder)`, `step(folder)`, `off(cues)`
//   stepFolder, stepOff
//
// The verbs a folder sends with (`serverVerb`, `takeGraphic`, `takeCue`, `send`) and the live map
// (`liveCueOf`, `setLiveCue`, the session's `air` part as the page draws it) come in through
// `page`, read once at each press so a press sees the render it was made from, as the page's
// closures did. The clock comes in through `io`. Runtime imports carry `.ts` so
// Node resolves them (scripts/folder-playout.test.mjs); everything else is a type.

import type { PlayoutItem, ShowCue, ShowFolder } from '../model/shows';
import type { DockOutcome } from './dockPress';
import type { ControlSendItem } from './hostedControl';
import type { LiveCueMap, VerbSent } from './liveCue';
import type { OwedTakes } from './failedSends';
import type { FoldersPart, PlayoutSession } from './playoutSession';
import type { FolderRundown, GraphicMember, MemberResult, MemberTake, SequenceMember, ServerVerb, ServerVerbOutcome } from './serverPlayout';
import type { ServerOwnership, UnmarkedFile } from './serverState';
import type { OpenTake } from './serverTakesOut';
import type { Slot } from './playoutProtocol';
import { inOrder, ONLY_PRESSED_FOLDER, onlyPressed } from '../model/onlyPressed.ts';
import { folderMode } from '../model/showFolders.ts';
import { clearAllCueBatches, clearCueItems } from './cueItems.ts';
import { cueOnAir } from './folderAir.ts';
import { folderStep, type StepMember } from './folderStep.ts';
import { leftAlone, pressOuts, withLiveCue } from './liveCue.ts';
import { clockRank, runTogether, togetherNote, togetherPlan } from './serverPlayout.ts';
import { controlReadOnly, isControlCue, isGraphicCue, isServerCue } from '../model/controlCue.ts';
import { hasOscOut } from './oscSend.ts';
import { namesItem } from './serverState.ts';
import { storePart, type StorePart } from './storePart.ts';
import { buttonState, type ButtonFacts } from './buttonPress.ts';
import { leftOnNote } from './liveControls.ts';
import { notTakenNote } from './offOutputs.ts';
import { slotAddress } from './playoutSlots.ts';
import { ALL_FOLDERS, canWait, createEndsBook, newEnds, withEnds, type Ending, type FolderEnds } from './folderEnds.ts';

/** Why a run stopped: Out on its folder, All out (what lands after is cut), the session's end
 *  (nothing more is sent at all), or another page that took it off (#4862): nothing more is sent, and
 *  what was sent already is left to the server's order. */
export type StopReason = 'out' | 'all-out' | 'ended' | 'elsewhere';

/** How often a refused `stop` of an ending press is tried again, and how long the log has to say what
 *  overtook it each time (fix-4862.md F8). */
const ENDS_RETRIES = 2;
const ENDS_READ_MS = 1_500;
/** How long after one All out the next leaves out what the first sent for the waiting members (F9). */
const ALL_OUT_AGAIN_MS = 2_000;

interface Run {
  stop: null | StopReason;
  /** The number of the newest press that stopped it. */
  stoppedBy?: number;
  /** Per graphic, the Out that went behind what this run had out there as it was stopped: whether it landed. */
  behind?: Map<string, Promise<boolean>>;
  /** A Take of an All-together folder: what another page's Out can end. */
  together: boolean;
  /** With `elsewhere`: what ended it, when that was no other page's Out. */
  why?: string;
  /** The server cue whose Take it waits for, which it takes back off itself. */
  sending?: string;
  /** Ends each wait for a member's turn. */
  waits: Set<() => void>;
  /** What the Outs that stopped it came to, oldest first, by slot: the clip taken off, already gone, or why not. */
  outs: { at: string; came: 'off' | 'gone' | { failed: string } }[];
  /** The vMix players its accepted Takes went to; '' when the page no longer knows. */
  taken: string[];
  /** What else of it did not go off, said once already: the Out that waits for it says it again. */
  failed: string[];
  /** A Take of it broke off with no answer at all. */
  broke?: true;
  /** The run is over, its late Outs answered. */
  ended: Promise<void>;
}

type Sent = ({ ok: true } & VerbSent) | { ok: false; note: string; stale?: true };

/** What the module needs from the page while the page still owns it (the phase's temporary
 *  interface), as its latest render has it. */
export interface FolderPage {
  cues: readonly ShowCue[];
  /** The rundown's folders and their cues in rundown order. */
  folders: ReadonlyMap<string, ShowFolder>;
  members: ReadonlyMap<string, readonly ShowCue[]>;
  items: readonly PlayoutItem[];
  itemOf: (cue: ShowCue) => PlayoutItem | null;
  graphicOf: (cue: ShowCue) => string | null;
  /** Where each One-by-one folder's step stands, as this render drew it (the PREVIEW and NEXT
   *  marks read the same). */
  folderSteps: FoldersPart['folderSteps'];
  /** A One-by-one folder's cues as its step reads them. */
  stepMembers: (folderId: string) => StepMember[];
  folderName: (folder: ShowFolder) => string;
  /** Why a Take of this folder or cue would not go, or null (control/takeBlockers.ts). */
  takeBlocker: (target: ShowCue | ShowFolder) => string | null;
  /** Why a step's next cue would not go, or null. */
  stepBlocker: (cue: ShowCue) => string | null;
  /** Why the outputs cannot play a cue's graphic yet, asked of the server when this page believes so,
   *  or null (./offOutputs.ts, #4120). Absent: never asked. */
  offOutputs?: (cue: ShowCue) => Promise<string | null> | null;
  /** The rundown as an All-together plan reads it. */
  together: FolderRundown;
  /** The store's ownership part as it stands now. */
  ownership: () => ServerOwnership;
  liveCueOf: () => LiveCueMap;
  setLiveCue: (fold: (map: LiveCueMap) => LiveCueMap) => void;
  /** One verb on the playout server, reporting nothing; null when the cue has no item. */
  serverVerb: (cue: ShowCue, verb: ServerVerb, label: string, options?: { cut?: boolean; takenAt?: number; at?: Slot; late?: boolean }) => Promise<ServerVerbOutcome | null>;
  /** An Out on a graphic is a press on its live candidate's layer (control/selectionAir.ts
   *  `pressOuts`). */
  selectionAired?: (graphic: string, cueId: string, take: { status: 'none' }, moves: boolean) => { landed: () => void; undo: (failed?: { uncertain?: true; stale?: true }) => void };
  /** The Takes of a cue that may be on with no mark (./serverTakesOut.ts `open`). */
  openTakes: (cueId: string) => OpenTake[];
  /** The files on slots with no mark, as last read. */
  unmarked: () => readonly UnmarkedFile[];
  /** Where a server cue plays, by address: its folder's slot in a Play-through folder. */
  airsAt: (cue: ShowCue) => string | null;
  /** A graphic cue's Take, reporting nothing; null when its graphic is gone. `press`: the folder's own. */
  takeGraphic: (cue: ShowCue, label: string, press?: number) => Promise<MemberTake | null>;
  /** An OSC cue's one send (docs/work-specs/osc-control-cues D8); absent, OSC members are refused. */
  controlTake?: (cue: ShowCue) => Promise<MemberTake>;
  /** The cue as its Take sends it (./practiceCues.ts); absent, as it is. */
  asSent?: (cue: ShowCue) => ShowCue;
  /** An OSC cue's On Out message, sent once; absent, nothing is sent on Out. */
  controlOut?: (cue: ShowCue) => Promise<MemberTake>;
  /** A cue's own Take, as its TAKE button runs it; 'uncertain' when a server cue's may still air. */
  takeCue: (cue: ShowCue, press?: number) => Promise<'uncertain' | 'failed' | void>;
  /** The page's sender (`sendVerb`). */
  send: (batches: ControlSendItem[][], label: string) => Promise<Sent>;
  /** The same for the Outs of a One-by-one step that has a next cue: dropped when late and the server
   *  cannot be reached, as its Take is (#4830). Called at the press; what it returns sends them. */
  stepOuts: () => FolderPage['send'];
  /** ./graphicVerbs.ts `pressed` and `outOf`: a cue's Take that still waits is not sent after a later Out. */
  pressed?: () => number;
  /** The live marker as the session holds it now. After a wait the page may not have drawn the answer yet. */
  liveCueNow?: () => LiveCueMap;
  /** ./graphicVerbs.ts, under the same names: whether a graphic was taken here after that press (fix-4934.md), how an
   *  Out reaches one with a press not answered, and what stands there then (fix-5274.md). */
  takenAfter?: (graphic: string, press: number) => boolean | Promise<boolean>;
  outOver?: (graphic: string, cueIds: ReadonlySet<string>) => 'behind' | 'wait' | null;
  answered?: (graphic: string, press: number) => Promise<'here' | 'elsewhere' | null>;
  inOrder?: () => boolean;
  outOf?: (cueIds: readonly string[], press?: number) => void;
  /** Whether a late Out for one cue goes (./graphicVerbs.ts). */
  judgeOut: (graphic: string, cueId: string) => Promise<{ goes: boolean; up?: string; later?: true }>;
  /** Up on air as the next press meets it, this page's own presses still out included. */
  isUp: (graphic: string) => boolean;
  /** The cue a graphic holds once this page's presses out there land (./graphicVerbs.ts). */
  onLayer: (graphic: string) => string | null;
  /** The Takes that may be on air with no mark, by graphic, with their cue (./failedSends.ts). */
  owedTakes: () => Readonly<OwedTakes>;
  /** Only where other pages can be open, a published production: what an Out needs to end the folder
   *  on them too (./folderEnds.ts). */
  others?: {
    /** The graphics an Out may use, the scenes' graphics left out. */
    graphics: readonly string[];
    /** Read the log's tail now. */
    readLog: () => void;
    /** How many sends of this page touched a graphic. */
    sendsOf: (graphic: string) => number;
  };
  /** Save the draft and close the history group: started once a folder's Take or step has sent,
   *  never awaited before it (live-publishing W1; the members' values come from memory). */
  flush: () => Promise<void>;
  /** `of`: the id of the folder or cue a refused Take was for. */
  note: (text: string, of?: string) => void;
  /** Say `text` only where `shown` still stands: a later press's own note is never covered. */
  noteOver: (shown: string, text: string) => void;
  /** An All-together Take where every cue went: its line, and the cues it says are on air (./folderLine.ts). */
  noteUp?: (text: string, cues: readonly ShowCue[]) => void;
}

/** How a One-by-one step sends its Outs, and the cue they make way for. */
interface StepOuts {
  next: ShowCue;
  send: FolderPage['send'];
}

export interface FolderPlayoutIo {
  /** The clock a server take is stamped with (`performance.now`). */
  now: () => number;
  /** The wall clock (ms), which a sleeping computer does not stop. Absent: `Date.now()`. */
  wall?: () => number;
  /** One call after `ms` on a timer a hidden tab does not starve; returns the cancel. Absent: a page
   *  timer. */
  later?: (ms: number, run: () => void) => () => void;
  /** Where a One-by-one folder's step is kept for this tab when the folder holds an OSC cue
   *  (docs/work-specs/osc-control-cues/spec.md D8). An OSC cue is
   *  never on air, so after a reload the air cannot say a step passed it, and the next press would
   *  send it again. Absent: not kept. */
  oscSteps?: { load: () => Record<string, string>; save: (steps: Record<string, string>) => void };
  /** Which OSC cues each folder sent a Take for and owes an On Out message, kept for this tab so
   *  an Out after a reload still sends it. Absent: kept in memory only. */
  oscSent?: { load: () => Record<string, string[]>; save: (sent: Record<string, string[]>) => void };
}

/** The Out that a cue's own dashboard button offers now (docs/work-specs/dashboard-pages/folder-rules.md F6). */
export interface OwnOut {
  cue: ShowCue;
  /** The place it takes a file with no name off, by address (./serverMember.ts `nameless`). */
  at?: string;
  send: () => Promise<DockOutcome>;
}

/** The Outs that a folder's cues offer on their own buttons at a press, each with the verb that sends it. */
export const ownOuts = (members: readonly ShowCue[], io: {
  facts: (cueId: string) => ButtonFacts;
  server: (cue: ShowCue) => Promise<DockOutcome>;
  graphic: (cue: ShowCue) => Promise<DockOutcome>;
}): OwnOut[] => members.flatMap((cue) => {
  const facts = io.facts(cue.id);
  // A device's Out message is the folder's to send.
  if (facts.kind === 'device' || buttonState(facts).offer !== 'out') return [];
  return facts.kind === 'server' ? [{ cue, at: facts.nameless, send: () => io.server(cue) }] : [{ cue, send: () => io.graphic(cue) }];
});

export interface FolderPlayout {
  /** Take a Play-through or All-together folder. What it came to is said already; `ok`: every cue went. */
  take: (folder: ShowFolder) => Promise<DockOutcome>;
  /** Take all of a folder off, each server cue with its own fade out and its graphics together. `own`: its
   *  cues' own Outs, of which the ones this Out would leave out are sent with it. */
  out: (folder: ShowFolder, own?: readonly OwnOut[]) => Promise<DockOutcome>;
  /** One press on a One-by-one folder. */
  step: (folder: ShowFolder) => Promise<void>;
  /** Take cues off for a step; false, with the note said, when one did not go off. */
  off: (cues: readonly ShowCue[]) => Promise<boolean>;
  /** Stop every folder still being sent. All out also sends every One-by-one folder to the top,
   *  and every folder's owed On Out messages; it answers their failures' sentences. */
  /** `keep`: folders whose One-by-one step All out leaves where it is, the production's OBS
   *  scenes (obs-scenes OS1b C9). Their runs still stop. */
  stopAll: (reason: 'all-out' | 'ended', keep?: ReadonlySet<string>) => Promise<string[]>;
  /** What All out writes to end the folders of every page (fix-4862.md F2, F3): the graphics that are
   *  to go off beside those it clears, and the message its rows carry. Null when no folder can have a
   *  member waiting, or nothing is published. */
  endAll: (clears: readonly string[]) => Ending | null;
  /** Rows heard on the log or its fast road, before they are applied: an Out or All out of another
   *  page ends the runs it names. */
  hear: (items: readonly { graphic: string; msg: unknown }[], own: (msg: unknown) => boolean) => void;
  /** End every All-together run that still has members to send, quietly: another page's All out, an
   *  agent's, or this page reading the production anew, where it could have missed one. */
  endWaiting: (why?: string) => void;
  /** The ending presses a Take sent now names. */
  seenEnds: () => readonly string[];
  /** A folder's Take or step is still being sent. */
  running: (folderId: string) => boolean;
  /** The cues whose On Out is on its way: no longer owed, and not all sent yet. */
  outsUnderWay: () => ReadonlySet<string>;
  /** Forget why these cues' last folder Take missed them: they were taken since, or taken off. */
  clearMisses: (ids: readonly string[]) => void;
  /** A cue of a One-by-one folder went on air, by whatever route: the folder's step stands on it. */
  noteStep: (cue: ShowCue) => void;
  /** An OSC cue whose Take may have left: a One-by-one folder member's On Out is owed by its
   *  folder, any other's by the cue itself, sent at its own Out or at All out. `since` is
   *  `allOuts()` read at the press: when an All out came while the Take was on its way, the cue's
   *  own On Out goes now, as a folder's does. */
  oweOut: (cue: ShowCue, since?: number) => void;
  /** How many All outs (and session ends) this session has had: a press reads it as it starts. */
  allOuts: () => number;
  /** Out on one OSC cue: send the On Out message it owes; the sentence to say, or null when it
   *  owed none. */
  outCue: (cue: ShowCue) => Promise<{ ok: boolean; note: string } | null>;
  /** The same for a cue's dashboard button, also when a folder owes the message: only this cue's. */
  outOwed: (cue: ShowCue) => Promise<{ ok: boolean; note: string } | null>;
  /** The OSC cues whose On Out message is owed: true for one that owes it itself (Out on the cue
   *  sends it), false for one a folder owes. */
  owedOuts: StorePart<ReadonlyMap<string, boolean>>;
  /** The folder still owes On Out messages, so its Out has something to send even with nothing of
   *  it on air (an OSC-only folder whose Take has ended). Asked by the folder's own debt, never by
   *  its members, since a debt stays with the folder that sent it. Read it on an `owedOuts` change. */
  owesOut: (folderId: string) => boolean;
  /** After a reload, put back the One-by-one steps this tab kept for folders holding an OSC cue (`io.oscSteps`). */
  restoreOscSteps: () => void;
  /** A failed send landed after all: each member's failure it settled is no miss any more.
   *  `settle` answers null for a sentence it settled (./failedSends.ts `heard`). */
  settleMisses: (settle: (shown: string) => string | null) => void;
}

/** A FOLDER'S TAKES IN DOUBT (#5078): its graphic cues whose own Take is the newest one owed of their
 *  graphic, so it may be on air with no mark. `off`: nothing else is known there, so the folder's Out
 *  takes it off. `left`: a cue outside the folder is on the graphic, so it is left alone, and named unless it
 *  surely never landed. */
export function takesInDoubt(
  members: readonly ShowCue[],
  graphicOf: (cue: ShowCue) => string | null,
  owed: Readonly<OwedTakes>,
  onLayer: (graphic: string) => string | null,
  marked: LiveCueMap,
): { off: { cue: ShowCue; graphic: string }[]; left: { cue: ShowCue; graphic: string; other: string }[] } {
  const off = [];
  const left = [];
  for (const cue of members) {
    const graphic = isGraphicCue(cue) ? graphicOf(cue) : null;
    const take = graphic ? owed[graphic] : undefined;
    if (!graphic || take?.cue !== cue.id) continue;
    const other = onLayer(graphic);
    if (other && !members.some((m) => m.id === other)) {
      if (!take.refused) left.push({ cue, graphic, other });
    }
    // A marked cue of the folder goes off by its mark, and the graphic with it.
    else if (!marked[graphic]) off.push({ cue, graphic });
  }
  return { off, left };
}

/** The key an OSC cue taken on its own owes its On Out under, beside the folders' ids. */
const ownKey = (cueId: string) => `cue:${cueId}`;

/** Nothing more to say of a press: it was overtaken, or the page is gone. */
const SILENT: DockOutcome = { ok: false, note: '' };
const CANNOT_TAKE = 'Take was not sent: this page cannot send now.';

/** Move the `folders` part. */
function writeFolders(session: PlayoutSession, fold: (folders: FoldersPart) => FoldersPart) {
  session.apply((parts) => ({ ...parts, folders: fold(parts.folders) }));
}

export function createFolderPlayout(session: PlayoutSession, io: FolderPlayoutIo, page: () => FolderPage): FolderPlayout {
  const runs = new Map<string, Run>();
  const endsBook = createEndsBook();
  const later = (ms: number, run: () => void): (() => void) => {
    // The page's timer is exact while the tab is seen; the other one cannot be starved.
    const timer = setTimeout(run, ms);
    const cancel = io.later?.(ms, run);
    return () => {
      clearTimeout(timer);
      cancel?.();
    };
  };
  const stopRun = (run: Run, reason: StopReason) => {
    run.stop = reason;
    for (const end of [...run.waits]) end();
  };
  const waitIn = (run: Run) => (ms: number) =>
    new Promise<void>((resolve) => {
      let cancel = () => {};
      const end = () => {
        cancel();
        run.waits.delete(end);
        resolve();
      };
      if (run.stop) return resolve();
      run.waits.add(end);
      cancel = later(ms, end);
    });
  /** Move one field of the part; a fold that answers the same object writes nothing. */
  const field = <K extends 'folderSteps' | 'takeMisses'>(key: K) => (fold: (m: FoldersPart[K]) => FoldersPart[K]) =>
    writeFolders(session, (f) => {
      const next = fold(f[key]);
      return next === f[key] ? f : { ...f, [key]: next };
    });
  const writeSteps = field('folderSteps');
  /** A folder holding an OSC cue: its step is kept for the tab, wherever it stands, since the air
   *  cannot say a step passed an OSC cue. */
  const holdsOsc = (folderId: string, cues: readonly ShowCue[]) => cues.some((c) => c.folderId === folderId && isControlCue(c));
  /** Keep the steps of folders that hold an OSC cue for this tab, every time the steps move. */
  const keepOscSteps = () => {
    if (!io.oscSteps) return;
    const cues = page().cues;
    const kept = Object.fromEntries(Object.entries(session.folders.get().folderSteps)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && holdsOsc(entry[0], cues)));
    io.oscSteps.save(kept);
  };
  const steps = (fold: (m: FoldersPart['folderSteps']) => FoldersPart['folderSteps']) => {
    writeSteps(fold);
    keepOscSteps();
  };
  const misses = field('takeMisses');

  // ON OUT MESSAGES. An OSC cue a folder sent is owed its On Out message when that folder goes out:
  // Out, All out, or a One-by-one folder's last press. An OSC cue taken on its own owes it to
  // itself, under its own key (`ownKey`), sent at Out on that cue or at All out (owner request of
  // 2026-11-23: one cue holds the lights' go and their return). Only a cue whose Take message was
  // sent is owed one, each is sent once, and a cue owes it once: a folder's debt replaces the
  // cue's own, and a cue its folder already owes for takes on none of its own.
  const owed: Record<string, string[]> = { ...(io.oscSent?.load() ?? {}) };
  /** Each owed cue: true when it owes its On Out itself, false when a folder owes it. */
  const owedNow = () => new Map(Object.entries(owed).flatMap(([key, ids]) => ids.map((id) => [id, key === ownKey(id)] as const)));
  const owedOuts = storePart<ReadonlyMap<string, boolean>>(owedNow());
  const keepOwed = () => {
    io.oscSent?.save(Object.fromEntries(Object.entries(owed).filter(([, ids]) => ids.length)));
    owedOuts.set(owedNow());
  };
  const hasOut = (cue: ShowCue) => hasOscOut(page().asSent?.(cue) ?? cue);
  const owe = (key: string, cue: ShowCue) => {
    if (!hasOut(cue)) return;
    const own = ownKey(cue.id);
    if (key === own && Object.entries(owed).some(([k, ids]) => k !== own && ids.includes(cue.id))) return;
    if (key !== own) delete owed[own];
    const ids = owed[key] ?? [];
    if (!ids.includes(cue.id)) owed[key] = [...ids, cue.id];
    keepOwed();
  };
  /** The cues whose On Out is being sent, or comes after one that is. */
  const underWay = new Set<ReadonlySet<string>>();
  /** Send what a folder owes, in the order its cues were sent; the failures' sentences, and every
   *  sentence into `said` when given. */
  const sendOuts = async (p: FolderPage, folderId: string, said?: string[], only?: string): Promise<string[]> => {
    const all = owed[folderId] ?? [];
    const ids = only === undefined ? all : all.filter((id) => id === only);
    if (!ids.length) return [];
    if (ids.length === all.length) delete owed[folderId];
    else owed[folderId] = all.filter((id) => id !== only);
    keepOwed();
    const failed: string[] = [];
    const waiting = new Set(ids);
    underWay.add(waiting);
    try {
      for (const id of ids) {
        const cue = p.cues.find((c) => c.id === id);
        // A cue locked again since (a teammate's undo of its test) is asked too: its refusal is the note.
        if (!cue || !(hasOut(cue) || controlReadOnly(cue)) || !p.controlOut || !session.alive()) continue;
        const r = await p.controlOut(cue);
        waiting.delete(id);
        said?.push(r.note);
        if (r.ok) continue;
        failed.push(r.note);
        // It surely did nothing, so the device still waits for it: Out can be pressed again.
        if (!r.uncertain) owe(folderId, cue);
      }
    } finally {
      underWay.delete(waiting);
    }
    return failed;
  };

  /** A Play-through folder's miss is the whole folder's, kept on its first cue: any cue of it ends it. */
  const clearMisses = (cueIds: readonly string[]) => {
    const p = page();
    const whole = [...p.folders.values()].filter((f) => folderMode(f) === 'through').flatMap((f) => {
      const members = (p.members.get(f.id) ?? []).map((c) => c.id);
      return members.some((id) => cueIds.includes(id)) ? members : [];
    });
    const ids = [...cueIds, ...whole];
    misses((m) => (ids.some((id) => id in m) ? Object.fromEntries(Object.entries(m).filter(([id]) => !ids.includes(id))) : m));
  };

  /** After a reload: a folder holding an OSC cue stands where its step stood, unless this page
   *  already moved it. */
  const restoreOscSteps = () => {
    const kept = io.oscSteps?.load() ?? {};
    const cues = page().cues;
    writeSteps((m) => {
      const back = Object.entries(kept).filter(([folderId, cueId]) => !(folderId in m) && holdsOsc(folderId, cues) && cues.some((c) => c.id === cueId && c.folderId === folderId));
      return back.length ? { ...m, ...Object.fromEntries(back) } : m;
    });
  };

  const noteStep = (cue: ShowCue) => {
    const folder = cue.folderId ? page().folders.get(cue.folderId) : undefined;
    if (!folder || folderMode(folder) !== 'manual') return;
    // A cue outside the folder's order moves its step nowhere (model/onlyPressed.ts).
    if (!onlyPressed(cue)) steps((m) => (m[folder.id] === cue.id ? m : { ...m, [folder.id]: cue.id }));
    if (isControlCue(cue)) owe(folder.id, cue);
  };
  /** Bumped by every All out and the session's end, so a Take that was on its way can tell. */
  let stops = 0;
  const oweOut = (cue: ShowCue, since?: number) => {
    if (!isControlCue(cue)) return;
    const folder = cue.folderId ? page().folders.get(cue.folderId) : undefined;
    // A One-by-one member's late Take is its folder's step to settle (`step` sends what it owes).
    if (folder && folderMode(folder) === 'manual') return owe(folder.id, cue);
    if (since === undefined || since === stops) return owe(ownKey(cue.id), cue);
    // All out came while this Take was on its way and found nothing owed: its On Out goes now.
    const p = page();
    if (!hasOut(cue) || !p.controlOut || !session.alive()) return;
    void p.controlOut(cue).then((r) => {
      if (r.ok) return;
      p.note(r.note);
      if (!r.uncertain) owe(ownKey(cue.id), cue);
    });
  };
  const outCue = async (cue: ShowCue): Promise<{ ok: boolean; note: string } | null> => {
    if (!owed[ownKey(cue.id)]?.length) return null;
    const said: string[] = [];
    const failed = await sendOuts(page(), ownKey(cue.id), said);
    return { ok: failed.length === 0, note: said.join(' ') };
  };
  const outOwed = async (cue: ShowCue): Promise<{ ok: boolean; note: string } | null> => {
    const by = Object.keys(owed).find((key) => owed[key].includes(cue.id));
    if (by === undefined) return null;
    const said: string[] = [];
    const failed = await sendOuts(page(), by, said, cue.id);
    return { ok: failed.length === 0, note: said.join(' ') };
  };

  /** Whether a cue is on air now, from the store as it stands and liveCue as last set. */
  const onAirNow = (p: FolderPage, cue: ShowCue) => cueOnAir(cue, { items: p.items, ownership: p.ownership(), liveCue: p.liveCueOf(), graphicName: p.graphicOf });

  /** The same after a wait, whether or not the page has drawn the answer. */
  const onAirSince = (p: FolderPage, cue: ShowCue) => (isGraphicCue(cue) && p.liveCueNow ? p.liveCueNow()[p.graphicOf(cue) ?? ''] === cue.id : onAirNow(p, cue));

  /** W1: a folder's Take or step reads its members' values from memory and saves the draft once
   *  its sends are done, whatever they came to; a save that fails never holds or aborts them. */
  const savedAfter = async (p: FolderPage, run: Promise<void>) => {
    try {
      await run;
    } finally {
      void p.flush().catch(() => undefined);
    }
  };

  /** Run a folder's Take once at a time, and let Out and All out stop it. Nothing runs once the
   *  session has ended. */
  const forgetRun = (folderId: string, run: Run) => {
    // Another page's Out let the folder go already, and a new Take may hold it.
    if (runs.get(folderId) !== run) return;
    runs.delete(folderId);
    writeFolders(session, (f) => {
      const sending = new Set(f.sending);
      sending.delete(folderId);
      return { ...f, sending };
    });
  };
  const runFolder = async (folderId: string, work: (run: Run) => Promise<void>, together = false) => {
    if (!session.alive()) return;
    let end = () => {};
    const run: Run = { together, waits: new Set(), stop: null, outs: [], taken: [], failed: [], ended: new Promise((resolve) => { end = resolve; }) };
    runs.set(folderId, run);
    writeFolders(session, (f) => ({ ...f, sending: new Set(f.sending).add(folderId) }));
    try {
      await work(run);
    } catch (failure) {
      run.broke = true;
      throw failure;
    } finally {
      forgetRun(folderId, run);
      end();
    }
  };

  const owned = async <T>(run: Run, cue: ShowCue, take: () => Promise<T>): Promise<T> => {
    run.sending = cue.id;
    try {
      return await take();
    } finally {
      delete run.sending;
    }
  };

  /** Where a cue's item is on air now, before its Out lets it go. */
  const heldAt = (p: FolderPage, itemId: string) => {
    const live = p.ownership().onAir[itemId];
    return live ? slotAddress(live.slot) : '';
  };

  /** Say what of a run did not go off, and keep it for the Out that waits for the run. */
  const stayed = (p: FolderPage, run: Run, note: string) => {
    run.failed.push(note);
    p.note(note);
  };

  /** The members' files that play where no cue is marked, by slot: they may be another person's, so
   *  they are said and not stopped (fix-4919.md M4). */
  const stillOn = (p: FolderPage, members: readonly ShowCue[]): Map<string, ShowCue> => {
    const found = new Map<string, ShowCue>();
    for (const { at, file, stoppedCue } of p.unmarked()) {
      const run = !!stoppedCue && members.some((c) => c.id === stoppedCue);
      const cue = members.find((c) => {
        const item = p.itemOf(c);
        return item?.adapter === 'casparcg' && (run || p.airsAt(c) === at) && namesItem(item.name, file);
      });
      if (cue) found.set(at, cue);
    }
    return found;
  };

  const mayBeOn = (at: string) => `It may still be on ${at || 'its vMix player'}.`;
  const onVmix = (p: FolderPage, cue: ShowCue) => p.itemOf(cue)?.adapter === 'vmix';
  /** Keep where a vMix Take of a run went up. */
  const wentUp = (run: Run, took: ServerVerbOutcome) => {
    const up = took.ok && took.accepted.find((a) => a.verb === 'take');
    if (up && up.slot.adapter === 'vmix') run.taken.push(slotAddress(up.slot));
  };

  /** Take back off a member whose take landed after Out or All out stopped its folder's Take. After
   *  the session's end nothing is sent: what the server accepted stands. `at`: where a Take that may
   *  still air was sent, since the page knows nothing of it up there. */
  const offLate = async (p: FolderPage, m: SequenceMember | GraphicMember, run: Run, at?: Slot) => {
    if (run.stop === 'ended' || run.stop === 'elsewhere' || !session.alive()) return;
    const cut = run.stop === 'all-out';
    if ('item' in m) {
      const where = at ? slotAddress(at) : heldAt(p, m.item.id);
      const off = await p.serverVerb(m.cue, 'out', cut ? 'All out' : 'Out', { late: true, ...(cut ? { cut: true } : {}), ...(at ? { at } : {}) });
      // The Out or All out that stopped the Take may have taken this off already, or said why not:
      // that stands, and this second one adds nothing (#4692).
      if (where && !cut) run.outs.push({ at: where, came: !off ? { failed: mayBeOn(where) } : off.ok ? 'off' : off.unheld ? 'gone' : { failed: off.note } });
      if (off && !off.ok && !off.unheld) {
        if (where && !cut) p.note(off.note);
        else stayed(p, run, off.note);
      }
      return;
    }
    // The Out that stopped the run went behind this Take already (fix-5274.md C4).
    if (p.inOrder?.() && (await run.behind?.get(m.graphic))) return;
    // Its cue was taken again since: that press answers for itself (fix-4934.md F3).
    const holds = () => p.onLayer(m.graphic) === m.cue.id;
    const since = async () => run.stoppedBy !== undefined && holds() && !!(await p.takenAfter?.(m.graphic, run.stoppedBy)) && holds();
    if (await since()) return;
    const held = holds();
    // Another cue took the graphic meanwhile: it stays.
    const { goes, up, later } = await p.judgeOut(m.graphic, m.cue.id);
    if (!goes && up) stayed(p, run, leftOnNote(m.cue.label, m.graphic, p.cues.find((c) => c.id === up)?.label, later));
    // Another cue's Take was refused meanwhile, so this cue has the graphic again: asked now.
    if (!goes || (!held && (await since())) || !session.alive()) return;
    const settle = p.selectionAired ? pressOuts(p.selectionAired, [m.graphic]) : null;
    const sent = await p.send([clearCueItems(m.graphic)], 'Out');
    settle?.(sent);
    if (!sent.ok) stayed(p, run, sent.note);
    else if (!leftAlone(sent).includes(m.graphic)) p.setLiveCue((lc) => withLiveCue(lc, m.graphic, null));
  };

  const take = async (folder: ShowFolder): Promise<DockOutcome> => {
    const p = page();
    const members = inOrder(p.members.get(folder.id) ?? []);
    const blocked = p.takeBlocker(folder);
    let came = SILENT;
    const say = (note: string, ok = false) => {
      came = { ok, note };
      p.note(note, folder.id);
    };
    if (blocked) {
      say(`Take was not sent: ${blocked}`);
      return came;
    }
    if (runs.has(folder.id)) return came;
    const press = p.pressed?.();
    await savedAfter(p, runFolder(folder.id, async (run) => {
      clearMisses(members.map((c) => c.id));
      if (folderMode(folder) === 'through') {
        const outcome = await owned(run, members[0], () => p.serverVerb(members[0], 'take', `Take of ${p.folderName(folder)}`));
        if (!outcome) {
          came = { ok: false, note: CANNOT_TAKE };
          return;
        }
        wentUp(run, outcome);
        if (run.stop) {
          // Out came while the Take was on its way: what it put up goes back off. A Take the server
          // did not answer in time may still air (#2811): its Out goes too, and the server runs it
          // after the Take, so the clip leaves once it is up.
          if (outcome.ok) for (const m of members) if (onAirNow(p, m)) await offLate(p, { cue: m, item: p.itemOf(m)! }, run);
          if (outcome.uncertain) await offLate(p, { cue: members[0], item: p.itemOf(members[0])! }, run, outcome.sentTo);
          return;
        }
        // None of it plays, so its row says so (folder-rules.md F3).
        if (!outcome.ok && !outcome.uncertain) misses((m) => ({ ...m, [members[0].id]: outcome.note }));
        p.note(outcome.note);
        came = { ok: outcome.ok, note: outcome.note };
        return;
      }
      const plan = togetherPlan(members, p.together);
      if (!plan.ok) {
        say(`Take was not sent: ${plan.reason}`);
        return;
      }
      // The clock follows the longest file that ends: each take is stamped by its rank.
      const t0 = io.now();
      const rank = clockRank(plan.server);
      const results: MemberResult[] = await runTogether(plan, {
        server: async (m) => {
          const took = await owned(run, m.cue, () => p.serverVerb(m.cue, 'take', `Take of ${m.cue.label}`, { takenAt: t0 + (rank.get(m.cue.id) ?? 0) }));
          if (took) wentUp(run, took);
          return took ?? { ok: false, note: `${m.cue.label} plays a file this production no longer lists.` };
        },
        graphic: async (g) => (await p.takeGraphic(g.cue, `Take of ${g.cue.label}`, press)) ?? { ok: false, note: `${g.cue.label} points at a graphic this production no longer has.` },
        ...(p.controlTake ? {
          control: async (c: { cue: ShowCue }) => {
            const r = await p.controlTake!(c.cue);
            if (!r.ok && !r.uncertain) return r;
            // Out came while this message was on its way: the folder already sent what it owed, so
            // this cue's On Out goes now. After the session's end nothing more is sent.
            if (run.stop === 'out' || run.stop === 'all-out') {
              if (hasOut(c.cue) && p.controlOut && session.alive()) {
                const back = await p.controlOut(c.cue);
                if (!back.ok) stayed(p, run, back.note);
                if (!back.ok && !back.uncertain) owe(folder.id, c.cue);
              }
            } else owe(folder.id, c.cue);
            return r;
          },
        } : {}),
        off: (m, at) => offLate(p, m, run, at),
        stopped: () => run.stop !== null,
        wait: waitIn(run),
        ...(io.wall ? { wall: io.wall } : {}),
      });
      if (run.stop === 'elsewhere') {
        const unsent = results.filter((r) => !r.sent).map((r) => r.label);
        if (unsent.length && session.alive()) say(`${p.folderName(folder)}: ${run.why ?? 'another screen took it off'}, so ${unsent.join(', ')} ${unsent.length === 1 ? 'was' : 'were'} not sent.`);
      }
      if (run.stop) return;
      // A member that a later press took the place of has nothing to say.
      const told = results.filter((r) => !r.replaced);
      misses((m) => ({ ...m, ...Object.fromEntries(told.filter((r) => !r.ok).map((r) => [r.cueId, r.note])) }));
      if (!told.length) return;
      const line = togetherNote(p.folderName(folder), told);
      came = { ok: told.every((r) => r.ok), note: line };
      const up = new Set(told.filter((r) => !r.control).map((r) => r.cueId));
      // A line that says what went wrong stays until the next one.
      if (up.size && p.noteUp && told.every((r) => r.ok && (r.unconfirmed || r.note.startsWith('✓')))) p.noteUp(line, members.filter((c) => up.has(c.id)));
      else p.note(line);
    }, folderMode(folder) === 'together'));
    return came;
  };

  /** One graphic's `stop` of an ending press (fix-4862.md F8), tried again when another screen changed
   *  the graphic unseen: what of the old run aired there goes off, a newer Take or another cue stays.
   *  `note` when it was not settled. */
  const endOn = async (p: FolderPage, others: NonNullable<FolderPage['others']>, graphic: string, ends: FolderEnds, members: ReadonlySet<string>): Promise<{ landed: boolean; note?: string }> => {
    for (let tries = 0; ; tries += 1) {
      const rows = endsBook.rowsOf(graphic);
      const settle = p.selectionAired ? pressOuts(p.selectionAired, [graphic]) : null;
      const sending = p.send(withEnds([clearCueItems(graphic).map((item) => (item.msg.t === 'stop' ? { ...item, msg: { ...item.msg, sound: false as const } } : item))], ends), 'Out');
      const mine = others.sendsOf(graphic);
      const sent = await sending;
      settle?.(sent);
      if (sent.ok) {
        if (!leftAlone(sent).includes(graphic)) p.setLiveCue((lc) => withLiveCue(lc, graphic, null));
        return { landed: true };
      }
      if (!sent.stale || tries === ENDS_RETRIES || !session.alive()) return { landed: false, note: sent.note };
      others.readLog();
      for (const until = io.now() + ENDS_READ_MS; endsBook.rowsOf(graphic) === rows && io.now() < until; ) await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
      // This page pressed it again meanwhile, a Take after this Out was heard holds it, or another cue does.
      const up = page().liveCueOf()[graphic];
      if (others.sendsOf(graphic) !== mine || endsBook.takenAfter(graphic, ends) || (up && !members.has(up))) return { landed: false };
    }
  };

  /** Tell the other pages that the folder is over, at the press: the graphics it may still send go
   *  off too, but for those in doubt, which the Out sends itself. Answers what did not work. */
  const endElsewhere = async (p: FolderPage, folder: ShowFolder, ends: FolderEnds, inDoubt: ReadonlySet<string>): Promise<string[]> => {
    const others = p.others!;
    const members = p.members.get(folder.id) ?? [];
    const ids = new Set(members.map((c) => c.id));
    const idle: FolderEnds = { ...ends, idle: true };
    const waiting = [...new Set(members.filter(isGraphicCue).map(p.graphicOf).filter((g): g is string => !!g))].filter((g) => others.graphics.includes(g) && !p.isUp(g) && !inDoubt.has(g));
    const spare = others.graphics.find((g) => !waiting.includes(g) && !p.isUp(g) && !inDoubt.has(g));
    const first = waiting.length ? waiting : spare ? [spare] : [];
    const done = await Promise.all(first.map((g) => endOn(p, others, g, idle, ids)));
    const notes = done.flatMap((d) => d.note ?? []);
    // Every one of them was refused and left alone: the message still has to go out.
    if (spare && waiting.length && !done.some((d) => d.landed)) await endOn(p, others, spare, idle, new Set());
    return notes;
  };

  const endWaiting = (why?: string, of: string = ALL_FOLDERS) => {
    for (const [folderId, run] of [...runs]) {
      if (!run.together || run.stop || (of !== ALL_FOLDERS && of !== folderId)) continue;
      if (why) run.why = why;
      stopRun(run, 'elsewhere');
      forgetRun(folderId, run);
    }
  };

  let lastEndAll = -Infinity;
  const hear: FolderPlayout['hear'] = (items, own) => {
    // A Take since All out may have learnt the revisions that press left behind.
    if (items.some(({ msg }) => { const m = msg as { t?: unknown; cue?: unknown }; return m.t === 'cue' && !!m.cue; })) lastEndAll = -Infinity;
    for (const ends of endsBook.hear(items, own)) endWaiting(undefined, ends.of);
  };

  const endAll: FolderPlayout['endAll'] = (clears) => {
    const p = page();
    if (!p.others) return null;
    const waiting = [...p.folders.values()].filter((f) => canWait(f, p.members.get(f.id) ?? []));
    if (!waiting.length) return null;
    const mine = new Set(waiting.flatMap((f) => (p.members.get(f.id) ?? []).filter(isGraphicCue).map(p.graphicOf)));
    const free = p.others.graphics.filter((g) => !clears.includes(g));
    // All out pressed again at once, no Take heard between: those graphics are refused to an old run
    // already, and the rows would spend the server's burst allowance that the next Take needs.
    const again = io.now() - lastEndAll < ALL_OUT_AGAIN_MS;
    if (!again) lastEndAll = io.now();
    const graphics = again ? [] : free.filter((g) => mine.has(g));
    if (!graphics.length && !clears.length) graphics.push(...free.slice(0, 1));
    const ends = newEnds(ALL_FOLDERS);
    endsBook.made(ends);
    return { graphics, ends, missed: () => { lastEndAll = -Infinity; } };
  };

  /** Take these graphic cues' graphics off together, as one Out. The failure's sentence, or null.
   *  `step`: how a step sends them, and the cue they make way for. */
  const graphicsOff = async (p: FolderPage, graphicCues: readonly ShowCue[], step?: StepOuts, ends: FolderEnds | null = null): Promise<string | null> => {
    const graphics = [...new Set(graphicCues.map(p.graphicOf).filter((g): g is string => !!g))];
    if (!graphics.length) return null;
    const settle = p.selectionAired ? pressOuts(p.selectionAired, graphics) : null;
    const sent = await (step ? step.send(clearAllCueBatches(graphics), `The step to ${step.next.label}`) : p.send(withEnds(clearAllCueBatches(graphics), ends), 'Out'));
    settle?.(sent);
    if (!sent.ok) return sent.note;
    const off = graphics.filter((g) => !leftAlone(sent).includes(g));
    p.setLiveCue((m) => off.reduce((acc, g) => withLiveCue(acc, g, null), m));
    return null;
  };

  /** The late Outs of a press, which leave out a graphic taken since it (fix-4934.md F2, F4): one that waits for
   *  that Take's answer goes on its own, if its cue is still up then and `still` holds. The failures' sentences. */
  const lateOff = async (p: FolderPage, cues: readonly ShowCue[], press: number | undefined, step?: StepOuts, ends: FolderEnds | null = null, still = () => true): Promise<string[]> => {
    const free: ShowCue[] = [];
    const waits = new Map<string, { taken: Promise<boolean>; cues: ShowCue[] }>();
    for (const cue of cues) {
      const graphic = p.graphicOf(cue);
      if (!graphic) continue;
      const waiting = waits.get(graphic);
      const taken = waiting || press === undefined ? false : (p.takenAfter?.(graphic, press) ?? false);
      if (waiting) waiting.cues.push(cue);
      else if (taken instanceof Promise) waits.set(graphic, { taken, cues: [cue] });
      else if (!taken) free.push(cue);
    }
    const failed = await Promise.all([
      graphicsOff(p, free, step, ends),
      ...[...waits.values()].map(async (w) => ((await w.taken) || !still() ? null : graphicsOff(p, w.cues.filter((c) => onAirSince(p, c)), step, ends))),
    ]);
    return failed.filter((note): note is string => note !== null);
  };

  /** The newest Out of each folder. `cut`: All out was pressed since and took that folder off too, so not an
   *  OBS scene that it leaves on. */
  const lastOut = new Map<string, { cut?: true }>();
  const out = async (folder: ShowFolder, own: readonly OwnOut[] = []): Promise<DockOutcome> => {
    const p = page();
    const run = runs.get(folder.id);
    const press = p.pressed?.();
    if (run && !run.stop) stopRun(run, 'out');
    if (run) run.stoppedBy = press;
    p.outOf?.((p.members.get(folder.id) ?? []).map((c) => c.id), press);
    const ends = p.others && canWait(folder, p.members.get(folder.id) ?? []) ? newEnds(folder.id) : null;
    if (ends) endsBook.made(ends);
    const mine: { cut?: true } = {};
    lastOut.set(folder.id, mine);
    const stopsThen = stops;
    // At the press, before anything is waited for: each names the revision this page has seen now, so the
    // server refuses it where another screen took the graphic again. Each on its own, since one refused
    // graphic refuses its whole send, and never tried again, for the same reason (#5078).
    const leftSentence = ({ cue, graphic, other }: { cue: ShowCue; graphic: string; other: string }) => `${cue.label} may be on air. ${leftOnNote(cue.label, graphic, p.cues.find((c) => c.id === other)?.label)}`;
    const inDoubt = (cues: readonly ShowCue[], marked = p.liveCueOf()) => takesInDoubt(cues, p.graphicOf, p.owedTakes(), p.onLayer, marked);
    // The graphics with a press of this page not answered: an Out behind it, or a look once it is (fix-5274.md).
    const ids = new Set((p.members.get(folder.id) ?? []).map((c) => c.id));
    const pending = new Map<string, { how: 'behind' | 'wait'; cues: ShowCue[] }>();
    for (const cue of (p.members.get(folder.id) ?? []).filter(isGraphicCue)) {
      const graphic = p.graphicOf(cue) ?? '';
      const how = pending.get(graphic)?.how ?? p.outOver?.(graphic, ids);
      if (how) pending.set(graphic, { how, cues: [...(pending.get(graphic)?.cues ?? []), cue] });
    }
    const waits = (cue: ShowCue) => pending.get(p.graphicOf(cue) ?? '')?.how === 'wait';
    const doubt = inDoubt((p.members.get(folder.id) ?? []).filter((c) => !waits(c)));
    // Read at the press, before an answer moves it (fix-4919.md M1).
    const openTakes = (p.members.get(folder.id) ?? []).filter((c) => isServerCue(c) && p.itemOf(c)?.adapter === 'casparcg')
      .flatMap((cue) => p.openTakes(cue.id).filter((take) => take.unconfirmed || run?.sending !== cue.id).map((take) => ({ cue, take, sentTo: take.slot() })));
    // What nothing below takes off: the clip that the stopped run waits for is that run's.
    // One Out for one graphic or one place, however many of the cues ask for it.
    const reached = new Set([...doubt.off.map((d) => d.graphic), ...(p.members.get(folder.id) ?? []).filter((c) => isGraphicCue(c) && onAirNow(p, c)).map((c) => p.graphicOf(c))]);
    const alone = own.filter(({ cue, at }) => {
      if (onAirNow(p, cue) || run?.sending === cue.id || openTakes.some((o) => o.cue.id === cue.id)) return false;
      const target = isGraphicCue(cue) ? p.graphicOf(cue) : at;
      // The folder's own Out reaches it, whichever of its cues is there.
      if (isGraphicCue(cue) && pending.has(target ?? '')) return false;
      if (!target) return true;
      if (reached.has(target)) return false;
      reached.add(target);
      return true;
    });
    const isAlone = (cue: ShowCue) => alone.some((o) => o.cue.id === cue.id);
    const aloneOff = Promise.all(alone.map(({ cue, send }) => send().catch((e: unknown): DockOutcome => ({ ok: false, note: `Out of ${cue.label} failed: ${(e as Error)?.message ?? 'unknown error'}` }))));
    let doubtOpen = doubt.off.length > 0;
    const doubted = Promise.all(doubt.off.map(({ cue }) => graphicsOff(p, [cue], undefined, ends))).finally(() => { doubtOpen = false; });
    // Awaited below, after what is known to be up.
    doubted.catch(() => undefined);
    const sentOff = new Set(doubt.off.map((d) => d.graphic));
    for (const { cue } of alone) if (isGraphicCue(cue)) sentOff.add(p.graphicOf(cue) ?? '');
    const stands = () => lastOut.get(folder.id) === mine && !mine.cut;
    const behind = new Map<string, Promise<boolean>>([
      ...doubt.off.map(({ graphic }, i) => [graphic, doubted.then((notes) => notes[i] === null)] as const),
      ...alone.map(({ cue }, i) => [p.graphicOf(cue) ?? '', aloneOff.then((came) => came[i].ok && !came[i].leftOn)] as const),
    ]);
    const behindOff = Promise.all([...pending].filter(([graphic, { how }]) => how === 'behind' && !sentOff.has(graphic)).map(([graphic, { cues }]) => {
      const off = graphicsOff(p, cues.slice(0, 1), undefined, ends);
      behind.set(graphic, off.then((note) => note === null));
      sentOff.add(graphic);
      return off;
    }));
    /** What a graphic of C5 came to, once its presses are answered: the sentences of what stayed, and whether that
     *  settles it for a Take this press stopped too. */
    const look = async (graphic: string, cues: readonly ShowCue[]): Promise<{ said: string[]; settled: boolean }> => {
      const newer = press === undefined ? null : await p.answered!(graphic, press);
      if (!stands() || !session.alive() || newer === 'here') return { said: [], settled: false };
      const up = cues.filter((c) => onAirSince(p, c));
      if (newer) return { said: up.slice(0, 1).map((c) => `${c.label} was taken on another screen, so it stays on.`), settled: up.length > 0 };
      const { off, left } = inDoubt(cues, p.liveCueNow?.());
      const going = up.length ? up : off.map((d) => d.cue);
      const failed = await graphicsOff(p, going, undefined, ends);
      return { said: [...(failed === null ? [] : [failed]), ...(up.length ? [] : left.map(leftSentence))], settled: going.length > 0 && failed === null };
    };
    // Before what only waits is left out: no Out of it has gone, so it may have to carry the message.
    const elsewhere = ends && endElsewhere(p, folder, ends, sentOff);
    const waited = [...pending].filter(([graphic, { how }]) => how === 'wait' && !sentOff.has(graphic));
    const looked = Promise.all(waited.map(([graphic, { cues }]) => {
      const came = look(graphic, cues);
      behind.set(graphic, came.then(({ settled }) => settled));
      sentOff.add(graphic);
      return came;
    }));
    for (const [graphic, landed] of behind) {
      landed.catch(() => undefined);
      if (run) (run.behind ??= new Map()).set(graphic, landed);
    }
    // Awaited below, after the clips.
    for (const late of [behindOff, looked]) late.catch(() => undefined);
    // A One-by-one folder taken off starts again from its first cue.
    steps((m) => (m[folder.id] === null ? m : { ...m, [folder.id]: null }));
    const members = p.members.get(folder.id) ?? [];
    clearMisses(members.map((c) => c.id));
    // The lights go back with the graphics, not after them.
    const outs = sendOuts(p, folder.id);
    const notes = doubt.left.filter(({ graphic }) => !alone.some((o) => p.graphicOf(o.cue) === graphic)).map(leftSentence);
    // An Out that found its clip already gone from its player (vMix), because the Take this press
    // stopped put another clip of the folder there: that run's late Out has the answer (#4697).
    const stopped = run?.stop === 'out' && members.some((c) => onVmix(p, c)) ? run : undefined;
    const unheld: { at: string; note: string; since: number }[] = [];
    // What a Take put up before this press is on air now, or was seen to leave.
    const upBefore = stopped?.taken.length;
    // At the press too (M4).
    const unmarked = stillOn(p, members);
    /** What an accepted Out of this press took off: the slot, or for a template's, which leaves a clip
     *  there alone, that cue on the slot. */
    const emptied = new Set<string>();
    const empties = (cue: ShowCue, at: string) => emptied.add(p.itemOf(cue)?.kind === 'template' ? `${at} ${cue.id}` : at);
    const isEmptied = (cue: ShowCue, at: string) => emptied.has(at) || emptied.has(`${at} ${cue.id}`);
    /** The players this note already speaks for. */
    const told = new Set<string>();
    // The graphics that are settled leave now, not once the clips have answered (fix-4934.md F1).
    const settled = members.filter((c) => isGraphicCue(c) && onAirNow(p, c) && !sentOff.has(p.graphicOf(c) ?? ''));
    const settledOff = graphicsOff(p, settled, undefined, ends);
    // Awaited below, after the clips.
    settledOff.catch(() => undefined);
    for (const cue of settled) sentOff.add(p.graphicOf(cue) ?? '');
    const up = members.filter((c) => isServerCue(c) && onAirNow(p, c)).map((cue) => ({ cue, at: heldAt(p, p.itemOf(cue)?.id ?? '') }));
    // Together, so none leaves after a Take pressed since (fix-5274.md C1).
    const serverFailed = await Promise.all(up.map(async ({ cue, at }) => {
      const off = await p.serverVerb(cue, 'out', `Out of ${cue.label}`);
      if (off?.ok) empties(cue, at);
      if (off?.ok || off?.gone) stopped?.outs.push({ at, came: off.ok ? 'off' : 'gone' });
      else if (stopped && off?.unheld) unheld.push({ at, note: off.note, since: stopped.outs.length });
      else if (off) {
        told.add(at);
        return off.note;
      }
      return null;
    }));
    notes.push(...serverFailed.filter((note): note is string => note !== null));
    // Beside the graphics: a Take still opening its file holds up the Out behind it.
    const late = Promise.all(openTakes.map(async ({ cue, take, sentTo }) => {
      if (!sentTo) await take.settled;
      const at = take.slot();
      // An Out accepted above ran behind a Take sent to that slot before the press, and took it off.
      if (!at || !session.alive() || take.over() || (sentTo && isEmptied(cue, slotAddress(at)))) return [];
      const off = await p.serverVerb(cue, 'out', `Out of ${cue.label}`, { at });
      if (off?.ok) empties(cue, slotAddress(at));
      return off && !off.ok && !off.gone ? [off.note] : [];
    }));
    // Awaited below, after the graphics.
    late.catch(() => undefined);
    // Not one sent above: marked since, it is another screen's newer Take or is on its way off.
    const upLate = members.filter((c) => isGraphicCue(c) && onAirSince(p, c) && !sentOff.has(p.graphicOf(c) ?? ''));
    const [settledFailed, behindFailed, lookedFailed, lateFailed] = await Promise.all([settledOff, behindOff, looked, lateOff(p, upLate, press, undefined, ends, stands)]);
    // A later press speaks for what this one waited for.
    const replaced = upLate.length + waited.length > 0 && !stands();
    notes.push(...[settledFailed, ...behindFailed].filter((note): note is string => note !== null), ...lookedFailed.flatMap(({ said }) => said));
    notes.push(...lateFailed);
    let waiting = '';
    /** Said of an Out that went. */
    const asides: string[] = [];
    if (openTakes.length || alone.length) {
      p.note((waiting = `Out: ${p.folderName(folder)}. Waiting for its Take to end.`));
      notes.push(...(await late).flat());
      for (const { ok, note, leftOn } of await aloneOff) if (note) (ok || (leftOn && !members.some((c) => c.id === leftOn)) ? asides : notes).push(note);
      if (!session.alive()) return SILENT;
    }
    for (const [at, cue] of unmarked) if (!isEmptied(cue, at) && !alone.some((o) => o.at === at)) notes.push(`${cue.label} is still on ${at}, and this page cannot tell who put it there. All out takes it off.`);
    notes.push(...(await outs));
    const name = p.folderName(folder);
    const said = () => (notes.length ? `Out: ${name} did not take all of it off. ${notes.join(' ')}` : '');
    // Without the cloud the other pages are told once it is back: what this page took off is said now.
    let ended = false;
    void elsewhere?.then((failed) => {
      if (!failed.length || !session.alive()) return;
      notes.push(...failed);
      if (ended) p.note(said());
    });
    let shown = '';
    if (stopped && runs.get(folder.id) === stopped) {
      if (stopped.stop === 'out') p.note((shown = `${said() || `Out: ${name}.`} Waiting for its Take to end.`));
      await stopped.ended;
      if (!session.alive()) return SILENT;
    }
    if (stopped) notes.push(...stopped.failed.filter((note) => !notes.includes(note)));
    const tell = (at: string, note: string) => {
      if (!told.has(at)) notes.push(note);
      told.add(at);
    };
    // A Take vMix did not confirm may play, also once its run is over: no Out can name it (#4715).
    for (const [at, { cues }] of Object.entries(p.ownership().vmixUnsure ?? {})) {
      const why = members.filter((c) => c.id in cues && !isAlone(c)).map((c) => cues[c.id]);
      if (why.length) tell(at, [mayBeOn(at), ...why].join(' '));
    }
    if (stopped && stopped.stop !== 'out') {
      // All out, pressed since, cuts what went up and says itself what stayed.
      if (!notes.length) {
        p.noteOver(shown, `Out: ${name}. All out was pressed after it.`);
        return SILENT;
      }
    } else if (stopped) {
      const { outs, taken } = stopped;
      for (const at of new Set([...unheld, ...outs].map((o) => o.at))) {
        // Only an Out answered after this refusal: a clip taken in between may have gone up since an earlier one.
        const refused = unheld.find((u) => u.at === at);
        const last = outs.slice(refused?.since ?? 0).filter((o) => o.at === at && o.came !== 'gone').pop()?.came;
        if (typeof last === 'object') tell(at, last.failed);
        else if (!last && refused) tell(at, refused.note);
      }
      for (const at of taken.slice(upBefore)) if (!outs.some((o) => o.came === 'off' && (!at || o.at === at))) tell(at, mayBeOn(at));
      if (stopped.broke) tell('', `${mayBeOn('')} Its Take broke off.`);
      // Up again, by a reading or a Take of its own while this waited.
      for (const cue of members) if (onVmix(p, cue) && onAirNow(p, cue)) tell(heldAt(p, cue.sourceId), `${cue.label} is on ${heldAt(p, cue.sourceId)}.`);
    }
    if (doubtOpen) {
      const line = `${said() || `Out: ${name}.`} Waiting for the answer about ${doubt.off.map((d) => d.cue.label).join(', ')}.`;
      // After a wait that was said, a later press's line stands.
      const before = waiting || shown;
      if (before) p.noteOver(before, line);
      else p.note(line);
      waiting = line;
    }
    const unsent = (await doubted).flatMap((note, i) => (note === null ? [] : [{ note, graphic: doubt.off[i].graphic }]));
    if (!session.alive()) return SILENT;
    // A later Out of the folder sent these again and speaks for them. All out ended them, but took off
    // only what it knew to be on: one it did not clear is said here.
    const later = lastOut.get(folder.id) !== mine;
    const owedNow = stops !== stopsThen ? page().owedTakes() : null;
    const missed = later ? [] : unsent.filter(({ graphic }) => !owedNow || graphic in owedNow);
    if ((unsent.length || replaced) && !missed.length && !notes.length) {
      if (replaced && (waiting || shown)) p.noteOver(waiting || shown, `Out: ${name}.`);
      return SILENT;
    }
    notes.push(...missed.map(({ note }) => note));
    ended = true;
    // After a wait, a later press may have said something since: only what went wrong is said over it.
    const failed = said();
    const done = [`✓ Out: ${name}`, ...asides].join('. ');
    if (waiting && !failed) p.noteOver(waiting, done);
    else p.note(failed || done);
    return failed ? { ok: false, note: failed } : { ok: true, note: done };
  };

  const offWith = async (p: FolderPage, cues: readonly ShowCue[], press?: number, step?: StepOuts, still?: () => boolean): Promise<boolean> => {
    for (const cue of cues.filter(isServerCue)) {
      const res = await p.serverVerb(cue, 'out', `Out of ${cue.label}`);
      if (res && !res.ok && !res.gone) {
        p.note(res.note);
        return false;
      }
    }
    const failed = await lateOff(p, cues.filter(isGraphicCue), press, step, null, still);
    if (failed.length) p.note(failed.join(' '));
    return !failed.length;
  };

  /**
   * ONE PRESS ON A ONE-BY-ONE FOLDER, decided again from the store as it stands at the press: the
   * folder's graphics that are up go off, then the next cue's own Take; or, at the end, the graphics
   * off and back to the top. A clip or audio file is never stopped. Nothing at all is sent when the
   * next cue could not be taken. Out and All out stop a press still being sent, as they stop a
   * folder's Take.
   */
  const step = async (folder: ShowFolder) => {
    if (runs.has(folder.id)) return;
    const p = page();
    const makeWay = p.stepOuts();
    const press = p.pressed?.();
    const name = p.folderName(folder);
    const up = new Set((p.members.get(folder.id) ?? []).filter((c) => onAirNow(p, c)).map((c) => c.id));
    const order = p.stepMembers(folder.id);
    if (!order.length) {
      p.note(`Take was not sent: ${ONLY_PRESSED_FOLDER}`, folder.id);
      return;
    }
    const next = folderStep(order, p.folderSteps[folder.id], up);
    if (next.kind === 'none') {
      p.note(`Everything in ${name} is on air. 0 takes it off.`);
      return;
    }
    const cue = next.kind === 'take' ? p.cues.find((c) => c.id === next.cueId) : undefined;
    const blocked = cue ? p.stepBlocker(cue) : null;
    if (blocked) {
      p.note(`Take was not sent: ${blocked}`, cue?.id ?? folder.id);
      return;
    }
    await savedAfter(p, runFolder(folder.id, async (run) => {
      const missing = cue ? await p.offOutputs?.(cue) : null;
      if (cue && missing) {
        p.note(notTakenNote(cue.label, missing));
        return;
      }
      if (run.stop) return;
      const off = next.off.map((id) => p.cues.find((c) => c.id === id)).filter((c): c is ShowCue => !!c);
      // The step stands just before the cue it takes: once what was up is off, the air no longer says
      // where it stood, and a press after a Take that did not land would take another cue (#4830 L10).
      const members = p.stepMembers(folder.id);
      const before = cue && members[members.findIndex((m) => m.id === cue.id) - 1];
      if (before) steps((m) => (m[folder.id] === before.id ? m : { ...m, [folder.id]: before.id }));
      let again = false;
      const send: FolderPage['send'] = async (batches, label) => {
        const sent = await makeWay(batches, label);
        if (sent.ok && leftAlone(sent).length > 0) again = true;
        return sent;
      };
      p.outOf?.(off.map((c) => c.id), press);
      if (!(await offWith(p, off, press, cue && { next: cue, send }, () => !run.stop))) return;
      // One of them was pressed again after this press, or is up again: what is pressed last stands.
      if (cue && (again || off.some((c) => isGraphicCue(c) && p.isUp(p.graphicOf(c) ?? '')))) {
        if (!run.stop) p.note(`${cue.label} was not taken: what it replaces was pressed again.`, cue.id);
        return;
      }
      if (!cue) {
        steps((m) => ({ ...m, [folder.id]: null }));
        const failed = await sendOuts(p, folder.id);
        if (failed.length) stayed(p, run, failed.join(' '));
        else p.note(`✓ ${name}: back to its first cue`);
        return;
      }
      if (run.stop) return;
      const took = await owned(run, cue, () => p.takeCue(cue, press));
      // Out or All out came while the take was on its way: what it put up goes back off, and the
      // folder stays back at the top, where Out put it, whatever that take remembered.
      if (!run.stop) return;
      // Its accepted Take put the step on it (`noteStep`), after Out had put the step back at the top.
      if (onVmix(p, cue) && session.folders.get().folderSteps[folder.id] === cue.id) run.taken.push(heldAt(p, cue.sourceId));
      if (isControlCue(cue)) {
        // Its Take landed after Out or All out had sent what the folder owed: its On Out goes now.
        if (run.stop !== 'ended') {
          const failed = await sendOuts(p, folder.id);
          if (failed.length) stayed(p, run, failed.join(' '));
        }
        steps((m) => ({ ...m, [folder.id]: null }));
        return;
      }
      const item = p.itemOf(cue);
      if (item) {
        // A Take not answered in time may still air (#2811): its Out is owed too, on its own slot.
        if (took === 'uncertain' || onAirNow(p, cue)) await offLate(p, { cue, item }, run);
      } else {
        const graphic = p.graphicOf(cue);
        if (graphic) await offLate(p, { cue, graphic, layer: 0 }, run);
      }
      steps((m) => ({ ...m, [folder.id]: null }));
    }));
  };

  const stopAll = async (reason: 'all-out' | 'ended', keep?: ReadonlySet<string>): Promise<string[]> => {
    // A folder's Take still being sent sends nothing more, and what of it lands after is cut too:
    // nothing airs after the panic control. A scene's too: what had not landed was not on air, so
    // cutting it leaves "out" out, and its server cues must never start after All out.
    const press = reason === 'all-out' ? page().pressed?.() : undefined;
    for (const run of runs.values()) {
      stopRun(run, reason);
      run.stoppedBy = press;
    }
    stops += 1;
    for (const [id, last] of lastOut) if (!keep?.has(id)) last.cut = true;
    if (reason === 'ended') {
      runs.clear();
      return [];
    }
    // Every One-by-one folder starts again from its first cue, but an OBS scene keeps its place.
    steps((m) => Object.fromEntries(Object.keys(m).map((id) => [id, keep?.has(id) ? m[id] : null])));
    const p = page();
    const failed: string[] = [];
    for (const folderId of Object.keys(owed)) if (!keep?.has(folderId)) failed.push(...(await sendOuts(p, folderId)));
    return failed;
  };

  session.onDispose(() => void stopAll('ended'));

  return {
    take,
    out,
    step,
    off: (cues) => offWith(page(), cues),
    stopAll,
    endAll,
    hear,
    endWaiting: (why) => endWaiting(why),
    seenEnds: endsBook.seen,
    running: (folderId) => runs.has(folderId),
    outsUnderWay: () => new Set([...underWay].flatMap((ids) => [...ids])),
    clearMisses,
    noteStep,
    oweOut,
    allOuts: () => stops,
    outCue,
    outOwed,
    owedOuts,
    owesOut: (folderId) => (owed[folderId]?.length ?? 0) > 0,
    restoreOscSteps,
    settleMisses: (settle) =>
      misses((m) => {
        const kept = Object.entries(m).filter(([, missed]) => settle(missed) !== null);
        return kept.length === Object.keys(m).length ? m : Object.fromEntries(kept);
      }),
  };
}
