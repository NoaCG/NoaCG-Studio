// WHAT A SUGGESTION CHANGES IN A SHOW AS IT IS NOW (docs/work-specs/change-show/spec.md C4, P2 to P6, H1 to H5,
// U2): the list a person ticks, and the show those ticks make. The command's plan, the page's list and the one
// write (model/shows.ts `writeShowChange`) all ask here.
//
// THE LIST IS THE DIFFERENCE. `prepared` makes the show that a set of ticks gives, through the same clean-up
// as every write; what is different in it is either what a line says of its own row, or a sentence. Something
// that has neither cannot be ticked, and the write compares once more.
//
// Pure and free of the browser's store: what only a page knows is handed in (`ChangeHow`).

import type { FieldDescriptor } from '../model/fieldModel';
import type { PlayoutItem, Show, ShowCue, ShowFolder } from '../model/shows';
import { cueKind } from '../model/controlCue.ts';
import { inOrder } from '../model/onlyPressed.ts';
import { nextGraphicCue, readAuto, takesNext } from '../model/cueEnd.ts';
import { alsoInOf, keepAlsoInScenes, pruneAlsoIn, sceneSnapshot, separateSceneGraphics, type SceneCopyGuard } from '../model/obsScenes.ts';
import { graphicLayer, sceneCopyLayer, seedValues } from '../model/poolGraphic.ts';
import { canonical } from '../model/publishedRecord.ts';
import { scrubAudienceCues } from '../model/quizCues.ts';
import { liveRundownRefusal, rundownRefusal, rundownView, sameValue } from '../model/rundownHistory.ts';
import { folderMode, pruneFolders, settleFolders, throughRefusal } from '../model/showFolders.ts';
import { effectiveEnd } from './cuePlayback.ts';
import { LOOK_AGAIN, reasonOf } from './cueTyping.ts';
import { sheetFields } from './cueSheet.ts';
import { folderRun, playNextTarget, togetherPlan } from './serverPlayout.ts';
import { cuePrint, laterCue, PLAYS, showTyping, valueIn } from './showReading.ts';
import { folderKey, place, rowKey, shifts, type Spot } from './showOrder.ts';
import { heldValue, movesOf, partRefusal, type ShowSuggestion } from './showSuggestion.ts';

/** What the page knows of air, read again for every list. `cues` null: it cannot tell. */
export interface ChangeAir {
  cues: ReadonlySet<string> | null;
  /** Graphics and files that are up, also when their cue is not known. */
  sources: ReadonlySet<string>;
  /** Folders that run or still owe an Out. */
  folders: ReadonlySet<string>;
  /** What running timers and clips have already taken as next. */
  next: ReadonlySet<string>;
  /** Device cues whose Take still owes an Out. */
  owesOut?: ReadonlySet<string>;
  /** Something plays on the server that this page cannot name. */
  unidentifiedServer: boolean;
}

export interface ChangeHow {
  /** The graphics that read their own sheet, by name (model/shows.ts `ownSheetGraphics`, model/ownReaderHolds.ts). */
  own: ReadonlySet<string>;
  /** Where a file plays, one word for each place (./playoutSlots.ts `slotAddress`). */
  addressOf: (item: PlayoutItem) => string;
  air: ChangeAir;
}

export interface LinePart {
  part: string;
  label: string;
  /** What was read, what Studio has now, and what is suggested. */
  was: string;
  now: string;
  to: string;
}

/** Where a row or folder stands: the name before it, or null at the start, and its folder's. */
export interface Standing { after: string | null; folder: string | null }

export interface ChangeLine {
  key: string;
  id: string;
  kind: 'new' | 'change' | 'remove' | 'folder';
  name: string;
  graphic: string | null;
  parts: LinePart[];
  move: { from: Standing; to: Standing & { plays: string | null } } | null;
  onAir: boolean;
  /** Ticked at first. */
  tick: boolean;
  /** Why it is not. */
  why: string[];
  /** Why it cannot be ticked. */
  locked: string | null;
  /** What goes with it, for the ticks as they are. */
  goes: string[];
  /** Only Undo brings this back. */
  undoOnly: boolean;
  /** Pictures that a new row has room for. */
  choose: string[];
  /** The cue that a removal takes away, as one short word: another edit of it is another list. */
  print: string | null;
}

export interface ChangeList {
  lines: ChangeLine[];
  ticked: string[];
  /** The running order as it would be. A new row that is not ticked and a removed one are in it, `there` false. */
  order: { id: string; name: string; folder: string | null; line: string | null; there: boolean }[];
  /** Rows and folders it is about that Studio no longer has. */
  gone: string[];
  /** What would go on air by itself, or no longer, with these ticks. */
  byItself: string[];
  /** What else becomes different. */
  also: string[];
  airUnknown: boolean;
}

type SceneDeps = { freeLayer: (graphics: Show['graphics']) => number; guard?: SceneCopyGuard };
/** The clean-up of a list: nothing on air holds it back, so it refuses nothing. */
const listing = (show: Show): SceneDeps => ({ freeLayer: sceneCopyLayer(show) });

