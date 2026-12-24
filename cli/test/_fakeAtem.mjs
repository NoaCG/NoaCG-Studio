// A FAKE BLACKMAGIC ATEM, for cli/test/atem.test.mjs: a UDP server that shakes hands, sends its state
// and takes commands the way atem-connection 3.11.1 (npm, read 2026-12-24) expects of a mixer.
//
// NOTHING HERE WAS RECORDED FROM A REAL ATEM. The packet header and the command layouts are that
// library's own readers written backwards, so a test on this fake proves what the Bridge does with
// them, never that a mixer agrees. That needs the device (docs/work-specs/bridge-atem-key, AC-7).

import { createSocket } from 'node:dgram';

const ACK_REQUEST = 1;
const NEW_SESSION = 2;
const ACK_REPLY = 16;

const command = (name, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(8);
  head.writeUInt16BE(8 + body.length, 0);
  head.write(name, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const fixed = (bytes, write) => {
  const b = Buffer.alloc(bytes);
  write(b);
  return b;
};

export async function startFakeAtem(init = {}) {
  const atem = {
    version: [2, 30],
    model: 'ATEM Television Studio HD8',
    inputs: { 1: 'Camera 1', 5: 'NoaCG fill', 6: 'NoaCG key', 7: 'Laptop' },
    keyers: [
      { onAir: false, inTransition: false, tie: false, fill: 5, key: 6 },
      { onAir: false, inTransition: false, tie: false, fill: 1, key: 1 },
    ],
    black: false,
    /** Every command a client sent, by name and body: once each, however often it was repeated. */
    commands: [],
    /** Handshakes begun. */
    hellos: 0,
    /** Says nothing at all, like a mixer that is off or somebody else's device. */
    silent: false,
    /** `lose-ack`: the key switches, and the mixer is never heard again. `ignore`: acknowledged, and
     *  nothing happens. `drop`: not acknowledged and nothing happens. */
    onCommand: 'obey',
    /** Leaves out the "that is all of it" that ends the first burst. */
    unfinished: false,
    /** Commands left out of the first burst, by name. */
    missing: [],
    ...init,
  };
  const socket = createSocket('udp4');
  const clients = new Map();

  const dsk = (i) => {
    const k = atem.keyers[i];
    return command('DskS', Buffer.from([i, +k.onAir, +k.inTransition, 0, 0, 0, 0, 0]));
  };
  const source = (i) => command('DskB', fixed(8, (b) => { b[0] = i; b.writeUInt16BE(atem.keyers[i].fill, 2); b.writeUInt16BE(atem.keyers[i].key, 4); }));
  const props = (i) => command('DskP', fixed(20, (b) => { b[0] = i; b[1] = +atem.keyers[i].tie; }));
  const black = () => command('FtbS', Buffer.from([0, +atem.black, 0, 0]));
  const state = () => [
    command('_ver', fixed(4, (b) => { b.writeUInt16BE(atem.version[0], 0); b.writeUInt16BE(atem.version[1], 2); })),
    command('_pin', fixed(44, (b) => b.write(atem.model, 0, 40))),
    command('_top', fixed(28, (b) => { b[0] = 1; b[1] = 20; b[2] = atem.keyers.length; })),
    ...Object.entries(atem.inputs).map(([id, name]) => command('InPr', fixed(36, (b) => { b.writeUInt16BE(Number(id), 0); b.write(name, 2, 20); }))),
    ...atem.keyers.flatMap((_, i) => [source(i), props(i), dsk(i)]),
    black(),
    // A command NoaCG does not read, as a real burst is full of.
    command('Warn', Buffer.from('nothing to see here\0')),
    ...(atem.unfinished ? [] : [command('InCm', Buffer.alloc(4))]),
  ].filter((c) => !atem.missing.includes(c.toString('latin1', 4, 8)));

  const send = (c, flags, body = Buffer.alloc(0), acked = 0) => {
    if (atem.silent) return;
    const head = Buffer.alloc(12);
    head.writeUInt16BE((flags << 11) | (12 + body.length), 0);
    head.writeUInt16BE(c.session, 2);
    head.writeUInt16BE(acked, 4);
    if (flags & ACK_REQUEST) head.writeUInt16BE(++c.sent, 10);
    socket.send(Buffer.concat([head, body]), c.port, c.address);
  };
  const tell = (...commands) => {
    for (const c of clients.values()) if (c.live) send(c, ACK_REQUEST, Buffer.concat(commands));
  };

  socket.on('message', (m, from) => {
    if (atem.silent) return;
    const id = `${from.address}:${from.port}`;
    const flags = m[0] >> 3;
    if (flags & NEW_SESSION) {
      atem.hellos += 1;
      const c = { address: from.address, port: from.port, session: 0x8000 + atem.hellos, sent: 0, heard: new Set(), live: false };
      clients.set(id, c);
      send(c, NEW_SESSION, Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]));
      return;
    }
    const c = clients.get(id);
    if (!c) return;
    if (flags & ACK_REPLY && !c.live) {
      c.live = true;
      // Several packets, as a mixer's first burst is.
      const all = state();
      for (let i = 0; i < all.length; i += 5) send(c, ACK_REQUEST, Buffer.concat(all.slice(i, i + 5)));
      return;
    }
    if (!(flags & ACK_REQUEST)) return;
    const packet = m.readUInt16BE(10);
    const first = !c.heard.has(packet);
    c.heard.add(packet);
    const body = m.subarray(12);
    if (first) atem.commands.push({ name: body.toString('latin1', 4, 8), body: [...body.subarray(8)] });
    if (atem.onCommand === 'drop') return;
    if (atem.onCommand === 'ignore') return send(c, ACK_REPLY, undefined, packet);
    if (first && body.toString('latin1', 4, 8) === 'CDsL') atem.keyers[body[8]].onAir = body[9] === 1;
    if (atem.onCommand === 'lose-ack') {
      atem.silent = true;
      return;
    }
    send(c, ACK_REPLY, undefined, packet);
    if (first) tell(dsk(body[8]));
  });

  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
  // A mixer is never quiet: the client gives up on one it has not heard for five seconds.
  const beat = setInterval(() => tell(), 400);
  return Object.assign(atem, {
    port: socket.address().port,
    /** Somebody works the mixer itself. */
    touch(i, patch) {
      Object.assign(atem.keyers[i], patch);
      tell(source(i), props(i), dsk(i));
    },
    fade(on) {
      atem.black = on;
      tell(black());
    },
    async close() {
      clearInterval(beat);
      await new Promise((resolve) => socket.close(resolve));
    },
  });
}
