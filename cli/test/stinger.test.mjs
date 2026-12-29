// `noacg stinger`: a movie that shows the cut is worse than none, so what is tested is that every
// kind of gap is refused, and that the file holds the frames and the sound it was given.
//
// The last test draws a real graphic through a NoaCG bridge (NOACG_URL) and skips without one.
// Run `npm run build` first - this imports the built `dist/`.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promises as fs, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflateSync, inflateSync } from 'node:zlib';
import { test } from 'node:test';

import { readFrame, readPixels, third } from '../dist/stinger/alpha.js';
import { frameMs, frameRate, judge, videoFormat } from '../dist/stinger/judge.js';
import { MIXERS } from '../dist/stinger/mixers.js';
import { movie, readWav, soundFits, writeWav } from '../dist/stinger/movie.js';
import { replaceFiles } from '../dist/stinger/place.js';
import { tga } from '../dist/stinger/tga.js';

const exec = promisify(execFile);
const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const url = process.env.NOACG_URL?.replace(/\/+$/, '');
const up = url ? await fetch(`${url}/bridge`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false) : false;
const skip = up ? false : `no NoaCG bridge at NOACG_URL=${url ?? '(unset)'} - start a dev server and set NOACG_URL`;

const W = 15;
const H = 9;

/** A PNG whose rows go through all five filters in turn, as a browser's do. */
function png(pixel, channels = 4) {
  const at = (x, y, c) => (x < 0 || y < 0 ? 0 : pixel(x, y)[c]);
  const rows = [];
  for (let y = 0; y < H; y++) {
    const filter = y % 5;
    const row = [filter];
    for (let x = 0; x < W; x++) {
      for (let c = 0; c < channels; c++) {
        const [a, b, d] = [at(x - 1, y, c), at(x, y - 1, c), at(x - 1, y - 1, c)];
        const p = a + b - d;
        const [pa, pb, pd] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - d)];
        const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pd ? a : pb <= pd ? b : d][filter];
        row.push((at(x, y, c) - guess) & 255);
      }
    }
    rows.push(...row);
  }
  const chunk = (type, data) => {
    const b = Buffer.alloc(data.length + 12);
    b.writeUInt32BE(data.length);
    b.write(type, 4, 'latin1');
    data.copy(b, 8);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const alphaOf = (alpha) => readFrame(png((x, y) => [10 * x, 20 * y, 90, alpha(x, y)])).alpha;

test('a frame is read pixel by pixel: one see-through pixel inside is a hole, one on the edge is not', () => {
  assert.equal(alphaOf(() => 0).clear, true);
  assert.equal(alphaOf((x, y) => (x === 7 && y === 4 ? 2 : 0)).clear, false);
  assert.equal(alphaOf(() => 255).covered, true);
  assert.equal(alphaOf((x, y) => (x === 0 && y === 3 ? 90 : 255)).covered, true);
  const holed = alphaOf((x, y) => (x === 9 && y === 6 ? 250 : 255));
  assert.equal(holed.covered, false);
  assert.deepEqual(holed.hole, { x: 9, y: 6, width: 1, height: 1 });
  assert.equal(alphaOf(() => 240).weakest, 240 / 255);
});

test('a frame the browser returns without alpha gets a full one, with its colours unchanged', () => {
  const colour = (x, y) => [15 * x, 25 * y, (x * y) & 255];
  const plain = readFrame(png(colour, 3));
  assert.equal(plain.alpha.covered, true);
  assert.deepEqual(plain.png[25], 6, 'the frame still has no alpha channel');
  // The same picture written with alpha from the start has the very same rows.
  const direct = png((x, y) => [...colour(x, y), 255]);
  const rows = (b) => { const at = b.indexOf('IDAT'); return b.subarray(at + 4, at + 4 + b.readUInt32BE(at - 4)); };
  assert.deepEqual(inflateSync(rows(plain.png)), inflateSync(rows(direct)));
});

const clear = { clear: true, covered: false, opaque: 0, weakest: 0, hole: null };
const part = { clear: false, covered: false, opaque: 0.5, weakest: 0, hole: null };
const full = { clear: false, covered: true, opaque: 1, weakest: 1, hole: null };
const run = (...parts) => parts.flatMap(([frame, n]) => Array(n).fill(frame));
const moving = (frames) => frames.map(() => false);
const fifty = frameRate('50');

test('the cut stands in the middle of the cover, or a quarter of a second into a long one', () => {
  const frames = run([clear, 1], [part, 9], [full, 20], [part, 9], [clear, 1]);
  const v = judge(frames, moving(frames), fifty, true);
  assert.deepEqual(v.errors, []);
  assert.deepEqual([v.cover, v.cut], [{ start: 10, end: 29 }, 19]);
  const cutOf = (n, rate) => { const f = run([clear, 1], [full, n], [part, 5], [clear, 1]); return judge(f, moving(f), rate, true).cut; };
  assert.equal(cutOf(5, fifty), 3);
  assert.equal(cutOf(60, fifty), 13);
  assert.equal(cutOf(60, frameRate('25')), 7);
});

test('whatever would show the cut is refused, with no cut frame', () => {
  const refused = (frames, ended, words) => {
    const v = judge(frames, moving(frames), fifty, ended);
    assert.equal(v.cut, null);
    assert.match(v.errors.join('\n'), words);
  };
  refused(run([part, 5], [full, 20], [part, 5], [clear, 1]), true, /first frame already draws/);
  refused(run([clear, 1], [part, 5], [full, 4], [part, 5], [clear, 1]), true, /only 4 frames/);
  refused(run([clear, 1], [part, 30], [clear, 1]), true, /most is 50%/);
  refused(run([clear, 1], [{ ...part, weakest: 0.94 }, 30], [clear, 1]), true, /see-through.*94% solid/);
  refused(run([clear, 1], [{ ...part, opaque: 0.999, hole: { x: 3, y: 4, width: 2, height: 1 } }, 30], [clear, 1]), true, /x 3-4, y 4-4/);
  refused(run([clear, 1], [full, 30]), false, /clears by itself/);
  refused(run([clear, 30]), false, /Nothing is drawn/);
});

test('a cover that stops moving is said', () => {
  const frames = run([clear, 1], [part, 9], [full, 30], [part, 9], [clear, 1]);
  assert.match(judge(frames, frames.map((_, i) => i > 15 && i < 32), fifty, true).notes.join('\n'), /Nothing moves from frame 15 .* to frame 31/);
  assert.deepEqual(judge(frames, frames.map((_, i) => i > 15 && i < 22), fifty, true).notes, []);
});

test('frame times do not drift at 59.94', () => {
  assert.equal(frameMs(frameRate('59.94'), 60000), 1001000);
});

test('a rate is taken as other programs write it, and never rounded to a neighbour', () => {
  for (const same of ['23.976', '24000/1001']) assert.deepEqual(frameRate(same), { name: '23.98', num: 24000, den: 1001 });
  assert.deepEqual(frameRate('60000/1001'), frameRate('59.94'));
  assert.equal(videoFormat('1080p23.976').rate.name, '23.98');
  for (const wrong of ['55', '29.98', '30.0', '59.9', '', 'constructor']) assert.equal(frameRate(wrong), null, wrong);
});

/** The boxes of a QuickTime file, by path. */
function boxes(file, from = 0, to = file.length, at = '', found = {}) {
  for (let p = from; p < to; ) {
    const size = file.readUInt32BE(p);
    const name = `${at}/${file.toString('latin1', p + 4, p + 8)}`;
    (found[name] ??= []).push(file.subarray(p + 8, p + size));
    if (/(moov|trak|mdia|minf|stbl)$/.test(name)) boxes(file, p + 8, p + size, name, found);
    p += size;
  }
  return found;
}

test('the movie holds every frame and every sample where its tables say', () => {
  const frames = [Buffer.from('one'), Buffer.from('second'), Buffer.from('3')];
  const samples = Buffer.from(Array.from({ length: 4 * 2500 }, (_, i) => i & 255));
  const file = movie(frames, { width: 1920, height: 1080 }, fifty, { channels: 2, rate: 48000, samples });
  const found = boxes(file);
  const stbl = '/moov/trak/mdia/minf/stbl';
  const [pictures, sounds] = found[`${stbl}/stco`].map((b) => Array.from({ length: b.readUInt32BE(4) }, (_, i) => b.readUInt32BE(8 + i * 4)));
  assert.deepEqual(pictures.map((o, i) => file.toString('latin1', o, o + frames[i].length)), ['one', 'second', '3']);
  const chunks = found[`${stbl}/stsc`][1];
  const heard = sounds.map((o, i) => file.subarray(o, o + 4 * chunks.readUInt32BE(8 + i * 12 + 4)));
  assert.deepEqual(Buffer.concat(heard), samples);
  assert.equal(found['/moov/trak'].length, 2);
  assert.equal(boxes(movie(frames, { width: 1920, height: 1080 }, fifty, null))['/moov/trak'].length, 1);
});

test('the movie says its rate as the exact fraction, and keeps every sample of the sound', () => {
  for (const [name, num, den] of [['23.98', 24000, 1001], ['25', 25, 1], ['29.97', 30000, 1001], ['50', 50, 1], ['59.94', 60000, 1001]]) {
    for (const hz of [44100, 48000]) {
      const frames = Array.from({ length: 100 }, () => Buffer.from('x'));
      const total = Math.floor((100 * den * hz) / num);
      const found = boxes(movie(frames, { width: 1920, height: 1080 }, frameRate(name), { channels: 1, rate: hz, samples: Buffer.alloc(total * 2) }));
      const [picture, sound] = found['/moov/trak/mdia/mdhd'].map((b) => [b.readUInt32BE(12), b.readUInt32BE(16)]);
      assert.deepEqual(picture, [num, 100 * den], name);
      assert.deepEqual(sound, [hz, total], name);
      const times = found['/moov/trak/mdia/minf/stbl/stts'][0];
      assert.deepEqual([times.readUInt32BE(4), times.readUInt32BE(8), times.readUInt32BE(12)], [1, 100, den], name);
    }
  }
});

const wav = (kind, channels, bits, data, hz = 48000) => {
  const b = Buffer.alloc(44 + data.length);
  b.write('RIFF', 0, 'latin1');
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(kind, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(hz, 24);
  b.writeUInt16LE(bits, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(data.length, 40);
  data.copy(b, 44);
  return b;
};

test('a WAV is read, and one a player could get wrong is refused in words', () => {
  assert.deepEqual(readWav(wav(1, 2, 16, Buffer.alloc(8, 5))), { channels: 2, rate: 48000, samples: Buffer.alloc(8, 5) });
  assert.throws(() => readWav(wav(1, 2, 24, Buffer.alloc(12))), /24-bit.*16-bit PCM WAV/);
  assert.throws(() => readWav(wav(1, 2, 16, Buffer.alloc(8), 96000)), /96000 samples a second.*48000 or 44100/);
  assert.throws(() => readWav(wav(1, 2, 16, Buffer.alloc(0))), /no sound/);
  assert.throws(() => readWav(Buffer.from('ID3 not a wav at all')), /not a WAV/);
});

test('the WAV beside the pictures holds the sound it was given', () => {
  const sound = { channels: 2, rate: 48000, samples: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) };
  assert.deepEqual(readWav(writeWav(sound)), sound);
});

test('a TARGA holds every pixel, bottom row first, with colours over black where the mixer wants them', () => {
  const pixel = (x, y) => [15 * x, 25 * y, (x * y) & 255, (x * 17 + y) & 255];
  const frame = png(pixel);
  const rgba = readPixels(frame).rgba;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.deepEqual([...rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)], pixel(x, y));
  for (const over of [false, true]) {
    const file = tga(frame, over);
    assert.deepEqual([file[2], file.readUInt16LE(12), file.readUInt16LE(14), file[16], file[17]], [2, W, H, 32, 8]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const at = 18 + ((H - 1 - y) * W + x) * 4;
        const [r, g, b, a] = pixel(x, y);
        const c = (v) => (over ? Math.round((v * a) / 255) : v);
        assert.deepEqual([...file.subarray(at, at + 4)], [c(b), c(g), c(r), a]);
      }
    }
  }
});