// ── The show that some ticks make ─────────────────────────────────────────────

const folderOf = (show: Show, id: string | null | undefined): ShowFolder | undefined => (id ? show.folders?.find((f) => f.id === id) : undefined);
const spotsOf = (show: Show): Spot[] => {
  const { cues, folders } = settleFolders(show.cues ?? [], show.folders);
  const live = new Set(folders.map((f) => f.id));
  return cues.map((c) => [c.id, c.folderId && live.has(c.folderId) ? c.folderId : null] as const);
};

/** What a suggestion meets in this show: its parts by the keys their lines have, and the order there is. */
interface Meeting {
  show: Show;
  s: ShowSuggestion;
  now: Spot[];
  changes: Map<string, ShowSuggestion['changes'][number]>;
  removes: Map<string, ShowSuggestion['removes'][number]>;
  adds: Map<string, ShowSuggestion['adds'][number]>;
  /** The rows and folders that are to move and do not stand that way already. */
  moves: Set<string>;
  /** The names of what it is about and the show no longer has. */
  gone: string[];
}

function meet(show: Show, s: ShowSuggestion): Meeting {
  const now = spotsOf(show), here = new Map(now);
  const pick = <T extends { id: string }>(all: readonly T[], there: boolean) => new Map(all.filter((x) => here.has(x.id) === there).map((x) => [rowKey(x.id), x] as const));
  const removes = pick(s.removes, true);
  const suggested = movesOf(s);
  const there = (key: string) => (key.startsWith('row:') ? here.has(key.slice(4)) : now.some(([, f]) => folderKey(f ?? '') === key));
  // Whether a row stands as suggested already is asked of the rows that stay: nothing is placed by one that goes.
  const staying = (spots: readonly Spot[]) => spots.filter(([id]) => !removes.has(rowKey(id)));
  const possible = new Set([...suggested].filter(there));
  const { unsure } = shifts(staying(now), staying(place(now, s.order, { moves: possible, adds: new Set(), ghosts: new Set([...removes.values()].map((r) => r.id)) })));
  const nameOf = (id: string) => (Object.prototype.hasOwnProperty.call(s.names, id) ? s.names[id] : id);
  return {
    show, s, now, removes, changes: pick(s.changes, true), adds: pick(s.adds, false),
    moves: new Set([...possible].filter((key) => unsure.has(key))),
    gone: [...new Set([...s.changes.map((c) => rowKey(c.id)), ...suggested])].filter((key) => !there(key)).map((key) => nameOf(key.slice(key.indexOf(':') + 1))),
  };
}

/** A copy whose cues and lists can be written without touching the show. */
const copied = (show: Show): Show => ({ ...show, graphics: [...show.graphics], ...(show.cues ? { cues: show.cues.map((c) => ({ ...c })) } : {}), ...(show.folders ? { folders: [...show.folders] } : {}) });

/** The clean-up every write runs (model/shows.ts `pruneShowFolders`, `separateAfterWrite`, `scrubAudienceCues`). */
function tidied(next: Show, before: Show, deps: SceneDeps): Show | string {
  if (next.folders || next.cues?.some((c) => c.folderId)) {
    keepAlsoInScenes(next);
    const pruned = pruneFolders(next.cues ?? [], next.folders);
    if (pruned.changed) {
      next.cues = [...pruned.cues];
      if (pruned.folders.length) next.folders = [...pruned.folders];
      else delete next.folders;
    }
  }
  pruneAlsoIn(next);
  const separated = separateSceneGraphics(next, sceneSnapshot(before), deps);
  if (typeof separated === 'string') return separated;
  scrubAudienceCues(next);
  return next;
}

/** A cue in this folder, or in none. One that is there keeps its bytes: some are compared whole at the write. */
function inFolder(cue: ShowCue, folder: string | null): ShowCue {
  if ((cue.folderId ?? null) === folder) return cue;
  const { folderId: _was, ...rest } = cue;
  return folder === null ? rest : { ...rest, folderId: folder };
}

/** A new cue starts from its graphic's own values and is Off (C2). */
function newCue(show: Show, add: ShowSuggestion['adds'][number], folder: string | null): ShowCue | null {
  const g = show.graphics.find((x) => x.id === add.graphic);
  return g ? inFolder({ id: add.id, sourceId: g.id, label: add.name.trim() || g.name, values: { ...seedValues(g.template.fields), ...add.values }, ...(add.note ? { note: add.note } : {}) }, folder) : null;
}

/** Whether a suggestion could make this cue again as it is. */
function settable(show: Show, cue: ShowCue, typed: readonly FieldDescriptor[]): boolean {
  const g = show.graphics.find((x) => x.id === cue.sourceId);
  const values = Object.fromEntries(typed.map((d) => [d.key, valueIn(cue, d)]));
  const again = g && newCue(show, { id: cue.id, graphic: g.id, name: cue.label, note: cue.note ?? '', values }, cue.folderId ?? null);
  return !!again && sameValue(again, { ...cue, values: { ...seedValues(g.template.fields), ...cue.values } });
}

