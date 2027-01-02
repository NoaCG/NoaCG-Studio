import { storedCopy } from './heldRecords.ts';
import type { CueFields } from './cueDraftCommit';
import { sameDesign, stamped } from './copySettle.ts';
import type { Show, ShowCue, ShowFolder, PlayoutItem } from './shows';
import type { SavedGraphic } from './packets';
import { foldersContiguous, throughRefusal } from './showFolders.ts';
import { selectionFrozen, selectionKeep, selectionReadOnly } from './productionData.ts';
import { typedFrozen, typedKeep, typedValuesOf } from './ografTyped.ts';
import { scrubAudienceCues } from './quizCues.ts';
import { pressing, type CuePress } from './cuePress.ts';
import { controlFrozen, controlKeep, isControlCue, isServerCue, readLocked } from './controlCue.ts';

/** Only prepared rundown data. Air, publication, datasets and production metadata stay outside. */
export interface RundownSlice {
  cues: ShowCue[];
  folders: Omit<ShowFolder, 'collapsed'>[];
  graphics: SavedGraphic[];
  playoutItems: PlayoutItem[];
}

export const RUNDOWN_CHANGED = 'The rundown changed elsewhere. Undo history was cleared.';

export function rundownSlice(show: Show): RundownSlice {
  return storedCopy(rundownView(show));
}

/** `show`'s rundown without the copy: it shares `show`'s cues, graphics and playout items, so only
 *  a `show` the caller owns, such as one just read from the store, may be kept this way (#3189). */
export function rundownView(show: Show): RundownSlice {
  return {
    cues: show.cues ?? [],
    folders: (show.folders ?? []).map(({ collapsed: _collapsed, ...folder }) => folder),
    graphics: show.graphics,
    playoutItems: show.playoutItems ?? [],
  };
}

/** Whether two copies of a production are the same in everything that is not its rundown. */
export function sameOutsideRundown(a: Show, b: Show): boolean {
  const beside = ({ cues: _cues, graphics: _graphics, playoutItems: _items, folders, updatedAt: _at, ...rest }: Show) =>
    ({ ...rest, collapsed: (folders ?? []).filter(folder => folder.collapsed).map(folder => folder.id) });
  return sameKey(beside(a), beside(b));
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, ordered(v)]),
  );
  return value;
}
export const sliceKey = (slice: RundownSlice): string => JSON.stringify(ordered(slice));

/** What `JSON.stringify(ordered(...))` writes for `value` where it is a member: nothing for
 *  undefined, a function or a symbol; null for a number that is not finite. */
const absent = (value: unknown) => value === undefined || typeof value === 'function' || typeof value === 'symbol';
const scalar = (value: unknown) => (typeof value === 'number' && !Number.isFinite(value) ? null : value);
/** Whether `a` and `b` have the same `sliceKey`, found by walking them side by side: it stops at the
 *  first difference and builds no string, so a change made elsewhere to a production holding
 *  megabytes of pictures is judged without copying them (#3189). Slices are JSON-shaped (records
 *  read from the store, or their copies). One departure: two objects with the same members in
 *  another order are the same here even where `localeCompare` ties two of their keys. */
function sameKey(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const objectA = !!a && typeof a === 'object', objectB = !!b && typeof b === 'object';
  if (!objectA || !objectB) {
    if (objectA || objectB) return false;
    // In an array, an absent member is written as null.
    return scalar(absent(a) ? null : a) === scalar(absent(b) ? null : b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameKey(a[i], other[i])) return false;
    return true;
  }
  const one = a as Record<string, unknown>, two = b as Record<string, unknown>;
  let count = 0;
  for (const key of Object.keys(one)) {
    if (absent(one[key])) continue;
    count++;
    if (!Object.prototype.propertyIsEnumerable.call(two, key) || absent(two[key]) || !sameKey(one[key], two[key])) return false;
  }
  for (const key of Object.keys(two)) if (!absent(two[key])) count--;
  return count === 0;
}
/** Two JSON-shaped members alike, whatever order their own members are in. */
export const sameValue = (a: unknown, b: unknown): boolean => absent(a) || absent(b) ? absent(a) && absent(b) : sameKey(a, b);
export const sameRundown = (a: RundownSlice, b: RundownSlice): boolean => sameKey(a, b);

