// THE CUE BEING TYPED: the selected cue's unsaved edits, echoed at once and saved to the record on a
// 300 ms idle, every few seconds of typing without one, on a switch, before a verb reads it and when
// the page may go (production-page refactor spec §2, phase 13).
//
// Moved out of ProductionPage with its order, timing and guards unchanged. The draft lives in the
// session's `draft` part, written only here with one `session.apply` each, so the editor, the
// rundown rows and the PREVIEW monitor each subscribe to it themselves and typing re-renders none of
// the page (D12). The page subscribes to one value only (its `useDrawnDraft` over `unsentNow`), which
// changes when the list of unsent fields does and not with every character. Whether a save is owed
// and its idle timer are this module's: nothing draws them.
//
// What a verb reads: `view`, which reads the part as it stands at that moment, never a render's
// copy. A Take path reads it at once and calls `flush` after its send (live-publishing W1); an
// Update or a snap awaits `flush` first. A Take path's button takes the focus as it is pressed, and
// the save that blur owes, or an idle save falling due then, waits until the press has run
// (`blurred`, #2388). While the save is out the draft stays and `view` answers it;
// once the save is confirmed the draft goes and `view` answers the newest record the page rendered.
// The history hands the page that record when the store accepts the write, before it confirms it,
// so the record holds the text unless the store confirms before React renders (as the page's old
// `cueView` relied on too).
//
// The page's refs and callbacks, mapped:
//
//   draft state, draftRef            the `draft` part
//   draftPending, flushTimer         `pending` and `timer` here
//   draftOwner (the save's guard)    the session: a session is one production, and its end drops
//                                    every late answer. The page's `writeCue` still checks it,
//                                    because the history it writes through is the page's and moves
//                                    to the next production before this session ends
//   editDraft                        `edit(cue, patch)`
//   flushDraft, cancelDraft          `flush()`, `cancel()`
//   retainClosingDraft               the synchronous save on `onPageHide` and at the session's end
//   cueView, cueLabel's draft half   `view(cue)`, `label(cueId)`
//   unsentOf                         `unsent(cue, aired, bound)`, and `unsentNow` for the page
//
// Browser IO comes in through `io` (the history's write, the store's synchronous write, the account
// gate, the newest record) and the browser's events and timers through adapters, so a Node test
// drives it with fakes.

import type { CueFields, DraftCommitId } from '../model/cueDraftCommit.ts';
import { carriedCueText, cueFieldsKey } from '../model/rundownHistory.ts';
import type { DraftPart, PlayoutSession } from './playoutSession';
import { typedUnderPress, type CuePress } from '../model/cuePress.ts';

/** How long typing must pause before the draft is saved. */
export const FLUSH_DELAY_MS = 300;

/** The longest text stays unsaved while typing never pauses, where `savesWhileTyping` allows it (#4629). */
export const FLUSH_LATEST_MS = 5000;

/** The longest a save waits for a press that sends first to end (#2388): a pointer held longer is
 *  not a quick press, and the save then goes as usual. */
export const PRESS_HOLD_MAX_MS = 2000;

/** A cue's text as the editor shows it. */
export type CueText = Omit<DraftPart, 'cueId'>;

/** A cue's record, as much of it as the draft reads. */
export interface CueRecord {
  id: string;
  label: string;
  note?: string | null;
  values: Record<string, string>;
  /** A live candidate's selector (model/shows.ts `ShowCue.selection`), when it has one. */
  selection?: unknown;
  /** Its typed OGraf data (model/shows.ts `ShowCue.typed`, E1.2a), when it has some. */
  typed?: unknown;
}

/** An edit: a new label, a new note, or some fields' values. */
export type CueEdit = Partial<Pick<CueText, 'label' | 'note'>> & { values?: Record<string, string> };

/** What a save writes. */
export type { CueFields } from '../model/cueDraftCommit.ts';

/** An owed edit as kept over a reload: the cue, the texts it may hold under the edit (its text
 *  when the typing started, then each part of the typing handed to the store), the typed text. */
export interface OwedEdit {
  cueId: string;
  bases: CueFields[];
  fields: CueFields;
  commit?: DraftCommitId;
  /** What a recovery was writing over the first base as the page went (#2933). */
  recovering?: CueFields;
  retired?: true;
}

/** Whether `cue` holds `text`: the label, the note and each of the text's values. */
function holds(cue: CueRecord, text: CueFields): boolean {
  const entries = Object.entries(text.values);
  return cue.label === text.label && (cue.note || null) === (text.note || null)
    && Object.keys(cue.values).length === entries.length && entries.every(([k, v]) => cue.values[k] === v);
}

type ObserveCue = (cue: CueRecord) => void;

