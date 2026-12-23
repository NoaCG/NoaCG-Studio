// `noacg preview <dir>` - the graphic playing on a local page, with its own control panel, and
// following every edit to the folder (docs/work-specs/graphic-creator-in-claude-code/spec.md).
//
// The command answers at once and leaves the server running behind it. A coding agent runs
// commands to completion, and one that never returns is a command it waits two minutes on; so
// the server is a child of its own, found again through a small record in the config folder.
// It stops when asked (`noacg preview stop <dir>`), when the folder is gone, or after half an
// hour with no page open. `--foreground` keeps it in this terminal instead.
//
// Several folders open ONE page that shows them side by side or on top of each other, in the order
// they are named, back to front. `status` and `stop` then take the same folders, in any order.
//
// `noacg preview status <dir>` is how an agent learns what the person did on the page: the
// element they clicked, the values they tuned, what the fields hold and whether it is on air.

import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchUrl } from '../openUrl.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagNumber, refuseBareFlags, refuseStray, UsageError, type Out, type ParsedArgs } from '../output.js';
import { DEFAULT_IDLE_MS, findRunningPreview, previewPagesOpen, previewRoot, previewsSharing, previewStatus, readPreviewPackage, restackPreview, startPreview, stopPreview, type GraphicStatus, type PreviewRecord, type PreviewStatus } from '../preview/server.js';

const EXAMPLE = 'noacg preview "./my graphic"';

async function waitForPreview(roots: string[], ms: number): Promise<PreviewRecord | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const record = await findRunningPreview(roots);
    if (record) return record;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

function report(out: Out, record: PreviewRecord, shown: string, reused: boolean): void {
  out.result({ ok: true, url: record.url, ...(record.dirs ? { dirs: record.dirs } : { dir: record.dir }), reused, pid: record.pid });
  out.say(`Preview: ${record.url}`);
  out.say(reused ? `Already running for ${shown}.` : `It follows every edit to ${shown}.`);
  out.say(`It stops after ${DEFAULT_IDLE_MS / 60_000} minutes with no page open, or with: noacg preview stop ${shown}`);
}

