// WHAT AN OPERATOR DASHBOARD DRAWS (docs/work-specs/operator-dashboards/spec.md): each tile of a
// dashboard worked out from the production as it stands. Plain data in, plain data out, so
// scripts/dashboard.test.mjs runs it in Node.
//
// A dashboard is an arrangement, never a control system of its own. A cue or folder tile is a pin
// chip drawn as one key (./pinChips.ts), a live tile is that graphic's pinned block
// (./liveControls.ts), and a choice sets the live candidates the cues already have
// (./sourceMapping.ts). Nothing here sends, times or remembers anything.

import type { DashboardTile, PinnedItem } from '../model/profile.ts';
import type { CollectionRecipe, CueSelection } from '../model/productionData';
import type { ShowCue, ShowFolder } from '../model/shows';
import type { CollectionEntity } from './sourceMapping';
import type { DockRow } from './dockPress';
import { pinChips, type PinChip, type PinChipInput } from './pinChips.ts';

export type DashboardView = 'rundown' | 'both' | 'dashboard';
export const DASHBOARD_VIEWS: readonly DashboardView[] = ['rundown', 'both', 'dashboard'];

/** The dashboard a page shows: the one picked on this device, else the first. */
export const pickedDashboard = <T extends { id: string }>(list: readonly T[], id: string | null): T | null => list.find((d) => d.id === id) ?? list[0] ?? null;

/** One key of a dashboard: what it is called, what its next press does, and why it would not go. */
export interface TileKey {
  chip: PinChip;
  /** What a press does now, as the key says it. Null: nothing (gone, sending, or nothing to do). */
  action: 'take' | 'out' | null;
  /** The key's word: Take, Out, Send, Sending. */
  word: string;
  /** Why it would not go, or what its last press came to. */
  note: string | null;
}

/**
 * A cue's or folder's ONE KEY: Take while it is off, Out while it is on. The press is bound to the
 * action the key showed (./dockPress.ts), so two quick presses never make an Out of a Take. A cue
 * that has no Out (an OSC or HTTP cue) stays a Send. `row` is the cue's press as the dock reads it.
 */
export function tileKey(pin: PinnedItem, input: PinChipInput, options: { sends: (cue: ShowCue) => boolean; row?: DockRow }): TileKey {
  const [chip] = pinChips([pin], input);
  if (chip.gone) return { chip, action: null, word: '', note: chip.gone };
  const cue = pin.kind === 'cue' ? input.cues.find((c) => c.id === pin.id) : undefined;
  if (cue && options.sends(cue)) return { chip, action: chip.refused ? null : 'take', word: 'Send', note: chip.refused };
  const { row } = options;
  if (row?.state === 'sending') return { chip, action: null, word: 'Sending', note: null };
  if (row?.state === 'unconfirmed') return { chip, action: null, word: 'Not confirmed', note: row.note };
  if (chip.out && chip.outReady) return { chip, action: 'out', word: 'Out', note: row?.note ?? null };
  if (!chip.play) return { chip, action: null, word: 'Out', note: row?.note ?? null };
  return { chip, action: chip.refused ? null : 'take', word: 'Take', note: row?.note ?? chip.refused };
}


// ── The choice ────────────────────────────────────────────────────────────────────────────────

/** One cue of a choice, as the page reads it. */
export interface ChoiceCue {
  cue: ShowCue;
  /** Its recipe and selection, or why its live candidate cannot be used. */
  gate: { status: 'ok'; recipe: CollectionRecipe; selection: CueSelection } | { status: 'none' } | { status: string; reason: string };
  /** The record its layer airs, while this cue is the one on air there. */
  aired: readonly (string | number)[] | null;
}

export interface ChoiceRecord {
  id: string;
  key: (string | number)[];
  label: string;
  /** Every cue of the choice holds it now: the next Take or Update shows it. */
  staged: boolean;
  /** One of the choice's cues airs it. */
  aired: boolean;
}

export interface ChoiceTile {
  cues: ShowCue[];
  records: ChoiceRecord[];
  /** The cues on air with another record than the staged one: what Update all updates. */
  waiting: ShowCue[];
  /** Why there is nothing to pick from. */
  problem: string | null;
  /** Cues of the choice that are gone from the rundown. */
  missing: number;
}

export const CHOICE_NOT_SET = 'These cues do not pick from a list.';
export const CHOICE_MIXED = 'These cues pick from different lists.';
const keyId = (key: readonly (string | number)[]): string => JSON.stringify(key);

