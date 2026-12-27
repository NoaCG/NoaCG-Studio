// A QuickTime movie of PNG frames, with sound if there is any.
//
// PNG in MOV because it needs no encoder: the frames go in as they were drawn, losslessly and with
// their transparency, and OBS and CasparCG read it with the decoders they already carry. As RGB it
// also has no colour matrix a player could guess wrong, which shifted untagged files in OBS.

import type { FrameRate } from './judge.js';

export interface Sound {
  channels: number;
  rate: number;
  /** Interleaved 16-bit little-endian samples. */
  samples: Buffer;
}

const samplesOf = (s: Sound): number => s.samples.length / (2 * s.channels);
export const soundMs = (s: Sound): number => (samplesOf(s) / s.rate) * 1000;
/** Compared in samples, so a sound made to the very length of the stinger fits. */
export const soundFits = (s: Sound, frames: number, rate: FrameRate): boolean => samplesOf(s) <= Math.ceil((frames * rate.den * s.rate) / rate.num);

/** Read a WAV file: 16-bit PCM, mono or stereo. */
export function readWav(file: Buffer): Sound {
  const wrong = 'Save it as a 16-bit PCM WAV, mono or stereo.';
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') throw new Error(`It is not a WAV file. ${wrong}`);
  let format: { channels: number; rate: number } | null = null;
  for (let at = 12; at + 8 <= file.length; ) {
    const id = file.toString('latin1', at, at + 4);
    const length = file.readUInt32LE(at + 4);
    const body = file.subarray(at + 8, at + 8 + length);
    if (id === 'fmt ' && body.length >= 16) {
      // 0xfffe: the longer header some programs write, with the real format further in.
      const kind = body.readUInt16LE(0) === 0xfffe && body.length >= 26 ? body.readUInt16LE(24) : body.readUInt16LE(0);
      const channels = body.readUInt16LE(2);
      const bits = body.readUInt16LE(14);
      if (kind !== 1 || bits !== 16 || channels < 1 || channels > 2) throw new Error(`Its sound is ${bits}-bit with ${channels} channel${channels === 1 ? '' : 's'}${kind === 1 ? '' : ', not PCM'}. ${wrong}`);
      format = { channels, rate: body.readUInt32LE(4) };
      // A QuickTime sound track has 16 bits for this.
      if (format.rate < 8000 || format.rate > 48000) throw new Error(`Its sound has ${format.rate} samples a second. Save it at 48000 or 44100.`);
    }
    if (id === 'data' && format) {
      const whole = body.length - (body.length % (2 * format.channels));
      if (!whole) break;
      return { ...format, samples: body.subarray(0, whole) };
    }
    at += 8 + length + (length % 2);
  }
  throw new Error(`There is no sound in it. ${wrong}`);
}

/** The sound as a file of its own, for a mixer that takes it beside the pictures. */
export function writeWav({ channels, rate, samples }: Sound): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + samples.length, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(samples.length, 40);
  return Buffer.concat([head, samples]);
}

