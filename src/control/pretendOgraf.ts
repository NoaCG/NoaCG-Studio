// A PRETEND OGRAF SERVER (docs/work-specs/practice-run/spec.md Q13, Q14): the graphics and the places the show's cues
// name, behind the EBU Server API as the Bridge's own adapter calls it (cli/src/playout, "The files a practice page
// runs" in docs/BRIDGE.md). Where the standard leaves room it answers as e2e/fixtures/ograf-server/server.mjs does;
// cli/test/practice.test.mjs runs one table of requests on both.

import type { OgrafFetch } from '../../cli/src/playout/adapters/ografLogic.ts';
import type { PlayoutItem } from '../model/shows';

interface Instance {
  id: string;
  rendererId: string;
  place: string;
  graphic: string;
  step: number;
}

type Fields = Record<string, unknown>;
const record = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);
/** A render target's identity, whatever order its parts came in. */
const placeKey = (target: unknown) => JSON.stringify(record(target) ? Object.keys(target).sort().map((k) => [k, target[k]]) : null);

/** `heard` is told each request that changes something on the server. */
export function pretendOgraf({ items, heard }: { items: () => readonly PlayoutItem[]; heard?: (method: string, path: string, body: unknown) => void }): OgrafFetch {
  const instances: Instance[] = [];
  let made = 0;

  const manifestOf = (id: string) => items().find((i) => i.name === id)?.ograf?.manifest;
  const stepsOf = (id: string) => {
    const count = manifestOf(id)?.stepCount;
    return typeof count !== 'number' ? 1 : count < 0 ? Infinity : count;
  };
  /** The renderers the show names, each with its places. */
  const renderers = () => {
    const all = new Map<string, { name: string; places: Map<string, { renderTarget: Fields; name: string }> }>();
    for (const { ograf } of items()) {
      if (!ograf?.rendererId || !ograf.renderTarget) continue;
      const { rendererId: id, renderTarget } = ograf;
      const renderer = all.get(id) ?? { name: ograf.rendererName?.trim() || id, places: new Map() };
      renderer.places.set(placeKey(renderTarget), { renderTarget, name: ograf.targetName?.trim() || JSON.stringify(renderTarget) });
      all.set(id, renderer);
    }
    return all;
  };

  const missing = (detail: string) => ({ status: 404, body: { title: 'Not Found', status: 404, detail } as Fields });
  const fine = (body: Fields) => ({ status: 200, body });

  function answer(method: string, parts: string[], query: URLSearchParams, body: Fields): { status: number; body: Fields } {
    const [kind, id, target, call, verb] = parts;
    if (!kind) return fine({ name: 'Practice' });
    if (kind === 'graphics' && !id) return fine({ graphics: [...new Set(items().map((i) => i.name))].map((name) => ({ id: name, name: manifestOf(name)?.name })) });
    if (kind === 'graphics') return manifestOf(id) ? fine({ graphic: manifestOf(id) }) : { status: 404, body: { error: 'Graphic not found' } };
    if (kind !== 'renderers') return missing('No such route');
    if (!id) return fine({ renderers: [...renderers()].map(([rendererId, { name }]) => ({ id: rendererId, name })) });
    const renderer = renderers().get(id);
    if (!renderer) return missing(`No Renderer ${id}`);
    if (!target) return fine({ renderer: { id, name: renderer.name, renderTargets: [...renderer.places.values()] } });
    const there = (place: string) => instances.filter((i) => i.rendererId === id && i.place === place);
    if (!call) {
      const place = placeKey(JSON.parse(query.get('renderTarget') ?? 'null'));
      if (!renderer.places.has(place)) return missing('No RenderTarget found');
      return fine({ graphicInstances: there(place).map((i) => ({ graphicInstanceId: i.id, graphic: { id: i.graphic } })) });
    }
    if (method === 'PUT' && verb === 'clear') {
      const filters = Array.isArray(body.filters) ? body.filters.filter(record) : [];
      const gone = instances.filter((i) => i.rendererId === id && filters.some((f) => placeKey(f.renderTarget) === i.place && (f.graphicId === undefined || f.graphicId === i.graphic)));
      for (const instance of gone) instances.splice(instances.indexOf(instance), 1);
      return fine({ graphicInstances: gone.map((i) => ({ graphicInstanceId: i.id })) });
    }
    const place = placeKey(body.renderTarget);
    if (!renderer.places.has(place)) return missing('No RenderTarget found');
    if (verb === 'load') {
      const graphic = String(body.graphicId);
      if (!manifestOf(graphic)) return missing(`No Graphic ${graphic}`);
      const instance = { id: `gi-${(made += 1)}`, rendererId: id, place, graphic, step: -1 };
      instances.push(instance);
      return fine({ graphicInstanceId: instance.id, statusCode: 200, statusMessage: 'Loaded OK' });
    }
    const instance = there(place).find((i) => i.id === body.graphicInstanceId);
    if (!instance) return missing(`No GraphicInstance ${String(body.graphicInstanceId)} on that RenderTarget`);
    const done = (statusMessage: string, more: Fields = {}) => fine({ graphicInstanceId: instance.id, statusCode: 200, statusMessage, ...more });
    if (verb === 'updateAction') return done('Updated');
    if (verb === 'stopAction') {
      instance.step = -1;
      return done('Stopped');
    }
    if (verb !== 'playAction') return missing('No such route');
    instance.step += record(body.params) && typeof body.params.delta === 'number' ? body.params.delta : 1;
    // Past its last step a graphic takes itself off, and names none.
    return done('Playing', instance.step < stepsOf(instance.graphic) ? { currentStep: instance.step } : {});
  }

  return async (address, { method = 'GET', body }) => {
    const url = new URL(address);
    const path = url.pathname.slice(url.pathname.indexOf('/ograf/v1') + '/ograf/v1'.length);
    const asked: unknown = typeof body === 'string' ? JSON.parse(body) : undefined;
    if (method !== 'GET') heard?.(method, path, asked);
    const reply = answer(method, path.split('/').filter(Boolean).map(decodeURIComponent), url.searchParams, record(asked) ? asked : {});
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  };
}