function patched(cue: ShowCue, change: ShowSuggestion['changes'][number]): ShowCue {
  const next = { ...cue, values: { ...cue.values } };
  for (const { part, to } of change.parts) {
    if (part === 'name') {
      if (to !== next.label) delete next.ownLabel;
      next.label = to;
    } else if (part === 'note') {
      if (to) next.note = to;
      else delete next.note;
    } else next.values[part.slice('values.'.length)] = to;
  }
  return next;
}

/** The show with the ticked lines in it, or why a write would refuse it. */
function prepared({ show, s, now, changes, removes, adds, moves }: Meeting, ticked: ReadonlySet<string>, deps: SceneDeps = listing(show)): Show | string {
  const next = copied(show);
  const moving = new Set([...moves].filter((key) => ticked.has(key)));
  const adding = new Map([...adds].filter(([key]) => ticked.has(key)).map(([, a]) => [a.id, a]));
  const gone = new Set([...removes].filter(([key]) => ticked.has(key)).map(([, r]) => r.id));
  const cues = new Map((next.cues ?? []).map((c) => [c.id, c]));
  for (const [key, change] of changes) if (ticked.has(key)) cues.set(change.id, patched(cues.get(change.id)!, change));
  // The order is written only when something moves or is new: a change of a word leaves it as it is stored.
  next.cues = moving.size || adding.size
    ? place(now, s.order, { moves: moving, adds: new Set(adding.keys()), ghosts: gone }).flatMap(([id, folder]) => {
      const cue = adding.has(id) ? newCue(show, adding.get(id)!, folder) : inFolder(cues.get(id)!, folder);
      return cue ? [cue] : [];
    })
    : [...cues.values()];
  if (gone.size) {
    const left = new Set((next.cues = next.cues.filter((c) => !gone.has(c.id))).map((c) => c.sourceId));
    const orphans = new Set((show.cues ?? []).filter((c) => gone.has(c.id) && !left.has(c.sourceId)).map((c) => c.sourceId));
    next.graphics = next.graphics.filter((g) => !orphans.has(g.id));
    if (next.playoutItems) next.playoutItems = next.playoutItems.filter((i) => !orphans.has(i.id));
  }
  return tidied(next, show, deps);
}

// ── What is different ─────────────────────────────────────────────────────────

/** Every difference between two versions of a show but the order of its rows, each as one path. */
function differences(a: Show, b: Show): string[] {
  const out: string[] = [];
  const say = (...path: string[]) => void out.push(JSON.stringify(path));
  const members = (path: string[], x: object, y: object) => {
    const one = x as Record<string, unknown>, two = y as Record<string, unknown>;
    for (const key of new Set([...Object.keys(one), ...Object.keys(two)])) {
      if (sameValue(one[key], two[key])) continue;
      if (path[0] === 'cues' && key === 'values') members([...path, key], one[key] ?? {}, two[key] ?? {});
      else say(...path, key);
    }
  };
  for (const list of ['cues', 'folders', 'graphics', 'playoutItems'] as const) {
    const was = new Map<string, object>((a[list] ?? []).map((x) => [x.id, x])), is = new Map<string, object>((b[list] ?? []).map((x) => [x.id, x]));
    for (const [id, x] of was) {
      const y = is.get(id);
      if (!y) say(list, id, 'gone');
      else if (x !== y) members([list, id], x, y);
    }
    for (const id of is.keys()) if (!was.has(id)) say(list, id, 'new');
  }
  const beside = ({ cues: _c, folders: _f, graphics: _g, playoutItems: _p, updatedAt: _at, ...rest }: Show) => rest;
  members(['show'], beside(a), beside(b));
  return out;
}

const plays = (f: ShowFolder) => (f.mode === 'manual' ? '' : ` It plays ${PLAYS[folderMode(f)]}.`);

/** A difference that no line says of its own row, in words, or null where there are none. */
function sentence(path: readonly string[], show: Show, next: Show): string | null {
  const [list, id, what] = path;
  if (list === 'graphics' && what === 'gone') return `The graphic “${show.graphics.find((g) => g.id === id)!.name}” goes with it.`;
  if (list === 'playoutItems' && what === 'gone') return `Its file “${show.playoutItems!.find((i) => i.id === id)!.name}” leaves the production with it.`;
  if (list === 'folders' && what === 'gone') return `The folder “${folderOf(show, id)!.name}” goes with it.${plays(folderOf(show, id)!)}`;
  if (list === 'folders' && what === 'empty') return folderOf(next, id)!.empty ? `“${folderOf(next, id)!.name}” stays as an OBS scene with nothing in it.` : `“${folderOf(next, id)!.name}” gets its first row.`;
  const cue = list === 'cues' ? show.cues?.find((c) => c.id === id) : undefined;
  if (cue && what === 'alsoIn') {
    const kept = alsoInOf(next.cues?.find((c) => c.id === id) ?? {});
    const names = alsoInOf(cue).filter((f) => !kept.includes(f)).map((f) => `“${folderOf(show, f)?.name ?? 'a scene that is gone'}”`);
    return names.length ? `“${cue.label}” leaves ${names.join(', ')} too.` : null;
  }
  if (cue && what === 'ownLabel') return `“${cue.label}” keeps this name when another candidate is picked.`;
  if (cue && what === 'folderId') return `“${cue.label}” names a folder that is gone, and no longer does.`;
  return null;
}