/** A cue's TEXT as the cue draft writes it (control/cueDraft.ts `fieldsOf`): label, note and values,
 *  as one comparable key (#2572). */
export const cueFieldsKey = (cue: { label: string; note?: string | null; values?: Record<string, string> }): string =>
  JSON.stringify(ordered({ label: cue.label, note: cue.note || null, values: cue.values ?? {} }));

export const cueTextKey = (rundown: Pick<Show, 'cues'>, cueId: string): string | null => {
  const cue = rundown.cues?.find((c) => c.id === cueId);
  return cue ? cueFieldsKey(cue) : null;
};

/** A text's parts as one flat map: its label, its note and each value. */
const textParts = (text: CueFields): Map<string, string | null> =>
  new Map<string, string | null>([['label', text.label], ['note', text.note || null], ...Object.entries(text.values).map(([k, v]) => [`value ${k}`, v] as const)]);

/** The typed text `mine`, begun over `from`, carried onto `to`, where a teammate changed other parts
 *  of the same cue (#4125): both sides' parts. Null when both changed one part to different things, or,
 *  with `oneText` (a question's result cue), when both changed the name or a value at all. Null too when
 *  `mine` changed one of `rowFields`, which now belong to another row that somebody chose (#5372). */
export function carriedCueText(from: CueFields, mine: CueFields, to: CueFields, oneText = false, rowFields: readonly string[] = []): CueFields | null {
  const [was, typed, now] = [textParts(from), textParts(mine), textParts(to)];
  const next = new Map(now);
  const theirsMoved = oneText && [...new Set([...was.keys(), ...now.keys()])].some(part => part !== 'note' && now.get(part) !== was.get(part));
  for (const part of new Set([...was.keys(), ...typed.keys()])) {
    if (typed.get(part) === was.get(part) || typed.get(part) === now.get(part)) continue;
    if (now.get(part) !== was.get(part) || (theirsMoved && part !== 'note') || rowFields.some(field => part === `value ${field}`)) return null;
    if (typed.has(part)) next.set(part, typed.get(part)!);
    else next.delete(part);
  }
  return {
    label: next.get('label')!, note: next.get('note') ?? null,
    values: Object.fromEntries([...next].filter(([k]) => k.startsWith('value ')).map(([k, v]) => [k.slice(6), v!])),
  };
}
/** Whether `now` holds every part `typed` changed from `before`, whatever else changed beside it. */
export function textLanded(before: CueFields, typed: CueFields, now: CueFields): boolean {
  const [was, mine, is] = [textParts(before), textParts(typed), textParts(now)];
  return [...new Set([...was.keys(), ...mine.keys()])].every(part => mine.get(part) === was.get(part) || is.get(part) === mine.get(part));
}

/** Cue members that say how the cue looks or runs, apart from its text. Members in one row are
 *  written against each other (a folder that plays through takes only some endings), so they go
 *  together; the rows are independent. */
export const CUE_SETTINGS: readonly (readonly (keyof ShowCue)[])[] = [
  ['hotkey'], ['accentColor'], ['imageFit'], ['adjust'], ['handOrdered'], ['onlyPressed'], ['askFirst'], ['playback', 'auto', 'delayMs', 'folderId', 'alsoIn'],
];
const MERGED_APART = new Set<string>(['id', 'label', 'note', 'values', ...CUE_SETTINGS.flat()]);
/** Whether a change from `was` to `now` touched a member written together with the cue's values (a
 *  message's receipt, a live candidate, what the cue drives, one a later version added): two edits of
 *  the cue are then not joined, by a team merge or by the typing (#4125). */
export function cueTakenWhole(was: object, now: object): boolean {
  const [a, b] = [was as Record<string, unknown>, now as Record<string, unknown>];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].some(key => !MERGED_APART.has(key) && !sameValue(a[key], b[key]));
}
/** The text a `cueFieldsKey` was made from. */
export const cueKeyFields = (key: string): CueFields => JSON.parse(key) as CueFields;
/** Whether a change made elsewhere left the text of the cue being typed as `expected` held it, the
 *  cue still there (#2572, D1). A move, a folder change or any other cue is elsewhere; its label,
 *  note, any of its values or its removal is not (D3). */
export const typedCueUnchanged = (cueId: string, now: RundownSlice, expected: RundownSlice): boolean => {
  const was = cueTextKey(expected, cueId);
  return was !== null && cueTextKey(now, cueId) === was;
};

