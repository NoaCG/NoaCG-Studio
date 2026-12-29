// `noacg stinger` - a transition graphic as the movie or pictures a switcher plays over a cut.

import { copyFileSync, promises as fs, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BridgeClient } from '../bridgeClient.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagString, refuseBareFlags, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';
import { composeStrip, missingPictures } from '../screenshot.js';
import { drawStinger } from '../stinger/draw.js';
import { encode, findFfmpeg } from '../stinger/encode.js';
import { frameMs, frameRate, judge, RATE_NAMES, videoFormat } from '../stinger/judge.js';
import { MIXERS, type Mixer, type StingerFormat } from '../stinger/mixers.js';
import { movie, readWav, soundFits, soundMs, writeWav, type Sound } from '../stinger/movie.js';
import { namesFor, replaceFiles, type Arriving } from '../stinger/place.js';
import { tga } from '../stinger/tga.js';
import { readPackageInput } from '../workspace.js';
import { dataFromFlags } from './screenshot.js';

const FORMATS: StingerFormat[] = ['mov', 'png', 'tga', 'prores', 'webm'];

export async function runStinger(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const example = 'noacg stinger "./My stinger" --for obs --video 1080p50 --out "./My stinger.mov" --sound ./whoosh.wav';
  refuseBareFlags(args, ['out', 'for', 'format', 'video', 'fps', 'sound', 'data', 'ffmpeg']);
  if (!input) throw new UsageError(`stinger needs a package directory or .zip: ${example}`);
  refuseStrayArgs(args, 1, example);

  const [wantedMixer, wantedFormat] = [flagString(args, 'for'), flagString(args, 'format')];
  if (wantedMixer && wantedFormat) throw new UsageError('Give --for, the mixer, or --format, the kind of file. The mixer decides the kind.');
  if (wantedMixer && !Object.hasOwn(MIXERS, wantedMixer)) throw new UsageError(`--for is one of ${Object.keys(MIXERS).join(', ')}. For another mixer, give --format ${FORMATS.join(', ')}, whichever its manual names.`);
  if (wantedFormat && !FORMATS.includes(wantedFormat as StingerFormat)) throw new UsageError(`--format is one of ${FORMATS.join(', ')}.`);
  const mixer: Mixer | null = wantedFormat ? null : MIXERS[wantedMixer ?? 'obs'];
  if (mixer?.refuse) throw new UsageError(`${mixer.name}: ${mixer.refuse} Play the graphic over the mixer's picture instead, and cut under it while it covers.`);
  const format = mixer?.format ?? (wantedFormat as StingerFormat);
  const sequence = format === 'png' || format === 'tga';

  const [videoName, fpsName] = [flagString(args, 'video'), flagString(args, 'fps')];
  if (videoName && fpsName) throw new UsageError('Give --video or --fps, not both.');
  const video = videoName ? videoFormat(videoName) : null;
  if (videoName && !video) throw new UsageError('--video is what the mixer runs at, as its settings write it: 1080p50, 1080i50, 720p59.94, 2160p25.');
  if (mixer?.most && !video) throw new UsageError(`${mixer.name} takes pictures only at the size it runs at: give --video, for example 1080p50 or 1080i50.`);
  const rate = video?.rate ?? frameRate(fpsName ?? '50');
  if (!rate) throw new UsageError(`--fps is one of ${RATE_NAMES.join(', ')}: the frame rate of the show.`);
  if (mixer?.most && !mixer.most[video!.height]) throw new UsageError(`${mixer.name} does not run at ${videoName}.`);

  const outPath = flagString(args, 'out');
  const extension = { mov: '.mov', prores: '.mov', webm: '.webm', png: '', tga: '' }[format];
  const given = path.extname(outPath ?? '').toLowerCase();
  if (!outPath || (sequence ? ['.mov', '.webm', '.png', '.tga'].includes(given) : given !== extension)) {
    throw new UsageError(sequence ? 'The pictures go in a folder of their own: give --out <folder>.' : `stinger needs --out <file${extension}>: ${example}`);
  }
  const soundPath = flagString(args, 'sound');
  const silent = flagBool(args, 'silent', false);
  if (Boolean(soundPath) === silent) throw new UsageError('A stinger is heard as well as seen: give --sound <file.wav>, or --silent when it is meant to have none.');
  const sound = soundPath ? await loadSound(soundPath) : null;
  const ffmpeg = format === 'prores' || format === 'webm' ? await findFfmpeg(format, flagString(args, 'ffmpeg')) : null;

  const file = path.resolve(outPath);
  if ((await fs.stat(path.resolve(input)).catch(() => null))?.isDirectory()) {
    const rel = path.relative(path.resolve(input), file);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new UsageError('Write the stinger outside the graphic\'s folder, or the next validate packs it as part of the graphic.');
  }
  if (sequence) {
    namesFor([...await earlierPictures(file, path.basename(file)), ...(sound ? [soundBeside(file)] : [])], file);
    if (sound && (await fs.stat(soundBeside(file)).catch(() => null))?.isDirectory()) throw new UsageError(`${soundBeside(file)} is a folder, and the sound goes in a file of that name.`);
  } else namesFor([file], file);
  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) throw new UsageError('stinger takes a NoaCG/SPX package.');
    const template = pkg.imported.template;
    // The values are drawn into the file, so one that would not show is refused and not only said.
    const given = dataFromFlags(args) ?? {};
    const defaults = await bridge.stateData(template, 'onair');
    const unknown = Object.keys(given).filter((key) => !(key in defaults));
    if (unknown.length) throw new UsageError(`--data: no field ${unknown.join(', ')} in this graphic. Its fields: ${Object.keys(defaults).join(', ')}.`);
    const data = { ...defaults, ...given };
    const missing = missingPictures(template, data);
    if (missing.length) throw new UsageError(missing.join('\n'));
    const own = template.resolution;
    const scale = video ? video.height / own.height : 1;
    const size = { width: Math.round(own.width * scale), height: Math.round(own.height * scale) };
    if (video && size.width * 9 !== size.height * 16) throw new UsageError(`The graphic is ${own.width}x${own.height}, which is not the shape of ${videoName}.`);
    out.log(`noacg: drawing "${template.name}" at ${size.width}x${size.height}, ${rate.name} frames a second, one frame at a time`);
    const drawn = await drawStinger(bridge, template, rate, data, scale, (n) => {
      if (n % 50 === 0) out.log(`noacg: ${n} frames drawn`);
    });
    const verdict = judge(drawn.alpha, drawn.same, rate, drawn.ended);
    const { cover, cut, frames } = verdict;
    const errors = [...drawn.threw, ...verdict.errors];
    const notes = verdict.notes;
    if (!videoName && !fpsName) notes.unshift(`Drawn at ${rate.name} frames a second, because no rate was given. If the show runs at another, give --fps.`);
    const lengthMs = frameMs(rate, frames);
    if (sound && !soundFits(sound, frames, rate)) errors.push(`The sound is ${Math.round(soundMs(sound))} ms and the stinger ${lengthMs} ms: the switcher would cut it off. Shorten the sound.`);

    const most = mixer?.most?.[size.height];
    if (most && frames > most) errors.push(`${mixer!.name} holds ${most} frames of this size in a clip, and the stinger has ${frames}. Make it shorter.`);
    else if (most && mixer!.shared && frames > most / mixer!.shared) notes.push(`Its ${mixer!.shared} clips share one memory of ${most} frames. Give this clip ${frames} or more in ATEM Software Control's media pool settings.`);

    // Refused or not, the moments are what shows why.
    const name = path.basename(file).replace(/\.(mov|webm)$/i, '');
    const stem = path.join(path.dirname(file), name);
    const picture = `${stem}-moments.jpg`;
    await fs.mkdir(path.dirname(file), { recursive: true });
    const moments = momentsOf(frames, cover, cut);
    await fs.writeFile(picture, await composeStrip(moments.map((n) => ({ atMs: frameMs(rate, n), image: drawn.pictures[n] })), size));

    if (errors.length || cut === null || !cover) {
      out.result({ ok: false, errors, notes, picture, frames, fps: rate.name, rate: `${rate.num}/${rate.den}` });
      out.say('Not a stinger yet, so no movie was written:');
      for (const line of [...errors, ...notes]) out.say(`- ${line}`);
      out.say(`Its moments: ${picture}`);
      return EXIT_FINDINGS;
    }
    let bytesOut = 0;
    let soundFile: string | null = null;
    if (sequence) {
      soundFile = sound ? soundBeside(file) : null;
      bytesOut = await writeSequence(file, name, drawn.pictures, format, mixer?.premultiplied ?? false, sound && soundFile ? { file: soundFile, bytes: writeWav(sound) } : null);
      if (soundFile) {
        if (mixer?.sound === 'none') notes.push(`${mixer.name} plays pictures without sound. Add ${path.basename(soundFile)} as an input of its own and start it with the stinger.`);
      }
    } else {
      const whole = movie(drawn.pictures, size, rate, sound);
      const write = (put: Arriving['put']) => replaceFiles([{ to: file, put }], [], file);
      if (ffmpeg) await encode(ffmpeg, format as 'prores' | 'webm', whole, (made) => write((to) => copyFileSync(made, to)));
      else write((to) => writeFileSync(to, whole));
      bytesOut = (await fs.stat(file)).size;
    }
    if (mixer && !mixer.tried) notes.push(`Nobody has tried this on a real ${mixer.name} yet. The files and the steps follow the maker's manual, so load it there before the day of the show.`);
    const cutMs = frameMs(rate, cut);
    // The command's own default is a movie both read.
    const setup = (wantedMixer ? [mixer!] : wantedFormat ? [] : [MIXERS.obs, MIXERS.casparcg]).map((m) => m.setup!({ frames, cut, clip: name, rate, video }));
    out.result({ ok: true, file, picture, soundFile, format, for: wantedFormat ? null : (wantedMixer ?? 'obs'), ...size, fps: rate.name, rate: `${rate.num}/${rate.den}`, frames, lengthMs, cutFrame: cut, cutMs, cover: { start: cover.start, end: cover.end }, sound: Boolean(sound), bytes: bytesOut, setup, notes });
    out.say(`Wrote ${file} (${size.width}x${size.height}, ${rate.name} fps, ${frames} frames, ${(lengthMs / 1000).toFixed(2)} s, ${(bytesOut / 1e6).toFixed(1)} MB, ${!sound ? 'silent' : soundFile ? `sound in ${soundFile}` : 'with sound'}).`);
    out.say(`Cut on frame ${cut} (${cutMs} ms). The picture is fully covered from frame ${cover.start} to ${cover.end}.`);
    for (const line of notes) out.say(`- ${line}`);
    out.say(`Its moments: ${picture}`);
    for (const line of setup) out.say(line);
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}

