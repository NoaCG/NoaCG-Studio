// The OGraf adapter: the playout protocol's verbs over the EBU OGraf Server API. How a request reaches the
// server is handed in: ./ograf.ts sends it over the network, and a practice page to a pretend server of its
// own (docs/BRIDGE.md, "The files a practice page runs"). So nothing here may import Node.
//
// Every route and body is the standard's, from the pinned OpenAPI (ebu/ograf at
// c821671195a077be13bbb96989d4220eea157b99, v1/specification/open-api/server-api.yaml, which
// `main` still matched on 2026-09-26). The standard has NO upload route, so this adapter plays
// only what is already on the server; a vendor's private upload endpoint is not the standard and
// is not used here.
//
// A take replaces whatever is on the render target (clear, load, play), the way a CasparCG take
// replaces its layer. It first asks for its graphic, so one the server does not have is refused
// while what is on air stays there. The Bridge remembers the graphic instance a take loaded
// (../slots.ts, `OgrafHeld`): update and next go to that one or nowhere, so they never change a
// graphic somebody else put there, and out stops that one. After a Bridge restart nothing is
// remembered, and out stops the graphic the page names, so no restart strands a graphic on air.
//
// Honest results. A 200 is the server saying the graphic ACCEPTED the call, not that its
// animation finished. A command that was sent and got no clear answer back - a timeout, a
// dropped connection, a 200 that does not say what the graphic did - is reported as `uncertain`
// and never retried: the server may have acted on it, and it has none of NoaCG's recovery.

import type {
  AgentError,
  OgrafLoaded,
  OgrafSlot,
  OgrafTarget,
  PlayoutAction,
  PlayoutRenderer,
  RenderTargetId,
  Slot,
  SlotData,
} from '../protocol.js';
import { UsageError } from '../../usageError.js';
import { holdsInstance, type OgrafHeld } from '../slots.js';
import type { ActResult, AdapterResult, OgrafReading, PlayoutAdapter } from './casparcgLogic.js';

/** The standard's own prefix, appended to a base URL that does not already end in it. */
export const OGRAF_API_PATH = '/ograf/v1';
/** The time ONE verb may take, all its requests together. A take is three requests, and the
 *  page stops waiting for `/act` after 9 s (src/control/playoutLink.ts), so the Bridge must have
 *  its answer - even an uncertain one - before then; a list and its renderers stay inside the
 *  page's 16 s the same way. */
export const OGRAF_TIMEOUT_MS = 7_000;
/** How much of it a take may spend finding out whether the server has its graphic. */
const OGRAF_LOOK_MS = 1_500;
/** How long a reading of places waits for them, all together, and an out for the one it is about to
 *  stop. The page reads every two seconds, and an out must keep time for the stop itself. */
const OGRAF_READ_MS = 1_500;

