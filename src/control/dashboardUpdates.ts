import { reachedOutput, type LiveCueMap } from './liveCue.ts';
import type { Sent } from './graphicVerbs';
import type { AiredMap } from './outputRecovery';

type Values = Record<string, string>;
type Row = { graphic: string; id: string; shared: Values; prepared: Values };
type Patch = { graphic: string; id: string; msg: { t: 'update'; data: Values } };

// Shared-data updates are independent of selection, order, pins and the sport.
// A pending manual override is for the single-cue Update button. Never send
// another field from the cue, a look, a Take or an Out with a data correction.
export function dashboardUpdates(rows: Row[], live: LiveCueMap, aired: AiredMap): Patch[] {
  return rows.flatMap(({ graphic, id, shared, prepared }): Patch[] => {
    const current = aired[graphic];
    if (!current || !id || live[graphic] !== id) return [];
    const data = Object.fromEntries(
      Object.entries(shared).filter(([key, value]) => prepared[key] === value && current[key] !== value),
    );
    return Object.keys(data).length ? [{ id, graphic, msg: { t: 'update', data } }] : [];
  });
}

// A draft flush can span a change of production, an Out or a new scorecard.
// Never silently expand or shrink the operator's approved set across that wait.
export async function sendDashboardUpdates(
  approved: Patch[],
  io: {
    flush: () => Promise<boolean>;
    current: () => Patch[];
    send: (items: Omit<Patch, 'id'>[]) => Promise<Sent>;
  },
) {
  if (!approved.length) return;
  if (!(await io.flush()) || JSON.stringify(io.current()) !== JSON.stringify(approved))
    throw Error('The active graphics or their values changed. Check the marked layers before updating.');
  const result = await io.send(approved.map(({ graphic, msg }) => ({ graphic, msg })));
  if (!result.ok) throw Error(result.note);
  const missed = approved.filter(({ graphic }) => !reachedOutput(result, graphic));
  if (missed.length)
    throw Error('Check these layers before retrying — ' + missed.map((p) => p.graphic).join(', '));
}
