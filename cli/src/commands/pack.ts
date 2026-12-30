// `noacg pack` - several graphics as ONE graphics package (`noacg-pack` v1, docs/GRAPHICS_PACKS.md):
// the graphics, their playout layers and an optional prepared cue rundown - a whole production's
// worth. The ways out:
//
//   --save   send it to the user's NoaCG Home (docs/AGENT_SAVE.md §7). It waits on
//            Home → Productions with an Install button; Install creates the production and
//            opens its rundown. Works from any machine - a cloud agent included - because it
//            rides the same scoped agent key `noacg save` uses.
//   --out    write the `.noacgpack.json` file, for Home → Productions → Import a package.
//   --out    a FOLDER instead: the package the website exports for OBS and vMix, with its operator
//            page and launcher (src/export/localControl.ts). It plays on this computer with no
//            account and no internet. A `.noacgpack.json` written earlier can be the input.
//   --out    a `.zip` with --for spx: the website's SPX export, with an SPX project and its rundown.
//   --share  ALSO send it for review to Community packs (docs/AGENT_SAVE.md §8), only when the
//            user asked to share it. It needs --save, the licence written out (--license
//            cc-by-4.0), the name it is shown under (--shown-as) and --description. The shared
//            copy carries no cues. The studio's community checks and the share go before the
//            Home copy, so a refused share sends nothing and a retry adds no second Home copy.
//
// A package that is SENT is validated first, graphic by graphic, exactly as `noacg save` does
// (the static gate + the runtime bench): one graphic with an error refuses the whole package
// before a byte leaves the machine. The studio validates again when Install is pressed.
//
// Each graphic's entry carries its ITEM IDENTITY (`origin.item`, the one `noacg save` writes on the
// library record), so Install pools a graphic a save already delivered instead of saving it twice,
// and warns before installing a production the same delivery already made (docs/AGENT_SAVE.md §11).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ApiError, explainFailure, resolveKey, savePackageToHome, shareCommunityPack } from '../auth.js';
import { deliverAndConfirm, describeReceipt, type DeliveryReceipt } from '../receipt.js';
import { BridgeClient, type BridgeValidation, type SpxTemplate } from '../bridgeClient.js';
import { durationProblem } from '../cueDuration.js';
import { cliVersion, noacgUrl } from '../config.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagList, flagString, UsageError, type Out, type ParsedArgs } from '../output.js';
import { addToZip, isEmptyDir, isPackFile, packageEntries, readPackageInput, unzipTo } from '../workspace.js';
import { itemIdentity, notLoggedIn } from './save.js';
import { describeValidation } from './validate.js';
import { mustBeInside } from '../folderGuard.js';
import { handoverProblem, type Handover } from '../handover.js';
import { cuesFromSheet, readDeliveryRundown, refuseSaveOnly, type RundownCue, type RundownSheet } from '../rundown.js';
import { writeWholeFile } from '../wholeFile.js';

export interface PackOptions {
  name: string;
  description?: string;
  /** One number = the first graphic's layer, the rest counting up; several = one per graphic. */
  layers?: number[];
  rundown?: RundownCue[];
  /** The rundown as a spreadsheet for the one graphic given: a cue per row. */
  sheet?: RundownSheet;
  /** Folders and pins over the rundown by cue label (cli/src/handover.ts, show-control-surfaces AC-6). */
  folders?: Handover['folders'];
  pins?: Handover['pins'];
  /** Send the package to the user's Home. */
  save?: boolean;
  /** Also (or only) write the pack here: a `.json` file, or a folder that runs on this computer. */
  outFile?: string;
  /** `outFile` is a `.zip` for SPX instead. */
  forSpx?: boolean;
  bench?: boolean;
  houseContract?: boolean;
  /** Also send it for review to Community packs. Needs `save`; set only on the user's request. */
  share?: ShareOptions;
}

/** The one licence a community pack is shared under, as the command line writes it. */
export const SHARE_LICENSE = 'cc-by-4.0';

