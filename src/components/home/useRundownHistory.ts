import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { beginTeamRundownEdit, bindTeamCueDraft, commitTeamRundownEdit, flushTeamProduction, restoreTeamRundown, subscribeTeamState, getTeamState, confirmedTeamCueText, type TeamRundownReceipt } from '../../backend/teamProductions';
import { canAuthorAccount, commitDurableReceipt, captureDurableWrites, libraryInUse, isDurableStoreActive, unsettledWrites, type DurableWriteReceipt } from '../../model/durableStore';
import { loadEditableShow, loadShows, recoverPersonalCueDraft, restorePersonalRundown, type CueDraftWriteOptions, type EditAnswer, type Show } from '../../model/shows';
import { heldReader, type DurableValue } from '../../model/heldRecords';
import { ownTeamEditIn } from '../../model/teamOutbox';
import type { CueFields, CueRecord, OwedEdit } from '../../control/cueDraft';
import type { DraftCommitId } from '../../model/cueDraftCommit';
import { rowsChosen } from '../../model/rowChoice';
import { draftSaveOrder } from '../../model/draftSaveOrder';
import { pressedText, pressing, typedUnderPress, type CuePress } from '../../model/cuePress';
import { RundownHistory, carriedCueText, cueFieldsKey, cueKeyFields, cueTakenWhole, cueTextKey, textLanded, landedReplacement, pressStep, rundownSlice, rundownView, sameRundown, RUNDOWN_CHANGED, type RundownSlice } from '../../model/rundownHistory';

type WriteResult = Pick<EditAnswer, 'shows' | 'error' | 'edited'> & { refused?: string | null };
/** `ready`: the snapshot was taken in queue order, after every write queued before the group (#2394). */
type Group = { key: string; before: RundownSlice; after: RundownSlice; valid: boolean; ready: boolean; at: number; emptied?: number };
/** What a write that failed is called, asked once it is known what of it stayed. */
type Failed = string | (() => string);
type Typing = {
  cueId: string;
  text: string | null;
  staged?: { text: string; committedText?: () => string | null; commit?: DraftCommitId };
  retaining?: Promise<boolean>;
  /** The newest closing save of this typing not yet answered, in a production of one account: until then the page
   *  shows this typing's own text, which is no change made elsewhere (#5476). `seen`: as it was before the save. */
  closing?: { seen?: Show };
  /** The cue as the page last knew it, for the parts of it that are not text. */
  cue?: CueRecord;
  /** The production the typing was last judged against: a row that somebody chose since is a change, also
   *  where it left this cue's text as it was (#5372). */
  seen?: Show;
  /** Each time a teammate's change to other parts of this cue moved the typing's base (#4125), or a
   *  press of this page wrote into it (#4592): a save queued before it still holds the cue's old text
   *  for those parts, and is brought onto them; null when both changed one part. */
  carried: ((text: CueFields) => CueFields | null)[];
};
type PendingTeamEdit = { before: RundownSlice; after: RundownSlice; label: string; at: number; receipt: TeamRundownReceipt; group?: Group; closed: boolean; confirming: boolean; emptied?: number };

type ObserveCue = (cue: CueRecord) => void;
/** `carry` brings a queued save's text onto what teammates changed beside it since (#4125); null when
 *  they changed what it typed, and the write is then refused as changed elsewhere. */
type DraftWrite = (expectedText: string, options?: CueDraftWriteOptions, carry?: (fields: CueFields) => CueFields | null) => WriteResult;
/** `again`: refused because the cue changed elsewhere, and that change was taken in under the typing: the same
 *  queued save writes it once more (#5476). */
type DraftSave = { typing: Typing; confirm?: ObserveCue; commit?: DraftCommitId; again?: boolean };

function receiptCue(bytes: DurableValue | null, show: Show, cueId: string): CueRecord | undefined {
  try {
    const value = show.teamId ? JSON.parse(bytes as string | null ?? 'null') : heldReader('spx-gfx-shows')<Show[] | null>(bytes ?? 'null');
    const stored: Show | undefined = show.teamId
      ? ownTeamEditIn(value, show.id)?.local : value?.find((candidate: Show) => candidate.id === show.id);
    if (stored?.id === show.id && stored.teamId === show.teamId) return stored.cues?.find(cue => cue.id === cueId);
  } catch { /* An unreadable snapshot cannot confirm a draft. */ }
}

function draftReceipt(receipts: readonly DurableWriteReceipt[], show: Show, cueId: string, text: string) {
  for (const receipt of receipts) {
    const cue = receiptCue(receipt.value, show, cueId);
    if (cue && cueFieldsKey(cue) === text) return receipt;
  }
  return undefined;
}

function committedCue(receipt: DurableWriteReceipt, show: Show, cueId: string) {
  return receiptCue(receipt.committedValue ? receipt.committedValue() : receipt.value, show, cueId);
}

function stagedCue(text: string, receipt: DurableWriteReceipt, show: Show, cueId: string, commit?: DraftCommitId): NonNullable<Typing['staged']> {
  const stored = receipt.committedValue;
  return { text, commit, committedText: !show.teamId && stored ? () => {
    const cue = receiptCue(stored(), show, cueId);
    return cue ? cueFieldsKey(cue) : null;
  } : undefined };
}

/** Every productions write already handed to the store has committed or failed: the mirror then
 *  holds what the store does, unless a write after them changed it. */
const stagedWritesSettled = () => Promise.all(unsettledWrites('spx-gfx-shows').map(write => write.settled));

/** How long an Undo waits for a press on its way: a send is given up well before that. */
const PRESS_WAIT_MS = 10_000;
const nameOf = (direction: 'undo' | 'redo') => (direction === 'undo' ? 'Undo' : 'Redo');
const cueTextOf = (cue: CueRecord): CueFields => ({ label: cue.label, note: cue.note ?? null, values: cue.values });

/** One authoring queue and one history per mounted production/account. Persistence stays in
 * the model/backend; this hook records only exact acknowledged results and never dispatches air. */
