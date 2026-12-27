// WHAT THE PERSON USES NOACG WITH, asked once after pairing (components/BridgePairPage.tsx, issue
// #4616). It decides what that page walks through and nothing else: no surface that plays, connects
// or keeps a system's settings reads it. Plain functions, run in Node (scripts/bridge-uses.test.mjs).

import type { AdapterId, BridgeFeature } from './playoutProtocol';

/** In the order the page lists them. `devices` is MIDI, OSC and web requests; `files` is an Excel or
 *  text file on the Bridge's computer. Measuring loudness is not here: the Bridge measures files on a
 *  CasparCG server, so it comes with `casparcg`. */
export const BRIDGE_USES = ['casparcg', 'obs', 'vmix', 'ograf', 'companion', 'devices', 'files'] as const;
export type BridgeUse = (typeof BRIDGE_USES)[number];

/** What a Bridge said on `/health`. */
export interface BridgeOffer {
  adapters: AdapterId[];
  features: BridgeFeature[];
}

/** Whether vMix can be on this computer, by the browser's user agent. The Bridge and vMix are both on the
 *  computer the browser runs on, and vMix runs on Windows only. Only a system known to be another one
 *  says no. */
export function vmixPossible(userAgent = navigator.userAgent): boolean {
  return /Windows/.test(userAgent) || !/Macintosh|Mac OS X|Linux|CrOS|Android/.test(userAgent);
}

/** The control cues of `devices` this Bridge sends, as + Add names them. */
export function deviceCues(offer: BridgeOffer | null): string[] {
  return (['osc', 'http', 'midi'] as const).filter((f) => offer?.features.includes(f)).map((f) => f.toUpperCase());
}

/** What this Bridge can be used for. A Bridge that could not be asked is one for CasparCG, which every
 *  Bridge does. */
export function usesOffered(offer: BridgeOffer | null, vmix: boolean): BridgeUse[] {
  if (!offer) return ['casparcg'];
  const has: Record<BridgeUse, boolean> = {
    casparcg: true,
    obs: offer.adapters.includes('obs'),
    vmix: vmix && offer.adapters.includes('vmix'),
    ograf: offer.features.includes('ograf-cues'),
    companion: offer.features.includes('companion'),
    devices: deviceCues(offer).length > 0,
    files: offer.features.includes('data-file'),
  };
  return BRIDGE_USES.filter((use) => has[use]);
}

/** A saved choice as read back: the known ones in the list's order, or undefined when none is left. */
export function keptUses(value: unknown): BridgeUse[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const kept = BRIDGE_USES.filter((use) => value.includes(use));
  return kept.length ? kept : undefined;
}
