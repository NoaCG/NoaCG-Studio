// SENDING ONE MIDI MESSAGE, apart from the driver (./midi.ts runs that, and says the rules). Nothing here
// may import Node: a practice page runs this file too, over a driver that is not there (docs/BRIDGE.md,
// "The files a practice page runs").

import { encodeMidiMessage, MidiError } from './midiMessage.js';
import { SendBucket, SendGate } from './oscMessage.js';
import type { MidiRequestWire } from './protocol.js';

/** What came of one message: `false` says it certainly did not leave, `maybe` that it may have. */
export type MidiSendResult = { sent: true } | { sent: false | 'maybe'; error: string };

/** What hands the bytes to an output. */
export interface MidiDriver {
  ports(): Promise<string[]>;
  send(port: string, bytes: number[]): Promise<MidiSendResult>;
  close(): void;
}

export type MidiOutcome = { ok: true; value: { to: string; bytes: number } } | { ok: false; error: MidiError };

export class MidiSending {
  private readonly gate: SendGate<MidiOutcome>;
  private readonly driver: MidiDriver;

  constructor(driver: MidiDriver, bucket?: SendBucket) {
    this.driver = driver;
    this.gate = new SendGate(Date.now, bucket ?? new SendBucket(Date.now));
  }

  ports(): Promise<string[]> {
    return this.driver.ports();
  }

  /** Send one message, or answer the outcome of the first request that carried this send id. */
  send(request: MidiRequestWire): Promise<MidiOutcome & { repeat?: true }> {
    return this.gate.send(
      request.sendId,
      () => this.run(request),
      () => ({ ok: false, error: new MidiError('Too many MIDI sends at once. Nothing was sent.', 'refused') }),
    );
  }

  close(): void {
    this.driver.close();
  }

  private async run(request: MidiRequestWire): Promise<MidiOutcome> {
    try {
      const bytes = encodeMidiMessage(request.message);
      const r = await this.driver.send(request.port, bytes);
      if (r.sent === true) return { ok: true, value: { to: request.port, bytes: bytes.length } };
      return { ok: false, error: new MidiError(r.error, r.sent === 'maybe' ? 'uncertain' : 'refused') };
    } catch (e) {
      return { ok: false, error: e instanceof MidiError ? e : new MidiError(String(e), 'uncertain') };
    }
  }
}
