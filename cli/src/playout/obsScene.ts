// ONE SCENE CHANGE IN OBS PER PRESS (docs/work-specs/obs-scene-cues/spec.md): the request read, the send id
// and the shared rate limit, over the OBS adapter's `changeScene`. The rules of an OSC send hold
// (./oscMessage.ts): a repeated id answers the first outcome and changes nothing.
//
// Nothing here may import Node: a practice page answers by this same file (docs/BRIDGE.md, "The files a
// practice page runs").

import type { AdapterResult } from './adapters/casparcgLogic.js';
import type { ObsAdapter } from './adapters/obsLogic.js';
import { SendGate, type SendBucket } from './oscMessage.js';
import { PLAYOUT_V, type BridgeWireReply, type ObsSceneWire, type ObsTarget } from './protocol.js';
import { UsageError } from '../usageError.js';

/** OBS sets no limit to a name; this one only keeps a request small. */
const MAX_NAME = 500;

/** Read the body of `POST /obs/scene`. */
export function readObsScene(body: Record<string, unknown>): ObsSceneWire {
  const sendId = typeof body.sendId === 'string' ? body.sendId.trim() : '';
  if (!sendId || sendId.length > 200) throw new UsageError('Every scene change needs a send id.');
  const name = (v: unknown) => typeof v === 'string' && v !== '' && v.length <= MAX_NAME;
  if (!name(body.scene)) throw new UsageError('A scene change names a scene.');
  if (body.transition !== undefined && !name(body.transition)) throw new UsageError('A transition is named, or left out.');
  return { sendId, scene: body.scene as string, ...(body.transition === undefined ? {} : { transition: body.transition as string }) };
}

type Outcome = AdapterResult<{ already?: true }>;

export class ObsSceneSending {
  private readonly gate: SendGate<Outcome>;
  private readonly obs: ObsAdapter;

  constructor(obs: ObsAdapter, bucket: SendBucket) {
    this.obs = obs;
    this.gate = new SendGate(Date.now, bucket);
  }

  async scenes(target: ObsTarget): Promise<BridgeWireReply> {
    const r = await this.obs.scenes(target);
    return r.ok ? { ok: true, v: PLAYOUT_V, obsScenes: r.value } : { ok: false, v: PLAYOUT_V, error: r.error };
  }

  /** `POST /obs/scene`, answered. */
  async change(target: ObsTarget, body: Record<string, unknown>, log: (line: string) => void): Promise<BridgeWireReply> {
    const { sendId, scene, transition } = readObsScene(body);
    const r = await this.gate.send(
      sendId,
      () => this.obs.changeScene(target, scene, transition),
      () => ({ ok: false, error: { hop: 'agent', code: 'refused', detail: 'Too many sends at once. The scene was not changed.' } }),
    );
    log(`obs scene "${scene}"${transition ? ` with "${transition}"` : ''} -> ${r.ok ? r.raw : `${r.error.code}: ${r.error.detail}`}${r.repeat ? ' (repeat, not sent again)' : ''}`);
    const repeat = r.repeat ? { repeat: true as const } : {};
    return r.ok ? { ok: true, v: PLAYOUT_V, sent: { to: scene, ...r.value }, ...repeat } : { ok: false, v: PLAYOUT_V, error: r.error, ...repeat };
  }
}