/** `name_001.tga` and on: numbers from 1 with an underscore, the form Ross asks for and the rest take.
 *  Pictures an earlier, longer stinger left under this name would play on after the end. */
async function writeSequence(folder: string, name: string, pictures: Buffer[], format: 'png' | 'tga', premultiplied: boolean, sound: { file: string; bytes: Buffer } | null): Promise<number> {
  await fs.mkdir(folder, { recursive: true });
  const earlier = await earlierPictures(folder, name);
  let bytes = 0;
  const arriving: Arriving[] = pictures.map((picture, i) => ({
    to: path.join(folder, `${name}_${String(i + 1).padStart(3, '0')}.${format}`),
    put: (to) => {
      const file = format === 'tga' ? tga(picture, premultiplied) : picture;
      writeFileSync(to, file);
      bytes += file.length;
    },
  }));
  // First, so that the last one to get its name is a picture, which the next stinger looks at even when silent.
  if (sound) arriving.unshift({ to: sound.file, put: (to) => writeFileSync(to, sound.bytes) });
  replaceFiles(arriving, earlier, folder);
  return bytes;
}

/** The pictures of an earlier stinger in this folder. Refuses a folder that holds anything else, but
 *  for what Windows and macOS put into one by themselves. */
async function earlierPictures(folder: string, name: string): Promise<string[]> {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e.code === 'ENOTDIR' ? new UsageError(`${folder} is a file. The pictures go in a folder of their own.`) : e;
  });
  const own = entries.filter((entry) => { const n = /_\d{3,}\.(png|tga)(\.noacg-(new|old))?$/.exec(entry.name); return n && entry.name === name + n[0] && !entry.isDirectory(); }).map((entry) => entry.name);
  const other = entries.map((entry) => entry.name).find((entry) => !own.includes(entry) && !['.DS_Store', 'Thumbs.db', 'desktop.ini'].includes(entry));
  if (other) throw new UsageError(`${folder} holds other files (${other}). The mixer takes every picture of the folder: give one of its own.`);
  return own.map((entry) => path.join(folder, entry));
}

const soundBeside = (folder: string) => `${folder}-sound.wav`;

async function loadSound(file: string): Promise<Sound> {
  const bytes = await fs.readFile(path.resolve(file)).catch(() => null);
  if (!bytes) throw new UsageError(`--sound: no file at ${path.resolve(file)}.`);
  try {
    return readWav(bytes);
  } catch (e) {
    throw new UsageError(`--sound ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Nine frames that tell the story: the way in, the cover's edges and the cut, the way out. */
function momentsOf(frames: number, cover: { start: number; end: number } | null, cut: number | null): number[] {
  const last = frames - 1;
  const between = (a: number, b: number, share: number) => Math.round(a + (b - a) * share);
  const { start, end } = cover ?? { start: between(0, last, 0.4), end: between(0, last, 0.6) };
  const wanted = [0, between(0, start, 0.4), between(0, start, 0.75), start, cut ?? between(start, end, 0.3), between(start, end, 0.6), end, between(end, last, 0.4), last];
  return [...new Set(wanted)].sort((a, b) => a - b);
}