test('a frame made smaller keeps a full cover full, and an edge its colour', () => {
  const small = readPixels(third(png((x) => (x < 7 ? [200, 100, 50, 255] : [0, 0, 0, 0]))));
  assert.deepEqual([small.width, small.height], [5, 3]);
  assert.deepEqual([...small.rgba.subarray(4, 12)], [200, 100, 50, 255, 200, 100, 50, 85]);
});

test('an interlaced mixer gets whole frames at half its field rate', () => {
  assert.deepEqual(videoFormat('1080i50'), { height: 1080, rate: frameRate('25'), interlaced: true });
  assert.deepEqual(videoFormat('1080i59.94'), { height: 1080, rate: frameRate('29.97'), interlaced: true });
  assert.deepEqual(videoFormat('2160p50'), { height: 2160, rate: fifty, interlaced: false });
  for (const wrong of ['1080', '1080p55', '720i50', '1080i25', '1080x50']) assert.equal(videoFormat(wrong), null, wrong);
});

test('every mixer that plays a stinger says how to set it up, and one that cannot says why', () => {
  for (const [id, m] of Object.entries(MIXERS)) {
    if (m.refuse) continue;
    const words = m.setup({ frames: 92, cut: 23, clip: 'x', rate: fifty, video: null });
    if (id !== 'obs') assert.match(words, /23/, id);
    if (m.most) assert.match(words, /Clip Duration 92, Trigger Point 23, Mix Rate 1/, id);
  }
});