/** Why a difference without words keeps a line from being ticked. */
function unnamed(path: readonly string[], show: Show, next: Show): string {
  const [list, id, what, field] = path;
  const cue = next.cues?.find((c) => c.id === id);
  if (list === 'cues' && what === 'values' && cue) {
    const label = next.graphics.find((g) => g.id === cue.sourceId)?.template.fields.find((f) => f.field === field)?.title ?? field;
    return `NoaCG empties “${label}” of “${cue.label}”, because an audience question still hides it.`;
  }
  if (list === 'graphics' || (list === 'cues' && what === 'sourceId')) {
    const source = show.graphics.find((g) => g.id === (list === 'graphics' ? next.graphics.find((n) => n.id === id)?.sceneCopyOf : show.cues?.find((c) => c.id === id)?.sourceId));
    return `This row alone would put ${source ? `“${source.name}”` : 'its graphic'} in two OBS scenes, and a graphic is in one only. Do this by hand in the rundown.`;
  }
  return 'It would change something else that cannot be shown here. Do this by hand in the rundown.';
}

// ── What goes on air by itself ────────────────────────────────────────────────

/** What each cue takes by itself when it ends, or null: a timed graphic, a clip that plays the next one, and
 *  the clips of a folder that plays through (H5). */
function followers(show: Show, addressOf: ChangeHow['addressOf']): Map<string, { id: string; next: string | null }> {
  const cues = show.cues ?? [], items = show.playoutItems ?? [], folders = show.folders ?? [];
  const out = new Map<string, { id: string; next: string | null }>();
  for (const c of cues) {
    const auto = readAuto(c);
    if (auto && takesNext(auto.then)) out.set(c.id, { id: c.id, next: nextGraphicCue(cues, c.id) });
    const item = cueKind(c) === 'server' ? items.find((i) => i.id === c.sourceId) : undefined;
    if (item?.kind === 'media' && effectiveEnd(c, item) === 'next') {
      const target = playNextTarget(cues, items, c.id, addressOf, folders);
      out.set(c.id, { id: c.id, next: target.ok ? target.next.cue.id : null });
    }
  }
  for (const f of folders) {
    if (folderMode(f) !== 'through') continue;
    const members = inOrder(cues).filter((c) => c.folderId === f.id);
    members.forEach((c, i) => out.set(`in a folder ${c.id}`, { id: c.id, next: members[i + 1]?.id ?? (f.end === 'loop' ? members[0].id : null) }));
  }
  return out;
}

/** The differences between two versions in what follows by itself, in words. */
function byItself(a: Show, b: Show, addressOf: ChangeHow['addressOf']): string[] {
  const was = followers(a, addressOf), is = followers(b, addressOf);
  const name = (id: string) => (b.cues ?? []).find((c) => c.id === id)?.label ?? '';
  const left = new Set((b.cues ?? []).map((c) => c.id));
  return [...new Set([...new Map([...was, ...is]).entries()].flatMap(([key, { id }]) => {
    const next = is.get(key)?.next ?? null;
    if (!left.has(id) || (was.get(key)?.next ?? null) === next) return [];
    return [next === null ? `After ${name(id)}, nothing goes on air by itself any more.` : `After ${name(id)}, ${name(next)} goes on air by itself.`];
  }))];
}

/** Why a folder's own Take would be refused, by folder: only by what is in it, not by what is connected. */
function takeProblems(show: Show, addressOf: ChangeHow['addressOf']): Map<string, string> {
  const cues = show.cues ?? [], items = show.playoutItems ?? [];
  const out = new Map<string, string>();
  for (const f of show.folders ?? []) {
    const members = cues.filter((c) => c.folderId === f.id);
    if (!members.length || folderMode(f) === 'manual') continue;
    const plan = folderMode(f) === 'through' ? folderRun(f, cues, items) : togetherPlan(members, {
      items,
      addressOf,
      graphicOf: (cue) => { const g = show.graphics.find((x) => x.id === cue.sourceId); return g ? { name: g.name, layer: graphicLayer(g) } : null; },
      ability: { state: 'ok' },
      blockerOf: () => null,
      controlBlockerOf: () => null,
    });
    if (!plan.ok) out.set(f.id, plan.reason);
  }
  return out;
}

// ── The list ──────────────────────────────────────────────────────────────────

const LAST = 'It is the last row of its graphic, which goes with it.';
const RUNNING = 'Its folder is running.';
const UNNAMED = 'Something plays on the server that this page cannot name.';

/**
 * THE LIST for a show as it is now, with what is ticked: `ticked` are the person's, and without them the ones
 * that are ticked at first.
 */
