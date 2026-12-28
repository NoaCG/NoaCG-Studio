// A transition graphic as the movie that OBS or CasparCG plays over a cut. The work is `noacg stinger`:
// it finds the frame to cut on, refuses when the cut would show, and says how to set the program up.
// Each program counts to the cut in its own way, so what the window shows is the command's own line,
// never a number worked out here.
import fs from 'node:fs/promises';
import path from 'node:path';
import { inWords } from './check.mjs';
import { answerOf } from './studio.mjs';

export const PROGRAMS = { obs: 'OBS', casparcg: 'CasparCG' };
/** Frames a second, as `noacg stinger` takes them. */
const RATES = ['23.98', '24', '25', '29.97', '30', '50', '59.94', '60'];
/** Fields a second. OBS has no interlaced picture of its own. */
const INTERLACED = ['50i', '59.94i', '60i'];

/** Whether a graphic is made to hide a cut, by what `noacg validate` wrote about it.
 *  @returns {Promise<{ rate: string } | null>} the frame rate it was made for */
export async function transitionIn(folder) {
  const names = await fs.readdir(folder).catch(() => []);
  const manifest = names.find((name) => name.endsWith('.ograf.json'));
  try {
    const about = JSON.parse(await fs.readFile(path.join(folder, manifest ?? '.ograf.json'), 'utf8'));
    if (about.v_noacg?.type !== 'transition') return null;
    const rate = String(about.renderRequirements?.[0]?.frameRate?.ideal);
    return { rate: RATES.includes(rate) ? rate : '50' };
  } catch { return null; }
}

/** The WAV that lies with a graphic, which is the sound its agent made for it. With several, the newest.
 *  @returns {Promise<string | null>} the file */
export async function soundIn(folder) {
  const all = await fs.readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const wavs = await Promise.all(all.filter((one) => one.isFile() && /\.wav$/i.test(one.name)).map(async (one) => {
    const file = path.join(one.parentPath, one.name);
    return { file, at: (await fs.stat(file).catch(() => null))?.mtimeMs ?? 0 };
  }));
  return wavs.sort((a, b) => b.at - a.at)[0]?.file ?? null;
}

/** What the show can run at. */
export const ratesFor = (program, { width, height }) => (program === 'casparcg' && width === 1920 && height === 1080 ? [...RATES, ...INTERLACED] : RATES);

/** The size CasparCG's channel has, where it is one that the command knows. */
const channel = ({ width, height }, rate) => (width * 9 === height * 16 && [720, 1080, 2160].includes(height)
  ? `${height}${rate.endsWith('i') ? 'i' : 'p'}${rate.replace('i', '')}`
  : null);

/** The command's own words, without what only a terminal needs: where a file lies, and the name of an option. */
function refusal({ errors, error }, sound) {
  // Another sound is the person's to choose. The rest is in the graphic.
  if (errors?.length) return { ...(errors.some((one) => !one.startsWith('The sound is ')) && { repair: true }), errors };
  const said = error || 'The movie could not be made.';
  if (sound && said.startsWith('--sound')) return { errors: [said.includes(': no file at') ? `“${path.basename(sound)}” is not there any more. Choose it again.` : said.replace(/^--sound .*?\.wav: /i, '').split('\n')[0]] };
  if (/ in the package's images\/ folder/.test(said)) return { repair: true, errors: said.split('\n') };
  return { errors: [inWords(said).split('\n')[0]] };
}

/**
 * @param {object} what
 * @param {string} what.folder the graphic, in a copy
 * @param {string} what.beside a folder beside that copy, which goes away after this
 * @param {string} what.file where the person wants the movie
 * @param {{ width: number, height: number }} what.size of the graphic
 * @param {'obs' | 'casparcg'} what.program
 * @param {string} what.rate one of `ratesFor`
 * @param {string | null} [what.sound] a WAV file. Without one the stinger is silent
 * @param {object} [what.data] the values on the picture
 * @param {{ onFrames?: (drawn: number) => void, signal?: AbortSignal, answer?: typeof answerOf }} [how]
 * @returns {Promise<{ ok: true, setup: string[], notes: string[] } | { ok: false, stopped?: true, repair?: true, errors: string[] }>}
 *   `repair`: the graphic has to change first, and the errors say how
 */
export async function makeStinger({ folder, beside, file, size, program, rate, sound = null, data = {} }, { onFrames, signal, answer = answerOf } = {}) {
  if (!Object.hasOwn(PROGRAMS, program) || !ratesFor(program, size).includes(rate)) throw new Error('Choose the program and its frame rate.');
  const video = program === 'casparcg' && channel(size, rate);
  // The command also leaves a picture beside the movie. The person asked for one file.
  const out = path.join(await fs.mkdtemp(path.join(beside, 'stinger-')), path.basename(file));
  const told = await answer([
    'stinger', folder, '--for', program, ...(video ? ['--video', video] : ['--fps', rate]), ...(sound ? ['--sound', sound] : ['--silent']),
    ...Object.entries(data).flatMap(([field, value]) => ['--data', `${field}=${value}`]), '--out', out,
  ], { signal, onLine: (line) => { const [, drawn] = /(\d+) frames drawn/.exec(line) ?? []; if (drawn) onFrames?.(Number(drawn)); } });
  if (signal?.aborted) return { ok: false, stopped: true, errors: [] };
  if (!told.ok) return { ok: false, ...refusal(told, sound) };
  // Whole or not at all: an earlier stinger of this name can be in use.
  const part = `${file}.part`;
  try {
    await fs.copyFile(out, part);
    await fs.rename(part, file);
  } catch (error) {
    await fs.rm(part, { force: true }).catch(() => {});
    if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
    return { ok: false, errors: [`“${path.basename(file)}” cannot be written there. If ${PROGRAMS[program]} has an earlier one open, choose another name.`] };
  }
  return { ok: true, setup: told.setup, notes: told.notes };
}
