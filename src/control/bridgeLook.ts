// WHAT THE BRIDGE SAYS NOW, asked again every three seconds while the page is visible: the scenes and
// transitions of the rundown's OBS scene changes (docs/work-specs/obs-scene-cues/spec.md D6), and the
// Bridge line of an open OSC, HTTP or MIDI cue (issue #4598). It only reads.

import type { BridgeWatchIo } from './bridgeWatch';
import type { StorePart } from './storePart';

/** How long the page waits between two looks. */
const LOOK_EVERY_MS = 3000;

export type LookTimers = Pick<BridgeWatchIo, 'every' | 'onVisible' | 'hidden'>;

/** Keep `look` at what `read` finds until `stop`, which empties it. `again` asks at once. One question
 *  is out at a time. */
export function watchLook<T>(look: StorePart<T | null>, io: LookTimers & { read: () => Promise<T> }): { again: () => void; stop: () => void } {
  let live = true;
  let asking = false;
  const again = () => void (async () => {
    if (!live || asking || io.hidden()) return;
    asking = true;
    try {
      const found = await io.read();
      if (live) look.set((before) => (JSON.stringify(before) === JSON.stringify(found) ? before : found));
    } finally {
      asking = false;
    }
  })();
  const stops = [io.every(LOOK_EVERY_MS, again), io.onVisible(again)];
  again();
  return {
    again,
    stop: () => {
      live = false;
      for (const stop of stops) stop();
      look.set(null);
    },
  };
}

/** Whether the Bridge can send a kind of cue now (playoutLink.ts `oscBridgeState`). */
export interface CueBridge {
  ready: boolean;
  detail: string;
  /** The browser's permission to reach this computer stood in the way. */
  permission?: true;
}

/** What one look reads; `renew` makes the next one read everything afresh. */
export interface LookReader<T> {
  read: () => Promise<T>;
  renew?: () => void;
}

/** The Bridge line of an open cue. While the browser still waits for its permission prompt no look
 *  asks, which could raise the prompt again; the operator's own `renew` does. */
export function cueBridgeReader(io: { state: () => Promise<CueBridge>; permission: () => Promise<string> }): LookReader<CueBridge> {
  let held: CueBridge | null = null;
  return {
    read: async () => {
      if (held && (await io.permission()) === 'prompt') return held;
      const found = await io.state();
      held = found.permission ? found : null;
      return found;
    },
    renew: () => {
      held = null;
    },
  };
}

/** The outputs of the Bridge's computer, or why there are none to show. */
export type MidiOutputs = { ports: string[] } | { detail: string };

/** An open MIDI cue's Bridge line and outputs. The outputs are listed once each time the Bridge is
 *  found and once after `renew`, never at every look: listing starts the Bridge's MIDI process. */
export function midiOutputsReader(io: { bridge: LookReader<CueBridge>; list: () => Promise<MidiOutputs> }): LookReader<MidiOutputs> {
  let listed: MidiOutputs | null = null;
  let renewals = 0;
  return {
    read: async () => {
      const bridge = await io.bridge.read();
      if (!bridge.ready) {
        listed = null;
        return { detail: bridge.detail };
      }
      if (listed) return listed;
      const asked = renewals;
      const found = await io.list();
      // Renewed while the list was out: the next look lists again.
      if (asked === renewals) listed = found;
      return found;
    },
    renew: () => {
      io.bridge.renew?.();
      renewals++;
      listed = null;
    },
  };
}