/**
 * A choice tile: the records its cues' live candidates pick from. They must read ONE collection by
 * the same key, or a press would mean another thing to each cue; then the tile says so and offers
 * nothing. `entities` lists a recipe's records in this render's tree.
 */
export function choiceTile(
  wanted: number,
  cues: readonly ChoiceCue[],
  entities: (recipe: CollectionRecipe) => { entities: CollectionEntity[] } | { problem: string },
): ChoiceTile {
  const base = { cues: cues.map((c) => c.cue), missing: wanted - cues.length };
  const none = (problem: string): ChoiceTile => ({ ...base, records: [], waiting: [], problem });
  if (cues.length === 0) return none('Its cues were deleted.');
  const ready: { cue: ShowCue; recipe: CollectionRecipe; selection: CueSelection; aired: ChoiceCue['aired'] }[] = [];
  for (const { cue, gate, aired } of cues) {
    if (gate.status === 'none') return none(CHOICE_NOT_SET);
    if (!('recipe' in gate)) return none((gate as { reason: string }).reason);
    ready.push({ cue, recipe: gate.recipe, selection: gate.selection, aired });
  }
  const list = (r: CollectionRecipe) => JSON.stringify([r.sourceId, r.from, r.key]);
  if (ready.some((r) => list(r.recipe) !== list(ready[0].recipe))) return none(CHOICE_MIXED);
  const listed = entities(ready[0].recipe);
  if ('problem' in listed) return none(listed.problem);
  const twice = new Set<string>();
  const seen = new Set<string>();
  for (const e of listed.entities) (seen.has(e.label) ? twice : seen).add(e.label);
  return {
    ...base,
    problem: listed.entities.length === 0 ? 'The list is empty.' : null,
    records: listed.entities.map((e) => {
      const id = keyId(e.key);
      const name = e.label || e.key.join(' ');
      return {
        id,
        key: e.key,
        // Two records of one name are told apart by their key.
        label: twice.has(e.label) ? `${name} · ${e.key.join(' ')}` : name,
        staged: ready.every((r) => keyId(r.selection.key) === id),
        aired: ready.some((r) => r.aired !== null && keyId(r.aired) === id),
      };
    }),
    waiting: ready.filter((r) => r.aired !== null && keyId(r.aired) !== keyId(r.selection.key)).map((r) => r.cue),
  };
}

/** The records whose words all start or stand in the label, as the rundown's find matches. */
export function matchRecords(records: readonly ChoiceRecord[], query: string): ChoiceRecord[] {
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = plain(query).split(/\s+/).filter(Boolean);
  return words.length === 0 ? [...records] : records.filter((r) => words.every((w) => plain(`${r.label} ${r.key.join(' ')}`).includes(w)));
}

// ── What can be put on one ───────────────────────────────────────────────────────────────────

const tileId = (t: DashboardTile): string => (t.kind === 'choice' ? `choice:${[...t.cues].sort().join(',')}` : `${t.kind}:${t.id}`);
export const sameTile = (a: DashboardTile, b: DashboardTile): boolean => tileId(a) === tileId(b);
export { tileId };

export interface AddOption {
  tile: DashboardTile;
  label: string;
  group: 'Cues' | 'Folders' | 'Live controls' | 'Choices';
}

/** Everything of the production a dashboard can hold, by its current name. A choice is offered per
 *  collection and key, over every cue that picks from it. */
export function addOptions(input: {
  cues: readonly ShowCue[];
  folders: readonly ShowFolder[];
  /** The pool graphics with live controls. */
  live: readonly { id: string; name: string }[];
  /** A cue's collection, as one text, and what to call it; null when it picks from none. */
  listOf: (cue: ShowCue) => { id: string; name: string } | null;
}): AddOption[] {
  const lists = new Map<string, { name: string; cues: string[] }>();
  for (const cue of input.cues) {
    const list = input.listOf(cue);
    if (!list) continue;
    const entry = lists.get(list.id) ?? { name: list.name, cues: [] };
    entry.cues.push(cue.id);
    lists.set(list.id, entry);
  }
  return [
    ...input.cues.map((c): AddOption => ({ group: 'Cues', label: c.label, tile: { kind: 'cue', id: c.id } })),
    ...input.folders.map((f): AddOption => ({ group: 'Folders', label: f.name, tile: { kind: 'folder', id: f.id } })),
    ...input.live.map((g): AddOption => ({ group: 'Live controls', label: g.name, tile: { kind: 'live', id: g.id } })),
    ...[...lists.values()].map((l): AddOption => ({ group: 'Choices', label: l.name, tile: { kind: 'choice', cues: l.cues } })),
  ];
}
