// WHAT THE BRIDGE ANSWERS WITHOUT ACTING, over any adapter: which target a request names, whether it
// is there (`/status`, `/connect`), what a vMix, OBS or OGraf
// target holds (`/state`), and what a library offers (`/list`, `/graphic`). A CasparCG channel's reading is
// ./server.ts's own, since it follows the connection. Nothing here may import Node: a practice page answers by this
// same file (docs/BRIDGE.md, "The files a practice page runs").

import type { ActOn } from './act.js';
import { isRecord, OBS_NAME_MAX, readCasparTarget, readSlot } from './action.js';
import type { ActContext, PlayoutAdapter } from './adapters/casparcgLogic.js';
import { ografApiBase } from './adapters/ografLogic.js';
import type { VmixAdapter } from './adapters/vmixLogic.js';
import { MAX_OGRAF_PLACES, PLAYOUT_V, type AgentError, type BridgeWireReply, type OgrafSlot, type Target } from './protocol.js';
import { UsageError } from '../usageError.js';

/** The port a vmix or obs target names on this computer. */
function readLocalPort(port: unknown, adapter: 'vmix' | 'obs'): number {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError(`A${adapter === 'obs' ? 'n' : ''} ${adapter} target's port is a whole number from 1 to 65535.`);
  return port;
}

/** The target from a body. Every request names one; the Bridge stores nothing. */
export function readTarget(body: Record<string, unknown>, adapters: PlayoutAdapter[]): Target {
  const t = body.target;
  if (!isRecord(t)) throw new UsageError('The request names no target.');
  const adapter = typeof t.adapter === 'string' ? t.adapter : '';
  if (!adapters.some((a) => a.id === adapter)) throw new UsageError(`This Bridge has no adapter "${adapter}".`);
  if (adapter === 'vmix') {
    // Always this computer: only the port can be named, and none means the Bridge's own, filled in
    // here so the slots of one vMix are one target however a page names it.
    if (t.port === undefined) return { adapter: 'vmix', port: adapters.find((a): a is VmixAdapter => a.id === 'vmix')!.port };
    return { adapter: 'vmix', port: readLocalPort(t.port, 'vmix') };
  }
  if (adapter === 'obs') {
    // Always this computer. No port means the one in OBS's own settings, read at every connect, so
    // it is left out rather than filled in: the slots of that OBS are one target however it moves.
    return t.port === undefined ? { adapter: 'obs' } : { adapter: 'obs', port: readLocalPort(t.port, 'obs') };
  }
  if (adapter === 'ograf') {
    const baseUrl = typeof t.baseUrl === 'string' ? t.baseUrl.trim() : '';
    if (!baseUrl) throw new UsageError('The target has no base URL.');
    // The API's root, however the address was spelled: the slots of one server are one target.
    return { adapter: 'ograf', baseUrl: ografApiBase(baseUrl) };
  }
  return readCasparTarget(t);
}

const failed = (error: AgentError): { ok: false; v: typeof PLAYOUT_V; error: AgentError } => ({ ok: false, v: PLAYOUT_V, error });
const observedAt = () => Math.round(performance.now());

/** `/status`, and with `connect` a `/connect`: what the target is and can do. */
export async function statusOf({ adapter, target, at, log }: Pick<ActOn, 'adapter' | 'target' | 'at' | 'log'>, connect: boolean, receivedAt?: number): Promise<BridgeWireReply<'/status'>> {
  // OBS's Connect (the page's Try again) is the one request that clears a 4011 latch.
  const r = connect && adapter.connect ? await adapter.connect(target) : await adapter.status(target, receivedAt);
  log(`${at} ${connect ? 'connect' : 'status'} -> ${r.ok ? r.raw : r.error.code}`);
  if (!r.ok) return failed(r.error);
  const { version, vmix, obs } = r.value;
  return { ok: true, v: PLAYOUT_V, version, raw: r.raw, capabilities: adapter.capabilities(version).target, ...(vmix ? { vmix } : {}), ...(obs ? { obs } : {}) };
}

/** `/state` of a vMix, OBS or OGraf target; undefined for any other. A page polls these while a cue is up,
 *  so none is logged: the log is for commands. */
