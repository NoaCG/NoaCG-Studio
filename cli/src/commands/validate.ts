// `noacg validate` - the gate, the bench, the regeneration.
//
// For a NoaCG / SPX package: normalize an authored ANIMATION region into NoaCG's keyframe data
// (the studio's own conversion), run the static gate + the live runtime bench on the deployment's
// bridge, print every finding as a teaching line plus the readiness rows, optionally shoot the
// off / on-air / stress frames - and, when the input is a directory, REGENERATE the package from
// the sources (the OGraf manifest + component, FIELDS.md, README.md, controlpanel.html), so the
// workspace stays a valid OGraf + SPX package. The sources are rewritten only where the platform
// normalized them (the converted ANIMATION region, the project-format meta, the receiver tag, the
// stylesheet's asset hop) and each such change is reported.
//
// For a third-party OGraf package: manifest + package conformance, then the OGraf host drives it
// (ografBench.ts) and every non-2xx ReturnPayload is an error.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type BridgeValidation, type NormalizeResult, type SpxTemplate } from '../bridgeClient.js';
import { sourceDigest } from '../digest.js';
import { ografBench } from '../ografBench.js';
import { EXIT_FINDINGS, EXIT_OK, EXIT_USAGE, flagBool, flagString, refuseBareFlags, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';
import { describeShotFailure, describeUnpressed, describeUnreached, resolveBackground, shootValidateFrames, type Thumbnail } from '../screenshot.js';
import { markFramesDir, packageEntries, readPackageInput, removeStaleGenerated, unzipTo } from '../workspace.js';
import { readRundown, rundownProblem, type RundownInput } from '../rundown.js';

const STATE_WORD: Record<string, string> = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', untested: 'UNTESTED' };
/** How far the long-text check goes. Said beside its verdict: sessions read the bare PASS as "a long
 *  time or title anywhere in a list line fits" (#769). */
const STRESS_REACH = ' (in a list line: names and titles, not times or codes)';

export function describeValidation(v: BridgeValidation): string {
  const lines: string[] = [];
  lines.push(`${v.ok ? 'OK' : 'FAIL'} - ${v.merged.errors.length} error(s), ${v.merged.warnings.length} warning(s)`);
  if (v.text) lines.push(v.text);
  lines.push('');
  lines.push(`Readiness: ${v.readiness.map((r) => `${r.label}${r.id === 'stress' ? STRESS_REACH : ''} ${STATE_WORD[r.state] ?? r.state}`).join(' · ')}`);
  lines.push(`Engines:   ${v.engineHeadline}`);
  // The headline names the engines, not the cause: an agent told "needs Chromium 87" had to guess
  // which line raised it (issue #769). Each feature once, with where it was found.
  const seen = new Set<string>();
  for (const r of v.engines ?? []) {
    for (const f of r.missing ?? []) {
      // The line as written, not its number: the scan reads the stylesheet and the html's inline
      // <style> as one text (and the scripts likewise), so a number can point past the file's end.
      const key = `${f.feature.label}:${f.source}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`           ${f.feature.label} (Chromium ${f.feature.since}) in the ${f.feature.where === 'js' ? 'script' : 'CSS'}: ${f.source.slice(0, 80)}`);
    }
  }
  for (const [i, line] of (v.textRoomLines ?? []).entries()) lines.push(`${i === 0 ? 'Text:      ' : '           '}${line}`);
  if (v.benchSkipped) lines.push(`Bench:     skipped - ${v.benchSkipped}`);
  if (v.unclaimed.length) lines.push(`Other:     ${v.unclaimed.map((u) => `${u.rule}: ${u.message}`).join('; ')}`);
  return lines.join('\n');
}

/** What normalize did that the author has to hear about, one line each: a converted or
 *  unconvertible ANIMATION region, and a re-derived SPX `steps`. That number is the author's own
 *  source, so rewriting it is never silent. Shared by the terminal and the MCP verb. */
export function describeNormalize(n: Pick<NormalizeResult, 'converted' | 'dataRegion' | 'note' | 'stepsRewritten'>): string[] {
  const lines: string[] = [];
  if (n.converted || !n.dataRegion) lines.push(`Normalize: ${n.note}`);
  if (n.stepsRewritten) {
    const { from, to } = n.stepsRewritten;
    lines.push(`Steps: set "steps" in the SPX definition to ${to} (the source said ${from || 'nothing'}). It is derived from the default path - its length minus one - and the OGraf stepCount follows it, so extend the path, never the number.`);
  }
  return lines;
}

const isSourceHtml = (name: string): boolean => /\.html?$/i.test(name) && !/^controlpanel\.html$/i.test(name);

/** Refuse to regenerate into a folder that is not the package itself. The importer finds a package
 *  in a subfolder too, so `validate .` in the folder above one left a second copy of it there. */
export async function mustBePackageFolder(dir: string): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  if (entries.some((e) => isSourceHtml(e.name))) return;
  const below = await Promise.all(entries.map(async (e) => ((await fs.readdir(path.join(dir, e.name)).catch(() => [] as string[])).some(isSourceHtml) ? e.name : '')));
  const found = below.filter(Boolean).map((name) => path.join(dir, name));
  throw new UsageError(`${dir} is not a graphic's own folder: no .html lies directly in it.${found.length ? ` Validate ${found.join(' or ')} instead.` : ''}`);
}

/** The editable sources as they are on disk (null where a file is missing), read BEFORE
 *  normalizing so the rewrite can be reported afterwards. */
export async function sourcesOf(dir: string, template: SpxTemplate): Promise<Record<string, string | null>> {
  const read = async (p: string) => fs.readFile(path.join(dir, p), 'utf8').catch(() => null);
  const entries = await fs.readdir(dir).catch(() => [] as string[]);
  const html = entries.find(isSourceHtml) ?? `${template.name}.html`;
  return { [html]: await read(html), 'css/template.css': await read('css/template.css'), 'js/template.js': await read('js/template.js') };
}


/** Why a package must stay as it is, or null. Regenerating writes the definition out again from what
 *  was read, so one with a typing mistake in it would lose its fields for good. */
export function notRegenerated(v: BridgeValidation, template: SpxTemplate): string | null {
  const unreadable = v.merged.errors.some((e) => e.rule === 'definition') && /SPXGCTemplateDefinition\s*=\s*\{/.test(template.html);
  return unreadable ? 'Nothing was written: the SPXGCTemplateDefinition in the HTML has a mistake in it and cannot be read. Correct it and validate again.' : null;
}

/**
 * Regenerate a package in place from its normalized sources. Shared by the terminal and the MCP
 * verb so the two cannot drift - they did once: a validate over MCP dropped the thumbnail and
 * left the previous name's generated files behind, two fixes only the terminal had received.
 * Returns the source changes to report, one line each.
 */
export async function regenerateInPlace(
  bridge: BridgeClient,
  dir: string,
  template: SpxTemplate,
  opts: { thumbnail?: Thumbnail; before: Record<string, string | null>; normalized: Pick<NormalizeResult, 'converted' | 'stepsRewritten'> },
): Promise<{ changes: string[]; zip: Uint8Array }> {
  let thumbnail = opts.thumbnail;
  // A validate without screenshots keeps the thumbnail an earlier one wrote: the manifest's
  // `thumbnails` points at thumbnail.png, and regenerating without it would drop the entry
  // while the file stayed behind.
  if (!thumbnail) {
    const kept = await fs.readFile(path.join(dir, 'thumbnail.png')).catch(() => null);
    if (kept) thumbnail = { png: new Uint8Array(kept), width: template.resolution.width, height: template.resolution.height };
  }
  const zip = await bridge.exportPackage(template, thumbnail ? { thumbnail } : {});
  const written = await unzipTo(zip, dir);
  const newHtml = written.find((f) => /\.html?$/i.test(f) && !f.includes('/') && !/^controlpanel\.html$/i.test(f));
  const changes: string[] = [];
  for (const { file, kind } of await removeStaleGenerated(dir, written)) {
    changes.push(kind === 'manifest'
      ? `${file} (removed: the generated manifest of the package's previous name)`
      : `${file} (removed: the package is now named by its html${newHtml ? ` - its content lives in ${newHtml}` : ''})`);
  }
  const { converted, stepsRewritten: steps } = opts.normalized;
  const why = (file: string): string => {
    if (file === 'js/template.js' && converted) return 'ANIMATION region converted to NoaCG keyframe data';
    if (/\.html?$/i.test(file) && steps) return `SPX "steps" ${steps.from} -> ${steps.to}, derived from the default path`;
    return 'normalized to the package layout';
  };
  const after = await sourcesOf(dir, template);
  for (const [file, text] of Object.entries(after)) {
    if (opts.before[file] !== null && opts.before[file] !== undefined && text !== opts.before[file]) changes.push(`${file} (${why(file)})`);
  }
  return { changes, zip };
}

/** What `validate --rundown` says of the rundown, and its part of the --json result. `alongside`
 *  is the graphic validated with it, whose default row a folder or pin may name. A name only the
 *  graphics saved with it can settle is UNRESOLVED, not a failure: save and pack refuse it by name
 *  if no such graphic comes with it. */
function rundownVerdict(rundown: RundownInput, alongside: readonly string[] = []): { line: string; result: Record<string, unknown> } {
  const { problem, unresolved } = rundownProblem(rundown, alongside);
  const counts = { cues: rundown.cues.length, folders: rundown.folders?.length ?? 0, pins: rundown.pins?.length ?? 0 };
  if (problem) return { line: `Rundown: FAIL - ${problem}`, result: { ok: false, ...counts, error: problem } };
  // What a device cue holds is judged by the deployment it goes to.
  const unjudged = rundown.devices || rundown.sheets || rundown.cues.some((c) => c.graphic === undefined) ? ' Device cues, clips and Sheets are checked by save: --plan says what is wrong and saves nothing.' : '';
  const summary = `${counts.cues} cue(s), ${counts.folders} folder(s), ${counts.pins} pin(s)`;
  if (unresolved.length) {
    const names = unresolved.map((u) => `"${u}"`).join(', ');
    return {
      line: `Rundown: UNRESOLVED - ${summary}. No cue is labelled ${names}: that holds only if a graphic of that name is saved or packed with it and the rundown never names it; save and pack refuse it otherwise.`,
      result: { ok: true, ...counts, unresolved },
    };
  }
  return { line: `Rundown: OK - ${summary}; every folder and pin names one cue or folder.${unjudged}`, result: { ok: true, ...counts } };
}

export async function runValidate(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const rundownFile = flagString(args, 'rundown');
  refuseBareFlags(args, ['rundown']);
  refuseStrayArgs(args, 1, 'noacg validate "./My graphic" --screenshots "./My shots"');
  // The rundown needs no browser: on its own it is answered here.
  const rundownRead = rundownFile ? await readRundown(rundownFile) : undefined;
  if (rundownRead && !input) {
    const alone = rundownVerdict(rundownRead);
    out.result({ ok: alone.result.ok, rundown: alone.result });
    out.say(alone.line);
    return alone.result.ok ? EXIT_OK : EXIT_FINDINGS;
  }
  if (!input) throw new UsageError('validate needs a package directory or .zip, or --rundown <cues.json>.');
  const bench = flagBool(args, 'bench', true);
  const houseContract = flagBool(args, 'house-contract', true);
  const shotsDir = flagString(args, 'screenshots');
  const background = await resolveBackground(flagString(args, 'background'));
  const zipFile = flagString(args, 'zip');
  refuseBareFlags(args, ['screenshots', 'background', 'zip']);
  if (background && !shotsDir) throw new UsageError('--background goes with --screenshots <dir>.');
  // BEFORE the package is read: a frames folder inside the package has to be marked while the
  // folder is still being zipped, or the last run's frames go in as the graphic's assets.
  if (shotsDir && (await fs.stat(path.resolve(input)).catch(() => null))?.isDirectory()) {
    await markFramesDir(shotsDir, input);
  }
  const { bytes, fileName, isDirectory } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    // Beside a package, the rundown counts that graphic's default row and is said with its report;
    // a failed one fails the run without skipping the package.
    const rundown = rundownRead ? rundownVerdict(rundownRead, pkg.imported ? [pkg.imported.template.name] : []) : undefined;
    const rundownFailed = rundown?.result.ok === false;
    const report: Record<string, unknown> = { kind: pkg.kind, ...(bridge.source ? { page: bridge.source } : {}), ...(rundown ? { rundown: rundown.result } : {}) };
    if (rundown) out.say(rundown.line);

    // ── A third-party OGraf Graphic ───────────────────────────────────────────
    if (!pkg.imported) {
      if (zipFile) throw new UsageError('--zip writes a NoaCG graphic as a package, and this is an OGraf Graphic made elsewhere: it is one already.');
      const read = pkg.ograf!;
      out.log(`${input}: a third-party OGraf Graphic (${String(read.manifest.id ?? '?')}) - manifest conformance + host bench`);
      const files = await packageEntries(bytes);
      const result = await ografBench(bridge, read, files, { screenshot: !!shotsDir, background });
      const errors = [...read.errors.map((e) => `ograf-manifest: ${e}`), ...result.errors];
      // One of ours, read this way because its component is not the one that was written.
      const warnings = read.noacg?.source
        ? ['graphic.mjs was changed by hand, so it was checked as it is and not made again from the html, css and js files. To work on those instead, remove "componentHash" from "v_noacg" in the manifest: the next validate then writes graphic.mjs again.']
        : [];
      // A frame this branch wrote has to be NAMED, in the text and in --json alike: the NoaCG
      // branch below prints its `Screenshots:` line, and a caller that only gets one on the other
      // path cannot tell "no frame was written" from "a frame was written somewhere".
      let shot: string | undefined;
      if (shotsDir && result.screenshot) {
        shot = path.join(path.resolve(shotsDir), 'onair.png');
        await fs.mkdir(path.resolve(shotsDir), { recursive: true });
        await fs.writeFile(shot, result.screenshot);
      }
      Object.assign(report, { ok: errors.length === 0 && !rundownFailed, errors, ...(warnings.length ? { warnings } : {}), steps: result.steps, contract: read.contract, manifest: read.manifest, ...(shot ? { screenshots: { onair: shot } } : {}) });
      out.result(report);
      out.say(`${errors.length ? 'FAIL' : 'OK'} - ${errors.length} error(s)`);
      for (const e of errors) out.say(`- ERROR ${e}`);
      for (const w of warnings) out.say(`- WARN ${w}`);
      out.say(`Host: ${result.steps.map((s) => `${s.action} -> ${s.statusCode}`).join(', ')}`);
      if (shot) out.say(`Screenshots: ${shot}`);
      out.say(`Operator surface: ${read.contract.descriptors.length} input(s), ${read.contract.buttons.length} button(s), steps ${read.contract.steps.count}`);
      return errors.length || rundownFailed ? EXIT_FINDINGS : EXIT_OK;
    }

    // ── A NoaCG / SPX package ─────────────────────────────────────────────────
    if (isDirectory) await mustBePackageFolder(path.resolve(input));
    const before = isDirectory ? await sourcesOf(path.resolve(input), pkg.imported.template) : {};
    const normalized = await bridge.normalize(pkg.imported.template);
    const template = normalized.template;
    const validation = await bridge.validate(template, { bench, houseContract });
    // The digest says which version of the sources this report is about (cli/src/digest.ts).
    Object.assign(report, { ok: validation.ok && !rundownFailed, digest: sourceDigest(template), validation, normalize: { ...normalized, template: undefined }, stale: pkg.imported.noacg?.stale ?? false });

    let thumbnail: Thumbnail | undefined;
    const stateLines: string[] = [];
    let shotFailure: string | undefined;
    if (shotsDir) {
      const dir = path.resolve(shotsDir);
      await fs.mkdir(dir, { recursive: true });
      // off, onair, stress, then every machine state the graphic's events reach, one frame each.
      const shot = await shootValidateFrames(bridge, template, { background });
      const shots: Record<string, string> = {};
      const stateFrames: Array<{ file: string; reached: Array<{ group: string; state: string }>; via: string[] }> = [];
      for (const f of shot.frames) {
        const file = path.join(dir, `${f.name}.png`);
        await fs.writeFile(file, f.image);
        shots[f.name] = file;
        if (!f.state) continue;
        stateFrames.push({ file, reached: f.state.reached, via: f.state.via });
        stateLines.push(`  ${f.name}.png  ${f.state.shows}  (--event ${f.state.via.join(' --event ')})`);
      }
      thumbnail = shot.thumbnail;
      shotFailure = shot.failure;
      report.screenshots = shots;
      report.stateFrames = stateFrames;
      if (shot.unshot.length) report.unshotStates = shot.unshot;
      if (shot.unpressed?.length) report.unpressedEvents = shot.unpressed;
      if (shot.failure) report.screenshotsFailed = shot.failure;
    }

    const kept = isDirectory ? notRegenerated(validation, template) : null;
    const { changes, zip } = isDirectory && !kept
      ? await regenerateInPlace(bridge, path.resolve(input), template, { thumbnail, before, normalized })
      : { changes: [], zip: zipFile ? await bridge.exportPackage(template, thumbnail ? { thumbnail } : {}) : undefined };
    // The package as one file to hand over: the same bytes the folder now holds, and only when it passed.
    if (zipFile && zip && validation.ok && !rundownFailed) {
      await fs.writeFile(path.resolve(zipFile), zip);
      report.zip = path.resolve(zipFile);
    }
    if (kept) report.regenerated = false;
    else if (isDirectory) {
      report.regenerated = true;
      report.sourceChanges = changes;
    }

    out.result(report);
    out.say(describeValidation(validation));
    for (const line of describeNormalize(normalized)) out.say(line);
    out.say(`Digest:    ${report.digest as string}`);
    if (report.screenshots) out.say(`Screenshots: ${Object.values(report.screenshots as Record<string, string>).join(', ')}`);
    if (stateLines.length) out.say(['States the events reach, one frame each:', ...stateLines].join('\n'));
    if (report.unshotStates && !shotFailure) out.say(describeUnreached(report.unshotStates as string[], 'Shoot one with `noacg screenshot --event ...`.'));
    if (report.unpressedEvents) out.say(describeUnpressed(report.unpressedEvents as string[], 'Press them with `noacg screenshot --event ... --screenshots <dir>`.'));
    if (shotFailure) out.say(describeShotFailure(shotFailure, (report.unshotStates as string[] | undefined) ?? []));
    if (kept) out.say(kept);
    else if (isDirectory) {
      // After an edit the generated half always predates the sources: that is what regenerating
      // is for, so it reads as what happened, never as a fault (issue #769).
      out.say(`Regenerated the package in ${path.resolve(input)}${pkg.imported.noacg?.stale ? ': the OGraf files now match your edited sources' : ''}.`);
      for (const c of changes) out.say(`  changed: ${c}`);
    }
    if (zipFile) out.say(report.zip ? `Package: ${report.zip as string}, an OGraf Graphic and a NoaCG package in one.` : 'Package: not written, because the graphic did not pass.');
    // Findings come first (exit 1); frames that could not be shot are otherwise an IO failure (exit
    // 2), said after the report it kept.
    if (!validation.ok || rundownFailed) return EXIT_FINDINGS;
    return shotFailure ? EXIT_USAGE : EXIT_OK;
  } finally {
    await bridge.close();
  }
}
