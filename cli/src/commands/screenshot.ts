// `noacg screenshot` - one frame of the graphic: off, on air, or the stress frame (every text
// doubled, every number widened), or explicit data; after a sequence of operator events
// (`--event`, repeatable), at a chosen time after the last of them (`--at`); transparent, or over
// a background (`--background`).

import path from 'node:path';
import { BridgeClient } from '../bridgeClient.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagList, flagString, refuseBareFlags, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';
import { describePresses, describeSequence, missingPictures, parseDuration, resolveBackground, safe, shoot, shootEvents, shootPresses, stillData, TERMINAL_ARGS } from '../screenshot.js';
import { promises as fs } from 'node:fs';
import { compareWith, describeAgainst, readPicture } from '../against.js';
import { describePanel, shootPanel } from '../panelShot.js';
import { markFramesDir, readPackageInput } from '../workspace.js';

/** The folders of a package that hold what the graphic is made of. */
const SOURCE_DIRS = ['css', 'js', 'images', 'fonts'];

export function dataFromFlags(args: ParsedArgs): Record<string, string> | null {
  const pairs = flagList(args, 'data');
  if (!pairs.length) return null;
  const data: Record<string, string> = {};
  for (const kv of pairs) {
    const eq = kv.indexOf('=');
    if (eq <= 0) throw new UsageError(`--data expects key=value, got "${kv}".`);
    data[kv.slice(0, eq).trim()] = kv.slice(eq + 1);
  }
  return data;
}

export async function runScreenshot(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const outPath = flagString(args, 'out');
  const state = (flagString(args, 'state') ?? 'onair') as 'off' | 'onair' | 'stress';
  // A bare --event would otherwise be dropped, leaving a plain still where a state was asked for.
  refuseBareFlags(args, ['out', 'state', 'data', 'event', 'at', 'background', 'screenshots', 'against']);
  const eventFlags = flagList(args, 'event');
  const atFlag = flagString(args, 'at');
  if (!input) throw new UsageError('screenshot needs a package directory or .zip.');
  refuseStrayArgs(args, 1, 'noacg screenshot "./My graphic" --out "C:\\My Shots\\frame.png"');
  const pressesDir = flagString(args, 'screenshots');
  if (pressesDir) {
    if (!eventFlags.length) throw new UsageError('--screenshots <dir> on screenshot is a frame per press, so it needs --event.');
    if (outPath || atFlag !== undefined) throw new UsageError('--screenshots <dir> writes a frame per press; --out and --at are for one frame. Put --event wait:2s where time should pass.');
  } else if (!outPath) throw new UsageError('screenshot needs --out <file.png>, or --screenshots <dir> for a frame after every --event.');
  if (!['off', 'onair', 'stress'].includes(state)) throw new UsageError('--state is off, onair or stress.');
  const panel = flagBool(args, 'panel', false);
  if (panel && (pressesDir || atFlag !== undefined || flagString(args, 'background'))) throw new UsageError('--panel is one picture of the control panel: it goes with --out, --state, --data and --event only.');
  const sequence = eventFlags.length > 0 || atFlag !== undefined;
  if (sequence && state === 'off' && !panel) throw new UsageError('--event and --at start from a Take, so they go with --state onair or stress (or --data), not off.');
  const atMs = atFlag !== undefined ? parseDuration(atFlag, '--at') : undefined;
  const backgroundFlag = flagString(args, 'background');
  const background = await resolveBackground(backgroundFlag);
  const againstFlag = flagString(args, 'against');
  if (againstFlag && (panel || sequence || background || state === 'off')) throw new UsageError('--against compares the frame on air with a picture: it goes with --out, --state and --data only.');
  const against = againstFlag ? await readPicture(againstFlag) : null;
  if (pressesDir) return pressEach(input, path.resolve(pressesDir), { state: state === 'stress' ? 'stress' : 'onair', values: dataFromFlags(args), events: eventFlags, background }, out);
  const file = path.resolve(outPath as string);
  // A frame written into a folder of its own inside the package marks that folder, exactly as
  // `validate --screenshots` does. One written straight into the package folder, or in among
  // its sources, cannot be told from an image the graphic uses, so that is said instead.
  let insidePackage = false;
  if ((await fs.stat(path.resolve(input)).catch(() => null))?.isDirectory()) {
    const rel = path.relative(path.resolve(input), path.dirname(file));
    const inside = !rel.startsWith('..') && !path.isAbsolute(rel);
    if (inside && rel && !SOURCE_DIRS.includes(rel.split(path.sep)[0])) await markFramesDir(path.dirname(file), input);
    else insidePackage = inside;
  }
  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) throw new UsageError('screenshot takes a NoaCG/SPX package; for a third-party OGraf package use `noacg validate --screenshots`.');
    const template = pkg.imported.template;
    const data = dataFromFlags(args);
    const size = { width: template.resolution.width, height: template.resolution.height };
    const ground = background ? `over ${backgroundFlag}` : 'transparent';
    const label = data ? (state === 'stress' ? 'stress, with your data over it' : 'custom data') : state;
    const result = { ok: true, file, state: data && state !== 'stress' ? 'data' : state, background: backgroundFlag ?? 'transparent' };

    const pictures = missingPictures(template, data ?? {}, eventFlags);
    for (const line of pictures) out.log(`noacg: ${line}`);

    if (panel) {
      const shot = await shootPanel(bridge, template, { state, values: data, events: eventFlags }, file);
      out.result({ ok: true, file, panel: true, state, events: shot.ran, greyed: shot.greyed, numbers: shot.numbers, notes: [...pictures, ...shot.notes] });
      out.say(`Wrote ${file} (the control panel, ${shot.ran.length ? `after ${shot.ran.join(' > ')}` : 'before the first Take'}).`);
      for (const line of describePanel(shot)) out.say(line);
    } else if (!sequence) {
      const html = await bridge.compose(template, await stillData(bridge, template, state, data));
      if (against) {
        const { result: compared, image } = await compareWith(await shoot(bridge.bench, bridge.origin, html, undefined, size), against);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, image);
        out.result({ ...result, against: compared, ...(pictures.length ? { notes: pictures } : {}) });
        out.say(`Wrote ${file} (the picture above, the graphic below).`);
        for (const line of describeAgainst(compared)) out.say(line);
      } else {
        await shoot(bridge.bench, bridge.origin, html, file, { ...size, background });
        out.result({ ...result, ...(pictures.length ? { notes: pictures } : {}) });
        out.say(`Wrote ${file} (${label}, ${size.width}x${size.height}, ${ground}).`);
      }
    } else {
      const shot = await shootEvents(bridge, template, { background, state: state === 'stress' ? 'stress' : 'onair', values: data, events: eventFlags, atMs, args: TERMINAL_ARGS }, file);
      out.result({ ...result, events: shot.ran, atMs: shot.atMs, machine: shot.machine, notes: [...pictures, ...shot.notes] });
      out.say(`Wrote ${file} (${label}, ${shot.ran.join(' > ')}, then ${shot.atMs} ms; ${size.width}x${size.height}, ${ground}).`);
      for (const line of describeSequence(shot)) out.say(line);
    }
    if (insidePackage) out.say('Note: that file is inside the package, so the next validate or save packs it as one of the graphic\'s images. Write frames to a folder of their own (shots/) or outside the package.');
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}

