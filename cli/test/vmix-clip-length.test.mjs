// How long a clip is, read off the file before vMix selects it (src/playout/vmixClipLength.ts).
// The files are written here byte by byte, so no encoder is needed.

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createVmixAdapter } from '../dist/playout/adapters/vmix.js';
import { readClipLength } from '../dist/playout/vmixClipLength.js';
import { createVmixMedia } from '../dist/playout/vmixMedia.js';
import { lengthNeeded, lengthProblem } from '../dist/playout/vmixClipTimer.js';
import { startFakeVmix } from './_fakeVmix.mjs';

async function folder(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-clip-length-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function lengthOf(dir, name, data, enoughMs = Infinity) {
  const file = path.join(dir, name);
  await fs.writeFile(file, data);
  let answered = false;
  const ms = await readClipLength(file, { enoughMs, answered: () => { answered = true; }, signal: new AbortController().signal });
  assert.equal(answered, true, name + ': the file was seen to open');
  return ms;
}

/** MPEG 1 Layer III at 44.1 kHz, 1152 samples a frame, filled with a byte that starts no header. */
function mp3Frames(count, bitrates = [[9, 128]]) {
  return Buffer.concat(Array.from({ length: count }, (_, i) => {
    const [code, kbps] = bitrates[i % bitrates.length];
    const frame = Buffer.alloc(Math.floor(144 * kbps * 1000 / 44_100), 0x55);
    frame.set([0xff, 0xfb, code << 4, 0x00]);
    return frame;
  }));
}
const mp3Ms = count => Math.round(count * 1152 / 44.1);

/** An ASF header: a first object to step over, then the File Properties Object. */
function wmv(playMs, prerollMs = 3_000, flags = 2) {
  const guid = hex => Buffer.from(hex, 'hex');
  const other = Buffer.alloc(40);
  other.set(guid('b503bf5f2ea9cf118ee300c00c205365'));
  other.writeBigUInt64LE(40n, 16);
  const properties = Buffer.alloc(104);
  properties.set(guid('a1dcab8c47a9cf118ee400c00c205365'));
  properties.writeBigUInt64LE(104n, 16);
  properties.writeBigUInt64LE(BigInt(playMs + prerollMs) * 10_000n, 64);
  properties.writeBigUInt64LE(BigInt(prerollMs), 80);
  properties.writeUInt32LE(flags, 88);
  const head = Buffer.alloc(30);
  head.set(guid('3026b2758e66cf11a6d900aa0062ce6c'));
  head.writeBigUInt64LE(BigInt(30 + 40 + 104), 16);
  head.writeUInt32LE(2, 24);
  return Buffer.concat([head, other, properties, Buffer.alloc(500)]);
}

test('an MP3 without a length header is counted frame by frame, also at a changing bitrate', async t => {
  const dir = await folder(t);
  assert.equal(await lengthOf(dir, 'constant.mp3', mp3Frames(400)), mp3Ms(400));
  const changing = mp3Frames(400, [[9, 128], [1, 32], [14, 320]]);
  assert.equal(await lengthOf(dir, 'changing.mp3', changing), mp3Ms(400));
  // Cover art in front holds bytes that look like frames; tags behind it are no sound.
  const art = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0x40, 0]), Buffer.alloc(8_192, mp3Frames(3))]);
  assert.equal(await lengthOf(dir, 'tagged.mp3', Buffer.concat([art, changing, Buffer.alloc(128, 'TAG')])), mp3Ms(400));
  // Longer than one read of the file.
  assert.equal(await lengthOf(dir, 'long.mp3', mp3Frames(6_000, [[14, 320], [9, 128]])), mp3Ms(6_000));
});

test('an MP3 is read only as far as its settings need', async t => {
  const dir = await folder(t);
  const ms = await lengthOf(dir, 'long.mp3', mp3Frames(6_000, [[14, 320], [9, 128]]), 2_000);
  assert.ok(ms >= 2_000 && ms < mp3Ms(6_000), String(ms));
});

test('a file that is not what its name says has no sure length', async t => {
  const dir = await folder(t);
  const noise = Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 7919 + (i >> 3) * 31) & 0xff));
  for (const name of ['noise.mp3', 'noise.wmv']) assert.equal(await lengthOf(dir, name, noise), undefined, name);
  // A few frames in a file of something else would read as a very short sound.
  assert.equal(await lengthOf(dir, 'mostly-noise.mp3', Buffer.concat([mp3Frames(5), noise])), undefined);
  assert.equal(await lengthOf(dir, 'empty.mp3', Buffer.alloc(0)), undefined);
});

