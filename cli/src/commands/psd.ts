// `noacg psd <file.psd> --out <dir>` - a Photoshop file as a layered SVG, for `noacg scaffold --svg`.
//
// The file comes from anyone. It is read in a browser context of its own, by a worker in the page
// (src/assets/psd), so a file that breaks the page breaks nothing else, and it gets there by its path.
// Beside the SVG go the finished picture Photoshop stored and a report: each layer editable, a picture
// or not kept, and whether the graphic made of the SVG looks like that picture.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type PsdComparison, type PsdConverted, type PsdShot, type PsdStructure } from '../bridgeClient.js';
import { mustBeInside } from '../folderGuard.js';
import { EXIT_OK, flagBool, flagString, refuseBareFlags, refuseStray, UsageError, type Out, type ParsedArgs } from '../output.js';
import { shoot } from '../screenshot.js';
import { isEmptyDir } from '../workspace.js';

/** An agent's program ends a call after 60 s; a person at a terminal can wait longer. */
export const PSD_PATIENCE_MS = { agent: 45_000, terminal: 120_000 };
const MOST_BYTES = 200 * 1024 * 1024;
/** One answer of the page. */
const PART = 6 * 1024 * 1024;

export interface PsdReport extends Omit<PsdConverted, 'svg' | 'pictureBytes'> {
  file: string;
  counts: Record<'editable' | 'picture' | 'not kept', number>;
  comparison: PsdComparison;
}
export interface PsdResult {
  dir: string;
  files: string[];
  report: PsdReport;
}

async function checkFile(file: string): Promise<string> {
  await mustBeInside(file);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new UsageError(`${file}: no such file.`);
  if (stat.size > MOST_BYTES) throw new UsageError(`${file} is ${Math.ceil(stat.size / 1024 / 1024)} MB; the limit is 200 MB. Make it smaller in Photoshop first.`);
  const handle = await fs.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    if (bytesRead < 4 || buffer.toString('latin1') !== '8BPS') throw new UsageError(`${file} is not a Photoshop file (PSD or PSB).`);
  } finally {
    await handle.close();
  }
  return path.resolve(file);
}

