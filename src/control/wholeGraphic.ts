// A GRAPHIC KEEPS ITS OLD VALUES WHOLE WHEN A CELL IS BROKEN (docs/work-specs/type-on-graphic/spec.md,
// Part 6; #4898): one read of a Sheet or a file never puts a new name above the old name's figures.
//
// Asked by `nextReadState` (./sheetSource.ts), which the browser reader and the server tick share. It is
// worked out anew at each read from what was last written; what is remembered besides is a lost name the
// operator let through (`shownKey`) and an old value on screen that no read has written (`keptKey`). ES2020 library surface, no DOM; `api/` imports it through
// sheetSource. scripts/whole-graphic.test.mjs drives it.

import { sourcePaths, type ProductionBindings } from '../model/productionData.js';
import type { FieldDescriptor, FieldKind } from '../model/fieldModel';

/** A graphic that follows a source: all its fields in its own order, `path` where the source fills one. */
export interface FollowedGraphic {
  graphic: string;
  fields: { path: string | null; kind: FieldKind | null }[];
}

export interface WaitingGraphic {
  graphic: string;
  /** What it waits for: "D5 (#N/A)", "Candidates (missing)". */
  cells: string[];
  /** The graphic whose cell it is, when this one waits only because the two share a value. */
  with?: string;
  /** The shared values it keeps, when the rest of it goes on. */
  only?: string[];
  /** Set when a name of it is lost: the paths of those names, and of the other words waiting above them. */
  lost?: { names: string[]; by: string[] };
}

/** What waits, kept in the source's status so that every page can say it and let it go. */
export interface Waiting {
  graphics: WaitingGraphic[];
  /** Path -> the new text that is not written yet. */
  writes: Record<string, string>;
  /** Those of them that made it wait: the new names, or the other words above a lost one. */
  by: string[];
  /** Read without knowing what is on screen, so that it may all be there already without a press. */
  blind?: true;
}

/** The published record holds a read's writes and state up to a size in bytes: more than this never waits. */
export const WAITING_MAX = 100_000;

/** The snapshot's note of the lost names that the operator let a graphic through with (a memory key). */
export const shownKey = (graphic: string): string => `#shown:${graphic}`;

/** The snapshot's note of the old text on screen for a path that no read has written, for a reader that cannot see it. */
export const keptKey = (path: string): string => `#kept:${path}`;

/** What `shownKey` holds for a graphic that waited under lost names. */
export const namesNote = (w: WaitingGraphic): string => (w.lost?.names ?? []).join('\n');

const bytes = (text: string): number => [...text].reduce((n, c) => n + (c < '\u0080' ? 1 : c < '\u0800' ? 2 : c < '\u{10000}' ? 3 : 4), 0);

/** What waited is on screen: the operator let it go, here or on another page. */
export const letGo = (waiting: Waiting, shown: (path: string) => string | undefined): boolean =>
  waiting.by.length > 0 && waiting.by.every((path) => shown(path) === waiting.writes[path]);

export function followedGraphics(
  bindings: ProductionBindings | undefined,
  sourceId: string,
  fieldsOf: (graphic: string) => FieldDescriptor[] | null,
): FollowedGraphic[] {
  const paths = new Map<string, Map<string, string>>();
  for (const { graphic, fieldId, path } of sourcePaths(bindings, sourceId)) paths.set(graphic, (paths.get(graphic) ?? new Map<string, string>()).set(fieldId, path));
  return [...paths].map(([graphic, byField]) => {
    const declared = fieldsOf(graphic) ?? [];
    const known = new Set(declared.map((d) => d.key));
    return {
      graphic,
      fields: [
        ...declared.map((d) => ({ path: byField.get(d.key) ?? null, kind: d.kind })),
        ...[...byField].filter(([id]) => !known.has(id)).map(([, path]) => ({ path, kind: null })),
      ],
    };
  });
}

const hasLetter = (text: string | undefined): boolean => text !== undefined && /\p{L}/u.test(text);

/**
 * The paths that name a graphic: its first words up to the first number or list after them, and each
 * later text that stands directly before a number, a list or a text without a letter ("Team B" before
 * its score). `textOf` answers a path's texts: the new one, the one before and the one on screen.
 */