export function listSuggestion(show: Show, s: ShowSuggestion, how: ChangeHow, ticked?: ReadonlySet<string>): ChangeList {
  const { air, addressOf } = how;
  const met = meet(show, s), { now, changes, removes, adds, moves: moving, gone } = met;
  const typing = showTyping(show, how.own);
  const at = new Map(now), wanted = new Map(s.order);
  const cues = new Map((show.cues ?? []).map((c) => [c.id, c]));
  const live = new Set((show.folders ?? []).map((f) => f.id));
  const graphicName = (id: string) => show.graphics.find((g) => g.id === id)?.name ?? null;
  const nameOf = (id: string) => (Object.prototype.hasOwnProperty.call(s.names, id) ? s.names[id] : id);

  const since = shifts(s.read, now).unsure;

  const standing = (order: readonly Spot[], id: string, named: (id: string) => string): Standing => {
    const i = order.findIndex(([x]) => x === id);
    return { after: i > 0 ? named(order[i - 1][0]) : null, folder: folderOf(show, order[i]?.[1])?.name ?? null };
  };
  const label = (id: string) => cues.get(id)?.label ?? s.adds.find((a) => a.id === id)?.name ?? '';
  const upBySource = (cue: ShowCue) => air.sources.has(cue.sourceId) && !(show.cues ?? []).some((c) => c.sourceId === cue.sourceId && air.cues?.has(c.id));

  /** A file's cue, while the server plays something that may be it. */
  const mayPlay = (cue: ShowCue) => air.unidentifiedServer && cueKind(cue) === 'server';

  // ── Each line by itself: what it says, what it is held by, and whether it may be ticked at all.
  const lines: ChangeLine[] = [];
  const start = (key: string, id: string, kind: ChangeLine['kind'], name: string, graphic: string | null): ChangeLine =>
    ({ key, id, kind, name, graphic, parts: [], move: null, onAir: false, tick: false, why: [], locked: null, goes: [], undoOnly: false, choose: [], print: null });
  const lock = (line: ChangeLine, why: string) => void (line.locked ??= why);
  const joins = (line: ChangeLine, folder: string | null) => {
    if (folder !== null && !live.has(folder)) lock(line, `The folder “${nameOf(folder)}” is no longer in the show.`);
    if (folder !== null && air.folders.has(folder)) lock(line, RUNNING);
  };
  const partOf = (d: FieldDescriptor, was: string, is: string, to: string): LinePart => ({ part: `values.${d.key}`, label: d.label, was, now: is, to });

  for (const id of new Set([...now.map(([x]) => x), ...s.order.map(([x]) => x)])) {
    const key = rowKey(id), cue = cues.get(id), add = adds.get(key);
    if (add) {
      const g = typing.graphics.get(add.graphic);
      const line = start(key, id, 'new', add.name, g?.g.name ?? null);
      const folder = wanted.get(id) ?? null;
      line.move = { from: { after: null, folder: null }, to: { after: null, folder: folderOf(show, folder)?.name ?? null, plays: null } };
      joins(line, folder);
      if (!g) lock(line, 'Its graphic is no longer in the show.');
      else {
        const cueNow = newCue(show, add, folder)!, { why } = typing.cue(cueNow);
        if (why) lock(line, `No new row of ${g.g.name} can be made here (${why}).`);
        line.parts = g.typed.map((d) => partOf(d, '', '', valueIn(cueNow, d)));
        if (add.note) line.parts.unshift({ part: 'note', label: 'Note', was: '', now: '', to: add.note });
        for (const [field, to] of Object.entries(add.values)) {
          const d = g.typed.find((x) => x.key === field), held = d && heldValue(d, to);
          if (!held || 'refused' in held || held.value !== to) lock(line, held && 'refused' in held ? held.refused : `“${field}” cannot be typed in ${g.g.name} now.`);
        }
        const refused = partRefusal('name', add.name) ?? partRefusal('note', add.note);
        if (refused) lock(line, refused);
        line.choose = sheetFields(g.g.template).filter((d) => d.kind === 'image').map((d) => d.label);
      }
      lines.push(line);
      continue;
    }
    const change = changes.get(key), remove = removes.get(key);
    if (!cue || (!change && !remove && !moving.has(key))) continue;
    const line = start(key, id, remove ? 'remove' : 'change', cue.label, cueKind(cue) === 'graphic' ? graphicName(cue.sourceId) : null);
    const later = laterCue(show, cue), folder = at.get(id) ?? null;
    line.onAir = !!air.cues?.has(id) || upBySource(cue);
    const next = air.next.has(id);
    if (folder !== null && air.folders.has(folder)) lock(line, RUNNING);
    if (remove) {
      const { why, typed } = typing.cue(cue);
      line.undoOnly = why !== null || !settable(show, cue, typed);
      if (later) lock(line, 'A later version of NoaCG made it, so it can only be moved.');
      if (line.onAir) lock(line, 'It is on air.');
      else if (next) lock(line, 'It goes on air by itself next.');
      else if (air.owesOut?.has(id)) lock(line, 'Its Out is still to be sent.');
      else if (mayPlay(cue)) lock(line, UNNAMED);
      else if (!air.cues) lock(line, 'This page cannot tell whether it is on air.');
      line.print = cuePrint(cue);
      if (line.print !== remove.print) line.why.push('Changed in Studio since.');
      lines.push(line);
      continue;
    }
    if (change) {
      const { typed, kept, why } = typing.cue(cue);
      for (const { part, was, to } of change.parts) {
        const field = part.startsWith('values.') ? part.slice('values.'.length) : null;
        const d = field === null ? undefined : typed.find((x) => x.key === field);
        const is = part === 'name' ? cue.label : part === 'note' ? cue.note ?? '' : d ? valueIn(cue, d) : String(cue.values?.[field!] ?? '');
        if (is === to) continue;
        line.parts.push(d ? partOf(d, was, is, to) : { part, label: part === 'name' ? 'Name' : part === 'note' ? 'Note' : field!, was, now: is, to });
        if (later) lock(line, 'A later version of NoaCG made it, so it can only be moved.');
        if (field !== null && !d) lock(line, `“${field}” cannot be changed here: ${why ?? reasonOf(kept, field) ?? 'it is not typed in this graphic now'}.`);
        const held = d ? heldValue(d, to) : null;
        const refused = field === null ? partRefusal(part as 'name' | 'note', to) : held && 'refused' in held ? held.refused : held && held.value !== to ? `${d!.label} cannot be “${to}”.` : null;
        if (refused) lock(line, refused);
        if (is !== was && !line.why.length) line.why.push('Changed in Studio since.');
      }
    }
    if (moving.has(key)) {
      const to = wanted.get(id) ?? null;
      line.move = { from: standing(now, id, label), to: { after: null, folder: folderOf(show, to)?.name ?? null, plays: null } };
      if (to !== folder) joins(line, to);
      if (later && to !== folder) lock(line, 'A later version of NoaCG made it, so it keeps its folder.');
      if (since.has(key)) line.why.push('Moved in Studio since.');
    }
    if (!line.parts.length && !line.move) continue;
    if (line.onAir) line.why.push('On air now.');
    if (next) line.why.push('Goes on air by itself next.');
    if (!line.onAir && mayPlay(cue)) line.why.push(UNNAMED);
    lines.push(line);
  }
  for (const key of moving) {
    if (key.startsWith('row:')) continue;
    const id = key.slice('folder:'.length), folder = folderOf(show, id)!;
    const line = start(key, id, 'folder', folder.name, null);
    line.move = { from: { ...standing(now, now.find(([, f]) => f === id)![0], label), folder: null }, to: { after: null, folder: null, plays: null } };
    if (air.folders.has(id)) lock(line, RUNNING);
    if (since.has(key)) line.why.push('Moved in Studio since.');
    if (now.some(([row, f]) => f === id && (air.cues?.has(row) || air.next.has(row) || upBySource(cues.get(row)!)))) line.why.push('Something in it is on air, or next.');
    else if (now.some(([row, f]) => f === id && mayPlay(cues.get(row)!))) line.why.push(UNNAMED);
    lines.push(line);
  }

  // ── Together: what a line does beside the others that are ticked.
  const made = new Map<string, Show>();
  const make = (keys: ReadonlySet<string>): Show => {
    const word = [...keys].sort().join(' ');
    if (!made.has(word)) made.set(word, prepared(met, keys) as Show);
    return made.get(word)!;
  };
  const tidy = tidied(copied(show), show, listing(show)) as Show;
  const tidies = new Set(differences(show, tidy));
  const found = new Map<Show, string[]>();
  const diffs = (keys: ReadonlySet<string>): string[] => {
    const next = make(keys);
    if (!found.has(next)) found.set(next, differences(show, next).filter((d) => !tidies.has(d)));
    return found.get(next)!;
  };
  const withLine = (keys: ReadonlySet<string>, key: string) => new Set([...keys, key]);
  const without = (keys: ReadonlySet<string>, key: string) => new Set([...keys].filter((k) => k !== key));
  /** What only this line makes different beside its own row. */
  const beside = (keys: ReadonlySet<string>, line: ChangeLine): string[] => {
    const said = new Set([...diffs(without(keys, line.key)), ...ownPaths(line)]);
    return diffs(withLine(keys, line.key)).filter((d) => !said.has(d));
  };
  const items = show.playoutItems ?? [];
  /** Why this line cannot be ticked with these. */
  const stopped = (keys: ReadonlySet<string>, line: ChangeLine): string | null => {
    const next = make(withLine(keys, line.key));
    const cue = line.kind === 'new' || line.move ? next.cues?.find((c) => c.id === line.id) : undefined;
    const folder = cue && cue.folderId !== cues.get(line.id)?.folderId ? folderOf(next, cue.folderId) : undefined;
    const misfit = cue && folder && folderMode(folder) === 'through' ? throughRefusal(cue, items, next.cues!.filter((c) => c !== cue && c.folderId === folder.id)) : null;
    if (misfit) return misfit;
    // The clean-up may take away what the line itself writes.
    const written = line.kind === 'remove' || line.kind === 'folder' ? undefined : next.cues?.find((c) => c.id === line.id);
    const lost = written && line.parts.find(({ part, to }) => (part === 'name' ? written.label : part === 'note' ? written.note ?? '' : written.values[part.slice('values.'.length)] ?? '') !== to);
    if (lost) return unnamed(['cues', line.id, ...lost.part.split(/\.(.*)/s, 2)], show, next);
    const path = beside(keys, line).map((d) => JSON.parse(d) as string[]).find((d) => sentence(d, show, next) === null);
    return path ? unnamed(path, show, next) : null;
  };

  const rank = new Map(s.order.map(([id], i) => [id, i]));
  const rankOf = (line: ChangeLine) => (line.kind === 'folder' ? s.order.findIndex(([, f]) => f === line.id) : rank.get(line.id)!);
  lines.sort((a, b) => rankOf(a) - rankOf(b) || (a.kind === 'folder' ? -1 : 1));

  const first = new Set<string>();
  const none: ReadonlySet<string> = new Set();
  for (const line of [...lines.filter((l) => l.kind !== 'remove'), ...lines.filter((l) => l.kind === 'remove')]) {
    if (!line.locked) line.locked = stopped(none, line);
    if (line.locked || line.why.length || !air.cues) continue;
    const before = make(first), after = make(withLine(first, line.key));
    const stop = stopped(first, line);
    if (stop) line.why.push(stop);
    if (line.kind !== 'change' || line.move) {
      line.why.push(...byItself(before, after, addressOf), ...newProblems(before, after, addressOf));
      if (line.kind === 'remove' && (after.graphics.length < before.graphics.length || (after.playoutItems ?? []).length < (before.playoutItems ?? []).length)) line.why.push(LAST);
    }
    if (line.why.length) continue;
    line.tick = true;
    first.add(line.key);
  }

  const on = ticked ? new Set(lines.map((l) => l.key).filter((key) => ticked.has(key))) : first;
  const covered = new Set(lines.filter((l) => on.has(l.key)).flatMap(ownPaths));
  for (const line of lines) {
    const next = make(withLine(on, line.key));
    if (!line.locked) line.locked = stopped(on, line);
    for (const d of beside(on, line)) {
      const path = JSON.parse(d) as string[], words = sentence(path, show, next);
      if (on.has(line.key)) covered.add(d);
      if (words === null) continue;
      line.goes.push(words);
      if (path[2] === 'gone' || path[2] === 'alsoIn') line.undoOnly = true;
    }
    const cue = cues.get(line.id);
    if (line.kind === 'remove' && cue?.hotkey) line.goes.push(`Its key ${cue.hotkey.toUpperCase()} goes with it.`);
    if (line.kind === 'remove' && cue && cueKind(cue) === 'control') line.goes.push('Whether the message it sends has changed since is not checked.');
    if (line.move) {
      const order = (next.cues ?? []).map((c) => [c.id, c.folderId ?? null] as const);
      const row = line.kind === 'folder' ? order.find(([, f]) => f === line.id)?.[0] : line.id;
      const to = folderOf(show, line.kind === 'folder' ? null : wanted.get(line.id));
      line.move.to = { after: standing(order, row ?? '', (id) => next.cues!.find((c) => c.id === id)!.label).after, folder: to?.name ?? null, plays: to && folderMode(to) !== 'manual' ? PLAYS[folderMode(to)] : null };
    }
  }

  const result = make(on);
  const reordered = lines.some((l) => on.has(l.key) && (l.kind === 'new' || l.move));
  const names = new Map((result.cues ?? []).map((c) => [c.id, c.label]));
  const ghosts = new Set(lines.filter((l) => (l.kind === 'new' ? !on.has(l.key) : l.kind === 'remove' && on.has(l.key))).map((l) => l.id));
  const news = new Set(lines.filter((l) => l.kind === 'new').map((l) => l.id));
  const byRow = new Map(lines.filter((l) => l.kind !== 'folder').map((l) => [l.id, l.key]));
  const split = reordered && (show.cues ?? []).some((c, i) => c.id !== now[i][0]);
  return {
    lines,
    ticked: lines.map((l) => l.key).filter((key) => on.has(key)),
    order: place(now, s.order, { moves: new Set([...moving].filter((key) => on.has(key))), adds: news, ghosts })
      .map(([id, folder]) => ({ id, name: names.get(id) ?? label(id), folder, line: byRow.get(id) ?? null, there: !ghosts.has(id) })),
    gone,
    byItself: [...byItself(show, result, addressOf), ...newProblems(show, result, addressOf)],
    also: [...new Set([
      ...[...tidies].flatMap((d) => tidyWords(JSON.parse(d) as string[], show, tidy)),
      ...(split ? ['The rows of a folder that stood apart are brought together.'] : []),
      ...diffs(on).filter((d) => !covered.has(d)).map((d) => JSON.parse(d) as string[]).map((d) => sentence(d, show, result) ?? unnamed(d, show, result)),
    ])],
    airUnknown: !air.cues,
  };
}