const ago = (seconds: number): string => (seconds < 90 ? `${seconds} s` : seconds < 5400 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`);

/** The status as a person reads it. Everything quoted is the graphic's own content. */
function sayStatus(out: Out, status: PreviewStatus): void {
  out.say(`Preview: ${status.url} (${status.open === 0 ? 'no page open' : status.open === 1 ? '1 page open' : `${status.open} pages open`})`);
  if (!('graphics' in status)) return sayGraphic(out, status, status.open > 0);
  for (const g of status.graphics) {
    out.say(`\n${g.name} (${g.dir})`);
    sayGraphic(out, g, status.open > 0);
  }
}

function sayGraphic(out: Out, status: GraphicStatus, open: boolean): void {
  const s = status.selected;
  out.say(s ? `Selected: ${s.selector}${s.field ? ` (field ${s.field.id}, "${s.field.title}")` : ''}${s.text ? ` showing "${s.text}"` : ''}, clicked ${ago(s.secondsAgo)} ago` : 'Selected: nothing');
  out.say(status.tuned.length ? `Tuned since the last status: ${status.tuned.map((t) => `${t.name} ${t.from} -> ${t.to}`).join('; ')}` : 'Tuned since the last status: nothing');
  if (open) {
    out.say(`On air: ${status.onAir === null ? 'unknown' : status.onAir ? 'yes' : 'no'}${status.state ? ` (${Object.entries(status.state).map(([group, state]) => `${group}: ${state}`).join(', ')})` : ''}`);
    for (const [id, value] of Object.entries(status.fields ?? {})) out.say(`  ${id} = ${value === null ? '(no element)' : JSON.stringify(value)}`);
  }
  if (status.edited) out.say('Edited since the last validate: run noacg validate before saving.');
}

/** Other previews that show one of these folders, each with the command that names it whole. */
async function sayShared(out: Out, roots: string[], sub: 'status' | 'stop'): Promise<string[]> {
  const others = await previewsSharing(roots);
  for (const other of others) out.log(`noacg: ${other.url} also shows ${(other.dirs ?? [other.dir]).filter((dir) => roots.includes(dir)).join(' ')}: noacg preview ${sub} ${(other.dirs ?? [other.dir]).map((dir) => `"${dir}"`).join(' ')}`);
  return others.map((other) => other.url);
}

export async function runPreview(args: ParsedArgs, out: Out): Promise<number> {
  refuseBareFlags(args, ['port']);
  const sub = args._[1] === 'stop' || args._[1] === 'status' ? args._[1] : null;
  const stop = sub === 'stop';
  const dirs = args._.slice(sub ? 2 : 1);
  if (!dirs.length) throw new UsageError(`Usage: noacg preview <dir>... [--open] [--port N] [--foreground]   or   noacg preview status <dir>...   or   noacg preview stop <dir>...`);
  // `--open ./a ./b` reads "./a" as the flag's value, and would show the others without it.
  for (const flag of ['open', 'foreground', 'json']) {
    const value = [args.flags[flag] ?? true].flat().find((v) => typeof v === 'string' && !/^(true|false|0|1|yes|no|on|off)$/i.test(v));
    if (value !== undefined) throw new UsageError(`--${flag} takes no value, and "${value}" was read as one. Put --${flag} after the folders.`);
  }
  // A word after the first that is no folder is far more often half of a path with a space in it.
  const stray: string[] = [];
  for (const word of dirs.slice(1)) if (!(await fs.stat(path.resolve(word)).catch(() => null))?.isDirectory()) stray.push(word);
  const refuseStrays = () => refuseStray(sub ? `preview ${sub}` : 'preview', stray, 'package folders', EXAMPLE);
  if (!sub) refuseStrays();
  const shown = dirs.join(' ');
  const asked = flagNumber(args, 'port');
  // 0 asks for any free port, as it does everywhere else.
  if (asked !== undefined && (!Number.isInteger(asked) || (asked !== 0 && asked < 1024) || asked > 65534)) throw new UsageError(`--port expects a port from 1024 to 65534 (or 0 for any free one), got "${asked}".`);

  if (stop) {
    // By the folder alone: a preview must be stoppable after its graphic was renamed or removed.
    const roots = await Promise.all(dirs.map(previewRoot));
    const record = await findRunningPreview(roots);
    if (!record) refuseStrays();
    const stopped = record ? await stopPreview(record) : false;
    const also = stopped ? [] : await sayShared(out, roots, 'stop');
    out.result({ ok: true, stopped, ...(dirs.length > 1 ? { dirs: roots } : { dir: roots[0] }), ...(also.length ? { also } : {}) });
    out.say(stopped ? `Stopped the preview of ${shown}.` : `No preview of ${also.length ? 'exactly ' : ''}${shown} was running.`);
    return EXIT_OK;
  }

  if (sub === 'status') {
    const roots = await Promise.all(dirs.map(previewRoot));
    const record = await findRunningPreview(roots);
    if (!record) refuseStrays();
    const status = record ? await previewStatus(record) : null;
    if (!status) {
      const also = await sayShared(out, roots, 'status');
      const message = also.length ? `No preview of exactly ${shown} is running, but ${also.join(' and ')} shows it with other graphics: name all of its folders.` : `No preview of ${shown} is running. Start it with: noacg preview ${shown}`;
      out.result({ ok: false, running: false, error: message, ...(also.length ? { also } : {}) });
      out.log(`noacg: ${message}`);
      return EXIT_FINDINGS;
    }
    out.result(status);
    sayStatus(out, status);
    return EXIT_OK;
  }

  // Read the folder here, in the command the person is looking at: a server started behind it
  // has nowhere to say that the folder is not a package.
  const roots: string[] = [];
  for (const dir of dirs) {
    const { root } = await readPreviewPackage(dir);
    if (roots.includes(root)) throw new UsageError(`"${dir}" is named twice.`);
    roots.push(root);
  }
  const port = asked;
  const running = await findRunningPreview(roots);
  const open = flagBool(args, 'open', false);
  if (running) {
    // The same graphics in another order: the page restacks what it shows.
    if (running.dirs && running.dirs.join('\n') !== roots.join('\n')) {
      if (!(await restackPreview(running, roots))) throw new Error(`${running.url} did not take the new order. Stop it with: noacg preview stop ${shown}`);
      running.dirs = roots;
    }
    report(out, running, shown, true);
    if (port && port !== running.port) out.say(`--port ${port} was not used: stop it first to move it.`);
    // Asked for again while a page is already showing it: a second tab would only be a second
    // copy to keep in step. The address above opens another window when one is wanted.
    if (open && (await previewPagesOpen(running)) > 0) out.say('It is already open in a page, so no new one was opened.');
    else if (open) launchUrl(running.url);
    return EXIT_OK;
  }

  await sayShared(out, roots, 'stop');
  if (flagBool(args, 'foreground', false)) {
    const preview = await startPreview({ dir: roots, port });
    report(out, preview.record, shown, false);
    out.say('Press Ctrl+C to stop.');
    if (open) launchUrl(preview.url);
    const end = () => void preview.close();
    process.on('SIGINT', end);
    process.on('SIGTERM', end);
    await preview.closed;
    return EXIT_OK;
  }

  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../index.js', import.meta.url)), 'preview', ...roots, '--foreground', ...(port === undefined ? [] : ['--port', String(port)])],
    // Its own working folder: on Windows a process holds the one it started in, and the person
    // has to be able to rename or delete the folder they ran this from.
    { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.tmpdir() },
  );
  child.on('error', () => undefined);
  child.unref();
  const started = await waitForPreview(roots, 8_000);
  if (!started) {
    const message = `The preview of ${roots.map((r) => path.basename(r)).join(', ')} did not start. Run it with --foreground to see why.`;
    out.result({ ok: false, error: message });
    out.log(`noacg: ${message}`);
    return EXIT_FINDINGS;
  }
  report(out, started, shown, false);
  if (open) launchUrl(started.url);
  return EXIT_OK;
}