export function namePaths(fields: FollowedGraphic['fields'], textOf: (path: string) => readonly (string | undefined)[]): Set<string> {
  const names = new Set<string>();
  const isWords = (f: FollowedGraphic['fields'][number]) => f.kind === 'text' && f.path !== null && textOf(f.path).some(hasLetter);
  const isFigure = (f: FollowedGraphic['fields'][number] | undefined): boolean => {
    if (!f) return false;
    if (f.kind === 'number' || f.kind === 'lines') return true;
    if (f.kind !== 'text' || f.path === null) return false;
    const texts = textOf(f.path);
    return texts.some((t) => t?.trim()) && !texts.some(hasLetter);
  };
  let first = true;
  fields.forEach((f, i) => {
    if (names.size > 0 && (f.kind === 'number' || f.kind === 'lines')) first = false;
    if (isWords(f) && (first || isFigure(fields[i + 1]))) names.add(f.path!);
  });
  return names;
}

/**
 * Which graphics wait at this read, or null when none does. `keep` is every path that is not written;
 * `memory` is what the snapshot remembers from now on.
 */
export function waitingGraphics(o: {
  graphics: readonly FollowedGraphic[];
  /** Path -> the value this read gives it; a path it gives none is absent. */
  read: Readonly<Record<string, string>>;
  /** Why a path has no value, as the operator reads it. */
  cause: (path: string) => string;
  /** The name of a path's value. */
  nameOf: (path: string) => string;
  snapshot: Readonly<Record<string, string>>;
  /** What the production's data shows, or absent when this reader does not know it. */
  shown?: (path: string) => string | undefined;
  /** What waited at the read before. */
  before?: Waiting;
}): { waiting: Waiting | null; keep: ReadonlySet<string>; memory: Record<string, string> } {
  const { graphics, read, snapshot, shown } = o;
  const last = (p: string): string | undefined =>
    snapshot[p]?.trim() ? snapshot[p] : shown ? snapshot[p] ?? shown(p) : snapshot[keptKey(p)] ?? snapshot[p];
  /** This read changes what the graphic shows. */
  const moves = (p: string) => read[p] !== undefined && read[p] !== last(p) && read[p] !== shown?.(p);
  const lost = (p: string) => read[p] === undefined && !!(shown?.(p) ?? last(p))?.trim();
  const pathsOf = (g: FollowedGraphic) => [...new Set(g.fields.flatMap((f) => (f.path === null ? [] : [f.path])))];

  // The button's write (or the operator's own) is on screen, for this graphic. One is enough: another
  // page's button may have written what the read before this one gave.
  const letThrough = new Map<string, string>();
  for (const w of shown && o.before ? o.before.graphics : []) {
    if (w.lost?.by.some((p) => shown!(p) === o.before!.writes[p])) letThrough.set(shownKey(w.graphic), namesNote(w));
  }
  const memory: Record<string, string> = {};
  const remember = (p: string) => {
    const text = shown?.(p) ?? snapshot[keptKey(p)];
    if (!snapshot[p]?.trim() && text !== undefined && text !== snapshot[p]) memory[keptKey(p)] = text;
  };
  const facts = graphics.map((g) => {
    const paths = pathsOf(g);
    const names = namePaths(g.fields, (p) => [read[p], last(p), shown?.(p)]);
    const lostNames = [...names].filter(lost);
    const key = shownKey(g.graphic);
    const past = new Set([snapshot[key], letThrough.get(key)].flatMap((note) => note?.split('\n') ?? []));
    if (lostNames.length > 0 && lostNames.every((p) => past.has(p))) memory[key] = lostNames.join('\n');
    // Also what the operator typed over an empty cell, for as long as that cell stays empty.
    for (const p of paths) if (lost(p) || (read[p] !== undefined && read[p] === snapshot[p])) remember(p);
    const figures = new Set(g.fields.filter((f) => f.kind === 'lines' || f.kind === 'image').map((f) => f.path));
    return {
      g,
      paths,
      own: paths.filter(lost),
      renamed: [...names].filter((p) => last(p) !== undefined && moves(p)),
      lostNames,
      // Numbers alone go on under a lost name.
      strange: lostNames.length > 0 && !memory[key] ? paths.filter((p) => moves(p) && (figures.has(p) || hasLetter(read[p]))) : [],
      // Never read before and no data to ask: whether the names changed is not known.
      unknown: !shown && paths.every((p) => snapshot[p] === undefined) ? paths.filter((p) => read[p] === undefined) : [],
      unread: !shown && paths.every((p) => last(p) === undefined) && g.fields.some((f) => f.kind === 'text' && f.path !== null && read[f.path] !== undefined),
      named: g.fields.some((f) => f.kind === 'text' && f.path !== null),
    };
  });

  const waits = new Map<string, WaitingGraphic>();
  /** A path that waits, with the graphic it waits for. */
  const keep = new Map<string, WaitingGraphic>();
  for (let more = true; more; ) {
    more = false;
    for (const f of facts) {
      if (waits.has(f.g.graphic)) continue;
      const own = f.own.length > 0 ? f.own : f.named ? f.unknown : [];
      const shared = f.paths.find((p) => keep.has(p) && moves(p));
      if (!((own.length > 0 && (f.renamed.length > 0 || f.strange.length > 0 || f.unknown.length > 0)) || (shared !== undefined && (f.renamed.length > 0 || f.unread)))) continue;
      const root = shared === undefined ? undefined : keep.get(shared)!;
      const entry: WaitingGraphic =
        own.length > 0 || !root
          ? { graphic: f.g.graphic, cells: [...new Set(own.map(o.cause))] }
          : { graphic: f.g.graphic, cells: root.cells, with: root.with ?? root.graphic };
      waits.set(f.g.graphic, entry);
      for (const p of f.paths) if (!keep.has(p)) keep.set(p, entry);
      more = true;
    }
  }
  const writes: Record<string, string> = {};
  for (const p of keep.keys()) if (read[p] !== undefined && read[p] !== snapshot[p]) writes[p] = read[p];
  const none = { waiting: null, keep: new Set<string>(), memory };
  if (waits.size === 0 || Object.entries(writes).reduce((n, [p, text]) => n + bytes(p) + bytes(text), 0) > WAITING_MAX) return none;
  for (const { g, paths } of facts) {
    const only = paths.filter((p) => keep.has(p) && moves(p));
    if (waits.has(g.graphic) || only.length === 0) continue;
    const root = keep.get(only[0])!;
    waits.set(g.graphic, { graphic: g.graphic, cells: root.cells, with: root.with ?? root.graphic, only: only.map(o.nameOf) });
  }
  const by = [...new Set(facts.filter((f) => waits.has(f.g.graphic) && !waits.get(f.g.graphic)!.only).flatMap((f) => [...f.renamed, ...f.strange]))].filter((p) => writes[p] !== undefined);
  for (const p of keep.keys()) remember(p);
  for (const { g, lostNames, strange } of facts) {
    const entry = waits.get(g.graphic);
    const above = strange.filter((p) => writes[p] !== undefined);
    if (entry && above.length > 0) entry.lost = { names: lostNames, by: above };
  }
  const blind = facts.some((f) => waits.has(f.g.graphic) && (f.unknown.length > 0 || f.unread));
  return { waiting: { graphics: [...waits.values()], writes, by, ...(blind ? { blind } : {}) }, keep: new Set(keep.keys()), memory };
}

const listed = (words: readonly string[]): string => {
  const named = words.length > 4 ? [...words.slice(0, 3), `${words.length - 3} more`] : [...words];
  const end = named.pop() ?? '';
  return named.length > 0 ? `${named.join(', ')} and ${end}` : end;
};

/** What waits, a sentence for each graphic without its full stop: those on air first, and said so. */
export function waitingWords(waiting: Pick<Waiting, 'graphics'> | undefined, onAir: (graphic: string) => boolean = () => false): string[] {
  const say = (w: WaitingGraphic): string => {
    const keeps = `${w.graphic} keeps its old ${w.only ? listed(w.only) : 'values'}`;
    return `${onAir(w.graphic) ? 'On air: ' : ''}${keeps}${w.with ? `, waiting with ${w.with} for ${listed(w.cells)}` : ` until ${listed(w.cells)} ${w.cells.length > 1 ? 'are' : 'is'} fixed`}`;
  };
  const all = waiting?.graphics ?? [];
  return [...all.filter((w) => onAir(w.graphic)), ...all.filter((w) => !onAir(w.graphic))].map(say);
}