/** The API root for a target's base URL, or a UsageError naming what is wrong with it. */
export function ografApiBase(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new UsageError(`"${baseUrl}" is not a URL. Give the OGraf server's address, e.g. http://192.168.1.20:8080.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UsageError('An OGraf server is reached over http or https.');
  // The standard has no authentication, and a password in a URL would land in every log line.
  if (url.username || url.password) throw new UsageError('Leave the user name and password out of the OGraf server URL.');
  if (url.search || url.hash) throw new UsageError('The OGraf server URL takes no query or fragment.');
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path.endsWith(OGRAF_API_PATH) ? path : `${path}${OGRAF_API_PATH}`}`;
}

/** One HTTP request to the Server API, relative to its root. Exported so tests pin each verb. */
export interface OgrafRequest {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  body?: unknown;
}

function ografSlot(slot: Slot): OgrafSlot {
  if (slot.adapter !== 'ograf') throw new UsageError('An OGraf command needs an ograf slot.');
  // `.` and `..` would survive escaping and be folded away by URL parsing, reaching a route the
  // standard does not have.
  if (slot.rendererId === '.' || slot.rendererId === '..') throw new UsageError(`"${slot.rendererId}" is not a renderer id.`);
  return slot;
}

const instancePath = (slot: OgrafSlot, route: string) =>
  `/renderers/${encodeURIComponent(slot.rendererId)}/target/graphicInstance/${route}`;

/** One graphic's own record: whether the server has it. */
export function graphicRequest(graphicId: string): OgrafRequest {
  return { method: 'GET', path: `/graphics/${encodeURIComponent(graphicId)}` };
}

/** Which graphic instances a render target holds: the identifier travels JSON-stringified. */
export function targetInfoRequest(slot: OgrafSlot): OgrafRequest {
  const query = encodeURIComponent(JSON.stringify(slot.renderTarget));
  return { method: 'GET', path: `/renderers/${encodeURIComponent(slot.rendererId)}/target?renderTarget=${query}` };
}

/** Everything on one render target, or only one graphic there, gone at once. */
export function clearRequest(slot: OgrafSlot, graphicId?: string): OgrafRequest {
  return { method: 'PUT', path: instancePath(slot, 'clear'), body: { filters: [{ renderTarget: slot.renderTarget, ...(graphicId === undefined ? {} : { graphicId }) }] } };
}

/** A graphic onto a render target, with the take's field values for its load(). */
export function loadRequest(slot: OgrafSlot, graphicId: string, data: SlotData = {}): OgrafRequest {
  return { method: 'POST', path: instancePath(slot, 'load'), body: { renderTarget: slot.renderTarget, graphicId, params: { data } } };
}

/** The call a verb makes on one loaded graphic instance. A take's first play sends no params,
 *  so the graphic starts from its own first step; `next` advances one. */
export function instanceRequest(action: PlayoutAction, graphicInstanceId: string): OgrafRequest {
  const slot = ografSlot(action.slot);
  const call = (route: string, params: Record<string, unknown>): OgrafRequest => ({
    method: 'POST',
    path: instancePath(slot, route),
    body: { renderTarget: slot.renderTarget, graphicInstanceId, params },
  });
  switch (action.verb) {
    case 'take':
      return call('playAction', {});
    case 'update':
      return call('updateAction', { data: action.data });
    case 'next':
      return call('playAction', { delta: 1 });
    case 'out':
      return call('stopAction', {});
    default:
      throw new UsageError(`An OGraf server has no "${action.verb}".`);
  }
}

// --- The wire ---------------------------------------------------------------------------------

type Reply = { ok: true; status: number; body: unknown } | { ok: false; error: AgentError };

/** What is left of one verb's time: every request it makes shares it. */
interface Budget {
  until: number;
  ms: number;
}

/** Errors that mean the request never reached the server, so nothing can have happened. */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

function errorCode(e: unknown): string | undefined {
  const cause = isRecord(e) ? (e as { cause?: unknown }).cause : undefined;
  return isRecord(cause) && typeof cause.code === 'string' ? cause.code : undefined;
}

/** Sends one request to the server, as `fetch` does. */
export type OgrafFetch = (url: string, init: RequestInit) => Promise<Response>;

/** A request that CHANGES something (`act`) reads a lost answer as uncertain; a read reads it
 *  as the server not answering. */
async function callOver(send: OgrafFetch, api: string, req: OgrafRequest, budget: Budget, act: boolean): Promise<Reply> {
  const label = `${req.method} ${req.path.split('?')[0]}`;
  let res: Response;
  let text: string;
  try {
    res = await send(`${api}${req.path}`, {
      method: req.method,
      headers: req.body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      // A redirect is no part of the API, and following one would send the command elsewhere.
      // It is answered below as the refusal it is.
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.max(1, budget.until - Date.now())),
    });
    text = await res.text();
  } catch (e) {
    const code = errorCode(e);
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    const why = timedOut ? `no answer within ${budget.ms} ms` : code ?? (e instanceof Error ? e.message : String(e));
    if (act && !(code && NOT_SENT.has(code))) {
      return {
        ok: false,
        error: {
          hop: 'target',
          code: 'uncertain',
          detail: `The OGraf server at ${api} was sent ${label} and gave no clear answer (${why}). It may have acted on it: look at the output before repeating it.`,
        },
      };
    }
    // A renderer's routes wait for the renderer itself, so silence there may be its page, not the server.
    const hint = timedOut && req.path.startsWith('/renderers/') ? 'Is it running, and is its renderer open and awake?' : 'Is it running, and is that its address?';
    return { ok: false, error: { hop: 'target', code: 'unreachable', detail: `The OGraf server did not answer at ${api} (${why}). ${hint}` } };
  }
  let body: unknown;
  try {
    body = text.trim() ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (res.ok) return { ok: true, status: res.status, body };
  // The standard's errors are RFC 7807 problem details: a title and a detail. SuperFly.tv's
  // ograf-server says what it did not find in an `error` of its own.
  const problem = isRecord(body) ? [str(body.title) ?? str(body.error), str(body.detail)].filter(Boolean).join(': ') : '';
  const raw = `${res.status}${problem ? ` ${problem}` : ''}`;
  // ograf-server answers 500 when the renderer's connection closes in the middle of a command, and a
  // gateway 502 or 504 when the server is slow: either may have acted. 550 is the graphic's own error.
  if (act && res.status >= 500 && res.status !== 550) {
    return { ok: false, error: { hop: 'target', code: 'uncertain', detail: `The OGraf server failed at ${label} (${raw}) and may still have acted on it. Look at the output before repeating it.`, raw } };
  }
  if (res.status === 404) return { ok: false, error: { hop: 'target', code: 'not-found', detail: `The OGraf server has no such thing: ${label} answered ${raw}.`, raw } };
  if (res.status === 550) return { ok: false, error: { hop: 'target', code: 'refused', detail: `The graphic itself failed ${label}: ${problem || 'no reason given'}.`, raw } };
  return { ok: false, error: { hop: 'target', code: 'refused', detail: `The OGraf server refused ${label}: ${raw}.`, raw } };
}

/** An instance call's 200 carries what the GRAPHIC answered. Without it the result is unknown;
 *  with a non-2xx code the graphic refused. */
function graphicAnswer(reply: { body: unknown }, route: string): { ok: true; raw: string; step?: number } | { ok: false; error: AgentError } {
  const body = isRecord(reply.body) ? reply.body : {};
  const code = typeof body.statusCode === 'number' ? body.statusCode : undefined;
  const message = str(body.statusMessage);
  const raw = `${route} ${code ?? '?'}${message ? ` ${message}` : ''}`;
  if (code === undefined) {
    return { ok: false, error: { hop: 'target', code: 'uncertain', detail: `The OGraf server accepted ${route} but did not say what the graphic did. Look at the output.`, raw } };
  }
  if (code < 200 || code >= 300) {
    return { ok: false, error: { hop: 'target', code: 'refused', detail: `The graphic refused ${route}: ${code}${message ? ` ${message}` : ''}.`, raw } };
  }
  return { ok: true, raw, ...(typeof body.currentStep === 'number' ? { step: body.currentStep } : {}) };
}

/** A graphic's manifest in `GET /graphics/{id}`: the standard names the property `graphic` and lists
 *  `manifest` as the required one, so a server may send either. */
function manifestOf(body: unknown): Record<string, unknown> | undefined {
  if (!isRecord(body)) return undefined;
  return [body.graphic, body.manifest].find(isRecord);
}

/** The held instance after an accepted play. `at` is the step it should now be on by the presses, and
 *  `step` what the graphic itself said, unless that cannot be its step. */
function played(held: Pick<OgrafHeld, 'graphicInstanceId' | 'graphic' | 'stepCount' | 'misnamed'>, at: number | undefined, said: number | undefined): OgrafHeld {
  const { graphicInstanceId, graphic, stepCount, misnamed } = held;
  const step = said !== undefined && !misnamed && Number.isInteger(said) && said >= 0 && (stepCount <= 0 || said < stepCount) ? said : undefined;
  const on = step ?? at;
  return { graphicInstanceId, graphic, stepCount, ...(misnamed ? { misnamed } : {}), ...(on !== undefined ? { at: on } : {}), ...(step !== undefined ? { step } : {}) };
}

function renderTargetOf(v: unknown): RenderTargetId | undefined {
  if (!isRecord(v)) return undefined;
  const out: RenderTargetId = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') return undefined;
    out[k] = val;
  }
  return out;
}

