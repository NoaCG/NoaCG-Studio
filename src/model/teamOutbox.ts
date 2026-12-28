import { durable, lastDurableWrite, libraryInUse } from './durableStore';
import type { Show } from './shows';
import type { TeamCueDraftText } from './teamShowMerge';

export interface PendingTeamEdit {
  token: string;
  base: Show;
  local: Show;
  teamId: string;
  updatedBy: string | null;
  cueDrafts?: TeamCueDraftText[];
  /** The edit times of earlier records sent from `token` that got no answer when this was written:
   *  the server may hold one of them (#4674). */
  sent?: string[];
  /** The tab that wrote it (#3092). While that tab is open the edit is its own to send; another
   *  tab restores it only once it has gone. Empty on an edit a build that named no tab wrote. */
  tab?: string;
}
/** This tab, for as long as the page lives. A reload is a new tab. */
const TAB = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
export function outboxTab(): string {
  return TAB;
}
const KEY = 'spx-gfx-team-outbox';
// ONE ENTRY PER PRODUCTION AND TAB (#3198). Two tabs of one account editing one production each
// keep their own pending edit in `tabs`, so neither overwrites the other's, and each confirms only
// its own. `edits` is the single slot per production that builds before #3198 wrote, and still
// write while one of them stays open: it is read as an entry of the tab it names ('' when it names
// none) and is left where it is until a tab takes it over, which moves it into `tabs`.
interface Outbox { v: 1; owner: string; edits: Record<string, PendingTeamEdit>; tabs?: Record<string, Record<string, PendingTeamEdit>> }

function check(id: string, edit: PendingTeamEdit): void {
  if (!edit || typeof edit.token !== 'string' || typeof edit.teamId !== 'string' || edit.base?.id !== id || edit.local?.id !== id || edit.local.teamId !== edit.teamId || !Array.isArray(edit.local.graphics) || !Array.isArray(edit.base.graphics)) {
    throw new Error('Pending team work has an unreadable record. Its saved data is preserved; export it before attempting recovery.');
  }
  if (edit.cueDrafts !== undefined && (!Array.isArray(edit.cueDrafts) || edit.cueDrafts.some(draft =>
    !draft || typeof draft.cueId !== 'string' || typeof draft.before !== 'string' || typeof draft.after !== 'string'
  ))) {
    throw new Error('Pending cue drafts cannot be read safely; export pending work before attempting recovery.');
  }
}

function read(owner: string): Outbox {
  if (owner !== libraryInUse()) throw new Error('Pending team work belongs to another account.');
  return parse(durable.getItem(KEY), owner);
}
function parse(raw: string | null, owner: string): Outbox {
  if (!raw) return { v: 1, owner, edits: {}, tabs: {} };
  const parsed = JSON.parse(raw) as Outbox;
  if (parsed.v !== 1 || parsed.owner !== owner || !parsed.edits || typeof parsed.edits !== 'object'
    || (parsed.tabs !== undefined && (!parsed.tabs || typeof parsed.tabs !== 'object'))) {
    throw new Error('Pending team work cannot be read by this build. Its saved data is preserved.');
  }
  for (const [id, edit] of Object.entries(parsed.edits)) check(id, edit);
  parsed.tabs ??= {};
  for (const [id, byTab] of Object.entries(parsed.tabs)) {
    if (!byTab || typeof byTab !== 'object') throw new Error('Pending team work has an unreadable record. Its saved data is preserved; export it before attempting recovery.');
    for (const [tab, edit] of Object.entries(byTab)) {
      check(id, edit);
      if (edit.tab !== tab) throw new Error('Pending team work has an unreadable record. Its saved data is preserved; export it before attempting recovery.');
    }
  }
  return parsed;
}
function serialize(box: Outbox): string {
  for (const [id, byTab] of Object.entries(box.tabs ?? {})) if (Object.keys(byTab).length === 0) delete box.tabs![id];
  return JSON.stringify(box);
}
/** Apply one tab's change of its own entries. Every tab writes this one record, and a tab's copy
 *  may be a moment behind another tab's write, so the change is applied again to what the store
 *  holds when the write lands: no tab puts back an entry another tab removed, or drops one it added. */
function change(owner: string, apply: (box: Outbox) => boolean): Promise<string | null> {
  const box = read(owner);
  if (!apply(box)) return Promise.resolve(null);
  durable.setItem(KEY, serialize(box), (current) => {
    const stored = parse(current, owner);
    return { value: apply(stored) ? serialize(stored) : current ?? serialize(stored) };
  });
  // Settled with null once the write landed, so the last `apply` is the one the store kept, or
  // with what went wrong.
  return lastDurableWrite(KEY)?.settled ?? Promise.resolve(null);
}
/**
 * Every pending edit of one production: this tab's first, then the others newest first, the older
 * builds' slot last. A restored edit whose save is refused merges onto the record, where the
 * record's side stands in a conflict, so the newest edit has to land first to stand.
 */
function entries(box: Outbox, id: string): PendingTeamEdit[] {
  const legacy = box.edits[id] ? [{ ...box.edits[id], tab: box.edits[id].tab ?? '' }] : [];
  // A tab's entry is written again by delete and add, so `tabs` holds them in the order last written.
  const all = [...Object.values(box.tabs?.[id] ?? {}).reverse(), ...legacy];
  return [...all.filter(edit => edit.tab === TAB), ...all.filter(edit => edit.tab !== TAB)];
}
/**
 * One pending edit per production, the one to act on next: this tab's own, else one a closed tab
 * left (a tab not in `open`), else another open tab's. The rest wait for a later read, after this
 * one has saved. Without `open` the earliest other edit comes first.
 */