/** The differences a line says of its own row. */
function ownPaths(line: ChangeLine): string[] {
  if (line.kind === 'folder') return [];
  const own = (...path: string[]) => JSON.stringify(['cues', line.id, ...path]);
  if (line.kind !== 'change') return [own(line.kind === 'new' ? 'new' : 'gone')];
  return [...line.parts.map(({ part }) => (part === 'name' ? own('label') : part === 'note' ? own('note') : own('values', part.slice('values.'.length)))), ...(line.move ? [own('folderId')] : [])];
}

/** What the clean-up does to a show that nobody changed, in words. A scene's copy of a graphic, with what the
 *  production keeps by its name, is said by the row that gets it. */
function tidyWords(path: readonly string[], show: Show, tidy: Show): string[] {
  const [list, id, what] = path;
  if (list === 'cues' && what === 'sourceId') return [`“${show.cues!.find((c) => c.id === id)!.label}” gets a copy of its graphic, which is in another OBS scene too.`];
  if ((list === 'graphics' && what === 'new') || (list === 'show' && tidy.graphics.length > show.graphics.length)) return [];
  return [sentence(path, show, tidy) ?? unnamed(path, show, tidy)];
}

/** The folders whose Take is refused after and was not before, or for another reason. */
function newProblems(a: Show, b: Show, addressOf: ChangeHow['addressOf']): string[] {
  // A sentence names its rows, so the names are the new ones on both sides.
  const names = new Map((b.cues ?? []).map((c) => [c.id, c.label]));
  const could = takeProblems({ ...a, cues: a.cues?.map((c) => ({ ...c, label: names.get(c.id) ?? c.label })) }, addressOf);
  return [...takeProblems(b, addressOf)].filter(([id, why]) => could.get(id) !== why).map(([id, why]) => `The folder “${folderOf(b, id)!.name}” could not be taken then: ${why}`);
}