/** Open the file in a page of its own and close that page whatever happens, also when it dies. */
async function withFile<T>(file: string, patienceMs: number, work: (bridge: BridgeClient, page: Awaited<ReturnType<BridgeClient['psd']>>, left: () => number) => Promise<T>): Promise<T> {
  const until = Date.now() + patienceMs;
  const left = () => Math.max(1_000, until - Date.now());
  const bridge = await BridgeClient.connect({ timeoutMs: Math.min(30_000, patienceMs) });
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`This Photoshop file was not read within ${Math.round(patienceMs / 1000)} s. Merge layers or make it smaller in Photoshop${patienceMs < PSD_PATIENCE_MS.terminal ? `, or run \`noacg psd\` in a terminal, which waits ${PSD_PATIENCE_MS.terminal / 1000} s` : ''}.`)), left());
    });
    const died = new Promise<never>((_, reject) => bridge.page.once('crash', () => reject(new Error('This Photoshop file is too much for this computer: the page that read it ran out of memory. Merge layers or make it smaller in Photoshop.'))));
    return await Promise.race([died, late, bridge.psd(file).then((page) => work(bridge, page, left))]);
  } finally {
    clearTimeout(timer);
    await bridge.close().catch(() => undefined);
  }
}

export async function listPsd(file: string, patienceMs = PSD_PATIENCE_MS.terminal): Promise<PsdStructure> {
  return withFile(await checkFile(file), patienceMs, (_, page, left) => page.structure(left()));
}

/** Where the artwork's own corners are in the settled frame. */
function drawingBox(size: { width: number; height: number }) {
  const svgs = Array.from(document.querySelectorAll('svg')).filter((s) => s.viewBox.baseVal && !s.parentElement?.closest('svg'));
  const area = (s: SVGSVGElement) => { const r = s.getBoundingClientRect(); return r.width * r.height; };
  const m = svgs.sort((a, b) => area(b) - area(a))[0]?.getScreenCTM();
  return m && { x: m.e, y: m.f, width: m.a * size.width, height: m.d * size.height };
}

export async function convertPsd(file: string, dir: string, opts: { artboard?: string; patienceMs?: number } = {}): Promise<PsdResult> {
  const source = await checkFile(file);
  await mustBeInside(dir);
  if (!(await isEmptyDir(dir))) throw new UsageError(`${dir} is not empty. Name a new folder.`);

  const made = await withFile(source, opts.patienceMs ?? PSD_PATIENCE_MS.terminal, async (bridge, page, left) => {
    const { svg, pictureBytes, ...read } = await page.convert(opts.artboard, left());
    const parts: Buffer[] = [];
    for (let at = 0; at < pictureBytes; at += PART) parts.push(Buffer.from(await page.picturePart(at, at + PART), 'base64'));

    // The graphic is judged, not the SVG: the importer has its own say. Twice: as it is drawn, with
    // nothing running, and as it settles on air, where panels follow their texts.
    // In the corner of a frame that holds all of it: centred it could stand on half a pixel, and the
    // importer makes a wide drawing fit but lets a tall one run over.
    const resolution = { width: 1920, height: Math.max(1080, Math.ceil(read.height * Math.min(1, 1920 / read.width))) };
    const { template } = await bridge.scaffold({ svg, fileName: 'artwork.svg', style: { resolution } });
    const corner = '.imported-design { left: 0; top: 0; right: auto; bottom: auto; transform: none; }';
    const played = await bridge.compose({ ...template, css: `${template.css}\n${corner}\n` }, 'onair');
    const drawn = await bridge.compose({ ...template, js: '', css: `${template.css}\n${corner}\n.imported-design { opacity: 1; }\n` }, 'onair');
    const frame = async (html: string, background: string): Promise<PsdShot> => {
      let box: PsdShot['box'] | null | undefined;
      const png = await shoot(bridge.bench, bridge.origin, html, undefined, { ...resolution, background, atRest: async (p) => { box = await p.evaluate(drawingBox, { width: read.width, height: read.height }); } });
      if (!box) throw new Error('The graphic made of this Photoshop file shows no drawing.');
      return { png: Buffer.from(png).toString('base64'), box };
    };
    const [black, white, blackPlayed, whitePlayed] = await Promise.all([frame(drawn, '#000'), frame(drawn, '#fff'), frame(played, '#000'), frame(played, '#fff')]);
    const as = await page.compare({ black, white });
    const settled = await page.compare({ black: blackPlayed, white: whitePlayed });
    const comparison: PsdComparison = { ...as, moves: settled.layers.map((l) => l.name).filter((name) => !as.layers.some((l) => l.name === name)), ...(settled.share === undefined ? {} : { settledShare: settled.share }) };
    return { svg, picture: pictureBytes ? Buffer.concat(parts) : null, read, comparison };
  });

  const counts = { editable: 0, picture: 0, 'not kept': 0 };
  for (const layer of made.read.layers) counts[layer.state] += 1;
  const report: PsdReport = { file: path.basename(source), ...made.read, counts, comparison: made.comparison };
  // Written only now, and under a new name each, so that a file that fails leaves nothing behind.
  await mustBeInside(dir);
  await fs.mkdir(dir, { recursive: true });
  const files: Array<[string, string | Buffer]> = [['artwork.svg', made.svg], ...(made.picture ? [['picture.png', made.picture] as [string, Buffer]] : []), ['report.json', `${JSON.stringify(report, null, 2)}\n`]];
  const written: string[] = [];
  try {
    for (const [name, content] of files) {
      const target = path.join(dir, name);
      await mustBeInside(target);
      await fs.writeFile(target, content, { flag: 'wx' }).finally(() => written.push(target));
    }
  } catch (error) {
    // A disk that is full: the folder was empty, and is again.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') for (const target of written) {
      // The folder may have become a link to somewhere else since.
      if (await mustBeInside(target).then(() => true, () => false)) await fs.rm(target, { force: true });
    }
    throw error;
  }
  return { dir: path.resolve(dir), files: files.map(([name]) => name), report };
}

/** Words from the file, which anybody made: on one line, and short. */
const plain = (text: string, most = 80) => { const all = [...text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim()]; return all.length > most ? `${all.slice(0, most).join('')}…` : all.join(''); };
/** The first ones by name, the others by number. */
const some = (names: string[], most = 8) => names.slice(0, most).map((n) => `"${plain(n)}"`).join(', ') + (names.length > most ? ` and ${names.length - most} more` : '');
const percent = (share: number) => (share < 0.001 ? 'under 0.1%' : `${(share * 100).toFixed(1)}%`);

export function describePsd({ dir, files, report }: PsdResult, next = 'noacg scaffold --svg'): string {
  const { counts, comparison: c } = report;
  const missing = report.typefaces.filter((t) => !t.carried);
  const noted = report.layers.filter((l) => l.notes.length);
  return [
    `${report.file}${report.artboard ? `, artboard "${plain(report.artboard)}"` : ''}: ${report.width} x ${report.height}. Layers: ${counts.editable} editable, ${counts.picture} as pictures, ${counts['not kept']} not kept.`,
    `In ${dir}: ${files.join(', ')}`,
    '',
    c.result === 'agrees'
      ? `The graphic looks like Photoshop's picture${c.standIn.length ? ', apart from the texts in another typeface' : ''} (${percent(c.share ?? 0)} of the pixels are clearly different; small differences of colour are not counted).`
      : c.result === 'differs'
        ? `The graphic DIFFERS from Photoshop's picture: ${percent(c.share ?? 0)} of the pixels${c.layers.length ? `, most in ${c.layers.slice(0, 5).map((l) => `"${plain(l.name)}" (${percent(l.share)})`).join(', ')}` : ''}. Compare with picture.png, or use picture.png as one picture instead.`
        : 'The graphic was NOT compared with a finished picture.',
    ...(!c.moves?.length && c.result === 'agrees' && (c.settledShare ?? 0) > 0.01 ? [`On air ${percent(c.settledShare ?? 0)} of the pixels stand differently, because it arranges itself by its texts. Look at a screenshot of the graphic.`] : []),
    ...(c.moves?.length ? [`On air it arranges itself by its texts, so these stand differently than in Photoshop: ${some(c.moves)}. Look at a screenshot of the graphic.`] : []),
    ...c.notes,
    ...(c.unchecked.length ? [`Not checked, because hidden, covered or under a text in a stand-in typeface: ${some(c.unchecked)}.`] : []),
    ...(missing.length ? [`Typefaces NoaCG does not carry, drawn in a stand-in: ${missing.map((t) => `"${plain(t.name)}" (${some(t.layers)})`).join('; ')}.`] : []),
    ...(noted.length ? ['', 'Layers that are not as in Photoshop:', ...noted.map((l) => `- "${plain([...l.path, l.name].join(' / '))}": ${l.state === 'not kept' ? 'not kept: ' : ''}${plain(l.notes.join('; '), 400)}`)] : []),
    '',
    `Next: ${next} ${path.join(dir, 'artwork.svg')} into a new folder. Rename layers in the SVG first if the fields need better names.`,
  ].join('\n');
}

