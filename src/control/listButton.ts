// ONE CHOICE FROM A TABLE FOR SEVERAL GRAPHICS (docs/work-specs/dashboard-pages/list-rules.md): the rows a list
// has, which one its cues hold, which one is on air, what waits to be sent and what a press of Update asks first.
//
// It writes and sends nothing: choosing is the page's own write into the cues, and Update is one verb
// (./graphicVerbs.ts `updateTexts`). Which column fills which field is ../model/datasetFields.ts, as for the
// editor's own Load row.
//
// Runtime imports carry `.ts`, so scripts/list-button.test.mjs runs it in Node.

import type { DashboardButton } from '../model/dashboardPages';
import type { ShowDataset } from '../model/shows';
import { columnsFilled, datasetMatches, hasSideFields } from '../model/datasetFields.ts';
import { ASK_MS } from './quickPress.ts';

type Values = Readonly<Record<string, string>>;

/** One cue as the page knows it now. */
export interface ListCue {
  id: string;
  label: string;
  graphic: string;
  fields: readonly { key: string; label: string; kind?: string }[];
  /** Fields that are never the list's to fill: connected ones, a live candidate's, a running vote's. */
  others: Readonly<Record<string, unknown>>;
  /** The fields that a press on air moves. */
  figures: ReadonlySet<string>;
  /** Its data is typed OGraf data, or this version cannot read it. */
  typed: boolean;
  /** As the operator sees it, typing included. */
  values: Values;
  /** Its graphic shows it now. */
  live: boolean;
  /** What its graphic was last sent, while it shows this cue; null where nobody knows. */
  aired: Values | null;
  /** The fields that another computer moved on air last, whose save is not here yet: nothing of them waits (#5463). */
  newer?: ReadonlySet<string>;
  /** The fields that only counts moved on from what the cue holds (#5507). */
  counted?: ReadonlySet<string>;
}

/** What this page last chose with one list: what each cue held, what it got, and what was on air then. */
export interface Choice {
  was: ReadonlyMap<string, Values>;
  wrote: ReadonlyMap<string, Values>;
  aired: ReadonlyMap<string, Values | null>;
  /** The cues whose choice is over: seen on air, or put back. What is counted there after that is the cue's own. */
  sent?: Set<string>;
  /** The cues whose graphic had a send of this page out at the choice: `aired` can be a picture that it takes back. */
  unsure?: ReadonlySet<string>;
}

/** Names put right by hand (L2), by cue: what was on air and what the cue then held. Such a cue goes on being of the
 *  row on air while both stand, also when a point is on air before it is in the cue. */
export type SameRow = Map<string, string>;

/** A list's table, its cues that are still there, and its side. */
export type ListFacts = (b: Pick<DashboardButton, 'id' | 'target' | 'option' | 'cues'>) => readonly [table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined];

export interface ListRow {
  id: string;
  name: string;
  /** What its next two columns hold. */
  more: string;
}

/** One cue whose text on air is not what it holds. */
export interface ListWait {
  graphic: string;
  cueId: string;
  label: string;
  texts: Values;
  /** The list's other fields that are on air as the cue holds them. */
  same: readonly string[];
}

export interface ListState {
  /** The table's name, or why there is no list. */
  name: string;
  gone: boolean;
  /** What its button says of the choice. */
  chosen: { rows: ReadonlySet<string>; name: string; word: string };
  /** The rows that are on air, by their names, each with what is on air where the table now has something else (#5422). */
  air: ReadonlyMap<string, string>;
  waits: readonly ListWait[];
  /** Its other cues on air: nothing of them is sent, but a press that is still out can change them. */
  beside: readonly ListWait[];
  /** Null: nobody hears what is on air. */
  count: number | null;
  /** What a first press says instead of sending, or null. */
  question: string | null;
  /** Why a press would do nothing, or null. */
  refused: string | null;
  /** One cue only. */
  one: boolean;
}

export const TABLE_GONE = 'This table was removed';
export const CUES_GONE = 'Its cues were removed';
/** How many rows are drawn at once. */
export const ROWS_DRAWN = 200;

/** A cell that was never filled is an empty one. */
const cell = (values: Values, key: string) => values[key] ?? '';

