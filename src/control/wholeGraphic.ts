// A GRAPHIC KEEPS ITS OLD VALUES WHOLE WHEN A CELL IS BROKEN (docs/work-specs/type-on-graphic/spec.md,
// Part 6; #4898): one read of a Sheet or a file never puts a new name above the old name's figures.
//
// Asked by `nextReadState` (./sheetSource.ts), which the browser reader and the server tick share. It is
// worked out anew at each read from what was last written; the one thing remembered is a lost name the
// operator let through (`shownKey`). ES2020 library surface, no DOM; `api/` imports it through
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
}

/** What waits, kept in the source's status so that every page can say it and let it go. */
export interface Waiting {
  graphics: WaitingGraphic[];
  /** Path -> the new text that is not written yet. */
  writes: Record<string, string>;
}

/** The published record holds a read's writes and state up to a size: more than this never waits. */
export const WAITING_MAX = 100_000;

/** The snapshot's note that the operator let a graphic with a lost name through (a memory key). */
export const shownKey = (graphic: string): string => `#shown:${graphic}`;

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
 * its score). `textOf` answers a path's texts, the new one and the one before.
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
  const last = (p: string) => snapshot[p] ?? shown?.(p);
  /** This read changes what the graphic shows. */
  const moves = (p: string) => read[p] !== undefined && read[p] !== last(p) && read[p] !== shown?.(p);
  const lost = (p: string) => read[p] === undefined && !!(shown?.(p) ?? snapshot[p])?.trim();
  const pathsOf = (g: FollowedGraphic) => [...new Set(g.fields.flatMap((f) => (f.path === null ? [] : [f.path])))];

  // The button's write (or the operator's own) is on screen: what waited has been let through.
  const before = o.before && Object.entries(o.before.writes);
  const letThrough = !!before?.length && !!shown && before.every(([p, text]) => shown(p) === text);
  const memory: Record<string, string> = {};
  const facts = graphics.map((g) => {
    const paths = pathsOf(g);
    const names = namePaths(g.fields, (p) => [read[p], last(p)]);
    const lostName = [...names].some(lost);
    const key = shownKey(g.graphic);
    if (lostName && (snapshot[key] !== undefined || (letThrough && o.before!.graphics.some((w) => w.graphic === g.graphic)))) memory[key] = '1';
    const figures = new Set(g.fields.filter((f) => f.kind === 'lines' || f.kind === 'image').map((f) => f.path));
    return {
      g,
      paths,
      own: paths.filter(lost),
      renamed: [...names].some((p) => last(p) !== undefined && moves(p)),
      // Numbers alone go on under a lost name.
      strange: lostName && !memory[key] && paths.some((p) => moves(p) && (figures.has(p) || hasLetter(read[p]))),
      // Never read before and no data to ask: whether the names changed is not known.
      unknown: !shown && paths.every((p) => snapshot[p] === undefined) ? paths.filter((p) => read[p] === undefined) : [],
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
      if (!((own.length > 0 && (f.renamed || f.strange || f.unknown.length > 0)) || (shared !== undefined && f.renamed))) continue;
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
  if (waits.size === 0 || Object.entries(writes).reduce((n, [p, text]) => n + p.length + text.length, 0) > WAITING_MAX) return none;
  for (const { g, paths } of facts) {
    const only = paths.filter((p) => keep.has(p) && moves(p));
    if (waits.has(g.graphic) || only.length === 0) continue;
    const root = keep.get(only[0])!;
    waits.set(g.graphic, { graphic: g.graphic, cells: root.cells, with: root.with ?? root.graphic, only: only.map(o.nameOf) });
  }
  return { waiting: { graphics: [...waits.values()], writes }, keep: new Set(keep.keys()), memory };
}

const listed = (words: readonly string[]): string => {
  const named = words.length > 4 ? [...words.slice(0, 3), `${words.length - 3} more`] : [...words];
  const end = named.pop() ?? '';
  return named.length > 0 ? `${named.join(', ')} and ${end}` : end;
};

/** What waits, a sentence for each graphic without its full stop: those on air first, and said so. */
export function waitingWords(waiting: Waiting | undefined, onAir: (graphic: string) => boolean = () => false): string[] {
  const say = (w: WaitingGraphic): string => {
    const keeps = `${w.graphic} keeps its old ${w.only ? listed(w.only) : 'values'}`;
    return `${onAir(w.graphic) ? 'On air: ' : ''}${keeps}${w.with ? `, waiting with ${w.with} for ${listed(w.cells)}` : ` until ${listed(w.cells)} ${w.cells.length > 1 ? 'are' : 'is'} fixed`}`;
  };
  const all = waiting?.graphics ?? [];
  return [...all.filter((w) => onAir(w.graphic)), ...all.filter((w) => !onAir(w.graphic))].map(say);
}