// Measured by playing numbered movies in OBS 32.2.2 and CasparCG 2.5.1 (scripts/stinger-proof).
test('the cut is said as each program counts it', () => {
  const said = (id, cut, wanted) => { const video = videoFormat(wanted); return MIXERS[id].setup({ frames: 92, cut, clip: 'x', rate: video.rate, video }); };
  assert.match(said('obs', 60, '1080p50'), /Type "Time", Transition Point 1260 ms/);
  assert.match(said('obs', 27, '1080p59.94'), /59\.94 frames .* Transition Point 501 ms/);
  assert.match(said('casparcg', 30, '1080p59.94'), /a 1080p5994 channel.*LOADBG 1-10 "NEXT CLIP" STING empty 30 "x", then PLAY 1-10/);
  assert.match(said('casparcg', 30, '1080p23.98'), /a 1080p2398 channel/);
  assert.match(said('casparcg', 30, '1080i50'), /a 1080i5000 channel.*empty 60 /);
  assert.match(said('casparcg', 30, '1080i59.94'), /a 1080i5994 channel.*empty 60 /);
});

test('a sound of exactly the length fits, one sample more does not', () => {
  const rate = frameRate('59.94');
  const samples = Math.ceil((110 * 1001 * 48000) / 60000);
  const sound = (n) => ({ channels: 2, rate: 48000, samples: Buffer.alloc(n * 4) });
  assert.equal(soundFits(sound(samples), 110, rate), true);
  assert.equal(soundFits(sound(samples + 1), 110, rate), false);
});