/** The ticks for a list made again: what was taken away stays away, and nothing new is ticked. When the page
 *  can no longer tell what is on air, nothing is (H4). */
export function keptTicks(shown: ChangeList, next: ChangeList): Set<string> {
  if (next.airUnknown && !shown.airUnknown) return new Set();
  const what = (l: ChangeLine) => canonical([l.parts, l.why, l.print]);
  const had = new Set(shown.ticked), was = new Map(shown.lines.map((l) => [l.key, what(l)]));
  return new Set(next.lines.filter((l) => had.has(l.key) && !l.locked && (l.tick || was.get(l.key) === what(l))).map((l) => l.key));
}

/**
 * THE PRESS (P6), inside the one write: the list is made again from the show as it is stored, and the show its
 * ticks make comes back only while that is the list the person pressed on, and only when everything different
 * in it is in the list. `deps`: the write's own clean-up.
 */
export function agreedChange(stored: Show, s: ShowSuggestion, how: ChangeHow, shown: ChangeList, deps: SceneDeps): Show | string {
  const ticked = new Set(shown.ticked);
  if (!ticked.size) return 'Nothing is ticked.';
  const list = listSuggestion(stored, s, how, ticked);
  if (canonical(list) !== canonical(shown)) return LOOK_AGAIN;
  const locked = list.lines.find((l) => ticked.has(l.key) && l.locked);
  if (locked) return `${locked.name}: ${locked.locked}`;
  const cues = new Set((stored.cues ?? []).map((c) => c.id));
  const met = meet(stored, s), next = prepared(met, ticked, deps);
  if (typeof next === 'string') return next;
  const planned = prepared(met, ticked) as Show;
  const tidies = new Set(differences(stored, tidied(copied(stored), stored, listing(stored)) as Show));
  const named = new Set([...differences(stored, planned).filter((d) => tidies.has(d) || sentence(JSON.parse(d) as string[], stored, planned) !== null), ...list.lines.filter((l) => ticked.has(l.key)).flatMap(ownPaths)]);
  if (cues.size !== (stored.cues ?? []).length) return 'Two rows of this show have the same id, so it cannot be changed this way.';
  const other = differences(stored, next).find((d) => !named.has(d));
  if (other) return unnamed(JSON.parse(other) as string[], stored, next);
  const reordered = list.lines.some((l) => ticked.has(l.key) && (l.kind === 'new' || l.move));
  // With nothing new or moved the order is the stored one, a folder that stands apart in it too.
  const left = new Set(list.order.filter((r) => r.there).map((r) => r.id));
  const order = reordered ? [...left] : [...cues].filter((id) => left.has(id));
  if (canonical((next.cues ?? []).map((c) => c.id)) !== canonical(order)) return LOOK_AGAIN;
  const before = rundownView(stored), after = rundownView(next);
  // What a folder that plays through cannot hold is each line's own question (`stopped`).
  const faultOf = (slice: typeof after) => rundownRefusal({ ...slice, folders: slice.folders.map((f) => ({ ...f, mode: 'manual' as const })) });
  const fault = faultOf(after);
  if (fault && fault !== faultOf(before)) return fault;
  const live = liveRundownRefusal(before, after, { ...how.air, cues: how.air.cues ?? new Set() });
  return live ? 'Something in it is on air. Take it off air, or look again.' : next;
}
