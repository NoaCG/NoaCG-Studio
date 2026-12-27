// THE MIDI PROCESS: the one place native MIDI code runs (issue #3151).
//
// MIDI ports need the operating system's own MIDI library, so a native driver: `@julusian/midi`
// (MIT; RtMidi inside, https://github.com/Julusian/node-midi). A fault in native code, or in a
// device's own driver under it, takes its whole process down or blocks it, and the Bridge's process
// is what keeps a show's clips and graphics moving. So the driver is loaded only here, in a second
// process the Bridge starts at the first MIDI request (./midi.ts). A Bridge nobody sends MIDI
// through never starts it and never loads the driver.
//
// The exe starts itself again with `--midi-worker`; the npm CLI runs ./midiWorkerEntry.ts. One JSON
// line in, one JSON line out. It ends when the Bridge does: its input closes.

import { promises as fs, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { MidiSendResult } from './midiSending.js';
import { ensureFile, seaModule, sha256, toolsHome, type SeaModule } from './audio/tools.js';

/** The driver and its licence inside the exe (cli/scripts/build-bridge-exe.mjs). */
export const MIDI_ASSET = 'midi/midi.node';
export const MIDI_LICENSE_ASSET = 'midi/LICENSE.txt';

/** How long a port stays open after a send. A burst shares one opening, and another program can
 *  have the port back soon after: on Windows most MIDI drivers let one program in at a time. */
const PORT_IDLE_MS = 2000;

/** The part of the driver used here. */
interface NativeOutput {
  getPortCount(): number;
  getPortName(index: number): string;
  openPort(index: number): void;
  /** Closes the port and lets go of the system's MIDI client; closing alone keeps the client. */
  destroy(): void;
  sendMessage(bytes: Buffer): void;
}
export interface MidiDriver {
  Output: new () => NativeOutput;
}

export type WorkerRequest = { id: number; op: 'ports' } | { id: number; op: 'send'; port: string; bytes: number[] };
export type WorkerReply = { ready: true } | { ready: false; error: string } | { id: number; ports: string[] } | ({ id: number } & MidiSendResult);

/** Whether this Bridge carries a driver for this computer. Reads no native code. */
export function midiDriverPresent(): boolean {
  const sea = seaModule();
  if (sea) {
    try {
      return sea.getAsset(MIDI_ASSET).byteLength > 0;
    } catch {
      return false;
    }
  }
  try {
    const root = path.dirname(createRequire(import.meta.url).resolve('@julusian/midi/package.json'));
    return existsSync(path.join(root, 'prebuilds', `midi-${process.platform}-${process.arch}`));
  } catch {
    return false;
  }
}

async function loadDriver(): Promise<MidiDriver> {
  const sea = seaModule();
  if (!sea) return createRequire(import.meta.url)('@julusian/midi') as MidiDriver;
  const file = await unpackDriver(sea);
  const loaded = { exports: {} as MidiDriver };
  process.dlopen(loaded, file);
  return loaded.exports;
}

/** Windows loads a library only from a file, so the exe's copy is written to the user's own folder,
 *  as its audio reader is, and its checksum read again before every load. */
async function unpackDriver(sea: SeaModule): Promise<string> {
  const read = () => new Uint8Array(sea.getAsset(MIDI_ASSET));
  const want = sha256(read());
  const dir = path.join(toolsHome(process.env, process.platform, 'midi'), want.slice(0, 12));
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'midi.node');
  await ensureFile(file, want, read);
  await fs.writeFile(path.join(dir, 'LICENSE.txt'), new Uint8Array(sea.getAsset(MIDI_LICENSE_ASSET)));
  return file;
}

/**
 * The outputs by the name an operator knows. On Linux the driver adds the client's number ("Desk
 * 20:0"), which moves when a device is plugged in, so a cue saved with it would lose its port; on
 * Windows and macOS it gives the system's own name (RTMIDI_DO_NOT_ENSURE_UNIQUE_PORTNAMES in the
 * library's binding.gyp). Two ports of one name are told apart by order: the second is "Name (2)",
 * or the next number no other output here is called, so a name is always one output.
 */
