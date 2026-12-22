import { tourChanges, tourRoles, readTourState } from '../src/control/tour';
import { sampleTour } from '../src/control/tourFeed';

export function readUrl(url, base) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./tourWorker.ts', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish({ error: 'Feed did not respond. Try again.' }), 15000);
    function finish({ tour, error }) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(Error(error));
      else resolve(tour);
    }
    worker.onmessage = (e) => finish(e.data);
    worker.onerror = () => finish({ error: 'Cannot start the score reader.' });
    worker.postMessage({ url, base });
  });
}

// Preserve any field the operator changed independently unless this specific
// scorecard edit affects that field. Studio uses the same projection.
export function stageTour(project, next) {
  const graphics = project.graphics.map((g) => {
    if (!g.tourRole) return g;
    const after = tourChanges(project.tour, next, g.tourRole);
    const fields = g.template.fields.map((f) =>
      Object.hasOwn(after, f.field) ? { ...f, value: after[f.field] } : f,
    );
    return { ...g, template: { ...g.template, fields } };
  });
  return { ...project, tour: next, graphics };
}

export async function addTour(project) {
  if (project.tour) throw Error('This project already has a scorecard. Open Controls to change it.');
  const graphics = [...project.graphics];
  const roles = {};
  const { default: entries } = await import('./disc-golf.json');
  for (const { role, template } of entries) {
    if (graphics.some((g) => g.template.name === template.name))
      throw Error('Rename “' + template.name + '” or start a new project for disc golf.');
    let layer = Number(template.settings.playlayer);
    while (layer <= 100 && graphics.some((g) => g.layer === layer)) layer++;
    if (layer > 100) throw Error('Free up five playout layers before adding this package.');
    graphics.push({
      id: crypto.randomUUID(),
      kind: 'source',
      tourRole: role,
      layer,
      template: structuredClone(template),
      pinned: false,
      segment: '',
    });
    roles[role] = template.name;
  }
  const state = readTourState({ version: 1, tour: sampleTour, selected: sampleTour.players[0].id, roles });
  if (!state || entries.length !== tourRoles.length) throw Error('Incomplete disc golf graphics.');
  return stageTour({ ...project, graphics }, state);
}
