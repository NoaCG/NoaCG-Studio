// THE SHOW AS AN AGENT READS IT (docs/work-specs/change-show/spec.md A1 to A3): plain data with the graphics
// and their fields, the folders, and every row in order. What cannot be changed is there with its reason.
//
// Never in it: what a device cue sends, addresses, keys, links and files. A file's or device's cue is a row
// with its name alone.
//
// Pure and free of the browser's store; ./showChange.ts holds the rules over it.

import type { FieldDescriptor, FieldKind } from '../model/fieldModel';
import type { Show, ShowCue } from '../model/shows';
import { contentHash } from '../model/contentHash.ts';
import { cueKind, controlReadOnly, readLocked, readWanted } from '../model/controlCue.ts';
import { readAuto } from '../model/cueEnd.ts';
import { typedReadOnly } from '../model/ografTyped.ts';
import { selectionReadOnly } from '../model/productionData.ts';
import { canonical } from '../model/publishedRecord.ts';
import { folderIdOf, folderMode, settleFolders } from '../model/showFolders.ts';
import { cueOff, cueWhy, graphicTyping, type GraphicTyping } from './cueTyping.ts';

/** The longest text that is read and changed. */
export const TEXT_LIMIT = 20_000;

export interface ReadField {
  id: string;
  label: string;
  kind: FieldKind;
  options?: { label: string; value: string }[];
  /** What a new cue starts with. */
  starts: string;
}

export interface ReadGraphic {
  id: string;
  name: string;
  fields: ReadField[];
  /** Why no cue of it is made and none of its texts change. */
  fixed?: string;
  /** Its other fields, and why each is left out. */
  kept?: Record<string, string>;
}

export interface ReadFolder {
  id: string;
  name: string;
  plays: string;
  /** It waits for its first cue, so it stands after every row. */
  empty?: true;
}

export interface ReadRow {
  id: string;
  kind: 'graphic' | 'file' | 'device';
  name: string;
  note: string;
  graphic: string | null;
  folder: string | null;
  /** The fields that can be changed. */
  values: Record<string, string>;
  /** Why none of its texts change. */
  fixed?: string;
  /** Fields of this cue alone that do not change, and why. */
  kept?: Record<string, string>;
  /** A later version of NoaCG wrote it: it can only be moved, and keeps its folder. */
  later?: true;
  ends?: { after: number; then: string };
  /** The whole cue as one short word, so that a removal knows whether it is still the same. */
  print: string;
}

export interface ShowReading {
  v: 1;
  show: { id: string; name: string };
  graphics: ReadGraphic[];
  folders: ReadFolder[];
  rows: ReadRow[];
}

export const PLAYS = { manual: 'one by one', through: 'its clips one after another', together: 'all together' } as const;
const ENDS = { out: 'goes out', next: 'takes the next cue', 'out-next': 'goes out and takes the next cue' } as const;
const LATER = 'a later version of NoaCG made it';

/** Whether a later version of NoaCG wrote this cue, so that every write here keeps it whole. */
export const laterCue = (show: Pick<Show, 'collections'>, cue: ShowCue): boolean =>
  (controlReadOnly(cue) && !readLocked(cue.control) && !readWanted(cue.control)) || typedReadOnly(cue) || selectionReadOnly(cue, show.collections);

/** A cue as one short word. A device's message is left out: from its hash one could test guesses about it. */
export function cuePrint({ control: _sent, ...cue }: ShowCue): string {
  return contentHash(canonical(cue));
}

/** The value a field of a cue shows. */
export const valueIn = (cue: Pick<ShowCue, 'values'>, d: Pick<FieldDescriptor, 'key' | 'defaultValue'>): string => String(cue.values?.[d.key] ?? d.defaultValue ?? '');

/** The one answer to what may be changed in a show, for the reading and for the list. */
export function showTyping(show: Show, own: ReadonlySet<string>) {
  const typing = graphicTyping(show, own);
  const why = cueWhy(show);
  const graphics = new Map(show.graphics.map((g) => [g.id, { g, ...typing(g) }] as const));
  /** The fields of a cue that change, those that do not with the reason, and why none does. */
  const cue = (c: ShowCue): Pick<GraphicTyping, 'typed' | 'kept' | 'why'> => {
    const of = cueKind(c) === 'graphic' ? graphics.get(c.sourceId) : undefined;
    if (!of) return { typed: [], kept: {}, why: laterCue(show, c) ? LATER : cueKind(c) === 'server' ? 'it plays a file' : cueKind(c) === 'control' ? 'it sends to a device' : 'its graphic is gone' };
    const not = laterCue(show, c) ? LATER : (of.why ?? why(c));
    if (not) return { typed: [], kept: {}, why: not };
    const off = new Set(cueOff(show, c));
    const kept: Record<string, string> = {};
    const typed = of.typed.filter((d) => {
      if (off.has(d.key)) kept[d.key] = 'a message or live data fills it';
      else if (valueIn(c, d).length > TEXT_LIMIT) kept[d.key] = 'its text is too long';
      return kept[d.key] === undefined;
    });
    return { typed, kept, why: null };
  };
  return { graphics, cue };
}

/** `own`: the graphics that read their own sheet, by name. */
export function readShow(show: Show, own: ReadonlySet<string>): ShowReading {
  const typing = showTyping(show, own);
  const { cues, folders } = settleFolders(show.cues ?? [], show.folders);
  const live = new Set(folders.map((f) => f.id));
  const some = <T extends object>(name: string, value: T) => (Object.keys(value).length ? { [name]: value } : {});
  return {
    v: 1,
    show: { id: show.id, name: show.name },
    graphics: [...typing.graphics.values()].map(({ g, typed, kept, why }) => ({
      id: g.id,
      name: g.name,
      fields: why ? [] : typed.map((d) => ({ id: d.key, label: d.label, kind: d.kind, ...(d.options ? { options: d.options.map((o) => ({ label: o.label, value: o.value })) } : {}), starts: String(d.defaultValue ?? '') })),
      ...(why ? { fixed: why } : some('kept', kept)),
    })),
    folders: folders.map((f) => ({ id: f.id, name: f.name, plays: PLAYS[folderMode(f)], ...(f.empty ? { empty: true as const } : {}) })),
    rows: cues.map((c): ReadRow => {
      const kind = cueKind(c);
      const { typed, kept, why } = typing.cue(c);
      const auto = readAuto(c);
      return {
        id: c.id,
        kind: kind === 'graphic' ? 'graphic' : kind === 'server' ? 'file' : 'device',
        name: c.label,
        note: c.note ?? '',
        graphic: kind === 'graphic' ? c.sourceId : null,
        folder: folderIdOf(c, live) ?? null,
        values: Object.fromEntries(typed.map((d) => [d.key, valueIn(c, d)])),
        ...(why ? { fixed: why } : some('kept', kept)),
        ...(laterCue(show, c) ? { later: true as const } : {}),
        ...(auto ? { ends: { after: auto.after, then: ENDS[auto.then] } } : {}),
        print: cuePrint(c),
      };
    }),
  };
}