export function useRundownHistory(
  show: Show | null,
  update: Dispatch<SetStateAction<Show[]>>,
  /** `lost`: a cue whose typed text was refused. It is gone unless the editor still holds it. */
  note: (message: string | null, lost?: string) => void,
  safety: (expected: RundownSlice, replacement: RundownSlice) => string | null,
  cancelDraft: () => void,
  /** The typing's base moved under it by a write that was not its own (a recovery, another write of
   *  this page): the cue draft moves the base its owed edit is recorded over with it (#2885). */
  rebased?: (from: CueRecord, to: CueRecord) => void,
  /** A write of this page changed the rundown, other than a typed cue's save: before and after. */
  edited?: (before: RundownSlice, after: RundownSlice) => void,
  /** A teammate changed the typed cue's text: whether the typing can go on over it (#4125). */
  carried?: (cueId: string, from: CueFields, to: CueFields, oneText: boolean, rowFields: readonly string[]) => boolean,
  /** A press of this page wrote values into its cue: the typing there takes them too (#4592). */
  pressedInto?: (press: CuePress, from: CueRecord, to: CueRecord) => void,
  /** An Undo or Redo is about to store this rundown, or did not (null). The store can announce it, and
   *  the page draw it, before the answer is back. */
  restoring?: (to: RundownSlice | null) => void,
) {
  const identity = JSON.stringify([show?.id, show?.teamId, libraryInUse()]);
  const owner = useRef(identity); owner.current = identity;
  const history = useRef(new RundownHistory());
  const group = useRef<Group | null>(null);
  const pendingTeam = useRef<PendingTeamEdit | null>(null);
  /** When this page's newest rundown edit was made. */
  const editedAt = useRef(0);
  /** When its newest typing began or went on. */
  const typedAt = useRef(0);
  const epoch = useRef({ value: 0 });
  /** Where each typed save stands among the operations queued so far, in order (#2589). */
  const [saveOrder] = useState(draftSaveOrder);
  const queue = useRef({ identity, count: 0, tail: Promise.resolve() as Promise<unknown> });
  if (queue.current.identity !== identity) queue.current = { identity, count: 0, tail: Promise.resolve() };
  const refusals = useRef(0);
  const callbacks = useRef({ update, note, safety, cancelDraft, rebased, edited, carried, pressedInto, restoring }); callbacks.current = { update, note, safety, cancelDraft, rebased, edited, carried, pressedInto, restoring };
  const shown = useRef(show); shown.current = show;
  const [, redraw] = useState(0);
  const changed = () => redraw(n => n + 1);
  const fresh = () => (show ? loadEditableShow(show.id, show.teamId) : undefined);
  /** The cue being typed and its text as this page last knew it (#2572): taken when typing starts
   *  on a cue, moved by every write of this page (gone with the cue), and kept through every change
   *  made elsewhere that leaves that text alone. Cleared when the typing is discarded. */
  const typing = useRef<Typing | null>(null);
  const keptAt = useRef<RundownSlice | null>(null);
  const lifetime = useRef({ generation: 0 });
  /** What a press of this page is taken into besides the steps (`cuePress`): the groups not yet a step, the
   *  typings with a save on its way, and each save or Undo under way, for the rundowns it compares with. */
  const underWay = useRef({
    groups: new Set<Group>(),
    typings: new Set<Typing>(),
    /** Added by the one operation that runs, and cleared as it ends. */
    saves: new Set<(press: CuePress, take: (slice: RundownSlice) => RundownSlice) => void>(),
  });
  const writingPress = useRef(false);
  /** Presses sent and not yet written into their cue, or not to be (`pressOut`). */
  const pressesOut = useRef(new Set<Promise<void>>());
  /** The Undos and Redos pressed and not done yet: how many, and the last one's wait for such a press,
   *  which the next one waits behind. */
  const asked = useRef({ count: 0, wait: Promise.resolve() });
  /** What the Undos and Redos of this page last put into a field, and which one did. */
  const restored = useRef({ count: 0, fields: new Map<string, { at: number; value: string | undefined }>() });
  const matchesTyping = (draft: Typing | null, now: RundownSlice | null): boolean =>
    !!now && !!draft && draft.text !== null && cueTextKey(now, draft.cueId) === draft.text;
  const discardDraft = () => {
    if (typing.current) typing.current.text = null;
    typing.current = null;
    callbacks.current.cancelDraft();
  };
  /** A history invalidation can leave the current draft and the other queued drafts valid. */
  const invalidate = (message = RUNDOWN_CHANGED, keepAt: RundownSlice | null = null) => {
    history.current.clear(); if (group.current) { group.current.valid = false; underWay.current.groups.delete(group.current); } group.current = null; pendingTeam.current = null;
    epoch.current.value++; keptAt.current = keepAt; if (!keepAt) discardDraft(); callbacks.current.note(message); changed();
  };
  /** What the rundown should be by the history alone, under any open group or pending team save. */
  const recorded = () => history.current.peek('undo')?.after ?? history.current.peek('redo')?.before ?? keptAt.current;
  /** Move `active`'s base to `to`'s text of its cue, telling the cue draft when the typing is not the
   *  write's own: its owed edit must be recorded over the text the store now holds (#2885). */
  const moveTyping = (active: Typing, from: RundownSlice, to: RundownSlice, own: boolean) => {
    const was = from.cues?.find(cue => cue.id === active.cueId), now = to.cues?.find(cue => cue.id === active.cueId);
    // A typing goes with its cue.
    if (!now) { active.text = null; return; }
    active.cue = now;
    const text = cueFieldsKey(now);
    if (active.text === text) return;
    active.text = text;
    if (!own && was) callbacks.current.rebased?.(was, now);
  };
  /** The fields of the typed cue that now hold another row, which somebody chose since the typing was last judged:
   *  a figure typed for one row never goes on over another (#5372, M6). */
  const rowFieldsOf = (active: Typing | null, found?: Show): string[] => {
    const now = active?.seen?.datasets?.length ? found ?? fresh() : undefined;
    return now && active ? rowsChosen(active.seen!, now).flatMap(row => row.fields).filter(f => f.cueId === active.cueId).map(f => f.field) : [];
  };
  /** The cue values that a write of this page changed, laid over what the typing was last judged against. */
  const ownWrite = (active: Typing | null, before: Pick<RundownSlice, 'cues'>, after: Pick<RundownSlice, 'cues'>) => {
    if (!active?.seen?.cues) return;
    const was = new Map(before.cues.map(cue => [cue.id, cue.values])), is = new Map(after.cues.map(cue => [cue.id, cue.values]));
    active.seen = { ...active.seen, cues: active.seen.cues.map(cue => {
      const [from, to] = [was.get(cue.id), is.get(cue.id)];
      if (!from || !to) return cue;
      const values = { ...cue.values };
      for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
        if (from[key] === to[key]) continue;
        if (key in to) values[key] = to[key]; else delete values[key];
      }
      return { ...cue, values };
    }) };
  };
  /** Whether the typing's cue is as the typing knew it, and no row was chosen under it. */
  const untouched = (active: Typing | null, now: RundownSlice | null, rowFields: readonly string[]) => matchesTyping(active, now) && rowFields.length === 0;
  /** Another computer, window or person changed other parts of the cue being typed (#4125, #5476): move the
   *  typing onto that text, both kept. False when they changed a part that was typed too, removed
   *  the cue, or changed one a team merge takes whole (model/teamShowMerge.ts `mergeCue`), which ends
   *  the typing as before (D3). */
  const carryTyping = (active: Typing | null, now: RundownSlice | null, rowFields = rowFieldsOf(active), record = fresh()): boolean => {
    const key = active && now ? cueTextKey(now, active.cueId) : null;
    if (!active || active.text === null || !now || key === null) return false;
    const cue = now.cues.find(c => c.id === active.cueId)!;
    if (!active.cue || cueTakenWhole(active.cue, cue)) return false;
    const from = cueKeyFields(active.text), to = cueKeyFields(key);
    const oneText = Object.values(record?.resultCues ?? {}).includes(cue.id);
    if (!callbacks.current.carried?.(active.cueId, from, to, oneText, rowFields)) return false;
    active.carried.push(text => carriedCueText(from, text, to, oneText, rowFields));
    active.text = key;
    active.seen = record;
    active.cue = cue;
    return true;
  };
  /** `found`: the production `now` was read from, where the caller has it. */
  const changedElsewhere = (now: RundownSlice | null, found = fresh()) => {
    const active = typing.current, rowFields = rowFieldsOf(active, found);
    const own = !!active?.closing && !!now && cueTextKey(now, active.cueId) === active.staged?.text;
    const kept = own || untouched(active, now, rowFields) || carryTyping(active, now, rowFields, found);
    if (kept && !own && active) active.cue = now?.cues.find(cue => cue.id === active.cueId);
    invalidate(RUNDOWN_CHANGED, kept ? now : null);
  };
  const reconcile = () => {
    if (owner.current !== identity || queue.current.count || writingPress.current || typing.current?.closing) return;
    // Nothing to judge the store against: no step, open group, kept slice or pending team save.
    // Reading and copying the whole production here would only be thrown away, and it runs inside
    // every write's own task, so a Take pressed meanwhile waited behind it (#2509).
    // The pending branch below changes no group or step before the final check, so one read serves both.
    const pending = pendingTeam.current, expected = group.current?.after ?? recorded();
    if (!pending && !expected) return;
    // A fresh read owned here, so it is judged and kept without the copy (#3189).
    const current = fresh();
    const now = current ? rundownView(current) : null;
    const same = (slice: RundownSlice) => !!now && sameRundown(now, slice);
    if (pending) {
      if (!current || !now || (!same(pending.after) && !same(pending.before))) { changedElsewhere(now, current); return; }
      if (same(pending.before)) pendingTeam.current = null;
      else {
        // A failed team save retains its outbox and its old stacks. Only its own exact later
        // acknowledgement may become a step; inverse stays unavailable while it is unconfirmed.
        const state = getTeamState();
        if (!state.saving[current.id] && state.heads[current.id] && pending.receipt.token && state.heads[current.id].updatedAt !== pending.receipt.token && !pending.confirming) {
          pending.confirming = true;
          void enqueue(async () => {
            const error = await commitTeamRundownEdit(pending.receipt, () => pending.after);
            if (pendingTeam.current !== pending) return false;
            if (error) { invalidate(error); return false; }
            pendingTeam.current = null;
            if (pending.group && !pending.closed && pending.group.valid) pending.group.after = pending.after;
            else record(pending.before, pending.after, pending.label, pending.at, pending.emptied);
            callbacks.current.note(null); return true;
          }, false);
        }
        return;
      }
    }
    if (expected && !same(expected)) changedElsewhere(now, current);
  };
  useEffect(() => {
    const retained = history.current, generation = epoch.current, session = lifetime.current;
    retained.clear(); group.current = null; pendingTeam.current = null; generation.value++;
    for (const way of Object.values(underWay.current)) way.clear();
    changed();
    const onChange = () => reconcile();
    const off = subscribeTeamState(onChange);
    window.addEventListener('spx-data-changed', onChange);
    const pause = () => {
      session.generation++;
      invalidate('Account editing paused. Undo history was cleared.');
    };
    window.addEventListener('noacg-account-authoring', pause);
    return () => {
      session.generation++; generation.value++; retained.clear();
      off(); window.removeEventListener('spx-data-changed', onChange);
      window.removeEventListener('noacg-account-authoring', pause);
    };
    // A session follows this identity, never a render's mutable show object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  /** `draft`: the typed cue's save, which a cleared history does not void; `perform` judges it
   *  against the rundown it finds (#2572, D5). `quiet`: an operation that changes nothing drawn and
   *  needs no typed save written before it, so it takes no place among them (#2589). */
  function enqueue<T>(operation: () => Promise<T>, stale: T, { draft = false, quiet = false } = {}): Promise<T> {
    const generation = epoch.current.value, held = queue.current, session = lifetime.current.generation;
    const canFinish = () => held === queue.current && session === lifetime.current.generation;
    held.count++; if (!quiet) { saveOrder.queued(); changed(); }
    const result = held.tail.then(async () => {
      if (!canFinish() || (!draft && generation !== epoch.current.value) || !canAuthorAccount()) return stale;
      return operation();
    }).catch((error: unknown) => {
      if (canFinish() && (draft || generation === epoch.current.value)) callbacks.current.note(error instanceof Error ? error.message : 'The rundown edit was not saved.');
      return stale;
    });
    held.tail = result.finally(() => { held.count--; if (canFinish()) { underWay.current.saves.clear(); if (!quiet) changed(); reconcile(); } });
    return result;
  }
  function record(before: RundownSlice, after: RundownSlice, label: string, at?: number, emptied?: number) {
    const result = history.current.record(before, after, label, at, asked.current.count ? emptied : undefined);
    if (result === 'too-large') callbacks.current.note('This edit is too large to undo. Undo history was cleared.');
    changed();
  }
  const perform = async (write: (options?: CueDraftWriteOptions) => WriteResult, label: string, held?: Group, failed: Failed = label, save?: DraftSave, at = Date.now(), stored?: () => void): Promise<boolean> => {
    const draft = save?.typing ?? null;
    const current = fresh(); if (!current) return false;
    let before = rundownSlice(current);
    // A typing group whose history was cleared no longer says what the rundown should be (D5).
    if (held && (!held.valid || !held.ready)) held = undefined;
    let pending = pendingTeam.current;
    const expected = pending?.after ?? held?.after ?? recorded();
    let keptNote = !!draft && !!keptAt.current;
    if (draft && !matchesTyping(draft, before)) {
      draft.text = null;
      changedElsewhere(before);
      if (!current.teamId && save?.commit) callbacks.current.note(RUNDOWN_CHANGED, draft.cueId);
      return false;
    }
    if (expected && !sameRundown(before, expected)) {
      changedElsewhere(before);
      if (!draft) return false;
      keptNote = true;
      pending = null; held = undefined;
    }
    const session = lifetime.current.generation, queueAtWrite = queue.current, generation = epoch.current.value;
    const activeAtWrite = typing.current;
    const ownsWrite = () => session === lifetime.current.generation && queueAtWrite === queue.current;
    const team = current.teamId ? beginTeamRundownEdit(current.id) : null;
    const key = team ? 'spx-gfx-team-outbox' : 'spx-gfx-shows';
    // A press of this page while the save is out belongs to it (#4592).
    const presses: CuePress[] = [];
    let intended: RundownSlice | null = null, stagedText: string | null = null, emptied: number | undefined;
    const takePress = (press: CuePress, take: (slice: RundownSlice) => RundownSlice) => {
      presses.push(press);
      if (intended) {
        const step = { before, after: intended, emptied };
        pressStep(step, press, take);
        ({ before, after: intended, emptied } = step);
      } else before = take(before);
      if (stagedText !== null && press.cueId === draft?.cueId) stagedText = cueFieldsKey(pressedText(cueKeyFields(stagedText), press));
    };
    underWay.current.saves.add(takePress);
    const captured = captureDurableWrites(key, () => write({ commit: save?.commit }));
    const result = captured.result;
    const own = (s: Show) => s.id === current.id && s.teamId === current.teamId;
    // An edit that names its production changed no other, and the write has told the page of itself.
    const edited = result.edited && own(result.edited) ? result.edited : undefined;
    callbacks.current.update(edited ? shows => shows.map(s => (s.id === edited.id ? edited : s)) : result.shows);
    const intendedShow = edited ?? result.shows.find(own);
    intended = intendedShow ? rundownSlice(intendedShow) : null;
    if (!save && intended) callbacks.current.edited?.(before, intended);
    let error = result.refused ?? result.error;
    stagedText = draft && !error && intended ? cueTextKey(intended, draft.cueId) : null;
    const receipt = draft && stagedText !== null ? draftReceipt(captured.receipts, current, draft.cueId, stagedText) : undefined;
    if (!error && draft && !receipt) {
      error = 'This rundown save has not been confirmed.';
    }
    const staged = !error && draft && receipt && stagedText !== null ? stagedCue(stagedText, receipt, current, draft.cueId, save?.commit) : undefined;
    if (draft && staged) {
      draft.staged = staged;
      if (team) bindTeamCueDraft(team, draft.cueId, staged.text);
    }
    for (const receipt of captured.receipts) {
      const failed = await commitDurableReceipt(receipt);
      error ??= failed;
    }
    if (!error && !team && intended && !sameRundown(before, intended) && !captured.receipts.length) error = 'This rundown save has not been confirmed.';
    if (!ownsWrite()) return false;
    const locallyAccepted = !error;
    if (locallyAccepted) stored?.();
    if (!error && team && intended && (pending || !sameRundown(before, intended))) error = await commitTeamRundownEdit(team, () => intended!);
    if (!ownsWrite()) return false;
    const localCue = draft && receipt && locallyAccepted && !team ? committedCue(receipt, current, draft.cueId) : undefined;
    const pressedCue = (cue: CueRecord): CueRecord => presses.reduce((held, press) => (press.cueId === cue.id ? { ...held, values: pressedText(cueTextOf(held), press).values } : held), cue);
    if (localCue && draft) {
      save?.confirm?.(localCue);
      if (matchesTyping(draft, before)) draft.text = cueFieldsKey(pressedCue(localCue));
      // A later local transaction can temporarily hide this commit in the mirror. Wait for
      // those already staged writes before judging the visible history or discarding typing.
      if (cueTextKey(fresh() ?? {}, draft.cueId) !== draft.text) {
        await stagedWritesSettled();
      }
    }
    // A closing save made meanwhile shows its own text until it is answered.
    if (draft && !team && error === RUNDOWN_CHANGED) await stagedWritesSettled();
    if (draft && draft.staged === staged) draft.staged = undefined;
    if (!ownsWrite()) return false;
    const accepted = fresh();
    const acceptedSlice = accepted ? rundownSlice(accepted) : null;
    // What this write itself changed is no row chosen elsewhere. What others changed meanwhile still is.
    if (locallyAccepted && intended) for (const saved of new Set([draft, activeAtWrite, typing.current])) ownWrite(saved, before, intended);
    const confirmedText = team && draft && stagedText !== null
      ? error === RUNDOWN_CHANGED ? confirmedTeamCueText(team, draft.cueId, stagedText) : !error ? stagedText : null
      : localCue ? cueFieldsKey(pressedCue(localCue)) : null;
    const actualCue = draft && accepted?.cues?.find(cue => cue.id === draft.cueId);
    let typedLanded = Boolean(actualCue && confirmedText !== null && cueFieldsKey(actualCue) === confirmedText);
    if (team && actualCue && typedLanded && locallyAccepted && (!error || error === RUNDOWN_CHANGED)) save?.confirm?.(actualCue);
    // The team merged a teammate's change to other parts of this cue into the save (#4125): the typed
    // text is in, and any typing since goes on over the merged text.
    const acceptedText = acceptedSlice && draft ? cueTextKey(acceptedSlice, draft.cueId) : null;
    const joined = !!team && !!draft && locallyAccepted && stagedText !== null && acceptedText !== null
      && acceptedText !== stagedText && confirmedText === null && matchesTyping(draft, before)
      && textLanded(cueKeyFields(draft.text!), cueKeyFields(stagedText), cueKeyFields(acceptedText));
    if (joined && draft) {
      draft.text = stagedText;
      draft.cue = intended?.cues.find(cue => cue.id === draft.cueId);
      typedLanded = confirmedTeamCueText(team, draft.cueId, acceptedText) !== null;
      if (carryTyping(draft, acceptedSlice) && typedLanded && actualCue) save?.confirm?.(actualCue);
    }
    // In a production of one account the receipt says that the save is in the library, whatever was stored on
    // top of it before the answer (#5476). The typing goes on over that where it left the typed text alone.
    if (!team && draft && locallyAccepted && confirmedText !== null && acceptedText !== confirmedText) {
      typedLanded = true;
      if (acceptedText !== null && draft.text === confirmedText
        && textLanded(cueKeyFields(cueTextKey(before, draft.cueId)!), cueKeyFields(confirmedText), cueKeyFields(acceptedText))) carryTyping(draft, acceptedSlice);
    }
    // Advance only the drafts this write knew, over text that is still the accepted text.
    if (locallyAccepted && intended && acceptedSlice) {
      for (const saved of new Set([draft, activeAtWrite])) {
        if (!saved || !matchesTyping(saved, before)) continue;
        const text = saved === draft && confirmedText !== null ? confirmedText : cueTextKey(intended, saved.cueId);
        if (cueTextKey(acceptedSlice, saved.cueId) === text) moveTyping(saved, before, acceptedSlice, saved === draft);
      }
    }
    // The history moved while the save was out: a change made elsewhere. A stored typed text whose
    // cue is untouched counts as sent; anything else is as today (D5, D6).
    if (generation !== epoch.current.value) return !error && typedLanded;
    callbacks.current.update(loadShows());
    if (error) {
      // The team confirmed a revision holding this save merged with a change made elsewhere: the
      // typed text is on the server; the history is cleared with the typing kept (D5). A storage or
      // network failure, or a refusal, is as today (D6).
      if (draft && error === RUNDOWN_CHANGED) {
        // In a production of one account nobody merges the refused save: taken in under the typing, the
        // change is written over at once, also where the editor shows another cue by now (#5476).
        if (save?.commit && !team && !matchesTyping(draft, acceptedSlice) && carryTyping(draft, acceptedSlice)) {
          save.again = true;
          invalidate(RUNDOWN_CHANGED, acceptedSlice);
          return false;
        }
        changedElsewhere(acceptedSlice);
        if (save?.commit && !team) callbacks.current.note(RUNDOWN_CHANGED, draft.cueId);
        return !!team && locallyAccepted && typedLanded;
      }
      if (team && intended && accepted && acceptedSlice && sameRundown(acceptedSlice, intended) && !sameRundown(before, intended)) {
        pendingTeam.current = { before: pending?.before ?? held?.before ?? before, after: intended, label, at: held?.at ?? at, receipt: team, group: held, closed: !held, confirming: false, emptied: held?.emptied ?? emptied };
      }
      // Told of already, and in the rundown: the team's own sign says that it is not saved there yet.
      if (stored && locallyAccepted) {
        if (error === RUNDOWN_CHANGED) changedElsewhere(acceptedSlice);
        return false;
      }
      refusals.current += 1;
      callbacks.current.note(result.refused ?? `${typeof failed === 'string' ? failed : failed()}: ${error}`); return false;
    }
    if (!intended || !accepted || !acceptedSlice || !sameRundown(acceptedSlice, intended)) {
      // Changed elsewhere while the save was out: the typed text that landed stays typed (D5).
      changedElsewhere(acceptedSlice);
      return typedLanded;
    }
    pendingTeam.current = null; keptAt.current = null;
    if (!keptNote) callbacks.current.note(null);
    if (held) { if (held.valid) { if (pending) held.before = pending.before; held.after = intended; held.emptied = emptied ?? held.emptied; } }
    else record(pending?.before ?? before, intended, label, at, emptied);
    return true;
  };
  const closeGroup = (): Promise<boolean> => {
    const held = group.current; group.current = null;
    if (!held) return Promise.resolve(true);
    const closed = enqueue(async () => {
      if (!held.valid || !held.ready) return false;
      if (pendingTeam.current?.group === held) { pendingTeam.current.closed = true; return false; }
      const current = fresh();
      const now = current ? rundownSlice(current) : null;
      if (!now || !sameRundown(now, held.after)) { changedElsewhere(now); return false; }
      record(held.before, held.after, 'Edit cue', held.at, held.emptied); return true;
    }, false);
    void closed.then(() => underWay.current.groups.delete(held));
    return closed;
  };
  const beginGroup = (key: string, freshCue: CueRecord | null) => {
    // An idle save can clear the draft while the undo group stays open.
    if (freshCue) typing.current = { cueId: freshCue.id, text: cueFieldsKey(freshCue), cue: freshCue, seen: shown.current ?? undefined, carried: [] };
    editedAt.current = typedAt.current = Date.now();
    if (group.current?.key === key) { group.current.at = editedAt.current; return; }
    void closeGroup();
    const current = fresh(); if (!current) return;
    const slice = rundownSlice(current);
    const opened: Group = { key, before: slice, after: slice, valid: true, ready: false, at: editedAt.current };
    group.current = opened;
    underWay.current.groups.add(opened);
    // The snapshot is taken in queue order: a write still queued (the save a selection change
    // started) lands first, so it is never read as a change made elsewhere that drops this typing (#2394).
    // What it finds is judged first, as `reconcile` would have: a change made elsewhere while the
    // queue was busy is never taken in as this group's starting point.
    if (!queue.current.count) opened.ready = true;
    else void enqueue(async () => {
      const found = fresh(); if (!found || !opened.valid) return false;
      const now = rundownSlice(found);
      const expected = pendingTeam.current ? null : recorded();
      if (expected && !sameRundown(now, expected)) { changedElsewhere(now); return false; }
      opened.before = opened.after = now; opened.ready = true; return true;
    }, false, { draft: true, quiet: true });
    // A restored draft can already be open before the history sees its first edit.
    const cueId = key.slice(0, key.indexOf(':'));
    if (typing.current?.cueId !== cueId) typing.current = { cueId, text: cueTextKey(slice, cueId), cue: slice.cues.find(cue => cue.id === cueId), seen: current, carried: [] };
    changed();
  };
  const writeDraft = (cueId: string, write: DraftWrite, recoveredFrom?: CueRecord, confirm?: ObserveCue, commit?: DraftCommitId, laterSaves?: () => number): Promise<boolean> => {
    const draft: Typing | null = recoveredFrom ? { cueId, text: cueFieldsKey(recoveredFrom), carried: [] } : typing.current;
    if (draft?.cueId !== cueId) return Promise.resolve(false);
    const held = group.current ?? undefined, label = held ? 'Edit cue' : 'Save cue';
    const session = lifetime.current.generation, queueAtWrite = queue.current;
    const carriedAt = draft.carried.length, at = recoveredFrom ? undefined : editedAt.current;
    let overtaken: (() => boolean) | undefined;
    const saved = enqueue(async () => {
      while (draft.retaining) await draft.retaining;
      for (;;) {
        // Later saves of this typing follow this one in the queue with newer text (#2589, D9).
        if (overtaken?.()) return false;
        // A change that arrived while this save waited is taken in first (#4125).
        const found = recoveredFrom ? undefined : fresh();
        const now = found ? rundownView(found) : null;
        const rowFields = rowFieldsOf(draft, found);
        const ended = !untouched(draft, now, rowFields) && !carryTyping(draft, now, rowFields, found);
        const expectedText = draft.text;
        if (session !== lifetime.current.generation || queueAtWrite !== queue.current || expectedText === null) return false;
        // `perform` refuses a text that differs; this one is the same text under another row.
        if (ended && matchesTyping(draft, now)) { draft.text = null; changedElsewhere(now); return false; }
        const carry = (fields: CueFields) => draft.carried.slice(carriedAt)
          .reduce<CueFields | null>((text, bring) => text && bring(text), fields);
        const save: DraftSave = { typing: draft, confirm, commit };
        if (await perform(options => write(expectedText, options, carry), label, held, label, save, at)) return true;
        // Each further try answers one more change made elsewhere.
        if (!save.again || !canAuthorAccount()) return false;
      }
    }, false, { draft: true });
    underWay.current.typings.add(draft);
    void saved.then(() => underWay.current.typings.delete(draft));
    if (laterSaves) overtaken = saveOrder.saved(draft, laterSaves);
    return saved;
  };
  const recoverDraft = (edit: OwedEdit & { commit: DraftCommitId }, stillOwed: () => boolean, writing?: (from: CueFields, to: CueFields) => void): Promise<boolean> => {
    const id = show?.id, scope = lifetime.current.generation;
    if (!id || show?.teamId) return Promise.resolve(false);
    const owns = () => owner.current === identity && lifetime.current.generation === scope;
    const valid = () => owns() && stillOwed();
    return enqueue(async () => {
      if (!valid()) return false;
      const result = await recoverPersonalCueDraft(id, edit, valid, writing);
      if (!owns()) return result.settled;
      callbacks.current.update(loadShows());
      if (!result.settled && valid() && result.error) callbacks.current.note(result.error);
      // A later write of this page can hide the recovered text in the mirror: a hide-time save made
      // while the recovery was committing, which its transaction then refuses (#2885). Judge once the
      // writes already staged have settled, as `perform` does after its own commit.
      if (result.change && cueTextKey(fresh() ?? {}, edit.cueId) !== cueTextKey(result.change.after, edit.cueId)) {
        await stagedWritesSettled();
        if (!owns()) return result.settled;
        callbacks.current.update(loadShows());
      }
      // A recovery that landed is a step even once no longer owed: typing that starts while it is
      // out stops it being owed, and its write was judged inside the transaction (#2839).
      const current = result.change && fresh();
      const now = current ? rundownSlice(current) : null;
      if (result.change && now) {
        const { before, after } = result.change;
        // Typing begun on the text the recovery replaced moves with it while its cue holds the
        // recovered text, as `perform` moves the typing active at its write: the typing is saved
        // over the recovered text, one Undo apart.
        const active = typing.current, recoveredText = cueTextKey(after, edit.cueId);
        if (active?.cueId === edit.cueId && active.text !== null && active.text === cueTextKey(before, edit.cueId)
          && cueTextKey(now, edit.cueId) === recoveredText) {
          moveTyping(active, before, now, false);
          ownWrite(active, before, after);
        }
        // A step only for exactly what it wrote; a change made elsewhere folded into the recovery's
        // starting point is never taken in. A change since it landed is judged later, as any is.
        if (sameRundown(now, after)) {
          const expected = recorded();
          if (expected && !sameRundown(expected, before)) changedElsewhere(now);
          else record(before, after, 'Save cue');
        }
      }
      return result.settled;
    }, false, { draft: true });
  };
  /** A closing write may follow the exact local result of this draft's checked write. */
  const retainDraft = (cueId: string, write: DraftWrite, confirm?: ObserveCue, commit?: DraftCommitId): false | Promise<boolean> => {
    const draft = typing.current;
    const current = fresh(), account = libraryInUse();
    if (!current || draft?.cueId !== cueId || draft.text === null || JSON.stringify([current.id, current.teamId, account]) !== identity) return false;
    const before = cueTextKey(current, cueId);
    if (before === null || (before !== draft.text && before !== draft.staged?.text)) return false;
    const key = current.teamId ? 'spx-gfx-team-outbox' : 'spx-gfx-shows';
    const prior = draft.staged;
    const predecessor = before === prior?.text ? prior : undefined;
    const session = lifetime.current.generation;
    const ownsWrite = () => libraryInUse() === account && owner.current === identity && session === lifetime.current.generation;
    // The write tells the page of itself at once, before it is known to land.
    const closing = current.teamId ? undefined : { seen: draft.seen }, earlier = draft.closing;
    draft.closing = closing;
    let captured: ReturnType<typeof captureDurableWrites<WriteResult>>;
    try {
      captured = captureDurableWrites(key, () => write(before, {
        committedPredecessor: predecessor?.committedText, expectedPredecessor: predecessor?.commit?.revision, commit,
      }));
    } catch (error) { draft.closing = earlier; throw error; }
    const { result, receipts } = captured;
    const stored = result.shows.find(show => show.id === current.id && show.teamId === current.teamId);
    const text = cueTextKey(stored ?? {}, cueId);
    const receipt = text === null ? undefined : draftReceipt(receipts, current, cueId, text);
    if (result.error || result.refused || text === null || !receipt) { draft.closing = earlier; return false; }
    const staged = stagedCue(text, receipt, current, cueId, commit);
    draft.staged = staged;
    ownWrite(draft, { cues: current.cues ?? [] }, { cues: stored?.cues ?? [] });
    const settled = Promise.all(receipts.map(commitDurableReceipt)).then(errors => {
      const cue = libraryInUse() === account && !errors.some(Boolean) ? committedCue(receipt, current, cueId) : undefined;
      const actual = cue ? cueFieldsKey(cue) : null;
      const accepted = ownsWrite() && actual !== null && cueTextKey(fresh() ?? {}, cueId) === actual;
      if (cue && (!current.teamId || accepted)) confirm?.(cue);
      if (draft.staged === staged) {
        draft.staged = undefined;
        if (accepted && draft.text !== null) draft.text = actual;
      }
      if (closing) {
        // Refused: what it would have written is no row chosen elsewhere.
        if (draft.closing === closing) {
          draft.closing = undefined;
          if (!cue) draft.seen = closing.seen;
        } else if (!cue && draft.closing) draft.closing.seen = closing.seen;
      }
      return accepted;
    });
    draft.retaining = settled;
    void settled.then(() => {
      if (draft.retaining !== settled) return;
      draft.retaining = undefined;
      if (!current.teamId && typing.current === draft) reconcile();
    });
    return settled;
  };
  /** `at`: when it was asked for, where that is before this call. `stored`: told once this browser holds the write,
   *  before a team has taken it. The caller then says what came of it. */
  const write = (mutation: () => WriteResult, label: string, failed: Failed = label, at = Date.now(), stored?: () => void): Promise<boolean> => {
    void closeGroup();
    editedAt.current = Math.max(editedAt.current, at);
    return enqueue(() => perform(mutation, label, undefined, failed, undefined, at, stored), false);
  };
  /** Whether a write asked for now runs at once: no write of this page is out, nor a team's answer awaited. */
  const idle = () => !queue.current.count && !pendingTeam.current;
  /** `askedAt`: when it was pressed, and `waited` when it then waited for a press on air. A step that such
   *  a press took since is not passed over for the one below it. */
  const restore = (direction: 'undo' | 'redo', askedAt = Infinity, waited = false): Promise<boolean> => {
    let editsFrom = waited ? askedAt : Infinity;
    // Typing begun while this waited is never dropped for it, and an edit made in the waits that a press
    // on air brings is not the step that was meant.
    const editedSince = () => {
      if (typedAt.current <= askedAt && editedAt.current <= editsFrom) return false;
      callbacks.current.note(`The rundown was edited meanwhile. Press ${nameOf(direction)} again.`);
      return true;
    };
    if (editedSince()) return Promise.resolve(false);
    void closeGroup();
    return enqueue(async () => {
      editsFrom = Math.min(editsFrom, Date.now());
      const entry = history.current.meant(direction, askedAt); if (!entry) return false;
      let expected = direction === 'undo' ? entry.after : entry.before;
      let replacement = direction === 'undo' ? entry.before : entry.after;
      const presses: CuePress[] = [];
      const takePress = (press: CuePress, take: (slice: RundownSlice) => RundownSlice) => {
        presses.push(press); expected = take(expected); replacement = take(replacement);
      };
      underWay.current.saves.add(takePress);
      // A press just made may still be on its way to the team.
      if (show?.teamId) await flushTeamProduction(show.id);
      if (editedSince() || history.current.peek(direction) !== entry) return false;
      const current = fresh();
      if (!current || !sameRundown(rundownView(current), expected)) { invalidate(); return false; }
      const refused = callbacks.current.safety(expected, replacement);
      if (refused) { callbacks.current.note(refused); return false; }
      discardDraft();
      const scope = owner.current, generation = epoch.current.value;
      const valid = () => scope === owner.current && generation === epoch.current.value && canAuthorAccount() && !callbacks.current.safety(expected, replacement);
      callbacks.current.restoring?.(replacement);
      const since = presses.length, asked = [expected, replacement] as const;
      let result = current.teamId
        ? await restoreTeamRundown(current.id, ...asked, valid, () => presses.slice(since))
        : await restorePersonalRundown(current.id, ...asked, valid);
      // A press stored meanwhile stops a personal one: again, over what it wrote.
      const stands = () => { const held = fresh(); return !!held && sameRundown(rundownView(held), expected); };
      for (let seen = since, again = 0; !current.teamId && result.status !== 'saved' && presses.length > seen && again < 3 && valid() && stands(); again++) {
        seen = presses.length;
        result = await restorePersonalRundown(current.id, expected, replacement, valid);
      }
      if (scope !== owner.current || generation !== epoch.current.value) { callbacks.current.restoring?.(null); return false; }
      callbacks.current.update(loadShows());
      const accepted = fresh();
      if (result.status !== 'saved') {
        callbacks.current.restoring?.(null);
        if (!accepted || !sameRundown(rundownView(accepted), expected) || result.error === RUNDOWN_CHANGED) invalidate();
        else callbacks.current.note(!current.teamId && presses.length > since ? `${nameOf(direction)} was not saved. Press it again.` : result.error);
        return false;
      }
      // What the restore lands as: the replacement less any hidden word (W11, `replaceRundown`). The
      // history keeps that, so the next step compares against what is stored.
      const landed = landedReplacement(current, replacement);
      const at = ++restored.current.count;
      for (const cue of landed.cues) {
        const was = expected.cues.find(one => one.id === cue.id)?.values ?? {};
        for (const key of new Set([...Object.keys(was), ...Object.keys(cue.values)])) {
          if (was[key] !== cue.values[key]) restored.current.fields.set(`${cue.id}:${key}`, { at, value: cue.values[key] });
        }
      }
      if (!accepted || !sameRundown(rundownView(accepted), landed)) { invalidate(); return false; }
      callbacks.current.edited?.(expected, landed);
      if (typing.current?.seen) typing.current.seen = accepted;
      history.current.accepted(direction, entry, landed); callbacks.current.note(`✓ ${direction === 'undo' ? 'Undid' : 'Redid'}: ${entry.label}`); changed(); return true;
    }, false);
  };
  /** VALUES THIS PAGE'S OWN PRESS WRITES INTO CUES (#4592): a goal, a plus or minus, a Reset, or a row chosen for
   *  several cues, in one write. No step, and no change made elsewhere: every rundown kept here takes them, and so
   *  does the typing in such a cue. `over`: also where the field was typed in. */
  const cuePress = (writes: readonly Pick<CuePress, 'cueId' | 'values'>[], write: () => void, over = false) => {
    const pending = pendingTeam.current, expected = group.current?.after ?? recorded(), way = underWay.current;
    if (!pending && !expected && !typing.current && !way.saves.size && !way.typings.size) { write(); return; }
    // What changed elsewhere before the press is judged first. With a save on its way, that save judges it.
    reconcile();
    const read = () => { const held = fresh()?.cues; return writes.map(({ cueId }) => held?.find(cue => cue.id === cueId)); };
    const before = read();
    writingPress.current = true;
    try { write(); } finally { writingPress.current = false; }
    const after = read();
    if (writes.some(({ values }, i) => !before[i] || !after[i] || Object.entries(values).some(([key, value]) => after[i]!.values[key] !== value))) { reconcile(); return; }
    writes.forEach(({ cueId, values }, i) => {
      const from = before[i]!, to = after[i]!;
      const made: CuePress = { cueId, values: { ...values }, was: Object.fromEntries(Object.keys(values).map(key => [key, from.values[key]])), ...(over ? { over } : {}) };
      const take = pressing(made);
      history.current.press(made, take);
      for (const held of new Set([...way.groups, ...(group.current ? [group.current] : []), ...(pendingTeam.current ? [pendingTeam.current] : [])])) {
        pressStep(held, made, take);
      }
      if (keptAt.current) keptAt.current = take(keptAt.current);
      for (const save of way.saves) save(made, take);
      for (const draft of new Set([...way.typings, ...(typing.current ? [typing.current] : [])])) {
        if (draft.cueId !== cueId || draft.text === null) continue;
        draft.text = cueFieldsKey(pressedText(cueKeyFields(draft.text), made));
        if (draft.staged) draft.staged.text = cueFieldsKey(pressedText(cueKeyFields(draft.staged.text), made));
        if (draft.cue) draft.cue = { ...draft.cue, values: { ...draft.cue.values, ...made.values } };
        draft.carried.push(text => typedUnderPress(text, made));
      }
      // A row that this page chose is no change made elsewhere, in whatever cue of it.
      for (const draft of new Set([...way.typings, ...(typing.current ? [typing.current] : [])])) {
        ownWrite(draft, { cues: [from] }, { cues: [{ ...from, values: { ...from.values, ...made.values } }] });
      }
      callbacks.current.pressedInto?.(made, from, to);
    });
    if (!asked.current.count) history.current.prune();
    changed();
  };
  /** A press has been sent; the answer is told when its values are in the cue, or will not be. */
  const pressOut = (): (() => void) => {
    let done!: () => void;
    const out = new Promise<void>(resolve => { done = resolve; });
    pressesOut.current.add(out);
    return () => { pressesOut.current.delete(out); done(); };
  };
  /** Whether there is a step that way to take, read from the stacks as they stand. */
  const can = (direction: 'undo' | 'redo') => {
    const current = shown.current;
    const available = !!current && canAuthorAccount() && (!!current.teamId || isDurableStoreActive());
    return available && !pendingTeam.current &&
      (direction === 'undo' ? !!history.current.peek('undo') || !!group.current : !!history.current.peek('redo'));
  };
  /** Undo or Redo pressed. A press while a write is still landing waits for it and is then judged on
   *  the history as it stands: a write's queue ends a moment after its durable save settles, and the
   *  last render's flags lag that end, so judging the press there dropped it in silence (#1649).
   *  `before` runs first (the draft's save); false stops the step. `instead` is asked once the steps
   *  pressed before this one are done, and true means it took the press. Answers whether the key was taken. */
  const press = (direction: 'undo' | 'redo', before: () => Promise<boolean>, instead?: () => boolean): boolean => {
    if (queue.current.count === 0 && !can(direction)) return false;
    const held = queue.current, session = lifetime.current.generation;
    // A press on its way sends a figure that this step must not put back: it is in the cue first (#4592).
    const out = [...pressesOut.current], asks = asked.current, waited = out.length > 0 || asks.count > 0;
    const written = out.length
      ? Promise.race([Promise.all(out).then(() => true), new Promise<boolean>(resolve => setTimeout(resolve, PRESS_WAIT_MS, false))])
      : Promise.resolve(true);
    const ready = asks.wait.then(() => written);
    asks.wait = ready.then(() => {});
    asks.count++;
    // What it saves first was made before it.
    const saved = before(), askedAt = Date.now();
    void (async () => {
      if (!(await saved)) return;
      const inTime = await ready;
      if (!inTime) {
        if (held === queue.current && session === lifetime.current.generation) callbacks.current.note(`A value is still on its way. Press ${nameOf(direction)} again.`);
        return;
      }
      let tail: Promise<unknown>;
      do await (tail = held.tail); while (instead && tail !== held.tail);
      if (held !== queue.current || session !== lifetime.current.generation) return;
      if (instead?.()) return;
      if (can(direction)) await restore(direction, askedAt, waited);
    })().finally(() => { if (!--asks.count) history.current.prune(); });
    return true;
  };
  /** Whether Undo has an edit made after `at`, one still being typed or saved included. */
  const newerThan = (at: number): boolean =>
    group.current || queue.current.count > 0 || pendingTeam.current
      ? editedAt.current > at
      : can('undo') && history.current.peek('undo')!.at > at;
  return {
    newerThan, idle,
    write, writeDraft, recoverDraft, retainDraft, beginGroup, closeGroup, restore, press, cuePress, pressOut,
    /** How many Undos and Redos landed, and what one since `count` put into a field. */
    restores: () => restored.current.count,
    restoredSince: (count: number, cueId: string, key: string): { value: string | undefined } | undefined => {
      const last = restored.current.fields.get(`${cueId}:${key}`);
      return last && last.at > count ? last : undefined;
    },
    hasUnstoredDraft: (cueId: string, text: CueFields) => cueTextKey(fresh() ?? {}, cueId) !== cueFieldsKey(text),
    settle: async () => { await queue.current.tail; },
    /** How many writes were refused so far: a page about to be left asks whether one was since. */
    refusals: () => refusals.current,
  };
}