/** What the user gave for a share: the licence they accepted, the name the pack is shown under
 *  and its one-line description. The CLI never fills them from the account (spec D15). */
export interface ShareOptions {
  license: string;
  shownAs: string;
  description: string;
}

/** What a share asked for and what became of it. */
export type ShareOutcome =
  | { id: string; state: 'in_review'; shownAs: string; withoutCues: boolean }
  | { reason: 'checks' | 'refused' | 'bridge'; error: string; findings?: Array<{ graphic?: string; message: string }> };

/** Why a share cannot even start, or null. `names` are the arguments as the caller spells them.
 *  The lengths are the submit gate's (migration 0087), checked here so nothing is sent first. */
export function shareProblem(
  share: ShareOptions,
  save: boolean,
  packName: string,
  names = { save: '--save', name: '--name', license: `--license ${SHARE_LICENSE}`, shownAs: '--shown-as', description: '--description' },
): string | null {
  if (!save) return `Sharing needs ${names.save}: the shared pack is the one put on your Home.`;
  if (packName.trim().length > 80) return `A shared pack's ${names.name} is at most 80 characters.`;
  if (share.license.trim().toLowerCase() !== SHARE_LICENSE) {
    return `Sharing needs ${names.license}: everything on Community packs is CC BY 4.0, so anyone may use it in any show with the name it is shown under.`;
  }
  if (!share.shownAs.trim() || share.shownAs.trim().length > 60) return `Sharing needs ${names.shownAs} "<the name the pack is shown under>", at most 60 characters.`;
  if (!share.description.trim() || share.description.trim().length > 200) return `Sharing needs ${names.description} "<one line: what it is for>", at most 200 characters.`;
  return null;
}

export interface PackOutcome {
  ok: boolean;
  name: string;
  graphics: number;
  file?: string;
  /** The zip for SPX. */
  spx?: string;
  /** The folder that puts it on air from this computer, and what OBS or vMix loads from it. */
  folder?: string;
  sources?: LiveSource[];
  /** What the export would tell a person beside its success (a font licence it could not fetch). */
  notices?: string[];
  id?: string;
  url?: string;
  error?: string;
  /** For an agent reading `--json`: which refusal this was. `unverified`: the answer was lost and
   *  a readback did not find it - check with `noacg status` before sending again. */
  reason?: 'not-logged-in' | 'invalid' | 'refused' | 'not-a-noacg-package' | 'bad-rundown' | 'unverified';
  /** The delivery receipt of the Home copy (docs/AGENT_SAVE.md §9). */
  receipt?: DeliveryReceipt;
  /** Per graphic, when a sent package was refused for validation errors. */
  failures?: Array<{ input: string; validation: BridgeValidation }>;
  /** The Community packs share, when the user asked for one. */
  share?: ShareOutcome;
}

/** One browser source of a written folder. */
export interface LiveSource {
  name: string;
  layer: number;
  url: string;
  width: number;
  height: number;
}

/** The launcher's first choice of port (src/export/local-relay/relay.py). */
const LAUNCHER_PORT = 8787;

/** Whether `--out` names the pack file; anything else is a folder. */
export { isPackFile };

type Payload = { show: { name: string }; graphics: Array<{ name: string; file: string; layer: number; source: string }> };
const readPayload = async (folder: string): Promise<Payload | null> =>
  fs.readFile(path.join(folder, 'payload.json'), 'utf8').then((s) => JSON.parse(s) as Payload).catch(() => null);

/** Whether this folder's launcher is serving it now: the port it noted answers with this payload. By
 *  the name `localhost`, the only one the Windows launcher answers to (relay.ps1). */