/** Field to column, of what the table fills in this cue; empty where it fills nothing. */
function fillOf(table: ShowDataset, cue: Pick<ListCue, 'fields' | 'others' | 'typed'>, side: string | undefined): Record<string, string> {
  if (cue.typed) return {};
  return Object.fromEntries(Object.entries(columnsFilled(table, [...cue.fields], hasSideFields([...cue.fields]) ? side ?? null : null)).filter(([key]) => !(key in cue.others)));
}

interface Fill { cue: ListCue; fill: Record<string, string> }
interface Read {
  table: ShowDataset;
  fills: Fill[];
  /** The column that names a row: the first that fills a text in every cue, or else in one. */
  names: string | null;
}

function read(table: ShowDataset, cues: readonly ListCue[], side: string | undefined): Read {
  const fills = cues.map((cue) => ({ cue, fill: fillOf(table, cue, side) })).filter(({ fill }) => Object.keys(fill).length > 0);
  const names = (c: { key: string }) => ({ cue, fill }: Fill) => Object.entries(fill).some(([key, column]) => column === c.key && !cue.figures.has(key));
  const column = table.columns.find((c) => fills.length > 0 && fills.every(names(c))) ?? table.columns.find((c) => fills.some(names(c)));
  return { table, fills, names: column?.key ?? null };
}

/** What a list fills in each of its cues, and the column that names a row (./mixedRows.ts). */
export const listFills = read;

/** The rows of a table by what one column holds. A table is a new one after every edit. */
const indexes = new WeakMap<ShowDataset, Map<string, Map<string, ShowDataset['rows']>>>();
function rowsWith(table: ShowDataset, column: string, text: string): ShowDataset['rows'] {
  let columns = indexes.get(table);
  if (!columns) indexes.set(table, (columns = new Map()));
  let index = columns.get(column);
  if (!index) {
    columns.set(column, (index = new Map()));
    for (const row of table.rows) {
      const at = cell(row.values, column);
      const same = index.get(at);
      if (same) same.push(row);
      else index.set(at, [row]);
    }
  }
  return index.get(text) ?? [];
}

/** The text that names a row in what a cue, or its graphic, holds. */
const nameIn = ({ names }: Read, { fill }: Fill, values: Values): string | null => {
  const key = names && Object.keys(fill).find((k) => fill[k] === names);
  return key ? cell(values, key) : null;
};
/** The rows these values are of: whole, or by the name alone. */
function rowsOf(r: Read, f: Fill, values: Values): { whole: ShowDataset['rows']; named: ShowDataset['rows'] } {
  const name = nameIn(r, f, values);
  const named = name === null || name.trim() === '' ? [] : rowsWith(r.table, r.names!, name);
  const from = name === null ? r.table.rows : rowsWith(r.table, r.names!, name);
  return { whole: from.filter((row) => Object.entries(f.fill).every(([key, column]) => cell(row.values, column) === cell(values, key))), named };
}

const shared = (lists: readonly ShowDataset['rows'][]): ShowDataset['rows'] => (lists[0] ?? []).filter((row) => lists.every((list) => list.includes(row)));

/** Whether this page chose what the cue holds now in the list's fields. */
const choseIt = (choice: Choice | undefined, { cue, fill }: Fill): boolean => {
  const wrote = choice?.wrote.get(cue.id);
  return !!wrote && Object.keys(fill).every((key) => key in wrote && wrote[key] === cell(cue.values, key));
};

const differing = ({ cue, fill }: Fill): string[] => Object.keys(fill).filter((key) => cell(cue.values, key) !== cell(cue.aired ?? {}, key));

/** Those of them that wait to be sent. */
const waitingIn = (r: Read, f: Fill): string[] => {
  const differ = differing(f);
  const waits = differ.filter((key) => !f.cue.newer?.has(key));
  // Another row that is newer on air, with one field of this cue's row edited here: half a row never goes by itself.
  return waits.length < differ.length && twoRows(r, f) ? [] : waits;
};

/** A row chosen on this page into `wrote`. `settled`: no send of this page to the cue's graphic is out. A row that is on
 *  air already, with its figures, never waits. */
