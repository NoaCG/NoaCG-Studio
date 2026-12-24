// One connection to one Blackmagic ATEM, and what the mixer says about itself over it
// (docs/work-specs/bridge-atem-key).
//
// The packets, their acknowledgements and the reconnecting are atem-connection's
// (./vendor/atemSocketChild.cjs). This file reads the few states the key switch needs and writes the
// ONE command NoaCG sends: a downstream key on or off (`CDsL`). `switchKey` is the only way out, so
// nothing else can reach a mixer from here, and cli/test/atem.test.mjs refuses any other.
//
// The byte layouts are the ones atem-connection 3.11.1 reads and writes (dist/commands). None has
// been checked against a real mixer by this project yet.

import { AtemSocketChild } from './vendor/atemSocketChild.cjs';
import type { AtemInfo, AtemInput, AtemKeyer } from './protocol.js';

/** The port every ATEM listens on. */
export const ATEM_PORT = 9910;

/** Protocol versions as the mixer sends them: the major in the high 16 bits, the minor in the low. */
const V2_22 = 0x00020016; // the oldest atem-connection lists (7.2)
const V2_32 = 0x00020020; // the newest it lists (9.6)

/** What the mixer reported about one downstream key, each part once it has come. */
interface KeyParts {
  onAir?: boolean;
  inTransition?: boolean;
  fill?: number;
  key?: number;
  tie?: boolean;
}

/** Everything read since this connection opened. A new connection starts from nothing. */
interface Reading {
  version?: number;
  model?: string;
  keyers?: number;
  keys: Map<number, KeyParts>;
  inputs: Map<number, string>;
  black?: boolean;
  /** The mixer has said "that is all of it". */
  complete: boolean;
}

const empty = (): Reading => ({ keys: new Map(), inputs: new Map(), complete: false });

const text = (b: Buffer, start: number, length: number) => {
  const part = b.subarray(start, start + length);
  const end = part.indexOf(0);
  return part.subarray(0, end < 0 ? part.length : end).toString('utf8').trim();
};

/** The commands read, by name: the shortest body each needs, and what it changes. Every other one
 *  the mixer sends is passed over. */
const READ: Record<string, { bytes: number; into: (r: Reading, b: Buffer) => void }> = {
  _ver: { bytes: 4, into: (r, b) => { r.version = b.readUInt32BE(0); } },
  _pin: { bytes: 41, into: (r, b) => { r.model = text(b, 0, 40); } },
  _top: { bytes: 3, into: (r, b) => { r.keyers = b[2]; } },
  InPr: { bytes: 22, into: (r, b) => { r.inputs.set(b.readUInt16BE(0), text(b, 2, 20)); } },
  DskB: { bytes: 6, into: (r, b) => { Object.assign(partsOf(r, b[0]), { fill: b.readUInt16BE(2), key: b.readUInt16BE(4) }); } },
  DskP: { bytes: 2, into: (r, b) => { partsOf(r, b[0]).tie = b[1] === 1; } },
  DskS: { bytes: 3, into: (r, b) => { Object.assign(partsOf(r, b[0]), { onAir: b[1] === 1, inTransition: b[2] === 1 }); } },
  // The first mix effect's fade to black is the programme's, downstream keys included.
  FtbS: { bytes: 3, into: (r, b) => { if (b[0] === 0) r.black = b[1] === 1 || b[2] === 1; } },
  InCm: { bytes: 0, into: (r) => { r.complete = true; } },
};

function partsOf(r: Reading, index: number): KeyParts {
  let parts = r.keys.get(index);
  if (!parts) r.keys.set(index, (parts = {}));
  return parts;
}

/** The whole reading in the protocol's words, or null while some of it has not come. */
function infoOf(r: Reading): AtemInfo | null {
  if (!r.complete || r.version === undefined || !r.model || r.keyers === undefined || r.black === undefined) return null;
  const input = (id: number): AtemInput => ({ id, name: r.inputs.get(id) || `Input ${id}` });
  const keyers: AtemKeyer[] = [];
  for (let index = 0; index < r.keyers; index++) {
    const p = r.keys.get(index);
    if (p?.onAir === undefined || p.inTransition === undefined || p.fill === undefined || p.key === undefined || p.tie === undefined) return null;
    keyers.push({ keyer: index + 1, onAir: p.onAir, inTransition: p.inTransition, tie: p.tie, fill: input(p.fill), key: input(p.key) });
  }
  return {
    model: r.model,
    protocol: `${r.version >>> 16}.${r.version & 0xffff}`,
    switchable: r.version >= V2_22 && r.version <= V2_32,
    fadedToBlack: r.black,
    keyers,
  };
}

export class AtemLink {
  private readonly socket: AtemSocketChild;
  private reading = empty();
  private readonly waiting = new Set<() => void>();
  private closed = false;
  /** Counts the connections, so an answer waited for on one is never taken from the next. */
  opened = 0;

  constructor(ip: string, port: number) {
    this.socket = new AtemSocketChild(
      { address: ip, port, debugBuffers: false, maxReconnectDelay: 5_000 },
      async () => {
        this.reading = empty();
        this.opened += 1;
        this.changed();
      },
      async () => {},
      async (payload: Buffer) => {
        this.read(payload);
        this.changed();
      },
      async () => {},
    );
    void this.socket.connect(ip, port);
  }

  /** The mixer as it stands, or null while it has not answered, or not in full. */
  info(): AtemInfo | null {
    return this.closed ? null : infoOf(this.reading);
  }

  /** Wait until `met` says yes: true then, false after `ms` or once the link is closed. */
  until(met: () => boolean, ms: number): Promise<boolean> {
    if (met()) return Promise.resolve(true);
    if (this.closed || ms <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = (answer: boolean) => {
        clearTimeout(timer);
        this.waiting.delete(look);
        resolve(answer);
      };
      const look = () => {
        if (met()) done(true);
        else if (this.closed) done(false);
      };
      const timer = setTimeout(() => done(false), ms);
      this.waiting.add(look);
    });
  }

  /**
   * THE ONE COMMAND. `keyer` counts from 1. Throws when the mixer is not connected, and then nothing
   * was sent. The transport repeats the packet until the mixer acknowledges it, for less than a
   * second, and a new connection starts with nothing to send.
   */
  switchKey(keyer: number, on: boolean): void {
    this.socket.sendPackets([{ payload: Buffer.from([0, 12, 0, 0, 0x43, 0x44, 0x73, 0x4c, keyer - 1, on ? 1 : 0, 0, 0]), trackingId: 0 }]);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.changed();
    void this.socket.disconnect();
  }

  private changed(): void {
    for (const look of [...this.waiting]) look();
  }

  /** One packet's commands: a length, two spare bytes, a four-letter name and a body each. */
  private read(payload: Buffer): void {
    for (let at = 0; at + 8 <= payload.length; ) {
      const length = payload.readUInt16BE(at);
      if (length < 8 || at + length > payload.length) return;
      const command = READ[payload.toString('latin1', at + 4, at + 8)];
      const body = payload.subarray(at + 8, at + length);
      if (command && body.length >= command.bytes) command.into(this.reading, body);
      at += length;
    }
  }
}