export async function stateElsewhere(
  { memory, adapter, target }: Pick<ActOn, 'memory' | 'adapter' | 'target'>, body: Record<string, unknown>, context: Pick<ActContext, 'receivedAt' | 'vmixBridgePort'> = {},
): Promise<BridgeWireReply | undefined> {
  const session = memory.session;
  if (adapter.overlays) {
    // What each overlay channel holds, read off vMix's XML over the one connection. Productions
    // linked to this Bridge come with the overlay presses (docs/work-specs/bridge-vmix-adapter).
    const r = await adapter.overlays(target, typeof body.outputUrl === 'string' ? body.outputUrl : undefined, context);
    return r.ok ? { ok: true, v: PLAYOUT_V, session, observedAt: observedAt(), ...r.value, linked: [] } : failed(r.error);
  }
  if (target.adapter === 'obs' && adapter.scene) {
    // Each browser source in one scene (docs/work-specs/bridge-obs-adapter, "Target, slot and
    // item"), with the generation and instance per source.
    const scene = body.scene;
    if (typeof scene !== 'string' || !scene || scene.length > OBS_NAME_MAX) throw new UsageError(`An OBS state reading names a scene of up to ${OBS_NAME_MAX} characters.`);
    const before = memory.obsBefore(target, scene);
    const r = await adapter.scene(target, scene);
    if (!r.ok) return failed(r.error);
    const { link, onProgram, onPreview, slots } = r.value;
    return { ok: true, v: PLAYOUT_V, scene, session, link: String(link), observedAt: observedAt(), onProgram, onPreview, slots: memory.annotateObs(target, scene, slots, before) };
  }
  if (target.adapter === 'ograf' && adapter.places) {
    // What each place holds (docs/work-specs/bridge-ograf-cues), with this Bridge's own takes there.
    if (!Array.isArray(body.slots) || body.slots.length > MAX_OGRAF_PLACES) throw new UsageError(`An OGraf state reading names up to ${MAX_OGRAF_PLACES} slots.`);
    const asked = body.slots.map((v): OgrafSlot => {
      const slot = readSlot(v);
      if (slot.adapter !== 'ograf') throw new UsageError('An OGraf state reading names ograf slots.');
      return slot;
    });
    const slots = memory.ografPlaces(target, asked);
    const before = memory.ografBefore(target, slots);
    const readings = await adapter.places(target, slots);
    return { ok: true, v: PLAYOUT_V, session, observedAt: observedAt(), places: memory.annotateOgraf(target, slots, readings, before) };
  }
}

/** `/list`: what the target's library holds. */
export async function listOf({ adapter, target, at, log }: Pick<ActOn, 'adapter' | 'target' | 'at' | 'log'>, body: Record<string, unknown>): Promise<BridgeWireReply> {
  const kind = body.kind;
  if (kind !== 'template' && kind !== 'media') throw new UsageError('A list is of kind "template" or "media".');
  if (target.adapter === 'vmix' && body.path !== undefined && typeof body.path !== 'string') throw new UsageError('A vMix media path is a relative folder name.');
  const path = typeof body.path === 'string' ? body.path : undefined;
  const r = await adapter.list(target, kind, path);
  // A target with renderers (OGraf) answers where its library can play in the same reply.
  const rr = r.ok && adapter.renderers ? await adapter.renderers(target) : undefined;
  log(`${at} list ${kind} -> ${r.ok ? `${r.value.length} items` : r.error.code}${rr ? `, ${rr.ok ? `${rr.value.length} renderers` : rr.error.code}` : ''}`);
  if (!r.ok) return failed(r.error);
  if (rr && !rr.ok) return failed(rr.error);
  return { ok: true, v: PLAYOUT_V, items: r.value, ...(rr ? { renderers: rr.value } : {}) };
}

/** `/graphic`: one graphic's own definition, which the page draws the cue's form from. */
export async function graphicOf({ adapter, target, at, log }: Pick<ActOn, 'adapter' | 'target' | 'at' | 'log'>, body: Record<string, unknown>): Promise<BridgeWireReply> {
  const name = typeof body.name === 'string' ? body.name : '';
  if (!name.trim()) throw new UsageError('The request names no graphic.');
  if (!adapter.graphic) return failed({ hop: 'agent', code: 'unsupported', detail: `A ${target.adapter} target's graphics carry no definition.` });
  const r = await adapter.graphic(target, name);
  log(`${at} graphic ${name} -> ${r.ok ? r.raw : r.error.code}`);
  return r.ok ? { ok: true, v: PLAYOUT_V, manifest: r.value } : failed(r.error);
}