export function chosenRow(cues: readonly ListCue[], wrote: Choice['wrote'], settled: (cueId: string) => boolean): Choice {
  return {
    was: new Map(cues.map((c) => [c.id, c.values])),
    wrote,
    aired: new Map(cues.map((c) => [c.id, c.aired])),
    sent: new Set(cues.filter(({ id, aired }) => aired && wrote.has(id) && settled(id) && holdsAll(aired, wrote.get(id)!)).map((c) => c.id)),
    unsure: new Set(cues.filter(({ id }) => !settled(id)).map((c) => c.id)),
  };
}

/** A send of this page put these values of a cue on air: a choice that is all there with them is over, whatever is
 *  counted there before the page looks again. A list sends only what waits. `holds`: the cue's values now, where a
 *  figure can have been corrected before the send. */
export function choiceAired(choice: Choice | undefined, cueId: string, values: Values, holds: Values): void {
  const wrote = choice?.wrote.get(cueId);
  if (!wrote) return;
  const airs: Values = { ...(choice!.unsure?.has(cueId) ? {} : choice!.aired.get(cueId)), ...values };
  const all = Object.keys(wrote).every((key) => key in airs);
  if (holdsAll(airs, wrote) || (all && Object.keys(wrote).every((key) => cell(airs, key) === cell(holds, key)))) (choice!.sent ??= new Set()).add(cueId);
}

/** The row that this choice put in every cue is chosen once more, so *Undo* goes on taking back what the first press
 *  did. Not where that choice is over and air shows something else than the row and what was counted on it: this one
 *  waits. */
export const chosenAgain = (before: Choice, cues: readonly ListCue[], wrote: Choice['wrote']): boolean =>
  cues.every(({ id, values, aired, figures, counted }) => {
    const [row, first] = [wrote.get(id), before.wrote.get(id)];
    if (!row) return true;
    const airs = !aired || Object.keys(row).every((key) => cell(aired, key) === row[key] || (figures.has(key) && counted?.has(key)));
    return !!first && JSON.stringify(first) === JSON.stringify(row) && holdsAll(values, row) && (airs || !before.sent?.has(id));
  });

const holdsAll = (values: Values, row: Values) => Object.keys(row).every((key) => cell(values, key) === row[key]);

/** This page's choice for the cue is not on air yet, whatever was typed over it since. `settled`: no send of this page
 *  to its graphic is out, so what air holds is no send that can still fail. */
function pending(choice: Choice | undefined, { cue, fill }: Fill, settled: boolean): boolean {
  const [wrote, was] = [choice?.wrote.get(cue.id), choice?.aired.get(cue.id)];
  if (!choice || !wrote || !was || !cue.aired || choice.sent?.has(cue.id)) return false;
  const keys = Object.keys(fill).filter((key) => key in wrote);
  const texts = keys.filter((key) => !cue.figures.has(key));
  // Put back by hand, or loaded again, to the row on air: nothing of the choice is left in it.
  const back = texts.some((key) => wrote[key] !== cell(cue.aired!, key)) && texts.every((key) => cell(cue.values, key) === cell(cue.aired!, key))
    && keys.every((key) => !cue.figures.has(key) || cell(cue.values, key) !== wrote[key] || wrote[key] === cell(was, key));
  const onAir = keys.every((key) => cell(cue.aired!, key) === wrote[key]) || keys.every((key) => cell(cue.aired!, key) === cell(cue.values, key));
  if (settled && (back || onAir)) {
    (choice.sent ??= new Set()).add(cue.id);
    return false;
  }
  // Another text there since: somebody sent something, and the cue is judged by what it holds.
  return texts.every((key) => cell(cue.aired!, key) === cell(was, key));
}

/** The texts put right by hand in a cue that is still of the row on air (L2): another text in it is one that no other row
 *  has, and what was typed is no other row's. One text only, unless the one that stands names the row. */
function putRight(r: Read, f: Fill, choice: Choice | undefined, settled: boolean): string[] | null {
  const { cue, fill } = f;
  if (!cue.aired || choseIt(choice, f) || pending(choice, f, settled)) return null;
  const typed = differing(f).filter((key) => !cue.figures.has(key));
  const having = (key: string) => rowsWith(r.table, fill[key], cell(cue.values, key));
  const own = Object.keys(fill).filter((key) => !cue.figures.has(key) && !typed.includes(key) && cell(cue.values, key).trim() !== '' && having(key).length === 1);
  const [row] = own.length > 0 ? having(own[0]) : [];
  if (typed.length === 0 || !row || own.some((key) => having(key)[0] !== row) || typed.some((key) => having(key).some((x) => x !== row))) return null;
  return typed.length === 1 || own.some((key) => fill[key] === r.names) ? typed : null;
}