/**
 * The render targets a renderer offers. The standard has it report only the ACTIVE ones, and
 * SuperFly.tv's ograf-server reports a layer only while a graphic is loaded on it, so an idle
 * renderer's come from its schema: one per value, where the schema is a single list to pick from.
 */
function targetsOf(info: Record<string, unknown>): PlayoutRenderer['targets'] {
  const targets = (Array.isArray(info.renderTargets) ? info.renderTargets : []).filter(isRecord).flatMap((t) => {
    const renderTarget = renderTargetOf(t.renderTarget);
    if (!renderTarget) return [];
    return [{ renderTarget, name: str(t.name) ?? JSON.stringify(renderTarget), ...(str(t.description) ? { description: t.description as string } : {}) }];
  });
  const schema = isRecord(info.renderTargetSchema) ? info.renderTargetSchema : {};
  const properties = Object.entries(isRecord(schema.properties) ? schema.properties : {});
  const [key, property] = properties[0] ?? [];
  if (properties.length === 1 && key !== undefined && isRecord(property) && Array.isArray(property.enum)) {
    const options = isRecord(property.gddOptions) ? property.gddOptions : {};
    const labels = isRecord(options.labels) ? options.labels : {};
    const listed = property.enum.flatMap((value: unknown) => {
      const renderTarget = renderTargetOf({ [key]: value });
      if (!renderTarget) return [];
      const reported = targets.find((t) => Object.keys(t.renderTarget).length === 1 && t.renderTarget[key] === value);
      return [reported ?? { renderTarget, name: str(labels[String(value)]) ?? String(value) }];
    });
    return [...listed, ...targets.filter((t) => !listed.includes(t))];
  }
  return Array.isArray(info.renderTargets) ? targets : undefined;
}