/** `--event ... --screenshots <dir>`: press everything in order from one Take, a full frame after
 *  each, the same frames side by side in `presses.jpg`, and what each press did. */
async function pressEach(
  input: string,
  dir: string,
  opts: { state: 'onair' | 'stress'; values: Record<string, string> | null; events: string[]; background: string | null },
  out: Out,
): Promise<number> {
  if ((await fs.stat(path.resolve(input)).catch(() => null))?.isDirectory()) {
    // Marked folders are left out of the package, so one the graphic needs is never marked.
    const rel = path.relative(path.resolve(input), dir);
    if (!rel || SOURCE_DIRS.includes(rel.split(path.sep)[0])) throw new UsageError(`--screenshots ${dir}: that folder is part of the graphic. Name one of its own, such as ./presses.`);
    await markFramesDir(dir, input);
  }
  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) throw new UsageError('screenshot takes a NoaCG/SPX package; for a third-party OGraf package use `noacg validate --screenshots`.');
    const pictures = missingPictures(pkg.imported.template, opts.values ?? {}, opts.events);
    for (const line of pictures) out.log(`noacg: ${line}`);
    const shot = await shootPresses(bridge, pkg.imported.template, { ...opts, args: TERMINAL_ARGS });
    await fs.mkdir(dir, { recursive: true });
    await removeLastRun(dir);
    const files: string[] = [];
    const write = async (name: string, bytes: Uint8Array | string) => {
      files.push(name);
      await fs.writeFile(path.join(dir, name), bytes);
      return path.join(dir, name);
    };
    const presses = [];
    for (const [i, { image, ...press }] of shot.presses.entries()) {
      // A field update is named by its field: the value can be a paragraph.
      const stem = safe(press.op.split('=')[0], 'press').slice(0, 60);
      presses.push({ ...press, file: await write(`${String(i + 1).padStart(2, '0')}-${stem}.png`, image) });
    }
    const sheets: string[] = [];
    for (const [i, sheet] of shot.sheets.entries()) sheets.push(await write(i ? `presses-${i + 1}.jpg` : 'presses.jpg', sheet));
    await fs.writeFile(path.join(dir, RUN_FILE), `${JSON.stringify({ files }, null, 2)}\n`);
    out.result({ ok: !shot.notRun.length, sheets, presses, notTested: shot.notRun, ...(shot.stopped ? { stopped: shot.stopped } : {}), notAsked: shot.notAsked, ...(pictures.length || shot.warnings.length ? { notes: [...pictures, ...shot.warnings] } : {}) });
    out.say(`Side by side: ${sheets.join(', ')}. Each frame in full size: ${dir}`);
    for (const line of describePresses(shot, 'Press them in another run; each run starts from a new Take.')) out.say(line);
    return shot.notRun.length ? EXIT_FINDINGS : EXIT_OK;
  } finally {
    await bridge.close();
  }
}

/** What a run wrote, so the next one into the same folder removes exactly that and leaves no frame
 *  of an older graphic among the new ones. */
const RUN_FILE = 'presses.json';

async function removeLastRun(dir: string): Promise<void> {
  const last = await fs.readFile(path.join(dir, RUN_FILE), 'utf8').then((t) => JSON.parse(t) as { files?: unknown }).catch(() => null);
  if (!Array.isArray(last?.files)) return;
  for (const name of last.files) if (typeof name === 'string' && /^(\d+-[a-z0-9-]+\.png|presses(-\d+)?\.jpg)$/.test(name)) await fs.rm(path.join(dir, name), { force: true });
}