/** The cue holds another row than its graphic shows (L2). */
function staged(r: Read, f: Fill, choice: Choice | undefined, same: SameRow | undefined, settled: boolean): boolean {
  const { cue } = f;
  if (!cue.aired || pending(choice, f, settled)) return true;
  const differ = differing(f);
  if (!differ.some((key) => !cue.figures.has(key))) return false;
  const [holds, airs] = [nameIn(r, f, cue.values), nameIn(r, f, cue.aired)];
  if (holds === null || airs === null || holds === airs || choseIt(choice, f)) return true;
  // The name alone differs, no row has it and the one on air is a row's: put right by hand.
  const pair = JSON.stringify([airs, holds]);
  if (rowsWith(r.table, r.names!, holds).length > 0 || rowsWith(r.table, r.names!, airs).length === 0) return true;
  const own = differ.filter((key) => !(cue.figures.has(key) && cue.counted?.has(key)));
  if (own.length === 1) same?.set(cue.id, pair);
  return own.length > 1 && same?.get(cue.id) !== pair;
}

/** The two names are two rows of the table, so a figure that differs is the other row's own. */
const twoRows = (r: Read, f: Fill): boolean => {
  const [holds, airs] = [nameIn(r, f, f.cue.values), nameIn(r, f, f.cue.aired ?? {})];
  return holds !== null && airs !== null && holds !== airs && rowsWith(r.table, r.names!, holds).length > 0 && rowsWith(r.table, r.names!, airs).length > 0;
};

/** The row that a cue holds and the one its graphic shows, or showed last, by one list, as a press would leave them
 *  (L11). `airs`: null where it is the same row, or none. */
export interface RowPress {
  holds: RowNamed;
  airs: RowNamed | null;
  fields: string[];
  /** Some of the row's fields would stay as another computer put them, and others would change. */
  half: boolean;
}
export interface RowNamed { id: string; name: string }

/** What a press makes of the row in a cue. `own`: what the cue would send by itself, `sends`: what goes, without the
 *  fields that stay as they are, `airs`: what its graphic shows. Null where the cue's texts tell no single row. */
export function rowPress(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, cueId: string, own: Values, sends: Values, airs: Values): RowPress | null {
  if (!table) return null;
  const r = read(table, cues, side);
  const f = r.fills.find(({ cue }) => cue.id === cueId);
  if (!f) return null;
  const texts = Object.entries(f.fill).filter(([key]) => !f.cue.figures.has(key) && f.cue.fields.find((d) => d.key === key)?.kind !== 'number');
  const naming = texts.find(([, column]) => column === r.names);
  /** The one row that has all the texts, or else the name, or else those of them that only one row has: another text
   *  can have been put right by hand. */
  const rowOf = (values: Values): RowNamed | null => {
    if (texts.every(([key]) => cell(values, key).trim() === '')) return null;
    const having = ([key, column]: [string, string]) => rowsWith(r.table, column, cell(values, key));
    const whole = having(texts[0]).filter((row) => texts.every(([key, column]) => cell(row.values, column) === cell(values, key)));
    const named = whole.length > 0 ? whole : naming ? having(naming) : [];
    const rows = named.length > 0 ? named : [...new Set(texts.map(having).filter((found) => found.length === 1).flat())];
    return rows.length === 1 ? { id: rows[0].id, name: nameOf(r.table, rows[0], r.names) } : null;
  };
  const [holds, shows] = [rowOf(own), rowOf(airs)];
  if (!holds) return null;
  const fields = Object.keys(f.fill).filter((key) => key in own);
  if (!shows || shows.id === holds.id) return { holds, airs: null, fields, half: false };
  // A figure left out of the send has a press without an answer, so nobody knows what it shows.
  const unsure = (key: string) => !(key in sends);
  const stays = (key: string) => unsure(key) || cell(sends, key) === cell(airs, key);
  return { holds, airs: shows, fields, half: fields.some((key) => stays(key) && (unsure(key) || cell(own, key) !== cell(airs, key))) && fields.some((key) => !stays(key)) };
}