const notOgraf = (api: string, route: string): AgentError => ({
  hop: 'target',
  code: 'refused',
  detail: `${api} answered ${route}, but not the way an OGraf server does. Is that the Server API's address?`,
});

/** A route every OGraf server has answered 404: the address is not the API's. Any other error stays. */
const noApi = (api: string, error: AgentError): { ok: false; error: AgentError } => ({
  ok: false,
  error:
    error.code === 'not-found'
      ? { ...error, detail: `There is no OGraf Server API at ${api}. If the server keeps it under a path of its own, put that in the address: SuperFly.tv's ograf-server is http://<address>/api.` }
      : error,
});

// --- The adapter ------------------------------------------------------------------------------

export function ografAdapterOver(send: OgrafFetch, options: { timeoutMs?: number } = {}): PlayoutAdapter<OgrafTarget> {
  const call = (api: string, req: OgrafRequest, budget: Budget, act: boolean) => callOver(send, api, req, budget, act);
  const timeoutMs = options.timeoutMs ?? OGRAF_TIMEOUT_MS;
  const lookMs = Math.min(OGRAF_LOOK_MS, timeoutMs);
  const readMs = Math.min(OGRAF_READ_MS, timeoutMs);
  const start = (ms = timeoutMs): Budget => ({ until: Date.now() + ms, ms });
  const usage = (e: unknown): { ok: false; error: AgentError } => {
    if (e instanceof UsageError) return { ok: false, error: { hop: 'agent', code: 'usage', detail: e.message } };
    throw e;
  };
  /** The target's API root, or the usage error its URL earns. */
  const apiOf = (target: OgrafTarget): { api: string } | { ok: false; error: AgentError } => {
    try {
      return { api: ografApiBase(target.baseUrl) };
    } catch (e) {
      return usage(e);
    }
  };

  /** Every graphic instance on a render target, whoever put it there. */
  async function instancesOn(api: string, slot: OgrafSlot, budget: Budget): Promise<AdapterResult<OgrafLoaded[]>> {
    const r = await call(api, targetInfoRequest(slot), budget, false);
    if (!r.ok) return r;
    const list = isRecord(r.body) && Array.isArray(r.body.graphicInstances) ? r.body.graphicInstances : undefined;
    if (!list) return { ok: false, error: notOgraf(api, 'the render target') };
    const loaded = list.filter(isRecord).flatMap((i): OgrafLoaded[] => {
      const graphicInstanceId = str(i.graphicInstanceId);
      const graphic = isRecord(i.graphic) ? str(i.graphic.id) : undefined;
      return graphicInstanceId ? [{ graphicInstanceId, ...(graphic ? { graphic } : {}) }] : [];
    });
    return { ok: true, value: loaded, raw: `target ${r.status} (${loaded.length} loaded)` };
  }

  /** Why the address is not an OGraf server's at all, asked after a 404 that may only mean that. */
  async function apiProblem(api: string, budget: Budget): Promise<AgentError | undefined> {
    const root = await call(api, { method: 'GET', path: '/' }, budget, false);
    return root.ok ? undefined : noApi(api, root.error).error;
  }

  /** A press the server had no renderer or place for. The Bridge forgets nothing: a renderer page that
   *  only lost its connection still shows its graphic, and comes back holding it. */
  async function notConnected(api: string, error: AgentError, budget: Budget): Promise<{ ok: false; error: AgentError }> {
    const problem = await apiProblem(api, budget);
    return { ok: false, error: problem ?? { ...error, detail: 'The renderer is not connected to the OGraf server, or has no such place, so nothing was sent. If its page is still open, it may still show the graphic.' } };
  }

  /** One instance call, read to the graphic's own answer. */
  async function instanceCall(api: string, req: OgrafRequest, route: string, budget: Budget): Promise<AdapterResult<{ step?: number }>> {
    const r = await call(api, req, budget, true);
    if (!r.ok) return r;
    const answer = graphicAnswer(r, route);
    return answer.ok ? { ok: true, value: { step: answer.step }, raw: answer.raw } : answer;
  }

  /**
   * Out: the instance this Bridge holds there or, when it holds none (it was restarted), every one of
   * the graphic the page names. Never one somebody else put there. The place is read first, because a
   * renderer page that was reloaded gives its instance ids out again; when it cannot be read, the out
   * is sent all the same, since an operator pressed it to get a graphic off air.
   */
  async function out(api: string, slot: OgrafSlot, named: string | undefined, held: OgrafHeld | undefined, budget: Budget): Promise<ActResult> {
    const stop = (id: string) => instanceCall(api, instanceRequest({ verb: 'out', slot }, id), 'stopAction', budget);
    const after = (r: AdapterResult<unknown>): { ograf?: OgrafHeld } => {
      if (!held) return {};
      const { graphicInstanceId, graphic, stepCount } = held;
      if (r.ok) return { ograf: { graphicInstanceId, graphic, stepCount, stopped: true } };
      return r.error.code === 'uncertain' ? { ograf: { ...held, unconfirmed: true, outSent: true } } : {};
    };
    /** With no instance to name there is no exit to play: the graphic itself is removed from its place. */
    const remove = async (read: string): Promise<ActResult> => {
      const r = await call(api, clearRequest(slot, named), budget, true);
      return r.ok ? { ok: true, value: {}, raw: `${read}; clear ${r.status}` } : r;
    };
    const found = await instancesOn(api, slot, start(Math.min(readMs, budget.until - Date.now())));
    if (!found.ok) {
      if (found.error.code === 'not-found') return notConnected(api, found.error, budget);
      if (held) {
        const r = await stop(held.graphicInstanceId);
        return r.ok ? { ok: true, value: after(r), raw: `target not read; ${r.raw}` } : { ...r, ...after(r) };
      }
      return named === undefined ? found : remove('target not read');
    }
    const mine = found.value.filter((l) => (held ? holdsInstance(held, l) : named !== undefined && l.graphic === named));
    if (mine.length === 0) {
      if (!held && named === undefined && found.value.length > 0) {
        return { ok: false, error: { hop: 'agent', code: 'refused', detail: 'NoaCG Bridge did not load the graphic that is there, and the request names none. Nothing was sent.' } };
      }
      // A server that leaves out which graphic it holds is asked to remove the one named, if that is it.
      if (!held && found.value.some((l) => l.graphic === undefined)) return remove(found.raw);
      return { ok: true, value: held ? { ograf: null } : {}, raw: `${found.raw}; nothing to stop` };
    }
    const stops = await Promise.all(mine.map((l) => stop(l.graphicInstanceId)));
    const failed = stops.find((r) => !r.ok);
    if (failed && !failed.ok) return { ...failed, ...after(failed) };
    return { ok: true, value: after(stops[0]), raw: [found.raw, ...stops.map((r) => (r.ok ? r.raw : ''))].join('; ') };
  }

  return {
    id: 'ograf',

    // No target capabilities: they are about clips, and the Server API has nothing like CasparCG's INFO
    // to read a clip's position from. What its places hold is `places`, under the `ograf-cues` feature.
    capabilities() {
      return { lists: ['template'], thumbnails: false, verbs: ['take', 'update', 'next', 'out', 'clear'], target: [] };
    },

    async status(target) {
      const root = apiOf(target);
      if (!('api' in root)) return root;
      const { api } = root;
      const r = await call(api, { method: 'GET', path: '/' }, start(), false);
      if (!r.ok) return noApi(api, r.error);
      if (!isRecord(r.body) || !str(r.body.name)) return { ok: false, error: notOgraf(api, 'GET /') };
      const version = [str(r.body.name), str(r.body.version)].filter(Boolean).join(' ');
      return { ok: true, value: { version }, raw: `${r.status}` };
    },

    async list(target, kind) {
      if (kind !== 'template') {
        return { ok: false, error: { hop: 'agent', code: 'unsupported', detail: 'An OGraf server lists graphics only; ask for kind "template".' } };
      }
      const root = apiOf(target);
      if (!('api' in root)) return root;
      const { api } = root;
      const r = await call(api, { method: 'GET', path: '/graphics' }, start(), false);
      if (!r.ok) return noApi(api, r.error);
      const graphics = isRecord(r.body) && Array.isArray(r.body.graphics) ? r.body.graphics : undefined;
      if (!graphics) return { ok: false, error: notOgraf(api, 'GET /graphics') };
      const items = graphics
        .filter(isRecord)
        .filter((g) => str(g.id))
        .map((g) => ({ name: g.id as string, kind: 'graphic', ...(str(g.name) ? { label: g.name as string } : {}) }));
      return { ok: true, value: items, raw: `${r.status}` };
    },

    async renderers(target) {
      const root = apiOf(target);
      if (!('api' in root)) return root;
      const { api } = root;
      const budget = start();
      const r = await call(api, { method: 'GET', path: '/renderers' }, budget, false);
      if (!r.ok) return r;
      const listed = isRecord(r.body) && Array.isArray(r.body.renderers) ? r.body.renderers : undefined;
      if (!listed) return { ok: false, error: notOgraf(api, 'GET /renderers') };
      const ids = listed.filter(isRecord).filter((e) => str(e.id) && e.id !== '.' && e.id !== '..');
      // The list names a renderer; only its own record says what a render target looks like and
      // which ones it has. They are read together, so one that sleeps does not use up the others'
      // time, and one that left between the two calls keeps its name.
      const renderers = await Promise.all(
        ids.map(async (entry): Promise<PlayoutRenderer> => {
          const id = entry.id as string;
          const d = await call(api, { method: 'GET', path: `/renderers/${encodeURIComponent(id)}` }, budget, false);
          const info = d.ok && isRecord(d.body) && isRecord(d.body.renderer) ? d.body.renderer : {};
          const targets = targetsOf(info);
          return {
            id,
            name: str(entry.name) ?? id,
            answered: d.ok,
            ...(str(entry.description) ? { description: entry.description as string } : {}),
            ...(isRecord(info.renderTargetSchema) ? { renderTargetSchema: info.renderTargetSchema } : {}),
            ...(targets ? { targets } : {}),
          };
        }),
      );
      return { ok: true, value: renderers, raw: `${r.status}` };
    },

    async graphic(target, name) {
      const root = apiOf(target);
      if (!('api' in root)) return root;
      const { api } = root;
      if (name === '.' || name === '..') return usage(new UsageError(`"${name}" is not a graphic id.`));
      const budget = start();
      const r = await call(api, graphicRequest(name), budget, false);
      if (!r.ok) {
        if (r.error.code !== 'not-found') return r;
        return { ok: false, error: (await apiProblem(api, budget)) ?? { ...r.error, detail: `The OGraf server has no graphic "${name}".` } };
      }
      const manifest = manifestOf(r.body);
      return manifest ? { ok: true, value: manifest, raw: `${r.status}` } : { ok: false, error: notOgraf(api, 'GET /graphics/{id}') };
    },

    async places(target, slots) {
      const root = apiOf(target);
      if (!('api' in root)) return slots.map(() => ({ error: root.error }));
      const { api } = root;
      const budget = start(readMs);
      // A renderer or a place the server does not know holds nothing. But an address that is no OGraf
      // server's answers 404 to everything, and says nothing about any place. Asked once, at the first
      // 404: a renderer that sleeps must not use up the time in which another is found gone.
      let asked: Promise<AgentError | undefined> | undefined;
      return Promise.all(slots.map(async (slot): Promise<OgrafReading> => {
        try {
          const r = await instancesOn(api, ografSlot(slot), budget);
          if (r.ok) return { loaded: r.value };
          if (r.error.code !== 'not-found') return { error: r.error };
          const problem = await (asked ??= apiProblem(api, budget));
          return problem ? { error: problem } : { loaded: [], missing: true };
        } catch (e) {
          return usage(e);
        }
      }));
    },

    async thumbnail() {
      return { ok: false, error: { hop: 'agent', code: 'unsupported', detail: 'The OGraf adapter does not fetch thumbnails yet.' } };
    },

    async act(target, action, context): Promise<ActResult> {
      // A field this adapter cannot honour is refused before anything is sent, with the hop named,
      // never dropped: taking the graphic without it would air something the cue did not ask for
      // (docs/CLIP_PLAYBACK_PLAN.md §6.9). The Server API has no fades, levels or sequences.
      const unhonoured =
        action.verb === 'sequence'
          ? 'a sequence'
          : action.verb === 'ending'
            ? "a change to a clip's ending"
            : action.verb === 'take' && action.playback
              ? "a clip's playback (its ending, fades, level or trim)"
              : action.verb === 'out' && action.fadeOut !== undefined
                ? 'a fade out'
                : '';
      if (unhonoured) {
        return { ok: false, error: { hop: 'agent', code: 'unsupported', detail: `The OGraf adapter cannot play ${unhonoured}, so nothing was sent.` } };
      }
      const root = apiOf(target);
      if (!('api' in root)) return root;
      const { api } = root;
      let slot: OgrafSlot;
      try {
        slot = ografSlot(action.slot);
        if (action.verb === 'take' && action.item.kind !== 'template') {
          throw new UsageError(`An OGraf server plays graphics; it cannot take an item of kind "${action.item.kind}".`);
        }
        if (action.verb === 'take' && (action.item.name === '.' || action.item.name === '..')) throw new UsageError(`"${action.item.name}" is not a graphic id.`);
        if (action.verb === 'pause' || action.verb === 'resume') throw new UsageError(`An OGraf server has no "${action.verb}".`);
      } catch (e) {
        return usage(e);
      }
      const budget = start();

      if (action.verb === 'clear') {
        const r = await call(api, clearRequest(slot), budget, true);
        if (!r.ok) return r;
        const cleared = isRecord(r.body) && Array.isArray(r.body.graphicInstances) ? r.body.graphicInstances.length : 0;
        return { ok: true, value: { ograf: null }, raw: `clear ${r.status} (${cleared} cleared)` };
      }

      if (action.verb === 'take') {
        // Look for the graphic, replace, then load, then play - and stop at the first step that
        // does not go through, saying what state it leaves behind. Nothing is retried.
        // The look has a short time of its own: a server too slow to answer it must not leave the
        // clear done and no time for the load.
        const look = start(lookMs);
        const known = await call(api, graphicRequest(action.item.name), look, false);
        if (!known.ok) {
          if (known.error.code !== 'not-found') return known;
          const problem = await apiProblem(api, look);
          return { ok: false, error: problem ?? { ...known.error, detail: `The OGraf server has no graphic "${action.item.name}". Nothing was sent to the renderer.` } };
        }
        const cleared = await call(api, clearRequest(slot), budget, true);
        if (!cleared.ok) return cleared.error.code === 'not-found' ? notConnected(api, cleared.error, budget) : cleared;
        const gone = (error: AgentError): ActResult => ({
          ok: false,
          ograf: null,
          error: { ...error, cleared: true, detail: `The render target was cleared first, so what was on it is gone. ${error.detail}` },
        });
        const loaded = await call(api, loadRequest(slot, action.item.name, action.data), budget, true);
        if (!loaded.ok) return gone(loaded.error);
        const answer = graphicAnswer(loaded, 'load');
        if (!answer.ok) return gone(answer.error);
        const instanceId = isRecord(loaded.body) ? str(loaded.body.graphicInstanceId) : undefined;
        if (!instanceId) {
          return { ok: false, ograf: null, error: { hop: 'target', code: 'uncertain', cleared: true, loaded: true, detail: `The OGraf server loaded "${action.item.name}" but named no graphic instance, so it could not be played.`, raw: answer.raw } };
        }
        const manifest = manifestOf(known.body);
        const count = typeof manifest?.stepCount === 'number' ? manifest.stepCount : 1;
        const held = { graphicInstanceId: instanceId, graphic: action.item.name, stepCount: manifest ? count : -1 };
        const play = await instanceCall(api, instanceRequest(action, instanceId), 'playAction', budget);
        if (!play.ok) {
          return {
            ok: false,
            // Whether it names its steps right is told by its first play, which did not answer.
            ograf: { ...held, misnamed: true, unconfirmed: true },
            error: { ...play.error, cleared: true, loaded: true, detail: `"${action.item.name}" is loaded (${instanceId}) but did not play: ${play.error.detail}` },
          };
        }
        const { step } = play.value;
        return { ok: true, value: { ograf: played(step ? { ...held, misnamed: true } : held, 0, step) }, raw: `${answer.raw} (${instanceId}); ${play.raw}` };
      }

      // The page may name the graphic it means. What this Bridge holds there is only that one's.
      const named = 'item' in action ? action.item?.name : undefined;
      const held = context?.ograf && (named === undefined || named === context.ograf.graphic) ? context.ograf : undefined;
      if (action.verb === 'out') return out(api, slot, named, held, budget);

      // update and next go to the instance this Bridge loaded, or nowhere.
      if (action.verb === 'next' && held && (held.stopped || held.ended || held.outSent)) {
        const why = held.outSent ? 'Out was sent to this graphic, and Next could put it back on air.' : 'This graphic is off air, and Next would put it back on.';
        return { ok: false, error: { hop: 'agent', code: 'refused', detail: `${why} Take it again.` } };
      }
      const found = await instancesOn(api, slot, budget);
      if (!found.ok) return found.error.code === 'not-found' ? notConnected(api, found.error, budget) : found;
      if (!held || !found.value.some((l) => holdsInstance(held, l))) {
        const others = found.value.length > 0;
        return {
          ok: false,
          ...(held ? { ograf: null } : {}),
          error: {
            hop: 'target',
            code: 'not-found',
            detail: held || !others ? 'This graphic is no longer on the server. Take it again.' : 'NoaCG Bridge did not load the graphic that is there now. Take the cue again.',
            raw: found.raw,
          },
        };
      }
      const route = action.verb === 'update' ? 'updateAction' : 'playAction';
      const r = await instanceCall(api, instanceRequest(action, held.graphicInstanceId), route, budget);
      if (action.verb === 'update') return r.ok ? { ok: true, value: {}, raw: `${found.raw}; ${r.raw}` } : r;
      if (!r.ok) {
        const { step: _step, at: _at, ...rest } = held;
        return r.error.code === 'uncertain' ? { ...r, ograf: { ...rest, unconfirmed: true } } : r;
      }
      const after = played(held, held.at === undefined ? undefined : held.at + 1, r.value.step);
      // Past its last step a graphic takes itself off and names no step. A server that names none ever
      // looks the same, so only a press on the last step of a fixed number of steps ends it.
      if (after.step === undefined && held.stepCount > 0 && held.at === held.stepCount - 1) after.ended = true;
      return { ok: true, value: { ograf: after }, raw: `${found.raw}; ${r.raw}` };
    },
  };
}
