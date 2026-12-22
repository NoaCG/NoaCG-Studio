// How long a media file is, read off the file: vMix reports a length only for the file it has
// selected, and selecting takes the clip before it off air. So the length a Take's settings need is
// read here first (./vmixPlayers.ts, `fileLength`).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { probe } from './audio/analyse.js';
import { audioTools } from './audio/tools.js';
import { headerTime } from './vmixMedia.js';

export interface ClipLengthRead {
  /** The settings fit any file at least this long: a reading that has counted this far may stop. */
  enoughMs: number;
  /** Called once the disk has delivered data from the file. */
  answered: () => void;
  signal: AbortSignal;
}
/** A file's length in milliseconds, or the part of it counted once that is `enoughMs`. Undefined:
 *  it has no length this Bridge can be sure of. */
export type ClipLength = (file: string, read: ClipLengthRead) => Promise<number | undefined>;

const START_BYTES = 65_536;
const CHUNK_BYTES = 1 << 20;

export const readClipLength: ClipLength = async (file, { enoughMs, answered, signal }) => {
  const size = await touch(file);
  answered();
  const extension = path.extname(file).toLowerCase();
  // ffprobe may only estimate an MP3's length, and the Bridge's own build cannot open a WMV.
  if (extension === '.mp3') return mp3Length(file, enoughMs, signal);
  const probed = extension === '.wmv' ? undefined : await probedLength(file, signal).catch(() => undefined);
  if (probed !== undefined || signal.aborted) return probed;
  const time = await headerTime(file, size);
  return time?.frames && time.fps ? Math.round(time.frames / time.fps * 1000) : undefined;
};

/** Files being opened now. A stalled share holds a file thread of this process until it answers, so
 *  every press of the same cue waits on one. */
const opening = new Map<string, Promise<number>>();

/** Read the start of the file, and answer its size: a sleeping disk or a stalled share gives this
 *  late or not at all. */
function touch(file: string): Promise<number> {
  let size = opening.get(file);
  if (!size) {
    size = readStart(file).finally(() => opening.delete(file));
    opening.set(file, size);
  }
  return size;
}

async function readStart(file: string): Promise<number> {
  const handle = await fs.open(file, 'r');
  try {
    await handle.read(Buffer.alloc(START_BYTES), 0, START_BYTES, 0);
    return (await handle.stat()).size;
  } finally {
    await handle.close();
  }
}

/** Undefined without the audio tools (a Bridge run from npm). */
async function probedLength(file: string, signal: AbortSignal): Promise<number | undefined> {
  const tools = await audioTools();
  const read = tools && await probe(tools, file, { signal });
  return read?.seconds ? Math.round(read.seconds * 1000) : undefined;
}

const KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44_100, 48_000, 32_000];

/** The Layer III frame whose four-byte header is at `at`: its bytes and its milliseconds. */
function mp3Frame(data: Buffer, at: number): { bytes: number; ms: number } | undefined {
  if (data[at] !== 0xff || (data[at + 1] & 0xe6) !== 0xe2) return;
  const version = (data[at + 1] >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
  const kbps = (version === 3 ? KBPS_V1 : KBPS_V2)[data[at + 2] >> 4];
  const base = RATES[(data[at + 2] >> 2) & 3];
  if (version === 1 || !kbps || !base) return;
  const rate = version === 3 ? base : version === 2 ? base / 2 : base / 4;
  const samples = version === 3 ? 1152 : 576;
  return { bytes: Math.floor(samples / 8 * kbps * 1000 / rate) + ((data[at + 2] >> 1) & 1), ms: samples * 1000 / rate };
}

/** An MP3's length by counting its frames: its header is optional, and without one any other answer
 *  is an estimate. Undefined when most of the file is not such frames. */
async function mp3Length(file: string, enoughMs: number, signal: AbortSignal): Promise<number | undefined> {
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const chunk = Buffer.alloc(CHUNK_BYTES);
    let start = 0;
    const id3 = await handle.read(chunk, 0, 10, 0);
    if (id3.bytesRead === 10 && chunk.toString('latin1', 0, 3) === 'ID3') {
      start = 10 + (chunk[6] << 21 | chunk[7] << 14 | chunk[8] << 7 | chunk[9]) + (chunk[5] & 0x10 ? 10 : 0);
    }
    let ms = 0;
    let counted = 0;
    let inStep = false;
    for (let at = start; at + 4 <= size;) {
      if (signal.aborted) return;
      const { bytesRead } = await handle.read(chunk, 0, CHUNK_BYTES, at);
      if (bytesRead < 4) break;
      let offset = 0;
      while (offset + 4 <= bytesRead) {
        const frame = mp3Frame(chunk, offset);
        const next = frame && offset + frame.bytes;
        // Out of step, four bytes can look like a header by chance: a real one has another after it.
        if (next !== undefined && !inStep && at + next + 4 <= size) {
          // The next header is in the next chunk: read again from here.
          if (next + 4 > bytesRead && offset > 0) break;
          if (!mp3Frame(chunk, next)) {
            offset += 1;
            continue;
          }
        }
        inStep = !!frame;
        if (!frame) {
          offset += 1;
          continue;
        }
        ms += frame.ms;
        counted += frame.bytes;
        offset += frame.bytes;
      }
      at += offset;
      if (ms >= enoughMs && counted >= (at - start) / 2) return Math.round(ms);
    }
    return counted > 0 && counted >= (size - start) / 2 ? Math.round(ms) : undefined;
  } finally {
    await handle.close();
  }
}
