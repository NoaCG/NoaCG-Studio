// FOLDERS IN THE RUNDOWN (docs/CLIP_PLAYBACK_PLAN.md §7, phase 4): the rules that keep a folder's
// cues together in the flat cue list, and the way a record that breaks them is read.
//
// A folder holds no list of its cues. Each cue names its folder (`ShowCue.folderId`), and a folder's
// cues stand together in `Show.cues`, where the first of them places it. Every writer in ./shows.ts
// keeps them so through the steps below, and the team merge (./teamShowMerge.ts) gathers what a merge
// tore apart. A record from an older build can still hold a folder split in two, a folderId naming no
// folder, or a folder no cue names; the reader shows each as it is (`rundownRows`) and nothing
// reorders on read. The next move gathers it.
//
// AN EMPTY FOLDER (#3382) is one made with no cue, marked `empty` until its first cue joins: it has
// no cue to place it, so it stands after every cue, in `Show.folders` order, and a place naming it
// lands at the end of the list. Once a cue joins it loses the mark and is a folder like any other,
// which goes with its last cue.
//
// PURE, AND IMPORTING NOTHING BUT TYPES AND PURE MODULES, so both ./shows.ts and
// ./teamShowMerge.ts can import it and scripts/team-show-merge.test.mjs and
// scripts/show-folders.test.mjs run it in Node without a browser.
// Keep it that way: shows.ts brings the durable store with it. Only what is erasable TypeScript, and
// ES2020 (tsconfig `lib`).

import type { PlayoutItem, ShowCue, ShowFolder } from './shows';
import { isControlCue, isGraphicCue, isServerCue, readWanted } from './controlCue.ts';
import { shownControl } from './heldCue.ts';
import { inOrder, onlyPressed } from './onlyPressed.ts';

/** What these rules need of a cue: its id and the folder it names. */
export type FolderMember = Pick<ShowCue, 'id' | 'folderId'>;

/** How a folder plays, read safely: a word this build does not know (a newer build's) reads as One by
 *  one, which sends exactly what each of its cues sends. */
export function folderMode(folder: Pick<ShowFolder, 'mode'>): ShowFolder['mode'] {
  return folder.mode === 'through' || folder.mode === 'together' ? folder.mode : 'manual';
}

/** A new folder's name: `Folder N`, one past the highest N in use, so two folders made one after
 *  another are never both `Folder 3`, and a name in use is never given twice. */
