// WHAT CAN BE BESIDE THE BRIDGE, for the page shown after pairing (components/BridgeConnectStep.tsx) and
// Playout settings. Plain, run in Node (scripts/bridge-offer.test.mjs).

import type { AdapterId, BridgeFeature } from './playoutProtocol';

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
