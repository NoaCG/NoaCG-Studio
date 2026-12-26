// `noacg stinger` - a transition graphic as the movie a switcher plays over a cut.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient } from '../bridgeClient.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagString, refuseBareFlags, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';
import { composeStrip, missingPictures } from '../screenshot.js';
import { drawStinger } from '../stinger/draw.js';
import { frameMs, frameRate, judge, RATE_NAMES } from '../stinger/judge.js';
import { movie, readWav, soundMs, type Sound } from '../stinger/movie.js';
import { readPackageInput } from '../workspace.js';
import { dataFromFlags } from './screenshot.js';

export async function runStinger(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const example = 'noacg stinger "./My stinger" --out "./My stinger.mov" --sound ./whoosh.wav';
  refuseBareFlags(args, ['out', 'fps', 'sound', 'data']);
  if (!input) throw new UsageError(`stinger needs a package directory or .zip: ${example}`);
  refuseStrayArgs(args, 1, example);
  const outPath = flagString(args, 'out');
  if (!outPath || path.extname(outPath).toLowerCase() !== '.mov') throw new UsageError(`stinger needs --out <file.mov>: ${example}`);
  const rate = frameRate(flagString(args, 'fps') ?? '50');
  if (!rate) throw new UsageError(`--fps is one of ${RATE_NAMES.join(', ')}: the frame rate of the show.`);
  const soundPath = flagString(args, 'sound');
  const silent = flagBool(args, 'silent', false);
  if (Boolean(soundPath) === silent) throw new UsageError('A stinger is heard as well as seen: give --sound <file.wav>, or --silent when it is meant to have none.');
  const sound = soundPath ? await loadSound(soundPath) : null;

  const file = path.resolve(outPath);
  if ((await fs.stat(path.resolve(input)).catch(() => null))?.isDirectory()) {
    const rel = path.relative(path.resolve(input), file);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new UsageError('Write the movie outside the graphic\'s folder, or the next validate packs it as part of the graphic.');
  }
  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) throw new UsageError('stinger takes a NoaCG/SPX package.');
    const template = pkg.imported.template;
    const data = dataFromFlags(args);
    const size = { width: template.resolution.width, height: template.resolution.height };
    out.log(`noacg: drawing "${template.name}" at ${rate.name} frames a second, one frame at a time`);
    const drawn = await drawStinger(bridge, template, rate, data, (n) => {
      if (n % 50 === 0) out.log(`noacg: ${n} frames drawn`);
    });
    const verdict = judge(drawn.alpha, drawn.same, rate, drawn.ended);
    const { cover, cut, frames } = verdict;
    const errors = [...drawn.threw, ...verdict.errors];
    const notes = [...missingPictures(template, data ?? {}), ...verdict.notes];
    const lengthMs = frameMs(rate, frames);
    if (sound && soundMs(sound) > lengthMs + 1) errors.push(`The sound is ${Math.round(soundMs(sound))} ms and the stinger ${lengthMs} ms: the switcher would cut it off. Shorten the sound.`);

    // Refused or not, the moments are what shows why.
    const picture = file.replace(/\.mov$/i, '.jpg');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const moments = momentsOf(frames, cover, cut);
    await fs.writeFile(picture, await composeStrip(moments.map((n) => ({ atMs: frameMs(rate, n), image: drawn.pictures[n] })), size));

    if (errors.length || cut === null || !cover) {
      out.result({ ok: false, errors, notes, picture, frames, fps: rate.name });
      out.say('Not a stinger yet, so no movie was written:');
      for (const line of [...errors, ...notes]) out.say(`- ${line}`);
      out.say(`Its moments: ${picture}`);
      return EXIT_FINDINGS;
    }
    const bytesOut = movie(drawn.pictures, size, rate, sound);
    await fs.writeFile(file, bytesOut);
    const cutMs = frameMs(rate, cut);
    out.result({ ok: true, file, picture, ...size, fps: rate.name, frames, lengthMs, cutFrame: cut, cutMs, cover: { start: cover.start, end: cover.end }, sound: Boolean(sound), bytes: bytesOut.length, notes });
    out.say(`Wrote ${file} (${size.width}x${size.height}, ${rate.name} fps, ${frames} frames, ${(lengthMs / 1000).toFixed(2)} s, ${(bytesOut.length / 1e6).toFixed(1)} MB, ${sound ? 'with sound' : 'silent'}).`);
    out.say(`Cut on frame ${cut} (${cutMs} ms). The picture is fully covered from frame ${cover.start} to ${cover.end}.`);
    for (const line of notes) out.say(`- ${line}`);
    out.say(`Its moments: ${picture}`);
    out.say(`OBS: Scene Transitions, +, Stinger. Pick the file, Transition Point Type "Frame", Transition Point ${cut}.`);
    const clip = path.basename(file).replace(/\.mov$/i, '');
    // A plain PLAY counts to the cut before the file is open, so CasparCG 2.5.1 cuts some frames early.
    out.say(`CasparCG, on a channel at ${rate.name} frames a second: put the file in its media folder. Load it a second ahead, then play: LOADBG 1-10 "NEXT CLIP" STING empty ${cut} "${clip}", then PLAY 1-10`);
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}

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
