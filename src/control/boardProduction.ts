import { readShowProfile } from '../model/profile';
import type { Show, ShowCue } from '../model/shows';
import { dashboardUpdates } from './dashboardUpdates';
import type { AirPart } from './playoutSession';
import { boardFields, readShowBoard, type ShowBoard } from './showBoard';

type BoardRow = { graphic: string; cue: ShowCue };
export type BoardProduction = { state: ShowBoard; rows: BoardRow[] };

// Imports mint new ids, so resolve each graphic name to exactly one native cue.
// If the mapping stops being safe the ordinary rundown remains available.
export function readBoardProduction(show: Show, expected?: BoardProduction): BoardProduction | null {
  if (!show.data?.noacgBoard || show.data.noacgTour != null || show.deleted || show.teamId
    || show.outputSlug || show.hostedSlug || readShowProfile(show.profile).status === 'read-only') return null;
  const state = readShowBoard(show.data.noacgBoard);
  if (!state || (expected && JSON.stringify(state) !== JSON.stringify(expected.state))) return null;
  const rows: BoardRow[] = [];
  for (const { graphic, fields } of state.controls) {
    const matches = show.graphics.filter(g => g.name === graphic);
    if (matches.length !== 1) return null;
    const source = matches[0];
    if (!source.id || show.graphics.filter(g => g.id === source.id).length !== 1) return null;
    const cues = show.cues?.filter(c => c.sourceId === source.id);
    if (cues?.length !== 1) return null;
    const cue = cues[0];
    if (cue.source || cue.typed || cue.selection || cue.control || !cue.values || !cue.id
      || show.cues?.filter(c => c.id === cue.id).length !== 1 || rows.some(row => row.cue.id === cue.id)) return null;
    const previous = expected?.rows[rows.length]?.cue;
    if (expected && (previous?.id !== cue.id || previous.sourceId !== source.id)) return null;
    const bindings = show.bindings?.[graphic] ?? {};
    for (const field of Object.keys(fields)) {
      const targets = source.template.fields?.filter(f => f.field === field);
      if (field in bindings || targets?.length !== 1 || !['textfield', 'textarea'].includes(targets[0].ftype)) return null;
    }
    rows.push({ graphic, cue });
  }
  return { state, rows };
}

// The operator may select and edit records. A new dashboard definition requires
// re-importing its matching graphics. Re-check against the durable production
// before applying any changes, including when a write rebases across tabs.
export function planBoardStage(show: Show, expected: BoardProduction, next: ShowBoard) {
  const current = readBoardProduction(show, expected);
  const state = readShowBoard(next);
  if (!current || !state || JSON.stringify(state) !== JSON.stringify({
    ...current.state, selected: state.selected, records: state.records,
  })) return 'The board or its cues changed. Check the current production and try again.';

  const patches = current.rows.map(({ graphic, cue }) => {
    const before = boardFields(current.state, graphic);
    const after = boardFields(state, graphic);
    // A same-record edit preserves other manual cue corrections. Changing the
    // selected record must clear even overrides of fields shared by both records.
    const values = current.state.selected !== state.selected ? after :
      Object.fromEntries(Object.entries(after).filter(([field, value]) => before[field] !== value));
    return { id: cue.id, values };
  });
  return { state, patches };
}

export function boardUpdates(
  { state, rows }: BoardProduction,
  air: Pick<AirPart, 'liveCue' | 'aired'>,
  view: (cue: ShowCue) => Pick<ShowCue, 'values'> = cue => cue,
) {
  return dashboardUpdates(rows.map(({ graphic, cue }) => ({
    graphic, id: cue.id, prepared: view(cue).values, shared: boardFields(state, graphic),
  })), air.liveCue, air.aired);
}