/** How many figures a question names. */
const FIGURES_NAMED = 4;
/** The figures that a press would put on air over ones this page cannot account for: what it says of them, and what
 *  it would send. */
function figuresOver(r: Read, waiting: readonly Fill[], choice: Choice | undefined): { says: string; sends: string } | null {
  const all = waiting.flatMap((f) => {
    const { cue } = f;
    if (!cue.aired || twoRows(r, f)) return [];
    const mine = choseIt(choice, f);
    return waitingIn(r, f).filter((key) => cue.figures.has(key) && !(mine && cell(choice!.aired.get(cue.id) ?? {}, key) === cell(cue.aired!, key))).map((key) => ({
      cue, label: cue.fields.find((d) => d.key === key)?.label ?? key, airs: cell(cue.aired!, key) || 'empty', holds: cell(cue.values, key) || 'empty',
    }));
  });
  if (all.length === 0) return null;
  const named = all.slice(0, FIGURES_NAMED);
  const more = all.length - named.length;
  const says = named.map(({ cue, label, airs, holds }, i) => `${cue === named[i - 1]?.cue ? '' : `${cue.label}: `}${label} is ${airs} on air and ${holds} in the cue`).join(', ');
  const sends = [...new Set(named.map(({ holds }) => holds))];
  return { says: `${says}${more ? `, and ${more} more` : ''}.`, sends: more ? 'what the cues hold' : sends.length > 1 ? `${sends.slice(0, -1).join(', ')} and ${sends[sends.length - 1]}` : sends[0] };
}

/** What makes a press unsure (L4), in the words of the question; null where it goes at once. Whatever it asks about,
 *  it names every figure that would go over one this page cannot account for. */
function doubt(r: Read, waiting: readonly Fill[], live: readonly Fill[], different: boolean, row: ShowDataset['rows'], choice: Choice | undefined): string | null {
  const over = figuresOver(r, waiting, choice);
  const also = over ? ` ${over.says}` : '';
  if (different) return `These hold different rows.${also} Press again to send them as they are.`;
  // A graphic without the name can be showing another row's figures, and nobody would see it.
  const name = r.fills.map((f) => nameIn(r, f, f.cue.values)).find((n) => n !== null);
  const odd = waiting.length > 0 && name !== undefined
    ? live.find((f) => nameIn(r, f, f.cue.values) === null && !choseIt(choice, f) && !rowsOf(r, f, f.cue.values).whole.some((x) => row.includes(x)))
    : undefined;
  if (odd) return `${odd.cue.label} does not hold what the table has for ${name || 'this row'}.${also} Press again to send it as it is.`;
  const unseen = waiting.find(({ cue }) => !cue.aired);
  if (unseen) return `This page has not seen what ${unseen.cue.label} shows.${also} Press again to send it.`;
  for (const f of waiting) {
    const { cue } = f;
    const [holding, airing] = [nameIn(r, f, cue.values), nameIn(r, f, cue.aired!)];
    if (holding !== airing && !choseIt(choice, f) && rowsWith(r.table, r.names!, holding!).length === 0) {
      return `${cue.label}: ${holding || 'an empty name'} is not in the table.${over ? `${also} Press again to send them.` : ` Press again to send it instead of ${airing || 'an empty one'}.`}`;
    }
  }
  return over && `${over.says} Press again to send ${over.sends}.`;
}

/** What these graphics show in place of the row's present values; empty where they agree. */
function airsInstead(fills: readonly Fill[], row: ShowDataset['rows'][number]): string {
  const other = new Map(fills.flatMap(({ cue, fill }) => Object.entries(fill).filter(([key, column]) => cell(cue.aired!, key) !== cell(row.values, column)).map(([key, column]) => { const shows = cell(cue.aired!, key).trim() || 'empty'; return [JSON.stringify([column, shows]), shows] as const; })));
  return [...other.values()].join(' · ');
}

