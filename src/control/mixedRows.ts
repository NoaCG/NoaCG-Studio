// A TAKE THAT WOULD PUT TWO ROWS OF ONE TABLE ON AIR ASKS ONCE (#5387; docs/work-specs/dashboard-pages/list-rules.md
// L10). The topic can hold Harbour and the score Old Town, each of them right by itself. So a press is judged by
// what the cues of a list would show after it: two that each hold rows, and none in common, are a mix.
//
// It reads only the texts that tell rows apart. A figure is counted on air, so it is no sign of another row.
// Pure: scripts/mixed-rows.test.mjs runs it in Node.

import type { DashboardButton } from '../model/dashboardPages';
import type { ShowDataset } from '../model/shows';
import { createSampleAsks } from './sampleName.ts';
import { listFills, rowName, type Choice, type ListCue, type ListFacts } from './listButton.ts';

type Rows = ShowDataset['rows'];
type MixList = Pick<DashboardButton, 'id' | 'target' | 'option' | 'cues'>;

/** One list whose graphics would show two rows. */
export interface Mix {
  list: string;
  /** The rows its cues hold: a yes stands as long as these do. */
  held: string;
  text: string;
}

const cell = (values: Readonly<Record<string, string>>, key: string) => values[key] ?? '';

/** The cues of a list that can tell its rows apart, each with the rows that fit what it holds and what it has on air. */
function rowsByCue(facts: ReturnType<ListFacts>, sends: ReadonlySet<string>) {
  const [table, cues, side] = facts;
  if (!table) return null;
  const { fills, names } = listFills(table, cues, side);
  const told = fills.flatMap(({ cue, fill }) => {
    const numbers = new Set(cue.fields.filter((f) => f.kind === 'number').map((f) => f.key));
    const texts = Object.entries(fill).filter(([key]) => !cue.figures.has(key) && !numbers.has(key));
    /** None when the values say nothing: no text of a row, or only empty ones. */
    const fits = (values: ListCue['values'] | null): Rows =>
      !values || texts.every(([key]) => cell(values, key).trim() === '') ? [] : table.rows.filter((row) => texts.every(([key, column]) => cell(row.values, column) === cell(values, key)));
    return texts.length ? [{ cue, sends: sends.has(cue.id), texts: texts.map(([key]) => key), holds: fits(cue.values), airs: cue.live ? fits(cue.aired) : null }] : [];
  });
  return { table, names, told };
}
type Told = NonNullable<ReturnType<typeof rowsByCue>>['told'][number];

const apart = (a: Rows, b: Rows) => a.length > 0 && b.length > 0 && !a.some((row) => b.includes(row));
const heldIn = (told: readonly Told[]) => JSON.stringify(told.map((t) => [t.cue.id, t.holds.map((row) => row.id)]));

/** This page chose the row that the cues hold now, so what is still on air is only waiting for its turn. A name put right
 *  by hand since is no other row. */
const chosenHere = (choice: Choice | undefined, told: readonly Told[]) =>
  !!choice && told.every(({ cue, texts, holds }) => {
    const wrote = choice.wrote.get(cue.id);
    return !!wrote && (holds.length === 0 || texts.every((key) => wrote[key] === cell(cue.values, key)));
  });

/** The lists that a press would leave with two rows. `cueIds`: the cues it sends, as they are now. A cue that is on air
 *  already and would show the same texts there makes no mix. `replaced`: the graphics that the press replaces, so what
 *  they show now is no longer there. */
export function mixesOf(lists: readonly MixList[], facts: ListFacts, choiceOf: (listId: string) => Choice | undefined, cueIds: readonly string[], replaced: ReadonlySet<string> = new Set()): Mix[] {
  const sends = new Set(cueIds);
  return lists.flatMap((list) => {
    if (!list.cues?.some((id) => sends.has(id))) return [];
    const read = rowsByCue(facts(list), sends);
    if (!read) return [];
    const { table, names, told } = read;
    const own = chosenHere(choiceOf(list.id), told);
    const after = told.map((t) => {
      const stays = t.sends || own || replaced.has(t.cue.graphic) ? null : t.airs;
      return { t, onAir: stays !== null, rows: stays ?? t.holds };
    });
    const changes = ({ cue, texts }: Told) => !cue.live || !cue.aired || texts.some((key) => cell(cue.values, key) !== cell(cue.aired!, key));
    for (const [i, a] of after.entries()) for (const b of after.slice(i + 1)) {
      if (![a, b].some(({ t }) => t.sends && changes(t)) || !apart(a.rows, b.rows)) continue;
      const says = ({ t, onAir, rows }: typeof a) => `${t.cue.label} has ${rowName(table, rows, names) ?? 'another row'}${onAir ? ' on air' : ''}`;
      return [{ list: list.id, held: heldIn(told), text: `${says(a)}, ${says(b)}.` }];
    }
    return [];
  });
}

/** Whether a yes to a list is still about what its cues hold. It ends once they hold other rows, or one row
 *  everywhere, on air too. */
function yesStands(facts: ReturnType<ListFacts>, held: string): boolean {
  const read = rowsByCue(facts, new Set());
  if (!read || heldIn(read.told) !== held) return false;
  const rows = read.told.flatMap((t) => [t.holds, ...(t.airs ? [t.airs] : [])]);
  return rows.some((a, i) => rows.slice(i + 1).some((b) => apart(a, b)));
}

/** The question and its answers, as of our sample name (./sampleName.ts): the list stands where its cue does, and the
 *  rows that the cues hold where its name does. */
export function createMixAsks() {
  const yes = new Map<string, string>();
  return {
    ...createSampleAsks({ has: (list, held) => yes.get(list) === held, add: (list, held) => void yes.set(list, held) }),
    /** Forgets the answers that are over. `factsOf`: null for a list that is gone. */
    settle: (factsOf: (listId: string) => ReturnType<ListFacts> | null) => {
      for (const [list, held] of yes) {
        const facts = factsOf(list);
        if (!facts || !yesStands(facts, held)) yes.delete(list);
      }
    },
  };
}
