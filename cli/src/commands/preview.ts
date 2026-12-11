// `noacg preview <dir>` - the graphic playing on a local page, with its own control panel, and
// following every edit to the folder (docs/work-specs/graphic-creator-in-claude-code/spec.md).
//
// The command answers at once and leaves the server running behind it. A coding agent runs
// commands to completion, and one that never returns is a command it waits two minutes on; so
// the server is a child of its own, found again through a small record in the config folder.
// It stops when asked (`noacg preview stop <dir>`), when the folder is gone, or after half an
// hour with no page open. `--foreground` keeps it in this terminal instead.
//
// `noacg preview status <dir>` is how an agent learns what the person did on the page: the
// element they clicked, the values they tuned, what the fields hold and whether it is on air.

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchUrl } from '../openUrl.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagNumber, refuseBareFlags, refuseStray, UsageError, type Out, type ParsedArgs } from '../output.js';
import { DEFAULT_IDLE_MS, findRunningPreview, previewPagesOpen, previewRoot, previewStatus, readPreviewPackage, startPreview, stopPreview, type PreviewRecord, type PreviewStatus } from '../preview/server.js';

const EXAMPLE = 'noacg preview "./my graphic"';

async function waitForPreview(root: string, ms: number): Promise<PreviewRecord | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const record = await findRunningPreview(root);
    if (record) return record;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

function report(out: Out, record: PreviewRecord, shown: string, reused: boolean): void {
  out.result({ ok: true, url: record.url, dir: record.dir, reused, pid: record.pid });
  out.say(`Preview: ${record.url}`);
  out.say(reused ? `Already running for ${shown}.` : `It follows every edit to ${shown}.`);
  out.say(`It stops after ${DEFAULT_IDLE_MS / 60_000} minutes with no page open, or with: noacg preview stop ${shown}`);
}

const ago = (seconds: number): string => (seconds < 90 ? `${seconds} s` : seconds < 5400 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`);

/** The status as a person reads it. Everything quoted is the graphic's own content. */
function sayStatus(out: Out, status: PreviewStatus): void {
  out.say(`Preview: ${status.url} (${status.open === 0 ? 'no page open' : status.open === 1 ? '1 page open' : `${status.open} pages open`})`);
  const s = status.selected;
  out.say(s ? `Selected: ${s.selector}${s.field ? ` (field ${s.field.id}, "${s.field.title}")` : ''}${s.text ? ` showing "${s.text}"` : ''}, clicked ${ago(s.secondsAgo)} ago` : 'Selected: nothing');
  out.say(status.tuned.length ? `Tuned since the last status: ${status.tuned.map((t) => `${t.name} ${t.from} -> ${t.to}`).join('; ')}` : 'Tuned since the last status: nothing');
  if (status.open) {
    out.say(`On air: ${status.onAir === null ? 'unknown' : status.onAir ? 'yes' : 'no'}${status.state ? ` (${Object.entries(status.state).map(([group, state]) => `${group}: ${state}`).join(', ')})` : ''}`);
    for (const [id, value] of Object.entries(status.fields ?? {})) out.say(`  ${id} = ${value === null ? '(no element)' : JSON.stringify(value)}`);
  }
  if (status.edited) out.say('Edited since the last validate: run noacg validate before saving.');
}

export async function runPreview(args: ParsedArgs, out: Out): Promise<number> {
  refuseBareFlags(args, ['port']);
  const sub = args._[1] === 'stop' || args._[1] === 'status' ? args._[1] : null;
  const stop = sub === 'stop';
  const dir = args._[sub ? 2 : 1];
  refuseStray(sub ? `preview ${sub}` : 'preview', args._.slice(sub ? 3 : 2), 'one package folder', EXAMPLE);
  if (!dir) throw new UsageError(`Usage: noacg preview <dir> [--open] [--port N] [--foreground]   or   noacg preview status <dir>   or   noacg preview stop <dir>`);
  const port = flagNumber(args, 'port');
  // 0 asks for any free port, as it does everywhere else.
  if (port !== undefined && (!Number.isInteger(port) || (port !== 0 && port < 1024) || port > 65534)) throw new UsageError(`--port expects a port from 1024 to 65534 (or 0 for any free one), got "${port}".`);

  if (stop) {
    // By the folder alone: a preview must be stoppable after its graphic was renamed or removed.
    const root = await previewRoot(dir);
    const record = root ? await findRunningPreview(root) : null;
    const stopped = record ? await stopPreview(record) : false;
    out.result({ ok: true, stopped, dir: root ?? path.resolve(dir) });
    out.say(stopped ? `Stopped the preview of ${dir}.` : `No preview of ${dir} was running.`);
    return EXIT_OK;
  }

  if (sub === 'status') {
    const root = await previewRoot(dir);
    const record = root ? await findRunningPreview(root) : null;
    const status = record ? await previewStatus(record) : null;
    if (!status) {
      const message = `No preview of ${dir} is running. Start it with: noacg preview ${dir}`;
      out.result({ ok: false, running: false, error: message });
      out.log(`noacg: ${message}`);
      return EXIT_FINDINGS;
    }
    out.result(status);
    sayStatus(out, status);
    return EXIT_OK;
  }

  // Read the folder here, in the command the person is looking at: a server started behind it
  // has nowhere to say that the folder is not a package.
  const pkg = await readPreviewPackage(dir);
  const running = await findRunningPreview(pkg.root);

  const open = flagBool(args, 'open', false);
  if (running) {
    report(out, running, dir, true);
    if (port && port !== running.port) out.say(`--port ${port} was not used: stop it first to move it.`);
    // Asked for again while a page is already showing it: a second tab would only be a second
    // copy to keep in step. The address above opens another window when one is wanted.
    if (open && (await previewPagesOpen(running)) > 0) out.say('It is already open in a page, so no new one was opened.');
    else if (open) launchUrl(running.url);
    return EXIT_OK;
  }

  if (flagBool(args, 'foreground', false)) {
    const preview = await startPreview({ dir: pkg.root, port });
    report(out, preview.record, dir, false);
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
    [fileURLToPath(new URL('../index.js', import.meta.url)), 'preview', pkg.root, '--foreground', ...(port === undefined ? [] : ['--port', String(port)])],
    // Its own working folder: on Windows a process holds the one it started in, and the person
    // has to be able to rename or delete the folder they ran this from.
    { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.tmpdir() },
  );
  child.on('error', () => undefined);
  child.unref();
  const started = await waitForPreview(pkg.root, 8_000);
  if (!started) {
    const message = `The preview of ${path.basename(pkg.root)} did not start. Run it with --foreground to see why.`;
    out.result({ ok: false, error: message });
    out.log(`noacg: ${message}`);
    return EXIT_FINDINGS;
  }
  report(out, started, dir, false);
  if (open) launchUrl(started.url);
  return EXIT_OK;
}