export interface RundownLiveState { cues: ReadonlySet<string>; sources: ReadonlySet<string>; folders: ReadonlySet<string>; owesOut?: ReadonlySet<string>; unidentifiedServer: boolean }
/** An inverse changes preparation only. Refuse data that current air or a running folder uses. */
export function liveRundownRefusal(expected: RundownSlice, replacement: RundownSlice, live: RundownLiveState): string | null {
  for (const id of live.cues) {
    const before = expected.cues.find(c => c.id === id), after = replacement.cues.find(c => c.id === id);
    if (before && (!after || after.sourceId !== before.sourceId || after.source !== before.source)) return 'Take the affected cue off air before undoing this edit.';
  }
  // Locked again, a cue could not send the On Out its Take still owes (agent-whole-show L6).
  for (const id of live.owesOut ?? []) {
    const locked = (slice: RundownSlice) => !!readLocked(slice.cues.find(c => c.id === id)?.control);
    if (locked(replacement) && !locked(expected)) return 'Send the affected cue’s On Out before undoing its test.';
  }
  for (const id of live.sources) {
    const before = [...expected.graphics, ...expected.playoutItems].find(s => s.id === id);
    const after = [...replacement.graphics, ...replacement.playoutItems].find(s => s.id === id);
    // Its place and size do not touch air by themselves (the next Take or Update carries them), so
    // undoing an adjustment of a graphic on air is allowed (playout adjustments: "Undo").
    if (before && JSON.stringify(ordered(withoutAdjust(before))) !== JSON.stringify(ordered(after && withoutAdjust(after)))) return 'Take the affected source off air before undoing this edit.';
  }
  for (const id of live.folders) {
    const members = (slice: RundownSlice) => slice.cues.filter(c => c.folderId === id).map(c => c.id);
    if (JSON.stringify(members(expected)) !== JSON.stringify(members(replacement)) ||
        JSON.stringify(ordered(expected.folders.find(f => f.id === id))) !== JSON.stringify(ordered(replacement.folders.find(f => f.id === id)))) return 'Stop the affected folder before undoing this edit.';
  }
  if (live.unidentifiedServer && JSON.stringify(ordered(expected.playoutItems)) !== JSON.stringify(ordered(replacement.playoutItems))) return 'Clear the unidentified server output before undoing this edit.';
  return null;
}

function withoutAdjust<T extends object>(source: T): T {
  if (!('adjust' in source)) return source;
  const { adjust: _adjust, ...rest } = source as T & { adjust?: unknown };
  return rest as T;
}

export function rundownRefusal(slice: RundownSlice): string | null {
  const unique = (rows: readonly { id: string }[]) => rows.every(r => !!r.id) && new Set(rows.map(r => r.id)).size === rows.length;
  if (![slice.cues, slice.folders, slice.graphics, slice.playoutItems].every(unique)) return 'The saved rundown has duplicate or missing identifiers.';
  if (!foldersContiguous(slice.cues)) return 'The saved rundown splits a folder.';
  const graphics = new Set(slice.graphics.map(g => g.id)), items = new Set(slice.playoutItems.map(i => i.id));
  const folders = new Map(slice.folders.map(f => [f.id, f]));
  for (const cue of slice.cues) {
    // A control cue references no graphic and no server item (./controlCue.ts).
    if (!isControlCue(cue) && !(isServerCue(cue) ? items : graphics).has(cue.sourceId)) return 'The saved rundown references a missing source.';
    if (cue.folderId && !folders.has(cue.folderId)) return 'The saved rundown references a missing folder.';
    if (cue.folderId && folders.get(cue.folderId)?.mode === 'through') {
      const refused = throughRefusal(cue, slice.playoutItems, slice.cues.filter(c => c.folderId === cue.folderId));
      if (refused) return refused;
    }
  }
  // A folder made empty (#3382) waits for its first cue; any other with no cue is a broken record.
  if (slice.folders.some(f => f.empty !== true && !slice.cues.some(c => c.folderId === f.id))) return 'The saved rundown has an empty folder.';
  return null;
}