async function launcherRuns(folder: string): Promise<boolean> {
  const read = (file: string) => fs.readFile(path.join(folder, file), 'utf8').catch(() => '');
  const port = Number(await read('relay-port.txt'));
  if (!Number.isInteger(port) || port < 1) return false;
  const served = await fetch(`http://localhost:${port}/payload.json`, { signal: AbortSignal.timeout(2000) }).then((r) => r.text()).catch(() => null);
  return served !== null && served === (await read('payload.json'));
}

/** A new folder, or the one this wrote for the same show: never anybody's other files, and never
 *  another show's, whose launcher would bring back what was on air (src/export/local-relay/). */
async function liveFolderProblem(folder: string, show: string): Promise<string | null> {
  if (await isEmptyDir(folder)) return null;
  const there = (await readPayload(folder))?.show?.name;
  if (there === show.trim()) {
    return (await launcherRuns(folder)) ? `The launcher in ${folder} is running. Take the show off air and close the launcher's window first, or give a new folder.` : null;
  }
  return there
    ? `${folder} holds the show "${there}". Give a new folder.`
    : `${folder} has other files in it. Give a new folder, or a name ending in .noacgpack.json for the package file.`;
}

type PackFile = { name: string; graphics: Array<{ resolution?: { width: number; height: number } }> };

/** The pack as the folder the website exports for OBS and vMix, and the sources it lists. Written over
 *  an earlier version of the show, it takes out the graphics the show no longer has. */
async function writeLiveFolder(pack: PackFile, folder: string, bridge: BridgeClient, inputs: readonly string[] = []): Promise<Pick<PackOutcome, 'folder' | 'sources' | 'notices'>> {
  const { zip, notices } = await bridge.overlayPackage(pack);
  const before = await readPayload(folder);
  await unzipTo(zip, folder);
  for (const file of ['start-controller.command', 'start-controller.sh']) await fs.chmod(path.join(folder, file), 0o755);
  const payload = await readPayload(folder);
  if (!payload) throw new Error(`${folder}: the folder was not written.`);
  const kept = new Set(payload.graphics.map((g) => g.file));
  const dataFiles: string[] = [];
  for (const { file } of before?.graphics ?? []) {
    const dir = /^([\w-]+)\/\1\.html$/.exec(file)?.[1];
    if (!dir || kept.has(file)) continue;
    // Its CSV files stay: somebody may be keeping them up to date.
    const old = path.join(folder, dir);
    for (const name of await fs.readdir(old).catch(() => [])) {
      if (/\.csv$/i.test(name)) dataFiles.push(`Kept ${path.join(old, name)}. No graphic follows it now: copy it beside the one that should.`);
      else await fs.rm(path.join(old, name), { recursive: true, force: true });
    }
    await fs.rmdir(old).catch(() => {});
  }
  for (const [i, g] of payload.graphics.entries()) dataFiles.push(...(await placeDataFiles(folder, g.file, inputs[i])));
  const sources = payload.graphics.map((g, i) => ({
    name: g.name,
    layer: g.layer,
    url: `http://localhost:${LAUNCHER_PORT}/${g.source}`,
    width: pack.graphics[i]?.resolution?.width ?? 1920,
    height: pack.graphics[i]?.resolution?.height ?? 1080,
  }));
  const said = [...notices, ...dataFiles];
  return { folder, sources, ...(said.length ? { notices: said } : {}) };
}