export function pendingTeamEdits(owner: string, open?: ReadonlySet<string> | null): Record<string, PendingTeamEdit> {
  const box = read(owner);
  const next: Record<string, PendingTeamEdit> = {};
  for (const id of new Set([...Object.keys(box.tabs ?? {}), ...Object.keys(box.edits)])) {
    const all = entries(box, id);
    const pick = all.find(edit => edit.tab === TAB) ?? all.find(edit => !edit.tab || !open?.has(edit.tab)) ?? all[0];
    if (pick) next[id] = pick;
  }
  return next;
}
/** This tab's own pending edit of one production, read from the outbox's stored bytes. */
export function ownTeamEditIn(stored: unknown, id: string): PendingTeamEdit | undefined {
  const box = stored as Partial<Outbox> | null;
  return box?.tabs?.[id]?.[TAB];
}
/** Recovery stays available even if a newer or damaged outbox cannot be interpreted. */
export function exportPendingTeamWork(owner: string): string | null {
  if (owner !== libraryInUse()) throw new Error('Pending team work belongs to another account.');
  return durable.getItem(KEY);
}
/** Keep this tab's pending edit. Handed another tab's edit (`tab` names it), this tab takes it
 *  over: it moves to this tab, and that tab's entry goes, so no third tab restores it twice. An
 *  edit from the older builds' slot is taken only as it was read, else nothing is written. */
export function retainTeamEdit(owner: string, id: string, edit: PendingTeamEdit): void {
  void keep(owner, id, edit);
}
/**
 * Take over the edit a closed tab left (#3228). Resolves once the write has landed: with a way to
 * give it back when this tab holds it, else null. Null means another tab took it over first, and
 * sends it, or the write failed and the edit still waits where it was for a later read.
 */
export function takeOverTeamEdit(owner: string, id: string, edit: PendingTeamEdit): Promise<(() => void) | null> {
  return keep(owner, id, edit).then(where => where && (() => giveBack(owner, id, edit, where)));
}
/** Undo a takeover this tab can no longer act on: the edit goes back where it was taken from, so
 *  a later read restores it. This tab's entry goes too while it is still that edit. */
function giveBack(owner: string, id: string, edit: PendingTeamEdit, where: 'tabs' | 'slot'): void {
  const from = edit.tab ?? '';
  void change(owner, (box) => {
    if (where === 'slot' ? box.edits[id] !== undefined : box.tabs?.[id]?.[from] !== undefined) return false;
    const mine = box.tabs?.[id]?.[TAB];
    if (mine && JSON.stringify(mine.local) === JSON.stringify(edit.local)) delete box.tabs![id][TAB];
    // The older builds' slot is the only place an older build still open reads it from.
    if (where === 'slot') box.edits[id] = edit;
    else (box.tabs![id] ??= {})[from] = { ...edit, tab: from };
    return true;
  });
}
/** Write this tab's entry. Resolves with where a taken-over edit was taken from, or null when the
 *  write failed or another tab took the edit over first. */
function keep(owner: string, id: string, edit: PendingTeamEdit): Promise<'tabs' | 'slot' | null> {
  const from = edit.tab;
  const mine = { ...edit, tab: TAB };
  const kept = { ...mine, cueDrafts: mine.cueDrafts?.length ? mine.cueDrafts : undefined, sent: mine.sent?.length ? mine.sent : undefined };
  let seen: boolean | undefined;
  let held: 'tabs' | 'slot' | null = 'tabs';
  const settled = change(owner, (box) => {
    if (from !== undefined && from !== TAB) {
      const inTabs = box.tabs?.[id]?.[from] !== undefined;
      const slot = box.edits[id];
      const named = slot !== undefined && (slot.tab ?? '') === from;
      // An older build still open writes its newer revisions into the slot under the same name, so
      // the slot is taken only while it still holds the edit read (#3321). Holding another, it is
      // left for that build to send or a later read to take, and this tab does not hold the edit.
      const inSlot = named && JSON.stringify({ ...slot, tab: from }) === JSON.stringify(edit);
      if (named && !inSlot && !inTabs) {
        held = null;
        return false;
      }
      // Seen in this tab's copy but gone when the write lands: another tab took it over first,
      // so it is that tab's to send, and this tab keeps no copy for a later tab to send again.
      if (seen === undefined) seen = inTabs || inSlot;
      else if (seen && !inTabs && !inSlot) {
        held = null;
        return false;
      }
      held = inSlot && !inTabs ? 'slot' : 'tabs';
      if (inTabs) delete box.tabs![id][from];
      if (inSlot) delete box.edits[id];
    }
    const byTab = (box.tabs![id] ??= {});
    delete byTab[TAB];
    byTab[TAB] = kept;
    return true;
  });
  return settled.then(failure => (failure ? null : held), () => null);
}
/** A late acknowledgement may remove only the revision it actually saved, and only this tab's. */
export function acknowledgeTeamEdit(owner: string, id: string, local: Show): void {
  void change(owner, (box) => {
    if (JSON.stringify(box.tabs?.[id]?.[TAB]?.local) !== JSON.stringify(local)) return false;
    delete box.tabs![id][TAB];
    return true;
  });
}
/** The production itself was deleted by this account: every edit held for it goes with it. */
export function forgetTeamEdit(owner: string, id: string): void {
  void change(owner, (box) => {
    if (!(id in box.edits) && !box.tabs?.[id]) return false;
    delete box.edits[id];
    delete box.tabs![id];
    return true;
  });
}