/** A pure replacement used by both conditional storage paths. Preserve current collapse state. */
export function replaceRundown(show: Show, expected: RundownSlice, replacement: RundownSlice): { show: Show | null; refused: string | null } {
  if (show.deleted || !sameRundown(rundownView(show), expected)) return { show: null, refused: RUNDOWN_CHANGED };
  const refused = rundownRefusal(replacement);
  if (refused) return { show: null, refused };
  const collapse = new Map((show.folders ?? []).map(f => [f.id, f.collapsed]));
  const copy = storedCopy(replacement);
  const next = {
    ...show, ...copy,
    folders: copy.folders.map(f => ({ ...f, ...(collapse.has(f.id) ? { collapsed: collapse.get(f.id) } : {}) })),
    updatedAt: new Date().toISOString(),
  };
  // W11 (interaction phase 6): an undo or redo that brings a cue back brings no hidden word with it.
  scrubAudienceCues(next);
  next.graphics = stampRestoredDesigns(show, next.graphics);
  // An undo is a write like any other, except that a cue it brings back keeps the selection the
  // record had: history copies are the record's own bytes. So does a cue whose live candidate the
  // writer moved (E7.2a): undone or redone, it goes back to the selection it had, a cue of a later
  // version excepted (`selectionFrozen` never rewrites one).
  const moved = new Map<string, string>();
  for (const cue of copy.cues) {
    const now = show.cues?.find((c) => c.id === cue.id);
    const to = JSON.stringify(cue.selection ?? null);
    if (now && JSON.stringify(now.selection ?? null) !== to && !selectionReadOnly(cue, show.collections)) moved.set(cue.id, to);
  }
  // So does a cue whose typed values the form changed (E2.1): undone or redone, it goes back to the
  // envelope the record had. Only between two envelopes this build reads: turning typed data on or
  // off is still refused here, and a later version's is never rewritten.
  const typedMoved = new Map<string, string>();
  for (const cue of copy.cues) {
    const now = show.cues?.find((c) => c.id === cue.id);
    const to = JSON.stringify(cue.typed ?? null);
    if (now && typedValuesOf(now.typed) && typedValuesOf(cue.typed) && JSON.stringify(now.typed) !== to) typedMoved.set(cue.id, to);
  }
  const restored = new Set(copy.cues.map((c) => c.id));
  const frozen = selectionFrozen(selectionKeep(show), next, restored, moved.size ? { cues: moved } : undefined) ?? typedFrozen(typedKeep(show), next, restored, typedMoved) ?? controlFrozen(controlKeep(show), next, restored);
  return frozen ? { show: null, refused: frozen } : { show: next, refused: null };
}

/** The rundown a restore of `replacement` onto `show` lands as: the replacement, with every hidden
 *  word taken off the cues carrying its question (W11). What a restore is checked against. */
export function landedReplacement(show: Show, replacement: RundownSlice): RundownSlice {
  const next = { ...show, ...storedCopy(replacement) } as Show;
  scrubAudienceCues(next);
  next.graphics = stampRestoredDesigns(show, next.graphics);
  return rundownSlice(next);
}

/** AN UNDO OR REDO OF A DESIGN IS THIS PAGE'S OWN DESIGN WRITE (live-publishing G1, Terms): a
 *  restored copy whose design differs from the one stored now is stamped, or the next send's settle
 *  would read it as an older page's pull and put the stored design back. The write
 *  (`replaceRundown`) and what the history records (`landedReplacement`) stamp alike, so the next
 *  step is not refused. */
function stampRestoredDesigns(show: Show, graphics: SavedGraphic[]): SavedGraphic[] {
  return graphics.map((g) => {
    const now = show.graphics.find((c) => c.id === g.id);
    return now && !sameDesign(now, g) && !stamped(g) ? { ...g, designAt: g.savedAt } : g;
  });
}

/** About how many characters `value` takes as JSON, from the length of its texts, without writing it. */
function size(value: unknown): number {
  if (typeof value === 'string') return value.length + 2;
  if (!value || typeof value !== 'object') return 5;
  if (Array.isArray(value)) return value.reduce<number>((n, v) => n + size(v) + 1, 2);
  return Object.entries(value).reduce((n, [key, v]) => n + key.length + 4 + size(v), 2);
}
/** Kept per slice, since a slice in the history never changes and every edit asks for all of them. */
const sizes = new WeakMap<RundownSlice, number>();
function sliceSize(slice: RundownSlice): number {
  let known = sizes.get(slice);
  if (known === undefined) sizes.set(slice, known = size(slice));
  return known;
}