async function tree(dir) {
  const found = {};
  for (const entry of (await fs.readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile())) {
    const file = path.join(entry.parentPath, entry.name);
    found[path.relative(dir, file).replaceAll('\\', '/')] = await fs.readFile(file, 'utf8');
  }
  return found;
}

const put = (words) => (to) => writeFileSync(to, words);

test('an earlier stinger stays whole until the new one is', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-place-'));
  try {
    const folder = path.join(dir, 'sting');
    const sound = path.join(dir, 'sting-sound.wav');
    await fs.mkdir(folder);
    const old = [1, 2, 3].map((n) => path.join(folder, `sting_00${n}.png`));
    for (const file of [...old, sound]) await fs.writeFile(file, 'old');
    const before = await tree(dir);
    const arriving = [{ to: old[0], put: put('new') }, { to: old[1], put: put('new') }, { to: sound, put: put('new') }];
    const asItWas = /is as it was, and the new one is not written/;
    // The disk is full halfway.
    const full = { to: old[2], put: (to) => { writeFileSync(to, 'ne'); throw new Error('ENOSPC'); } };
    assert.throws(() => replaceFiles([...arriving, full], old, folder), /is as it was, and the new one is not written: ENOSPC\.$/);
    assert.deepEqual(await tree(dir), before);
    // The last one cannot get to its place, when all the others are there.
    const last = path.join(folder, 'sting_004.png');
    assert.throws(() => replaceFiles([...arriving, { to: last, put: (to) => { writeFileSync(to, 'new'); mkdirSync(last); } }], old, folder), asItWas);
    await fs.rmdir(last);
    assert.deepEqual(await tree(dir), before);
    assert.throws(() => replaceFiles([{ to: path.join(dir, 'no', 'x.mov'), put: put('new') }], [], 'x.mov'), /x\.mov is not written/);

    // The computer went off while they changed places. Nothing is touched, and the person hears which files those are.
    await fs.rename(old[0], `${old[0]}.noacg-old`);
    await fs.writeFile(`${old[1]}.noacg-new`, 'new');
    const cut = await tree(dir);
    assert.throws(() => replaceFiles(arriving, old, folder), /was cut off, .*sting_001\.png\.noacg-old/);
    assert.deepEqual(await tree(dir), cut);
    // It went off after that, or one could not be removed: the one there is whole, and the rest is waste.
    await fs.rm(`${old[1]}.noacg-new`);
    await fs.writeFile(old[0], 'old');
    assert.throws(() => replaceFiles([...arriving, full], old, folder), asItWas);
    assert.deepEqual(await tree(dir), before);
    // A folder is nobody's to replace.
    assert.throws(() => replaceFiles([{ to: folder, put: put('new') }], [], folder), /sting is a folder/);
    assert.deepEqual(await tree(dir), before);

    replaceFiles(arriving, old, folder);
    assert.deepEqual(await tree(dir), { 'sting/sting_001.png': 'new', 'sting/sting_002.png': 'new', 'sting-sound.wav': 'new' });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a stinger goes through a link, and not over a file that is locked', { skip: process.platform === 'win32' ? 'links need a right there' : false }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-link-'));
  try {
    const [real, link] = [path.join(dir, 'real.mov'), path.join(dir, 'link.mov')];
    await fs.writeFile(real, 'old');
    await fs.chmod(real, 0o664);
    await fs.symlink(real, link);
    replaceFiles([{ to: link, put: put('new') }], [], link);
    assert.ok((await fs.lstat(link)).isSymbolicLink());
    assert.deepEqual([await fs.readFile(real, 'utf8'), (await fs.stat(real)).mode & 0o777], ['new', 0o664]);
    // Its file is away under the other name, and the way there goes through two links.
    const second = path.join(dir, 'second.mov');
    await fs.symlink(link, second);
    await fs.rename(real, `${real}.noacg-old`);
    await fs.writeFile(`${real}.noacg-new`, 'newer');
    assert.throws(() => replaceFiles([{ to: second, put: put('newer') }], [], second), /was cut off, .*real\.mov\.noacg-old/);
    assert.throws(() => replaceFiles([{ to: link, put: put('newer') }], [], link), /was cut off, .*real\.mov\.noacg-old/);
    // Without the new one beside it, it is still the only one there is.
    await fs.rm(`${real}.noacg-new`);
    assert.throws(() => replaceFiles([{ to: real, put: put('newer') }], [], real), /was cut off, .*real\.mov\.noacg-old/);
    await fs.rename(`${real}.noacg-old`, real);
    await fs.symlink(path.join(dir, 'no', 'x.mov'), path.join(dir, 'away.mov'));
    assert.throws(() => replaceFiles([{ to: path.join(dir, 'away.mov'), put: put('new') }], [], 'x'), /away\.mov is a link to .*, and that folder is not there/);
    // Pictures in a linked folder: the same ones by two names.
    const folders = ['pictures', 'to-pictures'].map((name) => path.join(dir, name));
    await fs.mkdir(folders[0]);
    await fs.symlink(folders[0], folders[1]);
    for (const words of ['old', 'new']) replaceFiles([1, 2].map((n) => ({ to: path.join(folders[1], `s_00${n}.png`), put: put(words) })), words === 'old' ? [] : [1, 2].map((n) => path.join(folders[1], `s_00${n}.png`)), folders[1]);
    assert.deepEqual(await tree(folders[0]), { 's_001.png': 'new', 's_002.png': 'new' });
    await fs.chmod(real, 0o444);
    // The administrator may write to every file.
    if (process.getuid() === 0) return;
    assert.throws(() => replaceFiles([{ to: real, put: put('newer') }], [], real), /real\.mov is open in another program, or may not be changed/);
    assert.equal(await fs.readFile(real, 'utf8'), 'new');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Ctrl-C while the files change places leaves the new stinger whole', { skip: process.platform === 'win32' ? 'no signal can be sent there' : false }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-stop-'));
  try {
    const old = Array.from({ length: 20 }, (_, i) => path.join(dir, `s_${100 + i}.png`));
    for (const file of old) await fs.writeFile(file, 'old');
    const program = `import fs from 'node:fs'; import { replaceFiles } from ${JSON.stringify(new URL('../dist/stinger/place.js', import.meta.url).href)};
      const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      replaceFiles(${JSON.stringify(old)}.map((to, i) => ({ to, put: (file) => { if (i === 1) fs.writeSync(1, 'halfway'); wait(20); fs.writeFileSync(file, 'new'); } })), [], 's');`;
    const running = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((resolve) => { running.once('exit', resolve); });
    await new Promise((resolve) => { running.stdout.once('data', resolve); });
    running.kill('SIGINT');
    await ended;
    const files = await tree(dir);
    assert.deepEqual([Object.keys(files).length, new Set(Object.values(files))], [20, new Set(['new'])]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// Only Windows holds a file that is open. Node opens one so that it can be moved, a mixer does not.
test('a stinger that a mixer has open stays whole, and the message says what to close', { skip: process.platform === 'win32' ? false : 'Windows only' }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-open-'));
  const held = [];
  const hold = (file) => new Promise((resolve, reject) => {
    const program = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'ReadWrite'); 'open'; [Console]::In.ReadLine()`]);
    held.push(program);
    program.stdout.once('data', resolve);
    program.once('exit', () => reject(new Error('the file was not opened')));
  });
  try {
    const [folder, movieFile] = [path.join(dir, 'sting'), path.join(dir, 'sting.mov')];
    await fs.mkdir(folder);
    const old = [1, 2, 3].map((n) => path.join(folder, `sting_00${n}.png`));
    for (const file of [...old, movieFile]) await fs.writeFile(file, 'old');
    const before = await tree(dir);
    await hold(old[1]);
    await hold(movieFile);
    assert.throws(() => replaceFiles([{ to: old[0], put: put('new') }], old, folder), /is as it was.*sting_002\.png is open in another program.*Close it in the mixer/);
    assert.throws(() => replaceFiles([{ to: movieFile, put: put('new') }], [], movieFile), /is as it was.*sting\.mov is open in another program.*Close it in the mixer/);
    assert.deepEqual(await tree(dir), before);
  } finally {
    await Promise.all(held.map((program) => new Promise((done) => { program.once('exit', done); program.stdin.end('\n'); if (program.exitCode !== null) done(); })));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function stinger(...args) {
  return exec(process.execPath, [cli, 'stinger', ...args], { env: process.env }).then((r) => ({ code: 0, ...r }), (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
}

test('silence is a choice, never a default', async () => {
  const r = await stinger('./g', '--out', 'x.mov');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--sound <file\.wav>, or --silent/);
});

test('what the mixer cannot take is refused before anything is drawn', async () => {
  const said = async (words, ...args) => {
    const r = await stinger('./g', '--silent', ...args);
    assert.equal(r.code, 2, r.stderr);
    assert.match(r.stderr, words);
  };
  await said(/ATEM Production Studio 4K.*still pictures only/, '--for', 'atem-ps4k', '--video', '1080p25', '--out', 'x');
  await said(/give --video/, '--for', 'atem-1me-ps4k', '--out', 'x');
  await said(/does not run at 2160p50/, '--for', 'atem-tvs-hd8', '--video', '2160p50', '--out', 'x');
  await said(/folder of their own/, '--for', 'vmix', '--out', 'x.mov');
  await said(/--for is one of obs, casparcg/, '--for', 'atem', '--out', 'x.mov');
  await said(/does not run/, '--format', 'webm', '--ffmpeg', './no-such-ffmpeg', '--out', 'x.webm');
});

test('a see-through cover is refused and writes no movie; the same design made solid is written', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-stinger-'));
  try {
    const pkg = path.join(dir, 'pkg');
    const out = path.join(dir, 'out', 'sting.mov');
    await exec(process.execPath, [cli, 'scaffold', '--type', 'transition', '--design', 'tr01', '--out', pkg]);
    const cssDir = path.join(pkg, 'css');
    const css = path.join(cssDir, (await fs.readdir(cssDir)).find((f) => f.endsWith('.css')));
    // The design as it comes stands on an opaque base; without that, its panels are 94% solid.
    const solid = await fs.readFile(css, 'utf8');
    const open = solid.replace(/background-color: #[0-9a-f]{6};  \/\* opaque/g, 'background-color: transparent;  /* open');
    assert.notEqual(open, solid);
    await fs.writeFile(css, open);
    const gap = await stinger(pkg, '--out', out, '--silent', '--fps', '25');
    assert.equal(gap.code, 1, gap.stderr);
    assert.match(gap.stdout, /see-through/);
    await assert.rejects(fs.stat(out));
    await fs.writeFile(css, solid);
    // A value goes into the file for good, so one that would not show stops it.
    assert.match((await stinger(pkg, '--out', out, '--silent', '--data', 'label=GOAL')).stderr, /no field label in this graphic\. Its fields: f0/);
    const made = await stinger(pkg, '--out', out, '--silent', '--fps', '25', '--json');
    assert.equal(made.code, 0, made.stdout + made.stderr);
    const json = JSON.parse(made.stdout);
    assert.ok(json.cutFrame - json.cover.start >= 2 && json.cover.end - json.cutFrame >= 2);
    assert.deepEqual([json.rate, json.setup.length], ['25/1', 2]);
    assert.doesNotMatch(json.notes.join(), /no rate was given/);
    assert.doesNotMatch(json.notes.join(), /Nobody has tried/);
    const file = await fs.readFile(out);
    assert.equal(boxes(file)['/moov/trak/mdia/minf/stbl/stco'][0].readUInt32BE(4), json.frames);
    await fs.stat(json.picture);

    // The same stinger as pictures for an ATEM; a longer one written there before leaves nothing.
    const folder = path.join(dir, 'out', 'atem');
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'atem_900.tga'), 'old');
    const whoosh = path.join(dir, 'w.wav');
    await fs.writeFile(whoosh, wav(1, 2, 16, Buffer.alloc(4800, 7)));
    // The folder is looked at before anything is drawn or removed.
    const atem = ['--for', 'atem-1me-ps4k', '--video', '720p25', '--out', folder, '--sound', whoosh, '--json'];
    await fs.writeFile(path.join(folder, 'notes.txt'), 'mine');
    assert.match((await stinger(pkg, ...atem)).stderr, /holds other files \(notes\.txt\)/);
    assert.equal(await fs.readFile(path.join(folder, 'atem_900.tga'), 'utf8'), 'old');
    await fs.rename(path.join(folder, 'notes.txt'), path.join(folder, '.DS_Store'));
    // What a computer that went off halfway left there goes too, and a folder in the way is nobody's to delete.
    await fs.writeFile(path.join(folder, 'atem_002.tga.noacg-new'), 'half');
    await fs.writeFile(path.join(folder, 'atem_800.tga.noacg-old'), 'old');
    assert.match((await stinger(pkg, ...atem)).stderr, /was cut off, .*atem_800\.tga\.noacg-old/);
    await fs.rm(path.join(folder, 'atem_002.tga.noacg-new'));
    await fs.mkdir(`${folder}-sound.wav`);
    assert.match((await stinger(pkg, ...atem)).stderr, /atem-sound\.wav is a folder/);
    await fs.rmdir(`${folder}-sound.wav`);
    const pictures = JSON.parse((await stinger(pkg, ...atem)).stdout);
    const files = (await fs.readdir(folder)).filter((f) => f !== '.DS_Store').sort();
    assert.deepEqual([files.length, files[0]], [pictures.frames, 'atem_001.tga']);
    assert.equal((await fs.stat(path.join(folder, files[0]))).size, 18 + 1280 * 720 * 4);
    assert.equal(readWav(await fs.readFile(pictures.soundFile)).samples.length, 4800);
    assert.equal(pictures.cutFrame, json.cutFrame);
    assert.match(pictures.notes.join(), /Nobody has tried this on a real ATEM 1 M\/E Production Studio 4K/);
    assert.deepEqual((await fs.readdir(path.dirname(folder))).filter((f) => f.includes('.noacg')), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