/** The names of the CSV files a page follows (src/export/dataFile.ts). */
function followedFiles(page: string): string[] {
  return [...page.matchAll(/<meta\b[^>]*\bname\s*=\s*["']noacg-data-file["'][^>]*>/gi)]
    .filter(({ index }) => page.lastIndexOf('<!--', index) <= page.lastIndexOf('-->', index)) // not in a comment
    .flatMap(({ 0: tag }) => /\bcontent\s*=\s*["']([\w-][\w.-]*\.csv)["']/i.exec(tag)?.[1] ?? []);
}

/** The CSV files a graphic follows belong beside its html in the folder.
 *  One is copied from the package it came from, never over one that is there: that is the copy
 *  somebody keeps up to date. Returns a line for each. */
async function placeDataFiles(folder: string, html: string, input?: string): Promise<string[]> {
  const lines: string[] = [];
  for (const name of followedFiles(await fs.readFile(path.join(folder, html), 'utf8'))) {
    const target = path.join(folder, path.dirname(html), name);
    const there = () => fs.access(target).then(() => true, () => false);
    if (input && !(await there())) {
      const own = (await packageEntries((await readPackageInput(input)).bytes)).get(name);
      if (own) await fs.writeFile(target, own);
    }
    lines.push((await there())
      ? `The graphic follows ${target}: save it, then press Update.`
      : `The graphic follows ${target}, which is not there yet: until it is, it shows its own text.`);
  }
  return lines;
}

/** The pack as the website's SPX export. A zip, because the rundown finds the graphics by the name of
 *  the folder in it. The CSV files the graphics follow go in beside their html. */
async function writeSpxZip(pack: PackFile, file: string, bridge: BridgeClient, inputs: readonly string[] = []): Promise<Pick<PackOutcome, 'spx' | 'notices'>> {
  const { zip, notices } = await bridge.spxPackage(pack);
  const entries = await packageEntries(zip);
  const profile = [...entries.keys()].find((name) => /^DATAROOT\/[^/]+\/profile\.json$/.test(name));
  if (!profile) throw new Error('The export for SPX has no project in it.');
  // In the order of the pack's graphics; `/<show>/<graphic>/<graphic>.html`.
  const { templates } = JSON.parse(Buffer.from(entries.get(profile)!).toString()) as { templates: Array<{ relpath: string }> };
  const added = new Map<string, Uint8Array>();
  const said = [...notices];
  for (const [i, { relpath }] of templates.entries()) {
    const html = relpath.slice(1);
    for (const name of followedFiles(Buffer.from(entries.get(html.slice(html.indexOf('/') + 1)) ?? []).toString())) {
      const target = path.posix.join(path.posix.dirname(html), name);
      const own = inputs[i] && (await packageEntries((await readPackageInput(inputs[i])).bytes)).get(name);
      if (own) added.set(target, own);
      said.push(own
        ? `The graphic follows ${target}: save it in SPX's templates folder, then press Update.`
        : `The graphic follows ${target}, which is not in the zip: until you put it there, it shows its own text.`);
    }
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeWholeFile(file, added.size ? await addToZip(zip, added) : zip);
  return { spx: file, ...(said.length ? { notices: said } : {}) };
}

/** The folder of a pack file written earlier: its rundown and layers are already in it. */
async function fromPackFile(input: string, to: { folder: string } | { spx: string }, base: PackOutcome, bridge: BridgeClient): Promise<PackOutcome> {
  const file = path.resolve(input);
  await mustBeInside(file);
  const read = JSON.parse(await fs.readFile(file, 'utf8')) as PackFile;
  const pack = { ...read, name: base.name || read.name };
  const done = { ...base, ok: true, name: pack.name, graphics: pack.graphics.length };
  if ('spx' in to) return { ...done, ...(await writeSpxZip(pack, to.spx, bridge)) };
  const problem = await liveFolderProblem(to.folder, pack.name);
  if (problem) throw new UsageError(problem);
  return { ...done, ...(await writeLiveFolder(pack, to.folder, bridge)) };
}

/** Build the package from package folders / zips, then send and/or write it. Shared by the
 *  terminal command and the MCP tool, the way `savePackages` is. */
export async function makePack(inputs: string[], opts: PackOptions, bridge: BridgeClient, log: (line: string) => void): Promise<PackOutcome> {
  const base: PackOutcome = { ok: false, name: opts.name, graphics: inputs.length };
  const origin = noacgUrl();
  const key = opts.save ? await resolveKey(origin) : null;
  if (opts.save && !key) return { ...base, reason: 'not-logged-in', error: notLoggedIn(origin) };

  if (opts.forSpx && !/\.zip$/i.test(opts.outFile ?? '')) throw new UsageError('--for spx needs --out <file.zip>.');
  const spx = opts.forSpx && opts.outFile ? path.resolve(opts.outFile) : undefined;
  if (spx) await mustBeInside(spx);
  const folder = opts.outFile && !spx && !isPackFile(opts.outFile) ? path.resolve(opts.outFile) : undefined;
  if (folder) {
    await mustBeInside(folder);
    const problem = opts.name && (await liveFolderProblem(folder, opts.name));
    if (problem) throw new UsageError(problem);
  }
  if (inputs.some(isPackFile)) {
    if (inputs.length > 1 || !(folder || spx) || opts.save || opts.rundown || opts.sheet || opts.layers?.length) {
      throw new UsageError('A .noacgpack.json goes alone, with --out <folder>, or --for spx --out <file.zip>: its rundown and layers are already in it.');
    }
    return fromPackFile(inputs[0], spx ? { spx } : { folder: folder as string }, base, bridge);
  }

  const layers = opts.layers ?? [];
  const graphics: Record<string, unknown>[] = [];
  const templates: SpxTemplate[] = [];
  const failures: PackOutcome['failures'] = [];
  for (const [i, input] of inputs.entries()) {
    const { bytes, fileName } = await readPackageInput(input);
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) {
      return { ...base, reason: 'not-a-noacg-package', error: `${input}: only NoaCG/SPX packages can join a package (a third-party OGraf Graphic has no NoaCG sources).` };
    }
    let template = pkg.imported.template;
    if (opts.sheet) {
      const cues = await cuesFromSheet(opts.sheet, template.name, template, bridge, log);
      if (typeof cues === 'string') return { ...base, reason: 'bad-rundown', error: cues };
      opts = { ...opts, rundown: cues };
    }
    if (opts.save) {
      // The gate `noacg save` runs, per graphic, before anything is sent.
      template = (await bridge.normalize(template)).template;
      log(`Validating "${template.name}"…`);
      const validation = await bridge.validate(template, { bench: opts.bench ?? true, houseContract: opts.houseContract ?? true });
      if (!validation.ok) failures.push({ input, validation });
    }
    const layer = layers.length === 1 ? layers[0] + i : layers[i];
    const entry = await bridge.packEntry(template, Number.isFinite(layer) ? { layer } : {});
    // The identity `save` gives the same graphic: over its normalized sources, sent or not.
    const item = itemIdentity(opts.save ? template : (await bridge.normalize(template)).template);
    graphics.push({ ...entry, origin: { tool: 'noacg-cli', version: cliVersion(), item } });
    templates.push(template);
  }
  if (failures.length) {
    const named = failures.map((f) => `"${f.input}" (${f.validation.merged.errors.length} error(s))`).join(', ');
    return { ...base, reason: 'invalid', failures, error: `Not sent - ${named} failed validation. Fix them (\`noacg validate\`) and pack again.` };
  }

  // The pool keys on the graphic name, so the names must be unique, and every rundown row must
  // name one of them - the studio refuses both, and it is cheaper to say so here.
  const names = graphics.map((g) => String(g.name));
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) return { ...base, reason: 'bad-rundown', error: `Two graphics are both named "${dup}" - rename one (its definition's name) so the production can tell them apart.` };
  const stray = (opts.rundown ?? []).find((c) => !names.includes(c.graphic ?? ''));
  if (stray) return { ...base, reason: 'bad-rundown', error: `The rundown cues "${stray.graphic}", which is not one of: ${names.map((n) => `"${n}"`).join(', ')}.` };
  const handover = handoverProblem(opts, opts.rundown, names);
  if (handover) return { ...base, reason: 'bad-rundown', error: handover };
  const untimed = await durationProblem(opts.rundown, bridge);
  if (untimed) return { ...base, reason: 'bad-rundown', error: `Not packed - ${untimed}` };

  const pack = {
    format: 'noacg-pack',
    version: 1,
    name: opts.name,
    description: opts.description ?? '',
    graphics,
    ...(opts.rundown?.length ? { cues: opts.rundown } : {}),
    ...(opts.folders?.length ? { folders: opts.folders } : {}),
    ...(opts.pins?.length ? { pins: opts.pins } : {}),
  };

  // The local file first: it sends nothing, and a write that fails then stops the run before
  // anything leaves the machine.
  const outcome: PackOutcome = { ...base, ok: true };
  if (spx) {
    Object.assign(outcome, await writeSpxZip(pack as PackFile, spx, bridge, inputs));
  } else if (folder) {
    Object.assign(outcome, await writeLiveFolder(pack as PackFile, folder, bridge, inputs));
  } else if (opts.outFile) {
    const file = path.resolve(opts.outFile);
    await mustBeInside(file);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeWholeFile(file, `${JSON.stringify(pack, null, 2)}\n`);
    outcome.file = file;
  }
  // A share goes before the Home copy (#876). A refused share then sends nothing at all, so the
  // user fixes the graphic and runs the same command again without a second copy piling up on
  // Home. The other order would leave a duplicate share in an admin's review queue instead,
  // whenever the Home door refused after a share went through; that case is said below with how
  // to send the Home copy alone.
  const share = opts.save && key && opts.share
    ? await shareToCommunity(opts, opts.share, graphics, templates, bridge, origin, key.key, log)
    : undefined;
  if (share) outcome.share = share;
  if (share && !('id' in share)) return { ...outcome, ok: false, reason: 'refused', error: share.error };
  if (opts.save && key) {
    const sent = await deliverAndConfirm(origin, key.key, 'package', (operationId) => savePackageToHome(origin, key.key, pack, operationId));
    outcome.receipt = sent.receipt;
    if (!sent.ok) {
      if (sent.reason === 'unverified') return { ...outcome, ok: false, reason: 'unverified', error: sent.error };
      const message = sent.error ?? 'Refused.';
      const error = share
        ? `Not sent to your Home: ${message.replace(/[.\s]*$/, '.')} It is shared, so pack it again without sharing to put it on your Home.`
        : `Not sent: ${message}`;
      return { ...outcome, ok: false, reason: 'refused', error };
    }
    outcome.id = sent.id;
    outcome.url = sent.url;
  }
  return outcome;
}

/** A share, before the Home copy: the studio's own community checks over the templates the save's
 *  gate already validated, then the share door. Never throws; what went wrong is the outcome. */
async function shareToCommunity(
  opts: PackOptions,
  share: ShareOptions,
  graphics: Record<string, unknown>[],
  templates: SpxTemplate[],
  bridge: BridgeClient,
  origin: string,
  key: string,
  log: (line: string) => void,
): Promise<ShareOutcome> {
  const description = share.description.trim();
  const author = share.shownAs.trim();
  log('Checking the pack for Community packs…');
  let findings: Array<{ graphic?: string; message: string }>;
  try {
    findings = await bridge.communityCheck({
      name: opts.name,
      description,
      author,
      graphics: templates.map((template, i) => ({ name: String(graphics[i].name), template })),
    });
  } catch (e) {
    return { reason: 'bridge', error: `Not sent: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (findings.length) {
    return { reason: 'checks', findings, error: 'Not sent: Community packs refuses what is listed above. Fix it and try again.' };
  }
  // A community pack is graphics only (spec D2): the server refuses cues, so none are sent - and
  // its graphics are nobody's delivered items, so they go without the identity.
  const shared = graphics.map(({ origin: _origin, ...g }) => g);
  const pack = { format: 'noacg-pack', version: 1, name: opts.name, description, graphics: shared };
  try {
    const sent = await shareCommunityPack(origin, key, { name: opts.name, description, author, license: SHARE_LICENSE, pack });
    return { id: sent.id, state: sent.state, shownAs: author, withoutCues: Boolean(opts.rundown?.length) };
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    if (e instanceof ApiError) {
      // The share door's own sentences say what to do (the submit gate's 409, the size and shape
      // refusals, a deployment with no accounts); the package door's hints would not fit them.
      // A 404 is a deployment that predates the door.
      const { status } = e.failure;
      message = status === 404
        ? `the NoaCG at ${origin} does not take shared packs yet`
        : [400, 409, 413, 503].includes(status)
          ? e.failure.message
          : explainFailure(e.failure);
    }
    return { reason: 'refused', error: `Not sent: ${message}` };
  }
}

/** How a written folder goes on air, with the exact addresses. */
function describeLiveFolder(folder: string, sources: readonly LiveSource[]): string {
  return [
    `Wrote ${folder}, ready to go on air from this computer. It needs no account and no internet.`,
    '1. Double-click "Start controller.cmd" in it (Windows), "start-controller.command" (macOS), or run ./start-controller.sh (Linux). Keep its window open; it opens the operator page.',
    '2. In OBS add a Browser source (vMix: Web Browser input) for each address, with this size:',
    ...sources.map((s) => `   ${s.name}, layer ${s.layer}: ${s.url}  (${s.width} x ${s.height})`),
    `   If the window names a port other than ${LAUNCHER_PORT}, use the addresses it lists.`,
    '3. Put it on and take it off from the operator page.',
    'A NoaCG account is only needed to control the show from another computer.',
  ].join('\n');
}

/** What a finished pack says to a person, in the terminal and in the MCP tool. */
export function describePack(outcome: PackOutcome): string {
  const lines: string[] = [];
  for (const f of outcome.failures ?? []) lines.push(`${f.input}:\n${describeValidation(f.validation)}`);
  if (!outcome.ok && !outcome.share) {
    lines.push(outcome.error ?? 'Not packed.');
    return lines.join('\n\n');
  }
  if (outcome.file) lines.push(`Wrote ${outcome.file} with ${outcome.graphics} graphic(s) - import it on the studio's Home → Productions → Import a package.`);
  if (outcome.spx) lines.push(`Wrote ${outcome.spx} for SPX. Unzip it: its README.md says where the two folders go, the graphics and the project with the rundown.`, ...(outcome.notices ?? []));
  if (outcome.folder) lines.push(describeLiveFolder(outcome.folder, outcome.sources ?? []), ...(outcome.notices ?? []));
  if (outcome.url && outcome.receipt) {
    lines.push(`Sent "${outcome.name}" (${outcome.graphics} graphic(s)) to your NoaCG Home.`);
    lines.push(...describeReceipt(outcome.receipt));
  }
  const share = outcome.share;
  if (share && 'id' in share) {
    lines.push(
      `Sent "${outcome.name}" for review under CC BY 4.0, shown as "${share.shownAs}". It is In review under Your packs on the Community packs shelf; you can withdraw it there.`,
    );
    if (share.withoutCues && outcome.url) lines.push('The shared copy carries no cues; the rundown stays on your Home copy.');
    if (!outcome.ok && outcome.error) lines.push(outcome.error); // shared, but Home refused
  } else if (share) {
    for (const f of share.findings ?? []) lines.push(f.graphic ? `- ${f.graphic}: ${f.message}` : `- ${f.message}`);
    lines.push(share.error);
  }
  return lines.join('\n');
}

export async function runPack(args: ParsedArgs, out: Out): Promise<number> {
  const inputs = args._.slice(1);
  // `--save` is a switch, but the parser gives a flag the next word when it is not a flag -
  // so `pack --save ./a ./b` hands "./a" to save. Give it back to the packages.
  const saveFlag = args.flags.save;
  if (typeof saveFlag === 'string') inputs.unshift(saveFlag);
  const save = saveFlag !== undefined && saveFlag !== false && saveFlag !== 'false';
  // `--share` is the same kind of switch, with the same give-back.
  const shareFlag = args.flags.share;
  if (typeof shareFlag === 'string') inputs.unshift(shareFlag);
  const sharing = shareFlag !== undefined && shareFlag !== false && shareFlag !== 'false';
  const share: ShareOptions | undefined = sharing
    ? { license: flagString(args, 'license') ?? '', shownAs: flagString(args, 'shown-as') ?? '', description: flagString(args, 'description') ?? '' }
    : undefined;
  const outFile = flagString(args, 'out');
  if (!inputs.length) throw new UsageError('pack needs one or more package directories or .zip files.');
  if (!outFile && !save) throw new UsageError('pack needs --save (send it to your NoaCG Home) and/or --out: a new folder to go on air from this computer, or a file.noacgpack.json.');
  const target = flagString(args, 'for');
  if (args.flags.for !== undefined && target !== 'spx') throw new UsageError('pack --for knows one program: --for spx --out <file.zip>.');
  const forSpx = target === 'spx';
  const named = flagString(args, 'name');
  // A pack file carries its own name: '' keeps it.
  const fromFile = inputs.length === 1 && isPackFile(inputs[0]);
  const name = named ?? (outFile && !fromFile ? path.basename(outFile).replace(/\.noacgpack\.json$/i, '').replace(forSpx ? /\.zip$/i : /\.json$/i, '') : '');
  if (!name && !fromFile) throw new UsageError('pack --save needs --name "<the production\'s name>".');
  const rundownFile = flagString(args, 'rundown');
  const given = rundownFile ? await readDeliveryRundown(rundownFile, inputs.length) : undefined;
  const { cues: rundown, ...handover } = given && 'rundown' in given ? given.rundown : { cues: undefined };
  refuseSaveOnly(handover, rundown, `--rundown ${rundownFile}`);
  // Everything a share needs is the user's own words, so it is refused before any browser starts.
  const problem = share ? shareProblem(share, save, name) : null;
  if (problem) throw new UsageError(problem);

  // Every input must exist BEFORE the browser starts. `pack` is the one verb that cannot refuse a
  // stray word the way the others do, because its packages ARE its words - so an unquoted
  // `--name My Pack` hands it "Pack" as a package, and the usual cause is worth naming.
  const missing: string[] = [];
  for (const input of inputs) if (!(await fs.stat(path.resolve(input)).catch(() => null))) missing.push(input);
  if (missing.length > 0) {
    const listed = missing.map((m) => `"${m}"`).join(', ');
    const hint = named
      ? ` If ${missing.length === 1 ? 'it is' : 'they are'} part of the pack's name, quote the name: --name "${[named, ...missing].join(' ')}".`
      : '';
    throw new UsageError(`pack: no package at ${listed}.${hint}`);
  }
  // The cheapest refusal first: no key means nothing can be sent, and that needs no browser.
  if (save && !(await resolveKey(noacgUrl()))) {
    const error = notLoggedIn(noacgUrl());
    out.result({ ok: false, name, graphics: inputs.length, reason: 'not-logged-in', error } satisfies PackOutcome);
    out.say(error);
    return EXIT_FINDINGS;
  }

  const bridge = await BridgeClient.connect({ siteOnly: save });
  try {
    const outcome = await makePack(
      inputs,
      {
        name,
        description: flagString(args, 'description'),
        layers: flagList(args, 'layer').flatMap((v) => v.split(',')).map((n) => Number(n)),
        rundown,
        ...handover,
        ...(given && 'sheet' in given ? { sheet: given.sheet } : {}),
        save,
        outFile,
        forSpx,
        bench: flagBool(args, 'bench', true),
        houseContract: flagBool(args, 'house-contract', true),
        share,
      },
      bridge,
      (line) => out.log(line),
    );
    out.result(outcome);
    out.say(describePack(outcome));
    return outcome.ok ? EXIT_OK : EXIT_FINDINGS;
  } finally {
    await bridge.close();
  }
}
