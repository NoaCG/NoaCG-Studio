import type { Show, ShowCue } from '../model/shows';
import { readTourState, tourChanges, tourFields, tourRoles, type TourRole, type TourState } from './tour';
import { dashboardUpdates } from './dashboardUpdates';
import type { AirPart } from './playoutSession';

type TourRow = { role: TourRole; cue: ShowCue };
export type TourProduction = { state: TourState; rows: TourRow[] };

// Imported graphic and cue ids change on import. Resolve the names back to exactly
// one native cue per role. Any ambiguous mapping leaves the ordinary rundown in charge.
export function readTourProduction(show: Show): TourProduction | null {
  if (!show.data?.noacgTour || show.deleted || show.teamId || show.outputSlug || show.hostedSlug) return null;
  const state = readTourState(show.data.noacgTour);
  if (!state) return null;
  const rows: TourRow[] = [];
  for (const role of tourRoles) {
    const graphics = show.graphics.filter(g => g.name === state.roles[role]);
    if (graphics.length !== 1) return null;
    const graphic = graphics[0];
    const cues = show.cues?.filter(c => c.sourceId === graphic.id);
    if (cues?.length !== 1) return null;
    const cue = cues[0];
    if (cue.source || cue.typed || cue.selection || cue.control || !cue.values || !cue.id
      || show.cues?.filter(c => c.id === cue.id).length !== 1 || rows.some(row => row.cue.id === cue.id)) return null;
    const available = new Set(graphic.template.fields?.map(f => f.field));
    const bindings = show.bindings?.[graphic.name] ?? {};
    if (Object.keys(tourFields(state, role)).some(field => !available.has(field) || field in bindings)) return null;
    rows.push({ role, cue });
  }
  return { state, rows };
}

// Run again against the latest durable show. Never send live data, update Program,
// or disturb a manual cue field that this particular scorecard edit didn't change.
export function planTourStage(show: Show, expected: TourProduction, next: TourState) {
  const current = readTourProduction(show);
  const state = readTourState(next);
  if (!current || !state || JSON.stringify(current.state) !== JSON.stringify(expected.state)
    || current.rows.some(({ role, cue }, i) => state.roles[role] !== expected.state.roles[role]
      || cue.id !== expected.rows[i].cue.id || cue.sourceId !== expected.rows[i].cue.sourceId)) {
    return 'The tournament or its cues changed. Check the current production and try again.';
  }
  const patches = current.rows.map(({ role, cue }) => {
    const values = tourChanges(current.state, state, role);
    return { id: cue.id, values };
  });
  return { patches, state };
}

// Resolve only the five uniquely mapped cues. Never scan unrelated rundown edits.
export function tourUpdates(
  { state, rows }: TourProduction,
  air: Pick<AirPart, 'liveCue' | 'aired'>,
  view: (cue: ShowCue) => Pick<ShowCue, 'values'> = cue => cue,
) {
  return dashboardUpdates(rows.map(({ role, cue }) => ({
    id: cue.id, graphic: state.roles[role], prepared: view(cue).values,
    shared: tourFields(state, role),
  })), air.liveCue, air.aired);
}