test('a WMV\'s length is its play time without the player\'s buffering time, and is listed', async t => {
  const dir = await folder(t);
  assert.equal(await lengthOf(dir, 'clip.wmv', wmv(12_500)), 12_500);
  assert.equal(await lengthOf(dir, 'unfinished.wmv', wmv(12_500, 3_000, 1)), undefined, 'a recording never closed');
  const items = await createVmixMedia({ defaultFolder: async () => dir }).list(8099);
  assert.deepEqual(items.map(({ name, frames, fps }) => [name, frames, fps]), [['clip.wmv', 12_500, 1000], ['unfinished.wmv', undefined, undefined]]);
});

test('a fragmented MP4 has the length its fragments header gives, never its first part\'s', async t => {
  const dir = await folder(t);
  const box = (kind, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(kind, 4);
    return Buffer.concat([head, body]);
  };
  const header = Buffer.alloc(100);
  header.writeUInt32BE(1000, 12);
  header.writeUInt32BE(2_000, 16);
  await fs.writeFile(path.join(dir, 'fragmented.mp4'), box('moov', Buffer.concat([box('mvhd', header), box('mvex', Buffer.alloc(8))])));
  const all = Buffer.alloc(8);
  all.writeUInt32BE(9_000, 4);
  await fs.writeFile(path.join(dir, 'stated.mp4'), box('moov', Buffer.concat([box('mvhd', header), box('mvex', box('mehd', all))])));
  await fs.writeFile(path.join(dir, 'whole.mp4'), box('moov', Buffer.concat([box('mvhd', header), box('trak', Buffer.alloc(8))])));
  const items = await createVmixMedia({ defaultFolder: async () => dir }).list(8099);
  assert.deepEqual(items.map(item => [item.name, item.frames]), [['fragmented.mp4', undefined], ['stated.mp4', 9_000], ['whole.mp4', 2_000]]);
});

test('from the length settings need on, every length fits them, and none that they need is missed', () => {
  for (const playback of [
    { trim: { in: 3 } }, { trim: { in: 1, out: 9 }, fadeIn: 2.5 }, { fadeOut: 4, end: 'clear' }, { trim: { in: 2 }, fadeIn: 1, fadeOut: 3, end: 'clear' },
  ]) {
    const needed = lengthNeeded(playback);
    for (const ms of [needed, needed + 1, needed + 60_000]) assert.equal(lengthProblem('x', playback, ms), undefined, JSON.stringify(playback));
    assert.ok(lengthProblem('x', playback, needed - 1), JSON.stringify(playback));
  }
  for (const playback of [undefined, {}, { gain: 0.5 }, { trim: { out: 4 } }]) assert.equal(lengthNeeded(playback), 0);
});

test('a WMV or MP3 that does not fit its cue is refused before the clip on air is touched', async t => {
  const dir = await folder(t);
  await fs.writeFile(path.join(dir, 'on air.wmv'), wmv(10_000));
  await fs.writeFile(path.join(dir, 'on air.mp3'), mp3Frames(400));
  await fs.writeFile(path.join(dir, 'next.wmv'), wmv(3_000));
  await fs.writeFile(path.join(dir, 'next.mp3'), mp3Frames(100));
  const fake = await startFakeVmix({ durations: { 'next.mp3': 2_612, 'next.wmv': 3_000 } });
  const adapter = createVmixAdapter({ port: fake.port, media: createVmixMedia({ defaultFolder: async () => dir }) });
  t.after(async () => { adapter.close(); await fake.stop(); });
  for (const [player, type] of [['clips', 'wmv'], ['audio', 'mp3']]) {
    const take = (name, playback) => adapter.act({ adapter: 'vmix', port: fake.port },
      { verb: 'take', slot: { adapter: 'vmix', player }, item: { kind: 'media', name: name + '.' + type }, playback });
    assert.equal((await take('on air')).ok, true);
    // The other player's fade may still be running.
    const input = fake.inputs.find(row => row.title === 'NoaCG ' + (player === 'clips' ? 'Clips' : 'Audio')).key;
    const sent = () => fake.functions.filter(fn => fn.params.Input === input).map(fn => fn.name);
    const before = sent();
    const refused = await take('next', { trim: { in: 4 } });
    assert.equal(refused.error?.detail, 'The trim in point is at or past the end of next.' + type + '. Nothing changed in vMix.');
    assert.deepEqual(sent(), before);
    assert.equal((await take('next', { trim: { in: 2 }, fadeIn: 0.5 })).ok, true);
  }
});