export function nextFolderName(folders: readonly Pick<ShowFolder, 'name'>[] | undefined): string {
  let highest = 0;
  for (const f of folders ?? []) {
    const m = /^Folder (\d+)$/.exec(f.name.trim());
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return `Folder ${highest + 1}`;
}

/** The ids of the folders a record really has: each one named by a folder entry AND by a cue, or
 *  marked empty, waiting for its first cue. */
export function liveFolderIds(cues: readonly FolderMember[], folders: readonly Pick<ShowFolder, 'id' | 'empty'>[] | undefined): Set<string> {
  const named = namedFolderIds(cues);
  return new Set((folders ?? []).filter((f) => named.has(f.id) || f.empty === true).map((f) => f.id));
}

/** The folders that read as present and hold no cue: the ones made empty, drawn after every cue. */
export function emptyFolderIds(cues: readonly FolderMember[], folders: readonly Pick<ShowFolder, 'id' | 'empty'>[] | undefined): Set<string> {
  const named = namedFolderIds(cues);
  return new Set((folders ?? []).filter((f) => f.empty === true && !named.has(f.id)).map((f) => f.id));
}

/** Every folder id some cue names. */
function namedFolderIds(cues: readonly FolderMember[]): Set<string> {
  return new Set(cues.map((c) => c.folderId).filter((id): id is string => !!id));
}

/** The folder a cue reads as being in: the one it names when that folder exists, else none. */
export function folderIdOf(cue: FolderMember, live: ReadonlySet<string>): string | undefined {
  return cue.folderId && live.has(cue.folderId) ? cue.folderId : undefined;
}

/** Each folder that reads as present, with its cues in rundown order across every run of a split
 *  folder; a cue whose folderId names no folder is in none. */
export function membersByFolder<T extends FolderMember>(cues: readonly T[], folders: readonly Pick<ShowFolder, 'id'>[] | undefined): Map<string, T[]> {
  const live = liveFolderIds(cues, folders);
  const out = new Map<string, T[]>();
  for (const c of cues) {
    const id = folderIdOf(c, live);
    if (!id) continue;
    const members = out.get(id);
    if (members) members.push(c);
    else out.set(id, [c]);
  }
  return out;
}

/** A cue in `folderId`, or in none: every writer's one way to set or clear a cue's folder. */
function withFolder<T extends FolderMember>(cue: T, folderId: string | undefined): T {
  const { folderId: _was, ...rest } = cue;
  return (folderId ? { ...rest, folderId } : rest) as T;
}

/** Whether every folder's cues stand together in the flat list. */
export function foldersContiguous(cues: readonly FolderMember[]): boolean {
  const closed = new Set<string>();
  let open: string | undefined;
  for (const c of cues) {
    if (c.folderId !== open) {
      if (open) closed.add(open);
      if (c.folderId && closed.has(c.folderId)) return false;
      open = c.folderId;
    }
  }
  return true;
}

/**
 * GATHER each folder's cues at its first member's position, in their flat order: the cues of a
 * folder torn apart by an older build or a merge are brought together where the folder starts, and
 * everything else keeps its order. The same array comes back when nothing had to move.
 */
export function gatherFolders<T extends FolderMember>(cues: readonly T[]): readonly T[] {
  if (foldersContiguous(cues)) return cues;
  const byFolder = new Map<string, T[]>();
  for (const c of cues) {
    if (!c.folderId) continue;
    const members = byFolder.get(c.folderId);
    if (members) members.push(c);
    else byFolder.set(c.folderId, [c]);
  }
  const placed = new Set<string>();
  const out: T[] = [];
  for (const c of cues) {
    if (!c.folderId) out.push(c);
    else if (!placed.has(c.folderId)) {
      placed.add(c.folderId);
      out.push(...byFolder.get(c.folderId)!);
    }
  }
  return out;
}

/**
 * TIDY what a write left: a folder no cue names goes unless it is marked empty, waiting for its first
 * cue; a marked folder a cue names loses the mark, so from then on it goes with its last cue; a second
 * entry of one folder id goes (the first is the one read), and a folderId that names no folder is
 * cleared (the cue reads as in none anyway). Nothing is reordered. Returns what changed, and leaves
 * the arrays as they were when nothing did.
 */
export function pruneFolders<T extends FolderMember, F extends Pick<ShowFolder, 'id' | 'empty'>>(
  cues: readonly T[],
  folders: readonly F[] | undefined,
): { cues: readonly T[]; folders: readonly F[]; changed: boolean } {
  const all = folders ?? [];
  const live = liveFolderIds(cues, all);
  const named = namedFolderIds(cues);
  const seen = new Set<string>();
  const unique = all.filter((f) => !seen.has(f.id) && !!seen.add(f.id));
  const filled = all.some((f) => f.empty === true && named.has(f.id));
  let keptFolders = unique.length === all.length && all.length === live.size ? all : unique.filter((f) => live.has(f.id));
  if (filled) {
    keptFolders = keptFolders.map((f) => {
      if (f.empty !== true || !named.has(f.id)) return f;
      const { empty: _filled, ...rest } = f;
      return rest as F;
    });
  }
  let keptCues: readonly T[] = cues;
  if (cues.some((c) => c.folderId && !live.has(c.folderId))) {
    keptCues = cues.map((c) => (!c.folderId || live.has(c.folderId) ? c : withFolder(c, undefined)));
  }
  return { cues: keptCues, folders: keptFolders, changed: keptCues !== cues || keptFolders !== all };
}

/** Gather and prune in one step: what the merge runs on its result, and every move on the record. */
export function settleFolders<T extends FolderMember, F extends Pick<ShowFolder, 'id' | 'empty'>>(
  cues: readonly T[],
  folders: readonly F[] | undefined,
): { cues: readonly T[]; folders: readonly F[]; changed: boolean } {
  const pruned = pruneFolders(cues, folders);
  const gathered = gatherFolders(pruned.cues);
  return { cues: gathered, folders: pruned.folders, changed: pruned.changed || gathered !== pruned.cues };
}

/**
 * Why a cue cannot be in a Play-through folder, or null (plan §6.6): the folder plays its files one
 * after another on one slot, so only a clip or an audio file joins. A graphic is taken by the
 * operator, a server template has no end, and a still never ends. A clip whose kind the server's list
 * has not given yet may join; the folder's Take waits for its kind (control/serverPlayout.ts).
 * `others` are the folder's cues in order, which decide where it plays (`throughPlayer`),
 * and a clip that plays elsewhere - on the other server, or on the other vMix player - is refused.
 * One only for a press plays on its own place, so it neither meets this nor decides it.
 */
export function throughRefusal(
  cue: Pick<ShowCue, 'label' | 'source' | 'sourceId'> & { onlyPressed?: unknown },
  items: readonly ThroughItem[],
  others: readonly (Pick<ShowCue, 'source' | 'sourceId' | 'control'> & { onlyPressed?: unknown })[] = [],
): string | null {
  const what = throughMisfit(cue, items);
  if (what) return `${cue.label} is ${what}, and a folder that plays through plays clips and audio files only.`;
  if (onlyPressed(cue)) return null;
  const own = playsOn(items.find((i) => i.id === cue.sourceId));
  const folder = throughPlayer(inOrder(others), items);
  return folder === undefined || own === folder
    ? null
    : `${cue.label} plays on ${PLACE_WORDS[own ?? 'server']}, and this folder plays on ${PLACE_WORDS[folder ?? 'server']}. A folder that plays through keeps to one of them.`;
}

/** What the Play-through rules read of an item. */
type ThroughItem = Pick<PlayoutItem, 'id' | 'adapter' | 'kind' | 'mediaKind'>;

const PLACE_WORDS = { clips: 'the vMix player NoaCG Clips', audio: 'the vMix player NoaCG Audio', server: 'CasparCG' } as const;

/** The vMix player a clip plays on, by its kind (control/playoutLink.ts `itemSlot`), or null: it plays
 *  on a slot of CasparCG. */
const playsOn = (item: ThroughItem | undefined): 'clips' | 'audio' | null =>
  item?.adapter === 'vmix' ? (item.mediaKind === 'audio' ? 'audio' : 'clips') : null;

/** The vMix player a Play-through folder of these cues plays on, by the first that plays through; null
 *  when any plays on CasparCG, so a vMix clip an older record or a merge left there changes nothing of
 *  that folder's run; and undefined when none plays through. A cue only for a press is not in the run,
 *  so it decides only where a folder holds no other. */
export function throughPlayer(
  members: readonly (Pick<ShowCue, 'source' | 'sourceId' | 'control'> & { onlyPressed?: unknown })[],
  items: readonly ThroughItem[],
): 'clips' | 'audio' | null | undefined {
  const run = inOrder(members);
  const places = (run.length ? run : members).filter((c) => !throughMisfit(c, items)).map((c) => playsOn(items.find((i) => i.id === c.sourceId)));
  return places.includes(null) ? null : places[0];
}

/** What a cue is that keeps it out of a Play-through folder, in words (`a graphic`), or null. */
export function throughMisfit(
  cue: Pick<ShowCue, 'source' | 'sourceId' | 'control'>,
  items: readonly Pick<PlayoutItem, 'id' | 'kind' | 'mediaKind'>[],
): string | null {
  if (readWanted(cue.control)) return 'a clip without its file';
  if (isControlCue(cue)) return { osc: 'an OSC cue', http: 'an HTTP cue', midi: 'a MIDI cue', companion: 'a Companion cue', 'obs-scene': 'an OBS scene change' }[shownControl(cue.control)?.kind ?? 'osc'];
  if (isGraphicCue(cue)) return 'a graphic';
  const item = items.find((i) => i.id === cue.sourceId);
  if (!item) return 'a server file this production no longer lists';
  return item.kind !== 'media' ? 'a server template' : item.mediaKind === 'still' ? 'a still, which never ends' : null;
}

/** Where a block of cues may go back into a list without splitting a folder: `at` itself, or - when
 *  that falls inside a folder's run - the end of that run. Folders do not nest. */
function clearOfFolders(cues: readonly FolderMember[], at: number): number {
  let i = at;
  while (i > 0 && i < cues.length && cues[i].folderId && cues[i - 1].folderId === cues[i].folderId) i += 1;
  return i;
}

/**
 * NEW FOLDER FROM SELECTION (plan §7): the chosen cues, in their rundown order, become one folder
 * where the first of them stood - or, when that is inside another folder, right after that folder,
 * since folders do not nest. A chosen cue in another folder leaves it. Null when nothing is chosen.
 */
export function foldSelection<T extends FolderMember>(cues: readonly T[], ids: ReadonlySet<string>, folderId: string): T[] | null {
  const chosen = cues.filter((c) => ids.has(c.id));
  if (!chosen.length) return null;
  const rest = cues.filter((c) => !ids.has(c.id));
  const at = clearOfFolders(rest, cues.findIndex((c) => ids.has(c.id)));
  return [...rest.slice(0, at), ...chosen.map((c) => ({ ...c, folderId })), ...rest.slice(at)];
}

// ── EACH WRITER'S CUE-ORDER STEP. ./shows.ts runs these inside its writes, and
// scripts/show-folders.test.mjs pins that each keeps every folder whole. ──

/** The folder that the cues made for a button go to (docs/work-specs/dashboard-pages/new-button-rules.md N4). One id, so
 *  that two people who make their first at the same moment get one folder. */
export const BUTTONS_FOLDER = 'buttons';

/** An append: at the end, in no folder, so it never lands inside one; before the buttons' folder while that stands last. */
export function appendCue<T extends FolderMember>(cues: readonly T[], cue: T): T[] {
  let at = cues.length;
  while (at > 0 && cues[at - 1].folderId === BUTTONS_FOLDER) at -= 1;
  return [...cues.slice(0, at), withFolder(cue, undefined), ...cues.slice(at)];
}

/** Right after the cue `afterId`, in that cue's folder, so the folder's run goes on through it; at
 *  the end, in no folder, when that cue is gone. Duplicate's step. */
export function insertAfter<T extends FolderMember>(cues: readonly T[], afterId: string, cue: T): T[] {
  const at = cues.findIndex((c) => c.id === afterId);
  if (at < 0) return appendCue(cues, cue);
  return [...cues.slice(0, at + 1), withFolder(cue, cues[at].folderId), ...cues.slice(at + 1)];
}

/** Remove a folder and keep its cues where they stand, in no folder. */
export function unfold<T extends FolderMember>(cues: readonly T[], folderId: string): T[] {
  return cues.map((c) => (c.folderId === folderId ? withFolder(c, undefined) : c));
}

/** What a drag moves: one cue, a whole folder with its cues, or a selection of cues (a
 *  shift-click range) as one block (docs/CLIP_PLAYBACK_PLAN.md §20.2). */
export type Movable = { cueId: string } | { folderId: string } | { cueIds: readonly string[] };

/**
 * Where a drag puts it. `before`/`after` a cue joins that cue's folder, or none; `into` a folder puts
 * a cue last in it; `beforeFolder`/`afterFolder` put it beside a whole folder, in none; `end` is the
 * end of the rundown, in none.
 */
export type Place =
  | { before: string }
  | { after: string }
  | { into: string }
  | { beforeFolder: string }
  | { afterFolder: string }
  | { end: true };

/** First and last index of a folder's run in a list where it is whole, or null when it has no cue. */
function runOf(cues: readonly FolderMember[], folderId: string): [number, number] | null {
  const first = cues.findIndex((c) => c.folderId === folderId);
  if (first < 0) return null;
  let last = first;
  while (last + 1 < cues.length && cues[last + 1].folderId === folderId) last += 1;
  return [first, last];
}

/** The folder a cue joins at a place: the cue it lands beside's folder, the folder it goes into, or none. */
export function joins(cues: readonly FolderMember[], place: Place): string | undefined {
  if ('into' in place) return place.into;
  const beside = 'before' in place ? place.before : 'after' in place ? place.after : undefined;
  return beside === undefined ? undefined : cues.find((c) => c.id === beside)?.folderId;
}

/** Where a place lands in a list the moving cues have left, or null when its row or folder has gone.
 *  A folder in `empty` has no run: beside it or into it is the end of the list. */
function landingIn(rest: readonly FolderMember[], place: Place, empty: ReadonlySet<string>): number | null {
  if ('end' in place) return rest.length;
  const target = 'before' in place ? place.before : 'after' in place ? place.after : undefined;
  if (target !== undefined) {
    const i = rest.findIndex((c) => c.id === target);
    return i < 0 ? null : 'before' in place ? i : i + 1;
  }
  const folderId = 'into' in place ? place.into : 'beforeFolder' in place ? place.beforeFolder : 'afterFolder' in place ? place.afterFolder : null;
  if (folderId !== null && empty.has(folderId)) return rest.length;
  const run = folderId === null ? null : runOf(rest, folderId);
  return run ? ('beforeFolder' in place ? run[0] : run[1] + 1) : null;
}

/** The folders every one of whose cues is among `ids`: a selection moves or copies them as folders. */
export function wholeFolders(cues: readonly FolderMember[], ids: ReadonlySet<string>, folderOf: (cue: FolderMember) => string | undefined = (c) => c.folderId): Set<string> {
  const all = new Map<string, boolean>();
  for (const c of cues) {
    const f = folderOf(c);
    if (f) all.set(f, (all.get(f) ?? true) && ids.has(c.id));
  }
  return new Set([...all].filter(([, every]) => every).map(([id]) => id));
}

/**
 * A BLOCK OF CUES AT A PLACE (docs/CLIP_PLAYBACK_PLAN.md §20.2): a selection being moved, or copies
 * being pasted, in their order. With no folder of `keep` among them each cue joins the folder it
 * lands in, as one dropped cue would. With one, the block lands beside the folder there rather than
 * inside it - folders do not nest - the kept folders stay folders, and every other cue lands in none.
 * `whole` is a settled list; the block's cues may be in it (a move) or not (a paste). Null when the
 * place has gone.
 */
export function landBlock<T extends FolderMember>(
  whole: readonly T[],
  block: readonly T[],
  keep: ReadonlySet<string>,
  place: Place,
  empty: ReadonlySet<string> = new Set(),
): T[] | null {
  const moving = new Set(block.map((c) => c.id));
  const rest = whole.filter((c) => !moving.has(c.id));
  const found = landingIn(rest, place, empty);
  if (found === null) return null;
  const at = keep.size ? clearOfFolders(rest, found) : found;
  const joining = keep.size ? undefined : joins(whole, place);
  const landed = block.map((c) => (c.folderId && keep.has(c.folderId) ? c : withFolder(c, joining)));
  return [...rest.slice(0, at), ...landed, ...rest.slice(at)];
}

/**
 * TAKE CUES OUT OF THEIR FOLDERS, in no folder: each goes right after what stays of its folder, in
 * its order; the cues of a folder that would be left empty stay where they stand. Settles first.
 * Null when none of them is in a folder.
 */
export function leaveFolders<T extends FolderMember>(cues: readonly T[], folders: readonly Pick<ShowFolder, 'id'>[] | undefined, ids: readonly string[]): T[] | null {
  const whole = settleFolders(cues, folders).cues;
  const chosen = new Set(ids);
  const leaving = new Map<string, T[]>();
  const lastStayer = new Map<string, string>();
  for (const c of whole) {
    if (!c.folderId) continue;
    if (chosen.has(c.id)) leaving.set(c.folderId, [...(leaving.get(c.folderId) ?? []), c]);
    else lastStayer.set(c.folderId, c.id);
  }
  if (!leaving.size) return null;
  const out: T[] = [];
  for (const c of whole) {
    const f = c.folderId;
    if (f && leaving.has(f) && chosen.has(c.id)) {
      if (!lastStayer.has(f)) out.push(withFolder(c, undefined));
      continue;
    }
    out.push(c);
    const leavers = f && lastStayer.get(f) === c.id ? leaving.get(f) : undefined;
    if (leavers) out.push(...leavers.map((x) => withFolder(x, undefined)));
  }
  return out;
}

/**
 * THE DRAG'S ONE WRITE (plan §7): move a cue or a whole folder to a place, and set or clear the cue's
 * folder in the same step. The record is settled first, so any move gathers a folder an older build
 * split and forgets a folderId that names nothing; a folder never lands inside another; a folder a
 * move empties goes (the writer prunes it). Null when nothing would change, or the place is gone or
 * inside what moves.
 */
export function placeInOrder<T extends FolderMember>(
  cues: readonly T[],
  folders: readonly Pick<ShowFolder, 'id' | 'empty'>[] | undefined,
  what: Movable,
  place: Place,
): T[] | null {
  const whole = settleFolders(cues, folders).cues;
  const empty = emptyFolderIds(whole, folders);
  const same = (out: readonly T[]) => out.length === cues.length && out.every((c, i) => c.id === cues[i].id && c.folderId === cues[i].folderId);
  if ('cueIds' in what) {
    // A selection: one block, in its order (landBlock).
    const chosen = new Set(what.cueIds);
    const block = whole.filter((c) => chosen.has(c.id));
    const out = block.length ? landBlock(whole, block, wholeFolders(whole, chosen), place, empty) : null;
    return out && !same(out) ? out : null;
  }
  const moving = 'cueId' in what ? whole.filter((c) => c.id === what.cueId) : whole.filter((c) => c.folderId === what.folderId);
  if (!moving.length) return null;
  const moved = new Set(moving.map((c) => c.id));
  const target = 'before' in place ? place.before : 'after' in place ? place.after : undefined;
  if (target !== undefined && moved.has(target)) return null;
  const folderTarget = 'into' in place ? place.into : 'beforeFolder' in place ? place.beforeFolder : 'afterFolder' in place ? place.afterFolder : undefined;
  if ('folderId' in what && folderTarget === what.folderId) return null;
  const rest = whole.filter((c) => !moved.has(c.id));
  let at: number;
  if ('end' in place) at = rest.length;
  else if (target !== undefined) {
    const i = rest.findIndex((c) => c.id === target);
    if (i < 0) return null;
    at = 'before' in place ? i : i + 1;
  } else {
    const run = runOf(rest, folderTarget!);
    if (empty.has(folderTarget!)) at = rest.length;
    else if (run) at = 'beforeFolder' in place ? run[0] : run[1] + 1;
    // The folder's last cue leaving it, above or below: it stays where it stands, in no folder.
    else if ('cueId' in what && moving[0].folderId === folderTarget) at = whole.indexOf(moving[0]);
    else return null;
  }
  let block: T[];
  if ('folderId' in what) {
    // A folder goes beside another, never inside it.
    at = clearOfFolders(rest, at);
    block = moving;
  } else {
    block = [withFolder(moving[0], joins(whole, place))];
  }
  const out = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  return same(out) ? null : out;
}

/**
 * ONE STEP up or down (`moveShowCue`), which never splits a folder: a cue in a folder swaps with its
 * neighbour in the folder, and at the folder's edge it steps out of the folder where it stands; a cue
 * in none steps over a whole folder as one block. Settles first, like every move. Null at the end of
 * the list.
 */
export function stepInOrder<T extends FolderMember>(
  cues: readonly T[],
  folders: readonly Pick<ShowFolder, 'id'>[] | undefined,
  cueId: string,
  dir: -1 | 1,
): T[] | null {
  const whole = [...settleFolders(cues, folders).cues];
  const i = whole.findIndex((c) => c.id === cueId);
  if (i < 0) return null;
  const cue = whole[i];
  const next = whole[i + dir];
  if (cue.folderId) {
    if (next?.folderId === cue.folderId) {
      [whole[i], whole[i + dir]] = [whole[i + dir], whole[i]];
      return whole;
    }
    whole[i] = withFolder(cue, undefined);
    return whole;
  }
  if (!next) return null;
  if (next.folderId) {
    const [first, last] = runOf(whole, next.folderId)!;
    const rest = whole.filter((c) => c !== cue);
    const at = dir > 0 ? last : first;
    return [...rest.slice(0, at), cue, ...rest.slice(at)];
  }
  [whole[i], whole[i + dir]] = [whole[i + dir], whole[i]];
  return whole;
}

/** A folder's cues in rundown order, across every run of a split folder; none for a folder that reads
 *  as absent, and never a cue whose folderId names no folder. */
export function folderMembers<T extends FolderMember>(cues: readonly T[], folders: readonly Pick<ShowFolder, 'id'>[] | undefined, folderId: string): T[] {
  return membersByFolder(cues, folders).get(folderId) ?? [];
}

/** What a drag hears when the piece or the place it aimed at has gone meanwhile. */
export const PLACE_GONE = 'The rundown changed while you dragged. Drag it again.';

/** What a drag of an empty folder hears anywhere but beside another empty folder (#3393). */
export const EMPTY_FOLDER_STAYS = 'A folder with no cues stays below the cues. Add a cue to it first.';

/**
 * AN EMPTY FOLDER'S ONE MOVE (#3393): it has no cue to place it, so it moves among the other empty
 * folders, whose order is their order in `Show.folders` (`rundownRows` draws them so). Beside another
 * empty folder, or to the end, which is after every other. Returns the reordered folder list, or null
 * when the folder is not empty, the place is not one of those, or nothing would change.
 */
export function orderEmptyFolder<F extends Pick<ShowFolder, 'id' | 'empty'>>(
  cues: readonly FolderMember[],
  folders: readonly F[] | undefined,
  folderId: string,
  place: Place,
): F[] | null {
  const list = folders ?? [];
  const empty = emptyFolderIds(cues, list);
  if (!empty.has(folderId)) return null;
  const at = list.findIndex((f) => f.id === folderId);
  const rest = list.filter((_, i) => i !== at);
  let to: number;
  if ('end' in place) to = rest.length;
  else {
    const other = 'beforeFolder' in place ? place.beforeFolder : 'afterFolder' in place ? place.afterFolder : undefined;
    if (other === undefined || other === folderId || !empty.has(other)) return null;
    const i = rest.findIndex((f) => f.id === other);
    to = 'beforeFolder' in place ? i : i + 1;
  }
  const out = [...rest.slice(0, to), list[at], ...rest.slice(to)];
  // Only the empty folders' order is drawn: a move that leaves it as it was changes nothing.
  const drawn = (l: readonly F[]) => l.filter((f) => empty.has(f.id)).map((f) => f.id).join(' ');
  return drawn(out) === drawn(list) ? null : out;
}

/**
 * WHY A DRAG CANNOT PUT IT THERE, or null - asked while it hovers, so the refusal is read before it is
 * let go, and again by the writer. A piece or a place that has gone (a teammate's save) is refused;
 * so is a folder inside another folder; and a cue that cannot play through is refused at a
 * Play-through folder's door, naming it. A cue already in that folder may move within it or leave.
 */
export function placeRefusal(
  record: { cues?: readonly ShowCue[]; folders?: readonly ShowFolder[]; playoutItems?: readonly ThroughItem[] },
  what: Movable,
  place: Place,
): string | null {
  const cues = record.cues ?? [];
  const live = liveFolderIds(cues, record.folders);
  const gone = PLACE_GONE;
  const beside = 'before' in place ? place.before : 'after' in place ? place.after : undefined;
  const folderTarget = 'into' in place ? place.into : 'beforeFolder' in place ? place.beforeFolder : 'afterFolder' in place ? place.afterFolder : undefined;
  if (beside !== undefined && !cues.some((c) => c.id === beside)) return gone;
  if (folderTarget !== undefined && !live.has(folderTarget)) return gone;
  const joining = 'into' in place ? place.into : beside !== undefined ? folderIdOf(cues.find((c) => c.id === beside)!, live) : undefined;
  if ('cueIds' in what) {
    const chosen = what.cueIds.map((id) => cues.find((c) => c.id === id));
    if (!chosen.length || chosen.some((c) => !c)) return gone;
    // With a whole folder in it the block lands beside any folder, in none (landBlock): nothing joins,
    // and it is never put INTO one - a folder does not go inside another.
    if (wholeFolders(cues, new Set(what.cueIds), (c) => folderIdOf(c, live)).size) return 'into' in place ? 'A folder cannot go inside another folder.' : null;
    return joinRefusal(record, chosen as ShowCue[], joining, live);
  }
  const piece = 'cueId' in what ? cues.find((c) => c.id === what.cueId) : live.has(what.folderId) ? what : undefined;
  if (!piece) return gone;
  if ('folderId' in what) {
    // An empty folder stands below every cue: it moves only among the other empty ones (#3393).
    const empty = emptyFolderIds(cues, record.folders);
    if (empty.has(what.folderId)) {
      const besideEmpty = ('beforeFolder' in place || 'afterFolder' in place) && empty.has(folderTarget!);
      return 'end' in place || besideEmpty ? null : EMPTY_FOLDER_STAYS;
    }
    return ('into' in place && place.into !== what.folderId) || (joining && joining !== what.folderId) ? 'A folder cannot go inside another folder.' : null;
  }
  return joinRefusal(record, [piece as ShowCue], joining, live);
}

/** Why these cues cannot join `joining`, naming the first, or null: only a Play-through folder
 *  refuses, and only a cue not already in it. What a drop, a move and a paste all ask. */
export function joinRefusal(
  record: { cues?: readonly ShowCue[]; folders?: readonly ShowFolder[]; playoutItems?: readonly ThroughItem[] },
  cues: readonly ShowCue[],
  joining: string | undefined,
  live?: ReadonlySet<string>,
): string | null {
  const folder = joining ? record.folders?.find((f) => f.id === joining) : undefined;
  if (!folder || folderMode(folder) !== 'through') return null;
  // Each is held to those there before it, never to itself.
  const there = (record.cues ?? []).filter((c) => c.folderId === joining);
  for (const cue of cues) {
    if ((live ? folderIdOf(cue, live) : cue.folderId) === joining) continue;
    const why = throughRefusal(cue, record.playoutItems ?? [], there);
    if (why) return why;
    there.push(cue);
  }
  return null;
}

/** The longest delay an All together member may carry, in ms. */
export const MAX_TOGETHER_DELAY_MS = 10_000;

/** How long after an All together Take this cue goes, in ms: its own `delayMs`, kept inside 0 to
 *  10 s. A server cue always goes at once - its sends are chained, so one wait would hold back every
 *  file after it. */
export function togetherDelayMs(cue: Pick<ShowCue, 'source' | 'delayMs'>): number {
  if (isServerCue(cue)) return 0;
  const ms = cue.delayMs;
  return typeof ms === 'number' && Number.isFinite(ms) ? Math.min(MAX_TOGETHER_DELAY_MS, Math.max(0, Math.round(ms))) : 0;
}