/** What a list shows, and what a press of its Update would do. `known`: the page hears what is on air. */
export function listState(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, known: boolean, choice: Choice | undefined): ListState {
  const nothing = { chosen: { rows: new Set<string>(), name: '', word: '' }, air: new Map<string, string>(), waits: [], beside: [], count: 0, question: null, one: cues.length === 1 };
  if (!table) return { ...nothing, name: TABLE_GONE, gone: true, refused: TABLE_GONE };
  const r = read(table, cues, side);
  if (r.fills.length === 0) return { ...nothing, name: table.name, gone: true, chosen: { ...nothing.chosen, name: CUES_GONE }, refused: CUES_GONE };

  const held = r.fills.map((f) => rowsOf(r, f, f.cue.values));
  const whole = shared(held.map((h) => h.whole));
  // A cue without the name is of the named row, unless it holds just what another row has.
  const naming = r.fills.map((f) => nameIn(r, f, f.cue.values) !== null);
  const named = shared(held.flatMap((h, i) => (naming[i] ? [h.named] : h.whole.length ? [h.whole] : [])));
  const different = !whole.length && !named.length && held.some((h) => h.whole.length > 0 || h.named.length > 0);
  const rows = whole.length ? whole : named;
  const chosen = {
    rows: new Set(rows.map((row) => row.id)),
    name: rows.length ? nameOf(table, rows[0], r.names) : different ? 'Different rows' : 'Nothing chosen',
    word: rows.length && !whole.length ? 'Changed' : '',
  };

  const live = known ? r.fills.filter(({ cue }) => cue.live) : [];
  const says = live.filter((f) => f.cue.aired && nameIn(r, f, f.cue.aired) !== null);
  const up = new Set((says.length ? says : live).flatMap((f) => (f.cue.aired ? rowsOf(r, f, f.cue.aired)[says.length ? 'named' : 'whole'] : [])));
  // A graphic without the name can be of another row, so only those that say their row are compared with it.
  const air = new Map([...up].map((row) => [row.id, airsInstead(says.filter((f) => rowsOf(r, f, f.cue.aired!).named.includes(row)), row)]));
  const waiting = live.filter((f) => !f.cue.aired || waitingIn(r, f).length > 0);
  const sends = (f: Fill): ListWait => {
    const keys = f.cue.aired ? waitingIn(r, f) : Object.keys(f.fill);
    return { graphic: f.cue.graphic, cueId: f.cue.id, label: f.cue.label, texts: Object.fromEntries(keys.map((key) => [key, cell(f.cue.values, key)])), same: Object.keys(f.fill).filter((key) => !keys.includes(key) && !f.cue.newer?.has(key)) };
  };
  const waits = waiting.map(sends);
  return {
    name: table.name,
    gone: false,
    chosen,
    air,
    waits,
    beside: live.filter((f) => !waiting.includes(f)).map(sends),
    count: known ? waits.length : null,
    question: doubt(r, waiting, live, different, rows, choice),
    refused: !known ? 'Cannot see what is on air.' : live.length === 0 ? 'None of these is on air.' : waits.length === 0 ? 'Nothing waits to be sent.' : null,
    one: r.fills.length === 1,
  };
}

/** The question that a list's Update asked, kept as long as its page. `press`: what a first press says instead of
 *  sending, or null when it goes: nothing is unsure, or just the same was asked less than ten seconds ago (L4). */
export function createListAsk() {
  let asked: { what: string; at: number } | null = null;
  return {
    press: (listId: string, { waits, question }: Pick<ListState, 'waits' | 'question'>, at = performance.now()): string | null => {
      const what = JSON.stringify([listId, waits, question]);
      const answered = asked?.what === what && at - asked.at < ASK_MS;
      asked = question && !answered ? { what, at } : null;
      return answered ? null : question;
    },
  };
}

/** The first of these columns that holds something, or its place in the table. */
const nameOf = (table: ShowDataset, row: ShowDataset['rows'][number], names: string | null): string =>
  (names ? cell(row.values, names) : '') || table.columns.map((c) => cell(row.values, c.key)).find((v) => v.trim() !== '') || `Row ${table.rows.indexOf(row) + 1}`;

/** The same for rows that one cue fits; null where they have several names. */
export function rowName(table: ShowDataset, rows: ShowDataset['rows'], names: string | null): string | null {
  const all = new Set(rows.map((row) => nameOf(table, row, names)));
  return all.size === 1 ? [...all][0] : null;
}