/** `at`: when the edit was made (ms), so Undo can tell it from a newer press on air. */
export interface RundownHistoryEntry {
  before: RundownSlice; after: RundownSlice; label: string; at: number;
  /** When a press of this page left it nothing to undo (`pressStep`). */
  emptied?: number;
}
/** This page's own press (./cuePress.ts) taken into one edit, made or on its way: both its rundowns take
 *  the values. An edit that was only about them has nothing left to undo. */
export function pressStep(step: Pick<RundownHistoryEntry, 'before' | 'after' | 'emptied'>, press: CuePress, take = pressing(press)): void {
  const value = (slice: RundownSlice, key: string) => slice.cues.find(cue => cue.id === press.cueId)?.values[key];
  const moved = Object.keys(press.values).some(key => value(step.before, key) !== value(step.after, key));
  step.before = take(step.before); step.after = take(step.after);
  if (moved && sameRundown(step.before, step.after)) step.emptied = Date.now();
}
/** Session-local retention, with adjacent snapshots shared between entries. */
export class RundownHistory {
  undo: RundownHistoryEntry[] = [];
  redo: RundownHistoryEntry[] = [];
  readonly limit: number;
  readonly byteLimit: number;
  constructor(limit = 50, byteLimit = 20 * 1024 * 1024) { this.limit = limit; this.byteLimit = byteLimit; }
  clear(): void { this.undo = []; this.redo = []; }
  bytes(): number {
    const slices = new Set([...this.undo, ...this.redo].flatMap(e => [e.before, e.after]));
    return [...slices].reduce((n, s) => n + sliceSize(s), 0);
  }
  record(before: RundownSlice, after: RundownSlice, label: string, at = Date.now(), emptied?: number): 'recorded' | 'unchanged' | 'too-large' {
    const empty = sameRundown(before, after);
    if (empty && emptied === undefined) return 'unchanged';
    const previous = this.undo[this.undo.length - 1];
    const entry = { before: previous && sameRundown(previous.after, before) ? previous.after : storedCopy(before), after: storedCopy(after), label, at, ...(empty && { emptied }) };
    this.redo = [];
    this.undo.push(entry);
    while (this.undo.length > this.limit || this.bytes() > this.byteLimit) {
      this.undo.shift();
      if (!this.undo.length) { this.clear(); return 'too-large'; }
    }
    return 'recorded';
  }
  /** This page's own press: every rundown kept takes its values. */
  press(press: CuePress, take = pressing(press)): void {
    for (const entry of [...this.undo, ...this.redo]) pressStep(entry, press, take);
  }
  /** Drop the steps with nothing left to undo. They are kept only while an Undo pressed before waits. */
  prune(): void {
    this.undo = this.undo.filter(entry => entry.emptied === undefined);
    this.redo = this.redo.filter(entry => entry.emptied === undefined);
  }
  peek(direction: 'undo' | 'redo'): RundownHistoryEntry | undefined { return this[direction].filter(entry => entry.emptied === undefined).pop(); }
  /** The step an Undo or Redo pressed at `askedAt` means. None when a press took it since: the one below
   *  it was not asked for. */
  meant(direction: 'undo' | 'redo', askedAt: number): RundownHistoryEntry | undefined {
    for (;;) {
      const entry = this[direction][this[direction].length - 1];
      if (entry?.emptied === undefined) return entry;
      this[direction].pop();
      if (entry.emptied >= askedAt) return undefined;
    }
  }
  /** `landed` is the rundown the restore landed as when it differs from the snapshot it restored (a
   *  hidden word taken off a cue, W11): every snapshot equal to the restored one becomes `landed`,
   *  so the next step compares against what is really stored instead of clearing the history. */
  accepted(direction: 'undo' | 'redo', entry: RundownHistoryEntry, landed?: RundownSlice): void {
    if (this.peek(direction) !== entry) return;
    this[direction].splice(this[direction].indexOf(entry));
    const restored = direction === 'undo' ? entry.before : entry.after;
    if (landed && !sameRundown(landed, restored)) {
      for (const e of [...this.undo, ...this.redo, entry]) {
        if (sameRundown(e.before, restored)) e.before = landed;
        if (sameRundown(e.after, restored)) e.after = landed;
      }
    }
    this[direction === 'undo' ? 'redo' : 'undo'].push(entry);
  }
}