export function portNames(raw: readonly string[], platform: string = process.platform): string[] {
  const plain = raw.map((name, index) => (platform === 'linux' ? name.replace(/ \d+:\d+$/, '') : name).trim() || `MIDI output ${index + 1}`);
  const taken = new Set(plain);
  return plain.map((name, index) => {
    if (plain.indexOf(name) === index) return name;
    let n = 2;
    while (taken.has(`${name} (${n})`)) n += 1;
    const own = `${name} (${n})`;
    taken.add(own);
    return own;
  });
}

/** The port in use and the sends to it. The list is read again at every send, so a device plugged
 *  in, or out, since the last one counts. */
export class MidiPorts {
  private readonly list: NativeOutput;
  private open: { index: number; list: string; output: NativeOutput } | null = null;
  private idle: NodeJS.Timeout | null = null;

  constructor(private readonly driver: MidiDriver, private readonly platform: string = process.platform) {
    this.list = new driver.Output();
  }

  private raw(): string[] {
    return Array.from({ length: this.list.getPortCount() }, (_, i) => this.list.getPortName(i));
  }

  names(): string[] {
    return portNames(this.raw(), this.platform);
  }

  /** Hand one message to the driver, or say why not. */
  send(port: string, bytes: number[]): MidiSendResult {
    const raw = this.raw();
    const names = portNames(raw, this.platform);
    const index = names.indexOf(port);
    if (index < 0) {
      this.close();
      return { sent: false, error: `This computer has no MIDI output named ${port}. ${names.length ? `It has: ${names.join(', ')}.` : 'It has none now.'}` };
    }
    // The same place in the same list, never the same name alone: two devices of one model share it.
    const list = JSON.stringify(raw);
    if (this.open?.index !== index || this.open.list !== list) {
      this.close();
      const output = new this.driver.Output();
      try {
        output.openPort(index);
      } catch {
        output.destroy();
        return { sent: false, error: `${port} could not be opened. Another program may be using it.` };
      }
      this.open = { index, list, output };
    }
    try {
      this.open.output.sendMessage(Buffer.from(bytes));
    } catch {
      // The port is opened afresh by the next press. A SysEx can fail after the driver took it
      // (Windows, waiting for its buffer back); a short message fails only by being refused.
      this.close();
      if (bytes[0] === 0xf0) return { sent: 'maybe', error: `${port} did not confirm the message. Check the device.` };
      return { sent: false, error: `${port} did not take the message.` };
    }
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), PORT_IDLE_MS);
    this.idle.unref();
    return { sent: true };
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    try {
      this.open?.output.destroy();
    } catch {
      // A device already gone has nothing to close.
    }
    this.open = null;
  }
}

/** Serve requests until the Bridge closes our input. `load` is a test's own driver. */
export async function runMidiWorker(load: () => Promise<MidiDriver> = loadDriver): Promise<void> {
  const say = (reply: WorkerReply) => process.stdout.write(`${JSON.stringify(reply)}\n`);
  // Ctrl+C in a terminal can reach this process too; the Bridge decides when it ends.
  process.on('SIGINT', () => undefined);
  // So can the hang-up of a terminal window being closed (on Windows the window's end takes both).
  if (process.platform !== 'win32') process.on('SIGHUP', () => undefined);
  let ports: MidiPorts;
  try {
    ports = new MidiPorts(await load());
  } catch (e) {
    say({ ready: false, error: e instanceof Error ? e.message.split('\n')[0] : String(e) });
    return;
  }
  say({ ready: true });
  for await (const line of createInterface({ input: process.stdin })) {
    const request = JSON.parse(line) as WorkerRequest;
    try {
      if (request.op === 'ports') say({ id: request.id, ports: ports.names() });
      else say({ id: request.id, ...ports.send(request.port, request.bytes) });
    } catch (e) {
      // Only reading the list of ports can throw here, before anything is sent.
      say({ id: request.id, sent: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  ports.close();
}
