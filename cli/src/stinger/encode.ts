// ProRes 4444 and WebM, for edit programs and small files. Both need an encoder, so they need
// FFmpeg; every mixer in ./mixers.ts takes what is written without it.

import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { UsageError } from '../output.js';

const run = promisify(execFile);

const ENCODERS = {
  // yuva444p10le keeps the alpha; the colour is said in the file as well as used, or a player guesses.
  prores: ['prores_ks', ['-profile:v', '4444', '-vendor', 'apl0', '-alpha_bits', '16', '-pix_fmt', 'yuva444p10le', '-c:a', 'pcm_s16le']],
  webm: ['libvpx-vp9', ['-crf', '18', '-b:v', '0', '-auto-alt-ref', '0', '-row-mt', '1', '-pix_fmt', 'yuva420p', '-c:a', 'libopus', '-b:a', '192k']],
} as const;

/** The FFmpeg to use, when it can write this format. Asked before anything is drawn. */
export async function findFfmpeg(format: keyof typeof ENCODERS, given: string | undefined): Promise<string> {
  const program = given ? path.resolve(given) : 'ffmpeg';
  const encoder = ENCODERS[format][0];
  const { stdout } = await run(program, ['-hide_banner', '-encoders'], { maxBuffer: 4e6 }).catch(() => {
    throw new UsageError(given
      ? `--ffmpeg: ${program} does not run.`
      : `--format ${format} needs FFmpeg, which is not on this computer's path. Install it, or name it with --ffmpeg <file>. The mixers named with --for need none.`);
  });
  if (!stdout.split(/\s+/).includes(encoder)) throw new UsageError(`This FFmpeg cannot write ${format}: it was built without ${encoder}.`);
  return program;
}

/** `movie` is the PNG movie of ./movie.ts, sound included. `use` gets the file, which goes away after it. */
export async function encode(ffmpeg: string, format: keyof typeof ENCODERS, movie: Buffer, use: (made: string) => void): Promise<void> {
  const own = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-stinger-'));
  try {
    const source = path.join(own, 'stinger.mov');
    const made = path.join(own, format === 'webm' ? 'made.webm' : 'made.mov');
    await fs.writeFile(source, movie);
    const [encoder, how] = ENCODERS[format];
    await run(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', source,
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
      '-c:v', encoder, ...how,
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      made,
    ], { maxBuffer: 4e6 });
    use(made);
  } finally {
    await fs.rm(own, { recursive: true, force: true });
  }
}