const u16 = (...v: number[]) => { const b = Buffer.alloc(v.length * 2); v.forEach((n, i) => b.writeUInt16BE(n, i * 2)); return b; };
const u32 = (...v: number[]) => { const b = Buffer.alloc(v.length * 4); v.forEach((n, i) => b.writeUInt32BE(n, i * 4)); return b; };
const box = (type: string, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
/** The box kind that starts with a version and flags. */
const full = (type: string, flags: number, ...parts: Buffer[]) => box(type, u32(flags), ...parts);
const table = (type: string, rows: number[][]) => full(type, 0, u32(rows.length), ...rows.map((r) => u32(...r)));
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
const pascal = (text: string, size: number) => {
  const b = Buffer.alloc(size);
  b[0] = text.length;
  b.write(text, 1, 'latin1');
  return b;
};
const handler = (kind: string, type: string, name: string) => full('hdlr', 0, Buffer.from(kind + type, 'latin1'), u32(0, 0, 0), pascal(name, name.length + 1));

interface Track {
  id: number;
  /** Ticks per second, and the track's length in them. */
  scale: number;
  length: number;
  /** The same length in the movie's own ticks. */
  movieLength: number;
  size: [number, number];
  handler: [string, string];
  header: Buffer;
  entry: Buffer;
  tables: Buffer[];
}

const track = (t: Track): Buffer => box('trak',
  full('tkhd', 0xf, u32(0, 0, t.id, 0, t.movieLength, 0, 0), u16(0, 0, t.handler[0] === 'soun' ? 0x100 : 0, 0), MATRIX, u32(t.size[0] * 0x10000, t.size[1] * 0x10000)),
  box('mdia',
    full('mdhd', 0, u32(0, 0, t.scale, t.length), u16(0, 0)),
    handler('mhlr', ...t.handler),
    box('minf',
      t.header,
      handler('dhlr', 'url ', 'DataHandler'),
      box('dinf', full('dref', 0, u32(1), full('url ', 1))),
      box('stbl', full('stsd', 0, u32(1), t.entry), ...t.tables))));

/** The whole file. Each frame is followed by the sound that belongs to it, so a player reads the
 *  file straight through. */
export function movie(frames: Buffer[], size: { width: number; height: number }, rate: FrameRate, sound: Sound | null): Buffer {
  const type = box('ftyp', Buffer.from('qt  ', 'latin1'), u32(0x200), Buffer.from('qt  ', 'latin1'));
  const media: Buffer[] = [];
  const pictureAt: number[] = [];
  const soundAt: number[] = [];
  const soundIn: number[] = [];
  const block = sound ? 2 * sound.channels : 0;
  const total = sound ? sound.samples.length / block : 0;
  let offset = type.length + 8;
  const put = (b: Buffer, list: number[]) => {
    list.push(offset);
    media.push(b);
    offset += b.length;
  };
  frames.forEach((frame, i) => {
    put(frame, pictureAt);
    if (!sound) return;
    const until = (n: number) => Math.min(total, Math.round((n * rate.den * sound.rate) / rate.num));
    const [from, to] = [until(i), i === frames.length - 1 ? total : until(i + 1)];
    if (to <= from) return;
    put(sound.samples.subarray(from * block, to * block), soundAt);
    soundIn.push(to - from);
  });

  const length = frames.length * rate.den;
  const tracks = [track({
    id: 1, scale: rate.num, length, movieLength: length, size: [size.width, size.height],
    handler: ['vide', 'VideoHandler'],
    header: full('vmhd', 1, u16(0, 0, 0, 0)),
    entry: box('png ', u16(0, 0, 0, 1, 0, 0), Buffer.from('NCG ', 'latin1'), u32(0, 0x200), u16(size.width, size.height), u32(0x480000, 0x480000, 0), u16(1), pascal('PNG', 32), u16(32, 0xffff)),
    tables: [
      table('stts', [[frames.length, rate.den]]),
      table('stsc', [[1, 1, 1]]),
      full('stsz', 0, u32(0, frames.length), ...frames.map((f) => u32(f.length))),
      table('stco', pictureAt.map((o) => [o])),
    ],
  })];
  if (sound) {
    tracks.push(track({
      id: 2, scale: sound.rate, length: total, movieLength: Math.round((total * rate.num) / sound.rate), size: [0, 0],
      handler: ['soun', 'SoundHandler'],
      header: full('smhd', 0, u16(0, 0)),
      entry: box('sowt', u16(0, 0, 0, 1, 0, 0, 0, 0), u16(sound.channels, 16, 0, 0), u32(sound.rate * 0x10000)),
      tables: [
        table('stts', [[total, 1]]),
        table('stsc', soundIn.map((n, i) => [i + 1, n, 1])),
        full('stsz', 0, u32(block, total)),
        table('stco', soundAt.map((o) => [o])),
      ],
    }));
  }
  const movieHeader = full('mvhd', 0, u32(0, 0, rate.num, length, 0x10000), u16(0x100, 0, 0, 0, 0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, tracks.length + 1));
  const data = Buffer.concat(media);
  return Buffer.concat([type, u32(data.length + 8), Buffer.from('mdat', 'latin1'), data, box('moov', movieHeader, ...tracks)]);
}
