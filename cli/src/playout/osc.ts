// OSC OUT: ONE MESSAGE, ONE UDP DATAGRAM (docs/work-specs/osc-control-cues/spec.md D1, D6, D7).
//
// The page names a destination, an OSC address and typed arguments; the Bridge checks them,
// encodes the packet and sends it once. Nothing here retries: UDP has no receipt, so `sent` means
// the datagram left this computer, never that a device acted on it.
//
// Safety, in the order a send meets it:
//   1. the send id is reserved before anything slow, so a repeat of one press answers the first
//      outcome and never sends twice (a page that lost the reply, a panel that retried);
//   2. a rate bucket refuses a flood at once (a broken page cannot spray a network);
//   3. the message is validated and encoded (address, types, ranges, size);
//   4. the host is resolved ONCE to an IPv4 address, and that number is the one checked and used:
//      loopback, private, link-local and VPN/CGNAT unicast pass; broadcast, multicast and 0.0.0.0
//      never do; public unicast only when the Bridge was started to allow it;
//   5. the whole of 3-4 and the send must finish within the deadline, or nothing is sent.

import { createSocket } from 'node:dgram';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { OscError, OscSending, type OscIo, type SendBucket } from './oscMessage.js';

export * from './oscMessage.js';

const realIo: OscIo = {
  now: () => Date.now(),
  resolve: async (host) => {
    if (isIP(host) === 4) return host;
    if (isIP(host.replace(/^\[|\]$/g, '')) === 6) throw new OscError(`${host} is an IPv6 address. This NoaCG Bridge sends OSC over IPv4.`, 'refused');
    return (await lookup(host, { family: 4 })).address;
  },
  send: (packet, ip, port) =>
    new Promise((resolve, reject) => {
      // A fresh socket per send: no state survives between cues, and the broadcast option stays
      // off, so the operating system refuses a broadcast address on its own too.
      const socket = createSocket('udp4');
      // An error event and the send callback can both arrive; closing twice throws, and a throw
      // here would take the whole Bridge down, so the first of them settles and closes.
      let settled = false;
      const settle = (e?: Error | null) => {
        if (settled) return;
        settled = true;
        try {
          socket.close();
        } catch {
          // Already closed: nothing left to release.
        }
        if (e) reject(e);
        else resolve();
      };
      socket.once('error', settle);
      socket.send(packet, port, ip, settle);
    }),
};

/** The sender over this computer's own network. A test hands in any part of `io`. */
export class OscSender extends OscSending {
  constructor(allowPublic: boolean, io: Partial<OscIo> = {}, bucket?: SendBucket) {
    super(allowPublic, { ...realIo, ...io }, bucket);
  }
}
