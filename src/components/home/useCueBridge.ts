import { useCallback, useEffect, useRef, useState } from 'react';
import { oscBridgeState, listMidiPorts, localNetworkPermission, type PlayoutSettings } from '../../control/playoutLink';
import { cueBridgeReader, midiOutputsReader, watchLook, type LookReader, type LookTimers, type MidiOutputs } from '../../control/bridgeLook';
import { storePart } from '../../control/storePart';
import { useStorePart } from './useStorePart';

type Pairing = Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>;

const bridgeOf = (pairing: Pairing, kind: 'osc' | 'http' | 'midi') => cueBridgeReader({ state: () => oscBridgeState(pairing, kind), permission: localNetworkPermission });
const READERS = {
  osc: (pairing: Pairing) => bridgeOf(pairing, 'osc'),
  http: (pairing: Pairing) => bridgeOf(pairing, 'http'),
  midi: (pairing: Pairing) => midiOutputsReader({ bridge: bridgeOf(pairing, 'midi'), list: () => listMidiPorts(pairing) }),
};

/** What the Bridge says while this cue is open (control/bridgeLook.ts), null until its first answer,
 *  and `renew` to read it afresh. A new pairing starts over. */
function useLook<T>(reader: (pairing: Pairing) => LookReader<T>, { agentUrl, agentToken }: Pairing, timers: LookTimers): { look: T | null; renew: () => void } {
  const [part] = useState(() => storePart<T | null>(null));
  const renewing = useRef<(() => void) | null>(null);
  useEffect(() => {
    const { read, renew } = reader({ agentUrl, agentToken });
    const watch = watchLook(part, { every: timers.every, onVisible: timers.onVisible, hidden: timers.hidden, read });
    renewing.current = () => {
      renew?.();
      watch.again();
    };
    return () => {
      renewing.current = null;
      watch.stop();
    };
  }, [part, reader, agentUrl, agentToken, timers]);
  return { look: useStorePart(part), renew: useCallback(() => renewing.current?.(), []) };
}

/** Whether the Bridge can send this open cue now. */
export const useCueBridge = (kind: 'osc' | 'http', pairing: Pairing, timers: LookTimers) => useLook(READERS[kind], pairing, timers).look;

/** The outputs an open MIDI cue can choose, or why there are none; `renew` lists them again. */
export const useMidiOutputs = (pairing: Pairing, timers: LookTimers): { look: MidiOutputs | null; renew: () => void } => useLook(READERS.midi, pairing, timers);