/** The browser half the page hands in. */
export interface CueDraftIo {
  /** Whether this account may write the record now. */
  canWrite: () => boolean;
  /** Start or continue an edit group. A fresh draft passes the cue record it starts from. */
  editing: (group: string, freshCue: CueRecord | null) => void;
  /** Save through the rundown history, answering whether the store confirmed it. `laterSaves`
   *  counts the saves of the same typing handed over since this one: the history may then write
   *  nothing for this one, since the newest carries newer text (#2589, D9). */
  writeCue: (cueId: string, fields: CueFields, recoveredFrom?: CueRecord, confirm?: ObserveCue, commit?: DraftCommitId, laterSaves?: () => number) => Promise<boolean>;
  /** Save at once, with no history and nothing to await: whether the store accepted it. */
  retainCue: (cueId: string, fields: CueFields, confirm?: ObserveCue, commit?: DraftCommitId) => boolean | Promise<boolean>;
  /** A queued handoff still needs retaining when its value has never reached the local record. */
  hasUnstoredDraft?: (cueId: string, fields: CueFields) => boolean;
  /** The newest record of a cue, if the production holds it. */
  record: (cueId: string) => CueRecord | undefined;
  /** Live values laid over a cue's own wherever it is read and sent (a running vote's counts,
   *  control/resultFollow.ts): never typed, never saved by the draft. */
  overlay?: (cueId: string) => Record<string, string> | undefined;
  /** A practice page draws what presses changed over the cues (control/practiceLayer.ts), so what is typed over
   *  them holds it too: which fields were typed, the text to save of a typed one, and what the store held
   *  under one. */
  practice?: { typed: (cueId: string, fields: readonly string[]) => void; toSave: (cueId: string, typed: CueFields) => CueFields; stored: (cueId: string, base: CueFields) => CueFields };
  /** The owed edit kept where a reload cannot drop it (model/owedCueEdit.ts): record it, read it
   *  back (null when none of a known version is there), and remove it. One per production. */
  owed: {
    keep: (edit: OwedEdit) => void;
    read: () => OwedEdit | null;
    forget: () => void;
  };
  commit?: {
    start: () => string | undefined;
    account: () => string | null;
    unused: (stream: string) => boolean;
    /** `writing` is told what the recovery moves the cue's text from and to, before it commits. */
    recover: (edit: OwedEdit & { commit: DraftCommitId }, stillOwed: () => boolean, writing: (from: CueFields, to: CueFields) => void) => Promise<boolean>;
    forget: (id: DraftCommitId, canRelease: () => boolean) => void;
  };
  /** Whether a save may land between two letters: it must stay on this page and cost next to nothing. */
  savesWhileTyping?: () => boolean;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

/** The browser's moments, for `listen`; each answers its unsubscribe. */
export interface CueDraftAdapters {
  /** The page may be gone before a promise settles: it is hidden or closing (`going`), or the
   *  account pauses (the page stays). */
  onPageHide: (run: (going: boolean, closing?: boolean) => void) => () => void;
  /** The page is shown again after it was hidden: it did not go. */
  onPageShown: (run: () => void) => () => void;
  /** The account asks every surface to save what it holds. */
  onFlushAsked: (run: () => void) => () => void;
  /** A pointer goes down (`true`, on a control whose press sends first; `false` on any other), or
   *  the press ends (`false`): told before the press's handlers, and never before the press has
   *  moved the focus. */
  onSendsFirstPress: (run: (down: boolean) => void) => () => void;
}

export interface CueDraft {
  /** The edit being typed (`session.draft`), or null. */
  part: PlayoutSession['draft'];
  /** Type into `cue`: the draft starts from it, or carries on if it is already this cue's. */
  edit: (cue: CueRecord, patch: CueEdit) => void;
  /** Save now if a save is owed; answers whether the record holds the draft (true if nothing was owed). */
  flush: () => Promise<boolean>;
  /** Resolves once nothing typed in `cueId` is still on its way to its record: `flush` answers for what
   *  it hands over itself, not for a save before it. It may never, when that save fails: the caller limits it. */
  stored: (cueId: string) => Promise<void>;
  /** Drop the draft unsaved. */
  cancel: () => void;
  /** The editor now shows `cueId` (or no cue). When that changed and the draft is another cue's,
   *  its save starts at once through `save` (the page's save and history close, as a selection
   *  change runs them). The draft is kept until its save is confirmed, so a failed save stays owed
   *  and the page going still saves it. */
  showing: (cueId: string | null, save: () => void) => void;
  /** The editor lost focus and owes `save` (the draft's save and the history group's close). Run
   *  at once, unless a press that sends first took the focus (live-publishing W1, #2388): then the
   *  save waits until that press is over and its handlers have run, so the send goes before the
   *  save's synchronous store write. The draft stays owed meanwhile, so the page closing or
   *  reloading saves it at once. */
  blurred: (save: () => void) => void;
  /** The cue as the operator sees it: the draft over the newest record. */
  view: (cue: CueRecord) => CueText;
  /** A cue's label as the operator sees it, null if the production has no such cue. */
  label: (cueId: string) => string | null;
  /** The fields of `cue` whose values differ from what air was sent, bound fields aside. */
  unsent: (cue: CueRecord, aired: Readonly<Record<string, string>> | undefined, bound: Readonly<Record<string, string>>) => string[];
  /** The page shows this production, as first loaded: an edit recorded when a page of it last
   *  went is written to its cue, through the history, if the cue still holds the text the typing
   *  started from. The record is removed once that write is confirmed, or at once when the cue
   *  holds anything else. While the account may not write, or the write is not confirmed, it stays;
   *  the page calls this again when the account may write. */
  recover: () => void;
  /** Listen to the browser's moments while the page shows this draft; the stop answered also saves
   *  at once what is owed. */
  listen: (adapters: CueDraftAdapters) => () => void;
  /** A write that was not this typing's own (a recovery, another write of the page) moved its cue
   *  from `from` to `to`, and the typing carries on over `to` (the history moved it, #2839): an edit
   *  recorded from here on may be applied over `to` on the next visit (#2885). A typing on another
   *  cue, or one the cue's old text does not hold, is left alone. */
  rebased: (from: CueRecord, to: CueRecord) => void;
  /** A teammate changed `cueId`'s text from `from` to `to` while it was typed in (#4125). The typing
   *  goes on over `to` when they changed other parts of it; answers false, and changes nothing, when
   *  both changed the same part (with `oneText`, the name or any value). True too when this cue is
   *  not the one typed in. */
  carried: (cueId: string, from: CueFields, to: CueFields, oneText?: boolean, rowFields?: readonly string[]) => boolean;
  /** A press of this page wrote values into its cue, which moved from `from` to `to` (#4592). The typing
   *  goes on over them; a field typed otherwise than the cue held it keeps what was typed. */
  pressed: (press: CuePress, from: CueRecord, to: CueRecord) => void;
}

/** A cue's text from the draft when the draft is this cue's, else from the record. */
export function viewOf(draft: DraftPart | null, cue: CueRecord): CueText {
  return draft && draft.cueId === cue.id ? draft : { label: cue.label, note: cue.note ?? '', values: cue.values };
}

/** The fields whose values differ from what air was sent. A BOUND field is not a cue value (plan
 *  §2.7): Take and ✎ Update air the tree's figure for it, so its stored value differing from air is
 *  not an edit anyone made and never "unsent". */
export function unsentFields(
  values: Readonly<Record<string, string>>,
  aired: Readonly<Record<string, string>> | undefined,
  bound: Readonly<Record<string, string>>,
): string[] {
  return Object.entries(values)
    .filter(([field, value]) => !bound[field] && (aired?.[field] ?? '') !== value)
    .map(([field]) => field);
}

/** The history group an edit belongs to: one per cue and per thing typed into, so a run of
 *  keystrokes in one box is one undo step. */
export function editGroup(cueId: string, patch: CueEdit): string {
  return `${cueId}:${patch.label !== undefined ? 'label' : patch.note !== undefined ? 'note' : Object.keys(patch.values ?? {}).sort().join(',')}`;
}

/** What the page needs to know of the draft (D12): the edited cue's unsent fields and the on-air
 *  cues that have any. The page compares it by value, so it renders only when a list changes. */
export function unsentNow(
  draft: CueDraft,
  editing: { cue: CueRecord; graphic: string } | null,
  onAir: readonly { cue: CueRecord; graphic: string }[],
  aired: Readonly<Record<string, Readonly<Record<string, string>>>>,
  /** A graphic's fields that are never unsent for this cue: bound to the tree, or its live candidate's. */
  boundOf: (graphic: string, cue: CueRecord) => Readonly<Record<string, string>>,
): { fields: string[]; cues: string[] } {
  return {
    fields: editing ? draft.unsent(editing.cue, aired[editing.graphic], boundOf(editing.graphic, editing.cue)) : [],
    cues: onAir.filter(({ cue, graphic }) => draft.unsent(cue, aired[graphic], boundOf(graphic, cue)).length > 0).map(({ cue }) => cue.id),
  };
}

const fieldsOf = (d: DraftPart): CueFields => ({ label: d.label, note: d.note || null, values: d.values });
/** A text the cue may hold under the typing: one handed to the store, or (`moved`) one a write that
 *  was not the typing's own moved a handed text to. */
type DraftHandoff = { text: CueFields; moved?: true };
type DraftStream = {
  id: string;
  account: string | null;
  revision: number;
  writes: number;
  retired: boolean;
};
/** A save out, and the draft it answers for: a teammate's change carried in replaces that one. */
type Sending = { draft: DraftPart; entry?: DraftHandoff };
type DraftRevision = { id: DraftCommitId; stream: DraftStream };

export function createCueDraft(session: PlayoutSession, io: CueDraftIo): CueDraft {
  const part = session.draft;
  /** Whether the draft holds edits the record does not have yet. */
  let pending = false;
  /** The draft whose save is out through the history and not yet confirmed. The history writes
   *  it from its queue, a moment after `flush`, so the page going meanwhile still owes it. */
  let out: Sending | null = null;
  /** Every save not yet answered, a hide's included, with the draft its answer is about. */
  const unanswered = new Set<Sending>();
  /** The texts the draft's cue may hold under it: the text when the draft started, then each
   *  part of the typing handed to the store (it may or may not have landed when the page goes).
   *  What a recorded edit may be applied over on the next visit, and nothing else. */
  let startedFrom: { cueId: string; original: CueFields; texts: DraftHandoff[]; stream?: DraftStream; sends: number; latest?: Promise<boolean> } | null = null;
  const commits = new WeakMap<DraftPart, DraftRevision>();
  /** The owed-edit record this page last wrote when it hid, as stored, or null. */
  let recorded: string | null = null;
  let recordedAccount: string | null | undefined;
  /** Remove the record only if it is still the one this page wrote: another tab of the same
   *  production may have written its own since. */
  const forgetOwn = () => {
    if (recorded !== null && io.commit?.account() === recordedAccount && JSON.stringify(io.owed.read()) === recorded) io.owed.forget();
    recorded = null;
  };
  /** Whether this page is hidden or going: from its hide until it is shown again. */
  let leaving = false;
  /** Whether this page has taken the record (or found none): it takes it once, at its start. A
   *  take whose write is not yet confirmed may be asked again; the same text written twice is
   *  harmless, and the first write can be dropped (a remount moves the history on). */
  let recovered = false;
  /** The recovery now committing, until it is answered: typing begun on `from` may find `to` stored
   *  on the next visit (#2933). */
  let recovering: { cueId: string; from: CueFields; to: CueFields } | null = null;
  let eligibility = 0;
  let authoring = 0;
  /** What a save of the draft writes, judged as it is handed over. */
  const savedOf = (d: DraftPart): CueFields => io.practice?.toSave(d.cueId, fieldsOf(d)) ?? fieldsOf(d);
  const copyOf = (d: DraftPart): CueFields => ({ ...fieldsOf(d), values: { ...d.values } });
  const releaseCommit = (id: DraftCommitId, account: string | null) => {
    const canRelease = () => io.commit?.account() === account && !!io.commit?.unused(id.stream);
    if (canRelease()) io.commit?.forget(id, canRelease);
  };
  const prune = (stream: DraftStream) => {
    if (stream.retired && stream.writes === 0) releaseCommit({ stream: stream.id, revision: stream.revision }, stream.account);
  };
  const track = (commit: DraftRevision | undefined) => {
    if (!commit) return () => {};
    const { stream } = commit;
    stream.writes++;
    return () => { stream.writes--; prune(stream); };
  };
  const retire = (stream: DraftStream | undefined) => {
    if (!stream) return;
    stream.retired = true;
    const owed = io.commit?.account() === stream.account ? io.owed.read() : null;
    if (owed?.commit?.stream === stream.id && !owed.retired && JSON.stringify(owed) === recorded) {
      const ended: OwedEdit = { ...owed, retired: true };
      io.owed.keep(ended);
      if (JSON.stringify(io.owed.read()) === JSON.stringify(ended)) recorded = JSON.stringify(ended);
    }
    prune(stream);
  };
  const forgetCommitted = (commit?: DraftRevision) => {
    if (!commit || io.commit?.account() !== commit.stream.account) return;
    const owed = io.owed.read()?.commit;
    if (owed?.stream === commit.id.stream && owed.revision === commit.id.revision) forgetOwn();
  };
  const started = (d: DraftPart) => {
    retire(startedFrom?.stream);
    const original = copyOf(d), id = io.commit?.start();
    const stream = id && io.commit ? { id, account: io.commit.account(), revision: 0, writes: 0, retired: false } : undefined;
    startedFrom = { cueId: d.cueId, original, texts: [{ text: original }], stream, sends: 0 };
  };
  /** The store was given `d`'s text while typing in its cue goes on. */
  const handed = (d: DraftPart) => {
    const entry: DraftHandoff = { text: copyOf(d) };
    if (startedFrom?.cueId === d.cueId) startedFrom.texts.push(entry);
    return entry;
  };
  /** A tracked typing is recovered over its committed save's text or its first text, or over a text
   *  a write not its own moved a saved text to (`rebased`); any other over every text listed. */
  const bases = () => {
    if (!startedFrom) return [];
    const { cueId, stream, original, texts } = startedFrom;
    const held = stream ? [original, ...texts.filter(entry => entry.moved).map(entry => entry.text)] : texts.map(entry => entry.text);
    return io.practice ? held.map(text => io.practice!.stored(cueId, text)) : held;
  };
  const textOf = (cue: CueRecord): CueFields => ({ label: cue.label, note: cue.note ?? null, values: { ...cue.values } });
  const refreshOwn = (cueId: string) => {
    const owed = recorded !== null && io.owed.read();
    if (owed && owed.cueId === cueId && JSON.stringify(owed) === recorded) {
      // The store answered: what it holds is in the bases, or under a save of this typing.
      const { recovering: _answered, ...rest } = owed;
      io.owed.keep({ ...rest, bases: bases() });
      recorded = JSON.stringify(io.owed.read());
    }
  };
  /** Only the confirmed handoff and later ones can still be present in storage. */
  const confirmed = (entry: DraftHandoff, actual?: CueRecord) => {
    const at = startedFrom?.texts.indexOf(entry) ?? -1;
    if (!startedFrom || at < 0) return;
    startedFrom.texts = startedFrom.texts.slice(at);
    if (actual) entry.text = textOf(actual);
    // A tracked typing's moves older than this save went with the texts before it.
    if (actual || startedFrom.stream) refreshOwn(startedFrom.cueId);
  };
  let timer: unknown = null;
  /** The save that typing on does not put off (#4629), and whether its time has passed with the text
   *  still owed: a press held it, and typing on dropped what was held. */
  let latest: unknown = null;
  let overdue = false;
  const replaceDraft = (draft: DraftPart | null) => session.apply((parts) => ({ ...parts, draft }));
  const stopTimer = () => {
    if (timer !== null) io.clearTimeout(timer);
    timer = null;
  };
  const stopTimers = () => {
    stopTimer();
    if (latest !== null) io.clearTimeout(latest);
    latest = null;
    overdue = false;
  };
  /** The cue the editor last showed (`showing`). */
  let shown: string | null = null;
  /** Whether a pointer is down on a control whose press sends first. */
  let pressing = false;
  /** The save waiting for presses that send first to pause, its wait and its cap. */
  let held: (() => void) | null = null;
  let heldWait: unknown = null;
  let holdCap: unknown = null;
  const hold = (save: () => void) => {
    held = save;
    if (holdCap === null) holdCap = io.setTimeout(() => runHeld(true), PRESS_HOLD_MAX_MS);
  };
  const dropHeld = () => {
    for (const t of [heldWait, holdCap]) if (t !== null) io.clearTimeout(t);
    heldWait = holdCap = null;
    held = null;
  };
  /** The held save runs once presses pause, never during one (a second fast press must not wait
   *  for the first one's save either), and at the cap whatever happens. */
  function runHeld(capped: boolean) {
    heldWait = null;
    if (pressing && !capped) return;
    const save = held;
    dropHeld();
    if (save && session.alive()) save();
  }
  /** A press is over: the held save waits the idle delay from here, which a next press restarts. */
  function release() {
    if (!held) return;
    if (heldWait !== null) io.clearTimeout(heldWait);
    heldWait = io.setTimeout(() => runHeld(false), FLUSH_DELAY_MS);
  }

  const saveWhenIdle = () => {
    stopTimer();
    timer = io.setTimeout(() => {
      timer = null;
      if (pressing) hold(held ?? (() => void flush()));
      else void flush();
    }, FLUSH_DELAY_MS);
  };
  /** Typing that went on over a change made elsewhere, and is owed with no save out or waiting: saved on
   *  the idle delay, once for each such change (#5476). A team's save is merged by the server instead. */
  const carriedOn = (commit: DraftRevision | undefined, moved: boolean) => {
    if (commit && moved && pending && timer === null && !held) saveWhenIdle();
  };

  const flush = (): Promise<boolean> => {
    stopTimers();
    const d = part.get();
    // After the session's end nothing is owed: the end saved it, and an edit starts nothing.
    if (!d || !pending || !io.canWrite()) return Promise.resolve(true);
    pending = false;
    const sending: Sending = { draft: d };
    out = sending;
    unanswered.add(sending);
    // The store may hold this text from here on, before the history confirms it (a team
    // production's local outbox lands before the server answers): typing on may be applied over it.
    const write = handed(d), commit = commits.get(d), finish = track(commit);
    sending.entry = write;
    // One save per typed text queued behind a slow team save put the record dozens of texts
    // behind; a save a newer one of this typing overtook in the queue may write nothing (#2589).
    const typing = startedFrom?.cueId === d.cueId ? startedFrom : null;
    const turn = typing ? typing.sends + 1 : 0;
    let confirmedByReceipt = false;
    let handedOver: Promise<boolean>;
    try {
      handedOver = io.writeCue(d.cueId, savedOf(d), undefined, cue => {
        confirmedByReceipt = true;
        confirmed(write, cue);
        forgetCommitted(commit);
      }, commit?.id, typing ? () => typing.sends - turn : undefined);
    } catch (error) {
      // Never handed over: the text stays owed, and its stream does not count this save.
      if (out === sending) out = null;
      unanswered.delete(sending);
      pending = true;
      finish();
      throw error;
    }
    const result = handedOver.then((saved) => {
      if (out === sending) out = null;
      unanswered.delete(sending);
      // Typing went on during the save, or the session ended: the newer draft is still owed.
      if (part.get() === sending.draft && session.alive()) {
        if (saved) {
          replaceDraft(null);
          // The store holds the latest text: a record of it must never be applied over later work.
          forgetOwn();
          retire(commit?.stream);
        }
        else {
          pending = true;
          carriedOn(commit, sending.draft !== d);
        }
      } else if (saved && !confirmedByReceipt) {
        confirmed(write);
      }
      return saved;
    }).finally(finish);
    if (!typing) return result;
    // Counted once handed over, so an earlier save's answer never waits on a save that never took
    // a place, or on itself. `writeCue` never calls `flush` back, so no other save took this turn.
    typing.sends = turn;
    // Whoever waits on a save that fails or is overtaken is answered by the latest save of its
    // typing, which carries its text (#2589, D9).
    const answer = result.then(saved => !saved && typing.sends !== turn && typing.latest ? typing.latest : saved);
    typing.latest = answer;
    return answer;
  };

  const stored = (cueId: string): Promise<void> => {
    const done = () => {
      const d = part.get();
      const cue = d?.cueId === cueId ? io.record(cueId) : undefined;
      return !d || d.cueId !== cueId || !cue || holds(cue, savedOf(d));
    };
    return new Promise((resolve) => {
      if (done()) return resolve();
      const stop = part.subscribe(() => {
        if (!done()) return;
        stop();
        resolve();
      });
    });
  };

  /** Save synchronously what is owed: pausing and teardown cannot await a microtask. The draft
   *  stays; no history survives this boundary. When the page may be gone (`hiding`), a save still
   *  out through the history is owed too: the history would write it only after the page is gone. */
  const retain = (hiding = false) => {
    const d = part.get();
    if (!d || !io.canWrite()) return;
    const fields = savedOf(d);
    const queued = out?.draft === d && io.hasUnstoredDraft?.(d.cueId, fields);
    if (!pending && !queued && !(hiding && out?.draft === d)) return;
    // Recorded where a reload cannot drop it: the store's write may still be committing when the
    // page goes, and a reload aborts it.
    if (hiding && startedFrom && startedFrom.cueId === d.cueId) {
      const commit = commits.get(d)?.id;
      const texts = bases();
      const under = commit && recovering?.cueId === d.cueId && cueFieldsKey(recovering.from) === cueFieldsKey(texts[0]) ? recovering.to : undefined;
      const owed: OwedEdit = { cueId: d.cueId, bases: texts, fields, ...(commit && { commit }), ...(under && { recovering: under }) };
      io.owed.keep(owed);
      const exact = JSON.stringify(owed);
      recorded = JSON.stringify(io.owed.read()) === exact ? exact : null;
      recordedAccount = io.commit?.account();
    }
    const write = handed(d), commit = commits.get(d), finish = track(commit);
    let confirmedByReceipt = false;
    const saved = io.retainCue(d.cueId, fields, cue => {
      confirmedByReceipt = true;
      confirmed(write, cue);
      forgetCommitted(commit);
    }, commit?.id);
    if (saved === false) {
      if (startedFrom) startedFrom.texts = startedFrom.texts.filter(entry => entry !== write);
      finish();
      return;
    }
    pending = false;
    stopTimers();
    if (out?.draft === d) out = null;
    if (saved !== true) {
      const sending: Sending = { draft: d, entry: write };
      unanswered.add(sending);
      void saved.then(accepted => {
        unanswered.delete(sending);
        if (accepted) {
          if (!confirmedByReceipt) confirmed(write);
          if (part.get() === sending.draft) forgetOwn();
        } else if (part.get() === sending.draft && session.alive()) {
          pending = true;
          carriedOn(commit, sending.draft !== d);
        }
      }).finally(finish);
    } else finish();
  };

  const view = (cue: CueRecord): CueText => {
    const text = viewOf(part.get(), io.record(cue.id) ?? cue);
    const live = io.overlay?.(cue.id);
    return live ? { ...text, values: { ...text.values, ...live } } : text;
  };

  const rebased: CueDraft['rebased'] = (from, to) => {
    if (startedFrom?.cueId !== to.id) return;
    const moved = textOf(to);
    // A tracked typing is recovered over its first text with no save committed, else over its
    // committed save's text or a listed move (model/shows.ts `recoveredCueFields`). A move of its
    // first text replaces it; a move of a saved text, or of an earlier move, is listed (#2885).
    // Both when a save held the first text again. Any other lists the new text with the rest.
    if (startedFrom.stream) {
      const { original } = startedFrom;
      const fromOriginal = holds(from, original);
      const fromMove = startedFrom.texts.find(entry => entry.moved && holds(from, entry.text));
      // Listed right after the newest save it moved, so a save handed later and confirmed drops it.
      let fromSaved = -1;
      startedFrom.texts.forEach((entry, at) => { if (!entry.moved && entry.text !== original && holds(from, entry.text)) fromSaved = at; });
      if (!fromOriginal && !fromMove && fromSaved < 0) return;
      if (fromOriginal) {
        for (const entry of startedFrom.texts) if (entry.text === original) entry.text = moved;
        startedFrom.original = moved;
      }
      if (fromMove) fromMove.text = moved;
      else if (fromSaved >= 0) startedFrom.texts.splice(fromSaved + 1, 0, { text: moved, moved: true });
    } else if (startedFrom.texts.some(entry => holds(from, entry.text))) startedFrom.texts.push({ text: moved });
    else return;
    // A record this page already wrote (a hide before the move) is moved with it.
    refreshOwn(to.id);
  };

  // The session's end: what is owed is saved now, the idle save never comes, and every answer
  // after this changes nothing (the part takes no fold once the session ended).
  session.onDispose(() => {
    retain();
    retire(startedFrom?.stream);
    stopTimers();
    dropHeld();
    pending = false;
  });

  return {
    part,
    edit: (cue, patch) => {
      if (!session.alive() || !io.canWrite()) return;
      eligibility++;
      // Typing again after the press, before the held save ran: the typing carries on in the same
      // draft and history group, saved on its own idle delay. A group's snapshot is taken in queue
      // order, after any write already queued (#2394). (Another cue's edit never finds this draft
      // owed: the page saves and clears it when the selection moves, `selectCue`.)
      if (held && !pressing) dropHeld();
      const d = part.get();
      const continuing = d?.cueId === cue.id;
      io.editing(editGroup(cue.id, patch), continuing ? null : cue);
      const base: DraftPart = continuing ? d : { cueId: cue.id, label: cue.label, note: cue.note ?? '', values: { ...cue.values } };
      if (base !== d) started(base);
      io.practice?.typed(cue.id, Object.keys(patch.values ?? {}));
      // Set before the timer, so a flush in this same tick sees the edit.
      const next = { ...base, ...patch, values: { ...base.values, ...(patch.values ?? {}) } };
      const stream = startedFrom?.stream;
      if (stream) commits.set(next, { stream, id: { stream: stream.id, revision: ++stream.revision } });
      replaceDraft(next);
      pending = true;
      // The idle save does not land on a press that sends first either: it waits for it.
      saveWhenIdle();
      if (latest === null && io.savesWhileTyping?.()) latest = io.setTimeout(() => {
        latest = null;
        overdue = true;
        if (pressing || held) hold(held ?? (() => void flush()));
        else void flush();
      }, overdue ? FLUSH_DELAY_MS : FLUSH_LATEST_MS);
    },
    flush,
    stored,
    // Nothing is owed without a draft, and the next edit owes its own.
    cancel: () => {
      stopTimers();
      replaceDraft(null);
      // A draft this page recorded is dropped by the operator (an undo, another cue selected): an
      // undo puts the cue back to a text listed under the edit, so the record must not bring it
      // back next visit. Not while the page is hidden or going: the history drops the draft then
      // too, when its queued save finds the cue the hide's save rewrote. A page that recorded
      // nothing (one just opened, before `recover`) leaves the record alone.
      if (!leaving) forgetOwn();
      retire(startedFrom?.stream);
      startedFrom = null;
    },
    showing: (cueId, save) => {
      if (cueId === shown) return;
      shown = cueId;
      const d = part.get();
      if (!d || d.cueId === cueId) return;
      dropHeld();
      save();
    },
    blurred: (save) => {
      if (!pressing) {
        save();
        return;
      }
      stopTimer();
      hold(save);
    },
    view,
    label: (cueId) => {
      // The DRAFT wins: a verb runs in the same tick as the flush before it, so reading the record
      // alone logged the name the cue had BEFORE the rename just made.
      const d = part.get();
      if (d && d.cueId === cueId) return d.label;
      return io.record(cueId)?.label ?? null;
    },
    unsent: (cue, aired, bound) => unsentFields(view(cue).values, aired, bound),
    recover: () => {
      // Never once this page has hidden or recorded: the record is then this page's own.
      if (recovered || leaving || recorded !== null || !session.alive()) return;
      const e = io.owed.read();
      if (!e) {
        recovered = true;
        return;
      }
      if (!io.canWrite()) return;
      const same = JSON.stringify(e), account = io.commit?.account();
      const sameOwed = () => io.commit?.account() === account && JSON.stringify(io.owed.read()) === same;
      const clear = () => {
        recovered = true;
        if (!sameOwed()) return;
        io.owed.forget();
        if (e.commit && e.retired && account !== undefined) releaseCommit(e.commit, account);
      };
      if (e.commit) {
        if (!io.commit || eligibility !== 0) return;
        const generation = eligibility, permission = authoring;
        const valid = () => eligibility === generation && authoring === permission && session.alive() && io.canWrite() && sameOwed();
        let told: typeof recovering = null;
        void io.commit.recover({ ...e, commit: e.commit }, valid, (from, to) => {
          recovering = told = { cueId: e.cueId, from, to };
        }).then(settled => {
          if (settled) clear();
        }, () => {}).finally(() => {
          if (recovering === told) recovering = null;
        });
        return;
      }
      const cue = io.record(e.cueId);
      if (!cue || holds(cue, e.fields) || !e.bases.some(base => holds(cue, base))) {
        clear();
        return;
      }
      void io.writeCue(e.cueId, e.fields, cue).then(saved => { if (saved) clear(); });
    },
    rebased,
    pressed: (press, from, to) => {
      rebased(from, to);
      const owed = recorded !== null ? io.owed.read() : null;
      if (owed?.cueId === press.cueId && JSON.stringify(owed) === recorded) {
        io.owed.keep({ ...owed, fields: typedUnderPress(owed.fields, press) });
        recorded = JSON.stringify(io.owed.read());
      }
      const d = part.get();
      if (!d || d.cueId !== press.cueId) return;
      const next: DraftPart = { ...d, values: typedUnderPress(fieldsOf(d), press).values };
      const commit = commits.get(d);
      if (commit) commits.set(next, commit);
      for (const sending of unanswered) if (sending.draft === d) sending.draft = next;
      replaceDraft(next);
    },
    carried: (cueId, from, to, oneText, rowFields) => {
      const d = part.get();
      if (!d || d.cueId !== cueId) return true;
      const text = carriedCueText(from, fieldsOf(d), to, oneText, rowFields);
      if (!text) return false;
      const next: DraftPart = { cueId, label: text.label, note: text.note ?? '', values: text.values };
      // Another text than the one a save may have left a receipt for, so a later revision of the typing.
      const stream = startedFrom?.cueId === cueId ? commits.get(d)?.stream : undefined;
      const commit = stream && { stream, id: { stream: stream.id, revision: ++stream.revision } };
      if (commit) commits.set(next, commit);
      const sent = [...unanswered].filter(sending => sending.draft === d);
      for (const sending of sent) sending.draft = next;
      if (startedFrom?.cueId === cueId) {
        // Each text the store may hold under the typing holds their change too from here on. The
        // newest one listed is this page's own save read back (a hide's, #4200): it changes none of
        // them, since a reload drops a save still committing and the store then holds the text before
        // it. An older one is a teammate putting back what was typed here earlier.
        const newest = startedFrom.texts[startedFrom.texts.length - 1];
        if (!newest || cueFieldsKey(newest.text) !== cueFieldsKey(to)) {
          for (const entry of startedFrom.texts) entry.text = carriedCueText(from, entry.text, to) ?? entry.text;
          startedFrom.original = carriedCueText(from, startedFrom.original, to) ?? to;
          // What the store holds now, which no receipt of this typing names (`bases`). Before the saves not yet
          // answered: one that lands over it drops it.
          const { texts } = startedFrom;
          if (stream && !texts.some(entry => entry.moved && cueFieldsKey(entry.text) === cueFieldsKey(to))) {
            const open = [...unanswered].map(sending => (sending.entry ? texts.indexOf(sending.entry) : -1)).filter(at => at >= 0);
            texts.splice(open.length ? Math.min(...open) : texts.length, 0, { text: to, moved: true });
          }
        }
        const owed = recorded !== null ? io.owed.read() : null;
        const fields = owed?.cueId === cueId && JSON.stringify(owed) === recorded ? carriedCueText(from, owed.fields, to) : null;
        if (owed && fields) {
          io.owed.keep({ ...owed, bases: bases(), fields, ...(commit && { commit: commit.id }) });
          recorded = JSON.stringify(io.owed.read());
        }
      }
      // A draft that owes nothing (a hide saved it) gives way to the record, which holds its text.
      replaceDraft(pending || sent.length ? next : null);
      if (!sent.length) carriedOn(commit, true);
      return true;
    },
    listen: (adapters) => {
      // Hidden, going or pausing: what is owed is saved; when the page may go it is also recorded
      // where a reload cannot drop it.
      const offHide = adapters.onPageHide((going, closing) => {
        if (going) { leaving = true; eligibility++; }
        else authoring++;
        retain(going);
        if (closing) retire(startedFrom?.stream);
      });
      // Back: the record stays (the hide's save may still be committing), and the operator's own
      // drops count again.
      const offShown = adapters.onPageShown(() => {
        leaving = false;
      });
      const offFlush = adapters.onFlushAsked(() => void flush());
      const offPress = adapters.onSendsFirstPress((down) => {
        pressing = down;
        if (!down) release();
      });
      // The page stops showing this draft (it left, or moved to another production): what is owed
      // is saved at once, as when the page hides.
      return () => {
        offHide();
        offShown();
        offFlush();
        offPress();
        pressing = false;
        // What is held is saved at once by `retain`; the history it would close moves on anyway.
        dropHeld();
        retain();
      };
    },
  };
}
