// The ATEM adapter: whether NoaCG's layer is on in the vision mixer, and one switch for it
// (docs/work-specs/bridge-atem-key).
//
// An ATEM cannot open a web page: a computer feeds the NoaCG output into it, and a downstream key
// (DSK) lays it over the picture. This adapter reads that key and switches it on or off. It never
// cuts or previews a camera, runs a transition or a fade to black, or changes a key's inputs,
// settings or TIE: ../atemLink.ts has no way to send any of those.
//
// NOT ON A REAL MIXER YET. `noacg bridge` carries this adapter only when started with `--atem`, and
// a page offers nothing about an ATEM unless `/health` lists it.

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ATEM_PORT, AtemLink } from '../atemLink.js';
import { classifyIPv4 } from '../osc.js';
import type { AgentError, AgentErrorCode, AtemKeyAction, AtemTarget } from '../protocol.js';
import type { AdapterResult, PlayoutAdapter } from './casparcg.js';

export interface AtemAdapter extends PlayoutAdapter<AtemTarget> {
  readonly id: 'atem';
  switchKey(target: AtemTarget, action: AtemKeyAction, receivedAt: number): Promise<AdapterResult<null>>;
  close(): void;
}

export interface AtemAdapterOptions {
  /** For tests: a fake mixer's port. */
  port?: number;
  resolve?: (host: string) => Promise<string>;
  now?: () => number;
  /** 2.5 s for the mixer to answer, 1.5 s for it to confirm a press, 4 s before a press that had to
   *  wait is too old to send, 30 s without a request before the connection is given up. */
  timings?: Partial<{ answerMs: number; confirmMs: number; staleMs: number; idleMs: number }>;
}

const fail = (code: AgentErrorCode, detail: string, hop: AgentError['hop'] = 'target'): { ok: false; error: AgentError } => ({ ok: false, error: { hop, code, detail } });
const unsupported = (what: string) => Promise.resolve(fail('unsupported', `An ATEM has no ${what}.`, 'agent'));

const resolveIPv4 = async (host: string) => (isIP(host) === 4 ? host : (await lookup(host, { family: 4 })).address);

export function createAtemAdapter(options: AtemAdapterOptions = {}): AtemAdapter {
  const t = { answerMs: 2_500, confirmMs: 1_500, staleMs: 4_000, idleMs: 30_000, ...options.timings };
  const now = options.now ?? Date.now;
  const resolve = options.resolve ?? resolveIPv4;
  /** One per mixer, whatever name a page calls it by: an ATEM takes only a few controllers. */
  const links = new Map<string, { link: AtemLink; idle?: NodeJS.Timeout; queue: Promise<unknown> }>();

  const drop = (ip: string) => {
    const held = links.get(ip);
    if (!held) return;
    clearTimeout(held.idle);
    links.delete(ip);
    held.link.close();
  };

  /** The mixer's connection, opened by the first request and given up when no page asks any more. */
  async function reach(host: string): Promise<{ ip: string } | { ok: false; error: AgentError }> {
    let ip: string;
    try {
      ip = await resolve(host);
    } catch {
      return fail('unreachable', `No device named ${host} was found on the network. Enter the ATEM's IP address.`);
    }
    const kind = classifyIPv4(ip);
    if (kind === 'refused' || kind === 'public') return fail('refused', `${ip} is not an address on the studio network, so NoaCG Bridge does not connect to it.`);
    if (!links.has(ip)) links.set(ip, { link: new AtemLink(ip, options.port ?? ATEM_PORT), queue: Promise.resolve() });
    const held = links.get(ip)!;
    clearTimeout(held.idle);
    held.idle = setTimeout(() => drop(ip), t.idleMs);
    return { ip };
  }

  const silent = (host: string) => fail('unreachable', `No ATEM answers at ${host}. Check that it is on, and that this is its address.`);

  /** Runs in the mixer's queue. Every check comes from one reading, and nothing is awaited between
   *  it and the send. */
  async function press(link: AtemLink, host: string, action: AtemKeyAction, receivedAt: number): Promise<AdapterResult<null>> {
    await link.until(() => link.info() !== null, t.answerMs);
    const info = link.info();
    if (!info) return silent(host);
    if (now() - receivedAt > t.staleMs) return fail('refused', 'The mixer took too long, so nothing was sent. Press again.');
    const { expected, on, slot } = action;
    if (!info.switchable) return fail('unsupported', `NoaCG Bridge does not know this ATEM's software (protocol ${info.protocol}), so it does not switch its keys.`);
    if (info.model !== expected.model) return fail('refused', `${host} is now ${info.model}, not ${expected.model}. Nothing was sent. Choose the key again in Playout settings.`);
    const keyer = info.keyers.find((k) => k.keyer === slot.keyer);
    if (!keyer) return fail('not-found', `This ATEM has no DSK ${slot.keyer}.`);
    if (keyer.fill.id !== expected.fill || keyer.key.id !== expected.key) {
      return fail('refused', `DSK ${slot.keyer} now carries ${keyer.fill.name}, not the input that was set up. Nothing was sent. Choose the key again in Playout settings.`);
    }
    if (keyer.inTransition) return fail('refused', `DSK ${slot.keyer} is fading at the mixer. Nothing was sent. Press again when it has finished.`);
    if (keyer.onAir === on) return { ok: true, value: null, raw: on ? 'already on' : 'already off' };
    const { opened } = link;
    try {
      link.switchKey(slot.keyer, on);
    } catch {
      return silent(host);
    }
    const asked = () => link.info()?.keyers.find((k) => k.keyer === slot.keyer)?.onAir === on;
    await link.until(() => link.opened !== opened || asked(), t.confirmMs);
    // A lost connection may have carried the press or not, and the next one never repeats it.
    if (link.opened !== opened || !asked()) return fail('uncertain', 'The ATEM did not confirm the switch. Look at the mixer before pressing again.');
    return { ok: true, value: null, raw: `DSK ${slot.keyer} ${on ? 'on' : 'off'}` };
  }

  return {
    id: 'atem',
    capabilities: () => ({ lists: [], thumbnails: false, verbs: [], target: ['state'] }),

    status: async (target) => {
      const reached = await reach(target.host);
      if ('error' in reached) return reached;
      const link = links.get(reached.ip)?.link;
      await link?.until(() => link.info() !== null, t.answerMs);
      const atem = link?.info();
      return atem ? { ok: true, value: { version: atem.model, atem }, raw: `${atem.model}, protocol ${atem.protocol}` } : silent(target.host);
    },

    switchKey: async (target, action, receivedAt) => {
      const reached = await reach(target.host);
      if ('error' in reached) return reached;
      const held = links.get(reached.ip);
      if (!held) return silent(target.host);
      // One press at a time per mixer, so two pages' presses never judge the same reading.
      const run = held.queue.then(() => press(held.link, target.host, action, receivedAt));
      held.queue = run.catch(() => {});
      return run;
    },

    act: () => unsupported('rundown cue'),
    list: () => unsupported('library'),
    thumbnail: () => unsupported('thumbnails'),

    close: () => {
      for (const ip of [...links.keys()]) drop(ip);
    },
  };
}