export function describeStructure(file: string, s: PsdStructure): string {
  return `${path.basename(file)}: ${s.width} x ${s.height}, ${s.mode}, ${s.bits} bit, ${s.layers} layers.${s.artboards.length ? ` Artboards: ${s.artboards.map((a) => `"${plain(a)}"`).join(', ')}.` : ''}`;
}

export async function runPsd(args: ParsedArgs, out: Out): Promise<number> {
  refuseBareFlags(args, ['out', 'artboard']);
  const [verb, file, ...stray] = args._;
  if (!file) throw new UsageError('Usage: noacg psd <file.psd> --out <new dir> [--artboard "<name>"], or --list');
  refuseStray(verb, stray, 'one Photoshop file', 'noacg psd "./My design.psd" --out ./my-design');
  if (flagBool(args, 'list', false)) {
    const structure = await listPsd(file);
    out.result({ ok: true, ...structure });
    out.say(describeStructure(file, structure));
    return EXIT_OK;
  }
  const dir = flagString(args, 'out');
  if (!dir) throw new UsageError('psd needs --out <dir> (a new directory).');
  const result = await convertPsd(file, dir, { artboard: flagString(args, 'artboard') });
  out.result({ ok: true, dir: result.dir, files: result.files, ...result.report });
  out.say(describePsd(result));
  return EXIT_OK;
}