/** The rows that hold `find` in any cell, in the table's order: `ROWS_DRAWN` of them, and how many more there are. */
export function listRows(table: ShowDataset, cues: readonly ListCue[], side: string | undefined, find: string): { rows: ListRow[]; more: number } {
  const { names } = read(table, cues, side);
  const words = find.trim().toLowerCase();
  const found = words ? table.rows.filter((row) => table.columns.some((c) => cell(row.values, c.key).toLowerCase().includes(words))) : table.rows;
  const beside = table.columns.filter((c) => c.key !== (names ?? table.columns[0]?.key)).slice(0, 2);
  return {
    rows: found.slice(0, ROWS_DRAWN).map((row) => ({ id: row.id, name: nameOf(table, row, names), more: beside.map((c) => cell(row.values, c.key)).filter(Boolean).join(' · ') })),
    more: Math.max(0, found.length - ROWS_DRAWN),
  };
}

/** What choosing a row writes, by cue; null when the row or every cue is gone. */
export function rowValues(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, rowId: string): Map<string, Record<string, string>> | null {
  const row = table?.rows.find((x) => x.id === rowId);
  if (!table || !row) return null;
  const { fills } = read(table, cues, side);
  return fills.length ? new Map(fills.map(({ cue, fill }) => [cue.id, Object.fromEntries(Object.entries(fill).map(([key, column]) => [key, cell(row.values, column)]))])) : null;
}

/** What *Undo* puts back: what the cues held before the choice, where they still hold what it wrote. A cue that goes
 *  back to the row on air gets what was counted there since. */
export function choiceBack(choice: Choice | undefined, cues: readonly Pick<ListCue, 'id' | 'values' | 'figures' | 'aired'>[]): Map<string, Record<string, string>> | null {
  const back = new Map<string, Record<string, string>>();
  for (const { id, values, figures, aired } of cues) {
    const [was, wrote, then] = [choice?.was.get(id), choice?.wrote.get(id), choice?.aired.get(id)];
    if (!was || !wrote) continue;
    const keys = Object.keys(wrote);
    const onAir = !!aired && !!then && keys.every((key) => figures.has(key) || (cell(was, key) === cell(aired, key) && cell(then, key) === cell(aired, key)));
    const sent = choice!.sent?.has(id) || (!!aired && keys.every((key) => cell(aired, key) === wrote[key]));
    // Only a figure that was the same on both sides then: another one was not of the row on air, or waited.
    const before = (key: string) => (onAir && !sent && figures.has(key) && cell(was, key) === cell(then!, key) ? cell(aired!, key) : cell(was, key));
    const put = Object.fromEntries(keys.filter((key) => cell(values, key) === wrote[key] && before(key) !== wrote[key]).map((key) => [key, before(key)]));
    if (Object.keys(put).length) back.set(id, put);
  }
  return back.size ? back : null;
}

/** The fields of a cue that this list fills, while the cue holds another row than its graphic shows, or else the texts
 *  put right by hand in it (L2). */
export function stagedFields(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, cueId: string, choice: Choice | undefined, same?: SameRow, settled = true): string[] {
  if (!table) return [];
  const r = read(table, cues, side);
  const f = r.fills.find((x) => x.cue.id === cueId);
  if (!f) return [];
  return putRight(r, f, choice, settled) ?? (staged(r, f, choice, same, settled) ? Object.keys(f.fill) : []);
}

export interface ListOffer {
  table: string;
  name: string;
  option?: string;
  cues: string[];
}
/** Every table that fills a cue, once for each side of a two-sided graphic (L7). */
export function listOffers(tables: readonly ShowDataset[], cues: readonly ListCue[]): ListOffer[] {
  return tables.flatMap((table) => {
    const usable = cues.filter((cue) => !cue.typed && datasetMatches([...cue.fields], table));
    const sides = usable.some((cue) => hasSideFields([...cue.fields])) ? ['A', 'B'] : [undefined];
    return sides.flatMap((side) => {
      const fills = read(table, usable, side).fills.map(({ cue }) => cue.id);
      return fills.length ? [{ table: table.id, name: table.name, ...(side ? { option: side } : {}), cues: fills }] : [];
    });
  });
}
